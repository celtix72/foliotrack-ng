const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');

const vm = require('vm');

const TEST_DB = path.join(__dirname, 'test_reports_pdf.db');
process.env.DB_PATH = TEST_DB;
process.env.JWT_SECRET = 'test-jwt-secret-reports-pdf-section-2026';
process.env.ADMIN_PASSWORD = 'adminPdfReportPassword123!';
process.env.NODE_ENV = 'test';

const { initDb, closeDb, db } = require('../src/db');
const app = require('../src/app');

let server;
let baseUrl;
let authToken;
let portfolio1Id;
let portfolio2Id;

describe('Reports & PDF Section under Strumenti (/reports & /api/reports)', () => {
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
      body: JSON.stringify({ username: 'admin', password: 'adminPdfReportPassword123!' })
    });
    const loginData = await loginRes.json();
    authToken = loginData.token;

    // Create Portfolio 1: Core Investment
    const p1Res = await fetch(`${baseUrl}/api/portfolios`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        name: 'Portafoglio Core PAC',
        type: 'Investimento',
        currency: 'EUR',
        initialCash: 10000
      })
    });
    const p1Data = await p1Res.json();
    portfolio1Id = p1Data.portfolio.id;

    // Create Portfolio 2: Trading
    const p2Res = await fetch(`${baseUrl}/api/portfolios`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        name: 'Portafoglio Trading Azioni',
        type: 'Trading',
        currency: 'EUR',
        initialCash: 5000
      })
    });
    const p2Data = await p2Res.json();
    portfolio2Id = p2Data.portfolio.id;

    // Add Assets
    await fetch(`${baseUrl}/api/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        ticker: 'SWDA.MI',
        name: 'iShares Core MSCI World UCITS ETF',
        type: 'ETF',
        currency: 'EUR',
        currentPrice: 95.50
      })
    });

    await fetch(`${baseUrl}/api/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        ticker: 'AAPL',
        name: 'Apple Inc.',
        type: 'EQUITY',
        currency: 'EUR',
        currentPrice: 210.00
      })
    });

    // Transactions for Portfolio 1: Buy SWDA
    await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        portfolioId: portfolio1Id,
        type: 'BUY',
        assetTicker: 'SWDA.MI',
        date: '2024-03-01',
        quantity: 50,
        price: 90.00,
        commission: 2.50
      })
    });

    // Transactions for Portfolio 2: Buy AAPL
    await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        portfolioId: portfolio2Id,
        type: 'BUY',
        assetTicker: 'AAPL',
        date: '2024-05-15',
        quantity: 15,
        price: 180.00,
        commission: 3.00
      })
    });

    // Record a tax loss (minusvalenza) for Portfolio 2
    await fetch(`${baseUrl}/api/taxes/losses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        portfolioId: portfolio2Id,
        year: 2024,
        amount: 850.00,
        notes: 'Realizzo vendita stop loss obbligazioni 2024'
      })
    });
  });

  after(async () => {
    if (server) {
      await new Promise(r => server.close(r));
    }
    closeDb();
    if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
  });

  test('1. GET /reports serves desktop HTML view with Report PDF sidebar item and print layout', async () => {
    const res = await fetch(`${baseUrl}/reports`, {
      headers: { Cookie: `foliotrack_token=${authToken}` }
    });
    assert.strictEqual(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('Report Portafogli & PDF'), 'Title should be present');
    assert.ok(html.includes('Scarica Report PDF'), 'Download/Print PDF button should be present');
    assert.ok(html.includes('data-subpage="reports"'), 'Sidebar subpage link should be present');
    assert.ok(html.includes('Zainetto Fiscale & Minusvalenze'), 'Zainetto Fiscale section should be in page');
    assert.ok(html.includes('/pdf_report.js'), 'pdf_report script included');
    // Verify 2-line compacted column headers
    assert.ok(html.includes('Asset / Strumento'), 'Compact col 1 header');
    assert.ok(html.includes('Q.tà / PMC'), 'Compact col 2 header');
    assert.ok(html.includes('Quotaz. / Costo'), 'Compact col 3 header');
    assert.ok(html.includes('Valore Att. / Peso'), 'Compact col 4 header');
    assert.ok(html.includes('Gain / Rend.'), 'Compact col 5 header');
  });

  test('2. GET /reports?view=mobile serves mobile layout', async () => {
    const res = await fetch(`${baseUrl}/reports?view=mobile`, {
      headers: { Cookie: `foliotrack_token=${authToken}` }
    });
    assert.strictEqual(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('Report PDF'), 'Mobile title should be present');
    assert.ok(html.includes('mobilePrintPdfBtn'), 'Mobile PDF button should be present');
    assert.ok(html.includes('mobilePortfolioSelect'), 'Mobile portfolio selector should be present');
    assert.ok(html.includes('Minusvalenze Totali'), 'Mobile KPI for minusvalenze should be present');
  });

  test('3. GET /tools contains tool card linking to /reports', async () => {
    const res = await fetch(`${baseUrl}/tools`, {
      headers: { Cookie: `foliotrack_token=${authToken}` }
    });
    assert.strictEqual(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('href="/reports"'), 'Tools page must have link to /reports');
    assert.ok(html.includes('Report Portafogli & PDF'), 'Tools page must have card title');
  });

  test('4. GET /api/reports/portfolio-data returns portfolios with holdings, values, gains, and minusvalenze', async () => {
    const res = await fetch(`${baseUrl}/api/reports/portfolio-data`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.ok(data.totals);
    assert.ok(data.totals.totalValue > 0);
    assert.ok(data.totals.investedCapital > 0);
    assert.ok(data.totals.totalGain > 0);
    assert.strictEqual(data.totals.totalMinusvalenze, 850.00);
    assert.strictEqual(data.totals.potentialTaxSaving, 850.00 * 0.26);

    assert.ok(Array.isArray(data.portfolios));
    assert.strictEqual(data.portfolios.length, 2);

    // Verify Portfolio 1
    const p1 = data.portfolios.find(p => p.id === portfolio1Id);
    assert.ok(p1);
    assert.strictEqual(p1.name, 'Portafoglio Core PAC');
    assert.strictEqual(p1.holdings.length, 1);
    const h1 = p1.holdings[0];
    assert.strictEqual(h1.ticker, 'SWDA.MI');
    assert.strictEqual(h1.quantity, 50);
    assert.ok(h1.pmc > 0);
    assert.strictEqual(h1.currentPrice, 95.50);
    assert.strictEqual(h1.currentValue, 50 * 95.50);
    assert.ok(h1.gain > 0);
    assert.strictEqual(p1.minusvalenze.totalResidual, 0);

    // Verify Portfolio 2 (has minusvalenza)
    const p2 = data.portfolios.find(p => p.id === portfolio2Id);
    assert.ok(p2);
    assert.strictEqual(p2.name, 'Portafoglio Trading Azioni');
    assert.strictEqual(p2.holdings.length, 1);
    const h2 = p2.holdings[0];
    assert.strictEqual(h2.ticker, 'AAPL');
    assert.strictEqual(h2.quantity, 15);
    assert.strictEqual(h2.currentPrice, 210.00);
    assert.strictEqual(h2.currentValue, 15 * 210.00);
    assert.ok(h2.gain > 0);
    assert.strictEqual(p2.minusvalenze.totalResidual, 850.00);
    assert.strictEqual(p2.minusvalenze.potentialTaxSaving, 850.00 * 0.26);
    assert.strictEqual(p2.minusvalenze.items.length, 1);
    assert.strictEqual(p2.minusvalenze.items[0].year, 2024);
  });

  test('5. GET /api/reports/portfolio-data?portfolioId=:id returns single filtered portfolio', async () => {
    const res = await fetch(`${baseUrl}/api/reports/portfolio-data?portfolioId=${portfolio2Id}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.strictEqual(data.portfolios.length, 1);
    assert.strictEqual(data.portfolios[0].id, portfolio2Id);
    assert.strictEqual(data.totals.totalMinusvalenze, 850.00);
  });

  test('6. GET /ai-advisor continues to serve AI Portfolio Advisor view', async () => {
    const res = await fetch(`${baseUrl}/ai-advisor`, {
      headers: { Cookie: `foliotrack_token=${authToken}` }
    });
    assert.strictEqual(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('AI Portfolio Advisor'));
    assert.ok(html.includes('aiRiskScore'));
    assert.ok(html.includes('aiDiversificationScore'));
  });

  test('7. POST /api/transactions records SELL to generate closed positions', async () => {
    const res = await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        portfolioId: portfolio2Id,
        type: 'SELL',
        assetTicker: 'AAPL',
        date: '2024-08-20',
        quantity: 5,
        price: 220.00,
        commission: 2.00
      })
    });
    assert.strictEqual(res.status, 201);
  });

  test('8. GET /api/reports/closed-positions returns closed positions grouped by year with gains', async () => {
    const res = await fetch(`${baseUrl}/api/reports/closed-positions`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.ok(data.totals);
    assert.strictEqual(data.totals.operationCount, 1);
    assert.strictEqual(data.totals.winCount, 1);
    assert.ok(data.totals.totalRealizedGain > 0);
    assert.strictEqual(data.totals.winRate, 100);

    assert.ok(Array.isArray(data.years));
    assert.ok(data.years.includes(2024));

    assert.ok(Array.isArray(data.byYear));
    const y2024 = data.byYear.find(y => y.year === 2024);
    assert.ok(y2024);
    assert.strictEqual(y2024.tradeCount, 1);
    assert.ok(y2024.totalRealizedGain > 0);
    assert.strictEqual(y2024.operations.length, 1);

    const op = y2024.operations[0];
    assert.strictEqual(op.ticker, 'AAPL');
    assert.strictEqual(op.quantity, 5);
    assert.strictEqual(op.sellPrice, 220.00);
    assert.strictEqual(op.closeType, 'PARZIALE');
    assert.ok(op.realizedPnl > 0);
    assert.ok(op.proceeds > 0);
  });

  test('9. GET /api/reports/closed-positions supports year and portfolio filtering', async () => {
    // Filter year 2024 -> returns 1 operation
    const res2024 = await fetch(`${baseUrl}/api/reports/closed-positions?year=2024`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const d2024 = await res2024.json();
    assert.strictEqual(d2024.operations.length, 1);

    // Filter year 2020 -> returns 0 operations
    const res2020 = await fetch(`${baseUrl}/api/reports/closed-positions?year=2020`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const d2020 = await res2020.json();
    assert.strictEqual(d2020.operations.length, 0);

    // Filter by portfolio 1 (no sells) -> returns 0 operations
    const resP1 = await fetch(`${baseUrl}/api/reports/closed-positions?portfolioId=${portfolio1Id}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const dP1 = await resP1.json();
    assert.strictEqual(dP1.operations.length, 0);

    // Filter by portfolio 2 (has sell) -> returns 1 operation
    const resP2 = await fetch(`${baseUrl}/api/reports/closed-positions?portfolioId=${portfolio2Id}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const dP2 = await resP2.json();
    assert.strictEqual(dP2.operations.length, 1);
  });

  test('10. Desktop and Mobile views render Closed Positions report tab & switcher', async () => {
    // Desktop
    const resDesk = await fetch(`${baseUrl}/reports`, {
      headers: { Cookie: `foliotrack_token=${authToken}` }
    });
    const htmlDesk = await resDesk.text();
    assert.ok(htmlDesk.includes('tabBtnClosed'), 'Desktop has tabBtnClosed');
    assert.ok(htmlDesk.includes('Operazioni Chiuse & Storico Gain'), 'Desktop has closed tab label');
    assert.ok(htmlDesk.includes('sectionClosedReport'), 'Desktop has closed report section');

    // Mobile
    const resMob = await fetch(`${baseUrl}/reports?view=mobile`, {
      headers: { Cookie: `foliotrack_token=${authToken}` }
    });
    const htmlMob = await resMob.text();
    assert.ok(htmlMob.includes('mTabBtnClosed'), 'Mobile has mTabBtnClosed');
    assert.ok(htmlMob.includes('Op. Chiuse'), 'Mobile has closed tab button');
    assert.ok(htmlMob.includes('mSectionClosed'), 'Mobile has closed section');
  });

  test('11. Capital gain taxation on Azioni & ETF Azionari (26%) vs BOND & ETF Monetari (12.5%)', async () => {
    // Register a BOND asset
    await fetch(`${baseUrl}/api/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        ticker: 'BTP-ITALIA-2030',
        name: 'BTP Italia Indicizzato 2030',
        type: 'BOND',
        sector: 'Government',
        currency: 'EUR',
        currentPrice: 102.00
      })
    });

    // Register a Monetary ETF asset
    await fetch(`${baseUrl}/api/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        ticker: 'XEON.MI',
        name: 'Xtrackers II EUR Overnight Rate Swap UCITS ETF',
        type: 'ETF',
        sector: 'Money Market',
        currency: 'EUR',
        currentPrice: 142.50
      })
    });

    // Buy BTP in Portfolio 1
    await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        portfolioId: portfolio1Id,
        type: 'BUY',
        assetTicker: 'BTP-ITALIA-2030',
        date: '2025-01-15',
        quantity: 10,
        price: 95.00,
        commission: 0.00
      })
    });

    // Check portfolio data has differentiated tax rates: SWDA.MI is 26%, BTP is 12.5%
    const pDataRes = await fetch(`${baseUrl}/api/reports/portfolio-data?portfolioId=${portfolio1Id}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const pData = await pDataRes.json();
    assert.strictEqual(pData.success, true);
    const p1 = pData.portfolios[0];

    const swdaHolding = p1.holdings.find(h => h.ticker === 'SWDA.MI');
    assert.ok(swdaHolding);
    assert.strictEqual(swdaHolding.taxRate, 0.26);
    assert.strictEqual(swdaHolding.taxCategory, 'EQUITY');

    const bftHolding = p1.holdings.find(h => h.ticker === 'BTP-ITALIA-2030');
    assert.ok(bftHolding);
    assert.strictEqual(bftHolding.taxRate, 0.125);
    assert.strictEqual(bftHolding.taxCategory, 'BOND');

    // Sell BTP at a gain in Portfolio 1 (no losses in Portfolio 1)
    await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        portfolioId: portfolio1Id,
        type: 'SELL',
        assetTicker: 'BTP-ITALIA-2030',
        date: '2025-06-10',
        quantity: 5,
        price: 105.00, // bought at 95 -> 10 EUR gain/share * 5 = 50 EUR gain
        commission: 0.00
      })
    });

    // Verify closed positions for Portfolio 1: BTP has 12.5% tax rate and calculates 12.5% tax due
    const closedRes = await fetch(`${baseUrl}/api/reports/closed-positions?portfolioId=${portfolio1Id}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const closedData = await closedRes.json();
    assert.strictEqual(closedData.success, true);
    assert.strictEqual(closedData.operations.length, 1);

    const btpOp = closedData.operations[0];
    assert.strictEqual(btpOp.ticker, 'BTP-ITALIA-2030');
    assert.strictEqual(btpOp.taxCategory, 'BOND');
    assert.strictEqual(btpOp.taxRate, 0.125);
    assert.strictEqual(btpOp.realizedPnl, 50.00);
    assert.strictEqual(btpOp.taxableGain, 50.00);
    assert.strictEqual(btpOp.taxDue, 50.00 * 0.125); // 6.25 EUR
    assert.strictEqual(btpOp.netRealizedGain, 50.00 - (50.00 * 0.125)); // 43.75 EUR
  });

  test('12. Minusvalenze compensation rule: strictly within same portfolio and same asset category', async () => {
    // In Portfolio 2, there is an EQUITY loss (850 EUR from setup).
    // Now sell a BOND in Portfolio 2 at a gain of 100 EUR.
    // The EQUITY loss in Portfolio 2 must NOT compensate the BOND gain!
    await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        portfolioId: portfolio2Id,
        type: 'BUY',
        assetTicker: 'BTP-ITALIA-2030',
        date: '2025-01-10',
        quantity: 10,
        price: 90.00,
        commission: 0.00
      })
    });

    await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        portfolioId: portfolio2Id,
        type: 'SELL',
        assetTicker: 'BTP-ITALIA-2030',
        date: '2025-03-10',
        quantity: 5,
        price: 110.00, // bought at 90 -> 20 EUR gain/share * 5 = 100 EUR gain
        commission: 0.00
      })
    });

    const resP2 = await fetch(`${baseUrl}/api/reports/closed-positions?portfolioId=${portfolio2Id}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const dataP2 = await resP2.json();
    assert.strictEqual(dataP2.success, true);

    const bondSale = dataP2.operations.find(o => o.ticker === 'BTP-ITALIA-2030');
    assert.ok(bondSale);
    assert.strictEqual(bondSale.taxCategory, 'BOND');
    assert.strictEqual(bondSale.taxRate, 0.125);
    assert.strictEqual(bondSale.realizedPnl, 100.00);
    // Because the 850 EUR minusvalenza in Portfolio 2 is EQUITY, it does NOT offset the BOND gain!
    assert.strictEqual(bondSale.compensatedLoss, 0.00);
    assert.strictEqual(bondSale.taxDue, 100.00 * 0.125); // 12.50 EUR
    assert.strictEqual(bondSale.netRealizedGain, 100.00 - 12.50); // 87.50 EUR

    // Now record a BOND loss in Portfolio 2
    const lossRes = await fetch(`${baseUrl}/api/taxes/losses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        portfolioId: portfolio2Id,
        year: 2024,
        amount: 50.00,
        assetType: 'BOND',
        notes: 'Minusvalenza certificata Bond 2024'
      })
    });
    assert.strictEqual(lossRes.status, 201);

    // Verify GET /api/taxes/zainetto returns differentiated tax savings:
    const zainettoRes = await fetch(`${baseUrl}/api/taxes/zainetto?portfolioId=${portfolio2Id}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const zData = await zainettoRes.json();
    assert.strictEqual(zData.success, true);
    assert.ok(zData.summary.byCategory);
    assert.strictEqual(zData.summary.byCategory.equity.taxRate, 0.26);
    assert.strictEqual(zData.summary.byCategory.bond.taxRate, 0.125);
    assert.strictEqual(zData.summary.byCategory.bond.residualAmount, 50.00);
    assert.strictEqual(zData.summary.byCategory.bond.taxSavingsPotential, 50.00 * 0.125);
  });

  test('13. Report and PDF precision: monetary values 0 decimals, percentages 1 decimal, quotes & PMC 1 decimal', async () => {
    // Desktop reports view
    const resDesk = await fetch(`${baseUrl}/reports`, {
      headers: { Cookie: `foliotrack_token=${authToken}` }
    });
    const htmlDesk = await resDesk.text();
    assert.ok(htmlDesk.includes('function formatMoney'), 'Desktop must define formatMoney');
    assert.ok(htmlDesk.includes('function formatPercent'), 'Desktop must define formatPercent');
    assert.ok(htmlDesk.includes('function formatPrice'), 'Desktop must define formatPrice');
    assert.ok(htmlDesk.includes('formatPrice(h.pmc'), 'Desktop holdings table must use formatPrice for PMC');
    assert.ok(htmlDesk.includes('formatPrice(h.currentPrice'), 'Desktop holdings table must use formatPrice for currentPrice');
    assert.ok(htmlDesk.includes('formatPrice(op.pmc'), 'Desktop closed positions table must use formatPrice for PMC');
    assert.ok(htmlDesk.includes('formatPrice(op.sellPrice'), 'Desktop closed positions table must use formatPrice for sellPrice');

    // Mobile reports view
    const resMob = await fetch(`${baseUrl}/reports?view=mobile`, {
      headers: { Cookie: `foliotrack_token=${authToken}` }
    });
    const htmlMob = await resMob.text();
    assert.ok(htmlMob.includes('function formatMoney'), 'Mobile must define formatMoney');
    assert.ok(htmlMob.includes('function formatPercent'), 'Mobile must define formatPercent');
    assert.ok(htmlMob.includes('function formatPrice'), 'Mobile must define formatPrice');
    assert.ok(htmlMob.includes('formatPrice(h.pmc'), 'Mobile holdings row must use formatPrice for PMC');
    assert.ok(htmlMob.includes('formatPrice(h.currentPrice'), 'Mobile holdings row must use formatPrice for currentPrice');
    assert.ok(htmlMob.includes('formatPrice(op.pmc'), 'Mobile closed row must use formatPrice for PMC');
    assert.ok(htmlMob.includes('formatPrice(op.sellPrice'), 'Mobile closed row must use formatPrice for sellPrice');
  });

  test('14. Current assets summary vs historical totals reconcile accurately including dividends, fees, administered taxes, and foreign holdings currency', async () => {
    // Create dedicated EUR portfolio with BUY, partial SELL, DIVIDEND, FEE, and Conto Deposito holding
    const pRes = await fetch(`${baseUrl}/api/portfolios`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        name: 'Portafoglio Verifica Riconciliazione',
        type: 'Investimento',
        currency: 'EUR',
        initialCash: 10000
      })
    });
    assert.strictEqual(pRes.status, 201);
    const pVerifyId = (await pRes.json()).portfolio.id;

    // Register foreign USD asset and EUR Conto Deposito asset
    await fetch(`${baseUrl}/api/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        ticker: 'MSFT_USD_TEST',
        name: 'Microsoft USD Test',
        type: 'EQUITY',
        currency: 'USD',
        currentPrice: 120.00
      })
    });

    await fetch(`${baseUrl}/api/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        ticker: 'CD_TEST_26',
        name: 'Conto Deposito Vincolato Test',
        type: 'DEPOSITO_VINCOLATO',
        currency: 'EUR',
        currentPrice: 1100.00
      })
    });

    // 1. BUY 10 shares of USD asset (cost EUR 1000) and BUY 1 Conto Deposito (cost EUR 1000 -> current value 1100, gain +100, tax 26)
    await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        portfolioId: pVerifyId,
        type: 'BUY',
        assetTicker: 'MSFT_USD_TEST',
        date: '2025-01-10',
        quantity: 10,
        price: 100.00,
        commission: 0
      })
    });
    await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        portfolioId: pVerifyId,
        type: 'BUY',
        assetTicker: 'CD_TEST_26',
        date: '2025-01-12',
        quantity: 1,
        price: 1000.00,
        commission: 0
      })
    });

    // 2. Partial SELL 2 shares of MSFT_USD_TEST at 150 -> realized gain
    await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        portfolioId: pVerifyId,
        type: 'SELL',
        assetTicker: 'MSFT_USD_TEST',
        date: '2025-02-15',
        quantity: 2,
        price: 150.00,
        commission: 0
      })
    });

    // 3. DIVIDEND +100 and FEE -20
    await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        portfolioId: pVerifyId,
        type: 'DIVIDEND',
        assetTicker: 'MSFT_USD_TEST',
        date: '2025-03-01',
        quantity: 1,
        price: 100.00,
        amount: 100.00
      })
    });
    await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        portfolioId: pVerifyId,
        type: 'FEE',
        date: '2025-03-10',
        commission: 20.00,
        amount: 20.00
      })
    });
    await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        portfolioId: pVerifyId,
        type: 'TAX',
        date: '2025-03-15',
        commission: 0,
        tax: 45.00,
        amount: 45.00
      })
    });

    const repRes = await fetch(`${baseUrl}/api/reports/portfolio-data?portfolioId=${pVerifyId}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.strictEqual(repRes.status, 200);
    const repData = await repRes.json();
    const p = repData.portfolios[0];

    // Holding currency must match portfolio currency (EUR), while preserving nativeCurrency (USD)
    const msft = p.holdings.find(h => h.ticker === 'MSFT_USD_TEST');
    assert.ok(msft);
    assert.strictEqual(msft.currency, 'EUR');
    assert.strictEqual(msft.nativeCurrency, 'USD');

    // Section 1: Current assets summary (active holdings only, including Conto Deposito 26% tax)
    const cur = p.currentAssetsSummary;
    assert.ok(cur, 'currentAssetsSummary must be present');
    assert.strictEqual(cur.assetCount, 2);
    assert.ok(Math.abs((cur.grossValue - cur.costBasis) - cur.grossGain) < 0.02);
    assert.ok(cur.estimatedTax >= 26.0, 'Conto Deposito 26 EUR tax must be included in portfolio estimatedTax');
    assert.ok(Math.abs((cur.grossValue - cur.estimatedTax) - cur.netValue) < 0.02);
    assert.ok(Math.abs((cur.grossGain - cur.estimatedTax) - cur.netGain) < 0.02);

    // Section 2: Historical portfolio totals (cash + assets - investedCapital, including dividends & fees)
    const hist = p.historicalSummary;
    assert.ok(hist, 'historicalSummary must be present');
    assert.strictEqual(hist.investedCapital, 10000);
    assert.strictEqual(hist.totalDividends, 100);
    assert.strictEqual(hist.totalTaxes, 45);
    assert.strictEqual(hist.totalFees, 20);
    assert.ok(Math.abs((cur.grossValue + hist.currentCash) - hist.totalValue) < 0.02);
    assert.ok(Math.abs((hist.totalValue - hist.investedCapital) - hist.totalGain) < 0.02);
    assert.ok(Math.abs((hist.totalGain - hist.estimatedTax) - hist.netGain) < 0.02);
    assert.ok(Math.abs((hist.totalValue - hist.estimatedTax) - hist.netValue) < 0.02);
    assert.ok(Math.abs(hist.gainPercent - ((hist.totalGain / hist.investedCapital) * 100)) < 0.01);

    // Report totals match historical summary for single portfolio
    assert.ok(Math.abs(repData.totals.totalGain - hist.totalGain) < 0.02);
    assert.ok(Math.abs(repData.totals.totalEstimatedTax - hist.estimatedTax) < 0.02);
    assert.ok(Math.abs(repData.totals.totalNetGain - hist.netGain) < 0.02);
  });

  test('15. Desktop, mobile views, and PdfReport include valid JS scripts and both summary sections for screen and PDF print', async () => {
    const [resDesk, resMob, resPdfJs] = await Promise.all([
      fetch(`${baseUrl}/reports`, { headers: { Cookie: `foliotrack_token=${authToken}` } }),
      fetch(`${baseUrl}/reports?view=mobile`, { headers: { Cookie: `foliotrack_token=${authToken}` } }),
      fetch(`${baseUrl}/pdf_report.js`, { headers: { Cookie: `foliotrack_token=${authToken}` } })
    ]);

    assert.strictEqual(resDesk.status, 200);
    assert.strictEqual(resMob.status, 200);
    assert.strictEqual(resPdfJs.status, 200);

    const htmlDesk = await resDesk.text();
    const htmlMob = await resMob.text();
    const pdfJs = await resPdfJs.text();

    // Validate inline JS scripts parse without syntax errors (catches mobile template JS regressions)
    const extractInlineScripts = (html) => {
      const scripts = [];
      const re = /<script(?:\s+[^>]*)?>([\s\S]*?)<\/script>/gi;
      let m;
      while ((m = re.exec(html)) !== null) {
        if (m[1] && m[1].trim()) scripts.push(m[1]);
      }
      return scripts;
    };

    for (const s of extractInlineScripts(htmlDesk)) {
      assert.doesNotThrow(() => new vm.Script(s), 'Desktop reports inline JS must be syntactically valid');
    }
    for (const s of extractInlineScripts(htmlMob)) {
      assert.doesNotThrow(() => new vm.Script(s), 'Mobile reports inline JS must be syntactically valid');
    }

    // Both Desktop and Mobile render open-positions header before holdings and historical summary after holdings without duplication
    for (const [label, html] of [['Desktop', htmlDesk], ['Mobile', htmlMob]]) {
      const openPosIdx = html.indexOf('data-section="current-assets-summary"');
      const histIdx = html.indexOf('data-section="historical-portfolio-summary"');
      assert.ok(openPosIdx >= 0, `${label} must include current-assets-summary section`);
      assert.ok(histIdx >= 0, `${label} must include historical-portfolio-summary section`);
      assert.strictEqual(html.match(/data-section="current-assets-summary"/g).length, 1, `${label} must render current-assets-summary once in header`);
      assert.strictEqual(html.match(/data-section="historical-portfolio-summary"/g).length, 1, `${label} must render historical-portfolio-summary once at footer`);
      assert.ok(html.includes('.portfolio-summary-section'), `${label} must style .portfolio-summary-section for PDF printing`);
    }
    assert.ok(htmlDesk.indexOf('${renderPortfolioOpenPositionsHeaderSection(p)}') < htmlDesk.indexOf('${holdingsSectionsHtml}'), 'Desktop places open-positions header before holdings');
    assert.ok(htmlMob.indexOf('${renderMobileOpenPositionsHeaderSection(p)}') < htmlMob.indexOf('${holdingsRows}'), 'Mobile places open-positions header before holdings');
    assert.ok(htmlDesk.includes('Liquidità Cassa') && htmlDesk.indexOf('Liquidità Cassa') < htmlDesk.indexOf('data-section="historical-portfolio-summary"'), 'Desktop shows liquidità in top section, not historical footer');
    const deskHistBlock = htmlDesk.slice(htmlDesk.indexOf('data-section="historical-portfolio-summary"'), htmlDesk.indexOf('function renderPortfolioOpenPositionsHeaderSection') > -1 ? undefined : htmlDesk.indexOf('data.portfolios.forEach'));
    assert.ok(deskHistBlock.includes('Gain Storico Lordo') && deskHistBlock.includes('Gain Storico Netto') && deskHistBlock.includes('Dividendi') && deskHistBlock.includes('TAX'), 'Desktop historical footer includes the 4 requested fields');
    assert.ok(!deskHistBlock.includes('Liquidità Cassa') && !deskHistBlock.includes('Capitale Investito'), 'Desktop historical footer keeps only Gain Storico Lordo, Gain Storico Netto, Dividendi, and TAX');
    assert.ok(pdfJs.includes('.portfolio-summary-section'), 'pdf_report.js must preserve .portfolio-summary-section across PDF pages');
  });

  test('16. Latent losses from negative holdings compensate positive gains in the same tax category to reduce estimated tax', async () => {
    const pRes = await fetch(`${baseUrl}/api/portfolios`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        name: 'Portafoglio Compensazione Posizioni Negative',
        type: 'Investimento',
        currency: 'EUR',
        initialCash: 50000
      })
    });
    assert.strictEqual(pRes.status, 201);
    const portId = (await pRes.json()).portfolio.id;

    // Seed:
    // - EQUITY winner: +5000 EUR
    // - EQUITY loser: -3000 EUR (same category: generates 3000 latent minusvalenza => taxable EQUITY = 2000 * 26% = 520)
    // - BOND/Monetario winner: +2000 EUR (separate category: 2000 * 12.5% = 250)
    await fetch(`${baseUrl}/api/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ ticker: 'WIN_EQ_TEST', name: 'Winner Equity', type: 'EQUITY', currency: 'EUR', currentPrice: 150.0 })
    });
    await fetch(`${baseUrl}/api/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ ticker: 'LOSE_EQ_TEST', name: 'Loser Equity', type: 'EQUITY', currency: 'EUR', currentPrice: 70.0 })
    });
    await fetch(`${baseUrl}/api/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ ticker: 'WIN_BOND_TEST', name: 'Winner Monetary ETF', type: 'ETF', sector: 'Money Market', currency: 'EUR', currentPrice: 120.0 })
    });

    await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ portfolioId: portId, type: 'BUY', assetTicker: 'WIN_EQ_TEST', date: '2025-01-10', quantity: 100, price: 100.0, commission: 0 })
    });
    await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ portfolioId: portId, type: 'BUY', assetTicker: 'LOSE_EQ_TEST', date: '2025-01-11', quantity: 100, price: 100.0, commission: 0 })
    });
    await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ portfolioId: portId, type: 'BUY', assetTicker: 'WIN_BOND_TEST', date: '2025-01-12', quantity: 100, price: 100.0, commission: 0 })
    });

    const repRes = await fetch(`${baseUrl}/api/reports/portfolio-data?portfolioId=${portId}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.strictEqual(repRes.status, 200);
    const p = (await repRes.json()).portfolios[0];

    // Before compensation: 5000*0.26 + 2000*0.125 = 1300 + 250 = 1550 EUR
    // After compensating -3000 EQUITY loss against +5000 EQUITY gain: 2000*0.26 + 2000*0.125 = 520 + 250 = 770 EUR
    assert.strictEqual(Math.round(p.estimatedTax * 100) / 100, 770.00);
    assert.strictEqual(p.currentAssetsSummary.compensatedFromLatent, 3000.00);
    assert.strictEqual(p.currentAssetsSummary.compensatedMinusvalenze, 3000.00);
    assert.strictEqual(p.currentAssetsSummary.grossGain, 4000.00); // +5000 - 3000 + 2000
    assert.strictEqual(p.currentAssetsSummary.netGain, 3230.00); // 4000 - 770
  });

  test('11. PDF Report includes compact first-page portfolio summary with annual returns/GAIN and enforces page breaks per section', async () => {
    const repRes = await fetch(`${baseUrl}/api/reports/portfolio-data`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.strictEqual(repRes.status, 200);
    const data = await repRes.json();

    assert.ok(Array.isArray(data.totals.summaryReturnYears));
    assert.ok(Array.isArray(data.totals.annualReturnsByYear));
    assert.strictEqual(typeof data.totals.annualizedReturnPct, 'number');
    assert.ok(data.portfolios.length >= 2);
    for (const ep of data.portfolios) {
      assert.strictEqual(typeof ep.annualizedReturnPct, 'number');
      assert.ok(Array.isArray(ep.annualReturnsByYear));
    }

    const repHtml = fs.readFileSync(path.join(__dirname, '../private_views/reports.html'), 'utf8');
    const repMobHtml = fs.readFileSync(path.join(__dirname, '../private_views/reports_mobile.html'), 'utf8');
    const pdfJs = fs.readFileSync(path.join(__dirname, '../public/pdf_report.js'), 'utf8');

    assert.ok(repHtml.includes('portfoliosOverviewCard') && repHtml.includes('portfoliosOverviewTableWrap'));
    assert.ok(repHtml.includes('pdf-page-break') && repMobHtml.includes('pdf-page-break'));
    assert.ok(pdfJs.includes('pdf-page-break') && pdfJs.includes('counter(page)'));
  });
});

