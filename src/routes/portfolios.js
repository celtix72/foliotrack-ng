const express = require('express');
const multer = require('multer');
const { db } = require('../db');
const { requireAuth } = require('../middlewares/authMiddleware');
const { calculateHoldingsAndMetrics, calculateROI, calculateXIRR } = require('../utils/finance');
const {
  calculatePortfolioUnrealizedTax,
  calculateTfrTaxation,
  detectPortfolioManualCategory,
  calculateAdministeredHoldingsTax
} = require('../utils/taxEngine');
const { PORTFOLIO_TYPES, CURRENCIES } = require('../utils/constants');
const { exportWealthfolioCsv } = require('../utils/exportFormats');
const {
  parsePensionAnnualText,
  parsePensionOperationsText,
  parseTelemacoPdfBuffer,
  getPensionAnnualSnapshots,
  getPensionOperations,
  getPensionInitialPositions,
  getPensionStatementMeta,
  previewPensionImportDedup,
  importPensionOperations,
  buildPensionYearlyKpis,
  calculatePensionComposedTaxation,
  analyzePensionContributionBaseline,
  simulatePensionProjection,
  upsertAndSyncPensionAnnualSnapshots,
  deletePensionAnnualYear,
  upsertAndSyncPensionOperations,
  deletePensionOperationsYear,
  upsertAndSyncPensionInitialPositions,
  deletePensionInitialPosition
} = require('../utils/pensionStatement');

const pensionPdfUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }
});

const router = express.Router();

router.use(requireAuth);

/**
 * Helper to fetch all assets as a dictionary keyed by upper-cased ticker.
 * @returns {Record<string, object>}
 */
function getAssetsMap() {
  const assets = db.prepare('SELECT * FROM assets').all();
  const map = {};
  for (const a of assets) {
    map[a.ticker.toUpperCase()] = a;
  }
  return map;
}

/**
 * Checks if the current user has access to a specific portfolio.
 * Admins have global access.
 *
 * @param {number} portfolioId
 * @param {number} userId
 * @param {string} userRole
 * @returns {{ hasAccess: boolean, isOwner: boolean, role: string|null }}
 */
function checkPortfolioAccess(portfolioId, userId, userRole) {
  if (userRole === 'admin') {
    return { hasAccess: true, isOwner: true, role: 'owner' };
  }

  const link = db.prepare(`
    SELECT role FROM portfolio_users
    WHERE portfolio_id = ? AND user_id = ?
  `).get(portfolioId, userId);

  if (!link) {
    return { hasAccess: false, isOwner: false, role: null };
  }

  return {
    hasAccess: true,
    isOwner: link.role === 'owner',
    role: link.role
  };
}

/**
 * Recalculates and updates portfolio metrics inside SQLite, returning the calculated result.
 *
 * @param {number} portfolioId
 * @param {Record<string, object>} [assetsMap]
 * @returns {object|null}
 */
function recalculatePortfolio(portfolioId, assetsMap = null) {
  const portfolio = db.prepare('SELECT * FROM portfolios WHERE id = ?').get(portfolioId);
  if (!portfolio) return null;

  const map = assetsMap || getAssetsMap();
  const txs = db.prepare(`
    SELECT * FROM transactions
    WHERE portfolioId = ?
    ORDER BY date ASC, id ASC
  `).all(portfolioId);

  // Load currency rates map
  let currencyRatesMap = {};
  try {
    const rateRows = db.prepare('SELECT pair, rate FROM currency_rates').all();
    for (const r of rateRows) {
      currencyRatesMap[r.pair] = Number(r.rate);
    }
  } catch (e) {
    currencyRatesMap = {};
  }

  // If the initial deposit transaction is present in transactions, do not double-count initialCash
  const hasInitialDepositTx = txs.some(t => t.type === 'DEPOSIT' && t.notes === 'Deposito iniziale');
  const startingCash = hasInitialDepositTx ? 0.0 : (Number(portfolio.initialCash) || 0.0);

  const metrics = calculateHoldingsAndMetrics(
    txs,
    map,
    startingCash,
    portfolio.costBasisMethod || 'WAC',
    portfolio.currency || 'EUR',
    currencyRatesMap
  );

  // Fetch active unexpired tax losses (zainetto fiscale) for this portfolio
  let detailedLosses = [];
  try {
    const todayStr = new Date().toISOString().split('T')[0];
    detailedLosses = db.prepare(`
      SELECT * FROM portfolio_losses
      WHERE portfolioId = ?
        AND expiryDate >= ?
        AND residualAmount > 0.001
      ORDER BY expiryDate ASC, year ASC
    `).all(portfolioId, todayStr);
  } catch (e) {
    detailedLosses = [];
  }

  // Calculate portfolio taxation:
  // For pension portfolios (Pensione), tax is applied directly to NAV based on configured taxRate (default 15%)
  let taxation;
  let estimatedTax = 0.0;
  let netValue = Number(metrics.totalValue) || 0.0;

  const portfolioManualCat = detectPortfolioManualCategory(portfolio);
  const isTfrPortfolio = portfolio.type === 'TFR' || portfolioManualCat === 'TFR';

  if (isTfrPortfolio) {
    const tfrTax = calculateTfrTaxation({
      grossValue: Number(metrics.totalValue) || 0.0,
      investedCapital: Number(metrics.investedCapital) || 0.0,
      avgSalary: portfolio.tfrAvgSalary ?? 35000
    });
    estimatedTax = tfrTax.estimatedTax;
    netValue = tfrTax.netValue;
    taxation = {
      ...tfrTax,
      isPension: false,
      equity: {
        grossGain: 0,
        availableMinusvalenze: 0,
        compensatedAmount: 0,
        taxableGain: 0,
        taxRate: 0.26,
        taxRateFormatted: '26%',
        taxDue: 0,
        netGain: 0
      },
      bond: {
        grossGain: 0,
        availableMinusvalenze: 0,
        compensatedAmount: 0,
        taxableGain: 0,
        taxRate: 0.125,
        taxRateFormatted: '12,5%',
        taxDue: 0,
        netGain: 0
      },
      totalGrossGain: tfrTax.revalGain,
      totalCompensated: 0,
      totalTaxable: Number((tfrTax.capitalBase + tfrTax.revalGain).toFixed(2)),
      potentialTaxSaving: 0
    };
  } else if (portfolio.type === 'Pensione') {
    const composedTax = calculatePensionComposedTaxation(db, portfolio, {
      totalValue: Number(metrics.totalValue) || 0.0
    });
    const zeroBuckets = {
      equity: {
        grossGain: 0,
        availableMinusvalenze: 0,
        compensatedAmount: 0,
        taxableGain: 0,
        taxRate: 0.26,
        taxRateFormatted: '26%',
        taxDue: 0,
        netGain: 0
      },
      bond: {
        grossGain: 0,
        availableMinusvalenze: 0,
        compensatedAmount: 0,
        taxableGain: 0,
        taxRate: 0.125,
        taxRateFormatted: '12,5%',
        taxDue: 0,
        netGain: 0
      },
      totalGrossGain: 0,
      totalCompensated: 0,
      totalTaxable: 0,
      potentialTaxSaving: 0
    };

    if (composedTax && composedTax.isComposed) {
      estimatedTax = composedTax.totalEstimatedTax;
      netValue = composedTax.netValue;
      taxation = {
        ...composedTax,
        ...zeroBuckets
      };
    } else {
      const pTaxRate = portfolio.taxRate !== undefined && portfolio.taxRate !== null && !isNaN(Number(portfolio.taxRate))
        ? Number(portfolio.taxRate)
        : 15.0;

      const rateFraction = pTaxRate > 1.0 ? pTaxRate / 100.0 : pTaxRate;
      const ratePercent = pTaxRate > 1.0 ? pTaxRate : pTaxRate * 100.0;
      estimatedTax = (Number(metrics.totalValue) || 0.0) * rateFraction;
      netValue = Math.max(0.0, (Number(metrics.totalValue) || 0.0) - estimatedTax);

      taxation = {
        isPension: true,
        isComposed: false,
        taxRate: ratePercent,
        taxRateFormatted: `${ratePercent.toLocaleString('it-IT', { maximumFractionDigits: 2 })}%`,
        totalEstimatedTax: estimatedTax,
        grossValue: Number(metrics.totalValue) || 0.0,
        netValue,
        ...zeroBuckets
      };
    }
  } else {
    taxation = calculatePortfolioUnrealizedTax(metrics.holdings || [], detailedLosses);
    const adminTax = calculateAdministeredHoldingsTax(metrics.holdings || [], {
      avgTfrSalary: portfolio.tfrAvgSalary ?? 35000,
      pensionFallbackTaxRate: portfolio.taxRate ?? 20.0
    });
    taxation.manualTaxDue = adminTax.totalManualNonBondTax;
    taxation.totalEstimatedTax = Number(((Number(taxation.totalEstimatedTax) || 0.0) + adminTax.totalManualNonBondTax).toFixed(2));
    estimatedTax = Number(taxation.totalEstimatedTax) || 0.0;
    netValue = Math.max(0.0, (Number(metrics.totalValue) || 0.0) - estimatedTax);
  }

  metrics.taxation = taxation;
  metrics.estimatedTax = estimatedTax;
  metrics.netValue = netValue;

  // Update portfolios table
  const updateStmt = db.prepare(`
    UPDATE portfolios
    SET currentCash = ?,
        totalValue = ?,
        netValue = ?,
        estimatedTax = ?,
        totalDividends = ?,
        investedCapital = ?,
        assetCount = ?,
        updatedAt = datetime('now')
    WHERE id = ?
  `);

  updateStmt.run(
    metrics.currentCash,
    metrics.totalValue,
    netValue,
    estimatedTax,
    metrics.totalDividends,
    metrics.investedCapital,
    metrics.assetCount,
    portfolioId
  );

  // Enrich holdings with sparkline history from asset_quotes (single batched query)
  if (Array.isArray(metrics.holdings) && metrics.holdings.length > 0) {
    const tickers = Array.from(new Set(metrics.holdings.map(h => h.ticker).filter(Boolean)));
    const sparklineMap = new Map();
    if (tickers.length > 0) {
      try {
        const placeholders = tickers.map(() => '?').join(',');
        const qRows = db.prepare(`
          SELECT ticker, date, close FROM asset_quotes
          WHERE ticker IN (${placeholders}) AND date >= date('now', '-5 years')
          ORDER BY ticker ASC, date ASC
        `).all(...tickers);
        for (const r of qRows) {
          const tKey = String(r.ticker || '').toUpperCase().trim();
          if (!sparklineMap.has(tKey)) sparklineMap.set(tKey, []);
          sparklineMap.get(tKey).push({ date: r.date, close: r.close });
        }
      } catch {}
    }

    for (const h of metrics.holdings) {
      const tKey = String(h.ticker || '').toUpperCase().trim();
      const qRows = sparklineMap.get(tKey);
      if (qRows && qRows.length > 0) {
        h.sparkline = qRows;
      } else if (h.pmc && h.currentPrice) {
        h.sparkline = [
          { date: 'Carico', close: h.pmc },
          { date: 'Attuale', close: h.currentPrice }
        ];
      } else {
        h.sparkline = [];
      }
    }
  }

  return {
    ...portfolio,
    currentCash: metrics.currentCash,
    totalValue: metrics.totalValue,
    netValue,
    estimatedTax,
    taxation,
    totalDividends: metrics.totalDividends,
    investedCapital: metrics.investedCapital,
    assetCount: metrics.assetCount,
    dayPnl: metrics.dayPnl,
    dayPnlPercent: metrics.dayPnlPercent,
    performance1D: metrics.dayPnlPercent,
    closedPositions: metrics.closedPositions || [],
    realizedPnl: metrics.realizedPnl || 0.0,
    realizedPnL: metrics.realizedPnl || 0.0,
    unrealizedPnl: metrics.unrealizedPnl || 0.0,
    unrealizedPnL: metrics.unrealizedPnl || 0.0,
    unrealizedPnlPercent: metrics.unrealizedPnlPercent || 0.0,
    unrealizedPnLPercent: metrics.unrealizedPnlPercent || 0.0,
    metrics
  };
}

/**
 * Resets daily deltas for assets quoted prior to today.
 */
function resetPriorDayAssetDeltas() {
  let todayRome = '';
  try {
    todayRome = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date());
  } catch {
    todayRome = new Date().toISOString().split('T')[0];
  }
  try {
    db.prepare(`
      UPDATE assets
      SET previousClose = currentPrice,
          changeValue = 0.0,
          changePercent = 0.0
      WHERE quoteDate IS NOT NULL AND trim(quoteDate) != '' AND quoteDate < ?
    `).run(todayRome);
  } catch {}
}

/**
 * GET /api/portfolios
 * Lists all portfolios accessible by the authenticated user, along with aggregated totals.
 */
router.get('/', (req, res) => {
  resetPriorDayAssetDeltas();
  const userId = req.user.id;
  const userRole = req.user.role;

  let portfolios = [];
  if (userRole === 'admin') {
    portfolios = db.prepare('SELECT * FROM portfolios ORDER BY id ASC').all();
  } else {
    portfolios = db.prepare(`
      SELECT p.*
      FROM portfolios p
      INNER JOIN portfolio_users pu ON pu.portfolio_id = p.id
      WHERE pu.user_id = ?
      ORDER BY p.id ASC
    `).all(userId);
  }

  const assetsMap = getAssetsMap();
  const enriched = [];
  const includeArchived = req.query.includeArchived === '1' || req.query.includeArchived === 'true';

  let grandTotalValue = 0.0;
  let grandNetValue = 0.0;
  let grandTotalEstimatedTax = 0.0;
  let grandTotalCash = 0.0;
  let grandInvestedCapital = 0.0;
  let grandRealizedPnl = 0.0;
  let grandUnrealizedPnl = 0.0;
  let grandTotalDividends = 0.0;
  let grandDayPnl = 0.0;
  const aggregatedAssetClass = {};
  const aggregatedSector = {};
  const aggregatedRegion = {};
  const aggregatedClosedPositions = [];

  for (const p of portfolios) {
    const full = recalculatePortfolio(p.id, assetsMap);
    if (!full) continue;
    enriched.push(full);

    // Aggregate totals if included in totals (preserving archived portfolios' historical realized gains & flows)
    if (full.include_in_totals !== 0 && full.include_in_totals !== false) {
      grandTotalValue += full.metrics.totalValue;
      grandNetValue += (full.metrics.netValue !== undefined ? full.metrics.netValue : full.metrics.totalValue);
      grandTotalEstimatedTax += (full.metrics.estimatedTax || 0.0);
      grandTotalCash += full.metrics.currentCash;
      grandInvestedCapital += full.metrics.investedCapital;
      grandRealizedPnl += full.metrics.realizedPnl;
      grandUnrealizedPnl += full.metrics.unrealizedPnl;
      grandTotalDividends += full.metrics.totalDividends;
      grandDayPnl += (full.metrics.dayPnl || 0.0);

      if (Array.isArray(full.metrics.closedPositions) && full.metrics.closedPositions.length > 0) {
        aggregatedClosedPositions.push(...full.metrics.closedPositions);
      }

      // Merge allocations
      for (const [cls, data] of Object.entries(full.metrics.allocations.byAssetClass)) {
        if (!aggregatedAssetClass[cls]) aggregatedAssetClass[cls] = { value: 0.0, weight: 0.0 };
        aggregatedAssetClass[cls].value += data.value;
      }
      for (const [sec, data] of Object.entries(full.metrics.allocations.bySector)) {
        if (!aggregatedSector[sec]) aggregatedSector[sec] = { value: 0.0, weight: 0.0 };
        aggregatedSector[sec].value += data.value;
      }
      for (const [reg, data] of Object.entries(full.metrics.allocations.byRegion)) {
        if (!aggregatedRegion[reg]) aggregatedRegion[reg] = { value: 0.0, weight: 0.0 };
        aggregatedRegion[reg].value += data.value;
      }
    }
  }

  // Finalize aggregated weights
  for (const map of [aggregatedAssetClass, aggregatedSector, aggregatedRegion]) {
    for (const key of Object.keys(map)) {
      map[key].weight = grandTotalValue > 0 ? (map[key].value / grandTotalValue) * 100.0 : 0.0;
    }
  }

  const grandRoi = calculateROI(grandTotalValue, grandInvestedCapital);
  const grandCostBasis = grandTotalValue - grandUnrealizedPnl - grandTotalCash;
  const grandUnrealizedPnlPercent = grandCostBasis > 0 ? (grandUnrealizedPnl / grandCostBasis) * 100.0 : 0.0;
  const grandPrevValue = grandTotalValue - grandDayPnl;
  const grandDayPnlPercent = grandPrevValue > 0 ? (grandDayPnl / grandPrevValue) * 100.0 : 0.0;

  const archivedCount = enriched.filter(p => Boolean(p.is_archived)).length;
  const visiblePortfolios = includeArchived ? enriched : enriched.filter(p => !p.is_archived);

  return res.json({
    success: true,
    portfolios: visiblePortfolios,
    archivedCount,
    totals: {
      totalValue: grandTotalValue,
      netValue: grandNetValue,
      totalEstimatedTax: grandTotalEstimatedTax,
      estimatedTax: grandTotalEstimatedTax,
      currentCash: grandTotalCash,
      totalAssetValue: grandTotalValue - grandTotalCash,
      investedCapital: grandInvestedCapital,
      realizedPnl: grandRealizedPnl,
      unrealizedPnl: grandUnrealizedPnl,
      unrealizedPnlPercent: grandUnrealizedPnlPercent,
      totalDividends: grandTotalDividends,
      dayPnl: grandDayPnl,
      dayPnlPercent: grandDayPnlPercent,
      roi: grandRoi,
      closedPositions: aggregatedClosedPositions,
      allocations: {
        byAssetClass: aggregatedAssetClass,
        bySector: aggregatedSector,
        byRegion: aggregatedRegion
      }
    }
  });
});

/**
 * GET /api/portfolios/:id
 * Retrieves full details and holdings for a single portfolio.
 */
router.get('/:id', (req, res) => {
  const portfolioId = parseInt(req.params.id, 10);
  if (isNaN(portfolioId)) {
    return res.status(400).json({ success: false, error: 'ID portafoglio non valido.' });
  }

  const access = checkPortfolioAccess(portfolioId, req.user.id, req.user.role);
  if (!access.hasAccess) {
    return res.status(403).json({ success: false, error: 'Accesso negato al portafoglio.' });
  }

  const full = recalculatePortfolio(portfolioId);
  if (!full) {
    return res.status(404).json({ success: false, error: 'Portafoglio non trovato.' });
  }
  if (full.type === 'Pensione') {
    full.pensionKpis = buildPensionYearlyKpis(db, portfolioId);
  }

  return res.json({
    success: true,
    portfolio: full,
    userRole: access.role
  });
});

/**
 * POST /api/portfolios
 * Creates a new portfolio with base currency and cost basis method (WAC/FIFO).
 */
router.post('/', (req, res) => {
  const {
    name,
    type = 'Investimento',
    currency = 'EUR',
    costBasisMethod = 'WAC',
    initialCash = 0.0,
    startDate = new Date().toISOString().split('T')[0],
    color = '#4f6b92',
    include_in_totals = 1,
    taxRate = null,
    pensionIrpefRate = null,
    pensionEnrollmentYear = null,
    tfrAvgSalary = null
  } = req.body || {};

  if (!name || typeof name !== 'string' || name.trim().length === 0) {
    return res.status(400).json({ success: false, error: 'Il nome del portafoglio è obbligatorio.' });
  }

  if (!PORTFOLIO_TYPES.includes(type)) {
    return res.status(400).json({ success: false, error: `Tipo portafoglio non valido. Tipi ammessi: ${PORTFOLIO_TYPES.join(', ')}` });
  }

  if (!['WAC', 'FIFO'].includes(costBasisMethod.toUpperCase())) {
    return res.status(400).json({ success: false, error: "Metodo di costo non valido. Ammessi: 'WAC' o 'FIFO'." });
  }

  const initCashNum = Number(initialCash) || 0.0;
  const includeTotalsNum = include_in_totals ? 1 : 0;

  let taxRateNum = null;
  if (taxRate !== undefined && taxRate !== null && taxRate !== '') {
    const parsed = Number(taxRate);
    if (!isNaN(parsed) && parsed >= 0) {
      taxRateNum = parsed;
    }
  } else if (type === 'Pensione') {
    taxRateNum = 15.0;
  }

  let irpefRateNum = 25.0;
  if (pensionIrpefRate !== undefined && pensionIrpefRate !== null && pensionIrpefRate !== '') {
    const parsedIrpef = Number(pensionIrpefRate);
    if (!isNaN(parsedIrpef) && parsedIrpef >= 0 && parsedIrpef <= 60) {
      irpefRateNum = parsedIrpef;
    }
  }

  let enrollYearNum = null;
  if (pensionEnrollmentYear !== undefined && pensionEnrollmentYear !== null && pensionEnrollmentYear !== '') {
    const parsedYr = parseInt(pensionEnrollmentYear, 10);
    if (Number.isInteger(parsedYr) && parsedYr >= 1970 && parsedYr <= 2100) {
      enrollYearNum = parsedYr;
    }
  }

  let tfrSalaryNum = 35000.0;
  if (tfrAvgSalary !== undefined && tfrAvgSalary !== null && tfrAvgSalary !== '') {
    const parsedSal = Number(tfrAvgSalary);
    if (!isNaN(parsedSal) && parsedSal >= 1000 && parsedSal <= 500000) {
      tfrSalaryNum = parsedSal;
    }
  }

  const createTx = db.transaction(() => {
    const insertPortfolio = db.prepare(`
      INSERT INTO portfolios (
        name, type, currency, costBasisMethod, startDate,
        initialCash, currentCash, investedCapital, color, include_in_totals, taxRate, pensionIrpefRate, pensionEnrollmentYear, tfrAvgSalary
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const info = insertPortfolio.run(
      name.trim(),
      type,
      currency.toUpperCase(),
      costBasisMethod.toUpperCase(),
      startDate,
      initCashNum,
      initCashNum,
      initCashNum,
      color,
      includeTotalsNum,
      taxRateNum,
      irpefRateNum,
      enrollYearNum,
      tfrSalaryNum
    );

    const portfolioId = info.lastInsertRowid;

    // Link user as owner
    db.prepare(`
      INSERT INTO portfolio_users (portfolio_id, user_id, role)
      VALUES (?, ?, 'owner')
    `).run(portfolioId, req.user.id);

    // If initial cash was specified, insert it as the first DEPOSIT transaction of the portfolio
    if (initCashNum > 0) {
      db.prepare(`
        INSERT INTO transactions (
          portfolioId, type, date, amount, quantity, price, notes
        ) VALUES (?, 'DEPOSIT', ?, ?, 1, ?, 'Deposito iniziale')
      `).run(portfolioId, startDate, initCashNum, initCashNum);
    }

    return portfolioId;
  });

  const newPortfolioId = createTx();
  const createdPortfolio = recalculatePortfolio(newPortfolioId);

  return res.status(201).json({
    success: true,
    portfolio: createdPortfolio
  });
});

/**
 * PUT /api/portfolios/:id and PATCH /api/portfolios/:id
 * Updates portfolio settings and triggers recalculation.
 */
const handleUpdatePortfolio = (req, res) => {
  const portfolioId = parseInt(req.params.id, 10);
  if (isNaN(portfolioId)) {
    return res.status(400).json({ success: false, error: 'ID portafoglio non valido.' });
  }

  const access = checkPortfolioAccess(portfolioId, req.user.id, req.user.role);
  if (!access.isOwner) {
    return res.status(403).json({ success: false, error: 'Solo il proprietario o un amministratore può modificare il portafoglio.' });
  }

  const portfolio = db.prepare('SELECT * FROM portfolios WHERE id = ?').get(portfolioId);
  if (!portfolio) {
    return res.status(404).json({ success: false, error: 'Portafoglio non trovato.' });
  }

  const {
    name,
    type,
    currency,
    costBasisMethod,
    color,
    include_in_totals,
    taxRate,
    pensionIrpefRate,
    pensionEnrollmentYear,
    tfrAvgSalary,
    startDate,
    initialCash
  } = req.body || {};

  const updatedName = name !== undefined ? name.trim() : portfolio.name;
  const updatedType = type !== undefined ? type : portfolio.type;
  const updatedCurrency = currency !== undefined ? currency.toUpperCase() : portfolio.currency;
  const updatedCostBasis = costBasisMethod !== undefined ? costBasisMethod.toUpperCase() : portfolio.costBasisMethod;
  const updatedColor = color !== undefined ? color : portfolio.color;
  const updatedInclude = include_in_totals !== undefined ? (include_in_totals ? 1 : 0) : portfolio.include_in_totals;
  const updatedStartDate = startDate !== undefined ? startDate : portfolio.startDate;
  const updatedInitialCash = initialCash !== undefined ? Number(initialCash) || 0.0 : portfolio.initialCash;

  let updatedTaxRate = portfolio.taxRate;
  if (taxRate !== undefined) {
    if (taxRate === null || taxRate === '') {
      updatedTaxRate = updatedType === 'Pensione' ? 15.0 : null;
    } else {
      const parsed = Number(taxRate);
      updatedTaxRate = (!isNaN(parsed) && parsed >= 0) ? parsed : (updatedType === 'Pensione' ? 15.0 : null);
    }
  } else if (updatedType === 'Pensione' && (updatedTaxRate === null || updatedTaxRate === undefined)) {
    updatedTaxRate = 15.0;
  }

  let updatedIrpefRate = (portfolio.pensionIrpefRate !== undefined && portfolio.pensionIrpefRate !== null)
    ? Number(portfolio.pensionIrpefRate)
    : 25.0;
  if (pensionIrpefRate !== undefined) {
    if (pensionIrpefRate === null || pensionIrpefRate === '') {
      updatedIrpefRate = 25.0;
    } else {
      const parsedIrpef = Number(pensionIrpefRate);
      if (!isNaN(parsedIrpef) && parsedIrpef >= 0 && parsedIrpef <= 60) {
        updatedIrpefRate = parsedIrpef;
      }
    }
  }

  let updatedEnrollYear = portfolio.pensionEnrollmentYear ?? null;
  if (pensionEnrollmentYear !== undefined) {
    if (pensionEnrollmentYear === null || pensionEnrollmentYear === '') {
      updatedEnrollYear = null;
    } else {
      const parsedYr = parseInt(pensionEnrollmentYear, 10);
      if (Number.isInteger(parsedYr) && parsedYr >= 1970 && parsedYr <= 2100) {
        updatedEnrollYear = parsedYr;
      }
    }
  }

  let updatedTfrAvgSalary = (portfolio.tfrAvgSalary !== undefined && portfolio.tfrAvgSalary !== null && Number(portfolio.tfrAvgSalary) > 0)
    ? Number(portfolio.tfrAvgSalary)
    : 35000.0;
  if (tfrAvgSalary !== undefined) {
    if (tfrAvgSalary === null || tfrAvgSalary === '') {
      updatedTfrAvgSalary = 35000.0;
    } else {
      const parsedSal = Number(tfrAvgSalary);
      if (!isNaN(parsedSal) && parsedSal >= 1000 && parsedSal <= 500000) {
        updatedTfrAvgSalary = parsedSal;
      }
    }
  }

  db.prepare(`
    UPDATE portfolios
    SET name = ?,
        type = ?,
        currency = ?,
        costBasisMethod = ?,
        color = ?,
        include_in_totals = ?,
        taxRate = ?,
        pensionIrpefRate = ?,
        pensionEnrollmentYear = ?,
        tfrAvgSalary = ?,
        startDate = ?,
        initialCash = ?,
        updatedAt = datetime('now')
    WHERE id = ?
  `).run(
    updatedName,
    updatedType,
    updatedCurrency,
    updatedCostBasis,
    updatedColor,
    updatedInclude,
    updatedTaxRate,
    updatedIrpefRate,
    updatedEnrollYear,
    updatedTfrAvgSalary,
    updatedStartDate,
    updatedInitialCash,
    portfolioId
  );

  // If initialCash is updated, sync the corresponding initial DEPOSIT transaction
  if (initialCash !== undefined) {
    const initDeposit = db.prepare(`
      SELECT id FROM transactions
      WHERE portfolioId = ? AND type = 'DEPOSIT' AND notes = 'Deposito iniziale'
      ORDER BY date ASC, id ASC
      LIMIT 1
    `).get(portfolioId);

    if (initDeposit) {
      if (updatedInitialCash > 0) {
        db.prepare(`
          UPDATE transactions
          SET amount = ?, price = ?, date = ?
          WHERE id = ?
        `).run(updatedInitialCash, updatedInitialCash, updatedStartDate, initDeposit.id);
      } else {
        db.prepare('DELETE FROM transactions WHERE id = ?').run(initDeposit.id);
      }
    } else if (updatedInitialCash > 0) {
      db.prepare(`
        INSERT INTO transactions (
          portfolioId, type, date, amount, quantity, price, notes
        ) VALUES (?, 'DEPOSIT', ?, ?, 1, ?, 'Deposito iniziale')
      `).run(portfolioId, updatedStartDate, updatedInitialCash, updatedInitialCash);
    }
  }

  const recalculated = recalculatePortfolio(portfolioId);

  return res.json({
    success: true,
    portfolio: recalculated
  });
};

router.put('/:id', handleUpdatePortfolio);
router.patch('/:id', handleUpdatePortfolio);

/**
 * GET /api/portfolios/:id/export/wealthfolio
 * Exports all transactions for a portfolio as a Wealthfolio-compatible CSV.
 */
router.get('/:id/export/wealthfolio', (req, res) => {
  const portfolioId = parseInt(req.params.id, 10);
  if (isNaN(portfolioId)) {
    return res.status(400).json({ success: false, error: 'ID portafoglio non valido.' });
  }

  const access = checkPortfolioAccess(portfolioId, req.user.id, req.user.role);
  if (!access.hasAccess) {
    return res.status(403).json({ success: false, error: 'Accesso negato al portafoglio.' });
  }

  const portfolio = db.prepare('SELECT * FROM portfolios WHERE id = ?').get(portfolioId);
  if (!portfolio) {
    return res.status(404).json({ success: false, error: 'Portafoglio non trovato.' });
  }

  const transactions = db.prepare(`
    SELECT * FROM transactions
    WHERE portfolioId = ?
    ORDER BY date ASC, id ASC
  `).all(portfolioId);

  const assetsMap = getAssetsMap();
  const csvData = exportWealthfolioCsv(transactions, assetsMap, portfolio.currency);

  const safeName = (portfolio.name || 'portfolio').replace(/[^a-zA-Z0-9_-]/g, '_');
  const dateStr = new Date().toISOString().split('T')[0];
  const filename = `wealthfolio_${safeName}_${portfolioId}_${dateStr}.csv`;

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  return res.status(200).send(csvData);
});

/**
 * POST /api/portfolios/:id/archive
 * Archives a portfolio ONLY if cash is 0 and no active assets remain,
 * hiding it from the active portfolios list while preserving all historical transactions & gains.
 */
router.post('/:id/archive', (req, res) => {
  const portfolioId = parseInt(req.params.id, 10);
  if (isNaN(portfolioId)) {
    return res.status(400).json({ success: false, error: 'ID portafoglio non valido.' });
  }

  const access = checkPortfolioAccess(portfolioId, req.user.id, req.user.role);
  if (!access.isOwner) {
    return res.status(403).json({ success: false, error: 'Solo il proprietario o un amministratore può archiviare il portafoglio.' });
  }

  const full = recalculatePortfolio(portfolioId);
  if (!full) {
    return res.status(404).json({ success: false, error: 'Portafoglio non trovato.' });
  }

  if (full.is_archived) {
    return res.json({
      success: true,
      message: `Il portafoglio "${full.name}" è già archiviato.`,
      portfolio: full
    });
  }

  const currentCash = Number(full.metrics?.currentCash ?? full.currentCash ?? 0);
  const activeHoldings = Array.isArray(full.metrics?.holdings)
    ? full.metrics.holdings.filter(h => (Number(h.quantity) || 0) > 1e-6)
    : [];

  if (Math.abs(currentCash) > 0.01 || activeHoldings.length > 0) {
    const curr = full.currency || 'EUR';
    const cashFmt = `${curr} ${currentCash.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    return res.status(400).json({
      success: false,
      error: `Impossibile archiviare il portafoglio "${full.name}": deve avere liquidità pari a 0 e nessun asset presente (Liquidità attuale: ${cashFmt}, Asset attivi: ${activeHoldings.length}).`
    });
  }

  db.prepare(`
    UPDATE portfolios
    SET is_archived = 1,
        archivedAt = COALESCE(archivedAt, datetime('now')),
        updatedAt = datetime('now')
    WHERE id = ?
  `).run(portfolioId);

  const updated = recalculatePortfolio(portfolioId);
  return res.json({
    success: true,
    message: `Portafoglio "${full.name}" archiviato con successo. Lo storico di transazioni e gain è stato mantenuto.`,
    portfolio: updated
  });
});

/**
 * POST /api/portfolios/:id/unarchive
 * Restores an archived portfolio to the active portfolios list.
 */
router.post('/:id/unarchive', (req, res) => {
  const portfolioId = parseInt(req.params.id, 10);
  if (isNaN(portfolioId)) {
    return res.status(400).json({ success: false, error: 'ID portafoglio non valido.' });
  }

  const access = checkPortfolioAccess(portfolioId, req.user.id, req.user.role);
  if (!access.isOwner) {
    return res.status(403).json({ success: false, error: 'Solo il proprietario o un amministratore può ripristinare il portafoglio.' });
  }

  const existing = db.prepare('SELECT id, name FROM portfolios WHERE id = ?').get(portfolioId);
  if (!existing) {
    return res.status(404).json({ success: false, error: 'Portafoglio non trovato.' });
  }

  db.prepare(`
    UPDATE portfolios
    SET is_archived = 0,
        archivedAt = NULL,
        updatedAt = datetime('now')
    WHERE id = ?
  `).run(portfolioId);

  const updated = recalculatePortfolio(portfolioId);
  return res.json({
    success: true,
    message: `Portafoglio "${existing.name}" ripristinato tra i portafogli attivi.`,
    portfolio: updated
  });
});

/**
 * DELETE /api/portfolios/:id
 * Deletes portfolio and cascades to portfolio_users and transactions.
 */
router.delete('/:id', (req, res) => {
  const portfolioId = parseInt(req.params.id, 10);
  if (isNaN(portfolioId)) {
    return res.status(400).json({ success: false, error: 'ID portafoglio non valido.' });
  }

  const access = checkPortfolioAccess(portfolioId, req.user.id, req.user.role);
  if (!access.isOwner) {
    return res.status(403).json({ success: false, error: 'Solo il proprietario o un amministratore può eliminare il portafoglio.' });
  }

  const deleteTx = db.transaction(() => {
    db.prepare('DELETE FROM transactions WHERE portfolioId = ?').run(portfolioId);
    db.prepare('DELETE FROM dividend_projections WHERE portfolioId = ?').run(portfolioId);
    db.prepare('DELETE FROM portfolio_history WHERE portfolioId = ?').run(portfolioId);
    db.prepare('DELETE FROM portfolio_losses WHERE portfolioId = ?').run(portfolioId);
    db.prepare('DELETE FROM pension_annual_snapshots WHERE portfolio_id = ?').run(portfolioId);
    db.prepare('DELETE FROM pension_operations WHERE portfolio_id = ?').run(portfolioId);
    db.prepare('DELETE FROM pension_initial_positions WHERE portfolio_id = ?').run(portfolioId);
    db.prepare('DELETE FROM portfolio_users WHERE portfolio_id = ?').run(portfolioId);
    const result = db.prepare('DELETE FROM portfolios WHERE id = ?').run(portfolioId);
    return result.changes > 0;
  });

  const deleted = deleteTx();
  if (!deleted) {
    return res.status(404).json({ success: false, error: 'Portafoglio non trovato.' });
  }

  return res.json({
    success: true,
    message: 'Portafoglio eliminato con successo.'
  });
});

// =============================================================================
// PENSION FUND ANNUAL STATEMENTS (Dati Annuali Fondo Pensione)
// =============================================================================

function summarizePensionSnapshotsByYear(snapshots = []) {
  const byYear = {};
  for (const s of snapshots) {
    if (!byYear[s.year]) {
      byYear[s.year] = { year: s.year, totalValue: 0, compartments: [] };
    }
    byYear[s.year].totalValue = Number((byYear[s.year].totalValue + (Number(s.positionValue) || 0)).toFixed(2));
    byYear[s.year].compartments.push(s);
  }
  return Object.values(byYear).sort((a, b) => a.year - b.year);
}

function summarizePensionOperationsByYear(operations = []) {
  const byYear = {};
  for (const op of operations) {
    if (!byYear[op.year]) {
      byYear[op.year] = {
        year: op.year,
        count: 0,
        totalContrLav: 0,
        totalContrDatLav: 0,
        totalTfr: 0,
        totalAltro: 0,
        totalSpese: 0,
        totalInvested: 0,
        totalUnits: 0,
        compartments: []
      };
    }
    const yObj = byYear[op.year];
    yObj.count += 1;
    yObj.totalContrLav = Number((yObj.totalContrLav + (Number(op.contrLav) || 0)).toFixed(2));
    yObj.totalContrDatLav = Number((yObj.totalContrDatLav + (Number(op.contrDatLav) || 0)).toFixed(2));
    yObj.totalTfr = Number((yObj.totalTfr + (Number(op.tfr) || 0)).toFixed(2));
    yObj.totalAltro = Number((yObj.totalAltro + (Number(op.altro) || 0)).toFixed(2));
    yObj.totalSpese = Number((yObj.totalSpese + (Number(op.spese) || 0)).toFixed(2));
    const sign = op.actionType === 'SELL' ? -1 : 1;
    yObj.totalInvested = Number((yObj.totalInvested + sign * (Number(op.investedAmount) || 0)).toFixed(2));
    yObj.totalUnits = Number((yObj.totalUnits + sign * (Number(op.units) || 0)).toFixed(6));
    if (!yObj.compartments.includes(op.compartment)) yObj.compartments.push(op.compartment);
  }
  return Object.values(byYear).sort((a, b) => a.year - b.year);
}

function rebuildPensionPortfolioAndHistory(portfolioId, snapshots = [], operations = [], initialPositions = null) {
  const updatedPortfolio = recalculatePortfolio(portfolioId);
  try {
    const initList = initialPositions !== null ? initialPositions : getPensionInitialPositions(db, portfolioId);
    const years = [
      ...initList.map(i => parseInt(String(i.positionDate || '').slice(0, 4), 10)),
      ...snapshots.map(s => Number(s.year)),
      ...operations.map(o => Number(o.year))
    ].filter(y => Number.isInteger(y) && y >= 1990);
    const minYear = years.length > 0 ? Math.min(...years) : (new Date().getFullYear() - 5);
    const startMs = new Date(`${minYear}-01-01T00:00:00Z`).getTime();
    const daysBack = Math.max(1825, Math.ceil((Date.now() - startMs) / 86400000) + 30);
    const { reconstructPortfolioHistoryFromQuotes } = require('../services/marketService');
    const { recordDailySnapshot } = require('./history');
    reconstructPortfolioHistoryFromQuotes(portfolioId, daysBack);
    recordDailySnapshot(portfolioId);
  } catch (err) {
    console.warn(`[Pension Annual] History rebuild warning for portfolio ${portfolioId}:`, err.message);
  }
  return updatedPortfolio;
}

/**
 * GET /api/portfolios/:id/pension-annual
 * Lists all saved initial positions, annual snapshots, and detailed periodic operations.
 */
router.get('/:id/pension-annual', (req, res) => {
  const portfolioId = parseInt(req.params.id, 10);
  if (isNaN(portfolioId)) {
    return res.status(400).json({ success: false, error: 'ID portafoglio non valido.' });
  }
  const access = checkPortfolioAccess(portfolioId, req.user.id, req.user.role);
  if (!access.hasAccess) {
    return res.status(403).json({ success: false, error: 'Accesso negato al portafoglio.' });
  }
  const portfolio = db.prepare('SELECT id, name, type, currency FROM portfolios WHERE id = ?').get(portfolioId);
  if (!portfolio) {
    return res.status(404).json({ success: false, error: 'Portafoglio non trovato.' });
  }
  const initialPositions = getPensionInitialPositions(db, portfolioId);
  const snapshots = getPensionAnnualSnapshots(db, portfolioId);
  const operations = getPensionOperations(db, portfolioId);
  const statementMeta = getPensionStatementMeta(db, portfolioId);
  const pensionKpis = buildPensionYearlyKpis(db, portfolioId);
  return res.json({
    success: true,
    portfolio,
    initialPositions,
    snapshots,
    yearsSummary: summarizePensionSnapshotsByYear(snapshots),
    operations,
    operationsSummary: summarizePensionOperationsByYear(operations),
    statementMeta,
    pensionKpis
  });
});

/**
 * POST /api/portfolios/:id/pension-annual/parse
 * Parses pasted annual statement text into editable structured entries without persisting yet.
 */
router.post('/:id/pension-annual/parse', (req, res) => {
  const portfolioId = parseInt(req.params.id, 10);
  if (isNaN(portfolioId)) {
    return res.status(400).json({ success: false, error: 'ID portafoglio non valido.' });
  }
  const access = checkPortfolioAccess(portfolioId, req.user.id, req.user.role);
  if (!access.hasAccess) {
    return res.status(403).json({ success: false, error: 'Accesso negato al portafoglio.' });
  }
  const parsed = parsePensionAnnualText(req.body?.rawText || '', {
    fallbackYears: req.body?.fallbackYears
  });
  if (!parsed.success) {
    return res.status(400).json(parsed);
  }
  return res.json({ success: true, parsed });
});

/**
 * POST /api/portfolios/:id/pension-annual
 * Saves annual snapshots, reconciles assets/asset_quotes/[FP_ANNUAL_YYYY] transactions, and rebuilds portfolio/history.
 */
router.post('/:id/pension-annual', (req, res) => {
  const portfolioId = parseInt(req.params.id, 10);
  if (isNaN(portfolioId)) {
    return res.status(400).json({ success: false, error: 'ID portafoglio non valido.' });
  }
  const access = checkPortfolioAccess(portfolioId, req.user.id, req.user.role);
  if (!access.isOwner && access.role !== 'editor') {
    return res.status(403).json({ success: false, error: 'Permessi insufficienti per modificare i dati del portafoglio.' });
  }
  const portfolio = db.prepare('SELECT * FROM portfolios WHERE id = ?').get(portfolioId);
  if (!portfolio) {
    return res.status(404).json({ success: false, error: 'Portafoglio non trovato.' });
  }
  if (portfolio.is_archived) {
    return res.status(400).json({ success: false, error: 'Portafoglio archiviato: impossibile inserire o aggiornare dati annuali.' });
  }

  try {
    let entries = Array.isArray(req.body?.entries) ? req.body.entries : null;
    if ((!entries || entries.length === 0) && req.body?.rawText) {
      const parsed = parsePensionAnnualText(req.body.rawText, { fallbackYears: req.body?.fallbackYears });
      if (!parsed.success) {
        return res.status(400).json({ success: false, error: parsed.error || 'Impossibile interpretare il prospetto.' });
      }
      entries = parsed.entries;
    }

    const snapshots = upsertAndSyncPensionAnnualSnapshots({
      dbInstance: db,
      portfolioId,
      entries: entries || [],
      replaceYears: Array.isArray(req.body?.replaceYears) ? req.body.replaceYears : []
    });
    const operations = getPensionOperations(db, portfolioId);

    const updatedPortfolio = rebuildPensionPortfolioAndHistory(portfolioId, snapshots, operations);
    return res.json({
      success: true,
      message: `Salvati ${snapshots.length} record annuali e sincronizzato il portafoglio "${portfolio.name}".`,
      snapshots,
      yearsSummary: summarizePensionSnapshotsByYear(snapshots),
      operations,
      operationsSummary: summarizePensionOperationsByYear(operations),
      portfolio: updatedPortfolio
    });
  } catch (err) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

/**
 * DELETE /api/portfolios/:id/pension-annual/:year
 * Deletes an annual snapshot year and rebuilds annual pension transactions cleanly.
 */
router.delete('/:id/pension-annual/:year', (req, res) => {
  const portfolioId = parseInt(req.params.id, 10);
  const year = parseInt(req.params.year, 10);
  if (isNaN(portfolioId) || isNaN(year)) {
    return res.status(400).json({ success: false, error: 'Parametri non validi.' });
  }
  const access = checkPortfolioAccess(portfolioId, req.user.id, req.user.role);
  if (!access.isOwner && access.role !== 'editor') {
    return res.status(403).json({ success: false, error: 'Permessi insufficienti per modificare i dati del portafoglio.' });
  }
  const portfolio = db.prepare('SELECT * FROM portfolios WHERE id = ?').get(portfolioId);
  if (!portfolio) {
    return res.status(404).json({ success: false, error: 'Portafoglio non trovato.' });
  }

  try {
    const snapshots = deletePensionAnnualYear(db, portfolioId, year);
    const operations = getPensionOperations(db, portfolioId);
    const updatedPortfolio = rebuildPensionPortfolioAndHistory(portfolioId, snapshots, operations);
    return res.json({
      success: true,
      message: `Anno ${year} rimosso e portafoglio ricalcolato.`,
      snapshots,
      yearsSummary: summarizePensionSnapshotsByYear(snapshots),
      operations,
      operationsSummary: summarizePensionOperationsByYear(operations),
      portfolio: updatedPortfolio
    });
  } catch (err) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/portfolios/:id/pension-operations/parse
 * Parses pasted monthly/periodic pension operations table without persisting yet.
 */
router.post('/:id/pension-operations/parse', (req, res) => {
  const portfolioId = parseInt(req.params.id, 10);
  if (isNaN(portfolioId)) {
    return res.status(400).json({ success: false, error: 'ID portafoglio non valido.' });
  }
  const access = checkPortfolioAccess(portfolioId, req.user.id, req.user.role);
  if (!access.hasAccess) {
    return res.status(403).json({ success: false, error: 'Accesso negato al portafoglio.' });
  }
  const parsed = parsePensionOperationsText(req.body?.rawText || '');
  if (!parsed.success) {
    return res.status(400).json(parsed);
  }
  return res.json({ success: true, parsed });
});

/**
 * POST /api/portfolios/:id/pension-operations
 * Saves monthly/periodic pension operations, syncs exact cashflows/quotes/holdings, and rebuilds history.
 */
router.post('/:id/pension-operations', (req, res) => {
  const portfolioId = parseInt(req.params.id, 10);
  if (isNaN(portfolioId)) {
    return res.status(400).json({ success: false, error: 'ID portafoglio non valido.' });
  }
  const access = checkPortfolioAccess(portfolioId, req.user.id, req.user.role);
  if (!access.isOwner && access.role !== 'editor') {
    return res.status(403).json({ success: false, error: 'Permessi insufficienti per modificare i dati del portafoglio.' });
  }
  const portfolio = db.prepare('SELECT * FROM portfolios WHERE id = ?').get(portfolioId);
  if (!portfolio) {
    return res.status(404).json({ success: false, error: 'Portafoglio non trovato.' });
  }
  if (portfolio.is_archived) {
    return res.status(400).json({ success: false, error: 'Portafoglio archiviato: impossibile inserire o aggiornare movimenti.' });
  }

  try {
    let operations = Array.isArray(req.body?.operations) ? req.body.operations : null;
    if ((!operations || operations.length === 0) && req.body?.rawText) {
      const parsed = parsePensionOperationsText(req.body.rawText);
      if (!parsed.success) {
        return res.status(400).json({ success: false, error: parsed.error || 'Impossibile interpretare i movimenti.' });
      }
      operations = parsed.operations;
    }

    const savedOps = upsertAndSyncPensionOperations({
      dbInstance: db,
      portfolioId,
      operations: operations || [],
      replaceExistingForYears: req.body?.replaceExistingForYears !== false
    });
    const snapshots = getPensionAnnualSnapshots(db, portfolioId);
    const updatedPortfolio = rebuildPensionPortfolioAndHistory(portfolioId, snapshots, savedOps);
    if (updatedPortfolio && updatedPortfolio.type === 'Pensione') {
      updatedPortfolio.pensionKpis = buildPensionYearlyKpis(db, portfolioId);
    }

    return res.json({
      success: true,
      message: `Sincronizzati ${savedOps.length} movimenti dettagliati nel portafoglio "${portfolio.name}".`,
      operations: savedOps,
      operationsSummary: summarizePensionOperationsByYear(savedOps),
      snapshots,
      yearsSummary: summarizePensionSnapshotsByYear(snapshots),
      pensionKpis: updatedPortfolio?.pensionKpis || buildPensionYearlyKpis(db, portfolioId),
      portfolio: updatedPortfolio
    });
  } catch (err) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

/**
 * DELETE /api/portfolios/:id/pension-operations/:year
 * Removes detailed operations for a specific year and rebuilds portfolio transactions & history.
 */
router.delete('/:id/pension-operations/:year', (req, res) => {
  const portfolioId = parseInt(req.params.id, 10);
  const year = parseInt(req.params.year, 10);
  if (isNaN(portfolioId) || isNaN(year)) {
    return res.status(400).json({ success: false, error: 'Parametri non validi.' });
  }
  const access = checkPortfolioAccess(portfolioId, req.user.id, req.user.role);
  if (!access.isOwner && access.role !== 'editor') {
    return res.status(403).json({ success: false, error: 'Permessi insufficienti per modificare i dati del portafoglio.' });
  }
  const portfolio = db.prepare('SELECT * FROM portfolios WHERE id = ?').get(portfolioId);
  if (!portfolio) {
    return res.status(404).json({ success: false, error: 'Portafoglio non trovato.' });
  }

  try {
    const savedOps = deletePensionOperationsYear(db, portfolioId, year);
    const snapshots = getPensionAnnualSnapshots(db, portfolioId);
    const updatedPortfolio = rebuildPensionPortfolioAndHistory(portfolioId, snapshots, savedOps);
    return res.json({
      success: true,
      message: `Movimenti dettagliati dell'anno ${year} rimossi e portafoglio ricalcolato.`,
      operations: savedOps,
      operationsSummary: summarizePensionOperationsByYear(savedOps),
      snapshots,
      yearsSummary: summarizePensionSnapshotsByYear(snapshots),
      portfolio: updatedPortfolio
    });
  } catch (err) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/portfolios/:id/pension-initial/parse
 * Parses pasted prior-period table without headers/years into cumulative initial positions.
 */
router.post('/:id/pension-initial/parse', (req, res) => {
  const portfolioId = parseInt(req.params.id, 10);
  if (isNaN(portfolioId)) {
    return res.status(400).json({ success: false, error: 'ID portafoglio non valido.' });
  }
  const access = checkPortfolioAccess(portfolioId, req.user.id, req.user.role);
  if (!access.hasAccess) {
    return res.status(403).json({ success: false, error: 'Accesso negato al portafoglio.' });
  }

  const rawText = req.body?.rawText || '';
  const defaultDate = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.positionDate || '').trim())
    ? String(req.body.positionDate).trim()
    : `${new Date().getFullYear() - 1}-12-31`;
  const defaultYear = parseInt(defaultDate.slice(0, 4), 10);
  const parsed = parsePensionAnnualText(rawText, {
    fallbackYears: req.body?.fallbackYears || [defaultYear - 1, defaultYear]
  });
  if (!parsed.success) {
    return res.status(400).json(parsed);
  }

  // Extract either all parsed years (when multi-year history is desired) or the target column (default: last column as closing prior balance)
  const targetYear = parsed.years[parsed.years.length - 1];
  const initialPositions = parsed.entries
    .filter(e => e.year === targetYear)
    .map(e => ({
      positionDate: req.body?.positionDate ? defaultDate : `${targetYear}-12-31`,
      compartment: e.compartment,
      units: e.units,
      unitValue: e.unitValue,
      positionValue: e.positionValue,
      costBasis: null
    }));

  return res.json({
    success: true,
    parsed: {
      ...parsed,
      selectedYear: targetYear,
      initialPositions
    }
  });
});

/**
 * POST /api/portfolios/:id/pension-initial
 * Saves cumulative initial position(s) for prior periods without detailed breakdown and rebuilds portfolio & history.
 */
router.post('/:id/pension-initial', (req, res) => {
  const portfolioId = parseInt(req.params.id, 10);
  if (isNaN(portfolioId)) {
    return res.status(400).json({ success: false, error: 'ID portafoglio non valido.' });
  }
  const access = checkPortfolioAccess(portfolioId, req.user.id, req.user.role);
  if (!access.isOwner && access.role !== 'editor') {
    return res.status(403).json({ success: false, error: 'Permessi insufficienti per modificare i dati del portafoglio.' });
  }
  const portfolio = db.prepare('SELECT * FROM portfolios WHERE id = ?').get(portfolioId);
  if (!portfolio) {
    return res.status(404).json({ success: false, error: 'Portafoglio non trovato.' });
  }
  if (portfolio.is_archived) {
    return res.status(400).json({ success: false, error: 'Portafoglio archiviato.' });
  }

  try {
    const positions = Array.isArray(req.body?.positions) ? req.body.positions : [];
    const initialPositions = upsertAndSyncPensionInitialPositions({
      dbInstance: db,
      portfolioId,
      positions,
      replaceAll: req.body?.replaceAll !== false
    });
    const snapshots = getPensionAnnualSnapshots(db, portfolioId);
    const operations = getPensionOperations(db, portfolioId);
    const updatedPortfolio = rebuildPensionPortfolioAndHistory(portfolioId, snapshots, operations, initialPositions);

    return res.json({
      success: true,
      message: `Posizione iniziale cumulata salvata (${initialPositions.length} comparti) e portafoglio sincronizzato.`,
      initialPositions,
      snapshots,
      yearsSummary: summarizePensionSnapshotsByYear(snapshots),
      operations,
      operationsSummary: summarizePensionOperationsByYear(operations),
      portfolio: updatedPortfolio
    });
  } catch (err) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

/**
 * DELETE /api/portfolios/:id/pension-initial/:posId
 * Deletes initial position record (or 'all') and rebuilds portfolio & history.
 */
router.delete('/:id/pension-initial/:posId', (req, res) => {
  const portfolioId = parseInt(req.params.id, 10);
  if (isNaN(portfolioId)) {
    return res.status(400).json({ success: false, error: 'ID portafoglio non valido.' });
  }
  const access = checkPortfolioAccess(portfolioId, req.user.id, req.user.role);
  if (!access.isOwner && access.role !== 'editor') {
    return res.status(403).json({ success: false, error: 'Permessi insufficienti per modificare i dati del portafoglio.' });
  }
  const portfolio = db.prepare('SELECT * FROM portfolios WHERE id = ?').get(portfolioId);
  if (!portfolio) {
    return res.status(404).json({ success: false, error: 'Portafoglio non trovato.' });
  }

  try {
    const initialPositions = deletePensionInitialPosition(db, portfolioId, req.params.posId);
    const snapshots = getPensionAnnualSnapshots(db, portfolioId);
    const operations = getPensionOperations(db, portfolioId);
    const updatedPortfolio = rebuildPensionPortfolioAndHistory(portfolioId, snapshots, operations, initialPositions);
    if (updatedPortfolio && updatedPortfolio.type === 'Pensione') {
      updatedPortfolio.pensionKpis = buildPensionYearlyKpis(db, portfolioId);
    }

    return res.json({
      success: true,
      message: 'Posizione iniziale rimossa e portafoglio ricalcolato.',
      initialPositions,
      snapshots,
      yearsSummary: summarizePensionSnapshotsByYear(snapshots),
      operations,
      operationsSummary: summarizePensionOperationsByYear(operations),
      pensionKpis: updatedPortfolio?.pensionKpis || buildPensionYearlyKpis(db, portfolioId),
      portfolio: updatedPortfolio
    });
  } catch (err) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/portfolios/:id/pension-pdf/parse
 * Extracts & previews Fondo Telemaco PDF operations (or raw text) along with deduplication statistics.
 */
router.post('/:id/pension-pdf/parse', pensionPdfUpload.single('file'), async (req, res) => {
  const portfolioId = parseInt(req.params.id, 10);
  if (isNaN(portfolioId)) {
    return res.status(400).json({ success: false, error: 'ID portafoglio non valido.' });
  }
  const access = checkPortfolioAccess(portfolioId, req.user.id, req.user.role);
  if (!access.hasAccess) {
    return res.status(403).json({ success: false, error: 'Accesso negato al portafoglio.' });
  }

  try {
    let parsed;
    if (req.file && req.file.buffer) {
      parsed = await parseTelemacoPdfBuffer(req.file.buffer);
    } else if (req.body?.rawText) {
      parsed = parsePensionOperationsText(req.body.rawText);
    } else {
      return res.status(400).json({ success: false, error: 'Allega un file PDF o incolla il testo dell\'estratto conto.' });
    }

    if (!parsed.success) {
      return res.status(400).json(parsed);
    }

    const dedup = previewPensionImportDedup(db, portfolioId, parsed.operations);
    return res.json({
      success: true,
      parsed: {
        ...parsed,
        dedup
      }
    });
  } catch (err) {
    return res.status(400).json({ success: false, error: err.message || 'Errore lettura PDF fondo pensione.' });
  }
});

/**
 * POST /api/portfolios/:id/pension-pdf/import
 * Imports parsed operations either from scratch (mode='reset') or incrementally skipping existing rows (mode='append').
 */
router.post('/:id/pension-pdf/import', async (req, res) => {
  const portfolioId = parseInt(req.params.id, 10);
  if (isNaN(portfolioId)) {
    return res.status(400).json({ success: false, error: 'ID portafoglio non valido.' });
  }
  const access = checkPortfolioAccess(portfolioId, req.user.id, req.user.role);
  if (!access.isOwner && access.role !== 'editor') {
    return res.status(403).json({ success: false, error: 'Permessi insufficienti per modificare i dati del portafoglio.' });
  }
  const portfolio = db.prepare('SELECT * FROM portfolios WHERE id = ?').get(portfolioId);
  if (!portfolio) {
    return res.status(404).json({ success: false, error: 'Portafoglio non trovato.' });
  }
  if (portfolio.is_archived) {
    return res.status(400).json({ success: false, error: 'Portafoglio archiviato.' });
  }

  try {
    let operations = Array.isArray(req.body?.operations) ? req.body.operations : null;
    let statementMeta = req.body?.statementMeta || null;
    if ((!operations || operations.length === 0) && req.body?.rawText) {
      const parsed = parsePensionOperationsText(req.body.rawText);
      if (!parsed.success) return res.status(400).json({ success: false, error: parsed.error || 'Formato non riconosciuto.' });
      operations = parsed.operations;
      if (!statementMeta) statementMeta = parsed.statementMeta || null;
    }

    const mode = req.body?.mode === 'reset' ? 'reset' : 'append';
    const result = importPensionOperations({
      dbInstance: db,
      portfolioId,
      operations: operations || [],
      statementMeta,
      mode
    });

    const snapshots = getPensionAnnualSnapshots(db, portfolioId);
    const updatedPortfolio = rebuildPensionPortfolioAndHistory(portfolioId, snapshots, result.operations);
    const pensionKpis = buildPensionYearlyKpis(db, portfolioId);
    if (updatedPortfolio && updatedPortfolio.type === 'Pensione') {
      updatedPortfolio.pensionKpis = pensionKpis;
    }

    const msg = mode === 'reset'
      ? `Portafoglio azzerato e importati ${result.counts.inserted} movimenti dall'estratto.`
      : `Import completato: ${result.counts.inserted} nuovi, ${result.counts.upgraded} aggiornati (da IN CORSO), ${result.counts.skipped} già presenti saltati.`;

    return res.json({
      success: true,
      message: msg,
      counts: result.counts,
      operations: result.operations,
      operationsSummary: summarizePensionOperationsByYear(result.operations),
      snapshots,
      yearsSummary: summarizePensionSnapshotsByYear(snapshots),
      statementMeta: result.statementMeta,
      pensionKpis,
      portfolio: updatedPortfolio
    });
  } catch (err) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/portfolios/:id/pension-reset
 * Completely clears pension portfolio operations, snapshots, initial positions, and transactions ("Riparti da 0").
 */
router.post('/:id/pension-reset', (req, res) => {
  const portfolioId = parseInt(req.params.id, 10);
  if (isNaN(portfolioId)) {
    return res.status(400).json({ success: false, error: 'ID portafoglio non valido.' });
  }
  const access = checkPortfolioAccess(portfolioId, req.user.id, req.user.role);
  if (!access.isOwner && access.role !== 'editor') {
    return res.status(403).json({ success: false, error: 'Permessi insufficienti per modificare i dati del portafoglio.' });
  }
  const portfolio = db.prepare('SELECT * FROM portfolios WHERE id = ?').get(portfolioId);
  if (!portfolio) {
    return res.status(404).json({ success: false, error: 'Portafoglio non trovato.' });
  }

  db.transaction(() => {
    db.prepare('DELETE FROM pension_operations WHERE portfolio_id = ?').run(portfolioId);
    db.prepare('DELETE FROM pension_annual_snapshots WHERE portfolio_id = ?').run(portfolioId);
    db.prepare('DELETE FROM pension_initial_positions WHERE portfolio_id = ?').run(portfolioId);
    db.prepare('DELETE FROM pension_statement_meta WHERE portfolio_id = ?').run(portfolioId);
    db.prepare('DELETE FROM transactions WHERE portfolioId = ?').run(portfolioId);
    db.prepare('DELETE FROM assets WHERE ticker LIKE ?').run(`FP_${portfolioId}_%`);
    db.prepare('UPDATE portfolios SET initialCash = 0, currentCash = 0 WHERE id = ?').run(portfolioId);
  })();

  const updatedPortfolio = rebuildPensionPortfolioAndHistory(portfolioId, [], [], []);
  if (updatedPortfolio) updatedPortfolio.pensionKpis = { summary: null, yearly: [], meta: null };

  return res.json({
    success: true,
    message: `Portafoglio "${portfolio.name}" azzerato completamente.`,
    initialPositions: [],
    snapshots: [],
    yearsSummary: [],
    operations: [],
    operationsSummary: [],
    pensionKpis: { summary: null, yearly: [], meta: null },
    portfolio: updatedPortfolio
  });
});

/**
 * GET & POST /api/portfolios/:id/pension-projection
 * Loads real historical baseline (ordinary vs voluntary/CU contributions + two-tier taxation)
 * and runs a projection comparing "Senza Contributo Volontario" vs "Con Contributo Volontario".
 */
function handlePensionProjectionRequest(req, res) {
  const portfolioId = parseInt(req.params.id, 10);
  if (isNaN(portfolioId)) {
    return res.status(400).json({ success: false, error: 'ID portafoglio non valido.' });
  }
  const access = checkPortfolioAccess(portfolioId, req.user.id, req.user.role);
  if (!access.hasAccess) {
    return res.status(403).json({ success: false, error: 'Accesso negato al portafoglio.' });
  }

  const baseline = analyzePensionContributionBaseline(db, portfolioId);
  if (!baseline) {
    return res.status(404).json({ success: false, error: 'Portafoglio non trovato.' });
  }

  const src = req.method === 'POST' ? (req.body || {}) : (req.query || {});
  const presetKey = String(src.preset || 'avg3Y');
  const chosenPreset = baseline.presets[presetKey] || baseline.presets.avg3Y || baseline.presets.last1Y || {};

  const annualOrdinary = src.annualOrdinary !== undefined && src.annualOrdinary !== ''
    ? Number(src.annualOrdinary)
    : Number(chosenPreset.ordinaryNet || 0);
  const annualOrdinaryDeductible = src.annualOrdinaryDeductible !== undefined && src.annualOrdinaryDeductible !== ''
    ? Number(src.annualOrdinaryDeductible)
    : Number(chosenPreset.ordinaryDeductible ?? annualOrdinary * 0.85);
  const annualVoluntary = src.annualVoluntary !== undefined && src.annualVoluntary !== ''
    ? Number(src.annualVoluntary)
    : (Number(chosenPreset.voluntaryNet) > 0 ? Number(chosenPreset.voluntaryNet) : Number(baseline.presets.avgVoluntaryActive || 0));

  const simulation = simulatePensionProjection({
    startYear: src.startYear !== undefined ? Number(src.startYear) : baseline.currentYear,
    horizonYears: src.horizonYears !== undefined ? Number(src.horizonYears) : 12,
    enrollmentYear: src.enrollmentYear !== undefined && src.enrollmentYear !== '' ? Number(src.enrollmentYear) : baseline.enrollmentYear,
    currentGrossValue: src.currentGrossValue !== undefined ? Number(src.currentGrossValue) : baseline.currentGrossValue,
    pre2007Capital: src.pre2007Capital !== undefined ? Number(src.pre2007Capital) : baseline.pre2007Capital,
    post2007Capital: src.post2007Capital !== undefined ? Number(src.post2007Capital) : baseline.post2007Capital,
    pre2007RatePct: src.pre2007RatePct !== undefined && src.pre2007RatePct !== '' ? Number(src.pre2007RatePct) : baseline.pre2007RatePct,
    annualOrdinary,
    annualOrdinaryDeductible,
    annualVoluntary,
    expectedReturnPct: src.expectedReturnPct !== undefined && src.expectedReturnPct !== '' ? Number(src.expectedReturnPct) : baseline.estimatedHistoricalReturnPct,
    marginalIrpefPct: src.marginalIrpefPct !== undefined && src.marginalIrpefPct !== '' ? Number(src.marginalIrpefPct) : 35.0,
    deductionCapEur: src.deductionCapEur !== undefined && src.deductionCapEur !== '' ? Number(src.deductionCapEur) : 5164.57
  });

  return res.json({
    success: true,
    baseline,
    simulation
  });
}

router.get('/:id/pension-projection', handlePensionProjectionRequest);
router.post('/:id/pension-projection', handlePensionProjectionRequest);

module.exports = {
  router,
  recalculatePortfolio,
  checkPortfolioAccess,
  getAssetsMap
};
