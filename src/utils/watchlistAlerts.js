/**
 * Shared helpers for Watchlist BUY/SELL reference price alerts, external analysis links,
 * and dashboard + smartphone push payload construction.
 */

/**
 * Normalizes alert signal type to 'BUY', 'SELL', or null.
 * @param {*} rawType
 * @returns {'BUY'|'SELL'|null}
 */
function normalizeWatchlistAlertType(rawType) {
  if (!rawType) return null;
  const clean = String(rawType).trim().toUpperCase();
  if (clean === 'BUY' || clean === 'SELL') return clean;
  return null;
}

/**
 * Validates and sanitizes an optional external web analysis URL (http/https only).
 * Auto-prepends https:// if scheme is omitted.
 * @param {*} rawUrl
 * @returns {string|null}
 */
function sanitizeAnalysisUrl(rawUrl) {
  if (rawUrl === undefined || rawUrl === null) return null;
  const trimmed = String(rawUrl).trim();
  if (!trimmed) return null;

  const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Evaluates whether currentPrice has triggered or approached a Watchlist BUY/SELL alert.
 *
 * Direction rule:
 * - For BUY: if alertPrice <= baselinePrice (or baselinePrice unknown), triggers on drop (<= alertPrice);
 *   if alertPrice > baselinePrice, triggers on breakout (>= alertPrice).
 * - For SELL: if alertPrice >= baselinePrice (or baselinePrice unknown), triggers on rise (>= alertPrice);
 *   if alertPrice < baselinePrice, triggers on breakdown (<= alertPrice).
 *
 * @param {'BUY'|'SELL'|null} alertType
 * @param {number|null} alertPrice
 * @param {number|null} currentPrice
 * @param {number|null} [baselinePrice=null]
 * @returns {{status: 'TRIGGERED'|'NEAR'|'NORMAL', direction: 'LE'|'GE'|null, distancePercent: number|null}}
 */
function evaluateWatchlistAlertTrigger(alertType, alertPrice, currentPrice, baselinePrice = null) {
  const signal = normalizeWatchlistAlertType(alertType);
  const target = Number(alertPrice);
  const price = Number(currentPrice);
  const base = Number(baselinePrice);

  if (!signal || !isFinite(target) || target <= 0 || !isFinite(price) || price <= 0) {
    return { status: 'NORMAL', direction: null, distancePercent: null };
  }

  let direction = signal === 'BUY' ? 'LE' : 'GE';
  if (isFinite(base) && base > 0) {
    if (signal === 'BUY' && target > base) {
      direction = 'GE';
    } else if (signal === 'SELL' && target < base) {
      direction = 'LE';
    }
  }

  const triggered = direction === 'LE' ? price <= target : price >= target;
  const distancePercent = Math.abs((price - target) / price);

  if (triggered) {
    return { status: 'TRIGGERED', direction, distancePercent };
  }
  if (distancePercent <= 0.035) {
    return { status: 'NEAR', direction, distancePercent };
  }
  return { status: 'NORMAL', direction, distancePercent };
}

/**
 * Builds consistent alert content for both Dashboard Alerts (`dashboard_alerts`) and
 * Smartphone Web Push Notifications (`pushService`).
 *
 * @param {object} item
 * @returns {{
 *   dashboardType: 'WATCHLIST_BUY'|'WATCHLIST_SELL',
 *   signal: 'BUY'|'SELL',
 *   ticker: string,
 *   title: string,
 *   message: string,
 *   details: object,
 *   pushPayload: object
 * }}
 */
function buildWatchlistAlertContent(item) {
  const signal = normalizeWatchlistAlertType(item.alertType) || 'BUY';
  const isBuy = signal === 'BUY';
  const ticker = String(item.ticker || '').trim().toUpperCase();
  const companyName = String(item.name || item.assetName || item.watchlistName || ticker).trim();
  const currency = (item.currency || 'EUR').toUpperCase();
  const curPrice = Number(item.currentPrice) || 0;
  const refPrice = Number(item.alertPrice) || 0;
  const cleanUrl = sanitizeAnalysisUrl(item.analysisUrl);
  const cleanNotes = item.notes && String(item.notes).trim() ? String(item.notes).trim() : null;

  const curSym = currency === 'USD' ? '$' : (currency === 'EUR' ? '€' : currency);
  const curStr = `${curPrice.toFixed(2).replace('.', ',')} ${curSym}`;
  const refStr = `${refPrice.toFixed(2).replace('.', ',')} ${curSym}`;

  const dashboardType = isBuy ? 'WATCHLIST_BUY' : 'WATCHLIST_SELL';
  const iconEmoji = isBuy ? '🟢' : '🔴';
  const title = `${iconEmoji} ALERT ${signal} Watchlist: ${ticker} (${curStr})`;
  const notePart = cleanNotes ? ` Note: ${cleanNotes}` : '';
  const message = `${companyName} (${ticker}) ha raggiunto il prezzo di riferimento ${signal} (${refStr}) — Quotazione attuale: ${curStr}.${notePart}`;

  const bodyLines = [
    `${companyName} • Prezzo: ${curStr} (Target ${signal}: ${refStr})`
  ];
  if (cleanNotes) {
    const truncated = cleanNotes.length > 110 ? `${cleanNotes.slice(0, 107)}...` : cleanNotes;
    bodyLines.push(`📝 ${truncated}`);
  }
  if (cleanUrl) {
    bodyLines.push(`🔗 Analisi: ${cleanUrl}`);
  }

  return {
    dashboardType,
    signal,
    ticker,
    title,
    message,
    details: {
      signal,
      referencePrice: refPrice,
      currentPrice: curPrice,
      currency,
      notes: cleanNotes,
      analysisUrl: cleanUrl
    },
    pushPayload: {
      title: `🚨 ALERT ${signal}: ${ticker} @ ${curStr}`,
      body: bodyLines.join('\n'),
      icon: '/icons/icon-192.png',
      badge: '/favicon.svg',
      url: '/dashboard',
      tag: `watchlist-${signal.toLowerCase()}-${ticker}`,
      requireInteraction: true
    }
  };
}

module.exports = {
  normalizeWatchlistAlertType,
  sanitizeAnalysisUrl,
  evaluateWatchlistAlertTrigger,
  buildWatchlistAlertContent
};
