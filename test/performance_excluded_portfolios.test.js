const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');
const vm = require('vm');

const TEST_DB = path.join(__dirname, 'test_perf_excluded_portfolios.db');
process.env.NODE_ENV = 'test';
process.env.DB_PATH = TEST_DB;
process.env.ADMIN_USERNAME = 'admin';
process.env.JWT_SECRET = 'test-secret-jwt-perf-excluded-portfolios-32chars';
process.env.ADMIN_PASSWORD = 'adminExcludedPerf123!';

const { initDb, closeDb, getDb } = require('../src/db');
const app = require('../src/app');

let server;
let baseUrl;
let authCookie;

function shiftDateDays(baseDateStr, deltaDays) {
  const d = new Date(`${baseDateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

describe('Performance Excluded Portfolios Highlighting & Metric/Chart Isolation', () => {
  let includedPortfolioId;
  let excludedPortfolioId;

  before(async () => {
    if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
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
      body: JSON.stringify({ username: 'admin', password: 'adminExcludedPerf123!' })
    });
    assert.equal(loginRes.status, 200);
    authCookie = loginRes.headers.get('set-cookie').split(';')[0];

    // Create included portfolio (include_in_totals = 1)
    const incRes = await fetch(`${baseUrl}/api/portfolios`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: authCookie },
      body: JSON.stringify({
        name: 'Core Equity EUR',
        type: 'Investimento',
        currency: 'EUR',
        include_in_totals: 1
      })
    });
    const incData = await incRes.json();
    assert.equal(incRes.status, 201);
    includedPortfolioId = incData.portfolio.id;

    // Create excluded portfolio (include_in_totals = 0)
    const excRes = await fetch(`${baseUrl}/api/portfolios`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: authCookie },
      body: JSON.stringify({
        name: 'Watchlist Escluso',
        type: 'Trading',
        currency: 'USD',
        include_in_totals: 0
      })
    });
    const excData = await excRes.json();
    assert.equal(excRes.status, 201);
    excludedPortfolioId = excData.portfolio.id;

    // Seed synthetic transactions (DEPOSIT flows) and portfolio_history rows directly
    const db = getDb();
    const today = new Date().toISOString().slice(0, 10);
    const d0 = shiftDateDays(today, -30);
    const d1 = shiftDateDays(today, -20);
    const d2 = shiftDateDays(today, -10);
    const d3 = today;

    // Transactions: Included gets +10,000 DEPOSIT on d0 and +1,000 INTEREST on d2 (so live cash today = 11,000, netDeposits = 10,000);
    // Excluded gets +50,000 DEPOSIT on d1
    const txStmt = db.prepare(`
      INSERT INTO transactions (portfolioId, assetTicker, type, date, quantity, price, commission, amount, notes)
      VALUES (?, NULL, ?, ?, 0, 1, 0, ?, ?)
    `);
    txStmt.run(includedPortfolioId, 'DEPOSIT', d0, 10000, 'Deposito Core Included');
    txStmt.run(includedPortfolioId, 'INTEREST', d2, 1000, 'Interessi Core Included');
    txStmt.run(excludedPortfolioId, 'DEPOSIT', d1, 50000, 'Deposito Escluso Huge');
    txStmt.run(excludedPortfolioId, 'FEE', d2, 20000, 'Loss/Fee Escluso Huge');

    // History for Included: steady +10% (no drawdown) -> 10000 -> 10500 -> 10800 -> 11000
    // History for Excluded: huge 50000 peak then -40% crash -> 50000 -> 50000 -> 30000 -> 30000
    const histStmt = db.prepare(`
      INSERT INTO portfolio_history (portfolioId, date, totalValue, cashValue, assetValue, netDeposits, equityValue, equityNetDeposits, user_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
      ON CONFLICT(portfolioId, date) DO UPDATE SET
        totalValue = excluded.totalValue,
        cashValue = excluded.cashValue,
        assetValue = excluded.assetValue,
        netDeposits = excluded.netDeposits,
        equityValue = excluded.equityValue,
        equityNetDeposits = excluded.equityNetDeposits
    `);

    histStmt.run(includedPortfolioId, d0, 10000, 10000, 0, 10000, 0, 0);
    histStmt.run(includedPortfolioId, d1, 10500, 10500, 0, 10000, 0, 0);
    histStmt.run(includedPortfolioId, d2, 10800, 10800, 0, 10000, 0, 0);
    histStmt.run(includedPortfolioId, d3, 11000, 11000, 0, 10000, 0, 0);

    histStmt.run(excludedPortfolioId, d0, 50000, 50000, 0, 50000, 0, 0);
    histStmt.run(excludedPortfolioId, d1, 50000, 50000, 0, 50000, 0, 0);
    histStmt.run(excludedPortfolioId, d2, 30000, 30000, 0, 50000, 0, 0);
    histStmt.run(excludedPortfolioId, d3, 30000, 30000, 0, 50000, 0, 0);
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    closeDb();
    for (const file of [TEST_DB, `${TEST_DB}-wal`, `${TEST_DB}-shm`]) {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    }
  });

  test('Performance desktop & mobile views expose excluded badge alongside portfolio select', async () => {
    const [deskRes, mobRes] = await Promise.all([
      fetch(`${baseUrl}/performance`, { headers: { Cookie: authCookie } }),
      fetch(`${baseUrl}/performance?view=mobile`, { headers: { Cookie: authCookie } })
    ]);
    assert.equal(deskRes.status, 200);
    assert.equal(mobRes.status, 200);

    const deskHtml = await deskRes.text();
    const mobHtml = await mobRes.text();
    assert.ok(deskHtml.includes('id="dashboardPortfolioSelect"') && deskHtml.includes('id="perf-excluded-badge"'));
    assert.ok(mobHtml.includes('id="mDashboardPortfolioSelect"') && mobHtml.includes('id="mPerfExcludedBadge"'));
  });

  test('GET /api/history/performance aggregate excludes include_in_totals=0 portfolios from series, drawdown, returns & cashFlows', async () => {
    const [aggRes, incRes, excRes] = await Promise.all([
      fetch(`${baseUrl}/api/history/performance?portfolioId=all&range=3M`, { headers: { Cookie: authCookie } }),
      fetch(`${baseUrl}/api/history/performance?portfolioId=${includedPortfolioId}&range=3M`, { headers: { Cookie: authCookie } }),
      fetch(`${baseUrl}/api/history/performance?portfolioId=${excludedPortfolioId}&range=3M`, { headers: { Cookie: authCookie } })
    ]);

    assert.equal(aggRes.status, 200);
    assert.equal(incRes.status, 200);
    assert.equal(excRes.status, 200);

    const aggData = await aggRes.json();
    const incData = await incRes.json();
    const excData = await excRes.json();

    assert.equal(aggData.success, true);
    assert.equal(aggData.series.length, incData.series.length);

    // Aggregate series must match Included portfolio and NOT add Excluded portfolio's 30k-50k values
    const lastAgg = aggData.series[aggData.series.length - 1];
    const lastInc = incData.series[incData.series.length - 1];
    assert.equal(lastAgg.totalValue, lastInc.totalValue);
    assert.equal(lastAgg.netDeposits, lastInc.netDeposits);
    assert.equal(Math.round(aggData.maxDrawdown * 100) / 100, Math.round(incData.maxDrawdown * 100) / 100);
    assert.ok(aggData.maxDrawdown < 5, `Aggregate maxDrawdown (${aggData.maxDrawdown}%) must not include excluded -40% crash (${excData.maxDrawdown}%)`);
    assert.ok(excData.maxDrawdown >= 35, 'Individual excluded portfolio request must still compute its own drawdown');

    // Cash flow markers for aggregate must not contain excluded portfolio's transactions
    assert.ok(Array.isArray(aggData.cashFlows));
    assert.ok(aggData.cashFlows.every(cf => cf.portfolioId !== excludedPortfolioId), 'Aggregate cashFlows must omit excluded portfolio transactions');
    assert.ok(aggData.cashFlows.some(cf => cf.portfolioId === includedPortfolioId), 'Aggregate cashFlows must include included portfolio transactions');
  });

  test('GET /api/history/metrics aggregate excludes include_in_totals=0 portfolios from KPIs (TWR, MWRR, Vol, Sharpe, MaxDD)', async () => {
    const [aggRes, incRes, excRes] = await Promise.all([
      fetch(`${baseUrl}/api/history/metrics?portfolioId=all`, { headers: { Cookie: authCookie } }),
      fetch(`${baseUrl}/api/history/metrics?portfolioId=${includedPortfolioId}`, { headers: { Cookie: authCookie } }),
      fetch(`${baseUrl}/api/history/metrics?portfolioId=${excludedPortfolioId}`, { headers: { Cookie: authCookie } })
    ]);

    assert.equal(aggRes.status, 200);
    const aggData = await aggRes.json();
    const incData = await incRes.json();
    const excData = await excRes.json();

    assert.equal(aggData.success, true);
    assert.equal(aggData.metrics.totalValue, incData.metrics.totalValue);
    assert.equal(aggData.metrics.investedCapital, incData.metrics.investedCapital);
    assert.equal(aggData.metrics.maxDrawdown, incData.metrics.maxDrawdown);
    assert.equal(aggData.metrics.twr['1Y'], incData.metrics.twr['1Y']);
    assert.equal(aggData.metrics.xirr, incData.metrics.xirr);
    assert.equal(aggData.metrics.sharpeRatio, incData.metrics.sharpeRatio);
    assert.equal(aggData.metrics.annualizedVolatility, incData.metrics.annualizedVolatility);
    assert.ok(aggData.metrics.twr['1Y'] > 0 && excData.metrics.twr['1Y'] < 0, 'Aggregate TWR must stay positive and isolated from negative excluded portfolio');
  });

  test('Frontend dashboard.js highlights excluded portfolios in selector and filters excluded portfolios from aggregate view data', () => {
    const code = fs.readFileSync(path.join(__dirname, '../public/dashboard.js'), 'utf8');

    const fnStart = code.indexOf('function isPortfolioIncludedInTotals');
    const fnEnd = code.indexOf('/**\n   * Builds highlighted', fnStart);
    assert.ok(fnStart >= 0, 'isPortfolioIncludedInTotals must exist');

    // Extract helpers directly so we can test buildPortfolioSelectOptionsHtml, updatePortfolioSelectionExclusionUI, and getViewData
    const getAggHoldingsStart = code.indexOf('function getAggregatedHoldings');
    const buildSelectStart = code.indexOf('function buildPortfolioSelectOptionsHtml');
    const loadAlertsStart = code.indexOf('async function loadDashboardAlerts');
    const getViewEnd = code.indexOf('function getAssetCategoryInfo');

    assert.ok(getAggHoldingsStart > fnStart && getViewEnd > getAggHoldingsStart);
    assert.ok(loadAlertsStart > buildSelectStart);

    const makeEl = (id) => {
      const classes = new Set();
      return {
        id,
        innerHTML: '',
        value: 'all',
        textContent: '',
        title: '',
        classList: {
          add: (...c) => c.forEach(x => classes.add(x)),
          remove: (...c) => c.forEach(x => classes.delete(x)),
          toggle: (c, force) => (force ? classes.add(c) : classes.delete(c)),
          contains: (c) => classes.has(c)
        },
        setAttribute: () => {},
        removeAttribute: (k) => { if (k === 'title') this.title = ''; }
      };
    };

    const domMap = {
      dashboardPortfolioSelect: makeEl('dashboardPortfolioSelect'),
      mDashboardPortfolioSelect: makeEl('mDashboardPortfolioSelect'),
      'perf-excluded-badge': makeEl('perf-excluded-badge'),
      mPerfExcludedBadge: makeEl('mPerfExcludedBadge')
    };

    const sandbox = {
      Map,
      Set,
      Array,
      Object,
      Number,
      Boolean,
      String,
      Math,
      currentPerformanceMetrics: { twr: { ALL: 10 }, maxDrawdown: 0 },
      selectedPortfolioId: 'all',
      rawPortfolioData: null,
      localStorage: { getItem: () => null, setItem: () => {} },
      fetchPerformanceMetrics: async () => {},
      updateWidgetContents: () => {},
      window: {},
      document: {
        getElementById: (id) => domMap[id] || null
      }
    };

    const snippet = [
      code.slice(fnStart, getViewEnd),
      code.slice(buildSelectStart, loadAlertsStart),
      'globalThis.__exports = { isPortfolioIncludedInTotals, buildPortfolioSelectOptionsHtml, updatePortfolioSelectionExclusionUI, syncPortfolioDropdowns, getViewData };'
    ].join('\n');

    vm.runInNewContext(snippet, sandbox);
    const {
      isPortfolioIncludedInTotals,
      buildPortfolioSelectOptionsHtml,
      updatePortfolioSelectionExclusionUI,
      getViewData
    } = sandbox.__exports;

    const portfolios = [
      {
        id: 1,
        name: 'Core EUR',
        currency: 'EUR',
        include_in_totals: 1,
        totalValue: 10000,
        metrics: {
          totalValue: 10000,
          netValue: 9800,
          estimatedTax: 200,
          dayPnl: 50,
          holdings: [{ ticker: 'VWCE.DE', quantity: 10, pmc: 90, marketValue: 1000, unrealizedPnl: 100, dayPnlEur: 50 }]
        },
        closedPositions: [{ ticker: 'AAPL', realizedGain: 100 }]
      },
      {
        id: 2,
        name: 'Escluso USD',
        currency: 'USD',
        include_in_totals: 0,
        totalValue: 50000,
        metrics: {
          totalValue: 50000,
          netValue: 48000,
          estimatedTax: 2000,
          dayPnl: -900,
          holdings: [{ ticker: 'TSLA', quantity: 100, pmc: 400, marketValue: 40000, unrealizedPnl: -10000, dayPnlEur: -900 }]
        },
        closedPositions: [{ ticker: 'NVDA', realizedGain: 5000 }]
      }
    ];

    assert.equal(isPortfolioIncludedInTotals(portfolios[0]), true);
    assert.equal(isPortfolioIncludedInTotals(portfolios[1]), false);
    assert.equal(isPortfolioIncludedInTotals({ id: 3, include_in_totals: null }), true);

    const optionsHtml = buildPortfolioSelectOptionsHtml(portfolios, false);
    assert.ok(optionsHtml.includes('escl. 1'), 'Aggregate option must advertise excluded count');
    assert.ok(optionsHtml.includes('<optgroup label="✅ Inclusi nei Totali (1)">'));
    assert.ok(optionsHtml.includes('<optgroup label="🚫 Esclusi dai Totali (1)">'));
    assert.ok(optionsHtml.includes('data-excluded="true"') && optionsHtml.includes('🚫 Escluso USD (USD) — Escluso dai totali'));

    // UI update when viewing aggregate
    updatePortfolioSelectionExclusionUI(portfolios, 'all');
    assert.equal(domMap['perf-excluded-badge'].classList.contains('hidden'), false);
    assert.ok(domMap['perf-excluded-badge'].textContent.includes('1 portafoglio escluso'));
    assert.equal(domMap.dashboardPortfolioSelect.classList.contains('border-amber-400'), false);

    // UI update when selecting excluded portfolio directly
    updatePortfolioSelectionExclusionUI(portfolios, '2');
    assert.equal(domMap.dashboardPortfolioSelect.classList.contains('border-amber-400'), true);
    assert.equal(domMap['perf-excluded-badge'].textContent, '🚫 Escluso dai totali');

    // Aggregate getViewData without server pre-computed totals fallback must sum ONLY included portfolios
    const viewAgg = getViewData({ success: true, portfolios, totals: {} }, 'all');
    assert.equal(viewAgg.isAggregate, true);
    assert.equal(viewAgg.portfolios.length, 1);
    assert.equal(viewAgg.portfolios[0].id, 1);
    assert.equal(viewAgg.excludedPortfoliosCount, 1);
    assert.equal(viewAgg.totals.totalValue, 10000);
    assert.equal(viewAgg.totals.netValue, 9800);
    assert.equal(viewAgg.totals.totalEstimatedTax, 200);
    assert.equal(viewAgg.activeHoldings.length, 1);
    assert.equal(viewAgg.activeHoldings[0].ticker, 'VWCE.DE');
    assert.equal(viewAgg.closedPositions.length, 1);
    assert.equal(viewAgg.closedPositions[0].ticker, 'AAPL');
  });
});
