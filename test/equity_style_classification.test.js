const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');

const TEST_DB = path.join(__dirname, 'test_equity_style.db');
process.env.DB_PATH = TEST_DB;
process.env.JWT_SECRET = 'test-secret-equity-style-categories-123';
process.env.ADMIN_USERNAME = 'admin';
process.env.ADMIN_PASSWORD = 'adminEquityStyle123!';

const { initDb, closeDb, getDb } = require('../src/db');
const app = require('../src/app');
const {
  EQUITY_STYLE_CATEGORIES,
  normalizePercentageTo100,
  buildNormalizedStockSnapshot,
  normalizeEquityStyleCategory,
  isEquityAssetType,
  classifyEquityStyleCategory,
  resolveEffectiveEquityCategory
} = require('../src/utils/equityStyle');

describe('Equity Style Categorization (DIFENSIVO, GROWTH, VALUE, CICLICO)', () => {
  let server;
  let baseUrl;
  let authToken;
  let portfolioId;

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
      body: JSON.stringify({ username: 'admin', password: 'adminEquityStyle123!' })
    });
    assert.equal(loginRes.status, 200);
    const loginData = await loginRes.json();
    authToken = loginData.token;

    const pRes = await fetch(`${baseUrl}/api/portfolios`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({ name: 'Azionario Italia & USA', type: 'Investimento', currency: 'EUR', initialCash: 25000 })
    });
    const pData = await pRes.json();
    portfolioId = pData.portfolio.id;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    closeDb();
    for (const f of [TEST_DB, `${TEST_DB}-wal`, `${TEST_DB}-shm`]) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
  });

  test('Unit: classifyEquityStyleCategory auto-classifies equities into DIFENSIVO, GROWTH, VALUE, FINANCIAL_SERVICES, GARP_QUALITY, CICLICO and returns null for non-equities', () => {
    assert.deepEqual(EQUITY_STYLE_CATEGORIES, ['DIFENSIVO', 'GROWTH', 'VALUE', 'FINANCIAL_SERVICES', 'GARP_QUALITY', 'CICLICO']);
    assert.equal(normalizeEquityStyleCategory('difensivi'), 'DIFENSIVO');
    assert.equal(normalizeEquityStyleCategory('Ciclici'), 'CICLICO');
    assert.equal(normalizeEquityStyleCategory('growth'), 'GROWTH');
    assert.equal(normalizeEquityStyleCategory('value'), 'VALUE');
    assert.equal(normalizeEquityStyleCategory('Financial Services'), 'FINANCIAL_SERVICES');
    assert.equal(normalizeEquityStyleCategory('banche'), 'FINANCIAL_SERVICES');
    assert.equal(normalizeEquityStyleCategory('GARP / Quality Compounder'), 'GARP_QUALITY');
    assert.equal(normalizeEquityStyleCategory('garp'), 'GARP_QUALITY');
    assert.equal(normalizeEquityStyleCategory('UNKNOWN'), null);

    // Equities: Difensivo vs Financial Services vs Value vs Growth vs Ciclico
    assert.equal(classifyEquityStyleCategory({
      type: 'EQUITY',
      ticker: 'ENEL.MI',
      name: 'Enel S.p.A.',
      sector: 'Utilities',
      beta: 0.72,
      dividendYield: 5.8
    }).category, 'DIFENSIVO');

    for (const fin of [
      { type: 'EQUITY', ticker: 'ISP.MI', name: 'Intesa Sanpaolo', sector: 'Financials', industry: 'Banks - Regional', pe: 8.5, priceToBook: 1.0, dividendYield: 6.5 },
      { type: 'EQUITY', ticker: 'JPM', name: 'JPMorgan Chase & Co.', sector: 'Financial Services', industry: 'Banks - Diversified', pe: 12.0, priceToBook: 1.8, dividendYield: 2.3 },
      { type: 'EQUITY', ticker: 'G.MI', name: 'Assicurazioni Generali', sector: 'Financial Services', industry: 'Insurance - Diversified', pe: 11.2, dividendYield: 4.9 }
    ]) {
      assert.equal(classifyEquityStyleCategory(fin).category, 'FINANCIAL_SERVICES', `${fin.ticker} must classify as FINANCIAL_SERVICES`);
    }

    // Corporate fintech (e.g. PayPal Credit Services) passes Step 2 to corporate scoring
    assert.equal(classifyEquityStyleCategory({
      type: 'EQUITY',
      ticker: 'PYPL',
      name: 'PayPal Holdings',
      sector: 'Financial Services',
      industry: 'Credit Services',
      pe: 14.5
    }).category, 'VALUE');

    // Quality Compounder / GARP quantitative scoring works identically with Yahoo decimals (0.1469) or Finviz 0-100 scale (14.69)
    assert.equal(normalizePercentageTo100(0.1469, { kind: 'ratio' }), 14.69);
    assert.equal(normalizePercentageTo100(14.69, { kind: 'ratio' }), 14.69);
    assert.equal(normalizePercentageTo100(0.1469, { kind: 'profitability_auto' }), 14.69);
    assert.equal(normalizePercentageTo100(14.69, { kind: 'profitability_auto' }), 14.69);
    const normSnap = buildNormalizedStockSnapshot({
      ticker: 'ACN',
      sector: 'Technology',
      industry: 'Information Technology Services',
      forwardPE: 25,
      returnOnEquity: 0.285,
      roe: 0.285,
      operatingMargin: 0.22,
      grossMargins: 0.48
    });
    assert.equal(normSnap.roe, 28.5);
    assert.equal(normSnap.operatingMargin, 22);
    assert.equal(normSnap.grossMargin, 48);

    // Waterfall Overrides & Quality Compounders -> GARP_QUALITY
    for (const garp of [
      { type: 'EQUITY', ticker: 'V', name: 'Visa Inc.', sector: 'Financial Services', industry: 'Credit Services', pe: 26.5, pegRatio: 1.5 },
      { type: 'EQUITY', ticker: 'RACE.MI', name: 'Ferrari N.V.', sector: 'Consumer Cyclical', industry: 'Auto Manufacturers', pe: 42.0, beta: 1.05 },
      { type: 'EQUITY', ticker: 'COST', name: 'Costco Wholesale', sector: 'Consumer Defensive', industry: 'Discount Stores', peForward: 31.0, revGrowthYoY: 14.0, operatingMargin: 21.0 },
      { type: 'EQUITY', ticker: 'ACN', name: 'Accenture plc', sector: 'Technology', industry: 'Information Technology Services', peForward: 25.0, roic: 26.0, operatingMargin: 22.0, grossMargin: 48.0, fcf: 9e9, netIncome: 8.5e9 }
    ]) {
      assert.equal(classifyEquityStyleCategory(garp).category, 'GARP_QUALITY', `${garp.ticker} must classify as GARP_QUALITY`);
    }

    // REIT -> DIFENSIVO with FFO/AFFO warning flag
    const reitRes = classifyEquityStyleCategory({
      type: 'EQUITY',
      ticker: 'O',
      name: 'Realty Income',
      sector: 'Real Estate',
      industry: 'REIT - Retail',
      dividendYield: 5.5
    });
    assert.equal(reitRes.category, 'DIFENSIVO');
    assert.ok(reitRes.flags.includes('is_reit_use_ffo_warning'));

    // Defensive with excessive debt (non-utility) -> downgraded to VALUE
    const levPharma = classifyEquityStyleCategory({
      type: 'EQUITY',
      ticker: 'TEVA',
      name: 'Teva Pharmaceutical',
      sector: 'Healthcare',
      industry: 'Drug Manufacturers - Specialty & Generic',
      netDebtEbitda: 6.2
    });
    assert.equal(levPharma.category, 'VALUE');
    assert.ok(levPharma.flags.includes('high_leverage_downgraded_from_defensive'));

    // Pure Growth: Biotech, Pre-profit / recent IPO, and hyper-growth
    assert.equal(classifyEquityStyleCategory({
      type: 'EQUITY',
      ticker: 'MRNA',
      name: 'Moderna',
      sector: 'Healthcare',
      industry: 'Biotechnology'
    }).category, 'GROWTH');

    const ipoGrowth = classifyEquityStyleCategory({
      type: 'EQUITY',
      ticker: 'NEWCO',
      name: 'New Tech Corp',
      sector: 'Technology',
      industry: 'Software - Application',
      epsForward: -0.8,
      ps: 15.0,
      numSessions: 32
    });
    assert.equal(ipoGrowth.category, 'GROWTH');
    assert.ok(ipoGrowth.flags.includes('recent_ipo'));

    assert.equal(classifyEquityStyleCategory({
      type: 'EQUITY',
      ticker: 'ENI.MI',
      name: 'Eni S.p.A.',
      sector: 'Energy',
      industry: 'Oil & Gas Integrated',
      pe: 8.2,
      priceToBook: 1.1,
      dividendYield: 6.3,
      beta: 0.92
    }).category, 'VALUE');

    // Pure Growth software/tech vs Cyclical semiconductors (STM.MI, MU, NVDA, AMD.DE, 1ASML.MI)
    assert.equal(classifyEquityStyleCategory({
      type: 'EQUITY',
      ticker: 'MSFT',
      name: 'Microsoft Corporation',
      sector: 'Information Technology',
      industry: 'Software - Infrastructure',
      forwardPE: 28,
      dividendYield: 0.85,
      revenueHistory: [{ year: 2022, revenue: 198e9 }, { year: 2025, revenue: 281e9 }]
    }).category, 'GROWTH');

    for (const semi of [
      { type: 'EQUITY', ticker: 'STM.MI', name: 'STMicroelectronics', sector: 'Information Technology', industry: 'Semiconductors', forwardPE: 30.5, dividendYield: 0.78 },
      { type: 'EQUITY', ticker: 'STMMI.MI', name: 'STMICROELECTRONICS', sector: 'Information Technology', pe: 86.8, forwardPE: 30.6, dividendYield: 0.78 },
      { type: 'EQUITY', ticker: 'MU', name: 'Micron Technology, Inc.', sector: 'Information Technology', industry: 'Semiconductors', pe: 7.6, forwardPE: 3.8, beta: 2.4, dividendYield: 0.08 },
      { type: 'EQUITY', ticker: 'AMD.DE', name: 'ADVANCED MICRO DEVICES INC.', sector: 'Information Technology', industry: 'Semiconductors', pe: 109.1, beta: 2.54, dividendYield: 0 },
      { type: 'EQUITY', ticker: '1ASML.MI', name: 'ASML', sector: 'Information Technology', industry: 'Semiconductor Equipment & Materials', pe: 47.2, beta: 1.33, dividendYield: 0.45 },
      { type: 'EQUITY', ticker: 'NVDA', name: 'NVIDIA Corporation', sector: 'Information Technology', industry: 'Semiconductors', forwardPE: 35, beta: 1.65, dividendYield: 0.03 }
    ]) {
      assert.equal(classifyEquityStyleCategory(semi).category, 'CICLICO', `${semi.ticker} semiconductor must classify as CICLICO`);
    }

    assert.equal(classifyEquityStyleCategory({
      type: 'EQUITY',
      ticker: 'ISP.MI',
      name: 'Intesa Sanpaolo',
      sector: 'Financials',
      pe: 8.5,
      dividendYield: 6.5
    }).category, 'FINANCIAL_SERVICES');

    assert.equal(classifyEquityStyleCategory({
      type: 'EQUITY',
      ticker: 'STLAM.MI',
      name: 'Stellantis N.V.',
      sector: 'Consumer Discretionary',
      industry: 'Auto Manufacturers',
      beta: 1.35
    }).category, 'CICLICO');

    // Non-equities and FX pairs must NEVER receive an equity category
    for (const nonEq of [
      { type: 'ETF', ticker: 'VWCE.DE', name: 'Vanguard FTSE All-World', sector: 'Broad Market' },
      { type: 'EQUITY', ticker: 'EURUSD=X', name: 'EUR/USD' },
      { type: 'BOND', ticker: 'IT0005583486', name: 'BTP Valore 2030', sector: 'Government' },
      { type: 'CRYPTO', ticker: 'BTC-USD', name: 'Bitcoin' },
      { type: 'COMMODITY', ticker: 'SGLD.MI', name: 'Invesco Physical Gold' },
      { type: 'DEPOSITO_VINCOLATO', ticker: 'CD_IFIS', name: 'Conto Deposito IFIS' },
      { type: 'BUONO_POSTALE', ticker: 'BP_35', name: 'Buono Postale' },
      { type: 'TFR', ticker: 'TFR', name: 'TFR Azienda' },
      { type: 'FONDO_PENSIONE', ticker: 'PENSIONE_COMETA', name: 'Fondo Cometa' }
    ]) {
      assert.equal(isEquityAssetType(nonEq.type, nonEq.ticker, nonEq.name), false);
      assert.equal(classifyEquityStyleCategory(nonEq).category, null, `${nonEq.ticker} (${nonEq.type}) must return null`);
    }

    // Manual override preservation
    const manualRes = resolveEffectiveEquityCategory({
      type: 'EQUITY',
      ticker: 'MSFT',
      sector: 'Information Technology',
      equityCategory: 'CICLICO',
      equityCategorySource: 'MANUAL'
    });
    assert.equal(manualRes.equityCategory, 'CICLICO');
    assert.equal(manualRes.equityCategorySource, 'MANUAL');
  });

  test('Integration: portfolio holdings and watchlist equities auto-categorize, ignore non-equities, and support manual overrides + AUTO reset', async () => {
    // 1. Taxonomy API advertises equityCategories
    const taxRes = await fetch(`${baseUrl}/api/assets/taxonomy`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(taxRes.status, 200);
    const taxData = await taxRes.json();
    assert.deepEqual(taxData.taxonomy.equityCategories, ['DIFENSIVO', 'GROWTH', 'VALUE', 'FINANCIAL_SERVICES', 'GARP_QUALITY', 'CICLICO']);

    // 2. Create Equities + Non-Equity assets directly via /api/assets
    const createAsset = async (payload) => {
      const r = await fetch(`${baseUrl}/api/assets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify(payload)
      });
      return r.json();
    };

    const enelRes = await createAsset({
      ticker: 'ENEL.MI', name: 'Enel', type: 'EQUITY', currency: 'EUR', currentPrice: 7.0,
      sector: 'Utilities', dividendYield: 6.0, dataSource: 'MANUAL'
    });
    assert.equal(enelRes.asset.equityCategory, 'DIFENSIVO');
    assert.equal(enelRes.asset.equityCategorySource, 'AUTO');

    const ispRes = await createAsset({
      ticker: 'ISP.MI', name: 'Intesa Sanpaolo', type: 'EQUITY', currency: 'EUR', currentPrice: 3.8,
      sector: 'Financials', pe: 8.5, dividendYield: 6.5, dataSource: 'MANUAL'
    });
    assert.equal(ispRes.asset.equityCategory, 'FINANCIAL_SERVICES');

    const eniRes = await createAsset({
      ticker: 'ENI.MI', name: 'Eni S.p.A.', type: 'EQUITY', currency: 'EUR', currentPrice: 14.0,
      sector: 'Energy', pe: 8.0, dividendYield: 6.2, dataSource: 'MANUAL'
    });
    assert.equal(eniRes.asset.equityCategory, 'VALUE');

    const stlaRes = await createAsset({
      ticker: 'STLAM.MI', name: 'Stellantis', type: 'EQUITY', currency: 'EUR', currentPrice: 12.5,
      sector: 'Industrials', dataSource: 'MANUAL'
    });
    assert.equal(stlaRes.asset.equityCategory, 'CICLICO');

    const vwceRes = await createAsset({
      ticker: 'VWCE.DE', name: 'Vanguard FTSE All-World ETF', type: 'ETF', currency: 'EUR', currentPrice: 130.0,
      sector: 'Broad Market', dataSource: 'MANUAL'
    });
    assert.equal(vwceRes.asset.equityCategory, null, 'ETF must have null equityCategory');

    // 3. Buy ENEL.MI and VWCE.DE into portfolio -> holdings preserve equityCategory ONLY on ENEL.MI
    for (const tx of [
      { portfolioId, type: 'BUY', assetTicker: 'ENEL.MI', date: '2026-10-01', quantity: 100, price: 7.0 },
      { portfolioId, type: 'BUY', assetTicker: 'VWCE.DE', date: '2026-10-02', quantity: 10, price: 130.0 }
    ]) {
      const txRes = await fetch(`${baseUrl}/api/transactions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify(tx)
      });
      assert.equal(txRes.status, 201);
    }

    const pGet = await fetch(`${baseUrl}/api/portfolios/${portfolioId}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const pJson = await pGet.json();
    const holdings = pJson.portfolio.metrics.holdings;
    const enelHolding = holdings.find(h => h.ticker === 'ENEL.MI');
    const vwceHolding = holdings.find(h => h.ticker === 'VWCE.DE');
    assert.equal(enelHolding.equityCategory, 'DIFENSIVO');
    assert.equal(enelHolding.equityCategorySource, 'AUTO');
    assert.equal(vwceHolding.equityCategory, null);

    // 4. Add MSFT to Watchlist via POST /api/analysis/watchlist (insert baseline asset without quote network dependency)
    await createAsset({
      ticker: 'MSFT', name: 'Microsoft Corporation', type: 'EQUITY', currency: 'USD', currentPrice: 420.0,
      sector: 'Information Technology', pe: 34, dataSource: 'MANUAL'
    });
    const wAddRes = await fetch(`${baseUrl}/api/analysis/watchlist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ ticker: 'MSFT', name: 'Microsoft Corporation' })
    });
    assert.equal(wAddRes.status, 201);
    const wAddData = await wAddRes.json();
    assert.equal(wAddData.equityCategory, 'GROWTH');
    assert.equal(wAddData.equityCategorySource, 'AUTO');

    // 5. Verify GET /api/analysis lists portfolio & watchlist equities with categories and categoryCounts
    const analysisRes = await fetch(`${baseUrl}/api/analysis`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(analysisRes.status, 200);
    const analysisData = await analysisRes.json();
    const enelItem = analysisData.assets.find(a => a.ticker === 'ENEL.MI');
    const msftItem = analysisData.assets.find(a => a.ticker === 'MSFT');
    assert.equal(enelItem.equityCategory, 'DIFENSIVO');
    assert.equal(msftItem.equityCategory, 'GROWTH');
    assert.ok(analysisData.stats.categoryCounts.DIFENSIVO >= 1);
    assert.ok(analysisData.stats.categoryCounts.GROWTH >= 1);

    // 6. Manual override on MSFT via PUT /api/analysis/MSFT/category -> persists MANUAL across updates
    const manualPut = await fetch(`${baseUrl}/api/analysis/MSFT/category`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ equityCategory: 'VALUE' })
    });
    assert.equal(manualPut.status, 200);
    const manualData = await manualPut.json();
    assert.equal(manualData.equityCategory, 'VALUE');
    assert.equal(manualData.equityCategorySource, 'MANUAL');

    // Changing sector without resetting equityCategory must preserve MANUAL value
    const clsPut = await fetch(`${baseUrl}/api/assets/MSFT/classification`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ sector: 'Information Technology' })
    });
    assert.equal(clsPut.status, 200);
    const clsData = await clsPut.json();
    assert.equal(clsData.asset.equityCategory, 'VALUE');
    assert.equal(clsData.asset.equityCategorySource, 'MANUAL');

    // 7. Attempting to assign equityCategory to non-equity ETF VWCE.DE must be rejected (400)
    const badEtfPut = await fetch(`${baseUrl}/api/assets/VWCE.DE/classification`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ equityCategory: 'GROWTH' })
    });
    assert.equal(badEtfPut.status, 400);

    // 8. Resetting MSFT back to AUTO recomputes GROWTH from sector/PE
    const autoResetPut = await fetch(`${baseUrl}/api/analysis/MSFT/category`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ equityCategory: 'AUTO' })
    });
    assert.equal(autoResetPut.status, 200);
    const autoResetData = await autoResetPut.json();
    assert.equal(autoResetData.equityCategory, 'GROWTH');
    assert.equal(autoResetData.equityCategorySource, 'AUTO');

    // Direct DB verification: ETF remains NULL while MSFT is GROWTH/AUTO
    const db = getDb();
    assert.equal(db.prepare('SELECT equityCategory FROM assets WHERE ticker = ?').get('VWCE.DE').equityCategory, null);
    assert.equal(db.prepare('SELECT equityCategory FROM assets WHERE ticker = ?').get('MSFT').equityCategory, 'GROWTH');

    // 9. Watchlist persistence & manualOverride guard against subsequent refresh (e.g. NVDA AUTO CICLICO -> MANUAL GROWTH)
    const nvdaAddRes = await fetch(`${baseUrl}/api/analysis/watchlist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ ticker: 'NVDA', name: 'NVIDIA Corporation' })
    });
    assert.equal(nvdaAddRes.status, 201);
    let nvdaWatch = db.prepare('SELECT equityCategory, manualOverride FROM analysis_watchlist WHERE ticker = ?').get('NVDA');
    assert.equal(nvdaWatch.equityCategory, 'CICLICO');
    assert.equal(nvdaWatch.manualOverride, 0);

    const nvdaForcePut = await fetch(`${baseUrl}/api/analysis/NVDA/category`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ equityCategory: 'GROWTH' })
    });
    assert.equal(nvdaForcePut.status, 200);
    const nvdaForceData = await nvdaForcePut.json();
    assert.equal(nvdaForceData.manualOverride, true);
    assert.equal(nvdaForceData.equityCategory, 'GROWTH');

    nvdaWatch = db.prepare('SELECT equityCategory, manualOverride FROM analysis_watchlist WHERE ticker = ?').get('NVDA');
    assert.equal(nvdaWatch.equityCategory, 'GROWTH');
    assert.equal(nvdaWatch.manualOverride, 1);

    // Subsequent GET /api/analysis refresh must preserve MANUAL override (GROWTH) instead of reverting to CICLICO
    const refreshRes = await fetch(`${baseUrl}/api/analysis`, { headers: { Authorization: `Bearer ${authToken}` } });
    const refreshData = await refreshRes.json();
    const nvdaItem = refreshData.assets.find(x => x.ticker === 'NVDA');
    assert.equal(nvdaItem.equityCategory, 'GROWTH');
    assert.equal(nvdaItem.equityCategorySource, 'MANUAL');

    // Resetting NVDA back to AUTO clears manualOverride=0 and reverts to CICLICO
    const nvdaResetPut = await fetch(`${baseUrl}/api/analysis/NVDA/category`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ equityCategory: 'AUTO' })
    });
    assert.equal(nvdaResetPut.status, 200);
    const nvdaResetData = await nvdaResetPut.json();
    assert.equal(nvdaResetData.manualOverride, false);
    assert.equal(nvdaResetData.equityCategory, 'CICLICO');
    nvdaWatch = db.prepare('SELECT equityCategory, manualOverride FROM analysis_watchlist WHERE ticker = ?').get('NVDA');
    assert.equal(nvdaWatch.equityCategory, 'CICLICO');
    assert.equal(nvdaWatch.manualOverride, 0);

    // 10. Batch rescan endpoint updates stale AUTO categories (preserving MANUAL overrides when preserveManual=true, or resetting when false)
    db.prepare(`
      INSERT INTO assets (ticker, name, type, currency, currentPrice, sector, industry, equityCategory, equityCategorySource, dataSource)
      VALUES ('RACE.MI', 'Ferrari N.V.', 'EQUITY', 'EUR', 410.0, 'Consumer Discretionary', 'Auto Manufacturers', 'CICLICO', 'AUTO', 'MANUAL')
    `).run();
    db.prepare(`
      INSERT OR REPLACE INTO analysis_watchlist (ticker, name, equityCategory, manualOverride, isMonitored, updatedAt)
      VALUES ('RACE.MI', 'Ferrari N.V.', 'CICLICO', 0, 1, datetime('now'))
    `).run();
    // Force NVDA manual GROWTH again
    await fetch(`${baseUrl}/api/analysis/NVDA/category`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ equityCategory: 'GROWTH' })
    });

    const rescanPreserveRes = await fetch(`${baseUrl}/api/analysis/rescan-categories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ preserveManual: true, refreshMissingFundamentals: false, skipLive: true })
    });
    assert.equal(rescanPreserveRes.status, 200);
    const rescanPreserveData = await rescanPreserveRes.json();
    assert.equal(rescanPreserveData.success, true);
    assert.ok(rescanPreserveData.scannedCount >= 5);
    assert.ok(rescanPreserveData.skippedManualCount >= 1);
    const raceChange = rescanPreserveData.changes.find(c => c.ticker === 'RACE.MI');
    assert.ok(raceChange, 'RACE.MI should be included in changes');
    assert.equal(raceChange.from, 'CICLICO');
    assert.equal(raceChange.to, 'GARP_QUALITY');
    assert.equal(db.prepare('SELECT equityCategory FROM assets WHERE ticker = ?').get('RACE.MI').equityCategory, 'GARP_QUALITY');
    assert.equal(db.prepare('SELECT equityCategory FROM analysis_watchlist WHERE ticker = ?').get('RACE.MI').equityCategory, 'GARP_QUALITY');
    // NVDA remained MANUAL GROWTH
    assert.equal(db.prepare('SELECT equityCategory, equityCategorySource FROM assets WHERE ticker = ?').get('NVDA').equityCategory, 'GROWTH');

    // Now force full reset (preserveManual: false)
    const rescanResetRes = await fetch(`${baseUrl}/api/analysis/rescan-categories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ preserveManual: false, refreshMissingFundamentals: false, skipLive: true })
    });
    assert.equal(rescanResetRes.status, 200);
    const nvdaAfterReset = db.prepare('SELECT equityCategory, equityCategorySource FROM assets WHERE ticker = ?').get('NVDA');
    assert.equal(nvdaAfterReset.equityCategory, 'CICLICO');
    assert.equal(nvdaAfterReset.equityCategorySource, 'AUTO');
    assert.equal(db.prepare('SELECT equityCategory, manualOverride FROM analysis_watchlist WHERE ticker = ?').get('NVDA').manualOverride, 0);
  });

  test('Frontend views & scripts expose category filters, selectors, and equity-only guards', () => {
    const analysisHtml = fs.readFileSync(path.join(__dirname, '../private_views/analysis.html'), 'utf8');
    const analysisMobileHtml = fs.readFileSync(path.join(__dirname, '../private_views/analysis_mobile.html'), 'utf8');
    const analysisJs = fs.readFileSync(path.join(__dirname, '../public/analysis.js'), 'utf8');
    const detailHtml = fs.readFileSync(path.join(__dirname, '../private_views/portfolio_detail.html'), 'utf8');
    const drawerJs = fs.readFileSync(path.join(__dirname, '../public/asset_drawer.js'), 'utf8');

    for (const cat of ['DIFENSIVO', 'GROWTH', 'VALUE', 'FINANCIAL_SERVICES', 'GARP_QUALITY', 'CICLICO']) {
      assert.ok(analysisHtml.includes(cat), `Desktop analysis.html missing ${cat}`);
      assert.ok(analysisMobileHtml.includes(cat), `Mobile analysis_mobile.html missing ${cat}`);
      assert.ok(analysisJs.includes(cat), `analysis.js missing ${cat}`);
      assert.ok(detailHtml.includes(cat), `portfolio_detail.html missing ${cat}`);
      assert.ok(drawerJs.includes(cat), `asset_drawer.js missing ${cat}`);
    }
    assert.ok(analysisJs.includes('/api/analysis/${encodeURIComponent(cleanTicker)}/category'));
    assert.ok(!analysisJs.includes('data-action="category-select"'), 'Category editing must not appear inline in watchlist list rows');
    assert.ok(!detailHtml.includes('data-holding-eq-cat'), 'Category editing must not appear inline in portfolio holdings list rows');
    assert.ok(analysisJs.includes('modalEquityCategorySelect'), 'Category editing must be available inside fundamentals detail modal');
    assert.ok(drawerJs.includes('drawerEquityCategorySelect'), 'Category editing must be available inside portfolio asset detail drawer');
    assert.ok(analysisHtml.includes('rescanCategoriesBtn') && analysisHtml.includes('rescanCategoriesModal'));
    assert.ok(analysisMobileHtml.includes('mRescanCategoriesBtn') && analysisMobileHtml.includes('rescanCategoriesModal'));
    assert.ok(analysisJs.includes('/api/analysis/rescan-categories') && analysisJs.includes('runRescanCategoriesBtn'));
  });

  test('Legacy DB startup migration expands assets CHECK constraint to allow FINANCIAL_SERVICES & GARP_QUALITY and re-classifies AUTO stocks', () => {
    const Database = require('better-sqlite3');
    const LEGACY_DB = path.join(__dirname, 'test_legacy_assets_finserv.db');
    for (const f of [LEGACY_DB, `${LEGACY_DB}-wal`, `${LEGACY_DB}-shm`]) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }

    try {
      const raw = new Database(LEGACY_DB);
      raw.exec(`
        CREATE TABLE assets (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          ticker TEXT NOT NULL UNIQUE COLLATE NOCASE,
          name TEXT NOT NULL,
          type TEXT DEFAULT 'EQUITY',
          currency TEXT NOT NULL DEFAULT 'EUR',
          currentPrice REAL NOT NULL DEFAULT 0.0,
          pe REAL,
          forwardPE REAL,
          beta REAL,
          dividendYield REAL DEFAULT 0.0,
          sector TEXT,
          industry TEXT DEFAULT NULL,
          equityCategory TEXT DEFAULT NULL CHECK(equityCategory IS NULL OR equityCategory IN ('DIFENSIVO', 'GROWTH', 'VALUE', 'FINANCIAL_SERVICES', 'CICLICO')),
          equityCategorySource TEXT NOT NULL DEFAULT 'AUTO' CHECK(equityCategorySource IN ('AUTO', 'MANUAL')),
          dataSource TEXT DEFAULT 'YAHOO',
          updatedAt TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO assets (ticker, name, type, sector, industry, pe, dividendYield, equityCategory, equityCategorySource)
        VALUES ('UCG.MI', 'UniCredit S.p.A.', 'EQUITY', 'Financials', 'Banks - Regional', 7.5, 5.2, 'VALUE', 'AUTO');
        INSERT INTO assets (ticker, name, type, sector, industry, pe, dividendYield, equityCategory, equityCategorySource)
        VALUES ('V', 'Visa Inc.', 'EQUITY', 'Financial Services', 'Credit Services', 26.5, 0.8, 'FINANCIAL_SERVICES', 'AUTO');
      `);
      raw.close();

      closeDb();
      const upgraded = initDb(LEGACY_DB);
      const ucg = upgraded.prepare("SELECT equityCategory, equityCategorySource FROM assets WHERE ticker = 'UCG.MI'").get();
      assert.equal(ucg.equityCategory, 'FINANCIAL_SERVICES');
      assert.equal(ucg.equityCategorySource, 'AUTO');
      const visa = upgraded.prepare("SELECT equityCategory, equityCategorySource FROM assets WHERE ticker = 'V'").get();
      assert.equal(visa.equityCategory, 'GARP_QUALITY');
      assert.equal(visa.equityCategorySource, 'AUTO');
    } finally {
      closeDb();
      initDb(TEST_DB);
      for (const f of [LEGACY_DB, `${LEGACY_DB}-wal`, `${LEGACY_DB}-shm`]) {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      }
    }
  });
});
