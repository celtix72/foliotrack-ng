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
  STOCK_RATINGS,
  normalizeStockRating,
  extractStockAnalysisVerdict,
  extractStockSensitivityMatrix,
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

    // Seed 5 equity styles + non-equity ETF + multi-year quotes + cached fundamentals
    const seedAssets = [
      { ticker: 'MSFT', name: 'Microsoft Corporation', type: 'EQUITY', currency: 'USD', price: 430.0, sector: 'Information Technology', industry: 'Software - Infrastructure', pe: 34.0, div: 0.75, beta: 1.05, cat: 'GROWTH' },
      { ticker: 'MU', name: 'Micron Technology, Inc.', type: 'EQUITY', currency: 'USD', price: 110.0, sector: 'Information Technology', industry: 'Semiconductors', pe: 9.5, div: 0.4, beta: 2.3, cat: 'CICLICO' },
      { ticker: 'ISP.MI', name: 'Intesa Sanpaolo', type: 'EQUITY', currency: 'EUR', price: 4.10, sector: 'Financials', industry: 'Banks - Regional', pe: 8.8, div: 6.8, beta: 0.85, cat: 'FINANCIAL_SERVICES' },
      { ticker: 'ENI.MI', name: 'Eni S.p.A.', type: 'EQUITY', currency: 'EUR', price: 14.20, sector: 'Energy', industry: 'Oil & Gas Integrated', pe: 8.2, div: 6.3, beta: 0.92, cat: 'VALUE' },
      { ticker: 'V', name: 'Visa Inc.', type: 'EQUITY', currency: 'USD', price: 310.0, sector: 'Financial Services', industry: 'Credit Services', pe: 26.5, div: 0.8, beta: 0.94, cat: 'GARP_QUALITY' },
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
    assert.ok(muBuilt.prompt.includes('Var.: +10.00%'));
    assert.ok(muBuilt.prompt.includes('2023'));
    assert.ok(muBuilt.prompt.includes('Valutazione al Prezzo Odierno'));
    assert.ok(muBuilt.prompt.includes('Step 0 — Audit Preliminare dei Dati'));
    assert.ok(muBuilt.prompt.includes('Matrice di Sensibilità Mid-Cycle'));
    assert.ok(muBuilt.prompt.includes('FCF Conversion:'));
    assert.ok(muBuilt.prompt.includes('Target Medio = **$ 145,00**'));

    // Verify all 4 styles produce their own tailored criteria
    const msftCtx = await buildWatchlistStockContext({ dbInstance: db, ticker: 'MSFT', skipLive: true });
    const msftPrompt = buildWatchlistStockAnalysisPrompt(msftCtx).prompt;
    assert.ok(msftPrompt.includes('GROWTH') && msftPrompt.includes('Rule of 40'));
    assert.ok(msftPrompt.includes('Step 0 — Audit Preliminare dei Dati & Sanity Check Contabile'));
    assert.ok(msftPrompt.includes('Sanity Check su CapEx Implicito'));
    assert.ok(msftPrompt.includes('FCF Conversion:'));
    assert.ok(msftPrompt.includes('Regola Valutativa Adattiva (Pre-Profit vs Profitable Growth)'));
    assert.ok(msftPrompt.includes('Verdetto Finale & Sintesi Operativa (Derivato dai Punti 1–4)'));
    assert.ok(msftPrompt.includes('Rating Operativo:'));

    const ispCtx = await buildWatchlistStockContext({ dbInstance: db, ticker: 'ISP.MI', skipLive: true });
    const ispPrompt = buildWatchlistStockAnalysisPrompt(ispCtx).prompt;
    assert.ok(ispPrompt.includes('Azionario Financial Services'));
    assert.ok(ispPrompt.includes('FINANCIAL SERVICES') && ispPrompt.includes('P/B vs ROE'));
    assert.ok(ispPrompt.includes('Price/TBV ='));
    assert.ok(ispPrompt.includes('RoTE ='));
    assert.ok(ispPrompt.includes('CET1 / Solvency II ='));
    assert.ok(ispPrompt.includes('Media Yield 5Y:'));
    assert.ok(ispPrompt.includes('Informativa Pillar 3 / Solvency II SFCR'));

    const eniCtx = await buildWatchlistStockContext({ dbInstance: db, ticker: 'ENI.MI', skipLive: true });
    const eniPrompt = buildWatchlistStockAnalysisPrompt(eniCtx).prompt;
    assert.ok(eniPrompt.includes('Azionario Value — Corporate'));
    assert.ok(eniPrompt.includes('Test Anti-Value Trap'));
    assert.ok(eniPrompt.includes('FCF Yield'));
    assert.ok(eniPrompt.includes('Net Debt/EBITDA'));
    assert.ok(eniPrompt.includes('Relazione Finanziaria Trimestrale/Annuale'));
    assert.ok(eniPrompt.includes('margine di sicurezza'));

    const enelCtx = await buildWatchlistStockContext({ dbInstance: db, ticker: 'ENEL.MI', skipLive: true });
    const enelPrompt = buildWatchlistStockAnalysisPrompt(enelCtx).prompt;
    assert.ok(enelPrompt.includes('Azionario Difensivo'));
    assert.ok(enelPrompt.includes('DIFENSIVO') && enelPrompt.includes('bond-proxy risk'));
    assert.ok(enelPrompt.includes('Interest Coverage ='));
    assert.ok(enelPrompt.includes('CAGR Dividendo 5Y:'));
    assert.ok(enelPrompt.includes('Dividend Trap'));
    assert.ok(enelPrompt.includes('Safe Company at an Unsafe Price'));
    assert.ok(enelPrompt.includes('Relazione Finanziaria / Piano Industriale'));

    const vCtx = await buildWatchlistStockContext({ dbInstance: db, ticker: 'V', skipLive: true });
    const vPrompt = buildWatchlistStockAnalysisPrompt(vCtx).prompt;
    assert.ok(vPrompt.includes('Azionario GARP / Quality Compounder'));
    assert.ok(vPrompt.includes('GARP / QUALITY'));
    assert.ok(vPrompt.includes('Qualità del Moat'));
    assert.ok(vPrompt.includes('Test GARP ("Reasonable Price")'));
    assert.ok(vPrompt.includes('IRR Implicito'));
    assert.ok(vPrompt.includes('circuiti di pagamento, borse e agenzie di rating'));

    const fallbackPrompt = buildWatchlistStockAnalysisPrompt({ ...muCtx, equityCategory: 'ALTRO' }).prompt;
    for (const p of [muBuilt.prompt, msftPrompt, ispPrompt, eniPrompt, enelPrompt, vPrompt, fallbackPrompt]) {
      assert.equal(p.split('Regola tabella:').length, 2, 'Table formatting rule should appear once without duplication');
      assert.ok(!p.includes('Micro-regola Tabella:'), 'Duplicate trailing Micro-regola Tabella should be removed');
      assert.ok(!p.includes('Formato Numeri & Segni Matrice:'), 'Duplicate trailing Formato Numeri & Segni Matrice should be removed');
      assert.ok(p.includes('scrivi esclusivamente il singolo valore numerico con valuta'), 'Prompt must enforce single-value Fair Value cell rule');
      assert.ok(p.includes('meno ASCII `-` per i negativi es. `-30,05%`'), 'Prompt must mandate ASCII minus sign for negative deltas');
      assert.ok(p.includes('evitando `~`, `≈`, parentesi o formule'), 'Prompt must forbid tilde/approx chars in Fair Value & Scarto cells');
      assert.ok(p.includes('Valore Atteso Ponderato') && p.includes('25% Bear + 50% Base + 25% Bull'), 'Section 5 must include 25/50/25 weighted expected value');
      assert.ok(p.includes('Rubrica Obbligatoria di Rating Fondamentale'), 'Section 5 must enforce fundamental rating rubric');
      assert.ok(/tra `\+10%` e `\+15%`, oppure `>= \+15%` in presenza di \*\*red flag/.test(p), 'ACCUMULATE and BUY thresholds must be disjoint');
      assert.ok(p.includes('Regola Anti-Paralisi da `N/D`'), 'Section 5 must include anti-paralysis rule for secondary N/D fields');
      assert.ok(p.includes('Modalità di Esecuzione Tecnica:'), 'Section 5 must separate technical execution mode from fundamental rating');
      assert.ok(p.includes('Form 20-F / 6-K'), 'All styles must mention Form 20-F / 6-K for Foreign Private Issuers');
    }

    assert.ok(msftPrompt.includes('Rubrica Obbligatoria di Rating Fondamentale — Stile GROWTH'));
    assert.ok(msftPrompt.includes('Upside Base `< -15%` (**Sopravvalutazione marcata** con Asimmetria `< 1.0x`)'));
    assert.ok(muBuilt.prompt.includes('Rubrica Obbligatoria di Rating Fondamentale — Stile CICLICO'));
    assert.ok(muBuilt.prompt.includes('Trappola del P/E Invertito'));
    assert.ok(vPrompt.includes('Rubrica Obbligatoria di Rating Fondamentale — Stile GARP / QUALITY'));
    assert.ok(vPrompt.includes('Upside Base `< -12%` (**Rischio Nifty Fifty / multiplo tirato**'));
    assert.ok(vPrompt.includes("e l'**IRR Base a 5 anni**."));
    assert.ok(eniPrompt.includes('Rubrica Obbligatoria di Rating Fondamentale — Stile VALUE Corporate'));
    assert.ok(eniPrompt.includes('dividendo non coperto dal FCF'));
    assert.ok(ispPrompt.includes('Rubrica Obbligatoria di Rating Fondamentale — Stile FINANCIAL SERVICES'));
    assert.ok(ispPrompt.includes('KPI regolamentari (es. CET1, Cost/Income, NPL, CoR)'));
    assert.ok(enelPrompt.includes('Rubrica Obbligatoria di Rating Fondamentale — Stile DIFENSIVO'));
    assert.ok(enelPrompt.includes('Dividend Trap'));

    for (const p of [muBuilt.prompt, msftPrompt, ispPrompt, eniPrompt, enelPrompt, vPrompt, fallbackPrompt]) {
      assert.ok(p.includes('Stato Posizione Utente: **'), 'Section 1 must state user position status');
      assert.ok(p.includes('Indipendenza dal PMC & Coerenza sullo Stato Posizione:'), 'Prompt must enforce anti-anchoring PMC rule');
      assert.ok(p.includes('HOLD *(applicabile solo se `IN PORTAFOGLIO`)*:'), 'Section 5 HOLD must be restricted to IN PORTAFOGLIO');
      assert.ok(p.includes('WATCHLIST *(applicabile solo se `NON DETENUTO`)*:'), 'Section 5 WATCHLIST must be restricted to NON DETENUTO');
      assert.ok(p.includes('INCREMENTO GRADUALE') && p.includes('ALLEGGERIMENTO / CHIUSURA'), 'Section 5 execution modes must cover held positions');
      assert.ok(p.includes('Calibra la gestione operativa sullo stato **'), 'Section 4 must calibrate operational guidance to position state');
    }

    const chinaCtx = {
      ...muCtx,
      ticker: 'BABA',
      name: 'Alibaba Group',
      equityCategory: 'GROWTH',
      country: 'China',
      fundamentals: { ...muCtx.fundamentals, debtGrowthYoY: null, shareDilutionYoY: null, inventoryTrend: null }
    };
    const chinaPrompt = buildWatchlistStockAnalysisPrompt(chinaCtx).prompt;
    assert.ok(chinaPrompt.includes('N/D (verificare su Form 20-F / 6-K)'), 'China ADR N/D hints must cite Form 20-F / 6-K');
    assert.ok(!chinaPrompt.includes('N/D (verificare su Form 10-Q / 10-K)'), 'China ADR N/D hints must not hardcode 10-Q/10-K');
    assert.ok(chinaPrompt.includes('Verifiche Critiche (Form 20-F / 6-K / Earnings Call)'), 'Section 6 for China ADR must cite Form 20-F / 6-K');

    const euPrompt = buildWatchlistStockAnalysisPrompt({ ...eniCtx, equityCategory: 'GROWTH', fundamentals: { ...eniCtx.fundamentals, shareDilutionYoY: null } }).prompt;
    assert.ok(euPrompt.includes('N/D (verificare su Relazione Finanziaria)'), 'EU ticker N/D hints must cite Relazione Finanziaria');
    assert.ok(euPrompt.includes('Verifiche Critiche (Relazione Finanziaria / Earnings Call)'), 'Section 6 for EU ticker must cite Relazione Finanziaria');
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
    assert.ok(STOCK_RATINGS.includes(analyzeData.verdict), `Expected canonical verdict, got ${analyzeData.verdict}`);
    assert.ok(analyzeData.verdictSummary && analyzeData.verdictSummary.length > 5);
    assert.ok(analyzeData.prompt.includes('Bear Case (Contrazione)'));
    assert.ok(analyzeData.prompt.includes('DISCIPLINA METODOLOGICA OBBLIGATORIA'));
    assert.ok(analyzeData.prompt.includes('FY vs CY'));
    assert.ok(analyzeData.response.includes('Analisi Specifica (Ciclico)'));
    assert.ok(analyzeData.response.includes('Bear Case (Stress)'));
    assert.ok(analyzeData.response.includes('Valutazione del Prezzo Odierno'));
    assert.ok(analyzeData.reportId);

    const reportsRes = await fetch(`${baseUrl}/api/ai/reports/${analyzeData.reportId}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(reportsRes.status, 200);
    const reportData = await reportsRes.json();
    assert.equal(reportData.report.report_type, 'WATCHLIST_STOCK_ANALYSIS');
    assert.equal(reportData.report.ticker, 'MU');
    assert.equal(reportData.report.equity_category, 'CICLICO');
    assert.equal(reportData.report.verdict, analyzeData.verdict);
    assert.ok(reportData.report.verdict_summary);
    assert.ok(reportData.report.report_title.includes('MU'));

    // 5. No heuristic fallback when a real LLM (e.g. gemini/openrouter) fails or has no key -> HTTP error & NO table archived
    const db = getDb();
    const countBeforeFail = db.prepare("SELECT COUNT(*) as c FROM ai_reports WHERE report_type = 'WATCHLIST_STOCK_ANALYSIS'").get().c;
    const failAnalyzeRes = await fetch(`${baseUrl}/api/ai/watchlist-analyze`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        ticker: 'MU',
        provider: 'gemini',
        model: 'gemini-flash-latest',
        skipLive: true
      })
    });
    assert.ok(failAnalyzeRes.status >= 400, `Expected error HTTP status without heuristic fallback, got ${failAnalyzeRes.status}`);
    const failAnalyzeData = await failAnalyzeRes.json();
    assert.equal(failAnalyzeData.success, false);
    const countAfterFail = db.prepare("SELECT COUNT(*) as c FROM ai_reports WHERE report_type = 'WATCHLIST_STOCK_ANALYSIS'").get().c;
    assert.equal(countAfterFail, countBeforeFail, 'Failed LLM analysis must NOT save fallback report/table into history');
  });

  test('normalizeStockRating & extractStockAnalysisVerdict support HOLD, STRONG BUY, BUY, SELL, WATCHLIST, ACCUMULATE', async () => {
    assert.equal(normalizeStockRating('STRONG BUY'), 'STRONG BUY');
    assert.equal(normalizeStockRating('Forte Acquisto'), 'STRONG BUY');
    assert.equal(normalizeStockRating('Accumulate'), 'ACCUMULATE');
    assert.equal(normalizeStockRating('Piano di accumulo'), 'ACCUMULATE');
    assert.equal(normalizeStockRating('BUY'), 'BUY');
    assert.equal(normalizeStockRating('HOLD / Prezzo Equo'), 'HOLD');
    assert.equal(normalizeStockRating('WATCHLIST (attendere ritracciamento)'), 'WATCHLIST');
    assert.equal(normalizeStockRating('SELL / Sopravvalutato'), 'SELL');

    const extracted = extractStockAnalysisVerdict(`
## Analisi AI NVDA
**Sintesi Operativa / Rating:** **ACCUMULATE** — Ingresso graduale su debolezze verso la media a 50 giorni.
### 2. Fondamentali
Ottimi margini.
    `);
    assert.equal(extracted.verdict, 'ACCUMULATE');
    assert.ok(extracted.verdictSummary.includes('Ingresso graduale'));

    const fallbackExtracted = extractStockAnalysisVerdict(`
### Valutazione Prezzo
- **Giudizio Esplicito sul Prezzo:** **POTENZIALMENTE SOTTOVALUTATO**
    `);
    assert.equal(fallbackExtracted.verdict, 'BUY');

    const growthSection5Extracted = extractStockAnalysisVerdict(`
#### 1. Audit Dati & Affidabilità dello Snapshot
- Coerenza EV verificata.
#### 5. Verdetto Finale & Sintesi Operativa (Derivato dai Punti 1–4)
- **Giudizio sul Prezzo:** **PREZZO EQUO (FAIR)** — Margine di sicurezza ridotto nel Bear Case.
- **Rating Operativo:** **WATCHLIST** — Multiplo EV/Sales tirato in attesa di conferma trimestrale sulla crescita YoY.
    `);
    assert.equal(growthSection5Extracted.verdict, 'WATCHLIST');
    assert.ok(growthSection5Extracted.verdictSummary.includes('Multiplo EV/Sales tirato'));

    // Regression: Section 5 Rating Operativo must never be hijacked by Consensus Rating or narrative words ("sopravvalutato", "accumulare", "sell")
    const trickyHold = extractStockAnalysisVerdict(`
#### 2. Fondamentali & Consenso
- Rating: **BUY** (Consenso Analisti: 25 analisti)
#### 5. Verdetto Finale & Sintesi Operativa (Derivato dai Punti 1–4)
- **Giudizio sul Prezzo:** **PREZZO EQUO (FAIR)** — Non è un SELL ma neppure da acquistare subito.
- **Rating Operativo:** **HOLD** — Pur non essendo sopravvalutato rispetto al passato, conviene attendere conferma in watchlist invece di acquistare subito.
    `);
    assert.equal(trickyHold.verdict, 'HOLD');

    const trickyBuy = extractStockAnalysisVerdict(`
#### 5. Verdetto Finale & Sintesi Operativa (Derivato dai Punti 1–4)
- **Giudizio sul Prezzo:** **SOTTOVALUTATO** — Margine di sicurezza solido.
- **Rating Operativo:** **BUY** — Titolo sottovalutato, accumulare gradualmente evitando di ridurre sulla volatilità.
    `);
    assert.equal(trickyBuy.verdict, 'BUY');

    const trickyWatchlist = extractStockAnalysisVerdict(`
#### 5. Verdetto Finale & Sintesi Operativa (Derivato dai Punti 1–4)
- **Giudizio sul Prezzo:** **SOPRAVVALUTATO** — Multipli elevati.
- **Rating Operativo:**
**WATCHLIST** — Multiplo leggermente sopravvalutato, evitare BUY impulsivi.
    `);
    assert.equal(trickyWatchlist.verdict, 'WATCHLIST');

    // Verify stored mismatched verdict in DB is corrected dynamically by /api/ai/reports
    const db = getDb();
    db.prepare(`DELETE FROM ai_reports WHERE ticker = 'VERDICTFIX'`).run();
    const fixIns = db.prepare(`
      INSERT INTO ai_reports (user_id, portfolio_id, portfolio_name, report_type, report_title, ticker, equity_category, verdict, verdict_summary, model, provider, prompt, content)
      VALUES (1, 'watchlist', 'Watchlist (VERDICTFIX)', 'WATCHLIST_STOCK_ANALYSIS', 'Analisi AI VERDICTFIX', 'VERDICTFIX', 'GROWTH', 'SELL', 'Old buggy', 'gemini', 'gemini', 'p', ?)
    `).run(`#### 5. Verdetto Finale & Sintesi Operativa\n- **Rating Operativo:** **ACCUMULATE** — Non è sopravvalutato, ingressi a tranche.`);
    const repFixRes = await fetch(`${baseUrl}/api/ai/reports?reportType=WATCHLIST_STOCK_ANALYSIS&ticker=VERDICTFIX`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const repFixData = await repFixRes.json();
    assert.equal(repFixData.reports[0].verdict, 'ACCUMULATE');
    db.prepare(`DELETE FROM ai_reports WHERE id = ?`).run(fixIns.lastInsertRowid);

    // Extract Bear / Base / Bull sensitivity matrix for compact Stock History rendering
    const sampleTableMd = `
| Scenario | Assunzioni Chiave (Crescita / Margini) | Multiplo Target (P/S) | Fair Value Stimato | Scarto vs $ 136,64 |
| :--- | :--- | :--- | :--- | :--- |
| **Bear Case (Stress)** | Rallentamento adozione AI; Margini lordi stagnanti <20%. | 15.0x | $ 54,50 | -60.1% |
| **Base Case** | Esecuzione run-rate; Miglioramento efficienza modelli. | 25.0x | $ 90,80 | -33.5% |
| **Bull Case** | Dominanza di mercato; Gross Margin verso il 40%. | 45.0x | $ 163,50 | +19.6% |
`;
    const matrix = extractStockSensitivityMatrix(sampleTableMd);
    assert.ok(matrix, 'Sensitivity matrix should be extracted');
    assert.equal(matrix.referenceLabel, 'Scarto vs $ 136,64');
    assert.equal(matrix.rows.length, 3);
    assert.equal(matrix.rows[0].key, 'BEAR');
    assert.equal(matrix.rows[0].multiple, '15.0x');
    assert.equal(matrix.rows[0].fairValue, '$ 54,50');
    assert.equal(matrix.rows[0].delta, '-60.1%');
    assert.equal(matrix.rows[1].key, 'BASE');
    assert.equal(matrix.rows[1].fairValue, '$ 90,80');
    assert.equal(matrix.rows[1].delta, '-33.5%');
    assert.equal(matrix.rows[2].key, 'BULL');
    assert.equal(matrix.rows[2].fairValue, '$ 163,50');
    assert.equal(matrix.rows[2].delta, '+19.6%');
  });

  test('GET /api/ai/reports filters and searches stored stock analyses by ticker, category, verdict, and keyword q', async () => {
    const db = getDb();
    const adminUser = db.prepare("SELECT id FROM users WHERE username = 'admin'").get();
    assert.ok(adminUser);

    const ins = db.prepare(`
      INSERT INTO ai_reports (
        user_id, portfolio_id, portfolio_name, report_type, report_title,
        ticker, equity_category, verdict, verdict_summary,
        model, provider, prompt, content, created_at
      ) VALUES (?, 'watchlist', ?, 'WATCHLIST_STOCK_ANALYSIS', ?, ?, ?, ?, ?, 'gemini-2.0-flash', 'gemini', 'prompt', ?, datetime('now', 'localtime'))
    `);

    ins.run(adminUser.id, 'Watchlist (ENEL.MI)', 'Analisi AI ENEL.MI (Difensivo)', 'ENEL.MI', 'DIFENSIVO', 'STRONG BUY', 'Dividendo sostenibile oltre il 6%', 'Report dettagliato su ENEL.MI utility regolata');
    ins.run(adminUser.id, 'Watchlist (AAPL)', 'Analisi AI AAPL (Growth)', 'AAPL', 'GROWTH', 'HOLD', 'Multipli equi in attesa dei prossimi servizi', 'Analisi su ecosistema Services Apple');
    ins.run(adminUser.id, 'Watchlist (TSLA)', 'Analisi AI TSLA (Growth)', 'TSLA', 'GROWTH', 'SELL', 'Valutazione tirata rispetto al FCF', 'Multipli troppo elevati sui margini auto');
    ins.run(adminUser.id, 'Watchlist (STLAM.MI)', 'Analisi AI STLAM.MI (Ciclico)', 'STLAM.MI', 'CICLICO', 'WATCHLIST', 'Attendere stabilizzazione margini EU/NA', 'Titolo in watchlist ciclica');

    // Filter by verdict = STRONG BUY
    const strongBuyRes = await fetch(`${baseUrl}/api/ai/reports?reportType=WATCHLIST_STOCK_ANALYSIS&verdict=${encodeURIComponent('STRONG BUY')}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(strongBuyRes.status, 200);
    const strongBuyData = await strongBuyRes.json();
    assert.equal(strongBuyData.success, true);
    assert.equal(strongBuyData.reports.length, 1);
    assert.equal(strongBuyData.reports[0].ticker, 'ENEL.MI');
    assert.equal(strongBuyData.reports[0].verdict, 'STRONG BUY');
    assert.ok(strongBuyData.availableTickers.includes('ENEL.MI'));
    assert.ok(strongBuyData.availableVerdicts.includes('SELL'));

    // Filter by ticker + equityCategory
    const growthSellRes = await fetch(`${baseUrl}/api/ai/reports?reportType=WATCHLIST_STOCK_ANALYSIS&equityCategory=GROWTH&verdict=SELL`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const growthSellData = await growthSellRes.json();
    assert.equal(growthSellData.reports.length, 1);
    assert.equal(growthSellData.reports[0].ticker, 'TSLA');

    // Keyword search across summary/content
    const qRes = await fetch(`${baseUrl}/api/ai/reports?reportType=WATCHLIST_STOCK_ANALYSIS&q=${encodeURIComponent('ecosistema')}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const qData = await qRes.json();
    assert.equal(qData.reports.length, 1);
    assert.equal(qData.reports[0].ticker, 'AAPL');
    assert.equal(qData.reports[0].verdict, 'HOLD');

    // Exact ticker match: filtering for BA must NOT match BABA (even via legacy empty-ticker fallback)
    ins.run(adminUser.id, 'Watchlist (BA)', 'Analisi AI BA (Ciclico)', 'BA', 'CICLICO', 'HOLD', 'Boeing ciclico in recupero', 'Report Boeing BA');
    ins.run(adminUser.id, 'Watchlist (BABA)', 'Analisi AI BABA (Growth)', 'BABA', 'GROWTH', 'BUY', 'Alibaba e-commerce e cloud', 'Report Alibaba BABA');
    ins.run(adminUser.id, 'Watchlist (BABA)', 'Analisi AI BABA (Growth)', '', 'GROWTH', 'BUY', 'Legacy Alibaba senza colonna ticker', 'Legacy BABA');

    const baRes = await fetch(`${baseUrl}/api/ai/reports?reportType=WATCHLIST_STOCK_ANALYSIS&ticker=BA`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(baRes.status, 200);
    const baData = await baRes.json();
    assert.equal(baData.reports.length, 1);
    assert.equal(baData.reports[0].ticker, 'BA');
  });

  test('Frontend Desktop & Mobile AI Advisor views and ai_reports.js include watchlist selector, auto-prompt copy preview, scheduler, rating history, and gemini-flash-latest', () => {
    const deskHtml = fs.readFileSync(path.join(__dirname, '../private_views/ai_advisor.html'), 'utf8');
    const mobHtml = fs.readFileSync(path.join(__dirname, '../private_views/ai_advisor_mobile.html'), 'utf8');
    const aiJs = fs.readFileSync(path.join(__dirname, '../public/ai_reports.js'), 'utf8');

    for (const id of [
      'watchlistStockSelect',
      'watchlistStockStyleBadge',
      'btnPreviewWatchlistPrompt',
      'btnOpenScheduleModal',
      'btnRunWatchlistAnalysis',
      'watchlistPromptPreviewModal',
      'watchlistPromptPreviewText',
      'btnCopyPreparedPrompt',
      'watchlistScheduleModal',
      'watchlistSchedulesContainer',
      'btnScheduleAllWatchlistQuick',
      'stockAnalysesHistorySection',
      'stockHistorySearchInput',
      'stockHistoryTickerFilter',
      'stockHistoryCategoryFilter',
      'stockHistoryVerdictFilter',
      'stockAnalysesHistoryList',
      'archiveSearchInput',
      'archiveVerdictFilter',
      'viewerReportVerdictBadge',
      'assetWatchlistPanelSection',
      'portfolioPromptChipsSection',
      'portfolioScorecardSection',
      'aiExecutionConsole',
      'aiExecutionConsoleBody',
      'aiConsoleLogLines',
      'aiConsoleOutputText',
      'btnCopyConsoleOutput',
      'btnClearConsole',
      'btnCloseConsole',
      'portfolioChatInputSection',
      'btnProcessDueSchedulesNow',
      'btnClearCompletedSchedules',
      'watchlistStocksChecklistContainer',
      'watchlistSelectedCountBadge',
      'btnFlagAllWatchlist',
      'btnFlagAllStocks',
      'btnClearFlagStocks',
      'btnBatchDateTimePicker',
      'batchStartDateTimeInput',
      'batchIntervalMinutesInput',
      'btnScheduleBatchSelected',
      'batchScheduledAssetsSection',
      'btnToggleWatchlistChecklist',
      'watchlistStocksChecklistBody',
      'watchlistChecklistChevron',
      'watchlistFocusedTickerBadge',
      'batchLlmSupportAlert'
    ]) {
      assert.ok(deskHtml.includes(id), `Desktop ai_advisor.html missing ${id}`);
      assert.ok(mobHtml.includes(id), `Mobile ai_advisor_mobile.html missing ${id}`);
    }
    assert.ok(deskHtml.includes('<select id="watchlistStockSelect" class="hidden"'));
    assert.ok(mobHtml.includes('<select id="watchlistStockSelect" class="hidden"'));
    assert.ok(deskHtml.indexOf('batchScheduledAssetsSection') < deskHtml.indexOf('aiExecutionConsole'), 'Desktop batchScheduledAssetsSection must sit above aiExecutionConsole');
    assert.ok(mobHtml.indexOf('batchScheduledAssetsSection') < mobHtml.indexOf('aiExecutionConsole'), 'Mobile batchScheduledAssetsSection must sit above aiExecutionConsole');
    assert.ok(deskHtml.includes('min="1" max="120"') && mobHtml.includes('min="1" max="120"'));
    for (const removedId of ['tabAiPortfolio', 'tabAiAsset', 'geminiKeyModalBtn', 'geminiStatusLabel']) {
      assert.ok(!deskHtml.includes(removedId), `Desktop ai_advisor.html should not contain ${removedId}`);
      assert.ok(!mobHtml.includes(removedId), `Mobile ai_advisor_mobile.html should not contain ${removedId}`);
    }
    assert.ok(deskHtml.includes('gemini-flash-latest'));
    assert.ok(mobHtml.includes('gemini-flash-latest'));
    assert.ok(aiJs.includes('gemini-flash-latest'));
    for (const rating of ['STRONG BUY', 'BUY', 'ACCUMULATE', 'HOLD', 'WATCHLIST', 'SELL']) {
      assert.ok(deskHtml.includes(rating), `Desktop HTML missing rating ${rating}`);
      assert.ok(mobHtml.includes(rating), `Mobile HTML missing rating ${rating}`);
      assert.ok(aiJs.includes(rating), `ai_reports.js missing rating ${rating}`);
    }
    assert.ok(aiJs.includes('/api/ai/watchlist-stocks'));
    assert.ok(aiJs.includes('/api/ai/prompts/watchlist-stock'));
    assert.ok(aiJs.includes('/api/ai/watchlist-analyze'));
    assert.ok(aiJs.includes('/api/ai/watchlist-schedules'));
    assert.ok(aiJs.includes('WATCHLIST_STOCK_ANALYSIS'));
    assert.ok(aiJs.includes('prepareWatchlistStockPrompt'));
    assert.ok(aiJs.includes('openWatchlistPromptPreviewModal'));
    assert.ok(aiJs.includes('loadWatchlistSchedules'));
    assert.ok(aiJs.includes('getVerdictBadge'));
    assert.ok(aiJs.includes('loadStockAnalysesHistory'));
    assert.ok(aiJs.includes('recallStockAnalysisIntoChat'));
    assert.ok(aiJs.includes('resolveAiAdvisorSectionMode'));
    assert.ok(aiJs.includes('applyAiAdvisorSectionLayout'));
    assert.ok(aiJs.includes("'reportPortfolioSelect'") && aiJs.includes("'chatModelSelect'"));
    assert.ok(aiJs.includes('openAiConsole') && aiJs.includes('setAiConsoleOutput'));
    assert.ok(aiJs.includes('setAiConsoleThinking') && aiJs.includes('aiConsoleLiveThinkingLine'));
    assert.ok(aiJs.includes('extractStockSensitivityScenarios') && aiJs.includes('renderCompactSensitivityMatrix'));
    assert.ok(aiJs.includes('formatCompactMultiple') && aiJs.includes("icon: '↓'") && aiJs.includes("icon: '='") && aiJs.includes("icon: '↑'"));
  });

  test('Stock AI Scheduler API & Paced Queue Engine use gemini-flash-latest, stagger jobs, retry on failure, and persist COMPLETED/recurring runs', async () => {
    const db = getDb();
    const {
      STOCK_ANALYSIS_MODEL,
      computeNextRunIso,
      createOrQueueStockSchedules,
      processDueStockAiSchedules
    } = require('../src/services/aiStockSchedulerService');

    assert.equal(STOCK_ANALYSIS_MODEL, 'gemini-flash-latest');

    // Verify next run calculation across frequencies
    const baseDate = new Date('2026-12-21T10:00:00.000Z');
    const dailyIso = computeNextRunIso({ frequency: 'DAILY', runHour: 22, runMinute: 30, fromDate: baseDate });
    const weeklyIso = computeNextRunIso({ frequency: 'WEEKLY', runHour: 9, runMinute: 15, dayOfWeek: 1, fromDate: baseDate });
    const monthlyIso = computeNextRunIso({ frequency: 'MONTHLY', runHour: 21, runMinute: 0, fromDate: baseDate });
    assert.ok(new Date(dailyIso).getTime() > baseDate.getTime());
    assert.ok(new Date(weeklyIso).getTime() > baseDate.getTime());
    assert.ok(new Date(monthlyIso).getTime() > baseDate.getTime());

    // 1. Create a DAILY recurring schedule via HTTP API
    const postSchedRes = await fetch(`${baseUrl}/api/ai/watchlist-schedules`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        mode: 'SINGLE',
        ticker: 'MU',
        frequency: 'DAILY',
        runHour: 22,
        runMinute: 15
      })
    });
    assert.equal(postSchedRes.status, 201);
    const postSchedData = await postSchedRes.json();
    assert.equal(postSchedData.success, true);
    assert.equal(postSchedData.model, 'gemini-flash-latest');
    assert.equal(postSchedData.schedules.length, 1);
    const dailySched = postSchedData.schedules[0];
    assert.equal(dailySched.ticker, 'MU');
    assert.equal(dailySched.model, 'gemini-flash-latest');

    // 2. GET /api/ai/watchlist-schedules lists it cleanly
    const listSchedRes = await fetch(`${baseUrl}/api/ai/watchlist-schedules`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(listSchedRes.status, 200);
    const listSchedData = await listSchedRes.json();
    assert.equal(listSchedData.model, 'gemini-flash-latest');
    assert.ok(listSchedData.schedules.some(s => s.id === dailySched.id));

    // 3. PATCH pause & resume
    const pauseRes = await fetch(`${baseUrl}/api/ai/watchlist-schedules/${dailySched.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({ enabled: false })
    });
    assert.equal(pauseRes.status, 200);
    const pauseData = await pauseRes.json();
    assert.equal(pauseData.schedule.enabled, 0);
    assert.equal(pauseData.schedule.status, 'PAUSED');

    // 4. Test Paced Queue Retry Backoff -> Completion using injectable analyzer
    const adminUser = db.prepare("SELECT id FROM users WHERE username = 'admin'").get();
    const batch = createOrQueueStockSchedules({
      dbInstance: db,
      userId: adminUser.id,
      tickers: ['MSFT', 'AAPL'],
      frequency: 'ONCE',
      delaySeconds: 0,
      staggerSeconds: 20,
      maxAttempts: 3
    });
    assert.equal(batch.length, 2);
    // Verify staggered next_run_at (~20s apart)
    const t0 = new Date(batch[0].next_run_at).getTime();
    const t1 = new Date(batch[1].next_run_at).getTime();
    assert.ok((t1 - t0) >= 19000, `Expected >=19s stagger between queued tickers, got ${t1 - t0}ms`);

    // Make batch[0] due right now and batch[1] later
    db.prepare('UPDATE ai_stock_schedules SET next_run_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), batch[0].id);

    // Attempt 1 fails -> RETRY_WAIT
    const firstTick = await processDueStockAiSchedules({
      dbInstance: db,
      maxJobsPerTick: 1,
      minGapMs: 0,
      contextBuilderFn: async (ticker) => ({
        ticker,
        currency: 'USD',
        equityCategory: 'GROWTH',
        equityCategorySource: 'AUTO',
        priceContext: { currentPrice: 420 }
      }),
      analyzerFn: async () => {
        throw new Error('429 Rate limit exceeded temporarily');
      }
    });
    assert.equal(firstTick.processed, 1);
    assert.equal(firstTick.results[0].success, false);
    const afterFail = db.prepare('SELECT * FROM ai_stock_schedules WHERE id = ?').get(batch[0].id);
    assert.equal(afterFail.status, 'RETRY_WAIT');
    assert.equal(afterFail.attempts, 1);
    assert.ok(afterFail.last_error.includes('429 Rate limit'));

    // Reset next_run_at to due again, Attempt 2 succeeds -> COMPLETED & archives report
    db.prepare('UPDATE ai_stock_schedules SET next_run_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), batch[0].id);
    const secondTick = await processDueStockAiSchedules({
      dbInstance: db,
      maxJobsPerTick: 1,
      minGapMs: 0,
      contextBuilderFn: async (ticker) => ({
        ticker,
        currency: 'USD',
        equityCategory: 'GROWTH',
        equityCategorySource: 'AUTO',
        priceContext: { currentPrice: 420 }
      }),
      analyzerFn: async ({ stockContext }) => ({
        provider: 'gemini',
        model: 'gemini-flash-latest',
        equityCategory: stockContext.equityCategory,
        equityCategorySource: stockContext.equityCategorySource,
        styleLabel: 'Growth',
        prompt: 'Auto prepared prompt',
        message: '**Sintesi Operativa / Rating:** **BUY** — Ottimo margine operativo cloud e FCF in accelerazione.'
      })
    });
    assert.equal(secondTick.processed, 1);
    assert.equal(secondTick.results[0].success, true);
    assert.equal(secondTick.results[0].verdict, 'BUY');

    const afterSuccess = db.prepare('SELECT * FROM ai_stock_schedules WHERE id = ?').get(batch[0].id);
    assert.equal(afterSuccess.status, 'COMPLETED');
    assert.equal(afterSuccess.last_verdict, 'BUY');
    assert.ok(afterSuccess.last_report_id);

    const archivedRep = db.prepare('SELECT model, ticker, verdict FROM ai_reports WHERE id = ?').get(afterSuccess.last_report_id);
    assert.equal(archivedRep.model, 'gemini-flash-latest');
    assert.equal(archivedRep.ticker, 'MSFT');
    assert.equal(archivedRep.verdict, 'BUY');

    // Clean up schedule via DELETE API
    const delRes = await fetch(`${baseUrl}/api/ai/watchlist-schedules/${dailySched.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(delRes.status, 200);

    // Verify ONCE deduplication re-arms existing pending schedule instead of duplicating
    const dedup1 = createOrQueueStockSchedules({ dbInstance: db, userId: 1, tickers: ['AAPL'], frequency: 'ONCE', model: 'gemini-flash-latest', provider: 'gemini' });
    const dedup2 = createOrQueueStockSchedules({ dbInstance: db, userId: 1, tickers: ['AAPL'], frequency: 'ONCE', model: 'gemini-flash-latest', provider: 'gemini' });
    assert.equal(dedup1[0].id, dedup2[0].id);

    // Fatal LLM error / empty response immediately marks FAILED and removes reserved table from history
    const { executeScheduleRow, getReservedStockBatchAnalyses } = require('../src/services/aiStockSchedulerService');
    const reservedBeforeFail = getReservedStockBatchAnalyses(db, 1, { ticker: 'AAPL' });
    assert.ok(reservedBeforeFail.some(r => r.scheduleId === dedup1[0].id));
    await executeScheduleRow(dedup1[0], {
      dbInstance: db,
      contextBuilderFn: async () => ({
        ticker: 'AAPL',
        currency: 'USD',
        equityCategory: 'GROWTH',
        equityCategorySource: 'AUTO',
        priceContext: { currentPrice: 220 }
      }),
      analyzerFn: async () => ({ provider: 'gemini', model: 'gemini-flash-latest', message: '   ' })
    });
    const afterEmptyRow = db.prepare('SELECT status, last_error FROM ai_stock_schedules WHERE id = ?').get(dedup1[0].id);
    assert.equal(afterEmptyRow.status, 'FAILED');
    assert.ok(afterEmptyRow.last_error.includes('non ha restituito'));
    const reservedAfterFail = getReservedStockBatchAnalyses(db, 1, { ticker: 'AAPL' });
    assert.equal(reservedAfterFail.some(r => r.scheduleId === dedup1[0].id), false);

    // Verify GET schedules exposes batches, and DELETE /completed clears completed ONCE jobs only
    const listAllRes = await fetch(`${baseUrl}/api/ai/watchlist-schedules`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const listAllData = await listAllRes.json();
    assert.equal(listAllData.success, true);
    assert.ok(Array.isArray(listAllData.batches));

    const clearDoneRes = await fetch(`${baseUrl}/api/ai/watchlist-schedules/completed`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const clearDoneData = await clearDoneRes.json();
    assert.equal(clearDoneData.success, true);
    assert.ok(clearDoneData.deletedSchedules >= 1);

    // Verify Batch mode strictly rejects non-Batch LLMs (gemini-flash-latest) with BATCH_LLM_REQUIRED (400)
    const nonBatchRes = await fetch(`${baseUrl}/api/ai/watchlist-schedules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        tickers: ['NVDA', 'AMD'],
        provider: 'gemini',
        model: 'gemini-flash-latest',
        frequency: 'ONCE',
        startAt: new Date(Date.now() + 3600_000).toISOString(),
        intervalMinutes: 10,
        executionMode: 'TIMED_BATCH'
      })
    });
    assert.equal(nonBatchRes.status, 400);
    const nonBatchData = await nonBatchRes.json();
    assert.equal(nonBatchData.code, 'BATCH_LLM_REQUIRED');

    // Configure a Batch -50% OpenRouter LLM (:batch) and restore afterward
    const { setSetting } = require('../src/db');
    setSetting(1, 'stock_analysis_llms', JSON.stringify([
      { provider: 'gemini', model: 'gemini-flash-latest', label: 'Google Gemini Flash Latest' },
      { provider: 'openrouter', model: 'google/gemini-3-flash-preview:batch', label: 'Gemini 3 Flash :batch (-50%)' }
    ]), false);

    try {
      const modelsBatchRes = await fetch(`${baseUrl}/api/ai/models`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      const modelsBatchData = await modelsBatchRes.json();
      assert.equal(modelsBatchData.stockAnalysisLlms[0].batchSupported, false);
      assert.equal(modelsBatchData.stockAnalysisLlms[1].batchSupported, true);
      assert.equal(modelsBatchData.stockAnalysisLlms[1].batchDiscountPercent, 50);

      // Verify Timed Batch Scheduling across multiple tickers with explicit startAt & intervalMinutes (1..120)
      const invalidIntervalRes = await fetch(`${baseUrl}/api/ai/watchlist-schedules`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({
          tickers: ['MU', 'AAPL'],
          provider: 'openrouter',
          model: 'google/gemini-3-flash-preview:batch',
          frequency: 'ONCE',
          startAt: new Date(Date.now() + 3600_000).toISOString(),
          intervalMinutes: 121,
          executionMode: 'TIMED_BATCH'
        })
      });
      assert.equal(invalidIntervalRes.status, 400);

      const futureStartIso = new Date(Date.now() + 3600_000).toISOString();
      const timedBatchRes = await fetch(`${baseUrl}/api/ai/watchlist-schedules`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({
          tickers: ['NVDA', 'AMD', 'AVGO'],
          provider: 'openrouter',
          model: 'google/gemini-3-flash-preview:batch',
          frequency: 'ONCE',
          startAt: futureStartIso,
          intervalMinutes: 15,
          executionMode: 'TIMED_BATCH'
        })
      });
      assert.equal(timedBatchRes.status, 201);
      const timedBatchData = await timedBatchRes.json();
      assert.equal(timedBatchData.success, true);
      assert.equal(timedBatchData.executionMode, 'TIMED_BATCH');
      assert.equal(timedBatchData.intervalMinutes, 15);
      assert.equal(timedBatchData.model, 'google/gemini-3-flash-preview:batch');
      assert.equal(timedBatchData.schedules.length, 3);
      const diff01 = new Date(timedBatchData.schedules[1].next_run_at).getTime() - new Date(timedBatchData.schedules[0].next_run_at).getTime();
      const diff12 = new Date(timedBatchData.schedules[2].next_run_at).getTime() - new Date(timedBatchData.schedules[1].next_run_at).getTime();
      assert.equal(diff01, 15 * 60 * 1000);
      assert.equal(diff12, 15 * 60 * 1000);
      for (const s of timedBatchData.schedules) {
        await fetch(`${baseUrl}/api/ai/watchlist-schedules/${s.id}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${authToken}` }
        });
      }
    } finally {
      setSetting(1, 'stock_analysis_llms', JSON.stringify([{ provider: 'gemini', model: 'gemini-flash-latest', label: 'Google Gemini Flash Latest' }]), false);
    }

    // Verify Asset mode hides Gemini chat section (aiChatThread + portfolioChatInputSection) and console stays status-only
    const vm = require('vm');
    const aiJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'ai_reports.js'), 'utf8');
    const makeNode = () => {
      const classes = new Set();
      return {
        textContent: '',
        innerHTML: '',
        placeholder: '',
        children: [],
        appendChild(c) { this.children.push(c); },
        classList: {
          add: (c) => classes.add(c),
          remove: (c) => classes.delete(c),
          toggle: (c, f) => (f ? classes.add(c) : classes.delete(c)),
          contains: (c) => classes.has(c)
        },
        _classes: classes
      };
    };
    const nodes = new Map([
      ['aiChatThread', makeNode()],
      ['portfolioChatInputSection', makeNode()],
      ['aiExecutionConsole', makeNode()],
      ['aiConsoleLogLines', makeNode()],
      ['aiConsoleOutputText', makeNode()],
      ['aiConsoleTitle', makeNode()],
      ['aiConsoleStatusDot', makeNode()],
      ['aiConsoleStatusBadge', makeNode()],
      ['aiExecutionConsoleBody', makeNode()]
    ]);
    const sandbox = {
      window: { location: { pathname: '/ai-advisor-asset', search: '' } },
      document: {
        addEventListener: () => {},
        createElement: () => makeNode(),
        getElementById: (id) => nodes.get(id) || null
      },
      console,
      escapeHtml: (s) => String(s || ''),
      URLSearchParams
    };
    vm.runInNewContext(aiJs, sandbox);
    nodes.get('aiChatThread').innerHTML = '<div id="chatWelcomeBanner">🔎 Analisi Titoli pronta</div>';
    sandbox.window.AiReportsController.applyAiAdvisorSectionLayout('asset');
    assert.equal(nodes.get('aiChatThread').classList.contains('hidden'), true);
    assert.equal(nodes.get('aiChatThread').innerHTML, '');
    assert.equal(nodes.get('portfolioChatInputSection').classList.contains('hidden'), true);

    sandbox.window.AiReportsController.appendModelMessage('## Full Report Detail should never render on main page', { model: 'gemini' });
    assert.equal(nodes.get('aiChatThread').children.length, 0);

    sandbox.window.AiReportsController.logAiConsole('Esito AAPL: COMPLETATA • Rating: BUY', 'success');
    sandbox.window.AiReportsController.setAiConsoleOutput('# Full report should stay hidden', { status: 'done', badgeText: 'BUY' });
    assert.equal(nodes.get('aiConsoleOutputText').classList.contains('hidden'), true);
    assert.equal(nodes.get('aiConsoleOutputText').textContent, '');
    assert.ok(nodes.get('aiConsoleLogLines').children[0].textContent.includes('COMPLETATA'));

    // Single-line per analysis update (live-NVDA replaces its own line instead of appending multi-line spam)
    sandbox.window.AiReportsController.logAiConsoleSingleLine('live-NVDA', 'NVDA • Tempo Reale • gemini-flash-latest — Analisi in corso...', 'step');
    sandbox.window.AiReportsController.logAiConsoleSingleLine('live-NVDA', 'NVDA • Tempo Reale • gemini-flash-latest — Esito: BUY', 'success');
    const nvdaRows = nodes.get('aiConsoleLogLines').children.filter(c => c.dataset?.consoleKey === 'live-NVDA');
    assert.equal(nvdaRows.length, 1);
    assert.ok(nvdaRows[0].textContent.includes('Esito: BUY'));

    assert.equal(sandbox.window.AiReportsController.isBatchSupportedClientLlm({ provider: 'gemini', model: 'gemini-flash-latest' }), false);
    assert.equal(sandbox.window.AiReportsController.isBatchSupportedClientLlm({ provider: 'openrouter', model: 'google/gemini-3-flash-preview:batch' }), true);
    assert.equal(sandbox.window.AiReportsController.isBatchSupportedClientLlm({ provider: 'openrouter', model: 'google/gemini-4-hydrogen' }), true);
    assert.equal(sandbox.window.AiReportsController.isBatchSupportedClientLlm({ provider: 'openrouter', model: 'nvidia/nemotron-3-ultra-550b-a55b:free' }), false);
  });

  test('Max 10 Stock Analysis LLMs configuration (AI & API Keys), /api/ai/models, validation & readable UI exposure', async () => {
    // 1. GET /api/ai/models exposes all 4 providers and default stockAnalysisLlms
    const modelsRes = await fetch(`${baseUrl}/api/ai/models`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(modelsRes.status, 200);
    const modelsData = await modelsRes.json();
    assert.equal(modelsData.success, true);
    assert.equal(modelsData.maxStockLlms, 10);
    for (const p of ['gemini', 'nvidia', 'openai', 'openrouter']) {
      assert.ok(modelsData.providers[p], `Missing provider ${p}`);
      assert.ok(Array.isArray(modelsData.providers[p].models) && modelsData.providers[p].models.length >= 4);
    }
    assert.ok(Array.isArray(modelsData.stockAnalysisLlms) && modelsData.stockAnalysisLlms.length === 1);
    assert.equal(modelsData.stockAnalysisLlms[0].model, 'gemini-flash-latest');

    // 2. Rejects > 10 LLMs on PUT /api/ai/stock-llms and PUT /api/settings
    const elevenLlms = [
      { provider: 'gemini', model: 'gemini-flash-latest' },
      { provider: 'gemini', model: 'gemini-2.5-pro' },
      { provider: 'gemini', model: 'gemini-2.5-flash' },
      { provider: 'openai', model: 'gpt-4o' },
      { provider: 'openai', model: 'gpt-4.1' },
      { provider: 'nvidia', model: 'nvidia/nemotron-3-ultra-550b-a55b' },
      { provider: 'openrouter', model: 'google/gemini-3-flash-preview:batch' },
      { provider: 'openrouter', model: 'google/gemini-4-hydrogen:batch' },
      { provider: 'openrouter', model: 'anthropic/claude-sonnet-5.5:batch' },
      { provider: 'openrouter', model: 'deepseek/deepseek-chat' },
      { provider: 'openrouter', model: 'qwen/qwen-2.5-72b-instruct' }
    ];
    const rejectPut = await fetch(`${baseUrl}/api/ai/stock-llms`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ llms: elevenLlms })
    });
    assert.equal(rejectPut.status, 400);

    const rejectSettings = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ stock_analysis_llms: elevenLlms })
    });
    assert.equal(rejectSettings.status, 400);

    // 3. Accepts 10 LLMs across multiple providers via /api/settings
    const tenLlms = elevenLlms.slice(0, 10);
    const saveSettings = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ stock_analysis_llms: JSON.stringify(tenLlms) })
    });
    assert.equal(saveSettings.status, 200);

    const modelsAfterRes = await fetch(`${baseUrl}/api/ai/models`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const modelsAfterData = await modelsAfterRes.json();
    assert.equal(modelsAfterData.stockAnalysisLlms.length, 10);
    assert.equal(modelsAfterData.stockAnalysisLlms[3].provider, 'openai');
    assert.equal(modelsAfterData.stockAnalysisLlms[3].model, 'gpt-4o');
    assert.equal(modelsAfterData.stockAnalysisLlms[6].model, 'google/gemini-3-flash-preview:batch');

    // 4. Scheduling with one of the 10 configured LLMs stores provider + model; unconfigured LLM is rejected (400)
    const schedAllowed = await fetch(`${baseUrl}/api/ai/watchlist-schedules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        mode: 'SINGLE',
        ticker: 'MU',
        provider: 'openai',
        model: 'gpt-4o',
        frequency: 'DAILY',
        runHour: 21,
        runMinute: 30
      })
    });
    assert.equal(schedAllowed.status, 201);
    const schedAllowedData = await schedAllowed.json();
    assert.equal(schedAllowedData.provider, 'openai');
    assert.equal(schedAllowedData.model, 'gpt-4o');
    assert.equal(schedAllowedData.schedules[0].provider, 'openai');
    assert.equal(schedAllowedData.schedules[0].model, 'gpt-4o');

    await fetch(`${baseUrl}/api/ai/watchlist-schedules/${schedAllowedData.schedules[0].id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` }
    });

    const schedDisallowed = await fetch(`${baseUrl}/api/ai/watchlist-schedules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        mode: 'SINGLE',
        ticker: 'MU',
        provider: 'openrouter',
        model: 'anthropic/claude-3.5-sonnet',
        frequency: 'ONCE'
      })
    });
    assert.equal(schedDisallowed.status, 400);

    // 5. Verify Settings & AI Advisor Desktop/Mobile UI controls exist (Max 10 + full-width readable selected model layout)
    const settingsDesk = fs.readFileSync(path.join(__dirname, '../private_views/settings.html'), 'utf8');
    const settingsMob = fs.readFileSync(path.join(__dirname, '../private_views/settings_mobile.html'), 'utf8');
    const settingsJs = fs.readFileSync(path.join(__dirname, '../public/settings.js'), 'utf8');
    const advDesk = fs.readFileSync(path.join(__dirname, '../private_views/ai_advisor.html'), 'utf8');
    const advMob = fs.readFileSync(path.join(__dirname, '../private_views/ai_advisor_mobile.html'), 'utf8');
    const aiJs = fs.readFileSync(path.join(__dirname, '../public/ai_reports.js'), 'utf8');

    for (const id of ['stockLlmsConfigCard', 'stockLlmsSlotsContainer', 'stockLlmsCountBadge', 'btnRefreshAvailableAiModels']) {
      assert.ok(settingsDesk.includes(id), `settings.html missing ${id}`);
      assert.ok(settingsMob.includes(id), `settings_mobile.html missing ${id}`);
    }
    assert.ok(settingsDesk.includes('Max 10') && settingsMob.includes('Max 10'));
    assert.ok(settingsJs.includes('MAX_STOCK_LLM_SLOTS = 10'));
    assert.ok(settingsJs.includes('stock-llm-selected-name'));
    assert.ok(settingsJs.includes('matchesOpenRouterPattern'));
    assert.ok(settingsJs.includes('renderModelTagPillsHtml'));
    assert.ok(settingsJs.includes('stock-llm-pattern-filter'));
    assert.ok(settingsJs.includes('openrouter-tagged-model-list'));
    assert.ok(settingsJs.includes('loadStockAiModelsConfig'));
    assert.ok(settingsJs.includes('stock_analysis_llms'));

    // 6. Verify OpenRouter metadata enrichment: FREE / BATCH / SCONTO / cost per analysis / 1-5 adequacy score
    const { enrichModelCatalogEntry, scoreModelAdequacyForStockAnalysis } = require('../src/utils/aiModelsCatalog');
    const g3Batch = enrichModelCatalogEntry('openrouter', { id: 'google/gemini-3-flash-preview:batch', label: 'Gemini 3 Flash :batch' });
    assert.equal(g3Batch.isFree, false);
    assert.equal(g3Batch.isBatch, true);
    assert.equal(g3Batch.isDiscounted, true);
    assert.equal(g3Batch.discountPercent, 50);
    assert.ok(g3Batch.estimatedCostUsd > 0 && g3Batch.estimatedCostLabel.startsWith('~$'));
    assert.ok(g3Batch.adequacyScore >= 4 && g3Batch.adequacyScore <= 5);

    const freeModel = enrichModelCatalogEntry('openrouter', { id: 'nvidia/nemotron-3-ultra-550b-a55b:free', label: 'Nemotron Free' });
    assert.equal(freeModel.isFree, true);
    assert.equal(freeModel.isBatch, false);
    assert.equal(freeModel.isDiscounted, false);
    assert.equal(freeModel.estimatedCostUsd, 0);
    assert.equal(freeModel.estimatedCostLabel, '$0.00 (FREE)');
    assert.equal(freeModel.adequacyScore, 3);

    assert.equal(scoreModelAdequacyForStockAnalysis('openrouter', 'google/gemini-4-hydrogen:batch').score, 5);
    assert.equal(scoreModelAdequacyForStockAnalysis('openrouter', 'google/gemini-2.0-flash-lite-001').score, 1);

    // 7. Verify multi-tag simultaneous filtering & sorting in public/settings.js
    const vm = require('vm');
    const settingsSandbox = {
      window: {},
      document: { addEventListener: () => {}, getElementById: () => null },
      console,
      escapeHtml: (s) => String(s || '')
    };
    vm.runInNewContext(settingsJs, settingsSandbox);
    assert.ok(settingsJs.includes('stock-llm-sort-select'));
    assert.ok(settingsJs.includes('sortOpenRouterModels'));
    const sampleModels = [
      enrichModelCatalogEntry('openrouter', { id: 'google/gemini-3-flash-preview:batch', label: 'G3 Flash Batch' }),
      enrichModelCatalogEntry('openrouter', { id: 'google/gemini-4-hydrogen:batch', label: 'G4 Hydrogen Batch' }),
      enrichModelCatalogEntry('openrouter', { id: 'anthropic/claude-sonnet-5.5', label: 'Claude 5.5' }),
      enrichModelCatalogEntry('openrouter', { id: 'nvidia/nemotron-3-ultra-550b-a55b:free', label: 'Nemotron Free' })
    ];
    // Multi-filter BATCH + DISCOUNT + TOP matches the 3 paid batch models (excluding FREE)
    const batchTop = sampleModels.filter(m => settingsSandbox.matchesOpenRouterPattern(m, '', ['BATCH', 'DISCOUNT', 'TOP']));
    assert.equal(batchTop.length, 3);
    assert.equal(batchTop.some(m => m.isFree), false);
    // Multi-filter with pattern + single/multi tags
    const geminiBatch = sampleModels.filter(m => settingsSandbox.matchesOpenRouterPattern(m, 'gemini*', ['BATCH', 'TOP']));
    assert.equal(geminiBatch.length, 2);
    // Sorting: SCORE_DESC puts score 5 first (gemini-4-hydrogen:batch), COST_ASC puts FREE ($0) first then cheapest batch
    const byScore = settingsSandbox.sortOpenRouterModels(sampleModels, 'SCORE_DESC');
    assert.equal(byScore[0].adequacyScore, 5);
    const byCostAsc = settingsSandbox.sortOpenRouterModels(sampleModels, 'COST_ASC');
    assert.equal(byCostAsc[0].isFree, true);
    assert.equal(byCostAsc[1].id, 'google/gemini-3-flash-preview:batch');

    for (const id of ['watchlistLlmSelect', 'scheduleLlmSelect']) {
      assert.ok(advDesk.includes(id), `ai_advisor.html missing ${id}`);
      assert.ok(advMob.includes(id), `ai_advisor_mobile.html missing ${id}`);
    }
    assert.ok(advDesk.includes('max 10'));
    assert.ok(aiJs.includes('loadConfiguredStockLlms'));
    assert.ok(aiJs.includes('/api/ai/models'));
  });

  test('Legacy DB startup migration upgrades existing ai_reports without ticker/verdict columns and backfills data', () => {
    const Database = require('better-sqlite3');
    const LEGACY_DB = path.join(__dirname, 'test_legacy_ai_reports.db');
    for (const f of [LEGACY_DB, `${LEGACY_DB}-wal`, `${LEGACY_DB}-shm`]) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }

    try {
      const raw = new Database(LEGACY_DB);
      raw.exec(`
        CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE, password TEXT, role TEXT DEFAULT 'user');
        INSERT INTO users (username, password, role) VALUES ('admin', 'x', 'admin');
        CREATE TABLE ai_reports (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL,
          portfolio_id TEXT NOT NULL DEFAULT 'all',
          portfolio_name TEXT DEFAULT 'Tutti i Portafogli',
          report_type TEXT NOT NULL DEFAULT 'REPORT_SETTIMANALE',
          report_title TEXT NOT NULL,
          model TEXT NOT NULL,
          provider TEXT NOT NULL,
          prompt TEXT NOT NULL,
          content TEXT NOT NULL,
          metadata TEXT DEFAULT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );
        INSERT INTO ai_reports (user_id, portfolio_id, portfolio_name, report_type, report_title, model, provider, prompt, content)
        VALUES (1, 'watchlist', 'Watchlist (MSFT)', 'WATCHLIST_STOCK_ANALYSIS', 'Analisi AI MSFT (Growth)', 'gemini', 'gemini',
                'La categoria azionaria: **GROWTH**.', '**Sintesi Operativa / Rating:** **BUY** — Crescita cloud solida');
      `);
      raw.close();

      closeDb();
      const upgraded = initDb(LEGACY_DB);
      const row = upgraded.prepare("SELECT ticker, equity_category, verdict, verdict_summary FROM ai_reports WHERE report_type = 'WATCHLIST_STOCK_ANALYSIS'").get();
      assert.equal(row.ticker, 'MSFT');
      assert.equal(row.equity_category, 'GROWTH');
      assert.equal(row.verdict, 'BUY');
      assert.ok(row.verdict_summary.includes('Crescita cloud solida'));
    } finally {
      closeDb();
      initDb(TEST_DB);
      for (const f of [LEGACY_DB, `${LEGACY_DB}-wal`, `${LEGACY_DB}-shm`]) {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      }
    }
  });

  test('extractStockSensitivityScenarios maps Fair Value and % delta accurately even with extra EV/Equity Value columns (MELI Growth case)', () => {
    const vm = require('vm');
    const aiJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'ai_reports.js'), 'utf8');
    const sandbox = {
      window: {},
      document: { addEventListener: () => {}, getElementById: () => null },
      console,
      escapeHtml: (s) => String(s || ''),
      URLSearchParams
    };
    vm.runInNewContext(aiJs, sandbox);
    const { extractStockSensitivityScenarios, formatCompactDelta, renderCompactSensitivityMatrix } = sandbox.window.AiReportsController;

    const md7Col = `
#### 3. Valutazione al Prezzo Odierno ($ 1.509)
| Scenario | Assunzioni Chiave | Multiplo Target (EV/Sales) | EV Stimato | Equity Value | Fair Value Stimato | Scarto vs $ 1.509 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Bear Case (Stress)** | Rallentamento LatAm | 1,8x | $93,6 B | $84,8 B | $ 1.672 | +10,8% |
| **Base Case** | Esecuzione consenso | 2,5x | $141,3 B | $132,5 B | $ 2.613 | +73,2% |
| **Bull Case** | Espansione fintech | 3,5x | $206,5 B | $197,7 B | $ 3.898 | +158,3% |
`;
    const parsed7 = extractStockSensitivityScenarios(md7Col);
    assert.ok(parsed7 && parsed7.rows.length === 3);
    assert.equal(parsed7.referenceLabel, 'Scarto vs $ 1.509');
    assert.equal(parsed7.rows[0].multiple, '1,8x');
    assert.equal(parsed7.rows[0].fairValue, '$ 1.672');
    assert.equal(parsed7.rows[0].delta, '+10,8%');
    assert.equal(parsed7.rows[1].fairValue, '$ 2.613');
    assert.equal(parsed7.rows[1].delta, '+73,2%');

    const md6Col = `
| Scenario | Assunzioni | Multiplo Target | EV Stimato | Equity Value (Fair Value) | Scarto vs $ 1.509 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Bear Case** | Stress | 1,8x | $93,6 B | $84,8 B | -11,0% |
| **Base Case** | Base | 2,5x | $141,3 B | $132,5 B | +39,0% |
| **Bull Case** | Bull | 3,5x | $206,5 B | $197,7 B | +107,0% |
`;
    const parsed6 = extractStockSensitivityScenarios(md6Col);
    assert.ok(parsed6 && parsed6.rows.length === 3);
    assert.equal(parsed6.rows[0].fairValue, '$84,8 B');
    assert.equal(parsed6.rows[0].delta, '-11,0%');

    assert.equal(formatCompactDelta('$1.672 (+10,8%)'), '+10,8%');
    assert.equal(formatCompactDelta('(-12,4%)'), '-12,4%');
    assert.equal(formatCompactDelta('−59%'), '-59%');
    assert.equal(formatCompactDelta('–8%'), '-8%');
    assert.equal(formatCompactDelta('~-84%'), '-84%');
    assert.equal(formatCompactDelta('- ~19%'), '-19%');
    assert.equal(formatCompactDelta('~−92%'), '-92%');
    assert.equal(formatCompactDelta('(- 20%)'), '-20%');

    const html = renderCompactSensitivityMatrix(parsed7);
    assert.ok(html.includes('$ 1.672') && html.includes('+10,8%'));
    assert.ok(!html.includes('$93,6 B') && !html.includes('$84,8 B'));
  });

  test('OpenRouter cost optimization enforces reasoning.effort="medium", async flex service_tier with fallback, and minimum matrix tier warnings', async () => {
    const { buildOpenRouterRequestOptions, callOpenAiCompatibleChat } = require('../src/services/aiService');
    const { PROVIDER_CATALOG, evaluateStockAnalysisModelSuitability } = require('../src/utils/aiModelsCatalog');

    const ids = PROVIDER_CATALOG.openrouter.models.map(m => m.id);
    for (const expectedId of [
      'google/gemini-3-flash-preview',
      'google/gemini-4-hydrogen',
      'anthropic/claude-sonnet-5.5',
      'anthropic/claude-haiku-5.5'
    ]) {
      assert.ok(ids.includes(expectedId), `OpenRouter catalog missing ${expectedId}`);
    }

    const syncOpts = buildOpenRouterRequestOptions({ model: 'anthropic/claude-sonnet-5.5' });
    assert.deepEqual(syncOpts.reasoning, { effort: 'medium' });
    assert.equal(syncOpts.serviceTier, null);

    const asyncOpts = buildOpenRouterRequestOptions({ model: 'google/gemini-4-hydrogen', isAsyncSchedule: true });
    assert.deepEqual(asyncOpts.reasoning, { effort: 'medium' });
    assert.equal(asyncOpts.serviceTier, 'flex');

    const batchSuffixOpts = buildOpenRouterRequestOptions({ model: 'google/gemini-3-flash-preview:batch' });
    assert.equal(batchSuffixOpts.model, 'google/gemini-3-flash-preview');
    assert.equal(batchSuffixOpts.serviceTier, 'flex');

    // Minimum Matrix tier checks
    assert.equal(evaluateStockAnalysisModelSuitability('openrouter', 'anthropic/claude-haiku-5.5').ok, true);
    assert.equal(evaluateStockAnalysisModelSuitability('openrouter', 'google/gemini-3-flash-preview').ok, true);
    assert.equal(evaluateStockAnalysisModelSuitability('openai', 'gpt-4o-mini').ok, false);
    assert.equal(evaluateStockAnalysisModelSuitability('openrouter', 'meta-llama/llama-3.1-8b-instruct').ok, false);

    // Mocked fetch verifying service_tier + reasoning fallback cascade
    const origFetch = global.fetch;
    const sentPayloads = [];
    try {
      global.fetch = async (_url, opts) => {
        const body = JSON.parse(opts.body);
        sentPayloads.push(body);
        if (body.service_tier === 'flex') {
          return { ok: false, status: 400, text: async () => '{"error":"flex tier unavailable"}' };
        }
        return {
          ok: true,
          json: async () => ({ model: body.model, choices: [{ message: { content: 'OK Matrix' } }] })
        };
      };
      const reply = await callOpenAiCompatibleChat({
        provider: 'openrouter',
        baseUrl: 'https://openrouter.ai/api/v1',
        apiKey: 'sk-or-v1-test',
        model: 'google/gemini-4-hydrogen',
        messages: [{ role: 'user', content: 'test' }],
        isAsyncSchedule: true
      });
      assert.equal(reply.text, 'OK Matrix');
      assert.equal(sentPayloads.length, 2);
      assert.equal(sentPayloads[0].service_tier, 'flex');
      assert.deepEqual(sentPayloads[0].reasoning, { effort: 'medium' });
      assert.equal(sentPayloads[1].service_tier, undefined);
      assert.deepEqual(sentPayloads[1].reasoning, { effort: 'medium' });
      assert.equal(sentPayloads[0].max_tokens, 10000);
      assert.equal(buildOpenRouterRequestOptions({ maxTokens: 65536 }).maxTokens, 12000);

      // Verify HTTP 402 credit cap retry lowers max_tokens smoothly
      const payloads402 = [];
      global.fetch = async (_url, opts) => {
        const body = JSON.parse(opts.body);
        payloads402.push(body);
        if (body.max_tokens > 7000) {
          return {
            ok: false,
            status: 402,
            clone() { return this; },
            text: async () => '{"error":{"message":"You requested up to 10000 tokens, but can only afford 6800."}}'
          };
        }
        return {
          ok: true,
          json: async () => ({ model: body.model, choices: [{ message: { content: 'OK Budget' } }] })
        };
      };
      const reply402 = await callOpenAiCompatibleChat({
        provider: 'openrouter',
        baseUrl: 'https://openrouter.ai/api/v1',
        apiKey: 'sk-or-v1-test',
        model: 'anthropic/claude-sonnet-5.5',
        messages: [{ role: 'user', content: 'test' }]
      });
      assert.equal(reply402.text, 'OK Budget');
      assert.equal(payloads402.length, 2);
      assert.equal(payloads402[0].max_tokens, 10000);
      assert.equal(payloads402[1].max_tokens, 6650);
    } finally {
      global.fetch = origFetch;
    }
  });

  test('ADR / Dual-currency normalization converts financialCurrency (CNY/DKK) to trading currency or labels mixed accounting currency safely', () => {
    const { normalizeAdrFinancialCurrencies } = require('../src/services/yahooFinance');

    // Case 1: BABA (USD price/marketCap, CNY financial statements, FX = 0.14)
    const babaRaw = {
      ticker: 'BABA',
      currency: 'USD',
      financialCurrency: 'CNY',
      currentPrice: 84.0,
      trailingPE: 12.0,
      marketCap: 200e9,
      enterpriseValue: 180e9, // mixed/corrupted by Yahoo un-converted CNY cash/debt
      totalRevenue: 980e9,
      ebitda: 170e9,
      netIncome: 110e9,
      totalCash: 550e9,
      totalDebt: 210e9,
      freeCashflow: 140e9,
      operatingCashflow: 180e9,
      trailingEps: 7.0, // already in USD (84 / 12 = 7.0)
      sharesOutstanding: 2.38e9,
      latestQuarter: { quarter: '3Q2026', revenue: 240e9, earnings: 30e9, epsActual: 1.9, epsEstimate: 1.8 },
      revenueHistory: [{ year: 2025, revenue: 940e9, earnings: 100e9, profitMargin: 10.6 }]
    };

    const babaNorm = normalizeAdrFinancialCurrencies(babaRaw, 0.14);
    assert.equal(babaNorm.fxNormalized, true);
    assert.equal(babaNorm.currency, 'USD');
    assert.equal(babaNorm.financialCurrency, 'CNY');
    assert.ok(Math.abs(babaNorm.totalRevenue - 137.2e9) < 1e6);
    assert.ok(Math.abs(babaNorm.freeCashflow - 19.6e9) < 1e6);
    assert.equal(babaNorm.trailingEps, 7.0, 'ADR USD EPS should not be double-converted');
    // Recomputed coherent EV = 200B + (210B*0.14) - (550B*0.14) = 200B + 29.4B - 77B = 152.4B
    assert.ok(Math.abs(babaNorm.enterpriseValue - 152.4e9) < 1e6);
    assert.ok(Math.abs(babaNorm.priceToSales - 1.46) < 0.02);

    const babaPrompt = buildWatchlistStockAnalysisPrompt({
      ticker: 'BABA',
      name: 'Alibaba Group Holding',
      currency: 'USD',
      sector: 'Consumer Cyclical',
      industry: 'Internet Retail',
      country: 'China',
      equityCategory: 'VALUE',
      equityCategorySource: 'AUTO',
      fundamentals: babaNorm,
      priceContext: { currentPrice: 84, previousClose: 83, dayChangePercent: 1.2 },
      historicalPeriods: {},
      quotesCount: 120
    }).prompt;
    assert.ok(babaPrompt.includes('Valuta Bilancio: CNY convertita in USD'));
    assert.ok(babaPrompt.includes('137.20 B'));

    // Case 2: NOV.DE offline without FX rate -> labels DKK explicitly instead of € and guards mixed ratios
    const novMismatch = normalizeAdrFinancialCurrencies({
      ticker: 'NOV.DE',
      currency: 'EUR',
      financialCurrency: 'DKK',
      currentPrice: 80.0,
      marketCap: 350e9,
      enterpriseValue: 355e9,
      totalRevenue: 290e9,
      ebitda: 135e9,
      netIncome: 95e9,
      totalCash: 25e9,
      totalDebt: 50e9,
      freeCashflow: 75e9,
      operatingCashflow: 110e9,
      revenueHistory: [{ year: 2025, revenue: 290e9, earnings: 95e9, profitMargin: 32.7 }]
    }, null);
    assert.equal(novMismatch.fxNormalized, false);
    assert.equal(novMismatch.currencyMismatchWarning, true);

    const novPrompt = buildWatchlistStockAnalysisPrompt({
      ticker: 'NOV.DE',
      name: 'Novo Nordisk A/S',
      currency: 'EUR',
      sector: 'Healthcare',
      industry: 'Drug Manufacturers - General',
      country: 'Denmark',
      equityCategory: 'GARP_QUALITY',
      equityCategorySource: 'AUTO',
      fundamentals: novMismatch,
      priceContext: { currentPrice: 80, previousClose: 79, dayChangePercent: 1.26 },
      historicalPeriods: {},
      quotesCount: 120
    }).prompt;
    assert.ok(novPrompt.includes('DKK 290.00 B'));
    assert.ok(novPrompt.includes('N/A (valuta mista EUR/DKK)'));
    assert.ok(novPrompt.includes('Valuta Quotazione (EUR) ≠ Valuta Bilancio (DKK)'));
  });

  test('Multiple analyses per asset, clickable table headers (date/time + LLM), and OpenRouter Batch reservation -> completion lifecycle', async () => {
    const vm = require('vm');
    const db = getDb();
    const { setSetting } = require('../src/db');
    const { pollPendingBatchJobs } = require('../src/services/aiStockSchedulerService');

    setSetting(1, 'openrouter_api_key', 'sk-or-v1-batch-test-key', true);
    setSetting(1, 'stock_analysis_llms', JSON.stringify([
      { provider: 'openrouter', model: 'google/gemini-3-flash-preview', label: 'Gemini 3 Flash Preview' },
      { provider: 'gemini', model: 'gemini-flash-latest', label: 'Gemini Flash Latest' }
    ]), false);

    // Clear prior MU analyses and seed 2 analyses for MU with different models/timestamps
    db.prepare(`DELETE FROM ai_reports WHERE ticker = 'MU' AND report_type = 'WATCHLIST_STOCK_ANALYSIS'`).run();
    const sampleMd = (mult, fv, dlt) => `
| Scenario | Assunzioni | Multiplo | Fair Value Stimato | Scarto vs $ 76,15 |
| :--- | :--- | :--- | :--- | :--- |
| **Bear Case** | Stress | ${mult[0]} | ${fv[0]} | ${dlt[0]} |
| **Base Case** | Base | ${mult[1]} | ${fv[1]} | ${dlt[1]} |
| **Bull Case** | Bull | ${mult[2]} | ${fv[2]} | ${dlt[2]} |
`;
    db.prepare(`
      INSERT INTO ai_reports (user_id, portfolio_id, portfolio_name, report_type, report_title, ticker, equity_category, verdict, verdict_summary, model, provider, prompt, content, created_at)
      VALUES
        (1, 'watchlist', 'Watchlist (MU)', 'WATCHLIST_STOCK_ANALYSIS', 'Analisi AI MU (Ciclico)', 'MU', 'CICLICO', 'BUY', 'Multiplo conservativo', 'google/gemini-3-flash-preview', 'openrouter', 'prompt1', ?, '2026-12-22 20:10:00'),
        (1, 'watchlist', 'Watchlist (MU)', 'WATCHLIST_STOCK_ANALYSIS', 'Analisi AI MU (Ciclico)', 'MU', 'CICLICO', 'HOLD', 'Secondo parere', 'anthropic/claude-sonnet-5.5', 'openrouter', 'prompt2', ?, '2026-12-22 21:15:00')
    `).run(
      sampleMd(['0,9x', '1,4x', '2,0x'], ['$ 58,3', '$ 86,4', '$ 120,2'], ['-23,4%', '+13,5%', '+57,9%']),
      sampleMd(['1,0x', '1,5x', '2,1x'], ['$ 60,0', '$ 90,0', '$ 125,0'], ['-21,2%', '+18,2%', '+64,1%'])
    );

    const origFetch = global.fetch;
    let submittedBatchCustomId = null;
    try {
      global.fetch = async (url, opts = {}) => {
        const u = String(url);
        if (u.startsWith('http://127.0.0.1:')) {
          return origFetch(url, opts);
        }
        if (u === 'https://openrouter.ai/api/v1/batches' && String(opts.method || 'GET').toUpperCase() === 'POST') {
          const parsed = JSON.parse(opts.body);
          assert.equal(parsed.endpoint, '/v1/chat/completions');
          submittedBatchCustomId = parsed.requests[0].custom_id;
          assert.match(submittedBatchCustomId, /^[a-z0-9][a-z0-9_-]{0,63}$/, 'Batch custom_id must conform to OpenRouter [a-z0-9_-] lowercase pattern');
          return {
            ok: true,
            json: async () => ({ id: 'or_batch_xyz_123', status: 'validating' })
          };
        }
        if (u.includes('https://openrouter.ai/api/v1/batches/or_batch_xyz_123')) {
          return {
            ok: true,
            json: async () => ({
              id: 'or_batch_xyz_123',
              status: 'completed',
              results: [
                {
                  custom_id: submittedBatchCustomId,
                  response: {
                    body: {
                      choices: [{
                        message: {
                          content: `**Rating Operativo:** **ACCUMULATE** — Completato da Batch\n${sampleMd(['0,9x', '1,4x', '2,0x'], ['$ 58,3', '$ 86,4', '$ 120,2'], ['-23,4%', '+13,5%', '+57,9%'])}`
                        }
                      }]
                    }
                  }
                }
              ]
            })
          };
        }
        throw new Error(`Unexpected external fetch: ${u}`);
      };

      // Submit Batch request for MU
      const schedRes = await fetch(`${baseUrl}/api/ai/watchlist-schedules`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({
          mode: 'SINGLE',
          ticker: 'MU',
          provider: 'openrouter',
          model: 'google/gemini-3-flash-preview',
          useBatch: true,
          executionMode: 'BATCH'
        })
      });
      assert.equal(schedRes.status, 201);
      const schedData = await schedRes.json();
      assert.equal(schedData.executionMode, 'OPENROUTER_BATCH');
      assert.equal(schedData.batchJob.external_batch_id, 'or_batch_xyz_123');

      // History endpoint exposes both completed MU analyses + the 1 reserved Batch entry
      const repRes = await origFetch(`${baseUrl}/api/ai/reports?reportType=WATCHLIST_STOCK_ANALYSIS&ticker=MU`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      const repData = await repRes.json();
      assert.equal(repData.reports.length, 2);
      assert.ok(Array.isArray(repData.reservedBatchAnalyses) && repData.reservedBatchAnalyses.length === 1);
      assert.equal(repData.reservedBatchAnalyses[0].reservationType, 'BATCH');
      assert.equal(repData.reservedBatchAnalyses[0].externalBatchId, 'or_batch_xyz_123');

      // Render in frontend controller VM and verify grouped multi-analysis + reserved table markup & click handler wiring
      const aiJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'ai_reports.js'), 'utf8');
      const listEl = {
        innerHTML: '',
        querySelectorAll: () => []
      };
      const countEl = { textContent: '' };
      const sandbox = {
        window: {},
        document: {
          addEventListener: () => {},
          getElementById: (id) => {
            if (id === 'stockAnalysesHistoryList') return listEl;
            if (id === 'stockAnalysesHistoryCount') return countEl;
            return null;
          }
        },
        console,
        escapeHtml: (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
        URLSearchParams
      };
      vm.runInNewContext(aiJs, sandbox);
      sandbox.window.AiReportsController.renderStockAnalysesHistory(repData.reports, repData.reservedBatchAnalyses);
      assert.equal(countEl.textContent, '3');
      assert.ok(listEl.innerHTML.includes('data-stock-ticker-group="MU"'));
      assert.ok(listEl.innerHTML.includes('2 analisi + 1 batch'));
      assert.ok(listEl.innerHTML.includes('stock-history-reserved-card'));
      assert.ok(listEl.innerHTML.includes('BATCH'));
      assert.ok(listEl.innerHTML.includes('22/12/2026'));
      assert.ok(listEl.innerHTML.includes('>BUY<') && listEl.innerHTML.includes('>HOLD<'));
      assert.equal(sandbox.window.AiReportsController.formatCompactStockDate('2026-12-22 21:15:00'), '22/12/2026');
      assert.ok(sandbox.window.AiReportsController.getCompactVerdictBadge('STRONG BUY').includes('SBUY'));
      assert.ok(sandbox.window.AiReportsController.getCompactVerdictBadge('ACCUMULATE').includes('ACC'));
      assert.ok(listEl.innerHTML.includes('or_batch_xyz_123'));
      assert.ok(listEl.innerHTML.includes('gemini-3-flash-preview'));
      assert.ok(listEl.innerHTML.includes('claude-sonnet-5.5'));
      assert.ok(listEl.innerHTML.includes('data-report-id'));

      // Live in-progress Fair Value table renders immediately when a stock analysis starts
      sandbox.window.AiReportsController.renderStockAnalysesHistory([], [{
        reservationId: 'live-MU-1',
        reservationType: 'LIVE',
        ticker: 'MU',
        equity_category: 'CICLICO',
        model: 'google/gemini-4-hydrogen',
        provider: 'openrouter',
        status: 'IN CORSO',
        progressPct: 45,
        progressText: 'Elaborazione fondamentali & trimestrale...',
        created_at: '2026-12-22 22:50:00',
        currentPrice: 76.15,
        currency: 'USD'
      }]);
      assert.ok(listEl.innerHTML.includes('live-progress-bar'));
      assert.ok(listEl.innerHTML.includes('45%'));
      assert.ok(listEl.innerHTML.includes('Elaborazione fondamentali'));
      assert.ok(listEl.innerHTML.includes('gemini-4-hydrogen'));
      assert.ok(listEl.innerHTML.includes('vs $ 76,15'));

      // Poll completion -> 3rd analysis archived into ai_reports, reservation clears
      const pollRes = await pollPendingBatchJobs({ dbInstance: db, userId: 1 });
      assert.equal(pollRes.completed, 1);
      assert.equal(pollRes.archivedReports, 1);

      const repAfterRes = await origFetch(`${baseUrl}/api/ai/reports?reportType=WATCHLIST_STOCK_ANALYSIS&ticker=MU`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      const repAfterData = await repAfterRes.json();
      assert.equal(repAfterData.reports.length, 3);
      assert.equal(repAfterData.reservedBatchAnalyses.length, 0);
      assert.equal(repAfterData.reports[0].verdict, 'ACCUMULATE');

      // Single-asset PDF export button renders on asset group and builds multi-analysis PDF HTML with date & LLM
      sandbox.window.AiReportsController.renderStockAnalysesHistory(repAfterData.reports, []);
      assert.ok(listEl.innerHTML.includes('btn-export-asset-pdf') && listEl.innerHTML.includes('data-ticker="MU"'));
      const pdfHtml = sandbox.window.AiReportsController.buildAssetAnalysesPdfHtml('MU', repAfterData.reports);
      assert.ok(pdfHtml.includes('Dossier Analisi MU'));
      assert.ok(pdfHtml.includes('Totale analisi incluse: <strong>3</strong>'));
      assert.ok(pdfHtml.includes('Data / Ora:') && pdfHtml.includes('LLM utilizzato:'));
      assert.ok(pdfHtml.includes('google/gemini-3-flash-preview') && pdfHtml.includes('anthropic/claude-sonnet-5.5'));
    } finally {
      global.fetch = origFetch;
      // Restore default 1-slot stock_analysis_llms for subsequent assertions
      setSetting(1, 'stock_analysis_llms', JSON.stringify([{ provider: 'gemini', model: 'gemini-flash-latest', label: 'Google Gemini Flash Latest' }]), false);
    }
  });

  test('OpenRouter cost & discount monitor tracks Flex vs Standard fallback, Batch -50%, account credits, and /generation verification', async () => {
    const db = getDb();
    const {
      classifyOpenRouterDiscount,
      estimateStandardCostForModel,
      fetchOpenRouterAccountSummary,
      recordOpenRouterTransaction,
      verifyAndRefreshTransaction,
      getOpenRouterUsageStats
    } = require('../src/services/openrouterMonitorService');
    const { saveWatchlistStockReport } = require('../src/services/aiStockSchedulerService');
    const { setSetting } = require('../src/db');

    // 1. Discount classification: Flex served vs silent fallback to Standard vs Batch -50%
    const stdEst = estimateStandardCostForModel({
      model: 'google/gemini-3-flash-preview',
      promptTokens: 3000,
      completionTokens: 4000
    });
    assert.ok(stdEst > 0.01 && stdEst < 0.02); // (3000*0.5 + 4000*3.0)/1e6 = 0.0135

    const flexConfirmed = classifyOpenRouterDiscount({
      requestedModel: 'google/gemini-3-flash-preview:batch',
      servedModel: 'google/gemini-3-flash-preview',
      requestedTier: 'flex',
      servedTier: 'flex',
      serviceTierFallback: false,
      operationType: 'STOCK_ANALYSIS',
      costUsd: 0.00675,
      standardEstimatedCostUsd: stdEst
    });
    assert.equal(flexConfirmed.isDiscounted, true);
    assert.equal(flexConfirmed.servedTier, 'flex');
    assert.equal(flexConfirmed.savingsPct, 50);

    const silentFallback = classifyOpenRouterDiscount({
      requestedModel: 'google/gemini-3-flash-preview:batch',
      servedModel: 'google/gemini-3-flash-preview',
      requestedTier: 'flex',
      servedTier: 'default',
      serviceTierFallback: true,
      operationType: 'STOCK_ANALYSIS',
      costUsd: 0.0135,
      standardEstimatedCostUsd: stdEst
    });
    assert.equal(silentFallback.isDiscounted, false);
    assert.equal(silentFallback.servedTier, 'standard');
    assert.ok(silentFallback.discountNote.includes('Tariffa Standard'));

    // 2. saveWatchlistStockReport persists OpenRouter cost & discount telemetry in both ai_reports & openrouter_transactions
    const savedDiscounted = saveWatchlistStockReport({
      dbInstance: db,
      userId: 1,
      ticker: 'MU',
      result: {
        provider: 'openrouter',
        model: 'google/gemini-3-flash-preview',
        requestedModel: 'google/gemini-3-flash-preview:batch',
        equityCategory: 'CICLICO',
        equityCategorySource: 'AUTO',
        styleLabel: 'Ciclico',
        prompt: 'p',
        message: '#### 5. Verdetto Finale\n- **Rating Operativo:** **BUY** — Sottovalutato mid-cycle.',
        telemetry: {
          generationId: 'gen-flex-verify-001',
          model: 'google/gemini-3-flash-preview',
          requestedModel: 'google/gemini-3-flash-preview:batch',
          upstreamProvider: 'Google AI Studio',
          requestedServiceTier: 'flex',
          servedServiceTier: 'flex',
          serviceTierFallback: false,
          latencyMs: 2450,
          usage: {
            prompt_tokens: 3000,
            completion_tokens: 4000,
            total_tokens: 7000,
            cost: 0.00675,
            completion_tokens_details: { reasoning_tokens: 800 }
          }
        }
      },
      stockContext: { equityCategory: 'CICLICO', currency: 'USD', priceContext: { currentPrice: 100 } },
      openrouterContext: { operationType: 'STOCK_ANALYSIS', requestedModel: 'google/gemini-3-flash-preview:batch' }
    });
    assert.ok(savedDiscounted.openrouterUsage);
    assert.equal(savedDiscounted.openrouterUsage.isDiscounted, true);
    assert.equal(savedDiscounted.openrouterUsage.costUsd, 0.00675);

    // Record a silent-fallback standard transaction (unverified initially with missing cost, then verified via /generation)
    const fallbackTx = recordOpenRouterTransaction({
      dbInstance: db,
      userId: 1,
      ticker: 'MSFT',
      operationType: 'STOCK_ANALYSIS',
      requestedModel: 'google/gemini-4-hydrogen:batch',
      telemetry: {
        generationId: 'gen-std-fallback-002',
        model: 'google/gemini-4-hydrogen',
        requestedServiceTier: 'flex',
        servedServiceTier: 'default',
        serviceTierFallback: true,
        usage: { prompt_tokens: 2000, completion_tokens: 3000, total_tokens: 5000 }
      }
    });
    assert.equal(fallbackTx.summary.status, 'PENDING_VERIFICATION');
    assert.equal(fallbackTx.summary.isDiscounted, false);

    // Mock OpenRouter endpoints for account credits + /generation verification + API monitor route
    setSetting(1, 'openrouter_api_key', 'sk-or-test-monitor-key-9999', true);
    const origFetch = global.fetch;
    global.fetch = async (url, opts) => {
      const u = String(url);
      if (u.startsWith('https://openrouter.ai/api/v1/key')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              label: 'FolioTrack Prod Key',
              is_free_tier: false,
              usage: 14.52,
              usage_daily: 0.0425,
              usage_weekly: 0.35,
              usage_monthly: 1.85,
              limit: 25.0,
              limit_remaining: 10.48,
              limit_reset: 'monthly'
            }
          })
        };
      }
      if (u.startsWith('https://openrouter.ai/api/v1/credits')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: { total_credits: 50.0, total_usage: 14.52 }
          })
        };
      }
      if (u.includes('openrouter.ai/api/v1/generation?id=gen-std-fallback-002')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              id: 'gen-std-fallback-002',
              model: 'google/gemini-4-hydrogen',
              provider_name: 'Google Vertex',
              total_cost: 0.0255,
              native_tokens_prompt: 2000,
              native_tokens_completion: 3000,
              native_tokens_reasoning: 600
            }
          })
        };
      }
      return origFetch(url, opts);
    };

    try {
      const acctSummary = await fetchOpenRouterAccountSummary({ apiKey: 'sk-or-test-monitor-key-9999', forceRefresh: true });
      assert.equal(acctSummary.reachable, true);
      assert.equal(acctSummary.keyInfo.usageDailyUsd, 0.0425);
      assert.equal(acctSummary.creditsInfo.creditsRemainingUsd, 35.48);

      // Verify transaction against mocked /api/v1/generation
      const verRes = await origFetch(`${baseUrl}/api/ai/openrouter/transactions/${fallbackTx.transaction.id}/verify`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` }
      });
      assert.equal(verRes.status, 200);
      const verData = await verRes.json();
      assert.equal(verData.updated, true);
      assert.equal(verData.transaction.costUsd, 0.0255);
      assert.equal(verData.transaction.upstreamProvider, 'Google Vertex');
      assert.equal(verData.transaction.isDiscounted, false);

      // Query monitor endpoint
      const monRes = await origFetch(`${baseUrl}/api/ai/openrouter/monitor?refresh=1`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      assert.equal(monRes.status, 200);
      const monData = await monRes.json();
      assert.equal(monData.success, true);
      assert.ok(monData.summary.discountedCount >= 1);
      assert.ok(monData.summary.standardCount >= 1);
      assert.ok(monData.summary.totalCostUsd >= 0.032);
      assert.ok(monData.transactions.some(t => t.generationId === 'gen-flex-verify-001' && t.isDiscounted === true));
      assert.ok(monData.transactions.some(t => t.generationId === 'gen-std-fallback-002' && t.isDiscounted === false));

      // Verify report detail endpoint includes openrouterUsage
      const singleRepRes = await origFetch(`${baseUrl}/api/ai/reports/${savedDiscounted.reportId}`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      const singleRepData = await singleRepRes.json();
      assert.ok(singleRepData.report.openrouterUsage);
      assert.equal(singleRepData.report.openrouterUsage.costUsd, 0.00675);
      assert.equal(singleRepData.report.openrouterUsage.isDiscounted, true);

      // Verify Desktop & Mobile HTML include monitor section and viewer telemetry container
      const deskHtml = fs.readFileSync(path.join(__dirname, '../private_views/ai_advisor.html'), 'utf8');
      const mobHtml = fs.readFileSync(path.join(__dirname, '../private_views/ai_advisor_mobile.html'), 'utf8');
      const sidebarHtml = fs.readFileSync(path.join(__dirname, '../private_views/partials/sidebar_partial.html'), 'utf8');
      const toolsHtml = fs.readFileSync(path.join(__dirname, '../private_views/tools.html'), 'utf8');
      const toolsMobHtml = fs.readFileSync(path.join(__dirname, '../private_views/tools_mobile.html'), 'utf8');
      const settingsHtml = fs.readFileSync(path.join(__dirname, '../private_views/settings.html'), 'utf8');
      for (const html of [deskHtml, mobHtml]) {
        assert.ok(html.includes('id="openrouterMonitorSection"'));
        assert.ok(html.includes('id="openrouterTransactionsContainer"'));
        assert.ok(html.includes('id="viewerOpenRouterTelemetryBox"'));
      }
      for (const navHtml of [sidebarHtml, toolsHtml, toolsMobHtml, settingsHtml]) {
        assert.ok(navHtml.includes('/ai-advisor-openrouter'), 'Navigation/menu must link to /ai-advisor-openrouter');
      }

      // Verify frontend compact card renders OpenRouter cost/discount badge and monitor table
      const vm = require('vm');
      const aiJs = fs.readFileSync(path.join(__dirname, '../public/ai_reports.js'), 'utf8');
      const listEl = { innerHTML: '', querySelectorAll: () => [] };
      const countEl = { textContent: '' };
      const gridEl = { innerHTML: '' };
      const txEl = { innerHTML: '', querySelectorAll: () => [] };
      const remBadge = { textContent: '' };
      const todayBadge = { textContent: '' };
      const ratioBadge = { textContent: '', className: '' };
      const savBadge = { textContent: '' };
      const sandbox = {
        window: {},
        document: {
          addEventListener: () => {},
          getElementById: (id) => {
            if (id === 'stockAnalysesHistoryList') return listEl;
            if (id === 'stockAnalysesHistoryCount') return countEl;
            if (id === 'openrouterAccountCardsGrid') return gridEl;
            if (id === 'openrouterTransactionsContainer') return txEl;
            if (id === 'orMonRemainingBadge') return remBadge;
            if (id === 'orMonTodayBadge') return todayBadge;
            if (id === 'orMonDiscountRatioBadge') return ratioBadge;
            if (id === 'orMonSavingsBadge') return savBadge;
            return null;
          }
        },
        console,
        escapeHtml: (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
        URLSearchParams
      };
      vm.runInNewContext(aiJs, sandbox);
      sandbox.window.AiReportsController.renderOpenRouterMonitor(monData);
      assert.ok(remBadge.textContent.includes('$35.48'));
      assert.ok(todayBadge.textContent.includes('$0.0425'));
      assert.ok(txEl.innerHTML.includes('Google AI Studio'));
      assert.ok(txEl.innerHTML.includes('Google Vertex'));
      const badgeHtml = sandbox.window.AiReportsController.getCompactOpenRouterCostBadge(singleRepData.report.openrouterUsage);
      assert.ok(badgeHtml.includes('$0.0067') && badgeHtml.includes('-50%'));
      const statsCheck = getOpenRouterUsageStats({ dbInstance: db, userId: 1 });
      assert.ok(statsCheck.summary.totalCount >= 2);
    } finally {
      global.fetch = origFetch;
      setSetting(1, 'openrouter_api_key', '', true);
    }
  });

  test('Anthropic :batch models enforce /v1/batches (no silent sync Flex/Standard downgrade) and expose pricing/syncFlex flags', async () => {
    const db = getDb();
    const { evaluateBatchModeSupport, lookupStandardOpenRouterPricing } = require('../src/utils/aiModelsCatalog');
    const { submitWatchlistBatchJob } = require('../src/services/aiStockSchedulerService');
    const { estimateStandardCostForModel } = require('../src/services/openrouterMonitorService');

    const anthropicSupport = evaluateBatchModeSupport('openrouter', 'anthropic/claude-sonnet-5.6:batch');
    assert.equal(anthropicSupport.supported, true);
    assert.equal(anthropicSupport.supportsSyncFlex, false);
    assert.equal(anthropicSupport.normalizedModel, 'anthropic/claude-sonnet-5.6');

    const geminiSupport = evaluateBatchModeSupport('openrouter', 'google/gemini-3-flash-preview:batch');
    assert.equal(geminiSupport.supported, true);
    assert.equal(geminiSupport.supportsSyncFlex, true);

    const p56 = lookupStandardOpenRouterPricing('anthropic/claude-sonnet-5.6');
    assert.ok(p56 && p56.promptPer1M === 2.00 && p56.completionPer1M === 10.00);
    // Match real token count reported by user (In: 6153, Out: 6485)
    const stdCost56 = estimateStandardCostForModel({ model: 'anthropic/claude-sonnet-5.6', promptTokens: 6153, completionTokens: 6485 });
    assert.ok(Math.abs(stdCost56 - 0.077156) < 0.0001);

    // If OpenRouter /batches returns 400 on an explicit :batch model, fail explicitly instead of silently falling back to full-price sync completions
    let thrownErr = null;
    try {
      await submitWatchlistBatchJob({
        dbInstance: db,
        userId: 1,
        tickers: ['MU'],
        provider: 'openrouter',
        model: 'anthropic/claude-sonnet-5.6:batch',
        apiKey: 'sk-or-test-key',
        fetchFn: async () => ({
          ok: false,
          status: 400,
          text: async () => JSON.stringify({ error: { message: 'Model batch limit or validation error' } })
        })
      });
    } catch (e) {
      thrownErr = e;
    }
    assert.ok(thrownErr && /OpenRouter Batch API \(400\)/.test(thrownErr.message));
  });

  test('Single-asset Complete PDF export includes audited inputSnapshot with yF/Finviz/DB/Calc sources, full AI prompt, and full AI output', async () => {
    const db = getDb();
    const {
      buildWatchlistStockContext,
      buildWatchlistStockAnalysisPrompt,
      extractInputSnapshotFromPromptText
    } = require('../src/utils/watchlistAiPrompt');
    const { saveWatchlistStockReport } = require('../src/services/aiStockSchedulerService');

    const ctx = await buildWatchlistStockContext({ dbInstance: db, ticker: 'MU', skipLive: true });
    const built = buildWatchlistStockAnalysisPrompt(ctx);
    assert.ok(built.inputSnapshot && Array.isArray(built.inputSnapshot.sections) && built.inputSnapshot.sections.length === 4);
    assert.ok(built.inputSnapshot.sourcesLegend.some(s => s.code === 'yF'));
    assert.ok(built.inputSnapshot.sourcesLegend.some(s => s.code === 'Finviz'));
    assert.ok(built.inputSnapshot.sourcesLegend.some(s => s.code === 'DB'));

    const saved = saveWatchlistStockReport({
      dbInstance: db,
      userId: 1,
      ticker: 'MU',
      result: {
        provider: 'openrouter',
        model: 'google/gemini-3-flash-preview',
        equityCategory: built.equityCategory,
        equityCategorySource: built.equityCategorySource,
        styleLabel: built.styleLabel,
        prompt: built.prompt,
        inputSnapshot: built.inputSnapshot,
        message: '#### 5. Verdetto Finale & Sintesi Operativa\n- **Rating Operativo:** **BUY** — Analisi completa test.'
      },
      stockContext: ctx
    });

    const singleRes = await fetch(`${baseUrl}/api/ai/reports/${saved.reportId}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(singleRes.status, 200);
    const singleData = await singleRes.json();
    assert.ok(singleData.report.inputSnapshot && singleData.report.inputSnapshot.sections.length === 4);
    assert.ok(singleData.report.prompt.includes('DATI IN INGRESSO'));

    // Also test legacy reconstruction from prompt text when metadata.inputSnapshot is absent
    const legacySnap = extractInputSnapshotFromPromptText(built.prompt, { ticker: 'MU', created_at: '2026-12-23' });
    assert.ok(legacySnap && legacySnap.sections.length >= 3);
    assert.ok(JSON.stringify(legacySnap).includes('yF'));

    // Verify Desktop & Mobile HTML include both Standard & Complete PDF viewer buttons
    const deskHtml = fs.readFileSync(path.join(__dirname, '../private_views/ai_advisor.html'), 'utf8');
    const mobHtml = fs.readFileSync(path.join(__dirname, '../private_views/ai_advisor_mobile.html'), 'utf8');
    for (const html of [deskHtml, mobHtml]) {
      assert.ok(html.includes('id="viewerPrintBtn"'));
      assert.ok(html.includes('id="viewerCompletePdfBtn"'));
    }

    // Verify frontend builds complete PDF HTML vs standard PDF HTML cleanly
    const vm = require('vm');
    const aiJs = fs.readFileSync(path.join(__dirname, '../public/ai_reports.js'), 'utf8');
    const sandbox = {
      window: {},
      document: { addEventListener: () => {}, getElementById: () => null },
      console,
      escapeHtml: (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
      URLSearchParams
    };
    vm.runInNewContext(aiJs, sandbox);

    const completeHtml = sandbox.window.AiReportsController.buildSingleReportCompletePdfHtml(singleData.report, { includeInputsAndPrompt: true });
    assert.ok(completeHtml.includes('1. Dati di Input &amp; Fonti di Provenienza'));
    assert.ok(completeHtml.includes('[yF]') && completeHtml.includes('[Finviz]') && completeHtml.includes('[DB]') && completeHtml.includes('[Calc]'));
    assert.ok(completeHtml.includes('2. Prompt IA Completo Inviato al Modello'));
    assert.ok(completeHtml.includes('3. Output Completo dell\'Analisi IA'));
    assert.ok(completeHtml.includes('MU'));

    const standardHtml = sandbox.window.AiReportsController.buildSingleReportCompletePdfHtml(singleData.report, { includeInputsAndPrompt: false });
    assert.ok(!standardHtml.includes('1. Dati di Input'));
    assert.ok(!standardHtml.includes('2. Prompt IA Completo'));
    assert.ok(standardHtml.includes('Output Completo dell\'Analisi IA'));
  });

  test('Asset prompt versioning initializes Growth_v1/Value_v1..., auto-increments on template change, persists in DB/API and renders pills in Fair Value cards, viewer modal, and all PDFs', async () => {
    const db = getDb();
    const {
      formatPromptVersionTag,
      computePromptTemplateSignature,
      resolvePromptVersion,
      buildWatchlistStockContext,
      buildWatchlistStockAnalysisPrompt
    } = require('../src/utils/watchlistAiPrompt');
    const { saveWatchlistStockReport, createOrQueueStockSchedules, getReservedStockBatchAnalyses } = require('../src/services/aiStockSchedulerService');

    // 1. All 6 categories initialize at *_v1 in prompt_version_registry
    assert.equal(formatPromptVersionTag('GROWTH', 1), 'Growth_v1');
    assert.equal(formatPromptVersionTag('VALUE', 2), 'Value_v2');
    assert.equal(formatPromptVersionTag('FINANCIAL_SERVICES', 1), 'FinancialServices_v1');
    assert.equal(formatPromptVersionTag('CICLICO', 1), 'Ciclico_v1');
    assert.equal(formatPromptVersionTag('DIFENSIVO', 1), 'Difensivo_v1');
    assert.equal(formatPromptVersionTag('GARP_QUALITY', 1), 'GarpQuality_v1');

    const regRows = db.prepare('SELECT category, version_num, template_hash, version_tag FROM prompt_version_registry').all();
    const byCat = Object.fromEntries(regRows.map(r => [r.category, r]));
    assert.equal(byCat.GROWTH.version_tag, 'Growth_v1');
    assert.equal(byCat.VALUE.version_tag, 'Value_v1');
    assert.equal(byCat.VALUE.template_hash, computePromptTemplateSignature('VALUE'));

    // 2. Simulate prompt modification on VALUE (stale hash in registry) -> auto-increments Value_v1 to Value_v2 while leaving GROWTH at Growth_v1
    const origValueRow = { ...byCat.VALUE };
    try {
      db.prepare("UPDATE prompt_version_registry SET template_hash = 'stale_prev_hash' WHERE category = 'VALUE'").run();
      const bumpedValue = resolvePromptVersion('VALUE', db);
      assert.equal(bumpedValue.versionNum, 2);
      assert.equal(bumpedValue.versionTag, 'Value_v2');
      assert.equal(bumpedValue.templateHash, origValueRow.template_hash);

      // Re-resolving unchanged stays at Value_v2
      const stableValue = resolvePromptVersion('VALUE', db);
      assert.equal(stableValue.versionNum, 2);
      assert.equal(stableValue.versionTag, 'Value_v2');

      // GROWTH stays untouched at Growth_v1
      const untouchedGrowth = resolvePromptVersion('GROWTH', db);
      assert.equal(untouchedGrowth.versionNum, 1);
      assert.equal(untouchedGrowth.versionTag, 'Growth_v1');

      // 3. Prompt builder, snapshot, saveWatchlistStockReport & /api/ai/reports expose Growth_v1 / Value_v2
      const ctx = await buildWatchlistStockContext({ dbInstance: db, ticker: 'MU', skipLive: true });
      ctx.equityCategory = 'VALUE';
      const builtValue = buildWatchlistStockAnalysisPrompt(ctx, { dbInstance: db });
      assert.equal(builtValue.promptVersion, 'Value_v2');
      assert.equal(builtValue.inputSnapshot.promptVersion, 'Value_v2');

      const saved = saveWatchlistStockReport({
        dbInstance: db,
        userId: 1,
        ticker: 'MU',
        result: {
          provider: 'openrouter',
          model: 'google/gemini-3-flash-preview',
          equityCategory: 'VALUE',
          equityCategorySource: 'MANUAL',
          styleLabel: 'Value',
          promptVersion: builtValue.promptVersion,
          prompt: builtValue.prompt,
          inputSnapshot: builtValue.inputSnapshot,
          message: '#### 3. Valutazione\n| Scenario | Assunzioni | Multiplo | Fair Value Stimato | Scarto vs $ 100 |\n| :--- | :--- | :--- | :--- | :--- |\n| Bear | B | 8x | $ 80 | -20% |\n| Base | M | 12x | $ 120 | +20% |\n| Bull | H | 15x | $ 150 | +50% |\n\n#### 5. Verdetto Finale\n- **Rating Operativo:** **BUY** — Test Value v2.'
        },
        stockContext: ctx
      });
      assert.equal(saved.promptVersion, 'Value_v2');

      const listRes = await fetch(`${baseUrl}/api/ai/reports?reportType=WATCHLIST_STOCK_ANALYSIS&ticker=MU`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      assert.equal(listRes.status, 200);
      const listData = await listRes.json();
      const matched = listData.reports.find(r => r.id === Number(saved.reportId));
      assert.ok(matched);
      assert.equal(matched.prompt_version, 'Value_v2');

      const singleRes = await fetch(`${baseUrl}/api/ai/reports/${saved.reportId}`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      const singleData = await singleRes.json();
      assert.equal(singleData.report.prompt_version, 'Value_v2');
      assert.equal(singleData.report.inputSnapshot.promptVersion, 'Value_v2');

      // Reserved batch item inherits current prompt_version too
      const schedRows = createOrQueueStockSchedules({
        dbInstance: db,
        userId: 1,
        tickers: ['MU'],
        provider: 'gemini',
        model: 'gemini-flash-latest',
        frequency: 'ONCE',
        delaySeconds: 600
      });
      db.prepare("UPDATE assets SET equityCategory = 'VALUE' WHERE UPPER(ticker) = 'MU'").run();
      const reserved = getReservedStockBatchAnalyses(db, 1, { ticker: 'MU' });
      const resRow = reserved.find(x => x.scheduleId === schedRows[0].id);
      assert.ok(resRow);
      assert.equal(resRow.prompt_version, 'Value_v2');
      db.prepare('DELETE FROM ai_stock_schedules WHERE id = ?').run(schedRows[0].id);

      // 4. Frontend pills in Fair Value cards, detail viewer modal & ALL PDF reports (Standard, Complete & Multi-Analysis Dossier)
      const deskHtml = fs.readFileSync(path.join(__dirname, '../private_views/ai_advisor.html'), 'utf8');
      const mobHtml = fs.readFileSync(path.join(__dirname, '../private_views/ai_advisor_mobile.html'), 'utf8');
      assert.ok(deskHtml.includes('id="viewerReportPromptVersionBadge"'));
      assert.ok(mobHtml.includes('id="viewerReportPromptVersionBadge"'));

      const vm = require('vm');
      const aiJs = fs.readFileSync(path.join(__dirname, '../public/ai_reports.js'), 'utf8');
      const sandbox = {
        window: {},
        document: { addEventListener: () => {}, getElementById: () => null },
        console,
        escapeHtml: (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
        URLSearchParams
      };
      vm.runInNewContext(aiJs, sandbox);
      const ctrl = sandbox.window.AiReportsController;

      const cardHtml = ctrl.renderCompletedStockTableCard(matched);
      assert.ok(cardHtml.includes('Value_v2'), 'Completed Fair Value card must display Value_v2 pill');

      const reservedHtml = ctrl.renderReservedBatchTableCard(resRow);
      assert.ok(reservedHtml.includes('Value_v2'), 'Reserved Batch Fair Value card must display Value_v2 pill');

      const stdPdfHtml = ctrl.buildSingleReportCompletePdfHtml(singleData.report, { includeInputsAndPrompt: false });
      assert.ok(stdPdfHtml.includes('Value_v2'), 'Standard PDF must include Value_v2 pill');

      const compPdfHtml = ctrl.buildSingleReportCompletePdfHtml(singleData.report, { includeInputsAndPrompt: true });
      assert.ok(compPdfHtml.includes('Value_v2'), 'Complete PDF must include Value_v2 pill');

      const dossierPdfHtml = ctrl.buildAssetAnalysesPdfHtml('MU', [matched]);
      assert.ok(dossierPdfHtml.includes('Value_v2'), 'Multi-analysis asset dossier PDF must include Value_v2 pill in summary table & header');
    } finally {
      db.prepare(`
        UPDATE prompt_version_registry
        SET version_num = ?, template_hash = ?, version_tag = ?
        WHERE category = 'VALUE'
      `).run(origValueRow.version_num, origValueRow.template_hash, origValueRow.version_tag);
      db.prepare("DELETE FROM ai_reports WHERE ticker = 'MU' AND prompt_version = 'Value_v2'").run();
    }
  });

  test('KSPI audit fixes: suppress empty SEC EDGAR badge, normalize KZT->USD forwardEps/PB, include Rate/5Y Yield & payout divergence, guard low-PE high-yield classification, and verify batch cost', async () => {
    const db = getDb();
    const { mergeSecEdgarIntoFundamentals } = require('../src/services/secEdgarService');
    const { normalizeAdrFinancialCurrencies } = require('../src/services/yahooFinance');
    const { classifyEquityStyleCategory } = require('../src/utils/equityStyle');
    const { buildWatchlistStockAnalysisPrompt } = require('../src/utils/watchlistAiPrompt');
    const { pollPendingBatchJobs } = require('../src/services/aiStockSchedulerService');

    // 1. Empty SEC EDGAR extraction does NOT badge SEC EDGAR as active
    const kspiRaw = {
      ticker: 'KSPI',
      currency: 'USD',
      financialCurrency: 'KZT',
      currentPrice: 89.99,
      marketCap: 17.1e9,
      enterpriseValue: 15.0e9,
      totalRevenue: 2.8e12,
      ebitda: 1.5e12,
      netIncome: 1.0e12,
      totalCash: 1.2e12,
      totalDebt: 3.0e11,
      freeCashflow: 8.5e11,
      operatingCashflow: 9.0e11,
      trailingEps: 11.25,
      trailingPE: 8.0,
      forwardEps: 6803.44,
      forwardPE: 0.01,
      bookValue: 9000.0,
      priceToBook: 0.01,
      dividendRate: 7.99,
      dividendYield: 8.9,
      payoutRatio: 52.5,
      fiveYearAvgDividendYield: 4.57,
      revenueGrowth: 0.454,
      sharesOutstanding: 190e6
    };

    // 2. KZT -> USD normalization converts unconverted forwardEps (6803.44 -> ~$14.87), forwardPE (~6.05x) and bookValue/PB (~4.58x)
    const fxRate = 0.002185;
    const kspiNorm = normalizeAdrFinancialCurrencies(kspiRaw, fxRate);
    assert.equal(kspiNorm.trailingEps, 11.25);
    assert.ok(Math.abs(kspiNorm.forwardEps - 14.8655) < 0.02, `Expected ~14.87, got ${kspiNorm.forwardEps}`);
    assert.ok(Math.abs(kspiNorm.forwardPE - 6.05) < 0.1, `Expected ~6.05x, got ${kspiNorm.forwardPE}`);
    assert.ok(Math.abs(kspiNorm.priceToBook - 4.58) < 0.1, `Expected ~4.58x, got ${kspiNorm.priceToBook}`);

    // Empty EDGAR merge keeps out.edgar = null
    const mergedEmptyEdgar = mergeSecEdgarIntoFundamentals(kspiNorm, {
      success: true,
      engine: 'edgartools',
      cik: '0001985487',
      latestFiling: { form: '20-F', filingDate: '2026-03-30', periodEndDate: '2025-12-31' },
      metrics: {}
    }, { fxRate });
    assert.equal(mergedEmptyEdgar.edgar, null);

    // 3. Inorganic M&A jump (+45.4%) with P/E 8.0x & Yield 8.9% is guarded out of GROWTH
    const kspiClass = classifyEquityStyleCategory({
      ticker: 'KSPI',
      name: 'Joint Stock Company Kaspi.kz',
      sector: 'Technology',
      industry: 'Software - Infrastructure',
      pe: kspiNorm.trailingPE,
      forwardPE: kspiNorm.forwardPE,
      revGrowthYoY: 45.4,
      dividendYield: 8.9
    });
    assert.notEqual(kspiClass.category, 'GROWTH');
    assert.equal(kspiClass.category, 'FINANCIAL_SERVICES');
    assert.ok(kspiClass.flags.includes('inorganic_growth_value_yield_guardrail'));

    // Also non-financial deep-value high-yield stock with M&A revenue spike routes to VALUE, not GROWTH
    const valueGuardClass = classifyEquityStyleCategory({
      ticker: 'MNAVAL',
      name: 'Example Holdings Corp',
      sector: 'Industrials',
      industry: 'Conglomerates',
      pe: 7.5,
      forwardPE: 7.0,
      revGrowthYoY: 38.0,
      dividendYield: 7.2
    });
    assert.equal(valueGuardClass.category, 'VALUE');

    // 4. Growth & all prompts include Dividend Rate, Media 5Y Yield, Payout divergence warning & omit false SEC EDGAR
    const builtGrowth = buildWatchlistStockAnalysisPrompt({
      ticker: 'KSPI',
      name: 'Joint Stock Company Kaspi.kz',
      currency: 'USD',
      sector: 'Technology',
      industry: 'Software - Infrastructure',
      country: 'Kazakhstan',
      equityCategory: 'GROWTH',
      equityCategorySource: 'MANUAL',
      fundamentals: mergedEmptyEdgar,
      fundamentalsSource: 'LIVE',
      priceContext: { currentPrice: 89.99, previousClose: 89.5, dayChangePercent: 0.55 },
      historicalPeriods: {},
      quotesCount: 120
    }, { dbInstance: db });

    assert.ok(!builtGrowth.prompt.includes('Fonte Contabile SEC EDGAR'));
    assert.ok(!builtGrowth.inputSnapshot.fundamentalsSource.includes('SEC EDGAR'));
    assert.ok(!builtGrowth.inputSnapshot.sourcesLegend.some(s => s.code === 'SEC EDGAR'));
    const sbcRow = builtGrowth.inputSnapshot.sections[2].rows.find(r => r.field.startsWith('SBC, Diluizione'));
    assert.ok(sbcRow && !sbcRow.source.includes('SEC EDGAR'), `Expected yF + Calc on N/D SBC row, got ${sbcRow?.source}`);
    assert.ok(builtGrowth.prompt.includes('Rate: $ 7,99'));
    assert.ok(builtGrowth.prompt.includes('Media Yield 5Y: 4,57%'));
    assert.ok(builtGrowth.prompt.includes('52,5% (TTM yF) / 71,0% (Indicato Rate/EPS)'));

    // Frontend PDF helper skips SEC EDGAR badge when no GAAP data is present
    const vm = require('vm');
    const aiJs = fs.readFileSync(path.join(__dirname, '../public/ai_reports.js'), 'utf8');
    const sandbox = {
      window: {},
      document: { addEventListener: () => {}, getElementById: () => null },
      console,
      escapeHtml: (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
      URLSearchParams
    };
    vm.runInNewContext(aiJs, sandbox);
    const pdfHtml = sandbox.window.AiReportsController.buildSingleReportCompletePdfHtml({
      id: 99999,
      ticker: 'KSPI',
      equity_category: 'GROWTH',
      model: 'google/gemini-3-flash-preview:batch',
      provider: 'openrouter',
      verdict: 'BUY',
      prompt: builtGrowth.prompt,
      inputSnapshot: builtGrowth.inputSnapshot,
      openrouterUsage: {
        costUsd: null,
        standardEstimatedCostUsd: 0.0836,
        isDiscounted: true,
        servedTier: 'batch',
        estimatedSavingsPct: 50,
        totalTokens: 12000
      },
      content: '#### 5. Verdetto Finale\n- **Rating Operativo:** **BUY** — Test.'
    }, { includeInputsAndPrompt: true });
    assert.ok(!pdfHtml.includes('Fonti Dati: SEC EDGAR'), 'Empty EDGAR must not render SEC EDGAR PDF header badge');
    assert.ok(pdfHtml.includes('Stima scontata: ~$0.0418'), 'Pending batch cost should show estimated discounted batch cost');

    // 5. OpenRouter batch polling + GET /api/ai/reports/:id auto-verifies PENDING_VERIFICATION cost
    const { setSetting } = require('../src/db');
    setSetting(1, 'openrouter_api_key', 'sk-or-v1-test-batch-verify', true);
    const batchItems = [{
      customId: 'ft_kspi_batch_1',
      ticker: 'KSPI',
      equityCategory: 'FINANCIAL_SERVICES',
      equityCategorySource: 'AUTO',
      styleLabel: 'Financial Services',
      promptVersion: 'FinancialServices_v2',
      currentPrice: 89.99,
      currency: 'USD',
      prompt: builtGrowth.prompt,
      inputSnapshot: builtGrowth.inputSnapshot,
      status: 'PENDING',
      reportId: null
    }];
    const bInfo = db.prepare(`
      INSERT INTO ai_batch_jobs (user_id, provider, model, external_batch_id, status, request_count, items_json)
      VALUES (1, 'openrouter', 'google/gemini-3-flash-preview:batch', 'batch_ext_kspi_1', 'SUBMITTED', 1, ?)
    `).run(JSON.stringify(batchItems));

    await pollPendingBatchJobs({
      dbInstance: db,
      userId: 1,
      fetchFn: async (url) => {
        if (String(url).includes('/batches/batch_ext_kspi_1')) {
          return {
            ok: true,
            json: async () => ({
              status: 'COMPLETED',
              results: [{
                custom_id: 'ft_kspi_batch_1',
                response: {
                  body: {
                    id: 'gen-batch-kspi-123',
                    model: 'google/gemini-3-flash-preview',
                    service_tier: 'batch',
                    usage: { prompt_tokens: 5500, completion_tokens: 3200 },
                    choices: [{ message: { content: '#### 5. Verdetto Finale\n- **Rating Operativo:** **BUY** — Solido.' } }]
                  }
                }
              }]
            })
          };
        }
        if (String(url).includes('/generation?id=gen-batch-kspi-123')) {
          return {
            ok: true,
            json: async () => ({
              data: {
                id: 'gen-batch-kspi-123',
                model: 'google/gemini-3-flash-preview',
                provider_name: 'Google',
                service_tier: 'batch',
                total_cost: 0.0418,
                native_tokens_prompt: 5500,
                native_tokens_completion: 3200
              }
            })
          };
        }
        return { ok: false, status: 404, json: async () => ({}) };
      }
    });

    const verifiedTx = db.prepare("SELECT report_id, cost_usd, status FROM openrouter_transactions WHERE generation_id = 'gen-batch-kspi-123'").get();
    assert.ok(verifiedTx);
    assert.equal(verifiedTx.status, 'COMPLETED');
    assert.equal(verifiedTx.cost_usd, 0.0418);

    const repRes = await fetch(`${baseUrl}/api/ai/reports/${verifiedTx.report_id}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const repData = await repRes.json();
    assert.equal(repData.report.openrouterUsage.costUsd, 0.0418);

    // Cleanup test rows
    db.prepare('DELETE FROM ai_batch_jobs WHERE id = ?').run(bInfo.lastInsertRowid);
    db.prepare('DELETE FROM openrouter_transactions WHERE report_id = ?').run(verifiedTx.report_id);
    db.prepare('DELETE FROM ai_reports WHERE id = ?').run(verifiedTx.report_id);
  });

  test('formatPositionContext and resolveUserPositionForTicker inject privacy-safe IN PORTAFOGLIO / NON DETENUTO state without leaking share count or EUR value', async () => {
    const db = getDb();
    const {
      formatPositionContext,
      buildWatchlistStockContext,
      buildWatchlistStockAnalysisPrompt
    } = require('../src/utils/watchlistAiPrompt');

    // 1. Unit formatting & privacy check (must NEVER contain share count or total portfolio EUR)
    const heldFmt = formatPositionContext({
      currentPrice: 153.81,
      currency: 'USD',
      quantity: 42,
      avgCost: 185.40,
      portfolioWeightPct: 3.8
    });
    assert.equal(heldFmt.status, 'IN PORTAFOGLIO');
    assert.equal(heldFmt.detail, 'PMC: $ 185,40 | P&L Latente: -17.04% | Peso Portafoglio: 3.8%');
    assert.ok(!heldFmt.detail.includes('42'), 'Share quantity must never be exposed');

    const watchFmt = formatPositionContext({ currentPrice: 153.81, currency: 'USD', quantity: 0 });
    assert.equal(watchFmt.status, 'NON DETENUTO');
    assert.equal(watchFmt.detail, 'Solo in osservazione');

    // 2. DB-resolved context for held portfolio stock vs standalone watchlist stock
    const pInfo = db.prepare(`
      INSERT INTO portfolios (name, currency, initialCash, costBasisMethod, include_in_totals)
      VALUES ('Portafoglio Posizione Test', 'USD', 2000, 'WAC', 1)
    `).run();
    const portId = pInfo.lastInsertRowid;
    db.prepare('INSERT OR IGNORE INTO portfolio_users (portfolio_id, user_id, role) VALUES (?, 1, ?)').run(portId, 'owner');
    db.prepare("INSERT OR REPLACE INTO assets (ticker, name, type, currentPrice, currency) VALUES ('NVDA', 'NVIDIA', 'EQUITY', 120.0, 'USD')").run();
    db.prepare("INSERT OR REPLACE INTO assets (ticker, name, type, currentPrice, currency) VALUES ('AMD', 'AMD', 'EQUITY', 140.0, 'USD')").run();
    db.prepare("INSERT OR REPLACE INTO analysis_watchlist (ticker, name, isMonitored, createdAt, updatedAt) VALUES ('AMD', 'AMD', 1, datetime('now'), datetime('now'))").run();
    db.prepare(`
      INSERT INTO transactions (portfolioId, date, type, assetTicker, quantity, price, commission)
      VALUES (?, '2026-01-10', 'BUY', 'NVDA', 10, 100.0, 0)
    `).run(portId);

    try {
      const heldCtx = await buildWatchlistStockContext({ dbInstance: db, ticker: 'NVDA', userId: 1, skipLive: true });
      assert.equal(heldCtx.position.isHeld, true);
      assert.equal(heldCtx.position.avgCost, 100);
      assert.ok(heldCtx.position.portfolioWeightPct > 0);
      assert.equal(heldCtx.position.quantity, undefined, 'Share quantity must never be stored on context');

      const heldBuilt = buildWatchlistStockAnalysisPrompt(heldCtx, { dbInstance: db });
      assert.ok(heldBuilt.prompt.includes('Stato Posizione Utente: **IN PORTAFOGLIO** (PMC: $ 100,00 | P&L Latente: +20.00%'));
      assert.ok(heldBuilt.prompt.includes('Usa `IN PORTAFOGLIO`'));
      const posRow = heldBuilt.inputSnapshot.sections[0].rows.find(r => r.field === 'Stato Posizione Utente');
      assert.ok(posRow && posRow.value.includes('IN PORTAFOGLIO'));

      const watchCtx = await buildWatchlistStockContext({ dbInstance: db, ticker: 'AMD', userId: 1, skipLive: true });
      assert.equal(watchCtx.position.isHeld, false);
      const watchBuilt = buildWatchlistStockAnalysisPrompt(watchCtx, { dbInstance: db });
      assert.ok(watchBuilt.prompt.includes('Stato Posizione Utente: **NON DETENUTO** (Solo in osservazione)'));
      assert.ok(watchBuilt.prompt.includes('Usa `NON DETENUTO`'));
    } finally {
      db.prepare('DELETE FROM transactions WHERE portfolioId = ?').run(portId);
      db.prepare('DELETE FROM portfolio_users WHERE portfolio_id = ?').run(portId);
      db.prepare('DELETE FROM portfolios WHERE id = ?').run(portId);
    }
  });

  test('Asset chart exposes 3 Fair Value levels as horizontal dashed lines and AI execution date point + pillow', async () => {
    const db = getDb();
    const {
      parseNumericFairValue,
      extractLatestStockAiFairValues
    } = require('../src/utils/watchlistAiPrompt');
    const aiFvHelper = require('../public/chart_ai_fair_values');

    // 1. parseNumericFairValue handles IT/EN numbers, currencies, and ranges
    assert.deepEqual(parseNumericFairValue('$ 185,40'), { value: 185.4, currency: 'USD' });
    assert.deepEqual(parseNumericFairValue('€ 1.250,50'), { value: 1250.5, currency: 'EUR' });
    assert.deepEqual(parseNumericFairValue('$1,250.50'), { value: 1250.5, currency: 'USD' });
    assert.deepEqual(parseNumericFairValue('€ 140 - € 160'), { value: 150, currency: 'EUR' });
    assert.equal(parseNumericFairValue('N/D'), null);

    // 2. Seed chart asset + historical quotes + WATCHLIST_STOCK_ANALYSIS with 3 Fair Values
    const today = new Date().toISOString().split('T')[0];
    const execDt = new Date(Date.now() - 4 * 86400000).toISOString().split('T')[0];
    db.prepare(`
      INSERT OR REPLACE INTO assets (ticker, name, type, currentPrice, previousClose, quoteDate, currency)
      VALUES ('FVCHART', 'Fair Value Chart Corp', 'EQUITY', 142.0, 140.0, ?, 'USD')
    `).run(today);
    const insQ = db.prepare(`
      INSERT OR REPLACE INTO asset_quotes (ticker, date, close, volume, source)
      VALUES (?, ?, ?, 1000, 'YAHOO')
    `);
    for (let i = 10; i >= 0; i--) {
      const dt = new Date(Date.now() - i * 86400000).toISOString().split('T')[0];
      insQ.run('FVCHART', dt, 130 + (10 - i));
    }

    const mdWith3Fv = `
#### 3. Valutazione & Matrice di Sensibilità
| Scenario | Ipotesi | Multiplo | Fair Value | Scarto vs $ 142,00 |
| :--- | :--- | :--- | :--- | :--- |
| Bear Case | Rallentamento | 14x | $ 120,00 | -15,5% |
| Base Case | Steady | 18x | $ 165,50 | +16,5% |
| Bull Case | Espansione | 22x | $ 210,00 | +47,9% |

#### 5. Verdetto Finale
- **Rating Operativo:** **BUY** — Multipli interessanti rispetto alla crescita.
    `.trim();

    const mdIncomplete2Fv = `
| Scenario | Fair Value | Scarto |
| Bear Case | $ 100,00 | -10% |
| Base Case | $ 120,00 | +5% |
    `.trim();

    const rIncomplete = db.prepare(`
      INSERT INTO ai_reports (user_id, portfolio_name, report_type, report_title, ticker, equity_category, verdict, model, provider, prompt_version, prompt, content, created_at)
      VALUES (1, 'FVCHART', 'WATCHLIST_STOCK_ANALYSIS', 'Analisi FVCHART', 'FVCHART', 'GROWTH', 'HOLD', 'test-model', 'openrouter', 'Growth_v2', 'Prompt test', ?, datetime('now'))
    `).run(mdIncomplete2Fv);
    const rComplete = db.prepare(`
      INSERT INTO ai_reports (user_id, portfolio_name, report_type, report_title, ticker, equity_category, verdict, verdict_summary, model, provider, prompt_version, prompt, content, created_at)
      VALUES (1, 'FVCHART', 'WATCHLIST_STOCK_ANALYSIS', 'Analisi FVCHART', 'FVCHART', 'GROWTH', 'BUY', 'Margine di sicurezza attraente.', 'anthropic/claude-sonnet', 'openrouter', 'Growth_v2', 'Prompt test', ?, ?)
    `).run(mdWith3Fv, `${execDt} 11:30:00`);

    try {
      // Incomplete newer row is skipped; falls back to complete 3-FV row
      const extracted = extractLatestStockAiFairValues(db, 'FVCHART', 1, 'USD');
      assert.ok(extracted);
      assert.equal(extracted.reportId, rComplete.lastInsertRowid);
      assert.equal(extracted.executionDate, execDt);
      assert.equal(extracted.verdict, 'BUY');
      assert.equal(extracted.promptVersion, 'Growth_v2');
      assert.equal(extracted.bear.value, 120);
      assert.equal(extracted.base.value, 165.5);
      assert.equal(extracted.bull.value, 210);

      // Unauthenticated chart response must NOT expose private AI analysis
      const anonRes = await fetch(`${baseUrl}/api/market/chart/FVCHART?range=1M`);
      assert.equal(anonRes.status, 200);
      const anonJson = await anonRes.json();
      assert.equal(anonJson.aiFairValue, null);

      // Authenticated chart response includes aiFairValue with Bear/Base/Bull and executionDate
      const authChartRes = await fetch(`${baseUrl}/api/market/chart/FVCHART?range=1M`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      assert.equal(authChartRes.status, 200);
      const authChartJson = await authChartRes.json();
      assert.ok(authChartJson.aiFairValue, 'Authenticated chart response must attach aiFairValue');
      assert.equal(authChartJson.aiFairValue.bear.value, 120);
      assert.equal(authChartJson.aiFairValue.base.value, 165.5);
      assert.equal(authChartJson.aiFairValue.bull.value, 210);
      assert.equal(authChartJson.aiFairValue.executionDate, execDt);

      // Frontend helper builds dashed horizontal lines, scaleBounds, execution diamond point & pillow cleanly
      const overlay = aiFvHelper.buildOverlay({
        points: authChartJson.points,
        aiFairValue: authChartJson.aiFairValue,
        currency: 'USD',
        txMapByPointIndex: { [authChartJson.points.findIndex(p => p.date === execDt)]: [{ type: 'BUY', quantity: 5 }] },
        isDark: false
      });
      assert.equal(overlay.active, true);
      assert.ok(overlay.matchIndex >= 0, 'Execution date must match visible chart point index');
      assert.equal(overlay.dataset._isAiAnalysisMarker, true);
      assert.equal(overlay.dataset.pointStyle, 'rectRot');
      assert.ok(overlay.scaleBounds.suggestedMin < 120 && overlay.scaleBounds.suggestedMax > 210);

      // Simulate Chart.js drawing callbacks for linesPlugin and pillPlugin without errors
      const drawnCalls = [];
      const mockCtx = {
        save: () => {},
        restore: () => {},
        beginPath: () => {},
        moveTo: () => {},
        lineTo: () => {},
        stroke: () => { drawnCalls.push('stroke'); },
        fill: () => { drawnCalls.push('fill'); },
        rect: () => {},
        roundRect: () => {},
        arc: () => {},
        setLineDash: () => {},
        measureText: (txt) => ({ width: String(txt || '').length * 5.5 }),
        fillText: (txt) => { drawnCalls.push(`text:${txt}`); }
      };
      const canvasListeners = {};
      const mockCanvas = {
        style: {},
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 280 }),
        addEventListener: (ev, fn) => { canvasListeners[ev] = fn; },
        removeEventListener: (ev) => { delete canvasListeners[ev]; }
      };
      const mockChart = {
        ctx: mockCtx,
        canvas: mockCanvas,
        chartArea: { left: 40, right: 620, top: 20, bottom: 260, width: 580, height: 240 },
        scales: {
          y: {
            getPixelForValue: (v) => 260 - ((v - 100) / 140) * 240
          }
        },
        tooltip: { setActiveElements: () => {} },
        update: () => {},
        data: { datasets: [{}, {}, overlay.dataset] },
        getDatasetMeta: () => ({
          data: authChartJson.points.map((_, idx) => (idx === overlay.matchIndex ? { x: 420, y: 180 } : { x: 0, y: 0 }))
        })
      };
      overlay.linesPlugin.beforeDatasetsDraw(mockChart);
      overlay.pillPlugin.afterInit(mockChart);
      overlay.pillPlugin.afterDatasetsDraw(mockChart);
      assert.ok(drawnCalls.some(c => c.startsWith('text:FV Bull:')));
      assert.ok(drawnCalls.some(c => c.startsWith('text:FV Base:')));
      assert.ok(drawnCalls.some(c => c.startsWith('text:FV Bear:')));
      // On-chart pill shows ONLY the overall verdict (e.g. "IA · BUY"), keeping full details strictly in the hover tooltip
      const pillTexts = drawnCalls.filter(c => c.startsWith('text:') && !c.startsWith('text:FV '));
      assert.deepEqual(pillTexts, ['text:IA · BUY']);

      // Verify hitbox + hover tooltip activation on mouseover and dismissal on mouseleave
      assert.ok(mockChart._aiFvHitbox, 'AI verdict pill must register hover hitbox');
      assert.equal(overlay.isPointerOverAiTarget(), false);
      canvasListeners.mousemove({
        clientX: mockChart._aiFvHitbox.x + 5,
        clientY: mockChart._aiFvHitbox.y + 5
      });
      assert.equal(overlay.isPointerOverAiTarget(), true);
      assert.equal(mockCanvas.style.cursor, 'pointer');
      canvasListeners.mouseleave();
      assert.equal(overlay.isPointerOverAiTarget(), false);

      // Distinct AI Analysis floating card HTML includes full Bear/Base/Bull breakdown, prompt version, model, and summary
      const cardHtml = overlay.renderFloatingTooltipHtml();
      assert.ok(cardHtml.includes('Analisi IA · Fair Value'));
      assert.ok(cardHtml.includes('linear-gradient(135deg,#4c1d95 0%,#6d28d9 100%)'));
      assert.ok(cardHtml.includes('Growth_v2'));
      assert.ok(cardHtml.includes('anthropic/claude-sonnet'));
      assert.ok(cardHtml.includes('BEAR') && cardHtml.includes('BASE') && cardHtml.includes('BULL'));
      assert.ok(cardHtml.includes('$ 165,50'));
      assert.ok(cardHtml.includes('Multipli interessanti'));

      // Verify both chart controllers and all 8 views reference FolioTrackAiFairValues / chart_ai_fair_values.js
      for (const fileRel of [
        '../public/analysis.js',
        '../public/asset_drawer.js',
        '../private_views/analysis.html',
        '../private_views/analysis_mobile.html',
        '../private_views/dashboard.html',
        '../private_views/dashboard_mobile.html',
        '../private_views/performance.html',
        '../private_views/performance_mobile.html',
        '../private_views/portfolio_detail.html',
        '../private_views/portfolio_detail_mobile.html'
      ]) {
        const content = fs.readFileSync(path.join(__dirname, fileRel), 'utf8');
        assert.ok(
          content.includes('FolioTrackAiFairValues') || content.includes('/chart_ai_fair_values.js'),
          `Missing AI Fair Value chart integration in ${fileRel}`
        );
      }
    } finally {
      db.prepare('DELETE FROM ai_reports WHERE id IN (?, ?)').run(rIncomplete.lastInsertRowid, rComplete.lastInsertRowid);
    }
  });
});
