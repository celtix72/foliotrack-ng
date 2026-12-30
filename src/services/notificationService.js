const { getDb, getSetting, setSetting } = require('../db');
const pushService = require('./pushService');
const { recalculatePortfolio } = require('../routes/portfolios');
const {
  evaluateWatchlistAlertTrigger,
  buildWatchlistAlertContent
} = require('../utils/watchlistAlerts');

// In-memory cache for asset alert triggers during the trading day to prevent notification fatigue
const notifiedAssetsCache = new Map(); // key: `${todayStr}_${userId}_${ticker}` -> lastNotifiedPercent
const notifiedWatchlistAlertsCache = new Set(); // key: `${todayStr}_${userId}_${ticker}_${signal}_${alertPrice}`

/**
 * Checks whether European/US financial markets are open based on Rome CET/CEST time.
 * Standard trading session: Weekdays Monday - Friday from 09:00 to 22:00 CET.
 *
 * @param {Date} [date=new Date()]
 * @returns {{isOpen: boolean, reason: string, currentHHMM: string, dayOfWeek: string}}
 */
function isFinancialMarketOpen(date = new Date()) {
  const timeFormatter = new Intl.DateTimeFormat('it-IT', {
    timeZone: 'Europe/Rome',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
  const dayFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Rome',
    weekday: 'short'
  });

  const dayOfWeek = dayFormatter.format(date);
  const currentHHMM = timeFormatter.format(date);

  if (['Sat', 'Sun'].includes(dayOfWeek)) {
    return {
      isOpen: false,
      reason: `Fine settimana (${dayOfWeek}) — Borse chiuse`,
      currentHHMM,
      dayOfWeek
    };
  }

  // European session opens at 09:00 CET, US evening session closes at 22:00 CET
  const openHHMM = '09:00';
  const closeHHMM = '22:00';

  if (currentHHMM >= openHHMM && currentHHMM < closeHHMM) {
    return {
      isOpen: true,
      reason: `Mercati aperti (${openHHMM} - ${closeHHMM} CET)`,
      currentHHMM,
      dayOfWeek
    };
  }

  return {
    isOpen: false,
    reason: `Fuori orario di contrattazione (${currentHHMM} CET, sessione aperta 09:00 - 22:00)`,
    currentHHMM,
    dayOfWeek
  };
}

/**
 * Retrieves configured push notification preferences for a user with sensible defaults.
 *
 * @param {number} userId
 * @returns {object}
 */
function getNotificationSettings(userId) {
  const marketOpenSetting = getSetting(userId, 'notif_market_open_enabled', false);
  const assetChangeSetting = getSetting(userId, 'notif_asset_change_enabled', false);
  const assetThresholdSetting = getSetting(userId, 'notif_asset_change_threshold', false);
  const portfolioChangeSetting = getSetting(userId, 'notif_portfolio_change_enabled', false);
  const portfolioThresholdSetting = getSetting(userId, 'notif_portfolio_change_threshold', false);
  const syncOnlyMarketHoursSetting = getSetting(userId, 'sync_only_market_hours', false);
  const fontStyleSetting = getSetting(userId, 'notif_font_style', false);
  const lastPortfolioTotal = getSetting(userId, 'notif_last_notified_portfolio_total', false);

  const validStyles = ['standard', 'sans_bold', 'sans', 'serif', 'monospace'];
  const fontStyle = validStyles.includes(fontStyleSetting) ? fontStyleSetting : 'standard';

  return {
    marketOpenEnabled: marketOpenSetting !== 'false', // default true
    assetChangeEnabled: assetChangeSetting !== 'false', // default true
    assetChangeThreshold: assetThresholdSetting ? parseFloat(assetThresholdSetting) : 5.0, // default 5.0%
    portfolioChangeEnabled: portfolioChangeSetting !== 'false', // default true
    portfolioChangeThreshold: portfolioThresholdSetting ? parseFloat(portfolioThresholdSetting) : 300.0, // default 300 EUR
    syncOnlyMarketHours: syncOnlyMarketHoursSetting !== 'false', // default true
    fontStyle, // default 'standard'
    lastNotifiedPortfolioTotal: lastPortfolioTotal !== null && !isNaN(parseFloat(lastPortfolioTotal)) ? parseFloat(lastPortfolioTotal) : null
  };
}

/**
 * Saves updated notification settings for a user.
 *
 * @param {number} userId
 * @param {object} settings
 * @returns {object}
 */
function saveNotificationSettings(userId, settings = {}) {
  if (settings.marketOpenEnabled !== undefined) {
    setSetting(userId, 'notif_market_open_enabled', settings.marketOpenEnabled ? 'true' : 'false', false);
  }

  if (settings.assetChangeEnabled !== undefined) {
    setSetting(userId, 'notif_asset_change_enabled', settings.assetChangeEnabled ? 'true' : 'false', false);
  }

  if (settings.assetChangeThreshold !== undefined) {
    const val = parseFloat(settings.assetChangeThreshold);
    if (!isNaN(val) && val > 0) {
      setSetting(userId, 'notif_asset_change_threshold', val.toString(), false);
    }
  }

  if (settings.portfolioChangeEnabled !== undefined) {
    setSetting(userId, 'notif_portfolio_change_enabled', settings.portfolioChangeEnabled ? 'true' : 'false', false);
  }

  if (settings.portfolioChangeThreshold !== undefined) {
    const val = parseFloat(settings.portfolioChangeThreshold);
    if (!isNaN(val) && val > 0) {
      setSetting(userId, 'notif_portfolio_change_threshold', val.toString(), false);
    }
  }

  if (settings.syncOnlyMarketHours !== undefined) {
    setSetting(userId, 'sync_only_market_hours', settings.syncOnlyMarketHours ? 'true' : 'false', false);
  }

  if (settings.fontStyle !== undefined) {
    const validStyles = ['standard', 'sans_bold', 'sans', 'serif', 'monospace'];
    const style = validStyles.includes(settings.fontStyle) ? settings.fontStyle : 'standard';
    setSetting(userId, 'notif_font_style', style, false);
  }

  return getNotificationSettings(userId);
}

/**
 * Returns specific emoticon indicating the direction and intensity of variation.
 * 🚀: strong positive (>= +3.0%)
 * 🟢: positive (> 0.0%)
 * ⚪: neutral (== 0.0%)
 * 🔴: negative (< 0.0% and > -3.0%)
 * 💥: strong negative (<= -3.0%)
 *
 * @param {number} changePercent
 * @returns {string}
 */
function getMoversEmoticon(changePercent) {
  if (changePercent >= 3.0) return '🚀';
  if (changePercent > 0.0) return '🟢';
  if (changePercent === 0.0) return '⚪';
  if (changePercent <= -3.0) return '💥';
  return '🔴';
}

/**
 * Formats portfolio value in thousands (K) with exactly 1 decimal digit and Italian comma.
 * E.g. 418200 -> '418,2K', 45350 -> '45,4K', 28500 -> '28,5K'.
 *
 * @param {number} value
 * @returns {string}
 */
function formatPortfolioK(value) {
  const val = Number(value) || 0;
  const inK = val / 1000;
  return `${inK.toFixed(1).replace('.', ',')}K`;
}

/**
 * Applies the selected font style transformation to Latin letters and digits.
 * Supported styles:
 * - 'standard': clean, native system font (Roboto on Android, San Francisco on iOS, Segoe UI on Windows)
 * - 'sans_bold': modern Sans-Serif bold (Inter Bold / Helvetica Bold)
 * - 'sans': clean modern Sans-Serif (Inter / Open Sans)
 * - 'serif': classic Serif (Times New Roman / Georgia)
 * - 'monospace': typewriter monospace (Courier / Consolas)
 *
 * @param {string} str
 * @param {'standard'|'sans_bold'|'sans'|'serif'|'monospace'} [style='standard']
 * @returns {string}
 */
function applyNotificationFont(str, style = 'standard') {
  if (!str || style === 'standard') return str;
  let out = '';
  for (const ch of str) {
    const code = ch.codePointAt(0);
    if (style === 'sans_bold') {
      if (code >= 65 && code <= 90) out += String.fromCodePoint(0x1D5D4 + code - 65);
      else if (code >= 97 && code <= 122) out += String.fromCodePoint(0x1D5EE + code - 97);
      else if (code >= 48 && code <= 57) out += String.fromCodePoint(0x1D7EC + code - 48);
      else out += ch;
    } else if (style === 'sans') {
      if (code >= 65 && code <= 90) out += String.fromCodePoint(0x1D5A0 + code - 65);
      else if (code >= 97 && code <= 122) out += String.fromCodePoint(0x1D5BA + code - 97);
      else if (code >= 48 && code <= 57) out += String.fromCodePoint(0x1D7E2 + code - 48);
      else out += ch;
    } else if (style === 'serif') {
      if (code >= 65 && code <= 90) out += String.fromCodePoint(0x1D400 + code - 65);
      else if (code >= 97 && code <= 122) out += String.fromCodePoint(0x1D41A + code - 97);
      else if (code >= 48 && code <= 57) out += String.fromCodePoint(0x1D7CE + code - 48);
      else out += ch;
    } else if (style === 'monospace') {
      if (code >= 65 && code <= 90) out += String.fromCodePoint(0x1D670 + code - 65);
      else if (code >= 97 && code <= 122) out += String.fromCodePoint(0x1D68A + code - 97);
      else if (code >= 48 && code <= 57) out += String.fromCodePoint(0x1D7F6 + code - 48);
      else out += ch;
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * Backward compatibility helper for monospace conversion.
 *
 * @param {string} str
 * @returns {string}
 */
function toMonospace(str) {
  return applyNotificationFont(str, 'monospace');
}

/**
 * Formats a single mover row with emoticon, ticker symbol, percentage change and monetary value created.
 * Applies the user-configured notification font style.
 * All percentages with 1 decimal digit, all variation monetary values with 0 decimals.
 * Format: 🚀 NVDA     +4,3%  (+€145)
 *
 * @param {object} item - { ticker, changePercent, valueCreatedEur }
 * @param {string} [fontStyle='standard']
 * @returns {string}
 */
function formatMoverRow(item, fontStyle = 'standard') {
  const icon = getMoversEmoticon(item.changePercent);
  const sign = item.changePercent >= 0 ? '+' : '';
  const pctStr = `${sign}${item.changePercent.toFixed(1).replace('.', ',')}%`;
  const valSign = item.valueCreatedEur >= 0 ? '+' : '-';
  const absVal = Math.round(Math.abs(item.valueCreatedEur));
  const valStr = `${valSign}€${absVal.toLocaleString('it-IT')}`;

  const tickerPad = item.ticker.padEnd(7);
  const pctPad = pctStr.padStart(6);
  const rowContent = `${tickerPad} ${pctPad}  (${valStr})`;
  return `${icon} ${applyNotificationFont(rowContent, fontStyle)}`;
}

/**
 * Retrieves the user's top 3 and bottom 3 performing tickers with monetary value creation in EUR.
 * If user has no holdings with non-zero variation (or in test mode with empty/flat portfolios),
 * provides representative sample market movers.
 *
 * @param {number} userId
 * @param {boolean} [isTest=false]
 * @returns {{top3: Array<object>, flop3: Array<object>}}
 */
function getUserTopAndBottomMovers(userId, isTest = false, options = {}) {
  const includeMeta = Boolean(options && options.includeMeta);
  const db = getDb();
  let portfolios = [];
  try {
    const user = db.prepare('SELECT role FROM users WHERE id = ?').get(userId);
    if (user && user.role === 'admin') {
      portfolios = db.prepare('SELECT id FROM portfolios WHERE (include_in_totals = 1 OR include_in_totals IS NULL) AND (is_archived = 0 OR is_archived IS NULL)').all();
    } else {
      portfolios = db.prepare(`
        SELECT p.id FROM portfolios p
        INNER JOIN portfolio_users pu ON pu.portfolio_id = p.id
        WHERE pu.user_id = ? AND (p.include_in_totals = 1 OR p.include_in_totals IS NULL)
          AND (p.is_archived = 0 OR p.is_archived IS NULL)
      `).all(userId);
    }
  } catch {
    portfolios = [];
  }

  const holdingsByTicker = new Map();

  for (const p of portfolios) {
    try {
      const snap = recalculatePortfolio(p.id);
      if (snap && snap.metrics && Array.isArray(snap.metrics.holdings)) {
        for (const h of snap.metrics.holdings) {
          if (!h.ticker || (Number(h.quantity) || 0) <= 1e-6) continue;
          const cleanTicker = h.ticker.toUpperCase().trim();
          const hPct = Number(h.changePercent) || 0;
          const existing = holdingsByTicker.get(cleanTicker) || {
            ticker: cleanTicker,
            name: h.name || cleanTicker,
            changePercent: hPct,
            valueCreatedEur: 0,
            marketValue: 0
          };
          if (Math.abs(hPct) > Math.abs(existing.changePercent)) {
            existing.changePercent = hPct;
          }
          existing.valueCreatedEur += (Number(h.dayPnlEur) || 0);
          existing.marketValue += (Number(h.marketValue) || 0);
          holdingsByTicker.set(cleanTicker, existing);
        }
      }
    } catch { }
  }

  // Exclude unmonitored assets (isMonitored = 0)
  let unmonitoredSet = new Set();
  try {
    const unmonitoredRows = db.prepare('SELECT ticker FROM analysis_watchlist WHERE isMonitored = 0').all();
    unmonitoredSet = new Set(unmonitoredRows.map(r => r.ticker.toUpperCase().trim()));
  } catch { }

  const holdingsList = Array.from(holdingsByTicker.values()).filter(h => !unmonitoredSet.has(h.ticker));
  const activeMovers = holdingsList.filter(h => h.changePercent !== 0 || h.valueCreatedEur !== 0);

  if (!isTest) {
    if (activeMovers.length === 0) {
      const flatSorted = [...holdingsList].sort((a, b) => (b.marketValue || 0) - (a.marketValue || 0)).slice(0, 6);
      return includeMeta
        ? { top3: [], flop3: [], holdingsCount: holdingsList.length, activeMoversCount: 0, flatHoldings: flatSorted }
        : { top3: [], flop3: [] };
    }
    const sortedDesc = [...activeMovers].sort((a, b) => b.changePercent - a.changePercent);
    const sortedAsc = [...activeMovers].sort((a, b) => a.changePercent - b.changePercent);

    const top3 = sortedDesc.slice(0, 3);
    const topTickers = new Set(top3.map(t => t.ticker));
    let flop3 = sortedAsc.filter(t => !topTickers.has(t.ticker)).slice(0, 3);
    if (flop3.length === 0 && activeMovers.length > 1) {
      flop3 = sortedAsc.slice(0, Math.min(3, activeMovers.length));
    }

    return includeMeta
      ? { top3, flop3, holdingsCount: holdingsList.length, activeMoversCount: activeMovers.length, flatHoldings: [] }
      : { top3, flop3 };
  }

  if (holdingsList.length >= 2) {
    const sorted = [...holdingsList].sort((a, b) => (b.marketValue || 0) - (a.marketValue || 0));
    const top3 = sorted.slice(0, 3).map((h, i) => ({
      ticker: h.ticker,
      changePercent: h.changePercent || (1.5 - i * 0.4),
      valueCreatedEur: h.valueCreatedEur || Math.round((h.marketValue || 1000) * 0.015 - i * 5)
    }));
    const flop3 = sorted.slice(-3).reverse().map((h, i) => ({
      ticker: h.ticker,
      changePercent: h.changePercent || (-1.2 - i * 0.5),
      valueCreatedEur: h.valueCreatedEur || -Math.round((h.marketValue || 1000) * 0.012 + i * 5)
    }));
    return { top3, flop3 };
  }

  const sampleTop = [
    { ticker: 'NVDA', changePercent: 4.25, valueCreatedEur: 145.20 },
    { ticker: 'SWDA', changePercent: 1.15, valueCreatedEur: 48.50 },
    { ticker: 'ENEL', changePercent: 0.85, valueCreatedEur: 21.30 }
  ];

  const sampleFlop = [
    { ticker: 'TSLA', changePercent: -3.40, valueCreatedEur: -98.60 },
    { ticker: 'BTP53', changePercent: -1.15, valueCreatedEur: -34.20 },
    { ticker: 'ISP', changePercent: -0.70, valueCreatedEur: -15.10 }
  ];

  return { top3: sampleTop, flop3: sampleFlop };
}

/**
 * Returns icon symbols representing portfolio daily variation direction and intensity.
 *
 * @param {number} val
 * @param {number} pct
 * @returns {string}
 */
function getVariationIconSymbols(val, pct) {
  if (val > 0) {
    const lead = pct >= 3.0 ? '🚀' : '🟢';
    return `${lead} 📈`;
  }
  if (val < 0) {
    const lead = pct <= -3.0 ? '💥' : '🔴';
    return `${lead} 📉`;
  }
  return '⚪ ➖';
}

/**
 * Builds formatted tabular text representation of top 3 and bottom 3 tickers with emoticons and value creation.
 * Omits "TOP" and "FLOP" labels, joins directly in compact 6-line block, and applies user-selected font style.
 *
 * @param {number} userId
 * @param {boolean} [isTest=false]
 * @param {string} [fontStyleOverride=null]
 * @returns {string}
 */
function buildMoversTableText(userId, isTest = false, fontStyleOverride = null) {
  const fontStyle = fontStyleOverride || getNotificationSettings(userId).fontStyle || 'standard';
  const { top3, flop3 } = getUserTopAndBottomMovers(userId, isTest);
  const topLines = top3.map(item => formatMoverRow(item, fontStyle));
  const flopLines = flop3.map(item => formatMoverRow(item, fontStyle));
  const emptyRow = applyNotificationFont('⚪ ➖ — 0,00% (€0)', fontStyle);
  while (topLines.length < 3) topLines.push(emptyRow);
  while (flopLines.length < 3) flopLines.push(emptyRow);
  return [...topLines.slice(0, 3), ...flopLines.slice(0, 3)].join('\n');
}

/**
 * Evaluates whether to send the "Market Open" notification.
 * Triggered on weekdays at or after 09:00 CET once per trading day.
 *
 * @param {number} userId
 * @param {Date} [now=new Date()]
 * @returns {Promise<{sent: boolean, reason?: string}>}
 */
async function checkMarketOpenNotification(userId, now = new Date()) {
  const settings = getNotificationSettings(userId);
  if (!settings.marketOpenEnabled) {
    return { sent: false, reason: 'Notifica apertura mercati disattivata dall\'utente' };
  }

  let todayRomeStr = '';
  let dayOfWeek = '';
  let currentHHMM = '';
  try {
    todayRomeStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(now);
    dayOfWeek = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Rome', weekday: 'short' }).format(now);
    currentHHMM = new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
  } catch {
    todayRomeStr = now.toISOString().split('T')[0];
    currentHHMM = '09:01';
    dayOfWeek = 'Mon';
  }

  // Only Monday to Friday
  if (['Sat', 'Sun'].includes(dayOfWeek)) {
    return { sent: false, reason: 'Weekend: mercati chiusi' };
  }

  // Only at or after 09:00 CET, preferentially in the morning session up to 12:00
  if (currentHHMM < '09:00') {
    return { sent: false, reason: 'Mercati non ancora aperti' };
  }

  const lastNotifiedDate = getSetting(userId, 'notif_last_market_open_date', false);
  if (lastNotifiedDate === todayRomeStr) {
    return { sent: false, reason: `Notifica già inviata per la data ${todayRomeStr}` };
  }

  const moversMeta = getUserTopAndBottomMovers(userId, false, { includeMeta: true });

  // Wait during opening auction / feed delay (09:00-09:29 CET) until at least one holding has non-zero intraday quotes
  if (moversMeta.holdingsCount > 0 && moversMeta.activeMoversCount === 0 && currentHHMM < '09:30') {
    return {
      sent: false,
      reason: 'In attesa dei primi prezzi intraday post-apertura (09:00-09:30 CET)'
    };
  }

  const totals = getUserPortfolioTotals(userId);
  const hasDayDelta = Math.abs(Number(totals.dayPnl) || 0) >= 0.5;
  const daySign = totals.dayPnl >= 0 ? '+' : '-';
  const summaryHeader = totals.totalValue > 0
    ? `Borse europee attive • Lordo: €${Math.round(totals.totalValue).toLocaleString('it-IT')}${hasDayDelta ? ` (Δ 1D: ${daySign}€${Math.round(Math.abs(totals.dayPnl)).toLocaleString('it-IT')})` : ''}`
    : 'Borse europee attive. Quotazioni in tempo reale.';

  let moversSection = '';
  if (moversMeta.activeMoversCount > 0) {
    moversSection = buildMoversTableText(userId, false);
  } else if (moversMeta.flatHoldings && moversMeta.flatHoldings.length > 0) {
    const fontStyle = settings.fontStyle || 'standard';
    moversSection = moversMeta.flatHoldings.map(h => formatMoverRow(h, fontStyle)).join('\n');
  } else {
    moversSection = 'Nessuna variazione intraday disponibile al momento.';
  }

  // Send push notification
  const payload = {
    title: '🔔 Apertura Mercati Finanziari (09:00 CET)',
    body: `${summaryHeader}\n\n${moversSection}`,
    icon: '/icons/icon-192.png',
    badge: '/favicon.svg',
    url: '/dashboard',
    tag: `market-open-${todayRomeStr}`
  };

  const result = await pushService.sendPushNotification(userId, payload);
  setSetting(userId, 'notif_last_market_open_date', todayRomeStr, false);

  return {
    sent: true,
    result
  };
}

/**
 * Evaluates whether any tracked asset has exceeded the configured percentage variation threshold.
 * (e.g. >= 5% or <= -5%).
 *
 * @param {number} userId
 * @param {Date} [now=new Date()]
 * @returns {Promise<{checked: number, triggered: Array<object>}>}
 */
async function checkAssetChangeNotifications(userId, now = new Date()) {
  const settings = getNotificationSettings(userId);
  if (!settings.assetChangeEnabled) {
    return { checked: 0, triggered: [], skipped: true };
  }

  const threshold = settings.assetChangeThreshold || 5.0;
  const db = getDb();

  let todayStr = '';
  try {
    todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(now);
  } catch {
    todayStr = now.toISOString().split('T')[0];
  }

  // Find assets in the user's portfolios whose abs(changePercent) >= threshold
  // Only include assets whose monitoring is not disabled (isMonitored IS NULL OR isMonitored = 1)
  const user = db.prepare('SELECT role FROM users WHERE id = ?').get(userId);
  let rows;
  if (user && user.role === 'admin') {
    rows = db.prepare(`
      SELECT DISTINCT a.ticker, a.name, a.currentPrice, a.changePercent, a.changeValue, a.currency
      FROM assets a
      JOIN transactions t ON t.assetTicker = a.ticker
      JOIN portfolios p ON p.id = t.portfolioId
      LEFT JOIN analysis_watchlist w ON w.ticker = a.ticker
      WHERE a.currentPrice > 0
        AND a.changePercent IS NOT NULL
        AND abs(a.changePercent) >= ?
        AND (a.dataSource IS NULL OR a.dataSource != 'DELISTED')
        AND (w.isMonitored IS NULL OR w.isMonitored = 1)
    `).all(threshold);
  } else {
    rows = db.prepare(`
      SELECT DISTINCT a.ticker, a.name, a.currentPrice, a.changePercent, a.changeValue, a.currency
      FROM assets a
      JOIN transactions t ON t.assetTicker = a.ticker
      JOIN portfolios p ON p.id = t.portfolioId
      INNER JOIN portfolio_users pu ON pu.portfolio_id = p.id
      LEFT JOIN analysis_watchlist w ON w.ticker = a.ticker
      WHERE pu.user_id = ?
        AND a.currentPrice > 0
        AND a.changePercent IS NOT NULL
        AND abs(a.changePercent) >= ?
        AND (a.dataSource IS NULL OR a.dataSource != 'DELISTED')
        AND (w.isMonitored IS NULL OR w.isMonitored = 1)
    `).all(userId, threshold);
  }

  // Prune stale cache keys from previous days
  const todayPrefix = `${todayStr}_`;
  for (const k of notifiedAssetsCache.keys()) {
    if (!k.startsWith(todayPrefix)) {
      notifiedAssetsCache.delete(k);
    }
  }

  const triggered = [];

  for (const asset of rows) {
    const cacheKey = `${todayStr}_${userId}_${asset.ticker}`;
    const lastNotified = notifiedAssetsCache.get(cacheKey);

    // If already notified today and difference is less than 2% further shift, skip duplicate spam
    if (lastNotified !== undefined && Math.abs(asset.changePercent - lastNotified) < 2.0) {
      continue;
    }

    const isPos = asset.changePercent >= 0;
    const sign = isPos ? '+' : '';
    const icon = isPos ? '📈' : '📉';
    const pctStr = `${sign}${asset.changePercent.toFixed(1).replace('.', ',')}%`;
    const priceStr = `${asset.currentPrice.toFixed(2)} ${asset.currency || 'EUR'}`;

    const payload = {
      title: `${icon} Allerta Titolo: ${asset.ticker} (${pctStr})`,
      body: `${asset.name || asset.ticker} registra una forte variazione del ${pctStr} (Prezzo: ${priceStr}).`,
      icon: '/icons/icon-192.png',
      badge: '/favicon.svg',
      url: `/dashboard`,
      tag: `asset-change-${asset.ticker}-${todayStr}`
    };

    try {
      await pushService.sendPushNotification(userId, payload);
      notifiedAssetsCache.set(cacheKey, asset.changePercent);
      triggered.push({
        ticker: asset.ticker,
        changePercent: asset.changePercent,
        price: asset.currentPrice
      });
    } catch (err) {
      console.warn(`[Notification] Error sending push for asset ${asset.ticker}:`, err.message);
    }
  }

  return {
    checked: rows.length,
    triggered
  };
}

/**
 * Evaluates Watchlist BUY/SELL reference price alerts for a user, persists unacknowledged
 * dashboard alerts (`WATCHLIST_BUY` / `WATCHLIST_SELL`), and dispatches prominent
 * smartphone Web Push notifications when a price threshold is reached.
 *
 * @param {number} userId
 * @param {Date} [now=new Date()]
 * @returns {Promise<{checked: number, triggered: Array}>}
 */
async function checkWatchlistPriceAlerts(userId, now = new Date()) {
  const db = getDb();

  let todayStr = '';
  try {
    todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(now);
  } catch {
    todayStr = now.toISOString().split('T')[0];
  }

  let rows = [];
  try {
    rows = db.prepare(`
      SELECT
        TRIM(UPPER(w.ticker)) as ticker,
        COALESCE(a.name, w.name, w.ticker) as name,
        w.alertType,
        w.alertPrice,
        w.alertBaselinePrice,
        w.analysisUrl,
        w.notes,
        w.isMonitored,
        a.currentPrice,
        COALESCE(a.currency, 'EUR') as currency
      FROM analysis_watchlist w
      JOIN assets a ON TRIM(UPPER(w.ticker)) = TRIM(UPPER(a.ticker))
      WHERE w.alertType IN ('BUY', 'SELL')
        AND w.alertPrice > 0
        AND a.currentPrice > 0
        AND (a.dataSource IS NULL OR a.dataSource != 'DELISTED')
        AND (w.isMonitored IS NULL OR w.isMonitored = 1)
    `).all();
  } catch (err) {
    console.warn('[Notification] Watchlist price alert query warning:', err.message);
    return { checked: 0, triggered: [] };
  }

  // Prune stale cache keys from previous days
  const todayPrefix = `${todayStr}_`;
  for (const k of notifiedWatchlistAlertsCache.values()) {
    if (!k.startsWith(todayPrefix)) {
      notifiedWatchlistAlertsCache.delete(k);
    }
  }

  const insertAlertStmt = db.prepare(`
    INSERT OR IGNORE INTO dashboard_alerts (
      user_id, portfolio_id, ticker, type, event_date, title, message, details, is_acknowledged, created_at
    ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, 0, datetime('now'))
  `);

  const triggered = [];

  for (const row of rows) {
    const evalRes = evaluateWatchlistAlertTrigger(
      row.alertType,
      row.alertPrice,
      row.currentPrice,
      row.alertBaselinePrice
    );
    if (evalRes.status !== 'TRIGGERED') continue;

    const built = buildWatchlistAlertContent(row);

    // Ensure prominent Dashboard Alert row exists (idempotent via UNIQUE(user_id, ticker, type, event_date))
    try {
      insertAlertStmt.run(
        userId,
        built.ticker,
        built.dashboardType,
        todayStr,
        built.title,
        built.message,
        JSON.stringify(built.details)
      );
    } catch (dbErr) {
      console.warn('[Notification] Dashboard alert insert warning:', dbErr.message);
    }

    const cacheKey = `${todayStr}_${userId}_${built.ticker}_${built.signal}_${Number(row.alertPrice)}`;
    if (notifiedWatchlistAlertsCache.has(cacheKey)) {
      continue;
    }

    try {
      await pushService.sendPushNotification(userId, built.pushPayload);
      notifiedWatchlistAlertsCache.add(cacheKey);
      triggered.push({
        ticker: built.ticker,
        signal: built.signal,
        referencePrice: Number(row.alertPrice),
        currentPrice: Number(row.currentPrice),
        analysisUrl: built.details.analysisUrl
      });
    } catch (err) {
      console.warn(`[Notification] Error sending BUY/SELL push for ${built.ticker}:`, err.message);
    }
  }

  return {
    checked: rows.length,
    triggered
  };
}

/**
 * Calculates current aggregate portfolio totals for a user, perfectly matching GET /api/portfolios on the dashboard.
 * Sums all portfolios accessible by the user with (include_in_totals = 1 OR include_in_totals IS NULL).
 *
 * @param {number} userId
 * @returns {{totalValue: number, dayPnl: number, dayPnlPercent: number, portfolios: Array<object>}}
 */
function getUserPortfolioTotals(userId) {
  const db = getDb();
  let portfolios = [];
  try {
    const user = db.prepare('SELECT role FROM users WHERE id = ?').get(userId);
    if (user && user.role === 'admin') {
      portfolios = db.prepare('SELECT * FROM portfolios WHERE (include_in_totals = 1 OR include_in_totals IS NULL) AND (is_archived = 0 OR is_archived IS NULL)').all();
    } else {
      portfolios = db.prepare(`
        SELECT p.* FROM portfolios p
        INNER JOIN portfolio_users pu ON pu.portfolio_id = p.id
        WHERE pu.user_id = ? AND (p.include_in_totals = 1 OR p.include_in_totals IS NULL)
          AND (p.is_archived = 0 OR p.is_archived IS NULL)
      `).all(userId);
    }
  } catch {
    portfolios = [];
  }

  let grandTotalValue = 0.0;
  let grandNetValue = 0.0;
  let grandDayPnl = 0.0;
  const recalculated = [];

  for (const p of portfolios) {
    try {
      const txCount = db.prepare('SELECT COUNT(*) as c FROM transactions WHERE portfolioId = ?').get(p.id);
      if (txCount && txCount.c > 0) {
        const snap = recalculatePortfolio(p.id);
        if (snap) {
          recalculated.push(snap);
          const tVal = (Number(snap.metrics?.totalValue !== undefined ? snap.metrics.totalValue : snap.totalValue) || 0.0);
          const nVal = (Number(snap.metrics?.netValue !== undefined ? snap.metrics.netValue : snap.netValue) || tVal);
          grandTotalValue += tVal;
          grandNetValue += nVal;
          grandDayPnl += (Number(snap.metrics?.dayPnl !== undefined ? snap.metrics.dayPnl : snap.dayPnl) || 0.0);
        }
      } else {
        // Fallback for portfolios with cash / no transactions
        const val = Number(p.totalValue) || Number(p.currentCash) || Number(p.initialCash) || 0.0;
        const nVal = Number(p.netValue) || val;
        grandTotalValue += val;
        grandNetValue += nVal;
      }
    } catch (err) {
      console.warn(`[Notification] Error calculating portfolio ${p.id}:`, err.message);
      const val = (Number(p.totalValue) || 0.0);
      grandTotalValue += val;
      grandNetValue += (Number(p.netValue) || val);
    }
  }

  const grandPrevValue = grandTotalValue - grandDayPnl;
  const grandDayPnlPercent = grandPrevValue > 0 ? (grandDayPnl / grandPrevValue) * 100.0 : 0.0;

  return {
    totalValue: grandTotalValue,
    netValue: grandNetValue,
    dayPnl: grandDayPnl,
    dayPnlPercent: grandDayPnlPercent,
    portfolios: recalculated
  };
}

/**
 * Calculates current total portfolio value for a user.
 *
 * @param {number} userId
 * @returns {number}
 */
function getTotalPortfolioValue(userId) {
  const totals = getUserPortfolioTotals(userId);
  return totals.totalValue;
}

/**
 * Evaluates whether total portfolio value has changed by more than the configured EUR threshold
 * compared to the previous notification of this type.
 *
 * @param {number} userId
 * @returns {Promise<{sent: boolean, currentTotal: number, lastTotal?: number, diff?: number, reason?: string}>}
 */
async function checkPortfolioChangeNotification(userId, now = new Date()) {
  const settings = getNotificationSettings(userId);
  if (!settings.portfolioChangeEnabled) {
    return { sent: false, currentTotal: 0, reason: 'Notifica variazione portafoglio disattivata' };
  }

  const threshold = settings.portfolioChangeThreshold || 300.0;
  const totals = getUserPortfolioTotals(userId);
  const currentTotal = totals.totalValue;
  const currentDayPnl = totals.dayPnl;
  const currentDayPnlPercent = totals.dayPnlPercent;

  if (currentTotal <= 0) {
    return { sent: false, currentTotal, reason: 'Nessun portafoglio valorizzato per questo utente' };
  }

  const lastTotal = settings.lastNotifiedPortfolioTotal;

  // If no prior notification baseline exists, set current total as baseline without firing
  if (lastTotal === null || isNaN(lastTotal)) {
    setSetting(userId, 'notif_last_notified_portfolio_total', currentTotal.toString(), false);
    return {
      sent: false,
      currentTotal,
      reason: 'Baseline iniziale portafoglio registrata'
    };
  }

  let todayRomeStr = '';
  try {
    todayRomeStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(now);
  } catch {
    todayRomeStr = now.toISOString().split('T')[0];
  }

  const lastNotifiedDate = getSetting(userId, 'notif_last_portfolio_change_date', false);
  const lastNotifiedDayPnlStr = getSetting(userId, 'notif_last_portfolio_day_pnl', false);
  const lastNotifiedDayPnl = (lastNotifiedDate === todayRomeStr && lastNotifiedDayPnlStr !== null && !isNaN(parseFloat(lastNotifiedDayPnlStr)))
    ? parseFloat(lastNotifiedDayPnlStr)
    : null;

  const diff = currentTotal - lastTotal;
  const absDiff = Math.abs(diff);
  const absDayPnl = Math.abs(currentDayPnl);

  // Trigger evaluation:
  // 1. If portfolio has an active day P&L from assets/quotes (absDayPnl > 0):
  //    Trigger if absDayPnl >= threshold and (first notification today OR dayPnl moved by >= threshold since last notification)
  // 2. Else (e.g. pure cash portfolio or manual total update in test mode):
  //    Trigger if absDiff >= threshold
  let shouldTrigger = false;
  if (absDayPnl >= threshold) {
    if (lastNotifiedDayPnl === null) {
      shouldTrigger = true;
    } else if (Math.abs(currentDayPnl - lastNotifiedDayPnl) >= threshold) {
      shouldTrigger = true;
    }
  } else if (absDayPnl === 0 && absDiff >= threshold) {
    shouldTrigger = true;
  }

  if (shouldTrigger) {
    // When dayPnl is present (> 0), use the EXACT daily variation matching the dashboard ("Var. Oggi")
    const variationVal = absDayPnl > 0 ? currentDayPnl : diff;
    const variationPct = absDayPnl > 0 ? currentDayPnlPercent : (lastTotal > 0 ? (diff / lastTotal) * 100.0 : 0.0);

    const isUp = variationVal >= 0;
    const sign = isUp ? '+' : '';
    const diffFormatted = variationVal !== 0 ? `${sign}€${Math.round(Math.abs(variationVal)).toLocaleString('it-IT')}` : '€0';
    const pctFormatted = variationVal !== 0 ? `${sign}${variationPct.toFixed(2).replace('.', ',')}%` : '0,00%';
    const lordoFormatted = `€${Math.round(currentTotal).toLocaleString('it-IT')}`;
    const nettoFormatted = `€${Math.round(totals.netValue || currentTotal).toLocaleString('it-IT')}`;
    const variationIcons = getVariationIconSymbols(variationVal, variationPct);

    // Compact notification layout conforming to user specification:
    // Title: <simbolo Delta> Portf. DAY
    // 1 row) Lordo: <valore lordo portafoglio> - Netto <valore netto portafoglio>
    // 2 row) <simbolo Delta> Portf. 1DAY: <valore di delta del portafoglio> <simboli icona che rappresentano la variazione>
    // 3,4,5 row) top performer
    // 6,7,8 row) worst performer
    const titleText = 'Δ Portf. DAY';
    const row1 = `Lordo: ${lordoFormatted} - Netto: ${nettoFormatted}`;
    const row2 = `Δ Portf. 1DAY: ${diffFormatted} (${pctFormatted}) ${variationIcons}`;
    const moversTable = buildMoversTableText(userId, false);
    const bodyText = `${row1}\n${row2}\n${moversTable}`;

    const payload = {
      title: titleText,
      body: bodyText,
      icon: '/icons/icon-192.png',
      badge: '/favicon.svg',
      url: '/dashboard',
      tag: `portfolio-change-${Date.now()}`
    };

    const result = await pushService.sendPushNotification(userId, payload);
    // Update baseline to the current total and day PnL after recording
    setSetting(userId, 'notif_last_notified_portfolio_total', currentTotal.toString(), false);
    setSetting(userId, 'notif_last_portfolio_change_date', todayRomeStr, false);
    setSetting(userId, 'notif_last_portfolio_day_pnl', currentDayPnl.toString(), false);

    return {
      sent: true,
      diff: variationVal,
      absDiff: Math.abs(variationVal),
      dayPnl: currentDayPnl,
      dayPnlPercent: currentDayPnlPercent,
      currentTotal,
      previousTotal: lastTotal,
      result
    };
  }

  return {
    sent: false,
    diff,
    absDiff,
    dayPnl: currentDayPnl,
    dayPnlPercent: currentDayPnlPercent,
    currentTotal,
    previousTotal: lastTotal,
    threshold,
    reason: `Variazione (€${Math.round(absDayPnl > 0 ? absDayPnl : absDiff).toLocaleString('it-IT')}) inferiore alla soglia impostata (€${Math.round(threshold).toLocaleString('it-IT')})`
  };
}

/**
 * Sends a simulated test notification of the specified type directly to the user's registered smartphone / browser.
 *
 * @param {number} userId
 * @param {'market_open'|'asset_change'|'portfolio_change'} type
 * @returns {Promise<{success: boolean, message: string, result?: object}>}
 */
async function sendTestNotification(userId, type) {
  const currentTotal = getTotalPortfolioValue(userId);
  let payload = null;

  switch (type) {
    case 'market_open': {
      const moversTable = buildMoversTableText(userId, true);
      payload = {
        title: '🔔 [TEST] Apertura Mercati Finanziari (09:00 CET)',
        body: `Borse europee attive. Quotazioni e book in negoziazione.\n\n${moversTable}`,
        icon: '/icons/icon-192.png',
        badge: '/favicon.svg',
        url: '/dashboard',
        tag: `test-market-open-${Date.now()}`
      };
      break;
    }

    case 'asset_change':
      payload = {
        title: '📈 [TEST] Allerta Titolo: ENEL.MI (+5,4%)',
        body: 'Enel S.p.A. registra una forte variazione odierna di +5,4% (superata soglia del 5%). Prezzo: 6.84 EUR.',
        icon: '/icons/icon-192.png',
        badge: '/favicon.svg',
        url: '/dashboard',
        tag: `test-asset-change-${Date.now()}`
      };
      break;

    case 'portfolio_change': {
      const totals = getUserPortfolioTotals(userId);
      const simulatedTotal = totals.totalValue > 0 ? totals.totalValue : 28500.0;
      const simulatedNet = totals.netValue > 0 ? totals.netValue : Math.round(simulatedTotal * 0.96);
      const simulatedDayPnl = totals.dayPnl !== 0 ? totals.dayPnl : 300.0;
      const simulatedPct = totals.dayPnlPercent !== 0 ? totals.dayPnlPercent : (simulatedDayPnl / simulatedTotal) * 100.0;

      const lordoFormatted = `€${Math.round(simulatedTotal).toLocaleString('it-IT')}`;
      const nettoFormatted = `€${Math.round(simulatedNet).toLocaleString('it-IT')}`;
      const sign = simulatedDayPnl >= 0 ? '+' : '';
      const diffFormatted = `${sign}€${Math.round(Math.abs(simulatedDayPnl)).toLocaleString('it-IT')}`;
      const pctFormatted = `${sign}${simulatedPct.toFixed(2).replace('.', ',')}%`;
      const variationIcons = getVariationIconSymbols(simulatedDayPnl, simulatedPct);

      const row1 = `Lordo: ${lordoFormatted} - Netto: ${nettoFormatted}`;
      const row2 = `Δ Portf. 1DAY: ${diffFormatted} (${pctFormatted}) ${variationIcons}`;
      const moversTable = buildMoversTableText(userId, true);

      payload = {
        title: 'Δ Portf. DAY',
        body: `${row1}\n${row2}\n${moversTable}`,
        icon: '/icons/icon-192.png',
        badge: '/favicon.svg',
        url: '/dashboard',
        tag: `test-portfolio-change-${Date.now()}`
      };
      break;
    }

    default:
      throw new Error(`Tipo notifica di test sconosciuto: '${type}'. Tipi ammessi: 'market_open', 'asset_change', 'portfolio_change'.`);
  }

  const result = await pushService.sendPushNotification(userId, payload);
  if (result.sent === 0) {
    return {
      success: false,
      message: 'Nessun dispositivo registrato o autorizzato per ricevere notifiche push su questo account. Clicca su "Attiva Notifiche su questo Smartphone" prima di eseguire il test.',
      result
    };
  }

  return {
    success: true,
    message: `Notifica di test inviata con successo (${result.sent} dispositivo/i recapitato/i).`,
    result
  };
}

module.exports = {
  isFinancialMarketOpen,
  getNotificationSettings,
  saveNotificationSettings,
  checkMarketOpenNotification,
  checkAssetChangeNotifications,
  checkWatchlistPriceAlerts,
  checkPortfolioChangeNotification,
  sendTestNotification,
  getUserPortfolioTotals,
  getTotalPortfolioValue,
  getUserTopAndBottomMovers,
  buildMoversTableText,
  formatPortfolioK,
  toMonospace,
  applyNotificationFont
};
