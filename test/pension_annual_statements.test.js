const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');

const testDbPath = path.join(__dirname, 'test_pension_annual.db');
process.env.DB_PATH = testDbPath;
const app = require('../src/app');
const { initDb, closeDb, getDb } = require('../src/db');
const {
  parseItalianOrDecimalNumber,
  parsePensionAnnualText
} = require('../src/utils/pensionStatement');

const EXAMPLE_1_TEXT = `(valori in euro) Posizione individuale a fine 2021 Posizione individuale a fine 2022
Comparto Quota
%

N.
quote

Valore
quota

Valore
posizione
individuale

Quota
%
N.
quote
Valore
quota

Valore
posizione
individuale
YELLOW 100,00% 1.314,819 24,748 32.539,15 100,00% 1.405,402 22,439 31.535,81
TOTALE 100,00% 32.539,15 100,00% 31.535,81`;

const EXAMPLE_2_SWITCH_TEXT = `(valori in euro) Posizione individuale a fine 2024 Posizione individuale a fine 2025
Comparto Quota
%

N.
quote

Valore
quota

Valore
posizione
individuale

Quota
%
N.
quote
Valore
quota

Valore
posizione
individuale

DINAMICO 100,00% 1.604,512 25,843 41.465,41
PRUDENTE 100,00% 2.148,708 24,629 52.920,54
TOTALE 100,00% 41.465,41 100,00% 52.920,54`;

describe('Pension Fund Annual Statements (Prospetti Annuali Fondo Pensione)', () => {
  let server;
  let baseUrl;
  let authToken;
  let pensionPortfolioId;

  before(async () => {
    if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
    initDb(testDbPath);

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: process.env.ADMIN_USERNAME || 'admin',
        password: process.env.ADMIN_PASSWORD || 'admin123'
      })
    });
    assert.equal(loginRes.status, 200);
    authToken = (await loginRes.json()).token;

    const portRes = await fetch(`${baseUrl}/api/portfolios`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        name: 'Fondo Pensione Cometa',
        type: 'Pensione',
        currency: 'EUR',
        initialCash: 0,
        taxRate: 15
      })
    });
    assert.equal(portRes.status, 201);
    pensionPortfolioId = (await portRes.json()).portfolio.id;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    closeDb();
    try { if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath); } catch {}
    try { if (fs.existsSync(`${testDbPath}-wal`)) fs.unlinkSync(`${testDbPath}-wal`); } catch {}
    try { if (fs.existsSync(`${testDbPath}-shm`)) fs.unlinkSync(`${testDbPath}-shm`); } catch {}
  });

  test('Parser handles Italian decimals and both pasted PDF statement examples (multi-year & compartment switch)', () => {
    assert.equal(parseItalianOrDecimalNumber('1.314,819'), 1314.819);
    assert.equal(parseItalianOrDecimalNumber('32.539,15'), 32539.15);
    assert.equal(parseItalianOrDecimalNumber('100,00%'), 100);

    const parsed1 = parsePensionAnnualText(EXAMPLE_1_TEXT);
    assert.equal(parsed1.success, true);
    assert.deepEqual(parsed1.years, [2021, 2022]);
    assert.equal(parsed1.entries.length, 2);
    assert.equal(parsed1.entries[0].year, 2021);
    assert.equal(parsed1.entries[0].compartment, 'YELLOW');
    assert.equal(parsed1.entries[0].units, 1314.819);
    assert.equal(parsed1.entries[0].unitValue, 24.748);
    assert.equal(parsed1.entries[0].positionValue, 32539.15);
    assert.equal(parsed1.entries[1].year, 2022);
    assert.equal(parsed1.entries[1].compartment, 'YELLOW');
    assert.equal(parsed1.entries[1].units, 1405.402);
    assert.equal(parsed1.entries[1].unitValue, 22.439);
    assert.equal(parsed1.entries[1].positionValue, 31535.81);

    const parsed2 = parsePensionAnnualText(EXAMPLE_2_SWITCH_TEXT);
    assert.equal(parsed2.success, true);
    assert.deepEqual(parsed2.years, [2024, 2025]);
    assert.equal(parsed2.entries.length, 2);
    const e2024 = parsed2.entries.find(e => e.year === 2024);
    const e2025 = parsed2.entries.find(e => e.year === 2025);
    assert.equal(e2024.compartment, 'DINAMICO');
    assert.equal(e2024.units, 1604.512);
    assert.equal(e2024.unitValue, 25.843);
    assert.equal(e2024.positionValue, 41465.41);
    assert.equal(e2025.compartment, 'PRUDENTE');
    assert.equal(e2025.units, 2148.708);
    assert.equal(e2025.unitValue, 24.629);
    assert.equal(e2025.positionValue, 52920.54);
  });

  test('API workflow: parse, save 2021-2022, then save switch 2024-2025, reconcile holdings/cash/quotes, and delete year', async () => {
    // 1. Parse preview endpoint
    const parseRes = await fetch(`${baseUrl}/api/portfolios/${pensionPortfolioId}/pension-annual/parse`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({ rawText: EXAMPLE_1_TEXT })
    });
    assert.equal(parseRes.status, 200);
    const parseData = await parseRes.json();
    assert.equal(parseData.success, true);
    assert.equal(parseData.parsed.entries.length, 2);

    // 2. Save Example 1 (2021 & 2022 YELLOW)
    const save1Res = await fetch(`${baseUrl}/api/portfolios/${pensionPortfolioId}/pension-annual`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        entries: parseData.parsed.entries,
        replaceYears: [2021, 2022]
      })
    });
    assert.equal(save1Res.status, 200);
    const save1Data = await save1Res.json();
    assert.equal(save1Data.success, true);
    assert.equal(save1Data.portfolio.currentCash, 0);
    assert.ok(Math.abs(save1Data.portfolio.totalValue - 31535.81) < 0.05);
    assert.equal(save1Data.portfolio.metrics.holdings.length, 1);
    assert.equal(save1Data.portfolio.metrics.holdings[0].quantity, 1405.402);
    assert.equal(save1Data.portfolio.metrics.holdings[0].currentPrice, 22.439);

    // 3. Save Example 2 (2024 DINAMICO -> 2025 PRUDENTE switch)
    const save2Res = await fetch(`${baseUrl}/api/portfolios/${pensionPortfolioId}/pension-annual`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        rawText: EXAMPLE_2_SWITCH_TEXT,
        replaceYears: [2024, 2025]
      })
    });
    assert.equal(save2Res.status, 200);
    const save2Data = await save2Res.json();
    assert.equal(save2Data.success, true);
    assert.equal(save2Data.portfolio.currentCash, 0, 'Cash must balance to 0 after compartment switches and buys');
    // At end of 2025, only PRUDENTE holds open units (2148.708 * 24.629 = 52920.54); YELLOW & DINAMICO were switched out
    const holdings = save2Data.portfolio.metrics.holdings;
    assert.equal(holdings.length, 1);
    assert.equal(holdings[0].ticker, `FP_${pensionPortfolioId}_PRUDENTE`);
    assert.equal(holdings[0].quantity, 2148.708);
    assert.equal(holdings[0].currentPrice, 24.629);
    assert.ok(Math.abs(save2Data.portfolio.totalValue - 52920.54) < 0.1);
    // Check asset_quotes stored year-end NAVs
    const db = getDb();
    const q2024 = db.prepare(`SELECT close FROM asset_quotes WHERE ticker = ? AND date = '2024-12-31'`).get(`FP_${pensionPortfolioId}_DINAMICO`);
    assert.equal(q2024.close, 25.843);

    // 4. GET saved annual summary
    const getRes = await fetch(`${baseUrl}/api/portfolios/${pensionPortfolioId}/pension-annual`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const getData = await getRes.json();
    assert.equal(getData.yearsSummary.length, 4);

    // 5. Delete 2025 -> should revert open position cleanly to 2024 DINAMICO!
    const delRes = await fetch(`${baseUrl}/api/portfolios/${pensionPortfolioId}/pension-annual/2025`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(delRes.status, 200);
    const delData = await delRes.json();
    assert.equal(delData.yearsSummary.length, 3);
    assert.equal(delData.portfolio.metrics.holdings.length, 1);
    assert.equal(delData.portfolio.metrics.holdings[0].ticker, `FP_${pensionPortfolioId}_DINAMICO`);
    assert.ok(Math.abs(delData.portfolio.totalValue - 41465.41) < 0.1);
  });

  test('Frontend pension_annual_modal.js and portfolio detail views integrate cleanly', () => {
    const modalJs = fs.readFileSync(path.join(__dirname, '../public/pension_annual_modal.js'), 'utf8');
    const detailDesktop = fs.readFileSync(path.join(__dirname, '../private_views/portfolio_detail.html'), 'utf8');
    const detailMobile = fs.readFileSync(path.join(__dirname, '../private_views/portfolio_detail_mobile.html'), 'utf8');
    const portPageJs = fs.readFileSync(path.join(__dirname, '../public/portfolios_page.js'), 'utf8');

    assert.doesNotThrow(() => new vm.Script(modalJs));
    assert.ok(detailDesktop.includes('pensionAnnualBtn') && detailDesktop.includes('/pension_annual_modal.js'));
    assert.ok(detailMobile.includes('mPensionAnnualBtn') && detailMobile.includes('/pension_annual_modal.js'));
    assert.ok(portPageJs.includes('openPensionAnnual=1'));
  });
});
