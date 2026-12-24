/**
 * Deterministic Waterfall Equity Style Classifier for FolioTrack
 * Classifies individual equity stocks (and ONLY equities) into:
 * - FINANCIAL_SERVICES
 * - GROWTH
 * - CICLICO
 * - DIFENSIVO
 * - GARP_QUALITY
 * - VALUE
 *
 * Uses a deterministic priority cascade (overrides -> REIT -> strict financial regime ->
 * pre-profit/biotech/hyper-growth -> hard cyclicals -> defensive guardrails ->
 * quantitative GARP/Growth/Value scoring).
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
  GARP_QUALITY: 'GARP / Quality',
  CICLICO: 'Ciclico'
};

const TRUE_FINANCIAL_INDUSTRIES = new Set([
  'banks - regional',
  'banks - diversified',
  'insurance - diversified',
  'insurance - life',
  'insurance - property & casualty',
  'insurance - reinsurance',
  'insurance - specialty',
  'insurance brokers',
  'asset management',
  'capital markets',
  'mortgage finance',
  'financial conglomerates'
]);

const CORPORATE_FINTECH_INDUSTRIES = new Set([
  'credit services',
  'financial data & stock exchanges',
  'software - infrastructure'
]);

const HARD_CYCLICAL_INDUSTRIES = new Set([
  'semiconductors',
  'semiconductor equipment & materials',
  'auto manufacturers',
  'auto parts',
  'auto & truck dealerships',
  'steel',
  'aluminum',
  'copper',
  'other industrial metals & mining',
  'gold',
  'silver',
  'coking coal',
  'thermal coal',
  'chemicals',
  'specialty chemicals',
  'agricultural inputs',
  'building materials',
  'lumber & wood production',
  'airlines',
  'marine shipping',
  'oil & gas e&p',
  'oil & gas equipment & services',
  'oil & gas refining & marketing',
  'oil & gas drilling',
  'residential construction',
  'farm & heavy construction machinery',
  'resorts & casinos',
  'travel services',
  'recreational vehicles'
]);

const LUXURY_COMPOUNDER_INDUSTRIES = new Set(['luxury goods']);

const DEFENSIVE_SECTORS = new Set(['utilities', 'consumer defensive']);

const DEFENSIVE_HEALTHCARE_INDUSTRIES = new Set([
  'drug manufacturers - general',
  'drug manufacturers - specialty & generic',
  'healthcare plans',
  'medical distribution',
  'medical care facilities',
  'medical instruments & supplies',
  'medical devices',
  'diagnostics & research'
]);

const DEFENSIVE_TELECOM_INDUSTRIES = new Set(['telecom services']);

const SEMICONDUCTOR_SYMBOLS = new Set([
  'STM', 'STMMI', 'STMPA', 'MU', 'NVDA', 'AMD', 'INTC', 'ASML', '1ASML', 'TSM',
  'AVGO', 'QCOM', 'TXN', 'NXPI', 'ON', 'ADI', 'MCHP', 'MRVL', 'AMAT', 'LRCX',
  'KLAC', 'IFX', 'IFNNY', 'TPRO', 'SWKS', 'QRVO', 'MPWR', 'ARM', 'SNPS', 'CDNS',
  'GFS', 'UMC', 'SLAB', 'WOLF', 'SOXX', 'ALGM'
]);

const DEFAULT_OVERRIDES = {
  RACE: ['GARP_QUALITY', 'Override: lusso a moat elevato (non auto ciclica standard)'],
  'RACE.MI': ['GARP_QUALITY', 'Override: lusso a moat elevato (non auto ciclica standard)'],
  'RMS.PA': ['GARP_QUALITY', 'Override: ultra-lusso compounder'],
  'MC.PA': ['GARP_QUALITY', 'Override: leader lusso diversificato'],
  V: ['GARP_QUALITY', 'Override: circuito pagamenti capital-light'],
  MA: ['GARP_QUALITY', 'Override: circuito pagamenti capital-light'],
  SPGI: ['GARP_QUALITY', 'Override: dati finanziari e rating ad alto ROIC'],
  MCO: ['GARP_QUALITY', 'Override: agenzia rating oligopolistica']
};

function isValidNum(val) {
  if (val === null || val === undefined || val === '') return false;
  const n = Number(val);
  return isFinite(n) && !Number.isNaN(n);
}

/**
 * Normalizes any percentage field into canonical 0-100 scale before constructing the classification snapshot.
 * Handles mixed feeds: Yahoo Finance ratios (e.g. 0.1469 -> 14.69) and Finviz/DB values (14.69 -> 14.69).
 *
 * @param {number|string|null|undefined} val
 * @param {{ kind?: 'ratio'|'profitability_auto'|'direct' }} [options={}]
 * @returns {number|null}
 */
function normalizePercentageTo100(val, { kind = 'ratio' } = {}) {
  if (!isValidNum(val)) return null;
  const n = Number(val);
  if (kind === 'direct') return n;
  if (kind === 'profitability_auto') {
    return (Math.abs(n) > 0 && Math.abs(n) < 1) ? Number((n * 100).toFixed(4)) : n;
  }
  return Math.abs(n) <= 2 ? Number((n * 100).toFixed(4)) : n;
}

/**
 * Normalizes Yahoo Finance and GICS sector names into canonical lowercase Yahoo-style keys.
 */
function normalizeSectorKey(rawSector) {
  const s = String(rawSector || '').trim().toLowerCase();
  if (!s) return '';
  const aliases = {
    'information technology': 'technology',
    'financials': 'financial services',
    'health care': 'healthcare',
    'consumer discretionary': 'consumer cyclical',
    'consumer staples': 'consumer defensive',
    'materials': 'basic materials'
  };
  return aliases[s] || s;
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

function extractWaterfallSnapshot(input = {}) {
  const rawPeFwd = input.peForward ?? input.pe_forward ?? input.forwardPE;
  const rawPeTrail = input.peTrailing ?? input.pe_trailing ?? input.trailingPE ?? input.pe;
  const peForward = isValidNum(rawPeFwd) ? Number(rawPeFwd) : null;
  const peTrailing = isValidNum(rawPeTrail) ? Number(rawPeTrail) : null;

  const ps = isValidNum(input.ps ?? input.priceToSales) ? Number(input.ps ?? input.priceToSales) : null;
  const pb = isValidNum(input.pb ?? input.priceToBook) ? Number(input.pb ?? input.priceToBook) : null;
  const evEbitda = isValidNum(input.evEbitda ?? input.ev_ebitda ?? input.enterpriseToEbitda)
    ? Number(input.evEbitda ?? input.ev_ebitda ?? input.enterpriseToEbitda)
    : null;

  let revGrowthYoY = normalizePercentageTo100(input.revGrowthYoY ?? input.rev_growth_yoy, { kind: 'direct' });
  if (revGrowthYoY === null && isValidNum(input.revenueGrowth)) {
    revGrowthYoY = normalizePercentageTo100(input.revenueGrowth, { kind: 'ratio' });
  }
  if (revGrowthYoY === null) {
    revGrowthYoY = computeRevenueCagrPct(input.revenueHistory);
  }

  const grossMargin = normalizePercentageTo100(input.grossMargin ?? input.gross_margin, { kind: 'profitability_auto' })
    ?? normalizePercentageTo100(input.grossMargins, { kind: 'ratio' });
  const operatingMargin = normalizePercentageTo100(input.operatingMargin ?? input.operating_margin, { kind: 'profitability_auto' })
    ?? normalizePercentageTo100(input.operatingMargins, { kind: 'ratio' });
  const profitMargin = normalizePercentageTo100(input.profitMargin ?? input.profit_margin, { kind: 'profitability_auto' })
    ?? normalizePercentageTo100(input.profitMargins, { kind: 'ratio' });
  const roe = normalizePercentageTo100(input.roe, { kind: 'profitability_auto' })
    ?? normalizePercentageTo100(input.returnOnEquity, { kind: 'ratio' });
  const roic = normalizePercentageTo100(input.roic, { kind: 'profitability_auto' })
    ?? normalizePercentageTo100(input.returnOnInvestedCapital, { kind: 'ratio' });

  const fcf = isValidNum(input.fcf ?? input.freeCashflow) ? Number(input.fcf ?? input.freeCashflow) : null;
  const netIncome = isValidNum(input.netIncome ?? input.net_income) ? Number(input.netIncome ?? input.net_income) : null;
  const epsForward = isValidNum(input.epsForward ?? input.eps_forward ?? input.forwardEps)
    ? Number(input.epsForward ?? input.eps_forward ?? input.forwardEps)
    : null;

  let netDebtEbitda = isValidNum(input.netDebtEbitda ?? input.net_debt_ebitda)
    ? Number(input.netDebtEbitda ?? input.net_debt_ebitda)
    : null;
  if (netDebtEbitda === null && isValidNum(input.totalDebt) && isValidNum(input.totalCash) && isValidNum(input.ebitda) && Number(input.ebitda) > 0) {
    netDebtEbitda = (Number(input.totalDebt) - Number(input.totalCash)) / Number(input.ebitda);
  }

  const dividendYield = normalizePercentageTo100(input.dividendYield ?? input.dividend_yield, { kind: 'direct' });
  let fcfYield = normalizePercentageTo100(input.fcfYield ?? input.fcf_yield, { kind: 'direct' });
  if (fcfYield === null && fcf !== null && isValidNum(input.marketCap) && Number(input.marketCap) > 0) {
    fcfYield = (fcf / Number(input.marketCap)) * 100;
  }

  const beta = isValidNum(input.beta) ? Number(input.beta) : null;
  const numSessions = isValidNum(input.numSessions ?? input.num_sessions ?? input.quotesCount)
    ? Number(input.numSessions ?? input.num_sessions ?? input.quotesCount)
    : null;

  return {
    ticker: String(input.ticker || '').trim().toUpperCase(),
    name: String(input.name || '').trim(),
    type: input.type || 'EQUITY',
    rawSector: String(input.sector || '').trim(),
    rawIndustry: String(input.industry || '').trim(),
    sector: normalizeSectorKey(input.sector),
    industry: String(input.industry || '').trim().toLowerCase(),
    peTrailing,
    peForward,
    peEffective: peForward !== null ? peForward : peTrailing,
    ps,
    pb,
    evEbitda,
    revGrowthYoY,
    grossMargin,
    operatingMargin,
    profitMargin,
    roe,
    roic,
    fcf,
    netIncome,
    epsForward,
    netDebtEbitda,
    dividendYield,
    fcfYield,
    beta,
    numSessions
  };
}

function classifyEquityStyleCategory(input = {}) {
  const { type = 'EQUITY', ticker = '', name = '' } = input || {};
  if (!isEquityAssetType(type, ticker, name)) {
    return { category: null, reason: 'Non azionario', note: 'Non azionario', flags: [] };
  }

  const s = extractWaterfallSnapshot(input);
  const tickerKey = s.ticker;
  const baseSym = tickerKey.split('.')[0];
  const identityText = `${s.ticker} ${s.name}`;
  const flags = [];

  // 0. Override manuale / eccezioni strutturali note
  const activeOverrides = { ...DEFAULT_OVERRIDES, ...(input.overrides || {}) };
  if (activeOverrides[tickerKey]) {
    const [cat, reason] = Array.isArray(activeOverrides[tickerKey])
      ? activeOverrides[tickerKey]
      : [activeOverrides[tickerKey].category, activeOverrides[tickerKey].note || activeOverrides[tickerKey].reason];
    const normCat = normalizeEquityStyleCategory(cat) || 'GARP_QUALITY';
    return { category: normCat, reason, note: reason, flags: ['manual_override'] };
  }

  if (s.numSessions !== null && s.numSessions < 60) {
    flags.push('recent_ipo');
  }

  // 1. REAL ESTATE / REIT -> DIFENSIVO con flag FFO/AFFO
  if (s.sector === 'real estate' || s.industry.includes('reit')) {
    flags.push('is_reit_use_ffo_warning');
    const note = `Automatica: Real Estate/REIT (${s.rawIndustry || s.rawSector}) — richiede verifica FFO/AFFO`;
    return { category: 'DIFENSIVO', reason: note, note, flags };
  }

  // 2. FINANCIAL SERVICES (regime contabile bancario/assicurativo)
  const isCorporateFintechName = /\b(PAYPAL|VISA|MASTERCARD|FISERV|FIS|GLOBAL PAYMENTS|ADYEN|STRIPE|BLOCK|SQUARE|NEXI|S&P GLOBAL|MOODY)\b/i.test(identityText);
  const isTrueFinancial = (
    TRUE_FINANCIAL_INDUSTRIES.has(s.industry) ||
    (
      s.sector === 'financial services' &&
      !CORPORATE_FINTECH_INDUSTRIES.has(s.industry) &&
      (
        /\b(bank|insur|asset management|capital markets|mortgage)/i.test(s.industry) ||
        (!s.industry && !isCorporateFintechName)
      )
    )
  );
  if (isTrueFinancial) {
    const reasons = [`settore finanziario regolamentato (${s.rawIndustry || s.rawSector})`];
    if (s.peEffective !== null) reasons.push(`P/E ${s.peForward !== null ? 'fwd ' : ''}${s.peEffective.toFixed(1)}x`);
    if (s.dividendYield !== null && s.dividendYield >= 3.0) reasons.push(`yield ${s.dividendYield.toFixed(1)}%`);
    const note = `Automatica: ${reasons.join(', ')}`;
    return { category: 'FINANCIAL_SERVICES', reason: note, note, flags };
  }

  // 3. GROWTH PURO (Pre-profit, Biotech, IPO hyper-multiple, Hyper-growth)
  const isBiotech = s.industry.includes('biotechnology');
  const isPreProfit = (
    (s.epsForward !== null && s.epsForward <= 0) ||
    (s.netIncome !== null && s.netIncome < 0 && !(s.epsForward !== null && s.epsForward > 0))
  );
  const isHyperMultiple = (s.ps !== null && s.ps >= 12.0) || (s.peForward !== null && s.peForward >= 45.0);
  const isHyperGrowth = s.revGrowthYoY !== null && s.revGrowthYoY >= 25.0;

  if (isBiotech) {
    const note = 'Automatica: settore Biotechnology (profilo pipeline/R&D, non difensivo)';
    return { category: 'GROWTH', reason: note, note, flags };
  }

  if (isPreProfit && (['technology', 'communication services', 'healthcare'].includes(s.sector) || isHyperMultiple || flags.includes('recent_ipo'))) {
    const reasons = [`titolo pre-profit in ${s.rawSector || 'tech/growth'}`];
    if (s.ps !== null) reasons.push(`P/S ${s.ps.toFixed(1)}x`);
    if (flags.includes('recent_ipo')) reasons.push(`storico breve (${s.numSessions} sedute)`);
    const note = `Automatica: ${reasons.join(', ')}`;
    return { category: 'GROWTH', reason: note, note, flags };
  }

  if (isHyperGrowth && !HARD_CYCLICAL_INDUSTRIES.has(s.industry) && !['energy', 'basic materials'].includes(s.sector)) {
    // Guardrail: low P/E (< 10x) + high Dividend Yield (> 5%) is NOT hyper-growth (typically M&A/inorganic revenue jump or banking/value hybrid)
    const isLowPeHighYieldValueTrapGuard = (
      s.peEffective !== null && s.peEffective > 0 && s.peEffective < 10.0 &&
      s.dividendYield !== null && s.dividendYield > 5.0
    );
    if (isLowPeHighYieldValueTrapGuard) {
      flags.push('inorganic_growth_value_yield_guardrail');
      const isFinancialHybrid = (
        s.sector === 'financial services' ||
        s.industry === 'credit services' ||
        /\b(BANK|KASPI|KSPI|LENDING|CREDITO|FINANC)\b/i.test(identityText)
      );
      if (isFinancialHybrid) {
        const note = `Automatica: profilo finanziario/pagamenti a multipli compressi (P/E ${s.peEffective.toFixed(1)}x, Yield ${s.dividendYield.toFixed(1)}%) — esclusa da hyper-growth nonostante ricavi YoY +${s.revGrowthYoY.toFixed(1)}%`;
        return { category: 'FINANCIAL_SERVICES', reason: note, note, flags };
      }
      const note = `Automatica: multipli Value compressi con dividendo elevato (P/E ${s.peEffective.toFixed(1)}x, Yield ${s.dividendYield.toFixed(1)}%) — esclusa da hyper-growth nonostante ricavi YoY +${s.revGrowthYoY.toFixed(1)}%`;
      return { category: 'VALUE', reason: note, note, flags };
    }

    const note = `Automatica: hyper-growth (ricavi YoY +${s.revGrowthYoY.toFixed(1)}%, ${s.rawIndustry || s.rawSector})`;
    return { category: 'GROWTH', reason: note, note, flags };
  }

  // 4. CICLICO (Semiconduttori, Auto, Materie Prime, Industriali ciclici)
  const isIntegratedMajor = (
    s.industry === 'oil & gas integrated' ||
    (s.sector === 'energy' && ['ENI', 'XOM', 'CVX', 'TTE', 'SHEL', 'BP'].includes(baseSym))
  );
  if (isIntegratedMajor) {
    if ((s.beta === null || s.beta < 1.15) && (s.peEffective !== null && s.peEffective <= 13.0)) {
      const note = `Automatica: Oil & Gas integrato a multipli contenuti (P/E ${s.peEffective.toFixed(1)}x${s.beta !== null ? `, Beta ${s.beta.toFixed(2)}` : ''})`;
      return { category: 'VALUE', reason: note, note, flags };
    }
    const note = `Automatica: Oil & Gas integrato esposto al ciclo energetico (${s.rawIndustry || s.rawSector})`;
    return { category: 'CICLICO', reason: note, note, flags };
  }

  const isSemiconductorFallback = (
    SEMICONDUCTOR_SYMBOLS.has(baseSym) ||
    /\b(SEMICONDUCTOR|MICRON|STMICRO|INFINEON|TECHNOPROBE|ASML|NVIDIA|ADVANCED MICRO)\b/i.test(identityText)
  );
  if (HARD_CYCLICAL_INDUSTRIES.has(s.industry) || ['basic materials', 'energy'].includes(s.sector) || isSemiconductorFallback) {
    const reasons = [`industria ciclica (${s.rawIndustry || s.rawSector || baseSym})`];
    if (s.beta !== null && s.beta >= 1.4) reasons.push(`beta elevato (${s.beta.toFixed(2)})`);
    const note = `Automatica: ${reasons.join(', ')}`;
    return { category: 'CICLICO', reason: note, note, flags };
  }

  if (s.sector === 'consumer cyclical' || s.sector === 'industrials') {
    const isQualityCompounder = (
      LUXURY_COMPOUNDER_INDUSTRIES.has(s.industry) ||
      (
        (s.operatingMargin !== null && s.operatingMargin >= 18.0) &&
        ((s.roic !== null && s.roic >= 15.0) || (s.roe !== null && s.roe >= 20.0)) &&
        (s.beta === null || s.beta < 1.35)
      )
    );
    const isCyclicalIndustrialIdentity = (
      ['STLAM', 'STLA', 'PRY', 'LDO', 'FCT', 'BABA', 'JD', 'CAT', 'DE', 'BA', 'AIR', 'VW', 'BMW', 'MBG', 'P911'].includes(baseSym) ||
      /\b(STELLANTIS|LEONARDO|PRYSMIAN|FINCANTIERI|AUTO|MOTORS?|AIRLINES|MACHINERY|CONSTRUCTION)\b/i.test(identityText)
    );
    if (!isQualityCompounder && ((s.beta !== null && s.beta >= 1.25) || isCyclicalIndustrialIdentity)) {
      const note = `Automatica: settore ${s.rawSector} con sensibilità ciclica${s.beta !== null ? ` (Beta ${s.beta.toFixed(2)})` : ''}`;
      return { category: 'CICLICO', reason: note, note, flags };
    }
  }

  // 5. DIFENSIVO (Utilities, Consumer Staples, Big Pharma, Telco mature)
  const isDefensiveDomain = (
    DEFENSIVE_SECTORS.has(s.sector) ||
    DEFENSIVE_HEALTHCARE_INDUSTRIES.has(s.industry) ||
    DEFENSIVE_TELECOM_INDUSTRIES.has(s.industry) ||
    (!s.sector && !s.industry && ['ENEL', 'TRN', 'SRG', 'HER', 'A2A', 'IG', 'JNJ', 'PG', 'KO', 'PEP'].includes(baseSym))
  );
  if (isDefensiveDomain) {
    if (s.netDebtEbitda !== null && s.netDebtEbitda > 5.5 && s.sector !== 'utilities') {
      flags.push('high_leverage_downgraded_from_defensive');
      const note = `Automatica: settore ${s.rawSector || s.sector} ma leva elevata (Net Debt/EBITDA ${s.netDebtEbitda.toFixed(1)}x -> analisi Value)`;
      return { category: 'VALUE', reason: note, note, flags };
    }

    if (
      (s.revGrowthYoY !== null && s.revGrowthYoY >= 12.0) &&
      (s.peEffective !== null && s.peEffective >= 28.0) &&
      (s.operatingMargin !== null && s.operatingMargin >= 20.0)
    ) {
      const note = `Automatica: compounder in ${s.rawSector || s.sector} a crescita sostenuta (+${s.revGrowthYoY.toFixed(1)}%, P/E ${s.peEffective.toFixed(1)}x)`;
      return { category: 'GARP_QUALITY', reason: note, note, flags };
    }

    const reasons = [`settore difensivo (${s.rawIndustry || s.rawSector || baseSym})`];
    if (s.beta !== null) reasons.push(`Beta ${s.beta.toFixed(2)}`);
    if (s.dividendYield !== null && s.dividendYield >= 2.5) reasons.push(`Dividend Yield ${s.dividendYield.toFixed(1)}%`);
    const note = `Automatica: ${reasons.join(', ')}`;
    return { category: 'DIFENSIVO', reason: note, note, flags };
  }

  // 6. SCORING FINALE: GARP_QUALITY vs GROWTH vs VALUE (Corporate)
  let qualityScore = 0;
  let growthScore = 0;
  let valueScore = 0;

  const fcfConv = (s.fcf !== null && s.netIncome !== null && s.netIncome > 0)
    ? (s.fcf / s.netIncome) * 100.0
    : null;

  // Segnali Quality / Compounder
  if ((s.roic !== null && s.roic >= 15.0) || (s.roe !== null && s.roe >= 20.0)) qualityScore += 2;
  if (s.operatingMargin !== null && s.operatingMargin >= 18.0) qualityScore += 2;
  if (s.grossMargin !== null && s.grossMargin >= 45.0) qualityScore += 1;
  if (fcfConv !== null && fcfConv >= 75.0) qualityScore += 1;
  if (s.peEffective !== null && s.peEffective >= 15.0 && s.peEffective <= 38.0) qualityScore += 1;

  // Segnali Growth
  if (s.revGrowthYoY !== null && s.revGrowthYoY >= 15.0) growthScore += 2;
  if (s.peEffective !== null && s.peEffective > 35.0) growthScore += 2;
  if (s.ps !== null && s.ps >= 8.0) growthScore += 2;
  if (s.dividendYield !== null && s.dividendYield < 0.5) growthScore += 1;

  // Segnali Value
  if (s.peEffective !== null && s.peEffective > 0 && s.peEffective <= 14.5) valueScore += 3;
  if (s.evEbitda !== null && s.evEbitda > 0 && s.evEbitda <= 10.0) valueScore += 2;
  if (s.dividendYield !== null && s.dividendYield >= 3.0) valueScore += 1;
  if (s.fcfYield !== null && s.fcfYield >= 6.5) valueScore += 2;
  if (s.revGrowthYoY !== null && s.revGrowthYoY < 6.0) valueScore += 1;

  const scores = [
    { cat: 'GARP_QUALITY', score: qualityScore, priority: 3 },
    { cat: 'GROWTH', score: growthScore, priority: 2 },
    { cat: 'VALUE', score: valueScore, priority: 1 }
  ];
  scores.sort((a, b) => (b.score - a.score) || (b.priority - a.priority));
  const bestCat = scores[0].cat;

  if (bestCat === 'GROWTH' && growthScore > 0) {
    const note = `Automatica: profilo Growth (score G=${growthScore}/Q=${qualityScore}/V=${valueScore}, ${s.rawIndustry || s.rawSector})`;
    return { category: 'GROWTH', reason: note, note, flags };
  }

  if (bestCat === 'GARP_QUALITY' && qualityScore >= 3) {
    const note = `Automatica: Quality Compounder (margini/ROIC elevati, score Q=${qualityScore}/G=${growthScore}/V=${valueScore})`;
    return { category: 'GARP_QUALITY', reason: note, note, flags };
  }

  // Sparse Tech/Communication fallback before defaulting to Value when no value metrics are present
  if (
    valueScore === 0 &&
    qualityScore < 3 &&
    ['technology', 'communication services'].includes(s.sector) &&
    ((s.peEffective !== null && s.peEffective >= 20.0) || (s.revGrowthYoY !== null && s.revGrowthYoY >= 10.0))
  ) {
    const note = `Automatica: profilo Growth (${s.rawIndustry || s.rawSector}${s.peEffective ? `, P/E ${s.peEffective.toFixed(1)}x` : ''})`;
    return { category: 'GROWTH', reason: note, note, flags };
  }

  if (growthScore > valueScore) {
    const note = `Automatica: profilo Growth (score G=${growthScore}/Q=${qualityScore}/V=${valueScore}, ${s.rawIndustry || s.rawSector})`;
    return { category: 'GROWTH', reason: note, note, flags };
  }

  const note = `Automatica: profilo Value corporate (multipli contenuti, score V=${valueScore}/Q=${qualityScore}/G=${growthScore})`;
  return { category: 'VALUE', reason: note, note, flags };
}

/**
 * Resolves the effective equity style category + source ('AUTO'|'MANUAL') for an asset row,
 * honoring MANUAL overrides and returning null for non-equity assets.
 *
 * @param {object} asset
 * @param {object|null} [fundamentals=null]
 * @param {object} [extra={}]
 * @returns {{ equityCategory: string|null, equityCategorySource: 'AUTO'|'MANUAL'|null, equityCategoryReason: string|null, equityCategoryFlags: string[] }}
 */
function resolveEffectiveEquityCategory(asset, fundamentals = null, extra = {}) {
  if (!asset || !isEquityAssetType(asset.type, asset.ticker, asset.name)) {
    return { equityCategory: null, equityCategorySource: null, equityCategoryReason: null, equityCategoryFlags: [], manualOverride: false };
  }

  const storedCat = normalizeEquityStyleCategory(asset.equityCategory ?? asset.watchlistEquityCategory);
  const storedSrc = String(asset.equityCategorySource || '').trim().toUpperCase() === 'MANUAL' ? 'MANUAL' : 'AUTO';
  const hasManualFlag = Boolean(
    asset.manualOverride === 1 || asset.manualOverride === true ||
    asset.manual_override === 1 || asset.manual_override === true
  );

  if ((storedSrc === 'MANUAL' || hasManualFlag) && storedCat) {
    return {
      equityCategory: storedCat,
      equityCategorySource: 'MANUAL',
      equityCategoryReason: 'Impostata manualmente',
      equityCategoryFlags: ['manual_override'],
      manualOverride: true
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
    priceToSales: fundamentals?.priceToSales ?? asset.priceToSales ?? null,
    priceToBook: fundamentals?.priceToBook ?? asset.priceToBook ?? null,
    enterpriseToEbitda: fundamentals?.enterpriseToEbitda ?? asset.enterpriseToEbitda ?? null,
    revenueGrowth: fundamentals?.revenueGrowth ?? asset.revenueGrowth ?? null,
    revGrowthYoY: asset.revGrowthYoY ?? fundamentals?.revGrowthYoY ?? null,
    grossMargins: fundamentals?.grossMargins ?? null,
    grossMargin: asset.grossMargin ?? null,
    operatingMargins: fundamentals?.operatingMargins ?? null,
    operatingMargin: asset.operatingMargin ?? null,
    profitMargins: fundamentals?.profitMargins ?? null,
    profitMargin: asset.profitMargin ?? null,
    returnOnEquity: fundamentals?.returnOnEquity ?? null,
    roe: asset.roe ?? null,
    returnOnInvestedCapital: fundamentals?.returnOnInvestedCapital ?? null,
    roic: asset.roic ?? null,
    freeCashflow: fundamentals?.freeCashflow ?? null,
    fcf: asset.fcf ?? null,
    netIncome: fundamentals?.netIncome ?? asset.netIncome ?? null,
    forwardEps: fundamentals?.forwardEps ?? asset.forwardEps ?? null,
    epsForward: asset.epsForward ?? null,
    totalDebt: fundamentals?.totalDebt ?? null,
    totalCash: fundamentals?.totalCash ?? null,
    ebitda: fundamentals?.ebitda ?? null,
    netDebtEbitda: asset.netDebtEbitda ?? null,
    marketCap: fundamentals?.marketCap ?? null,
    fcfYield: asset.fcfYield ?? null,
    dividendYield: asset.dividendYield ?? fundamentals?.dividendYield ?? null,
    beta: fundamentals?.beta ?? asset.beta ?? null,
    revenueHistory: fundamentals?.revenueHistory ?? null,
    numSessions: asset.numSessions ?? extra?.numSessions ?? null
  });

  return {
    equityCategory: classified.category,
    equityCategorySource: 'AUTO',
    equityCategoryReason: classified.note || classified.reason,
    equityCategoryFlags: classified.flags || [],
    manualOverride: false
  };
}

module.exports = {
  EQUITY_STYLE_CATEGORIES,
  EQUITY_STYLE_LABELS,
  DEFAULT_OVERRIDES,
  normalizePercentageTo100,
  buildNormalizedStockSnapshot: extractWaterfallSnapshot,
  normalizeEquityStyleCategory,
  isEquityAssetType,
  classifyEquityStyleCategory,
  resolveEffectiveEquityCategory
};
