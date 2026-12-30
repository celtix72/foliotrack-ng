/**
 * News Scraping and Aggregation Service for FolioTrack.
 * Scrapes real-time financial news for portfolio assets using Google News RSS and Yahoo Finance.
 */

const { getDb, getSetting } = require('../db');
const { isManualAssetType, isEquityAssetType } = require('../utils/constants');
const { callGeminiGenerate, callOpenAiCompatibleChat } = require('./aiService');
const { getConfiguredStockAnalysisLlms, resolveProviderApiKey } = require('../utils/aiModelsCatalog');
const { recordOpenRouterTransaction } = require('./openrouterMonitorService');
const yfModule = require('yahoo-finance2');
const YahooFinance = yfModule.default || yfModule.YahooFinance || yfModule;

const yahooFinance = typeof YahooFinance === 'function'
  ? new YahooFinance({ suppressNotices: ['yahooSurvey'] })
  : YahooFinance;

/**
 * Decodes standard and numeric HTML entities.
 *
 * @param {string} str
 * @returns {string}
 */
function decodeHtmlEntities(str) {
  if (!str) return '';
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&#x2F;/g, '/')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(dec))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

/**
 * Cleans corporate suffixes and punctuation from company name to improve search query precision.
 *
 * @param {string} name
 * @param {string} ticker
 * @returns {string}
 */
function cleanCompanyName(name, ticker) {
  if (!name || typeof name !== 'string') return ticker || '';
  const cleaned = name
    .replace(/\bS\.p\.A\.?|\bSpA\b|\bS\.P\.A\.?|\bInc\b\.?|\bCorporation\b|\bCorp\b\.?|\bPlc\b|\bSE\b|\bAG\b|\bLtd\b\.?|\bGmbH\b|\bSA\b|\bN\.V\b\.?/gi, '')
    .replace(/[-–—/()]/g, ' ')
    .replace(/\s+\./g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || ticker;
}

/**
 * Returns user's active portfolio assets excluding cash and delisted instruments.
 *
 * @param {number} userId
 * @returns {Array<{ticker: string, name: string, type: string}>}
 */
function getUserPortfolioAssets(userId) {
  const db = getDb();
  let user = null;
  try {
    user = db.prepare('SELECT role FROM users WHERE id = ?').get(userId);
  } catch {}

  let rows = [];
  try {
    if (user && user.role === 'admin') {
      rows = db.prepare(`
        SELECT DISTINCT a.ticker, a.name, a.type, a.dataSource
        FROM assets a
        JOIN transactions t ON t.assetTicker = a.ticker
        JOIN portfolios p ON p.id = t.portfolioId
        WHERE (p.include_in_totals = 1 OR p.include_in_totals IS NULL)
          AND (p.is_archived = 0 OR p.is_archived IS NULL)
          AND (a.dataSource IS NULL OR a.dataSource != 'DELISTED')
      `).all();
    } else {
      rows = db.prepare(`
        SELECT DISTINCT a.ticker, a.name, a.type, a.dataSource
        FROM assets a
        JOIN transactions t ON t.assetTicker = a.ticker
        JOIN portfolios p ON p.id = t.portfolioId
        INNER JOIN portfolio_users pu ON pu.portfolio_id = p.id
        WHERE pu.user_id = ?
          AND (p.include_in_totals = 1 OR p.include_in_totals IS NULL)
          AND (p.is_archived = 0 OR p.is_archived IS NULL)
          AND (a.dataSource IS NULL OR a.dataSource != 'DELISTED')
      `).all(userId);
    }
  } catch (err) {
    console.warn('[NewsService] Error fetching portfolio assets:', err.message);
    rows = [];
  }

  // Filter out cash, synthetic tickers, and manual non-quoted instruments (CD_*, BP_*, etc.)
  const cashSymbols = new Set(['EUR', 'USD', 'GBP', 'CHF', 'JPY', 'CASH', 'LIQUIDITÀ', 'LIQUIDITA']);
  return rows.filter(r =>
    r.ticker &&
    !cashSymbols.has(r.ticker.toUpperCase().trim()) &&
    r.dataSource !== 'MANUAL' &&
    !isManualAssetType(r.type, r.ticker, r.name)
  );
}

/**
 * Scrapes news from Google News RSS for a specific asset.
 *
 * @param {string} ticker
 * @param {string} name
 * @returns {Promise<Array<object>>}
 */
async function scrapeGoogleNewsForAsset(ticker, name) {
  const cleanName = cleanCompanyName(name, ticker);
  const rootTicker = ticker.replace(/\..*$/, '').trim();
  
  // Build targeted financial query in Italian / Global
  let query = '';
  if (cleanName && cleanName.toUpperCase() !== rootTicker.toUpperCase()) {
    query = `"${cleanName}" OR ${rootTicker} borsa OR finanza`;
  } else {
    query = `${rootTicker} borsa OR finanza`;
  }

  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=it&gl=IT&ceid=IT:it`;
  const articles = [];

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);

    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'application/rss+xml, application/xml, text/xml'
      }
    });

    clearTimeout(timeout);

    if (!res.ok) return [];

    const xml = await res.text();
    const items = xml.match(/<item>[\s\S]*?<\/item>/g) || [];

    for (const item of items.slice(0, 4)) {
      const rawTitle = item.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '';
      const link = item.match(/<link>([\s\S]*?)<\/link>/)?.[1] || '';
      const pubDateRaw = item.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] || '';
      const sourceMatch = item.match(/<source[^>]*>([\s\S]*?)<\/source>/)?.[1] || '';

      if (!rawTitle || !link) continue;

      let title = decodeHtmlEntities(rawTitle.trim());
      let publisher = decodeHtmlEntities(sourceMatch.trim());

      // Strip trailing " - Publisher Name" from title if present
      if (publisher && title.endsWith(` - ${publisher}`)) {
        title = title.substring(0, title.length - (publisher.length + 3)).trim();
      }

      let pubDateIso = new Date().toISOString();
      if (pubDateRaw) {
        try {
          const parsed = new Date(pubDateRaw);
          if (!isNaN(parsed.getTime())) {
            pubDateIso = parsed.toISOString();
          }
        } catch {}
      }

      articles.push({
        ticker,
        title,
        link,
        publisher: publisher || 'Google News',
        pubDate: pubDateIso,
        source: 'GOOGLE_NEWS'
      });
    }
  } catch (err) {
    // Non-blocking log
  }

  return articles;
}

/**
 * Scrapes news from Yahoo Finance for a specific ticker.
 *
 * @param {string} ticker
 * @returns {Promise<Array<object>>}
 */
async function scrapeYahooNewsForAsset(ticker) {
  const rootTicker = ticker.replace(/\..*$/, '').trim().toUpperCase();
  const articles = [];

  try {
    const res = await yahooFinance.search(rootTicker, { quotesCount: 0, newsCount: 3 });
    if (res && Array.isArray(res.news)) {
      for (const n of res.news) {
        if (!n.title || !n.link) continue;

        let pubDateIso = new Date().toISOString();
        if (n.providerPublishTime) {
          try {
            const parsed = new Date(n.providerPublishTime);
            if (!isNaN(parsed.getTime())) {
              pubDateIso = parsed.toISOString();
            }
          } catch {}
        }

        articles.push({
          ticker,
          title: decodeHtmlEntities(n.title.trim()),
          link: n.link.trim(),
          publisher: decodeHtmlEntities((n.publisher || 'Yahoo Finance').trim()),
          pubDate: pubDateIso,
          source: 'YAHOO_FINANCE'
        });
      }
    }
  } catch (err) {
    // Non-blocking log
  }

  return articles;
}

/**
 * Saves scraped news articles into SQLite database.
 * Deduplicates by unique URL link and prunes articles older than 30 days.
 *
 * @param {Array<object>} articles
 * @returns {number} Number of newly inserted articles
 */
function saveNewsArticles(articles) {
  if (!Array.isArray(articles) || articles.length === 0) return 0;
  const db = getDb();

  const insertStmt = db.prepare(`
    INSERT OR IGNORE INTO portfolio_news (ticker, title, link, publisher, pubDate, summary, source)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  let insertedCount = 0;
  const tx = db.transaction((items) => {
    for (const a of items) {
      if (!a.ticker || !a.title || !a.link) continue;
      const res = insertStmt.run(
        a.ticker.toUpperCase().trim(),
        a.title.trim(),
        a.link.trim(),
        (a.publisher || 'News').trim(),
        a.pubDate || new Date().toISOString(),
        a.summary || null,
        a.source || 'GOOGLE_NEWS'
      );
      if (res.changes > 0) insertedCount++;
    }

    // Prune articles older than 30 days
    db.prepare(`
      DELETE FROM portfolio_news
      WHERE pubDate < datetime('now', '-30 days')
    `).run();
  });

  try {
    tx(articles);
  } catch (err) {
    console.warn('[NewsService] Error saving news articles:', err.message);
  }

  return insertedCount;
}

/**
 * Scrapes news for all or a subset of user's portfolio assets and persists them.
 *
 * @param {number} userId
 * @param {number} [maxAssets=12] - Limits scraping to top holdings to preserve low latency
 * @returns {Promise<{checkedAssets: number, newArticlesCount: number}>}
 */
async function scrapePortfolioNews(userId, maxAssets = 12) {
  const assets = getUserPortfolioAssets(userId);
  if (assets.length === 0) {
    return { checkedAssets: 0, newArticlesCount: 0 };
  }

  // Slice to maxAssets (e.g. top 12 assets)
  const targetAssets = assets.slice(0, maxAssets);
  let totalNew = 0;

  // Execute in batches of 3 to avoid flooding
  const batchSize = 3;
  for (let i = 0; i < targetAssets.length; i += batchSize) {
    const batch = targetAssets.slice(i, i + batchSize);
    const batchPromises = batch.map(async (asset) => {
      const [googleNews, yahooNews] = await Promise.all([
        scrapeGoogleNewsForAsset(asset.ticker, asset.name),
        scrapeYahooNewsForAsset(asset.ticker)
      ]);
      return [...googleNews, ...yahooNews];
    });

    const results = await Promise.allSettled(batchPromises);
    const combined = [];
    for (const r of results) {
      if (r.status === 'fulfilled' && Array.isArray(r.value)) {
        combined.push(...r.value);
      }
    }

    if (combined.length > 0) {
      totalNew += saveNewsArticles(combined);
    }
  }

  return {
    checkedAssets: targetAssets.length,
    newArticlesCount: totalNew
  };
}

/**
 * Formats a date string into an Italian relative time indicator.
 * E.g. "15 min fa", "2 ore fa", "Ieri", "3 gg fa".
 *
 * @param {string} dateStr
 * @returns {string}
 */
function formatRelativeTime(dateStr) {
  try {
    const d = new Date(dateStr);
    const now = new Date();
    const diffSec = Math.floor((now - d) / 1000);

    if (diffSec < 60) return 'Proprio ora';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin} min fa`;
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) return `${diffHours} ore fa`;
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays === 1) return 'Ieri';
    if (diffDays < 7) return `${diffDays} gg fa`;

    return d.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit' });
  } catch {
    return '';
  }
}

/**
 * Retrieves the latest portfolio news for a user's holdings.
 * If no news exists yet in the database, triggers a quick background scrape and returns sample/fresh news.
 *
 * @param {number} userId
 * @param {number} [limit=5]
 * @returns {Promise<Array<object>>}
 */
async function getLatestPortfolioNews(userId, limit = 5) {
  const db = getDb();
  const assets = getUserPortfolioAssets(userId);
  const tickers = assets.map(a => a.ticker.toUpperCase().trim());

  if (tickers.length === 0) {
    // If no assets, return latest general market news or empty
    const generalRows = db.prepare(`
      SELECT pn.*, a.name as assetName
      FROM portfolio_news pn
      LEFT JOIN assets a ON a.ticker = pn.ticker
      ORDER BY pn.pubDate DESC
      LIMIT ?
    `).all(limit);

    return generalRows.map(r => ({
      ...r,
      timeAgo: formatRelativeTime(r.pubDate)
    }));
  }

  const placeholders = tickers.map(() => '?').join(',');
  let rows = [];
  try {
    rows = db.prepare(`
      SELECT pn.*, COALESCE(a.name, pn.ticker) as assetName
      FROM portfolio_news pn
      LEFT JOIN assets a ON a.ticker = pn.ticker
      WHERE UPPER(pn.ticker) IN (${placeholders})
      ORDER BY pn.pubDate DESC
      LIMIT ?
    `).all(...tickers, limit);
  } catch (err) {
    console.warn('[NewsService] Error reading portfolio news:', err.message);
    rows = [];
  }

  // If database has fewer than limit news items, perform an immediate scrape
  if (rows.length < limit) {
    try {
      await scrapePortfolioNews(userId, Math.min(8, tickers.length));
      rows = db.prepare(`
        SELECT pn.*, COALESCE(a.name, pn.ticker) as assetName
        FROM portfolio_news pn
        LEFT JOIN assets a ON a.ticker = pn.ticker
        WHERE UPPER(pn.ticker) IN (${placeholders})
        ORDER BY pn.pubDate DESC
        LIMIT ?
      `).all(...tickers, limit);
    } catch (scrapeErr) {
      console.warn('[NewsService] Quick scrape fallback warning:', scrapeErr.message);
    }
  }

  // If still empty (e.g. offline/mock environment), seed fallback market news
  if (rows.length === 0) {
    const sampleNews = [
      {
        ticker: tickers[0] || 'FTSE.MI',
        title: 'Mercati finanziari: focus su trimestrali e tassi d’interesse delle banche centrali',
        link: 'https://www.borsaitaliana.it',
        publisher: 'Borsa Italiana',
        pubDate: new Date(Date.now() - 1000 * 60 * 45).toISOString(),
        source: 'GOOGLE_NEWS'
      },
      {
        ticker: tickers[1] || 'SWDA.MI',
        title: 'Borse europee e Wall Street: andamento settoriale ed ETF globali in evidenza',
        link: 'https://it.investing.com',
        publisher: 'Investing.com',
        pubDate: new Date(Date.now() - 1000 * 60 * 120).toISOString(),
        source: 'GOOGLE_NEWS'
      },
      {
        ticker: tickers[2] || 'NVDA',
        title: 'Tecnologia e intelligenza artificiale trainano gli utili e le stime di crescita',
        link: 'https://finance.yahoo.com',
        publisher: 'Yahoo Finanza',
        pubDate: new Date(Date.now() - 1000 * 60 * 240).toISOString(),
        source: 'YAHOO_FINANCE'
      }
    ];

    saveNewsArticles(sampleNews);
    return sampleNews.slice(0, limit).map(n => ({
      ...n,
      assetName: n.ticker,
      timeAgo: formatRelativeTime(n.pubDate)
    }));
  }

  return rows.map(r => ({
    ...r,
    timeAgo: formatRelativeTime(r.pubDate)
  }));
}

/**
 * Sanitizes external news URLs, accepting only http/https.
 */
function sanitizeNewsUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Strips HTML tags (including HTML-encoded entities like &lt;a ...&gt; and truncated tags)
 * and normalizes whitespace from RSS/web snippets.
 */
function stripHtmlText(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let text = decodeHtmlEntities(decodeHtmlEntities(raw));
  text = text
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/<[^>]*$/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text;
}

/**
 * Truncates text cleanly at a sentence or word boundary without breaking mid-word.
 */
function trimCleanText(raw, maxLen = 360) {
  const txt = stripHtmlText(raw);
  if (!txt || txt.length <= maxLen) return txt;
  const slice = txt.slice(0, maxLen);
  const lastSentence = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('; '), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
  if (lastSentence >= Math.floor(maxLen * 0.55)) {
    return slice.slice(0, lastSentence + 1).trim();
  }
  const lastSpace = slice.lastIndexOf(' ');
  return `${(lastSpace > 40 ? slice.slice(0, lastSpace) : slice).trim()}...`;
}

/**
 * Sanitizes stored or AI-generated news summaries: removes residual HTML tags/entities
 * and prevents raw headline duplication.
 */
function sanitizeNewsSummaryText(summary, title = '', maxLen = 600) {
  const clean = trimCleanText(summary, maxLen);
  if (!clean) return null;
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const cleanNorm = norm(clean);
  const titleNorm = norm(stripHtmlText(title));
  if (!cleanNorm || cleanNorm.length < 12) return null;
  if (titleNorm && (cleanNorm === titleNorm || (cleanNorm.startsWith(titleNorm) && cleanNorm.length <= titleNorm.length + 24))) {
    return null;
  }
  return clean;
}

/**
 * Retrieves up to `limit` AI-curated important news items for a given ticker.
 */
function getImportantNewsForTicker(ticker, limit = 2, dbInstance = getDb()) {
  const cleanTicker = String(ticker || '').trim().toUpperCase();
  if (!cleanTicker) return [];
  const lim = Math.max(1, Math.min(5, Number(limit) || 2));
  try {
    const rows = dbInstance.prepare(`
      SELECT id, ticker, rank, title, summary, link, publisher, pubDate, category, sentiment, source, aiModel, aiProvider, updatedAt
      FROM asset_important_news
      WHERE UPPER(ticker) = ?
      ORDER BY rank ASC, pubDate DESC
      LIMIT ?
    `).all(cleanTicker, lim);
    return rows.map(r => ({
      ...r,
      title: stripHtmlText(r.title),
      summary: sanitizeNewsSummaryText(r.summary, r.title, 600),
      timeAgo: formatRelativeTime(r.pubDate)
    }));
  } catch {
    return [];
  }
}

/**
 * Batch lookup of AI-curated important news (up to 2 per ticker) keyed by UPPER(ticker).
 */
function getImportantNewsMapForTickers(tickers = [], dbInstance = getDb()) {
  const map = new Map();
  const cleanList = Array.from(new Set(
    (Array.isArray(tickers) ? tickers : [])
      .map(t => String(t || '').trim().toUpperCase())
      .filter(Boolean)
  ));
  if (cleanList.length === 0) return map;

  try {
    const placeholders = cleanList.map(() => '?').join(',');
    const rows = dbInstance.prepare(`
      SELECT id, ticker, rank, title, summary, link, publisher, pubDate, category, sentiment, source, aiModel, aiProvider, updatedAt
      FROM asset_important_news
      WHERE UPPER(ticker) IN (${placeholders})
      ORDER BY rank ASC, pubDate DESC
    `).all(...cleanList);
    for (const r of rows) {
      const key = String(r.ticker || '').trim().toUpperCase();
      if (!map.has(key)) map.set(key, []);
      const arr = map.get(key);
      if (arr.length < 2) {
        arr.push({
          ...r,
          title: stripHtmlText(r.title),
          summary: sanitizeNewsSummaryText(r.summary, r.title, 600),
          timeAgo: formatRelativeTime(r.pubDate)
        });
      }
    }
  } catch {
    // Graceful fallback if table missing
  }
  return map;
}

/**
 * Atomically saves top important news items (max 2) for a ticker into `asset_important_news`.
 */
function saveImportantNewsForTicker(ticker, items = [], meta = {}, dbInstance = getDb()) {
  const cleanTicker = String(ticker || '').trim().toUpperCase();
  if (!cleanTicker) return 0;

  const validItems = [];
  for (const item of (Array.isArray(items) ? items : [])) {
    const title = stripHtmlText(item?.title || '');
    const link = sanitizeNewsUrl(item?.link);
    if (!title || !link) continue;
    validItems.push({
      title,
      summary: sanitizeNewsSummaryText(item?.summary, title, 600),
      link,
      publisher: item?.publisher ? stripHtmlText(item.publisher).slice(0, 120) : 'Market News',
      pubDate: item?.pubDate || new Date().toISOString(),
      category: item?.category ? String(item.category).trim().slice(0, 40) : null,
      sentiment: ['POSITIVE', 'NEGATIVE', 'NEUTRAL'].includes(String(item?.sentiment || '').toUpperCase())
        ? String(item.sentiment).toUpperCase()
        : 'NEUTRAL',
      source: item?.source || meta.source || 'AI_SEARCH'
    });
    if (validItems.length >= 2) break;
  }

  const delStmt = dbInstance.prepare('DELETE FROM asset_important_news WHERE UPPER(ticker) = ?');
  const insStmt = dbInstance.prepare(`
    INSERT INTO asset_important_news
      (ticker, rank, title, summary, link, publisher, pubDate, category, sentiment, source, aiModel, aiProvider, userId, updatedAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
  `);

  const tx = dbInstance.transaction(() => {
    delStmt.run(cleanTicker);
    validItems.forEach((it, idx) => {
      insStmt.run(
        cleanTicker,
        idx + 1,
        it.title,
        it.summary,
        it.link,
        it.publisher,
        it.pubDate,
        it.category,
        it.sentiment,
        it.source,
        meta.aiModel || null,
        meta.aiProvider || null,
        meta.userId || null
      );
    });
  });

  tx();
  return validItems.length;
}

/**
 * Fetches Google News RSS feed items for a query and locale.
 */
async function fetchGoogleNewsRssItems(query, { hl = 'en-US', gl = 'US', ceid = 'US:en', maxItems = 6 } = {}) {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=${encodeURIComponent(hl)}&gl=${encodeURIComponent(gl)}&ceid=${encodeURIComponent(ceid)}`;
  const items = [];
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(7000),
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'application/rss+xml, application/xml, text/xml'
      }
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const rawItems = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
    for (const raw of rawItems.slice(0, maxItems)) {
      const rawTitle = raw.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '';
      const rawLink = raw.match(/<link>([\s\S]*?)<\/link>/)?.[1] || '';
      const pubDateRaw = raw.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] || '';
      const sourceMatch = raw.match(/<source[^>]*>([\s\S]*?)<\/source>/)?.[1] || '';
      const descRaw = raw.match(/<description>([\s\S]*?)<\/description>/)?.[1] || '';
      const link = sanitizeNewsUrl(rawLink);
      if (!rawTitle || !link) continue;

      let title = stripHtmlText(rawTitle.replace(/^<!\[CDATA\[|\]\]>$/g, '').trim());
      const publisher = stripHtmlText(sourceMatch.replace(/^<!\[CDATA\[|\]\]>$/g, '').trim()) || 'Google News';
      if (publisher && title.endsWith(` - ${publisher}`)) {
        title = title.substring(0, title.length - (publisher.length + 3)).trim();
      }
      // Google News RSS <description> usually wraps `<a href=...>Title</a> Publisher` -> discard if redundant/empty
      const rawSnippet = sanitizeNewsSummaryText(descRaw.replace(/^<!\[CDATA\[|\]\]>$/g, ''), title, 360) || '';
      const cleanSnippet = (publisher && rawSnippet.toLowerCase() === `${title} ${publisher}`.toLowerCase())
        ? ''
        : rawSnippet;

      let pubDateIso = new Date().toISOString();
      if (pubDateRaw) {
        const parsed = new Date(pubDateRaw);
        if (!isNaN(parsed.getTime())) pubDateIso = parsed.toISOString();
      }

      items.push({
        title,
        link,
        publisher,
        pubDate: pubDateIso,
        snippet: cleanSnippet,
        source: `GOOGLE_NEWS_${gl}`
      });
    }
  } catch {
    // Non-blocking network timeout/error
  }
  return items;
}

/**
 * Unwraps Bing News apiclick redirect URLs to extract the direct publisher article URL.
 */
function unwrapBingNewsUrl(rawLink) {
  const decoded = decodeHtmlEntities(String(rawLink || '').trim());
  if (!decoded) return null;
  try {
    const parsed = new URL(decoded);
    const targetUrl = parsed.searchParams.get('url');
    if (targetUrl) {
      const cleanTarget = sanitizeNewsUrl(targetUrl);
      if (cleanTarget) return cleanTarget;
    }
  } catch {}
  return sanitizeNewsUrl(decoded);
}

/**
 * Fetches Bing News RSS feed items (includes genuine multi-sentence descriptions and direct publisher URLs).
 */
async function fetchBingNewsRssItems(query, { mkt = 'en-US', maxItems = 6 } = {}) {
  const url = `https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=rss&mkt=${encodeURIComponent(mkt)}`;
  const items = [];
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(7000),
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'application/rss+xml, application/xml, text/xml'
      }
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const rawItems = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
    for (const raw of rawItems.slice(0, maxItems)) {
      const rawTitle = raw.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '';
      const rawLink = raw.match(/<link>([\s\S]*?)<\/link>/)?.[1] || '';
      const pubDateRaw = raw.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] || '';
      const sourceMatch = raw.match(/<(?:News:Source|source)[^>]*>([\s\S]*?)<\/(?:News:Source|source)>/i)?.[1] || '';
      const descRaw = raw.match(/<description>([\s\S]*?)<\/description>/)?.[1] || '';
      const link = unwrapBingNewsUrl(rawLink);
      if (!rawTitle || !link) continue;

      const title = stripHtmlText(rawTitle.replace(/^<!\[CDATA\[|\]\]>$/g, '').trim());
      const publisher = stripHtmlText(sourceMatch.replace(/^<!\[CDATA\[|\]\]>$/g, '').trim())
        || (() => { try { return new URL(link).hostname.replace(/^www\./, ''); } catch { return 'Bing News'; } })();
      const snippet = sanitizeNewsSummaryText(descRaw.replace(/^<!\[CDATA\[|\]\]>$/g, ''), title, 400) || '';

      let pubDateIso = new Date().toISOString();
      if (pubDateRaw) {
        const parsed = new Date(pubDateRaw);
        if (!isNaN(parsed.getTime())) pubDateIso = parsed.toISOString();
      }

      items.push({
        title,
        link,
        publisher,
        pubDate: pubDateIso,
        snippet,
        source: `BING_NEWS_${mkt}`
      });
    }
  } catch {
    // Non-blocking network timeout/error
  }
  return items;
}

/**
 * Best-effort extraction of meta description and opening editorial paragraph from a direct publisher URL.
 * Skips Google News redirect wrappers (`news.google.com`) that do not expose article text without JS.
 */
async function fetchDirectArticleExcerpt(articleUrl, title = '') {
  const cleanUrl = sanitizeNewsUrl(articleUrl);
  if (!cleanUrl || /(?:^|\.)news\.google\.com$/i.test(new URL(cleanUrl).hostname)) {
    return '';
  }
  try {
    const res = await fetch(cleanUrl, {
      signal: AbortSignal.timeout(3500),
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml'
      }
    });
    if (!res.ok) return '';
    const contentType = String(res.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('html')) return '';
    const html = (await res.text()).slice(0, 120000);

    const metaCandidates = [
      html.match(/<meta[^>]+(?:property|name)=["']og:description["'][^>]+content=["']([^"']+)["']/i)?.[1],
      html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']og:description["']/i)?.[1],
      html.match(/<meta[^>]+(?:property|name)=["']description["'][^>]+content=["']([^"']+)["']/i)?.[1],
      html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']description["']/i)?.[1]
    ].filter(Boolean);

    const paragraphs = [];
    const pMatches = html.match(/<p\b[^>]*>[\s\S]*?<\/p>/gi) || [];
    for (const pHtml of pMatches.slice(0, 12)) {
      const pTxt = stripHtmlText(pHtml);
      if (pTxt.length < 75) continue;
      if (/\b(cookie|privacy|javascript|subscribe|sign in|abbonat|acconsenti|accetta tutti)\b/i.test(pTxt)) continue;
      paragraphs.push(pTxt);
      if (paragraphs.join(' ').length >= 340) break;
    }

    const bestMeta = metaCandidates.map(m => stripHtmlText(m)).find(m => m.length >= 60) || '';
    const bodyExcerpt = paragraphs.join(' ').trim();
    const combined = bodyExcerpt.length > bestMeta.length + 40
      ? bodyExcerpt
      : (bestMeta && bodyExcerpt && !bodyExcerpt.includes(bestMeta.slice(0, 40)) ? `${bestMeta} ${bodyExcerpt}` : (bestMeta || bodyExcerpt));

    return sanitizeNewsSummaryText(combined, title, 400) || '';
  } catch {
    return '';
  }
}

/**
 * Gathers recent candidate news articles for an individual stock from Yahoo Finance,
 * Google News RSS (IT + US/Global), and optional Tavily Search API.
 */
async function scrapeImportantNewsCandidates(ticker, name, { country = null, currency = null, tavilyKey = null, skipLive = false } = {}) {
  if (skipLive) return [];
  const cleanTicker = String(ticker || '').trim().toUpperCase();
  if (!cleanTicker) return [];
  const cleanName = cleanCompanyName(name, cleanTicker);
  const rootTicker = cleanTicker.replace(/\..*$/, '').trim();
  const isItalian = cleanTicker.endsWith('.MI') || cleanTicker.endsWith('.TI') || String(country || '').toLowerCase().includes('ital');

  const queryParts = [];
  if (cleanName && cleanName.toUpperCase() !== rootTicker.toUpperCase()) {
    queryParts.push(`"${cleanName}"`);
  }
  queryParts.push(`"${cleanTicker}"`);
  if (rootTicker.length >= 3) {
    queryParts.push(`${rootTicker} stock`);
  }
  const enQuery = `${queryParts.slice(0, 2).join(' OR ')} (earnings OR guidance OR revenue OR acquisition OR analyst OR contract OR stock)`;
  const itQuery = cleanName && cleanName.toUpperCase() !== rootTicker.toUpperCase()
    ? `"${cleanName}" OR "${cleanTicker}" (borsa OR trimestrale OR ricavi OR target OR titolo)`
    : `${rootTicker} borsa finanza`;

  const tasks = [
    // 1. Yahoo Finance search (full ticker first, then cleanName/root)
    (async () => {
      try {
        let res = await yahooFinance.search(cleanTicker, { quotesCount: 0, newsCount: 6 });
        let newsList = Array.isArray(res?.news) ? res.news : [];
        if (newsList.length < 2 && cleanName && cleanName.toUpperCase() !== cleanTicker) {
          const res2 = await yahooFinance.search(cleanName, { quotesCount: 0, newsCount: 5 }).catch(() => null);
          if (Array.isArray(res2?.news)) newsList = [...newsList, ...res2.news];
        }
        return newsList.map(n => {
          const link = sanitizeNewsUrl(n?.link);
          if (!n?.title || !link) return null;
          let pubDateIso = new Date().toISOString();
          if (n.providerPublishTime) {
            const parsed = new Date(n.providerPublishTime);
            if (!isNaN(parsed.getTime())) pubDateIso = parsed.toISOString();
          }
          return {
            title: stripHtmlText(String(n.title)),
            link,
            publisher: stripHtmlText(String(n.publisher || 'Yahoo Finance')),
            pubDate: pubDateIso,
            snippet: '',
            source: 'YAHOO_FINANCE'
          };
        }).filter(Boolean);
      } catch {
        return [];
      }
    })(),
    // 2. Bing News RSS (returns real multi-line descriptions + direct publisher URLs)
    fetchBingNewsRssItems(
      isItalian || String(currency || '').toUpperCase() === 'EUR'
        ? `${cleanName || rootTicker} azioni borsa`
        : `${cleanName || cleanTicker} stock news`,
      { mkt: isItalian ? 'it-IT' : 'en-US', maxItems: 6 }
    ),
    // 3. Global English Financial Google News RSS
    fetchGoogleNewsRssItems(enQuery, { hl: 'en-US', gl: 'US', ceid: 'US:en', maxItems: 5 })
  ];

  if (isItalian || String(currency || '').toUpperCase() === 'EUR') {
    tasks.push(fetchBingNewsRssItems(`${cleanName || rootTicker} trimestrale ricavi`, { mkt: 'it-IT', maxItems: 4 }));
    tasks.push(fetchGoogleNewsRssItems(itQuery, { hl: 'it', gl: 'IT', ceid: 'IT:it', maxItems: 5 }));
  }

  // 3. Optional Tavily web search
  if (tavilyKey) {
    tasks.push((async () => {
      try {
        const res = await fetch('https://api.tavily.com/search', {
          signal: AbortSignal.timeout(8000),
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            api_key: tavilyKey,
            query: `${cleanName || cleanTicker} (${cleanTicker}) latest major stock news earnings guidance contracts`,
            topic: 'news',
            search_depth: 'basic',
            max_results: 4
          })
        });
        if (!res.ok) return [];
        const data = await res.json();
        return (Array.isArray(data?.results) ? data.results : []).map(r => {
          const link = sanitizeNewsUrl(r?.url);
          if (!r?.title || !link) return null;
          let pubDateIso = new Date().toISOString();
          if (r.published_date) {
            const parsed = new Date(r.published_date);
            if (!isNaN(parsed.getTime())) pubDateIso = parsed.toISOString();
          }
          return {
            title: decodeHtmlEntities(String(r.title).trim()),
            link,
            publisher: (() => {
              try { return new URL(link).hostname.replace(/^www\./, ''); } catch { return 'Tavily Web'; }
            })(),
            pubDate: pubDateIso,
            snippet: stripHtmlText(r.content || '').slice(0, 260),
            source: 'TAVILY_WEB'
          };
        }).filter(Boolean);
      } catch {
        return [];
      }
    })());
  }

  const settled = await Promise.allSettled(tasks);
  const rawAll = [];
  for (const r of settled) {
    if (r.status === 'fulfilled' && Array.isArray(r.value)) {
      rawAll.push(...r.value);
    }
  }

  // Deduplicate by URL and normalized title prefix, sort newest first
  const seenLinks = new Set();
  const seenTitles = new Set();
  const deduped = [];
  rawAll.sort((a, b) => new Date(b.pubDate || 0).getTime() - new Date(a.pubDate || 0).getTime());

  for (const item of rawAll) {
    const normTitle = item.title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 56);
    if (seenLinks.has(item.link) || (normTitle && seenTitles.has(normTitle))) continue;
    seenLinks.add(item.link);
    if (normTitle) seenTitles.add(normTitle);
    deduped.push(item);
    if (deduped.length >= 12) break;
  }

  // Enrich up to 5 top direct-URL candidates lacking a multi-line snippet so AI & fallback have real text
  const needExcerpt = deduped.filter(c => (!c.snippet || c.snippet.length < 110) && !/news\.google\.com/i.test(c.link)).slice(0, 5);
  if (needExcerpt.length > 0) {
    await Promise.allSettled(needExcerpt.map(async (cand) => {
      const excerpt = await fetchDirectArticleExcerpt(cand.link, cand.title);
      if (excerpt && excerpt.length > (cand.snippet || '').length) {
        cand.snippet = excerpt;
      }
    }));
  }

  return deduped;
}

/**
 * Resolves the active synchronous AI provider + model for interactive news curation.
 */
function resolveNewsAiConfig({ dbInstance = getDb(), userId = 1, provider = null, model = null, apiKey = null } = {}) {
  const stripBatchSuffix = (m) => String(m || '').replace(/:batch$/i, '').trim();

  if (provider && model) {
    const cleanProv = String(provider).trim().toLowerCase();
    const resolvedKey = resolveProviderApiKey(userId, cleanProv, apiKey);
    if (resolvedKey) {
      return {
        provider: cleanProv,
        model: cleanProv === 'openrouter' ? stripBatchSuffix(model) : String(model).trim(),
        apiKey: resolvedKey
      };
    }
  }

  const configured = getConfiguredStockAnalysisLlms(dbInstance, userId);
  // 1. Prefer an explicitly configured non-batch model with an active API key
  for (const entry of configured) {
    if (/:batch$/i.test(entry.model || '')) continue;
    const key = resolveProviderApiKey(userId, entry.provider, null);
    if (key) {
      return { provider: entry.provider, model: entry.model, apiKey: key };
    }
  }
  // 2. Strip :batch from configured OpenRouter model if only batch models are saved
  for (const entry of configured) {
    const key = resolveProviderApiKey(userId, entry.provider, null);
    if (key) {
      return {
        provider: entry.provider,
        model: entry.provider === 'openrouter' ? stripBatchSuffix(entry.model) : entry.model,
        apiKey: key
      };
    }
  }

  // 3. Fallback across any configured provider key
  const fallbacks = [
    { provider: 'gemini', model: 'gemini-flash-latest' },
    { provider: 'openrouter', model: 'google/gemini-3-flash-preview' },
    { provider: 'openai', model: 'gpt-4o-mini' },
    { provider: 'nvidia', model: 'nvidia/nemotron-3-ultra-550b-a55b' }
  ];
  for (const fb of fallbacks) {
    const key = resolveProviderApiKey(userId, fb.provider, null);
    if (key) {
      return { provider: fb.provider, model: fb.model, apiKey: key };
    }
  }

  return null;
}

/**
 * Deterministic fallback scorer when no AI key is configured or an AI call fails.
 */
function selectImportantNewsHeuristically(ticker, name, candidates = [], maxItems = 2) {
  if (!Array.isArray(candidates) || candidates.length === 0) return [];
  const cleanTicker = String(ticker || '').trim().toUpperCase();
  const rootTicker = cleanTicker.replace(/\..*$/, '');
  const nameTokens = cleanCompanyName(name, cleanTicker)
    .toLowerCase()
    .split(/\s+/)
    .filter(w => w.length >= 3);

  const catalystRules = [
    { re: /\b(earnings|trimestral|q[1-4]|results|risultati|eps|revenue|ricavi|guidance|outlook|forecast)\b/i, score: 30, cat: 'Trimestrale' },
    { re: /\b(acqui|merger|fusione|takeover|buyout|spinoff|spin-off|joint venture|deal)\b/i, score: 28, cat: 'M&A' },
    { re: /\b(contract|contratto|order|ordine|award|partnership|agreement|accordo|cliente)\b/i, score: 22, cat: 'Contratto' },
    { re: /\b(upgrade|downgrade|rating|price target|target price|initiates|overweight|buy rating|sell rating)\b/i, score: 20, cat: 'Analisti' },
    { re: /\b(fda|antitrust|sec|regulator|approv|fine|lawsuit|multa|indagine|investigation)\b/i, score: 24, cat: 'Regolatorio' },
    { re: /\b(dividend|dividendo|cedola|buyback|riacquisto azioni|split)\b/i, score: 18, cat: 'Dividendi' },
    { re: /\b(ai|chip|launch|product|lancio|ceo|cfo|restructuring|layoff)\b/i, score: 15, cat: 'Corporate' }
  ];

  const posRe = /\b(beat|surge|soar|jump|rise|upgrade|record|growth|strong|approval|wins|contract|rally|rises|expands|cresce|record|supera|utile)\b/i;
  const negRe = /\b(miss|drop|plunge|fall|downgrade|cut|warning|probe|lawsuit|loss|slump|decline|layoff|taglia|calo|crollo|perdita|indagine)\b/i;

  const nowMs = Date.now();
  const scored = candidates.map((c, idx) => {
    const text = `${c.title || ''} ${c.snippet || ''}`;
    const textLower = text.toLowerCase();
    let score = 0;

    // Entity match guard
    const matchesName = nameTokens.some(tok => textLower.includes(tok));
    const matchesTicker = textLower.includes(cleanTicker.toLowerCase()) || (rootTicker.length >= 3 && new RegExp(`\\b${rootTicker}\\b`, 'i').test(text));
    if (matchesName) score += 25;
    if (matchesTicker) score += 15;
    if (!matchesName && !matchesTicker) score -= 20;

    let category = 'Corporate';
    for (const rule of catalystRules) {
      if (rule.re.test(text)) {
        score += rule.score;
        if (category === 'Corporate') category = rule.cat;
      }
    }

    // Recency bonus
    const pubMs = new Date(c.pubDate || 0).getTime();
    if (isFinite(pubMs) && pubMs > 0) {
      const ageDays = Math.max(0, (nowMs - pubMs) / (1000 * 60 * 60 * 24));
      if (ageDays <= 2) score += 22;
      else if (ageDays <= 7) score += 14;
      else if (ageDays <= 14) score += 6;
    }

    let sentiment = 'NEUTRAL';
    const hasPos = posRe.test(text);
    const hasNeg = negRe.test(text);
    if (hasPos && !hasNeg) sentiment = 'POSITIVE';
    else if (hasNeg && !hasPos) sentiment = 'NEGATIVE';

    // Prefer candidates with actual multi-line snippets and direct links when scores tie closely
    if (c.snippet && c.snippet.length >= 80) score += 12;
    if (c.link && !/news\.google\.com/i.test(c.link)) score += 6;

    return {
      ...c,
      category,
      sentiment,
      summary: sanitizeNewsSummaryText(c.snippet, c.title, 380) || null,
      _score: score,
      _idx: idx
    };
  });

  scored.sort((a, b) => (b._score - a._score) || (new Date(b.pubDate || 0).getTime() - new Date(a.pubDate || 0).getTime()));
  return scored.slice(0, maxItems).map(({ _score, _idx, ...rest }) => rest);
}

/**
 * Extracts and parses a JSON object from an LLM text response.
 */
function parseJsonPayloadFromAiText(rawText) {
  const txt = String(rawText || '').trim();
  if (!txt) return null;
  const cleaned = txt
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * Uses an LLM (or Google Search grounding if candidates are empty on Gemini) to select
 * and summarize in Italian the top 2 most important and recent news articles for an asset.
 */
async function selectImportantNewsWithAi({
  ticker,
  name,
  sector = null,
  country = null,
  candidates = [],
  aiConfig = null,
  aiExecutor = null,
  userId = 1,
  dbInstance = getDb()
} = {}) {
  const cleanTicker = String(ticker || '').trim().toUpperCase();
  const cleanName = String(name || cleanTicker).trim();
  const hasCandidates = Array.isArray(candidates) && candidates.length > 0;

  if (!aiConfig && typeof aiExecutor !== 'function') {
    const fallback = selectImportantNewsHeuristically(cleanTicker, cleanName, candidates, 2);
    return {
      items: fallback,
      usedAi: false,
      aiProvider: 'heuristic',
      aiModel: 'filtro-rilevanza-locale',
      reason: 'Nessuna chiave API IA configurata'
    };
  }

  // If no RSS/Yahoo candidates were scraped and Gemini is active, allow Google Search discovery
  if (!hasCandidates && aiConfig?.provider === 'gemini' && typeof aiExecutor !== 'function') {
    try {
      const discoveryPrompt = `Cerca le 2 notizie finanziarie o aziendali PIÙ RECENTI e IMPORTANTI riguardanti l'azienda quotata ${cleanName} (ticker: ${cleanTicker}${country ? `, Paese: ${country}` : ''}).
Escludi blog generici, clickbait o aziende omonime.
Restituisci ESCLUSIVAMENTE un oggetto JSON valido con questa struttura (usa SOLO URL reali verificati dalla ricerca Google):
{
  "discovered": [
    {
      "title": "Titolo originale o tradotto della notizia",
      "link": "https://...",
      "publisher": "Nome testata",
      "pubDate": "YYYY-MM-DD",
      "category": "Trimestrale|M&A|Guidance|Prodotto|Analisti|Regolatorio|Contratto|Dividendi|Corporate",
      "sentiment": "POSITIVE|NEGATIVE|NEUTRAL",
      "summaryIt": "Sintesi fattuale in italiano (max 2 frasi)"
    }
  ]
}`;
      const res = await callGeminiGenerate({
        apiKey: aiConfig.apiKey,
        model: aiConfig.model,
        systemText: 'Sei un analista finanziario senior. Rispondi esclusivamente con JSON valido contenente notizie reali e URL verificati.',
        contents: [{ role: 'user', parts: [{ text: discoveryPrompt }] }],
        temperature: 0.1,
        maxOutputTokens: 1200,
        tools: [{ google_search: {} }]
      });
      const parsed = parseJsonPayloadFromAiText(res?.text);
      const discovered = Array.isArray(parsed?.discovered) ? parsed.discovered : [];
      const validDiscovered = discovered
        .map(d => ({
          title: String(d?.title || '').trim(),
          link: sanitizeNewsUrl(d?.link),
          publisher: String(d?.publisher || 'Google Search').trim(),
          pubDate: (() => {
            const dt = new Date(d?.pubDate || Date.now());
            return !isNaN(dt.getTime()) ? dt.toISOString() : new Date().toISOString();
          })(),
          summary: String(d?.summaryIt || d?.summary || d?.title || '').trim(),
          category: String(d?.category || 'Corporate').trim(),
          sentiment: ['POSITIVE', 'NEGATIVE', 'NEUTRAL'].includes(String(d?.sentiment || '').toUpperCase())
            ? String(d.sentiment).toUpperCase()
            : 'NEUTRAL',
          source: 'AI_GOOGLE_SEARCH'
        }))
        .filter(d => d.title && d.link)
        .slice(0, 2);

      if (validDiscovered.length > 0) {
        return {
          items: validDiscovered,
          usedAi: true,
          aiProvider: 'gemini',
          aiModel: res.model || aiConfig.model
        };
      }
    } catch {
      // Non-blocking fallback below
    }
  }

  if (!hasCandidates) {
    return {
      items: [],
      usedAi: false,
      aiProvider: aiConfig?.provider || 'heuristic',
      aiModel: aiConfig?.model || 'filtro-rilevanza-locale',
      reason: 'Nessuna notizia candidata trovata online'
    };
  }

  const candidateLines = candidates.map((c, idx) => {
    const dt = c.pubDate ? String(c.pubDate).slice(0, 10) : 'N/D';
    const snip = c.snippet ? ` — Estratto: "${c.snippet.slice(0, 320)}"` : '';
    return `[${idx}] (${dt} | ${c.publisher || 'News'}${c.snippet ? '' : ' | Solo titolo'}) ${c.title}${snip}`;
  }).join('\n');

  const systemPrompt = 'Sei un analista finanziario istituzionale. Seleziona solo le news realmente rilevanti e market-moving per l\'azienda indicata, scartando omonimie, spam SEO e liste generiche. Rispondi esclusivamente in JSON valido.';
  const userPrompt = `Titolo da analizzare: ${cleanName} (Ticker: ${cleanTicker}${sector ? ` | Settore: ${sector}` : ''}${country ? ` | Paese: ${country}` : ''})

Notizie candidate raccolte:
${candidateLines}

Compito:
1. Seleziona al massimo le 2 notizie PIÙ IMPORTANTI e RECENTI realmente riferite a ${cleanName} (${cleanTicker}) (es. trimestrali, guidance, contratti rilevanti, M&A, decisioni regolatorie, rating di banche d'affari, prodotti strategici, dividendi/buyback), privilegiando quando disponibili quelle corredate da estratto informativo completo.
2. Scarta articoli su omonimi o contenuti clickbait/generici.
3. Per ogni notizia selezionata scrivi in "summaryIt" un riassunto chiaro, concreto e informativo di **2-3 righe (180-340 caratteri)** in italiano che spieghi i fatti principali, i numeri/dettagli chiave e l'impatto per gli azionisti (NON ripetere semplicemente il titolo e NON inserire tag HTML o URL).
4. Restituisci esclusivamente JSON nel formato:
{
  "selected": [
    {
      "candidateIndex": 0,
      "importanceRank": 1,
      "category": "Trimestrale|M&A|Guidance|Prodotto|Analisti|Regolatorio|Contratto|Dividendi|Corporate",
      "sentiment": "POSITIVE|NEGATIVE|NEUTRAL",
      "summaryIt": "Sintesi chiara di 2-3 righe (180-340 caratteri) con fatti chiave e contesto operativo sul titolo."
    }
  ]
}`;

  try {
    let rawText = '';
    let usedProvider = aiConfig?.provider || 'custom';
    let usedModel = aiConfig?.model || 'custom-ai';

    if (typeof aiExecutor === 'function') {
      const customRes = await aiExecutor({
        ticker: cleanTicker,
        name: cleanName,
        candidates,
        systemPrompt,
        userPrompt,
        aiConfig
      });
      rawText = typeof customRes === 'string' ? customRes : (customRes?.text || JSON.stringify(customRes || {}));
      usedProvider = customRes?.provider || usedProvider;
      usedModel = customRes?.model || usedModel;
    } else if (aiConfig.provider === 'gemini') {
      const res = await callGeminiGenerate({
        apiKey: aiConfig.apiKey,
        model: aiConfig.model,
        systemText: systemPrompt,
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        temperature: 0.1,
        maxOutputTokens: 1200,
        responseMimeType: 'application/json'
      });
      rawText = res.text;
      usedModel = res.model || aiConfig.model;
    } else {
      const baseUrl = aiConfig.provider === 'openrouter'
        ? 'https://openrouter.ai/api/v1'
        : aiConfig.provider === 'nvidia'
          ? 'https://integrate.api.nvidia.com/v1'
          : 'https://api.openai.com/v1';

      const chatRes = await callOpenAiCompatibleChat({
        provider: aiConfig.provider,
        baseUrl,
        apiKey: aiConfig.apiKey,
        model: aiConfig.model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ],
        temperature: 0.1,
        timeoutMs: 30000,
        responseFormat: { type: 'json_object' },
        reasoningEffort: 'low',
        maxTokens: 1200
      });
      rawText = chatRes.text;
      usedModel = chatRes.model || aiConfig.model;

      if (aiConfig.provider === 'openrouter' && process.env.NODE_ENV !== 'test') {
        try {
          recordOpenRouterTransaction({
            dbInstance,
            userId,
            ticker: cleanTicker,
            operationType: 'STOCK_NEWS_SEARCH',
            requestedModel: aiConfig.model,
            telemetry: chatRes,
            status: 'COMPLETED'
          });
        } catch {
          // Telemetry must never break news search
        }
      }
    }

    const parsed = parseJsonPayloadFromAiText(rawText);
    const selectedArr = Array.isArray(parsed?.selected)
      ? parsed.selected
      : (Array.isArray(parsed) ? parsed : []);

    const sortedSelected = [...selectedArr].sort((a, b) => (Number(a?.importanceRank) || 99) - (Number(b?.importanceRank) || 99));
    const seenIdx = new Set();
    const mapped = [];

    for (const sel of sortedSelected) {
      const idx = Number(sel?.candidateIndex);
      if (!Number.isInteger(idx) || idx < 0 || idx >= candidates.length || seenIdx.has(idx)) continue;
      seenIdx.add(idx);
      const base = candidates[idx];
      const cleanedAiSummary = sanitizeNewsSummaryText(sel?.summaryIt || sel?.summary, base.title, 600);
      const cleanedFallbackSnippet = sanitizeNewsSummaryText(base.snippet, base.title, 600);
      mapped.push({
        title: base.title,
        link: base.link,
        publisher: base.publisher,
        pubDate: base.pubDate,
        summary: cleanedAiSummary || cleanedFallbackSnippet || null,
        category: String(sel?.category || 'Corporate').trim(),
        sentiment: ['POSITIVE', 'NEGATIVE', 'NEUTRAL'].includes(String(sel?.sentiment || '').toUpperCase())
          ? String(sel.sentiment).toUpperCase()
          : 'NEUTRAL',
        source: `AI_${usedProvider.toUpperCase()}`
      });
      if (mapped.length >= 2) break;
    }

    if (mapped.length > 0) {
      return {
        items: mapped,
        usedAi: true,
        aiProvider: usedProvider,
        aiModel: usedModel
      };
    }

    // If AI returned empty array explicitly or malformed JSON, only fallback heuristically on malformed JSON
    if (parsed && Array.isArray(parsed.selected) && parsed.selected.length === 0) {
      const fallback = selectImportantNewsHeuristically(cleanTicker, cleanName, candidates, 2);
      return {
        items: fallback,
        usedAi: true,
        aiProvider: usedProvider,
        aiModel: usedModel
      };
    }
  } catch (err) {
    const fallback = selectImportantNewsHeuristically(cleanTicker, cleanName, candidates, 2);
    return {
      items: fallback,
      usedAi: false,
      aiProvider: 'heuristic',
      aiModel: 'filtro-rilevanza-locale',
      aiError: err.message
    };
  }

  const fallback = selectImportantNewsHeuristically(cleanTicker, cleanName, candidates, 2);
  return {
    items: fallback,
    usedAi: false,
    aiProvider: 'heuristic',
    aiModel: 'filtro-rilevanza-locale'
  };
}

/**
 * Collects all equity tickers visible in the Analysis section (portfolio + watchlist) for a user.
 */
function getAnalysisEquityTargets(dbInstance = getDb(), userId = 1, onlyTickers = null) {
  let user = null;
  try { user = dbInstance.prepare('SELECT role FROM users WHERE id = ?').get(userId); } catch {}
  const isAdmin = user && user.role === 'admin';
  const userScopeSql = isAdmin
    ? ''
    : 'AND t.portfolioId IN (SELECT portfolio_id FROM portfolio_users WHERE user_id = ?)';
  const params = isAdmin ? [] : [userId];

  const byTicker = new Map();

  try {
    const pRows = dbInstance.prepare(`
      SELECT
        TRIM(UPPER(t.assetTicker)) as ticker,
        COALESCE(MAX(a.name), TRIM(UPPER(t.assetTicker))) as name,
        COALESCE(MAX(a.type), 'EQUITY') as type,
        MAX(a.sector) as sector,
        MAX(a.country) as country,
        MAX(a.currency) as currency
      FROM transactions t
      LEFT JOIN assets a ON TRIM(UPPER(t.assetTicker)) = TRIM(UPPER(a.ticker))
      WHERE t.assetTicker IS NOT NULL
        AND TRIM(t.assetTicker) != ''
        AND TRIM(UPPER(t.assetTicker)) NOT IN ('CASH', 'EUR', 'USD', 'DEPOSIT', 'WITHDRAWAL')
        ${userScopeSql}
      GROUP BY TRIM(UPPER(t.assetTicker))
    `).all(...params);

    for (const r of pRows) {
      if (!r.ticker || !isEquityAssetType(r.type, r.ticker, r.name)) continue;
      byTicker.set(r.ticker, {
        ticker: r.ticker,
        name: r.name || r.ticker,
        sector: r.sector || null,
        country: r.country || null,
        currency: r.currency || 'USD'
      });
    }
  } catch {}

  try {
    const wRows = dbInstance.prepare(`
      SELECT
        TRIM(UPPER(w.ticker)) as ticker,
        COALESCE(a.name, w.name, w.ticker) as name,
        COALESCE(a.type, 'EQUITY') as type,
        a.sector,
        a.country,
        COALESCE(a.currency, 'USD') as currency
      FROM analysis_watchlist w
      LEFT JOIN assets a ON TRIM(UPPER(w.ticker)) = TRIM(UPPER(a.ticker))
    `).all();

    for (const w of wRows) {
      if (!w.ticker || !isEquityAssetType(w.type, w.ticker, w.name)) continue;
      if (!byTicker.has(w.ticker)) {
        byTicker.set(w.ticker, {
          ticker: w.ticker,
          name: w.name || w.ticker,
          sector: w.sector || null,
          country: w.country || null,
          currency: w.currency || 'USD'
        });
      }
    }
  } catch {}

  if (Array.isArray(onlyTickers) && onlyTickers.length > 0) {
    const requested = Array.from(new Set(onlyTickers.map(t => String(t || '').trim().toUpperCase()).filter(Boolean)));
    return requested.map(t => {
      if (byTicker.has(t)) return byTicker.get(t);
      const a = dbInstance.prepare('SELECT ticker, name, sector, country, currency FROM assets WHERE UPPER(ticker) = ?').get(t);
      return {
        ticker: t,
        name: a?.name || t,
        sector: a?.sector || null,
        country: a?.country || null,
        currency: a?.currency || 'USD'
      };
    });
  }

  return Array.from(byTicker.values()).sort((a, b) => a.ticker.localeCompare(b.ticker));
}

/**
 * Executes an on-demand AI news discovery & ranking pass across one or all Analisi equity assets,
 * persisting the top 2 important recent news items per asset in `asset_important_news`.
 */
async function runAiNewsSearchForAssets({
  dbInstance = getDb(),
  userId = 1,
  tickers = null,
  provider = null,
  model = null,
  apiKey = null,
  concurrency = 3,
  candidateFetcher = null,
  aiExecutor = null,
  skipLive = false
} = {}) {
  const targets = getAnalysisEquityTargets(dbInstance, userId, tickers);
  if (targets.length === 0) {
    return {
      success: true,
      totalAssets: 0,
      analyzedAssets: 0,
      updatedAssets: 0,
      totalNewsSaved: 0,
      aiUsedCount: 0,
      heuristicFallbackCount: 0,
      hasAiKey: false,
      aiProvider: null,
      aiModel: null,
      details: []
    };
  }

  const aiConfig = resolveNewsAiConfig({ dbInstance, userId, provider, model, apiKey });
  let tavilyKey = null;
  try {
    tavilyKey = getSetting(userId, 'tavily_api_key', true) || process.env.TAVILY_API_KEY || null;
  } catch {
    tavilyKey = process.env.TAVILY_API_KEY || null;
  }

  const details = new Array(targets.length);
  let cursor = 0;

  async function worker() {
    while (cursor < targets.length) {
      const idx = cursor++;
      const asset = targets[idx];
      try {
        const candidates = typeof candidateFetcher === 'function'
          ? await candidateFetcher(asset)
          : await scrapeImportantNewsCandidates(asset.ticker, asset.name, {
              country: asset.country,
              currency: asset.currency,
              tavilyKey,
              skipLive
            });

        const selection = await selectImportantNewsWithAi({
          ticker: asset.ticker,
          name: asset.name,
          sector: asset.sector,
          country: asset.country,
          candidates,
          aiConfig,
          aiExecutor,
          userId,
          dbInstance
        });

        let savedCount = 0;
        if (Array.isArray(selection.items) && selection.items.length > 0) {
          savedCount = saveImportantNewsForTicker(asset.ticker, selection.items, {
            aiModel: selection.aiModel,
            aiProvider: selection.aiProvider,
            userId
          }, dbInstance);
        }

        details[idx] = {
          ticker: asset.ticker,
          name: asset.name,
          candidatesCount: Array.isArray(candidates) ? candidates.length : 0,
          savedCount,
          usedAi: Boolean(selection.usedAi),
          aiProvider: selection.aiProvider || null,
          aiModel: selection.aiModel || null,
          error: selection.aiError || selection.reason || null
        };
      } catch (err) {
        details[idx] = {
          ticker: asset.ticker,
          name: asset.name,
          candidatesCount: 0,
          savedCount: 0,
          usedAi: false,
          aiProvider: null,
          aiModel: null,
          error: err.message
        };
      }
    }
  }

  const workerCount = Math.min(Math.max(1, Number(concurrency) || 3), targets.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  const validDetails = details.filter(Boolean);
  return {
    success: true,
    totalAssets: targets.length,
    analyzedAssets: validDetails.length,
    updatedAssets: validDetails.filter(d => d.savedCount > 0).length,
    totalNewsSaved: validDetails.reduce((acc, d) => acc + (d.savedCount || 0), 0),
    aiUsedCount: validDetails.filter(d => d.usedAi).length,
    heuristicFallbackCount: validDetails.filter(d => !d.usedAi && d.savedCount > 0).length,
    hasAiKey: Boolean(aiConfig || typeof aiExecutor === 'function'),
    aiProvider: aiConfig?.provider || (typeof aiExecutor === 'function' ? 'custom' : 'heuristic'),
    aiModel: aiConfig?.model || (typeof aiExecutor === 'function' ? 'custom-ai' : 'filtro-rilevanza-locale'),
    details: validDetails
  };
}

module.exports = {
  getUserPortfolioAssets,
  cleanCompanyName,
  decodeHtmlEntities,
  scrapeGoogleNewsForAsset,
  fetchGoogleNewsRssItems,
  fetchBingNewsRssItems,
  unwrapBingNewsUrl,
  fetchDirectArticleExcerpt,
  stripHtmlText,
  sanitizeNewsSummaryText,
  scrapeYahooNewsForAsset,
  saveNewsArticles,
  scrapePortfolioNews,
  getLatestPortfolioNews,
  formatRelativeTime,
  sanitizeNewsUrl,
  getImportantNewsForTicker,
  getImportantNewsMapForTickers,
  saveImportantNewsForTicker,
  scrapeImportantNewsCandidates,
  resolveNewsAiConfig,
  selectImportantNewsHeuristically,
  selectImportantNewsWithAi,
  getAnalysisEquityTargets,
  runAiNewsSearchForAssets
};
