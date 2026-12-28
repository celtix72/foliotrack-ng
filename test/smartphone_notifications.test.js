const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const http = require('http');

const testDbPath = path.join(__dirname, 'test_smartphone_notifications.db');
process.env.DB_PATH = testDbPath;

const { initDb, closeDb, getDb, setSetting } = require('../src/db');
const app = require('../src/app');
const {
  isFinancialMarketOpen,
  getNotificationSettings,
  saveNotificationSettings,
  checkMarketOpenNotification,
  checkAssetChangeNotifications,
  checkPortfolioChangeNotification,
  sendTestNotification,
  buildMoversTableText,
  formatPortfolioK,
  toMonospace,
  applyNotificationFont
} = require('../src/services/notificationService');
const pushService = require('../src/services/pushService');
const { saveSubscription } = pushService;

function makeRequest(app, method, urlPath, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      const opts = {
        hostname: '127.0.0.1',
        port: port,
        path: urlPath,
        method: method.toUpperCase(),
        headers: headers
      };

      const req = http.request(opts, (res) => {
        let rawData = '';
        res.on('data', chunk => { rawData += chunk; });
        res.on('end', () => {
          server.close(() => {
            let json = null;
            try { json = JSON.parse(rawData); } catch (_) {}
            resolve({
              status: res.statusCode,
              headers: res.headers,
              body: json,
              text: rawData
            });
          });
        });
      });

      req.on('error', (err) => {
        server.close(() => reject(err));
      });

      if (body) {
        const bodyStr = typeof body === 'string' ? body : JSON.stringify(body);
        req.write(bodyStr);
      }
      req.end();
    });
  });
}

describe('Smartphone App Push Notifications & Market Closed Logic', () => {
  let authCookie = '';

  before(async () => {
    initDb(testDbPath);

    // Login as admin
    const loginRes = await makeRequest(app, 'POST', '/api/auth/login', {
      'Content-Type': 'application/json'
    }, {
      username: 'admin',
      password: 'admin123'
    });

    assert.equal(loginRes.status, 200);
    const cookieHeader = loginRes.headers['set-cookie'];
    authCookie = Array.isArray(cookieHeader) ? cookieHeader[0].split(';')[0] : cookieHeader.split(';')[0];
  });

  after(() => {
    closeDb();
    if (fs.existsSync(testDbPath)) {
      try { fs.unlinkSync(testDbPath); } catch (_) {}
    }
    const wal = testDbPath + '-wal';
    const shm = testDbPath + '-shm';
    if (fs.existsSync(wal)) try { fs.unlinkSync(wal); } catch (_) {}
    if (fs.existsSync(shm)) try { fs.unlinkSync(shm); } catch (_) {}
  });

  describe('1. Financial Market Hours Logic (Rome CET)', () => {
    test('isFinancialMarketOpen correctly detects weekend as closed', () => {
      // Saturday 2026-11-07 14:00 UTC = 15:00 CET
      const saturday = new Date('2026-11-07T14:00:00Z');
      const satRes = isFinancialMarketOpen(saturday);
      assert.equal(satRes.isOpen, false);
      assert.ok(satRes.reason.includes('Fine settimana'));

      // Sunday 2026-11-08 10:00 UTC = 11:00 CET
      const sunday = new Date('2026-11-08T10:00:00Z');
      const sunRes = isFinancialMarketOpen(sunday);
      assert.equal(sunRes.isOpen, false);
      assert.ok(sunRes.reason.includes('Fine settimana'));
    });

    test('isFinancialMarketOpen detects open session on weekdays 09:00 - 22:00 CET', () => {
      // Wednesday 2026-11-11 10:30 UTC = 11:30 CET
      const wednesdayDay = new Date('2026-11-11T10:30:00Z');
      const openRes = isFinancialMarketOpen(wednesdayDay);
      assert.equal(openRes.isOpen, true);
      assert.ok(openRes.reason.includes('Mercati aperti'));
    });

    test('isFinancialMarketOpen detects closed session at night on weekdays', () => {
      // Wednesday 2026-11-11 23:30 UTC = Thursday 00:30 CET
      const wednesdayNight = new Date('2026-11-11T23:30:00Z');
      const closedRes = isFinancialMarketOpen(wednesdayNight);
      assert.equal(closedRes.isOpen, false);
      assert.ok(closedRes.reason.includes('Fuori orario'));
    });
  });

  describe('2. Notification Settings API (GET & PUT /api/notifications/settings)', () => {
    test('GET /api/notifications/settings returns default preferences', async () => {
      const res = await makeRequest(app, 'GET', '/api/notifications/settings', {
        Cookie: authCookie
      });

      assert.equal(res.status, 200);
      assert.equal(res.body.success, true);
      const s = res.body.settings;
      assert.equal(s.marketOpenEnabled, true);
      assert.equal(s.assetChangeEnabled, true);
      assert.equal(s.assetChangeThreshold, 5.0);
      assert.equal(s.portfolioChangeEnabled, true);
      assert.equal(s.portfolioChangeThreshold, 300.0);
      assert.equal(s.syncOnlyMarketHours, true);
      assert.equal(s.fontStyle, 'standard');
    });

    test('PUT /api/notifications/settings updates toggles and custom thresholds', async () => {
      const res = await makeRequest(app, 'PUT', '/api/notifications/settings', {
        Cookie: authCookie,
        'Content-Type': 'application/json'
      }, {
        marketOpenEnabled: false,
        assetChangeEnabled: true,
        assetChangeThreshold: 7.5,
        portfolioChangeEnabled: true,
        portfolioChangeThreshold: 500.0,
        syncOnlyMarketHours: true,
        fontStyle: 'sans_bold'
      });

      assert.equal(res.status, 200);
      assert.equal(res.body.success, true);
      const updated = res.body.settings;
      assert.equal(updated.marketOpenEnabled, false);
      assert.equal(updated.assetChangeEnabled, true);
      assert.equal(updated.assetChangeThreshold, 7.5);
      assert.equal(updated.portfolioChangeEnabled, true);
      assert.equal(updated.portfolioChangeThreshold, 500.0);
      assert.equal(updated.fontStyle, 'sans_bold');

      // Verify persistence with a subsequent GET
      const getRes = await makeRequest(app, 'GET', '/api/notifications/settings', {
        Cookie: authCookie
      });
      assert.equal(getRes.body.settings.assetChangeThreshold, 7.5);
      assert.equal(getRes.body.settings.portfolioChangeThreshold, 500.0);
      assert.equal(getRes.body.settings.marketOpenEnabled, false);
      assert.equal(getRes.body.settings.fontStyle, 'sans_bold');
    });
  });

  describe('3. Core Notification Trigger Engines', () => {
    test('checkMarketOpenNotification respects disabled setting and weekend', async () => {
      // Currently disabled from previous test
      const resDisabled = await checkMarketOpenNotification(1, new Date('2026-11-11T09:15:00Z'));
      assert.equal(resDisabled.sent, false);

      // Re-enable
      saveNotificationSettings(1, { marketOpenEnabled: true });

      // Saturday check
      const satRes = await checkMarketOpenNotification(1, new Date('2026-11-07T09:15:00Z'));
      assert.equal(satRes.sent, false);
      assert.ok(satRes.reason.includes('Weekend'));
    });

    test('checkMarketOpenNotification defers 09:05 CET when intraday movers are all 0 and fires with real movers after quotes sync', async () => {
      const db = getDb();
      const { runScheduledTick, __resetSchedulerStateForTest } = require('../src/services/schedulerService');
      const prevFontStyle = getNotificationSettings(1).fontStyle;
      saveNotificationSettings(1, { marketOpenEnabled: true, syncOnlyMarketHours: true, fontStyle: 'standard' });
      db.prepare("DELETE FROM settings WHERE key = 'notif_last_market_open_date'").run();

      const pInfo = db.prepare(`
        INSERT INTO portfolios (name, initialCash, currentCash, include_in_totals)
        VALUES ('Morning Market Open Test', 5000, 5000, 1)
      `).run();
      const portId = pInfo.lastInsertRowid;
      db.prepare('INSERT INTO portfolio_users (portfolio_id, user_id, role) VALUES (?, 1, ?)').run(portId, 'owner');
      db.prepare(`
        INSERT OR REPLACE INTO assets (ticker, name, type, currentPrice, previousClose, changePercent, changeValue, currency, quoteDate)
        VALUES ('ASML.MI', 'ASML Milan Test', 'EQUITY', 1000.0, 1000.0, 0, 0, 'EUR', '2026-11-10')
      `).run();
      db.prepare(`
        INSERT INTO transactions (portfolioId, date, type, assetTicker, quantity, price, amount)
        VALUES (?, '2026-01-10', 'BUY', 'ASML.MI', 5, 900.0, 4500.0)
      `).run(portId);

      const capturedPayloads = [];
      const originalSend = pushService.sendPushNotification;
      pushService.sendPushNotification = async (_uId, payload) => {
        capturedPayloads.push(payload);
        return { sent: 1, failed: 0, pruned: 0 };
      };

      try {
        // 1. At 09:05 CET (08:05 UTC in winter) when quotes are still 0 -> must DEFER (not send 6 empty 0,00% rows!)
        const earlyRes = await checkMarketOpenNotification(1, new Date('2026-11-11T08:05:00Z'));
        assert.equal(earlyRes.sent, false);
        assert.ok(earlyRes.reason.includes('In attesa'));
        assert.equal(capturedPayloads.length, 0);

        // 2. Scheduler transition from 08:58 CET (closed) -> 09:02 CET (open) must NOT throttle quote sync
        __resetSchedulerStateForTest();
        await runScheduledTick({
          nowOverride: new Date('2026-11-11T07:58:00Z'), // 08:58 CET (closed)
          quoteUpdater: async () => ({ updated: 0, total: 0, failed: 0 })
        });
        assert.equal(capturedPayloads.length, 0);

        let updaterCalledAtOpen = false;
        await runScheduledTick({
          nowOverride: new Date('2026-11-11T08:02:00Z'), // 09:02 CET (open!)
          quoteUpdater: async () => {
            updaterCalledAtOpen = true;
            // Note: finance.js checks assetQuoteDate < todayRomeStr(new Date()) in real time; use today's Rome date for synced bar
            const todayRealRome = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date());
            db.prepare(`
              UPDATE assets
              SET currentPrice = 1040.0, previousClose = 1000.0, changeValue = 40.0, changePercent = 4.0, quoteDate = ?
              WHERE ticker = 'ASML.MI'
            `).run(todayRealRome);
            return { updated: 1, total: 1, failed: 0 };
          }
        });
        assert.equal(updaterCalledAtOpen, true, '09:02 CET tick must sync quotes immediately even if 08:58 tick skipped closed market');
        const marketOpenPush = capturedPayloads.find(p => p.title && p.title.includes('Apertura Mercati'));
        assert.ok(marketOpenPush, 'Market Open notification should fire immediately once quotes arrive');
        assert.ok(marketOpenPush.body.includes('ASML.MI'), 'Notification must contain real ticker variation');
        assert.ok(marketOpenPush.body.includes('+4,0%'), 'Notification must show real non-zero percentage variation');
        assert.ok(marketOpenPush.body.includes('+€200'), 'Notification must show real non-zero EUR day variation');
      } finally {
        pushService.sendPushNotification = originalSend;
        saveNotificationSettings(1, { fontStyle: prevFontStyle });
        __resetSchedulerStateForTest();
        db.prepare('DELETE FROM transactions WHERE portfolioId = ?').run(portId);
        db.prepare('DELETE FROM portfolio_users WHERE portfolio_id = ?').run(portId);
        db.prepare('DELETE FROM portfolios WHERE id = ?').run(portId);
        db.prepare("DELETE FROM assets WHERE ticker = 'ASML.MI'").run();
        db.prepare("DELETE FROM settings WHERE key = 'notif_last_market_open_date'").run();
      }
    });

    test('checkPortfolioChangeNotification establishes initial baseline and fires on delta >= threshold', async () => {
      const db = getDb();

      // Clean prior notifications setting
      db.prepare("DELETE FROM settings WHERE key = 'notif_last_notified_portfolio_total'").run();

      // Create a test portfolio for user 1
      const portInfo = db.prepare(`
        INSERT INTO portfolios (name, currentCash, totalValue, investedCapital, include_in_totals)
        VALUES ('Portafoglio Notifiche Test', 1000, 10000, 9000, 1)
      `).run();
      const portfolioId = portInfo.lastInsertRowid;
      db.prepare(`
        INSERT INTO portfolio_users (portfolio_id, user_id, role)
        VALUES (?, 1, 'owner')
      `).run(portfolioId);

      // First run should initialize baseline without sending
      const firstRun = await checkPortfolioChangeNotification(1);
      assert.equal(firstRun.sent, false);
      assert.equal(firstRun.currentTotal, 10000);

      // Small change (+100 EUR, less than threshold 500) -> should NOT fire
      db.prepare('UPDATE portfolios SET totalValue = 10100 WHERE id = ?').run(portfolioId);
      const smallRun = await checkPortfolioChangeNotification(1);
      assert.equal(smallRun.sent, false);

      // Large change (+600 EUR, exceeds threshold 500) -> should trigger notification
      db.prepare('UPDATE portfolios SET totalValue = 10600 WHERE id = ?').run(portfolioId);
      const largeRun = await checkPortfolioChangeNotification(1);
      assert.equal(largeRun.sent, true);
      assert.equal(largeRun.diff, 600);
      assert.equal(largeRun.currentTotal, 10600);

      // Clean up test portfolio
      db.prepare('DELETE FROM portfolios WHERE id = ?').run(portfolioId);
    });

    test('checkPortfolioChangeNotification matches dashboard Var. Oggi dayPnl and percentage', async () => {
      const db = getDb();
      saveNotificationSettings(1, { portfolioChangeEnabled: true, portfolioChangeThreshold: 200.0 });
      setSetting(1, 'notif_last_notified_portfolio_total', '5000', false);
      db.prepare("DELETE FROM settings WHERE key IN ('notif_last_portfolio_day_pnl', 'notif_last_portfolio_change_date')").run();

      let pId = null;
      let captured = null;
      const originalSend = pushService.sendPushNotification;
      pushService.sendPushNotification = async (uId, payload) => {
        captured = payload;
        return { sent: 1, failed: 0, pruned: 0 };
      };

      try {
        // Seed an asset with previousClose and currentPrice giving dayPnl = +350 EUR
        db.prepare(`
          INSERT OR REPLACE INTO assets (ticker, name, type, currentPrice, previousClose, currency, quoteDate)
          VALUES ('TEST_NOTIF', 'Test Holding Inc.', 'EQUITY', 135.0, 100.0, 'EUR', date('now'))
        `).run();

        const port = db.prepare(`
          INSERT INTO portfolios (name, initialCash, currentCash, include_in_totals)
          VALUES ('Portfolio Live Day PnL Test', 5000, 5000, 1)
        `).run();
        pId = port.lastInsertRowid;
        db.prepare(`INSERT INTO portfolio_users (portfolio_id, user_id, role) VALUES (?, 1, 'owner')`).run(pId);

        // Buy 10 shares on a prior date so day gain is 10 * (135 - 100) = +350 EUR
        db.prepare(`
          INSERT INTO transactions (portfolioId, date, type, assetTicker, quantity, price, amount)
          VALUES (?, '2024-01-01', 'BUY', 'TEST_NOTIF', 10, 100.0, 1000.0)
        `).run(pId);

        // Query dashboard API /api/portfolios
        const dashRes = await makeRequest(app, 'GET', '/api/portfolios', { Cookie: authCookie });
        assert.equal(dashRes.status, 200);
        const dashDayPnl = dashRes.body.totals.dayPnl;
        const dashDayPct = dashRes.body.totals.dayPnlPercent;
        assert.equal(dashDayPnl, 350.0);
        assert.ok(dashDayPct > 0);

        const notifRes = await checkPortfolioChangeNotification(1);
        assert.equal(notifRes.sent, true);
        assert.equal(notifRes.dayPnl, dashDayPnl, 'Notification dayPnl must match dashboard dayPnl');
        assert.equal(notifRes.dayPnlPercent, dashDayPct, 'Notification dayPnlPercent must match dashboard dayPnlPercent');
        assert.ok(captured);
        assert.equal(captured.title, 'Δ Portf. DAY', 'Notification title must be Δ Portf. DAY');
        assert.ok(!captured.title.includes('+€350'), 'Notification title must not duplicate variation figures');
        assert.ok(captured.body.includes('Lordo:'), 'Body must include Lordo');
        assert.ok(captured.body.includes('Netto:'), 'Body must include Netto');
        assert.ok(captured.body.includes('Δ Portf. 1DAY:'), 'Body row 2 must start with Δ Portf. 1DAY:');
        assert.ok(captured.body.includes('+€350'), 'Notification body must reflect dashboard day variation');
        assert.ok(captured.body.includes(dashDayPct.toFixed(2).replace('.', ',') + '%'), 'Notification body must contain dashboard day variation %');

        const bodyLines = captured.body.split('\n');
        assert.equal(bodyLines.length, 8, 'Body must have exactly 8 rows (row 1 Lordo/Netto, row 2 Delta 1DAY, rows 3-5 top, rows 6-8 flop)');
        assert.match(bodyLines[0], /^Lordo:\s*€\d+.*-\s*Netto:\s*€\d+/);
        assert.match(bodyLines[1], /^Δ Portf\. 1DAY:/);
      } finally {
        pushService.sendPushNotification = originalSend;
        if (pId) {
          db.prepare('DELETE FROM transactions WHERE portfolioId = ?').run(pId);
          db.prepare('DELETE FROM portfolio_users WHERE portfolio_id = ?').run(pId);
          db.prepare('DELETE FROM portfolios WHERE id = ?').run(pId);
        }
        db.prepare('DELETE FROM assets WHERE ticker = ?').run('TEST_NOTIF');
      }
    });

    test('buildMoversTableText outputs top 3 and flop 3 with value creation, monospace characters and no TOP/FLOP labels', () => {
      const tableText = buildMoversTableText(1, true);
      assert.ok(!tableText.includes('TOP'), 'Must not include TOP label');
      assert.ok(!tableText.includes('FLOP'), 'Must not include FLOP label');
      assert.ok(tableText.includes('€'));
      assert.ok(tableText.includes('%'));
      assert.ok(tableText.includes('🚀') || tableText.includes('🟢'));
      assert.ok(tableText.includes('💥') || tableText.includes('🔴'));

      // Verify line counts: 3 top items and 3 bottom items
      const lines = tableText.split('\n').filter(l => l.trim().length > 0);
      assert.equal(lines.length, 6, 'Should have exactly 3 top movers and 3 flop movers');

      // Verify percentages have 1 decimal digit and variation values have 0 decimal digits in monospace
      for (const line of lines) {
        // e.g. "🚀 𝙽𝚅𝙳𝙰     +𝟺,𝟹%  (+€𝟷𝟺𝟻)"
        assert.match(line, /[+-]\p{Nd}+,\p{Nd}+%/u, 'Percentages must have exactly 1 decimal digit');
        assert.match(line, /\([+-]€\p{Nd}+\)/u, 'Variation values must have 0 decimal digits');
      }
    });

    test('formatPortfolioK abbreviates portfolio values in K with 1 decimal digit', () => {
      assert.equal(formatPortfolioK(418200), '418,2K');
      assert.equal(formatPortfolioK(45350), '45,4K');
      assert.equal(formatPortfolioK(28500), '28,5K');
      assert.equal(formatPortfolioK(1000), '1,0K');
      assert.equal(formatPortfolioK(300), '0,3K');
    });

    test('applyNotificationFont correctly transforms text across supported font styles', () => {
      assert.equal(applyNotificationFont('NVDA 123', 'standard'), 'NVDA 123');
      assert.equal(applyNotificationFont('NVDA 123', 'sans_bold'), '𝗡𝗩𝗗𝗔 𝟭𝟮𝟯');
      assert.equal(applyNotificationFont('NVDA 123', 'sans'), '𝖭𝖵𝖣𝖠 𝟣𝟤𝟥');
      assert.equal(applyNotificationFont('NVDA 123', 'serif'), '𝐍𝐕𝐃𝐀 𝟏𝟐𝟑');
      assert.equal(applyNotificationFont('NVDA 123', 'monospace'), '𝙽𝚅𝙳𝙰 𝟷𝟸𝟹');
    });

    test('toMonospace converts latin letters and digits to Unicode mathematical monospace', () => {
      assert.equal(toMonospace('NVDA 123'), '𝙽𝚅𝙳𝙰 𝟷𝟸𝟹');
      assert.equal(toMonospace('+4,3% (+€145)'), '+𝟺,𝟹% (+€𝟷𝟺𝟻)');
    });
  });

  describe('4. Individual Test Push Notifications (POST /api/notifications/test/:type)', () => {
    let originalSendPush;
    let lastCapturedPayload = null;

    before(() => {
      originalSendPush = pushService.sendPushNotification;
      // Stub pushService.sendPushNotification to capture payloads and simulate delivery
      pushService.sendPushNotification = async (userId, payload) => {
        lastCapturedPayload = payload;
        return { sent: 1, failed: 0, pruned: 0 };
      };
    });

    after(() => {
      pushService.sendPushNotification = originalSendPush;
    });

    test('POST /api/notifications/test/market_open includes top 3 and flop 3 table with value creation and emoticons without TOP/FLOP labels', async () => {
      const res = await makeRequest(app, 'POST', '/api/notifications/test/market_open', {
        Cookie: authCookie
      });

      assert.equal(res.status, 200);
      assert.equal(res.body.success, true);
      assert.ok(res.body.message.includes('inviata con successo'));
      assert.ok(lastCapturedPayload);
      assert.ok(!lastCapturedPayload.body.includes('TOP'));
      assert.ok(!lastCapturedPayload.body.includes('FLOP'));
      assert.ok(lastCapturedPayload.body.includes('€'));
      assert.ok(lastCapturedPayload.body.includes('%'));
      assert.ok(lastCapturedPayload.body.includes('🚀') || lastCapturedPayload.body.includes('🟢'));
      assert.ok(lastCapturedPayload.body.includes('💥') || lastCapturedPayload.body.includes('🔴'));
    });

    test('POST /api/notifications/test/asset_change sends test asset variation notification', async () => {
      const res = await makeRequest(app, 'POST', '/api/notifications/test/asset_change', {
        Cookie: authCookie
      });

      assert.equal(res.status, 200);
      assert.equal(res.body.success, true);
      assert.ok(res.body.message.includes('inviata con successo'));
      assert.ok(lastCapturedPayload);
      assert.ok(lastCapturedPayload.title.includes('+5,4%'));
      assert.ok(lastCapturedPayload.body.includes('+5,4%'));
    });

    test('POST /api/notifications/test/portfolio_change includes compact 8-row layout with Lordo, Netto and Δ Portf. 1DAY', async () => {
      const res = await makeRequest(app, 'POST', '/api/notifications/test/portfolio_change', {
        Cookie: authCookie
      });

      assert.equal(res.status, 200);
      assert.equal(res.body.success, true);
      assert.ok(res.body.message.includes('inviata con successo'));
      assert.ok(lastCapturedPayload);
      assert.equal(lastCapturedPayload.title, 'Δ Portf. DAY');
      assert.ok(lastCapturedPayload.body.includes('Lordo:'));
      assert.ok(lastCapturedPayload.body.includes('Netto:'));
      assert.ok(lastCapturedPayload.body.includes('Δ Portf. 1DAY:'));
      assert.ok(lastCapturedPayload.body.includes('+€300'));
      assert.ok(!lastCapturedPayload.body.includes('TOP'));
      assert.ok(!lastCapturedPayload.body.includes('FLOP'));
      assert.ok(lastCapturedPayload.body.includes('€'));
      assert.ok(lastCapturedPayload.body.includes('%'));
      assert.ok(lastCapturedPayload.body.includes('🚀') || lastCapturedPayload.body.includes('🟢'));
      assert.ok(lastCapturedPayload.body.includes('💥') || lastCapturedPayload.body.includes('🔴'));

      const lines = lastCapturedPayload.body.split('\n');
      assert.equal(lines.length, 8, 'Body must have exactly 8 rows');
      assert.match(lines[0], /^Lordo:\s*€\d+.*-\s*Netto:\s*€\d+/);
      assert.match(lines[1], /^Δ Portf\. 1DAY:/);
    });

    test('POST /api/notifications/test/invalid_type returns 400 error', async () => {
      const res = await makeRequest(app, 'POST', '/api/notifications/test/invalid_type', {
        Cookie: authCookie
      });

      assert.equal(res.status, 400);
      assert.equal(res.body.success, false);
      assert.ok(res.body.error.includes('Tipo notifica di test sconosciuto'));
    });
  });

  describe('5. Settings UI Template Verification', () => {
    test('Desktop settings view renders smartphone notification section & controls', async () => {
      const res = await makeRequest(app, 'GET', '/settings', {
        Cookie: authCookie
      });

      assert.equal(res.status, 200);
      const html = res.text;
      assert.ok(html.includes('notif_market_open_enabled'));
      assert.ok(html.includes('notif_asset_change_enabled'));
      assert.ok(html.includes('notif_asset_change_threshold'));
      assert.ok(html.includes('notif_portfolio_change_enabled'));
      assert.ok(html.includes('notif_portfolio_change_threshold'));
      assert.ok(html.includes('btn-test-notif-market-open'));
      assert.ok(html.includes('btn-test-notif-asset-change'));
      assert.ok(html.includes('btn-test-notif-portfolio-change'));
      assert.ok(html.includes('sync_only_market_hours'));
      assert.ok(html.includes('notif_font_style'));
      assert.ok(html.includes('notif-font-preview'));
    });

    test('Mobile settings view renders smartphone notification section & controls', async () => {
      const res = await makeRequest(app, 'GET', '/settings?view=mobile', {
        Cookie: authCookie
      });

      assert.equal(res.status, 200);
      const html = res.text;
      assert.ok(html.includes('notif_market_open_enabled'));
      assert.ok(html.includes('notif_asset_change_enabled'));
      assert.ok(html.includes('notif_asset_change_threshold'));
      assert.ok(html.includes('notif_portfolio_change_enabled'));
      assert.ok(html.includes('notif_portfolio_change_threshold'));
      assert.ok(html.includes('btn-test-notif-market-open'));
      assert.ok(html.includes('btn-test-notif-asset-change'));
      assert.ok(html.includes('btn-test-notif-portfolio-change'));
      assert.ok(html.includes('sync_only_market_hours'));
      assert.ok(html.includes('notif_font_style'));
      assert.ok(html.includes('notif-font-preview'));
    });
  });
});
