/**
 * AI Advisor API Routes for FolioTrack
 */

const express = require('express');
const { db, getSetting, setSetting } = require('../db');
const { requireAuth } = require('../middlewares/authMiddleware');
const { recalculatePortfolio, checkPortfolioAccess } = require('./portfolios');
const { getAggregatedPortfolioData } = require('../services/portfolioAggregationService');
const {
  DEFAULT_STOCK_ANALYSIS_MODEL,
  generatePortfolioAiAssessment,
  chatWithPortfolioAi,
  analyzeWatchlistStockWithAi,
  runCustomStockPromptTest,
  buildWeeklyReportPrompt
} = require('../services/aiService');
const {
  PROMPT_TEST_PRESETS,
  detectAndExtractPromptOutput,
  formatSnapshotContextForPromptTest,
  buildPromptTestExecutionPayload
} = require('../utils/promptTestPresets');
const {
  STOCK_ANALYSIS_MODEL,
  createOrQueueStockSchedules,
  getBatchWatchlistTickers,
  saveWatchlistStockReport,
  processDueStockAiSchedules,
  runSingleStockScheduleNow,
  submitWatchlistBatchJob,
  pollPendingBatchJobs,
  getReservedStockBatchAnalyses
} = require('../services/aiStockSchedulerService');
const {
  fetchOpenRouterAccountSummary,
  recordOpenRouterTransaction,
  verifyAndRefreshTransaction,
  verifyPendingTransactions,
  formatTransactionRowForClient,
  getOpenRouterUsageStats
} = require('../services/openrouterMonitorService');
const {
  MAX_STOCK_ANALYSIS_LLMS,
  normalizeStockAnalysisLlms,
  getConfiguredStockAnalysisLlms,
  getAvailableAiModelsMatrix,
  inferProviderForModel,
  evaluateBatchModeSupport
} = require('../utils/aiModelsCatalog');
const yahooFinance = require('../services/yahooFinance');
const marketService = require('../services/marketService');
const {
  STOCK_RATINGS,
  normalizeStockRating,
  formatPromptVersionTag,
  extractExplicitSection5Verdict,
  extractStockAnalysisVerdict,
  extractStockSensitivityMatrix,
  getWatchlistEquitiesList,
  buildWatchlistStockContext,
  buildWatchlistStockAnalysisPrompt,
  extractInputSnapshotFromPromptText
} = require('../utils/watchlistAiPrompt');

const router = express.Router();

router.use(requireAuth);

/**
 * Resolves API key from request payload or stored user encrypted settings or environment.
 */
function resolveApiKey(provider, userKey, userId) {
  if (userKey && String(userKey).trim()) return String(userKey).trim();

  if (provider === 'nvidia' || provider === 'nemotron') {
    const k = getSetting(userId, 'nvidia_api_key', true) || process.env.NVIDIA_API_KEY || null;
    return k ? String(k).trim() : null;
  }
  if (provider === 'gemini') {
    const k = getSetting(userId, 'gemini_api_key', true) || process.env.GEMINI_API_KEY || null;
    return k ? String(k).trim() : null;
  }
  if (provider === 'openai') {
    const k = getSetting(userId, 'openai_api_key', true) || process.env.OPENAI_API_KEY || null;
    return k ? String(k).trim() : null;
  }
  if (provider === 'openrouter') {
    const k = getSetting(userId, 'openrouter_api_key', true) || process.env.OPENROUTER_API_KEY || null;
    return k ? String(k).trim() : null;
  }

  // Auto: prefer Gemini, then NVIDIA, then OpenAI, then OpenRouter
  const k = getSetting(userId, 'gemini_api_key', true) || process.env.GEMINI_API_KEY
    || getSetting(userId, 'nvidia_api_key', true) || process.env.NVIDIA_API_KEY
    || getSetting(userId, 'openai_api_key', true) || process.env.OPENAI_API_KEY
    || getSetting(userId, 'openrouter_api_key', true) || process.env.OPENROUTER_API_KEY
    || null;
  return k ? String(k).trim() : null;
}

/**
 * Retrieves specific portfolio or compiles aggregated snapshot of all user portfolios.
 */
function getPortfolioOrAggregated(portfolioId, userId, userRole) {
  if (portfolioId === 'all' || portfolioId === null || portfolioId === undefined || portfolioId === '') {
    return getAggregatedPortfolioData(userId, userRole, { includeExcluded: false, baseCurrency: 'EUR' });
  }

  // Specific portfolio ID
  const pId = parseInt(portfolioId, 10);
  if (isNaN(pId)) return null;

  const access = checkPortfolioAccess(pId, userId, userRole);
  if (!access.hasAccess) {
    return { error: 'Accesso negato al portafoglio.', status: 403 };
  }

  const portfolio = recalculatePortfolio(pId);
  if (!portfolio) {
    return { error: 'Portafoglio non trovato.', status: 404 };
  }

  return portfolio;
}

/**
 * GET /api/ai/status
 * Returns availability of AI API keys and default models for the user.
 */
router.get('/status', (req, res) => {
  const geminiKey = getSetting(req.user.id, 'gemini_api_key', true) || process.env.GEMINI_API_KEY || null;
  const nvidiaKey = getSetting(req.user.id, 'nvidia_api_key', true) || process.env.NVIDIA_API_KEY || null;
  const openaiKey = getSetting(req.user.id, 'openai_api_key', true) || process.env.OPENAI_API_KEY || null;
  const openrouterKey = getSetting(req.user.id, 'openrouter_api_key', true) || process.env.OPENROUTER_API_KEY || null;
  const tavilyKey = getSetting(req.user.id, 'tavily_api_key', true) || process.env.TAVILY_API_KEY || null;

  let defaultModel = 'gemini-2.0-flash';
  if (geminiKey) {
    defaultModel = 'gemini-2.0-flash';
  } else if (openrouterKey) {
    defaultModel = 'deepseek/deepseek-chat';
  } else if (nvidiaKey) {
    defaultModel = 'nvidia/nemotron-3-ultra-550b-a55b';
  } else if (openaiKey) {
    defaultModel = 'gpt-4o-mini';
  }

  return res.json({
    success: true,
    hasGeminiKey: !!geminiKey,
    hasNvidiaKey: !!nvidiaKey,
    hasOpenAiKey: !!openaiKey,
    hasOpenRouterKey: !!openrouterKey,
    hasTavilyKey: !!tavilyKey,
    geminiKeyMasked: geminiKey ? (String(geminiKey).slice(0, 6) + '...' + String(geminiKey).slice(-4)) : null,
    nvidiaKeyMasked: nvidiaKey ? (String(nvidiaKey).slice(0, 7) + '...' + String(nvidiaKey).slice(-4)) : null,
    openrouterKeyMasked: openrouterKey ? (String(openrouterKey).slice(0, 9) + '...' + String(openrouterKey).slice(-4)) : null,
    openaiKeyMasked: openaiKey ? (String(openaiKey).slice(0, 7) + '...' + String(openaiKey).slice(-4)) : null,
    defaultModel
  });
});

/**
 * GET /api/ai/models
 * Returns all supported/live-discovered models per provider and the user's configured max-4 Stock Analysis LLMs.
 */
router.get('/models', async (req, res) => {
  const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
  try {
    const matrix = await getAvailableAiModelsMatrix({
      dbInstance: db,
      userId: req.user.id,
      forceRefresh
    });
    return res.json({
      success: true,
      ...matrix
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * PUT /api/ai/stock-llms
 * Saves up to MAX_STOCK_ANALYSIS_LLMS (4) selectable LLMs for stock analyses.
 */
router.put('/stock-llms', (req, res) => {
  try {
    const raw = req.body?.llms ?? req.body?.stockAnalysisLlms ?? req.body;
    const normalized = normalizeStockAnalysisLlms(raw, { strict: true });
    setSetting(req.user.id, 'stock_analysis_llms', JSON.stringify(normalized), false);
    const enriched = getConfiguredStockAnalysisLlms(db, req.user.id);
    return res.json({
      success: true,
      maxStockLlms: MAX_STOCK_ANALYSIS_LLMS,
      stockAnalysisLlms: enriched
    });
  } catch (err) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/ai/prompts/weekly-report
 * Returns pre-filled weekly AI report prompt populated with the selected portfolio data.
 */
router.get('/prompts/weekly-report', (req, res) => {
  const { portfolioId = 'all' } = req.query;
  const portfolio = getPortfolioOrAggregated(portfolioId, req.user.id, req.user.role);
  if (!portfolio) {
    return res.status(404).json({ success: false, error: 'Portafoglio non trovato.' });
  }
  if (portfolio.error) {
    return res.status(portfolio.status || 400).json({ success: false, error: portfolio.error });
  }

  const promptData = buildWeeklyReportPrompt(portfolio);
  return res.json({
    success: true,
    prompt: promptData.prompt,
    portfolioId,
    portfolioName: portfolio.name || 'Tutti i Portafogli',
    currency: promptData.currency,
    startDate: promptData.startDate,
    endDate: promptData.endDate,
    holdingsCount: promptData.holdingsCount
  });
});

/**
 * Saves generated AI report into chronological archive table.
 */
function saveAiReportRecord({
  userId,
  portfolioId,
  portfolioName,
  reportType,
  reportTitle,
  ticker = null,
  equityCategory = null,
  verdict = null,
  verdictSummary = null,
  promptVersion = null,
  model,
  provider,
  prompt,
  content,
  metadata
}) {
  try {
    const cleanTicker = ticker ? String(ticker).trim().toUpperCase() : null;
    const cleanCat = equityCategory ? String(equityCategory).trim().toUpperCase() : null;
    const cleanVerdict = verdict ? (normalizeStockRating(verdict) || String(verdict).trim().toUpperCase()) : null;
    const cleanSummary = verdictSummary ? String(verdictSummary).trim() : null;
    const cleanPromptVer = promptVersion ? String(promptVersion).trim() : null;

    const stmt = db.prepare(`
      INSERT INTO ai_reports (
        user_id, portfolio_id, portfolio_name, report_type, report_title,
        ticker, equity_category, verdict, verdict_summary, prompt_version,
        model, provider, prompt, content, metadata, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
    `);
    const info = stmt.run(
      userId,
      String(portfolioId || 'all'),
      portfolioName || 'Tutti i Portafogli',
      reportType || 'CHAT_ADVISOR',
      reportTitle || 'Analisi AI Portfolio',
      cleanTicker,
      cleanCat,
      cleanVerdict,
      cleanSummary,
      cleanPromptVer,
      model || 'gemini',
      provider || 'gemini',
      prompt || '',
      content || '',
      metadata ? (typeof metadata === 'string' ? metadata : JSON.stringify(metadata)) : null
    );
    return info.lastInsertRowid;
  } catch (err) {
    console.warn('[AI Reports DB Warning]:', err.message);
    return null;
  }
}

/**
 * GET /api/ai/reports
 * Returns chronological list of all saved AI reports for current user, with optional filters & search.
 */
router.get('/reports', (req, res) => {
  const {
    portfolioId,
    reportType,
    ticker,
    equityCategory,
    verdict,
    q,
    search,
    dateFrom,
    dateTo
  } = req.query;
  try {
    const conditions = ['user_id = ?'];
    const params = [req.user.id];

    if (portfolioId && portfolioId !== 'all') {
      conditions.push("(portfolio_id = ? OR portfolio_id = 'all')");
      params.push(String(portfolioId));
    }

    if (reportType && String(reportType).trim() && String(reportType).trim().toUpperCase() !== 'ALL') {
      conditions.push('UPPER(report_type) = ?');
      params.push(String(reportType).trim().toUpperCase());
    }

    if (ticker && String(ticker).trim() && String(ticker).trim().toUpperCase() !== 'ALL') {
      const cleanTicker = String(ticker).trim().toUpperCase();
      conditions.push(`(
        UPPER(TRIM(COALESCE(ticker, ''))) = ?
        OR (
          TRIM(COALESCE(ticker, '')) = ''
          AND (
            UPPER(TRIM(report_title)) = ?
            OR UPPER(TRIM(report_title)) = ?
            OR UPPER(report_title) LIKE ?
          )
        )
      )`);
      params.push(cleanTicker, cleanTicker, `ANALISI AI ${cleanTicker}`, `ANALISI AI ${cleanTicker} (%`);
    }

    if (equityCategory && String(equityCategory).trim() && String(equityCategory).trim().toUpperCase() !== 'ALL') {
      conditions.push("UPPER(COALESCE(equity_category, '')) = ?");
      params.push(String(equityCategory).trim().toUpperCase());
    }

    if (verdict && String(verdict).trim() && String(verdict).trim().toUpperCase() !== 'ALL') {
      const normV = normalizeStockRating(verdict) || String(verdict).trim().toUpperCase();
      conditions.push("UPPER(COALESCE(verdict, '')) = ?");
      params.push(normV);
    }

    const keyword = String(q || search || '').trim();
    if (keyword) {
      const likeTerm = `%${keyword}%`;
      conditions.push(`(
        COALESCE(ticker, '') LIKE ? COLLATE NOCASE OR
        COALESCE(report_title, '') LIKE ? COLLATE NOCASE OR
        COALESCE(portfolio_name, '') LIKE ? COLLATE NOCASE OR
        COALESCE(verdict, '') LIKE ? COLLATE NOCASE OR
        COALESCE(verdict_summary, '') LIKE ? COLLATE NOCASE OR
        COALESCE(prompt_version, '') LIKE ? COLLATE NOCASE OR
        COALESCE(content, '') LIKE ? COLLATE NOCASE OR
        COALESCE(model, '') LIKE ? COLLATE NOCASE
      )`);
      params.push(likeTerm, likeTerm, likeTerm, likeTerm, likeTerm, likeTerm, likeTerm, likeTerm);
    }

    if (dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(String(dateFrom).trim())) {
      conditions.push("substr(created_at, 1, 10) >= ?");
      params.push(String(dateFrom).trim());
    }
    if (dateTo && /^\d{4}-\d{2}-\d{2}$/.test(String(dateTo).trim())) {
      conditions.push("substr(created_at, 1, 10) <= ?");
      params.push(String(dateTo).trim());
    }

    const rows = db.prepare(`
      SELECT id, user_id, portfolio_id, portfolio_name, report_type, report_title,
             ticker, equity_category, verdict, verdict_summary, prompt_version,
             model, provider, prompt, content, metadata,
             substr(content, 1, 240) as preview,
             created_at
      FROM ai_reports
      WHERE ${conditions.join(' AND ')}
      ORDER BY id DESC
    `).all(...params);

    const tickerRows = db.prepare(`
      SELECT DISTINCT UPPER(ticker) as ticker
      FROM ai_reports
      WHERE user_id = ? AND ticker IS NOT NULL AND TRIM(ticker) <> ''
      ORDER BY ticker ASC
    `).all(req.user.id);

    const verdictRows = db.prepare(`
      SELECT DISTINCT UPPER(verdict) as verdict
      FROM ai_reports
      WHERE user_id = ? AND verdict IS NOT NULL AND TRIM(verdict) <> ''
    `).all(req.user.id);

    const reportIds = rows.map(r => r.id).filter(Boolean);
    const txByReportId = new Map();
    if (reportIds.length > 0) {
      try {
        const txRows = db.prepare(`
          SELECT * FROM openrouter_transactions
          WHERE user_id = ? AND report_id IS NOT NULL
          ORDER BY id DESC
        `).all(req.user.id);
        for (const tx of txRows) {
          if (tx.report_id && !txByReportId.has(tx.report_id)) {
            txByReportId.set(tx.report_id, formatTransactionRowForClient(tx));
          }
        }
      } catch {}
    }

    const extractMetaParsed = (r) => {
      try {
        return r.metadata ? JSON.parse(r.metadata) : null;
      } catch {
        return null;
      }
    };

    const extractOpenrouterUsageFromMeta = (r, parsedMeta) => {
      const txRow = txByReportId.get(r.id) || null;
      const metaUsage = parsedMeta && parsedMeta.openrouterUsage ? parsedMeta.openrouterUsage : null;
      return txRow || metaUsage || null;
    };

    const enrichedRows = rows.map(r => {
      const parsedMeta = extractMetaParsed(r);
      const openrouterUsage = extractOpenrouterUsageFromMeta(r, parsedMeta);
      if (r.report_type !== 'WATCHLIST_STOCK_ANALYSIS') {
        return { ...r, sensitivityMatrix: null, openrouterUsage };
      }
      const explicit = r.content ? extractExplicitSection5Verdict(r.content) : null;
      const inputSnapshot = parsedMeta?.inputSnapshot || extractInputSnapshotFromPromptText(r.prompt, r);
      const resolvedPromptVersion = r.prompt_version
        || parsedMeta?.promptVersion
        || inputSnapshot?.promptVersion
        || (r.equity_category ? formatPromptVersionTag(r.equity_category, 1) : null);
      if (inputSnapshot && !inputSnapshot.promptVersion && resolvedPromptVersion) {
        inputSnapshot.promptVersion = resolvedPromptVersion;
      }
      return {
        ...r,
        prompt_version: resolvedPromptVersion,
        verdict: explicit?.verdict || r.verdict,
        verdict_summary: r.verdict_summary || explicit?.verdictSummary || '',
        sensitivityMatrix: extractStockSensitivityMatrix(r.content),
        openrouterUsage,
        inputSnapshot
      };
    });

    const reservedBatchAnalyses = (!reportType || String(reportType).toUpperCase() === 'WATCHLIST_STOCK_ANALYSIS')
      ? getReservedStockBatchAnalyses(db, req.user.id, { ticker, equityCategory, q: keyword })
      : [];

    const availableTickersSet = new Set([
      ...tickerRows.map(r => r.ticker),
      ...reservedBatchAnalyses.map(r => r.ticker)
    ]);

    return res.json({
      success: true,
      reports: enrichedRows,
      reservedBatchAnalyses,
      availableTickers: Array.from(availableTickersSet).sort(),
      availableVerdicts: verdictRows.map(r => r.verdict),
      supportedRatings: STOCK_RATINGS
    });
  } catch (err) {
    console.error('[AI Reports GET Error]:', err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/ai/reports/:id
 * Returns single full saved report by ID.
 */
router.get('/reports/:id', async (req, res) => {
  const { id } = req.params;
  try {
    const row = db.prepare(`SELECT * FROM ai_reports WHERE id = ?`).get(id);
    if (!row) {
      return res.status(404).json({ success: false, error: 'Report non trovato.' });
    }
    if (row.user_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, error: 'Accesso negato al report.' });
    }
    if (row.report_type === 'WATCHLIST_STOCK_ANALYSIS' && row.content) {
      const explicit = extractExplicitSection5Verdict(row.content);
      if (explicit && explicit.verdict) {
        row.verdict = explicit.verdict;
        if (!row.verdict_summary && explicit.verdictSummary) row.verdict_summary = explicit.verdictSummary;
      }
    }
    let openrouterUsage = null;
    try {
      const txRow = db.prepare('SELECT * FROM openrouter_transactions WHERE report_id = ? AND user_id = ? ORDER BY id DESC LIMIT 1').get(row.id, req.user.id);
      if (txRow) {
        if (txRow.cost_usd === null && txRow.generation_id && txRow.status !== 'FAILED') {
          try {
            const refreshed = await verifyAndRefreshTransaction({
              dbInstance: db,
              userId: req.user.id,
              transactionId: txRow.id
            });
            if (refreshed?.transaction) {
              openrouterUsage = refreshed.transaction;
            }
          } catch {}
        }
        if (!openrouterUsage) openrouterUsage = formatTransactionRowForClient(txRow);
      }
    } catch {}
    let parsedMeta = null;
    if (row.metadata) {
      try { parsedMeta = JSON.parse(row.metadata); } catch {}
    }
    if (!openrouterUsage && parsedMeta?.openrouterUsage) {
      openrouterUsage = parsedMeta.openrouterUsage;
    }
    row.openrouterUsage = openrouterUsage;
    if (row.report_type === 'WATCHLIST_STOCK_ANALYSIS') {
      row.inputSnapshot = parsedMeta?.inputSnapshot || extractInputSnapshotFromPromptText(row.prompt, row);
      row.prompt_version = row.prompt_version
        || parsedMeta?.promptVersion
        || row.inputSnapshot?.promptVersion
        || (row.equity_category ? formatPromptVersionTag(row.equity_category, 1) : null);
      if (row.inputSnapshot && !row.inputSnapshot.promptVersion && row.prompt_version) {
        row.inputSnapshot.promptVersion = row.prompt_version;
      }
    }
    return res.json({ success: true, report: row });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * DELETE /api/ai/reports/:id
 * Deletes single saved report by ID.
 */
router.delete('/reports/:id', (req, res) => {
  const { id } = req.params;
  try {
    const row = db.prepare(`SELECT * FROM ai_reports WHERE id = ?`).get(id);
    if (!row) {
      return res.status(404).json({ success: false, error: 'Report non trovato.' });
    }
    if (row.user_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, error: 'Accesso negato al report.' });
    }
    db.prepare(`DELETE FROM ai_reports WHERE id = ?`).run(id);
    return res.json({ success: true, message: 'Report eliminato con successo.' });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/ai/chat
 * Free-form conversational prompt analysis with Gemini AI Pro, NVIDIA NIM Nemotron, OpenRouter, or chosen provider.
 */
router.post('/chat', async (req, res) => {
  let {
    portfolioId = 'all',
    prompt,
    history = [],
    provider = 'auto',
    model = 'gemini-2.0-flash',
    apiKey,
    customBaseUrl
  } = req.body || {};

  // Auto-detect or align provider based on model names if provider is not explicitly provided
  if (!provider || provider === 'auto') {
    if (model && (model.startsWith('gpt-') || model.startsWith('o1-') || model.startsWith('o3-'))) {
      provider = 'openai';
    } else if (model && model.startsWith('gemini-')) {
      provider = 'gemini';
    } else if (
      model && (
        model.includes(':free') ||
        model.startsWith('openrouter') ||
        model.startsWith('deepseek/') ||
        model.startsWith('anthropic/') ||
        model.startsWith('meta-llama/') ||
        model.startsWith('qwen/') ||
        model.startsWith('mistralai/')
      )
    ) {
      provider = 'openrouter';
    } else if (model && (model.startsWith('nvidia/') || model.includes('nemotron') || model.includes('ultramon'))) {
      provider = 'nvidia';
    } else if (model && model.includes('/')) {
      provider = 'openrouter';
    }
  }

  if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
    return res.status(400).json({ success: false, error: 'Il prompt / domanda è obbligatorio.' });
  }

  const portfolio = getPortfolioOrAggregated(portfolioId, req.user.id, req.user.role);
  if (!portfolio) {
    return res.status(404).json({ success: false, error: 'Portafoglio non trovato.' });
  }
  if (portfolio.error) {
    return res.status(portfolio.status || 400).json({ success: false, error: portfolio.error });
  }

  const effectiveKey = resolveApiKey(provider, apiKey, req.user.id);

  try {
    const result = await chatWithPortfolioAi({
      portfolio,
      userPrompt: prompt.trim(),
      chatHistory: history,
      provider,
      model,
      apiKey: effectiveKey,
      customBaseUrl
    });

    // Automatically save generated report in chronological history
    let reportType = 'CHAT_ADVISOR';
    let reportTitle = prompt.trim().length > 60 ? (prompt.trim().slice(0, 57) + '...') : prompt.trim();
    let stockTicker = null;
    let stockCategory = null;
    let stockVerdict = null;
    let stockVerdictSummary = null;

    if (prompt.includes('analista finanziario senior') || prompt.includes('report settimanale') || prompt.includes('Tabella Riepilogativa delle Performance')) {
      reportType = 'REPORT_SETTIMANALE';
      reportTitle = 'Report Settimanale Performance & News';
    } else if (prompt.includes('RUOLO SPECIALISTICO') && (/VALUTAZIONE DEL PREZZO ODIERNO/i.test(prompt) || /Valutazione al Prezzo Odierno/i.test(prompt))) {
      reportType = 'WATCHLIST_STOCK_ANALYSIS';
      const titleMatch = prompt.match(/Analizza il titolo \*\*([^*]+)\*\*/);
      stockTicker = titleMatch ? titleMatch[1].trim().toUpperCase() : null;
      const catMatch = prompt.match(/categoria\s+azionaria:\s*\*\*([A-Z]+)\*\*/i);
      stockCategory = catMatch ? catMatch[1].trim().toUpperCase() : null;
      reportTitle = stockTicker ? `Analisi AI ${stockTicker}${stockCategory ? ` (${stockCategory})` : ''}` : 'Analisi AI Titolo in Watchlist';
      const parsedVerdict = extractStockAnalysisVerdict(result.message, null);
      stockVerdict = parsedVerdict.verdict;
      stockVerdictSummary = parsedVerdict.verdictSummary;
    } else if (prompt.includes('Rischio & Concentrazione') || prompt.includes('principali rischi')) {
      reportTitle = 'Analisi Rischio & Concentrazione';
    } else if (prompt.includes('Strategia Ribilanciamento') || prompt.includes('ribilanciare')) {
      reportTitle = 'Strategia di Ribilanciamento';
    } else if (prompt.includes('Stress test') || prompt.includes('Stress Test')) {
      reportTitle = 'Stress Test Macro';
    } else if (prompt.includes('fiscale') || prompt.includes('plusvalenze')) {
      reportTitle = 'Analisi Fiscale & Minusvalenze';
    } else if (prompt.includes('geografica') || prompt.includes('home bias')) {
      reportTitle = 'Esposizione Geografica & Valutaria';
    } else if (prompt.includes('top titoli') || prompt.includes('Top Titoli') || prompt.includes('3 titoli')) {
      reportTitle = 'Check-up Top Titoli';
    }

    const savedId = saveAiReportRecord({
      userId: req.user.id,
      portfolioId,
      portfolioName: portfolio.name || 'Tutti i Portafogli',
      reportType,
      reportTitle,
      ticker: stockTicker,
      equityCategory: stockCategory,
      verdict: stockVerdict,
      verdictSummary: stockVerdictSummary,
      model: result.model || model,
      provider: result.provider || provider,
      prompt: prompt.trim(),
      content: result.message
    });

    if (String(result.provider || '').toLowerCase() === 'openrouter') {
      try {
        recordOpenRouterTransaction({
          dbInstance: db,
          userId: req.user.id,
          reportId: savedId,
          ticker: stockTicker,
          operationType: reportType === 'REPORT_SETTIMANALE' ? 'WEEKLY_REPORT' : 'PORTFOLIO_CHAT',
          requestedModel: model || result.model || 'openrouter',
          telemetry: result.telemetry || { model: result.model },
          status: 'COMPLETED'
        });
      } catch {}
    }

    return res.json({
      success: true,
      response: result.message,
      provider: result.provider,
      model: result.model,
      reportId: savedId,
      ticker: stockTicker,
      equityCategory: stockCategory,
      verdict: stockVerdict,
      verdictSummary: stockVerdictSummary
    });
  } catch (err) {
    console.error('[AI Advisor Chat Error]:', err.message);
    return res.status(200).json({
      success: false,
      error: err.message
    });
  }
});

/**
 * POST /api/ai/analyze
 * Generates structured AI advisor analysis for a portfolio.
 */
router.post('/analyze', async (req, res) => {
  let {
    portfolioId = 'all',
    provider = 'auto',
    model,
    apiKey,
    tavilyKey,
    customBaseUrl
  } = req.body || {};

  if (model && (model.startsWith('nvidia/') || model.includes('nemotron') || model.includes('ultramon'))) {
    if (provider === 'auto') provider = 'nvidia';
  } else if (model && (
    model.startsWith('openrouter') ||
    model.startsWith('deepseek/') ||
    model.startsWith('anthropic/') ||
    model.startsWith('meta-llama/') ||
    model.startsWith('qwen/') ||
    model.startsWith('mistralai/')
  )) {
    if (provider === 'auto') provider = 'openrouter';
  }

  const portfolio = getPortfolioOrAggregated(portfolioId, req.user.id, req.user.role);
  if (!portfolio) {
    return res.status(404).json({ success: false, error: 'Portafoglio non trovato.' });
  }
  if (portfolio.error) {
    return res.status(portfolio.status || 400).json({ success: false, error: portfolio.error });
  }

  const effectiveKey = resolveApiKey(provider, apiKey, req.user.id);
  const effectiveTavily = tavilyKey || getSetting(req.user.id, 'tavily_api_key', true) || process.env.TAVILY_API_KEY || null;

  try {
    const analysis = await generatePortfolioAiAssessment({
      portfolio,
      provider,
      model,
      apiKey: effectiveKey,
      tavilyKey: effectiveTavily,
      customBaseUrl
    });

    const savedId = saveAiReportRecord({
      userId: req.user.id,
      portfolioId,
      portfolioName: portfolio.name || 'Tutti i Portafogli',
      reportType: 'SCORECARD_QUANTITATIVA',
      reportTitle: `Scorecard Quantitativa (${analysis.assetAllocationQuality || 'Asset Allocation'})`,
      model: analysis.model || model || 'Gemini / Euristico',
      provider: analysis.provider || provider,
      prompt: 'Analisi qualitativa e quantitativa con Scorecard di Rischio e Diversificazione',
      content: `### Scorecard Quantitativa Asset Allocation\n\n- **Qualità Allocazione:** ${analysis.assetAllocationQuality}\n- **Punteggio di Rischio:** ${analysis.riskScore}/100\n- **Punteggio Diversificazione:** ${analysis.diversificationScore}/100\n\n#### Punti di Forza:\n${(analysis.strengths || []).map(s => `- ${s}`).join('\n')}\n\n#### Aree di Attenzione & Concentrazione:\n${(analysis.weaknesses || []).map(w => `- ${w}`).join('\n')}\n\n#### Raccomandazioni Tattiche:\n${(analysis.tacticalRecommendations || []).map(t => `- ${t}`).join('\n')}\n\n#### Raccomandazioni Strategiche:\n${(analysis.strategicRecommendations || []).map(s => `- ${s}`).join('\n')}\n\n#### Contesto di Mercato:\n${analysis.marketContextSummary || '-'}`,
      metadata: analysis
    });

    return res.json({
      success: true,
      analysis,
      reportId: savedId
    });
  } catch (err) {
    console.error('[AI Advisor Analyze Error]:', err.message);
    return res.status(200).json({
      success: false,
      error: `Errore durante l'analisi AI: ${err.message}`
    });
  }
});

/**
 * Resolves AI provider identifier from provider & model name.
 */
function resolveAiProviderFromModel(provider, model) {
  if (provider && provider !== 'auto') return provider;
  if (model && (model.startsWith('gpt-') || model.startsWith('o1-') || model.startsWith('o3-'))) return 'openai';
  if (model && model.startsWith('gemini-')) return 'gemini';
  if (
    model && (
      model.includes(':free') ||
      model.startsWith('openrouter') ||
      model.startsWith('deepseek/') ||
      model.startsWith('anthropic/') ||
      model.startsWith('meta-llama/') ||
      model.startsWith('qwen/') ||
      model.startsWith('mistralai/') ||
      model.includes('/')
    ) && !model.startsWith('nvidia/')
  ) {
    return 'openrouter';
  }
  if (model && (model.startsWith('nvidia/') || model.includes('nemotron') || model.includes('ultramon'))) {
    return 'nvidia';
  }
  return 'auto';
}

/**
 * GET /api/ai/watchlist-stocks
 * Returns equity stocks available for Watchlist AI analysis with their Growth/Value/Ciclico/Difensivo style.
 */
router.get('/watchlist-stocks', (req, res) => {
  try {
    const data = getWatchlistEquitiesList(db, req.user.id, req.user.role);
    return res.json({
      success: true,
      ...data
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/ai/prompts/watchlist-stock
 * Compiles the style-specific AI prompt (GROWTH/VALUE/CICLICO/DIFENSIVO) for a watchlist equity.
 */
router.get('/prompts/watchlist-stock', async (req, res) => {
  const ticker = String(req.query.ticker || '').trim().toUpperCase();
  const skipLive = req.query.skipLive === '1' || req.query.skipLive === 'true';

  if (!ticker) {
    return res.status(400).json({ success: false, error: 'Seleziona un ticker azionario.' });
  }

  try {
    const stockContext = await buildWatchlistStockContext({
      dbInstance: db,
      ticker,
      yahooFinance,
      marketService,
      userId: req.user?.id || null,
      skipLive
    });
    const built = buildWatchlistStockAnalysisPrompt(stockContext, { dbInstance: db });

    return res.json({
      success: true,
      ...built,
      priceContext: stockContext.priceContext,
      quarterlyPerformance: stockContext.quarterlyPerformance,
      historicalPeriods: stockContext.historicalPeriods
    });
  } catch (err) {
    const status = err.statusCode || 500;
    return res.status(status).json({ success: false, error: err.message });
  }
});

/**
 * Validates and resolves the requested stock-analysis LLM against the user's configured max-4 list.
 */
function resolveSelectedStockLlm(userId, requestedProvider = null, requestedModel = null) {
  if (String(requestedProvider || '').toLowerCase() === 'heuristic') {
    return { provider: 'heuristic', model: 'motore-quantitativo-locale' };
  }

  const configured = getConfiguredStockAnalysisLlms(db, userId);
  const reqModel = requestedModel ? String(requestedModel).trim() : '';
  const reqProv = (requestedProvider && String(requestedProvider).toLowerCase() !== 'auto')
    ? String(requestedProvider).trim().toLowerCase()
    : '';

  if (!reqModel && !reqProv) {
    const first = configured[0] || { provider: 'gemini', model: STOCK_ANALYSIS_MODEL || DEFAULT_STOCK_ANALYSIS_MODEL };
    return { provider: first.provider, model: first.model };
  }

  const matched = configured.find(item =>
    (!reqModel || item.model === reqModel) &&
    (!reqProv || item.provider === reqProv)
  );
  if (matched) {
    return { provider: matched.provider, model: matched.model };
  }

  const err = new Error('Il modello selezionato non rientra tra gli LLM configurati per le analisi titoli (max 10) su Impostazioni > AI & API Keys.');
  err.statusCode = 400;
  throw err;
}

/**
 * POST /api/ai/watchlist-analyze
 * Runs the style-specific AI analysis on a watchlist equity using a configured LLM (max 4) and archives the report.
 */
router.post('/watchlist-analyze', async (req, res) => {
  const {
    ticker,
    provider = null,
    model = null,
    customBaseUrl,
    customPrompt,
    skipLive = false
  } = req.body || {};

  const cleanTicker = String(ticker || '').trim().toUpperCase();
  if (!cleanTicker) {
    return res.status(400).json({ success: false, error: 'Ticker azionario obbligatorio.' });
  }

  try {
    const chosenLlm = resolveSelectedStockLlm(req.user.id, provider, model);
    const stockContext = await buildWatchlistStockContext({
      dbInstance: db,
      ticker: cleanTicker,
      yahooFinance,
      marketService,
      userId: req.user?.id || null,
      skipLive: Boolean(skipLive)
    });

    const effectiveKey = resolveApiKey(chosenLlm.provider, req.body?.apiKey, req.user.id);

    let result;
    try {
      result = await analyzeWatchlistStockWithAi({
        stockContext,
        customPrompt,
        model: chosenLlm.model,
        apiKey: effectiveKey,
        provider: chosenLlm.provider,
        customBaseUrl,
        allowHeuristicFallback: false
      });
    } catch (aiErr) {
      if (chosenLlm.provider === 'openrouter') {
        try {
          recordOpenRouterTransaction({
            dbInstance: db,
            userId: req.user.id,
            ticker: cleanTicker,
            operationType: 'STOCK_ANALYSIS',
            requestedModel: chosenLlm.model,
            telemetry: aiErr.openrouterTelemetry || {},
            status: 'FAILED',
            errorMessage: aiErr.message
          });
        } catch {}
      }
      throw aiErr;
    }

    if (!result || !result.message || !String(result.message).trim() || result.usedFallback) {
      return res.status(502).json({
        success: false,
        error: result?.errorMessage || 'Il modello LLM selezionato non ha risposto o ha restituito una risposta vuota.'
      });
    }

    const saved = saveWatchlistStockReport({
      dbInstance: db,
      userId: req.user.id,
      ticker: cleanTicker,
      result,
      stockContext,
      openrouterContext: {
        operationType: 'STOCK_ANALYSIS',
        requestedModel: chosenLlm.model
      }
    });

    return res.json({
      success: true,
      ticker: cleanTicker,
      equityCategory: result.equityCategory,
      equityCategorySource: result.equityCategorySource,
      styleLabel: result.styleLabel,
      verdict: saved.verdict,
      verdictSummary: saved.verdictSummary,
      promptVersion: saved.promptVersion || result.promptVersion || null,
      prompt: result.prompt,
      response: result.message,
      provider: result.provider,
      model: result.model,
      selectedProvider: chosenLlm.provider,
      selectedModel: chosenLlm.model,
      usedFallback: Boolean(result.usedFallback),
      openrouterUsage: saved.openrouterUsage || null,
      reportId: saved.reportId
    });
  } catch (err) {
    const status = err.statusCode || 500;
    return res.status(status).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/ai/watchlist-schedules
 * Lists queued and recurring AI stock analyses for the current user.
 */
router.get('/watchlist-schedules', (req, res) => {
  try {
    const rows = db.prepare(`
      SELECT s.*, r.report_title, r.verdict as report_verdict, r.model as report_model, r.created_at as report_created_at
      FROM ai_stock_schedules s
      LEFT JOIN ai_reports r ON r.id = s.last_report_id
      WHERE s.user_id = ?
      ORDER BY
        CASE s.status
          WHEN 'RUNNING' THEN 0
          WHEN 'RETRY_WAIT' THEN 1
          WHEN 'PENDING' THEN 2
          WHEN 'FAILED' THEN 3
          WHEN 'PAUSED' THEN 4
          ELSE 5
        END ASC,
        s.next_run_at ASC,
        s.id DESC
    `).all(req.user.id);

    const batches = db.prepare(`
      SELECT id, provider, model, external_batch_id, status, request_count, last_error, created_at, completed_at, updated_at
      FROM ai_batch_jobs
      WHERE user_id = ?
      ORDER BY id DESC
      LIMIT 10
    `).all(req.user.id);

    const configuredLlms = getConfiguredStockAnalysisLlms(db, req.user.id);
    return res.json({
      success: true,
      model: configuredLlms[0]?.model || STOCK_ANALYSIS_MODEL,
      stockAnalysisLlms: configuredLlms,
      schedules: rows,
      batches
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/ai/watchlist-schedules
 * Schedules or queues one stock or all watchlist equities using one of the user's configured max-4 LLMs.
 */
router.post('/watchlist-schedules', async (req, res) => {
  const {
    ticker,
    tickers = null,
    mode = 'SINGLE',
    provider = null,
    model = null,
    frequency = 'ONCE',
    runHour = 22,
    runMinute = 0,
    dayOfWeek = null,
    delaySeconds = 0,
    staggerSeconds = 20,
    startAt = null,
    intervalMinutes = null,
    triggerImmediateQueue = true,
    executionMode = 'QUEUE',
    useBatch = false
  } = req.body || {};

  try {
    const chosenLlm = resolveSelectedStockLlm(req.user.id, provider, model);
    if (chosenLlm.provider === 'heuristic') {
      return res.status(400).json({ success: false, error: 'Seleziona un LLM AI configurato per la schedulazione.' });
    }

    let targetTickers = [];
    if (String(mode).toUpperCase() === 'ALL_WATCHLIST' || String(ticker || '').toUpperCase() === 'ALL_WATCHLIST') {
      targetTickers = getBatchWatchlistTickers(db, req.user.id, req.user.role);
    } else if (Array.isArray(tickers) && tickers.length > 0) {
      targetTickers = Array.from(new Set(tickers.map(t => String(t || '').trim().toUpperCase()).filter(Boolean)));
    } else if (ticker) {
      targetTickers = [String(ticker).trim().toUpperCase()];
    }

    if (targetTickers.length === 0) {
      return res.status(400).json({ success: false, error: 'Nessun ticker azionario valido trovato da schedulare.' });
    }

    let parsedStartAt = null;
    if (startAt !== null && startAt !== undefined && String(startAt).trim() !== '') {
      const candidate = new Date(startAt);
      if (isNaN(candidate.getTime())) {
        return res.status(400).json({ success: false, error: 'Data e ora di inizio schedulazione batch non valide.' });
      }
      parsedStartAt = candidate;
    }

    let validatedIntervalMinutes = null;
    if (intervalMinutes !== null && intervalMinutes !== undefined && String(intervalMinutes).trim() !== '') {
      const parsedMin = Number(intervalMinutes);
      if (!Number.isFinite(parsedMin) || parsedMin < 1 || parsedMin > 120) {
        return res.status(400).json({ success: false, error: 'Il timing tra esecuzioni batch deve essere compreso tra 1 e 120 minuti.' });
      }
      validatedIntervalMinutes = Math.round(parsedMin);
    }

    const execModeUpper = String(executionMode || '').toUpperCase();
    const isTimedBatch = execModeUpper === 'TIMED_BATCH' || Boolean(parsedStartAt) || validatedIntervalMinutes !== null;
    const wantOpenRouterBatch = !isTimedBatch && (Boolean(useBatch) || execModeUpper === 'BATCH');
    const isAnyBatchMode = isTimedBatch || wantOpenRouterBatch;

    if (isAnyBatchMode) {
      const batchCheck = evaluateBatchModeSupport(chosenLlm.provider, chosenLlm.model);
      if (!batchCheck.supported) {
        return res.status(400).json({
          success: false,
          code: 'BATCH_LLM_REQUIRED',
          error: batchCheck.reason
        });
      }
    }

    if (wantOpenRouterBatch) {
      const batchOutcome = await submitWatchlistBatchJob({
        dbInstance: db,
        userId: req.user.id,
        tickers: targetTickers,
        provider: chosenLlm.provider,
        model: chosenLlm.model,
        frequency,
        runHour,
        runMinute,
        dayOfWeek
      });
      if (batchOutcome.schedules?.length > 0 && triggerImmediateQueue && String(frequency).toUpperCase() === 'ONCE') {
        setImmediate(() => {
          processDueStockAiSchedules({
            dbInstance: db,
            maxJobsPerTick: Math.max(2, batchOutcome.schedules.length),
            minGapMs: 15000
          }).catch(err => console.warn('[AI Batch Flex Fallback Error]:', err.message));
        });
      }
      return res.status(201).json({
        success: true,
        batchMode: true,
        executionMode: batchOutcome.mode,
        batchJob: batchOutcome.batchJob,
        provider: chosenLlm.provider,
        model: chosenLlm.model,
        count: batchOutcome.count,
        schedules: batchOutcome.schedules
      });
    }

    const created = createOrQueueStockSchedules({
      dbInstance: db,
      userId: req.user.id,
      tickers: targetTickers,
      provider: chosenLlm.provider,
      model: chosenLlm.model,
      frequency,
      runHour,
      runMinute,
      dayOfWeek,
      delaySeconds,
      staggerSeconds,
      startAt: parsedStartAt,
      intervalMinutes: validatedIntervalMinutes
    });

    const isDueRightNow = !parsedStartAt || parsedStartAt.getTime() <= Date.now() + 5000;
    // If queued ONCE and already due at/near now, kick off paced background processing asynchronously
    if (triggerImmediateQueue && String(frequency).toUpperCase() === 'ONCE' && Number(delaySeconds) <= 5 && isDueRightNow) {
      setImmediate(() => {
        processDueStockAiSchedules({
          dbInstance: db,
          maxJobsPerTick: Math.max(2, created.length),
          minGapMs: 8000
        }).catch(err => console.warn('[AI Schedule Background Run Error]:', err.message));
      });
    }

    return res.status(201).json({
      success: true,
      batchMode: isTimedBatch,
      executionMode: isTimedBatch ? 'TIMED_BATCH' : 'QUEUE',
      startAt: parsedStartAt ? parsedStartAt.toISOString() : null,
      intervalMinutes: validatedIntervalMinutes,
      provider: chosenLlm.provider,
      model: chosenLlm.model,
      count: created.length,
      schedules: created
    });
  } catch (err) {
    return res.status(err.statusCode || 400).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/ai/watchlist-batches/poll
 * Polls pending OpenRouter batch jobs on demand.
 */
router.post('/watchlist-batches/poll', async (req, res) => {
  try {
    const result = await pollPendingBatchJobs({ dbInstance: db, userId: req.user.id });
    return res.json({ success: true, ...result });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/ai/watchlist-schedules/process-due
 * Manually triggers processing of all due queued stock schedules and polls active batches.
 */
router.post('/watchlist-schedules/process-due', async (req, res) => {
  try {
    const nowIso = new Date().toISOString();
    const duePending = db.prepare(`
      SELECT id FROM ai_stock_schedules
      WHERE user_id = ? AND enabled = 1 AND status IN ('PENDING', 'RETRY_WAIT')
        AND (batch_job_id IS NULL OR batch_job_id = 0)
    `).all(req.user.id);

    // Ensure user-requested immediate flush makes ONCE items due immediately
    if (duePending.length > 0) {
      db.prepare(`
        UPDATE ai_stock_schedules
        SET next_run_at = ?, updated_at = datetime('now', 'localtime')
        WHERE user_id = ? AND enabled = 1 AND status IN ('PENDING', 'RETRY_WAIT') AND frequency = 'ONCE' AND next_run_at > ?
      `).run(nowIso, req.user.id, nowIso);
    }

    setImmediate(() => {
      processDueStockAiSchedules({
        dbInstance: db,
        maxJobsPerTick: Math.max(4, duePending.length || 4),
        minGapMs: 8000
      }).catch(err => console.warn('[AI Schedule ProcessDue Error]:', err.message));
      pollPendingBatchJobs({ dbInstance: db, userId: req.user.id }).catch(() => {});
    });

    return res.json({
      success: true,
      queuedCount: duePending.length,
      message: duePending.length > 0
        ? `Elaborazione coda avviata (${duePending.length} job in esecuzione).`
        : 'Verifica stato Batch avviata (nessun job in coda).'
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * DELETE /api/ai/watchlist-schedules/completed
 * Clears completed/failed one-shot schedules from the queue strip (preserving archived reports & recurring schedules).
 */
router.delete('/watchlist-schedules/completed', (req, res) => {
  try {
    const info = db.prepare(`
      DELETE FROM ai_stock_schedules
      WHERE user_id = ? AND frequency = 'ONCE' AND status IN ('COMPLETED', 'FAILED')
    `).run(req.user.id);
    const batchInfo = db.prepare(`
      DELETE FROM ai_batch_jobs
      WHERE user_id = ? AND status IN ('COMPLETED', 'FAILED', 'EXPIRED', 'CANCELLED')
    `).run(req.user.id);
    return res.json({
      success: true,
      deletedSchedules: info.changes || 0,
      deletedBatches: batchInfo.changes || 0
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * PATCH /api/ai/watchlist-schedules/:id
 * Updates schedule enabled state or timing parameters.
 */
router.patch('/watchlist-schedules/:id', (req, res) => {
  const { id } = req.params;
  const { enabled, frequency, runHour, runMinute } = req.body || {};
  try {
    const existing = db.prepare('SELECT * FROM ai_stock_schedules WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ success: false, error: 'Schedulazione non trovata.' });
    if (existing.user_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, error: 'Accesso negato.' });
    }

    const nextEnabled = enabled !== undefined ? (enabled ? 1 : 0) : existing.enabled;
    const nextFreq = frequency ? String(frequency).toUpperCase() : existing.frequency;
    const nextHour = runHour !== undefined ? Math.min(23, Math.max(0, parseInt(runHour, 10) || 0)) : existing.run_hour;
    const nextMin = runMinute !== undefined ? Math.min(59, Math.max(0, parseInt(runMinute, 10) || 0)) : existing.run_minute;
    const nextStatus = nextEnabled === 0 ? 'PAUSED' : (existing.status === 'PAUSED' || existing.status === 'FAILED' ? 'PENDING' : existing.status);

    db.prepare(`
      UPDATE ai_stock_schedules
      SET enabled = ?, frequency = ?, run_hour = ?, run_minute = ?, status = ?, updated_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(nextEnabled, nextFreq, nextHour, nextMin, nextStatus, existing.id);

    const updated = db.prepare('SELECT * FROM ai_stock_schedules WHERE id = ?').get(existing.id);
    return res.json({ success: true, schedule: updated });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/ai/watchlist-schedules/:id/run-now
 * Immediately executes or re-queues a scheduled stock analysis.
 */
router.post('/watchlist-schedules/:id/run-now', async (req, res) => {
  const { id } = req.params;
  const { sync = false } = req.body || {};
  try {
    const existing = db.prepare('SELECT * FROM ai_stock_schedules WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ success: false, error: 'Schedulazione non trovata.' });
    if (existing.user_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, error: 'Accesso negato.' });
    }

    db.prepare(`
      UPDATE ai_stock_schedules
      SET enabled = 1, status = 'PENDING', attempts = 0, last_error = NULL, next_run_at = ?, updated_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(new Date().toISOString(), existing.id);

    if (sync) {
      const result = await runSingleStockScheduleNow({
        dbInstance: db,
        scheduleId: existing.id,
        userId: existing.user_id
      });
      const updated = db.prepare('SELECT * FROM ai_stock_schedules WHERE id = ?').get(existing.id);
      return res.json({ success: result.success, result, schedule: updated });
    }

    setImmediate(() => {
      runSingleStockScheduleNow({
        dbInstance: db,
        scheduleId: existing.id,
        userId: existing.user_id
      }).catch(err => console.warn('[AI Schedule RunNow Error]:', err.message));
    });

    const queued = db.prepare('SELECT * FROM ai_stock_schedules WHERE id = ?').get(existing.id);
    return res.json({ success: true, queued: true, schedule: queued });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ success: false, error: err.message });
  }
});

/**
 * DELETE /api/ai/watchlist-schedules/:id
 * Deletes a scheduled stock analysis job.
 */
router.delete('/watchlist-schedules/:id', (req, res) => {
  const { id } = req.params;
  try {
    const existing = db.prepare('SELECT user_id FROM ai_stock_schedules WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ success: false, error: 'Schedulazione non trovata.' });
    if (existing.user_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, error: 'Accesso negato.' });
    }
    db.prepare('DELETE FROM ai_stock_schedules WHERE id = ?').run(id);
    return res.json({ success: true, message: 'Schedulazione eliminata.' });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/ai/openrouter/monitor
 * Returns live OpenRouter account/key balances, discount verification counters, and transaction ledger.
 */
router.get('/openrouter/monitor', async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const ticker = req.query.ticker || null;
    const limit = req.query.limit || 40;
    const apiKey = resolveApiKey('openrouter', null, req.user.id);

    const account = await fetchOpenRouterAccountSummary({ apiKey, forceRefresh });
    const usage = getOpenRouterUsageStats({ dbInstance: db, userId: req.user.id, ticker, limit });

    return res.json({
      success: true,
      account,
      summary: usage.summary,
      transactions: usage.transactions
    });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/ai/openrouter/transactions/:id/verify
 * Verifies exact OpenRouter billing/provider/discount data for a single transaction via /api/v1/generation.
 */
router.post('/openrouter/transactions/:id/verify', async (req, res) => {
  try {
    const apiKey = resolveApiKey('openrouter', null, req.user.id);
    const out = await verifyAndRefreshTransaction({
      dbInstance: db,
      userId: req.user.id,
      transactionId: Number(req.params.id),
      apiKey
    });
    return res.json({ success: true, ...out });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/ai/openrouter/verify-pending
 * Queries OpenRouter /api/v1/generation for all recent transactions awaiting authoritative cost verification.
 */
router.post('/openrouter/verify-pending', async (req, res) => {
  try {
    const apiKey = resolveApiKey('openrouter', null, req.user.id);
    const out = await verifyPendingTransactions({
      dbInstance: db,
      userId: req.user.id,
      apiKey,
      limit: Number(req.body?.limit || 15)
    });
    return res.json({ success: true, ...out });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ success: false, error: err.message });
  }
});

// =============================================================================
// PROMPT TEST LAB (Strumenti -> Test Prompt IA Titoli)
// =============================================================================

function getSavedPromptTests(userId) {
  try {
    const raw = getSetting(userId, 'prompt_test_saved_prompts', false);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function savePromptTestsList(userId, list) {
  const safeList = Array.isArray(list) ? list.slice(0, 30) : [];
  setSetting(userId, 'prompt_test_saved_prompts', JSON.stringify(safeList), false);
  return safeList;
}

function resolvePromptTestLlm(userId, requestedProvider = null, requestedModel = null) {
  const reqModel = requestedModel ? String(requestedModel).trim() : '';
  let reqProv = requestedProvider ? String(requestedProvider).trim().toLowerCase() : '';
  if (!reqProv || reqProv === 'auto') {
    if (reqModel) {
      reqProv = inferProviderForModel(reqModel) || '';
    }
  }
  if (!reqModel && (!reqProv || reqProv === 'auto')) {
    const configured = getConfiguredStockAnalysisLlms(db, userId);
    const first = configured[0];
    if (first) return { provider: first.provider, model: first.model };
    return { provider: 'auto', model: STOCK_ANALYSIS_MODEL || DEFAULT_STOCK_ANALYSIS_MODEL };
  }
  return {
    provider: reqProv || 'auto',
    model: reqModel || STOCK_ANALYSIS_MODEL || DEFAULT_STOCK_ANALYSIS_MODEL
  };
}

/**
 * GET /api/ai/prompt-test/presets
 * Returns built-in example prompts and the user's saved custom test prompts.
 */
router.get('/prompt-test/presets', (req, res) => {
  try {
    const savedPrompts = getSavedPromptTests(req.user.id);
    return res.json({
      success: true,
      presets: PROMPT_TEST_PRESETS,
      savedPrompts
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/ai/prompt-test/saved
 * Saves or updates a user-authored prompt in SQLite settings.
 */
router.post('/prompt-test/saved', (req, res) => {
  const { id, name, description = '', systemPrompt = '', prompt = '', defaultHorizon = '5 Years' } = req.body || {};
  const cleanName = String(name || '').trim();
  const cleanPrompt = String(prompt || '').trim();
  if (!cleanName) {
    return res.status(400).json({ success: false, error: 'Inserisci un nome per salvare il prompt.' });
  }
  if (!cleanPrompt) {
    return res.status(400).json({ success: false, error: 'Il contenuto del prompt non può essere vuoto.' });
  }

  try {
    const list = getSavedPromptTests(req.user.id);
    const cleanId = id && String(id).trim() ? String(id).trim() : `pt_${Date.now()}`;
    const entry = {
      id: cleanId,
      name: cleanName.slice(0, 120),
      description: String(description || '').trim().slice(0, 300),
      systemPrompt: String(systemPrompt || '').trim(),
      prompt: cleanPrompt,
      defaultHorizon: String(defaultHorizon || '5 Years').trim().slice(0, 40),
      updatedAt: new Date().toISOString()
    };
    const existingIdx = list.findIndex(item => item.id === cleanId);
    if (existingIdx >= 0) {
      list[existingIdx] = entry;
    } else {
      list.unshift(entry);
    }
    const savedPrompts = savePromptTestsList(req.user.id, list);
    return res.json({ success: true, savedPrompt: entry, savedPrompts });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * DELETE /api/ai/prompt-test/saved/:id
 */
router.delete('/prompt-test/saved/:id', (req, res) => {
  const targetId = String(req.params.id || '').trim();
  try {
    const list = getSavedPromptTests(req.user.id).filter(item => item.id !== targetId);
    const savedPrompts = savePromptTestsList(req.user.id, list);
    return res.json({ success: true, savedPrompts });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/ai/prompt-test/compile-context
 * Fetches/compiles the verified FolioTrack snapshot (Yahoo Finance + SEC EDGAR) and built-in style prompt for a ticker.
 */
router.post('/prompt-test/compile-context', async (req, res) => {
  const cleanTicker = String(req.body?.ticker || '').trim().toUpperCase();
  const skipLive = Boolean(req.body?.skipLive);
  if (!cleanTicker) {
    return res.status(400).json({ success: false, error: 'Seleziona o inserisci un ticker azionario.' });
  }

  try {
    const stockContext = await buildWatchlistStockContext({
      dbInstance: db,
      ticker: cleanTicker,
      yahooFinance,
      marketService,
      userId: req.user?.id || null,
      skipLive
    });
    const built = buildWatchlistStockAnalysisPrompt(stockContext, { dbInstance: db });
    const snapshotText = formatSnapshotContextForPromptTest(stockContext, built);
    return res.json({
      success: true,
      ticker: cleanTicker,
      name: stockContext.name,
      exchange: stockContext.exchange,
      currency: stockContext.currency,
      equityCategory: built.equityCategory,
      promptVersion: built.promptVersion,
      dataSourcesSummary: built.dataSourcesSummary,
      snapshotText,
      folioStylePrompt: built.prompt,
      priceContext: stockContext.priceContext
    });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/ai/prompt-test/run
 * Executes any custom or preset stock analysis prompt against the selected LLM without altering ai_reports.
 */
router.post('/prompt-test/run', async (req, res) => {
  const {
    ticker = '',
    horizon = '5 Years',
    prompt = '',
    systemPrompt = '',
    provider = null,
    model = null,
    apiKey = null,
    customBaseUrl = null,
    autoAnswerStep1 = true,
    injectFolioContext = true,
    skipLive = false,
    maxTokens = 12000,
    temperature = 0.3,
    enableWebSearch = false,
    reasoningEffort = 'medium'
  } = req.body || {};

  const cleanPrompt = String(prompt || '').trim();
  if (!cleanPrompt) {
    return res.status(400).json({ success: false, error: 'Il testo del prompt non può essere vuoto.' });
  }

  const cleanTicker = String(ticker || '').trim().toUpperCase();
  const needContext = Boolean(cleanTicker && (injectFolioContext || cleanPrompt === '{{LOAD_FOLIOTRACK_STYLE_PROMPT}}' || autoAnswerStep1));

  let stockContext = null;
  let builtFolioPrompt = null;
  let contextWarning = null;

  if (needContext && (injectFolioContext || cleanPrompt === '{{LOAD_FOLIOTRACK_STYLE_PROMPT}}')) {
    try {
      stockContext = await buildWatchlistStockContext({
        dbInstance: db,
        ticker: cleanTicker,
        yahooFinance,
        marketService,
        userId: req.user?.id || null,
        skipLive: Boolean(skipLive)
      });
      builtFolioPrompt = buildWatchlistStockAnalysisPrompt(stockContext, { dbInstance: db });
    } catch (ctxErr) {
      contextWarning = ctxErr.message;
      if (cleanPrompt === '{{LOAD_FOLIOTRACK_STYLE_PROMPT}}') {
        return res.status(ctxErr.statusCode || 400).json({ success: false, error: ctxErr.message });
      }
    }
  }

  const compiled = buildPromptTestExecutionPayload({
    prompt: cleanPrompt,
    systemPrompt,
    ticker: cleanTicker,
    horizon,
    autoAnswerStep1: Boolean(autoAnswerStep1),
    injectFolioContext: Boolean(injectFolioContext),
    stockContext,
    builtFolioPrompt
  });

  const chosen = resolvePromptTestLlm(req.user.id, provider, model);
  const effectiveKey = resolveApiKey(chosen.provider, apiKey, req.user.id);

  let aiResult;
  try {
    aiResult = await runCustomStockPromptTest({
      prompt: compiled.compiledUserPrompt,
      systemPrompt: compiled.systemPromptUsed,
      provider: chosen.provider,
      model: chosen.model,
      apiKey: effectiveKey,
      customBaseUrl,
      maxTokens,
      temperature,
      enableWebSearch: Boolean(enableWebSearch),
      reasoningEffort
    });
  } catch (aiErr) {
    if (chosen.provider === 'openrouter') {
      try {
        recordOpenRouterTransaction({
          dbInstance: db,
          userId: req.user.id,
          ticker: cleanTicker || null,
          operationType: 'PROMPT_TEST',
          requestedModel: chosen.model,
          telemetry: aiErr.openrouterTelemetry || {},
          status: 'FAILED',
          errorMessage: aiErr.message
        });
      } catch {}
    }
    return res.status(502).json({ success: false, error: aiErr.message });
  }

  let openrouterTxRow = null;
  if (aiResult.provider === 'openrouter') {
    try {
      const recorded = recordOpenRouterTransaction({
        dbInstance: db,
        userId: req.user.id,
        ticker: cleanTicker || null,
        operationType: 'PROMPT_TEST',
        requestedModel: aiResult.requestedModel || chosen.model,
        telemetry: aiResult.telemetry || {},
        status: 'COMPLETED'
      });
      if (recorded && recorded.transaction) {
        openrouterTxRow = formatTransactionRowForClient(recorded.transaction);
      }
    } catch {}
  }

  const parsedOut = detectAndExtractPromptOutput(aiResult.text);

  return res.json({
    success: true,
    ticker: cleanTicker || null,
    horizon: compiled.horizon,
    provider: aiResult.provider,
    model: aiResult.model,
    requestedModel: aiResult.requestedModel,
    latencyMs: aiResult.latencyMs,
    output: aiResult.text,
    detectedFormat: parsedOut.detectedFormat,
    cleanHtml: parsedOut.cleanHtml,
    compiledUserPrompt: compiled.compiledUserPrompt,
    systemPromptUsed: compiled.systemPromptUsed,
    dataSourcesSummary: builtFolioPrompt?.dataSourcesSummary || null,
    contextInjected: Boolean(stockContext && injectFolioContext),
    contextWarning,
    usage: aiResult.telemetry?.usage || null,
    openrouterTransaction: openrouterTxRow
  });
});

module.exports = router;
