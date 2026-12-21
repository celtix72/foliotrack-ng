const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');

const TEST_DB = path.join(__dirname, 'test_watchlist_ai_analysis.db');
process.env.DB_PATH = TEST_DB;
process.env.JWT_SECRET = 'test-secret-watchlist-ai-stock-analysis-123';
process.env.ADMIN_USERNAME = 'admin';
process.env.ADMIN_PASSWORD = 'adminWatchlistAi123!';

const { initDb, closeDb, getDb } = require('../src/db');
const app = require('../src/app');
const {
  buildWatchlistStockContext,
  buildWatchlistStockAnalysisPrompt
} = require('../src/utils/watchlistAiPrompt');

describe('Watchlist Equity AI Analysis (Growth, Value, Ciclico, Difensivo)', () => {
  let server;
  let baseUrl;
  let authToken;

  before(async () => {
    for (const f of [TEST_DB, `${TEST_DB}-wal`, `${TEST_DB}-shm`]) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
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
      body: JSON.stringify({ username: 'admin', password: 'adminWatchlistAi123!' })
    });
    assert.equal(loginRes.status, 200);
    const loginData = await loginRes.json();
    authToken = loginData.token;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    closeDb();
    for (const f of [TEST_DB, `${TEST_DB}-wal`, `${TEST_DB}-shm`]) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
  });

  test('Style-specific prompts include all fundamentals, multi-year history, post-quarterly change, and today price evaluation', async () => {
    const db = getDb();

    // Seed 4 equity styles + non-equity ETF + multi-year quotes + cached fundamentals
    const seedAssets = [
      { ticker: 'MSFT', name: 'Microsoft Corporation', type: 'EQUITY', currency: 'USD', price: 430.0, sector: 'Information Technology', industry: 'Software - Infrastructure', pe: 34.0, div: 0.75, beta: 1.05, cat: 'GROWTH' },
      { ticker: 'MU', name: 'Micron Technology, Inc.', type: 'EQUITY', currency: 'USD', price: 110.0, sector: 'Information Technology', industry: 'Semiconductors', pe: 9.5, div: 0.4, beta: 2.3, cat: 'CICLICO' },
      { ticker: 'ISP.MI', name: 'Intesa Sanpaolo', type: 'EQUITY', currency: 'EUR', price: 4.10, sector: 'Financials', industry: 'Banks - Regional', pe: 8.8, div: 6.8, beta: 0.85, cat: 'VALUE' },
      { ticker: 'ENEL.MI', name: 'Enel S.p.A.', type: 'EQUITY', currency: 'EUR', price: 7.15, sector: 'Utilities', industry: 'Utilities - Regulated Electric', pe: 12.2, div: 5.9, beta: 0.71, cat: 'DIFENSIVO' },
      { ticker: 'VWCE.DE', name: 'Vanguard FTSE All-World ETF', type: 'ETF', currency: 'EUR', price: 132.0, sector: 'Broad Market', industry: null, pe: null, div: 1.5, beta: null, cat: null }
    ];

    for (const a of seedAssets) {
      db.prepare(`
        INSERT INTO assets (ticker, name, type, currency, currentPrice, previousClose, sector, industry, pe, dividendYield, beta, equityCategory, equityCategorySource, dataSource)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'AUTO', 'MANUAL')
      `).run(a.ticker, a.name, a.type, a.currency, a.price, a.price * 0.98, a.sector, a.industry, a.pe, a.div, a.beta, a.cat);

      if (a.type === 'EQUITY') {
        db.prepare(`
          INSERT INTO analysis_watchlist (ticker, name, stopLoss, takeProfit, alertType, alertPrice, notes, isMonitored)
          VALUES (?, ?, ?, ?, 'BUY', ?, 'Analisi test style', 1)
        `).run(a.ticker, a.name, Number((a.price * 0.85).toFixed(2)), Number((a.price * 1.25).toFixed(2)), Number((a.price * 0.95).toFixed(2)));
      }
    }

    // Seed multi-year historical quotes for MU (including post-quarterly report date 2026-09-25 @ $100 -> today $110 = +10%)
    const insertQuote = db.prepare(`INSERT INTO asset_quotes (ticker, date, close, volume, source) VALUES (?, ?, ?, 1000000, 'YAHOO')`);
    for (const [dt, px] of [
      ['2022-12-28', 50.0],
      ['2023-12-28', 82.0],
      ['2024-12-27', 95.0],
      ['2025-12-29', 88.0],
      ['2026-09-18', 96.0],
      ['2026-09-25', 100.0],
      ['2026-12-18', 108.0],
      ['2026-12-21', 110.0]
    ]) {
      insertQuote.run('MU', dt, px);
    }

    const muFundamentals = {
      ticker: 'MU',
      companyName: 'Micron Technology, Inc.',
      currency: 'USD',
      sector: 'Technology',
      industry: 'Semiconductors',
      country: 'United States',
      marketCap: 125e9,
      enterpriseValue: 128e9,
      trailingPE: 10.6,
      forwardPE: 6.4,
      pegRatio: 0.75,
      pegSource: 'Yahoo Finance (Key Statistics)',
      priceToBook: 2.35,
      priceToSales: 3.8,
      enterpriseToEbitda: 7.4,
      enterpriseToRevenue: 3.9,
      profitMargins: 0.22,
      operatingMargins: 0.28,
      grossMargins: 0.41,
      returnOnAssets: 0.09,
      returnOnEquity: 0.19,
      totalRevenue: 33e9,
      grossProfits: 13.5e9,
      ebitda: 17.2e9,
      netIncome: 7.2e9,
      trailingEps: 6.5,
      forwardEps: 11.2,
      totalCash: 9.2e9,
      totalDebt: 13.1e9,
      debtToEquity: 29.4,
      freeCashflow: 4.1e9,
      operatingCashflow: 11.8e9,
      dividendRate: 0.46,
      dividendYield: 0.42,
      payoutRatio: 7.1,
      fiveYearAvgDividendYield: 0.55,
      beta: 2.3,
      fiftyTwoWeekHigh: 157.5,
      fiftyTwoWeekLow: 61.5,
      fiftyDayAverage: 104.2,
      twoHundredDayAverage: 101.8,
      targetMeanPrice: 145.0,
      targetLowPrice: 95.0,
      targetHighPrice: 185.0,
      recommendationKey: 'buy',
      numberOfAnalystOpinions: 34,
      latestQuarter: {
        quarter: '3Q2026',
        periodEndDate: '2026-08-31',
        reportedDate: '2026-09-25',
        epsActual: 1.78,
        epsEstimate: 1.62,
        surprisePercent: 9.88,
        revenue: 8.9e9,
        earnings: 2.05e9,
        profitMargin: 23.03,
        nextEarningsDate: '2027-01-20'
      },
      revenueHistory: [
        { year: 2022, revenue: 30.7e9, earnings: 8.6e9, profitMargin: 28.0 },
        { year: 2023, revenue: 15.5e9, earnings: -5.8e9, profitMargin: -37.4 },
        { year: 2024, revenue: 25.1e9, earnings: 0.78e9, profitMargin: 3.1 },
        { year: 2025, revenue: 31.2e9, earnings: 5.4e9, profitMargin: 17.3 }
      ],
      peHistory: [
        { year: '2024', price: 95.0, eps: 0.7, pe: 135.7 },
        { year: '2025', price: 88.0, eps: 4.8, pe: 18.3 },
        { year: 'Attuale', price: 110.0, eps: 6.5, pe: 10.6 }
      ]
    };

    db.prepare(`INSERT INTO analysis_fundamentals_cache (ticker, data, updatedAt) VALUES (?, ?, datetime('now'))`)
      .run('MU', JSON.stringify(muFundamentals));

    const muCtx = await buildWatchlistStockContext({ dbInstance: db, ticker: 'MU', skipLive: true });
    assert.equal(muCtx.equityCategory, 'CICLICO');
    assert.equal(muCtx.quarterlyPerformance.priceAtReport, 100.0);
    assert.equal(muCtx.quarterlyPerformance.changeSinceQuarterPct, 10.0);

    const muBuilt = buildWatchlistStockAnalysisPrompt(muCtx);
    assert.ok(muBuilt.prompt.includes('Azionario Ciclico'));
    assert.ok(muBuilt.prompt.includes('Trappola del P/E Invertito'));
    assert.ok(muBuilt.prompt.includes('Prezzo Odierno'));
    assert.ok(muBuilt.prompt.includes('$ 110,00'));
    assert.ok(muBuilt.prompt.includes('Variazione dal rilascio ad oggi: +10.00%'));
    assert.ok(muBuilt.prompt.includes('2023'));
    assert.ok(muBuilt.prompt.includes('VALUTAZIONE DEL PREZZO ODIERNO'));
    assert.ok(muBuilt.prompt.includes('Target Price Medio = **$ 145,00**'));

    // Verify all 4 styles produce their own tailored criteria
    const msftCtx = await buildWatchlistStockContext({ dbInstance: db, ticker: 'MSFT', skipLive: true });
    const msftPrompt = buildWatchlistStockAnalysisPrompt(msftCtx).prompt;
    assert.ok(msftPrompt.includes('GROWTH') && msftPrompt.includes('PEG di Peter Lynch'));

    const ispCtx = await buildWatchlistStockContext({ dbInstance: db, ticker: 'ISP.MI', skipLive: true });
    const ispPrompt = buildWatchlistStockAnalysisPrompt(ispCtx).prompt;
    assert.ok(ispPrompt.includes('VALUE') && ispPrompt.includes('Value Trap'));

    const enelCtx = await buildWatchlistStockContext({ dbInstance: db, ticker: 'ENEL.MI', skipLive: true });
    const enelPrompt = buildWatchlistStockAnalysisPrompt(enelCtx).prompt;
    assert.ok(enelPrompt.includes('DIFENSIVO') && enelPrompt.includes('Sostenibilità del Dividendo'));
  });

  test('API /api/ai/watchlist-stocks, /prompts/watchlist-stock, and /watchlist-analyze work end-to-end and archive report', async () => {
    // 1. Selectable watchlist list excludes ETF VWCE.DE and includes 4 equities
    const listRes = await fetch(`${baseUrl}/api/ai/watchlist-stocks`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.equal(listData.success, true);
    assert.ok(listData.items.some(i => i.ticker === 'MU' && i.equityCategory === 'CICLICO'));
    assert.ok(listData.items.some(i => i.ticker === 'MSFT' && i.equityCategory === 'GROWTH'));
    assert.ok(!listData.items.some(i => i.ticker === 'VWCE.DE'), 'ETF must never appear in equity AI watchlist');

    // 2. Non-equity prompt request rejected (400)
    const badPromptRes = await fetch(`${baseUrl}/api/ai/prompts/watchlist-stock?ticker=VWCE.DE&skipLive=1`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(badPromptRes.status, 400);

    // 3. Compiled prompt endpoint returns style-specific prompt
    const promptRes = await fetch(`${baseUrl}/api/ai/prompts/watchlist-stock?ticker=MU&skipLive=1`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(promptRes.status, 200);
    const promptData = await promptRes.json();
    assert.equal(promptData.equityCategory, 'CICLICO');
    assert.ok(promptData.prompt.includes('Trappola del P/E Invertito'));

    // 4. Execute analysis on MU (heuristic mode) and verify archived in /api/ai/reports
    const analyzeRes = await fetch(`${baseUrl}/api/ai/watchlist-analyze`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        ticker: 'MU',
        provider: 'heuristic',
        skipLive: true
      })
    });
    assert.equal(analyzeRes.status, 200);
    const analyzeData = await analyzeRes.json();
    assert.equal(analyzeData.success, true);
    assert.equal(analyzeData.equityCategory, 'CICLICO');
    assert.ok(analyzeData.response.includes('Analisi Specifica (Ciclico)'));
    assert.ok(analyzeData.response.includes('Valutazione del Prezzo Odierno'));
    assert.ok(analyzeData.reportId);

    const reportsRes = await fetch(`${baseUrl}/api/ai/reports/${analyzeData.reportId}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(reportsRes.status, 200);
    const reportData = await reportsRes.json();
    assert.equal(reportData.report.report_type, 'WATCHLIST_STOCK_ANALYSIS');
    assert.ok(reportData.report.report_title.includes('MU'));
  });

  test('Frontend Desktop & Mobile AI Advisor views and ai_reports.js include watchlist stock selector and actions', () => {
    const deskHtml = fs.readFileSync(path.join(__dirname, '../private_views/ai_advisor.html'), 'utf8');
    const mobHtml = fs.readFileSync(path.join(__dirname, '../private_views/ai_advisor_mobile.html'), 'utf8');
    const aiJs = fs.readFileSync(path.join(__dirname, '../public/ai_reports.js'), 'utf8');

    for (const id of ['watchlistStockSelect', 'watchlistStockStyleBadge', 'btnLoadWatchlistPrompt', 'btnRunWatchlistAnalysis']) {
      assert.ok(deskHtml.includes(id), `Desktop ai_advisor.html missing ${id}`);
      assert.ok(mobHtml.includes(id), `Mobile ai_advisor_mobile.html missing ${id}`);
    }
    assert.ok(aiJs.includes('/api/ai/watchlist-stocks'));
    assert.ok(aiJs.includes('/api/ai/prompts/watchlist-stock'));
    assert.ok(aiJs.includes('/api/ai/watchlist-analyze'));
    assert.ok(aiJs.includes('WATCHLIST_STOCK_ANALYSIS'));
  });
});
