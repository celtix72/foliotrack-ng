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
  parsePensionAnnualText,
  parsePensionOperationsText
} = require('../src/utils/pensionStatement');

const EXAMPLE_NO_PCT_NO_YEARS_TEXT = `Comparto Quota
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
YELLOW 100,00 1.137,339 21,975 24.993,04 100,00 1.229,643 23,055 28.349,41
TOTALE 100,00 24.993,04 100,00 28.349,41`;

const EXAMPLE_OPS_2022_TEXT = `Tipo
Ope* Data Ope Comparto* Entrate Uscite
Spese
dirett.
a carico
Ammon.
investito/
disinvestito
Data val.
quota
Val.
quota
N. quota

Contr.
lav.
Contr.
dat .lav. TFR Altro

CT 17/01/22 YELLOW 108,71 35,33 29,90 0,00 0,00 0,00 173,94 31/01 24,278 7,165
CT 17/01/22 YELLOW 108,71 35,33 29,90 0,00 0,00 20,00 153,94 31/01 24,278 6,341
CT 17/01/22 YELLOW 110,39 35,88 30,36 0,00 0,00 0,00 176,63 31/01 24,278 7,275
CT 20/04/22 YELLOW 109,61 35,63 30,15 0,00 0,00 0,00 175,39 29/04 23,395 7,497
CT 20/04/22 YELLOW 109,61 35,63 30,14 0,00 0,00 0,00 175,38 29/04 23,395 7,496
CT 20/04/22 YELLOW 109,61 35,63 30,14 0,00 0,00 0,00 175,38 29/04 23,395 7,496
CT 18/07/22 YELLOW 111,29 36,17 30,60 0,00 0,00 0,00 178,06 29/07 23,141 7,695
CT 18/07/22 YELLOW 114,92 37,35 31,60 0,00 0,00 0,00 183,87 29/07 23,141 7,946
CT 18/07/22 YELLOW 110,97 36,07 30,52 0,00 0,00 0,00 177,56 29/07 23,141 7,673
CT 17/10/22 YELLOW 110,97 36,07 30,52 0,00 0,00 0,00 177,56 31/10 22,196 8,000
CT 17/10/22 YELLOW 110,97 36,07 30,52 0,00 0,00 0,00 177,56 31/10 22,196 8,000
CT 17/10/22 YELLOW 110,97 36,07 30,52 0,00 0,00 0,00 177,56 31/10 22,196 8,000
TOTALE YELLOW 1.326,73 431,23 364,87 0,00 0,00 20,00 2.102,83 90,582`;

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

  test('Detailed monthly operations parser handles 12 CT rows, direct expenses, valuation dates, and TOTALE verification', () => {
    const parsed = parsePensionOperationsText(EXAMPLE_OPS_2022_TEXT);
    assert.equal(parsed.success, true);
    assert.deepEqual(parsed.years, [2022]);
    assert.equal(parsed.operations.length, 12);
    assert.equal(parsed.warnings.length, 0);

    const row1 = parsed.operations[0];
    assert.equal(row1.opType, 'CT');
    assert.equal(row1.opDate, '2022-01-17');
    assert.equal(row1.valDate, '2022-01-31');
    assert.equal(row1.compartment, 'YELLOW');
    assert.equal(row1.contrLav, 108.71);
    assert.equal(row1.contrDatLav, 35.33);
    assert.equal(row1.tfr, 29.90);
    assert.equal(row1.spese, 0);
    assert.equal(row1.investedAmount, 173.94);
    assert.equal(row1.unitValue, 24.278);
    assert.equal(row1.units, 7.165);

    const row2 = parsed.operations[1];
    assert.equal(row2.spese, 20.0);
    assert.equal(row2.investedAmount, 153.94);
    assert.equal(row2.units, 6.341);

    const row10 = parsed.operations[9];
    assert.equal(row10.opDate, '2022-10-17');
    assert.equal(row10.valDate, '2022-10-31');
    assert.equal(row10.unitValue, 22.196);
    assert.equal(row10.units, 8.0);
  });

  test('API workflow for detailed operations: integrates with prior baseline year, saves exact quotes/fees, and supports year deletion', async () => {
    // Create a fresh Pension portfolio for combined 2021 annual baseline + 2022 monthly operations test
    const pRes = await fetch(`${baseUrl}/api/portfolios`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        name: 'Cometa Mensile Test',
        type: 'Pensione',
        currency: 'EUR',
        initialCash: 0,
        taxRate: 15
      })
    });
    const pId = (await pRes.json()).portfolio.id;

    // 1. Seed 2021 annual position: YELLOW 1314.819 @ 24.748 = 32539.15
    const aRes = await fetch(`${baseUrl}/api/portfolios/${pId}/pension-annual`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        entries: [{ year: 2021, compartment: 'YELLOW', quotaPct: 100, units: 1314.819, unitValue: 24.748, positionValue: 32539.15 }],
        replaceYears: [2021]
      })
    });
    assert.equal(aRes.status, 200);

    // 2. Parse detailed 2022 operations
    const parseRes = await fetch(`${baseUrl}/api/portfolios/${pId}/pension-operations/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ rawText: EXAMPLE_OPS_2022_TEXT })
    });
    assert.equal(parseRes.status, 200);
    const parseData = await parseRes.json();
    assert.equal(parseData.parsed.operations.length, 12);

    // 3. Save detailed 2022 operations
    const saveRes = await fetch(`${baseUrl}/api/portfolios/${pId}/pension-operations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ operations: parseData.parsed.operations, replaceExistingForYears: true })
    });
    assert.equal(saveRes.status, 200);
    const saveData = await saveRes.json();
    assert.equal(saveData.operations.length, 12);
    assert.equal(saveData.operationsSummary[0].totalSpese, 20.0);
    assert.equal(saveData.operationsSummary[0].totalInvested, 2102.83);
    assert.equal(saveData.portfolio.currentCash, 0);
    assert.equal(saveData.portfolio.metrics.holdings.length, 1);

    const expectedUnits = 1314.819 + 90.584; // sum of 12 rounded operation units
    assert.ok(Math.abs(saveData.portfolio.metrics.holdings[0].quantity - expectedUnits) < 0.005);
    assert.equal(saveData.portfolio.metrics.holdings[0].currentPrice, 22.196);
    assert.ok(Math.abs(saveData.portfolio.investedCapital - 34661.98) < 0.05);

    const db = getDb();
    const janQuote = db.prepare(`SELECT close FROM asset_quotes WHERE ticker = ? AND date = '2022-01-31'`).get(`FP_${pId}_YELLOW`);
    const julQuote = db.prepare(`SELECT close FROM asset_quotes WHERE ticker = ? AND date = '2022-07-29'`).get(`FP_${pId}_YELLOW`);
    assert.equal(janQuote.close, 24.278);
    assert.equal(julQuote.close, 23.141);

    // 4. Delete 2022 detailed operations -> reverts cleanly to 2021 position
    const delRes = await fetch(`${baseUrl}/api/portfolios/${pId}/pension-operations/2022`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(delRes.status, 200);
    const delData = await delRes.json();
    assert.equal(delData.operations.length, 0);
    assert.equal(delData.portfolio.metrics.holdings[0].quantity, 1314.819);
    assert.ok(Math.abs(delData.portfolio.totalValue - 32539.15) < 0.05);
  });

  test('Initial cumulative position: parses table without % or year headers, tracks optional costBasis, and stacks subsequent years', async () => {
    // 1. Without fallbackYears -> detects 2 columns and returns needsYears hint
    const noYr = parsePensionAnnualText(EXAMPLE_NO_PCT_NO_YEARS_TEXT);
    assert.equal(noYr.success, false);
    assert.equal(noYr.needsYears, true);
    assert.equal(noYr.detectedColumnsCount, 2);

    // 2. With fallbackYears [2019, 2020] -> parses both columns cleanly without % signs
    const withYr = parsePensionAnnualText(EXAMPLE_NO_PCT_NO_YEARS_TEXT, { fallbackYears: '2019, 2020' });
    assert.equal(withYr.success, true);
    assert.deepEqual(withYr.years, [2019, 2020]);
    assert.equal(withYr.entries[0].units, 1137.339);
    assert.equal(withYr.entries[0].unitValue, 21.975);
    assert.equal(withYr.entries[0].positionValue, 24993.04);
    assert.equal(withYr.entries[1].units, 1229.643);
    assert.equal(withYr.entries[1].unitValue, 23.055);
    assert.equal(withYr.entries[1].positionValue, 28349.41);

    // Create fresh portfolio for cumulative initial position + 2021 + 2022 stacking
    const pRes = await fetch(`${baseUrl}/api/portfolios`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        name: 'Cometa Storico Cumulato',
        type: 'Pensione',
        currency: 'EUR',
        initialCash: 0,
        taxRate: 15
      })
    });
    const pId = (await pRes.json()).portfolio.id;

    // Parse initial position snippet -> extracts closing 2020 column (1229.643 @ 23.055 = 28349.41)
    const initParseRes = await fetch(`${baseUrl}/api/portfolios/${pId}/pension-initial/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ rawText: EXAMPLE_NO_PCT_NO_YEARS_TEXT, positionDate: '2020-12-31' })
    });
    assert.equal(initParseRes.status, 200);
    const initParsed = await initParseRes.json();
    assert.equal(initParsed.parsed.initialPositions.length, 1);
    assert.equal(initParsed.parsed.initialPositions[0].units, 1229.643);
    assert.equal(initParsed.parsed.initialPositions[0].unitValue, 23.055);
    assert.equal(initParsed.parsed.initialPositions[0].positionValue, 28349.41);

    // Save initial position with custom historical costBasis = 24000 EUR
    const posPayload = { ...initParsed.parsed.initialPositions[0], costBasis: 24000 };
    const initSaveRes = await fetch(`${baseUrl}/api/portfolios/${pId}/pension-initial`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ positions: [posPayload] })
    });
    assert.equal(initSaveRes.status, 200);
    const initSaved = await initSaveRes.json();
    assert.equal(initSaved.portfolio.currentCash, 0);
    assert.equal(initSaved.portfolio.investedCapital, 24000);
    assert.ok(Math.abs(initSaved.portfolio.totalValue - 28349.41) < 0.05);
    assert.ok(Math.abs(initSaved.portfolio.unrealizedPnl - 4349.41) < 0.1);

    // Stack 2021 annual snapshot (1314.819 units) on top of 2020 initial (1229.643 units) -> should buy only delta +85.176 units!
    const annRes = await fetch(`${baseUrl}/api/portfolios/${pId}/pension-annual`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        entries: [{ year: 2021, compartment: 'YELLOW', quotaPct: 100, units: 1314.819, unitValue: 24.748, positionValue: 32539.15 }],
        replaceYears: [2021]
      })
    });
    assert.equal(annRes.status, 200);
    const annData = await annRes.json();
    assert.equal(annData.portfolio.currentCash, 0);
    assert.equal(annData.portfolio.metrics.holdings[0].quantity, 1314.819);
    assert.ok(Math.abs(annData.portfolio.totalValue - 32539.15) < 0.05);

    // Delete initial position cleanly
    const delInitRes = await fetch(`${baseUrl}/api/portfolios/${pId}/pension-initial/all`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(delInitRes.status, 200);
    const delInitData = await delInitRes.json();
    assert.equal(delInitData.initialPositions.length, 0);
  });

  test('Compartment switch (SO -> SIA+), RSDA administrative surplus rebate, and one-off CU reconcile cleanly to 0 cash and exact netDeposits', async () => {
    const EXAMPLE_OPS_2025_SWITCH_TEXT = `▪ Dettaglio delle operazioni effettuate nell’anno
Tipo
Ope* Data Ope Comparto** Entrate Uscite
Spese
dirett.
a carico
Ammon.
investito/
disinvestito
Data val.
quota
Val.
quota
N. quota

Contr.
lav.
Contr.
dat. lav. TFR Altro

CT 16/01/25 DINAMICO 139,47 48,81 38,35 0,00 0,00 20,00 206,63 31/01 26,214 7,882
CT 16/01/25 DINAMICO 111,88 39,16 30,77 0,00 0,00 0,00 181,81 31/01 26,214 6,936
CT 16/01/25 DINAMICO 122,43 42,85 33,67 0,00 0,00 0,00 198,95 31/01 26,214 7,589
CT 16/04/25 DINAMICO 122,43 42,85 33,67 0,00 0,00 0,00 198,95 30/04 26,642 7,468
CT 16/04/25 DINAMICO 126,77 44,37 34,86 0,00 0,00 0,00 206,00 30/04 26,642 7,732
CT 16/04/25 DINAMICO 122,43 42,85 33,67 0,00 0,00 0,00 198,95 30/04 26,642 7,468
RSDA 30/06/25 DINAMICO 0,00 0,00 0,00 0,00 0,00 -14,53 14,53 30/06 27,582 0,527
CT 16/07/25 DINAMICO 122,43 42,85 33,67 0,00 0,00 0,00 198,95 31/07 27,948 7,119
CT 16/07/25 DINAMICO 122,43 42,85 33,67 0,00 0,00 0,00 198,95 31/07 27,948 7,119
CT 16/07/25 DINAMICO 122,43 42,85 33,67 0,00 0,00 0,00 198,95 31/07 27,948 7,119
CT 16/10/25 DINAMICO 122,43 42,85 33,67 0,00 0,00 0,00 198,95 31/10 29,272 6,797
CT 16/10/25 DINAMICO 122,43 42,85 33,67 0,00 0,00 0,00 198,95 31/10 29,272 6,797
CT 16/10/25 DINAMICO 122,43 42,85 33,67 0,00 0,00 0,00 198,95 31/10 29,272 6,797
SO 28/11/25 DINAMICO 0,00 0,00 0,00 0,00 -49.620,54 0,00 -49.620,54 28/11 29,329 -1.691,859
SIA+ 28/11/25 PRUDENTE 0,00 0,00 0,00 49.620,54 0,00 0,00 49.620,54 28/11 24,629 2.014,720
CU 15/12/25 PRUDENTE 3.300,00 0,00 0,00 0,00 0,00 0,00 3.300,00 31/12 24,629 133,988
TOTALE DINAMICO 1.479,99 517,99 407,01 0,00 -49.620,54 5,47 -47.221,02 -1.604,512
TOTALE PRUDENTE 3.300,00 0,00 0,00 49.620,54 0,00 0,00 52.920,54 2.148,708
TOTALE 4.779,99 517,99 407,01 49.620,54 -49.620,54 5,47 5.699,52`;

    // 1. Parse text & verify signed compartment + grand TOTALE rows without warnings
    const parsed = parsePensionOperationsText(EXAMPLE_OPS_2025_SWITCH_TEXT);
    assert.equal(parsed.success, true);
    assert.equal(parsed.operations.length, 16);
    assert.equal(parsed.warnings.length, 0, `Unexpected warnings: ${parsed.warnings.join('; ')}`);
    assert.equal(parsed.totalsByCompartment.DINAMICO.investedAmount, -47221.02);
    assert.equal(parsed.totalsByCompartment.DINAMICO.units, -1604.512);
    assert.equal(parsed.totalsByCompartment.PRUDENTE.investedAmount, 52920.54);
    assert.equal(parsed.totalsByCompartment.PRUDENTE.units, 2148.708);
    assert.equal(parsed.totalsByCompartment.TOTALE.investedAmount, 5699.52);
    assert.equal(parsed.totalsByCompartment.TOTALE.units, null);

    const rsdaOp = parsed.operations.find(o => o.opType === 'RSDA');
    assert.ok(rsdaOp);
    assert.equal(rsdaOp.spese, -14.53);
    assert.equal(rsdaOp.investedAmount, 14.53);
    assert.equal(rsdaOp.actionType, 'BUY');

    const soOp = parsed.operations.find(o => o.opType === 'SO');
    assert.ok(soOp);
    assert.equal(soOp.actionType, 'SELL');
    assert.equal(soOp.units, 1691.859);
    assert.equal(soOp.uscite, 49620.54);

    const siaOp = parsed.operations.find(o => o.opType === 'SIA+');
    assert.ok(siaOp);
    assert.equal(siaOp.actionType, 'BUY');
    assert.equal(siaOp.compartment, 'PRUDENTE');
    assert.equal(siaOp.altro, 49620.54);
    assert.equal(siaOp.units, 2014.72);

    // 2. Stack 2024 DINAMICO baseline + 2025 switch statement in a live portfolio
    const pRes = await fetch(`${baseUrl}/api/portfolios`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        name: 'Cometa Switch Comparto',
        type: 'Pensione',
        currency: 'EUR',
        initialCash: 0,
        taxRate: 15
      })
    });
    const pId = (await pRes.json()).portfolio.id;

    // 2024 closing DINAMICO position: 1.604,512 units @ 25,843 = 41.465,41 EUR
    const ann2024Res = await fetch(`${baseUrl}/api/portfolios/${pId}/pension-annual`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        entries: [{ year: 2024, compartment: 'DINAMICO', quotaPct: 100, units: 1604.512, unitValue: 25.843, positionValue: 41465.41 }],
        replaceYears: [2024]
      })
    });
    assert.equal(ann2024Res.status, 200);

    // Save 2025 operations -> SO exits DINAMICO (including 0.003 dust clamp), SIA+ enters PRUDENTE with internal proceeds
    const opsSaveRes = await fetch(`${baseUrl}/api/portfolios/${pId}/pension-operations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ operations: parsed.operations, replaceExistingForYears: true })
    });
    assert.equal(opsSaveRes.status, 200);
    const opsSaved = await opsSaveRes.json();

    assert.equal(opsSaved.portfolio.currentCash, 0);
    assert.equal(opsSaved.portfolio.metrics.holdings.length, 1);
    assert.equal(opsSaved.portfolio.metrics.holdings[0].name, 'Cometa Switch Comparto - PRUDENTE');
    assert.equal(opsSaved.portfolio.metrics.holdings[0].quantity, 2148.708);
    assert.ok(Math.abs(opsSaved.portfolio.totalValue - 52920.54) < 0.05);

    // Real out-of-pocket contributions: 2024 (41465.41) + 2025 CT (2404.99) + 2025 CU (3300.00) = 47170.40
    // Must NOT double-count 49620.54 switch-in or 14.53 RSDA rebate as user deposits!
    // Pension rules: ZERO dividends, ZERO realized P&L / closedPositions on switches!
    assert.ok(Math.abs(opsSaved.portfolio.investedCapital - 47170.40) < 0.1, `Expected investedCapital ~47170.40, got ${opsSaved.portfolio.investedCapital}`);
    assert.equal(opsSaved.portfolio.metrics.totalDividends, 0);
    assert.equal(opsSaved.portfolio.metrics.realizedPnl, 0);
    assert.equal((opsSaved.portfolio.metrics.closedPositions || []).length, 0);
  });

  test('Known compartment rename (YELLOW -> DINAMICO) bridges 2024->2025 without orphan YELLOW position, and healOutdatedPensionSwitchPortfolios auto-repairs legacy DB state', async () => {
    const {
      syncPensionAnnualTransactions,
      healOutdatedPensionSwitchPortfolios
    } = require('../src/utils/pensionStatement');

    const pRes = await fetch(`${baseUrl}/api/portfolios`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        name: 'Fondo Telemaco Rename Switch',
        type: 'Pensione',
        currency: 'EUR',
        initialCash: 0,
        taxRate: 15
      })
    });
    const pId = (await pRes.json()).portfolio.id;

    // 1. Initial position as of 2020-12-31 (1.229,643 @ 23,055) + redundant 2020 op (must be skipped by <= initDate guard)
    await fetch(`${baseUrl}/api/portfolios/${pId}/pension-initial`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        positions: [{ positionDate: '2020-12-31', compartment: 'YELLOW', units: 1229.643, unitValue: 23.055, positionValue: 28349.41 }]
      })
    });

    const opsPayload = [
      { opType: 'CT', opDate: '2020-10-19', valDate: '2020-10-30', year: 2020, compartment: 'YELLOW', contrLav: 106.89, contrDatLav: 32, tfr: 29.47, altro: 0, uscite: 0, spese: 0, investedAmount: 168.36, unitValue: 21.866, units: 7.7, actionType: 'BUY' },
      { opType: 'CT', opDate: '2024-10-16', valDate: '2024-10-31', year: 2024, compartment: 'YELLOW', contrLav: 6000, contrDatLav: 2000, tfr: 1594.77, altro: 0, uscite: 0, spese: 0, investedAmount: 9594.77, unitValue: 25.595, units: 374.869, actionType: 'BUY' },
      { opType: 'CT', opDate: '2025-10-16', valDate: '2025-10-31', year: 2025, compartment: 'DINAMICO', contrLav: 1479.99, contrDatLav: 517.99, tfr: 407.01, altro: 0, uscite: 0, spese: 20.00, investedAmount: 2384.99, unitValue: 27.467, units: 86.823, actionType: 'BUY' },
      { opType: 'RSDA', opDate: '2025-06-30', valDate: '2025-06-30', year: 2025, compartment: 'DINAMICO', contrLav: 0, contrDatLav: 0, tfr: 0, altro: 0, uscite: 0, spese: -14.53, investedAmount: 14.53, unitValue: 27.582, units: 0.527, actionType: 'BUY' },
      { opType: 'SO', opDate: '2025-11-28', valDate: '2025-11-28', year: 2025, compartment: 'DINAMICO', contrLav: 0, contrDatLav: 0, tfr: 0, altro: 0, uscite: 49620.54, spese: 0, investedAmount: 49620.54, unitValue: 29.329, units: 1691.859, actionType: 'SELL' },
      { opType: 'SIA+', opDate: '2025-11-28', valDate: '2025-11-28', year: 2025, compartment: 'PRUDENTE', contrLav: 0, contrDatLav: 0, tfr: 0, altro: 49620.54, uscite: 0, spese: 0, investedAmount: 49620.54, unitValue: 24.629, units: 2014.720, actionType: 'BUY' },
      { opType: 'CU', opDate: '2025-12-15', valDate: '2025-12-31', year: 2025, compartment: 'PRUDENTE', contrLav: 3300, contrDatLav: 0, tfr: 0, altro: 0, uscite: 0, spese: 0, investedAmount: 3300, unitValue: 24.629, units: 133.988, actionType: 'BUY' }
    ];

    const saveRes = await fetch(`${baseUrl}/api/portfolios/${pId}/pension-operations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ operations: opsPayload, replaceExistingForYears: true })
    });
    assert.equal(saveRes.status, 200);
    const saved = await saveRes.json();

    assert.equal(saved.portfolio.currentCash, 0);
    assert.equal(saved.portfolio.metrics.holdings.length, 1);
    assert.equal(saved.portfolio.metrics.holdings[0].name, 'Fondo Telemaco Rename Switch - PRUDENTE');
    assert.equal(saved.portfolio.metrics.holdings[0].quantity, 2148.708);
    assert.ok(Math.abs(saved.portfolio.totalValue - 52920.54) < 0.05);
    assert.equal(saved.portfolio.metrics.totalDividends, 0);
    assert.equal(saved.portfolio.metrics.realizedPnl, 0);
    assert.ok(Math.abs(saved.portfolio.investedCapital - 43649.17) < 0.1, `Expected 43649.17, got ${saved.portfolio.investedCapital}`);

    const db = getDb();
    db.prepare(`UPDATE transactions SET quantity = 87.35 WHERE portfolioId = ? AND type = 'SELL' AND notes LIKE '[FP_OP_2025]%SO%'`).run(pId);
    const healed = healOutdatedPensionSwitchPortfolios(db);
    assert.ok(healed.includes(pId));
    const fixedSell = db.prepare(`SELECT quantity FROM transactions WHERE portfolioId = ? AND type = 'SELL' AND notes LIKE '[FP_OP_2025]%SO%'`).get(pId);
    assert.ok(Math.abs(fixedSell.quantity - 1691.862) < 0.01);
    assert.equal(healOutdatedPensionSwitchPortfolios(db).includes(pId), false);
    assert.ok(typeof syncPensionAnnualTransactions === 'function');
  });

  test('Full Fondo Telemaco PDF upload: handles all operation types, IN CORSO, tax-free switches, 0 dividends, yearly KPIs, dedup incremental reload, and reset', async () => {
    const buildSimplePdf = (lines) => {
      const esc = (s) => s.replace(/€/g, '').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
      const streamLines = ['BT', '/F1 9 Tf'];
      let y = 780;
      for (const ln of lines) {
        streamLines.push(`1 0 0 1 30 ${y} Tm (${esc(ln)}) Tj`);
        y -= 14;
      }
      streamLines.push('ET');
      const streamContent = streamLines.join('\n');
      const objs = [
        '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
        '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
        '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 820] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
        `4 0 obj\n<< /Length ${Buffer.byteLength(streamContent, 'latin1')} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
        '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n'
      ];
      let pdf = '%PDF-1.4\n';
      const offsets = [];
      for (const o of objs) {
        offsets.push(Buffer.byteLength(pdf, 'latin1'));
        pdf += o;
      }
      const xrefPos = Buffer.byteLength(pdf, 'latin1');
      pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
      for (const off of offsets) {
        pdf += String(off).padStart(10, '0') + ' 00000 n \n';
      }
      pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
      return Buffer.from(pdf, 'latin1');
    };

    const pdfLinesV1 = [
      'Codice Fiscale: MNTMRA72L09L736Z Valore Posizione: 57.796,75€ Data Valore Quota: 30/11/2026',
      'Contributo una tantum 18/12/2026 3.100,00€ 0,00€ 0,00€ 0,00€ 0,00€ 3.100,00€ 0,000 0,000€ IN CORSO Abbinato',
      'Attivazione LifeCycle 30/11/2025 21.247,39€ 7.664,18€ 5.926,31€ 14.782,66€ 0,00€ 49.620,54€ PRUDENTE 2.014,720 24,629€ 28/11/2025 Abbinato',
      'Switch uscita 30/11/2025 -21.247,39€ -7.664,18€ -5.926,31€ -14.782,66€ 0,00€ -49.620,54€ DINAMICO -1.691,859 29,329€ 28/11/2025 Abbinato',
      'Distribuzione avanzo 31/12/2024 0,00€ 0,00€ 0,00€ 0,00€ -14,53€ 14,53€ DINAMICO 0,527 27,582€ 30/06/2025 Abbinato',
      'Contributo 30/11/2024 FIBERCOP S.P.A 22.000,00€ 7.500,00€ 5.279,44€ 0,00€ 20,00€ 34.759,44€ DINAMICO 1.188,965 29,235€ 31/01/2025 Abbinato',
      'Prelievo spese 31/01/2015 TELECOM ITALIA SPA 0,00€ 0,00€ 0,00€ 0,00€ 21,00€ -21,00€ DINAMICO -1,135 18,503€ 31/01/2015 Abbinato',
      'Switch ingresso 31/12/2013 0,00€ 0,00€ 0,00€ 8.618,45€ 0,00€ 8.618,45€ DINAMICO 503,502 17,117€ 31/12/2013 Abbinato',
      'Switch uscita 31/12/2013 0,00€ 0,00€ 0,00€ -8.618,45€ 0,00€ -8.618,45€ CRESCITA -500,578 17,217€ 31/12/2013 Abbinato',
      'Anticipazione 30/04/2012 0,00€ 0,00€ 0,00€ -5.000,00€ 0,00€ -5.000,00€ CRESCITA -347,850 14,374€ 30/04/2012 Abbinato',
      'Contributo 31/12/2011 TELECOM ITALIA SPA 10.000,00€ 3.000,00€ 1.800,00€ 0,00€ 0,00€ 14.800,00€ CRESCITA 848,428 17,444€ 31/01/2012 Abbinato',
      'Storno 30/09/2003 TELECOM ITALIA SPA 0,00€ -17,29€ -17,29€ 0,00€ 0,00€ -34,58€ MONOCOMPARTO -3,216 10,758€ 31/01/2002 Abbinato',
      'Contributo 30/11/2000 TELECOM ITALIA SPA 4,65€ 4,65€ 0,00€ 0,00€ 9,30€ 0,00€ MONOCOMPARTO 0,000 10,329€ 28/02/2001 Abbinato',
      'Contributo 31/10/2000 TELECOM ITALIA SPA 2,93€ 2,93€ 2,93€ 0,00€ 0,00€ 8,79€ MONOCOMPARTO 3,216 10,329€ 31/01/2001 Abbinato'
    ];

    const pRes = await fetch(`${baseUrl}/api/portfolios`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        name: 'Fondo Telemaco PDF Test',
        type: 'Pensione',
        currency: 'EUR',
        initialCash: 50000,
        taxRate: 15
      })
    });
    const pId = (await pRes.json()).portfolio.id;

    // 1. Parse binary PDF via multipart /pension-pdf/parse
    const pdfBufV1 = buildSimplePdf(pdfLinesV1);
    const fd1 = new FormData();
    fd1.append('file', new Blob([pdfBufV1], { type: 'application/pdf' }), 'telemaco.pdf');
    const parseRes = await fetch(`${baseUrl}/api/portfolios/${pId}/pension-pdf/parse`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
      body: fd1
    });
    assert.equal(parseRes.status, 200);
    const parsedData = await parseRes.json();
    assert.equal(parsedData.success, true);
    assert.equal(parsedData.parsed.operations.length, 13);
    assert.equal(parsedData.parsed.statementMeta.reportedPositionValue, 57796.75);
    assert.equal(parsedData.parsed.statementMeta.reportedNavDate, '2026-11-30');
    assert.equal(parsedData.parsed.dedup.newCount, 13);

    // 2. Import with mode='reset' -> wipes initialCash=50000 completely and builds from 0
    const imp1Res = await fetch(`${baseUrl}/api/portfolios/${pId}/pension-pdf/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        operations: parsedData.parsed.operations,
        statementMeta: parsedData.parsed.statementMeta,
        mode: 'reset'
      })
    });
    assert.equal(imp1Res.status, 200);
    const imp1 = await imp1Res.json();
    assert.equal(imp1.counts.inserted, 13);
    assert.equal(imp1.portfolio.currentCash, 3100); // Pending IN CORSO cash only!
    assert.equal(imp1.portfolio.metrics.totalDividends, 0); // Zero dividends!
    assert.equal((imp1.portfolio.metrics.closedPositions || []).length, 0); // Zero fake switch sales in closed positions!
    assert.equal(imp1.portfolio.metrics.holdings.length, 1);
    assert.equal(imp1.portfolio.metrics.holdings[0].name, 'Fondo Telemaco PDF Test - PRUDENTE');
    assert.ok(Math.abs(imp1.portfolio.metrics.totalAssetValue - 57796.75) < 0.05);
    assert.ok(Math.abs(imp1.portfolio.totalValue - (57796.75 + 3100)) < 0.05);
    // Yearly KPI table populated cleanly with switches noted but excluded from annual contributions
    assert.ok(imp1.pensionKpis && Array.isArray(imp1.pensionKpis.yearly));
    const kpi2025 = imp1.pensionKpis.yearly.find(y => y.year === 2025);
    assert.ok(kpi2025 && kpi2025.switchSummary && kpi2025.switchSummary.includes('DINAMICO'));
    assert.equal(imp1.pensionKpis.summary.inCorso, 3100);

    // 3. Re-upload updated PDF with mode='append': all 12 settled rows skipped, IN CORSO 3100 upgraded, +1 new 2027 row added!
    const pdfLinesV2 = [
      'Codice Fiscale: MNTMRA72L09L736Z Valore Posizione: 61.500,00€ Data Valore Quota: 31/01/2027',
      'Contributo 31/01/2027 FIBERCOP S.P.A 130,00€ 52,00€ 36,00€ 0,00€ 0,00€ 218,00€ PRUDENTE 8,500 25,647€ 31/01/2027 Abbinato',
      'Contributo una tantum 18/12/2026 3.100,00€ 0,00€ 0,00€ 0,00€ 0,00€ 3.100,00€ PRUDENTE 121,000 25,620€ 31/01/2027 Abbinato',
      ...pdfLinesV1.slice(2)
    ];
    const pdfBufV2 = buildSimplePdf(pdfLinesV2);
    const fd2 = new FormData();
    fd2.append('file', new Blob([pdfBufV2], { type: 'application/pdf' }), 'telemaco_v2.pdf');
    const parse2Res = await fetch(`${baseUrl}/api/portfolios/${pId}/pension-pdf/parse`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
      body: fd2
    });
    const parsed2 = await parse2Res.json();
    assert.equal(parsed2.parsed.dedup.duplicateCount, 12);
    assert.equal(parsed2.parsed.dedup.upgradeCount, 1);
    assert.equal(parsed2.parsed.dedup.newCount, 1);

    const imp2Res = await fetch(`${baseUrl}/api/portfolios/${pId}/pension-pdf/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        operations: parsed2.parsed.operations,
        statementMeta: parsed2.parsed.statementMeta,
        mode: 'append'
      })
    });
    assert.equal(imp2Res.status, 200);
    const imp2 = await imp2Res.json();
    assert.equal(imp2.counts.skipped, 12);
    assert.equal(imp2.counts.upgraded, 1);
    assert.equal(imp2.counts.inserted, 1);
    assert.equal(imp2.portfolio.currentCash, 0);
    assert.ok(Math.abs(imp2.portfolio.totalValue - 61500) < 0.05);

    // 4. Reset endpoint wipes everything cleanly to 0
    const rstRes = await fetch(`${baseUrl}/api/portfolios/${pId}/pension-reset`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(rstRes.status, 200);
    const rstData = await rstRes.json();
    assert.equal(rstData.portfolio.totalValue, 0);
    assert.equal(rstData.operations.length, 0);
  });

  test('Landscape rotated-90 Telemaco PDF extracts separate rows and runs same-date contributions before switch-out', async () => {
    const buildRotated90Pdf = (rows) => {
      const esc = (s) => String(s).replace(/€/g, '').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
      const streamLines = ['BT', '/F1 7 Tf'];
      let rowX = 213.7;
      for (const cells of rows) {
        let colY = 15.0;
        for (const cell of cells) {
          streamLines.push(`0 7 -7 0 ${rowX.toFixed(1)} ${colY.toFixed(1)} Tm (${esc(cell)}) Tj`);
          colY += 75.0;
        }
        rowX += 10.0;
      }
      streamLines.push('ET');
      const streamContent = streamLines.join('\n');
      const objs = [
        '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
        '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
        '3 0 obj\n<< /Type /Page /Parent 2 0 R /Rotate 90 /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
        `4 0 obj\n<< /Length ${Buffer.byteLength(streamContent, 'latin1')} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
        '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n'
      ];
      let pdf = '%PDF-1.4\n';
      const offsets = [];
      for (const o of objs) {
        offsets.push(Buffer.byteLength(pdf, 'latin1'));
        pdf += o;
      }
      const xrefPos = Buffer.byteLength(pdf, 'latin1');
      pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
      for (const off of offsets) {
        pdf += String(off).padStart(10, '0') + ' 00000 n \n';
      }
      pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
      return Buffer.from(pdf, 'latin1');
    };

    const rotatedBuf = buildRotated90Pdf([
      ['Codice Fiscale: TEST000000000000', 'Valore Posizione: 1.500,00', 'Data Valore Quota: 31/01/2004'],
      ['Contributo', '30/11/2003', 'TELECOM ITALIA SPA', '40,00', '40,00', '40,00', '0,00', '0,00', '120,00', 'MONOCOMPARTO', '10,564', '11,359', '31/01/2004', 'Abbinato'],
      ['Contributo', '31/12/2003', 'TELECOM ITALIA SPA', '40,00', '40,00', '40,00', '0,00', '0,00', '120,00', 'MONOCOMPARTO', '10,564', '11,359', '31/01/2004', 'Abbinato'],
      ['Prelievo spese', '31/01/2004', 'TELECOM ITALIA SPA', '0,00', '0,00', '0,00', '0,00', '15,50', '-15,50', 'MONOCOMPARTO', '-1,365', '11,359', '31/01/2004', 'Abbinato'],
      ['Switch uscita', '31/01/2004', '', '0,00', '0,00', '0,00', '-224,50', '0,00', '-224,50', 'MONOCOMPARTO', '-19,763', '11,359', '31/01/2004', 'Abbinato'],
      ['Switch ingresso', '31/01/2004', '', '0,00', '0,00', '0,00', '224,50', '0,00', '224,50', 'CRESCITA', '19,763', '11,359', '31/01/2004', 'Abbinato']
    ]);

    const pRes = await fetch(`${baseUrl}/api/portfolios`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ name: 'Telemaco Rotated 90 Test', type: 'Pensione', currency: 'EUR', initialCash: 0, taxRate: 15 })
    });
    const pId = (await pRes.json()).portfolio.id;

    const fd = new FormData();
    fd.append('file', new Blob([rotatedBuf], { type: 'application/pdf' }), 'telemaco_rot90.pdf');
    const parseRes = await fetch(`${baseUrl}/api/portfolios/${pId}/pension-pdf/parse`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
      body: fd
    });
    assert.equal(parseRes.status, 200);
    const parsedData = await parseRes.json();
    assert.equal(parsedData.parsed.operations.length, 5);
    assert.equal(parsedData.parsed.statementMeta.reportedPositionValue, 1500);

    const impRes = await fetch(`${baseUrl}/api/portfolios/${pId}/pension-pdf/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        operations: parsedData.parsed.operations,
        statementMeta: parsedData.parsed.statementMeta,
        mode: 'reset'
      })
    });
    assert.equal(impRes.status, 200);
    const imp = await impRes.json();
    assert.equal(imp.portfolio.metrics.holdings.length, 1);
    assert.equal(imp.portfolio.metrics.holdings[0].name, 'Telemaco Rotated 90 Test - CRESCITA');
    assert.equal(imp.portfolio.metrics.holdings[0].quantity, 19.763);
    assert.equal((imp.portfolio.metrics.closedPositions || []).length, 0);
    assert.equal(imp.portfolio.metrics.totalDividends, 0);
  });

  test('Composed two-tier pension taxation: 2000-2006 IRPEF separata + 2007+ seniority discount (11.70% in 2026, 9% in 2035), excluding already-taxed yields', async () => {
    const pRes = await fetch(`${baseUrl}/api/portfolios`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        name: 'Telemaco Composed Tax Test',
        type: 'Pensione',
        currency: 'EUR',
        initialCash: 0,
        pensionIrpefRate: 25.0
      })
    });
    assert.equal(pRes.status, 201);
    const pId = (await pRes.json()).portfolio.id;

    // Seed pre-2007 (2000-2006) + post-2007 (2007-2026) operations; total value 18000 (> 8000 net contributed -> 10000 already-taxed yields)
    const sampleOps = [
      { opType: 'CT', opLabel: 'Contributo', opDate: '2000-10-31', valDate: '2001-01-31', year: 2001, compartment: 'MONOCOMPARTO', contrLav: 1000, contrDatLav: 500, tfr: 500, altro: 0, spese: 100, investedAmount: 1900, unitValue: 10.0, units: 190, actionType: 'BUY' },
      { opType: 'CT', opLabel: 'Contributo', opDate: '2006-12-31', valDate: '2007-01-31', year: 2007, compartment: 'MONOCOMPARTO', contrLav: 500, contrDatLav: 300, tfr: 300, altro: 0, spese: 0, investedAmount: 1100, unitValue: 10.0, units: 110, actionType: 'BUY' },
      { opType: 'CT', opLabel: 'Contributo', opDate: '2025-12-31', valDate: '2026-01-30', year: 2026, compartment: 'MONOCOMPARTO', contrLav: 3000, contrDatLav: 1000, tfr: 1000, altro: 0, spese: 0, investedAmount: 5000, unitValue: 10.0, units: 500, actionType: 'BUY' }
    ];
    // Total units = 800; Valore Posizione at 2026-11-30 = 18000 -> alreadyTaxedYields = 10000 (exempt!)
    const impRes = await fetch(`${baseUrl}/api/portfolios/${pId}/pension-pdf/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        operations: sampleOps,
        statementMeta: { reportedPositionValue: 18000, reportedNavDate: '2026-11-30' },
        mode: 'reset'
      })
    });
    assert.equal(impRes.status, 200);
    const impData = await impRes.json();

    const tax = impData.portfolio.taxation;
    assert.equal(tax.isPension, true);
    assert.equal(tax.isComposed, true);
    assert.equal(tax.enrollmentYear, 2000);
    assert.equal(tax.fullDiscountYear, 2035);
    assert.equal(tax.pre2007.taxableCapital, 3000); // 1900 + 1100 (both opDate <= 2006-12-31!)
    assert.equal(tax.pre2007.ratePct, 25);
    assert.equal(tax.pre2007.estimatedTax, 750); // 3000 * 25%
    assert.equal(tax.post2007.taxableCapital, 5000); // opDate >= 2007-01-01
    // In 2026, enrolled 2000 -> 26 yrs -> 11.70%; dynamically verify expected rate for refYear
    const expected2026Rate = Math.max(9, Number((15 - Math.max(0, (new Date().getFullYear() - 2000) - 15) * 0.30).toFixed(2)));
    assert.equal(tax.post2007.ratePct, expected2026Rate);
    assert.equal(tax.post2007.projectedMinYear, 2035);
    assert.equal(tax.post2007.projectedMinTax, 450); // 5000 * 9%
    assert.equal(tax.alreadyTaxedYields, 10000); // 18000 - 8000

    const expectedPostTax = Number((5000 * (expected2026Rate / 100)).toFixed(2));
    const expectedTotalTax = Number((750 + expectedPostTax).toFixed(2));
    assert.equal(impData.portfolio.estimatedTax, expectedTotalTax);
    assert.equal(impData.portfolio.netValue, Number((18000 - expectedTotalTax).toFixed(2)));

    // Verify 2026 & 2035 direct helper calculations match 11.70% and 9.00%
    const { calculatePensionComposedTaxation } = require('../src/utils/pensionStatement');
    const testDb = getDb();
    const portRow = testDb.prepare('SELECT * FROM portfolios WHERE id = ?').get(pId);
    const sim2026 = calculatePensionComposedTaxation(testDb, portRow, { totalValue: 18000, referenceYear: 2026 });
    assert.equal(sim2026.post2007.ratePct, 11.7);
    assert.equal(sim2026.post2007.estimatedTax, 585);
    assert.equal(sim2026.totalEstimatedTax, 1335); // 750 + 585
    const sim2035 = calculatePensionComposedTaxation(testDb, portRow, { totalValue: 18000, referenceYear: 2035 });
    assert.equal(sim2035.post2007.ratePct, 9.0);
    assert.equal(sim2035.post2007.estimatedTax, 450);
    assert.equal(sim2035.totalEstimatedTax, 1200); // 750 + 450

    // Updating pensionIrpefRate to 23% via PUT recalculates Pre-2007 tranche + Reports API
    const updRes = await fetch(`${baseUrl}/api/portfolios/${pId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ pensionIrpefRate: 23.0 })
    });
    assert.equal(updRes.status, 200);
    const updData = await updRes.json();
    assert.equal(updData.portfolio.taxation.pre2007.ratePct, 23);
    assert.equal(updData.portfolio.taxation.pre2007.estimatedTax, 690); // 3000 * 23%

    const repRes = await fetch(`${baseUrl}/api/reports/portfolio-data?portfolioId=${pId}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(repRes.status, 200);
    const repData = await repRes.json();
    assert.equal(repData.portfolios[0].taxation.isComposed, true);
    assert.equal(repData.portfolios[0].estimatedTax, updData.portfolio.estimatedTax);
  });

  test('Pension Projection Simulator API & views compare With vs Without Voluntary contributions and apply 15%->9% + Pre-2007 IRPEF', async () => {
    const pRes = await fetch(`${baseUrl}/api/portfolios`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        name: 'Telemaco Projection Test',
        type: 'Pensione',
        currency: 'EUR',
        initialCash: 0,
        pensionIrpefRate: 25.0
      })
    });
    assert.equal(pRes.status, 201);
    const pId = (await pRes.json()).portfolio.id;

    // Seed pre-2007 base + 2 years (2025, 2026) with ordinary + CU voluntary contributions
    const ops = [
      { opType: 'CT', opLabel: 'Contributo', opDate: '2000-10-31', valDate: '2001-01-31', year: 2001, compartment: 'MONOCOMPARTO', contrLav: 2000, contrDatLav: 1500, tfr: 1500, altro: 0, spese: 0, investedAmount: 5000, unitValue: 10, units: 500, actionType: 'BUY' },
      { opType: 'CT', opLabel: 'Contributo', opDate: '2025-06-30', valDate: '2025-07-31', year: 2025, compartment: 'PRUDENTE', contrLav: 1400, contrDatLav: 500, tfr: 500, altro: 0, spese: 0, investedAmount: 2400, unitValue: 20, units: 120, actionType: 'BUY' },
      { opType: 'CU', opLabel: 'Contributo una tantum', opDate: '2025-12-15', valDate: '2025-12-31', year: 2025, compartment: 'PRUDENTE', contrLav: 3300, contrDatLav: 0, tfr: 0, altro: 0, spese: 0, investedAmount: 3300, unitValue: 20, units: 165, actionType: 'BUY' },
      { opType: 'CT', opLabel: 'Contributo', opDate: '2026-06-30', valDate: '2026-07-31', year: 2026, compartment: 'PRUDENTE', contrLav: 1500, contrDatLav: 600, tfr: 500, altro: 0, spese: 0, investedAmount: 2600, unitValue: 20, units: 130, actionType: 'BUY' },
      { opType: 'CU', opLabel: 'Contributo una tantum', opDate: '2026-12-15', valDate: '2026-12-31', year: 2026, compartment: 'PRUDENTE', contrLav: 3100, contrDatLav: 0, tfr: 0, altro: 0, spese: 0, investedAmount: 3100, unitValue: 20, units: 155, actionType: 'BUY' }
    ];
    await fetch(`${baseUrl}/api/portfolios/${pId}/pension-pdf/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        operations: ops,
        statementMeta: { reportedPositionValue: 60000, reportedNavDate: '2026-12-31' },
        mode: 'reset'
      })
    });

    const getRes = await fetch(`${baseUrl}/api/portfolios/${pId}/pension-projection?preset=avg2Y&horizonYears=10&expectedReturnPct=4`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(getRes.status, 200);
    const getData = await getRes.json();
    assert.equal(getData.success, true);
    assert.equal(getData.baseline.presets.avg2Y.ordinaryNet, 2500);
    assert.equal(getData.baseline.presets.avg2Y.voluntaryNet, 3200);
    assert.equal(getData.simulation.summary.deltaContributions, 32000);
    assert.ok(getData.simulation.summary.withVoluntary.net > getData.simulation.summary.withoutVoluntary.net);
    assert.equal(getData.simulation.summary.targetPost2007RatePct, 9.0);
    assert.ok(getData.simulation.summary.cumIrpefSavingVoluntary > 0);

    // Zero voluntary comparison scenario via POST
    const postRes = await fetch(`${baseUrl}/api/portfolios/${pId}/pension-projection`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        startYear: 2026,
        horizonYears: 10,
        annualOrdinary: 2500,
        annualVoluntary: 0,
        expectedReturnPct: 4
      })
    });
    const postData = await postRes.json();
    assert.equal(postData.simulation.summary.deltaNet, 0);
    assert.equal(postData.simulation.summary.withVoluntary.net, postData.simulation.summary.withoutVoluntary.net);

    // Verify desktop + mobile routes and simulator script syntax
    const simHtml = fs.readFileSync(path.join(__dirname, '../private_views/pension_simulator.html'), 'utf8');
    const simMobHtml = fs.readFileSync(path.join(__dirname, '../private_views/pension_simulator_mobile.html'), 'utf8');
    const simJs = fs.readFileSync(path.join(__dirname, '../public/pension_simulator.js'), 'utf8');
    const sidebarHtml = fs.readFileSync(path.join(__dirname, '../private_views/partials/sidebar_partial.html'), 'utf8');
    assert.doesNotThrow(() => new vm.Script(simJs));
    assert.ok(simHtml.includes('/pension_simulator.js') && simMobHtml.includes('/pension_simulator.js'));
    assert.ok(sidebarHtml.includes('/tools/pension-simulator'));
  });

  test('Frontend pension_annual_modal.js and portfolio detail views integrate cleanly', () => {
    const modalJs = fs.readFileSync(path.join(__dirname, '../public/pension_annual_modal.js'), 'utf8');
    const detailDesktop = fs.readFileSync(path.join(__dirname, '../private_views/portfolio_detail.html'), 'utf8');
    const detailMobile = fs.readFileSync(path.join(__dirname, '../private_views/portfolio_detail_mobile.html'), 'utf8');
    const portPageJs = fs.readFileSync(path.join(__dirname, '../public/portfolios_page.js'), 'utf8');

    assert.doesNotThrow(() => new vm.Script(modalJs));
    assert.ok(detailDesktop.includes('pensionAnnualBtn') && detailDesktop.includes('pensionYearlyKpiCard') && detailDesktop.includes('/pension_annual_modal.js'));
    assert.ok(detailMobile.includes('mPensionAnnualBtn') && detailMobile.includes('mPensionYearlyKpiCard') && detailMobile.includes('/pension_annual_modal.js'));
    assert.ok(portPageJs.includes('openPensionAnnual=1'));
  });
});
