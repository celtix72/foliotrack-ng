const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');

const TEST_DB = path.join(__dirname, 'test_currency_perf_congruency.db');
process.env.NODE_ENV = 'test';
process.env.DB_PATH = TEST_DB;
process.env.JWT_SECRET = 'test-secret-currency-performance-congruency-check';
process.env.ADMIN_PASSWORD = 'adminTestPassword123!';

const { initDb, closeDb, getDb } = require('../src/db');
const app = require('../src/app');
const { resolveAssetTaxInfo } = require('../src/utils/taxEngine');
const { calculateHoldingsAndMetrics, computeTransactionCashDelta } = require('../src/utils/finance');
const { recalculatePortfolio } = require('../src/routes/portfolios');
const { reconstructPortfolioHistoryFromQuotes, addDaysToDateStr, getTradingDateStr } = require('../src/services/marketService');
const { recordDailySnapshot } = require('../src/routes/history');

let server;
let baseUrl;
let authToken;

describe('Currency Conversion & Performance Chart Congruency Checks', () => {
  before(async () => {
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(`${TEST_DB}${suffix}`)) fs.unlinkSync(`${TEST_DB}${suffix}`);
    }
    initDb(TEST_DB);

    await new Promise((resolve) => {
      server = http.createServer(app);
      server.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'adminTestPassword123!' })
    });
    assert.equal(loginRes.status, 200);
    const loginData = await loginRes.json();
    authToken = loginData.token;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    closeDb();
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(`${TEST_DB}${suffix}`)) fs.unlinkSync(`${TEST_DB}${suffix}`);
    }
  });

  test('resolveAssetTaxInfo preserves DEPOSITO category even when holding has taxRate 0.26', () => {
    const taxInfo = resolveAssetTaxInfo({
      ticker: 'CD_TEST',
      name: 'Conto Deposito Test',
      type: 'DEPOSITO_VINCOLATO',
      taxCategory: 'DEPOSITO',
      taxRate: 0.26
    });
    assert.equal(taxInfo.taxCategory, 'DEPOSITO');
    assert.equal(taxInfo.taxRate, 0.26);

    const bpInfo = resolveAssetTaxInfo({
      ticker: 'BP_TEST',
      name: 'Buono Postale Test',
      type: 'BUONO_POSTALE',
      taxCategory: 'BOND',
      taxRate: 0.125
    });
    assert.equal(bpInfo.taxCategory, 'BOND');
    assert.equal(bpInfo.taxRate, 0.125);
  });

  test('Same-currency assets keep zero fxImpact and exact dividendsNative even with placeholder or specified amounts', () => {
    const txs = [
      { id: 1, type: 'DEPOSIT', amount: 20000, date: '2025-01-01' },
      { id: 2, type: 'BUY', assetTicker: 'PRX_TEST.AS', quantity: 100, price: 39.4098, commission: 9.5, tax: 0, exchangeRate: 1, amount: 3950.0, date: '2025-02-01' },
      // Placeholder qty=1, price=1 dividend with tax=4.77 and EUR net amount=13.59
      { id: 3, type: 'DIVIDEND', assetTicker: 'PRX_TEST.AS', quantity: 1, price: 1, commission: 0, tax: 4.77, exchangeRate: 1, amount: 13.59, date: '2025-06-01' },
      // Corrupted price equal to share price instead of DPS, while amount is authoritative net EUR
      { id: 4, type: 'DIVIDEND', assetTicker: 'PRX_TEST.AS', quantity: 100, price: 39.4, commission: 0, tax: 9.82, exchangeRate: 1, amount: 27.96, date: '2025-09-01' }
    ];
    const assetsMap = {
      'PRX_TEST.AS': { ticker: 'PRX_TEST.AS', name: 'Prosus Test', type: 'EQUITY', currency: 'EUR', currentPrice: 35.0 }
    };

    const m = calculateHoldingsAndMetrics(txs, assetsMap, 0, 'WAC', 'EUR', { 'EUR/USD': 1.08 });
    assert.equal(m.holdings.length, 1);
    const h = m.holdings[0];
    assert.equal(h.fxImpact, 0);
    assert.ok(Math.abs(h.pmcNative - h.pmc) < 1e-6);
    assert.ok(Math.abs(h.unrealizedPnlNative - h.unrealizedPnl) < 1e-6);
    assert.ok(Math.abs(h.dividends - (13.59 + 27.96)) < 1e-6);
    assert.ok(Math.abs(h.dividendsNative - h.dividends) < 1e-6, 'Same-currency dividendsNative must equal dividends EUR');
  });

  test('Foreign USD assets handle EUR/USD commissions, placeholder dividends, and fxImpact consistently', () => {
    const rates = { 'EUR/USD': 1.08, 'USD/EUR': 1.0 / 1.08 };
    const txs = [
      { id: 1, type: 'DEPOSIT', amount: 15000, date: '2025-04-01' },
      // Buy 30 shares @ $150 at historical FX 1.15 with EUR commission 8.00 => 30*150/1.15 + 8 = 3921.04
      { id: 2, type: 'BUY', assetTicker: 'US_TEST', quantity: 30, price: 150.0, commission: 8.0, tax: 0, exchangeRate: 1.15, amount: 3921.04, date: '2025-04-10' },
      // Imported dividend with placeholder qty=1, price=1, tax=12.46, net EUR amount=35.47, fxRate=1
      { id: 3, type: 'DIVIDEND', assetTicker: 'US_TEST', quantity: 1, price: 1, commission: 0, tax: 12.46, exchangeRate: 1, amount: 35.47, date: '2025-09-10' },
      // Imported dividend with price==amount EUR net (qty=1, price=25.00, tax=9.00, amount=25.00)
      { id: 4, type: 'DIVIDEND', assetTicker: 'US_TEST', quantity: 1, price: 25.0, commission: 0, tax: 9.0, exchangeRate: 1, amount: 25.0, date: '2025-12-10' }
    ];
    const assetsMap = {
      US_TEST: { ticker: 'US_TEST', name: 'US Stock Test', type: 'EQUITY', currency: 'USD', currentPrice: 150.0 }
    };

    const m = calculateHoldingsAndMetrics(txs, assetsMap, 0, 'WAC', 'EUR', rates);
    const h = m.holdings[0];

    // Expected USD cost: 30 * 150 + (8.0 * 1.15) = 4500 + 9.20 = 4509.20 USD -> pmcNative = 150.3067
    assert.ok(Math.abs(h.bookValueNative - 4509.2) < 0.05, `Expected USD book value ~4509.20, got ${h.bookValueNative}`);
    // Price stayed $150 while EUR/USD moved 1.15 -> 1.08 (USD appreciated), so fxImpact must be strictly positive
    assert.ok(h.fxImpact > 200, `Expected positive FX tailwind, got ${h.fxImpact}`);

    // Dividends in USD must be positive and scaled by EUR->USD rate (not negative from 1*1 - 12.46)
    const expectedDivEur = 35.47 + 25.0;
    const expectedDivUsd = expectedDivEur * 1.08;
    assert.ok(Math.abs(h.dividends - expectedDivEur) < 0.01);
    assert.ok(Math.abs(h.dividendsNative - expectedDivUsd) < 0.05, `Expected ~${expectedDivUsd} USD dividends, got ${h.dividendsNative}`);

    // Ledger cash matches computeTransactionCashDelta sum
    const cashSum = txs.reduce((acc, t) => acc + computeTransactionCashDelta(t), 0);
    assert.ok(Math.abs(m.currentCash - cashSum) < 1e-6);
  });

  test('Historical FX timeline prevents day-0 phantom jumps while matching spot recalculation today, and isolates Conto Deposito from equity_only', async () => {
    const db = getDb();
    const today = getTradingDateStr();
    const d10 = addDaysToDateStr(today, -10);
    const d5 = addDaysToDateStr(today, -5);
    const d1 = addDaysToDateStr(today, -1);

    db.prepare(`
      INSERT INTO currency_rates (pair, fromCurrency, toCurrency, rate, source)
      VALUES ('EUR/USD', 'EUR', 'USD', 1.08, 'MANUAL_TEST'),
             ('USD/EUR', 'USD', 'EUR', ?, 'MANUAL_TEST')
      ON CONFLICT(pair) DO UPDATE SET rate = excluded.rate
    `).run(1.0 / 1.08);

    // Equity USD asset staying flat in USD ($100) while EUR/USD goes 1.20 -> 1.08
    db.prepare(`
      INSERT INTO assets (ticker, name, type, sector, currency, currentPrice, quoteDate)
      VALUES ('FXEQ', 'FX Equity Co', 'EQUITY', 'Technology', 'USD', 100.0, ?)
      ON CONFLICT(ticker) DO UPDATE SET currentPrice = 100.0
    `).run(today);

    const insQ = db.prepare(`
      INSERT INTO asset_quotes (ticker, date, close, volume, source)
      VALUES (?, ?, ?, 100, 'TEST')
      ON CONFLICT(ticker, date) DO UPDATE SET close = excluded.close
    `);
    for (let i = 10; i >= 0; i--) {
      const dt = addDaysToDateStr(today, -i);
      insQ.run('FXEQ', dt, 100.0);
      insQ.run('EURUSD=X', dt, i >= 5 ? 1.20 : 1.08);
    }

    // Also add a Closed realized-profit equity asset in another portfolio (WIDIBA scenario -> negative equityNetDeposits)
    db.prepare(`
      INSERT INTO assets (ticker, name, type, sector, currency, currentPrice, quoteDate)
      VALUES ('WINEQ', 'Winner Eq', 'EQUITY', 'Financials', 'EUR', 15.0, ?)
      ON CONFLICT(ticker) DO UPDATE SET currentPrice = 15.0
    `).run(today);
    for (let i = 10; i >= 0; i--) {
      insQ.run('WINEQ', addDaysToDateStr(today, -i), i >= 8 ? 10.0 : 15.0);
    }

    // Create 3 portfolios: pUsd (USD equity), pDep (CD_IFIS deposit), pClosed (sold equity at profit)
    const createPortfolio = async (name) => {
      const r = await fetch(`${baseUrl}/api/portfolios`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ name, currency: 'EUR', costBasisMethod: 'WAC', include_in_totals: 1 })
      });
      const j = await r.json();
      assert.equal(r.status, 201);
      return j.portfolio.id;
    };

    const pUsd = await createPortfolio('Directa FX Test');
    const pDep = await createPortfolio('Conto Deposito Test');
    const pClosed = await createPortfolio('Closed Winner Test');

    const postTx = async (payload) => {
      const r = await fetch(`${baseUrl}/api/transactions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify(payload)
      });
      assert.equal(r.status, 201);
    };

    // pUsd: deposit €10,000, buy 60 shares @ $100 with FX=1.20 (€5,000 cost) on d10
    await postTx({ portfolioId: pUsd, type: 'DEPOSIT', date: d10, amount: 10000 });
    await postTx({ portfolioId: pUsd, type: 'BUY', assetTicker: 'FXEQ', date: d10, quantity: 60, price: 100.0, commission: 0, exchangeRate: 1.20, amount: 5000 });

    // pDep: deposit €50,000, buy CD_IFIS €50,000
    await postTx({ portfolioId: pDep, type: 'DEPOSIT', date: d10, amount: 50000 });
    await postTx({ portfolioId: pDep, type: 'BUY', assetTicker: 'CD_IFIS', assetName: 'Conto Deposito IFIS', date: d10, quantity: 1, price: 50000, amount: 50000 });

    // pClosed: buy 100 WINEQ @ €10 on d10, sell all 100 @ €15 on d5 -> equityValue=0, equityNetDeposits=-500
    await postTx({ portfolioId: pClosed, type: 'DEPOSIT', date: d10, amount: 1000 });
    await postTx({ portfolioId: pClosed, type: 'BUY', assetTicker: 'WINEQ', date: d10, quantity: 100, price: 10, amount: 1000 });
    await postTx({ portfolioId: pClosed, type: 'SELL', assetTicker: 'WINEQ', date: d5, quantity: 100, price: 15, amount: 1500 });

    reconstructPortfolioHistoryFromQuotes(pUsd, 30);
    reconstructPortfolioHistoryFromQuotes(pDep, 30);
    reconstructPortfolioHistoryFromQuotes(pClosed, 30);
    recordDailySnapshot(pUsd);
    recordDailySnapshot(pDep);
    recordDailySnapshot(pClosed);

    // 1. Day-0 on pUsd must value 60 * $100 at historical FX 1.20 = €5,000 (+€5,000 cash = €10,000 total, ZERO phantom FX jump!)
    const rowD10 = db.prepare('SELECT * FROM portfolio_history WHERE portfolioId = ? AND date = ?').get(pUsd, d10);
    assert.ok(Math.abs(rowD10.totalValue - 10000.0) < 0.01, `Expected €10,000 on purchase day (no phantom FX jump), got ${rowD10.totalValue}`);

    // Today's reconstructed point must match live recalculatePortfolio spot EUR/USD=1.08 exactly (5000 + 6000/1.08 = 10555.56)
    const rowToday = db.prepare('SELECT * FROM portfolio_history WHERE portfolioId = ? AND date = ?').get(pUsd, today);
    const recalcUsd = recalculatePortfolio(pUsd).metrics;
    assert.ok(Math.abs(rowToday.totalValue - recalcUsd.totalValue) < 0.01, 'Today snapshot must match recalculatePortfolio to the cent');

    // Also verify d1 used EURUSD=X quote (1.08)
    const rowD1 = db.prepare('SELECT * FROM portfolio_history WHERE portfolioId = ? AND date = ?').get(pUsd, d1);
    assert.ok(Math.abs(rowD1.totalValue - recalcUsd.totalValue) < 0.01);

    // 2. pDep (CD_IFIS) MUST have equityValue = 0 even after recordDailySnapshot
    const depToday = db.prepare('SELECT * FROM portfolio_history WHERE portfolioId = ? AND date = ?').get(pDep, today);
    assert.equal(depToday.equityValue, 0, 'Conto Deposito must NEVER appear in equityValue');

    // 3. HTTP /api/history/performance & /api/history/metrics congruency + cashFlows payload
    await postTx({ portfolioId: pUsd, type: 'WITHDRAWAL', date: d5, amount: 500, notes: 'Prelievo test' });
    await postTx({ portfolioId: pUsd, type: 'TRANSFER', date: d1, amount: 250, notes: 'Trasferimento test' });
    reconstructPortfolioHistoryFromQuotes(pUsd, 30);
    recordDailySnapshot(pUsd);

    const perfUsdRes = await fetch(`${baseUrl}/api/history/performance?portfolioId=${pUsd}&range=ALL`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const perfUsd = await perfUsdRes.json();
    const metrUsdRes = await fetch(`${baseUrl}/api/history/metrics?portfolioId=${pUsd}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const metrUsd = await metrUsdRes.json();
    assert.ok(Math.abs(perfUsd.periodGain - metrUsd.metrics.periodGain.ALL) < 0.02);
    assert.equal(perfUsd.periodReturnPercent, metrUsd.metrics.twr.ALL);

    assert.ok(Array.isArray(perfUsd.cashFlows), 'Performance response must include cashFlows array');
    const depFlow = perfUsd.cashFlows.find(cf => cf.type === 'DEPOSIT' && cf.date === d10);
    const wdrFlow = perfUsd.cashFlows.find(cf => cf.type === 'WITHDRAWAL' && cf.date === d5);
    const trfFlow = perfUsd.cashFlows.find(cf => cf.type === 'TRANSFER' && cf.date === d1);
    assert.ok(depFlow && depFlow.signedAmount === 10000, 'Must expose DEPOSIT cash flow');
    assert.ok(wdrFlow && wdrFlow.signedAmount === -500, 'Must expose WITHDRAWAL cash flow');
    assert.ok(trfFlow && trfFlow.signedAmount === 250, 'Must expose TRANSFER cash flow');

    const pointD5 = perfUsd.series.find(s => s.date === d5);
    assert.ok(pointD5 && Array.isArray(pointD5.cashFlows) && pointD5.cashFlows.some(x => x.id === wdrFlow.id), 'Matching series point must attach cashFlows');

    // 3b. Custom date window via startDate & endDate query parameters
    const customRes = await fetch(`${baseUrl}/api/history/performance?portfolioId=${pUsd}&startDate=${d5}&endDate=${d1}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(customRes.status, 200);
    const customPerf = await customRes.json();
    assert.equal(customPerf.isCustomRange, true);
    assert.equal(customPerf.startDate, d5);
    assert.equal(customPerf.endDate, d1);
    assert.equal(customPerf.series[0].date, d5);
    assert.equal(customPerf.series[customPerf.series.length - 1].date, d1);
    // Withdrawal on d5 and Transfer on d1 are inside [d5, d1], Deposit on d10 is outside
    assert.ok(customPerf.cashFlows.some(cf => cf.id === wdrFlow.id));
    assert.ok(customPerf.cashFlows.some(cf => cf.id === trfFlow.id));
    assert.ok(!customPerf.cashFlows.some(cf => cf.id === depFlow.id));

    // 4. Aggregated equity_only excludes CD_IFIS (50,000) AND preserves pClosed's realized +500 equity gain cleanly
    const perfAllEqRes = await fetch(`${baseUrl}/api/history/performance?portfolioId=all&scope=equity_only&range=ALL`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const perfAllEq = await perfAllEqRes.json();
    // Equity total on today: FXEQ (€5555.56) + WINEQ (€0); Equity netDeposits: €5000 - €500 = €4500; gain = +1055.56
    const lastEq = perfAllEq.series[perfAllEq.series.length - 1];
    assert.ok(lastEq.totalValue < 6000, `Aggregated equity_only must exclude 50,000 Conto Deposito, got ${lastEq.totalValue}`);
    assert.ok(Math.abs(lastEq.netDeposits - 4500) < 0.01, `Negative equityNetDeposits (-500) from closed winner must stay included, got ${lastEq.netDeposits}`);
    assert.ok(Math.abs(perfAllEq.periodGain - 1055.56) < 0.5, `Expected combined equity gain ~1055.56, got ${perfAllEq.periodGain}`);
  });

  test('Frontend cache-busting, Service Worker network-first scripts, sequential guard, NAV cash-flow tooltips, and mouse range selection', () => {
    const vm = require('vm');
    const sw = fs.readFileSync(path.join(__dirname, '../public/sw.js'), 'utf8');
    const htmlDesktop = fs.readFileSync(path.join(__dirname, '../private_views/dashboard.html'), 'utf8');
    const htmlMobile = fs.readFileSync(path.join(__dirname, '../private_views/dashboard_mobile.html'), 'utf8');
    const dashJs = fs.readFileSync(path.join(__dirname, '../public/dashboard.js'), 'utf8');
    const histHtml = fs.readFileSync(path.join(__dirname, '../private_views/history.html'), 'utf8');
    const histMobHtml = fs.readFileSync(path.join(__dirname, '../private_views/history_mobile.html'), 'utf8');
    const perfHtml = fs.readFileSync(path.join(__dirname, '../private_views/performance.html'), 'utf8');
    const perfMobHtml = fs.readFileSync(path.join(__dirname, '../private_views/performance_mobile.html'), 'utf8');
    const cumDdJs = fs.readFileSync(path.join(__dirname, '../public/cumulative_drawdown_chart.js'), 'utf8');
    const cashFlowsJs = fs.readFileSync(path.join(__dirname, '../public/chart_cashflows.js'), 'utf8');
    const rangeSelectorJs = fs.readFileSync(path.join(__dirname, '../public/chart_range_selector.js'), 'utf8');

    assert.ok(sw.includes("const CACHE_NAME = 'foliotrack-pwa-v5'"), 'SW cache version must be bumped');
    assert.ok(sw.includes('isAppScriptOrStyle'), 'SW must serve app JS/CSS network-first');
    assert.ok(!sw.includes("throw new Error('Offline asset unavailable')"), 'SW must return graceful Response instead of throwing unhandled rejections');
    assert.ok(htmlDesktop.includes('/dashboard.js?v=20261221_03') && htmlDesktop.includes('/chart_range_selector.js?v=20261205_02'));
    assert.ok(htmlMobile.includes('/dashboard.js?v=20261221_03') && htmlMobile.includes('/chart_range_selector.js?v=20261205_02'));
    assert.ok(dashJs.includes('perfChartRequestSeq'), 'renderPerformanceChart must guard against out-of-order responses');
    assert.ok(dashJs.includes('_isCashFlowOverlay') && dashJs.includes('perfCashFlowMarkers'), 'Dashboard NAV chart must render cash-flow overlay and markers');
    assert.ok(dashJs.includes('FolioTrackChartBrush') && dashJs.includes('btn-reset-perf-range'), 'Dashboard performance chart must support mouse range selection & reset');
    assert.ok(perfHtml.includes('/chart_cashflows.js') && perfHtml.includes('/chart_range_selector.js?v=20261205_02') && perfHtml.includes('/cumulative_drawdown_chart.js') && perfHtml.includes('/dashboard.js?v=20261221_03'), 'Performance desktop view must include cash-flow overlay, range selector, and cumulative drawdown script');
    assert.ok(perfMobHtml.includes('/chart_cashflows.js') && perfMobHtml.includes('/chart_range_selector.js?v=20261205_02') && perfMobHtml.includes('/cumulative_drawdown_chart.js') && perfMobHtml.includes('/dashboard.js?v=20261221_03'), 'Performance mobile view must include cash-flow overlay, range selector, and cumulative drawdown script');
    assert.ok(cumDdJs.includes('FolioTrackCashFlows.buildOverlay') && cumDdJs.includes('FolioTrackChartBrush.attach'), 'Cumulative drawdown chart controller must integrate cash-flow overlay and range brush');
    assert.ok(!histHtml.includes('id="performanceChart"') && !histMobHtml.includes('id="mPerformanceChart"'), 'History views must no longer embed cumulative drawdown charts');

    const ctx = vm.createContext({ Intl });
    vm.runInContext(cashFlowsJs, ctx);
    const sampleSeries = [
      { date: '2026-01-01', totalValue: 10000 },
      { date: '2026-01-02', totalValue: 10100 },
      { date: '2026-01-03', totalValue: 8100 }
    ];
    const sampleFlows = [
      { date: '2026-01-01', type: 'DEPOSIT', amount: 10000, signedAmount: 10000, portfolioName: 'Directa', notes: 'Versamento' },
      { date: '2026-01-03', type: 'WITHDRAWAL', amount: 2000, signedAmount: -2000, portfolioName: 'Directa', notes: 'Prelievo' }
    ];
    const overlay = ctx.FolioTrackCashFlows.buildOverlay(sampleSeries, sampleFlows);
    assert.equal(overlay.hasMarkers, true);
    assert.deepEqual(Array.from(overlay.dataset.data), [10000, null, 8100]);
    const lines = overlay.formatTooltipLines(2, true);
    assert.ok(Array.isArray(lines) && lines[0].includes('Prelievo') && lines[0].includes('Directa'));

    // Simulate mouse, touch, and pinch/ctrl+wheel zoom on FolioTrackChartBrush
    const canvasListeners = {};
    const winListeners = {};
    const mockCanvas = {
      isConnected: true,
      style: {},
      attrs: {},
      getAttribute(k) { return this.attrs[k] || null; },
      setAttribute(k, v) { this.attrs[k] = v; },
      getBoundingClientRect() { return { left: 0, top: 0, width: 400, height: 200 }; },
      addEventListener(ev, fn) { canvasListeners[ev] = fn; }
    };
    const brushCtx = vm.createContext({
      window: undefined,
      Math,
      Date,
      setTimeout,
      clearTimeout,
      addEventListener(ev, fn) { winListeners[ev] = fn; }
    });
    brushCtx.window = brushCtx;
    vm.runInContext(rangeSelectorJs, brushCtx);

    const mockSeries = [
      { date: '2026-01-01' },
      { date: '2026-02-01' },
      { date: '2026-03-01' },
      { date: '2026-04-01' },
      { date: '2026-05-01' }
    ];
    const mockChart = {
      chartArea: { left: 0, right: 400, top: 10, bottom: 180 },
      scales: { x: { getValueForPixel: (px) => (px / 400) * 4 } },
      draw() {}
    };
    let selected = null;
    let resetCalled = false;
    let stoppedProp = false;
    brushCtx.FolioTrackChartBrush.attach(mockCanvas, {
      getChart: () => mockChart,
      getSeries: () => mockSeries,
      onSelectRange: (s, e) => { selected = [s, e]; },
      onResetRange: () => { resetCalled = true; }
    });

    canvasListeners.mousedown({ button: 0, clientX: 100, clientY: 50, preventDefault() {}, stopPropagation() { stoppedProp = true; } });
    winListeners.mousemove({ clientX: 300, clientY: 50 });
    winListeners.mouseup({});
    assert.equal(stoppedProp, true, 'mousedown inside chartArea should stopPropagation so GridStack never intercepts');
    assert.deepEqual(selected, ['2026-02-01', '2026-04-01']);

    // Horizontal touch drag zoom
    selected = null;
    canvasListeners.touchstart({ touches: [{ clientX: 5, clientY: 80 }] });
    canvasListeners.touchmove({ touches: [{ clientX: 295, clientY: 82 }], preventDefault() {}, stopPropagation() {} });
    canvasListeners.touchend({});
    assert.deepEqual(selected, ['2026-01-01', '2026-04-01'], 'Touch horizontal swipe should zoom into selected period');

    // Ctrl/Meta + wheel pinch zoom in & zoom out
    selected = null;
    canvasListeners.wheel({ ctrlKey: true, deltaY: -100, clientX: 200, clientY: 80, preventDefault() {}, stopPropagation() {} });
    assert.ok(Array.isArray(selected) && selected[0] <= '2026-02-01' && selected[1] >= '2026-04-01', 'Pinch/Ctrl+wheel zoom-in should narrow period around cursor');

    canvasListeners.dblclick();
    assert.equal(resetCalled, true);
  });
});
