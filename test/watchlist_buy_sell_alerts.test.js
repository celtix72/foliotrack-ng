const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const TEST_DB = path.join(__dirname, 'test_watchlist_buy_sell_alerts.db');
const LEGACY_MIGRATION_DB = path.join(__dirname, 'test_watchlist_legacy_migration.db');

process.env.NODE_ENV = 'test';
process.env.DB_PATH = TEST_DB;
process.env.JWT_SECRET = 'test-secret-watchlist-buy-sell-alerts-123';
process.env.ADMIN_USERNAME = 'admin';
process.env.ADMIN_PASSWORD = 'adminWatchlistAlerts123!';

const { initDb, closeDb, getDb } = require('../src/db');
const app = require('../src/app');
const pushService = require('../src/services/pushService');
const notificationService = require('../src/services/notificationService');
const {
  normalizeWatchlistAlertType,
  sanitizeAnalysisUrl,
  evaluateWatchlistAlertTrigger,
  buildWatchlistAlertContent
} = require('../src/utils/watchlistAlerts');

describe('Watchlist BUY/SELL Price Alerts, External Analysis Links, Dashboard & Push Notifications', () => {
  let server;
  let baseUrl;
  let authToken;

  before(async () => {
    for (const f of [TEST_DB, `${TEST_DB}-wal`, `${TEST_DB}-shm`, LEGACY_MIGRATION_DB]) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }

    initDb(TEST_DB);

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    baseUrl = `http://127.0.0.1:${port}`;

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'adminWatchlistAlerts123!' })
    });
    assert.equal(loginRes.status, 200);
    const loginData = await loginRes.json();
    authToken = loginData.token;

    const db = getDb();
    db.prepare(`
      INSERT OR REPLACE INTO assets (ticker, name, type, currentPrice, previousClose, currency)
      VALUES
        ('MSFT', 'Microsoft Corp.', 'EQUITY', 400.0, 405.0, 'USD'),
        ('NVDA', 'NVIDIA Corp.', 'EQUITY', 120.0, 118.0, 'USD'),
        ('RACE.MI', 'Ferrari N.V.', 'EQUITY', 380.0, 375.0, 'EUR'),
        ('MUTED', 'Muted Equity Inc.', 'EQUITY', 50.0, 52.0, 'EUR')
    `).run();
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    closeDb();
    for (const f of [
      TEST_DB,
      `${TEST_DB}-wal`,
      `${TEST_DB}-shm`,
      LEGACY_MIGRATION_DB,
      `${LEGACY_MIGRATION_DB}-wal`,
      `${LEGACY_MIGRATION_DB}-shm`
    ]) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
  });

  test('Unit helpers normalize types, sanitize URLs, evaluate directional triggers, and build push payloads', () => {
    assert.equal(normalizeWatchlistAlertType(' buy '), 'BUY');
    assert.equal(normalizeWatchlistAlertType('sell'), 'SELL');
    assert.equal(normalizeWatchlistAlertType('HOLD'), null);

    assert.equal(sanitizeAnalysisUrl('https://seekingalpha.com/symbol/MSFT'), 'https://seekingalpha.com/symbol/MSFT');
    assert.equal(sanitizeAnalysisUrl('simplywall.st/stocks/us/tech'), 'https://simplywall.st/stocks/us/tech');
    assert.equal(sanitizeAnalysisUrl('javascript:alert(1)'), null);
    assert.equal(sanitizeAnalysisUrl(''), null);

    // BUY default (dip): triggers when price <= alertPrice
    assert.equal(evaluateWatchlistAlertTrigger('BUY', 380, 379, 400).status, 'TRIGGERED');
    assert.equal(evaluateWatchlistAlertTrigger('BUY', 380, 379, 400).direction, 'LE');
    assert.equal(evaluateWatchlistAlertTrigger('BUY', 380, 390, 400).status, 'NEAR');
    assert.equal(evaluateWatchlistAlertTrigger('BUY', 350, 400, 400).status, 'NORMAL');

    // BUY breakout (target above baseline): triggers when price >= alertPrice
    assert.equal(evaluateWatchlistAlertTrigger('BUY', 420, 421, 400).status, 'TRIGGERED');
    assert.equal(evaluateWatchlistAlertTrigger('BUY', 420, 421, 400).direction, 'GE');

    // SELL default (target up): triggers when price >= alertPrice
    assert.equal(evaluateWatchlistAlertTrigger('SELL', 140, 142, 120).status, 'TRIGGERED');
    assert.equal(evaluateWatchlistAlertTrigger('SELL', 140, 142, 120).direction, 'GE');

    // SELL breakdown (target below baseline): triggers when price <= alertPrice
    assert.equal(evaluateWatchlistAlertTrigger('SELL', 100, 99, 120).status, 'TRIGGERED');
    assert.equal(evaluateWatchlistAlertTrigger('SELL', 100, 99, 120).direction, 'LE');

    const content = buildWatchlistAlertContent({
      ticker: 'MSFT',
      name: 'Microsoft Corp.',
      alertType: 'BUY',
      alertPrice: 390,
      currentPrice: 385,
      currency: 'USD',
      analysisUrl: 'https://example.com/msft-thesis',
      notes: 'Accumulo su supporto ema200'
    });

    assert.equal(content.dashboardType, 'WATCHLIST_BUY');
    assert.equal(content.signal, 'BUY');
    assert.ok(content.title.includes('ALERT BUY') && content.title.includes('MSFT'));
    assert.ok(content.message.includes('Accumulo su supporto ema200'));
    assert.ok(content.details.analysisUrl === 'https://example.com/msft-thesis');
    assert.equal(content.pushPayload.requireInteraction, true);
    assert.equal(content.pushPayload.url, '/dashboard');
    assert.ok(content.pushPayload.body.includes('https://example.com/msft-thesis'));
  });

  test('Legacy DB migration adds alert columns to analysis_watchlist and upgrades dashboard_alerts CHECK constraint', () => {
    closeDb();

    const rawDb = new Database(LEGACY_MIGRATION_DB);
    rawDb.exec(`
      CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        passwordHash TEXT NOT NULL,
        role TEXT DEFAULT 'user',
        createdAt TEXT NOT NULL
      );
      INSERT INTO users (username, passwordHash, role, createdAt)
      VALUES ('admin', 'hash', 'admin', datetime('now'));

      CREATE TABLE portfolios (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        currency TEXT NOT NULL DEFAULT 'EUR',
        initialCash REAL NOT NULL DEFAULT 0.0
      );

      CREATE TABLE analysis_watchlist (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ticker TEXT NOT NULL UNIQUE COLLATE NOCASE,
        name TEXT,
        stopLoss REAL,
        takeProfit REAL,
        notes TEXT,
        isMonitored INTEGER DEFAULT 1,
        createdAt TEXT NOT NULL DEFAULT (datetime('now')),
        updatedAt TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE dashboard_alerts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL DEFAULT 1,
        portfolio_id INTEGER,
        ticker TEXT NOT NULL,
        type TEXT NOT NULL CHECK(type IN ('EARNINGS', 'DIVIDEND')),
        event_date TEXT NOT NULL,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        details TEXT,
        is_acknowledged INTEGER NOT NULL DEFAULT 0,
        acknowledged_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(user_id, ticker, type, event_date)
      );

      INSERT INTO dashboard_alerts (user_id, ticker, type, event_date, title, message)
      VALUES (1, 'AAPL', 'EARNINGS', '2026-01-01', 'Old Earnings', 'Kept after migration');
    `);
    rawDb.close();

    // Run initDb against legacy DB, then verify migrations succeeded
    initDb(LEGACY_MIGRATION_DB);
    const migratedDb = getDb();

    const wlCols = migratedDb.prepare('PRAGMA table_info(analysis_watchlist)').all().map(c => c.name);
    assert.ok(wlCols.includes('alertType'));
    assert.ok(wlCols.includes('alertPrice'));
    assert.ok(wlCols.includes('alertBaselinePrice'));
    assert.ok(wlCols.includes('analysisUrl'));

    // Verify WATCHLIST_BUY and WATCHLIST_SELL can now be inserted and old EARNINGS row was preserved
    const oldRow = migratedDb.prepare("SELECT * FROM dashboard_alerts WHERE ticker = 'AAPL' AND type = 'EARNINGS'").get();
    assert.ok(oldRow);

    migratedDb.prepare(`
      INSERT INTO dashboard_alerts (user_id, ticker, type, event_date, title, message)
      VALUES (1, 'MSFT', 'WATCHLIST_BUY', '2026-12-16', 'BUY MSFT', 'Target hit')
    `).run();
    migratedDb.prepare(`
      INSERT INTO dashboard_alerts (user_id, ticker, type, event_date, title, message)
      VALUES (1, 'NVDA', 'WATCHLIST_SELL', '2026-12-16', 'SELL NVDA', 'Target hit')
    `).run();

    closeDb();
    initDb(TEST_DB);
  });

  test('POST /api/analysis/watchlist & PUT targets/notes persist alertType, alertPrice, notes and safe analysisUrl', async () => {
    // Reject unsafe URL
    const badRes = await fetch(`${baseUrl}/api/analysis/watchlist`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        ticker: 'MSFT',
        alertType: 'BUY',
        alertPrice: 390,
        analysisUrl: 'javascript:alert(1)'
      })
    });
    assert.equal(badRes.status, 400);

    // Valid BUY watchlist entry with URL and notes (dip target below currentPrice=400 -> NORMAL initially)
    const addRes = await fetch(`${baseUrl}/api/analysis/watchlist`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        ticker: 'MSFT',
        name: 'Microsoft Corp.',
        alertType: 'BUY',
        alertPrice: 380.0,
        analysisUrl: 'seekingalpha.com/symbol/MSFT',
        notes: 'Zona acquisto lungo termine'
      })
    });
    assert.equal(addRes.status, 201);
    const addData = await addRes.json();
    assert.equal(addData.success, true);

    // Add NVDA with SELL alert target above currentPrice=120 -> NORMAL initially
    const nvdaRes = await fetch(`${baseUrl}/api/analysis/watchlist`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        ticker: 'NVDA',
        alertType: 'SELL',
        alertPrice: 140.0,
        analysisUrl: 'https://finance.yahoo.com/quote/NVDA',
        notes: 'Prendere profitto parziale'
      })
    });
    assert.equal(nvdaRes.status, 201);

    // Update RACE.MI targets & verify GET /api/analysis
    const putTargetsRes = await fetch(`${baseUrl}/api/analysis/RACE.MI/targets`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        stopLoss: 340,
        takeProfit: 450,
        alertType: 'BUY',
        alertPrice: 350,
        analysisUrl: 'https://www.morningstar.com/stocks/xmil/race',
        notes: 'Attendere storno area 350'
      })
    });
    assert.equal(putTargetsRes.status, 200);

    // Update notes + URL independently via PUT /notes
    const putNotesRes = await fetch(`${baseUrl}/api/analysis/RACE.MI/notes`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        notes: 'Aggiornata tesi Ferrari Q4',
        analysisUrl: 'https://www.ferrari.com/investors'
      })
    });
    assert.equal(putNotesRes.status, 200);
    const putNotesData = await putNotesRes.json();
    assert.equal(putNotesData.notes, 'Aggiornata tesi Ferrari Q4');
    assert.equal(putNotesData.analysisUrl, 'https://www.ferrari.com/investors');

    const listRes = await fetch(`${baseUrl}/api/analysis`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.equal(listData.success, true);

    const msft = listData.assets.find(a => a.ticker === 'MSFT');
    assert.ok(msft);
    assert.equal(msft.alertType, 'BUY');
    assert.equal(msft.alertPrice, 380);
    assert.equal(msft.analysisUrl, 'https://seekingalpha.com/symbol/MSFT');
    assert.equal(msft.alertStatus, 'NORMAL'); // 400 vs 380 before price drop

    const nvda = listData.assets.find(a => a.ticker === 'NVDA');
    assert.ok(nvda);
    assert.equal(nvda.alertType, 'SELL');
    assert.equal(nvda.alertPrice, 140);
    assert.equal(nvda.alertStatus, 'NORMAL'); // 120 vs 140 before price rally

    const race = listData.assets.find(a => a.ticker === 'RACE.MI');
    assert.ok(race);
    assert.equal(race.alertType, 'BUY');
    assert.equal(race.alertStatus, 'NORMAL'); // 380 vs 350 (> 3.5%)
    assert.equal(race.analysisUrl, 'https://www.ferrari.com/investors');
  });

  test('checkWatchlistPriceAlerts & GET /api/alerts generate Dashboard alerts + smartphone push and skip unmonitored assets', async () => {
    const db = getDb();

    // Add muted triggered asset (isMonitored = 0) to confirm it is skipped
    db.prepare(`
      INSERT OR REPLACE INTO analysis_watchlist (ticker, name, alertType, alertPrice, alertBaselinePrice, notes, isMonitored, createdAt, updatedAt)
      VALUES ('MUTED', 'Muted Equity Inc.', 'BUY', 48.0, 52.0, 'Should stay silent', 0, datetime('now'), datetime('now'))
    `).run();

    // Simulate market quote sync hitting BUY target for MSFT (400 -> 378 <= 380),
    // SELL target for NVDA (120 -> 142 >= 140), and muted MUTED (50 -> 45 <= 48)
    db.prepare(`UPDATE assets SET currentPrice = 378.0 WHERE ticker = 'MSFT'`).run();
    db.prepare(`UPDATE assets SET currentPrice = 142.0 WHERE ticker = 'NVDA'`).run();
    db.prepare(`UPDATE assets SET currentPrice = 45.0 WHERE ticker = 'MUTED'`).run();

    // Spy pushService.sendPushNotification
    const sentPushes = [];
    const origSendPush = pushService.sendPushNotification;
    pushService.sendPushNotification = async (userId, payload) => {
      sentPushes.push({ userId, payload });
      return { sent: 1, failed: 0 };
    };

    try {
      const pushRes = await notificationService.checkWatchlistPriceAlerts(1);
      assert.equal(pushRes.checked, 3); // MSFT, NVDA, RACE.MI (MUTED excluded by isMonitored=0)
      assert.equal(pushRes.triggered.length, 2); // MSFT (BUY) & NVDA (SELL)

      assert.equal(sentPushes.length, 2);
      const buyPush = sentPushes.find(p => p.payload.tag.includes('MSFT'));
      const sellPush = sentPushes.find(p => p.payload.tag.includes('NVDA'));
      assert.ok(buyPush && sellPush);
      assert.equal(buyPush.payload.requireInteraction, true);
      assert.ok(buyPush.payload.title.includes('ALERT BUY: MSFT'));
      assert.ok(buyPush.payload.body.includes('https://seekingalpha.com/symbol/MSFT'));
      assert.equal(sellPush.payload.requireInteraction, true);
      assert.ok(sellPush.payload.title.includes('ALERT SELL: NVDA'));

      // Running again on the same day/price must be deduplicated (0 extra push)
      const repeatRes = await notificationService.checkWatchlistPriceAlerts(1);
      assert.equal(repeatRes.triggered.length, 0);
      assert.equal(sentPushes.length, 2);
    } finally {
      pushService.sendPushNotification = origSendPush;
    }

    // Verify Dashboard GET /api/alerts returns prominent WATCHLIST_BUY and WATCHLIST_SELL cards
    const alertsRes = await fetch(`${baseUrl}/api/alerts`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(alertsRes.status, 200);
    const alertsData = await alertsRes.json();
    assert.equal(alertsData.success, true);

    const buyAlert = alertsData.alerts.find(a => a.ticker === 'MSFT' && a.type === 'WATCHLIST_BUY');
    const sellAlert = alertsData.alerts.find(a => a.ticker === 'NVDA' && a.type === 'WATCHLIST_SELL');
    const mutedAlert = alertsData.alerts.find(a => a.ticker === 'MUTED');

    assert.ok(buyAlert, 'Dashboard must include WATCHLIST_BUY alert for MSFT');
    assert.equal(buyAlert.details.analysisUrl, 'https://seekingalpha.com/symbol/MSFT');
    assert.equal(buyAlert.details.notes, 'Zona acquisto lungo termine');
    assert.ok(sellAlert, 'Dashboard must include WATCHLIST_SELL alert for NVDA');
    assert.equal(mutedAlert, undefined, 'Unmonitored asset must not emit dashboard alert');

    // Verify POST /api/alerts/test supports WATCHLIST_BUY & acknowledge clears alert
    const testAlertRes = await fetch(`${baseUrl}/api/alerts/test`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        ticker: 'RACE.MI',
        type: 'WATCHLIST_BUY',
        analysisUrl: 'https://www.ferrari.com/investors'
      })
    });
    assert.equal(testAlertRes.status, 200);
    const testAlertData = await testAlertRes.json();
    assert.equal(testAlertData.alert.type, 'WATCHLIST_BUY');

    const ackRes = await fetch(`${baseUrl}/api/alerts/${buyAlert.id}/acknowledge`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(ackRes.status, 200);
  });

  test('Desktop & Mobile Analysis/Dashboard views contain BUY/SELL alert inputs and banner container', async () => {
    const headers = {
      Authorization: `Bearer ${authToken}`,
      Cookie: `foliotrack_token=${authToken}`
    };

    const [aDesk, aMob, dDesk, dMob] = await Promise.all([
      fetch(`${baseUrl}/analysis?view=desktop`, { headers }).then(r => r.text()),
      fetch(`${baseUrl}/analysis?view=mobile`, { headers }).then(r => r.text()),
      fetch(`${baseUrl}/?view=desktop`, { headers }).then(r => r.text()),
      fetch(`${baseUrl}/?view=mobile`, { headers }).then(r => r.text())
    ]);

    for (const html of [aDesk, aMob]) {
      assert.ok(html.includes('id="addAlertTypeInput"'));
      assert.ok(html.includes('id="addAlertPriceInput"'));
      assert.ok(html.includes('id="addAnalysisUrlInput"'));
      assert.ok(html.includes('id="editAlertTypeInput"'));
      assert.ok(html.includes('id="editAlertPriceInput"'));
      assert.ok(html.includes('id="editAnalysisUrlInput"'));
      assert.ok(html.includes('id="noteModalUrl"'));
    }

    assert.ok(aDesk.includes('Alert BUY/SELL'));
    assert.ok(dDesk.includes('id="watchlist-alert-banner"'));
    assert.ok(dMob.includes('id="watchlist-alert-banner"'));
  });

  test('dashboard.js executes loadAlerts, WATCHLIST_BUY/SELL banner, and WIDGET_RENDERERS.alerts without ReferenceError', async () => {
    const vm = require('vm');
    const dashboardCode = fs.readFileSync(path.join(__dirname, '../public/dashboard.js'), 'utf8');

    const bannerEl = {
      innerHTML: '',
      _hidden: true,
      classList: {
        add(cls) { if (cls === 'hidden') bannerEl._hidden = true; },
        remove(cls) { if (cls === 'hidden') bannerEl._hidden = false; }
      }
    };

    const sampleAlerts = [
      {
        id: 101,
        ticker: 'IT0005583486',
        type: 'DIVIDEND',
        event_date: '2026-12-17',
        title: 'Stacco Cedola',
        message: 'Cedola semestrale',
        details: {}
      },
      {
        id: 102,
        ticker: 'MSFT',
        type: 'WATCHLIST_BUY',
        event_date: '2026-12-17',
        title: '🟢 ALERT BUY Watchlist: MSFT',
        message: 'Prezzo target raggiunto',
        details: { analysisUrl: 'https://example.com/msft', notes: 'Supporto toccato' }
      }
    ];

    const sandbox = {
      window: { location: { pathname: '/', search: '' }, innerWidth: 1280 },
      document: {
        documentElement: { classList: { contains: () => false } },
        addEventListener: () => {},
        getElementById: (id) => (id === 'watchlist-alert-banner' ? bannerEl : null),
        querySelector: () => null,
        querySelectorAll: () => []
      },
      localStorage: { getItem: () => null, setItem: () => {} },
      fetch: async (url) => {
        if (url === '/api/alerts') {
          return { ok: true, json: async () => ({ success: true, alerts: sampleAlerts }) };
        }
        return { ok: false, json: async () => ({}) };
      },
      URL,
      URLSearchParams,
      console,
      setTimeout,
      clearTimeout
    };
    sandbox.window.window = sandbox.window;
    sandbox.window.document = sandbox.document;
    sandbox.self = sandbox.window;

    vm.runInNewContext(dashboardCode, sandbox);
    assert.ok(sandbox.window.FolioTrackDashboard);

    const loaded = await sandbox.window.FolioTrackDashboard.loadAlerts(true);
    assert.equal(loaded.length, 2);

    const widgetHtml = sandbox.window.FolioTrackDashboard.WIDGET_RENDERERS.alerts();
    assert.ok(widgetHtml.includes('IT0005583486'));
    assert.ok(widgetHtml.includes('ALERT BUY RAGGIUNTO'));
    assert.ok(widgetHtml.includes('https://example.com/msft'));

    assert.equal(bannerEl._hidden, false);
    assert.ok(bannerEl.innerHTML.includes('MSFT'));
    assert.ok(bannerEl.innerHTML.includes('Supporto toccato'));
    assert.ok(bannerEl.innerHTML.includes('https://example.com/msft'));
  });
});
