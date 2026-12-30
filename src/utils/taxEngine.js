/**
 * Tax Engine for FolioTrackNG
 * Implements Italian fiscal rules for capital gains and capital losses (D.Lgs. 461/1997):
 * - 26.0% tax rate on STOCKS (Azioni) and EQUITY ETFs (ETF Azionari).
 * - 12.5% tax rate on BONDS (Titoli di Stato, obbligazioni) and MONETARY ETFs (ETF Monetari / Governativi).
 * - Minusvalenze compensation applies strictly within the SAME portfolio and on the SAME asset category.
 */

const { normalizeAssetType } = require('./constants');

const TAX_RATES = {
  EQUITY: 0.26,
  BOND: 0.125
};

const TAX_CATEGORIES = {
  EQUITY: 'EQUITY', // Azioni ed ETF Azionari (26%)
  BOND: 'BOND'      // BOND ed ETF Monetari (12.5%)
};

/**
 * Resolves the tax category and tax rate for an asset.
 *
 * @param {object|null} asset Asset object or holding item
 * @returns {{
 *   taxCategory: 'EQUITY'|'BOND'|'CASH',
 *   taxRate: number,
 *   taxRatePercent: number,
 *   taxRateFormatted: string,
 *   label: string
 * }}
 */
function resolveAssetTaxInfo(asset) {
  if (!asset) {
    return {
      taxCategory: 'EQUITY',
      taxRate: 0.26,
      taxRatePercent: 26.0,
      taxRateFormatted: '26%',
      label: 'Azioni / ETF'
    };
  }

  const rawType = (asset.type || '').toUpperCase().trim();
  const normType = normalizeAssetType(rawType, asset.ticker, asset.name);
  const rawSector = (asset.sector || '').toUpperCase().trim();
  const nameStr = `${asset.name || ''} ${asset.ticker || ''}`.toLowerCase();

  // Check explicit taxCategory before taxRate so non-equity categories with a 26% rate (e.g. DEPOSITO) are never coerced to EQUITY
  if (asset.taxCategory) {
    const cat = String(asset.taxCategory).toUpperCase().trim();
    if (cat === 'DEPOSITO') {
      return {
        taxCategory: 'DEPOSITO',
        taxRate: 0.26,
        taxRatePercent: 26.0,
        taxRateFormatted: '26%',
        label: 'Conto Deposito'
      };
    }
    if (cat === 'TFR') {
      return {
        taxCategory: 'TFR',
        taxRate: 0.17,
        taxRatePercent: 17.0,
        taxRateFormatted: '17%',
        label: 'TFR'
      };
    }
    if (cat === 'FONDO_PENSIONE') {
      return {
        taxCategory: 'FONDO_PENSIONE',
        taxRate: 0.20,
        taxRatePercent: 20.0,
        taxRateFormatted: '20%',
        label: 'Fondo Pensione'
      };
    }
    if (cat === 'CASH') {
      return {
        taxCategory: 'CASH',
        taxRate: 0.0,
        taxRatePercent: 0.0,
        taxRateFormatted: '0%',
        label: 'Liquidità'
      };
    }
    if (cat === 'BOND') {
      return {
        taxCategory: 'BOND',
        taxRate: 0.125,
        taxRatePercent: 12.5,
        taxRateFormatted: '12,5%',
        label: 'BOND / Monetario'
      };
    }
    if (cat === 'EQUITY' && normType !== 'DEPOSITO_VINCOLATO' && normType !== 'BUONO_POSTALE' && normType !== 'TFR' && normType !== 'FONDO_PENSIONE') {
      return {
        taxCategory: 'EQUITY',
        taxRate: 0.26,
        taxRatePercent: 26.0,
        taxRateFormatted: '26%',
        label: 'Azioni / ETF'
      };
    }
  }

  // Dedicated non-equity instruments always keep their fiscal category regardless of generic numeric taxRate overrides
  if (normType === 'BUONO_POSTALE') {
    return {
      taxCategory: 'BOND',
      taxRate: 0.125,
      taxRatePercent: 12.5,
      taxRateFormatted: '12,5%',
      label: 'Buono Postale (12,5%)'
    };
  }
  if (normType === 'DEPOSITO_VINCOLATO') {
    return {
      taxCategory: 'DEPOSITO',
      taxRate: 0.26,
      taxRatePercent: 26.0,
      taxRateFormatted: '26%',
      label: 'Conto Deposito'
    };
  }
  if (normType === 'TFR') {
    return {
      taxCategory: 'TFR',
      taxRate: 0.17,
      taxRatePercent: 17.0,
      taxRateFormatted: '17%',
      label: 'TFR'
    };
  }
  if (normType === 'FONDO_PENSIONE') {
    return {
      taxCategory: 'FONDO_PENSIONE',
      taxRate: 0.20,
      taxRatePercent: 20.0,
      taxRateFormatted: '20%',
      label: 'Fondo Pensione'
    };
  }

  // Explicit manual taxRate override on standard market assets (e.g. 12.5% ETF vs 26% ETF)
  if (asset.taxRate !== undefined && asset.taxRate !== null && !isNaN(Number(asset.taxRate))) {
    const rateNum = Number(asset.taxRate);
    if (rateNum === 0.125 || rateNum === 12.5) {
      return {
        taxCategory: 'BOND',
        taxRate: 0.125,
        taxRatePercent: 12.5,
        taxRateFormatted: '12,5%',
        label: 'BOND / Monetario'
      };
    }
    if (rateNum === 0.26 || rateNum === 26) {
      return {
        taxCategory: 'EQUITY',
        taxRate: 0.26,
        taxRatePercent: 26.0,
        taxRateFormatted: '26%',
        label: 'Azioni / ETF'
      };
    }
    if (rateNum === 0) {
      return {
        taxCategory: 'CASH',
        taxRate: 0.0,
        taxRatePercent: 0.0,
        taxRateFormatted: '0%',
        label: 'Liquidità'
      };
    }
  }

  // CASH
  if (rawType === 'CASH') {
    return {
      taxCategory: 'CASH',
      taxRate: 0.0,
      taxRatePercent: 0.0,
      taxRateFormatted: '0%',
      label: 'Liquidità'
    };
  }

  // BONDS: Titoli di Stato, obbligazioni (BOND) -> 12.5%
  if (rawType === 'BOND') {
    return {
      taxCategory: 'BOND',
      taxRate: 0.125,
      taxRatePercent: 12.5,
      taxRateFormatted: '12,5%',
      label: 'BOND (Titoli di Stato)'
    };
  }

  // ETFs: Check if Monetary / Government Bond ETF -> 12.5%, otherwise Equity ETF -> 26%
  if (rawType === 'ETF') {
    const isMonetaryOrGov =
      rawSector === 'GOVERNMENT' ||
      rawSector === 'BONDS' ||
      rawSector === 'FIXED INCOME' ||
      rawSector === 'MONEY MARKET' ||
      /(?:monetar|overnight|money\s*market|rate\s*swap|xeon|c3m|smart|leon|liquidity|treasury|govt|government|btp|bot|cct|ctz|obbligazion|bond|fed\s*fund|estr|euribor)/i.test(nameStr);

    if (isMonetaryOrGov) {
      return {
        taxCategory: 'BOND',
        taxRate: 0.125,
        taxRatePercent: 12.5,
        taxRateFormatted: '12,5%',
        label: 'ETF Monetario / Governativo'
      };
    }

    return {
      taxCategory: 'EQUITY',
      taxRate: 0.26,
      taxRatePercent: 26.0,
      taxRateFormatted: '26%',
      label: 'ETF Azionario'
    };
  }

  // EQUITY / STOCK -> 26%
  if (rawType === 'EQUITY' || rawType === 'STOCK') {
    return {
      taxCategory: 'EQUITY',
      taxRate: 0.26,
      taxRatePercent: 26.0,
      taxRateFormatted: '26%',
      label: 'Azioni'
    };
  }

  // Fallback default (Crypto, Commodity, others) -> 26%
  return {
    taxCategory: 'EQUITY',
    taxRate: 0.26,
    taxRatePercent: 26.0,
    taxRateFormatted: '26%',
    label: rawType || 'Azioni / ETF'
  };
}

/**
 * Calculates capital gains taxation for a single portfolio with compensation on the same asset category.
 * Negative positions currently in portfolio are treated as generating latent minusvalenze upon
 * liquidation that offset positive unrealized gains of the same category, followed by any residual
 * pre-existing zainetto minusvalenze.
 *
 * @param {Array<object>} holdings List of holdings with .gain or .unrealizedPnl
 * @param {Array<object>} portfolioLosses List of active unexpired minusvalenze for this portfolio
 * @returns {object} Detailed tax breakdown for equity (26%) and bond/monetary (12.5%)
 */
function calculatePortfolioUnrealizedTax(holdings = [], portfolioLosses = []) {
  let equityGrossGain = 0.0;
  let equityLatentLosses = 0.0;
  let bondGrossGain = 0.0;
  let bondLatentLosses = 0.0;

  for (const h of holdings) {
    const gain = Number(h.gain !== undefined ? h.gain : h.unrealizedPnl) || 0.0;
    const taxInfo = resolveAssetTaxInfo(h);
    if (gain > 0) {
      if (taxInfo.taxCategory === 'BOND') {
        bondGrossGain += gain;
      } else if (taxInfo.taxCategory === 'EQUITY') {
        equityGrossGain += gain;
      }
    } else if (gain < 0) {
      const lossAmt = Math.abs(gain);
      if (taxInfo.taxCategory === 'BOND') {
        bondLatentLosses += lossAmt;
      } else if (taxInfo.taxCategory === 'EQUITY') {
        equityLatentLosses += lossAmt;
      }
    }
  }

  // Separate available losses by category
  let equityLosses = 0.0;
  let bondLosses = 0.0;

  for (const l of portfolioLosses) {
    if (l.isExpired) continue;
    const res = Number(l.residualAmount) || 0.0;
    if (res <= 0.0001) continue;
    const cat = (l.assetType || '').toUpperCase().trim();
    if (cat === 'BOND' || l.taxRate === 0.125) {
      bondLosses += res;
    } else {
      equityLosses += res;
    }
  }

  // Compensation strictly within same portfolio and same category:
  // first compensate latent losses from negative positions, then pre-existing zainetto losses
  const equityCompensatedFromLatent = Math.min(equityGrossGain, equityLatentLosses);
  const equityAfterLatent = Math.max(0.0, equityGrossGain - equityCompensatedFromLatent);
  const equityCompensatedFromZainetto = Math.min(equityAfterLatent, equityLosses);
  const equityCompensated = equityCompensatedFromLatent + equityCompensatedFromZainetto;
  const equityTaxable = Math.max(0.0, equityGrossGain - equityCompensated);
  const equityTax = equityTaxable * 0.26;

  const bondCompensatedFromLatent = Math.min(bondGrossGain, bondLatentLosses);
  const bondAfterLatent = Math.max(0.0, bondGrossGain - bondCompensatedFromLatent);
  const bondCompensatedFromZainetto = Math.min(bondAfterLatent, bondLosses);
  const bondCompensated = bondCompensatedFromLatent + bondCompensatedFromZainetto;
  const bondTaxable = Math.max(0.0, bondGrossGain - bondCompensated);
  const bondTax = bondTaxable * 0.125;

  const totalEstimatedTax = equityTax + bondTax;
  const potentialTaxSaving = (equityLosses * 0.26) + (bondLosses * 0.125);

  return {
    equity: {
      grossGain: equityGrossGain,
      latentLosses: equityLatentLosses,
      availableMinusvalenze: equityLosses,
      compensatedFromLatent: equityCompensatedFromLatent,
      compensatedFromZainetto: equityCompensatedFromZainetto,
      compensatedAmount: equityCompensated,
      taxableGain: equityTaxable,
      taxRate: 0.26,
      taxRateFormatted: '26%',
      taxDue: equityTax,
      netGain: (equityGrossGain - equityLatentLosses) - equityTax
    },
    bond: {
      grossGain: bondGrossGain,
      latentLosses: bondLatentLosses,
      availableMinusvalenze: bondLosses,
      compensatedFromLatent: bondCompensatedFromLatent,
      compensatedFromZainetto: bondCompensatedFromZainetto,
      compensatedAmount: bondCompensated,
      taxableGain: bondTaxable,
      taxRate: 0.125,
      taxRateFormatted: '12,5%',
      taxDue: bondTax,
      netGain: (bondGrossGain - bondLatentLosses) - bondTax
    },
    totalGrossGain: equityGrossGain + bondGrossGain,
    totalLatentLosses: equityLatentLosses + bondLatentLosses,
    totalCompensatedFromLatent: equityCompensatedFromLatent + bondCompensatedFromLatent,
    totalCompensatedFromZainetto: equityCompensatedFromZainetto + bondCompensatedFromZainetto,
    totalCompensated: equityCompensated + bondCompensated,
    totalTaxable: equityTaxable + bondTaxable,
    totalEstimatedTax,
    potentialTaxSaving
  };
}

/**
 * Processes closed operations for a portfolio chronologically and calculates realized taxes
 * with compensation against available minusvalenze of the same category in the same portfolio.
 *
 * @param {Array<object>} operations Closed positions for a single portfolio
 * @param {Array<object>} initialLosses Optional pre-existing unexpired losses in portfolio
 * @returns {Array<object>} Operations enriched with taxRate, taxCategory, compensatedLoss, taxableGain, taxDue, netRealizedGain
 */
function processPortfolioClosedPositionsTaxes(operations = [], initialLosses = []) {
  // Accumulated unexpired losses buckets by category for this portfolio
  const lossBuckets = {
    EQUITY: 0.0,
    BOND: 0.0
  };

  for (const l of initialLosses) {
    if (l.isExpired) continue;
    const res = Number(l.residualAmount) || 0.0;
    if (res <= 0.0001) continue;
    const cat = (l.assetType === 'BOND' || l.taxRate === 0.125) ? 'BOND' : 'EQUITY';
    lossBuckets[cat] += res;
  }

  // Clone and sort chronologically ASC (oldest first)
  const sorted = [...operations].sort((a, b) => {
    const dDiff = new Date(a.date).getTime() - new Date(b.date).getTime();
    if (dDiff !== 0) return dDiff;
    return (a.id || 0) - (b.id || 0);
  });

  for (const op of sorted) {
    const taxInfo = resolveAssetTaxInfo(op);
    const cat = taxInfo.taxCategory;
    const rate = taxInfo.taxRate;
    const pnl = Number(op.realizedPnl) || 0.0;

    op.taxCategory = cat;
    op.taxCategoryLabel = taxInfo.label;
    op.taxRate = rate;
    op.taxRatePercent = taxInfo.taxRatePercent;
    op.taxRateFormatted = taxInfo.taxRateFormatted;

    if (pnl > 0.0001) {
      // Capital gain: check available losses of same category
      const avail = lossBuckets[cat] || 0.0;
      const offset = Math.min(pnl, avail);
      lossBuckets[cat] = Math.max(0.0, avail - offset);

      const taxable = Math.max(0.0, pnl - offset);
      const taxDue = taxable * rate;
      const netGain = pnl - taxDue;

      op.compensatedLoss = offset;
      op.taxableGain = taxable;
      op.taxDue = taxDue;
      op.netRealizedGain = netGain;
    } else {
      // Capital loss: adds to portfolio loss bucket of this category
      const lossAmt = Math.abs(pnl);
      lossBuckets[cat] = (lossBuckets[cat] || 0.0) + lossAmt;

      op.compensatedLoss = 0.0;
      op.taxableGain = 0.0;
      op.taxDue = 0.0;
      op.netRealizedGain = pnl;
    }
  }

  return sorted;
}

function calculateTfrIrpefRate(avgSalary = 35000) {
  const sal = Number(avgSalary);
  const salary = (Number.isFinite(sal) && sal > 0) ? sal : 35000;
  // Italian IRPEF brackets (23% <= 28k, 33% 28k-50k, 43% > 50k)
  let tax = 0.0;
  if (salary <= 28000) {
    tax = salary * 0.23;
  } else if (salary <= 50000) {
    tax = (28000 * 0.23) + ((salary - 28000) * 0.33);
  } else {
    tax = (28000 * 0.23) + (22000 * 0.33) + ((salary - 50000) * 0.43);
  }
  return Number(((tax / salary) * 100.0).toFixed(2));
}

/**
 * Calculates full Italian TFR taxation:
 * - Principal accrued capital (investedCapital / bookValue): Separate IRPEF taxation at average rate from avgSalary (default €35,000 -> 25.00%; €32k–€38k -> 24.25%–25.63%).
 * - Annual revaluation gain (grossValue - capitalBase > 0): 17% substitute tax (D.Lgs. 47/2000).
 */
function calculateTfrTaxation({ grossValue = 0, investedCapital = 0, avgSalary = 35000 } = {}) {
  const gross = Math.max(0.0, Number(grossValue) || 0.0);
  const inv = Number(investedCapital) || 0.0;
  const sal = (Number.isFinite(Number(avgSalary)) && Number(avgSalary) > 0) ? Number(avgSalary) : 35000;
  const irpefPct = calculateTfrIrpefRate(sal);
  const capitalBase = gross > 0
    ? Math.min(gross, inv > 0 ? inv : gross)
    : 0.0;
  const revalGain = Math.max(0.0, gross - capitalBase);
  const capitalTax = Number((capitalBase * (irpefPct / 100.0)).toFixed(2));
  const revalTax = Number((revalGain * 0.17).toFixed(2));
  const estimatedTax = Number((capitalTax + revalTax).toFixed(2));
  const netValue = Number(Math.max(0.0, gross - estimatedTax).toFixed(2));
  const effectiveRatePercent = gross > 0
    ? Number(((estimatedTax / gross) * 100.0).toFixed(2))
    : irpefPct;
  const irpefFmt = `${irpefPct.toLocaleString('it-IT', { maximumFractionDigits: 2 })}%`;
  return {
    isTfr: true,
    avgSalary: sal,
    irpefRatePercent: irpefPct,
    revalTaxRatePercent: 17.0,
    capitalBase: Number(capitalBase.toFixed(2)),
    capitalTax,
    revalGain: Number(revalGain.toFixed(2)),
    revalTax,
    totalEstimatedTax: estimatedTax,
    estimatedTax,
    grossValue: Number(gross.toFixed(2)),
    netValue,
    taxRate: effectiveRatePercent,
    effectiveRateFraction: gross > 0 ? (estimatedTax / gross) : (irpefPct / 100.0),
    taxRateFormatted: revalGain > 0.01 ? `${irpefFmt} IRPEF + 17% riv.` : `${irpefFmt} IRPEF`
  };
}

/**
 * Detects whether a portfolio represents a dedicated administered or pension category
 * (checking TFR explicitly before Pensione so a portfolio named "TFR" is never treated as a Pension Fund).
 *
 * @param {object} portfolio
 * @returns {'TFR'|'FONDO_PENSIONE'|'BUONO_POSTALE'|'DEPOSITO_VINCOLATO'|null}
 */
function detectPortfolioManualCategory(portfolio) {
  if (!portfolio) return null;
  const pName = String(portfolio.name || '').trim();
  const pType = String(portfolio.type || '').trim();

  if (pType === 'TFR' || /(^|[^a-z0-9])tfr([^a-z0-9]|$)|trattamento[\s_-]*fine[\s_-]*rapporto|fine[\s_-]*rapporto|liquidazione/i.test(pName)) {
    return 'TFR';
  }
  if (pType === 'Pensione' || /(pensione|previdenza|fondo[\s_-]*pens|cometa|fonte|fondoposte|secondapensione|pip|telemaco)/i.test(pName)) {
    return 'FONDO_PENSIONE';
  }
  if (/(poste|buon[oi]|bfp|fruttifer)/i.test(pName)) {
    return 'BUONO_POSTALE';
  }
  if (/(ifis|rendimax|deposito[\s_-]*vincolato|conto[\s_-]*deposito|illimity.*dep|cherry.*bank|santander)/i.test(pName)) {
    return 'DEPOSITO_VINCOLATO';
  }
  return null;
}

/**
 * Computes unrealized tax on administered non-bond holdings (Deposito Vincolato, TFR, non-Pensione Fondo Pensione).
 * Matches reports.js item-level rules so portfolio cards, detail pages, dashboard, and PDF reports stay 100% congruent.
 */
function calculateAdministeredHoldingsTax(holdings = [], { avgTfrSalary = 35000, pensionFallbackTaxRate = 20.0 } = {}) {
  let depositoTax = 0.0;
  let tfrTax = 0.0;
  let fondoPensioneTax = 0.0;

  for (const h of holdings) {
    const normType = normalizeAssetType(h.type, h.ticker, h.name);
    const val = Number(h.currentValue !== undefined ? h.currentValue : h.marketValue) || 0.0;
    const book = Number(h.bookValue) || ((Number(h.quantity) || 0.0) * (Number(h.pmc) || 0.0));
    const gain = Number(h.gain !== undefined ? h.gain : h.unrealizedPnl) || 0.0;

    if (normType === 'DEPOSITO_VINCOLATO') {
      if (gain > 0) depositoTax += Number((gain * 0.26).toFixed(2));
    } else if (normType === 'TFR') {
      const tfrRes = calculateTfrTaxation({
        grossValue: val > 0 ? val : (book + gain),
        investedCapital: book > 0 ? book : Math.max(0, val - gain),
        avgSalary: avgTfrSalary
      });
      tfrTax += tfrRes.estimatedTax;
    } else if (normType === 'FONDO_PENSIONE') {
      const frac = Number(pensionFallbackTaxRate) > 1 ? Number(pensionFallbackTaxRate) / 100.0 : (Number(pensionFallbackTaxRate) || 0.20);
      if (gain > 0) fondoPensioneTax += Number((gain * frac).toFixed(2));
    }
  }

  const totalManualNonBondTax = Number((depositoTax + tfrTax + fondoPensioneTax).toFixed(2));
  return {
    depositoTax: Number(depositoTax.toFixed(2)),
    tfrTax: Number(tfrTax.toFixed(2)),
    fondoPensioneTax: Number(fondoPensioneTax.toFixed(2)),
    totalManualNonBondTax
  };
}

module.exports = {
  TAX_RATES,
  TAX_CATEGORIES,
  resolveAssetTaxInfo,
  calculatePortfolioUnrealizedTax,
  processPortfolioClosedPositionsTaxes,
  calculateTfrIrpefRate,
  calculateTfrTaxation,
  detectPortfolioManualCategory,
  calculateAdministeredHoldingsTax
};
