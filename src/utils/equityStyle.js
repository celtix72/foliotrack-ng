/**
 * Equity Style Classifier for FolioTrack
 * Classifies individual equity stocks (and ONLY equities) into:
 * - DIFENSIVO
 * - GROWTH
 * - VALUE
 * - FINANCIAL_SERVICES
 * - CICLICO
 *
 * Combines GICS sector, Yahoo industry, valuation multiples (P/E, Forward P/E, P/B, PEG),
 * dividend yield, beta volatility, revenue growth history, and ticker/company heuristics.
 */

const {
  EQUITY_STYLE_CATEGORIES,
  normalizeEquityStyleCategory,
  isEquityAssetType
} = require('./constants');

const EQUITY_STYLE_LABELS = {
  DIFENSIVO: 'Difensivo',
  GROWTH: 'Growth',
  VALUE: 'Value',
  FINANCIAL_SERVICES: 'Financial Services',
  CICLICO: 'Ciclico'
};

function parsePositiveNum(val) {
  const n = Number(val);
  return isFinite(n) && n > 0 ? n : null;
}

function computeRevenueCagrPct(revenueHistory) {
  if (!Array.isArray(revenueHistory) || revenueHistory.length < 2) return null;
  const valid = revenueHistory
    .map(r => ({ year: Number(r.year) || 0, rev: Number(r.revenue) || 0 }))
    .filter(r => r.rev > 0)
    .sort((a, b) => a.year - b.year);
  if (valid.length < 2) return null;
  const first = valid[0];
  const last = valid[valid.length - 1];
  const years = Math.max(1, (last.year - first.year) || (valid.length - 1));
  const cagr = (Math.pow(last.rev / first.rev, 1 / years) - 1) * 100;
  return isFinite(cagr) ? cagr : null;
}

/**
 * Automatically determines the equity style category for an asset.
 * Returns null for any non-equity asset (ETF, Bond, Crypto, Cash, Deposits, etc.).
 *
 * @param {object} [input={}]
 * @returns {{ category: 'DIFENSIVO'|'GROWTH'|'VALUE'|'CICLICO'|null, reason: string }}
 */
function classifyEquityStyleCategory(input = {}) {
  const {
    type = 'EQUITY',
    ticker = '',
    name = '',
    sector = '',
    industry = '',
    pe = null,
    trailingPE = null,
    forwardPE = null,
    pegRatio = null,
    priceToBook = null,
    dividendYield = null,
    beta = null,
    revenueHistory = null
  } = input || {};

  if (!isEquityAssetType(type, ticker, name)) {
    return { category: null, reason: 'Non azionario' };
  }

  const scores = {
    DIFENSIVO: 0,
    GROWTH: 0,
    VALUE: 0,
    FINANCIAL_SERVICES: 0,
    CICLICO: 0
  };
  const reasons = [];

  const sec = String(sector || '').trim().toUpperCase();
  const ind = String(industry || '').trim().toUpperCase();
  const tick = String(ticker || '').trim().toUpperCase();
  const nam = String(name || '').trim().toUpperCase();
  const textCombined = `${sec} ${ind}`;
  const identityText = `${tick} ${nam}`;
  const baseSym = tick.split('.')[0];

  const SEMICONDUCTOR_SYMBOLS = new Set([
    'STM', 'STMMI', 'STMPA', 'MU', 'NVDA', 'AMD', 'INTC', 'ASML', '1ASML', 'TSM',
    'AVGO', 'QCOM', 'TXN', 'NXPI', 'ON', 'ADI', 'MCHP', 'MRVL', 'AMAT', 'LRCX',
    'KLAC', 'IFX', 'IFNNY', 'TPRO', 'SWKS', 'QRVO', 'MPWR', 'ARM', 'SNPS', 'CDNS',
    'GFS', 'UMC', 'SLAB', 'WOLF', 'SOXX', 'ALGM'
  ]);
  const isSemiconductor = (
    /SEMICONDUCTOR|SEMI\s*EQUIP|CHIPMAKER|FOUNDRY|WAFER|MICRON|STMICRO|INFINEON|TECHNOPROBE|ASML|NVIDIA|ADVANCED MICRO/i.test(textCombined) ||
    /SEMICONDUCTOR|MICRON|STMICRO|INFINEON|TECHNOPROBE|ASML|NVIDIA|ADVANCED MICRO|TEXAS INSTRUMENTS|QUALCOMM|BROADCOM|APPLIED MATERIALS|LAM RESEARCH|TAIWAN SEMI/i.test(identityText) ||
    SEMICONDUCTOR_SYMBOLS.has(baseSym)
  );
  let isCyclicalIndustry = isSemiconductor;
  let isFinancialIndustry = false;

  // 1. GICS Sector & Yahoo Industry anchor
  if (isSemiconductor) {
    scores.CICLICO += 7.0;
    reasons.push(`settore semiconduttori ciclico (${industry || sector || tick})`);
  } else if (
    sec === 'UTILITIES' ||
    sec === 'CONSUMER STAPLES' ||
    /UTILITY|UTILITIES|ELECTRIC|WATER|GAS REGULATED|CONSUMER DEFENSIVE|STAPLE|FOOD|BEVERAGE|TOBACCO|HOUSEHOLD|PERSONAL PRODUCTS|GROCERY/i.test(textCombined)
  ) {
    scores.DIFENSIVO += 4.5;
    reasons.push(`settore difensivo (${sector || industry})`);
  } else if (
    sec === 'HEALTH CARE' ||
    sec === 'HEALTHCARE' ||
    /HEALTH|PHARMA|DRUG|MEDICAL/i.test(textCombined)
  ) {
    if (/BIOTECH|GENOMIC|DIAGNOSTIC/i.test(textCombined)) {
      scores.GROWTH += 2.5;
      scores.DIFENSIVO += 2.0;
      reasons.push(`settore biotech/healthcare (${sector || industry})`);
    } else {
      scores.DIFENSIVO += 4.0;
      reasons.push(`settore healthcare (${sector || industry})`);
    }
  } else if (
    sec === 'INFORMATION TECHNOLOGY' ||
    sec === 'TECHNOLOGY' ||
    /TECHNOLOGY|SOFTWARE|CLOUD|INTERNET|CYBER|IT SERVICES/i.test(textCombined)
  ) {
    scores.GROWTH += 4.5;
    reasons.push(`settore tech/growth (${sector || industry})`);
  } else if (
    sec === 'COMMUNICATION SERVICES' ||
    /COMMUNICATION|TELECOM|MEDIA|ENTERTAINMENT/i.test(textCombined)
  ) {
    if (/TELECOM|WIRELESS/i.test(ind) || /TELECOM|VODAFONE|TIM|ORANGE|VERIZON|AT&T/i.test(identityText)) {
      scores.DIFENSIVO += 3.0;
      scores.VALUE += 2.0;
      reasons.push(`telecom difensivo/value (${industry || sector})`);
    } else {
      scores.GROWTH += 4.0;
      reasons.push(`media/comunicazione growth (${sector || industry})`);
    }
  } else if (
    sec === 'FINANCIALS' ||
    sec === 'FINANCIAL SERVICES' ||
    /BANK|INSUR|FINANCIAL|CAPITAL MARKETS|CREDIT|ASSET MANAGEMENT|BROKERAGE|MORTGAGE|FINTECH|PAYMENTS/i.test(textCombined)
  ) {
    isFinancialIndustry = true;
    scores.FINANCIAL_SERVICES += 6.5;
    reasons.push(`settore Financial Services (${sector || industry})`);
  } else if (sec === 'REAL ESTATE' || /REIT|REAL ESTATE/i.test(textCombined)) {
    scores.VALUE += 2.8;
    scores.DIFENSIVO += 2.2;
    reasons.push(`settore immobiliare (${sector || industry})`);
  } else if (sec === 'ENERGY' || /OIL|GAS|ENERGY/i.test(textCombined)) {
    if (/INTEGRATED/i.test(ind) || /^(ENI|XOM|CVX|SHEL|TTE|BP)\b/i.test(baseSym)) {
      scores.VALUE += 3.2;
      scores.CICLICO += 1.5;
      reasons.push(`energy major value (${sector || industry})`);
    } else {
      isCyclicalIndustry = true;
      scores.CICLICO += 3.8;
      scores.VALUE += 1.5;
      reasons.push(`settore energy ciclico (${sector || industry})`);
    }
  } else if (
    sec === 'INDUSTRIALS' ||
    sec === 'MATERIALS' ||
    sec === 'BASIC MATERIALS' ||
    /INDUSTRIAL|AEROSPACE|DEFENSE|MACHINERY|CONSTRUCTION|AIRLINE|LOGISTIC|TRANSPORT|MATERIAL|CHEMICAL|MINING|STEEL|METAL/i.test(textCombined)
  ) {
    isCyclicalIndustry = true;
    scores.CICLICO += 4.5;
    reasons.push(`settore ciclico (${sector || industry})`);
  } else if (
    sec === 'CONSUMER DISCRETIONARY' ||
    sec === 'CONSUMER CYCLICAL' ||
    /CONSUMER CYCLICAL|DISCRETIONARY|AUTO|LUXURY|APPAREL|TRAVEL|HOTEL|HOSPITALITY|RESTAURANT|RETAIL/i.test(textCombined)
  ) {
    if (/INTERNET RETAIL|E-COMMERCE/i.test(ind)) {
      scores.GROWTH += 3.0;
      scores.CICLICO += 1.5;
    } else {
      isCyclicalIndustry = true;
      scores.CICLICO += 4.0;
      reasons.push(`consumi ciclici (${sector || industry})`);
    }
  }

  // 2. Quantitative Valuation Multiples (P/E, Forward P/E, P/B, PEG, Revenue Growth)
  // Note: cyclical industries (Semiconductors, Materials, Industrials, Autos) and Financial Services
  // have structurally distinct multiples (e.g. banks naturally trade at lower P/E and P/B), so multiples
  // do not override a strongly cyclical or financial sector into generic VALUE/GROWTH.
  const effectivePe = parsePositiveNum(forwardPE) || parsePositiveNum(trailingPE) || parsePositiveNum(pe);
  const pb = parsePositiveNum(priceToBook);
  const peg = parsePositiveNum(pegRatio);
  const revCagr = computeRevenueCagrPct(revenueHistory);

  if (effectivePe !== null && !isCyclicalIndustry && !isFinancialIndustry) {
    if (effectivePe >= 27) {
      scores.GROWTH += 3.0;
      reasons.push(`P/E elevato (${effectivePe.toFixed(1)}x)`);
    } else if (effectivePe >= 20) {
      scores.GROWTH += 1.4;
    } else if (effectivePe <= 13.5) {
      scores.VALUE += 2.8;
      reasons.push(`P/E contenuto (${effectivePe.toFixed(1)}x)`);
    } else if (effectivePe <= 17.5) {
      scores.VALUE += 1.3;
    }
  }

  if (pb !== null && !isCyclicalIndustry && !isFinancialIndustry) {
    if (pb >= 5.0) {
      scores.GROWTH += 1.5;
    } else if (pb <= 1.8) {
      scores.VALUE += 1.5;
    }
  }

  if (peg !== null && !isCyclicalIndustry && !isFinancialIndustry && effectivePe !== null && effectivePe >= 18 && peg <= 1.8) {
    scores.GROWTH += 1.2;
  }

  if (revCagr !== null && !isCyclicalIndustry && !isFinancialIndustry) {
    if (revCagr >= 14) {
      scores.GROWTH += 2.2;
      reasons.push(`crescita ricavi ${revCagr.toFixed(0)}%/a`);
    } else if (revCagr >= 8) {
      scores.GROWTH += 0.8;
    } else if (revCagr <= 4) {
      scores.VALUE += 0.6;
      scores.DIFENSIVO += 0.5;
    }
  }

  // 3. Dividend Yield
  const div = dividendYield !== null && dividendYield !== undefined && isFinite(Number(dividendYield))
    ? Number(dividendYield)
    : null;
  if (div !== null) {
    if (div >= 4.0) {
      scores.DIFENSIVO += 1.8;
      if (!isFinancialIndustry) scores.VALUE += 1.8;
      reasons.push(`dividendo ${div.toFixed(1)}%`);
    } else if (div >= 2.2) {
      scores.DIFENSIVO += 0.9;
      if (!isFinancialIndustry) scores.VALUE += 0.9;
    } else if (!isCyclicalIndustry && !isFinancialIndustry && div < 0.8 && (effectivePe === null || effectivePe >= 18)) {
      scores.GROWTH += 0.9;
    }
  }

  // 4. Volatility (Beta)
  const b = parsePositiveNum(beta);
  if (b !== null) {
    if (b <= 0.80) {
      scores.DIFENSIVO += 2.8;
      reasons.push(`beta basso (${b.toFixed(2)})`);
    } else if (b <= 0.96) {
      scores.DIFENSIVO += 1.3;
    } else if (b >= 1.30) {
      if (isCyclicalIndustry || scores.CICLICO >= scores.GROWTH) {
        scores.CICLICO += 1.8;
      } else {
        scores.GROWTH += 1.4;
      }
      reasons.push(`beta elevato (${b.toFixed(2)})`);
    } else if (b >= 1.15) {
      scores.CICLICO += 0.9;
    }
  }

  // 5. Fallback identity heuristics when sector/fundamentals are sparse
  if (
    ['ENEL', 'TRN', 'SRG', 'HER', 'A2A', 'IG', 'JNJ', 'PG', 'KO', 'PEP', 'MRK', 'NOV', 'SAN', 'NESN', 'ULVR', 'SNY', 'AZN', 'GSK', 'DUK', 'NEE', 'SO'].includes(baseSym) ||
    /\b(PHARMA|UTILITIES|ELECTRIC|WATER|SNAM|TERNA|ENEL|FOODS?|BEVERAGE|HEALTH)\b/i.test(identityText)
  ) {
    scores.DIFENSIVO += 2.5;
  }
  if (
    ['MSFT', 'MSF', 'AAPL', 'GOOG', 'GOOGL', 'META', 'AMZN', 'MELI', 'ABNB', 'CRM', 'SE', 'IONQ', 'TSLA', 'NFLX', 'PLTR', 'ADBE', 'NOW', 'SNOW', 'PANW'].includes(baseSym) ||
    /\b(TECH|SOFTWARE|MICROSOFT|APPLE|META|AMAZON|MERCADOLIBRE|AIRBNB|SALESFORCE|IONQ|CLOUD|ALPHABET)\b/i.test(identityText)
  ) {
    scores.GROWTH += 2.5;
  }
  if (
    ['ISP', 'UCG', 'BAMI', 'BMED', 'BPER', 'G', 'PST', 'MB', 'BGN', 'ALV', 'AXA', 'BNP', 'JPM', 'BAC', 'WFC', 'BRK', 'PYPL', 'NU', 'KSPI', 'GS', 'MS', 'BLK', 'V', 'MA', 'AXP', 'FBK', 'C', 'HSBC', 'UBS', 'ING', 'SAN', 'BBVA', 'CB', 'PGR'].includes(baseSym) ||
    /\b(BANCA|BANK|INTESA|UNICREDIT|GENERALI|POSTE|INSURANCE|ASSICUR|FINANCIAL|ALLIANZ|MEDIOBANCA|JPMORGAN|GOLDMAN|BLACKROCK|PAYPAL|VISA|MASTERCARD)\b/i.test(identityText)
  ) {
    scores.FINANCIAL_SERVICES += 4.5;
  }
  if (
    ['ENI', 'XOM', 'CVX', 'TTE', 'SHEL', 'BP', 'NOMD'].includes(baseSym)
  ) {
    scores.VALUE += 2.5;
  }
  if (
    isSemiconductor ||
    ['STLAM', 'STLA', 'RACE', 'PRY', 'LDO', 'FCT', 'MONC', 'MC', 'KER', 'RMS', 'BABA', 'JD', 'CAT', 'DE', 'BA', 'AIR', 'VW', 'BMW', 'MBG', 'P911'].includes(baseSym) ||
    /\b(STELLANTIS|FERRARI|LEONARDO|PRYSMIAN|FINCANTIERI|MONCLER|LVMH|HERMES|AUTO|MOTORS?|MINING|STEEL|AIRLINES|INDUSTRIAL)\b/i.test(identityText)
  ) {
    scores.CICLICO += 2.5;
  }

  // Deterministic tie-break order: VALUE, FINANCIAL_SERVICES, GROWTH, DIFENSIVO, CICLICO
  const order = ['VALUE', 'FINANCIAL_SERVICES', 'GROWTH', 'DIFENSIVO', 'CICLICO'];
  let best = 'VALUE';
  let bestScore = -Infinity;
  for (const cat of order) {
    if (scores[cat] > bestScore) {
      bestScore = scores[cat];
      best = cat;
    }
  }

  return {
    category: best,
    reason: reasons.length > 0 ? reasons.join(', ') : 'Classificazione automatica su profilo titolo'
  };
}

/**
 * Resolves the effective equity style category + source ('AUTO'|'MANUAL') for an asset row,
 * honoring MANUAL overrides and returning null for non-equity assets.
 *
 * @param {object} asset
 * @param {object|null} [fundamentals=null]
 * @returns {{ equityCategory: string|null, equityCategorySource: 'AUTO'|'MANUAL'|null, equityCategoryReason: string|null }}
 */
function resolveEffectiveEquityCategory(asset, fundamentals = null) {
  if (!asset || !isEquityAssetType(asset.type, asset.ticker, asset.name)) {
    return { equityCategory: null, equityCategorySource: null, equityCategoryReason: null };
  }

  const storedCat = normalizeEquityStyleCategory(asset.equityCategory);
  const storedSrc = String(asset.equityCategorySource || '').trim().toUpperCase() === 'MANUAL' ? 'MANUAL' : 'AUTO';

  if (storedSrc === 'MANUAL' && storedCat) {
    return {
      equityCategory: storedCat,
      equityCategorySource: 'MANUAL',
      equityCategoryReason: 'Impostata manualmente'
    };
  }

  const classified = classifyEquityStyleCategory({
    type: asset.type,
    ticker: asset.ticker,
    name: asset.name,
    sector: (fundamentals?.sector && fundamentals.sector !== 'N/D') ? fundamentals.sector : asset.sector,
    industry: (fundamentals?.industry && fundamentals.industry !== 'N/D') ? fundamentals.industry : asset.industry,
    pe: asset.pe,
    trailingPE: fundamentals?.trailingPE ?? asset.pe,
    forwardPE: fundamentals?.forwardPE ?? asset.forwardPE,
    pegRatio: fundamentals?.pegRatio ?? null,
    priceToBook: fundamentals?.priceToBook ?? null,
    dividendYield: asset.dividendYield || fundamentals?.dividendYield || null,
    beta: fundamentals?.beta ?? asset.beta,
    revenueHistory: fundamentals?.revenueHistory || null
  });

  return {
    equityCategory: classified.category,
    equityCategorySource: 'AUTO',
    equityCategoryReason: classified.reason
  };
}

module.exports = {
  EQUITY_STYLE_CATEGORIES,
  EQUITY_STYLE_LABELS,
  normalizeEquityStyleCategory,
  isEquityAssetType,
  classifyEquityStyleCategory,
  resolveEffectiveEquityCategory
};
