const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('http');
const path = require('path');
const fs = require('fs');

const TEST_DB = path.join(__dirname, 'test_perf_benchmark_scope.db');
process.env.DB_PATH = TEST_DB;
process.env.JWT_SECRET = 'test_jwt_secret_perf_benchmark_scope_998877';
process.env.NODE_ENV = 'test';

const { initDb, getDb, closeDb } = require('../src/db');
const app = require('../src/app');
const { reconstructPortfolioHistoryFromQuotes, addDaysToDateStr } = require('../src/services/marketService');

describe('Performance Chart Benchmark Index Comparison & Asset Scope Filtering', () => {
  let server;
  let baseUrl;
  let authToken;
  let investmentPortfolioId;
  let liquidityPortfolioId;

  before(async () => {
    if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
    initDb(TEST_DB);

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    const port = server.address().port;
    baseUrl = `http://127.0.0.1:${port}`;

    // Admin login
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin123' })
    });
    const loginData = await loginRes.json();
    authToken = loginData.token;

    // 1. Create an Investment portfolio (Investimento)
    const p1Res = await fetch(`${baseUrl}/api/portfolios`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        name: 'Azionario & Bond Portfolio',
        type: 'Investimento',
        currency: 'EUR',
        initialCash: 10000.0,
        include_in_totals: 1
      })
    });
    const p1Data = await p1Res.json();
    investmentPortfolioId = p1Data.portfolio.id;

    // 2. Create a Liquidity portfolio (Liquidità)
    const p2Res = await fetch(`${baseUrl}/api/portfolios`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        name: 'Conto Deposito & Emergenza',
        type: 'Liquidità',
        currency: 'EUR',
        initialCash: 50000.0,
        include_in_totals: 1
      })
    });
    const p2Data = await p2Res.json();
    liquidityPortfolioId = p2Data.portfolio.id;

    // Seed assets: 1 Equity (AAPL), 1 Bond (BTP-2030), 1 Benchmark (^GSPC)
    const db = getDb();
    db.prepare(`
      INSERT OR REPLACE INTO assets (ticker, name, type, sector, currentPrice, currency)
      VALUES 
        ('AAPL', 'Apple Inc', 'EQUITY', 'Information Technology', 200.0, 'EUR'),
        ('BTP-2030', 'BTP 2030 3.5%', 'BOND', 'Government', 100.0, 'EUR'),
        ('^GSPC', 'S&P 500', 'EQUITY', 'Broad Market', 5800.0, 'USD')
    `).run();

    // Seed historical quotes for the past 10 days
    const today = new Date().toISOString().split('T')[0];
    const insertQuote = db.prepare(`
      INSERT OR REPLACE INTO asset_quotes (ticker, date, close, volume, source)
      VALUES (?, ?, ?, 1000, 'TEST')
    `);

    for (let i = 10; i >= 0; i--) {
      const d = addDaysToDateStr(today, -i);
      // AAPL increases from 180 to 200 (+11.11%)
      insertQuote.run('AAPL', d, 180 + (200 - 180) * ((10 - i) / 10));
      // BTP stays around 100
      insertQuote.run('BTP-2030', d, 100.0);
      // S&P 500 increases from 5500 to 5800 (+5.45%)
      insertQuote.run('^GSPC', d, 5500 + (5800 - 5500) * ((10 - i) / 10));
    }

    // Buy AAPL and BTP in Investment portfolio 8 days ago
    const buyDate = addDaysToDateStr(today, -8);
    await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        portfolioId: investmentPortfolioId,
        type: 'BUY',
        assetTicker: 'AAPL',
        date: `${buyDate} 10:00:00`,
        quantity: 20,
        price: 180.0,
        commission: 5.0
      })
    });

    await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        portfolioId: investmentPortfolioId,
        type: 'BUY',
        assetTicker: 'BTP-2030',
        date: `${buyDate} 10:05:00`,
        quantity: 30,
        price: 100.0,
        commission: 5.0
      })
    });

    // Reconstruct history
    reconstructPortfolioHistoryFromQuotes(investmentPortfolioId, 30);
    reconstructPortfolioHistoryFromQuotes(liquidityPortfolioId, 30);
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    closeDb();
    if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
  });

  test('GET /api/history/performance returns benchmark comparison series and period metrics', async () => {
    const res = await fetch(`${baseUrl}/api/history/performance?range=1M&benchmark=^GSPC&portfolioId=${investmentPortfolioId}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true);
    assert.ok(data.benchmark, 'Response must include benchmark data');
    assert.equal(data.benchmark.symbol, '^GSPC');
    assert.equal(data.benchmark.name, 'S&P 500');
    assert.ok(Array.isArray(data.benchmark.series), 'Benchmark series must be an array');
    assert.equal(data.benchmark.series.length, data.series.length, 'Benchmark series must align 1:1 with portfolio dates');
    assert.ok(typeof data.benchmark.periodReturnPercent === 'number', 'Benchmark must include periodReturnPercent');
  });

  test('GET /api/history/performance with scope=equity_only isolates Azioni & ETF Azionari', async () => {
    const res = await fetch(`${baseUrl}/api/history/performance?range=1M&scope=equity_only&portfolioId=${investmentPortfolioId}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true);
    assert.equal(data.scope, 'equity_only');
    assert.ok(data.series.length > 0);
    
    // In equity_only, cashValue is 0 and totalValue equals equity asset value
    const lastPoint = data.series[data.series.length - 1];
    assert.equal(lastPoint.cashValue, 0);
    // 20 shares of AAPL at 200.0 = 4000.0
    assert.ok(lastPoint.totalValue >= 3600.0 && lastPoint.totalValue <= 4100.0);
    // Period return of equity is strictly positive
    assert.ok(data.periodReturnPercent > 0);
  });

  test('GET /api/history/performance with scope=all_no_liquidity excludes portfolios of type "Liquidità"', async () => {
    // When querying all portfolios without scope or with scope=all, liquidity portfolio (50000 cash) is included
    const allRes = await fetch(`${baseUrl}/api/history/performance?range=1M&portfolioId=all`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const allData = await allRes.json();
    const allLastVal = allData.series[allData.series.length - 1].totalValue;

    // When querying with scope=all_no_liquidity, liquidity portfolio (50000 cash) must be excluded
    const noLiqRes = await fetch(`${baseUrl}/api/history/performance?range=1M&scope=all_no_liquidity&portfolioId=all`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(noLiqRes.status, 200);
    const noLiqData = await noLiqRes.json();
    assert.equal(noLiqData.success, true);
    const noLiqLastVal = noLiqData.series[noLiqData.series.length - 1].totalValue;

    assert.ok(allLastVal >= 55000.0, 'Total with liquidity portfolio should be > 55,000 €');
    assert.ok(noLiqLastVal < 15000.0, 'Total without liquidity portfolio should exclude the 50,000 € account');
  });

  test('Frontend dashboard.js contains benchmark and scope selectors', () => {
    const js = fs.readFileSync(path.join(__dirname, '../public/dashboard.js'), 'utf8');
    assert.ok(js.includes('id="perf-benchmark-select"'), 'Must define perf-benchmark-select element');
    assert.ok(js.includes('id="perf-scope-select"'), 'Must define perf-scope-select element');
    assert.ok(js.includes('activePerfBenchmark'), 'Must track activePerfBenchmark state');
    assert.ok(js.includes('activePerfScope'), 'Must track activePerfScope state');
    assert.ok(js.includes("b.symbol === '^GSPC'") || js.includes('^GSPC'), 'Must support S&P 500 benchmark');
    assert.ok(js.includes('FTSEMIB.MI'), 'Must support FTSE MIB benchmark');
    assert.ok(js.includes('equity_only'), 'Must support equity_only scope');
    assert.ok(js.includes('all_no_liquidity'), 'Must support all_no_liquidity scope');
  });

  test('GET /api/history/performance returns portfolio annualized volatility and rolling volatility per date', async () => {
    const res = await fetch(`${baseUrl}/api/history/performance?range=1M&portfolioId=${investmentPortfolioId}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true);
    assert.ok(typeof data.portfolioVolatility === 'number', 'Response must include portfolioVolatility');
    assert.ok(data.series.length > 0);
    assert.ok(typeof data.series[0].rollingVolatility === 'number', 'Every point must include rollingVolatility');
  });

  test('GET /api/history/performance with benchmark returns comparative volatility, Beta and Correlation', async () => {
    const res = await fetch(`${baseUrl}/api/history/performance?range=1M&benchmark=^GSPC&portfolioId=${investmentPortfolioId}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true);
    assert.ok(data.benchmark, 'Benchmark must be present');
    assert.ok(typeof data.benchmark.annualizedVolatility === 'number', 'Benchmark must include annualizedVolatility');
    assert.ok(data.benchmark.volatilityComparison, 'Benchmark must include volatilityComparison');
    
    const vc = data.benchmark.volatilityComparison;
    assert.ok(typeof vc.portfolioVolatility === 'number', 'volatilityComparison must have portfolioVolatility');
    assert.ok(typeof vc.benchmarkVolatility === 'number', 'volatilityComparison must have benchmarkVolatility');
    assert.ok(typeof vc.diff === 'number', 'volatilityComparison must have diff');
    assert.ok(typeof vc.ratio === 'number', 'volatilityComparison must have ratio');
    assert.ok(typeof vc.beta === 'number', 'volatilityComparison must have beta');
    assert.ok(typeof vc.correlation === 'number', 'volatilityComparison must have correlation');
    assert.ok(typeof vc.isLessVolatile === 'boolean', 'volatilityComparison must have isLessVolatile');
    assert.ok(typeof vc.summary === 'string' && vc.summary.length > 0, 'volatilityComparison must have summary');
  });

  test('Frontend dashboard.js defines indicator tooltips and volatility chart modes', () => {
    const js = fs.readFileSync(path.join(__dirname, '../public/dashboard.js'), 'utf8');
    assert.ok(js.includes('function renderTooltip'), 'Must define renderTooltip helper');
    assert.ok(js.includes('ft-tooltip-wrapper'), 'Must use ft-tooltip-wrapper class');
    assert.ok(js.includes('ft-tooltip-popup'), 'Must use ft-tooltip-popup class');
    assert.ok(js.includes('data-perf-metric="VOLATILITY"'), 'Must have VOLATILITY metric toggle button');
    assert.ok(js.includes('id="perf-volatility-box"'), 'Must have perf-volatility-box element');
    assert.ok(js.includes('id="perf-display-vol"'), 'Must have perf-display-vol element');

    // Verify theme.js mounts floating tooltip portal on document.body and flips placement cleanly when near top edge
    const vm = require('vm');
    const themeCode = fs.readFileSync(path.join(__dirname, '../public/theme.js'), 'utf8');
    const cssCode = fs.readFileSync(path.join(__dirname, '../public/input.css'), 'utf8');
    assert.ok(cssCode.includes('.ft-tooltip-portal.visible'), 'input.css must style floating portal visibility');
    assert.ok(cssCode.includes('html.ft-tooltip-portal-ready .ft-tooltip-wrapper .ft-tooltip-popup'), 'input.css must hide clipped inline popup once portal is ready');

    const rootClasses = new Set();
    const docListeners = {};
    let appendedPortal = null;
    const portalClasses = new Set();
    const portalAttrs = {};
    const portalStyle = { setProperty(k, v) { this[k] = v; } };

    const portalMock = {
      id: '',
      className: '',
      innerHTML: '',
      style: portalStyle,
      classList: {
        add: (c) => portalClasses.add(c),
        remove: (c) => portalClasses.delete(c),
        contains: (c) => portalClasses.has(c)
      },
      setAttribute: (k, v) => { portalAttrs[k] = v; },
      addEventListener: () => {},
      getBoundingClientRect: () => ({ width: 260, height: 80 })
    };

    const btnMockTopEdge = {
      dataset: {},
      hasAttribute: () => false,
      getAttribute: (k) => (k === 'data-tooltip-title' ? 'TWRR' : (k === 'data-tooltip-text' ? 'Rendimento puro.' : '')),
      getBoundingClientRect: () => ({ top: 20, bottom: 34, left: 300, width: 14, height: 14 }),
      closest: (sel) => (sel === '.ft-tooltip-wrapper' ? wrapperMock : null)
    };
    const wrapperClasses = new Set();
    const wrapperMock = {
      classList: {
        add: (c) => wrapperClasses.add(c),
        remove: (c) => wrapperClasses.delete(c),
        toggle: (c, force) => (force ? wrapperClasses.add(c) : wrapperClasses.delete(c)),
        contains: (c) => wrapperClasses.has(c)
      },
      querySelector: () => ({ innerHTML: '<strong>TWRR</strong><span>Descrizione TWRR</span>' })
    };

    const evalEnv = vm.createContext({
      window: {
        innerWidth: 1024,
        innerHeight: 768,
        addEventListener: () => {},
        matchMedia: null
      },
      document: {
        readyState: 'complete',
        documentElement: {
          clientWidth: 1024,
          clientHeight: 768,
          classList: {
            add: (c) => rootClasses.add(c),
            remove: (c) => rootClasses.delete(c),
            contains: (c) => rootClasses.has(c)
          },
          style: { setProperty: () => {} }
        },
        body: {
          appendChild: (el) => { appendedPortal = el; }
        },
        createElement: () => portalMock,
        getElementById: (id) => (id === 'ft-tooltip-portal' && appendedPortal ? appendedPortal : null),
        querySelectorAll: () => [],
        addEventListener: (ev, fn) => { docListeners[ev] = fn; },
        dispatchEvent: () => {}
      },
      localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      CustomEvent: function (ev, o) { this.ev = ev; this.detail = o?.detail; },
      console,
      setTimeout,
      clearTimeout
    });
    evalEnv.window = evalEnv.window;

    vm.runInContext(themeCode, evalEnv);
    assert.ok(rootClasses.has('ft-tooltip-portal-ready'), 'Portal initialization must mark documentElement ready');
    assert.ok(appendedPortal, 'Portal element must append directly to document.body outside card overflow containers');

    evalEnv.window.FolioTrackTooltip.toggle(btnMockTopEdge);
    assert.ok(portalClasses.has('visible'), 'Toggling info button must make floating portal visible');
    assert.strictEqual(portalAttrs['data-placement'], 'bottom', 'When button is near top of viewport, portal must flip below so it is not clipped');
    assert.ok(portalMock.innerHTML.includes('TWRR'));
  });

  test('Portfolio with only Buoni Postali returns non-empty performance history and dashboard avoids equity_only lock without benchmark', async () => {
    const pBpRes = await fetch(`${baseUrl}/api/portfolios`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        name: 'Portafoglio Solo Buoni Postali',
        type: 'Investimento',
        currency: 'EUR',
        initialCash: 10000.0,
        include_in_totals: 1
      })
    });
    const pBpData = await pBpRes.json();
    assert.equal(pBpData.success, true);
    const bpPortfolioId = pBpData.portfolio.id;

    const today = new Date().toISOString().split('T')[0];
    const buyDate = addDaysToDateStr(today, -5);
    const txRes = await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        portfolioId: bpPortfolioId,
        type: 'BUY',
        assetTicker: 'BP_SOLO_TEST',
        date: buyDate,
        quantity: 1,
        price: 10000.0,
        amount: 10000.0
      })
    });
    assert.equal(txRes.status, 201);

    // Without scope=equity_only (default when no benchmark is selected), performance history must return valid points
    const perfRes = await fetch(`${baseUrl}/api/history/performance?range=1Y&portfolioId=${bpPortfolioId}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(perfRes.status, 200);
    const perfData = await perfRes.json();
    assert.equal(perfData.success, true);
    assert.ok(Array.isArray(perfData.series) && perfData.series.length > 0, 'Buoni Postali portfolio must return non-empty performance series');
    assert.ok(perfData.series[perfData.series.length - 1].totalValue >= 10000.0);

    // Verify dashboard.js only applies activePerfScope when activePerfBenchmark is set and falls back to scope=all
    const js = fs.readFileSync(path.join(__dirname, '../public/dashboard.js'), 'utf8');
    assert.ok(js.includes("fallbackParams.append('scope', 'all')"), 'dashboard.js must fall back to scope=all when filtered scope yields empty series');
  });

  test('GET /api/history/performance returns BUY/SELL tradeActivities and dashboard.js renders Rendimenti trade overlay & tooltips', async () => {
    const today = new Date().toISOString().split('T')[0];
    const sellDate = addDaysToDateStr(today, -3);
    const sellRes = await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        portfolioId: investmentPortfolioId,
        type: 'SELL',
        assetTicker: 'AAPL',
        date: `${sellDate} 14:30:00`,
        quantity: 5,
        price: 195.0,
        commission: 2.5
      })
    });
    assert.equal(sellRes.status, 201);

    // 1. Single portfolio returns both AAPL + BTP-2030 BUY and AAPL SELL in tradeActivities & attached series points
    const res = await fetch(`${baseUrl}/api/history/performance?range=1M&portfolioId=${investmentPortfolioId}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true);
    assert.ok(Array.isArray(data.tradeActivities), 'Response must include tradeActivities array');
    const aaplBuy = data.tradeActivities.find(t => t.type === 'BUY' && t.ticker === 'AAPL');
    const btpBuy = data.tradeActivities.find(t => t.type === 'BUY' && t.ticker === 'BTP-2030');
    const aaplSell = data.tradeActivities.find(t => t.type === 'SELL' && t.ticker === 'AAPL');
    assert.ok(aaplBuy && aaplBuy.quantity === 20, `Must expose AAPL BUY trade activity (start=${data.startDate}, end=${data.endDate}, trades=${JSON.stringify(data.tradeActivities)})`);
    assert.ok(btpBuy && btpBuy.quantity === 30, 'Must expose BTP-2030 BUY trade activity');
    assert.ok(aaplSell && aaplSell.quantity === 5 && aaplSell.date === sellDate, 'Must expose AAPL SELL trade activity');

    const sellPoint = data.series.find(s => s.date === sellDate);
    assert.ok(sellPoint && Array.isArray(sellPoint.tradeActivities) && sellPoint.tradeActivities.some(t => t.id === aaplSell.id),
      'Matching series date point must attach tradeActivities');

    // 2. scope=equity_only filters tradeActivities to EQUITY assets only (includes AAPL, excludes BTP-2030 bond)
    const eqRes = await fetch(`${baseUrl}/api/history/performance?range=1M&scope=equity_only&portfolioId=${investmentPortfolioId}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(eqRes.status, 200);
    const eqData = await eqRes.json();
    assert.ok(eqData.tradeActivities.some(t => t.ticker === 'AAPL'));
    assert.ok(!eqData.tradeActivities.some(t => t.ticker === 'BTP-2030'), 'equity_only scope must exclude bond trades');

    // 3. Frontend dashboard.js renders Rendimenti BUY/SELL overlay and tooltip details
    const js = fs.readFileSync(path.join(__dirname, '../public/dashboard.js'), 'utf8');
    assert.ok(js.includes('_isTradeOverlay: true'), 'dashboard.js must add _isTradeOverlay dataset on Rendimenti chart');
    assert.ok(js.includes("id: 'perfTradeMarkers'"), 'dashboard.js must define perfTradeMarkers plugin');
    assert.ok(js.includes('isMetricReturn') && js.includes('tradesByIdx'), 'dashboard.js must show BUY/SELL trades when viewing Rendimenti');
  });
});
