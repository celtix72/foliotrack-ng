const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const TEST_DB = path.join(__dirname, 'tmp_sec_edgar_test.db');
process.env.DB_PATH = TEST_DB;
process.env.JWT_SECRET = 'test-secret-sec-edgar-integration-123';
process.env.ADMIN_USERNAME = 'admin';
process.env.ADMIN_PASSWORD = 'adminSecEdgar123!';

const { initDb, closeDb, getDb, setSetting } = require('../src/db');
const secEdgarService = require('../src/services/secEdgarService');
const watchlistAiPrompt = require('../src/utils/watchlistAiPrompt');

let db;

describe('SEC EDGAR (edgartools & XBRL CompanyFacts) Integration', () => {
  before(async () => {
    for (const f of [TEST_DB, `${TEST_DB}-wal`, `${TEST_DB}-shm`]) {
      try { fs.unlinkSync(f); } catch {}
    }
    db = await initDb();
  });

  after(() => {
    try { closeDb(); } catch {}
    for (const f of [TEST_DB, `${TEST_DB}-wal`, `${TEST_DB}-shm`]) {
      try { fs.unlinkSync(f); } catch {}
    }
  });

  test('isSecEdgarEligible recognizes US equities and SEC ADRs while excluding EU/Asian exchange suffixes', () => {
    const { isSecEdgarEligible } = secEdgarService;
    for (const sym of ['PYPL', 'CRM', 'BABA', 'JD', 'MELI', 'META', 'NVDA', 'BA', 'SOFI', 'BRK-B']) {
      assert.equal(isSecEdgarEligible(sym, sym === 'BABA' ? 'China' : 'United States', 'USD'), true, `${sym} should be eligible`);
    }
    for (const nonUs of ['ENI.MI', 'ENEL.MI', 'NOV.DE', 'MC.PA', '0700.HK', 'BTC-USD', '^GSPC']) {
      assert.equal(isSecEdgarEligible(nonUs, 'Italy', 'EUR'), false, `${nonUs} must not be eligible`);
    }
  });

  test('resolveEdgarIdentity honors per-user edgar_identity setting before fallback', () => {
    const { resolveEdgarIdentity } = secEdgarService;
    const fallback = resolveEdgarIdentity(db, 1);
    assert.ok(fallback.includes('@'), 'Fallback identity should contain email');

    setSetting(1, 'edgar_identity', 'MauroRossi mauro.rossi@example.com', false);
    assert.equal(resolveEdgarIdentity(db, 1), 'MauroRossi mauro.rossi@example.com');
  });

  test('extractMetricsFromCompanyFactsJson computes GAAP TTM OCF, CapEx, FCF, SBC, Dilution YoY, Debt YoY, ROIC, and Q Rev YoY', () => {
    const { extractMetricsFromCompanyFactsJson } = secEdgarService;
    const mockFacts = {
      cik: 1108524,
      entityName: 'Mock Cloud Corp',
      facts: {
        'us-gaap': {
          Revenues: {
            units: {
              USD: [
                { form: '10-K', start: '2025-01-01', end: '2025-12-31', filed: '2026-02-20', val: 1000 },
                { form: '10-Q', start: '2025-01-01', end: '2025-09-30', filed: '2025-11-01', val: 720 },
                { form: '10-Q', start: '2025-07-01', end: '2025-09-30', filed: '2025-11-01', val: 250 },
                { form: '10-Q', start: '2026-01-01', end: '2026-09-30', filed: '2026-11-01', val: 840 },
                { form: '10-Q', start: '2026-07-01', end: '2026-09-30', filed: '2026-11-01', val: 300 }
              ]
            }
          },
          NetCashProvidedByUsedInOperatingActivities: {
            units: {
              USD: [
                { form: '10-K', start: '2025-01-01', end: '2025-12-31', filed: '2026-02-20', val: 400 },
                { form: '10-Q', start: '2025-01-01', end: '2025-09-30', filed: '2025-11-01', val: 280 },
                { form: '10-Q', start: '2026-01-01', end: '2026-09-30', filed: '2026-11-01', val: 340 }
              ]
            }
          },
          PaymentsToAcquirePropertyPlantAndEquipment: {
            units: {
              USD: [
                { form: '10-K', start: '2025-01-01', end: '2025-12-31', filed: '2026-02-20', val: 100 },
                { form: '10-Q', start: '2025-01-01', end: '2025-09-30', filed: '2025-11-01', val: 70 },
                { form: '10-Q', start: '2026-01-01', end: '2026-09-30', filed: '2026-11-01', val: 90 }
              ]
            }
          },
          ShareBasedCompensation: {
            units: {
              USD: [
                { form: '10-K', start: '2025-01-01', end: '2025-12-31', filed: '2026-02-20', val: 80 },
                { form: '10-Q', start: '2025-01-01', end: '2025-09-30', filed: '2025-11-01', val: 60 },
                { form: '10-Q', start: '2026-01-01', end: '2026-09-30', filed: '2026-11-01', val: 65 }
              ]
            }
          },
          WeightedAverageNumberOfDilutedSharesOutstanding: {
            units: {
              shares: [
                { form: '10-Q', start: '2025-07-01', end: '2025-09-30', filed: '2025-11-01', val: 1000 },
                { form: '10-Q', start: '2026-07-01', end: '2026-09-30', filed: '2026-11-01', val: 950 }
              ]
            }
          },
          LongTermDebtNoncurrent: {
            units: {
              USD: [
                { form: '10-Q', end: '2025-09-30', filed: '2025-11-01', val: 400 },
                { form: '10-Q', end: '2026-09-30', filed: '2026-11-01', val: 500 }
              ]
            }
          },
          LongTermDebtCurrent: {
            units: {
              USD: [
                { form: '10-Q', end: '2025-09-30', filed: '2025-11-01', val: 100 },
                { form: '10-Q', end: '2026-09-30', filed: '2026-11-01', val: 50 }
              ]
            }
          },
          InterestExpenseNonoperating: {
            units: {
              USD: [
                { form: '10-K', start: '2025-01-01', end: '2025-12-31', filed: '2026-02-20', val: 25 },
                { form: '10-Q', start: '2025-01-01', end: '2025-09-30', filed: '2025-11-01', val: 18 },
                { form: '10-Q', start: '2026-01-01', end: '2026-09-30', filed: '2026-11-01', val: 23 }
              ]
            }
          },
          OperatingIncomeLoss: {
            units: {
              USD: [
                { form: '10-K', start: '2025-01-01', end: '2025-12-31', filed: '2026-02-20', val: 220 },
                { form: '10-Q', start: '2025-01-01', end: '2025-09-30', filed: '2025-11-01', val: 150 },
                { form: '10-Q', start: '2026-01-01', end: '2026-09-30', filed: '2026-11-01', val: 180 }
              ]
            }
          },
          IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest: {
            units: { USD: [{ form: '10-K', start: '2025-01-01', end: '2025-12-31', filed: '2026-02-20', val: 200 }] }
          },
          IncomeTaxExpenseBenefit: {
            units: { USD: [{ form: '10-K', start: '2025-01-01', end: '2025-12-31', filed: '2026-02-20', val: 40 }] }
          },
          CashAndCashEquivalentsAtCarryingValue: {
            units: { USD: [{ form: '10-Q', end: '2026-09-30', filed: '2026-11-01', val: 250 }] }
          },
          StockholdersEquity: {
            units: { USD: [{ form: '10-Q', end: '2026-09-30', filed: '2026-11-01', val: 700 }] }
          }
        }
      }
    };

    const parsed = extractMetricsFromCompanyFactsJson(mockFacts, 'CRM');
    assert.equal(parsed.success, true);
    assert.equal(parsed.cik, '0001108524');
    assert.equal(parsed.metrics.operatingCashflow.value, 460); // 400 + 340 - 280
    assert.equal(parsed.metrics.capitalExpenditures.value, 120); // 100 + 90 - 70
    assert.equal(parsed.metrics.freeCashflow.value, 340); // 460 - 120
    assert.equal(parsed.metrics.stockBasedCompensation.value, 85); // 80 + 65 - 60
    assert.equal(parsed.metrics.shareDilutionYoY.yoyPct, -5.0); // 950 vs 1000
    assert.equal(parsed.metrics.debt.totalDebt, 550); // 500 + 50
    assert.equal(parsed.metrics.debt.debtGrowthYoY, 10.0); // 550 vs 500
    assert.equal(parsed.metrics.interestExpense.value, 30); // 25 + 23 - 18
    assert.equal(parsed.metrics.operatingIncome.value, 250); // 220 + 180 - 150
    // NOPAT = 250 * (1 - 40/200) = 200; IC = 700 + 550 - 250 = 1000 => ROIC = 0.2
    assert.equal(parsed.metrics.returnOnInvestedCapital, 0.2);
    assert.equal(parsed.metrics.quarterlyRevenue.latestValue, 300);
    assert.equal(parsed.metrics.quarterlyRevenue.yoyPct, 20.0); // 300 vs 250
  });

  test('mergeSecEdgarIntoFundamentals resolves Yahoo FCF > OCF bug, enriches SBC/ROIC/Dilution, and protects mixed currencies', () => {
    const { mergeSecEdgarIntoFundamentals } = secEdgarService;
    const brokenYf = {
      ticker: 'CRM',
      currency: 'USD',
      financialCurrency: 'USD',
      totalRevenue: 40e9,
      operatingCashflow: 10e9,
      freeCashflow: 14e9, // Broken Yahoo anomaly: FCF > OCF!
      latestQuarter: { quarter: 'Q3 2026', revenue: 9.5e9, epsActual: 2.5 }
    };
    const edgarData = {
      success: true,
      engine: 'edgartools',
      cik: '0001108524',
      latestFiling: { form: '10-Q', filingDate: '2026-12-03', periodEndDate: '2026-10-31' },
      metrics: {
        operatingCashflow: { value: 15e9, unit: 'USD' },
        capitalExpenditures: { value: 0.625e9, unit: 'USD' },
        stockBasedCompensation: { value: 3.8e9, unit: 'USD' },
        shareDilutionYoY: { yoyPct: -13.55 },
        debt: { debtGrowthYoY: 12.4 },
        interestExpense: { value: 0.32e9, unit: 'USD' },
        operatingIncome: { value: 9.2e9, unit: 'USD' },
        returnOnInvestedCapital: 0.0952,
        quarterlyRevenue: { latestValue: 11.63e9, yoyPct: 13.36, unit: 'USD', durationDays: 92, form: '10-Q', periodEnd: '2026-10-31', filingDate: '2026-12-03' }
      }
    };

    const merged = mergeSecEdgarIntoFundamentals(brokenYf, edgarData);
    assert.equal(merged.edgarFcfFixed, true);
    assert.equal(merged.operatingCashflow, 15e9);
    assert.equal(merged.capitalExpenditures, 0.625e9);
    assert.equal(merged.freeCashflow, 14.375e9);
    assert.ok(merged.freeCashflow < merged.operatingCashflow);
    assert.equal(merged.stockBasedCompensation, 3.8e9);
    assert.equal(merged.shareDilutionYoY, -13.55);
    assert.equal(merged.debtGrowthYoY, 12.4);
    assert.equal(merged.interestExpense, 0.32e9);
    assert.equal(merged.returnOnInvestedCapital, 0.0952);
    assert.equal(merged.latestQuarter.revenue, 11.63e9);
    assert.equal(merged.latestQuarter.gaapRevenueYoY, 13.36);

    // Mixed currency without FX rate must not overwrite USD cash flow with raw CNY, while still keeping dimensionless YoY %
    const mixedMerged = mergeSecEdgarIntoFundamentals(
      { ticker: 'BABA', currency: 'USD', financialCurrency: 'USD', operatingCashflow: 11e9 },
      {
        success: true,
        engine: 'edgartools',
        latestFiling: { form: '20-F', filingDate: '2026-05-20', periodEndDate: '2026-03-31' },
        metrics: {
          operatingCashflow: { value: 76e9, unit: 'CNY' },
          shareDilutionYoY: { yoyPct: -0.43 }
        }
      },
      { fxRate: 1 }
    );
    assert.equal(mixedMerged.operatingCashflow, 11e9);
    assert.equal(mixedMerged.shareDilutionYoY, -0.43);
  });

  test('getSecEdgarFundamentals prioritizes edgartools Python bridge, falls back to REST, and caches in SQLite', async () => {
    const { getSecEdgarFundamentals } = secEdgarService;
    let pyCalls = 0;
    let restCalls = 0;

    const res1 = await getSecEdgarFundamentals({
      ticker: 'NVDA',
      dbInstance: db,
      userId: 1,
      country: 'United States',
      currency: 'USD',
      pythonFetcher: async () => {
        pyCalls++;
        return {
          success: true,
          engine: 'edgartools',
          cik: '0001045810',
          latestFiling: { form: '10-Q', filingDate: '2026-12-09', periodEndDate: '2026-10-25' },
          metrics: { operatingCashflow: { value: 158e9, unit: 'USD' } }
        };
      },
      restFetcher: async () => {
        restCalls++;
        return null;
      }
    });
    assert.equal(pyCalls, 1);
    assert.equal(restCalls, 0);
    assert.equal(res1.fromCache, false);
    assert.equal(res1.engine, 'edgartools');

    // Second call uses SQLite cache
    const res2 = await getSecEdgarFundamentals({
      ticker: 'NVDA',
      dbInstance: db,
      userId: 1,
      pythonFetcher: async () => {
        pyCalls++;
        return null;
      }
    });
    assert.equal(pyCalls, 1);
    assert.equal(res2.fromCache, true);
    assert.equal(res2.cik, '0001045810');

    // Fallback to REST when Python fetcher returns null
    const resRest = await getSecEdgarFundamentals({
      ticker: 'PYPL',
      dbInstance: db,
      userId: 1,
      pythonFetcher: async () => null,
      restFetcher: async () => {
        restCalls++;
        return {
          success: true,
          engine: 'sec-edgar-xbrl-rest',
          cik: '0001633917',
          latestFiling: { form: '10-Q', filingDate: '2026-10-27', periodEndDate: '2026-09-30' },
          metrics: { operatingCashflow: { value: 7.09e9, unit: 'USD' } }
        };
      }
    });
    assert.equal(restCalls, 1);
    assert.equal(resRest.engine, 'sec-edgar-xbrl-rest');
  });

  test('buildWatchlistStockContext & prompt/inputSnapshot expose SBC, ROIC, Interest Expense, GAAP Q YoY, and SEC EDGAR provenance', async () => {
    db.prepare(`
      INSERT OR REPLACE INTO assets (ticker, name, type, currency, currentPrice, sector, industry, country, equityCategory, equityCategorySource)
      VALUES ('CRM', 'Salesforce Inc.', 'EQUITY', 'USD', 280, 'Technology', 'Software - Application', 'United States', 'GROWTH', 'MANUAL')
    `).run();

    const insertQ = db.prepare("INSERT OR REPLACE INTO asset_quotes (ticker, date, close, volume, source) VALUES (?, ?, ?, ?, 'YAHOO')");
    for (let i = 10; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000).toISOString().split('T')[0];
      insertQ.run('CRM', d, 270 + (10 - i), 1000000);
    }

    const mockYahoo = {
      getFundamentals: async () => ({
        ticker: 'CRM',
        companyName: 'Salesforce Inc.',
        currency: 'USD',
        financialCurrency: 'USD',
        sector: 'Technology',
        industry: 'Software - Application',
        country: 'United States',
        currentPrice: 280,
        marketCap: 260e9,
        enterpriseValue: 290e9,
        totalRevenue: 41.5e9,
        operatingCashflow: 12e9,
        freeCashflow: 13e9, // Yahoo broken > OCF!
        latestQuarter: { quarter: 'Q3 2027', periodEndDate: '2026-10-31', reportedDate: '2026-12-03', epsActual: 3.1, epsEstimate: 2.95, surprisePercent: 5.08, revenue: 11.2e9 },
        revenueHistory: [{ year: 2025, revenue: 37.9e9, earnings: 6.2e9, profitMargin: 16.3 }]
      })
    };

    const mockEdgar = {
      isSecEdgarEligible: () => true,
      getSecEdgarFundamentals: async () => ({
        success: true,
        engine: 'edgartools',
        cik: '0001108524',
        latestFiling: { form: '10-Q', filingDate: '2026-12-03', periodEndDate: '2026-10-31' },
        metrics: {
          operatingCashflow: { value: 15.068e9, unit: 'USD' },
          capitalExpenditures: { value: 0.625e9, unit: 'USD' },
          stockBasedCompensation: { value: 3.836e9, unit: 'USD' },
          shareDilutionYoY: { yoyPct: -13.55 },
          debt: { debtGrowthYoY: 12.0 },
          interestExpense: { value: 0.324e9, unit: 'USD' },
          operatingIncome: { value: 9.204e9, unit: 'USD' },
          returnOnInvestedCapital: 0.0952,
          quarterlyRevenue: { latestValue: 11.63e9, yoyPct: 13.36, unit: 'USD', durationDays: 92, form: '10-Q', periodEnd: '2026-10-31', filingDate: '2026-12-03' }
        }
      }),
      mergeSecEdgarIntoFundamentals: secEdgarService.mergeSecEdgarIntoFundamentals
    };

    const ctx = await watchlistAiPrompt.buildWatchlistStockContext({
      dbInstance: db,
      ticker: 'CRM',
      yahooFinance: mockYahoo,
      secEdgarService: mockEdgar,
      userId: 1,
      skipLive: false
    });

    assert.equal(ctx.fundamentals.freeCashflow, 14443000000);
    assert.equal(ctx.fundamentals.edgarFcfFixed, true);
    const built = watchlistAiPrompt.buildWatchlistStockAnalysisPrompt(ctx);
    assert.ok(built.prompt.includes('Fonte Contabile SEC EDGAR (edgartools): **Form 10-Q**'));
    assert.ok(built.prompt.includes('SBC = $ 3.84 B'));
    assert.ok(built.prompt.includes('Interessi Passivi = $ 324.00 M'));
    assert.ok(built.prompt.includes('GAAP YoY: +13.36%'));
    assert.ok(built.inputSnapshot.sourcesLegend.some(s => s.code === 'SEC EDGAR'));
    assert.ok(built.inputSnapshot.sections[2].rows.some(r => r.source.includes('SEC EDGAR')));
  });

  test('Settings UI (desktop & mobile), settings.js, and /api/settings/sec-edgar/test include test button and validation', () => {
    const desktopHtml = fs.readFileSync(path.join(__dirname, '../private_views/settings.html'), 'utf8');
    const mobileHtml = fs.readFileSync(path.join(__dirname, '../private_views/settings_mobile.html'), 'utf8');
    const settingsJs = fs.readFileSync(path.join(__dirname, '../public/settings.js'), 'utf8');
    const settingsRoute = fs.readFileSync(path.join(__dirname, '../src/routes/settings.js'), 'utf8');

    for (const html of [desktopHtml, mobileHtml]) {
      assert.ok(html.includes('id="edgar_identity"'));
      assert.ok(html.includes('id="edgar_test_ticker"'));
      assert.ok(html.includes('id="btn-test-edgar"'));
      assert.ok(html.includes('id="edgar-test-result"'));
    }
    assert.ok(settingsJs.includes('handleTestSecEdgar'));
    assert.ok(settingsJs.includes('/api/settings/sec-edgar/test'));
    assert.ok(settingsRoute.includes("'/sec-edgar/test'"));
  });

  test('POST /api/analysis/refresh-all updates all Analisi assets (SEC EDGAR first for US/ADR, Yahoo Finance fallback), and UI/PDF show source tags', async () => {
    const http = require('http');
    const app = require('../src/app');
    const marketService = require('../src/services/marketService');
    const yahooFinance = require('../src/services/yahooFinance');

    // Insert one US ticker (CRM) and one EU ticker (ENI.MI) into analysis_watchlist
    db.prepare(`
      INSERT OR REPLACE INTO assets (ticker, name, type, currency, currentPrice, sector, industry, country)
      VALUES ('ENI.MI', 'Eni SpA', 'EQUITY', 'EUR', 14.2, 'Energy', 'Oil & Gas Integrated', 'Italy')
    `).run();
    db.prepare("INSERT OR REPLACE INTO analysis_watchlist (ticker, name, isMonitored) VALUES ('CRM', 'Salesforce Inc.', 1)").run();
    db.prepare("INSERT OR REPLACE INTO analysis_watchlist (ticker, name, isMonitored) VALUES ('ENI.MI', 'Eni SpA', 1)").run();

    const origFetchQuote = marketService.fetchUnifiedQuote;
    const origFetchHist = marketService.fetchUnifiedHistorical;
    const origGetFund = yahooFinance.getFundamentals;
    const origGetEdgar = secEdgarService.getSecEdgarFundamentals;

    const callOrder = [];
    marketService.fetchUnifiedQuote = async (sym) => ({ ticker: sym, currentPrice: sym === 'CRM' ? 285 : 14.5 });
    marketService.fetchUnifiedHistorical = async () => ([{ date: '2026-12-23', close: 100 }]);
    secEdgarService.getSecEdgarFundamentals = async ({ ticker }) => {
      callOrder.push(`EDGAR:${ticker}`);
      return {
        success: true,
        engine: 'edgartools',
        cik: '0001108524',
        latestFiling: { form: '10-Q', filingDate: '2026-12-03', periodEndDate: '2026-10-31' },
        metrics: {
          operatingCashflow: { value: 15e9, unit: 'USD' },
          capitalExpenditures: { value: 0.6e9, unit: 'USD' },
          stockBasedCompensation: { value: 3.8e9, unit: 'USD' },
          shareDilutionYoY: { yoyPct: -5.0 },
          debt: { debtGrowthYoY: 10.0 },
          interestExpense: { value: 0.3e9, unit: 'USD' },
          operatingIncome: { value: 9e9, unit: 'USD' },
          returnOnInvestedCapital: 0.12,
          quarterlyRevenue: { latestValue: 11.6e9, yoyPct: 13.0, unit: 'USD', durationDays: 92, form: '10-Q', periodEnd: '2026-10-31', filingDate: '2026-12-03' }
        }
      };
    };
    yahooFinance.getFundamentals = async (sym) => {
      callOrder.push(`YF:${sym}`);
      return {
        ticker: sym,
        companyName: sym === 'CRM' ? 'Salesforce Inc.' : 'Eni SpA',
        currency: sym === 'CRM' ? 'USD' : 'EUR',
        financialCurrency: sym === 'CRM' ? 'USD' : 'EUR',
        country: sym === 'CRM' ? 'United States' : 'Italy',
        sector: sym === 'CRM' ? 'Technology' : 'Energy',
        industry: sym === 'CRM' ? 'Software - Application' : 'Oil & Gas Integrated',
        currentPrice: sym === 'CRM' ? 285 : 14.5,
        totalRevenue: 40e9,
        operatingCashflow: 10e9,
        freeCashflow: 12e9
      };
    };

    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: process.env.ADMIN_USERNAME, password: process.env.ADMIN_PASSWORD })
      });
      const loginJson = await loginRes.json();
      assert.equal(loginRes.status, 200);

      const refreshRes = await fetch(`${baseUrl}/api/analysis/refresh-all`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${loginJson.token}` },
        body: JSON.stringify({ forceRefresh: true })
      });
      const refreshJson = await refreshRes.json();
      assert.equal(refreshRes.status, 200);
      assert.equal(refreshJson.success, true);
      assert.equal(refreshJson.total >= 2, true);
      assert.equal(refreshJson.edgarCount >= 1, true);
      assert.equal(refreshJson.yahooCount >= 1, true);

      // Verify SEC EDGAR was invoked BEFORE Yahoo Finance for CRM, and skipped for ENI.MI
      const edgarIdx = callOrder.indexOf('EDGAR:CRM');
      const yfCrmIdx = callOrder.indexOf('YF:CRM');
      assert.ok(edgarIdx !== -1 && yfCrmIdx !== -1 && edgarIdx < yfCrmIdx, 'SEC EDGAR must run before Yahoo Finance for eligible US stock CRM');
      assert.equal(callOrder.includes('EDGAR:ENI.MI'), false, 'SEC EDGAR must skip EU .MI stock ENI.MI');

      const crmCached = JSON.parse(db.prepare("SELECT data FROM analysis_fundamentals_cache WHERE ticker = 'CRM'").get().data);
      assert.equal(crmCached.edgar.form, '10-Q');
      assert.equal(crmCached.freeCashflow, 14400000000);
    } finally {
      marketService.fetchUnifiedQuote = origFetchQuote;
      marketService.fetchUnifiedHistorical = origFetchHist;
      yahooFinance.getFundamentals = origGetFund;
      secEdgarService.getSecEdgarFundamentals = origGetEdgar;
      server.close();
    }

    // Verify top source tag on Desktop & Mobile Analysis UI + PDF source badges in ai_reports.js
    const desktopAnalysisHtml = fs.readFileSync(path.join(__dirname, '../private_views/analysis.html'), 'utf8');
    const mobileAnalysisHtml = fs.readFileSync(path.join(__dirname, '../private_views/analysis_mobile.html'), 'utf8');
    const analysisJs = fs.readFileSync(path.join(__dirname, '../public/analysis.js'), 'utf8');
    const aiReportsJs = fs.readFileSync(path.join(__dirname, '../public/ai_reports.js'), 'utf8');

    for (const html of [desktopAnalysisHtml, mobileAnalysisHtml]) {
      assert.ok(html.includes('id="modalTopSourceTag"'), 'Fundamentals header must expose top source tag');
      assert.ok(html.includes('id="analysisRefreshBanner"'), 'Analysis page must expose refresh summary banner');
    }
    assert.ok(analysisJs.includes('refreshAllAnalysisAssets'));
    assert.ok(analysisJs.includes('/api/analysis/refresh-all'));
    assert.ok(analysisJs.includes('modalTopSourceTag'));
    assert.ok(aiReportsJs.includes('resolvePdfDataSourceTag'));
    assert.ok(aiReportsJs.includes('Fonti Dati: SEC EDGAR'));
  });

  test('FPI Form 20-F safeguards: prevents FY vs TTM OCF/FCF cross-mixing, separates annual FY YoY from Q3, extracts 20-F Debt YoY, and excludes cash+STI from ROIC denominator', () => {
    const { extractMetricsFromCompanyFactsJson, mergeSecEdgarIntoFundamentals } = secEdgarService;

    // 1. Comparative 2-year 20-F XBRL extraction (BABA-like specialized debt + Cash + ShortTermInvestments)
    const fpiFacts = {
      cik: 1577552,
      entityName: 'Foreign ADR Holding Ltd',
      facts: {
        'us-gaap': {
          Revenues: {
            units: {
              USD: [
                { form: '20-F', start: '2024-04-01', end: '2025-03-31', filed: '2025-05-20', val: 137.3e9 },
                { form: '20-F', start: '2025-04-01', end: '2026-03-31', filed: '2026-05-20', val: 148.401e9 }
              ]
            }
          },
          NetCashProvidedByUsedInOperatingActivities: {
            units: {
              USD: [
                { form: '20-F', start: '2024-04-01', end: '2025-03-31', filed: '2025-05-20', val: 22.532e9 },
                { form: '20-F', start: '2025-04-01', end: '2026-03-31', filed: '2026-05-20', val: 11.049e9 }
              ]
            }
          },
          OperatingIncomeLoss: {
            units: {
              USD: [
                { form: '20-F', start: '2024-04-01', end: '2025-03-31', filed: '2025-05-20', val: 19.417e9 },
                { form: '20-F', start: '2025-04-01', end: '2026-03-31', filed: '2026-05-20', val: 7.270e9 }
              ]
            }
          },
          IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest: {
            units: { USD: [{ form: '20-F', start: '2025-04-01', end: '2026-03-31', filed: '2026-05-20', val: 18.757e9 }] }
          },
          IncomeTaxExpenseBenefit: {
            units: { USD: [{ form: '20-F', start: '2025-04-01', end: '2026-03-31', filed: '2026-05-20', val: 4.356e9 }] }
          },
          InterestExpense: {
            units: { USD: [{ form: '20-F', start: '2025-04-01', end: '2026-03-31', filed: '2026-05-20', val: 1.420e9 }] }
          },
          AllocatedShareBasedCompensationExpense: {
            units: { USD: [{ form: '20-F', start: '2025-04-01', end: '2026-03-31', filed: '2026-05-20', val: 1.621e9 }] }
          },
          WeightedAverageNumberOfDilutedSharesOutstanding: {
            units: {
              shares: [
                { form: '20-F', start: '2024-04-01', end: '2025-03-31', filed: '2025-05-20', val: 19.318e9 },
                { form: '20-F', start: '2025-04-01', end: '2026-03-31', filed: '2026-05-20', val: 19.235e9 }
              ]
            }
          },
          SeniorLongTermNotes: {
            units: {
              USD: [
                { form: '20-F', end: '2025-03-31', filed: '2026-05-20', val: 16.867e9 },
                { form: '20-F', end: '2026-03-31', filed: '2026-05-20', val: 17.032e9 }
              ]
            }
          },
          LongTermLoansFromBank: {
            units: {
              USD: [
                { form: '20-F', end: '2025-03-31', filed: '2026-05-20', val: 6.878e9 },
                { form: '20-F', end: '2026-03-31', filed: '2026-05-20', val: 6.879e9 }
              ]
            }
          },
          ConvertibleDebtNoncurrent: {
            units: {
              USD: [
                { form: '20-F', end: '2025-03-31', filed: '2026-05-20', val: 4.938e9 },
                { form: '20-F', end: '2026-03-31', filed: '2026-05-20', val: 8.098e9 }
              ]
            }
          },
          CashAndCashEquivalentsAtCarryingValue: {
            units: { USD: [{ form: '20-F', end: '2026-03-31', filed: '2026-05-20', val: 19.068e9 }] }
          },
          ShortTermInvestments: {
            units: { USD: [{ form: '20-F', end: '2026-03-31', filed: '2026-05-20', val: 22.515e9 }] }
          },
          StockholdersEquity: {
            units: { USD: [{ form: '20-F', end: '2026-03-31', filed: '2026-05-20', val: 153.796e9 }] }
          }
        }
      }
    };

    const extracted = extractMetricsFromCompanyFactsJson(fpiFacts, 'BABA');
    assert.equal(extracted.success, true);
    assert.equal(extracted.metrics.quarterlyRevenue.isQuarterly, false);
    assert.equal(extracted.metrics.quarterlyRevenue.periodKind, 'FY');
    assert.equal(extracted.metrics.quarterlyRevenue.yoyPct, 8.09);
    // Specialized 20-F debt: 28.683B (2025) -> 32.009B (2026) = +11.60%
    assert.equal(extracted.metrics.debt.totalDebt, 32009000000);
    assert.equal(extracted.metrics.debt.debtGrowthYoY, 11.6);
    // ROIC excludes Cash + ShortTermInvestments (153.796B + 32.009B - (19.068B + 22.515B) = 144.222B)
    assert.equal(extracted.metrics.roicComponents.includesShortTermInvestments, true);
    assert.ok(extracted.metrics.roicComponents.investedCapital < 145e9 && extracted.metrics.roicComponents.investedCapital > 143e9);

    // 2. Merging 20-F (2026-03-31) with newer Yahoo TTM (2026-09-30): must NOT overwrite TTM OCF/FCF or inject annual +8.09% into Q3!
    const yfSepTtm = {
      ticker: 'BABA',
      companyName: 'Alibaba Group Holding Ltd',
      currency: 'USD',
      financialCurrency: 'USD',
      country: 'China',
      sector: 'Consumer Cyclical',
      industry: 'Internet Retail',
      currentPrice: 95,
      marketCap: 225e9,
      totalRevenue: 160e9,
      totalCash: 64.07e9,
      totalDebt: 32.01e9,
      operatingCashflow: 14.2e9, // Yahoo TTM as of 2026-09-30
      freeCashflow: -11.88e9, // Yahoo TTM FCF as of 2026-09-30
      latestQuarter: { quarter: 'Q2 2027', periodEndDate: '2026-09-30', reportedDate: '2026-11-15', revenue: 38.5e9, epsActual: 1.9, epsEstimate: 1.8, surprisePercent: 5.5 }
    };

    const merged = mergeSecEdgarIntoFundamentals(yfSepTtm, extracted);
    assert.equal(merged.edgar.is20fStaleVsYfTtm, true);
    // Newer Yahoo TTM OCF & FCF remain untouched (no 20-F FY OCF minus TTM FCF mixing!)
    assert.equal(merged.operatingCashflow, 14.2e9);
    assert.equal(merged.freeCashflow, -11.88e9);
    // Annual +8.09% YoY must NOT pollute latestQuarter.gaapRevenueYoY
    assert.equal(merged.latestQuarter.gaapRevenueYoY, undefined);
    assert.equal(merged.edgar.annualRevenueYoY.yoyPct, 8.09);
    assert.equal(merged.edgar.annualRevenueYoY.periodKind, 'FY');
    // FY 20-F metrics are explicitly preserved in fyReference + debtYoY is filled
    assert.equal(merged.debtGrowthYoY, 11.6);
    assert.equal(merged.edgar.fyReference.operatingCashflow, 11.049e9);
    assert.equal(merged.edgar.fyReference.interestCoverage, 5.12);

    // 3. Prompt output shows explicit [FY 2026-03-31 · 20-F] labels & keeps Section 3 clean
    const promptObj = watchlistAiPrompt.buildWatchlistStockAnalysisPrompt({
      ticker: 'BABA',
      name: 'Alibaba Group Holding Ltd',
      currency: 'USD',
      sector: 'Consumer Cyclical',
      industry: 'Internet Retail',
      country: 'China',
      equityCategory: 'GROWTH',
      equityCategorySource: 'AUTO',
      fundamentalsSource: 'LIVE',
      fundamentals: merged,
      priceContext: { currentPrice: 95, previousClose: 94, dayChangePercent: 1.06 },
      quarterlyPerformance: merged.latestQuarter,
      historicalPeriods: {},
      quotesCount: 250
    });
    assert.ok(promptObj.prompt.includes('Crescita Ricavi FY GAAP (20-F al 2026-03-31): **+8.09%**'));
    assert.ok(promptObj.prompt.includes('Riferimento Comparativo Form 20-F (FY 2026-03-31'));
    assert.ok(!promptObj.prompt.includes('| GAAP YoY: +8.09%'), 'Annual 20-F YoY must not appear on Section 3 Quarterly line');
    assert.ok(!promptObj.prompt.includes('$ 22.93 B'), 'Cross-window OCF(20-F)-FCF(TTM) $22.93B CapEx artifact must never occur');
  });
});
