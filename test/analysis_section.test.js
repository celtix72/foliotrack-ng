const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const path = require('path');
const fs = require('fs');

process.env.NODE_ENV = 'test';
process.env.ADMIN_USERNAME = 'admin';
process.env.ADMIN_PASSWORD = 'admin123';

const { initDb, closeDb, getDb } = require('../src/db');
const app = require('../src/app');

describe('Stock Analysis & Watchlist Section (Analisi, SL/TP & Fundamentals)', () => {
  let server;
  let baseUrl;
  let authToken;
  let portfolioId;
  const testDbPath = path.join(__dirname, 'test_analysis_section.db');

  before(async () => {
    if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
    initDb(testDbPath);

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    const port = server.address().port;
    baseUrl = `http://127.0.0.1:${port}`;

    // Login as admin
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin123' })
    });
    assert.equal(loginRes.status, 200);
    const loginData = await loginRes.json();
    authToken = loginData.token;

    // Create portfolio and seed transactions with equities
    const db = getDb();
    const pInfo = db.prepare(`
      INSERT INTO portfolios (name, type, currency, initialCash)
      VALUES ('Analisi Test Portfolio', 'Trading', 'EUR', 10000.0)
    `).run();
    portfolioId = pInfo.lastInsertRowid;

    // Seed test equity assets
    db.prepare(`
      INSERT OR REPLACE INTO assets (ticker, name, type, currentPrice, currency)
      VALUES
        ('AAPL', 'Apple Inc.', 'EQUITY', 180.0, 'USD'),
        ('ISP.MI', 'Intesa Sanpaolo', 'EQUITY', 3.50, 'EUR'),
        ('SWDA.MI', 'MSCI World ETF', 'ETF', 90.0, 'EUR')
    `).run();

    // Seed transaction for AAPL and ISP.MI (SWDA is ETF, so excluded from pure equity analysis)
    db.prepare(`
      INSERT INTO transactions (portfolioId, date, type, assetTicker, quantity, price, amount)
      VALUES
        (?, '2024-01-15', 'BUY', 'AAPL', 10, 150.0, 1500.0),
        (?, '2024-02-20', 'BUY', 'ISP.MI', 1000, 3.0, 3000.0),
        (?, '2024-03-01', 'BUY', 'SWDA.MI', 20, 85.0, 1700.0)
    `).run(portfolioId, portfolioId, portfolioId);

    // Seed historical quotes for AAPL to compute variations
    const today = new Date();
    const dateMinus = (d) => new Date(today.getTime() - d * 86400000).toISOString().split('T')[0];

    const quoteStmt = db.prepare(`
      INSERT OR REPLACE INTO asset_quotes (ticker, date, close, volume, source)
      VALUES (?, ?, ?, 1000, 'YAHOO')
    `);

    quoteStmt.run('AAPL', dateMinus(8), 170.0);   // ~1W ago: close = 170 -> variation ~ +5.88%
    quoteStmt.run('AAPL', dateMinus(35), 160.0);  // ~1M ago: close = 160 -> variation ~ +12.5%
    quoteStmt.run('AAPL', dateMinus(95), 150.0);  // ~3M ago: close = 150 -> variation ~ +20.0%
    quoteStmt.run('AAPL', dateMinus(370), 140.0); // ~1Y ago: close = 140 -> variation ~ +28.57%
    quoteStmt.run('AAPL', dateMinus(1100), 120.0);// ~3Y ago: close = 120 -> variation ~ +50.0%
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    closeDb();
    if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
  });

  test('GET /analysis serves Desktop HTML with dedicated sidebar menu item and native dialogs', async () => {
    const res = await fetch(`${baseUrl}/analysis?view=desktop`, {
      headers: {
        Authorization: `Bearer ${authToken}`,
        Cookie: `foliotrack_token=${authToken}`
      }
    });
    assert.equal(res.status, 200);
    const html = await res.text();

    assert.ok(html.includes('Analisi Titoli Azionari'), 'Must include main title');
    assert.ok(html.includes('data-page="analysis"'), 'Sidebar must include dedicated Analisi nav item');
    assert.ok(html.includes('dialog id="fundamentalsModal"'), 'Must include native dialog for fundamentals');
    assert.ok(html.includes('dialog id="addAssetModal"'), 'Must include native dialog for adding monitored asset');
    assert.ok(html.includes('dialog id="editTargetsModal"'), 'Must include native dialog for editing SL/TP');
    assert.ok(html.includes('Stop Loss (SL)'), 'Must include Stop Loss column');
    assert.ok(html.includes('Take Profit (TP)'), 'Must include Take Profit column');
    assert.ok(html.includes('PEG'), 'Must include PEG column');
    assert.ok(html.includes('chart.umd.min.js'), 'Must include Chart.js vendor script');
  });

  test('GET /analysis?view=mobile serves Mobile HTML with bottom nav item and compact layout', async () => {
    const res = await fetch(`${baseUrl}/analysis?view=mobile`, {
      headers: {
        Authorization: `Bearer ${authToken}`,
        Cookie: `foliotrack_token=${authToken}`
      }
    });
    assert.equal(res.status, 200);
    const html = await res.text();

    assert.ok(html.includes('Analisi Azionaria'), 'Must include mobile title');
    assert.ok(html.includes('id="mobile-bottom-nav"'), 'Must include mobile bottom nav');
    assert.ok(html.includes('data-mobile-page="tools"'), 'Mobile nav must include Strumenti');
    assert.ok(html.includes('mAnalysisListContainer'), 'Must include mobile list container');
    assert.ok(html.includes('dialog id="fundamentalsModal"'), 'Must include mobile dialog for fundamentals');
  });

  test('GET /api/analysis returns portfolio equity assets with 1W, 1M, 3M, 1Y, 3Y variations and target levels', async () => {
    const res = await fetch(`${baseUrl}/api/analysis`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(res.status, 200);
    const data = await res.json();

    assert.equal(data.success, true);
    assert.ok(Array.isArray(data.assets), 'Assets must be an array');
    assert.ok(data.stats, 'Must return stats summary');

    // AAPL and ISP.MI should be present (both are equities from transactions)
    const aapl = data.assets.find(x => x.ticker === 'AAPL');
    assert.ok(aapl, 'AAPL must be present in analysis assets');
    assert.equal(aapl.origin, 'OPEN', 'AAPL must have origin OPEN');
    assert.equal(aapl.inPortfolio, true);
    assert.equal(aapl.currentPrice, 180.0);

    // Verify variations
    assert.ok(aapl.variations, 'Must have variations object');
    assert.equal(typeof aapl.variations['1W'], 'number');
    assert.equal(typeof aapl.variations['1M'], 'number');
    assert.equal(typeof aapl.variations['3M'], 'number');
    assert.equal(typeof aapl.variations['1Y'], 'number');
    assert.equal(typeof aapl.variations['3Y'], 'number');
    assert.ok(aapl.variations['1W'] > 5.0, '1W variation should reflect price change (180 vs 170)');

    // SWDA.MI should NOT be present (it is an ETF, not an equity/stock)
    const swda = data.assets.find(x => x.ticker === 'SWDA.MI');
    assert.equal(swda, undefined, 'ETFs must not be included in equity analysis list');
  });

  test('POST /api/analysis/watchlist adds a new monitored equity asset with SL & TP', async () => {
    const postRes = await fetch(`${baseUrl}/api/analysis/watchlist`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        ticker: 'NVDA',
        name: 'NVIDIA Corporation',
        stopLoss: 110.0,
        takeProfit: 160.0,
        notes: 'Watchlist AI chipmaker'
      })
    });
    assert.equal(postRes.status, 201);
    const postData = await postRes.json();
    assert.equal(postData.success, true);
    assert.equal(postData.ticker, 'NVDA');
    assert.equal(postData.stopLoss, 110.0);
    assert.equal(postData.takeProfit, 160.0);

    // Verify it appears in GET /api/analysis
    const listRes = await fetch(`${baseUrl}/api/analysis`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const listData = await listRes.json();
    const nvda = listData.assets.find(x => x.ticker === 'NVDA');
    assert.ok(nvda, 'NVDA must be present in analysis list');
    assert.equal(nvda.origin, 'WATCHLIST', 'NVDA without portfolio trades must have origin WATCHLIST');
    assert.equal(nvda.inPortfolio, false);
    assert.equal(nvda.isMonitored, true);
    assert.equal(nvda.stopLoss, 110.0);
    assert.equal(nvda.takeProfit, 160.0);
  });

  test('PUT /api/analysis/:ticker/targets updates Stop Loss and Take Profit levels and flags alert status', async () => {
    // Set SL for AAPL to 185.0 (AAPL price is 180.0, so currentPrice <= SL -> TRIGGERED)
    const putRes = await fetch(`${baseUrl}/api/analysis/AAPL/targets`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        stopLoss: 185.0,
        takeProfit: 220.0
      })
    });
    assert.equal(putRes.status, 200);
    const putData = await putRes.json();
    assert.equal(putData.success, true);
    assert.equal(putData.stopLoss, 185.0);
    assert.equal(putData.takeProfit, 220.0);

    // Check GET /api/analysis reflecting TRIGGERED SL status
    const listRes = await fetch(`${baseUrl}/api/analysis`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const listData = await listRes.json();
    const aapl = listData.assets.find(x => x.ticker === 'AAPL');
    assert.equal(aapl.slStatus, 'TRIGGERED', 'AAPL slStatus must be TRIGGERED because price 180 <= SL 185');
  });

  test('GET /api/analysis/:ticker/fundamentals returns Yahoo Finance fundamental metrics and caches result', async () => {
    // Seed fundamentals cache directly to test endpoint contract and caching
    const db = getDb();
    const mockFundamentals = {
      ticker: 'AAPL',
      companyName: 'Apple Inc.',
      sector: 'Technology',
      industry: 'Consumer Electronics',
      marketCap: 2800000000000,
      trailingPE: 28.5,
      forwardPE: 25.0,
      pegRatio: 2.1,
      priceToBook: 42.0,
      priceToSales: 7.5,
      dividendYield: 0.55,
      targetMeanPrice: 210.0,
      recommendationKey: 'buy',
      numberOfAnalystOpinions: 38,
      latestQuarter: {
        quarter: '3Q2026',
        epsActual: 2.10,
        epsEstimate: 1.98,
        surprisePercent: 6.06,
        revenue: 114000000000,
        earnings: 30000000000,
        profitMargin: 26.3
      },
      revenueHistory: [
        { year: 2023, revenue: 383000000000, earnings: 96000000000 },
        { year: 2024, revenue: 391000000000, earnings: 93000000000 }
      ],
      peHistory: [
        { year: '2023', pe: 25.6 },
        { year: '2024', pe: 35.0 },
        { year: 'Attuale', pe: 28.5 }
      ]
    };

    db.prepare(`
      INSERT OR REPLACE INTO analysis_fundamentals_cache (ticker, data, updatedAt)
      VALUES ('AAPL', ?, datetime('now'))
    `).run(JSON.stringify(mockFundamentals));

    const res = await fetch(`${baseUrl}/api/analysis/AAPL/fundamentals`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(res.status, 200);
    const data = await res.json();

    assert.equal(data.success, true);
    assert.equal(data.ticker, 'AAPL');
    assert.ok(data.fundamentals, 'Must return fundamentals');
    assert.equal(data.fundamentals.sector, 'Technology');
    assert.equal(data.fundamentals.trailingPE, 28.5);
    assert.equal(data.fundamentals.pegRatio, 2.1);
    assert.equal(data.fundamentals.recommendationKey, 'buy');
    assert.ok(data.fundamentals.latestQuarter, 'Must return latestQuarter data');
    assert.equal(data.fundamentals.latestQuarter.quarter, '3Q2026');
    assert.equal(data.fundamentals.latestQuarter.surprisePercent, 6.06);
    assert.ok(Array.isArray(data.fundamentals.revenueHistory), 'Must return revenueHistory array');
    assert.equal(data.fundamentals.revenueHistory.length, 2);
    assert.ok(Array.isArray(data.fundamentals.peHistory), 'Must return peHistory array');
    assert.equal(data.fundamentals.peHistory.length, 3);
    assert.equal(data.source, 'CACHE');
  });

  test('DELETE /api/analysis/watchlist/:ticker removes monitored asset from watchlist', async () => {
    const delRes = await fetch(`${baseUrl}/api/analysis/watchlist/NVDA`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(delRes.status, 200);
    const delData = await delRes.json();
    assert.equal(delData.success, true);
    assert.equal(delData.removed, true);

    // Verify it is no longer in GET /api/analysis
    const listRes = await fetch(`${baseUrl}/api/analysis`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const listData = await listRes.json();
    const nvda = listData.assets.find(x => x.ticker === 'NVDA');
    assert.equal(nvda, undefined, 'NVDA should be removed from analysis list');
  });

  test('PUT /api/analysis/:ticker/monitoring toggles notification monitoring state and persists in SQLite', async () => {
    // 1. AAPL is in portfolio and initially isMonitored is true
    const initListRes = await fetch(`${baseUrl}/api/analysis`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const initData = await initListRes.json();
    const aaplInit = initData.assets.find(x => x.ticker === 'AAPL');
    assert.ok(aaplInit);
    assert.equal(aaplInit.isMonitored, true);

    // 2. Disable monitoring for AAPL via PUT
    const putRes1 = await fetch(`${baseUrl}/api/analysis/AAPL/monitoring`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({ isMonitored: false })
    });
    assert.equal(putRes1.status, 200);
    const putData1 = await putRes1.json();
    assert.equal(putData1.success, true);
    assert.equal(putData1.ticker, 'AAPL');
    assert.equal(putData1.isMonitored, false);

    // Verify persisted in SQLite
    const db = getDb();
    const row1 = db.prepare('SELECT isMonitored FROM analysis_watchlist WHERE ticker = ?').get('AAPL');
    assert.ok(row1);
    assert.equal(row1.isMonitored, 0);

    // Verify reflected in GET /api/analysis
    const listResAfter = await fetch(`${baseUrl}/api/analysis`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const dataAfter = await listResAfter.json();
    const aaplAfter = dataAfter.assets.find(x => x.ticker === 'AAPL');
    assert.ok(aaplAfter);
    assert.equal(aaplAfter.isMonitored, false);

    // 3. Re-enable monitoring via toggle (omitted body)
    const putRes2 = await fetch(`${baseUrl}/api/analysis/AAPL/monitoring`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      }
    });
    assert.equal(putRes2.status, 200);
    const putData2 = await putRes2.json();
    assert.equal(putData2.success, true);
    assert.equal(putData2.isMonitored, true);

    const row2 = db.prepare('SELECT isMonitored FROM analysis_watchlist WHERE ticker = ?').get('AAPL');
    assert.equal(row2.isMonitored, 1);
  });

  test('Asset notification suppression: disabled asset sends no push notifications or price alerts', async () => {
    const { checkAssetChangeNotifications } = require('../src/services/notificationService');
    const { checkAndSendAssetAlerts } = require('../src/services/telegramService');
    const db = getDb();

    // Set AAPL changePercent to +8.5% (above default 5% threshold) and set Stop Loss to 190.0 (above current 180.0)
    db.prepare("UPDATE assets SET changePercent = 8.5, currentPrice = 180.0 WHERE ticker = 'AAPL'").run();
    db.prepare(`
      INSERT INTO analysis_watchlist (ticker, name, stopLoss, isMonitored, updatedAt)
      VALUES ('AAPL', 'Apple Inc.', 190.0, 1, datetime('now'))
      ON CONFLICT(ticker) DO UPDATE SET stopLoss = 190.0, isMonitored = 1
    `).run();

    // With isMonitored = 1: checkAssetChangeNotifications finds AAPL
    const notifResultActive = await checkAssetChangeNotifications(1);
    const aaplFoundActive = notifResultActive.triggered.find(x => x.ticker === 'AAPL');
    assert.ok(aaplFoundActive, 'When monitored, AAPL must trigger asset change notification');

    const alertResultActive = await checkAndSendAssetAlerts(1, { notify: false });
    const aaplAlertActive = alertResultActive.triggered.find(x => x.ticker === 'AAPL');
    assert.ok(aaplAlertActive, 'When monitored, AAPL must trigger price / SL alert');

    // Now disable monitoring for AAPL (isMonitored = 0)
    db.prepare("UPDATE analysis_watchlist SET isMonitored = 0 WHERE ticker = 'AAPL'").run();

    // Verify checkAssetChangeNotifications does NOT trigger for AAPL
    const notifResultDisabled = await checkAssetChangeNotifications(1);
    const aaplFoundDisabled = notifResultDisabled.triggered.find(x => x.ticker === 'AAPL');
    assert.equal(aaplFoundDisabled, undefined, 'When disabled, AAPL must NOT trigger asset change notification');

    // Verify checkAndSendAssetAlerts does NOT trigger for AAPL
    const alertResultDisabled = await checkAndSendAssetAlerts(1, { notify: false });
    const aaplAlertDisabled = alertResultDisabled.triggered.find(x => x.ticker === 'AAPL');
    assert.equal(aaplAlertDisabled, undefined, 'When disabled, AAPL must NOT trigger price / SL alert');
  });

  test('Frontend analysis.js contains eye icon rendering and toggle action', () => {
    const jsPath = path.join(__dirname, '../public/analysis.js');
    const content = fs.readFileSync(jsPath, 'utf8');

    assert.ok(content.includes('function renderEyeIcon'), 'Must define renderEyeIcon helper');
    assert.ok(content.includes('function toggleAssetMonitoring'), 'Must define toggleAssetMonitoring');
    assert.ok(content.includes('data-action="toggle-monitor"'), 'Must bind toggle-monitor action');
    assert.ok(content.includes('/api/analysis/'), 'Must call analysis API');
    assert.ok(content.includes('/monitoring'), 'Must call /monitoring endpoint');
  });

  test('Stock (e.g. MU) with preexisting watchlist entry and purchased in portfolio is classified as inPortfolio = true (PORTAFOGLIO)', async () => {
    const db = getDb();

    // 1. Initially insert MU in watchlist
    db.prepare(`
      INSERT OR REPLACE INTO analysis_watchlist (ticker, name, isMonitored, updatedAt)
      VALUES ('MU', 'Micron Technology Inc.', 1, datetime('now'))
    `).run();

    // Verify initially it is not in portfolio
    let res = await fetch(`${baseUrl}/api/analysis`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    let data = await res.json();
    let mu = data.assets.find(x => x.ticker === 'MU');
    assert.ok(mu, 'MU must exist in analysis list');
    assert.equal(mu.inPortfolio, false, 'Before purchase, MU should be in watchlist only');

    // 2. Insert asset with NULL type (simulating quote fetch without explicit type) and BUY transaction
    db.prepare(`
      INSERT OR REPLACE INTO assets (ticker, name, type, currentPrice, currency)
      VALUES ('MU', 'Micron Technology Inc.', NULL, 110.0, 'USD')
    `).run();

    db.prepare(`
      INSERT INTO transactions (portfolioId, date, type, assetTicker, quantity, price, amount)
      VALUES (?, '2024-04-01', 'BUY', 'MU', 15, 105.0, 1575.0)
    `).run(portfolioId);

    // 3. Query /api/analysis again
    res = await fetch(`${baseUrl}/api/analysis`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    data = await res.json();
    mu = data.assets.find(x => x.ticker === 'MU');
    assert.ok(mu, 'MU must exist in analysis list');
    assert.equal(mu.inPortfolio, true, 'After purchase, MU must have inPortfolio = true');
    assert.equal(mu.origin, 'OPEN', 'Purchased MU with remaining position must have origin OPEN');
    assert.equal(mu.ticker, 'MU');
  });

  test('Asset origin classification: OPEN for active holdings, CLOSE for fully sold positions, WATCHLIST for untraded', async () => {
    const db = getDb();

    // 1. Create a stock MSFT that was bought and then completely sold out (CLOSE)
    db.prepare(`
      INSERT OR REPLACE INTO assets (ticker, name, type, currentPrice, currency)
      VALUES ('MSFT', 'Microsoft Corporation', 'EQUITY', 420.0, 'USD')
    `).run();

    db.prepare(`
      INSERT INTO transactions (portfolioId, date, type, assetTicker, quantity, price, amount)
      VALUES
        (?, '2024-03-01', 'BUY', 'MSFT', 10, 400.0, 4000.0),
        (?, '2024-04-10', 'SELL', 'MSFT', 10, 420.0, 4200.0)
    `).run(portfolioId, portfolioId);

    // 2. Create a stock GOOGL that is only added in analysis_watchlist, never traded (WATCHLIST)
    db.prepare(`
      INSERT OR REPLACE INTO assets (ticker, name, type, currentPrice, currency)
      VALUES ('GOOGL', 'Alphabet Inc.', 'EQUITY', 175.0, 'USD')
    `).run();

    db.prepare(`
      INSERT OR REPLACE INTO analysis_watchlist (ticker, name, isMonitored, updatedAt)
      VALUES ('GOOGL', 'Alphabet Inc.', 1, datetime('now'))
    `).run();

    // 3. Query GET /api/analysis
    const res = await fetch(`${baseUrl}/api/analysis`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true);

    // Check MSFT -> CLOSE
    const msft = data.assets.find(x => x.ticker === 'MSFT');
    assert.ok(msft, 'MSFT must be present in analysis list');
    assert.equal(msft.origin, 'CLOSE', 'MSFT with 0 net quantity and past trades must have origin CLOSE');
    assert.equal(msft.inPortfolio, false, 'CLOSE asset must have inPortfolio = false');
    assert.equal(msft.netQuantity, 0);

    // Check GOOGL -> WATCHLIST
    const googl = data.assets.find(x => x.ticker === 'GOOGL');
    assert.ok(googl, 'GOOGL must be present in analysis list');
    assert.equal(googl.origin, 'WATCHLIST', 'GOOGL with zero trades must have origin WATCHLIST');
    assert.equal(googl.inPortfolio, false);

    // Check AAPL -> OPEN
    const aapl = data.assets.find(x => x.ticker === 'AAPL');
    assert.ok(aapl);
    assert.equal(aapl.origin, 'OPEN', 'AAPL with active holding must have origin OPEN');
    assert.equal(aapl.inPortfolio, true);

    // Verify stats include counts
    assert.ok(data.stats.openCount >= 1);
    assert.ok(data.stats.closeCount >= 1);
    assert.ok(data.stats.watchlistCount >= 1);
  });

  test('GET /api/market/chart/:ticker includes today updated quote from assets table', async () => {
    const db = getDb();
    const todayStr = new Date().toISOString().split('T')[0];
    const testTicker = 'TEST_CHART_LIVE';

    db.prepare(`
      INSERT OR REPLACE INTO assets (ticker, name, type, currentPrice, previousClose, currency, quoteDate)
      VALUES (?, 'Test Chart Live Holding', 'EQUITY', 245.50, 240.00, 'EUR', ?)
    `).run(testTicker, todayStr);

    // Seed historical quotes older than today
    db.prepare(`
      INSERT OR REPLACE INTO asset_quotes (ticker, date, close, volume, source)
      VALUES (?, date('now', '-2 days'), 235.0, 1000, 'YAHOO'),
             (?, date('now', '-1 day'), 240.0, 1200, 'YAHOO')
    `).run(testTicker, testTicker);

    const res = await fetch(`${baseUrl}/api/market/chart/${testTicker}?range=1M`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(res.status, 200);
    const data = await res.json();

    assert.equal(data.success, true);
    assert.ok(Array.isArray(data.points) && data.points.length >= 3);
    const lastPoint = data.points[data.points.length - 1];
    assert.equal(lastPoint.date, todayStr, 'Last point on chart must have today date');
    assert.equal(lastPoint.close, 245.50, 'Last point on chart must match today updated currentPrice');

    // Cleanup
    db.prepare('DELETE FROM asset_quotes WHERE ticker = ?').run(testTicker);
    db.prepare('DELETE FROM assets WHERE ticker = ?').run(testTicker);
  });

  test('Frontend analysis.js contains modal price chart canvas, range switcher buttons, and BUY/SELL marker plugins', async () => {
    const fs = require('fs');
    const path = require('path');
    const js = fs.readFileSync(path.join(__dirname, '../public/analysis.js'), 'utf8');

    assert.ok(js.includes('modalPriceChartCanvas'), 'analysis.js must contain modalPriceChartCanvas');
    assert.ok(js.includes('loadModalPriceChart'), 'analysis.js must define loadModalPriceChart');
    assert.ok(js.includes('modalTransactionLabels'), 'analysis.js must register modalTransactionLabels plugin for BUY/SELL badges');
    assert.ok(js.includes('chart-range-btn'), 'analysis.js must support interactive range switcher');
    assert.ok(js.includes('activePriceChart'), 'analysis.js must track and cleanup activePriceChart');
  });

  test('Frontend analysis.js and asset_drawer.js include trading volume series and yVolume scale', () => {
    const fs = require('fs');
    const path = require('path');
    const analysisJs = fs.readFileSync(path.join(__dirname, '../public/analysis.js'), 'utf8');
    const drawerJs = fs.readFileSync(path.join(__dirname, '../public/asset_drawer.js'), 'utf8');

    assert.ok(analysisJs.includes('yVolume'), 'analysis.js must configure yVolume scale');
    assert.ok(analysisJs.includes("label: 'Volume'"), 'analysis.js must define Volume dataset');
    assert.ok(drawerJs.includes('yVolume'), 'asset_drawer.js must configure yVolume scale');
    assert.ok(drawerJs.includes("label: 'Volume'"), 'asset_drawer.js must define Volume dataset');
  });

  test('Yahoo Finance service exports fetchFinvizPeg and supports multi-source PEG resolution', () => {
    const yf = require('../src/services/yahooFinance');
    assert.equal(typeof yf.fetchFinvizPeg, 'function', 'yahooFinance must export fetchFinvizPeg');
  });

  test('Analysis modal UI contains real-time ticker search input, spinner, dropdown and quote hint on desktop and mobile', () => {
    const desktopHtml = fs.readFileSync(path.join(__dirname, '../private_views/analysis.html'), 'utf8');
    const mobileHtml = fs.readFileSync(path.join(__dirname, '../private_views/analysis_mobile.html'), 'utf8');

    for (const html of [desktopHtml, mobileHtml]) {
      assert.ok(html.includes('id="addTickerInput"'), 'Modal must have addTickerInput');
      assert.ok(html.includes('id="addTickerSpinner"'), 'Modal must have addTickerSpinner');
      assert.ok(html.includes('id="addTickerDropdown"'), 'Modal must have addTickerDropdown');
      assert.ok(html.includes('id="addAssetQuoteHint"'), 'Modal must have addAssetQuoteHint');
    }
  });

  test('Frontend analysis.js implements real-time multi-market search autocomplete and live price hint', () => {
    const js = fs.readFileSync(path.join(__dirname, '../public/analysis.js'), 'utf8');

    assert.ok(js.includes('setupTickerAutocomplete'), 'analysis.js must define setupTickerAutocomplete');
    assert.ok(js.includes('renderSearchDropdown'), 'analysis.js must define renderSearchDropdown');
    assert.ok(js.includes('getMarketInfo'), 'analysis.js must define getMarketInfo for multi-market badges');
    assert.ok(js.includes('Borsa Italiana'), 'analysis.js must support Borsa Italiana');
    assert.ok(js.includes('NASDAQ'), 'analysis.js must support NASDAQ');
    assert.ok(js.includes('NYSE'), 'analysis.js must support NYSE');
    assert.ok(js.includes('XETRA'), 'analysis.js must support XETRA');
    assert.ok(js.includes('selectSearchSuggestion'), 'analysis.js must define selectSearchSuggestion');
    assert.ok(js.includes('/api/market/search?q='), 'analysis.js must query multi-market search endpoint');
    assert.ok(js.includes('/api/market/quote/'), 'analysis.js must query live quote on suggestion select');
  });

  test('GET /api/market/search returns multi-market equity search results for company name and ticker', async () => {
    // 1. Search by name 'Intesa' (Borsa Italiana)
    const resName = await fetch(`${baseUrl}/api/market/search?q=Intesa`);
    assert.equal(resName.status, 200);
    const dataName = await resName.json();
    assert.equal(dataName.success, true);
    assert.ok(Array.isArray(dataName.results));
    assert.ok(dataName.results.length > 0);
    const isp = dataName.results.find(r => r.ticker === 'ISP.MI');
    assert.ok(isp, 'Searching "Intesa" should include ISP.MI');
    assert.equal(isp.type, 'EQUITY');

    // 2. Search by ticker 'NVDA' (NASDAQ / US)
    const resTicker = await fetch(`${baseUrl}/api/market/search?q=NVDA`);
    assert.equal(resTicker.status, 200);
    const dataTicker = await resTicker.json();
    assert.equal(dataTicker.success, true);
    assert.ok(Array.isArray(dataTicker.results));
    const nvda = dataTicker.results.find(r => r.ticker === 'NVDA');
    assert.ok(nvda, 'Searching "NVDA" should include NVDA');
  });

  test('Dividend and Interest transaction markers in asset_drawer.js and analysis.js anchor to price curve (points[i].close) and avoid 0 or arbitrary Y positions', () => {
    const fs = require('fs');
    const path = require('path');
    const analysisJs = fs.readFileSync(path.join(__dirname, '../public/analysis.js'), 'utf8');
    const drawerJs = fs.readFileSync(path.join(__dirname, '../public/asset_drawer.js'), 'utf8');

    for (const code of [analysisJs, drawerJs]) {
      // Must identify DIVIDEND / INTEREST as distributions
      assert.ok(code.includes('isDivOrInterest = mainTx.type === \'DIVIDEND\' || mainTx.type === \'INTEREST\''));
      // Must anchor yVal to points[i].close
      assert.ok(code.includes('yVal = (points[i] && typeof points[i].close === \'number\' && points[i].close > 0)'));
      // Must NOT fallback to mainTx.price when isDivOrInterest is true
      assert.ok(code.includes('if (yVal === null && !isDivOrInterest && mainTx.price && Number(mainTx.price) > 0)'));
    }
  });

  test('Stock charts in asset_drawer.js and analysis.js replace the 5Y period with 3Y', () => {
    const fs = require('fs');
    const path = require('path');
    const analysisJs = fs.readFileSync(path.join(__dirname, '../public/analysis.js'), 'utf8');
    const drawerJs = fs.readFileSync(path.join(__dirname, '../public/asset_drawer.js'), 'utf8');

    for (const code of [analysisJs, drawerJs]) {
      assert.ok(code.includes('data-range="3Y"'), 'Stock chart must include 3Y range button');
      assert.ok(!code.includes('data-range="5Y"'), 'Stock chart must not include 5Y range button');
    }
  });

  test('PUT /api/analysis/:ticker/notes saves, updates, and clears investment notes', async () => {
    // 1. Save an investment note for AAPL
    const saveRes = await fetch(`${baseUrl}/api/analysis/AAPL/notes`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({ notes: 'Tesi: solido posizionamento AI con Apple Intelligence e buyback aggressivo.' })
    });
    assert.equal(saveRes.status, 200);
    const saveData = await saveRes.json();
    assert.equal(saveData.success, true);
    assert.equal(saveData.ticker, 'AAPL');
    assert.equal(saveData.notes, 'Tesi: solido posizionamento AI con Apple Intelligence e buyback aggressivo.');

    // 2. Verify GET /api/analysis reflects the note
    const getRes = await fetch(`${baseUrl}/api/analysis`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(getRes.status, 200);
    const getData = await getRes.json();
    assert.equal(getData.success, true);
    const aapl = getData.assets.find(a => a.ticker === 'AAPL');
    assert.ok(aapl);
    assert.equal(aapl.notes, 'Tesi: solido posizionamento AI con Apple Intelligence e buyback aggressivo.');

    // 3. Clear the note by sending null or empty string
    const clearRes = await fetch(`${baseUrl}/api/analysis/AAPL/notes`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({ notes: '' })
    });
    assert.equal(clearRes.status, 200);
    const clearData = await clearRes.json();
    assert.equal(clearData.success, true);
    assert.equal(clearData.notes, null);

    // 4. Verify note is cleared in DB
    const db = getDb();
    const row = db.prepare('SELECT notes FROM analysis_watchlist WHERE ticker = ?').get('AAPL');
    assert.equal(row.notes, null);
  });

  test('Watchlist analysis UI templates and analysis.js include investment note dialog, icons, and tooltips', () => {
    const desktopHtml = fs.readFileSync(path.join(__dirname, '../private_views/analysis.html'), 'utf8');
    const mobileHtml = fs.readFileSync(path.join(__dirname, '../private_views/analysis_mobile.html'), 'utf8');
    const analysisJs = fs.readFileSync(path.join(__dirname, '../public/analysis.js'), 'utf8');

    // Modals
    assert.ok(desktopHtml.includes('id="assetNoteModal"'), 'Desktop HTML must contain assetNoteModal dialog');
    assert.ok(desktopHtml.includes('id="noteModalText"'), 'Desktop HTML must contain noteModalText');
    assert.ok(mobileHtml.includes('id="assetNoteModal"'), 'Mobile HTML must contain assetNoteModal dialog');
    assert.ok(mobileHtml.includes('id="noteModalText"'), 'Mobile HTML must contain noteModalText');

    // analysis.js features
    assert.doesNotThrow(() => {
      new Function(analysisJs);
    }, 'analysis.js must be syntactically valid JS');

    assert.ok(analysisJs.includes('function renderNoteIcon'), 'analysis.js must implement renderNoteIcon');
    assert.ok(analysisJs.includes('function openNoteModal'), 'analysis.js must implement openNoteModal');
    assert.ok(analysisJs.includes('data-action="note"'), 'analysis.js must support data-action="note"');
    assert.ok(analysisJs.includes('/api/analysis/${encodeURIComponent(currentNoteTicker)}/notes'), 'analysis.js must call PUT /notes endpoint');
  });

  test('GET /api/analysis/:ticker/fundamentals resolves .MI European tickers (SRG.MI, TRN.MI) despite partial Yahoo quarterly schema', async () => {
    const yahooFinance = require('../src/services/yahooFinance');
    const srgFund = await yahooFinance.getFundamentals('SRG.MI');
    const trnFund = await yahooFinance.getFundamentals('TRN.MI');

    assert.ok(srgFund, 'SRG.MI fundamentals should be resolved');
    assert.equal(srgFund.ticker, 'SRG.MI');
    assert.ok(srgFund.sector && srgFund.sector !== 'N/D', 'SRG.MI should return sector');
    assert.ok(trnFund, 'TRN.MI fundamentals should be resolved');
    assert.equal(trnFund.ticker, 'TRN.MI');
    assert.ok(trnFund.sector && trnFund.sector !== 'N/D', 'TRN.MI should return sector');

    const res = await fetch(`${baseUrl}/api/analysis/SRG.MI/fundamentals`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.fundamentals.ticker, 'SRG.MI');
  });

  test('Analysis watchlist classifies and groups assets into ITALIANI, EUROPEI, and USA e Altri', async () => {
    const yahooFinance = require('../src/services/yahooFinance');
    assert.equal(yahooFinance.classifyEquityMarketArea('SRG.MI'), 'ITALY');
    assert.equal(yahooFinance.classifyEquityMarketArea('ISP.MI', 'Italia', 'Europe'), 'ITALY');
    assert.equal(yahooFinance.classifyEquityMarketArea('SAP.DE'), 'EUROPE');
    assert.equal(yahooFinance.classifyEquityMarketArea('MC.PA', 'France', 'Europe'), 'EUROPE');
    assert.equal(yahooFinance.classifyEquityMarketArea('ARM', 'United Kingdom', 'Europe'), 'EUROPE');
    assert.equal(yahooFinance.classifyEquityMarketArea('AAPL', 'United States', 'Americas'), 'USA_OTHER');
    assert.equal(yahooFinance.classifyEquityMarketArea('BABA', 'China', 'Emerging Markets'), 'USA_OTHER');

    const db = getDb();
    db.prepare(`
      INSERT OR REPLACE INTO assets (ticker, name, type, currentPrice, currency, country, region)
      VALUES ('SAP.DE', 'SAP SE', 'EQUITY', 220.0, 'EUR', 'Germania', 'Europe')
    `).run();
    db.prepare(`
      INSERT OR REPLACE INTO analysis_watchlist (ticker, name, isMonitored, createdAt, updatedAt)
      VALUES ('SAP.DE', 'SAP SE', 1, datetime('now'), datetime('now'))
    `).run();

    const res = await fetch(`${baseUrl}/api/analysis`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);

    const isp = body.assets.find(a => a.ticker === 'ISP.MI');
    const sap = body.assets.find(a => a.ticker === 'SAP.DE');
    const aapl = body.assets.find(a => a.ticker === 'AAPL');

    assert.equal(isp.marketArea, 'ITALY');
    assert.equal(sap.marketArea, 'EUROPE');
    assert.equal(aapl.marketArea, 'USA_OTHER');
    assert.ok(body.stats.italyCount >= 1);
    assert.ok(body.stats.europeCount >= 1);
    assert.ok(body.stats.usaOtherCount >= 1);

    const desktopHtml = fs.readFileSync(path.join(__dirname, '../private_views/analysis.html'), 'utf8');
    const mobileHtml = fs.readFileSync(path.join(__dirname, '../private_views/analysis_mobile.html'), 'utf8');
    const analysisJs = fs.readFileSync(path.join(__dirname, '../public/analysis.js'), 'utf8');

    assert.ok(desktopHtml.includes('data-market="ITALY"') && desktopHtml.includes('data-market="EUROPE"') && desktopHtml.includes('data-market="USA_OTHER"'));
    assert.ok(mobileHtml.includes('data-m-market="ITALY"') && mobileHtml.includes('data-m-market="EUROPE"') && mobileHtml.includes('data-m-market="USA_OTHER"'));
    assert.ok(analysisJs.includes('Titoli Italiani') && analysisJs.includes('Titoli Europei') && analysisJs.includes('Titoli USA e Altri'));
  });

  test('GET /api/analysis returns latest AI analysis recommendation per ticker and analysis.js renders pill badge on desktop and mobile', async () => {
    const db = getDb();
    const adminUser = db.prepare("SELECT id FROM users WHERE username = 'admin'").get();
    const userId = adminUser ? adminUser.id : 1;

    db.prepare(`
      INSERT OR REPLACE INTO assets (ticker, name, type, currentPrice, currency, country, region, sector)
      VALUES ('NVDA', 'NVIDIA Corporation', 'EQUITY', 135.0, 'USD', 'United States', 'North America', 'Technology')
    `).run();
    db.prepare(`
      INSERT OR REPLACE INTO analysis_watchlist (ticker, name, isMonitored, createdAt, updatedAt)
      VALUES ('NVDA', 'NVIDIA Corporation', 1, datetime('now'), datetime('now'))
    `).run();

    // Insert an older BUY report and a newer STRONG BUY report -> API must pick latest (STRONG BUY)
    db.prepare(`
      INSERT INTO ai_reports (
        user_id, portfolio_id, portfolio_name, report_type, report_title,
        ticker, equity_category, verdict, verdict_summary,
        model, provider, prompt, prompt_version, content, created_at
      )
      VALUES
        (?, 'watchlist', 'Watchlist (NVDA)', 'WATCHLIST_STOCK_ANALYSIS', 'Analisi AI NVDA (Growth)', 'NVDA', 'GROWTH', 'BUY', 'Prima analisi', 'gemini-flash-latest', 'gemini', 'prompt 1', 'Growth_v1', 'content 1', '2026-12-20 10:00:00'),
        (?, 'watchlist', 'Watchlist (NVDA)', 'WATCHLIST_STOCK_ANALYSIS', 'Analisi AI NVDA (Growth)', 'NVDA', 'GROWTH', 'STRONG BUY', 'Crescita AI sostenuta', 'google/gemini-3-flash-preview', 'openrouter', 'prompt 2', 'Growth_v2', 'content 2', '2026-12-24 12:00:00')
    `).run(userId, userId);

    const res = await fetch(`${baseUrl}/api/analysis`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);

    const nvda = body.assets.find(a => a.ticker === 'NVDA');
    assert.ok(nvda, 'NVDA should be in /api/analysis response');
    assert.ok(nvda.latestAiRecommendation, 'NVDA should include latestAiRecommendation');
    assert.equal(nvda.latestAiRecommendation.verdict, 'STRONG BUY');
    assert.equal(nvda.latestAiRecommendation.promptVersion, 'Growth_v2');
    assert.equal(nvda.latestAiRecommendation.summary, 'Crescita AI sostenuta');

    const desktopHtml = fs.readFileSync(path.join(__dirname, '../private_views/analysis.html'), 'utf8');
    assert.ok(desktopHtml.includes('Analisi IA'), 'analysis.html table must expose Analisi IA column header');

    const vm = require('vm');
    const analysisJs = fs.readFileSync(path.join(__dirname, '../public/analysis.js'), 'utf8');
    const sandbox = {
      window: {},
      document: { addEventListener: () => {}, getElementById: () => null, querySelectorAll: () => [] },
      console,
      localStorage: { getItem: () => null, setItem: () => {} },
      URLSearchParams
    };
    vm.runInNewContext(analysisJs, sandbox);
    const helpers = sandbox.window.AnalysisPageHelpers;

    const pillHtml = helpers.renderAiRecommendationPill(nvda.latestAiRecommendation, false);
    assert.ok(pillHtml.includes('ai-rec-pill') && pillHtml.includes('rounded-full'));
    assert.ok(pillHtml.includes('STRONG BUY') && pillHtml.includes('Growth_v2'));

    const rowHtml = helpers.renderDesktopAssetRow(nvda);
    assert.ok(rowHtml.includes('STRONG BUY'));

    const cardHtml = helpers.renderMobileAssetCard(nvda);
    assert.ok(cardHtml.includes('STRONG BUY'));

    // Asset without AI analysis shows neutral '-' on desktop and nothing on compact mobile strip
    const emptyRow = helpers.renderDesktopAssetRow({ ...nvda, latestAiRecommendation: null });
    assert.ok(!emptyRow.includes('ai-rec-pill'));
  });

  test('Reconciles stale asset quoteDate/currentPrice against newer verified historical bars so /api/analysis and /api/market/chart stay consistent', async () => {
    const db = getDb();
    // Simulate frozen Yahoo quote metadata (2026-10-02 @ 1652.80) while verified historical bars exist up to 2026-12-23 (@ 1261.00)
    db.prepare(`
      INSERT OR REPLACE INTO assets (ticker, name, type, currentPrice, previousClose, changePercent, currency, dataSource, exchange, quoteDate)
      VALUES ('STALE_ASML.MI', 'ASML Holding Stale Test', 'EQUITY', 1652.80, 1652.80, 0, 'EUR', 'DELISTED', 'MIL', '2026-10-02')
    `).run();
    db.prepare(`
      INSERT OR REPLACE INTO analysis_watchlist (ticker, name, isMonitored, createdAt, updatedAt)
      VALUES ('STALE_ASML.MI', 'ASML Holding Stale Test', 1, datetime('now'), datetime('now'))
    `).run();
    db.prepare(`
      INSERT OR REPLACE INTO asset_quotes (ticker, date, close, volume, source)
      VALUES
        ('STALE_ASML.MI', '2026-12-16', 1299.40, 3900, 'YAHOO'),
        ('STALE_ASML.MI', '2026-12-21', 1295.40, 1946, 'YAHOO'),
        ('STALE_ASML.MI', '2026-12-23', 1261.00, 1781, 'YAHOO')
    `).run();

    const analysisRes = await fetch(`${baseUrl}/api/analysis`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(analysisRes.status, 200);
    const analysisData = await analysisRes.json();
    const item = analysisData.assets.find(a => a.ticker === 'STALE_ASML.MI');
    assert.ok(item, 'STALE_ASML.MI should be returned in /api/analysis');
    assert.equal(item.currentPrice, 1261.00, 'Stale quote should reconcile to latest verified close');
    assert.equal(item.quoteDate, '2026-12-23');
    // 1W anchored backward from 2026-12-23 (<= 2026-12-16 = 1299.40): (1261 - 1299.4)/1299.4 = -2.96% (NEVER +27.59%)
    assert.equal(item.variations['1W'], -2.96);

    // Chart endpoint keeps consistent currentPrice and last point close
    const chartRes = await fetch(`${baseUrl}/api/market/chart/STALE_ASML.MI?range=1M`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(chartRes.status, 200);
    const chartData = await chartRes.json();
    const pts = chartData.points || [];
    assert.equal(pts[pts.length - 1].close, 1261.00);
    assert.equal(chartData.currentPrice, 1261.00);

    // Verify DB row itself was reconciled
    const dbRow = db.prepare("SELECT currentPrice, quoteDate FROM assets WHERE ticker = 'STALE_ASML.MI'").get();
    assert.equal(dbRow.currentPrice, 1261.00);
    assert.equal(dbRow.quoteDate, '2026-12-23');
  });

  test('AI asset news search identifies top 2 important news per ticker, stores in DB, and exposes them in fundamentals & analysis APIs', async () => {
    const db = getDb();
    const {
      runAiNewsSearchForAssets,
      getImportantNewsForTicker,
      saveImportantNewsForTicker
    } = require('../src/services/newsService');

    db.prepare(`
      INSERT OR REPLACE INTO assets (ticker, name, type, currentPrice, previousClose, currency, country, sector, dataSource, quoteDate)
      VALUES ('NVDA', 'NVIDIA Corporation', 'EQUITY', 140.0, 138.0, 'USD', 'United States', 'Technology', 'YAHOO', '2026-12-24')
    `).run();
    db.prepare(`
      INSERT OR REPLACE INTO analysis_watchlist (ticker, name, isMonitored, createdAt, updatedAt)
      VALUES ('NVDA', 'NVIDIA Corporation', 1, datetime('now'), datetime('now'))
    `).run();
    db.prepare(`
      INSERT OR REPLACE INTO analysis_fundamentals_cache (ticker, data, updatedAt)
      VALUES ('NVDA', ?, datetime('now'))
    `).run(JSON.stringify({
      ticker: 'NVDA',
      companyName: 'NVIDIA Corporation',
      sector: 'Technology',
      industry: 'Semiconductors',
      country: 'United States',
      currency: 'USD',
      currentPrice: 140.0,
      marketCap: 3400000000000,
      trailingPE: 45.2,
      forwardPE: 32.1
    }));

    // 1. Run AI news curation with injected candidates & AI executor (deterministic offline test)
    const runRes = await runAiNewsSearchForAssets({
      dbInstance: db,
      userId: 1,
      tickers: ['NVDA'],
      candidateFetcher: async () => ([
        {
          title: '3 cheap penny stocks unrelated to semiconductors',
          link: 'https://example.com/clickbait-spam',
          publisher: 'SpamBlog',
          pubDate: '2026-12-27T10:00:00Z',
          snippet: 'Generic listicle article',
          source: 'GOOGLE_NEWS_US'
        },
        {
          title: 'NVIDIA announces Q4 Blackwell rack shipments accelerating above guidance',
          link: 'https://finance.example.com/nvda-blackwell-q4',
          publisher: 'Reuters',
          pubDate: '2026-12-27T14:00:00Z',
          snippet: 'Data center revenue momentum exceeds consensus expectations.',
          source: 'YAHOO_FINANCE'
        },
        {
          title: 'NVIDIA signs multi-year hyperscaler AI infrastructure expansion deal',
          link: 'https://finance.example.com/nvda-hyperscaler-deal',
          publisher: 'Bloomberg',
          pubDate: '2026-12-26T16:30:00Z',
          snippet: 'Multi-billion dollar GPU cluster contract through 2028.',
          source: 'GOOGLE_NEWS_US'
        }
      ]),
      aiExecutor: async () => ({
        provider: 'gemini',
        model: 'gemini-flash-latest',
        text: JSON.stringify({
          selected: [
            {
              candidateIndex: 1,
              importanceRank: 1,
              category: 'Guidance',
              sentiment: 'POSITIVE',
              summaryIt: 'Le consegne Blackwell nel Q4 accelerano oltre la guidance grazie alla domanda data center.'
            },
            {
              candidateIndex: 2,
              importanceRank: 2,
              category: 'Contratto',
              sentiment: 'POSITIVE',
              summaryIt: 'Firmato accordo pluriennale da miliardi con un hyperscaler per infrastruttura AI fino al 2028.'
            }
          ]
        })
      })
    });

    assert.equal(runRes.success, true);
    assert.equal(runRes.updatedAssets, 1);
    assert.equal(runRes.totalNewsSaved, 2);
    assert.equal(runRes.aiUsedCount, 1);

    const stored = getImportantNewsForTicker('NVDA', 2, db);
    assert.equal(stored.length, 2);
    assert.equal(stored[0].rank, 1);
    assert.equal(stored[0].category, 'Guidance');
    assert.equal(stored[0].link, 'https://finance.example.com/nvda-blackwell-q4');
    assert.equal(stored[1].rank, 2);
    assert.equal(stored[1].category, 'Contratto');

    // 2. Verify GET /api/analysis/:ticker/fundamentals includes importantNews
    const fundRes = await fetch(`${baseUrl}/api/analysis/NVDA/fundamentals`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(fundRes.status, 200);
    const fundData = await fundRes.json();
    assert.ok(Array.isArray(fundData.importantNews));
    assert.equal(fundData.importantNews.length, 2);
    assert.equal(fundData.importantNews[0].title, 'NVIDIA announces Q4 Blackwell rack shipments accelerating above guidance');

    // 3. Verify GET /api/analysis/:ticker/news endpoint
    const newsRes = await fetch(`${baseUrl}/api/analysis/NVDA/news`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(newsRes.status, 200);
    const newsData = await newsRes.json();
    assert.equal(newsData.success, true);
    assert.equal(newsData.news.length, 2);

    // 4. Verify GET /api/analysis attaches importantNews on asset items
    const listRes = await fetch(`${baseUrl}/api/analysis`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    const nvdaItem = listData.assets.find(a => a.ticker === 'NVDA');
    assert.ok(nvdaItem);
    assert.ok(Array.isArray(nvdaItem.importantNews));
    assert.equal(nvdaItem.importantNews.length, 2);

    // 5. Verify POST /api/analysis/news-search works across all Analisi titles (skipLive mode in test)
    const searchAllRes = await fetch(`${baseUrl}/api/analysis/news-search`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({ skipLive: true })
    });
    assert.equal(searchAllRes.status, 200);
    const searchAllData = await searchAllRes.json();
    assert.equal(searchAllData.success, true);
    assert.ok(searchAllData.totalAssets >= 1);

    // Verify re-saving replaces prior rank entries cleanly without duplicates
    saveImportantNewsForTicker('NVDA', [
      { title: 'Updated single headline', link: 'https://finance.example.com/nvda-new', publisher: 'WSJ', pubDate: '2026-12-28T08:00:00Z' }
    ], { aiProvider: 'gemini', aiModel: 'gemini-flash-latest' }, db);
    const afterOverwrite = getImportantNewsForTicker('NVDA', 2, db);
    assert.equal(afterOverwrite.length, 1);
    assert.equal(afterOverwrite[0].title, 'Updated single headline');
  });

  test('Desktop & Mobile Analysis templates and analysis.js place AI top-2 news right under data source provenance and expose batch search trigger', () => {
    const desktopHtml = fs.readFileSync(path.join(__dirname, '..', 'private_views', 'analysis.html'), 'utf8');
    const mobileHtml = fs.readFileSync(path.join(__dirname, '..', 'private_views', 'analysis_mobile.html'), 'utf8');
    const analysisJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'analysis.js'), 'utf8');

    assert.ok(desktopHtml.includes('id="aiNewsSearchBtn"'), 'Desktop view must expose Ricerca News IA button');
    assert.ok(mobileHtml.includes('id="mAiNewsSearchBtn"'), 'Mobile view must expose News IA button');

    const sourceTagPos = analysisJs.indexOf('<!-- SOURCE PROVENANCE TOP TAG -->');
    const newsCardPos = analysisJs.indexOf('id="modalAssetNewsCard"');
    const chartCardPos = analysisJs.indexOf('<!-- TOP CARD: GRAFICO PREZZO');
    assert.ok(sourceTagPos !== -1 && newsCardPos !== -1 && chartCardPos !== -1);
    assert.ok(sourceTagPos < newsCardPos && newsCardPos < chartCardPos, 'News card must appear immediately under data source provenance and before price chart');

    const domReadyPos = analysisJs.indexOf("document.addEventListener('DOMContentLoaded'");
    const renderNewsFnPos = analysisJs.indexOf('function renderAssetImportantNewsHtml(');
    const searchAllFnPos = analysisJs.indexOf('async function runAiNewsSearchAllAssets(');
    assert.ok(domReadyPos !== -1 && renderNewsFnPos !== -1 && searchAllFnPos !== -1);
    assert.ok(renderNewsFnPos < domReadyPos && searchAllFnPos < domReadyPos, 'News helpers must live in outer IIFE scope accessible to openFundamentalsModal');
    assert.ok(analysisJs.includes('/api/analysis/news-search'));

    // Execute renderAssetImportantNewsHtml inside a minimal vm context just like openFundamentalsModal does
    const vm = require('vm');
    const windowObj = {};
    const ctx = {
      window: windowObj,
      document: {
        addEventListener: () => {},
        getElementById: () => null,
        querySelectorAll: () => []
      },
      Chart: undefined,
      fetch: async () => ({ ok: true, json: async () => ({}) }),
      URL,
      console
    };
    vm.runInNewContext(analysisJs, ctx);
    const htmlWithNews = windowObj.AnalysisPageHelpers.renderAssetImportantNewsHtml('NVDA', [
      {
        title: 'NVDA Q4 Beat',
        summary: 'Ricavi oltre le stime grazie alla domanda AI e accelerazione delle consegne Blackwell verso i principali hyperscaler globali.',
        link: 'https://example.com/nvda',
        publisher: 'Reuters',
        category: 'Trimestrale',
        sentiment: 'POSITIVE',
        timeAgo: '1 ora fa'
      },
      {
        title: 'Azioni Fincantieri: quotazione, target price e dividendo',
        summary: '<a href="https://news.google.com/rss/articles/CBMiTest?oc=5" target="_blank">Azioni Fincantieri: quotazione,',
        link: 'https://news.google.com/rss/articles/CBMiTest?oc=5',
        publisher: 'Finanza Report',
        category: 'Analisti',
        sentiment: 'NEUTRAL',
        timeAgo: '4 gg fa'
      }
    ]);
    assert.ok(htmlWithNews.includes('NVDA Q4 Beat'));
    assert.ok(htmlWithNews.includes('Trimestrale'));
    assert.ok(htmlWithNews.includes('Positiva'));
    assert.ok(htmlWithNews.includes('Leggi news completa (Reuters)'));
    assert.ok(!htmlWithNews.includes('&lt;a href='), 'Must strip truncated HTML anchor fragments from legacy summaries');

    const { stripHtmlText, sanitizeNewsSummaryText, unwrapBingNewsUrl } = require('../src/services/newsService');
    const escapedGoogleRss = '&lt;a href=&quot;https://news.google.com/rss/articles/CBMi123?oc=5&quot; target=&quot;_blank&quot;&gt;Azioni Fincantieri: quotazione, target price e dividendo&lt;/a&gt;&amp;nbsp;&amp;nbsp;&lt;font color=&quot;#6f6f6f&quot;&gt;Finanza Report&lt;/font&gt;';
    const strippedGoogle = stripHtmlText(escapedGoogleRss);
    assert.ok(!strippedGoogle.includes('<a '), 'Encoded Google RSS <a> tag must be completely stripped');
    assert.equal(sanitizeNewsSummaryText(escapedGoogleRss, 'Azioni Fincantieri: quotazione, target price e dividendo'), null, 'Headline-only RSS description must not masquerade as summary');
    assert.equal(
      unwrapBingNewsUrl('http://www.bing.com/news/apiclick.aspx?ref=FexRss&url=https%3a%2f%2fwww.fxempire.it%2farticle%2ffincantieri&mkt=it-it'),
      'https://www.fxempire.it/article/fincantieri'
    );
  });
});
