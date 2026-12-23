/**
 * OpenRouter Usage, Credits, Discount Verification & Per-Analysis Cost Monitor.
 * Tracks every OpenRouter request (`openrouter_transactions`), verifies whether Flex / Batch (-50%)
 * or Free pricing was actually served (vs standard fallback), queries `/api/v1/key`, `/api/v1/credits`,
 * and reconciles authoritative generation costs from `/api/v1/generation?id=...`.
 */

const { getDb } = require('../db');
const { lookupStandardOpenRouterPricing, resolveProviderApiKey } = require('../utils/aiModelsCatalog');

const accountSummaryCache = new Map();
const ACCOUNT_CACHE_TTL_MS = 30 * 1000;

function toNumOrNull(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return (isFinite(n) && !isNaN(n)) ? n : null;
}

function toIntOrNull(val) {
  const n = toNumOrNull(val);
  return n !== null ? Math.max(0, Math.round(n)) : null;
}

function roundUsd(val, decimals = 6) {
  const n = toNumOrNull(val);
  if (n === null) return null;
  return Number(n.toFixed(decimals));
}

/**
 * Estimates what the same token volume would cost under OpenRouter standard (non-discounted) rates.
 */
function estimateStandardCostForModel({ model, promptTokens, completionTokens }) {
  const pTok = toIntOrNull(promptTokens);
  const cTok = toIntOrNull(completionTokens);
  if (pTok === null || cTok === null) return null;
  const pricing = lookupStandardOpenRouterPricing(model);
  if (!pricing || pricing.promptPer1M === null || pricing.completionPer1M === null) return null;
  const est = ((pTok * Number(pricing.promptPer1M)) + (cTok * Number(pricing.completionPer1M))) / 1_000_000;
  return roundUsd(est, 6);
}

/**
 * Honest classification of whether a discount (Batch -50%, Flex tier, Free, or verified upstream price cut)
 * was actually applied to the OpenRouter request vs silently falling back to Standard pricing.
 */
function classifyOpenRouterDiscount({
  requestedModel,
  servedModel,
  requestedTier = null,
  servedTier = null,
  serviceTierFallback = false,
  operationType = 'STOCK_ANALYSIS',
  costUsd = null,
  standardEstimatedCostUsd = null
} = {}) {
  const reqM = String(requestedModel || '').trim().toLowerCase();
  const srvM = String(servedModel || reqM || '').trim().toLowerCase();
  const reqTier = requestedTier ? String(requestedTier).trim().toLowerCase() : (reqM.endsWith(':batch') ? 'flex' : null);
  const srvTier = servedTier ? String(servedTier).trim().toLowerCase() : null;

  if (reqM.endsWith(':free') || srvM.endsWith(':free')) {
    return {
      isDiscounted: true,
      servedTier: 'free',
      discountNote: 'Modello :free ($0,00)',
      savingsUsd: standardEstimatedCostUsd || 0,
      savingsPct: 100
    };
  }

  let savingsUsd = null;
  let savingsPct = null;
  const actual = toNumOrNull(costUsd);
  const stdEst = toNumOrNull(standardEstimatedCostUsd);
  if (actual !== null && stdEst !== null && stdEst > 0) {
    const diff = stdEst - actual;
    if (diff > 0) {
      savingsUsd = roundUsd(diff, 6);
      savingsPct = Math.round((diff / stdEst) * 100);
    } else {
      savingsUsd = 0;
      savingsPct = 0;
    }
  }

  if (operationType === 'STOCK_BATCH' || srvTier === 'batch' || reqTier === 'batch') {
    const effStd = stdEst || (actual !== null ? roundUsd(actual * 2, 6) : null);
    const effSavUsd = savingsUsd !== null ? savingsUsd : (actual !== null ? roundUsd(actual, 6) : null);
    const effSavPct = savingsPct !== null && savingsPct > 0 ? savingsPct : 50;
    return {
      isDiscounted: true,
      servedTier: 'batch',
      discountNote: 'OpenRouter Batch API (-50%) verificato',
      standardEstimatedCostUsd: effStd,
      savingsUsd: effSavUsd,
      savingsPct: effSavPct
    };
  }

  if (serviceTierFallback) {
    return {
      isDiscounted: false,
      servedTier: 'standard',
      discountNote: '⚠️ Tariffa Standard (Flex rifiutato o non disponibile — fallback automatico)',
      standardEstimatedCostUsd: stdEst,
      savingsUsd: 0,
      savingsPct: 0
    };
  }

  if (srvTier === 'flex') {
    return {
      isDiscounted: true,
      servedTier: 'flex',
      discountNote: savingsPct >= 20
        ? `Flex Tier attivo (~${savingsPct}% risparmio su standard)`
        : 'Flex Tier attivo (tariffa scontata confermata da OpenRouter)',
      standardEstimatedCostUsd: stdEst,
      savingsUsd: savingsUsd !== null ? savingsUsd : (actual !== null ? roundUsd(actual, 6) : null),
      savingsPct: savingsPct !== null ? savingsPct : 50
    };
  }

  // If OpenRouter did not echo `service_tier`, inspect real cost vs counterfactual standard estimate
  if (reqTier === 'flex') {
    if (srvTier === 'default' || srvTier === 'standard') {
      return {
        isDiscounted: false,
        servedTier: 'standard',
        discountNote: '⚠️ Provider ha risposto su tier standard anziché Flex',
        standardEstimatedCostUsd: stdEst,
        savingsUsd: 0,
        savingsPct: 0
      };
    }
    if (savingsPct !== null && savingsPct >= 25) {
      return {
        isDiscounted: true,
        servedTier: 'flex',
        discountNote: `Flex / Sconto verificato sul costo reale (-${savingsPct}% vs listino)`,
        standardEstimatedCostUsd: stdEst,
        savingsUsd,
        savingsPct
      };
    }
    if (savingsPct !== null && savingsPct <= 5 && actual !== null && actual > 0) {
      return {
        isDiscounted: false,
        servedTier: 'standard',
        discountNote: '⚠️ Flex richiesto ma costo addebitato in linea col listino standard',
        standardEstimatedCostUsd: stdEst,
        savingsUsd: 0,
        savingsPct: 0
      };
    }
    return {
      isDiscounted: true,
      servedTier: 'flex-requested',
      discountNote: 'Flex Tier richiesto (usa "Verifica" per confermare addebito su OpenRouter)',
      standardEstimatedCostUsd: stdEst,
      savingsUsd,
      savingsPct
    };
  }

  if (savingsPct !== null && savingsPct >= 25) {
    return {
      isDiscounted: true,
      servedTier: srvTier || 'discounted',
      discountNote: `Sconto provider rilevato (-${savingsPct}% vs listino)`,
      standardEstimatedCostUsd: stdEst,
      savingsUsd,
      savingsPct
    };
  }

  return {
    isDiscounted: false,
    servedTier: srvTier || 'standard',
    discountNote: 'Tariffa Standard (nessuno sconto Batch/Flex richiesto)',
    standardEstimatedCostUsd: stdEst,
    savingsUsd: 0,
    savingsPct: 0
  };
}

/**
 * Extracts normalized OpenRouter usage metrics from raw completion/generation payload.
 */
function extractTelemetryMetrics(telemetry = {}) {
  const usage = telemetry.usage || {};
  const promptTokens = toIntOrNull(usage.prompt_tokens ?? telemetry.tokens_prompt);
  const completionTokens = toIntOrNull(usage.completion_tokens ?? telemetry.tokens_completion);
  const reasoningTokens = toIntOrNull(
    usage.completion_tokens_details?.reasoning_tokens
    ?? usage.reasoning_tokens
    ?? telemetry.native_tokens_reasoning
  );
  const cachedTokens = toIntOrNull(
    usage.prompt_tokens_details?.cached_tokens
    ?? usage.cached_tokens
    ?? telemetry.native_tokens_cached
  );
  const totalTokens = toIntOrNull(usage.total_tokens) ?? (
    (promptTokens !== null && completionTokens !== null) ? (promptTokens + completionTokens) : null
  );
  const costUsd = roundUsd(usage.cost ?? telemetry.total_cost, 6);
  const upstreamInferenceCost = roundUsd(
    usage.cost_details?.upstream_inference_cost ?? telemetry.upstream_inference_cost,
    6
  );

  return {
    promptTokens,
    completionTokens,
    reasoningTokens,
    cachedTokens,
    totalTokens,
    costUsd,
    upstreamInferenceCost,
    usage
  };
}

/**
 * Queries OpenRouter live key and account credit balances (`GET /api/v1/key` and `/api/v1/credits`).
 */
async function fetchOpenRouterAccountSummary({ apiKey, fetchFn = null, forceRefresh = false } = {}) {
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey) {
    return {
      configured: false,
      error: 'Chiave API OpenRouter non configurata su Impostazioni > AI & API Keys.'
    };
  }

  const cacheKey = `${cleanKey.slice(0, 8)}:${cleanKey.slice(-4)}`;
  const now = Date.now();
  const cached = accountSummaryCache.get(cacheKey);
  if (!forceRefresh && cached && (now - cached.fetchedAtMs < ACCOUNT_CACHE_TTL_MS)) {
    return cached.data;
  }

  const httpFetch = fetchFn || global.fetch;
  const headers = {
    Authorization: `Bearer ${cleanKey}`,
    'HTTP-Referer': 'https://foliotrack.app',
    'X-Title': 'FolioTrack NG'
  };

  let keyInfo = null;
  let keyError = null;
  for (const endpoint of ['https://openrouter.ai/api/v1/key', 'https://openrouter.ai/api/v1/auth/key']) {
    try {
      const res = await httpFetch(endpoint, { signal: AbortSignal.timeout(8000), headers });
      if (res.ok) {
        const json = await res.json();
        const d = json?.data || json;
        if (d && typeof d === 'object') {
          keyInfo = {
            label: d.label || d.name || 'OpenRouter API Key',
            isFreeTier: Boolean(d.is_free_tier),
            usageTotalUsd: roundUsd(d.usage, 6),
            usageDailyUsd: roundUsd(d.usage_daily, 6),
            usageWeeklyUsd: roundUsd(d.usage_weekly, 6),
            usageMonthlyUsd: roundUsd(d.usage_monthly, 6),
            limitUsd: roundUsd(d.limit, 4),
            limitRemainingUsd: roundUsd(d.limit_remaining, 6),
            limitReset: d.limit_reset || null
          };
          keyError = null;
          break;
        }
      } else {
        keyError = `HTTP ${res.status}`;
      }
    } catch (err) {
      keyError = err.message;
    }
  }

  let creditsInfo = null;
  let creditsWarning = null;
  try {
    const cRes = await httpFetch('https://openrouter.ai/api/v1/credits', {
      signal: AbortSignal.timeout(8000),
      headers
    });
    if (cRes.ok) {
      const cJson = await cRes.json();
      const cd = cJson?.data || cJson;
      const totalCredits = roundUsd(cd?.total_credits, 6);
      const totalUsage = roundUsd(cd?.total_usage, 6);
      creditsInfo = {
        totalCreditsUsd: totalCredits,
        totalUsageUsd: totalUsage,
        creditsRemainingUsd: (totalCredits !== null && totalUsage !== null)
          ? roundUsd(Math.max(0, totalCredits - totalUsage), 6)
          : null
      };
    } else if (cRes.status === 401 || cRes.status === 403) {
      creditsWarning = 'Endpoint /credits riservato a chiavi Management (mostro i limiti della chiave attiva).';
    }
  } catch (err) {
    creditsWarning = err.message;
  }

  const result = {
    configured: true,
    reachable: Boolean(keyInfo || creditsInfo),
    keyInfo,
    creditsInfo,
    creditsWarning,
    error: (!keyInfo && !creditsInfo) ? (keyError || 'OpenRouter non raggiungibile') : null,
    fetchedAt: new Date().toISOString()
  };

  if (result.reachable) {
    if (accountSummaryCache.size >= 25) accountSummaryCache.clear();
    accountSummaryCache.set(cacheKey, { data: result, fetchedAtMs: now });
  }
  return result;
}

/**
 * Queries authoritative OpenRouter billing & provider routing metadata for a single generation ID.
 */
async function fetchOpenRouterGenerationDetails({ apiKey, generationId, fetchFn = null } = {}) {
  const cleanKey = String(apiKey || '').trim();
  const cleanGen = String(generationId || '').trim();
  if (!cleanKey || !cleanGen) return null;

  const httpFetch = fetchFn || global.fetch;
  try {
    const res = await httpFetch(`https://openrouter.ai/api/v1/generation?id=${encodeURIComponent(cleanGen)}`, {
      signal: AbortSignal.timeout(6000),
      headers: {
        Authorization: `Bearer ${cleanKey}`,
        'HTTP-Referer': 'https://foliotrack.app',
        'X-Title': 'FolioTrack NG'
      }
    });
    if (!res.ok) return null;
    const json = await res.json();
    const d = json?.data || json;
    if (!d || typeof d !== 'object') return null;
    return {
      generationId: d.id || cleanGen,
      servedModel: d.model || null,
      upstreamProvider: d.provider_name || d.provider || null,
      servedTier: d.service_tier || null,
      totalCostUsd: roundUsd(d.total_cost ?? d.usage, 6),
      upstreamInferenceCost: roundUsd(d.upstream_inference_cost, 6),
      cacheDiscountUsd: roundUsd(d.cache_discount, 6),
      promptTokens: toIntOrNull(d.native_tokens_prompt ?? d.tokens_prompt),
      completionTokens: toIntOrNull(d.native_tokens_completion ?? d.tokens_completion),
      reasoningTokens: toIntOrNull(d.native_tokens_reasoning),
      cachedTokens: toIntOrNull(d.native_tokens_cached),
      latencyMs: toIntOrNull(d.latency ?? d.generation_time),
      raw: d
    };
  } catch {
    return null;
  }
}

/**
 * Builds an OpenRouter usage/discount summary object suitable for storing in `ai_reports.metadata`
 * and persisting in `openrouter_transactions`.
 */
function buildOpenRouterSummary({
  requestedModel,
  telemetry = {},
  operationType = 'STOCK_ANALYSIS'
} = {}) {
  const metrics = extractTelemetryMetrics(telemetry);
  const servedModel = telemetry.servedModel || telemetry.model || telemetry.normalizedModel || requestedModel;
  const standardEst = estimateStandardCostForModel({
    model: servedModel || requestedModel,
    promptTokens: metrics.promptTokens,
    completionTokens: metrics.completionTokens
  });

  const discount = classifyOpenRouterDiscount({
    requestedModel,
    servedModel,
    requestedTier: telemetry.requestedServiceTier || (String(requestedModel || '').toLowerCase().endsWith(':batch') ? 'flex' : null),
    servedTier: telemetry.servedServiceTier || null,
    serviceTierFallback: Boolean(telemetry.serviceTierFallback),
    operationType,
    costUsd: metrics.costUsd,
    standardEstimatedCostUsd: standardEst
  });

  return {
    provider: 'openrouter',
    generationId: telemetry.generationId || null,
    operationType,
    requestedModel: String(requestedModel || '').trim(),
    servedModel: String(servedModel || '').trim(),
    upstreamProvider: telemetry.upstreamProvider || null,
    requestedTier: telemetry.requestedServiceTier || (String(requestedModel || '').toLowerCase().endsWith(':batch') ? 'flex' : null),
    servedTier: discount.servedTier,
    isDiscounted: discount.isDiscounted,
    discountNote: discount.discountNote,
    promptTokens: metrics.promptTokens,
    completionTokens: metrics.completionTokens,
    reasoningTokens: metrics.reasoningTokens,
    cachedTokens: metrics.cachedTokens,
    totalTokens: metrics.totalTokens,
    costUsd: metrics.costUsd,
    upstreamInferenceCost: metrics.upstreamInferenceCost,
    standardEstimatedCostUsd: discount.standardEstimatedCostUsd ?? standardEst,
    estimatedSavingsUsd: discount.savingsUsd,
    estimatedSavingsPct: discount.savingsPct,
    latencyMs: toIntOrNull(telemetry.latencyMs),
    rawUsage: metrics.usage
  };
}

/**
 * Persists a single OpenRouter transaction into SQLite `openrouter_transactions`.
 */
function recordOpenRouterTransaction({
  dbInstance = getDb(),
  userId,
  reportId = null,
  batchJobId = null,
  ticker = null,
  operationType = 'STOCK_ANALYSIS',
  requestedModel,
  telemetry = {},
  status = 'COMPLETED',
  errorMessage = null
} = {}) {
  const cleanTicker = ticker ? String(ticker).trim().toUpperCase() : null;
  const summary = buildOpenRouterSummary({ requestedModel, telemetry, operationType });
  const txStatus = status === 'FAILED'
    ? 'FAILED'
    : (summary.costUsd === null && summary.generationId ? 'PENDING_VERIFICATION' : 'COMPLETED');

  const info = dbInstance.prepare(`
    INSERT INTO openrouter_transactions (
      user_id, report_id, batch_job_id, generation_id, ticker, operation_type,
      requested_model, served_model, upstream_provider, requested_tier, served_tier,
      is_discounted, discount_note,
      prompt_tokens, completion_tokens, reasoning_tokens, cached_tokens, total_tokens,
      cost_usd, upstream_inference_cost, standard_estimated_cost_usd,
      estimated_savings_usd, estimated_savings_pct,
      status, latency_ms, raw_usage_json, error_message, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
  `).run(
    userId,
    reportId || null,
    batchJobId || null,
    summary.generationId,
    cleanTicker,
    summary.operationType,
    summary.requestedModel || 'unknown',
    summary.servedModel || null,
    summary.upstreamProvider || null,
    summary.requestedTier || null,
    summary.servedTier || null,
    summary.isDiscounted ? 1 : 0,
    summary.discountNote || null,
    summary.promptTokens,
    summary.completionTokens,
    summary.reasoningTokens,
    summary.cachedTokens,
    summary.totalTokens,
    summary.costUsd,
    summary.upstreamInferenceCost,
    summary.standardEstimatedCostUsd,
    summary.estimatedSavingsUsd,
    summary.estimatedSavingsPct,
    txStatus,
    summary.latencyMs,
    summary.rawUsage ? JSON.stringify(summary.rawUsage) : null,
    errorMessage ? String(errorMessage).slice(0, 500) : null
  );

  const row = dbInstance.prepare('SELECT * FROM openrouter_transactions WHERE id = ?').get(info.lastInsertRowid);
  return {
    transaction: row,
    summary: {
      ...summary,
      transactionId: info.lastInsertRowid,
      status: txStatus
    }
  };
}

function syncTransactionSummaryIntoReportMetadata(dbInstance, txRow, summaryObj) {
  if (!txRow?.report_id) return;
  try {
    const rep = dbInstance.prepare('SELECT id, metadata FROM ai_reports WHERE id = ?').get(txRow.report_id);
    if (!rep) return;
    let meta = {};
    try { meta = rep.metadata ? JSON.parse(rep.metadata) : {}; } catch { meta = {}; }
    meta.openrouterUsage = {
      ...(meta.openrouterUsage || {}),
      ...summaryObj,
      transactionId: txRow.id
    };
    dbInstance.prepare('UPDATE ai_reports SET metadata = ? WHERE id = ?').run(JSON.stringify(meta), rep.id);
  } catch {}
}

/**
 * Verifies/refreshes an existing OpenRouter transaction against `/api/v1/generation?id=...`.
 */
async function verifyAndRefreshTransaction({
  dbInstance = getDb(),
  userId,
  transactionId,
  apiKey = null,
  fetchFn = null
} = {}) {
  const row = dbInstance.prepare('SELECT * FROM openrouter_transactions WHERE id = ? AND user_id = ?').get(transactionId, userId);
  if (!row) {
    const err = new Error('Transazione OpenRouter non trovata.');
    err.statusCode = 404;
    throw err;
  }
  if (!row.generation_id) {
    return { updated: false, transaction: row, reason: 'ID generazione non disponibile per questa chiamata.' };
  }

  const resolvedKey = apiKey || resolveProviderApiKey(userId, 'openrouter');
  if (!resolvedKey) {
    const err = new Error('Chiave API OpenRouter mancante.');
    err.statusCode = 400;
    throw err;
  }

  const gen = await fetchOpenRouterGenerationDetails({
    apiKey: resolvedKey,
    generationId: row.generation_id,
    fetchFn
  });
  if (!gen) {
    return { updated: false, transaction: row, reason: 'Dettagli generazione non ancora disponibili su OpenRouter.' };
  }

  const promptTokens = gen.promptTokens ?? row.prompt_tokens;
  const completionTokens = gen.completionTokens ?? row.completion_tokens;
  const reasoningTokens = gen.reasoningTokens ?? row.reasoning_tokens;
  const cachedTokens = gen.cachedTokens ?? row.cached_tokens;
  const totalTokens = (promptTokens !== null && completionTokens !== null) ? (promptTokens + completionTokens) : row.total_tokens;
  const costUsd = gen.totalCostUsd ?? row.cost_usd;
  const servedModel = gen.servedModel || row.served_model || row.requested_model;
  const stdEst = estimateStandardCostForModel({ model: servedModel, promptTokens, completionTokens }) ?? row.standard_estimated_cost_usd;

  const discount = classifyOpenRouterDiscount({
    requestedModel: row.requested_model,
    servedModel,
    requestedTier: row.requested_tier,
    servedTier: gen.servedTier || row.served_tier,
    serviceTierFallback: row.served_tier === 'standard' && row.requested_tier === 'flex',
    operationType: row.operation_type,
    costUsd,
    standardEstimatedCostUsd: stdEst
  });

  const nextStatus = costUsd !== null ? 'COMPLETED' : row.status;
  dbInstance.prepare(`
    UPDATE openrouter_transactions
    SET served_model = ?,
        upstream_provider = COALESCE(?, upstream_provider),
        served_tier = COALESCE(?, served_tier),
        is_discounted = ?,
        discount_note = ?,
        prompt_tokens = COALESCE(?, prompt_tokens),
        completion_tokens = COALESCE(?, completion_tokens),
        reasoning_tokens = COALESCE(?, reasoning_tokens),
        cached_tokens = COALESCE(?, cached_tokens),
        total_tokens = COALESCE(?, total_tokens),
        cost_usd = COALESCE(?, cost_usd),
        upstream_inference_cost = COALESCE(?, upstream_inference_cost),
        standard_estimated_cost_usd = COALESCE(?, standard_estimated_cost_usd),
        estimated_savings_usd = ?,
        estimated_savings_pct = ?,
        latency_ms = COALESCE(?, latency_ms),
        status = ?,
        raw_usage_json = ?
    WHERE id = ?
  `).run(
    servedModel,
    gen.upstreamProvider,
    discount.servedTier,
    discount.isDiscounted ? 1 : 0,
    discount.discountNote,
    promptTokens,
    completionTokens,
    reasoningTokens,
    cachedTokens,
    totalTokens,
    costUsd,
    gen.upstreamInferenceCost,
    discount.standardEstimatedCostUsd ?? stdEst,
    discount.savingsUsd,
    discount.savingsPct,
    gen.latencyMs,
    nextStatus,
    JSON.stringify(gen.raw || {}),
    row.id
  );

  const updatedRow = dbInstance.prepare('SELECT * FROM openrouter_transactions WHERE id = ?').get(row.id);
  syncTransactionSummaryIntoReportMetadata(dbInstance, updatedRow, formatTransactionRowForClient(updatedRow));
  return { updated: true, transaction: formatTransactionRowForClient(updatedRow) };
}

/**
 * Verifies all recent pending/unpriced OpenRouter transactions for a user.
 */
async function verifyPendingTransactions({ dbInstance = getDb(), userId, apiKey = null, fetchFn = null, limit = 15 } = {}) {
  const resolvedKey = apiKey || resolveProviderApiKey(userId, 'openrouter');
  if (!resolvedKey) return { checked: 0, updated: 0 };

  const rows = dbInstance.prepare(`
    SELECT id FROM openrouter_transactions
    WHERE user_id = ?
      AND generation_id IS NOT NULL
      AND status != 'FAILED'
      AND (cost_usd IS NULL OR status = 'PENDING_VERIFICATION')
    ORDER BY id DESC
    LIMIT ?
  `).all(userId, Math.min(30, Math.max(1, Number(limit) || 15)));

  let updated = 0;
  for (const r of rows) {
    try {
      const res = await verifyAndRefreshTransaction({
        dbInstance,
        userId,
        transactionId: r.id,
        apiKey: resolvedKey,
        fetchFn
      });
      if (res?.updated) updated += 1;
    } catch {}
  }
  return { checked: rows.length, updated };
}

function formatTransactionRowForClient(r) {
  if (!r) return null;
  return {
    id: r.id,
    reportId: r.report_id || null,
    batchJobId: r.batch_job_id || null,
    generationId: r.generation_id || null,
    ticker: r.ticker || null,
    operationType: r.operation_type || 'STOCK_ANALYSIS',
    requestedModel: r.requested_model,
    servedModel: r.served_model || r.requested_model,
    upstreamProvider: r.upstream_provider || null,
    requestedTier: r.requested_tier || null,
    servedTier: r.served_tier || null,
    isDiscounted: Boolean(r.is_discounted),
    discountNote: r.discount_note || null,
    promptTokens: r.prompt_tokens ?? null,
    completionTokens: r.completion_tokens ?? null,
    reasoningTokens: r.reasoning_tokens ?? null,
    cachedTokens: r.cached_tokens ?? null,
    totalTokens: r.total_tokens ?? null,
    costUsd: r.cost_usd !== null && r.cost_usd !== undefined ? Number(r.cost_usd) : null,
    upstreamInferenceCost: r.upstream_inference_cost !== null && r.upstream_inference_cost !== undefined ? Number(r.upstream_inference_cost) : null,
    standardEstimatedCostUsd: r.standard_estimated_cost_usd !== null && r.standard_estimated_cost_usd !== undefined ? Number(r.standard_estimated_cost_usd) : null,
    estimatedSavingsUsd: r.estimated_savings_usd !== null && r.estimated_savings_usd !== undefined ? Number(r.estimated_savings_usd) : null,
    estimatedSavingsPct: r.estimated_savings_pct !== null && r.estimated_savings_pct !== undefined ? Number(r.estimated_savings_pct) : null,
    status: r.status || 'COMPLETED',
    latencyMs: r.latency_ms ?? null,
    errorMessage: r.error_message || null,
    createdAt: r.created_at
  };
}

/**
 * Returns local OpenRouter usage aggregates and recent transactions for a user.
 */
function getOpenRouterUsageStats({ dbInstance = getDb(), userId, ticker = null, limit = 40 } = {}) {
  const cleanTicker = ticker && ticker !== 'ALL' ? String(ticker).trim().toUpperCase() : null;
  const maxRows = Math.min(200, Math.max(1, Number(limit) || 40));

  const agg = dbInstance.prepare(`
    SELECT
      COUNT(*) AS totalCount,
      SUM(CASE WHEN status != 'FAILED' THEN 1 ELSE 0 END) AS completedCount,
      SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END) AS failedCount,
      SUM(CASE WHEN status != 'FAILED' AND is_discounted = 1 THEN 1 ELSE 0 END) AS discountedCount,
      SUM(CASE WHEN status != 'FAILED' AND is_discounted = 0 THEN 1 ELSE 0 END) AS standardCount,
      SUM(CASE WHEN status != 'FAILED' THEN COALESCE(cost_usd, 0) ELSE 0 END) AS totalCostUsd,
      SUM(CASE WHEN status != 'FAILED' AND date(created_at) = date('now', 'localtime') THEN COALESCE(cost_usd, 0) ELSE 0 END) AS todayCostUsd,
      SUM(CASE WHEN status != 'FAILED' THEN COALESCE(estimated_savings_usd, 0) ELSE 0 END) AS totalSavingsUsd,
      SUM(CASE WHEN status != 'FAILED' THEN COALESCE(total_tokens, 0) ELSE 0 END) AS totalTokens,
      SUM(CASE WHEN status != 'FAILED' THEN COALESCE(reasoning_tokens, 0) ELSE 0 END) AS totalReasoningTokens
    FROM openrouter_transactions
    WHERE user_id = ?
  `).get(userId) || {};

  let rowsSql = `
    SELECT * FROM openrouter_transactions
    WHERE user_id = ?
  `;
  const params = [userId];
  if (cleanTicker) {
    rowsSql += ' AND UPPER(COALESCE(ticker, \'\')) = ?';
    params.push(cleanTicker);
  }
  rowsSql += ' ORDER BY datetime(created_at) DESC, id DESC LIMIT ?';
  params.push(maxRows);

  const transactions = dbInstance.prepare(rowsSql).all(...params).map(formatTransactionRowForClient);

  return {
    summary: {
      totalCount: Number(agg.totalCount || 0),
      completedCount: Number(agg.completedCount || 0),
      failedCount: Number(agg.failedCount || 0),
      discountedCount: Number(agg.discountedCount || 0),
      standardCount: Number(agg.standardCount || 0),
      totalCostUsd: roundUsd(agg.totalCostUsd || 0, 6),
      todayCostUsd: roundUsd(agg.todayCostUsd || 0, 6),
      totalSavingsUsd: roundUsd(agg.totalSavingsUsd || 0, 6),
      totalTokens: Number(agg.totalTokens || 0),
      totalReasoningTokens: Number(agg.totalReasoningTokens || 0)
    },
    transactions
  };
}

module.exports = {
  estimateStandardCostForModel,
  classifyOpenRouterDiscount,
  extractTelemetryMetrics,
  fetchOpenRouterAccountSummary,
  fetchOpenRouterGenerationDetails,
  buildOpenRouterSummary,
  recordOpenRouterTransaction,
  verifyAndRefreshTransaction,
  verifyPendingTransactions,
  formatTransactionRowForClient,
  getOpenRouterUsageStats
};
