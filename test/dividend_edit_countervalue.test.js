const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');
const vm = require('vm');

const TEST_DB = path.join(__dirname, 'test_dividend_edit_countervalue.db');
process.env.DB_PATH = TEST_DB;
process.env.JWT_SECRET = 'test-secret-dividend-edit-countervalue-123';
process.env.ADMIN_USERNAME = 'admin';
process.env.ADMIN_PASSWORD = 'adminDividendEdit123!';

const { initDb, closeDb, getDb } = require('../src/db');
const app = require('../src/app');

describe('Dividend Edit Countervalue & Tax Subtraction', () => {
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
      body: JSON.stringify({ username: 'admin', password: 'adminDividendEdit123!' })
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
      body: JSON.stringify({ name: 'Dividend Edit Test', type: 'Investimento', currency: 'EUR', initialCash: 5000 })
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

  test('PUT /api/transactions/:id recalculates DIVIDEND net countervalue by subtracting tax and commission (EUR & FX)', async () => {
    // 1. Create DIVIDEND transaction (EUR): qty 100 * price 1.00 - tax 26.00 = 74.00
    const createRes = await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        portfolioId,
        type: 'DIVIDEND',
        assetTicker: 'ENEL.MI',
        date: '2026-12-10',
        quantity: 100,
        price: 1.0,
        commission: 0,
        tax: 26.0,
        exchangeRate: 1.0,
        amount: 0
      })
    });
    assert.equal(createRes.status, 201);
    const createData = await createRes.json();
    assert.equal(createData.transaction.amount, 74);
    assert.equal(createData.portfolio.currentCash, 5074);

    const txId = createData.transaction.id;

    // 2. Modify DIVIDEND tax to 30 and commission to 2 (modal sends amount: 0)
    const editRes = await fetch(`${baseUrl}/api/transactions/${txId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        portfolioId,
        type: 'DIVIDEND',
        assetTicker: 'ENEL.MI',
        date: '2026-12-10',
        quantity: 100,
        price: 1.0,
        commission: 2.0,
        tax: 30.0,
        exchangeRate: 1.0,
        amount: 0,
        notes: 'Dividendo aggiornato'
      })
    });
    assert.equal(editRes.status, 200);
    const editData = await editRes.json();
    assert.equal(editData.transaction.amount, 68, 'Net dividend amount must be 100 - 2 - 30 = 68 (never adding tax)');
    assert.equal(editData.portfolio.currentCash, 5068);
    assert.equal(editData.portfolio.metrics.totalDividends, 68);

    // 3. Modify DIVIDEND with foreign FX (USD @ 1.10): qty 100 * 1.10 USD = 100 EUR gross - tax 26 EUR = 74 EUR
    const fxEditRes = await fetch(`${baseUrl}/api/transactions/${txId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        portfolioId,
        type: 'DIVIDEND',
        assetTicker: 'ENEL.MI',
        date: '2026-12-10',
        quantity: 100,
        price: 1.10,
        commission: 0,
        tax: 26.0,
        exchangeRate: 1.10,
        amount: 0
      })
    });
    assert.equal(fxEditRes.status, 200);
    const fxEditData = await fxEditRes.json();
    assert.equal(Number(fxEditData.transaction.amount.toFixed(2)), 74.00);

    // 4. Reject negative tax on DIVIDEND edit
    const badRes = await fetch(`${baseUrl}/api/transactions/${txId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        portfolioId,
        type: 'DIVIDEND',
        assetTicker: 'ENEL.MI',
        date: '2026-12-10',
        quantity: 100,
        price: 1.0,
        tax: -10
      })
    });
    assert.equal(badRes.status, 400);
  });

  test('transaction_modal.js recalculates DIVIDEND countervalue subtracting tax when editing (never frozen on old amount)', async () => {
    const code = fs.readFileSync(path.join(__dirname, '../public/transaction_modal.js'), 'utf8');

    const byId = new Map();
    const makeEl = (id, tag = 'div') => {
      const listeners = {};
      const el = {
        id,
        tagName: tag.toUpperCase(),
        value: '',
        textContent: '',
        innerHTML: '',
        className: '',
        disabled: false,
        dataset: {},
        classList: {
          add() {},
          remove() {},
          contains() { return false; }
        },
        addEventListener(ev, fn) {
          if (!listeners[ev]) listeners[ev] = [];
          listeners[ev].push(fn);
        },
        dispatchEvent(ev) {
          const list = listeners[ev.type] || [];
          list.forEach(fn => fn(ev));
        },
        querySelector() { return null; },
        querySelectorAll() { return []; },
        closest() { return null; },
        reset() {
          for (const fid of ['txPortfolio', 'txType', 'txTicker', 'txDate', 'txQuantity', 'txPrice', 'txCurrency', 'txFxRate', 'txCommission', 'txTax', 'txAmount', 'txNotes']) {
            if (byId.has(fid)) byId.get(fid).value = fid === 'txFxRate' ? '1.0' : (fid === 'txCommission' || fid === 'txTax' ? '0.00' : '');
          }
        }
      };
      byId.set(id, el);
      return el;
    };

    for (const id of [
      'txPortfolio', 'txType', 'txTicker', 'txDate', 'txQuantity', 'txPrice', 'txCurrency', 'txFxRate',
      'txCommission', 'txTax', 'txAmount', 'txNotes', 'txModalTitle', 'txModalAlert', 'txModalSubmitBtn',
      'txModalCloseBtn', 'txModalCancelBtn', 'txModalBadgeDot', 'tickerRow', 'tickerRequiredStar',
      'directAmountRow', 'feesRow', 'priceRow', 'quantityCol', 'holdingsQuickPickRow',
      'holdingsQuickPickLabel', 'txPortfolioHoldingPick', 'tickerInputWrap', 'holdingInfoBanner',
      'tickerDropdown', 'tickerSearchSpinner',
      'txPriceCurrencyLabel', 'txCommCurrencyLabel', 'txTaxCurrencyLabel', 'txAmountCurrencyLabel',
      'txFxCurrencyHint', 'calculatedCountervalue', 'countervalueLabel', 'countervalueFxRow', 'countervalueEur',
      'transactionForm'
    ]) {
      makeEl(id);
    }

    let submittedPayload = null;
    const modalBackdrop = {
      id: 'transaction-modal-backdrop',
      className: '',
      innerHTML: '',
      classList: { add() {}, remove() {} },
      querySelector: () => null
    };

    const sandbox = {
      window: {},
      document: {
        body: {
          appendChild: () => {},
          classList: { add() {}, remove() {} }
        },
        createElement: () => modalBackdrop,
        getElementById: (id) => byId.get(id) || null,
        addEventListener: () => {}
      },
      fetch: async (url, opts) => {
        if (url === '/api/portfolios') {
          return {
            ok: true,
            json: async () => ({
              success: true,
              portfolios: [{ id: 1, name: 'Directa', currency: 'EUR', costBasisMethod: 'AVG', metrics: { holdings: [] } }]
            })
          };
        }
        if (String(url).startsWith('/api/transactions/')) {
          submittedPayload = JSON.parse(opts.body);
          return { ok: true, json: async () => ({ success: true }) };
        }
        return { ok: false, json: async () => ({}) };
      },
      FormData: function () {
        return {
          get(name) {
            const map = {
              portfolioId: byId.get('txPortfolio').value,
              type: byId.get('txType').value,
              assetTicker: byId.get('txTicker').value,
              date: byId.get('txDate').value,
              quantity: byId.get('txQuantity').value,
              price: byId.get('txPrice').value,
              commission: byId.get('txCommission').value,
              tax: byId.get('txTax').value,
              exchangeRate: byId.get('txFxRate').value,
              amount: byId.get('txAmount').value,
              notes: byId.get('txNotes').value
            };
            return map[name] ?? '';
          }
        };
      },
      CustomEvent: function (type, init) { this.type = type; this.detail = init?.detail; },
      Intl,
      console,
      setTimeout,
      clearTimeout
    };
    sandbox.window = sandbox;

    vm.runInNewContext(code, sandbox);

    // Open Edit on an existing DIVIDEND transaction (price 31.09, tax 8.08, saved amount 23.01)
    await sandbox.TransactionModal.open({
      id: 444,
      portfolioId: 1,
      type: 'DIVIDEND',
      assetTicker: 'NOMD',
      currency: 'EUR',
      date: '2026-11-30',
      quantity: 1,
      price: 31.09,
      commission: 0,
      tax: 8.08,
      exchangeRate: 1.0,
      amount: 23.01
    });

    assert.equal(byId.get('txAmount').value, '', 'Hidden txAmount must be cleared for DIVIDEND edits');
    assert.ok(byId.get('calculatedCountervalue').textContent.includes('23,01'));

    // Edit tax from 8.08 to 10.00 -> countervalue must become 31.09 - 10.00 = 21.09 (never 31.09 + 10.00 or frozen 23.01)
    byId.get('txTax').value = '10.00';
    byId.get('txTax').dispatchEvent({ type: 'input' });
    assert.ok(
      byId.get('calculatedCountervalue').textContent.includes('21,09'),
      `Expected € 21,09 but got ${byId.get('calculatedCountervalue').textContent}`
    );

    // Edit USD DIVIDEND with FX = 1.10 -> EUR estimate must also subtract tax
    byId.get('txCurrency').value = 'USD';
    byId.get('txFxRate').value = '1.10';
    byId.get('txQuantity').value = '100';
    byId.get('txPrice').value = '1.10';
    byId.get('txTax').value = '26.00';
    byId.get('txTax').dispatchEvent({ type: 'input' });
    assert.ok(
      byId.get('countervalueEur').textContent.includes('74,00'),
      `Expected € 74,00 FX countervalue but got ${byId.get('countervalueEur').textContent}`
    );

    // Submit edited DIVIDEND -> payload.amount must be 0 so backend recalculates cleanly
    await byId.get('transactionForm').dispatchEvent({ type: 'submit', preventDefault: () => {} });
    await new Promise(r => setTimeout(r, 10));
    assert.ok(submittedPayload);
    assert.equal(submittedPayload.type, 'DIVIDEND');
    assert.equal(submittedPayload.tax, 26);
    assert.equal(submittedPayload.amount, 0);
  });

  test('transaction_modal.js proposes only open holdings and max editable quantity when creating DIVIDEND or SELL', async () => {
    const code = fs.readFileSync(path.join(__dirname, '../public/transaction_modal.js'), 'utf8');

    const byId = new Map();
    const makeClassList = (initial = []) => {
      const classes = new Set(initial);
      return {
        add: (...cs) => cs.forEach(c => classes.add(c)),
        remove: (...cs) => cs.forEach(c => classes.delete(c)),
        contains: (c) => classes.has(c)
      };
    };
    const makeEl = (id) => {
      const listeners = {};
      const el = {
        id,
        value: '',
        textContent: '',
        innerHTML: '',
        className: '',
        disabled: false,
        dataset: {},
        classList: makeClassList(id === 'holdingsQuickPickRow' ? ['hidden'] : []),
        addEventListener(ev, fn) {
          if (!listeners[ev]) listeners[ev] = [];
          listeners[ev].push(fn);
        },
        async dispatchEvent(ev) {
          const list = listeners[ev.type] || [];
          for (const fn of list) {
            await fn(ev);
          }
        },
        querySelector() { return null; },
        querySelectorAll() { return []; },
        closest() { return null; },
        reset() {
          for (const fid of ['txPortfolio', 'txType', 'txTicker', 'txDate', 'txQuantity', 'txPrice', 'txCurrency', 'txFxRate', 'txCommission', 'txTax', 'txAmount', 'txNotes']) {
            if (byId.has(fid)) byId.get(fid).value = fid === 'txFxRate' ? '1.0' : (fid === 'txCommission' || fid === 'txTax' ? '0.00' : '');
          }
        }
      };
      byId.set(id, el);
      return el;
    };

    for (const id of [
      'txPortfolio', 'txType', 'txTicker', 'txDate', 'txQuantity', 'txPrice', 'txCurrency', 'txFxRate',
      'txCommission', 'txTax', 'txAmount', 'txNotes', 'txModalTitle', 'txModalAlert', 'txModalSubmitBtn',
      'txModalCloseBtn', 'txModalCancelBtn', 'txModalBadgeDot', 'tickerRow', 'tickerInputWrap', 'tickerRequiredStar',
      'directAmountRow', 'feesRow', 'priceRow', 'quantityCol', 'holdingsQuickPickRow', 'holdingsQuickPickLabel',
      'txPortfolioHoldingPick', 'holdingInfoBanner', 'tickerDropdown', 'tickerSearchSpinner',
      'txPriceCurrencyLabel', 'txCommCurrencyLabel', 'txTaxCurrencyLabel', 'txAmountCurrencyLabel',
      'txFxCurrencyHint', 'calculatedCountervalue', 'countervalueLabel', 'countervalueFxRow', 'countervalueEur',
      'transactionForm'
    ]) {
      makeEl(id);
    }

    let submittedPayload = null;
    const modalBackdrop = {
      id: 'transaction-modal-backdrop',
      className: '',
      innerHTML: '',
      classList: makeClassList(['hidden']),
      querySelector: () => null
    };

    const sandbox = {
      window: {},
      document: {
        body: {
          appendChild: () => {},
          classList: makeClassList()
        },
        createElement: () => modalBackdrop,
        getElementById: (id) => byId.get(id) || null,
        addEventListener: () => {}
      },
      fetch: async (url, opts) => {
        if (url === '/api/portfolios') {
          return {
            ok: true,
            json: async () => ({
              success: true,
              portfolios: [
                {
                  id: 1,
                  name: 'Directa',
                  currency: 'EUR',
                  costBasisMethod: 'AVG',
                  metrics: {
                    holdings: [
                      { ticker: 'ENEL.MI', name: 'Enel S.p.A.', currency: 'EUR', quantity: 500, currentPrice: 7.2, pmc: 6.5 },
                      { ticker: 'AAPL', name: 'Apple Inc.', currency: 'USD', quantity: 12, currentPriceNative: 215.5, pmcNative: 180.0 },
                      { ticker: 'CLOSED.MI', name: 'Closed Pos', currency: 'EUR', quantity: 0, currentPrice: 10.0, pmc: 9.0 }
                    ]
                  }
                },
                {
                  id: 2,
                  name: 'Degiro',
                  currency: 'EUR',
                  costBasisMethod: 'AVG',
                  metrics: {
                    holdings: [
                      { ticker: 'NVDA', name: 'NVIDIA Corp', currency: 'USD', quantity: 8, currentPriceNative: 140.0, pmcNative: 110.0 }
                    ]
                  }
                }
              ]
            })
          };
        }
        if (url === '/api/market/quote/EURUSD=X') {
          return { ok: true, json: async () => ({ success: true, quote: { currentPrice: 1.1 } }) };
        }
        if (url === '/api/transactions' && opts?.method === 'POST') {
          submittedPayload = JSON.parse(opts.body);
          return { ok: true, json: async () => ({ success: true }) };
        }
        return { ok: false, json: async () => ({}) };
      },
      FormData: function () {
        return {
          get(name) {
            const map = {
              portfolioId: byId.get('txPortfolio').value,
              type: byId.get('txType').value,
              assetTicker: byId.get('txTicker').value,
              date: byId.get('txDate').value,
              quantity: byId.get('txQuantity').value,
              price: byId.get('txPrice').value,
              commission: byId.get('txCommission').value,
              tax: byId.get('txTax').value,
              exchangeRate: byId.get('txFxRate').value,
              amount: byId.get('txAmount').value,
              notes: byId.get('txNotes').value
            };
            return map[name] ?? '';
          }
        };
      },
      CustomEvent: function (type, init) { this.type = type; this.detail = init?.detail; },
      Intl,
      console,
      setTimeout,
      clearTimeout
    };
    sandbox.window = sandbox;

    vm.runInNewContext(code, sandbox);

    // 1. Open "Nuovo Movimento" (default BUY) on Portfolio 1, then switch type to DIVIDEND
    await sandbox.TransactionModal.open({ portfolioId: 1 });
    assert.equal(byId.get('holdingsQuickPickRow').classList.contains('hidden'), true);

    byId.get('txType').value = 'DIVIDEND';
    await byId.get('txType').dispatchEvent({ type: 'change' });
    await new Promise(r => setTimeout(r, 10));

    // Only open holdings appear in dropdown (no CLOSED.MI), free-text global ticker search is hidden
    assert.equal(byId.get('holdingsQuickPickRow').classList.contains('hidden'), false);
    assert.equal(byId.get('tickerInputWrap').classList.contains('hidden'), true);
    const selectHtml = byId.get('txPortfolioHoldingPick').innerHTML;
    assert.ok(selectHtml.includes('value="ENEL.MI"'));
    assert.ok(selectHtml.includes('value="AAPL"'));
    assert.ok(!selectHtml.includes('CLOSED.MI'), 'Closed 0-qty position must NOT be listed');

    // First open holding is proposed automatically with max quantity (500) and empty dividend unit price
    assert.equal(byId.get('txPortfolioHoldingPick').value, 'ENEL.MI');
    assert.equal(byId.get('txTicker').value, 'ENEL.MI');
    assert.equal(String(byId.get('txQuantity').value), '500');
    assert.equal(byId.get('txPrice').value, '');

    // Switch dropdown to second open holding AAPL -> quantity becomes AAPL max (12), currency USD
    byId.get('txPortfolioHoldingPick').value = 'AAPL';
    await byId.get('txPortfolioHoldingPick').dispatchEvent({ type: 'change', target: byId.get('txPortfolioHoldingPick') });
    await new Promise(r => setTimeout(r, 10));
    assert.equal(byId.get('txTicker').value, 'AAPL');
    assert.equal(byId.get('txCurrency').value, 'USD');
    assert.equal(String(byId.get('txQuantity').value), '12');

    // Modify quantity manually (e.g. ex-date held 10 shares) and submit DIVIDEND -> custom quantity preserved
    byId.get('txQuantity').value = '10';
    byId.get('txPrice').value = '0.25';
    byId.get('txQuantity').dispatchEvent({ type: 'input' });
    assert.equal(String(byId.get('txQuantity').value), '10');
    await byId.get('transactionForm').dispatchEvent({ type: 'submit', preventDefault: () => {} });
    await new Promise(r => setTimeout(r, 10));
    assert.equal(submittedPayload.type, 'DIVIDEND');
    assert.equal(submittedPayload.assetTicker, 'AAPL');
    assert.equal(submittedPayload.quantity, 10);

    // 2. Open "Nuovo Movimento" directly on SELL or switch to SELL -> lists open holdings and proposes max qty + price
    await sandbox.TransactionModal.open({ portfolioId: 1, type: 'SELL' });
    assert.equal(byId.get('holdingsQuickPickRow').classList.contains('hidden'), false);
    assert.equal(byId.get('tickerInputWrap').classList.contains('hidden'), true);
    assert.equal(byId.get('txTicker').value, 'ENEL.MI');
    assert.equal(String(byId.get('txQuantity').value), '500');
    assert.equal(String(byId.get('txPrice').value), '7.20');

    // Switch portfolio to Portfolio 2 while on SELL -> NVDA (max qty 8) is proposed immediately
    byId.get('txPortfolio').value = '2';
    await byId.get('txPortfolio').dispatchEvent({ type: 'change' });
    await new Promise(r => setTimeout(r, 10));
    assert.equal(byId.get('txTicker').value, 'NVDA');
    assert.equal(String(byId.get('txQuantity').value), '8');
    assert.ok(byId.get('txPortfolioHoldingPick').innerHTML.includes('value="NVDA"'));
  });
});
