const express = require('express');
const router = express.Router();
const { getDb } = require('../db');
const { requireAuth } = require('../middlewares/authMiddleware');
const yahooFinance = require('../services/yahooFinance');
const secEdgarService = require('../services/secEdgarService');
const marketService = require('../services/marketService');
const {
  getImportantNewsForTicker,
  getImportantNewsMapForTickers,
  runAiNewsSearchForAssets
} = require('../services/newsService');
const { checkWatchlistPriceAlerts } = require('../services/notificationService');
const {
  normalizeWatchlistAlertType,
  sanitizeAnalysisUrl,
  evaluateWatchlistAlertTrigger
} = require('../utils/watchlistAlerts');
const {
  EQUITY_STYLE_CATEGORIES,
  normalizeEquityStyleCategory,
  isEquityAssetType,
  resolveEffectiveEquityCategory
} = require('../utils/equityStyle');
const { normalizeStockRating } = require('../utils/watchlistAiPrompt');

router.use(requireAuth);

/**
 * Computes historical percentage changes for 1W, 1M, 3M, 1Y, 3Y.
 *
 * @param {object} db - SQLite database instance
 * @param {string} ticker - Asset symbol
 * @param {number} currentPrice - Latest available price
 * @returns {object} Percentage changes across 1W, 1M, 3M, 1Y, 3Y
 */
function computePeriodChanges(db, ticker, currentPrice, quoteDate = null) {
  if (!currentPrice || currentPrice <= 0) {
    return { '1W': null, '1M': null, '3M': null, '1Y': null, '3Y': null };
  }

  const cleanDate = quoteDate && /^\d{4}-\d{2}-\d{2}/.test(String(quoteDate))
    ? String(quoteDate).slice(0, 10)
    : null;
  const now = cleanDate ? new Date(`${cleanDate}T12:00:00Z`) : new Date();
  const getRefDate = (daysAgo) => {
    const d = new Date(now.getTime() - daysAgo * 24 * 60 * 60 * 1000);
    return d.toISOString().split('T')[0];
  };

  const d1w = getRefDate(7);
  const d1m = getRefDate(30);
  const d3m = getRefDate(90);
  const d1y = getRefDate(365);
  const d3y = getRefDate(1095);

  const stmt = db.prepare(`
    SELECT date, close
    FROM asset_quotes
    WHERE ticker = ? AND date <= ?
    ORDER BY date DESC
    LIMIT 1
  `);

  const p1w = stmt.get(ticker, d1w)?.close;
  const p1m = stmt.get(ticker, d1m)?.close;
  const p3m = stmt.get(ticker, d3m)?.close;
  const p1y = stmt.get(ticker, d1y)?.close;
  const p3y = stmt.get(ticker, d3y)?.close;

  const pct = (oldP) => (oldP && oldP > 0) ? Number((((currentPrice - oldP) / oldP) * 100).toFixed(2)) : null;

  return {
    '1W': pct(p1w),
    '1M': pct(p1m),
    '3M': pct(p3m),
    '1Y': pct(p1y),
    '3Y': pct(p3y)
  };
}

/**
 * Fetches live fundamentals prioritizing SEC EDGAR XBRL (edgartools / CompanyFacts) first for eligible US/ADR stocks,
 * enriched with / falling back to Yahoo Finance for market multiples, consensus, quarterlies, and non-US equities.
 */
async function fetchAndEnrichStockFundamentals({
  db,
  ticker,
  userId = null,
  forceRefresh = false,
  countryHint = null,
  currencyHint = null
}) {
  const cleanTicker = String(ticker || '').trim().toUpperCase();
  const assetRow = db.prepare('SELECT * FROM assets WHERE ticker = ?').get(cleanTicker) || null;
  const effCountry = countryHint || assetRow?.country || null;
  const effCurrency = currencyHint || assetRow?.currency || null;

  let edgarData = null;
  if (secEdgarService.isSecEdgarEligible(cleanTicker, effCountry, effCurrency)) {
    try {
      edgarData = await secEdgarService.getSecEdgarFundamentals({
        ticker: cleanTicker,
        dbInstance: db,
        userId,
        country: effCountry,
        currency: effCurrency,
        forceRefresh
      });
    } catch (edgarErr) {
      console.warn(`[Analysis] SEC EDGAR fetch failed for ${cleanTicker}:`, edgarErr.message);
    }
  }

  let liveFundamentals = null;
  try {
    liveFundamentals = await yahooFinance.getFundamentals(cleanTicker);
  } catch (yfErr) {
    console.warn(`[Analysis] Yahoo fundamentals fallback failed for ${cleanTicker}:`, yfErr.message);
  }

  // Retry SEC EDGAR if Yahoo revealed US/ADR eligibility missing from local asset row
  if (!edgarData && liveFundamentals && secEdgarService.isSecEdgarEligible(cleanTicker, liveFundamentals.country, liveFundamentals.currency)) {
    try {
      edgarData = await secEdgarService.getSecEdgarFundamentals({
        ticker: cleanTicker,
        dbInstance: db,
        userId,
        country: liveFundamentals.country,
        currency: liveFundamentals.currency,
        forceRefresh
      });
    } catch (edgarErr) {
      console.warn(`[Analysis] SEC EDGAR secondary fetch skipped for ${cleanTicker}:`, edgarErr.message);
    }
  }

  if (liveFundamentals && edgarData) {
    liveFundamentals = secEdgarService.mergeSecEdgarIntoFundamentals(liveFundamentals, edgarData, {
      fxRate: Number(liveFundamentals.fxRateToTradingCurrency) || 1
    });
    liveFundamentals.primarySource = 'SEC_EDGAR_AND_YAHOO';
  } else if (!liveFundamentals && edgarData && edgarData.success) {
    const m = edgarData.metrics || {};
    const lf = edgarData.latestFiling || {};
    const unit = m.operatingCashflow?.unit || m.revenueTTM?.unit || effCurrency || 'USD';
    liveFundamentals = secEdgarService.mergeSecEdgarIntoFundamentals({
      ticker: cleanTicker,
      companyName: edgarData.companyName || assetRow?.name || cleanTicker,
      currency: unit,
      financialCurrency: unit,
      sector: assetRow?.sector || 'N/D',
      industry: assetRow?.industry || 'N/D',
      country: effCountry || 'United States',
      currentPrice: Number(assetRow?.currentPrice) || null,
      previousClose: Number(assetRow?.previousClose) || null,
      totalRevenue: m.revenueTTM?.value ?? null,
      grossProfits: m.grossProfit?.value ?? null,
      netIncome: m.netIncome?.value ?? null,
      operatingIncome: m.operatingIncome?.value ?? null,
      totalCash: m.cashAndEquivalents?.value ?? null,
      totalDebt: m.debt?.totalDebt ?? null,
      operatingCashflow: m.operatingCashflow?.value ?? null,
      capitalExpenditures: m.capitalExpenditures?.value ?? null,
      freeCashflow: m.freeCashflow?.value ?? null,
      latestQuarter: m.quarterlyRevenue ? {
        quarter: lf.form || 'SEC XBRL',
        periodEndDate: m.quarterlyRevenue.periodEnd || lf.periodEndDate || null,
        reportedDate: m.quarterlyRevenue.filingDate || lf.filingDate || null,
        revenue: m.quarterlyRevenue.latestValue ?? null
      } : null
    }, edgarData);
    liveFundamentals.primarySource = 'SEC_EDGAR_ONLY';
  } else if (liveFundamentals) {
    liveFundamentals.primarySource = 'YAHOO_FINANCE';
  }

  if (liveFundamentals) {
    try {
      db.prepare(`
        INSERT INTO analysis_fundamentals_cache (ticker, data, updatedAt)
        VALUES (?, ?, datetime('now'))
        ON CONFLICT(ticker) DO UPDATE SET
          data = excluded.data,
          updatedAt = datetime('now')
      `).run(cleanTicker, JSON.stringify(liveFundamentals));
    } catch (cacheErr) {
      console.warn('[Analysis] Cache save error:', cacheErr.message);
    }

    // Refine automatic equity style classification (unless MANUAL override)
    try {
      const watchManual = db.prepare('SELECT COALESCE(manualOverride, 0) as manualOverride FROM analysis_watchlist WHERE ticker = ?').get(cleanTicker);
      const isLockedManual = (assetRow && assetRow.equityCategorySource === 'MANUAL') || (watchManual && Number(watchManual.manualOverride) === 1);
      if (assetRow && isEquityAssetType(assetRow.type, assetRow.ticker, assetRow.name) && !isLockedManual) {
        const nextSector = (liveFundamentals.sector && liveFundamentals.sector !== 'N/D')
          ? yahooFinance.normalizeGicsSector(liveFundamentals.sector, liveFundamentals.industry)
          : assetRow.sector;
        const nextIndustry = (liveFundamentals.industry && liveFundamentals.industry !== 'N/D')
          ? liveFundamentals.industry
          : assetRow.industry;
        const styleInfo = resolveEffectiveEquityCategory({
          ...assetRow,
          sector: nextSector,
          industry: nextIndustry,
          pe: liveFundamentals.trailingPE ?? assetRow.pe,
          forwardPE: liveFundamentals.forwardPE ?? assetRow.forwardPE,
          beta: liveFundamentals.beta ?? assetRow.beta,
          dividendYield: liveFundamentals.dividendYield ?? assetRow.dividendYield
        }, liveFundamentals);
        db.prepare(`
          UPDATE assets
          SET sector = COALESCE(?, sector),
              industry = COALESCE(?, industry),
              beta = COALESCE(?, beta),
              equityCategory = COALESCE(?, equityCategory),
              equityCategorySource = 'AUTO',
              updatedAt = datetime('now')
          WHERE id = ?
        `).run(
          (nextSector && nextSector !== 'Unclassified') ? nextSector : null,
          nextIndustry || null,
          liveFundamentals.beta ?? null,
          styleInfo.equityCategory,
          assetRow.id
        );
        if (styleInfo.equityCategory) {
          db.prepare('UPDATE analysis_watchlist SET equityCategory = ?, manualOverride = 0 WHERE ticker = ? AND COALESCE(manualOverride, 0) = 0').run(styleInfo.equityCategory, cleanTicker);
        }
      }
    } catch {}
  }

  return liveFundamentals;
}

/**
 * POST /api/analysis/refresh-all
 * Refreshes quotes, 5Y historical series, quarterlies, and fundamentals for ALL equity assets in Analisi,
 * prioritizing SEC EDGAR XBRL for eligible US/ADR equities and Yahoo Finance for market/non-US data.
 */
router.post('/refresh-all', async (req, res) => {
  try {
    const db = getDb();
    const isAdmin = req.user && req.user.role === 'admin';
    const userScopeSql = isAdmin
      ? ''
      : 'AND t.portfolioId IN (SELECT portfolio_id FROM portfolio_users WHERE user_id = ?)';
    const equityParams = isAdmin ? [] : [req.user.id];

    const portfolioRows = db.prepare(`
      SELECT DISTINCT TRIM(UPPER(t.assetTicker)) as ticker
      FROM transactions t
      LEFT JOIN assets a ON TRIM(UPPER(t.assetTicker)) = TRIM(UPPER(a.ticker))
      WHERE t.assetTicker IS NOT NULL
        AND TRIM(t.assetTicker) != ''
        AND TRIM(UPPER(t.assetTicker)) NOT IN ('CASH', 'EUR', 'USD', 'DEPOSIT', 'WITHDRAWAL')
        AND (a.type IS NULL OR TRIM(a.type) = '' OR UPPER(TRIM(a.type)) IN ('EQUITY', 'STOCK'))
        AND UPPER(TRIM(COALESCE(a.type, ''))) NOT IN ('DEPOSITO_VINCOLATO', 'BUONO_POSTALE', 'TFR', 'FONDO_PENSIONE')
        ${userScopeSql}
    `).all(...equityParams);

    const watchRows = db.prepare('SELECT TRIM(UPPER(ticker)) as ticker, name FROM analysis_watchlist').all();

    const tickerSet = new Set();
    for (const r of portfolioRows) {
      if (r.ticker && isEquityAssetType('EQUITY', r.ticker, r.ticker)) tickerSet.add(r.ticker);
    }
    for (const w of watchRows) {
      if (w.ticker && isEquityAssetType('EQUITY', w.ticker, w.name || w.ticker)) tickerSet.add(w.ticker);
    }

    const tickers = Array.from(tickerSet).sort();
    const CONCURRENCY = 3;
    const details = new Array(tickers.length);
    let cursor = 0;

    async function worker() {
      while (cursor < tickers.length) {
        const idx = cursor++;
        const sym = tickers[idx];
        let quoteOk = false;
        let historyOk = false;
        let fundamentalsOk = false;
        let source = 'Yahoo Finance';

        try {
          const q = await marketService.fetchUnifiedQuote(sym);
          quoteOk = Boolean(q);
        } catch {}

        try {
          const h = await marketService.fetchUnifiedHistorical(sym, '5Y');
          historyOk = Array.isArray(h) ? h.length > 0 : Boolean(h);
        } catch {}

        try {
          const fund = await fetchAndEnrichStockFundamentals({
            db,
            ticker: sym,
            userId: req.user?.id || null,
            forceRefresh: true
          });
          if (fund) {
            fundamentalsOk = true;
            if (fund.edgar && fund.edgar.form) {
              source = fund.primarySource === 'SEC_EDGAR_ONLY'
                ? `SEC EDGAR (${fund.edgar.form})`
                : `SEC EDGAR (${fund.edgar.form}) + yF`;
            } else {
              source = 'Yahoo Finance';
            }
          }
        } catch {}

        details[idx] = { ticker: sym, quoteOk, historyOk, fundamentalsOk, source };
      }
    }

    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, Math.max(1, tickers.length)) }, () => worker()));

    const validDetails = details.filter(Boolean);
    const updatedCount = validDetails.filter(d => d.quoteOk || d.historyOk || d.fundamentalsOk).length;
    const edgarCount = validDetails.filter(d => d.fundamentalsOk && d.source.includes('SEC EDGAR')).length;
    const yahooCount = validDetails.filter(d => d.fundamentalsOk && !d.source.includes('SEC EDGAR')).length;
    const failedCount = validDetails.filter(d => !d.quoteOk && !d.historyOk && !d.fundamentalsOk).length;

    return res.json({
      success: true,
      total: validDetails.length,
      updated: updatedCount,
      edgarCount,
      yahooCount,
      failed: failedCount,
      details: validDetails
    });
  } catch (err) {
    console.error('[Analysis] Refresh all error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/analysis/news-search
 * Runs on-demand AI news discovery & ranking across all Analisi equity assets (or a targeted ticker/list)
 * and persists the top 2 most important and recent news items per asset.
 */
router.post('/news-search', async (req, res) => {
  try {
    const db = getDb();
    const rawTicker = req.body?.ticker ? String(req.body.ticker).trim().toUpperCase() : null;
    const rawTickers = Array.isArray(req.body?.tickers)
      ? req.body.tickers.map(t => String(t || '').trim().toUpperCase()).filter(Boolean)
      : (rawTicker ? [rawTicker] : null);

    const result = await runAiNewsSearchForAssets({
      dbInstance: db,
      userId: req.user.id,
      tickers: rawTickers,
      provider: req.body?.provider || null,
      model: req.body?.model || null,
      skipLive: req.body?.skipLive === true
    });

    const importantNewsByTicker = {};
    if (Array.isArray(rawTickers) && rawTickers.length > 0) {
      for (const sym of rawTickers) {
        importantNewsByTicker[sym] = getImportantNewsForTicker(sym, 2, db);
      }
    }

    return res.json({
      ...result,
      importantNewsByTicker
    });
  } catch (err) {
    console.error('[Analysis] AI news search error:', err);
    return res.status(500).json({ success: false, error: 'Errore ricerca IA news: ' + err.message });
  }
});

/**
 * GET /api/analysis/:ticker/news
 * Returns the top 2 AI-curated important news items for a single ticker.
 */
router.get('/:ticker/news', (req, res) => {
  const ticker = String(req.params.ticker || '').trim().toUpperCase();
  if (!ticker) {
    return res.status(400).json({ success: false, error: 'Ticker obbligatorio' });
  }
  const db = getDb();
  const news = getImportantNewsForTicker(ticker, 2, db);
  return res.json({
    success: true,
    ticker,
    news
  });
});

/**
 * GET /api/analysis
 * Returns all equity assets present in portfolios and tracked watchlist assets,
 * with real-time quotes, 1W/1M/3M/1Y/3Y % performance variations, and SL/TP target statuses.
 */
router.get('/', async (req, res) => {
  try {
    const db = getDb();

    // 1. Portfolio Equities (from actual transactions in accessible portfolios)
    // Uses TRIM and UPPER so casing or trailing spaces never cause a mismatch.
    // LEFT JOIN assets ensuring assets are included even if missing from assets catalog or type is unclassified.
    const isAdmin = req.user && req.user.role === 'admin';
    const userScopeSql = isAdmin
      ? ''
      : 'AND t.portfolioId IN (SELECT portfolio_id FROM portfolio_users WHERE user_id = ?)';
    const equityParams = isAdmin ? [] : [req.user.id];

    const portfolioEquities = db.prepare(`
      SELECT
        TRIM(UPPER(t.assetTicker)) as ticker,
        COALESCE(MAX(a.name), TRIM(UPPER(t.assetTicker))) as name,
        COALESCE(MAX(a.type), 'EQUITY') as type,
        COALESCE(MAX(a.currentPrice), 0.0) as currentPrice,
        COALESCE(MAX(a.currency), 'USD') as currency,
        MAX(a.country) as country,
        MAX(a.region) as region,
        MAX(a.sector) as sector,
        MAX(a.industry) as industry,
        MAX(a.pe) as pe,
        MAX(a.forwardPE) as forwardPE,
        MAX(a.beta) as beta,
        MAX(a.dividendYield) as dividendYield,
        MAX(a.equityCategory) as equityCategory,
        MAX(a.equityCategorySource) as equityCategorySource,
        MAX(a.previousClose) as previousClose,
        MAX(a.quoteDate) as quoteDate,
        MAX(a.preMarketPrice) as preMarketPrice,
        MAX(a.preMarketChange) as preMarketChange,
        MAX(a.preMarketChangePercent) as preMarketChangePercent,
        MAX(a.preMarketTime) as preMarketTime,
        MAX(a.marketState) as marketState,
        SUM(CASE WHEN t.type = 'BUY' THEN t.quantity WHEN t.type = 'SELL' THEN -t.quantity ELSE 0 END) as netQty,
        COUNT(CASE WHEN t.type IN ('BUY', 'SELL') THEN 1 END) as tradeCount
      FROM transactions t
      LEFT JOIN assets a ON TRIM(UPPER(t.assetTicker)) = TRIM(UPPER(a.ticker))
      WHERE t.assetTicker IS NOT NULL
        AND TRIM(t.assetTicker) != ''
        AND TRIM(UPPER(t.assetTicker)) NOT IN ('CASH', 'EUR', 'USD', 'DEPOSIT', 'WITHDRAWAL')
        AND (a.type IS NULL OR TRIM(a.type) = '' OR UPPER(TRIM(a.type)) IN ('EQUITY', 'STOCK'))
        AND UPPER(TRIM(COALESCE(a.type, ''))) NOT IN ('DEPOSITO_VINCOLATO', 'BUONO_POSTALE', 'TFR', 'FONDO_PENSIONE')
        AND NOT (
          TRIM(UPPER(t.assetTicker)) LIKE 'CD_%' OR
          TRIM(UPPER(t.assetTicker)) LIKE 'CD-%' OR
          TRIM(UPPER(t.assetTicker)) LIKE 'BP_%' OR
          TRIM(UPPER(t.assetTicker)) LIKE 'BP-%' OR
          TRIM(UPPER(t.assetTicker)) LIKE 'BFP%' OR
          TRIM(UPPER(t.assetTicker)) LIKE '%IFIS%' OR
          TRIM(UPPER(t.assetTicker)) LIKE '%RENDIMAX%' OR
          UPPER(TRIM(COALESCE(a.name, ''))) LIKE '%CONTO DEPOSITO%' OR
          UPPER(TRIM(COALESCE(a.name, ''))) LIKE '%DEPOSITO VINCOLATO%' OR
          UPPER(TRIM(COALESCE(a.name, ''))) LIKE '%BUONO POSTALE%'
        )
        ${userScopeSql}
      GROUP BY TRIM(UPPER(t.assetTicker))
      HAVING SUM(CASE WHEN t.type = 'BUY' THEN t.quantity WHEN t.type = 'SELL' THEN -t.quantity ELSE 0 END) > 1e-6
         OR COUNT(CASE WHEN t.type IN ('BUY', 'SELL') THEN 1 END) > 0
    `).all(...equityParams);

    // 2. Watchlist / Monitored Items
    let watchlistRows = [];
    try {
      watchlistRows = db.prepare(`
        SELECT
          TRIM(UPPER(w.ticker)) as ticker,
          w.name as watchlistName,
          w.stopLoss,
          w.takeProfit,
          w.alertType,
          w.alertPrice,
          w.alertBaselinePrice,
          w.analysisUrl,
          w.notes,
          w.isMonitored,
          w.equityCategory as watchlistEquityCategory,
          COALESCE(w.manualOverride, 0) as manualOverride,
          COALESCE(a.name, w.name, w.ticker) as assetName,
          COALESCE(a.type, 'EQUITY') as type,
          COALESCE(a.currentPrice, 0.0) as currentPrice,
          COALESCE(a.currency, 'EUR') as currency,
          a.country,
          a.region,
          a.sector,
          a.industry,
          a.pe,
          a.forwardPE,
          a.beta,
          a.dividendYield,
          a.equityCategory,
          a.equityCategorySource,
          a.previousClose,
          a.quoteDate,
          a.preMarketPrice,
          a.preMarketChange,
          a.preMarketChangePercent,
          a.preMarketTime,
          a.marketState
        FROM analysis_watchlist w
        LEFT JOIN assets a ON TRIM(UPPER(w.ticker)) = TRIM(UPPER(a.ticker))
      `).all();
    } catch (err) {
      console.warn('[Analysis] Watchlist query fallback:', err.message);
    }

    const watchlistMap = new Map();
    for (const w of watchlistRows) {
      watchlistMap.set(w.ticker.toUpperCase(), w);
    }

    // Lookup cached fundamentals (PEG ratio, P/E) for instant display in table
    const fundamentalsCacheMap = new Map();
    try {
      const cacheRows = db.prepare(`SELECT ticker, data FROM analysis_fundamentals_cache`).all();
      for (const row of cacheRows) {
        try {
          const parsed = JSON.parse(row.data);
          fundamentalsCacheMap.set(row.ticker.toUpperCase(), parsed);
        } catch { }
      }
    } catch { }

    // Lookup latest executed Asset AI analysis recommendation per ticker for this user
    const latestAiByTicker = new Map();
    if (req.user && req.user.id) {
      try {
        const aiRows = db.prepare(`
          SELECT id, TRIM(UPPER(ticker)) as ticker, verdict, verdict_summary, model, provider, prompt_version, equity_category, created_at
          FROM ai_reports
          WHERE user_id = ?
            AND report_type = 'WATCHLIST_STOCK_ANALYSIS'
            AND ticker IS NOT NULL
            AND TRIM(ticker) != ''
            AND verdict IS NOT NULL
            AND TRIM(verdict) != ''
          ORDER BY datetime(created_at) DESC, id DESC
        `).all(req.user.id);
        for (const row of aiRows) {
          const sym = String(row.ticker || '').trim().toUpperCase();
          if (!sym || latestAiByTicker.has(sym)) continue;
          const cleanVerdict = normalizeStockRating(row.verdict);
          if (!cleanVerdict) continue;
          latestAiByTicker.set(sym, {
            reportId: row.id,
            verdict: cleanVerdict,
            summary: row.verdict_summary || null,
            model: row.model || null,
            provider: row.provider || null,
            promptVersion: row.prompt_version || null,
            equityCategory: row.equity_category || null,
            createdAt: row.created_at || null
          });
        }
      } catch { }
    }

    const itemsMap = new Map();

    const persistAutoCatStmt = db.prepare("UPDATE assets SET equityCategory = ?, equityCategorySource = 'AUTO' WHERE ticker = ? AND (equityCategorySource IS NULL OR equityCategorySource != 'MANUAL')");
    const persistWatchAutoCatStmt = db.prepare('UPDATE analysis_watchlist SET equityCategory = ?, manualOverride = 0 WHERE ticker = ? AND COALESCE(manualOverride, 0) = 0');

    // Add portfolio equities
    // Origin is 'OPEN' if remaining position > 0, or 'CLOSE' if historical trades exist but net position is 0
    for (const eq of portfolioEquities) {
      const sym = eq.ticker.toUpperCase();
      const w = watchlistMap.get(sym);
      const fund = fundamentalsCacheMap.get(sym);
      const netQty = Number(eq.netQty) || 0;
      const isOpen = netQty > 1e-6;
      const origin = isOpen ? 'OPEN' : 'CLOSE';

      const resolvedCountry = eq.country || (fund && fund.country && fund.country !== 'N/D' ? fund.country : '') || '';
      const resolvedRegion = eq.region || '';
      const styleInfo = resolveEffectiveEquityCategory({
        ticker: sym,
        name: eq.name,
        type: eq.type || 'EQUITY',
        sector: eq.sector,
        industry: eq.industry,
        pe: eq.pe,
        forwardPE: eq.forwardPE,
        beta: eq.beta,
        dividendYield: eq.dividendYield,
        equityCategory: (w && Number(w.manualOverride) === 1 && w.watchlistEquityCategory) ? w.watchlistEquityCategory : eq.equityCategory,
        equityCategorySource: (w && Number(w.manualOverride) === 1 && w.watchlistEquityCategory) ? 'MANUAL' : eq.equityCategorySource,
        manualOverride: w ? Number(w.manualOverride) === 1 : false
      }, fund);
      if (styleInfo.equityCategory && styleInfo.equityCategorySource === 'AUTO') {
        if (styleInfo.equityCategory !== eq.equityCategory) {
          try { persistAutoCatStmt.run(styleInfo.equityCategory, sym); } catch {}
        }
        if (w && Number(w.manualOverride) === 0 && styleInfo.equityCategory !== w.watchlistEquityCategory) {
          try { persistWatchAutoCatStmt.run(styleInfo.equityCategory, sym); } catch {}
        }
      }

      itemsMap.set(sym, {
        ticker: sym,
        name: eq.name,
        type: eq.type || 'EQUITY',
        sector: (fund && fund.sector && fund.sector !== 'N/D') ? fund.sector : (eq.sector || null),
        equityCategory: styleInfo.equityCategory,
        equityCategorySource: styleInfo.equityCategorySource,
        equityCategoryReason: styleInfo.equityCategoryReason,
        currentPrice: Number(eq.currentPrice) || 0.0,
        currency: eq.currency || 'USD',
        country: resolvedCountry || null,
        region: resolvedRegion || null,
        marketArea: yahooFinance.classifyEquityMarketArea(sym, resolvedCountry, resolvedRegion),
        previousClose: Number(eq.previousClose) || Number(eq.currentPrice) || 0.0,
        quoteDate: eq.quoteDate ? String(eq.quoteDate).slice(0, 10) : null,
        preMarketPrice: (eq.preMarketPrice !== undefined && eq.preMarketPrice !== null) ? Number(eq.preMarketPrice) : null,
        preMarketChange: (eq.preMarketChange !== undefined && eq.preMarketChange !== null) ? Number(eq.preMarketChange) : null,
        preMarketChangePercent: (eq.preMarketChangePercent !== undefined && eq.preMarketChangePercent !== null) ? Number(eq.preMarketChangePercent) : null,
        preMarketTime: eq.preMarketTime || null,
        marketState: eq.marketState || null,
        origin,
        inPortfolio: isOpen,
        netQuantity: netQty,
        isMonitored: w ? Boolean(w.isMonitored) : true,
        stopLoss: w && w.stopLoss !== null ? Number(w.stopLoss) : null,
        takeProfit: w && w.takeProfit !== null ? Number(w.takeProfit) : null,
        alertType: w && w.alertType ? normalizeWatchlistAlertType(w.alertType) : null,
        alertPrice: w && w.alertPrice !== null && w.alertPrice !== undefined ? Number(w.alertPrice) : null,
        alertBaselinePrice: w && w.alertBaselinePrice !== null && w.alertBaselinePrice !== undefined ? Number(w.alertBaselinePrice) : null,
        analysisUrl: w && w.analysisUrl ? w.analysisUrl : null,
        notes: w ? w.notes : null,
        pegRatio: fund && fund.pegRatio !== undefined ? fund.pegRatio : null,
        trailingPE: fund && fund.trailingPE !== undefined ? fund.trailingPE : null
      });
    }

    // Add standalone monitored assets (never traded in portfolios -> WATCHLIST)
    for (const w of watchlistRows) {
      const sym = w.ticker.toUpperCase();
      if (!itemsMap.has(sym)) {
        const fund = fundamentalsCacheMap.get(sym);
        const resolvedCountry = w.country || (fund && fund.country && fund.country !== 'N/D' ? fund.country : '') || '';
        const resolvedRegion = w.region || '';
        const styleInfo = resolveEffectiveEquityCategory({
          ticker: sym,
          name: w.assetName || w.watchlistName || sym,
          type: w.type || 'EQUITY',
          sector: w.sector,
          industry: w.industry,
          pe: w.pe,
          forwardPE: w.forwardPE,
          beta: w.beta,
          dividendYield: w.dividendYield,
          equityCategory: (Number(w.manualOverride) === 1 && w.watchlistEquityCategory) ? w.watchlistEquityCategory : w.equityCategory,
          equityCategorySource: (Number(w.manualOverride) === 1 && w.watchlistEquityCategory) ? 'MANUAL' : w.equityCategorySource,
          manualOverride: Number(w.manualOverride) === 1
        }, fund);
        if (styleInfo.equityCategory && styleInfo.equityCategorySource === 'AUTO') {
          if (styleInfo.equityCategory !== w.equityCategory) {
            try { persistAutoCatStmt.run(styleInfo.equityCategory, sym); } catch {}
          }
          if (Number(w.manualOverride) === 0 && styleInfo.equityCategory !== w.watchlistEquityCategory) {
            try { persistWatchAutoCatStmt.run(styleInfo.equityCategory, sym); } catch {}
          }
        }

        itemsMap.set(sym, {
          ticker: sym,
          name: w.assetName || w.watchlistName || sym,
          type: w.type || 'EQUITY',
          sector: (fund && fund.sector && fund.sector !== 'N/D') ? fund.sector : (w.sector || null),
          equityCategory: styleInfo.equityCategory,
          equityCategorySource: styleInfo.equityCategorySource,
          equityCategoryReason: styleInfo.equityCategoryReason,
          currentPrice: Number(w.currentPrice) || 0.0,
          currency: w.currency || 'EUR',
          country: resolvedCountry || null,
          region: resolvedRegion || null,
          marketArea: yahooFinance.classifyEquityMarketArea(sym, resolvedCountry, resolvedRegion),
          previousClose: Number(w.previousClose) || Number(w.currentPrice) || 0.0,
          quoteDate: w.quoteDate ? String(w.quoteDate).slice(0, 10) : null,
          preMarketPrice: (w.preMarketPrice !== undefined && w.preMarketPrice !== null) ? Number(w.preMarketPrice) : null,
          preMarketChange: (w.preMarketChange !== undefined && w.preMarketChange !== null) ? Number(w.preMarketChange) : null,
          preMarketChangePercent: (w.preMarketChangePercent !== undefined && w.preMarketChangePercent !== null) ? Number(w.preMarketChangePercent) : null,
          preMarketTime: w.preMarketTime || null,
          marketState: w.marketState || null,
          origin: 'WATCHLIST',
          inPortfolio: false,
          netQuantity: 0,
          isMonitored: Boolean(w.isMonitored),
          stopLoss: w.stopLoss !== null ? Number(w.stopLoss) : null,
          takeProfit: w.takeProfit !== null ? Number(w.takeProfit) : null,
          alertType: w.alertType ? normalizeWatchlistAlertType(w.alertType) : null,
          alertPrice: w.alertPrice !== null && w.alertPrice !== undefined ? Number(w.alertPrice) : null,
          alertBaselinePrice: w.alertBaselinePrice !== null && w.alertBaselinePrice !== undefined ? Number(w.alertBaselinePrice) : null,
          analysisUrl: w.analysisUrl || null,
          notes: w.notes || null,
          pegRatio: fund && fund.pegRatio !== undefined ? fund.pegRatio : null,
          trailingPE: fund && fund.trailingPE !== undefined ? fund.trailingPE : null
        });
      }
    }

    const latestVerifiedQuoteStmt = db.prepare(`
      SELECT date, close
      FROM asset_quotes
      WHERE UPPER(ticker) = ? AND source IN ('YAHOO', 'BORSA_ITALIANA') AND close > 0
      ORDER BY date DESC
      LIMIT 1
    `);
    const reconcileStaleAssetStmt = db.prepare(`
      UPDATE assets
      SET currentPrice = ?, previousClose = ?, changeValue = 0, changePercent = 0, quoteDate = ?, updatedAt = datetime('now')
      WHERE UPPER(ticker) = ?
    `);

    const assets = Array.from(itemsMap.values()).map(item => {
      // If cached asset quoteDate lags behind a newer verified historical close, reconcile immediately
      try {
        const latestHist = latestVerifiedQuoteStmt.get(String(item.ticker || '').toUpperCase());
        if (item.quoteDate && latestHist && latestHist.date && Number(latestHist.close) > 0 && latestHist.date > item.quoteDate) {
          item.currentPrice = Number(latestHist.close);
          item.previousClose = Number(latestHist.close);
          item.quoteDate = latestHist.date;
          reconcileStaleAssetStmt.run(item.currentPrice, item.previousClose, item.quoteDate, String(item.ticker || '').toUpperCase());
        }
      } catch {}

      const p = item.currentPrice;
      const variations = computePeriodChanges(db, item.ticker, p, item.quoteDate);

      // Stop Loss status
      let slStatus = 'NORMAL';
      if (item.stopLoss !== null && item.stopLoss > 0 && p > 0) {
        if (p <= item.stopLoss) {
          slStatus = 'TRIGGERED';
        } else if ((p - item.stopLoss) / p <= 0.035) {
          slStatus = 'NEAR';
        }
      }

      // Take Profit status
      let tpStatus = 'NORMAL';
      if (item.takeProfit !== null && item.takeProfit > 0 && p > 0) {
        if (p >= item.takeProfit) {
          tpStatus = 'REACHED';
        } else if ((item.takeProfit - p) / p <= 0.035) {
          tpStatus = 'NEAR';
        }
      }

      // Watchlist BUY/SELL Alert status
      const alertEval = evaluateWatchlistAlertTrigger(
        item.alertType,
        item.alertPrice,
        p,
        item.alertBaselinePrice
      );

      return {
        ...item,
        latestAiRecommendation: latestAiByTicker.get(String(item.ticker || '').toUpperCase()) || null,
        variations,
        slStatus,
        tpStatus,
        alertStatus: alertEval.status,
        alertDirection: alertEval.direction
      };
    });

    const newsMap = getImportantNewsMapForTickers(assets.map(a => a.ticker), db);
    for (const a of assets) {
      a.importantNews = newsMap.get(String(a.ticker || '').toUpperCase()) || [];
    }

    // Sort: OPEN first, then CLOSE, then WATCHLIST, then alphabetically by ticker
    const originPriority = { OPEN: 1, CLOSE: 2, WATCHLIST: 3 };
    assets.sort((a, b) => {
      const prioA = originPriority[a.origin] || 4;
      const prioB = originPriority[b.origin] || 4;
      if (prioA !== prioB) return prioA - prioB;
      return a.ticker.localeCompare(b.ticker);
    });

    // Compute stats
    const stats = {
      totalEquities: assets.length,
      portfolioCount: assets.filter(x => x.inPortfolio).length,
      openCount: assets.filter(x => x.origin === 'OPEN').length,
      closeCount: assets.filter(x => x.origin === 'CLOSE').length,
      watchlistCount: assets.filter(x => x.origin === 'WATCHLIST').length,
      monitoredCount: assets.filter(x => x.isMonitored).length,
      slTriggeredCount: assets.filter(x => x.slStatus === 'TRIGGERED').length,
      tpReachedCount: assets.filter(x => x.tpStatus === 'REACHED').length,
      watchlistAlertTriggeredCount: assets.filter(x => x.alertStatus === 'TRIGGERED').length,
      alertsActiveCount: assets.filter(x => x.slStatus !== 'NORMAL' || x.tpStatus !== 'NORMAL' || x.alertStatus !== 'NORMAL').length,
      italyCount: assets.filter(x => x.marketArea === 'ITALY').length,
      europeCount: assets.filter(x => x.marketArea === 'EUROPE').length,
      usaOtherCount: assets.filter(x => x.marketArea === 'USA_OTHER').length,
      categoryCounts: {
        DIFENSIVO: assets.filter(x => x.equityCategory === 'DIFENSIVO').length,
        GROWTH: assets.filter(x => x.equityCategory === 'GROWTH').length,
        VALUE: assets.filter(x => x.equityCategory === 'VALUE').length,
        FINANCIAL_SERVICES: assets.filter(x => x.equityCategory === 'FINANCIAL_SERVICES').length,
        GARP_QUALITY: assets.filter(x => x.equityCategory === 'GARP_QUALITY').length,
        CICLICO: assets.filter(x => x.equityCategory === 'CICLICO').length
      },
      gainers1mCount: assets.filter(x => x.variations['1M'] !== null && x.variations['1M'] > 0).length,
      gainers1yCount: assets.filter(x => x.variations['1Y'] !== null && x.variations['1Y'] > 0).length
    };

    res.json({
      success: true,
      assets,
      stats
    });
  } catch (err) {
    console.error('[Analysis GET Error]', err);
    res.status(500).json({ success: false, error: 'Errore durante il recupero degli asset di analisi: ' + err.message });
  }
});

/**
 * GET /api/analysis/:ticker/fundamentals
 * Returns fundamental analysis metrics from Yahoo Finance with caching.
 */
router.get('/:ticker/fundamentals', async (req, res) => {
  const ticker = (req.params.ticker || '').trim().toUpperCase();
  if (!ticker) {
    return res.status(400).json({ success: false, error: 'Ticker obbligatorio' });
  }

  try {
    const db = getDb();
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';

    // Check cache in database (valid for 4 hours unless ?refresh=1)
    let cached = null;
    try {
      cached = db.prepare(`
        SELECT data, updatedAt,
               ((julianday('now') - julianday(updatedAt)) * 24) as ageHours
        FROM analysis_fundamentals_cache
        WHERE ticker = ?
      `).get(ticker);
    } catch { }

    if (!forceRefresh && cached && cached.data && cached.ageHours < 4) {
      try {
        let parsed = JSON.parse(cached.data);
        if (!parsed.edgar && secEdgarService.isSecEdgarEligible(ticker, parsed.country, parsed.currency)) {
          const edgarData = await secEdgarService.getSecEdgarFundamentals({
            ticker,
            dbInstance: db,
            userId: req.user?.id || null,
            country: parsed.country,
            currency: parsed.currency
          });
          if (edgarData) {
            parsed = secEdgarService.mergeSecEdgarIntoFundamentals(parsed, edgarData, {
              fxRate: Number(parsed.fxRateToTradingCurrency) || 1
            });
            parsed.primarySource = 'SEC_EDGAR_AND_YAHOO';
            try {
              db.prepare(`
                INSERT INTO analysis_fundamentals_cache (ticker, data, updatedAt)
                VALUES (?, ?, datetime('now'))
                ON CONFLICT(ticker) DO UPDATE SET
                  data = excluded.data,
                  updatedAt = datetime('now')
              `).run(ticker, JSON.stringify(parsed));
            } catch {}
          }
        }
        return res.json({
          success: true,
          ticker,
          fundamentals: parsed,
          importantNews: getImportantNewsForTicker(ticker, 2, db),
          cachedAt: cached.updatedAt,
          source: 'CACHE'
        });
      } catch { }
    }

    // Fetch live prioritizing SEC EDGAR XBRL first for eligible US/ADR stocks + Yahoo Finance
    const liveFundamentals = await fetchAndEnrichStockFundamentals({
      db,
      ticker,
      userId: req.user?.id || null,
      forceRefresh
    });

    if (liveFundamentals) {
      return res.json({
        success: true,
        ticker,
        fundamentals: liveFundamentals,
        importantNews: getImportantNewsForTicker(ticker, 2, db),
        cachedAt: new Date().toISOString(),
        source: 'LIVE'
      });
    }

    // If live fetch returned null but we have an older cached version, serve that
    if (cached && cached.data) {
      try {
        const parsed = JSON.parse(cached.data);
        return res.json({
          success: true,
          ticker,
          fundamentals: parsed,
          importantNews: getImportantNewsForTicker(ticker, 2, db),
          cachedAt: cached.updatedAt,
          source: 'STALE_CACHE'
        });
      } catch { }
    }

    return res.status(404).json({
      success: false,
      error: `Dati fondamentali non disponibili per il ticker ${ticker}. Verifica che il simbolo sia corretto.`
    });
  } catch (err) {
    console.error(`[Analysis Fundamentals Error for ${ticker}]`, err);
    res.status(500).json({ success: false, error: 'Errore recupero fondamentali: ' + err.message });
  }
});

/**
 * Validates and normalizes target SL/TP, BUY/SELL alert fields, and optional analysis URL.
 */
function parseWatchlistAlertPayload(body = {}, currentPrice = null) {
  const slVal = body.stopLoss !== undefined && body.stopLoss !== null && body.stopLoss !== '' ? parseFloat(body.stopLoss) : null;
  const tpVal = body.takeProfit !== undefined && body.takeProfit !== null && body.takeProfit !== '' ? parseFloat(body.takeProfit) : null;

  const hasAlertTypeInput = body.alertType !== undefined && body.alertType !== null && String(body.alertType).trim() !== '';
  const alertType = hasAlertTypeInput ? normalizeWatchlistAlertType(body.alertType) : null;
  if (hasAlertTypeInput && !alertType) {
    return { error: 'Tipo alert non valido. Valori ammessi: BUY o SELL.' };
  }

  const hasAlertPriceInput = body.alertPrice !== undefined && body.alertPrice !== null && String(body.alertPrice).trim() !== '';
  const parsedAlertPrice = hasAlertPriceInput ? parseFloat(body.alertPrice) : null;

  if (alertType && (!isFinite(parsedAlertPrice) || parsedAlertPrice <= 0)) {
    return { error: `Inserisci un prezzo di riferimento valido (> 0) per l'alert ${alertType}.` };
  }
  if (!alertType && hasAlertPriceInput && isFinite(parsedAlertPrice) && parsedAlertPrice > 0) {
    return { error: 'Seleziona il tipo di alert (BUY o SELL) per il prezzo di riferimento inserito.' };
  }

  let cleanUrl;
  if (body.analysisUrl !== undefined) {
    const rawUrl = body.analysisUrl === null ? '' : String(body.analysisUrl).trim();
    if (rawUrl.length > 0) {
      cleanUrl = sanitizeAnalysisUrl(rawUrl);
      if (!cleanUrl) {
        return { error: 'Link web analisi non valido. Usa un URL http:// o https://.' };
      }
    } else {
      cleanUrl = null;
    }
  }

  const curNum = Number(currentPrice);
  const baseline = alertType && parsedAlertPrice > 0 && isFinite(curNum) && curNum > 0 ? curNum : null;

  return {
    slVal: isFinite(slVal) ? slVal : null,
    tpVal: isFinite(tpVal) ? tpVal : null,
    alertType,
    alertPrice: alertType ? parsedAlertPrice : null,
    alertBaselinePrice: baseline,
    analysisUrl: cleanUrl
  };
}

/**
 * POST /api/analysis/watchlist
 * Adds or tracks a new stock in the analysis section with optional SL/TP, BUY/SELL alert, notes, and analysis link.
 */
router.post('/watchlist', async (req, res) => {
  const { ticker, name, notes, equityCategory } = req.body || {};
  const cleanTicker = (ticker || '').trim().toUpperCase();

  if (!cleanTicker) {
    return res.status(400).json({ success: false, error: 'Ticker azionario obbligatorio' });
  }

  try {
    const db = getDb();

    // Check if asset exists in catalog; if not, query Yahoo Finance quote & history
    let existingAsset = db.prepare('SELECT * FROM assets WHERE ticker = ?').get(cleanTicker);
    if (!existingAsset) {
      try {
        await marketService.fetchUnifiedQuote(cleanTicker);
        existingAsset = db.prepare('SELECT * FROM assets WHERE ticker = ?').get(cleanTicker);
      } catch (qErr) {
        console.warn('[Analysis Watchlist] Quote lookup warning:', qErr.message);
      }
    }

    if (!existingAsset) {
      // Ensure a baseline EQUITY catalog entry exists so category & classification persist
      try {
        db.prepare(`
          INSERT OR IGNORE INTO assets (ticker, name, type, currency, dataSource, updatedAt)
          VALUES (?, ?, 'EQUITY', 'USD', 'YAHOO', datetime('now'))
        `).run(cleanTicker, name || cleanTicker);
        existingAsset = db.prepare('SELECT * FROM assets WHERE ticker = ?').get(cleanTicker);
      } catch {}
    }

    const isEquity = isEquityAssetType(existingAsset?.type || 'EQUITY', cleanTicker, name || existingAsset?.name);
    let resolvedStyle = { equityCategory: null, equityCategorySource: null };

    if (equityCategory !== undefined && equityCategory !== null && String(equityCategory).trim() !== '' && String(equityCategory).trim().toUpperCase() !== 'AUTO') {
      const normCat = normalizeEquityStyleCategory(equityCategory);
      if (!normCat) {
        return res.status(400).json({ success: false, error: 'Categoria azionaria non valida. Valori ammessi: DIFENSIVO, GROWTH, VALUE, FINANCIAL_SERVICES, GARP_QUALITY, CICLICO, AUTO.' });
      }
      if (!isEquity) {
        return res.status(400).json({ success: false, error: 'La categorizzazione Difensivo/Growth/Value/Financial Services/GARP Quality/Ciclico è consentita solo per asset azionari.' });
      }
      db.prepare(`
        UPDATE assets
        SET equityCategory = ?, equityCategorySource = 'MANUAL', updatedAt = datetime('now')
        WHERE ticker = ?
      `).run(normCat, cleanTicker);
      resolvedStyle = { equityCategory: normCat, equityCategorySource: 'MANUAL' };
    } else if (isEquity && existingAsset && (!existingAsset.sector || existingAsset.sector === 'Unclassified' || !existingAsset.equityCategory)) {
      try {
        await yahooFinance.enrichEquityClassification(cleanTicker, existingAsset, db);
        existingAsset = db.prepare('SELECT * FROM assets WHERE ticker = ?').get(cleanTicker);
      } catch {}
      resolvedStyle = resolveEffectiveEquityCategory(existingAsset);
      if (resolvedStyle.equityCategory && existingAsset && !existingAsset.equityCategory) {
        db.prepare("UPDATE assets SET equityCategory = ?, equityCategorySource = 'AUTO' WHERE ticker = ?").run(resolvedStyle.equityCategory, cleanTicker);
      }
    } else if (isEquity && existingAsset) {
      resolvedStyle = resolveEffectiveEquityCategory(existingAsset);
    }

    const parsed = parseWatchlistAlertPayload(req.body || {}, existingAsset?.currentPrice);
    if (parsed.error) {
      return res.status(400).json({ success: false, error: parsed.error });
    }

    // Ensure historical quotes are loaded for 1W/1M/3M/1Y/3Y
    try {
      const quotesCount = db.prepare('SELECT COUNT(*) as c FROM asset_quotes WHERE ticker = ?').get(cleanTicker).c;
      if (quotesCount < 10) {
        await marketService.fetchUnifiedHistorical(cleanTicker, '5Y');
      }
    } catch (hErr) {
      console.warn('[Analysis Watchlist] Historical quotes warning:', hErr.message);
    }

    const finalName = name || existingAsset?.name || cleanTicker;
    const cleanNotes = (notes && typeof notes === 'string' && notes.trim()) ? notes.trim() : null;

    db.prepare(`
      INSERT INTO analysis_watchlist (ticker, name, stopLoss, takeProfit, alertType, alertPrice, alertBaselinePrice, analysisUrl, notes, equityCategory, manualOverride, isMonitored, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, datetime('now'))
      ON CONFLICT(ticker) DO UPDATE SET
        name = COALESCE(excluded.name, analysis_watchlist.name),
        stopLoss = excluded.stopLoss,
        takeProfit = excluded.takeProfit,
        alertType = excluded.alertType,
        alertPrice = excluded.alertPrice,
        alertBaselinePrice = excluded.alertBaselinePrice,
        analysisUrl = COALESCE(excluded.analysisUrl, analysis_watchlist.analysisUrl),
        notes = COALESCE(excluded.notes, analysis_watchlist.notes),
        equityCategory = COALESCE(excluded.equityCategory, analysis_watchlist.equityCategory),
        manualOverride = excluded.manualOverride,
        isMonitored = 1,
        updatedAt = datetime('now')
    `).run(
      cleanTicker,
      finalName,
      parsed.slVal,
      parsed.tpVal,
      parsed.alertType,
      parsed.alertPrice,
      parsed.alertBaselinePrice,
      parsed.analysisUrl !== undefined ? parsed.analysisUrl : null,
      cleanNotes,
      resolvedStyle.equityCategory || null,
      resolvedStyle.equityCategorySource === 'MANUAL' ? 1 : 0
    );

    if (parsed.alertType && parsed.alertPrice > 0) {
      checkWatchlistPriceAlerts(req.user?.id || 1).catch(() => {});
    }

    res.status(201).json({
      success: true,
      ticker: cleanTicker,
      name: finalName,
      stopLoss: parsed.slVal,
      takeProfit: parsed.tpVal,
      alertType: parsed.alertType,
      alertPrice: parsed.alertPrice,
      analysisUrl: parsed.analysisUrl !== undefined ? parsed.analysisUrl : null,
      notes: cleanNotes,
      equityCategory: resolvedStyle.equityCategory,
      equityCategorySource: resolvedStyle.equityCategorySource
    });
  } catch (err) {
    console.error('[Analysis Watchlist Post Error]', err);
    res.status(500).json({ success: false, error: 'Errore salvataggio asset monitorato: ' + err.message });
  }
});

/**
 * PUT /api/analysis/:ticker/targets
 * Updates Stop Loss, Take Profit, BUY/SELL alert, analysis link, and notes for an equity asset.
 */
router.put('/:ticker/targets', async (req, res) => {
  const ticker = (req.params.ticker || '').trim().toUpperCase();
  const { notes } = req.body || {};

  if (!ticker) {
    return res.status(400).json({ success: false, error: 'Ticker obbligatorio' });
  }

  try {
    const db = getDb();
    const asset = db.prepare('SELECT name, currentPrice FROM assets WHERE ticker = ?').get(ticker);
    const existingW = db.prepare('SELECT analysisUrl, notes FROM analysis_watchlist WHERE ticker = ?').get(ticker);
    const assetName = asset?.name || ticker;

    const parsed = parseWatchlistAlertPayload(req.body || {}, asset?.currentPrice);
    if (parsed.error) {
      return res.status(400).json({ success: false, error: parsed.error });
    }

    const nextAnalysisUrl = parsed.analysisUrl !== undefined
      ? parsed.analysisUrl
      : (existingW?.analysisUrl || null);
    const nextNotes = notes !== undefined
      ? (notes && typeof notes === 'string' && notes.trim() ? notes.trim() : null)
      : (existingW?.notes || null);

    db.prepare(`
      INSERT INTO analysis_watchlist (ticker, name, stopLoss, takeProfit, alertType, alertPrice, alertBaselinePrice, analysisUrl, notes, isMonitored, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, datetime('now'))
      ON CONFLICT(ticker) DO UPDATE SET
        stopLoss = excluded.stopLoss,
        takeProfit = excluded.takeProfit,
        alertType = excluded.alertType,
        alertPrice = excluded.alertPrice,
        alertBaselinePrice = excluded.alertBaselinePrice,
        analysisUrl = excluded.analysisUrl,
        notes = excluded.notes,
        updatedAt = datetime('now')
    `).run(
      ticker,
      assetName,
      parsed.slVal,
      parsed.tpVal,
      parsed.alertType,
      parsed.alertPrice,
      parsed.alertBaselinePrice,
      nextAnalysisUrl,
      nextNotes
    );

    if (parsed.alertType && parsed.alertPrice > 0) {
      checkWatchlistPriceAlerts(req.user?.id || 1).catch(() => {});
    }

    res.json({
      success: true,
      ticker,
      stopLoss: parsed.slVal,
      takeProfit: parsed.tpVal,
      alertType: parsed.alertType,
      alertPrice: parsed.alertPrice,
      analysisUrl: nextAnalysisUrl,
      notes: nextNotes
    });
  } catch (err) {
    console.error('[Analysis Targets PUT Error]', err);
    res.status(500).json({ success: false, error: 'Errore aggiornamento target e alert: ' + err.message });
  }
});

/**
 * PUT /api/analysis/:ticker/monitoring
 * Enables or disables notification monitoring for an asset.
 * When disabled (isMonitored = 0), no notifications or alerts will be sent for this asset.
 */
router.put('/:ticker/monitoring', async (req, res) => {
  const ticker = (req.params.ticker || '').trim().toUpperCase();
  if (!ticker) {
    return res.status(400).json({ success: false, error: 'Ticker obbligatorio' });
  }

  try {
    const db = getDb();
    const existing = db.prepare('SELECT isMonitored, name FROM analysis_watchlist WHERE ticker = ?').get(ticker);

    let newMonitored = 1;
    if (req.body && req.body.isMonitored !== undefined) {
      newMonitored = req.body.isMonitored ? 1 : 0;
    } else if (existing) {
      newMonitored = existing.isMonitored ? 0 : 1;
    } else {
      // By default portfolio assets are monitored (1), so first toggle turns it to 0
      newMonitored = 0;
    }

    const asset = db.prepare('SELECT name FROM assets WHERE ticker = ?').get(ticker);
    const assetName = existing?.name || asset?.name || ticker;

    db.prepare(`
      INSERT INTO analysis_watchlist (ticker, name, isMonitored, updatedAt)
      VALUES (?, ?, ?, datetime('now'))
      ON CONFLICT(ticker) DO UPDATE SET
        isMonitored = excluded.isMonitored,
        updatedAt = datetime('now')
    `).run(ticker, assetName, newMonitored);

    return res.json({
      success: true,
      ticker,
      isMonitored: Boolean(newMonitored),
      message: newMonitored
        ? `Monitoraggio notifiche abilitato per ${ticker}`
        : `Monitoraggio notifiche disabilitato per ${ticker}`
    });
  } catch (err) {
    console.error('[Analysis Monitoring PUT Error]', err);
    return res.status(500).json({ success: false, error: 'Errore aggiornamento monitoraggio notifiche: ' + err.message });
  }
});

/**
 * PUT /api/analysis/:ticker/notes
 * Updates investment notes and optional external analysis link for an asset in analysis_watchlist.
 * Supports adding, updating, or clearing (null).
 */
router.put('/:ticker/notes', async (req, res) => {
  const ticker = (req.params.ticker || '').trim().toUpperCase();
  if (!ticker) {
    return res.status(400).json({ success: false, error: 'Ticker obbligatorio' });
  }

  const rawNotes = req.body && req.body.notes !== undefined ? req.body.notes : null;
  const cleanNotes = (rawNotes !== null && typeof rawNotes === 'string' && rawNotes.trim().length > 0)
    ? rawNotes.trim()
    : null;

  const hasUrlParam = req.body && req.body.analysisUrl !== undefined;
  let nextUrlParam;
  if (hasUrlParam) {
    const rawUrl = req.body.analysisUrl === null ? '' : String(req.body.analysisUrl).trim();
    if (rawUrl.length > 0) {
      nextUrlParam = sanitizeAnalysisUrl(rawUrl);
      if (!nextUrlParam) {
        return res.status(400).json({ success: false, error: 'Link web analisi non valido. Usa un URL http:// o https://.' });
      }
    } else {
      nextUrlParam = null;
    }
  }

  try {
    const db = getDb();
    const existing = db.prepare('SELECT name, stopLoss, takeProfit, analysisUrl, isMonitored FROM analysis_watchlist WHERE ticker = ?').get(ticker);
    const asset = db.prepare('SELECT name FROM assets WHERE ticker = ?').get(ticker);
    const assetName = existing?.name || asset?.name || ticker;
    const finalUrl = hasUrlParam ? nextUrlParam : (existing?.analysisUrl || null);

    db.prepare(`
      INSERT INTO analysis_watchlist (ticker, name, notes, analysisUrl, isMonitored, updatedAt)
      VALUES (?, ?, ?, ?, 1, datetime('now'))
      ON CONFLICT(ticker) DO UPDATE SET
        notes = excluded.notes,
        analysisUrl = excluded.analysisUrl,
        updatedAt = datetime('now')
    `).run(ticker, assetName, cleanNotes, finalUrl);

    res.json({
      success: true,
      ticker,
      notes: cleanNotes,
      analysisUrl: finalUrl
    });
  } catch (err) {
    console.error('[Analysis Notes PUT Error]', err);
    res.status(500).json({ success: false, error: 'Errore salvataggio nota di investimento: ' + err.message });
  }
});

/**
 * PUT /api/analysis/:ticker/category
 * Manually sets (or resets to AUTO) the equity style category for an equity asset:
 * DIFENSIVO | GROWTH | VALUE | CICLICO | AUTO
 */
router.put('/:ticker/category', (req, res) => {
  const ticker = (req.params.ticker || '').trim().toUpperCase();
  if (!ticker) {
    return res.status(400).json({ success: false, error: 'Ticker obbligatorio' });
  }

  const rawCat = req.body?.equityCategory !== undefined ? req.body.equityCategory : req.body?.category;
  const rawUpper = rawCat === null || rawCat === undefined ? '' : String(rawCat).trim().toUpperCase();
  if (!rawUpper) {
    return res.status(400).json({ success: false, error: 'Categoria obbligatoria (DIFENSIVO, GROWTH, VALUE, FINANCIAL_SERVICES, GARP_QUALITY, CICLICO o AUTO).' });
  }

  try {
    const db = getDb();
    let asset = db.prepare('SELECT * FROM assets WHERE ticker = ?').get(ticker);
    if (!asset) {
      const watchRow = db.prepare('SELECT name FROM analysis_watchlist WHERE ticker = ?').get(ticker);
      if (!watchRow) {
        return res.status(404).json({ success: false, error: `Titolo '${ticker}' non trovato.` });
      }
      db.prepare(`
        INSERT INTO assets (ticker, name, type, currency, dataSource, updatedAt)
        VALUES (?, ?, 'EQUITY', 'USD', 'YAHOO', datetime('now'))
      `).run(ticker, watchRow.name || ticker);
      asset = db.prepare('SELECT * FROM assets WHERE ticker = ?').get(ticker);
    }

    if (!isEquityAssetType(asset.type, asset.ticker, asset.name)) {
      return res.status(400).json({
        success: false,
        error: 'La categorizzazione Difensivo/Growth/Value/Financial Services/GARP Quality/Ciclico è consentita solo per asset azionari.'
      });
    }

    let nextCat = null;
    let nextSource = 'AUTO';
    let nextReason = null;

    if (rawUpper === 'AUTO') {
      let cachedFund = null;
      try {
        const fRow = db.prepare('SELECT data FROM analysis_fundamentals_cache WHERE ticker = ?').get(ticker);
        if (fRow?.data) cachedFund = JSON.parse(fRow.data);
      } catch {}
      const resolved = resolveEffectiveEquityCategory({ ...asset, equityCategorySource: 'AUTO' }, cachedFund);
      nextCat = resolved.equityCategory;
      nextSource = 'AUTO';
      nextReason = resolved.equityCategoryReason;
    } else {
      const normCat = normalizeEquityStyleCategory(rawUpper);
      if (!normCat) {
        return res.status(400).json({
          success: false,
          error: 'Categoria non valida. Valori ammessi: DIFENSIVO, GROWTH, VALUE, FINANCIAL_SERVICES, GARP_QUALITY, CICLICO, AUTO.'
        });
      }
      nextCat = normCat;
      nextSource = 'MANUAL';
      nextReason = 'Impostata manualmente';
    }

    db.prepare(`
      UPDATE assets
      SET equityCategory = ?,
          equityCategorySource = ?,
          updatedAt = datetime('now')
      WHERE ticker = ?
    `).run(nextCat, nextSource, ticker);

    try {
      db.prepare(`
        UPDATE analysis_watchlist
        SET equityCategory = ?,
            manualOverride = ?,
            updatedAt = datetime('now')
        WHERE ticker = ?
      `).run(nextCat, nextSource === 'MANUAL' ? 1 : 0, ticker);
    } catch {}

    return res.json({
      success: true,
      ticker,
      equityCategory: nextCat,
      equityCategorySource: nextSource,
      manualOverride: nextSource === 'MANUAL',
      equityCategoryReason: nextReason
    });
  } catch (err) {
    console.error('[Analysis Category PUT Error]', err);
    return res.status(500).json({ success: false, error: 'Errore aggiornamento categoria azionaria: ' + err.message });
  }
});

/**
 * POST /api/analysis/rescan-categories
 * Rescans all Watchlist & Portfolio equity assets using the latest waterfall classification logic.
 * Body: { preserveManual?: boolean (default true), refreshMissingFundamentals?: boolean (default true), skipLive?: boolean (default false) }
 */
router.post('/rescan-categories', async (req, res) => {
  try {
    const db = getDb();
    const isAdmin = req.user && req.user.role === 'admin';
    const preserveManual = req.body?.preserveManual !== false;
    const refreshMissingFundamentals = req.body?.refreshMissingFundamentals !== false;
    const skipLive = req.body?.skipLive === true;

    const userScopeSql = isAdmin
      ? ''
      : 'AND t.portfolioId IN (SELECT portfolio_id FROM portfolio_users WHERE user_id = ?)';
    const txParams = isAdmin ? [] : [req.user.id];

    const portfolioTickers = db.prepare(`
      SELECT DISTINCT TRIM(UPPER(t.assetTicker)) as ticker
      FROM transactions t
      WHERE t.assetTicker IS NOT NULL
        AND TRIM(t.assetTicker) != ''
        ${userScopeSql}
    `).all(...txParams).map(r => r.ticker);

    const watchRows = db.prepare(`
      SELECT TRIM(UPPER(ticker)) as ticker, name, equityCategory, COALESCE(manualOverride, 0) as manualOverride
      FROM analysis_watchlist
    `).all();
    const watchMap = new Map(watchRows.map(w => [w.ticker, w]));

    const catalogEquityTickers = isAdmin
      ? db.prepare("SELECT TRIM(UPPER(ticker)) as ticker FROM assets WHERE UPPER(TRIM(COALESCE(type, ''))) IN ('EQUITY', 'STOCK')").all().map(r => r.ticker)
      : [];

    const allTickers = Array.from(new Set([
      ...watchRows.map(w => w.ticker),
      ...portfolioTickers,
      ...catalogEquityTickers
    ])).filter(Boolean).sort();

    const fundCacheRows = db.prepare('SELECT ticker, data FROM analysis_fundamentals_cache').all();
    const fundMap = new Map();
    for (const r of fundCacheRows) {
      try { fundMap.set(String(r.ticker || '').toUpperCase(), JSON.parse(r.data)); } catch {}
    }

    const quoteCountsMap = new Map();
    for (const q of db.prepare('SELECT TRIM(UPPER(ticker)) as ticker, COUNT(*) as c FROM asset_quotes GROUP BY TRIM(UPPER(ticker))').all()) {
      quoteCountsMap.set(q.ticker, Number(q.c) || 0);
    }

    const updateAssetStmt = db.prepare(`
      UPDATE assets
      SET equityCategory = ?,
          equityCategorySource = 'AUTO',
          sector = COALESCE(?, sector),
          industry = COALESCE(?, industry),
          beta = COALESCE(?, beta),
          updatedAt = datetime('now')
      WHERE id = ?
    `);
    const updateWatchStmt = db.prepare(`
      UPDATE analysis_watchlist
      SET equityCategory = ?,
          manualOverride = 0,
          updatedAt = datetime('now')
      WHERE ticker = ?
    `);

    let scannedCount = 0;
    let updatedCount = 0;
    let unchangedCount = 0;
    let skippedManualCount = 0;
    const changes = [];
    const categoryCounts = {};
    for (const c of EQUITY_STYLE_CATEGORIES) categoryCounts[c] = 0;

    for (const ticker of allTickers) {
      let asset = db.prepare('SELECT * FROM assets WHERE ticker = ?').get(ticker);
      const watch = watchMap.get(ticker) || null;
      const assetType = asset?.type || 'EQUITY';
      const assetName = asset?.name || watch?.name || ticker;

      if (!isEquityAssetType(assetType, ticker, assetName)) {
        if (asset && asset.equityCategory !== null) {
          try { db.prepare('UPDATE assets SET equityCategory = NULL WHERE id = ?').run(asset.id); } catch {}
        }
        continue;
      }

      scannedCount += 1;

      const wasManual = (asset?.equityCategorySource === 'MANUAL') || (watch && Number(watch.manualOverride) === 1);
      if (preserveManual && wasManual) {
        const keptCat = (watch && Number(watch.manualOverride) === 1 && watch.equityCategory)
          ? watch.equityCategory
          : (asset?.equityCategory || watch?.equityCategory || null);
        if (keptCat && categoryCounts[keptCat] !== undefined) categoryCounts[keptCat] += 1;
        skippedManualCount += 1;
        continue;
      }

      let fund = fundMap.get(ticker) || null;
      const missingMeta = !asset?.sector || asset.sector === 'N/D' || asset.sector === 'Unclassified' || !asset?.industry || asset.industry === 'N/D';
      if (!skipLive && refreshMissingFundamentals && (!fund || missingMeta)) {
        try {
          if (!fund) {
            const fetchedFund = await fetchAndEnrichStockFundamentals({
              db,
              ticker,
              userId: req.user?.id || null,
              forceRefresh: false
            });
            if (fetchedFund) {
              fund = fetchedFund;
              fundMap.set(ticker, fund);
            }
          }
          if (missingMeta && asset) {
            await yahooFinance.enrichEquityClassification(ticker, asset, db);
            asset = db.prepare('SELECT * FROM assets WHERE ticker = ?').get(ticker);
          }
        } catch {}
      }

      const previousCat = asset?.equityCategory || watch?.equityCategory || null;
      const numSessions = quoteCountsMap.get(ticker) ?? null;

      const nextSector = (fund?.sector && fund.sector !== 'N/D')
        ? yahooFinance.normalizeGicsSector(fund.sector, fund.industry)
        : asset?.sector;
      const nextIndustry = (fund?.industry && fund.industry !== 'N/D') ? fund.industry : asset?.industry;

      const resolved = resolveEffectiveEquityCategory({
        ...(asset || {}),
        ticker,
        name: assetName,
        type: assetType,
        sector: nextSector,
        industry: nextIndustry,
        pe: fund?.trailingPE ?? asset?.pe,
        forwardPE: fund?.forwardPE ?? asset?.forwardPE,
        beta: fund?.beta ?? asset?.beta,
        dividendYield: fund?.dividendYield ?? asset?.dividendYield,
        equityCategorySource: 'AUTO',
        manualOverride: 0
      }, fund, { numSessions });

      const nextCat = resolved.equityCategory;
      if (nextCat && categoryCounts[nextCat] !== undefined) categoryCounts[nextCat] += 1;

      if (asset) {
        updateAssetStmt.run(
          nextCat,
          (nextSector && nextSector !== 'Unclassified') ? nextSector : null,
          nextIndustry || null,
          fund?.beta ?? null,
          asset.id
        );
      }
      if (watch) {
        updateWatchStmt.run(nextCat, ticker);
      }

      if (nextCat !== previousCat || wasManual) {
        updatedCount += 1;
        changes.push({
          ticker,
          name: assetName,
          from: previousCat,
          to: nextCat,
          reason: resolved.equityCategoryReason,
          flags: resolved.equityCategoryFlags || []
        });
      } else {
        unchangedCount += 1;
      }
    }

    return res.json({
      success: true,
      scannedCount,
      updatedCount,
      unchangedCount,
      skippedManualCount,
      preserveManual,
      categoryCounts,
      changes
    });
  } catch (err) {
    console.error('[Analysis Rescan Categories Error]', err);
    return res.status(500).json({ success: false, error: 'Errore durante la scansione delle categorie: ' + err.message });
  }
});

/**
 * DELETE /api/analysis/watchlist/:ticker
 * Removes a monitored asset or resets SL/TP if the asset is in portfolio.
 */
router.delete('/watchlist/:ticker', async (req, res) => {
  const ticker = (req.params.ticker || '').trim().toUpperCase();
  if (!ticker) {
    return res.status(400).json({ success: false, error: 'Ticker obbligatorio' });
  }

  try {
    const db = getDb();
    const isAdmin = req.user && req.user.role === 'admin';
    const userScopeSql = isAdmin
      ? ''
      : 'AND t.portfolioId IN (SELECT portfolio_id FROM portfolio_users WHERE user_id = ?)';
    const checkParams = isAdmin ? [ticker] : [ticker, req.user.id];

    const isInPortfolio = db.prepare(`
      SELECT COUNT(*) as c
      FROM transactions t
      JOIN assets a ON t.assetTicker = a.ticker
      WHERE t.assetTicker = ? 
        AND UPPER(a.type) IN ('EQUITY', 'STOCK')
        AND UPPER(COALESCE(a.type, '')) NOT IN ('DEPOSITO_VINCOLATO', 'BUONO_POSTALE', 'TFR', 'FONDO_PENSIONE')
        AND t.assetTicker NOT LIKE 'CD_%'
        AND t.assetTicker NOT LIKE 'CD-%'
        AND t.assetTicker NOT LIKE 'BP_%'
        AND t.assetTicker NOT LIKE 'BP-%'
        AND t.assetTicker NOT LIKE 'BFP%'
        AND t.assetTicker NOT LIKE '%IFIS%'
        AND t.assetTicker NOT LIKE '%RENDIMAX%'
        ${userScopeSql}
    `).get(...checkParams).c > 0;

    if (isInPortfolio) {
      // If it is in portfolio, do not delete from the view, simply clear SL/TP, alert and monitored flag
      db.prepare(`
        UPDATE analysis_watchlist
        SET isMonitored = 0, stopLoss = NULL, takeProfit = NULL, alertType = NULL, alertPrice = NULL, alertBaselinePrice = NULL, updatedAt = datetime('now')
        WHERE ticker = ?
      `).run(ticker);
    } else {
      // If it was only a monitored watchlist asset, remove it completely
      db.prepare('DELETE FROM analysis_watchlist WHERE ticker = ?').run(ticker);
    }

    res.json({
      success: true,
      ticker,
      removed: !isInPortfolio,
      targetsCleared: isInPortfolio
    });
  } catch (err) {
    console.error('[Analysis Watchlist DELETE Error]', err);
    res.status(500).json({ success: false, error: 'Errore rimozione asset monitorato: ' + err.message });
  }
});

module.exports = router;

