const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');

const TEST_DB = path.join(__dirname, 'test_rebalancing.db');
process.env.DB_PATH = TEST_DB;
process.env.JWT_SECRET = 'test-jwt-secret-rebalancing-wealthfolio';
process.env.ADMIN_PASSWORD = 'adminRebalancePass123!';
process.env.NODE_ENV = 'test';

const { initDb, closeDb, db } = require('../src/db');
const app = require('../src/app');
const {
  PRESET_TARGET_MODELS,
  normalizeAssetClass,
  classifyMacroCategory,
  computeMacroAllocation,
  computeSectorAggregation,
  computeRegionAggregation,
  calculateRebalanceWorksheet,
  generateRebalanceCsv,
  generateClipboardOrderText
} = require('../src/utils/rebalanceEngine');
const { enrichEquityClassification } = require('../src/services/yahooFinance');

let server;
let baseUrl;
let authToken;
let portfolioId;

describe('Wealthfolio-Compatible Target Allocation & Rebalancing Engine Tests', () => {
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
      body: JSON.stringify({ username: 'admin', password: 'adminRebalancePass123!' })
    });
    const loginData = await loginRes.json();
    authToken = loginData.token;

    // Create a portfolio for testing rebalance
    const portRes = await fetch(`${baseUrl}/api/portfolios`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        name: 'Portafoglio Rebalancing Test',
        currency: 'EUR',
        initialCash: 1000.0,
        description: 'Test portfolio for Wealthfolio rebalancing'
      })
    });
    const portData = await portRes.json();
    portfolioId = portData.portfolio.id;

    // Initial deposit
    await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        portfolioId,
        type: 'DEPOSIT',
        date: '2026-01-01',
        amount: 2000.0
      })
    });

    // Add asset info into database
    db.prepare(`
      INSERT OR REPLACE INTO assets (ticker, name, type, currency, currentPrice, updatedAt)
      VALUES ('VWCE.DE', 'Vanguard FTSE All-World UCITS ETF', 'ETF', 'EUR', 100.0, datetime('now')),
             ('AGGH.MI', 'iShares Global Aggregate Bond UCITS ETF', 'BOND', 'EUR', 5.0, datetime('now')),
             ('SGLD.MI', 'Invesco Physical Gold ETC', 'COMMODITY', 'EUR', 50.0, datetime('now'))
    `).run();

    // Buy holdings
    await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        portfolioId,
        type: 'BUY',
        assetTicker: 'VWCE.DE',
        date: '2026-01-02',
        quantity: 10,
        price: 100.0
      })
    });

    await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        portfolioId,
        type: 'BUY',
        assetTicker: 'AGGH.MI',
        date: '2026-01-02',
        quantity: 50,
        price: 5.0
      })
    });
  });

  after(() => {
    if (server) server.close();
    closeDb();
    if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
  });

  // --- UNIT TESTS: REBALANCE ENGINE ---

  test('Preset Models: all models should sum up to 100%', () => {
    assert.ok(Array.isArray(PRESET_TARGET_MODELS));
    assert.ok(PRESET_TARGET_MODELS.length >= 5);

    for (const preset of PRESET_TARGET_MODELS) {
      assert.ok(preset.id && preset.name);
      const total = preset.allocations.reduce((sum, a) => sum + a.targetPercent, 0);
      assert.strictEqual(Math.round(total), 100, `Preset ${preset.id} does not sum to 100%`);
    }
  });

  test('normalizeAssetClass: handles different asset types correctly', () => {
    assert.strictEqual(normalizeAssetClass('STOCK'), 'EQUITY');
    assert.strictEqual(normalizeAssetClass('ETF'), 'EQUITY');
    assert.strictEqual(normalizeAssetClass('BOND'), 'BOND');
    assert.strictEqual(normalizeAssetClass('GOVERNMENT_BOND'), 'BOND');
    assert.strictEqual(normalizeAssetClass('GOLD'), 'COMMODITY');
    assert.strictEqual(normalizeAssetClass('CRYPTO'), 'CRYPTO');
    assert.strictEqual(normalizeAssetClass('CASH'), 'CASH');
  });

  test('normalizeAssetClass: XEON.DE and money market funds classify as CASH, bond ETFs as BOND', () => {
    assert.strictEqual(normalizeAssetClass({ ticker: 'XEON.DE', name: 'Xtrackers II EUR Overnight Rate Swap UCITS ETF', type: 'ETF' }), 'CASH');
    assert.strictEqual(normalizeAssetClass({ ticker: 'C3M.MI', name: 'Amundi Euro Liquidity SRI UCITS ETF', type: 'ETF' }), 'CASH');
    assert.strictEqual(normalizeAssetClass({ ticker: 'SMART.MI', name: 'Lyxor Smart Cash UCITS ETF', type: 'ETF' }), 'CASH');
    assert.strictEqual(normalizeAssetClass({ ticker: 'X25E.MI', name: 'Xtrackers II Eurozone Government Bond 25+ UCITS ETF', type: 'ETF', sector: 'Government' }), 'BOND');
    assert.strictEqual(normalizeAssetClass({ ticker: 'IT0004532559', name: 'BTP 5% 01st 2040', type: 'BOND' }), 'BOND');
    assert.strictEqual(normalizeAssetClass({ ticker: 'AAPL', name: 'Apple Inc', type: 'STOCK' }), 'EQUITY');
    assert.strictEqual(normalizeAssetClass({ ticker: 'SGLD.MI', name: 'Invesco Physical Gold', type: 'ETC' }), 'COMMODITY');
  });

  test('calculateRebalanceWorksheet: ASSET_CLASS mode computes exact projected value without quantity explosion', () => {
    const holdings = [
      { ticker: 'XEON.DE', name: 'Xtrackers Overnight', type: 'ETF', quantity: 200, currentPrice: 150.76, marketValue: 30152.0 },
      { ticker: 'META', name: 'Meta Platforms', type: 'STOCK', quantity: 100, currentPrice: 500.0, marketValue: 50000.0 },
      { ticker: 'AAPL', name: 'Apple Inc', type: 'STOCK', quantity: 800, currentPrice: 200.0, marketValue: 160000.0 },
      { ticker: 'IT0004532559', name: 'BTP 2040', type: 'BOND', quantity: 1000, currentPrice: 105.23, marketValue: 105230.0 }
    ];

    const targetAllocations = [
      { id: 'EQUITY', label: 'Azioni (Equity)', targetPercent: 60.0 },
      { id: 'BOND', label: 'Obbligazioni (Bond)', targetPercent: 30.0 },
      { id: 'CASH', label: 'Liquidità (Cash)', targetPercent: 10.0 }
    ];

    const worksheet = calculateRebalanceWorksheet({
      holdings,
      currentCash: 0,
      addedCash: 0,
      targetAllocations,
      targetType: 'ASSET_CLASS',
      strategy: 'FULL_REBALANCE',
      options: { toleranceBand: 2.0 }
    });

    const equityLine = worksheet.lines.find(l => l.id === 'EQUITY');
    assert.ok(equityLine);
    assert.strictEqual(equityLine.isAssetClass, true);
    assert.strictEqual(equityLine.holdingCount, 2); // META, AAPL (XEON.DE is CASH)
    assert.strictEqual(equityLine.currentValue, 210000.0);

    // Projected value must equal currentValue + orderAmount, NEVER projectedQuantity * currentPrice
    const orderAmt = equityLine.action === 'BUY'
      ? equityLine.suggestedAmount
      : (equityLine.action === 'SELL' ? -equityLine.suggestedAmount : 0);
    const expectedProjVal = equityLine.currentValue + orderAmt;
    assert.strictEqual(Math.round(equityLine.projectedValue), Math.round(expectedProjVal));

    // Projected percent must be close to target
    assert.ok(Math.abs(equityLine.projectedPercent - 60.0) <= 2.0);

    const cashLine = worksheet.lines.find(l => l.id === 'CASH');
    assert.ok(cashLine);
    assert.strictEqual(cashLine.holdingCount, 1); // XEON.DE is here!
    assert.strictEqual(cashLine.categoryHoldings[0].ticker, 'XEON.DE');
  });

  test('calculateRebalanceWorksheet: CASH_FIRST strategy (Buy-Only) with deposit', () => {
    const holdings = [
      { ticker: 'VWCE.DE', name: 'Vanguard All-World', type: 'ETF', quantity: 80, currentPrice: 100.0, marketValue: 8000.0 },
      { ticker: 'AGGH.MI', name: 'iShares Global Bond', type: 'BOND', quantity: 200, currentPrice: 10.0, marketValue: 2000.0 }
    ];
    // Total current = 10,000 EUR (80% VWCE, 20% AGGH)
    // Target: 60% VWCE, 40% AGGH
    // With addedCash = 5000 EUR: new total = 15,000 EUR
    // Target values: VWCE = 9,000 EUR (needs +1,000 EUR), AGGH = 6,000 EUR (needs +4,000 EUR)
    const targetAllocations = [
      { id: 'VWCE.DE', label: 'VWCE', targetPercent: 60.0 },
      { id: 'AGGH.MI', label: 'AGGH', targetPercent: 40.0 }
    ];

    const worksheet = calculateRebalanceWorksheet({
      holdings,
      currentCash: 0,
      addedCash: 5000.0,
      targetAllocations,
      targetType: 'HOLDING',
      strategy: 'CASH_FIRST',
      options: { toleranceBand: 2.0, allowFractional: false }
    });

    assert.strictEqual(worksheet.strategy, 'CASH_FIRST');
    assert.strictEqual(worksheet.totalPortfolioValue, 15000.0);
    assert.strictEqual(worksheet.availableCash, 5000.0);

    const vwceLine = worksheet.lines.find(l => l.ticker === 'VWCE.DE');
    const agghLine = worksheet.lines.find(l => l.ticker === 'AGGH.MI');

    assert.ok(vwceLine);
    assert.ok(agghLine);

    // In CASH_FIRST, neither should be SELL
    assert.ok(vwceLine.action === 'BUY' || vwceLine.action === 'HOLD');
    assert.strictEqual(agghLine.action, 'BUY');

    // AGGH was at 20%, target is 40% -> Underweight
    assert.strictEqual(agghLine.status, 'UNDERWEIGHT');
    assert.ok(agghLine.suggestedQuantity > 0);
    assert.strictEqual(agghLine.suggestedQuantity, 400);

    // Projected totals
    assert.ok(worksheet.fundingLeft >= 0);
  });

  test('calculateRebalanceWorksheet: FULL_REBALANCE strategy triggers SELL for overweight', () => {
    const holdings = [
      { ticker: 'VWCE.DE', name: 'Vanguard All-World', type: 'ETF', quantity: 90, currentPrice: 100.0, marketValue: 9000.0 },
      { ticker: 'AGGH.MI', name: 'iShares Global Bond', type: 'BOND', quantity: 100, currentPrice: 10.0, marketValue: 1000.0 }
    ];
    // Total = 10,000 EUR. 90% VWCE, 10% AGGH.
    // Target: 50% VWCE, 50% AGGH. No added cash.
    // VWCE needs to sell 4000 EUR (40 shares).
    // AGGH needs to buy 4000 EUR (400 shares).
    const targetAllocations = [
      { id: 'VWCE.DE', label: 'VWCE', targetPercent: 50.0 },
      { id: 'AGGH.MI', label: 'AGGH', targetPercent: 50.0 }
    ];

    const worksheet = calculateRebalanceWorksheet({
      holdings,
      currentCash: 0,
      addedCash: 0,
      targetAllocations,
      targetType: 'HOLDING',
      strategy: 'FULL_REBALANCE',
      options: { toleranceBand: 2.0, allowFractional: false }
    });

    const vwceLine = worksheet.lines.find(l => l.ticker === 'VWCE.DE');
    const agghLine = worksheet.lines.find(l => l.ticker === 'AGGH.MI');

    assert.strictEqual(vwceLine.status, 'OVERWEIGHT');
    assert.strictEqual(vwceLine.action, 'SELL');
    assert.strictEqual(vwceLine.suggestedQuantity, 40);

    assert.strictEqual(agghLine.status, 'UNDERWEIGHT');
    assert.strictEqual(agghLine.action, 'BUY');
    assert.strictEqual(agghLine.suggestedQuantity, 400);
  });

  test('generateRebalanceCsv and generateClipboardOrderText generate proper formatting', () => {
    const mockWorksheet = {
      strategy: 'CASH_FIRST',
      toleranceBand: 2.0,
      allowFractional: false,
      totalPortfolioValue: 10000,
      currentCash: 500,
      addedCash: 0,
      availableCash: 500,
      totalBuys: 500,
      totalSells: 0,
      fundingLeft: 0,
      maxDriftBefore: 5.0,
      maxDriftAfter: 0.0,
      lines: [
        {
          id: 'VWCE.DE',
          ticker: 'VWCE.DE',
          name: 'Vanguard All-World',
          type: 'ETF',
          currentPrice: 100,
          currentQuantity: 50,
          currentValue: 5000,
          currentPercent: 50,
          targetPercent: 55,
          targetValue: 5500,
          driftPercent: -5,
          action: 'BUY',
          suggestedQuantity: 5,
          suggestedAmount: 500,
          projectedQuantity: 55,
          projectedValue: 5500,
          projectedPercent: 55,
          projectedDriftPercent: 0
        }
      ]
    };

    const csv = generateRebalanceCsv(mockWorksheet, 'TestPort');
    assert.ok(csv.includes('Ticker,Nome / Categoria,Prezzo Attuale'));
    assert.ok(csv.includes('VWCE.DE'));
    assert.ok(csv.includes('BUY'));

    const text = generateClipboardOrderText(mockWorksheet, 'TestPort');
    assert.ok(text.includes('PIANO DI RIBILANCIAMENTO FOLIOTRACK - TESTPORT'));
    assert.ok(text.includes('COMPRA VWCE.DE: 5 quote @ ~€100.00'));
  });

  // --- INTEGRATION TESTS: ROUTES ---

  test('GET /api/rebalancing/presets: returns built-in presets', async () => {
    const res = await fetch(`${baseUrl}/api/rebalancing/presets`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.ok(Array.isArray(data.presets));
    assert.ok(data.presets.some(p => p.id === 'classic_60_40'));
  });

  test('POST /api/rebalancing/targets: validates target percentages sum to 100%', async () => {
    // Bad request: sum != 100
    const badRes = await fetch(`${baseUrl}/api/rebalancing/targets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        name: 'Invalid Model',
        allocations: [
          { id: 'EQUITY', label: 'Equity', targetPercent: 50 }
        ]
      })
    });
    assert.strictEqual(badRes.status, 400);

    // Good request: sum == 100
    const goodRes = await fetch(`${baseUrl}/api/rebalancing/targets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        name: 'Custom 70/30 Test',
        type: 'ASSET_CLASS',
        toleranceBand: 3.0,
        rebalanceMode: 'CASH_FIRST',
        allowFractional: false,
        allocations: [
          { id: 'EQUITY', label: 'Equity', targetPercent: 70 },
          { id: 'BOND', label: 'Bond', targetPercent: 30 }
        ]
      })
    });
    assert.strictEqual(goodRes.status, 201);
    const goodData = await goodRes.json();
    assert.strictEqual(goodData.success, true);
    assert.ok(goodData.target.id);

    // Verify target in GET /api/rebalancing/targets
    const listRes = await fetch(`${baseUrl}/api/rebalancing/targets`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const listData = await listRes.json();
    assert.strictEqual(listData.success, true);
    assert.ok(listData.targets.some(t => t.name === 'Custom 70/30 Test'));

    // Test PUT /api/rebalancing/targets/:id
    const targetId = goodData.target.id;
    const updateRes = await fetch(`${baseUrl}/api/rebalancing/targets/${targetId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        name: 'Custom 70/30 Renamed',
        toleranceBand: 2.5
      })
    });
    assert.strictEqual(updateRes.status, 200);

    // Test DELETE /api/rebalancing/targets/:id
    const delRes = await fetch(`${baseUrl}/api/rebalancing/targets/${targetId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.strictEqual(delRes.status, 200);
  });

  test('POST /api/rebalancing/calculate: calculates worksheet for portfolio', async () => {
    const res = await fetch(`${baseUrl}/api/rebalancing/calculate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        portfolioId,
        presetId: 'classic_60_40',
        strategy: 'CASH_FIRST',
        addedCash: 500.0
      })
    });

    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.ok(data.worksheet);
    assert.ok(Array.isArray(data.worksheet.lines));
    assert.ok(data.worksheet.totalPortfolioValue > 0);
    assert.ok(data.clipboardText);
  });

  test('POST /api/rebalancing/calculate with dynamic presets all_holdings and equal_weight_holdings', async () => {
    const resAll = await fetch(`${baseUrl}/api/rebalancing/calculate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        portfolioId,
        presetId: 'all_holdings',
        strategy: 'CASH_FIRST'
      })
    });

    assert.strictEqual(resAll.status, 200);
    const dataAll = await resAll.json();
    assert.strictEqual(dataAll.success, true);
    assert.strictEqual(dataAll.worksheet.targetType, 'HOLDING');
    assert.ok(dataAll.worksheet.lines.some(l => l.ticker === 'VWCE.DE'));
    assert.ok(dataAll.worksheet.lines.some(l => l.ticker === 'AGGH.MI'));

    const resEq = await fetch(`${baseUrl}/api/rebalancing/calculate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        portfolioId,
        presetId: 'equal_weight_holdings',
        strategy: 'CASH_FIRST'
      })
    });

    assert.strictEqual(resEq.status, 200);
    const dataEq = await resEq.json();
    assert.strictEqual(dataEq.success, true);
    assert.strictEqual(dataEq.worksheet.targetType, 'HOLDING');
    const vwce = dataEq.worksheet.lines.find(l => l.ticker === 'VWCE.DE');
    const aggh = dataEq.worksheet.lines.find(l => l.ticker === 'AGGH.MI');
    assert.ok(vwce && aggh);
    assert.strictEqual(Math.round(vwce.targetPercent), 50);
    assert.strictEqual(Math.round(aggh.targetPercent), 50);
  });

  test('POST /api/rebalancing/apply: executes rebalance trades on portfolio', async () => {
    const applyRes = await fetch(`${baseUrl}/api/rebalancing/apply`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        portfolioId,
        orders: [
          { ticker: 'AGGH.MI', action: 'BUY', quantity: 10, price: 5.0 }
        ],
        note: 'Test Rebalance Application'
      })
    });

    assert.strictEqual(applyRes.status, 200);
    const applyData = await applyRes.json();
    assert.strictEqual(applyData.success, true);
    assert.strictEqual(applyData.appliedCount, 1);

    // Check transaction inserted in DB
    const tx = db.prepare('SELECT * FROM transactions WHERE portfolioId = ? AND notes LIKE ?').get(portfolioId, '%Test Rebalance Application%');
    assert.ok(tx);
    assert.strictEqual(tx.assetTicker, 'AGGH.MI');
    assert.strictEqual(tx.type, 'BUY');
    assert.strictEqual(tx.quantity, 10);
  });

  test('POST /api/rebalancing/export-csv: downloads CSV formatted response', async () => {
    const res = await fetch(`${baseUrl}/api/rebalancing/export-csv`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        portfolioName: 'TestPort',
        worksheet: {
          strategy: 'CASH_FIRST',
          allowFractional: false,
          lines: [
            {
              ticker: 'VWCE.DE',
              name: 'Vanguard All-World',
              currentPrice: 100,
              currentQuantity: 8,
              currentValue: 800,
              currentPercent: 80,
              targetPercent: 80,
              driftPercent: 0,
              action: 'HOLD',
              suggestedQuantity: 0,
              suggestedAmount: 0,
              projectedQuantity: 8,
              projectedValue: 800,
              projectedPercent: 80,
              projectedDriftPercent: 0
            }
          ]
        }
      })
    });

    assert.strictEqual(res.status, 200);
    assert.ok(res.headers.get('content-type').includes('text/csv'));
    const text = await res.text();
    assert.ok(text.includes('VWCE.DE'));
  });

  test('Dual-View UI routing: /rebalance serves desktop and mobile views with Macro Allocation and Sector cards', async () => {
    // Desktop request
    const desktopRes = await fetch(`${baseUrl}/rebalance`, {
      headers: {
        'Cookie': `foliotrack_token=${authToken}`,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      }
    });
    assert.strictEqual(desktopRes.status, 200);
    const desktopHtml = await desktopRes.text();
    assert.ok(desktopHtml.includes('Ribilanciamento Portafoglio'));
    assert.ok(desktopHtml.includes('btnCopyOrders'));
    assert.ok(desktopHtml.includes('macroAllocationChart'));
    assert.ok(desktopHtml.includes('data-scope-btn="AZIONARIO"'));
    assert.ok(desktopHtml.includes('sectorBreakdownContainer'));
    assert.ok(desktopHtml.includes('btnEnrichEquities'));

    // Mobile request
    const mobileRes = await fetch(`${baseUrl}/rebalance`, {
      headers: {
        'Cookie': `foliotrack_token=${authToken}`,
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15'
      }
    });
    assert.strictEqual(mobileRes.status, 200);
    const mobileHtml = await mobileRes.text();
    assert.ok(mobileHtml.includes('Ribilanciamento'));
    assert.ok(mobileHtml.includes('safe-area-bottom'));
    assert.ok(mobileHtml.includes('macroAllocationChart'));
    assert.ok(mobileHtml.includes('data-scope-btn="AZIONARIO"'));
    assert.ok(mobileHtml.includes('sectorBreakdownContainer'));
    assert.ok(mobileHtml.includes('btnEnrichEquities'));
  });

  // --- NEW TESTS: 4 MACRO ALLOCATION, SCOPE LIMITING, SECTOR AGGREGATION & ENRICHMENT ---

  test('classifyMacroCategory: correctly separates into Azionario, Obbligazionario, Liquidità, Oro', () => {
    // 1. Azionario
    assert.strictEqual(classifyMacroCategory({ ticker: 'VWCE.DE', name: 'Vanguard FTSE All-World', type: 'ETF' }), 'AZIONARIO');
    assert.strictEqual(classifyMacroCategory({ ticker: 'AAPL', name: 'Apple Inc', type: 'STOCK' }), 'AZIONARIO');
    assert.strictEqual(classifyMacroCategory({ ticker: 'ISP.MI', name: 'Intesa Sanpaolo', type: 'EQUITY' }), 'AZIONARIO');

    // 2. Obbligazionario
    assert.strictEqual(classifyMacroCategory({ ticker: 'IT0005594483', name: 'BTP Valore Mg30', type: 'BOND' }), 'OBBLIGAZIONARIO');
    assert.strictEqual(classifyMacroCategory({ ticker: 'X25E.MI', name: 'Xtrackers II Eurozone Govt 25+', type: 'ETF', sector: 'Government' }), 'OBBLIGAZIONARIO');
    assert.strictEqual(classifyMacroCategory({ ticker: 'BP_POSTE', name: 'Buono Postale Rinnova', type: 'BUONO_POSTALE' }), 'OBBLIGAZIONARIO');
    assert.strictEqual(classifyMacroCategory({ ticker: 'BP_3X4', name: 'BP_3X4', type: 'EQUITY' }), 'OBBLIGAZIONARIO');
    assert.strictEqual(normalizeAssetClass({ ticker: 'BP_3X4', name: 'BP_3X4', type: 'EQUITY' }), 'BOND');
    assert.strictEqual(normalizeAssetClass({ ticker: 'CD_CAAB', name: 'CD_CAAB', type: 'EQUITY' }), 'CASH');
    assert.strictEqual(classifyMacroCategory({ ticker: 'TFR_AZIENDALE', name: 'Trattamento Fine Rapporto', type: 'TFR' }), 'OBBLIGAZIONARIO');

    // 3. Liquidità
    assert.strictEqual(classifyMacroCategory({ ticker: 'CD_WID', name: 'Conto Deposito Vincolato Widiba', type: 'DEPOSITO_VINCOLATO' }), 'LIQUIDITA');
    assert.strictEqual(classifyMacroCategory({ ticker: 'CD_IFIS', name: 'Rendimax Vincolato Banca IFIS', type: 'DEPOSITO_VINCOLATO' }), 'LIQUIDITA');
    assert.strictEqual(classifyMacroCategory({ ticker: 'XEON.DE', name: 'Xtrackers Overnight Rate', type: 'ETF' }), 'LIQUIDITA');
    assert.strictEqual(classifyMacroCategory({ ticker: 'C3M.MI', name: 'Amundi Euro Liquidity', type: 'ETF' }), 'LIQUIDITA');
    assert.strictEqual(classifyMacroCategory({ ticker: 'EURUSD=X', name: 'EUR/USD', type: 'CURRENCY' }), 'LIQUIDITA');
    assert.strictEqual(classifyMacroCategory({ ticker: 'CASH_EUR', name: 'Liquidità EUR', type: 'CASH' }), 'LIQUIDITA');

    // 4. Oro
    assert.strictEqual(classifyMacroCategory({ ticker: 'SGLD.MI', name: 'Invesco Physical Gold ETC', type: 'COMMODITY' }), 'ORO');
    assert.strictEqual(classifyMacroCategory({ ticker: '4GLD.DE', name: 'Xetra-Gold', type: 'ETC' }), 'ORO');
    assert.strictEqual(classifyMacroCategory({ ticker: 'PHAU.L', name: 'WisdomTree Physical Gold', type: 'COMMODITY' }), 'ORO');
    assert.strictEqual(classifyMacroCategory({ ticker: 'NGAS.MI', name: 'WisdomTree Natural Gas', type: 'COMMODITY' }), 'ORO');
  });

  test('computeMacroAllocation & computeSectorAggregation: computes correct weights and groupings', () => {
    const holdings = [
      { ticker: 'VWCE.DE', name: 'Vanguard All-World', type: 'ETF', sector: 'Broad Market', region: 'Global', country: 'Globale', marketValue: 60000.0 },
      { ticker: 'MSFT', name: 'Microsoft', type: 'STOCK', sector: 'Information Technology', region: 'Americas', country: 'Stati Uniti', marketValue: 40000.0 },
      { ticker: 'IT0005594483', name: 'BTP Valore', type: 'BOND', sector: 'Government', region: 'Europe', country: 'Italia', marketValue: 50000.0 },
      { ticker: 'XEON.DE', name: 'Xtrackers Overnight', type: 'ETF', marketValue: 30000.0 },
      { ticker: 'SGLD.MI', name: 'Invesco Gold', type: 'COMMODITY', marketValue: 20000.0 }
    ];

    const macro = computeMacroAllocation({ holdings, currentCash: 0, addedCash: 0 });
    assert.strictEqual(macro.totalValue, 200000.0);
    assert.strictEqual(macro.categories.AZIONARIO.value, 100000.0);
    assert.strictEqual(macro.categories.AZIONARIO.weight, 50.0);
    assert.strictEqual(macro.categories.OBBLIGAZIONARIO.value, 50000.0);
    assert.strictEqual(macro.categories.OBBLIGAZIONARIO.weight, 25.0);
    assert.strictEqual(macro.categories.LIQUIDITA.value, 30000.0);
    assert.strictEqual(macro.categories.LIQUIDITA.weight, 15.0);
    assert.strictEqual(macro.categories.ORO.value, 20000.0);
    assert.strictEqual(macro.categories.ORO.weight, 10.0);

    const equities = holdings.filter(h => classifyMacroCategory(h) === 'AZIONARIO');
    const bySector = computeSectorAggregation(equities, macro.totalValue);
    assert.strictEqual(bySector.totalEquityValue, 100000.0);
    assert.strictEqual(bySector.sectors.length, 2);

    const broadSector = bySector.sectors.find(s => s.name === 'Broad Market');
    assert.ok(broadSector);
    assert.strictEqual(broadSector.value, 60000.0);
    assert.strictEqual(broadSector.weightInEquity, 60.0);
    assert.strictEqual(broadSector.weightInPortfolio, 30.0);

    const itSector = bySector.sectors.find(s => s.name === 'Information Technology');
    assert.ok(itSector);
    assert.strictEqual(itSector.value, 40000.0);
    assert.strictEqual(itSector.weightInEquity, 40.0);
    assert.strictEqual(itSector.weightInPortfolio, 20.0);
  });

  test('POST /api/rebalancing/calculate: supports scope=AZIONARIO and scope=OBBLIGAZIONARIO', async () => {
    // 1. Scope = AZIONARIO
    const resAz = await fetch(`${baseUrl}/api/rebalancing/calculate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        portfolioId,
        scope: 'AZIONARIO',
        presetId: 'equal_weight_holdings'
      })
    });

    assert.strictEqual(resAz.status, 200);
    const dataAz = await resAz.json();
    assert.strictEqual(dataAz.success, true);
    assert.strictEqual(dataAz.worksheet.scope, 'azionario');
    assert.ok(dataAz.worksheet.macroAllocation);
    assert.ok(dataAz.worksheet.bySector);
    // In AZIONARIO scope, all lines should be equity assets
    for (const line of dataAz.worksheet.lines) {
      assert.strictEqual(line.macroCategory, 'AZIONARIO');
    }

    // 2. Scope = OBBLIGAZIONARIO
    const resOb = await fetch(`${baseUrl}/api/rebalancing/calculate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        portfolioId,
        scope: 'OBBLIGAZIONARIO',
        presetId: 'equal_weight_holdings'
      })
    });

    assert.strictEqual(resOb.status, 200);
    const dataOb = await resOb.json();
    assert.strictEqual(dataOb.success, true);
    assert.strictEqual(dataOb.worksheet.scope, 'obbligazionario');
    for (const line of dataOb.worksheet.lines) {
      assert.strictEqual(line.macroCategory, 'OBBLIGAZIONARIO');
    }
  });

  test('POST /api/rebalancing/enrich-equities: updates unclassified equities with sector and region', async () => {
    // Insert an unclassified test equity asset into DB
    db.prepare(`
      INSERT OR REPLACE INTO assets (ticker, name, type, currency, currentPrice, sector, region, country, updatedAt)
      VALUES ('TEST_ENRICH_EQUITY', 'Test Unknown Tech Inc', 'EQUITY', 'EUR', 50.0, '', '', '', datetime('now'))
    `).run();

    const res = await fetch(`${baseUrl}/api/rebalancing/enrich-equities`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({ ticker: 'TEST_ENRICH_EQUITY' })
    });

    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.strictEqual(data.count, 1);

    // Verify DB updated
    const asset = db.prepare('SELECT * FROM assets WHERE ticker = ?').get('TEST_ENRICH_EQUITY');
    assert.ok(asset);
    assert.ok(asset.sector && asset.sector.length > 0);
    assert.ok(asset.region && asset.region.length > 0);
  });

  test('POST /api/rebalancing/calculate supports multi-portfolio portfolioIds subset selection', async () => {
    const createPort = async (name, includeInTotals = 1) => {
      const r = await fetch(`${baseUrl}/api/portfolios`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ name, currency: 'EUR', include_in_totals: includeInTotals })
      });
      assert.strictEqual(r.status, 201);
      const j = await r.json();
      return j.portfolio.id;
    };

    const pTwo = await createPort('Second Portfolio Rebal', 1);
    const pThreeExcluded = await createPort('Excluded Pension Rebal', 0);

    await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ portfolioId: pTwo, type: 'DEPOSIT', amount: 3000, date: '2025-01-10' })
    });
    await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ portfolioId: pThreeExcluded, type: 'DEPOSIT', amount: 12000, date: '2025-01-10' })
    });

    // Base single portfolio total
    const singleRes = await fetch(`${baseUrl}/api/rebalancing/calculate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ portfolioId, presetId: 'classic_60_40' })
    });
    const singleData = await singleRes.json();
    const baseTotal = singleData.worksheet.totalPortfolioValue;

    // Subset [portfolioId, pTwo] must equal baseTotal + 3000 (excluding pThreeExcluded's 12000)
    const multiRes = await fetch(`${baseUrl}/api/rebalancing/calculate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ portfolioIds: [portfolioId, pTwo], presetId: 'classic_60_40' })
    });
    assert.strictEqual(multiRes.status, 200);
    const multiData = await multiRes.json();
    assert.strictEqual(multiData.success, true);
    assert.deepStrictEqual(multiData.selectedPortfolioIds, [portfolioId, pTwo]);
    assert.ok(multiData.portfolioName.includes('Second Portfolio Rebal'));
    assert.ok(Math.abs(multiData.worksheet.totalPortfolioValue - (baseTotal + 3000)) < 1.0);

    // Explicit selection of excluded portfolio [pThreeExcluded] works too
    const exclRes = await fetch(`${baseUrl}/api/rebalancing/calculate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ portfolioIds: [pThreeExcluded], presetId: 'classic_60_40' })
    });
    assert.strictEqual(exclRes.status, 200);
    const exclData = await exclRes.json();
    assert.ok(Math.abs(exclData.worksheet.totalPortfolioValue - 12000) < 1.0);
  });

  test('Frontend desktop/mobile rebalance views support multi-portfolio checklist selection', () => {
    const htmlDesktop = fs.readFileSync(path.join(__dirname, '../private_views/rebalance.html'), 'utf8');
    const htmlMobile = fs.readFileSync(path.join(__dirname, '../private_views/rebalance_mobile.html'), 'utf8');
    const js = fs.readFileSync(path.join(__dirname, '../public/rebalance.js'), 'utf8');

    for (const html of [htmlDesktop, htmlMobile]) {
      assert.ok(html.includes('rebalancePortfolioDropdownBtn'));
      assert.ok(html.includes('rebalancePortfolioChecklist'));
      assert.ok(html.includes('data-rebalance-preset="included"'));
    }
    assert.ok(js.includes('data-rebalance-portfolio-cb'));
    assert.ok(js.includes('data-rebalance-portfolio-only'));
    assert.ok(js.includes('portfolioIds'));
  });
});
