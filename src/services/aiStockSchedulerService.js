/**
 * Background Scheduler & Paced Queue Engine for Watchlist Stock AI Analyses.
 * Uses dedicated high-precision Gemini model (`gemini-flash-latest`), staggered execution,
 * and automatic retry backoff to avoid API rate limits and engine timeouts.
 */

const { getDb } = require('../db');
const yahooFinance = require('./yahooFinance');
const marketService = require('./marketService');
const { DEFAULT_STOCK_ANALYSIS_MODEL, analyzeWatchlistStockWithAi } = require('./aiService');
const {
  resolveProviderApiKey,
  getConfiguredStockAnalysisLlms,
  inferProviderForModel
} = require('../utils/aiModelsCatalog');
const {
  STOCK_RATINGS,
  normalizeStockRating,
  extractStockAnalysisVerdict,
  getWatchlistEquitiesList,
  buildWatchlistStockContext
} = require('../utils/watchlistAiPrompt');

const STOCK_ANALYSIS_MODEL = DEFAULT_STOCK_ANALYSIS_MODEL || 'gemini-flash-latest';
const VALID_FREQUENCIES = ['ONCE', 'DAILY', 'WEEKLY', 'MONTHLY'];
const RETRY_DELAY_MINUTES = [2, 5, 15];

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
function saveWatchlistStockReport({ dbInstance = getDb(), userId, ticker, result, stockContext }) {
  const cleanTicker = String(ticker || '').trim().toUpperCase();
  const parsedVerdict = extractStockAnalysisVerdict(result?.message || '', stockContext);
  const cleanVerdict = normalizeStockRating(parsedVerdict.verdict) || parsedVerdict.verdict;
  const cleanSummary = parsedVerdict.verdictSummary;
  const metadata = {
    ticker: cleanTicker,
    equityCategory: result.equityCategory,
    equityCategorySource: result.equityCategorySource,
    currentPrice: stockContext?.priceContext?.currentPrice || null,
    currency: stockContext?.currency || 'USD',
    verdict: cleanVerdict,
    verdictSummary: cleanSummary
  };

  const stmt = dbInstance.prepare(`
    INSERT INTO ai_reports (
      user_id, portfolio_id, portfolio_name, report_type, report_title,
      ticker, equity_category, verdict, verdict_summary,
      model, provider, prompt, content, metadata, created_at
    )
    VALUES (?, 'watchlist', ?, 'WATCHLIST_STOCK_ANALYSIS', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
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
    result.message || '',
    JSON.stringify(metadata)
  );

  return {
    reportId: info.lastInsertRowid,
    verdict: cleanVerdict,
    verdictSummary: cleanSummary,
    metadata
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
  maxAttempts = 3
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

  const h = Math.min(23, Math.max(0, parseInt(runHour, 10) || 22));
  const m = Math.min(59, Math.max(0, parseInt(runMinute, 10) || 0));
  const dow = (dayOfWeek !== null && dayOfWeek !== undefined && dayOfWeek !== '')
    ? ((parseInt(dayOfWeek, 10) % 7) + 7) % 7
    : null;
  const maxAtt = Math.min(5, Math.max(1, parseInt(maxAttempts, 10) || 3));

  const created = [];
  const now = new Date();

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
        delaySeconds: (Number(delaySeconds) || 0) + idx * Math.max(0, Number(staggerSeconds) || 0),
        fromDate: now
      });
    } else {
      const slotDate = new Date(computeNextRunIso({
        frequency: freq,
        runHour: h,
        runMinute: m,
        dayOfWeek: dow,
        fromDate: now
      }));
      // Stagger recurring items cleanly so batch runs stay paced
      slotDate.setSeconds(slotDate.getSeconds() + idx * Math.max(0, Number(staggerSeconds) || 20));
      nextRunIso = slotDate.toISOString();
    }

    const info = insStmt.run(userId, ticker, freq, h, m, dow, resolvedProvider, resolvedModel, maxAtt, nextRunIso);
    const row = dbInstance.prepare('SELECT * FROM ai_stock_schedules WHERE id = ?').get(info.lastInsertRowid);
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
    const stockContext = await buildCtx(ticker, row);
    const result = await runAnalysis({ stockContext, userId: row.user_id, schedule: row });

    const saved = saveWatchlistStockReport({
      dbInstance,
      userId: row.user_id,
      ticker,
      result,
      stockContext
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
    const nextAttempt = (Number(row.attempts) || 0) + 1;
    const maxAttempts = Number(row.max_attempts) || 3;
    const errMsg = String(err?.message || 'Errore sconosciuto motore AI').slice(0, 500);

    if (nextAttempt < maxAttempts) {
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

module.exports = {
  STOCK_ANALYSIS_MODEL,
  VALID_FREQUENCIES,
  RETRY_DELAY_MINUTES,
  STOCK_RATINGS,
  computeNextRunIso,
  saveWatchlistStockReport,
  createOrQueueStockSchedules,
  getBatchWatchlistTickers,
  executeScheduleRow,
  processDueStockAiSchedules,
  runSingleStockScheduleNow
};
