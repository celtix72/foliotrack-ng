/**
 * Shared Portfolio Aggregation Service for FolioTrack
 * Centralizes ACL portfolio fetching, FX conversion to base currency,
 * and multi-portfolio holding/allocation aggregation.
 */

const { db } = require('../db');
const { recalculatePortfolio, getAssetsMap } = require('../routes/portfolios');
const { getCurrencyRate } = require('../utils/finance');
const { isLiquidityAssetType } = require('../utils/constants');

/**
 * Loads currency_rates table into a lookup map.
 * @returns {object}
 */
function getCurrencyRatesMap() {
  const map = {};
  try {
    const rows = db.prepare('SELECT pair, rate FROM currency_rates').all();
    for (const r of rows) {
      map[r.pair] = r.rate;
    }
  } catch {}
  return map;
}

/**
 * Lists portfolios accessible to the given user.
 *
 * @param {number} userId
 * @param {string} userRole
 * @returns {Array<object>}
 */
function getAccessiblePortfolios(userId, userRole) {
  if (userRole === 'admin') {
    return db.prepare('SELECT * FROM portfolios ORDER BY id ASC').all();
  }
  return db.prepare(`
    SELECT p.* FROM portfolios p
    JOIN portfolio_users pu ON p.id = pu.portfolio_id
    WHERE pu.user_id = ?
    ORDER BY p.id ASC
  `).all(userId);
}

/**
 * Aggregates holdings, cash, metrics, and allocations across accessible portfolios
 * (optionally filtering by explicit portfolioIds or include_in_totals) and converts values to `baseCurrency`.
 *
 * @param {number} userId
 * @param {string} userRole
 * @param {object} [options]
 * @param {boolean} [options.includeExcluded=false] Include portfolios with include_in_totals = 0
 * @param {string} [options.baseCurrency='EUR'] Target base currency for aggregation
 * @param {Array<number>|null} [options.portfolioIds=null] Optional explicit list of portfolio IDs to aggregate
 * @returns {object}
 */
function getAggregatedPortfolioData(userId, userRole, options = {}) {
  const { includeExcluded = false, baseCurrency = 'EUR', portfolioIds = null } = options;
  const targetCurr = String(baseCurrency || 'EUR').toUpperCase();
  const explicitIdSet = Array.isArray(portfolioIds) && portfolioIds.length > 0
    ? new Set(portfolioIds.map(id => parseInt(id, 10)).filter(n => !isNaN(n)))
    : null;

  const portfolios = getAccessiblePortfolios(userId, userRole);
  const assetsMap = getAssetsMap();
  const currencyRatesMap = getCurrencyRatesMap();

  let grandTotalValue = 0.0;
  let grandTotalCash = 0.0;
  let grandTotalDeposits = 0.0;
  let grandInvestedCapital = 0.0;
  let grandRealizedPnl = 0.0;
  let grandUnrealizedPnl = 0.0;
  let grandTotalDividends = 0.0;
  let grandDayPnl = 0.0;

  const allHoldingsMap = new Map();
  const aggregatedAssetClass = {};
  const aggregatedSector = {};
  const aggregatedRegion = {};
  const includedPortfolios = [];

  for (const p of portfolios) {
    if (explicitIdSet) {
      if (!explicitIdSet.has(p.id)) continue;
    } else {
      const isIncluded = (p.include_in_totals === 1 || p.include_in_totals === null || p.include_in_totals === undefined);
      if (!includeExcluded && !isIncluded) continue;
    }

    const full = recalculatePortfolio(p.id, assetsMap);
    if (!full || !full.metrics) continue;
    includedPortfolios.push({ id: p.id, name: p.name });

    const pCurr = String(full.currency || 'EUR').toUpperCase();
    const fxToBase = getCurrencyRate(pCurr, targetCurr, currencyRatesMap);

    grandTotalValue += (Number(full.metrics.totalValue) || 0) * fxToBase;
    grandTotalCash += (Number(full.metrics.currentCash) || 0) * fxToBase;
    grandInvestedCapital += (Number(full.metrics.investedCapital) || 0) * fxToBase;
    grandRealizedPnl += (Number(full.metrics.realizedPnl) || 0) * fxToBase;
    grandUnrealizedPnl += (Number(full.metrics.unrealizedPnl) || 0) * fxToBase;
    grandTotalDividends += (Number(full.metrics.totalDividends) || 0) * fxToBase;
    grandDayPnl += (Number(full.metrics.dayPnl) || 0) * fxToBase;

    for (const h of (full.metrics.holdings || [])) {
      const tickKey = String(h.ticker || '').toUpperCase().trim();
      const isDeposit = isLiquidityAssetType(h.type, tickKey, h.name);
      const assetClass = isDeposit ? 'LIQUIDITA' : (h.type || 'Altro');

      const mv = (Number(h.marketValue ?? h.currentValue) || 0) * fxToBase;
      const bv = (Number(h.bookValue ?? ((h.pmc || h.costBasis || h.averagePrice || 0) * (h.quantity || 0))) || 0) * fxToBase;
      const uPnl = (Number(h.unrealizedPnl ?? h.unrealizedPnL) || 0) * fxToBase;
      const dPnl = (Number(h.dayPnlEur) || 0) * fxToBase;
      const qty = Number(h.quantity) || 0;

      if (!allHoldingsMap.has(tickKey)) {
        allHoldingsMap.set(tickKey, {
          ticker: tickKey,
          name: h.name || tickKey,
          type: assetClass,
          currency: h.currency || pCurr,
          exchange: h.exchange || '',
          previousClose: h.previousClose ?? null,
          currentPriceNative: h.currentPriceNative ?? h.rawPrice ?? h.currentPrice,
          rawPrice: h.rawPrice ?? h.currentPriceNative ?? h.currentPrice,
          macroCategory: isDeposit ? 'Liquidità' : (h.macroCategory || 'Altro'),
          isLiquidity: isDeposit,
          sector: isDeposit ? 'Liquidità' : (h.sector || 'Unclassified'),
          region: isDeposit ? 'Italia / Eurozona' : (h.region || 'Global'),
          country: h.country || '',
          quantity: 0,
          currentPrice: (Number(h.currentPrice) || 0) * fxToBase,
          currentValue: 0,
          marketValue: 0,
          bookValue: 0,
          investedValue: 0,
          unrealizedPnl: 0,
          unrealizedPnL: 0,
          dayPnlEur: 0,
          changePercent: h.changePercent || 0
        });
      }

      const item = allHoldingsMap.get(tickKey);
      item.quantity += qty;
      item.currentValue += mv;
      item.marketValue += mv;
      item.bookValue += bv;
      item.investedValue += bv;
      item.unrealizedPnl += uPnl;
      item.unrealizedPnL += uPnl;
      item.dayPnlEur += dPnl;

      if (isDeposit) {
        grandTotalDeposits += mv;
      }
    }

    if (full.metrics.allocations) {
      const rawClass = full.metrics.allocations.byAssetClass || full.metrics.allocations.byClass || {};
      for (const [cls, data] of Object.entries(rawClass)) {
        const mappedCls = (cls === 'DEPOSITO_VINCOLATO' || cls === 'CONTO_DEPOSITO' || cls === 'LIQUIDITA') ? 'CASH' : cls;
        if (!aggregatedAssetClass[mappedCls]) aggregatedAssetClass[mappedCls] = { value: 0.0, weight: 0.0, percentage: 0.0 };
        aggregatedAssetClass[mappedCls].value += (Number(data.value) || 0) * fxToBase;
      }
      if (full.metrics.allocations.bySector) {
        for (const [sec, data] of Object.entries(full.metrics.allocations.bySector)) {
          if (!aggregatedSector[sec]) aggregatedSector[sec] = { value: 0.0, weight: 0.0, percentage: 0.0 };
          aggregatedSector[sec].value += (Number(data.value) || 0) * fxToBase;
        }
      }
      if (full.metrics.allocations.byRegion) {
        for (const [reg, data] of Object.entries(full.metrics.allocations.byRegion)) {
          if (!aggregatedRegion[reg]) aggregatedRegion[reg] = { value: 0.0, weight: 0.0, percentage: 0.0 };
          aggregatedRegion[reg].value += (Number(data.value) || 0) * fxToBase;
        }
      }
    }
  }

  const holdings = Array.from(allHoldingsMap.values()).map(h => {
    const weight = grandTotalValue > 0 ? (h.marketValue / grandTotalValue) * 100.0 : 0.0;
    const pmc = h.quantity > 0 ? h.bookValue / h.quantity : 0.0;
    const unrealizedPnlPercent = h.bookValue > 0 ? (h.unrealizedPnl / h.bookValue) * 100.0 : 0.0;
    return {
      ...h,
      pmc,
      costBasis: pmc,
      averagePrice: pmc,
      weight,
      unrealizedPnlPercent,
      unrealizedPnLPercent: unrealizedPnlPercent
    };
  }).sort((a, b) => b.marketValue - a.marketValue);

  for (const allocMap of [aggregatedAssetClass, aggregatedSector, aggregatedRegion]) {
    for (const key of Object.keys(allocMap)) {
      const pct = grandTotalValue > 0 ? (allocMap[key].value / grandTotalValue) * 100.0 : 0.0;
      allocMap[key].weight = pct;
      allocMap[key].percentage = pct;
    }
  }

  return {
    id: explicitIdSet && includedPortfolios.length === 1 ? includedPortfolios[0].id : 'all',
    name: explicitIdSet
      ? (includedPortfolios.length === 0
          ? 'Nessun portafoglio'
          : (includedPortfolios.length <= 3
              ? includedPortfolios.map(p => p.name).join(' + ')
              : `${includedPortfolios.length} Portafogli Selezionati`))
      : 'Tutti i Portafogli (Globale Aggregato)',
    includedPortfolios,
    currency: targetCurr,
    isAggregated: true,
    totalValue: grandTotalValue,
    currentCash: grandTotalCash,
    totalDeposits: grandTotalDeposits,
    totalLiquidity: grandTotalCash + grandTotalDeposits,
    investedCapital: grandInvestedCapital,
    realizedPnl: grandRealizedPnl,
    unrealizedPnl: grandUnrealizedPnl,
    totalDividends: grandTotalDividends,
    metrics: {
      totalValue: grandTotalValue,
      currentCash: grandTotalCash,
      totalDeposits: grandTotalDeposits,
      totalLiquidity: grandTotalCash + grandTotalDeposits,
      investedCapital: grandInvestedCapital,
      realizedPnl: grandRealizedPnl,
      unrealizedPnl: grandUnrealizedPnl,
      totalDividends: grandTotalDividends,
      dayPnl: grandDayPnl,
      holdings,
      allocations: {
        byAssetClass: aggregatedAssetClass,
        byClass: aggregatedAssetClass,
        bySector: aggregatedSector,
        byRegion: aggregatedRegion
      }
    }
  };
}

module.exports = {
  getCurrencyRatesMap,
  getAccessiblePortfolios,
  getAggregatedPortfolioData
};
