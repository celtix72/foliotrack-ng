/**
 * Background Scheduler & Paced Queue Engine for Watchlist Stock AI Analyses.
 * Uses dedicated high-precision Gemini model (`gemini-flash-latest`), staggered execution,
 * and automatic retry backoff to avoid API rate limits and engine timeouts.
 */

const { getDb } = require('../db');
const yahooFinance = require('./yahooFinance');
const marketService = require('./marketService');
const { DEFAULT_STOCK_ANALYSIS_MODEL, analyzeWatchlistStockWithAi, buildOpenRouterRequestOptions } = require('./aiService');
const { buildOpenRouterSummary, recordOpenRouterTransaction, verifyPendingTransactions } = require('./openrouterMonitorService');
const {
  resolveProviderApiKey,
  getConfiguredStockAnalysisLlms,
  inferProviderForModel,
  evaluateBatchModeSupport
} = require('../utils/aiModelsCatalog');
const {
  STOCK_RATINGS,
  normalizeStockRating,
  extractStockAnalysisVerdict,
  getWatchlistEquitiesList,
  buildWatchlistStockContext,
  buildWatchlistStockAnalysisPrompt,
  resolvePromptVersion
} = require('../utils/watchlistAiPrompt');

const STOCK_ANALYSIS_MODEL = DEFAULT_STOCK_ANALYSIS_MODEL || 'gemini-flash-latest';
const VALID_FREQUENCIES = ['ONCE', 'DAILY', 'WEEKLY', 'MONTHLY'];
const RETRY_DELAY_MINUTES = [2, 5, 15];
const MIN_BATCH_INTERVAL_MINUTES = 1;
const MAX_BATCH_INTERVAL_MINUTES = 120;

let isQueueProcessing = false;

/**
 * Computes the next scheduled execution timestamp (ISO UTC string)
 * based on frequency, preferred hour/minute (local server time), day of week, or initial delay.
 */
function computeNextRunIso({
  frequency = 'ONCE',
  runHour = 22,
  runMinute = 0,
  dayOfWeek = null,
  delaySeconds = 0,
  fromDate = new Date()
} = {}) {
  const freq = String(frequency || 'ONCE').toUpperCase();
  const base = (fromDate instanceof Date && !isNaN(fromDate.getTime())) ? new Date(fromDate.getTime()) : new Date();

  if (freq === 'ONCE') {
    const delayMs = Math.max(0, Number(delaySeconds) || 0) * 1000;
    return new Date(base.getTime() + delayMs).toISOString();
  }

  const h = Math.min(23, Math.max(0, parseInt(runHour, 10) || 0));
  const m = Math.min(59, Math.max(0, parseInt(runMinute, 10) || 0));

  const candidate = new Date(base.getTime());
  candidate.setSeconds(0, 0);
  candidate.setHours(h, m, 0, 0);

  if (freq === 'DAILY') {
    if (candidate.getTime() <= base.getTime() + 30000) {
      candidate.setDate(candidate.getDate() + 1);
    }
    return candidate.toISOString();
  }

  if (freq === 'WEEKLY') {
    // dayOfWeek: 0=Sunday..6=Saturday (default: Sunday=0 or current day)
    const targetDow = (dayOfWeek !== null && dayOfWeek !== undefined && !isNaN(Number(dayOfWeek)))
      ? ((Number(dayOfWeek) % 7) + 7) % 7
      : base.getDay();
    let deltaDays = (targetDow - candidate.getDay() + 7) % 7;
    if (deltaDays === 0 && candidate.getTime() <= base.getTime() + 30000) {
      deltaDays = 7;
    }
    candidate.setDate(candidate.getDate() + deltaDays);
    return candidate.toISOString();
  }

  if (freq === 'MONTHLY') {
    if (candidate.getTime() <= base.getTime() + 30000) {
      candidate.setMonth(candidate.getMonth() + 1);
    }
    return candidate.toISOString();
  }

  return new Date(base.getTime() + 5000).toISOString();
}

/**
 * Shared report archival helper so manual and scheduled watchlist analyses
 * persist identical structured metadata (ticker, equity_category, verdict, verdict_summary).
 */
function saveWatchlistStockReport({ dbInstance = getDb(), userId, ticker, result, stockContext, openrouterContext = {} }) {
  const cleanTicker = String(ticker || '').trim().toUpperCase();
  const parsedVerdict = extractStockAnalysisVerdict(result?.message || '', stockContext);
  const cleanVerdict = normalizeStockRating(parsedVerdict.verdict) || parsedVerdict.verdict;
  const cleanSummary = parsedVerdict.verdictSummary;

  const isOpenRouter = String(result?.provider || '').trim().toLowerCase() === 'openrouter';
  const reqModel = openrouterContext.requestedModel || result?.requestedModel || result?.model || STOCK_ANALYSIS_MODEL;
  const mergedTelemetry = isOpenRouter
    ? {
        ...(result?.telemetry || {}),
        model: result?.telemetry?.model || result?.model || reqModel,
        requestedModel: reqModel,
        requestedServiceTier: openrouterContext.requestedTier || result?.telemetry?.requestedServiceTier || null
      }
    : null;

  const openrouterSummaryPre = isOpenRouter
    ? buildOpenRouterSummary({
        requestedModel: reqModel,
        telemetry: mergedTelemetry || {},
        operationType: openrouterContext.operationType || 'STOCK_ANALYSIS'
      })
    : null;

  const resolvedPromptVersion = (
    result?.promptVersion
    || result?.inputSnapshot?.promptVersion
    || (result?.equityCategory ? resolvePromptVersion(result.equityCategory, dbInstance)?.versionTag : null)
    || null
  );
  const resolvedInputSnapshot = result.inputSnapshot
    ? {
        ...result.inputSnapshot,
        ...(resolvedPromptVersion && !result.inputSnapshot.promptVersion ? { promptVersion: resolvedPromptVersion } : {})
      }
    : null;

  const metadata = {
    ticker: cleanTicker,
    equityCategory: result.equityCategory,
    equityCategorySource: result.equityCategorySource,
    ...(resolvedPromptVersion ? { promptVersion: resolvedPromptVersion } : {}),
    currentPrice: stockContext?.priceContext?.currentPrice || null,
    currency: stockContext?.currency || 'USD',
    verdict: cleanVerdict,
    verdictSummary: cleanSummary,
    ...(resolvedInputSnapshot ? { inputSnapshot: resolvedInputSnapshot } : {}),
    ...(openrouterSummaryPre ? { openrouterUsage: openrouterSummaryPre } : {})
  };

  const stmt = dbInstance.prepare(`
    INSERT INTO ai_reports (
      user_id, portfolio_id, portfolio_name, report_type, report_title,
      ticker, equity_category, verdict, verdict_summary,
      model, provider, prompt, prompt_version, content, metadata, created_at
    )
    VALUES (?, 'watchlist', ?, 'WATCHLIST_STOCK_ANALYSIS', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
  `);

  const info = stmt.run(
    userId,
    `Watchlist (${cleanTicker})`,
    `Analisi AI ${cleanTicker} (${result.styleLabel || result.equityCategory || 'Stock'})`,
    cleanTicker,
    result.equityCategory ? String(result.equityCategory).trim().toUpperCase() : null,
    cleanVerdict,
    cleanSummary,
    result.model || STOCK_ANALYSIS_MODEL,
    result.provider || 'gemini',
    result.prompt || '',
    resolvedPromptVersion,
    result.message || '',
    JSON.stringify(metadata)
  );

  let finalOpenrouterUsage = openrouterSummaryPre;
  if (isOpenRouter) {
    try {
      const txRes = recordOpenRouterTransaction({
        dbInstance,
        userId,
        reportId: info.lastInsertRowid,
        batchJobId: openrouterContext.batchJobId || null,
        ticker: cleanTicker,
        operationType: openrouterContext.operationType || 'STOCK_ANALYSIS',
        requestedModel: reqModel,
        telemetry: mergedTelemetry || {},
        status: 'COMPLETED'
      });
      finalOpenrouterUsage = txRes.summary;
      metadata.openrouterUsage = finalOpenrouterUsage;
      dbInstance.prepare('UPDATE ai_reports SET metadata = ? WHERE id = ?').run(JSON.stringify(metadata), info.lastInsertRowid);
    } catch (txErr) {
      console.warn('[OpenRouter Monitor] Errore registrazione transazione report:', txErr.message);
    }
  }

  return {
    reportId: info.lastInsertRowid,
    verdict: cleanVerdict,
    verdictSummary: cleanSummary,
    promptVersion: resolvedPromptVersion,
    metadata,
    openrouterUsage: finalOpenrouterUsage
  };
}

/**
 * Creates one or more scheduled / queued stock AI analysis jobs pinned to `gemini-flash-latest`.
 * Multiple tickers are automatically staggered in time (`staggerSeconds`) to avoid rate-limit bursts.
 */
function createOrQueueStockSchedules({
  dbInstance = getDb(),
  userId,
  tickers = [],
  provider = null,
  model = null,
  frequency = 'ONCE',
  runHour = 22,
  runMinute = 0,
  dayOfWeek = null,
  delaySeconds = 0,
  staggerSeconds = 20,
  maxAttempts = 3,
  startAt = null,
  intervalMinutes = null
}) {
  const freq = VALID_FREQUENCIES.includes(String(frequency || '').toUpperCase())
    ? String(frequency).toUpperCase()
    : 'ONCE';

  const cleanTickers = Array.from(new Set(
    (Array.isArray(tickers) ? tickers : [tickers])
      .map(t => String(t || '').trim().toUpperCase())
      .filter(Boolean)
  ));

  if (cleanTickers.length === 0) {
    throw new Error('Seleziona almeno un ticker azionario da schedulare.');
  }

  const configured = getConfiguredStockAnalysisLlms(dbInstance, userId);
  const fallbackSlot = configured[0] || { provider: 'gemini', model: STOCK_ANALYSIS_MODEL };
  const resolvedModel = String(model || fallbackSlot.model || STOCK_ANALYSIS_MODEL).trim();
  const resolvedProvider = String(provider || fallbackSlot.provider || inferProviderForModel(resolvedModel, 'gemini')).trim().toLowerCase();

  let baseDate = new Date();
  let hasExplicitStart = false;
  if (startAt) {
    const parsedStart = (startAt instanceof Date) ? startAt : new Date(startAt);
    if (!isNaN(parsedStart.getTime())) {
      baseDate = parsedStart;
      hasExplicitStart = true;
    }
  }

  const hasIntervalMinutes = intervalMinutes !== null && intervalMinutes !== undefined && intervalMinutes !== '';
  const clampedIntervalMinutes = hasIntervalMinutes
    ? Math.min(MAX_BATCH_INTERVAL_MINUTES, Math.max(MIN_BATCH_INTERVAL_MINUTES, parseInt(intervalMinutes, 10) || MIN_BATCH_INTERVAL_MINUTES))
    : null;
  const effectiveStaggerSeconds = clampedIntervalMinutes !== null
    ? clampedIntervalMinutes * 60
    : Math.max(0, Number(staggerSeconds) || 0);

  const h = hasExplicitStart
    ? baseDate.getHours()
    : Math.min(23, Math.max(0, parseInt(runHour, 10) || 22));
  const m = hasExplicitStart
    ? baseDate.getMinutes()
    : Math.min(59, Math.max(0, parseInt(runMinute, 10) || 0));
  const dow = (dayOfWeek !== null && dayOfWeek !== undefined && dayOfWeek !== '')
    ? ((parseInt(dayOfWeek, 10) % 7) + 7) % 7
    : null;
  const maxAtt = Math.min(5, Math.max(1, parseInt(maxAttempts, 10) || 3));

  const created = [];

  const findActiveOnceStmt = dbInstance.prepare(`
    SELECT id FROM ai_stock_schedules
    WHERE user_id = ? AND ticker = ? AND frequency = 'ONCE' AND model = ?
      AND status IN ('PENDING', 'RETRY_WAIT')
    ORDER BY id DESC LIMIT 1
  `);
  const rearmOnceStmt = dbInstance.prepare(`
    UPDATE ai_stock_schedules
    SET provider = ?, enabled = 1, status = 'PENDING', attempts = 0, last_error = NULL,
        next_run_at = ?, updated_at = datetime('now', 'localtime')
    WHERE id = ?
  `);
  const insStmt = dbInstance.prepare(`
    INSERT INTO ai_stock_schedules (
      user_id, ticker, frequency, run_hour, run_minute, day_of_week,
      provider, model, status, attempts, max_attempts, next_run_at, enabled, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', 0, ?, ?, 1, datetime('now', 'localtime'), datetime('now', 'localtime'))
  `);

  cleanTickers.forEach((ticker, idx) => {
    let nextRunIso;
    if (freq === 'ONCE') {
      nextRunIso = computeNextRunIso({
        frequency: 'ONCE',
        delaySeconds: (Number(delaySeconds) || 0) + idx * effectiveStaggerSeconds,
        fromDate: baseDate
      });
    } else {
      const slotDate = new Date(computeNextRunIso({
        frequency: freq,
        runHour: h,
        runMinute: m,
        dayOfWeek: dow,
        fromDate: hasExplicitStart ? new Date(baseDate.getTime() - 60000) : baseDate
      }));
      // Stagger recurring items cleanly so batch runs stay paced
      slotDate.setSeconds(slotDate.getSeconds() + idx * (effectiveStaggerSeconds || 20));
      nextRunIso = slotDate.toISOString();
    }

    let rowId = null;
    if (freq === 'ONCE') {
      const existingOnce = findActiveOnceStmt.get(userId, ticker, resolvedModel);
      if (existingOnce) {
        rearmOnceStmt.run(resolvedProvider, nextRunIso, existingOnce.id);
        rowId = existingOnce.id;
      }
    }
    if (!rowId) {
      const info = insStmt.run(userId, ticker, freq, h, m, dow, resolvedProvider, resolvedModel, maxAtt, nextRunIso);
      rowId = info.lastInsertRowid;
    }
    const row = dbInstance.prepare('SELECT * FROM ai_stock_schedules WHERE id = ?').get(rowId);
    if (row) created.push(row);
  });

  return created;
}

/**
 * Resolves all eligible equities in the user's watchlist for batch scheduling.
 */
function getBatchWatchlistTickers(dbInstance, userId, userRole) {
  const data = getWatchlistEquitiesList(dbInstance, userId, userRole);
  const items = Array.isArray(data?.items) ? data.items : [];
  const watchlistOnly = items.filter(i => i.inWatchlist);
  const list = watchlistOnly.length > 0 ? watchlistOnly : items;
  return list.map(i => i.ticker);
}

/**
 * Executes a single schedule row and updates DB status + retry backoff or completion.
 */
async function executeScheduleRow(row, {
  dbInstance = getDb(),
  analyzerFn = null,
  contextBuilderFn = null
} = {}) {
  const ticker = String(row.ticker || '').trim().toUpperCase();
  const buildCtx = contextBuilderFn || ((t) => buildWatchlistStockContext({
    dbInstance,
    ticker: t,
    yahooFinance,
    marketService,
    userId: row.user_id || null,
    skipLive: false
  }));

  const runAnalysis = analyzerFn || (async ({ stockContext, userId, schedule }) => {
    const schedModel = String(schedule?.model || STOCK_ANALYSIS_MODEL).trim();
    const schedProvider = String(schedule?.provider || inferProviderForModel(schedModel, 'gemini')).trim().toLowerCase();
    const apiKey = resolveProviderApiKey(userId, schedProvider);
    return analyzeWatchlistStockWithAi({
      stockContext,
      model: schedModel,
      provider: schedProvider,
      apiKey,
      allowHeuristicFallback: false,
      reasoningEffort: 'medium',
      serviceTier: 'flex',
      isAsyncSchedule: true
    });
  });

  dbInstance.prepare(`
    UPDATE ai_stock_schedules
    SET status = 'RUNNING', updated_at = datetime('now', 'localtime')
    WHERE id = ?
  `).run(row.id);

  try {
    const schedModelLower = String(row.model || '').toLowerCase();
    const schedProviderLower = String(row.provider || '').toLowerCase();
    const batchMetaForSchedule = schedProviderLower === 'openrouter'
      ? evaluateBatchModeSupport(schedProviderLower, row.model || '')
      : null;

    // For Anthropic `:batch` models in scheduled queues where sync Flex is NOT discounted,
    // submit asynchronously via OpenRouter /api/v1/batches instead of paying 100% Standard tier.
    if (
      !analyzerFn &&
      batchMetaForSchedule?.supported &&
      !batchMetaForSchedule.supportsSyncFlex &&
      schedModelLower.endsWith(':batch') &&
      String(row.frequency || 'ONCE').toUpperCase() === 'ONCE'
    ) {
      const batchOut = await submitWatchlistBatchJob({
        dbInstance,
        userId: row.user_id,
        tickers: [ticker],
        provider: schedProviderLower,
        model: row.model,
        contextBuilderFn
      });
      if (batchOut?.batchJob?.id) {
        dbInstance.prepare(`
          UPDATE ai_stock_schedules
          SET batch_job_id = ?, status = 'COMPLETED', last_run_at = datetime('now', 'localtime'), last_error = NULL, updated_at = datetime('now', 'localtime')
          WHERE id = ?
        `).run(batchOut.batchJob.id, row.id);
        return {
          success: true,
          scheduleId: row.id,
          ticker,
          batchJobId: batchOut.batchJob.id,
          verdict: null
        };
      }
    }

    const stockContext = await buildCtx(ticker, row);
    const result = await runAnalysis({ stockContext, userId: row.user_id, schedule: row });
    if (!result || !result.message || !String(result.message).trim() || result.usedFallback) {
      throw new Error(result?.errorMessage || `Il modello LLM ${row.model || ''} non ha restituito una risposta valida.`);
    }

    const saved = saveWatchlistStockReport({
      dbInstance,
      userId: row.user_id,
      ticker,
      result,
      stockContext,
      openrouterContext: {
        operationType: 'STOCK_SCHEDULE',
        requestedModel: row.model || result.requestedModel || result.model,
        requestedTier: 'flex'
      }
    });

    const freq = String(row.frequency || 'ONCE').toUpperCase();
    if (freq === 'ONCE') {
      dbInstance.prepare(`
        UPDATE ai_stock_schedules
        SET status = 'COMPLETED',
            attempts = 0,
            last_run_at = datetime('now', 'localtime'),
            last_report_id = ?,
            last_verdict = ?,
            last_error = NULL,
            updated_at = datetime('now', 'localtime')
        WHERE id = ?
      `).run(saved.reportId, saved.verdict, row.id);
    } else {
      const nextIso = computeNextRunIso({
        frequency: freq,
        runHour: row.run_hour,
        runMinute: row.run_minute,
        dayOfWeek: row.day_of_week,
        fromDate: new Date()
      });
      dbInstance.prepare(`
        UPDATE ai_stock_schedules
        SET status = 'PENDING',
            attempts = 0,
            next_run_at = ?,
            last_run_at = datetime('now', 'localtime'),
            last_report_id = ?,
            last_verdict = ?,
            last_error = NULL,
            updated_at = datetime('now', 'localtime')
        WHERE id = ?
      `).run(nextIso, saved.reportId, saved.verdict, row.id);
    }

    return {
      success: true,
      scheduleId: row.id,
      ticker,
      reportId: saved.reportId,
      verdict: saved.verdict
    };
  } catch (err) {
    if (String(row.provider || '').trim().toLowerCase() === 'openrouter') {
      try {
        recordOpenRouterTransaction({
          dbInstance,
          userId: row.user_id,
          ticker,
          operationType: 'STOCK_SCHEDULE',
          requestedModel: row.model || 'openrouter',
          telemetry: {
            ...(err.openrouterTelemetry || {}),
            requestedServiceTier: err.openrouterTelemetry?.requestedServiceTier || 'flex'
          },
          status: 'FAILED',
          errorMessage: err.message
        });
      } catch {}
    }
    const nextAttempt = (Number(row.attempts) || 0) + 1;
    const maxAttempts = Number(row.max_attempts) || 3;
    const errMsg = String(err?.message || 'Errore sconosciuto motore AI').slice(0, 500);
    const isFatalConfigError = /(chiave api .* mancante|non è valida|api key|401|402|403|404|model .* not found|nessuna risposta|risposta vuota|non ha restituito)/i.test(errMsg);

    if (nextAttempt < maxAttempts && !isFatalConfigError) {
      const backoffMins = RETRY_DELAY_MINUTES[Math.min(nextAttempt - 1, RETRY_DELAY_MINUTES.length - 1)] || 10;
      const retryIso = new Date(Date.now() + backoffMins * 60 * 1000).toISOString();
      dbInstance.prepare(`
        UPDATE ai_stock_schedules
        SET status = 'RETRY_WAIT',
            attempts = ?,
            next_run_at = ?,
            last_run_at = datetime('now', 'localtime'),
            last_error = ?,
            updated_at = datetime('now', 'localtime')
        WHERE id = ?
      `).run(nextAttempt, retryIso, errMsg, row.id);
    } else {
      dbInstance.prepare(`
        UPDATE ai_stock_schedules
        SET status = 'FAILED',
            attempts = ?,
            last_run_at = datetime('now', 'localtime'),
            last_error = ?,
            updated_at = datetime('now', 'localtime')
        WHERE id = ?
      `).run(nextAttempt, errMsg, row.id);
    }

    return {
      success: false,
      scheduleId: row.id,
      ticker,
      error: errMsg,
      attempts: nextAttempt,
      maxAttempts
    };
  }
}

/**
 * Processes due scheduled stock AI analyses strictly one-by-one with pacing gaps.
 */
async function processDueStockAiSchedules({
  dbInstance = getDb(),
  maxJobsPerTick = 2,
  minGapMs = 15000,
  analyzerFn = null,
  contextBuilderFn = null
} = {}) {
  if (isQueueProcessing) {
    return { processed: 0, skipped: true, results: [] };
  }

  isQueueProcessing = true;
  const results = [];

  try {
    const nowIso = new Date().toISOString();
    const dueRows = dbInstance.prepare(`
      SELECT *
      FROM ai_stock_schedules
      WHERE enabled = 1
        AND status IN ('PENDING', 'RETRY_WAIT')
        AND (batch_job_id IS NULL OR batch_job_id = 0)
        AND next_run_at <= ?
      ORDER BY next_run_at ASC, id ASC
      LIMIT ?
    `).all(nowIso, Math.max(1, Number(maxJobsPerTick) || 2));

    for (let i = 0; i < dueRows.length; i++) {
      if (i > 0 && minGapMs > 0) {
        await new Promise(resolve => setTimeout(resolve, minGapMs));
      }
      const res = await executeScheduleRow(dueRows[i], {
        dbInstance,
        analyzerFn,
        contextBuilderFn
      });
      results.push(res);
    }
  } finally {
    isQueueProcessing = false;
  }

  return {
    processed: results.length,
    skipped: false,
    results
  };
}

/**
 * Manually triggers a single schedule row immediately (bypassing its next_run_at wait).
 */
async function runSingleStockScheduleNow({
  dbInstance = getDb(),
  scheduleId,
  userId = null,
  analyzerFn = null,
  contextBuilderFn = null
} = {}) {
  const row = dbInstance.prepare('SELECT * FROM ai_stock_schedules WHERE id = ?').get(scheduleId);
  if (!row) {
    const err = new Error('Schedulazione non trovata.');
    err.statusCode = 404;
    throw err;
  }
  if (userId !== null && row.user_id !== userId) {
    const err = new Error('Accesso negato a questa schedulazione.');
    err.statusCode = 403;
    throw err;
  }

  return executeScheduleRow(row, { dbInstance, analyzerFn, contextBuilderFn });
}

const VALID_BATCH_ACTIVE_STATUSES = ['SUBMITTED', 'VALIDATING', 'IN_PROGRESS'];

/**
 * Submits an asynchronous Batch request for one or more watchlist tickers to OpenRouter `/api/v1/batches`,
 * creating a persisted `ai_batch_jobs` booking so Stock History displays reserved tables immediately.
 * Automatically degrades to paced `service_tier: 'flex'` schedules if the selected provider/model
 * does not support `/api/v1/batches`.
 */
async function submitWatchlistBatchJob({
  dbInstance = getDb(),
  userId,
  tickers = [],
  provider = null,
  model = null,
  apiKey = null,
  frequency = 'ONCE',
  runHour = 22,
  runMinute = 15,
  dayOfWeek = null,
  contextBuilderFn = null,
  fetchFn = null
} = {}) {
  const cleanTickers = Array.from(new Set(
    (Array.isArray(tickers) ? tickers : [tickers])
      .map(t => String(t || '').trim().toUpperCase())
      .filter(Boolean)
  ));
  if (cleanTickers.length === 0) {
    throw new Error('Seleziona almeno un ticker azionario per la richiesta Batch.');
  }

  const configured = getConfiguredStockAnalysisLlms(dbInstance, userId);
  const fallbackSlot = configured[0] || { provider: 'gemini', model: STOCK_ANALYSIS_MODEL };
  const resolvedModelRaw = String(model || fallbackSlot.model || STOCK_ANALYSIS_MODEL).trim();
  const resolvedProvider = String(provider || fallbackSlot.provider || inferProviderForModel(resolvedModelRaw, 'gemini')).trim().toLowerCase();
  const batchCheck = evaluateBatchModeSupport(resolvedProvider, resolvedModelRaw);
  if (!batchCheck.supported) {
    const err = new Error(batchCheck.reason);
    err.statusCode = 400;
    err.code = 'BATCH_LLM_REQUIRED';
    throw err;
  }
  const orOpts = buildOpenRouterRequestOptions({ model: resolvedModelRaw, reasoningEffort: 'medium', isAsyncSchedule: true });
  const cleanModel = orOpts.model;
  const resolvedKey = resolveProviderApiKey(userId, resolvedProvider, apiKey);
  if (!resolvedKey) {
    const err = new Error(`Chiave API ${resolvedProvider.toUpperCase()} mancante per inviare il Batch.`);
    err.statusCode = 400;
    throw err;
  }

  const buildCtx = contextBuilderFn || ((t) => buildWatchlistStockContext({
    dbInstance,
    ticker: t,
    yahooFinance,
    marketService,
    userId,
    skipLive: false
  }));

  const items = [];
  const orRequests = [];
  for (let idx = 0; idx < cleanTickers.length; idx++) {
    const ticker = cleanTickers[idx];
    const ctx = await buildCtx(ticker);
    const built = buildWatchlistStockAnalysisPrompt(ctx, { dbInstance });
    const safeUser = String(userId || '0').toLowerCase().replace(/[^a-z0-9_-]/g, '') || '0';
    const safeTicker = String(ticker || 'asset').toLowerCase().replace(/[^a-z0-9_-]/g, '_') || 'asset';
    const customId = `ft_${safeUser}_${Date.now()}_${idx}_${safeTicker}`.slice(0, 64);
    const systemText = `Sei "FolioTrack AI Advisor", analista azionario istituzionale senior indipendente e rigorosamente neutrale (privo di bias rialzista). Esegui un'analisi fondamentale e valutativa bilanciata in lingua ITALIANA (${built.equityCategory}) rispettando fedelmente disciplina Step 0 e Matrice Bear/Base/Bull. Nella tabella Bear/Base/Bull scrivi in Fair Value Stimato solo il singolo numero con valuta (senza ~, ≈ o note) e negli scarti negativi usa sempre e solo il meno ASCII "-" attaccato alla cifra (es. -30,05%, mai −).`;
    items.push({
      customId,
      ticker,
      equityCategory: built.equityCategory,
      equityCategorySource: built.equityCategorySource,
      styleLabel: built.styleLabel,
      promptVersion: built.promptVersion || null,
      currentPrice: ctx?.priceContext?.currentPrice || null,
      currency: ctx?.currency || 'USD',
      prompt: built.prompt,
      inputSnapshot: built.inputSnapshot || null,
      status: 'PENDING',
      reportId: null
    });
    const reqBody = {
      messages: [
        { role: 'system', content: systemText },
        { role: 'user', content: built.prompt }
      ],
      temperature: 0.3,
      usage: { include: true }
    };
    if (orOpts.maxTokens) reqBody.max_tokens = orOpts.maxTokens;
    if (orOpts.reasoning) reqBody.reasoning = orOpts.reasoning;
    orRequests.push({ custom_id: customId, body: reqBody });
  }

  // OpenRouter Batch API submission when provider === 'openrouter'
  if (resolvedProvider === 'openrouter') {
    const httpFetch = fetchFn || global.fetch;
    try {
      const batchRes = await httpFetch('https://openrouter.ai/api/v1/batches', {
        signal: AbortSignal.timeout(30000),
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${resolvedKey}`,
          'HTTP-Referer': 'https://foliotrack.app',
          'X-Title': 'FolioTrack NG'
        },
        body: JSON.stringify({
          endpoint: '/v1/chat/completions',
          model: cleanModel,
          completion_window: '24h',
          requests: orRequests
        })
      });

      if (batchRes.ok) {
        const batchData = await batchRes.json();
        const extId = batchData?.id || batchData?.data?.id || null;
        if (extId) {
          const batchInfo = dbInstance.prepare(`
            INSERT INTO ai_batch_jobs (user_id, provider, model, external_batch_id, status, request_count, items_json, created_at, updated_at)
            VALUES (?, 'openrouter', ?, ?, 'SUBMITTED', ?, ?, datetime('now', 'localtime'), datetime('now', 'localtime'))
          `).run(userId, cleanModel, String(extId), items.length, JSON.stringify(items));

          const batchJob = dbInstance.prepare('SELECT * FROM ai_batch_jobs WHERE id = ?').get(batchInfo.lastInsertRowid);
          return {
            mode: 'OPENROUTER_BATCH',
            batchJob,
            schedules: [],
            count: items.length
          };
        }
      } else {
        const errBody = await batchRes.text().catch(() => '');
        let parsedMsg = errBody;
        try {
          const j = JSON.parse(errBody);
          parsedMsg = j?.error?.message || j?.message || errBody;
        } catch {}
        const batchErr = new Error(`OpenRouter Batch API (${batchRes.status}): ${parsedMsg || 'Richiesta Batch rifiutata'}`);
        batchErr.statusCode = batchRes.status >= 400 && batchRes.status < 500 ? 400 : 502;
        if (resolvedModelRaw.toLowerCase().endsWith(':batch') || !batchCheck.supportsSyncFlex) {
          throw batchErr;
        }
        console.warn('[AI Batch] OpenRouter /batches non-OK, fallback a coda flex:', batchErr.message);
      }
    } catch (err) {
      if (err.statusCode === 400 || err.statusCode === 502 || resolvedModelRaw.toLowerCase().endsWith(':batch') || !batchCheck.supportsSyncFlex) {
        throw err;
      }
      console.warn('[AI Batch] OpenRouter /batches unavailable, falling back to async flex queue:', err.message);
    }
  }

  // Graceful fallback (or Gemini / non-batch providers): paced async flex queue that also shows reserved cards in history
  const createdSchedules = createOrQueueStockSchedules({
    dbInstance,
    userId,
    tickers: cleanTickers,
    provider: resolvedProvider,
    model: cleanModel,
    frequency,
    runHour,
    runMinute,
    dayOfWeek,
    delaySeconds: 2,
    staggerSeconds: 20
  });

  return {
    mode: 'ASYNC_FLEX_QUEUE',
    batchJob: null,
    schedules: createdSchedules,
    count: createdSchedules.length
  };
}

/**
 * Polls non-terminal OpenRouter Batch jobs and archives completed stock analyses into `ai_reports`.
 */
async function pollPendingBatchJobs({
  dbInstance = getDb(),
  userId = null,
  fetchFn = null
} = {}) {
  const httpFetch = fetchFn || global.fetch;
  const activeJobs = userId !== null
    ? dbInstance.prepare(`SELECT * FROM ai_batch_jobs WHERE user_id = ? AND status IN ('SUBMITTED', 'VALIDATING', 'IN_PROGRESS') ORDER BY id ASC`).all(userId)
    : dbInstance.prepare(`SELECT * FROM ai_batch_jobs WHERE status IN ('SUBMITTED', 'VALIDATING', 'IN_PROGRESS') ORDER BY id ASC`).all();

  const summary = { checked: activeJobs.length, completed: 0, archivedReports: 0 };
  if (activeJobs.length === 0) return summary;

  for (const job of activeJobs) {
    if (!job.external_batch_id) continue;
    const apiKey = resolveProviderApiKey(job.user_id, job.provider);
    if (!apiKey) continue;

    try {
      const res = await httpFetch(`https://openrouter.ai/api/v1/batches/${encodeURIComponent(job.external_batch_id)}`, {
        signal: AbortSignal.timeout(20000),
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'HTTP-Referer': 'https://foliotrack.app',
          'X-Title': 'FolioTrack NG'
        }
      });
      if (!res.ok) continue;

      const data = await res.json();
      const rawStatus = String(data?.status || data?.data?.status || '').toUpperCase();
      let items = [];
      try { items = JSON.parse(job.items_json || '[]'); } catch { items = []; }

      if (rawStatus === 'COMPLETED') {
        let outputRows = Array.isArray(data?.results)
          ? data.results
          : (Array.isArray(data?.data?.results) ? data.data.results : []);

        if (outputRows.length === 0) {
          try {
            const resItems = await httpFetch(`https://openrouter.ai/api/v1/batches/${encodeURIComponent(job.external_batch_id)}/results?limit=100`, {
              signal: AbortSignal.timeout(20000),
              headers: { Authorization: `Bearer ${apiKey}` }
            });
            if (resItems.ok) {
              const paged = await resItems.json();
              outputRows = Array.isArray(paged?.results) ? paged.results : (Array.isArray(paged?.data) ? paged.data : []);
            }
          } catch {}
        }

        const itemMap = new Map(items.map(it => [it.customId, it]));
        for (const entry of outputRows) {
          const cid = entry?.custom_id || entry?.customId;
          const item = itemMap.get(cid);
          if (!item || item.reportId) continue;

          const body = entry?.response?.body || entry?.body || entry?.result || entry;
          const text = body?.choices?.[0]?.message?.content || body?.message?.content || '';
          if (!text) continue;

          const rawUsage = body?.usage || entry?.usage || entry?.response?.usage || null;
          const inlineCost = rawUsage?.cost ?? body?.total_cost ?? entry?.total_cost ?? entry?.cost ?? null;
          const normalizedUsage = rawUsage || (inlineCost !== null ? { cost: inlineCost } : null);
          if (normalizedUsage && inlineCost !== null && normalizedUsage.cost === undefined) {
            normalizedUsage.cost = inlineCost;
          }

          const saved = saveWatchlistStockReport({
            dbInstance,
            userId: job.user_id,
            ticker: item.ticker,
            result: {
              provider: job.provider,
              model: body?.model || job.model,
              requestedModel: job.model,
              telemetry: {
                generationId: body?.id || entry?.id || null,
                model: body?.model || job.model,
                requestedModel: job.model,
                upstreamProvider: body?.provider || null,
                requestedServiceTier: 'batch',
                servedServiceTier: body?.service_tier || 'batch',
                usage: normalizedUsage
              },
              equityCategory: item.equityCategory,
              equityCategorySource: item.equityCategorySource,
              styleLabel: item.styleLabel,
              promptVersion: item.promptVersion || null,
              prompt: item.prompt,
              inputSnapshot: item.inputSnapshot || null,
              message: text
            },
            stockContext: {
              equityCategory: item.equityCategory,
              equityCategorySource: item.equityCategorySource,
              currency: item.currency || 'USD',
              priceContext: { currentPrice: item.currentPrice || null }
            },
            openrouterContext: {
              operationType: 'STOCK_BATCH',
              batchJobId: job.id,
              requestedModel: job.model,
              requestedTier: 'batch'
            }
          });
          item.status = 'COMPLETED';
          item.reportId = saved.reportId;
          item.verdict = saved.verdict;
          summary.archivedReports += 1;
        }

        dbInstance.prepare(`
          UPDATE ai_batch_jobs
          SET status = 'COMPLETED', items_json = ?, completed_at = datetime('now', 'localtime'), updated_at = datetime('now', 'localtime')
          WHERE id = ?
        `).run(JSON.stringify(items), job.id);
        summary.completed += 1;

        // Immediately backfill authoritative cost via /api/v1/generation for any archived item missing inline batch cost
        try {
          await verifyPendingTransactions({
            dbInstance,
            userId: job.user_id,
            apiKey,
            fetchFn: httpFetch,
            limit: Math.max(10, items.length)
          });
        } catch {}
      } else if (['FAILED', 'EXPIRED', 'CANCELLED'].includes(rawStatus)) {
        const errMsg = data?.error?.message || data?.last_error || `Batch terminato con stato ${rawStatus}`;
        dbInstance.prepare(`
          UPDATE ai_batch_jobs
          SET status = ?, last_error = ?, updated_at = datetime('now', 'localtime')
          WHERE id = ?
        `).run(rawStatus, String(errMsg).slice(0, 500), job.id);
      } else if ([...VALID_BATCH_ACTIVE_STATUSES, 'FINALIZING'].includes(rawStatus)) {
        const mappedStatus = rawStatus === 'FINALIZING' ? 'IN_PROGRESS' : rawStatus;
        if (mappedStatus !== job.status) {
          dbInstance.prepare(`
            UPDATE ai_batch_jobs
            SET status = ?, updated_at = datetime('now', 'localtime')
            WHERE id = ?
          `).run(mappedStatus, job.id);
        }
      }
    } catch (err) {
      console.warn(`[AI Batch Poll] Errore polling batch #${job.id}:`, err.message);
    }
  }

  return summary;
}

/**
 * Returns active pending/reserved Batch and Scheduled Stock Analysis items so the UI
 * can render reserved "prenotata" sensitivity tables in Stock Analysis History before completion.
 */
function getReservedStockBatchAnalyses(dbInstance = getDb(), userId, filters = {}) {
  const tickerFilter = filters.ticker && filters.ticker !== 'ALL' ? String(filters.ticker).trim().toUpperCase() : null;
  const catFilter = filters.equityCategory && filters.equityCategory !== 'ALL' ? String(filters.equityCategory).trim().toUpperCase() : null;
  const qFilter = filters.q ? String(filters.q).trim().toLowerCase() : '';

  const assetMetaStmt = dbInstance.prepare('SELECT currentPrice, currency, equityCategory FROM assets WHERE UPPER(ticker) = ?');
  const reserved = [];
  const seenKeys = new Set();

  // 1. Active OpenRouter Batch Jobs
  const batchJobs = dbInstance.prepare(`
    SELECT * FROM ai_batch_jobs
    WHERE user_id = ? AND status IN ('SUBMITTED', 'VALIDATING', 'IN_PROGRESS')
    ORDER BY id DESC
  `).all(userId);

  for (const job of batchJobs) {
    let items = [];
    try { items = JSON.parse(job.items_json || '[]'); } catch { items = []; }
    for (const item of items) {
      if (item.status === 'COMPLETED' || item.reportId) continue;
      const t = String(item.ticker || '').trim().toUpperCase();
      if (!t) continue;
      const cat = String(item.equityCategory || '').trim().toUpperCase() || null;
      if (tickerFilter && t !== tickerFilter) continue;
      if (catFilter && cat !== catFilter) continue;
      if (qFilter && !(`${t} ${job.model} batch ${job.external_batch_id || ''}`).toLowerCase().includes(qFilter)) continue;

      seenKeys.add(`BATCH:${job.id}:${t}`);
      reserved.push({
        reservationId: `batch-${job.id}-${t}`,
        reservationType: 'BATCH',
        batchJobId: job.id,
        externalBatchId: job.external_batch_id || null,
        ticker: t,
        equity_category: cat,
        prompt_version: item.promptVersion || (item.inputSnapshot && item.inputSnapshot.promptVersion) || (cat ? resolvePromptVersion(cat, dbInstance)?.versionTag : null) || null,
        model: job.model,
        provider: job.provider,
        status: job.status,
        created_at: job.created_at,
        currentPrice: item.currentPrice || null,
        currency: item.currency || 'USD',
        prompt: item.prompt || ''
      });
    }
  }

  // 2. Active pending/running queued schedules (e.g., async ONCE / scheduled batch fallback)
  const schedRows = dbInstance.prepare(`
    SELECT * FROM ai_stock_schedules
    WHERE user_id = ? AND enabled = 1 AND status IN ('PENDING', 'RUNNING', 'RETRY_WAIT')
    ORDER BY next_run_at ASC, id DESC
  `).all(userId);

  for (const s of schedRows) {
    const t = String(s.ticker || '').trim().toUpperCase();
    if (!t) continue;
    if (s.batch_job_id && seenKeys.has(`BATCH:${s.batch_job_id}:${t}`)) continue;
    const asset = assetMetaStmt.get(t);
    const cat = asset?.equityCategory ? String(asset.equityCategory).trim().toUpperCase() : null;
    if (tickerFilter && t !== tickerFilter) continue;
    if (catFilter && cat !== catFilter) continue;
    if (qFilter && !(`${t} ${s.model} batch coda`).toLowerCase().includes(qFilter)) continue;

    reserved.push({
      reservationId: `sched-${s.id}`,
      reservationType: 'SCHEDULE',
      scheduleId: s.id,
      ticker: t,
      equity_category: cat,
      prompt_version: cat ? (resolvePromptVersion(cat, dbInstance)?.versionTag || null) : null,
      model: s.model,
      provider: s.provider,
      status: s.status,
      frequency: s.frequency,
      created_at: s.created_at,
      scheduled_for: s.next_run_at,
      currentPrice: asset?.currentPrice || null,
      currency: asset?.currency || 'USD'
    });
  }

  return reserved;
}

module.exports = {
  STOCK_ANALYSIS_MODEL,
  VALID_FREQUENCIES,
  RETRY_DELAY_MINUTES,
  MIN_BATCH_INTERVAL_MINUTES,
  MAX_BATCH_INTERVAL_MINUTES,
  STOCK_RATINGS,
  computeNextRunIso,
  saveWatchlistStockReport,
  createOrQueueStockSchedules,
  getBatchWatchlistTickers,
  executeScheduleRow,
  processDueStockAiSchedules,
  runSingleStockScheduleNow,
  submitWatchlistBatchJob,
  pollPendingBatchJobs,
  getReservedStockBatchAnalyses
};
