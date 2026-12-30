/**
 * Financial & Taxonomic Constants for FolioTrack
 */

const GICS_SECTORS = [
  'Information Technology',
  'Financials',
  'Health Care',
  'Consumer Discretionary',
  'Consumer Staples',
  'Industrials',
  'Energy',
  'Utilities',
  'Materials',
  'Real Estate',
  'Communication Services'
];

const MANUAL_ASSET_TYPES = [
  'DEPOSITO_VINCOLATO',
  'BUONO_POSTALE',
  'TFR',
  'FONDO_PENSIONE'
];

const ASSET_TYPES = [
  'EQUITY',
  'ETF',
  'BOND',
  'CRYPTO',
  'COMMODITY',
  'MUTUAL_FUND',
  'CASH',
  ...MANUAL_ASSET_TYPES
];

/**
 * Normalizes an asset type string (handles space/underscore variants, ticker heuristics, and name heuristics).
 *
 * @param {string} [type]
 * @param {string} [ticker]
 * @param {string} [name]
 * @returns {string}
 */
function normalizeAssetType(type, ticker = '', name = '') {
  const tick = String(ticker || '').trim().toUpperCase();
  const nam = String(name || '').trim().toUpperCase();

  if (
    tick.startsWith('CD_') || tick.startsWith('CD-') || tick.includes('IFIS') || tick.includes('RENDIMAX') || tick.includes('DEPOSIT') ||
    nam.includes('CONTO DEPOSITO') || nam.includes('DEPOSITO VINCOLATO') || nam.includes('IFIS') || nam.includes('RENDIMAX')
  ) {
    return 'DEPOSITO_VINCOLATO';
  }
  if (
    tick.startsWith('BP_') || tick.startsWith('BP-') || tick.startsWith('BFP') || tick.includes('BUONO') || tick.includes('POSTAL') || tick.includes('POSTE') ||
    nam.includes('BUONO') || nam.includes('BFP') || nam.includes('POSTAL') || nam.includes('POSTE') || nam.includes('FRUTTIFER')
  ) {
    return 'BUONO_POSTALE';
  }
  if (
    tick === 'TFR' || tick.startsWith('TFR') || tick.includes('TFR') ||
    nam.includes('TFR') || nam.includes('TRATTAMENTO FINE RAPPORTO') || nam.includes('LIQUIDAZIONE')
  ) {
    return 'TFR';
  }
  if (
    tick.includes('PENSIONE') || tick.includes('FONDO_PENS') || tick.includes('PREVIDENZA') || tick.includes('COMETA') || tick.includes('FONTE') || tick.includes('FONDPOSTE') ||
    nam.includes('PENSIONE') || nam.includes('PREVIDENZA') || nam.includes('FONDO PENSIONE') || nam.includes('COMETA') || nam.includes('FONTE')
  ) {
    return 'FONDO_PENSIONE';
  }

  if (!type) return 'EQUITY';
  const clean = String(type).trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (['DEPOSITO_VINCOLATO', 'DEPOSITO', 'CONTO_DEPOSITO', 'TIME_DEPOSIT', 'DEPOSITI_VINCOLATI', 'DEPOSITI'].includes(clean)) {
    return 'DEPOSITO_VINCOLATO';
  }
  if (['BUONO_POSTALE', 'BUONI_POSTALI', 'POSTAL_BOND', 'BFP', 'BUONO', 'BUONI'].includes(clean)) {
    return 'BUONO_POSTALE';
  }
  if (clean === 'TFR') {
    return 'TFR';
  }
  if (['FONDO_PENSIONE', 'FONDI_PENSIONE', 'PENSION_FUND', 'PREVIDENZA', 'PENSIONE'].includes(clean)) {
    return 'FONDO_PENSIONE';
  }
  return clean;
}

/**
 * Checks whether an asset type (or ticker/name) is a manual, non-realtime monitored type
 * (Deposito Vincolato, Buono Postale, TFR, Fondo Pensione).
 *
 * @param {string} [type]
 * @param {string} [ticker]
 * @param {string} [name]
 * @returns {boolean}
 */
function isManualAssetType(type, ticker = '', name = '') {
  const norm = normalizeAssetType(type, ticker, name);
  return MANUAL_ASSET_TYPES.includes(norm);
}

/**
 * Checks whether an asset represents liquidity / cash instruments (including DEPOSITO_VINCOLATO).
 *
 * @param {string} [type]
 * @param {string} [ticker]
 * @param {string} [name]
 * @returns {boolean}
 */
function isLiquidityAssetType(type, ticker = '', name = '') {
  const norm = normalizeAssetType(type, ticker, name);
  const tick = String(ticker || '').trim().toUpperCase();
  const nam = String(name || '').trim().toUpperCase();
  return (
    norm === 'DEPOSITO_VINCOLATO' ||
    norm === 'CASH' ||
    norm === 'LIQUIDITA' ||
    tick.startsWith('CD_') ||
    tick.startsWith('CD-') ||
    tick.includes('IFIS') ||
    tick.includes('RENDIMAX') ||
    nam.includes('CONTO DEPOSITO') ||
    nam.includes('DEPOSITO VINCOLATO') ||
    nam.includes('IFIS')
  );
}

/**
 * Returns the macro asset class ('LIQUIDITA', 'AZIONARIO', 'OBBLIGAZIONARIO', 'ORO', 'CRYPTO')
 *
 * @param {string} [type]
 * @param {string} [ticker]
 * @param {string} [name]
 * @returns {'LIQUIDITA' | 'AZIONARIO' | 'OBBLIGAZIONARIO' | 'ORO' | 'CRYPTO'}
 */
function getMacroAssetClass(type, ticker = '', name = '') {
  if (isLiquidityAssetType(type, ticker, name)) {
    return 'LIQUIDITA';
  }
  const norm = normalizeAssetType(type, ticker, name);
  if (norm === 'BOND' || norm === 'BUONO_POSTALE' || norm === 'TFR' || norm === 'FONDO_PENSIONE') {
    return 'OBBLIGAZIONARIO';
  }
  if (norm === 'COMMODITY') {
    return 'ORO';
  }
  if (norm === 'CRYPTO') {
    return 'CRYPTO';
  }
  return 'AZIONARIO';
}

/**
 * Returns human-readable Italian label for an asset type.
 *
 * @param {string} [type]
 * @returns {string}
 */
function getAssetTypeLabel(type) {
  const norm = normalizeAssetType(type);
  switch (norm) {
    case 'DEPOSITO_VINCOLATO': return 'Conto Deposito';
    case 'BUONO_POSTALE': return 'Buono Postale';
    case 'TFR': return 'TFR';
    case 'FONDO_PENSIONE': return 'Fondo Pensione';
    case 'EQUITY': return 'Azioni';
    case 'ETF': return 'ETF';
    case 'BOND': return 'Obbligazioni';
    case 'COMMODITY': return 'Materie Prime';
    case 'CRYPTO': return 'Criptovalute';
    case 'CASH': return 'Liquidità';
    case 'MUTUAL_FUND': return 'Fondo Comune';
    default: return String(type);
  }
}

/**
 * Checks whether an asset is a monetary / liquidity / overnight ETF.
 *
 * @param {string} [type]
 * @param {string} [ticker]
 * @param {string} [name]
 * @param {string} [sector]
 * @returns {boolean}
 */
function isMonetaryEtf(type, ticker = '', name = '', sector = '') {
  const norm = normalizeAssetType(type, ticker, name);
  if (norm !== 'ETF') return false;
  const tick = String(ticker || '').trim().toUpperCase();
  const nam = String(name || '').trim().toUpperCase();
  const sec = String(sector || '').trim().toUpperCase();
  const combined = `${tick} ${nam}`;

  return (
    sec === 'MONEY MARKET' ||
    tick === 'XEON' || tick.startsWith('XEON.') ||
    tick === 'C3M' || tick.startsWith('C3M.') ||
    tick === 'SMART' || tick.startsWith('SMART.') ||
    tick === 'LEON' || tick.startsWith('LEON.') ||
    /(?:MONETAR|OVERNIGHT|MONEY\s*MARKET|RATE\s*SWAP|LIQUIDIT|ESTR|EURIBOR|FED\s*FUND)/i.test(combined)
  );
}

/**
 * Resolves the default riskCategory ('LOW' | 'MEDIUM' | 'HIGH') for an asset.
 * Conto Deposito (CD_*), Buono Postale (BP_*), Cash, Bond, TFR, Fondo Pensione
 * and Monetary ETFs are classified with 'LOW' risk.
 *
 * @param {string} [type]
 * @param {string} [ticker]
 * @param {string} [name]
 * @param {string} [sector]
 * @returns {'LOW' | 'MEDIUM' | 'HIGH'}
 */
function getDefaultRiskCategory(type, ticker = '', name = '', sector = '') {
  const norm = normalizeAssetType(type, ticker, name);
  if (
    norm === 'DEPOSITO_VINCOLATO' ||
    norm === 'BUONO_POSTALE' ||
    norm === 'TFR' ||
    norm === 'FONDO_PENSIONE' ||
    norm === 'CASH' ||
    norm === 'LIQUIDITA' ||
    norm === 'BOND' ||
    isMonetaryEtf(norm, ticker, name, sector)
  ) {
    return 'LOW';
  }
  return 'MEDIUM';
}

const PORTFOLIO_TYPES = [
  'Investimento',
  'Pensione',
  'TFR',
  'Trading',
  'Liquidità'
];

const TRANSACTION_TYPES = [
  'BUY',
  'SELL',
  'DIVIDEND',
  'INTEREST',
  'DEPOSIT',
  'WITHDRAWAL',
  'TRANSFER',
  'SPLIT',
  'FEE',
  'TAX'
];

const RISK_CATEGORIES = ['LOW', 'MEDIUM', 'HIGH'];

const EQUITY_STYLE_CATEGORIES = ['DIFENSIVO', 'GROWTH', 'VALUE', 'FINANCIAL_SERVICES', 'GARP_QUALITY', 'CICLICO'];

/**
 * Normalizes an equity style category string into one of:
 * 'DIFENSIVO' | 'GROWTH' | 'VALUE' | 'FINANCIAL_SERVICES' | 'GARP_QUALITY' | 'CICLICO' | null
 *
 * @param {string} [val]
 * @returns {'DIFENSIVO'|'GROWTH'|'VALUE'|'FINANCIAL_SERVICES'|'GARP_QUALITY'|'CICLICO'|null}
 */
function normalizeEquityStyleCategory(val) {
  if (!val) return null;
  const clean = String(val).trim().toUpperCase().replace(/[\s\-/]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
  if (['DIFENSIVO', 'DIFENSIVI', 'DEFENSIVE', 'DEFENSIVO'].includes(clean)) return 'DIFENSIVO';
  if (['GROWTH', 'CRESCITA'].includes(clean)) return 'GROWTH';
  if (['FINANCIAL_SERVICES', 'FINANCIAL', 'FINANCIALS', 'FINANCE', 'FINANZIARIO', 'FINANZIARI', 'FINTECH', 'BANCHE', 'BANCA', 'BANK', 'ASSICURAZIONI'].includes(clean)) {
    return 'FINANCIAL_SERVICES';
  }
  if (['GARP_QUALITY', 'GARP', 'QUALITY', 'QUALITY_COMPOUNDER', 'GARP_QUALITY_COMPOUNDER', 'COMPOUNDER'].includes(clean)) {
    return 'GARP_QUALITY';
  }
  if (['VALUE', 'VALORE'].includes(clean)) return 'VALUE';
  if (['CICLICO', 'CICLICI', 'CYCLICAL', 'CYCLICALS'].includes(clean)) return 'CICLICO';
  return null;
}

/**
 * Checks whether an asset represents an individual equity / stock
 * (excludes ETF, BOND, CRYPTO, COMMODITY, CASH, MUTUAL_FUND and manual non-equity instruments).
 *
 * @param {string} [type]
 * @param {string} [ticker]
 * @param {string} [name]
 * @returns {boolean}
 */
function isEquityAssetType(type, ticker = '', name = '') {
  const tick = String(ticker || '').trim().toUpperCase();
  if (
    tick === 'CASH' || tick.startsWith('$CASH') || tick === 'EUR' || tick === 'USD' ||
    tick.endsWith('=X') || tick.endsWith('=F') || tick.startsWith('^')
  ) {
    return false;
  }
  const norm = normalizeAssetType(type, ticker, name);
  return norm === 'EQUITY' || norm === 'STOCK';
}

const CURRENCIES = ['EUR', 'USD', 'CHF', 'GBP'];

const REGIONS = [
  'Europe',
  'Americas',
  'Asia',
  'Emerging Markets',
  'Global'
];

/**
 * Returns the trading date string (YYYY-MM-DD) in Europe/Rome timezone.
 *
 * @param {Date} [date=new Date()]
 * @returns {string}
 */
function getTradingDateStr(date = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Rome',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(date);
  } catch {
    return date.toISOString().split('T')[0];
  }
}

/**
 * Computes the start date string (YYYY-MM-DD in Europe/Rome) for a given period label.
 *
 * @param {string} [period='1M']
 * @param {Date} [refDate=new Date()]
 * @returns {string}
 */
function getPeriodStartDateStr(period = '1M', refDate = new Date()) {
  const p = String(period || '1M').toUpperCase().trim();
  const d = new Date(refDate.getTime());
  if (p === '1W' || p === '5D') {
    d.setDate(d.getDate() - 7);
  } else if (p === '1M') {
    d.setMonth(d.getMonth() - 1);
  } else if (p === '3M') {
    d.setMonth(d.getMonth() - 3);
  } else if (p === '6M') {
    d.setMonth(d.getMonth() - 6);
  } else if (p === '1Y') {
    d.setFullYear(d.getFullYear() - 1);
  } else if (p === '3Y') {
    d.setFullYear(d.getFullYear() - 3);
  } else if (p === '5Y') {
    d.setFullYear(d.getFullYear() - 5);
  } else if (p === 'YTD') {
    const romeToday = getTradingDateStr(refDate);
    return `${romeToday.slice(0, 4)}-01-01`;
  } else if (p === 'MAX' || p === 'ALL') {
    return '1970-01-01';
  } else {
    d.setMonth(d.getMonth() - 1);
  }
  return getTradingDateStr(d);
}

module.exports = {
  GICS_SECTORS,
  ASSET_TYPES,
  MANUAL_ASSET_TYPES,
  normalizeAssetType,
  isManualAssetType,
  isLiquidityAssetType,
  isMonetaryEtf,
  getDefaultRiskCategory,
  getMacroAssetClass,
  getAssetTypeLabel,
  getTradingDateStr,
  getPeriodStartDateStr,
  PORTFOLIO_TYPES,
  TRANSACTION_TYPES,
  RISK_CATEGORIES,
  EQUITY_STYLE_CATEGORIES,
  normalizeEquityStyleCategory,
  isEquityAssetType,
  CURRENCIES,
  REGIONS
};

