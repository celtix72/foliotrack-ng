/**
 * Rebalancing & Target Allocation API Routes
 * Implements Wealthfolio-compatible portfolio rebalancing worksheet,
 * drift tracking, preset models, and execution engine.
 */

const express = require('express');
const { db } = require('../db');
const { requireAuth } = require('../middlewares/authMiddleware');
const { recalculatePortfolio, checkPortfolioAccess } = require('./portfolios');
const { getAggregatedPortfolioData } = require('../services/portfolioAggregationService');
const { recalculateDividendProjections } = require('./dividends');
const { enrichEquityClassification } = require('../services/yahooFinance');
const {
  PRESET_TARGET_MODELS,
  DYNAMIC_PRESET_MODELS,
  classifyMacroCategory,
  calculateRebalanceWorksheet,
  generateRebalanceCsv,
  generateClipboardOrderText
} = require('../utils/rebalanceEngine');

const router = express.Router();

router.use(requireAuth);

/**
 * GET /api/rebalancing/presets
 * Returns available preset allocation models.
 */
router.get('/presets', (req, res) => {
  return res.json({
    success: true,
    presets: [...PRESET_TARGET_MODELS, ...DYNAMIC_PRESET_MODELS]
  });
});

/**
 * GET /api/rebalancing/targets
 * Lists custom targets saved for the current user or portfolio.
 */
router.get('/targets', (req, res) => {
  const userId = req.user.id;
  const portfolioId = req.query.portfolioId ? parseInt(req.query.portfolioId, 10) : null;

  let query = 'SELECT * FROM rebalance_targets WHERE user_id = ?';
  const params = [userId];

  if (portfolioId && !isNaN(portfolioId)) {
    query += ' AND (portfolio_id = ? OR portfolio_id IS NULL)';
    params.push(portfolioId);
  }

  query += ' ORDER BY id DESC';

  const rows = db.prepare(query).all(...params);
  const targets = rows.map((r) => {
    let allocations = [];
    try {
      allocations = JSON.parse(r.allocations || '[]');
    } catch {}
    return {
      ...r,
      allowFractional: Boolean(r.allowFractional),
      allocations
    };
  });

  return res.json({
    success: true,
    targets,
    presets: [...PRESET_TARGET_MODELS, ...DYNAMIC_PRESET_MODELS]
  });
});

/**
 * POST /api/rebalancing/targets
 * Creates a new target allocation model.
 */
router.post('/targets', (req, res) => {
  const userId = req.user.id;
  const {
    portfolioId = null,
    name,
    type = 'ASSET_CLASS',
    toleranceBand = 2.0,
    rebalanceMode = 'CASH_FIRST',
    allowFractional = false,
    minTradeSize = 25.0,
    cashBuffer = 0.0,
    allocations = []
  } = req.body || {};

  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ success: false, error: 'Il nome del modello di allocazione è obbligatorio.' });
  }

  if (!Array.isArray(allocations) || allocations.length === 0) {
    return res.status(400).json({ success: false, error: 'Inserisci almeno una categoria o asset con peso percentuale.' });
  }

  // Validate sum of allocations
  const sum = allocations.reduce((acc, a) => acc + (Number(a.targetPercent) || 0), 0);
  if (Math.abs(sum - 100) > 0.5) {
    return res.status(400).json({
      success: false,
      error: `La somma delle percentuali target deve essere 100% (attuale: ${sum.toFixed(1)}%).`
    });
  }

  const pId = portfolioId ? parseInt(portfolioId, 10) : null;
  const stmt = db.prepare(`
    INSERT INTO rebalance_targets (
      user_id, portfolio_id, name, type, toleranceBand,
      rebalanceMode, allowFractional, minTradeSize, cashBuffer,
      allocations, createdAt, updatedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
  `);

  const info = stmt.run(
    userId,
    pId && !isNaN(pId) ? pId : null,
    name.trim(),
    type === 'HOLDING' ? 'HOLDING' : 'ASSET_CLASS',
    Number(toleranceBand) || 2.0,
    rebalanceMode === 'FULL_REBALANCE' ? 'FULL_REBALANCE' : 'CASH_FIRST',
    allowFractional ? 1 : 0,
    Number(minTradeSize) || 25.0,
    Number(cashBuffer) || 0.0,
    JSON.stringify(allocations)
  );

  return res.status(201).json({
    success: true,
    target: {
      id: info.lastInsertRowid,
      name: name.trim(),
      type,
      toleranceBand,
      rebalanceMode,
      allowFractional,
      allocations
    }
  });
});

/**
 * PUT /api/rebalancing/targets/:id
 * Updates an existing target model.
 */
router.put('/targets/:id', (req, res) => {
  const userId = req.user.id;
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID non valido.' });

  const existing = db.prepare('SELECT * FROM rebalance_targets WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ success: false, error: 'Modello target non trovato.' });

  if (existing.user_id !== userId && req.user.role !== 'admin') {
    return res.status(403).json({ success: false, error: 'Accesso non autorizzato.' });
  }

  const {
    name = existing.name,
    toleranceBand = existing.toleranceBand,
    rebalanceMode = existing.rebalanceMode,
    allowFractional = existing.allowFractional,
    minTradeSize = existing.minTradeSize,
    cashBuffer = existing.cashBuffer,
    allocations = null
  } = req.body || {};

  let allocationsJson = existing.allocations;
  if (Array.isArray(allocations)) {
    const sum = allocations.reduce((acc, a) => acc + (Number(a.targetPercent) || 0), 0);
    if (Math.abs(sum - 100) > 0.5) {
      return res.status(400).json({
        success: false,
        error: `La somma delle percentuali target deve essere 100% (attuale: ${sum.toFixed(1)}%).`
      });
    }
    allocationsJson = JSON.stringify(allocations);
  }

  db.prepare(`
    UPDATE rebalance_targets
    SET name = ?,
        toleranceBand = ?,
        rebalanceMode = ?,
        allowFractional = ?,
        minTradeSize = ?,
        cashBuffer = ?,
        allocations = ?,
        updatedAt = datetime('now')
    WHERE id = ?
  `).run(
    String(name).trim(),
    Number(toleranceBand) || 2.0,
    rebalanceMode === 'FULL_REBALANCE' ? 'FULL_REBALANCE' : 'CASH_FIRST',
    allowFractional ? 1 : 0,
    Number(minTradeSize) || 25.0,
    Number(cashBuffer) || 0.0,
    allocationsJson,
    id
  );

  return res.json({ success: true, message: 'Modello aggiornato con successo.' });
});

/**
 * DELETE /api/rebalancing/targets/:id
 */
router.delete('/targets/:id', (req, res) => {
  const userId = req.user.id;
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID non valido.' });

  const existing = db.prepare('SELECT * FROM rebalance_targets WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ success: false, error: 'Modello target non trovato.' });

  if (existing.user_id !== userId && req.user.role !== 'admin') {
    return res.status(403).json({ success: false, error: 'Accesso non autorizzato.' });
  }

  db.prepare('DELETE FROM rebalance_targets WHERE id = ?').run(id);
  return res.json({ success: true, message: 'Modello eliminato con successo.' });
});

/**
 * Helper to fetch holdings and cash for a single portfolio, a custom list of portfolios, or all included portfolios.
 */
function getPortfolioHoldingsAndCash(portfolioId, userId, userRole, portfolioIds = null) {
  let normalizedIds = [];
  if (Array.isArray(portfolioIds) && portfolioIds.length > 0) {
    normalizedIds = [...new Set(portfolioIds.map(x => parseInt(x, 10)).filter(n => !isNaN(n) && n > 0))];
  } else if (typeof portfolioId === 'string' && portfolioId.includes(',')) {
    normalizedIds = [...new Set(portfolioId.split(',').map(x => parseInt(x.trim(), 10)).filter(n => !isNaN(n) && n > 0))];
  } else if (portfolioId && portfolioId !== 'all') {
    const singleId = parseInt(portfolioId, 10);
    if (!isNaN(singleId) && singleId > 0) {
      normalizedIds = [singleId];
    }
  }

  let holdings = [];
  let currentCash = 0.0;
  let portfolioName = 'Tutti i Portafogli';
  let currency = 'EUR';

  if (normalizedIds.length === 1) {
    const pId = normalizedIds[0];
    const access = checkPortfolioAccess(pId, userId, userRole);
    if (!access.hasAccess) throw new Error('Accesso non autorizzato al portafoglio.');

    const p = recalculatePortfolio(pId);
    if (!p) throw new Error('Portafoglio non trovato.');

    portfolioName = p.name;
    currency = p.currency || 'EUR';
    currentCash = Number(p.currentCash) || 0.0;
    holdings = p.metrics?.holdings || [];
  } else if (normalizedIds.length > 1) {
    for (const pId of normalizedIds) {
      const access = checkPortfolioAccess(pId, userId, userRole);
      if (!access.hasAccess) throw new Error(`Accesso non autorizzato al portafoglio ${pId}.`);
    }
    const agg = getAggregatedPortfolioData(userId, userRole, {
      portfolioIds: normalizedIds,
      baseCurrency: 'EUR'
    });
    holdings = agg.metrics.holdings || [];
    currentCash = Number(agg.currentCash) || 0.0;
    portfolioName = agg.name || `${normalizedIds.length} Portafogli Selezionati`;
  } else {
    const agg = getAggregatedPortfolioData(userId, userRole, { includeExcluded: false, baseCurrency: 'EUR' });
    holdings = agg.metrics.holdings || [];
    currentCash = Number(agg.currentCash) || 0.0;
  }

  return { holdings, currentCash, portfolioName, currency, selectedPortfolioIds: normalizedIds };
}

/**
 * POST /api/rebalancing/calculate
 * Computes the full interactive Rebalancing Worksheet.
 */
router.post('/calculate', (req, res) => {
  const userId = req.user.id;
  const userRole = req.user.role;

  const {
    portfolioId = 'all',
    portfolioIds = null,
    targetId = null,
    presetId = null,
    customAllocations = null,
    targetType = 'ASSET_CLASS',
    strategy = 'CASH_FIRST',
    scope = 'all',
    addedCash = 0.0,
    toleranceBand = 2.0,
    allowFractional = false,
    minTradeSize = 25.0,
    cashBuffer = 0.0
  } = req.body || {};

  try {
    const { holdings, currentCash, portfolioName, currency, selectedPortfolioIds } = getPortfolioHoldingsAndCash(
      portfolioId,
      userId,
      userRole,
      portfolioIds
    );

    // Filter relevant holdings for dynamic holding presets if scope is active
    const cleanScope = String(scope || 'all').trim().toUpperCase();
    const relevantHoldings = cleanScope === 'AZIONARIO'
      ? holdings.filter(h => classifyMacroCategory(h) === 'AZIONARIO')
      : (cleanScope === 'OBBLIGAZIONARIO' ? holdings.filter(h => classifyMacroCategory(h) === 'OBBLIGAZIONARIO') : holdings);

    // Resolve target allocations
    let resolvedAllocations = [];
    let effectiveTargetType = targetType;
    let targetName = 'Modello Personalizzato';

    if (customAllocations && Array.isArray(customAllocations) && customAllocations.length > 0) {
      resolvedAllocations = customAllocations;
    } else if (presetId === 'all_holdings' || presetId === 'equal_weight_holdings') {
      effectiveTargetType = 'HOLDING';
      const count = relevantHoldings.length;
      if (count > 0) {
        if (presetId === 'equal_weight_holdings') {
          targetName = cleanScope === 'AZIONARIO'
            ? 'Equipesato Titoli Azionari'
            : (cleanScope === 'OBBLIGAZIONARIO' ? 'Equipesato Titoli Obbligazionari' : 'Equipesato su Tutti i Titoli (Equal Weight)');
          const eqWeight = Number((100.0 / count).toFixed(2));
          let running = 0.0;
          resolvedAllocations = relevantHoldings.map((h, i) => {
            const w = (i === count - 1) ? Number((100.0 - running).toFixed(2)) : eqWeight;
            running += w;
            return {
              id: h.ticker,
              ticker: h.ticker,
              label: h.name || h.ticker,
              targetPercent: w
            };
          });
        } else {
          targetName = cleanScope === 'AZIONARIO'
            ? 'Pesi Attuali Azionario'
            : (cleanScope === 'OBBLIGAZIONARIO' ? 'Pesi Attuali Obbligazionario' : 'Pesi Attuali Portafoglio (Tutti i Titoli)');
          const totalHoldingsVal = relevantHoldings.reduce((sum, h) => sum + (Number(h.marketValue) || 0), 0);
          let runningSum = 0.0;
          resolvedAllocations = relevantHoldings.map((h, i) => {
            const curVal = Number(h.marketValue) || 0;
            const w = totalHoldingsVal > 0 ? Number(((curVal / totalHoldingsVal) * 100).toFixed(2)) : 0;
            if (i === count - 1) {
              return {
                id: h.ticker,
                ticker: h.ticker,
                label: h.name || h.ticker,
                targetPercent: Number(Math.max(0, 100.0 - runningSum).toFixed(2))
              };
            }
            runningSum += w;
            return {
              id: h.ticker,
              ticker: h.ticker,
              label: h.name || h.ticker,
              targetPercent: w
            };
          });
        }
      }
    } else if (presetId) {
      const allPresets = [...PRESET_TARGET_MODELS, ...DYNAMIC_PRESET_MODELS];
      const preset = allPresets.find((p) => p.id === presetId);
      if (!preset) {
        return res.status(404).json({ success: false, error: `Preset '${presetId}' non trovato.` });
      }
      resolvedAllocations = preset.allocations;
      effectiveTargetType = preset.type;
      targetName = preset.name;
    } else if (targetId) {
      const tRow = db.prepare('SELECT * FROM rebalance_targets WHERE id = ? AND user_id = ?').get(parseInt(targetId, 10), req.user.id);
      if (!tRow) {
        return res.status(404).json({ success: false, error: 'Modello target non trovato o accesso negato.' });
      }
      try {
        resolvedAllocations = JSON.parse(tRow.allocations || '[]');
        effectiveTargetType = tRow.type;
        targetName = tRow.name;
      } catch {}
    }

    // Fallback to Classic 60/40 if no target specified
    if (!resolvedAllocations || resolvedAllocations.length === 0) {
      resolvedAllocations = PRESET_TARGET_MODELS[0].allocations;
      effectiveTargetType = PRESET_TARGET_MODELS[0].type;
      targetName = PRESET_TARGET_MODELS[0].name;
    }

    const worksheet = calculateRebalanceWorksheet({
      holdings,
      currentCash,
      addedCash: Number(addedCash) || 0.0,
      targetAllocations: resolvedAllocations,
      targetType: effectiveTargetType,
      strategy: strategy === 'FULL_REBALANCE' ? 'FULL_REBALANCE' : 'CASH_FIRST',
      scope: cleanScope,
      options: {
        toleranceBand: Number(toleranceBand) || 2.0,
        allowFractional: Boolean(allowFractional),
        minTradeSize: Number(minTradeSize) || 25.0,
        cashBuffer: Number(cashBuffer) || 0.0
      }
    });

    const clipboardText = generateClipboardOrderText(worksheet, portfolioName);

    return res.json({
      success: true,
      targetName,
      portfolioName,
      selectedPortfolioIds,
      currency,
      worksheet,
      clipboardText
    });
  } catch (err) {
    console.error('[Rebalance Calculate Error]', err);
    return res.status(400).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/rebalancing/enrich-equities
 * Enriches equity assets using Yahoo Finance / online search to discover
 * and persist correct GICS sector and geographical region into the assets database.
 */
router.post('/enrich-equities', async (req, res) => {
  const { force = false, ticker = null } = req.body || {};

  try {
    let query = `SELECT * FROM assets WHERE (type IN ('EQUITY', 'STOCK', 'ETF', 'SHARE') OR type IS NULL) AND UPPER(COALESCE(type, '')) NOT IN ('DEPOSITO_VINCOLATO', 'BUONO_POSTALE', 'TFR', 'FONDO_PENSIONE') AND ticker NOT LIKE 'CD_%' AND ticker NOT LIKE 'CD-%' AND ticker NOT LIKE 'BP_%' AND ticker NOT LIKE 'BP-%' AND ticker NOT LIKE 'BFP%' AND ticker NOT LIKE '%IFIS%' AND ticker NOT LIKE '%RENDIMAX%' AND UPPER(COALESCE(name, '')) NOT LIKE '%CONTO DEPOSITO%' AND UPPER(COALESCE(name, '')) NOT LIKE '%DEPOSITO VINCOLATO%' AND UPPER(COALESCE(name, '')) NOT LIKE '%BUONO POSTALE%'`;
    const params = [];

    if (ticker) {
      query += ' AND ticker = ?';
      params.push(String(ticker).trim().toUpperCase());
    } else if (!force) {
      query += ` AND (sector IS NULL OR sector = '' OR sector = 'Unclassified' OR sector = 'N/D' OR region IS NULL OR region = '' OR region = 'N/D' OR country IS NULL OR country = '')`;
    }

    const assetsToEnrich = db.prepare(query).all(...params);
    const enrichedList = [];

    for (const a of assetsToEnrich) {
      if (a.ticker.endsWith('=X') || a.type === 'CASH' || a.type === 'CURRENCY' || a.type === 'DEPOSITO_VINCOLATO' || a.type === 'BUONO_POSTALE' || a.type === 'TFR' || a.type === 'FONDO_PENSIONE' || a.ticker.startsWith('CD_') || a.ticker.startsWith('CD-') || a.ticker.startsWith('BP_') || a.ticker.startsWith('BP-') || a.ticker.startsWith('BFP') || a.ticker.includes('IFIS') || a.ticker.includes('RENDIMAX')) continue;
      const resEnrich = await enrichEquityClassification(a.ticker, a, db);
      if (resEnrich) {
        enrichedList.push(resEnrich);
      }
    }

    return res.json({
      success: true,
      count: enrichedList.length,
      enriched: enrichedList,
      message: `${enrichedList.length} titoli azionari verificati e aggiornati con settore e area geografica.`
    });
  } catch (err) {
    console.error('[Enrich Equities Route Error]', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/rebalancing/apply
 * Applies the calculated proposed orders directly into the portfolio transactions.
 */
router.post('/apply', (req, res) => {
  const userId = req.user.id;
  const userRole = req.user.role;
  const { portfolioId, orders = [], note = 'Ribilanciamento portafoglio' } = req.body || {};

  if (!portfolioId || portfolioId === 'all') {
    return res.status(400).json({
      success: false,
      error: 'Seleziona uno specifico portafoglio su cui applicare le transazioni di ribilanciamento.'
    });
  }

  const pId = parseInt(portfolioId, 10);
  if (isNaN(pId)) return res.status(400).json({ success: false, error: 'ID portafoglio non valido.' });

  const access = checkPortfolioAccess(pId, userId, userRole);
  if (!access.hasAccess || !access.isOwner) {
    return res.status(403).json({ success: false, error: 'Permessi insufficienti per registrare transazioni in questo portafoglio.' });
  }

  if (!Array.isArray(orders) || orders.length === 0) {
    return res.status(400).json({ success: false, error: 'Nessun ordine fornito da registrare.' });
  }

  const validTrades = orders.filter((o) => (o.action === 'BUY' || o.action === 'SELL') && Number(o.quantity) > 0);
  if (validTrades.length === 0) {
    return res.status(400).json({ success: false, error: 'Nessun ordine BUY o SELL valido da applicare.' });
  }

  const todayStr = new Date().toISOString().split('T')[0];

  try {
    const insertTx = db.prepare(`
      INSERT INTO transactions (
        portfolioId, type, assetTicker, date, quantity, price,
        commission, tax, exchangeRate, amount, notes, linkedTransactionId, createdAt
      ) VALUES (?, ?, ?, ?, ?, ?, 0.0, 0.0, 1.0, ?, ?, NULL, datetime('now'))
    `);

    const applyBatch = db.transaction((trades) => {
      let count = 0;
      for (const t of trades) {
        const ticker = String(t.ticker).toUpperCase().trim();
        const type = t.action.toUpperCase();
        const qty = Number(t.quantity);
        const price = Number(t.price || t.currentPrice);
        const amount = qty * price;
        const txNote = `${note} (${type === 'BUY' ? 'Acquisto' : 'Vendita'})`;

        insertTx.run(pId, type, ticker, todayStr, qty, price, amount, txNote);
        count++;
      }
      return count;
    });

    const appliedCount = applyBatch(validTrades);

    // Recalculate portfolio & dividend projections
    recalculatePortfolio(pId);
    try {
      recalculateDividendProjections(pId);
    } catch {}

    return res.json({
      success: true,
      message: `${appliedCount} ordini di ribilanciamento registrati con successo nel portafoglio.`,
      appliedCount
    });
  } catch (err) {
    console.error('[Rebalance Apply Error]', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/rebalancing/export-csv
 * Exports the rebalance worksheet as a Wealthfolio-compatible CSV.
 */
router.post('/export-csv', (req, res) => {
  const { worksheet, portfolioName = 'Portfolio' } = req.body || {};
  if (!worksheet || !Array.isArray(worksheet.lines)) {
    return res.status(400).json({ success: false, error: 'Dati foglio di lavoro non validi.' });
  }

  const csvContent = generateRebalanceCsv(worksheet, portfolioName);
  const dateStr = new Date().toISOString().split('T')[0];
  const filename = `rebalancing-worksheet-${portfolioName.replace(/[^a-zA-Z0-9_-]/g, '_')}-${dateStr}.csv`;

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  return res.send(csvContent);
});

module.exports = router;

