const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');

const TEST_DB = path.join(__dirname, 'test_phase7.db');
process.env.DB_PATH = TEST_DB;
process.env.JWT_SECRET = 'test-secret-phase7-full-stack-frontend';
process.env.ADMIN_PASSWORD = 'adminPhase7Password!';
process.env.NODE_ENV = 'test';

const { initDb, closeDb, db } = require('../src/db');
const app = require('../src/app');

let server;
let baseUrl;
let authToken;
let testPortfolioId;
let testTxId;

describe('Phase 7: Portfolio Detail, Transactions Register & Bulk CSV Uploader', () => {
  before(async () => {
    if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
    initDb(TEST_DB);

    await new Promise((resolve) => {
      server = http.createServer(app);
      server.listen(0, '127.0.0.1', () => {
        const port = server.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    // Login as admin
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'adminPhase7Password!' })
    });
    const loginData = await loginRes.json();
    authToken = loginData.token;

    // Create a portfolio with initial cash
    const portRes = await fetch(`${baseUrl}/api/portfolios`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        name: 'Tech & Growth Alpha',
        type: 'Investimento',
        currency: 'EUR',
        initialCash: 10000
      })
    });
    const portData = await portRes.json();
    testPortfolioId = portData.portfolio.id;

    // Create an asset with GICS sector and region
    await fetch(`${baseUrl}/api/assets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        ticker: 'MSFT',
        name: 'Microsoft Corporation',
        type: 'EQUITY',
        currency: 'EUR',
        currentPrice: 400.0,
        sector: 'Information Technology',
        region: 'Americas'
      })
    });

    // Buy 10 shares of MSFT
    const buyRes = await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        portfolioId: testPortfolioId,
        type: 'BUY',
        assetTicker: 'MSFT',
        date: '2024-01-15',
        quantity: 10,
        price: 380.0,
        commission: 5.0,
        notes: 'Initial MSFT purchase'
      })
    });
    const buyData = await buyRes.json();
    testTxId = buyData.transaction.id;
  });

  after(async () => {
    if (server) await new Promise((res) => server.close(res));
    closeDb();
    if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
    const wal = `${TEST_DB}-wal`;
    const shm = `${TEST_DB}-shm`;
    if (fs.existsSync(wal)) fs.unlinkSync(wal);
    if (fs.existsSync(shm)) fs.unlinkSync(shm);
  });

  describe('1. Static Frontend Assets for Phase 7', () => {
    test('serves public/bulk_import.js with BulkImportModal API', async () => {
      const res = await fetch(`${baseUrl}/bulk_import.js`);
      assert.strictEqual(res.status, 200);
      const text = await res.text();
      assert.ok(text.includes('BulkImportModal'));
      assert.ok(text.includes('dropZone'));
      assert.ok(text.includes('previewContainer'));
    });

    test('serves public/asset_drawer.js with AssetDrawer API and Chart.js integration', async () => {
      const res = await fetch(`${baseUrl}/asset_drawer.js`);
      assert.strictEqual(res.status, 200);
      const text = await res.text();
      assert.ok(text.includes('AssetDrawer'));
      assert.ok(text.includes('drawerChartCanvas'));
      assert.ok(text.includes('loadHistoricalChart'));
      assert.ok(text.includes('loadDividendHistory'));
      assert.ok(text.includes('loadAssetMovements'));
      assert.ok(text.includes('MOVIMENTI ASSET'));
      assert.ok(text.includes('drawerMovementsTbody'));
      assert.ok(text.includes('drawerMovementsFilterBtns'));
    });
  });

  describe('2. Dual-View Routing for Portfolio Detail & Transactions', () => {
    test('GET /portfolios/:id redirects to login if unauthenticated', async () => {
      const res = await fetch(`${baseUrl}/portfolios/${testPortfolioId}`, {
        redirect: 'manual'
      });
      assert.strictEqual(res.status, 302);
      assert.ok(res.headers.get('location').includes('login.html'));
    });

    test('GET /portfolios/:id serves desktop portfolio_detail with injected sidebar', async () => {
      const res = await fetch(`${baseUrl}/portfolios/${testPortfolioId}`, {
        headers: { Cookie: `foliotrack_token=${authToken}` }
      });
      assert.strictEqual(res.status, 200);
      const html = await res.text();
      assert.ok(html.includes('Posizioni Aperte (Holdings)'));
      assert.ok(html.includes('Posizioni Chiuse'));
      assert.ok(html.includes('GAIN Totale Posizioni Chiuse'));
      assert.ok(html.includes('Dividendi Incassati'));
      assert.ok(!html.includes('Capitale Versato Netto'), 'Capitale Versato Netto card must be removed from detail view');
      assert.ok(html.includes('statRealizedPnl'));

      // Verify card ordering: NAV -> Cash -> P&L Non Realizzato -> GAIN Totale Posizioni Chiuse -> Dividendi Incassati
      const idxNav = html.indexOf('id="statNav"');
      const idxCash = html.indexOf('id="statCash"');
      const idxUnreal = html.indexOf('id="statPnl"');
      const idxReal = html.indexOf('id="statRealizedPnl"');
      const idxDiv = html.indexOf('id="statDividends"');
      assert.ok(idxNav < idxCash, 'NAV must precede Cash');
      assert.ok(idxCash < idxUnreal, 'Cash must precede Unrealized P&L');
      assert.ok(idxUnreal < idxReal, 'Unrealized P&L must precede Realized P&L');
      assert.ok(idxReal < idxDiv, 'Realized P&L must precede Dividends');

      assert.ok(html.includes('closedTbody'));
      assert.ok(html.includes('data-holding-sort'));
      assert.ok(html.includes('data-closed-sort'));
      assert.ok(html.includes('Settore GICS'));
      assert.ok(html.includes('sidebar-container') || html.includes('FolioTrack'));
      assert.ok(html.includes('/bulk_import.js'));
      assert.ok(html.includes('/asset_drawer.js'));
    });

    test('GET /portfolios/:id?view=mobile serves mobile portfolio detail layout', async () => {
      const res = await fetch(`${baseUrl}/portfolios/${testPortfolioId}?view=mobile`, {
        headers: { Cookie: `foliotrack_token=${authToken}` }
      });
      assert.strictEqual(res.status, 200);
      const html = await res.text();
      assert.ok(html.includes('mHoldingsContainer'));
      assert.ok(html.includes('mStatNav'));
      assert.ok(html.includes('mStatRealizedPnl'));
      assert.ok(html.includes('mStatDividends'));
      assert.ok(html.includes('mTabClosed'));
      assert.ok(html.includes('mClosedContainer'));
      assert.ok(html.includes('mNewTxFab'));
    });

    test('GET /transactions serves desktop transaction register with filters & pagination', async () => {
      const res = await fetch(`${baseUrl}/transactions`, {
        headers: { Cookie: `foliotrack_token=${authToken}` }
      });
      assert.strictEqual(res.status, 200);
      const html = await res.text();
      assert.ok(html.includes('Registro Movimenti'));
      assert.ok(html.includes('filterPortfolio'));
      assert.ok(html.includes('filterType'));
      assert.ok(html.includes('exportWealthfolioBtn'));
      assert.ok(html.includes('deleteConfirmModal'));
    });

    test('GET /transactions?view=mobile serves mobile transactions register', async () => {
      const res = await fetch(`${baseUrl}/transactions?view=mobile`, {
        headers: { Cookie: `foliotrack_token=${authToken}` }
      });
      assert.strictEqual(res.status, 200);
      const html = await res.text();
      assert.ok(html.includes('mTxListContainer'));
      assert.ok(html.includes('mToggleFiltersBtn'));
      assert.ok(html.includes('mExportBtn'));
    });
  });

  describe('3. Functional Backend API for Detail & Register Operations', () => {
    test('GET /api/portfolios/:id returns holdings with GICS sectors, weights and PMC', async () => {
      const res = await fetch(`${baseUrl}/api/portfolios/${testPortfolioId}`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      assert.strictEqual(res.status, 200);
      const data = await res.json();
      assert.strictEqual(data.success, true);
      assert.ok(data.portfolio);
      assert.strictEqual(data.portfolio.name, 'Tech & Growth Alpha');

      const holdings = data.portfolio.metrics.holdings;
      assert.strictEqual(holdings.length, 1);
      const msft = holdings[0];
      assert.strictEqual(msft.ticker, 'MSFT');
      assert.strictEqual(msft.sector, 'Information Technology');
      assert.strictEqual(msft.region, 'Americas');
      assert.strictEqual(msft.quantity, 10);
      assert.strictEqual(msft.currentPrice, 400);
      assert.strictEqual(msft.marketValue, 4000);
      // Cost basis: (10 * 380 + 5) / 10 = 380.5
      assert.strictEqual(msft.costBasis, 380.5);
      // Unrealized PnL: 4000 - 3805 = 195
      assert.strictEqual(msft.unrealizedPnL, 195);
      assert.strictEqual(msft.unrealizedPnl, 195);
      assert.ok(msft.weight > 0);

      // Portfolio-level unrealized PnL KPI metrics
      assert.strictEqual(data.portfolio.unrealizedPnl, 195);
      assert.strictEqual(data.portfolio.unrealizedPnL, 195);
      assert.strictEqual(data.portfolio.metrics.unrealizedPnl, 195);
      assert.strictEqual(data.portfolio.metrics.unrealizedPnL, 195);
      assert.ok(data.portfolio.metrics.unrealizedPnlPercent > 0);
      assert.ok(data.portfolio.metrics.unrealizedPnLPercent > 0);
    });

    test('GET /api/transactions supports multi-criteria filtering', async () => {
      // Filter by ticker
      const resTicker = await fetch(`${baseUrl}/api/transactions?portfolioId=${testPortfolioId}&assetTicker=MSFT`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      const dataTicker = await resTicker.json();
      assert.strictEqual(dataTicker.success, true);
      assert.strictEqual(dataTicker.total, 1);
      assert.strictEqual(dataTicker.transactions[0].assetTicker, 'MSFT');

      // Filter by type
      const resType = await fetch(`${baseUrl}/api/transactions?portfolioId=${testPortfolioId}&type=SELL`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      const dataType = await resType.json();
      assert.strictEqual(dataType.success, true);
      assert.strictEqual(dataType.total, 0); // No sells yet
    });

    test('PUT /api/transactions/:id updates transaction and recalculates metrics', async () => {
      const updateRes = await fetch(`${baseUrl}/api/transactions/${testTxId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`
        },
        body: JSON.stringify({
          quantity: 12,
          price: 375.0,
          commission: 3.0,
          notes: 'Updated purchase 12 shares'
        })
      });
      assert.strictEqual(updateRes.status, 200);
      const updateData = await updateRes.json();
      assert.strictEqual(updateData.success, true);
      assert.strictEqual(updateData.transaction.quantity, 12);
      assert.strictEqual(updateData.transaction.price, 375.0);

      // Verify portfolio metrics updated
      const portRes = await fetch(`${baseUrl}/api/portfolios/${testPortfolioId}`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      const portData = await portRes.json();
      const msft = portData.portfolio.metrics.holdings[0];
      assert.strictEqual(msft.quantity, 12);
      assert.strictEqual(msft.marketValue, 12 * 400);
    });

    test('DELETE /api/transactions/:id deletes transaction and recalculates cash', async () => {
      const delRes = await fetch(`${baseUrl}/api/transactions/${testTxId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` }
      });
      assert.strictEqual(delRes.status, 200);
      const delData = await delRes.json();
      assert.strictEqual(delData.success, true);

      // Verify BUY transaction no longer in DB (only initial DEPOSIT remains)
      const listRes = await fetch(`${baseUrl}/api/transactions?portfolioId=${testPortfolioId}`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      const listData = await listRes.json();
      assert.strictEqual(listData.total, 1);
      assert.strictEqual(listData.transactions[0].type, 'DEPOSIT');

      // Verify portfolio cash restored to initial cash
      const portRes = await fetch(`${baseUrl}/api/portfolios/${testPortfolioId}`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      const portData = await portRes.json();
      assert.strictEqual(portData.portfolio.currentCash, 10000);
      assert.strictEqual(portData.portfolio.metrics.holdings.length, 0);
    });

    test('POST BUY and SELL generates closedPositions with partial and total realization metrics', async () => {
      // 1. BUY 20 shares of MSFT at 100 EUR
      const buyRes = await fetch(`${baseUrl}/api/transactions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`
        },
        body: JSON.stringify({
          portfolioId: testPortfolioId,
          type: 'BUY',
          assetTicker: 'MSFT',
          quantity: 20,
          price: 100.0,
          commission: 0,
          tax: 0,
          date: '2026-03-01'
        })
      });
      assert.strictEqual(buyRes.status, 201);

      // 2. Partial SELL: 10 shares of MSFT at 150 EUR
      const sellPartRes = await fetch(`${baseUrl}/api/transactions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`
        },
        body: JSON.stringify({
          portfolioId: testPortfolioId,
          type: 'SELL',
          assetTicker: 'MSFT',
          quantity: 10,
          price: 150.0,
          commission: 5.0,
          tax: 0,
          date: '2026-03-15'
        })
      });
      assert.strictEqual(sellPartRes.status, 201);

      // 3. Total SELL: remaining 10 shares of MSFT at 200 EUR
      const sellTotRes = await fetch(`${baseUrl}/api/transactions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`
        },
        body: JSON.stringify({
          portfolioId: testPortfolioId,
          type: 'SELL',
          assetTicker: 'MSFT',
          quantity: 10,
          price: 200.0,
          commission: 5.0,
          tax: 0,
          date: '2026-04-01'
        })
      });
      assert.strictEqual(sellTotRes.status, 201);

      // 4. Check portfolio closedPositions
      const pRes = await fetch(`${baseUrl}/api/portfolios/${testPortfolioId}`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      const pData = await pRes.json();
      assert.strictEqual(pData.success, true);
      const closed = pData.portfolio.closedPositions || pData.portfolio.metrics.closedPositions;
      assert.ok(Array.isArray(closed));
      assert.strictEqual(closed.length, 2);

      // First sell: partial
      assert.strictEqual(closed[0].ticker, 'MSFT');
      assert.strictEqual(closed[0].closeType, 'PARZIALE');
      assert.strictEqual(closed[0].quantity, 10);
      assert.strictEqual(closed[0].sellPrice, 150);
      // Cost: 10 * 100 = 1000. Proceeds: 10 * 150 - 5 = 1495. Realized PnL: 495.
      assert.strictEqual(closed[0].realizedPnl, 495);

      // Second sell: total
      assert.strictEqual(closed[1].ticker, 'MSFT');
      assert.strictEqual(closed[1].closeType, 'TOTALE');
      assert.strictEqual(closed[1].quantity, 10);
      assert.strictEqual(closed[1].sellPrice, 200);
      // Cost: 10 * 100 = 1000. Proceeds: 10 * 200 - 5 = 1995. Realized PnL: 995.
      assert.strictEqual(closed[1].realizedPnl, 995);

      // Portfolio total realized PnL KPI
      assert.strictEqual(pData.portfolio.realizedPnl, 1490);
      assert.strictEqual(pData.portfolio.metrics.realizedPnl, 1490);
    });

    test('TransactionModal defaults txPortfolio to active portfolio context without #newTxBtn double-bind race', async () => {
      const fs = require('fs');
      const path = require('path');
      const vm = require('vm');
      const modalCode = fs.readFileSync(path.join(__dirname, '../public/transaction_modal.js'), 'utf8');
      const mobileDashHtml = fs.readFileSync(path.join(__dirname, '../private_views/dashboard_mobile.html'), 'utf8');

      // Mobile dashboard FAB must not have inline onclick="TransactionModal.open()" racing dashboard.js handleNewTx
      assert.ok(!mobileDashHtml.includes('onclick="TransactionModal.open()"'), 'dashboard_mobile.html must not double-bind #mobileAddTxBtn with inline onclick');

      const domListeners = {};
      const newTxListeners = [];
      const newTxBtn = {
        id: 'newTxBtn',
        addEventListener(ev, fn) {
          if (ev === 'click') newTxListeners.push(fn);
        },
        click() {
          newTxListeners.forEach(fn => fn({ preventDefault() {} }));
        },
        getAttribute() { return null; }
      };

      const byId = new Map();
      const makeEl = (id) => {
        const listeners = {};
        const el = {
          id,
          value: '',
          innerHTML: '',
          textContent: '',
          className: '',
          disabled: false,
          dataset: {},
          classList: { add() {}, remove() {}, contains() { return false; } },
          addEventListener(ev, fn) {
            if (!listeners[ev]) listeners[ev] = [];
            listeners[ev].push(fn);
          },
          dispatchEvent(ev) {
            (listeners[ev.type] || []).forEach(fn => fn(ev));
          },
          querySelector(sel) {
            if (id === 'txPortfolio') {
              const m = String(sel).match(/option\[value="([^"]+)"\]/);
              if (m && (m[1] === '1' || m[1] === '4')) return { value: m[1] };
            }
            return null;
          },
          querySelectorAll() { return []; },
          closest() { return null; },
          reset() {
            if (byId.has('txPortfolio')) byId.get('txPortfolio').value = '1';
          }
        };
        byId.set(id, el);
        return el;
      };

      [
        'txPortfolio', 'txTargetPortfolio', 'txType', 'txTicker', 'txDate', 'txQuantity', 'txPrice',
        'txCurrency', 'txFxRate', 'txCommission', 'txTax', 'txAmount', 'txNotes', 'txModalTitle',
        'txModalAlert', 'txModalSubmitBtn', 'txModalCloseBtn', 'txModalCancelBtn', 'txModalBadgeDot',
        'tickerRow', 'tickerRequiredStar', 'directAmountRow', 'feesRow', 'priceRow', 'quantityCol',
        'holdingsQuickPickRow', 'holdingsQuickPickLabel', 'txPortfolioHoldingPick', 'tickerInputWrap',
        'holdingInfoBanner', 'tickerDropdown', 'tickerSearchSpinner', 'targetPortfolioRow',
        'txPriceCurrencyLabel', 'txCommCurrencyLabel', 'txTaxCurrencyLabel', 'txAmountCurrencyLabel',
        'txFxCurrencyHint', 'calculatedCountervalue', 'countervalueLabel', 'countervalueFxRow',
        'countervalueEur', 'transactionForm'
      ].forEach(makeEl);

      const storage = new Map();
      const sandbox = {
        window: {},
        location: { pathname: '/portfolios/4', search: '' },
        localStorage: {
          getItem: (k) => (storage.has(k) ? storage.get(k) : null),
          setItem: (k, v) => storage.set(k, String(v))
        },
        document: {
          body: { appendChild() {}, classList: { add() {}, remove() {} } },
          createElement: () => ({ id: 'transaction-modal-backdrop', className: '', innerHTML: '', classList: { add() {}, remove() {} }, querySelector: () => null }),
          getElementById: (id) => byId.get(id) || null,
          querySelectorAll: (sel) => (String(sel).includes('#newTxBtn') ? [newTxBtn] : []),
          addEventListener(ev, fn) {
            if (!domListeners[ev]) domListeners[ev] = [];
            domListeners[ev].push(fn);
          },
          dispatchEvent() {}
        },
        fetch: async (url) => {
          if (url === '/api/portfolios') {
            return {
              ok: true,
              json: async () => ({
                success: true,
                portfolios: [
                  { id: 1, name: 'Principale', currency: 'EUR', costBasisMethod: 'WAC', metrics: { holdings: [] } },
                  { id: 4, name: 'Pac ETF', currency: 'EUR', costBasisMethod: 'WAC', metrics: { holdings: [] } }
                ]
              })
            };
          }
          return { ok: true, json: async () => ({ success: true, rates: { EUR: 1 } }) };
        },
        FormData: function () { return { get: () => '' }; },
        CustomEvent: function (type, init) { this.type = type; this.detail = init?.detail; },
        URLSearchParams,
        Intl,
        console,
        setTimeout,
        clearTimeout
      };
      sandbox.window = sandbox;
      sandbox.window.location = sandbox.location;

      vm.runInNewContext(modalCode, sandbox);
      (domListeners.DOMContentLoaded || []).forEach(fn => fn());

      // transaction_modal.js must NOT attach a competing auto-bind click listener to #newTxBtn
      assert.strictEqual(newTxListeners.length, 0, 'transaction_modal.js must not auto-bind #newTxBtn and race explicit page handlers');

      // 1. Inside /portfolios/4 even if open() is called with empty options, URL path resolves default to portfolio 4
      await sandbox.TransactionModal.open({});
      assert.strictEqual(byId.get('txPortfolio').value, '4');

      // 2. Explicit options.portfolioId overrides URL/filter when provided
      await sandbox.TransactionModal.open({ portfolioId: 1 });
      assert.strictEqual(byId.get('txPortfolio').value, '1');

      // 3. On /transactions?portfolioId=4, resolves default to 4
      sandbox.location.pathname = '/transactions';
      sandbox.location.search = '?portfolioId=4';
      await sandbox.TransactionModal.open({});
      assert.strictEqual(byId.get('txPortfolio').value, '4');
    });
  });
});

