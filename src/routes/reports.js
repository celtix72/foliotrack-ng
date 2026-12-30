const express = require('express');
const { db } = require('../db');
const { requireAuth } = require('../middlewares/authMiddleware');
const { recalculatePortfolio, getAssetsMap, checkPortfolioAccess } = require('./portfolios');
const {
  isManualAssetType,
  getAssetTypeLabel,
  normalizeAssetType,
  getTradingDateStr
} = require('../utils/constants');
const {
  resolveAssetTaxInfo,
  calculatePortfolioUnrealizedTax,
  processPortfolioClosedPositionsTaxes,
  calculateTfrTaxation,
  detectPortfolioManualCategory
} = require('../utils/taxEngine');
const { getCurrencyRate } = require('../utils/finance');
const { getCurrencyRatesMap } = require('../services/portfolioAggregationService');
const { calculatePensionComposedTaxation } = require('../utils/pensionStatement');

const router = express.Router();

router.use(requireAuth);

/**
 * Computes calendar-year TWRR (%) from chronological portfolio_history rows (date, totalValue, netDeposits).
 */
function computeCalendarYearReturnsFromHistory(historyRows = []) {
  if (!Array.isArray(historyRows) || historyRows.length < 2) return [];
  const rows = historyRows
    .filter(r => r && r.date)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const byYear = new Map();

  let prevRow = null;
  for (const r of rows) {
    const yr = parseInt(String(r.date).slice(0, 4), 10);
    if (!Number.isInteger(yr)) continue;
    if (!byYear.has(yr)) byYear.set(yr, []);
    const arr = byYear.get(yr);
    if (arr.length === 0 && prevRow) {
      arr.push(prevRow);
    }
    arr.push(r);
    prevRow = r;
  }

  const res = [];
  const yearsSorted = [...byYear.keys()].sort((a, b) => a - b);
  for (const yr of yearsSorted) {
    const yrRows = byYear.get(yr);
    if (!yrRows || yrRows.length < 2) continue;
    let cum = 1.0;
    let validSteps = 0;
    for (let i = 1; i < yrRows.length; i++) {
      const prev = yrRows[i - 1];
      const curr = yrRows[i];
      const prevVal = Number(prev.totalValue) || 0.0;
      const currVal = Number(curr.totalValue) || 0.0;
      const flow = (Number(curr.netDeposits) || 0.0) - (Number(prev.netDeposits) || 0.0);
      if (prevVal > 1.0) {
        const rDay = (currVal - flow - prevVal) / prevVal;
        if (rDay > -0.95 && rDay < 5.0) {
          cum *= (1.0 + rDay);
          validSteps++;
        }
      }
    }
    if (validSteps > 0) {
      res.push({
        year: yr,
        returnPct: Number(((cum - 1.0) * 100.0).toFixed(2))
      });
    }
  }
  return res;
}

/**
 * Summarizes an array of manual asset holdings into a categorized financial structure
 * with gross value, estimated taxation, and net expected value.
 */
function summarizeManualCategory(items = [], options = {}) {
  const {
    key = '',
    type = '',
    title = '',
    shortTitle = '',
    icon = '🏛️',
    taxRate = 0.26,
    taxRateFormatted = '26%',
    taxDescription = '',
    portfolioTotalVal = 0.0,
    currency = 'EUR'
  } = options;

  const count = items.length;
  const hasItems = count > 0;
  const grossValue = Math.round(items.reduce((sum, h) => sum + (Number(h.currentValue) || 0.0), 0.0) * 100) / 100;
  const investedCapital = Math.round(items.reduce((sum, h) => sum + (Number(h.bookValue) || 0.0), 0.0) * 100) / 100;
  const grossGain = Math.round(items.reduce((sum, h) => sum + (Number(h.gain) || 0.0), 0.0) * 100) / 100;
  const estimatedTax = Math.round(items.reduce((sum, h) => sum + (Number(h.estimatedTax) || 0.0), 0.0) * 100) / 100;
  const netGain = Math.round(items.reduce((sum, h) => sum + (Number(h.netGain) || 0.0), 0.0) * 100) / 100;
  const netValue = Math.round(items.reduce((sum, h) => {
    if (h.netValue !== undefined && !isNaN(Number(h.netValue))) {
      return sum + Number(h.netValue);
    }
    const val = Number(h.currentValue) || 0.0;
    const tax = Number(h.estimatedTax) || 0.0;
    return sum + (val - tax);
  }, 0.0) * 100) / 100;

  const gainPercent = investedCapital > 0 ? (grossGain / investedCapital) * 100.0 : 0.0;
  const netGainPercent = investedCapital > 0 ? (netGain / investedCapital) * 100.0 : 0.0;
  const weight = portfolioTotalVal > 0 ? (grossValue / portfolioTotalVal) * 100.0 : 0.0;

  return {
    key,
    type,
    title,
    shortTitle,
    icon,
    count,
    hasItems,
    items,
    grossValue,
    investedCapital,
    grossGain,
    gainPercent,
    estimatedTax,
    taxRate,
    taxRateFormatted,
    taxDescription,
    netGain,
    netGainPercent,
    netValue,
    weight,
    currency
  };
}

/**
 * GET /api/reports/portfolio-data
 * Retrieves comprehensive report data for one or all portfolios:
 * - Portfolio list with total value, invested capital, current cash, gain, gain %, and minusvalenze.
 * - List of assets divided by portfolio with quantity, average cost price (PMC), current price, current value, gain (€ and %).
 * - Tax loss backpack ("zainetto fiscale") details per portfolio with year, expiry date, residual amount and 26% potential tax savings.
 */
router.get('/portfolio-data', (req, res) => {
  const { portfolioId } = req.query;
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

  // Filter single portfolio if requested and valid
  if (portfolioId && portfolioId !== 'all') {
    const pId = parseInt(portfolioId, 10);
    if (!isNaN(pId)) {
      const access = checkPortfolioAccess(pId, userId, userRole);
      if (!access.hasAccess) {
        return res.status(403).json({ success: false, error: 'Accesso negato al portafoglio specificato.' });
      }
      portfolios = portfolios.filter(p => p.id === pId);
    }
  }

  const assetsMap = getAssetsMap();
  const currencyRatesMap = getCurrencyRatesMap();
  const today = new Date();
  const currentYear = today.getFullYear();
  const todayMs = today.getTime();
  const todayStr = today.toISOString().split('T')[0];

  const enrichedPortfolios = [];
  let grandTotalValue = 0.0;
  let grandInvestedCapital = 0.0;
  let grandTotalCash = 0.0;
  let grandUnrealizedPnl = 0.0;
  let grandRealizedPnl = 0.0;
  let grandTotalDividends = 0.0;
  let grandOtherCostsAndFx = 0.0;
  let grandTotalGain = 0.0;
  let grandMinusvalenze = 0.0;
  let grandMinusvalenzeExpiringThisYear = 0.0;
  let grandLatentLosses = 0.0;
  let grandManualValue = 0.0;
  let grandManualGain = 0.0;
  let grandManualCount = 0;
  let grandMarketValue = 0.0;
  let grandMarketCount = 0;
  let grandCurrentAssetsCostBasis = 0.0;
  let grandCurrentAssetsGrossValue = 0.0;
  let grandCurrentAssetsGrossGain = 0.0;
  let grandCurrentAssetsCompensated = 0.0;
  const allManualHoldingsSummary = [];

  for (const p of portfolios) {
    const full = recalculatePortfolio(p.id, assetsMap);
    if (!full) continue;

    const pCurrency = (p.currency || 'EUR').toUpperCase();
    const fxToEur = getCurrencyRate(pCurrency, 'EUR', currencyRatesMap);

    const metrics = full.metrics || {};
    const holdings = metrics.holdings || [];
    const totalVal = Number(metrics.totalValue) || 0.0;
    const invCap = Number(metrics.investedCapital) || 0.0;
    const cash = Number(metrics.currentCash) || 0.0;
    const unPnl = Number(metrics.unrealizedPnl) || 0.0;
    const relPnl = Number(metrics.realizedPnl) || 0.0;
    const dividends = Number(metrics.totalDividends) || 0.0;
    const taxesPaid = Number(metrics.totalTaxes) || 0.0;
    const feesPaid = Number(metrics.totalFees) || 0.0;
    const historicalTotalGain = totalVal - invCap;
    const otherCostsAndFx = historicalTotalGain - (unPnl + relPnl + dividends);
    const historicalGainPercent = invCap > 0 ? (historicalTotalGain / invCap) * 100.0 : 0.0;
    const gainPct = historicalGainPercent;

    // Fetch tax losses (zainetto fiscale) for this portfolio
    const lossRows = db.prepare(`
      SELECT * FROM portfolio_losses
      WHERE portfolioId = ?
      ORDER BY expiryDate ASC, year ASC
    `).all(p.id);

    let pResidualLosses = 0.0;
    let pExpiringThisYear = 0.0;
    let pPotentialTaxSaving = 0.0;

    const detailedLosses = lossRows.map(l => {
      const expDate = new Date(l.expiryDate + 'T23:59:59');
      const diffMs = expDate.getTime() - todayMs;
      const daysRemaining = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
      const isExpired = diffMs < 0;
      const expYear = parseInt(String(l.expiryDate).slice(0, 4), 10);
      const isExpiringThisYear = expYear === currentYear && !isExpired;
      const resAmt = Number(l.residualAmount) || 0.0;
      const origAmt = Number(l.amount) || 0.0;

      const cat = (String(l.assetType).toUpperCase().trim() === 'BOND' || l.taxRate === 0.125) ? 'BOND' : 'EQUITY';
      const rate = (l.taxRate !== undefined && l.taxRate !== null && !isNaN(Number(l.taxRate)))
        ? Number(l.taxRate)
        : (cat === 'BOND' ? 0.125 : 0.26);
      const potSaving = resAmt * rate;

      if (!isExpired && resAmt > 0) {
        pResidualLosses += resAmt;
        pPotentialTaxSaving += potSaving;
        if (isExpiringThisYear) {
          pExpiringThisYear += resAmt;
        }
      }

      return {
        id: l.id,
        year: l.year,
        amount: origAmt,
        residualAmount: resAmt,
        expiryDate: l.expiryDate,
        notes: l.notes || '',
        daysRemaining,
        isExpired,
        isExpiringThisYear,
        assetType: cat,
        taxCategory: cat,
        taxRate: rate,
        taxRateFormatted: rate === 0.125 ? '12,5%' : '26%',
        potentialTaxSaving: potSaving
      };
    });

    // Formatted and enriched holdings list with tax resolution
    let portfolioLatentLosses = 0.0;
    const formattedHoldings = holdings.map(h => {
      const qta = Number(h.quantity) || 0.0;
      const pmc = Number(h.pmc) || 0.0;
      const curPrice = Number(h.currentPrice) || 0.0;
      const val = Number(h.marketValue) || (qta * curPrice);
      const pnl = Number(h.unrealizedPnl) || 0.0;
      const pnlPct = Number(h.unrealizedPnlPercent) || 0.0;
      const weight = totalVal > 0 ? (val / totalVal) * 100.0 : 0.0;

      const taxInfo = resolveAssetTaxInfo(h);
      const isManual = isManualAssetType(h.type, h.ticker, h.name);
      const normType = isManual ? normalizeAssetType(h.type, h.ticker, h.name) : (h.type || 'EQUITY');
      const manualCatLabel = isManual ? getAssetTypeLabel(normType) : null;

      if (pnl < 0) {
        portfolioLatentLosses += Math.abs(pnl);
      }

      const bookVal = Number(h.bookValue) || (qta * pmc);
      const isTfrAsset = normType === 'TFR';
      const tfrTaxDetail = isTfrAsset
        ? calculateTfrTaxation({ grossValue: val, investedCapital: bookVal, avgSalary: p.tfrAvgSalary ?? 35000 })
        : null;
      const estTax = isTfrAsset
        ? tfrTaxDetail.estimatedTax
        : (pnl > 0 ? Math.round((pnl * taxInfo.taxRate) * 100) / 100 : 0.0);
      const netHoldingGain = Math.round((pnl - estTax) * 100) / 100;
      const netHoldingValue = Math.round(Math.max(0.0, val - estTax) * 100) / 100;

      return {
        ticker: h.ticker,
        name: h.name || h.ticker,
        type: normType,
        isManualType: isManual,
        manualCategory: manualCatLabel,
        taxCategory: taxInfo.taxCategory,
        taxCategoryLabel: taxInfo.label,
        taxRate: isTfrAsset ? tfrTaxDetail.effectiveRateFraction : taxInfo.taxRate,
        taxRatePercent: isTfrAsset ? tfrTaxDetail.taxRate : taxInfo.taxRatePercent,
        taxRateFormatted: isTfrAsset ? tfrTaxDetail.taxRateFormatted : taxInfo.taxRateFormatted,
        currency: pCurrency,
        nativeCurrency: h.currency || pCurrency,
        quantity: qta,
        pmc: pmc,
        currentPrice: curPrice,
        currentValue: val,
        bookValue: Number(h.bookValue) || (qta * pmc),
        gain: pnl,
        gainPercent: pnlPct,
        estimatedTax: estTax,
        netGain: netHoldingGain,
        netValue: netHoldingValue,
        weight: weight
      };
    });

    // Sort holdings by currentValue descending
    formattedHoldings.sort((a, b) => b.currentValue - a.currentValue);

    // Split holdings into market instruments and manual/administered instruments
    const marketHoldings = formattedHoldings.filter(h => !isManualAssetType(h.type, h.ticker, h.name));
    const manualHoldings = formattedHoldings.filter(h => isManualAssetType(h.type, h.ticker, h.name));
    let manualHoldingsTotalVal = manualHoldings.reduce((sum, h) => sum + h.currentValue, 0.0);
    let manualHoldingsTotalGain = manualHoldings.reduce((sum, h) => sum + h.gain, 0.0);
    let manualHoldingsWeight = totalVal > 0 ? (manualHoldingsTotalVal / totalVal) * 100.0 : 0.0;

    let marketHoldingsTotalVal = marketHoldings.reduce((sum, h) => sum + h.currentValue, 0.0);
    let marketHoldingsTotalCost = marketHoldings.reduce((sum, h) => sum + (Number(h.bookValue) || 0.0), 0.0);
    let marketHoldingsTotalGain = marketHoldings.reduce((sum, h) => sum + h.gain, 0.0);
    let marketHoldingsWeight = totalVal > 0 ? (marketHoldingsTotalVal / totalVal) * 100.0 : 0.0;

    // Detect if portfolio itself represents an administered/pension category (e.g. POSTE_Emy, Poste_SN, Poste_Mauro, TFR, Pensione, IFIS)
    const portCat = detectPortfolioManualCategory(p);
    const isTfrPortfolio = p.type === 'TFR' || portCat === 'TFR';
    const isPensionPortfolio = p.type === 'Pensione' && !isTfrPortfolio;
    const composedPensionTax = isPensionPortfolio
      ? calculatePensionComposedTaxation(db, p, { totalValue: totalVal })
      : { isComposed: false };
    const pTaxRateNum = p.taxRate !== undefined && p.taxRate !== null && !isNaN(Number(p.taxRate))
      ? Number(p.taxRate)
      : (isPensionPortfolio ? 15.0 : 20.0);
    const pensionPortfolioRateFraction = composedPensionTax.isComposed
      ? (composedPensionTax.effectiveRateOnNavPct / 100.0)
      : (pTaxRateNum > 1.0 ? pTaxRateNum / 100.0 : pTaxRateNum);
    const pensionPortfolioRatePercent = composedPensionTax.isComposed
      ? composedPensionTax.effectiveRateOnNavPct
      : (pensionPortfolioRateFraction * 100.0);
    const pensionDirectTax = isPensionPortfolio
      ? (composedPensionTax.isComposed ? composedPensionTax.totalEstimatedTax : Math.round((totalVal * pensionPortfolioRateFraction) * 100) / 100)
      : 0.0;
    const tfrPortfolioTax = isTfrPortfolio
      ? calculateTfrTaxation({ grossValue: totalVal, investedCapital: invCap, avgSalary: p.tfrAvgSalary ?? 35000 })
      : null;

    if (portCat) {
      const existingCatItems = manualHoldings.filter(h => normalizeAssetType(h.type, h.ticker, h.name) === portCat);
      if (existingCatItems.length === 0 && (marketHoldings.length === 0 || isPensionPortfolio || isTfrPortfolio) && totalVal > 0) {
        const catLabel = getAssetTypeLabel(portCat);
        const synthRate = portCat === 'DEPOSITO_VINCOLATO'
          ? 0.26
          : (portCat === 'BUONO_POSTALE'
            ? 0.125
            : (portCat === 'TFR'
              ? tfrPortfolioTax.effectiveRateFraction
              : (p.taxRate ? (Number(p.taxRate) > 1 ? Number(p.taxRate) / 100 : Number(p.taxRate)) : 0.20)));

        const synthRateFormatted = portCat === 'DEPOSITO_VINCOLATO'
          ? '26%'
          : (portCat === 'BUONO_POSTALE'
            ? '12,5%'
            : (portCat === 'TFR'
              ? tfrPortfolioTax.taxRateFormatted
              : `${(synthRate * 100).toLocaleString('it-IT', { maximumFractionDigits: 2 })}%`));

        const synthTax = isPensionPortfolio
          ? pensionDirectTax
          : (isTfrPortfolio
            ? tfrPortfolioTax.estimatedTax
            : (historicalTotalGain > 0 ? Math.round(historicalTotalGain * synthRate * 100) / 100 : 0.0));
        const synthNetGain = Math.round((historicalTotalGain - synthTax) * 100) / 100;
        const synthNetVal = Math.round(Math.max(0.0, totalVal - synthTax) * 100) / 100;

        const synthHolding = {
          ticker: p.name,
          name: p.name,
          type: portCat,
          isManualType: true,
          isSynthetic: true,
          manualCategory: catLabel,
          taxCategory: portCat === 'BUONO_POSTALE' ? 'BOND' : (portCat === 'FONDO_PENSIONE' ? 'FONDO_PENSIONE' : (portCat === 'TFR' ? 'TFR' : 'DEPOSITO')),
          taxCategoryLabel: catLabel,
          taxRate: synthRate,
          taxRatePercent: synthRate * 100,
          taxRateFormatted: synthRateFormatted,
          currency: pCurrency,
          nativeCurrency: pCurrency,
          quantity: 1,
          pmc: invCap > 0 ? invCap : totalVal,
          currentPrice: totalVal,
          currentValue: totalVal,
          bookValue: invCap > 0 ? invCap : totalVal,
          gain: historicalTotalGain,
          gainPercent: gainPct,
          estimatedTax: synthTax,
          netGain: synthNetGain,
          netValue: synthNetVal,
          weight: 100.0
        };

        manualHoldings.push(synthHolding);
        formattedHoldings.push(synthHolding);

        manualHoldingsTotalVal = manualHoldings.reduce((sum, h) => sum + h.currentValue, 0.0);
        manualHoldingsTotalGain = manualHoldings.reduce((sum, h) => sum + h.gain, 0.0);
        manualHoldingsWeight = totalVal > 0 ? (manualHoldingsTotalVal / totalVal) * 100.0 : 0.0;
      }
    }

    // Split manual holdings into 4 dedicated administered categories:
    // 1. Conti Deposito (DEPOSITO_VINCOLATO - 26%)
    // 2. Buoni Postali (BUONO_POSTALE - 12.5%)
    // 3. TFR (TFR - 17%)
    // 4. Fondi Pensione (FONDO_PENSIONE - 20% or portfolio taxRate)
    const portContiDeposito = summarizeManualCategory(manualHoldings.filter(h => normalizeAssetType(h.type, h.ticker, h.name) === 'DEPOSITO_VINCOLATO'), {
      key: 'contiDeposito',
      type: 'DEPOSITO_VINCOLATO',
      title: 'Conti Deposito Vincolati',
      shortTitle: 'Conti Deposito',
      icon: '🏦',
      taxRate: 0.26,
      taxRateFormatted: '26%',
      taxDescription: "Ritenuta a titolo d'imposta 26% sugli interessi attivi (DPR 600/73 art. 26)",
      portfolioTotalVal: totalVal,
      currency: pCurrency
    });

    const portBuoniPostali = summarizeManualCategory(manualHoldings.filter(h => normalizeAssetType(h.type, h.ticker, h.name) === 'BUONO_POSTALE'), {
      key: 'buoniPostali',
      type: 'BUONO_POSTALE',
      title: 'Buoni Fruttiferi Postali',
      shortTitle: 'Buoni Postali',
      icon: '📮',
      taxRate: 0.125,
      taxRateFormatted: '12,5%',
      taxDescription: 'Imposta agevolata 12,5% equiparata ai Titoli di Stato ed emessi da CDP (D.Lgs. 239/1996)',
      portfolioTotalVal: totalVal,
      currency: pCurrency
    });

    const tfrItems = manualHoldings.filter(h => normalizeAssetType(h.type, h.ticker, h.name) === 'TFR');
    const tfrEffRate = tfrPortfolioTax
      ? tfrPortfolioTax.effectiveRateFraction
      : (tfrItems[0]?.taxRate ?? 0.25);
    const tfrEffFmt = tfrPortfolioTax
      ? tfrPortfolioTax.taxRateFormatted
      : (tfrItems[0]?.taxRateFormatted || '25% IRPEF + 17% riv.');
    const portTfr = summarizeManualCategory(tfrItems, {
      key: 'tfr',
      type: 'TFR',
      title: 'Trattamento Fine Rapporto (TFR)',
      shortTitle: 'TFR',
      icon: '📑',
      taxRate: tfrEffRate,
      taxRateFormatted: tfrEffFmt,
      taxDescription: `Tassazione separata IRPEF su quota capitale (stip. € ${(Number(p.tfrAvgSalary) || 35000).toLocaleString('it-IT')}) + 17% su rivalutazioni (Art. 19 TUIR / D.Lgs. 47/2000)`,
      portfolioTotalVal: totalVal,
      currency: pCurrency
    });

    const pensionRateFraction = p.taxRate !== undefined && p.taxRate !== null && !isNaN(Number(p.taxRate))
      ? (Number(p.taxRate) > 1.0 ? Number(p.taxRate) / 100.0 : Number(p.taxRate))
      : 0.20;
    const pensionRatePercent = pensionRateFraction * 100.0;
    const portFondiPensione = summarizeManualCategory(manualHoldings.filter(h => normalizeAssetType(h.type, h.ticker, h.name) === 'FONDO_PENSIONE'), {
      key: 'fondiPensione',
      type: 'FONDO_PENSIONE',
      title: 'Fondi Pensione & Previdenza',
      shortTitle: 'Fondi Pensione',
      icon: '🛡️',
      taxRate: pensionRateFraction,
      taxRateFormatted: `${pensionRatePercent.toLocaleString('it-IT', { maximumFractionDigits: 2 })}%`,
      taxDescription: 'Imposta sostitutiva sui rendimenti della previdenza complementare (D.Lgs. 252/2005)',
      portfolioTotalVal: totalVal,
      currency: pCurrency
    });

    // Calculate portfolio taxation on CURRENT holdings cleanly after synthetic holdings are included:
    // If portfolio is Pensione, tax is applied directly to NAV based on p.taxRate (default 15%).
    // Otherwise apply equity/bond tax with minusvalenze compensation + administered non-bond taxes (Conti Deposito, TFR, Fondi Pensione).
    let portfolioTax;
    let portfolioEstimatedTax = 0.0;

    if (isTfrPortfolio && tfrPortfolioTax) {
      portfolioEstimatedTax = tfrPortfolioTax.estimatedTax;
      portfolioTax = {
        ...tfrPortfolioTax,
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
        totalGrossGain: tfrPortfolioTax.revalGain,
        totalCompensated: 0,
        totalTaxable: Number((tfrPortfolioTax.capitalBase + tfrPortfolioTax.revalGain).toFixed(2)),
        potentialTaxSaving: 0
      };
    } else if (isPensionPortfolio) {
      portfolioEstimatedTax = pensionDirectTax;
      portfolioTax = {
        ...(composedPensionTax.isComposed ? composedPensionTax : {
          isPension: true,
          isComposed: false,
          taxRate: pensionPortfolioRatePercent,
          taxRateFormatted: `${pensionPortfolioRatePercent.toLocaleString('it-IT', { maximumFractionDigits: 2 })}%`,
          totalEstimatedTax: portfolioEstimatedTax,
          grossValue: totalVal,
          netValue: Math.max(0.0, totalVal - portfolioEstimatedTax)
        }),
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
    } else {
      portfolioTax = calculatePortfolioUnrealizedTax(formattedHoldings, detailedLosses);
      const manualNonBondTax = Math.round((portContiDeposito.estimatedTax + portTfr.estimatedTax + portFondiPensione.estimatedTax) * 100) / 100;
      portfolioEstimatedTax = Math.round(((Number(portfolioTax.totalEstimatedTax) || 0.0) + manualNonBondTax) * 100) / 100;
      portfolioTax.manualTaxDue = manualNonBondTax;
      portfolioTax.totalEstimatedTax = portfolioEstimatedTax;
    }

    const currentCostBasis = Math.round(formattedHoldings.reduce((sum, h) => sum + (Number(h.bookValue) || 0.0), 0.0) * 100) / 100;
    const currentGrossValue = Math.round(formattedHoldings.reduce((sum, h) => sum + (Number(h.currentValue) || 0.0), 0.0) * 100) / 100;
    const currentGrossGain = Math.round(formattedHoldings.reduce((sum, h) => sum + (Number(h.gain) || 0.0), 0.0) * 100) / 100;
    const currentGainPercent = currentCostBasis > 0 ? (currentGrossGain / currentCostBasis) * 100.0 : 0.0;
    const currentGrossTaxBeforeComp = Math.round(formattedHoldings.reduce((sum, h) => sum + (Number(h.estimatedTax) || 0.0), 0.0) * 100) / 100;
    const currentNetValue = Math.round(Math.max(0.0, currentGrossValue - portfolioEstimatedTax) * 100) / 100;
    const currentNetGain = Math.round((currentGrossGain - portfolioEstimatedTax) * 100) / 100;
    const currentNetGainPercent = currentCostBasis > 0 ? (currentNetGain / currentCostBasis) * 100.0 : 0.0;

    const currentAssetsSummary = {
      assetCount: formattedHoldings.length,
      costBasis: currentCostBasis,
      grossValue: currentGrossValue,
      grossGain: currentGrossGain,
      gainPercent: currentGainPercent,
      latentLosses: Number(portfolioTax.totalLatentLosses || portfolioLatentLosses || 0.0),
      compensatedFromLatent: Number(portfolioTax.totalCompensatedFromLatent || 0.0),
      compensatedFromZainetto: Number(portfolioTax.totalCompensatedFromZainetto || 0.0),
      compensatedMinusvalenze: Number(portfolioTax.totalCompensated || 0.0),
      taxableGain: Number(portfolioTax.totalTaxable || 0.0),
      grossTaxBeforeCompensation: currentGrossTaxBeforeComp,
      estimatedTax: portfolioEstimatedTax,
      netValue: currentNetValue,
      netGain: currentNetGain,
      netGainPercent: currentNetGainPercent,
      isPensionTax: isPensionPortfolio,
      isTfrTax: isTfrPortfolio
    };

    const historicalNetValue = Math.round(Math.max(0.0, totalVal - portfolioEstimatedTax) * 100) / 100;
    const historicalNetGain = Math.round((historicalTotalGain - portfolioEstimatedTax) * 100) / 100;
    const historicalNetGainPercent = invCap > 0 ? (historicalNetGain / invCap) * 100.0 : 0.0;

    const historicalSummary = {
      investedCapital: invCap,
      currentCash: cash,
      currentAssetsGrossValue: currentGrossValue,
      totalValue: totalVal,
      estimatedTax: portfolioEstimatedTax,
      netValue: historicalNetValue,
      unrealizedPnl: unPnl,
      realizedPnl: relPnl,
      totalDividends: dividends,
      totalTaxes: taxesPaid,
      totalFees: feesPaid,
      otherCostsAndFx: Math.round(otherCostsAndFx * 100) / 100,
      totalGain: historicalTotalGain,
      gainPercent: historicalGainPercent,
      netGain: historicalNetGain,
      netGainPercent: historicalNetGainPercent
    };

    const portManualCategories = {
      contiDeposito: portContiDeposito,
      buoniPostali: portBuoniPostali,
      tfr: portTfr,
      fondiPensione: portFondiPensione
    };

    let pAnnualReturns = [];
    try {
      const pHistRows = db.prepare(`
        SELECT date, totalValue, netDeposits
        FROM portfolio_history
        WHERE portfolioId = ?
          AND (totalValue > 0 OR ABS(netDeposits) > 0.001)
        ORDER BY date ASC
      `).all(p.id);
      pAnnualReturns = computeCalendarYearReturnsFromHistory(pHistRows);
    } catch {
      pAnnualReturns = [];
    }
    const rawXirrPct = Number(metrics.xirr);
    const pAnnualizedReturnPct = (Number.isFinite(rawXirrPct) && Math.abs(rawXirrPct) > 0.0001)
      ? Number((rawXirrPct * 100.0).toFixed(2))
      : Number(historicalGainPercent.toFixed(2));

    const portfolioReport = {
      id: p.id,
      name: p.name,
      type: p.type || 'Investimento',
      taxRate: p.taxRate,
      currency: pCurrency,
      fxToEur,
      includeInTotals: Boolean(p.include_in_totals),
      totalValue: totalVal,
      netValue: historicalNetValue,
      investedCapital: invCap,
      currentCash: cash,
      unrealizedPnl: unPnl,
      realizedPnl: relPnl,
      totalDividends: dividends,
      totalTaxes: taxesPaid,
      totalFees: feesPaid,
      otherCostsAndFx: Math.round(otherCostsAndFx * 100) / 100,
      totalGain: historicalTotalGain,
      gainPercent: historicalGainPercent,
      dayPnl: Number(metrics.dayPnl) || 0.0,
      dayPnlPercent: Number(metrics.dayPnlPercent) || 0.0,
      assetCount: formattedHoldings.length,
      holdings: formattedHoldings,
      marketHoldings,
      manualHoldings,
      hasManualHoldings: manualHoldings.length > 0,
      hasMarketHoldings: marketHoldings.length > 0,
      manualHoldingsTotalValue: manualHoldingsTotalVal,
      manualHoldingsTotalGain: manualHoldingsTotalGain,
      manualHoldingsWeight,
      marketHoldingsTotalValue: marketHoldingsTotalVal,
      marketHoldingsTotalCost,
      marketHoldingsTotalGain: marketHoldingsTotalGain,
      marketHoldingsWeight,
      manualCategories: portManualCategories,
      hasContiDeposito: portContiDeposito.hasItems,
      hasBuoniPostali: portBuoniPostali.hasItems,
      hasTfr: portTfr.hasItems,
      hasFondiPensione: portFondiPensione.hasItems,
      taxation: portfolioTax,
      estimatedTax: portfolioEstimatedTax,
      netGain: historicalNetGain,
      netGainPercent: historicalNetGainPercent,
      annualizedReturnPct: pAnnualizedReturnPct,
      annualReturnsByYear: pAnnualReturns,
      currentAssetsSummary,
      historicalSummary,
      minusvalenze: {
        totalResidual: pResidualLosses,
        potentialTaxSaving: pPotentialTaxSaving,
        expiringThisYear: pExpiringThisYear,
        latentLosses: portfolioLatentLosses,
        items: detailedLosses
      }
    };

    enrichedPortfolios.push(portfolioReport);

    // Sum consolidated grand totals across all portfolios (reports include and value all portfolios, converted to EUR)
    grandTotalValue += totalVal * fxToEur;
    grandInvestedCapital += invCap * fxToEur;
    grandTotalCash += cash * fxToEur;
    grandUnrealizedPnl += unPnl * fxToEur;
    grandRealizedPnl += relPnl * fxToEur;
    grandTotalDividends += dividends * fxToEur;
    grandOtherCostsAndFx += otherCostsAndFx * fxToEur;
    grandTotalGain += historicalTotalGain * fxToEur;
    grandMinusvalenze += pResidualLosses * fxToEur;
    grandMinusvalenzeExpiringThisYear += pExpiringThisYear * fxToEur;
    grandLatentLosses += portfolioLatentLosses * fxToEur;
    grandManualValue += manualHoldingsTotalVal * fxToEur;
    grandManualGain += manualHoldingsTotalGain * fxToEur;
    grandManualCount += manualHoldings.length;
    grandMarketValue += marketHoldingsTotalVal * fxToEur;
    grandMarketCount += marketHoldings.length;
    grandCurrentAssetsCostBasis += currentCostBasis * fxToEur;
    grandCurrentAssetsGrossValue += currentGrossValue * fxToEur;
    grandCurrentAssetsGrossGain += currentGrossGain * fxToEur;
    grandCurrentAssetsCompensated += (Number(portfolioTax.totalCompensated) || 0.0) * fxToEur;

    manualHoldings.forEach(mh => {
      allManualHoldingsSummary.push({
        portfolioId: p.id,
        portfolioName: p.name,
        portfolioType: p.type || 'Investimento',
        ...mh,
        currentValue: (Number(mh.currentValue) || 0.0) * fxToEur,
        bookValue: (Number(mh.bookValue) || 0.0) * fxToEur,
        gain: (Number(mh.gain) || 0.0) * fxToEur,
        estimatedTax: (Number(mh.estimatedTax) || 0.0) * fxToEur,
        netGain: (Number(mh.netGain) || 0.0) * fxToEur,
        netValue: (Number(mh.netValue) || 0.0) * fxToEur
      });
    });
  }

  const grandGainPercent = grandInvestedCapital > 0 ? (grandTotalGain / grandInvestedCapital) * 100.0 : 0.0;

  // Consolidated grand taxation summary across all portfolios
  const grandTotalEstimatedTax = enrichedPortfolios.reduce((sum, p) => sum + ((p.estimatedTax || 0.0) * (p.fxToEur || 1.0)), 0.0);
  const grandPotentialTaxSaving = enrichedPortfolios.reduce((sum, p) => sum + ((p.minusvalenze?.potentialTaxSaving || 0.0) * (p.fxToEur || 1.0)), 0.0);
  const grandEquityTaxable = enrichedPortfolios.reduce((sum, p) => sum + ((p.taxation?.equity?.taxableGain || 0.0) * (p.fxToEur || 1.0)), 0.0);
  const grandEquityTax = enrichedPortfolios.reduce((sum, p) => sum + ((p.taxation?.equity?.taxDue || 0.0) * (p.fxToEur || 1.0)), 0.0);
  const grandBondTaxable = enrichedPortfolios.reduce((sum, p) => sum + ((p.taxation?.bond?.taxableGain || 0.0) * (p.fxToEur || 1.0)), 0.0);
  const grandBondTax = enrichedPortfolios.reduce((sum, p) => sum + ((p.taxation?.bond?.taxDue || 0.0) * (p.fxToEur || 1.0)), 0.0);
  const grandTotalNetGain = grandTotalGain - grandTotalEstimatedTax;
  const grandNetGainPercent = grandInvestedCapital > 0 ? (grandTotalNetGain / grandInvestedCapital) * 100.0 : 0.0;
  const grandTotalNetValue = Math.max(0.0, grandTotalValue - grandTotalEstimatedTax);
  const grandCurrentAssetsGainPercent = grandCurrentAssetsCostBasis > 0 ? (grandCurrentAssetsGrossGain / grandCurrentAssetsCostBasis) * 100.0 : 0.0;
  const grandCurrentAssetsNetValue = Math.max(0.0, grandCurrentAssetsGrossValue - grandTotalEstimatedTax);
  const grandCurrentAssetsNetGain = grandCurrentAssetsGrossGain - grandTotalEstimatedTax;
  const grandCurrentAssetsNetGainPercent = grandCurrentAssetsCostBasis > 0 ? (grandCurrentAssetsNetGain / grandCurrentAssetsCostBasis) * 100.0 : 0.0;

  const formattedDate = today.toLocaleDateString('it-IT', {
    day: '2-digit',
    month: 'long',
    year: 'numeric'
  });
  const formattedTime = today.toLocaleTimeString('it-IT', {
    hour: '2-digit',
    minute: '2-digit'
  });

  // Consolidated grand manual category summaries across all included portfolios
  const grandContiDeposito = summarizeManualCategory(allManualHoldingsSummary.filter(h => normalizeAssetType(h.type, h.ticker, h.name) === 'DEPOSITO_VINCOLATO'), {
    key: 'contiDeposito',
    type: 'DEPOSITO_VINCOLATO',
    title: 'Conti Deposito Vincolati',
    shortTitle: 'Conti Deposito',
    icon: '🏦',
    taxRate: 0.26,
    taxRateFormatted: '26%',
    taxDescription: "Ritenuta a titolo d'imposta 26% sugli interessi attivi (DPR 600/73 art. 26)",
    portfolioTotalVal: grandTotalValue,
    currency: 'EUR'
  });

  const grandBuoniPostali = summarizeManualCategory(allManualHoldingsSummary.filter(h => normalizeAssetType(h.type, h.ticker, h.name) === 'BUONO_POSTALE'), {
    key: 'buoniPostali',
    type: 'BUONO_POSTALE',
    title: 'Buoni Fruttiferi Postali',
    shortTitle: 'Buoni Postali',
    icon: '📮',
    taxRate: 0.125,
    taxRateFormatted: '12,5%',
    taxDescription: 'Imposta agevolata 12,5% equiparata ai Titoli di Stato ed emessi da CDP (D.Lgs. 239/1996)',
    portfolioTotalVal: grandTotalValue,
    currency: 'EUR'
  });

  const grandTfrItems = allManualHoldingsSummary.filter(h => normalizeAssetType(h.type, h.ticker, h.name) === 'TFR');
  const grandTfrGross = grandTfrItems.reduce((s, h) => s + (Number(h.currentValue) || 0), 0);
  const grandTfrTaxSum = grandTfrItems.reduce((s, h) => s + (Number(h.estimatedTax) || 0), 0);
  const grandTfrEffFrac = grandTfrGross > 0 ? (grandTfrTaxSum / grandTfrGross) : 0.25;
  const grandTfrEffFmt = grandTfrGross > 0
    ? `${((grandTfrTaxSum / grandTfrGross) * 100).toLocaleString('it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 2 })}%`
    : '25% IRPEF';
  const grandTfr = summarizeManualCategory(grandTfrItems, {
    key: 'tfr',
    type: 'TFR',
    title: 'Trattamento Fine Rapporto (TFR)',
    shortTitle: 'TFR',
    icon: '📑',
    taxRate: grandTfrEffFrac,
    taxRateFormatted: grandTfrEffFmt,
    taxDescription: 'Tassazione separata IRPEF su quota capitale + 17% su rivalutazioni (Art. 19 TUIR / D.Lgs. 47/2000)',
    portfolioTotalVal: grandTotalValue,
    currency: 'EUR'
  });

  const grandFondiPensione = summarizeManualCategory(allManualHoldingsSummary.filter(h => normalizeAssetType(h.type, h.ticker, h.name) === 'FONDO_PENSIONE'), {
    key: 'fondiPensione',
    type: 'FONDO_PENSIONE',
    title: 'Fondi Pensione & Previdenza',
    shortTitle: 'Fondi Pensione',
    icon: '🛡️',
    taxRate: 0.20,
    taxRateFormatted: '20%',
    taxDescription: 'Imposta sostitutiva sui rendimenti della previdenza complementare (D.Lgs. 252/2005)',
    portfolioTotalVal: grandTotalValue,
    currency: 'EUR'
  });

  const grandManualCategories = {
    contiDeposito: grandContiDeposito,
    buoniPostali: grandBuoniPostali,
    tfr: grandTfr,
    fondiPensione: grandFondiPensione
  };

  const grandManualEstimatedTax = Math.round((grandContiDeposito.estimatedTax + grandBuoniPostali.estimatedTax + grandTfr.estimatedTax + grandFondiPensione.estimatedTax) * 100) / 100;
  const grandManualNetGain = Math.round((grandContiDeposito.netGain + grandBuoniPostali.netGain + grandTfr.netGain + grandFondiPensione.netGain) * 100) / 100;
  const grandManualNetValue = Math.round((grandContiDeposito.netValue + grandBuoniPostali.netValue + grandTfr.netValue + grandFondiPensione.netValue) * 100) / 100;

  // Consolidated calendar-year returns across all shown portfolios
  let grandAnnualReturns = [];
  try {
    const pIds = enrichedPortfolios.map(ep => ep.id);
    if (pIds.length > 0) {
      const fxById = new Map(enrichedPortfolios.map(ep => [ep.id, ep.fxToEur || 1.0]));
      const placeholders = pIds.map(() => '?').join(',');
      const allHist = db.prepare(`
        SELECT portfolioId, date, totalValue, netDeposits
        FROM portfolio_history
        WHERE portfolioId IN (${placeholders})
          AND (totalValue > 0 OR ABS(netDeposits) > 0.001)
        ORDER BY date ASC
      `).all(...pIds);
      const byDateMap = new Map();
      for (const hr of allHist) {
        const fx = fxById.get(hr.portfolioId) || 1.0;
        if (!byDateMap.has(hr.date)) byDateMap.set(hr.date, { date: hr.date, totalValue: 0, netDeposits: 0 });
        const agg = byDateMap.get(hr.date);
        agg.totalValue += (Number(hr.totalValue) || 0) * fx;
        agg.netDeposits += (Number(hr.netDeposits) || 0) * fx;
      }
      grandAnnualReturns = computeCalendarYearReturnsFromHistory([...byDateMap.values()]);
    }
  } catch {
    grandAnnualReturns = [];
  }

  const allReportYearsSet = new Set(grandAnnualReturns.map(r => r.year));
  for (const ep of enrichedPortfolios) {
    for (const r of (ep.annualReturnsByYear || [])) allReportYearsSet.add(r.year);
  }
  const summaryReturnYears = [...allReportYearsSet].sort((a, b) => a - b).slice(-4);
  const grandAnnualizedReturnPct = grandTotalValue > 0
    ? Number((enrichedPortfolios.reduce((s, ep) => s + ((ep.annualizedReturnPct || 0) * ((ep.totalValue || 0) * (ep.fxToEur || 1.0))), 0) / grandTotalValue).toFixed(2))
    : Number(grandGainPercent.toFixed(2));

  return res.json({
    success: true,
    generatedAt: today.toISOString(),
    formattedDateTime: `${formattedDate} alle ${formattedTime}`,
    totals: {
      totalValue: grandTotalValue,
      netValue: grandTotalNetValue,
      investedCapital: grandInvestedCapital,
      currentCash: grandTotalCash,
      unrealizedPnl: grandUnrealizedPnl,
      realizedPnl: grandRealizedPnl,
      totalDividends: grandTotalDividends,
      otherCostsAndFx: Math.round(grandOtherCostsAndFx * 100) / 100,
      totalGain: grandTotalGain,
      gainPercent: grandGainPercent,
      totalEstimatedTax: grandTotalEstimatedTax,
      totalNetGain: grandTotalNetGain,
      netGainPercent: grandNetGainPercent,
      annualizedReturnPct: grandAnnualizedReturnPct,
      annualReturnsByYear: grandAnnualReturns,
      summaryReturnYears,
      currentAssetsSummary: {
        assetCount: enrichedPortfolios.reduce((sum, p) => sum + p.assetCount, 0),
        costBasis: Math.round(grandCurrentAssetsCostBasis * 100) / 100,
        grossValue: Math.round(grandCurrentAssetsGrossValue * 100) / 100,
        grossGain: Math.round(grandCurrentAssetsGrossGain * 100) / 100,
        gainPercent: grandCurrentAssetsGainPercent,
        compensatedMinusvalenze: Math.round(grandCurrentAssetsCompensated * 100) / 100,
        estimatedTax: grandTotalEstimatedTax,
        netValue: Math.round(grandCurrentAssetsNetValue * 100) / 100,
        netGain: Math.round(grandCurrentAssetsNetGain * 100) / 100,
        netGainPercent: grandCurrentAssetsNetGainPercent
      },
      totalMinusvalenze: grandMinusvalenze,
      potentialTaxSaving: grandPotentialTaxSaving,
      expiringThisYear: grandMinusvalenzeExpiringThisYear,
      totalLatentLosses: grandLatentLosses,
      portfolioCount: enrichedPortfolios.length,
      assetCount: enrichedPortfolios.reduce((sum, p) => sum + p.assetCount, 0),
      manualAssetsValue: grandManualValue,
      manualAssetsGain: grandManualGain,
      manualAssetsCount: grandManualCount,
      manualAssetsEstimatedTax: grandManualEstimatedTax,
      manualAssetsNetGain: grandManualNetGain,
      manualAssetsNetValue: grandManualNetValue,
      manualCategories: grandManualCategories,
      hasContiDeposito: grandContiDeposito.hasItems,
      hasBuoniPostali: grandBuoniPostali.hasItems,
      hasTfr: grandTfr.hasItems,
      hasFondiPensione: grandFondiPensione.hasItems,
      marketAssetsValue: grandMarketValue,
      marketAssetsCount: grandMarketCount,
      taxation: {
        equity: {
          taxableGain: grandEquityTaxable,
          taxDue: grandEquityTax,
          taxRate: 0.26,
          taxRateFormatted: '26%'
        },
        bond: {
          taxableGain: grandBondTaxable,
          taxDue: grandBondTax,
          taxRate: 0.125,
          taxRateFormatted: '12,5%'
        },
        contiDeposito: {
          taxableGain: grandContiDeposito.grossGain,
          taxDue: grandContiDeposito.estimatedTax,
          taxRate: 0.26,
          taxRateFormatted: '26%'
        },
        buoniPostali: {
          taxableGain: grandBuoniPostali.grossGain,
          taxDue: grandBuoniPostali.estimatedTax,
          taxRate: 0.125,
          taxRateFormatted: '12,5%'
        },
        tfr: {
          taxableGain: grandTfr.grossValue,
          taxDue: grandTfr.estimatedTax,
          taxRate: grandTfrEffFrac,
          taxRateFormatted: grandTfrEffFmt
        },
        fondiPensione: {
          taxableGain: grandFondiPensione.grossGain,
          taxDue: grandFondiPensione.estimatedTax,
          taxRate: 0.20,
          taxRateFormatted: '20%'
        },
        totalTaxDue: grandTotalEstimatedTax,
        netGain: grandTotalNetGain
      }
    },
    manualAssetsSummary: allManualHoldingsSummary,
    portfolios: enrichedPortfolios
  });
});

/**
 * GET /api/reports/closed-positions
 * Retrieves all closed operations and realized gains across years:
 * - Query filters: portfolioId (optional, 'all' or id), year (optional, 'all' or specific year)
 * - Operations with sell date, quantity, buy price (PMC), sell price, total cost, net proceeds, realized PnL (€ and %)
 * - Grouped by calendar year with annual subtotals, win rate, and overall totals.
 */
router.get('/closed-positions', (req, res) => {
  const { portfolioId, year } = req.query;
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

  if (portfolioId && portfolioId !== 'all') {
    const pId = parseInt(portfolioId, 10);
    if (!isNaN(pId)) {
      const access = checkPortfolioAccess(pId, userId, userRole);
      if (!access.hasAccess) {
        return res.status(403).json({ success: false, error: 'Accesso negato al portafoglio specificato.' });
      }
      portfolios = portfolios.filter(p => p.id === pId);
    }
  }

  const assetsMap = getAssetsMap();
  const allOperations = [];

  for (const p of portfolios) {
    const full = recalculatePortfolio(p.id, assetsMap);
    if (!full || !full.metrics || !Array.isArray(full.metrics.closedPositions)) continue;

    // Fetch active unexpired losses for this portfolio to allow category-based compensation
    const todayStr = getTradingDateStr();
    const pLosses = db.prepare(`
      SELECT * FROM portfolio_losses
      WHERE portfolioId = ?
        AND (expiryDate IS NULL OR expiryDate >= ?)
      ORDER BY expiryDate ASC, year ASC
    `).all(p.id, todayStr);

    const portfolioOps = [];
    for (const cp of full.metrics.closedPositions) {
      const opDate = cp.date || '';
      const opYear = opDate ? parseInt(opDate.slice(0, 4), 10) : null;

      // Filter by year if requested
      if (year && year !== 'all' && !isNaN(parseInt(year, 10))) {
        if (opYear !== parseInt(year, 10)) continue;
      }

      portfolioOps.push({
        ...cp,
        portfolioId: p.id,
        portfolioName: p.name,
        currency: p.currency || 'EUR',
        year: opYear
      });
    }

    // Process taxes & compensation strictly within this portfolio and same asset category
    const processed = processPortfolioClosedPositionsTaxes(portfolioOps, pLosses);
    allOperations.push(...processed);
  }

  // Sort operations by date DESC (most recent first), then id DESC
  allOperations.sort((a, b) => {
    const dDiff = new Date(b.date).getTime() - new Date(a.date).getTime();
    if (dDiff !== 0) return dDiff;
    return (b.id || 0) - (a.id || 0);
  });

  // Collect distinct available years
  const distinctYears = Array.from(new Set(allOperations.map(o => o.year).filter(Boolean))).sort((a, b) => b - a);

  // Group operations by year
  const yearGroups = {};
  for (const y of distinctYears) {
    yearGroups[y] = {
      year: y,
      totalRealizedGain: 0.0,
      totalProfits: 0.0,
      totalLosses: 0.0,
      totalTaxDue: 0.0,
      totalNetRealizedGain: 0.0,
      totalCompensatedLosses: 0.0,
      totalCostBasis: 0.0,
      totalProceeds: 0.0,
      tradeCount: 0,
      winCount: 0,
      lossCount: 0,
      equityTaxable: 0.0,
      equityTaxDue: 0.0,
      bondTaxable: 0.0,
      bondTaxDue: 0.0,
      operations: []
    };
  }

  let grandRealizedGain = 0.0;
  let grandProfits = 0.0;
  let grandLosses = 0.0;
  let grandCostBasis = 0.0;
  let grandProceeds = 0.0;
  let grandTaxDue = 0.0;
  let grandNetRealizedGain = 0.0;
  let grandCompensatedLosses = 0.0;
  let grandEquityTaxable = 0.0;
  let grandEquityTaxDue = 0.0;
  let grandBondTaxable = 0.0;
  let grandBondTaxDue = 0.0;
  let grandWinCount = 0;
  let grandLossCount = 0;

  for (const op of allOperations) {
    const y = op.year;
    const pnl = Number(op.realizedPnl) || 0.0;
    const cost = Number(op.costBasis) || 0.0;
    const proc = Number(op.proceeds) || 0.0;
    const taxDue = Number(op.taxDue) || 0.0;
    const netGain = Number(op.netRealizedGain !== undefined ? op.netRealizedGain : (pnl - taxDue)) || 0.0;
    const compLoss = Number(op.compensatedLoss) || 0.0;
    const isBond = op.taxCategory === 'BOND';

    grandRealizedGain += pnl;
    grandCostBasis += cost;
    grandProceeds += proc;
    grandTaxDue += taxDue;
    grandNetRealizedGain += netGain;
    grandCompensatedLosses += compLoss;

    if (isBond) {
      grandBondTaxable += Number(op.taxableGain) || 0.0;
      grandBondTaxDue += taxDue;
    } else {
      grandEquityTaxable += Number(op.taxableGain) || 0.0;
      grandEquityTaxDue += taxDue;
    }

    if (pnl >= 0) {
      grandProfits += pnl;
      grandWinCount++;
    } else {
      grandLosses += pnl;
      grandLossCount++;
    }

    if (yearGroups[y]) {
      const yg = yearGroups[y];
      yg.totalRealizedGain += pnl;
      yg.totalCostBasis += cost;
      yg.totalProceeds += proc;
      yg.totalTaxDue += taxDue;
      yg.totalNetRealizedGain += netGain;
      yg.totalCompensatedLosses += compLoss;
      yg.tradeCount++;
      if (isBond) {
        yg.bondTaxable += Number(op.taxableGain) || 0.0;
        yg.bondTaxDue += taxDue;
      } else {
        yg.equityTaxable += Number(op.taxableGain) || 0.0;
        yg.equityTaxDue += taxDue;
      }
      if (pnl >= 0) {
        yg.totalProfits += pnl;
        yg.winCount++;
      } else {
        yg.totalLosses += pnl;
        yg.lossCount++;
      }
      yg.operations.push(op);
    }
  }

  // Finalize year statistics
  const byYear = distinctYears.map(y => {
    const yg = yearGroups[y];
    const gainPct = yg.totalCostBasis > 0 ? (yg.totalRealizedGain / yg.totalCostBasis) * 100.0 : 0.0;
    const winRate = yg.tradeCount > 0 ? (yg.winCount / yg.tradeCount) * 100.0 : 0.0;
    return {
      ...yg,
      gainPercent: gainPct,
      winRate: winRate,
      taxation: {
        equity: {
          taxableGain: yg.equityTaxable,
          taxDue: yg.equityTaxDue,
          taxRate: 0.26,
          taxRateFormatted: '26%'
        },
        bond: {
          taxableGain: yg.bondTaxable,
          taxDue: yg.bondTaxDue,
          taxRate: 0.125,
          taxRateFormatted: '12,5%'
        },
        totalTaxDue: yg.totalTaxDue,
        netGain: yg.totalNetRealizedGain
      }
    };
  });

  const grandGainPercent = grandCostBasis > 0 ? (grandRealizedGain / grandCostBasis) * 100.0 : 0.0;
  const grandWinRate = allOperations.length > 0 ? (grandWinCount / allOperations.length) * 100.0 : 0.0;

  const today = new Date();
  const formattedDate = today.toLocaleDateString('it-IT', {
    day: '2-digit',
    month: 'long',
    year: 'numeric'
  });
  const formattedTime = today.toLocaleTimeString('it-IT', {
    hour: '2-digit',
    minute: '2-digit'
  });

  return res.json({
    success: true,
    generatedAt: today.toISOString(),
    formattedDateTime: `${formattedDate} alle ${formattedTime}`,
    totals: {
      totalRealizedGain: grandRealizedGain,
      totalProfits: grandProfits,
      totalLosses: grandLosses,
      totalCostBasis: grandCostBasis,
      totalProceeds: grandProceeds,
      totalTaxDue: grandTaxDue,
      totalNetRealizedGain: grandNetRealizedGain,
      totalCompensatedLosses: grandCompensatedLosses,
      gainPercent: grandGainPercent,
      operationCount: allOperations.length,
      winCount: grandWinCount,
      lossCount: grandLossCount,
      winRate: grandWinRate,
      taxation: {
        equity: {
          taxableGain: grandEquityTaxable,
          taxDue: grandEquityTaxDue,
          taxRate: 0.26,
          taxRateFormatted: '26%'
        },
        bond: {
          taxableGain: grandBondTaxable,
          taxDue: grandBondTaxDue,
          taxRate: 0.125,
          taxRateFormatted: '12,5%'
        },
        totalTaxDue: grandTaxDue,
        netGain: grandNetRealizedGain
      }
    },
    years: distinctYears,
    byYear,
    operations: allOperations
  });
});

router.detectPortfolioManualCategory = detectPortfolioManualCategory;
router.summarizeManualCategory = summarizeManualCategory;

module.exports = router;

