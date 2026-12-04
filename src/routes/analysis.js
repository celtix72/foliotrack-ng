const express = require('express');
const router = express.Router();
const { getDb } = require('../db');
const { requireAuth } = require('../middlewares/authMiddleware');
const yahooFinance = require('../services/yahooFinance');
const marketService = require('../services/marketService');

router.use(requireAuth);

/**
 * Computes historical percentage changes for 1W, 1M, 3M, 1Y, 3Y.
 *
 * @param {object} db - SQLite database instance
 * @param {string} ticker - Asset symbol
 * @param {number} currentPrice - Latest available price
 * @returns {object} Percentage changes across 1W, 1M, 3M, 1Y, 3Y
 */
function computePeriodChanges(db, ticker, currentPrice) {
  if (!currentPrice || currentPrice <= 0) {
    return { '1W': null, '1M': null, '3M': null, '1Y': null, '3Y': null };
  }

  const now = new Date();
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
        MAX(a.previousClose) as previousClose,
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
          w.notes,
          w.isMonitored,
          COALESCE(a.name, w.name, w.ticker) as assetName,
          COALESCE(a.type, 'EQUITY') as type,
          COALESCE(a.currentPrice, 0.0) as currentPrice,
          COALESCE(a.currency, 'EUR') as currency,
          a.previousClose,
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

    const itemsMap = new Map();

    // Add portfolio equities
    // Origin is 'OPEN' if remaining position > 0, or 'CLOSE' if historical trades exist but net position is 0
    for (const eq of portfolioEquities) {
      const sym = eq.ticker.toUpperCase();
      const w = watchlistMap.get(sym);
      const fund = fundamentalsCacheMap.get(sym);
      const netQty = Number(eq.netQty) || 0;
      const isOpen = netQty > 1e-6;
      const origin = isOpen ? 'OPEN' : 'CLOSE';

      itemsMap.set(sym, {
        ticker: sym,
        name: eq.name,
        type: eq.type || 'EQUITY',
        currentPrice: Number(eq.currentPrice) || 0.0,
        currency: eq.currency || 'USD',
        previousClose: Number(eq.previousClose) || Number(eq.currentPrice) || 0.0,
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
        itemsMap.set(sym, {
          ticker: sym,
          name: w.assetName || w.watchlistName || sym,
          type: w.type || 'EQUITY',
          currentPrice: Number(w.currentPrice) || 0.0,
          currency: w.currency || 'EUR',
          previousClose: Number(w.previousClose) || Number(w.currentPrice) || 0.0,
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
          notes: w.notes || null,
          pegRatio: fund && fund.pegRatio !== undefined ? fund.pegRatio : null,
          trailingPE: fund && fund.trailingPE !== undefined ? fund.trailingPE : null
        });
      }
    }

    const assets = Array.from(itemsMap.values()).map(item => {
      const p = item.currentPrice;
      const variations = computePeriodChanges(db, item.ticker, p);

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

      return {
        ...item,
        variations,
        slStatus,
        tpStatus
      };
    });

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

    // Check cache in database (valid for 4 hours)
    let cached = null;
    try {
      cached = db.prepare(`
        SELECT data, updatedAt,
               ((julianday('now') - julianday(updatedAt)) * 24) as ageHours
        FROM analysis_fundamentals_cache
        WHERE ticker = ?
      `).get(ticker);
    } catch { }

    if (cached && cached.data && cached.ageHours < 4) {
      try {
        const parsed = JSON.parse(cached.data);
        return res.json({
          success: true,
          ticker,
          fundamentals: parsed,
          cachedAt: cached.updatedAt,
          source: 'CACHE'
        });
      } catch { }
    }

    // Fetch live from Yahoo Finance
    const liveFundamentals = await yahooFinance.getFundamentals(ticker);

    if (liveFundamentals) {
      // Upsert into cache
      try {
        db.prepare(`
          INSERT INTO analysis_fundamentals_cache (ticker, data, updatedAt)
          VALUES (?, ?, datetime('now'))
          ON CONFLICT(ticker) DO UPDATE SET
            data = excluded.data,
            updatedAt = datetime('now')
        `).run(ticker, JSON.stringify(liveFundamentals));
      } catch (cacheErr) {
        console.warn('[Analysis] Cache save error:', cacheErr.message);
      }

      return res.json({
        success: true,
        ticker,
        fundamentals: liveFundamentals,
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
 * POST /api/analysis/watchlist
 * Adds or tracks a new stock in the analysis section with optional SL/TP.
 */
router.post('/watchlist', async (req, res) => {
  const { ticker, name, stopLoss, takeProfit, notes } = req.body || {};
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

    // Ensure historical quotes are loaded for 1W/1M/3M/1Y/3Y
    try {
      const quotesCount = db.prepare('SELECT COUNT(*) as c FROM asset_quotes WHERE ticker = ?').get(cleanTicker).c;
      if (quotesCount < 10) {
        await marketService.fetchUnifiedHistorical(cleanTicker, '5Y');
      }
    } catch (hErr) {
      console.warn('[Analysis Watchlist] Historical quotes warning:', hErr.message);
    }

    const slVal = stopLoss !== undefined && stopLoss !== null && stopLoss !== '' ? parseFloat(stopLoss) : null;
    const tpVal = takeProfit !== undefined && takeProfit !== null && takeProfit !== '' ? parseFloat(takeProfit) : null;
    const finalName = name || existingAsset?.name || cleanTicker;

    db.prepare(`
      INSERT INTO analysis_watchlist (ticker, name, stopLoss, takeProfit, notes, isMonitored, updatedAt)
      VALUES (?, ?, ?, ?, ?, 1, datetime('now'))
      ON CONFLICT(ticker) DO UPDATE SET
        name = COALESCE(excluded.name, analysis_watchlist.name),
        stopLoss = excluded.stopLoss,
        takeProfit = excluded.takeProfit,
        notes = excluded.notes,
        isMonitored = 1,
        updatedAt = datetime('now')
    `).run(cleanTicker, finalName, slVal, tpVal, notes || null);

    res.status(201).json({
      success: true,
      ticker: cleanTicker,
      name: finalName,
      stopLoss: slVal,
      takeProfit: tpVal
    });
  } catch (err) {
    console.error('[Analysis Watchlist Post Error]', err);
    res.status(500).json({ success: false, error: 'Errore salvataggio asset monitorato: ' + err.message });
  }
});

/**
 * PUT /api/analysis/:ticker/targets
 * Updates Stop Loss and Take Profit levels for an equity asset.
 */
router.put('/:ticker/targets', async (req, res) => {
  const ticker = (req.params.ticker || '').trim().toUpperCase();
  const { stopLoss, takeProfit, notes } = req.body || {};

  if (!ticker) {
    return res.status(400).json({ success: false, error: 'Ticker obbligatorio' });
  }

  const slVal = stopLoss !== undefined && stopLoss !== null && stopLoss !== '' ? parseFloat(stopLoss) : null;
  const tpVal = takeProfit !== undefined && takeProfit !== null && takeProfit !== '' ? parseFloat(takeProfit) : null;

  try {
    const db = getDb();
    const asset = db.prepare('SELECT name FROM assets WHERE ticker = ?').get(ticker);
    const assetName = asset?.name || ticker;

    db.prepare(`
      INSERT INTO analysis_watchlist (ticker, name, stopLoss, takeProfit, notes, isMonitored, updatedAt)
      VALUES (?, ?, ?, ?, ?, 1, datetime('now'))
      ON CONFLICT(ticker) DO UPDATE SET
        stopLoss = excluded.stopLoss,
        takeProfit = excluded.takeProfit,
        notes = COALESCE(excluded.notes, analysis_watchlist.notes),
        updatedAt = datetime('now')
    `).run(ticker, assetName, slVal, tpVal, notes !== undefined ? notes : null);

    res.json({
      success: true,
      ticker,
      stopLoss: slVal,
      takeProfit: tpVal
    });
  } catch (err) {
    console.error('[Analysis Targets PUT Error]', err);
    res.status(500).json({ success: false, error: 'Errore aggiornamento target SL/TP: ' + err.message });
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
 * Updates investment notes for an asset in analysis_watchlist.
 * Supports adding, updating, or clearing (null) the note.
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

  try {
    const db = getDb();
    const existing = db.prepare('SELECT name, stopLoss, takeProfit, isMonitored FROM analysis_watchlist WHERE ticker = ?').get(ticker);
    const asset = db.prepare('SELECT name FROM assets WHERE ticker = ?').get(ticker);
    const assetName = existing?.name || asset?.name || ticker;

    db.prepare(`
      INSERT INTO analysis_watchlist (ticker, name, notes, isMonitored, updatedAt)
      VALUES (?, ?, ?, 1, datetime('now'))
      ON CONFLICT(ticker) DO UPDATE SET
        notes = excluded.notes,
        updatedAt = datetime('now')
    `).run(ticker, assetName, cleanNotes);

    res.json({
      success: true,
      ticker,
      notes: cleanNotes
    });
  } catch (err) {
    console.error('[Analysis Notes PUT Error]', err);
    res.status(500).json({ success: false, error: 'Errore salvataggio nota di investimento: ' + err.message });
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
      // If it is in portfolio, do not delete from the view, simply clear SL/TP and monitored flag
      db.prepare(`
        UPDATE analysis_watchlist
        SET isMonitored = 0, stopLoss = NULL, takeProfit = NULL, updatedAt = datetime('now')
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

