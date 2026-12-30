const {
  GICS_SECTORS,
  normalizeAssetType,
  isManualAssetType,
  isLiquidityAssetType,
  getMacroAssetClass,
  getDefaultRiskCategory,
  getAssetTypeLabel
} = require('./constants');
const { resolveAssetTaxInfo } = require('./taxEngine');
const { resolveEffectiveEquityCategory } = require('./equityStyle');

/**
 * Calculates Extended Internal Rate of Return (XIRR) using the Newton-Raphson method
 * with bisection fallback for irregular cash flow series.
 *
 * Cash flows conventions:
 * - Negative amounts are cash invested (outflows from investor into portfolio)
 * - Positive amounts are cash returned or current terminal portfolio valuation (inflows to investor)
 *
 * @param {Array<{ date: string|Date, amount: number }>} cashFlows
 * @param {number} [guess=0.1] - Initial guess (10% annual return)
 * @returns {number} - Annualized rate of return as a decimal (e.g. 0.125 for 12.5%)
 */
function calculateXIRR(cashFlows, guess = 0.1) {
  if (!Array.isArray(cashFlows) || cashFlows.length < 2) {
    return 0.0;
  }

  // Filter out zero amount flows and parse dates
  const flows = cashFlows
    .map(cf => ({
      date: new Date(cf.date).getTime(),
      amount: Number(cf.amount)
    }))
    .filter(cf => !isNaN(cf.date) && isFinite(cf.amount) && Math.abs(cf.amount) > 1e-6);

  if (flows.length < 2) {
    return 0.0;
  }

  // Ensure there is at least one positive and one negative cash flow
  const hasPositive = flows.some(cf => cf.amount > 0);
  const hasNegative = flows.some(cf => cf.amount < 0);
  if (!hasPositive || !hasNegative) {
    return 0.0;
  }

  // Sort flows chronologically
  flows.sort((a, b) => a.date - b.date);
  const d0 = flows[0].date;

  const MS_PER_DAY = 1000 * 60 * 60 * 24;
  const DAYS_PER_YEAR = 365.0;

  // Precalculate normalized year fraction t_i
  const items = flows.map(cf => ({
    t: (cf.date - d0) / (MS_PER_DAY * DAYS_PER_YEAR),
    amount: cf.amount
  }));

  // Net Present Value function: f(r) = sum( C_i / (1 + r)^t_i )
  const npv = (r) => {
    if (r <= -1.0) return Infinity;
    let sum = 0.0;
    for (const item of items) {
      sum += item.amount / Math.pow(1.0 + r, item.t);
    }
    return sum;
  };

  // Derivative: f'(r) = - sum( t_i * C_i / (1 + r)^(t_i + 1) )
  const npvDerivative = (r) => {
    if (r <= -1.0) return Infinity;
    let sum = 0.0;
    for (const item of items) {
      sum -= (item.t * item.amount) / Math.pow(1.0 + r, item.t + 1.0);
    }
    return sum;
  };

  // Newton-Raphson iteration
  let r = guess;
  const maxIterations = 100;
  const tolerance = 1e-6;

  for (let i = 0; i < maxIterations; i++) {
    const fValue = npv(r);
    if (Math.abs(fValue) < tolerance) {
      return isFinite(r) ? r : 0.0;
    }

    const fPrime = npvDerivative(r);
    if (!isFinite(fPrime) || Math.abs(fPrime) < 1e-9) {
      break; // Derivative too flat, switch to bisection
    }

    const nextR = r - fValue / fPrime;

    // Guard against stepping into invalid zone (r <= -1) or exploding
    if (nextR <= -0.999 || nextR > 100.0 || Math.abs(nextR - r) > 2.0) {
      break; // Diverging, switch to bisection
    }

    if (Math.abs(nextR - r) < tolerance) {
      return isFinite(nextR) ? nextR : 0.0;
    }

    r = nextR;
  }

  // Fallback: Bisection Method between -0.99 and 10.0 (i.e. -99% to +1000%)
  let low = -0.99;
  let high = 10.0;
  let fLow = npv(low);
  let fHigh = npv(high);

  if (fLow * fHigh > 0) {
    // If signs are equal, expand high bound once
    high = 50.0;
    fHigh = npv(high);
    if (fLow * fHigh > 0) {
      return 0.0; // Root not bracketed
    }
  }

  for (let i = 0; i < 100; i++) {
    const mid = (low + high) / 2.0;
    const fMid = npv(mid);

    if (Math.abs(fMid) < tolerance || (high - low) / 2.0 < tolerance) {
      return isFinite(mid) ? mid : 0.0;
    }

    if (fLow * fMid < 0) {
      high = mid;
      fHigh = fMid;
    } else {
      low = mid;
      fLow = fMid;
    }
  }

  const finalRate = (low + high) / 2.0;
  return isFinite(finalRate) ? finalRate : 0.0;
}

/**
 * Calculates Time-Weighted Return (TWR) by chaining period returns.
 * TWR = Product(1 + R_i) - 1
 *
 * @param {Array<{ startVal: number, endVal: number, cashFlow: number }>} subPeriods
 * @returns {number}
 */
function calculateTWR(subPeriods) {
  if (!Array.isArray(subPeriods) || subPeriods.length === 0) {
    return 0.0;
  }

  let compound = 1.0;
  for (const period of subPeriods) {
    const base = period.startVal + (period.cashFlow || 0.0);
    if (base > 0) {
      const r_i = (period.endVal - base) / base;
      compound *= (1.0 + r_i);
    }
  }

  return compound - 1.0;
}

/**
 * Calculates Standard ROI: (Total Portfolio Value / Net Deposits) - 1
 *
 * @param {number} totalValue
 * @param {number} netDeposits
 * @returns {number}
 */
function calculateROI(totalValue, netDeposits) {
  if (!netDeposits || netDeposits <= 0) {
    return 0.0;
  }
  return (totalValue - netDeposits) / netDeposits;
}

/**
 * Returns exchange conversion multiplier from fromCurrency to toCurrency.
 * E.g., from USD to EUR with EUR/USD = 1.085 returns 1 / 1.085 (~0.9216).
 */
function getCurrencyRate(fromCurrency, toCurrency, currencyRatesMap = {}) {
  const from = (fromCurrency || 'EUR').toUpperCase();
  const to = (toCurrency || 'EUR').toUpperCase();
  if (from === to) return 1.0;

  const directPair = `${from}/${to}`;
  if (currencyRatesMap && currencyRatesMap[directPair] && Number(currencyRatesMap[directPair]) > 0) {
    return Number(currencyRatesMap[directPair]);
  }

  const inversePair = `${to}/${from}`;
  if (currencyRatesMap && currencyRatesMap[inversePair] && Number(currencyRatesMap[inversePair]) > 0) {
    return 1.0 / Number(currencyRatesMap[inversePair]);
  }

  if (from === 'USD' && to === 'EUR') return 1.0 / 1.085;
  if (from === 'EUR' && to === 'USD') return 1.085;
  if (from === 'GBP' && to === 'EUR') return 1.1695;
  if (from === 'CHF' && to === 'EUR') return 1.0638;

  return 1.0;
}

/**
 * Resolves transaction commission in asset native currency.
 * When transactions record commission in portfolio currency (e.g. EUR fee on a USD trade),
 * converts it to native currency using fxRate.
 */
function resolveNativeCommission(type, qty, price, commission, tax, fxRate, specifiedAmount) {
  if (!commission || commission <= 0 || specifiedAmount <= 0 || !fxRate || fxRate <= 0 || fxRate === 1.0) {
    return commission;
  }
  const sign = type === 'BUY' ? 1 : -1;
  const expectedWithNativeComm = ((qty * price + sign * commission) / fxRate) + sign * tax;
  const expectedWithPortComm = ((qty * price) / fxRate) + sign * (commission + tax);
  if (Math.abs(specifiedAmount - expectedWithPortComm) + 0.02 < Math.abs(specifiedAmount - expectedWithNativeComm)) {
    return commission * fxRate;
  }
  return commission;
}

/**
 * Core Financial Ledger Engine.
 * Processes transactions chronologically using either WAC (Prezzo Medio Ponderato) or FIFO,
 * builds holdings breakdown, calculates cash, realized P&L, unrealized P&L, allocations, ROI, and XIRR.
 *
 * @param {Array<object>} transactions - Array of transaction rows
 * @param {Record<string, object>} assetsMap - Map of ticker -> asset DB record
 * @param {number} [initialCash=0.0] - Starting cash for the portfolio
 * @param {'WAC'|'FIFO'} [costBasisMethod='WAC'] - Cost basis method
 * @param {string} [portfolioCurrency='EUR'] - Base currency of portfolio
 * @param {Record<string, number>} [currencyRatesMap={}] - FX pair conversion rates
 * @returns {object} Full financial snapshot of portfolio
 */
function calculateHoldingsAndMetrics(transactions = [], assetsMap = {}, initialCash = 0.0, costBasisMethod = 'WAC', portfolioCurrency = 'EUR', currencyRatesMap = {}) {
  let currentCash = Number(initialCash) || 0.0;
  let netDeposits = Number(initialCash) || 0.0;
  let totalDividends = 0.0;
  let realizedPnl = 0.0;
  let totalTaxes = 0.0;
  let totalFees = 0.0;

  // Track realized closed/partial positions from SELL operations
  const realizedPositions = [];
  let pendingSwitchCostEur = 0.0;
  let pendingSwitchCostNative = 0.0;

  // Map to track active positions by assetTicker:
  // For WAC: { quantity, totalCost, pmc }
  // For FIFO: { quantity, lots: [{ quantity, costPerUnit }] }
  const positions = {};

  // Track external cash flows for XIRR:
  // Negative = cash invested into portfolio; Positive = withdrawals out
  const xirrCashFlows = [];

  // Sort transactions chronologically
  const sortedTx = [...transactions].sort((a, b) => {
    const dDiff = new Date(a.date).getTime() - new Date(b.date).getTime();
    if (dDiff !== 0) return dDiff;
    return (a.id || 0) - (b.id || 0);
  });

  if (initialCash > 0) {
    // Starting cash acts as initial deposit at earliest sorted transaction date or now
    const earliestDate = sortedTx.length > 0 && sortedTx[0].date ? sortedTx[0].date : new Date().toISOString().split('T')[0];
    xirrCashFlows.push({ date: earliestDate, amount: -initialCash });
  }

  for (const tx of sortedTx) {
    const type = (tx.type || '').toUpperCase();
    const notesStr = String(tx.notes || '');
    const ticker = tx.assetTicker ? tx.assetTicker.toUpperCase().trim() : null;
    const qty = Number(tx.quantity) || 0.0;
    const price = Number(tx.price) || 0.0;
    const commission = Number(tx.commission) || 0.0;
    const tax = Number(tx.tax) || 0.0;
    const fxRate = Number(tx.exchangeRate) || 1.0;
    const specifiedAmount = Number(tx.amount) || 0.0;

    switch (type) {
      case 'DEPOSIT': {
        const amount = specifiedAmount > 0 ? specifiedAmount : (qty > 0 && price > 0 ? qty * price : 0.0);
        currentCash += amount;
        netDeposits += amount;
        xirrCashFlows.push({ date: tx.date, amount: -amount });
        break;
      }

      case 'WITHDRAWAL': {
        const amount = specifiedAmount > 0 ? specifiedAmount : (qty > 0 && price > 0 ? qty * price : 0.0);
        currentCash -= amount;
        netDeposits -= amount;
        xirrCashFlows.push({ date: tx.date, amount: amount });
        break;
      }

      case 'TRANSFER': {
        // Positive amount means incoming transfer, negative outgoing
        const amount = specifiedAmount;
        currentCash += amount;
        netDeposits += amount;
        if (amount > 0) {
          xirrCashFlows.push({ date: tx.date, amount: -amount });
        } else if (amount < 0) {
          xirrCashFlows.push({ date: tx.date, amount: Math.abs(amount) });
        }
        break;
      }

      case 'BUY': {
        if (!ticker || qty <= 0) break;
        const isSwitchIn = notesStr.includes('[FP_SWITCH_IN]');
        const isRebateUnits = notesStr.includes('[FP_REBATE_UNITS]');
        const assetCurr = (assetsMap[ticker]?.currency || portfolioCurrency || 'EUR').toUpperCase();
        const isSameCurrency = assetCurr === (portfolioCurrency || 'EUR').toUpperCase();

        if (!positions[ticker]) {
          positions[ticker] = {
            quantity: 0.0,
            pmc: 0.0,
            totalCost: 0.0,
            pmcNative: 0.0,
            totalCostNative: 0.0,
            realizedPnl: 0.0,
            realizedPnlNative: 0.0,
            dividends: 0.0,
            dividendsNative: 0.0,
            lots: []
          };
        }

        const pos = positions[ticker];
        if (isRebateUnits) {
          // Distribuzione avanzo in quote: bonus units increase quantity without cash outlay, dividend, or extra cost basis
          const rebateAmt = specifiedAmount > 0 ? specifiedAmount : Number((qty * price).toFixed(2));
          if (rebateAmt > 0) totalFees -= rebateAmt;
          const txDateStr = String(tx.date || '').substring(0, 10);
          pos.lots.push({
            date: txDateStr,
            quantity: qty,
            priceNative: price,
            costPerUnitNative: 0.0,
            costPerUnit: 0.0
          });
          pos.quantity += qty;
          pos.pmc = pos.quantity > 0 ? pos.totalCost / pos.quantity : 0.0;
          pos.pmcNative = pos.quantity > 0 ? pos.totalCostNative / pos.quantity : 0.0;
          break;
        }

        let totalCostEur;
        let totalCostNative;
        if (isSwitchIn) {
          totalCostEur = pendingSwitchCostEur > 0
            ? pendingSwitchCostEur
            : (specifiedAmount > 0 ? specifiedAmount : (qty * price));
          totalCostNative = pendingSwitchCostNative > 0 ? pendingSwitchCostNative : totalCostEur;
          pendingSwitchCostEur = 0.0;
          pendingSwitchCostNative = 0.0;
        } else {
          totalCostEur = specifiedAmount > 0
            ? specifiedAmount
            : (fxRate !== 1.0 && fxRate > 0 ? ((qty * price + commission) / fxRate + tax) : ((qty * price) + commission + tax));
          currentCash -= totalCostEur;
          if (isSameCurrency) {
            totalCostNative = totalCostEur;
          } else {
            const commNative = resolveNativeCommission('BUY', qty, price, commission, tax, fxRate, specifiedAmount);
            totalCostNative = (qty * price + commNative);
          }
        }
        const newTotalCostNative = (pos.quantity * pos.pmcNative) + totalCostNative;

        const txDateStr = String(tx.date || '').substring(0, 10);
        pos.lots.push({
          date: txDateStr,
          quantity: qty,
          priceNative: price,
          costPerUnitNative: totalCostNative / qty,
          costPerUnit: totalCostEur / qty
        });

        if (costBasisMethod === 'FIFO') {
          pos.quantity += qty;
          pos.totalCost += totalCostEur;
          pos.pmc = pos.quantity > 0 ? pos.totalCost / pos.quantity : 0.0;
          pos.pmcNative = pos.quantity > 0 ? newTotalCostNative / pos.quantity : 0.0;
          pos.totalCostNative = pos.quantity * pos.pmcNative;
        } else {
          // Standard WAC (Prezzo Medio di Carico progressivo comprensivo di oneri accessori)
          const newTotalCost = (pos.quantity * pos.pmc) + totalCostEur;
          pos.quantity += qty;
          pos.pmc = pos.quantity > 0 ? newTotalCost / pos.quantity : 0.0;
          pos.totalCost = pos.quantity * pos.pmc;
          pos.pmcNative = pos.quantity > 0 ? newTotalCostNative / pos.quantity : 0.0;
          pos.totalCostNative = pos.quantity * pos.pmcNative;
        }
        break;
      }

      case 'SELL': {
        if (!ticker || qty <= 0) break;
        const isSwitchOut = notesStr.includes('[FP_SWITCH_OUT]');
        const isFeeUnits = notesStr.includes('[FP_FEE_UNITS]');
        const isStorno = notesStr.includes('[FP_STORNO]');
        const isAnticipazione = notesStr.includes('[FP_ANTICIPAZIONE]');
        const netProceedsEur = specifiedAmount > 0
          ? specifiedAmount
          : (fxRate !== 1.0 && fxRate > 0 ? ((qty * price - commission) / fxRate - tax) : ((qty * price) - commission - tax));
        if (!isSwitchOut) {
          currentCash += netProceedsEur;
        }

        if (!positions[ticker]) {
          positions[ticker] = {
            quantity: 0.0,
            pmc: 0.0,
            totalCost: 0.0,
            pmcNative: 0.0,
            totalCostNative: 0.0,
            realizedPnl: 0.0,
            realizedPnlNative: 0.0,
            dividends: 0.0,
            dividendsNative: 0.0,
            lots: []
          };
        }

        const pos = positions[ticker];

        if (isFeeUnits || isStorno) {
          // Pension unit fee deduction or employer reversal: adjust units (and cost for storno) without realized trading gain/loss
          const oldQty = pos.quantity;
          pos.quantity = Math.max(0.0, pos.quantity - qty);
          if (isStorno) {
            pos.totalCost = Math.max(0.0, pos.totalCost - netProceedsEur);
            pos.totalCostNative = Math.max(0.0, pos.totalCostNative - netProceedsEur);
          }
          if (pos.quantity <= 1e-9) {
            pos.quantity = 0.0;
            pos.pmc = 0.0;
            pos.totalCost = 0.0;
            pos.pmcNative = 0.0;
            pos.totalCostNative = 0.0;
            pos.lots = [];
          } else {
            pos.pmc = pos.totalCost / pos.quantity;
            pos.pmcNative = pos.totalCostNative / pos.quantity;
            if (pos.lots && oldQty > 0) {
              const qtyScale = pos.quantity / oldQty;
              const costScale = isStorno && pos.totalCost > 0 ? qtyScale : (1 / qtyScale);
              for (const lot of pos.lots) {
                lot.quantity *= qtyScale;
                if (!isStorno) {
                  lot.costPerUnit *= costScale;
                  lot.costPerUnitNative *= costScale;
                }
              }
              pos.lots = pos.lots.filter(l => l.quantity > 1e-9);
            }
          }
          break;
        }

        let costBasisOfSold = 0.0;
        let costBasisSoldNative = 0.0;
        const pmcAtSell = pos.pmc;
        const pmcNativeAtSell = pos.pmcNative;

        if (costBasisMethod === 'FIFO') {
          let remainingToSell = qty;
          while (remainingToSell > 0 && pos.lots.length > 0) {
            const lot = pos.lots[0];
            const take = Math.min(remainingToSell, lot.quantity);
            costBasisOfSold += take * lot.costPerUnit;
            costBasisSoldNative += take * (lot.costPerUnitNative !== undefined ? lot.costPerUnitNative : lot.priceNative || 0);
            lot.quantity -= take;
            remainingToSell -= take;

            if (lot.quantity <= 1e-9) {
              pos.lots.shift(); // lot completely consumed
            }
          }

          pos.quantity = Math.max(0.0, pos.quantity - qty);
          if (pos.quantity <= 1e-9) {
            pos.quantity = 0.0;
            pos.totalCost = 0.0;
            pos.pmc = 0.0;
            pos.totalCostNative = 0.0;
            pos.pmcNative = 0.0;
            pos.lots = [];
          } else {
            pos.totalCost = pos.lots.reduce((acc, l) => acc + (l.quantity * l.costPerUnit), 0.0);
            pos.pmc = pos.totalCost / pos.quantity;
            pos.totalCostNative = pos.lots.reduce((acc, l) => acc + (l.quantity * (l.costPerUnitNative !== undefined ? l.costPerUnitNative : l.priceNative || 0)), 0.0);
            pos.pmcNative = pos.totalCostNative / pos.quantity;
          }
        } else {
          // Standard WAC
          costBasisOfSold = qty * pos.pmc;
          costBasisSoldNative = qty * pmcNativeAtSell;
          const oldQty = pos.quantity;
          pos.quantity = Math.max(0.0, pos.quantity - qty);
          if (pos.quantity <= 1e-9) {
            pos.quantity = 0.0;
            pos.pmc = 0.0;
            pos.totalCost = 0.0;
            pos.pmcNative = 0.0;
            pos.totalCostNative = 0.0;
            pos.lots = [];
          } else {
            pos.totalCost = pos.quantity * pos.pmc;
            pos.totalCostNative = pos.quantity * pos.pmcNative;
            if (pos.lots && oldQty > 0) {
              const factor = pos.quantity / oldQty;
              for (const lot of pos.lots) {
                lot.quantity *= factor;
              }
              pos.lots = pos.lots.filter(l => l.quantity > 1e-9);
            }
          }
        }

        if (isSwitchOut) {
          // Compartment switch: tax-free internal rollover of historical cost basis, zero realized P&L
          pendingSwitchCostEur += costBasisOfSold;
          pendingSwitchCostNative += costBasisSoldNative;
          break;
        }

        const pnl = netProceedsEur - costBasisOfSold;
        const assetCurrSell = (assetsMap[ticker]?.currency || portfolioCurrency || 'EUR').toUpperCase();
        let netProceedsNative;
        if (assetCurrSell === (portfolioCurrency || 'EUR').toUpperCase()) {
          netProceedsNative = netProceedsEur;
        } else {
          const commNativeSell = resolveNativeCommission('SELL', qty, price, commission, tax, fxRate, specifiedAmount);
          netProceedsNative = (qty * price - commNativeSell);
        }
        pos.realizedPnl = (pos.realizedPnl || 0.0) + pnl;
        pos.realizedPnlNative = (pos.realizedPnlNative || 0.0) + (netProceedsNative - costBasisSoldNative);
        realizedPnl += pnl;

        if (isAnticipazione) {
          // Pension early withdrawal: accounted in totalGain / netDeposits without listing as an equity trade
          break;
        }

        const isTotalClose = pos.quantity <= 1e-9;
        const pnlPct = costBasisOfSold > 0 ? (pnl / costBasisOfSold) * 100.0 : 0.0;
        const effectivePmcSold = qty > 0 ? (costBasisOfSold / qty) : pmcAtSell;
        const assetInfo = assetsMap[ticker] || {
          ticker,
          name: tx.notes || ticker,
          type: normalizeAssetType(null, ticker, tx.notes),
          sector: 'Unclassified',
          region: 'Global',
          currency: portfolioCurrency
        };
        const taxInfo = resolveAssetTaxInfo(assetInfo);

        realizedPositions.push({
          id: tx.id,
          date: tx.date,
          ticker,
          name: assetInfo.name || tx.notes || ticker,
          type: normalizeAssetType(assetInfo.type, ticker, assetInfo.name),
          sector: assetInfo.sector || 'Unclassified',
          region: assetInfo.region || 'Global',
          taxCategory: taxInfo.taxCategory,
          taxCategoryLabel: taxInfo.label,
          taxRate: taxInfo.taxRate,
          taxRatePercent: taxInfo.taxRatePercent,
          taxRateFormatted: taxInfo.taxRateFormatted,
          quantity: qty,
          pmc: effectivePmcSold,
          pmcNative: pmcNativeAtSell,
          sellPrice: price,
          costBasis: costBasisOfSold,
          costBasisNative: costBasisSoldNative,
          proceeds: netProceedsEur,
          proceedsNative: netProceedsNative,
          realizedPnl: pnl,
          realizedPnlNative: (netProceedsNative - costBasisSoldNative),
          realizedPnlPercent: pnlPct,
          isTotal: isTotalClose,
          closeType: isTotalClose ? 'TOTALE' : 'PARZIALE',
          remainingQuantity: pos.quantity,
          commission,
          tax,
          notes: tx.notes || '',
          currency: (tx.currency || assetInfo.currency || portfolioCurrency || 'EUR').toUpperCase()
        });
        break;
      }

      case 'DIVIDEND':
      case 'INTEREST': {
        const divGrossEur = (fxRate !== 1.0 && fxRate > 0) ? ((qty * price) / fxRate) : (qty * price);
        const divCommEur = (fxRate !== 1.0 && fxRate > 0 && commission > 0) ? (commission / fxRate) : commission;
        const netIncome = specifiedAmount > 0
          ? specifiedAmount
          : Math.max(0, (qty > 0 && price > 0 ? divGrossEur : 0.0) - divCommEur - tax);
        currentCash += netIncome;
        totalDividends += netIncome;
        if (ticker && positions[ticker]) {
          positions[ticker].dividends = (positions[ticker].dividends || 0.0) + netIncome;
          const portCurr = (portfolioCurrency || 'EUR').toUpperCase();
          const assetCurrDiv = (assetsMap[ticker]?.currency || portCurr).toUpperCase();
          let netNative = netIncome;
          if (assetCurrDiv !== portCurr) {
            const isPlaceholderQtyPrice = (qty === 1 && (price <= 1.05 || (specifiedAmount > 0 && Math.abs(price - specifiedAmount) < 0.05)));
            const candidateNative = (qty > 0 && price > 0) ? (qty * price - tax) : 0.0;
            if (fxRate > 0 && fxRate !== 1.0) {
              const convertedFromEur = netIncome * fxRate;
              const isPlausibleNative = !isPlaceholderQtyPrice && candidateNative > 0 && Math.abs(candidateNative - convertedFromEur) <= Math.max(2.0, convertedFromEur * 0.35);
              netNative = isPlausibleNative ? candidateNative : convertedFromEur;
            } else {
              // Transactions stored with fxRate=1 have amount in portfolioCurrency (EUR); convert cleanly to asset native currency
              const spotToNative = getCurrencyRate(portCurr, assetCurrDiv, currencyRatesMap);
              netNative = specifiedAmount > 0 ? (netIncome * spotToNative) : (candidateNative > 0 ? candidateNative : netIncome * spotToNative);
            }
          }
          positions[ticker].dividendsNative = (positions[ticker].dividendsNative || 0.0) + netNative;
        }
        break;
      }

      case 'FEE':
      case 'TAX': {
        const feeAmount = specifiedAmount > 0 ? specifiedAmount : commission + tax;
        currentCash -= feeAmount;
        if (type === 'TAX') {
          totalTaxes += feeAmount;
        } else {
          totalFees += feeAmount;
        }
        break;
      }

      case 'SPLIT': {
        if (ticker && positions[ticker] && qty > 0) {
          // In a split, qty is the split ratio (e.g. 2 for 2-for-1 split, or 0.1 for reverse)
          const ratio = qty;
          const pos = positions[ticker];
          pos.quantity *= ratio;
          pos.pmc /= ratio;
          pos.pmcNative /= ratio;
          if (pos.lots) {
            for (const lot of pos.lots) {
              lot.quantity *= ratio;
              if (lot.costPerUnit) lot.costPerUnit /= ratio;
              if (lot.costPerUnitNative) lot.costPerUnitNative /= ratio;
              if (lot.priceNative) lot.priceNative /= ratio;
            }
          }
        }
        break;
      }

      default:
        break;
    }
  }

  // Construct holdings list and compute market values
  const holdings = [];
  let totalAssetValue = 0.0;
  let totalCostBasis = 0.0;

  for (const [ticker, pos] of Object.entries(positions)) {
    if (pos.quantity > 1e-6) {
      const asset = assetsMap[ticker] || {
        ticker,
        name: ticker,
        type: normalizeAssetType(null, ticker),
        currentPrice: pos.pmc, // Fallback to PMC if market price is not yet fetched
        currency: 'EUR',
        sector: 'Unclassified',
        region: 'Global',
        country: '',
        dividendYield: 0.0,
        riskCategory: getDefaultRiskCategory(null, ticker)
      };

      const rawPrice = Number(asset.currentPrice) || pos.pmcNative || pos.pmc;
      const assetCurrency = (asset.currency || portfolioCurrency || 'EUR').toUpperCase();
      const fxRateToPortfolio = getCurrencyRate(assetCurrency, portfolioCurrency, currencyRatesMap);
      const currentPrice = rawPrice * fxRateToPortfolio;
      const marketValue = pos.quantity * currentPrice;
      const bookValue = pos.quantity * pos.pmc;
      const unrealizedPnl = marketValue - bookValue;
      const unrealizedPnlPercent = bookValue > 0 ? (unrealizedPnl / bookValue) * 100.0 : 0.0;

      const currentPriceNative = rawPrice;
      const pmcNative = pos.pmcNative > 0 ? pos.pmcNative : (fxRateToPortfolio > 0 ? (pos.pmc / fxRateToPortfolio) : pos.pmc);
      const bookValueNative = pos.quantity * pmcNative;
      const marketValueNative = pos.quantity * currentPriceNative;
      const unrealizedPnlNative = marketValueNative - bookValueNative;
      const unrealizedPnlPercentNative = bookValueNative > 0 ? (unrealizedPnlNative / bookValueNative) * 100.0 : 0.0;

      // Check if quote is from a prior trading day (not today's session)
      let todayRomeStr = '';
      try {
        todayRomeStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date());
      } catch {
        todayRomeStr = new Date().toISOString().split('T')[0];
      }

      const assetQuoteDate = asset.quoteDate ? String(asset.quoteDate).substring(0, 10) : null;
      // If the asset has a quote date from a prior day, it has not traded yet in today's regular session.
      // At start of trading day, its delta starts strictly at 0 without carrying yesterday's variation.
      const isPriorDay = Boolean(assetQuoteDate && assetQuoteDate < todayRomeStr);

      const rawChangeVal = Number(asset.changeValue) || 0.0;
      const rawChangePct = Number(asset.changePercent !== undefined ? asset.changePercent : (asset.change24h || 0.0)) || 0.0;

      const changeVal = isPriorDay ? 0.0 : rawChangeVal;
      const changePct = isPriorDay ? 0.0 : rawChangePct;
      const previousClose = isPriorDay ? currentPriceNative : (Number(asset.previousClose) || (currentPriceNative - changeVal));

      // Separate lots bought today from shares held prior to today
      const todayLots = (pos.lots || []).filter(l => l.date === todayRomeStr && l.quantity > 1e-9);
      const qtyBoughtToday = Math.min(pos.quantity, todayLots.reduce((acc, l) => acc + l.quantity, 0.0));
      const qtyPrior = Math.max(0.0, pos.quantity - qtyBoughtToday);

      // Baseline price for prior shares is previousClose (or currentPriceNative if isPriorDay)
      const dayGainPriorNative = isPriorDay ? 0.0 : (qtyPrior * (currentPriceNative - previousClose));

      // Baseline price for shares bought today is their actual purchase price (valore di acquisto)
      let costTodayNative = 0.0;
      let dayGainTodayNative = 0.0;
      if (qtyBoughtToday > 0) {
        costTodayNative = todayLots.reduce((acc, l) => {
          const buyPrice = Number(l.priceNative) > 0 ? Number(l.priceNative) : (pos.pmcNative || currentPriceNative);
          return acc + (l.quantity * buyPrice);
        }, 0.0);
        dayGainTodayNative = (qtyBoughtToday * currentPriceNative) - costTodayNative;
      }

      const dayPnlNative = isPriorDay ? 0.0 : (dayGainPriorNative + dayGainTodayNative);
      const dayPnlEur = dayPnlNative * fxRateToPortfolio;

      // Effective holding daily baseline and percentage variation
      const baselinePriorNative = qtyPrior * previousClose;
      const totalHoldingBaselineNative = baselinePriorNative + costTodayNative;
      let holdingDayPct = 0.0;
      let holdingDayChangeVal = 0.0;
      if (isPriorDay) {
        holdingDayPct = 0.0;
        holdingDayChangeVal = 0.0;
      } else if (qtyBoughtToday > 0) {
        holdingDayPct = totalHoldingBaselineNative > 1e-6 ? (dayPnlNative / totalHoldingBaselineNative) * 100.0 : 0.0;
        holdingDayChangeVal = pos.quantity > 0 ? (dayPnlNative / pos.quantity) : changeVal;
      } else {
        holdingDayPct = changePct;
        holdingDayChangeVal = changeVal;
      }

      // Currency effect (Effetto Cambio in EUR):
      // Same-currency assets have zero FX exposure; foreign assets compare EUR PnL vs local PnL at current FX
      const isSamePortfolioCurrency = assetCurrency === (portfolioCurrency || 'EUR').toUpperCase();
      const fxImpact = isSamePortfolioCurrency ? 0.0 : (unrealizedPnl - (unrealizedPnlNative * fxRateToPortfolio));

      const priceReturnPercent = pmcNative > 0 ? ((currentPriceNative - pmcNative) / pmcNative) * 100.0 : 0.0;
      const dividendsNative = pos.dividendsNative || 0.0;
      const totalReturnNative = unrealizedPnlNative + dividendsNative;
      const totalReturnPercentNative = bookValueNative > 0 ? (totalReturnNative / bookValueNative) * 100.0 : 0.0;

      // Pre-Market & Post-Market data
      const preMarketPrice = (asset.preMarketPrice !== undefined && asset.preMarketPrice !== null) ? Number(asset.preMarketPrice) : null;
      const preMarketChange = (asset.preMarketChange !== undefined && asset.preMarketChange !== null) ? Number(asset.preMarketChange) : null;
      const preMarketChangePercent = (asset.preMarketChangePercent !== undefined && asset.preMarketChangePercent !== null) ? Number(asset.preMarketChangePercent) : null;
      const preMarketTime = asset.preMarketTime || null;

      let preMarketPnlNative = 0.0;
      let preMarketPnlEur = 0.0;
      if (preMarketChange !== null && pos.quantity > 0) {
        preMarketPnlNative = preMarketChange * pos.quantity;
        preMarketPnlEur = preMarketPnlNative * fxRateToPortfolio;
      }

      const postMarketPrice = (asset.postMarketPrice !== undefined && asset.postMarketPrice !== null) ? Number(asset.postMarketPrice) : null;
      const postMarketChange = (asset.postMarketChange !== undefined && asset.postMarketChange !== null) ? Number(asset.postMarketChange) : null;
      const postMarketChangePercent = (asset.postMarketChangePercent !== undefined && asset.postMarketChangePercent !== null) ? Number(asset.postMarketChangePercent) : null;
      const postMarketTime = asset.postMarketTime || null;

      const openPrice = isPriorDay ? currentPriceNative : (Number(asset.openPrice) || currentPriceNative);
      const highPrice = isPriorDay ? currentPriceNative : (Number(asset.highPrice) || currentPriceNative);
      const lowPrice = isPriorDay ? currentPriceNative : (Number(asset.lowPrice) || currentPriceNative);
      const closePrice = currentPriceNative;

      totalAssetValue += marketValue;
      totalCostBasis += bookValue;

      const taxInfo = resolveAssetTaxInfo(asset);
      const normType = normalizeAssetType(asset.type, ticker, asset.name);
      const macroClass = getMacroAssetClass(normType, ticker, asset.name);
      const isLiq = macroClass === 'LIQUIDITA';
      const equityStyle = resolveEffectiveEquityCategory({
        ...asset,
        type: normType,
        ticker
      });

      holdings.push({
        ticker,
        name: asset.name || ticker,
        type: normType,
        typeLabel: getAssetTypeLabel(normType),
        macroCategory: isLiq ? 'Liquidità' : (macroClass === 'AZIONARIO' ? 'Azionario' : (macroClass === 'OBBLIGAZIONARIO' ? 'Obbligazionario' : (macroClass === 'ORO' ? 'Oro' : 'Crypto'))),
        isLiquidity: isLiq,
        taxCategory: taxInfo.taxCategory,
        taxCategoryLabel: taxInfo.label,
        taxRate: taxInfo.taxRate,
        taxRatePercent: taxInfo.taxRatePercent,
        taxRateFormatted: taxInfo.taxRateFormatted,
        currency: assetCurrency,
        rawPrice: currentPriceNative,
        currentPriceNative,
        currentPrice,
        pmc: pos.pmc,
        pmcNative,
        costBasis: pos.pmc,
        costBasisNative: pmcNative,
        bookValue,
        bookValueNative,
        marketValue,
        marketValueNative,
        unrealizedPnl,
        unrealizedPnL: unrealizedPnl,
        unrealizedPnlPercent,
        unrealizedPnLPercent: unrealizedPnlPercent,
        unrealizedPnlNative,
        unrealizedPnlPercentNative,
        realizedPnl: pos.realizedPnl || 0.0,
        realizedPnlNative: pos.realizedPnlNative || 0.0,
        dividends: pos.dividends || 0.0,
        dividendsNative,
        fxImpact,
        priceReturnPercent,
        totalReturnNative,
        totalReturnPercentNative,
        changePercent: holdingDayPct,
        change24h: holdingDayPct,
        changeValue: holdingDayChangeVal,
        marketChangePercent: changePct,
        marketChangeValue: changeVal,
        dayPnlNative,
        dayPnlEur,
        qtyBoughtToday,
        hasTradesToday: qtyBoughtToday > 0,
        openPrice,
        highPrice,
        lowPrice,
        closePrice,
        previousClose,
        sector: asset.sector || 'Unclassified',
        region: asset.region || 'Global',
        country: asset.country || '',
        exchange: asset.exchange || '',
        dataSource: asset.dataSource || '',
        quoteDate: asset.quoteDate || null,
        marketState: asset.marketState || null,
        regularMarketTime: asset.regularMarketTime || null,
        preMarketPrice,
        preMarketChange,
        preMarketChangePercent,
        preMarketTime,
        preMarketPnlNative,
        preMarketPnlEur,
        postMarketPrice,
        postMarketChange,
        postMarketChangePercent,
        postMarketTime,
        lastSyncAt: asset.lastSyncAt || asset.updatedAt || null,
        updatedAt: asset.updatedAt || null,
        quantity: pos.quantity,
        dividendYield: asset.dividendYield || 0.0,
        equityCategory: equityStyle.equityCategory,
        equityCategorySource: equityStyle.equityCategorySource,
        riskCategory: (isManualAssetType(normType, ticker, asset.name) && (!asset.riskCategory || asset.riskCategory === 'MEDIUM'))
          ? getDefaultRiskCategory(normType, ticker, asset.name, asset.sector)
          : (asset.riskCategory || getDefaultRiskCategory(normType, ticker, asset.name, asset.sector)),
        weight: 0.0 // Computed below once totalPortfolioValue is known
      });
    }
  }

  const totalPortfolioValue = currentCash + totalAssetValue;
  const totalUnrealizedPnl = totalAssetValue - totalCostBasis;
  const totalUnrealizedPnlPercent = totalCostBasis > 0 ? (totalUnrealizedPnl / totalCostBasis) * 100.0 : 0.0;

  // Compute weights for each holding
  for (const h of holdings) {
    h.weight = totalPortfolioValue > 0 ? (h.marketValue / totalPortfolioValue) * 100.0 : 0.0;
  }

  // Sort holdings by market value descending
  holdings.sort((a, b) => b.marketValue - a.marketValue);

  // Compute Multi-Dimensional Allocations
  const byAssetClass = {};
  const bySector = {};
  const byRegion = {};

  // Add Cash to Asset Class allocation
  if (currentCash !== 0) {
    byAssetClass['CASH'] = {
      value: currentCash,
      weight: totalPortfolioValue > 0 ? (currentCash / totalPortfolioValue) * 100.0 : 0.0
    };
  }

  for (const h of holdings) {
    // 1. Asset Class
    const cls = (h.type || 'EQUITY').toUpperCase();
    if (!byAssetClass[cls]) byAssetClass[cls] = { value: 0.0, weight: 0.0 };
    byAssetClass[cls].value += h.marketValue;

    // 2. GICS Sector
    const sec = h.sector || 'Unclassified';
    if (!bySector[sec]) bySector[sec] = { value: 0.0, weight: 0.0 };
    bySector[sec].value += h.marketValue;

    // 3. Region
    const reg = h.region || 'Global';
    if (!byRegion[reg]) byRegion[reg] = { value: 0.0, weight: 0.0 };
    byRegion[reg].value += h.marketValue;
  }

  // Finalize allocation weights
  for (const map of [byAssetClass, bySector, byRegion]) {
    for (const key of Object.keys(map)) {
      map[key].weight = totalPortfolioValue > 0 ? (map[key].value / totalPortfolioValue) * 100.0 : 0.0;
    }
  }

  // Calculate XIRR with current terminal valuation
  if (totalPortfolioValue > 0) {
    const todayStr = new Date().toISOString().split('T')[0];
    xirrCashFlows.push({ date: todayStr, amount: totalPortfolioValue });
  }

  const xirr = calculateXIRR(xirrCashFlows);
  const roi = calculateROI(totalPortfolioValue, netDeposits);

  const totalDayPnl = holdings.reduce((sum, h) => sum + (Number(h.dayPnlEur) || 0.0), 0.0);
  const baselineValue = totalPortfolioValue - totalDayPnl;
  const totalDayPnlPercent = baselineValue > 0 ? (totalDayPnl / baselineValue) * 100.0 : 0.0;

  let totalDeposits = 0.0;
  for (const h of holdings) {
    if (isLiquidityAssetType(h.type, h.ticker, h.name)) {
      totalDeposits += (Number(h.marketValue) || 0.0);
    }
  }
  const totalLiquidity = currentCash + totalDeposits;

  return {
    currentCash,
    totalDeposits,
    totalLiquidity,
    totalAssetValue,
    totalValue: totalPortfolioValue,
    totalCost: totalCostBasis,
    investedCapital: netDeposits,
    realizedPnl,
    unrealizedPnl: totalUnrealizedPnl,
    unrealizedPnL: totalUnrealizedPnl,
    unrealizedPnlPercent: totalUnrealizedPnlPercent,
    unrealizedPnLPercent: totalUnrealizedPnlPercent,
    totalDividends,
    totalTaxes,
    totalFees,
    assetCount: holdings.length,
    dayPnl: totalDayPnl,
    dayPnlPercent: totalDayPnlPercent,
    roi,
    xirr,
    twr: roi, // Fallback to ROI when intra-day time series snapshots are not yet built
    holdings,
    closedPositions: realizedPositions,
    realizedPositions,
    allocations: {
      byAssetClass,
      bySector,
      byRegion
    }
  };
}

/**
 * Computes the exact net cash impact of a transaction.
 * Positive = cash added to portfolio liquid balance.
 * Negative = cash subtracted from portfolio liquid balance.
 *
 * @param {object} tx - Transaction row or payload
 * @returns {number} Cash delta
 */
function computeTransactionCashDelta(tx) {
  const type = (tx.type || '').toUpperCase();
  const qty = Number(tx.quantity) || 0.0;
  const price = Number(tx.price) || 0.0;
  const commission = Number(tx.commission) || 0.0;
  const tax = Number(tx.tax) || 0.0;
  const fxRate = Number(tx.exchangeRate) || 1.0;
  const specifiedAmount = Number(tx.amount) || 0.0;

  switch (type) {
    case 'DEPOSIT':
      return specifiedAmount > 0 ? specifiedAmount : (qty > 0 && price > 0 ? qty * price : 0.0);
    case 'WITHDRAWAL':
      return -(specifiedAmount > 0 ? specifiedAmount : (qty > 0 && price > 0 ? qty * price : 0.0));
    case 'TRANSFER':
      return specifiedAmount;
    case 'BUY': {
      if (specifiedAmount > 0) return -specifiedAmount;
      const grossEur = (fxRate !== 1.0 && fxRate > 0) ? ((qty * price) / fxRate) : (qty * price);
      const commEur = (fxRate !== 1.0 && fxRate > 0 && commission > 0) ? (commission / fxRate) : commission;
      return -(grossEur + commEur + tax);
    }
    case 'SELL': {
      if (specifiedAmount > 0) return specifiedAmount;
      const grossEur = (fxRate !== 1.0 && fxRate > 0) ? ((qty * price) / fxRate) : (qty * price);
      const commEur = (fxRate !== 1.0 && fxRate > 0 && commission > 0) ? (commission / fxRate) : commission;
      return grossEur - commEur - tax;
    }
    case 'DIVIDEND':
    case 'INTEREST': {
      if (specifiedAmount > 0) return specifiedAmount;
      const divGrossEur = (fxRate !== 1.0 && fxRate > 0) ? ((qty * price) / fxRate) : (qty * price);
      const divCommEur = (fxRate !== 1.0 && fxRate > 0 && commission > 0) ? (commission / fxRate) : commission;
      return Math.max(0, (qty > 0 && price > 0 ? divGrossEur : 0.0) - divCommEur - tax);
    }
    case 'FEE':
    case 'TAX':
      return -(specifiedAmount > 0 ? specifiedAmount : (commission + tax));
    case 'SPLIT':
    default:
      return 0.0;
  }
}

module.exports = {
  calculateXIRR,
  calculateTWR,
  calculateROI,
  calculateHoldingsAndMetrics,
  computeTransactionCashDelta,
  getCurrencyRate
};

