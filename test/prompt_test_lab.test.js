const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');

const testDbPath = path.join(__dirname, 'test_prompt_lab.db');
process.env.DB_PATH = testDbPath;
const app = require('../src/app');
const { initDb, closeDb, getDb } = require('../src/db');
const {
  US_EU_FUNDAMENTAL_HTML_PROMPT,
  PROMPT_TEST_PRESETS,
  detectAndExtractPromptOutput,
  buildPromptTestExecutionPayload
} = require('../src/utils/promptTestPresets');

describe('Tools Prompt Test Lab (Strumenti -> Test Prompt IA Titoli)', () => {
  let server;
  let baseUrl;
  let authToken;

  before(async () => {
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
    const loginData = await loginRes.json();
    assert.equal(loginRes.status, 200);
    authToken = loginData.token;

    // Seed sample equity asset & fundamentals cache for offline test
    const db = getDb();
    db.prepare(`
      INSERT OR REPLACE INTO assets (ticker, name, type, currency, exchange, country, sector, industry, currentPrice, previousClose, quoteDate, dataSource)
      VALUES ('MSFT', 'Microsoft Corporation', 'EQUITY', 'USD', 'NASDAQ', 'United States', 'Technology', 'Software - Infrastructure', 420.5, 418.0, '2026-12-30', 'YAHOO')
    `).run();

    db.prepare(`
      INSERT OR REPLACE INTO analysis_fundamentals_cache (ticker, data, updatedAt)
      VALUES ('MSFT', ?, datetime('now'))
    `).run(JSON.stringify({
      trailingPE: 31.2,
      forwardPE: 27.8,
      priceToBook: 11.4,
      enterpriseToEbitda: 22.5,
      returnOnEquity: 0.35,
      returnOnInvestedCapital: 0.24,
      revenueGrowth: 0.14,
      ebitdaMargins: 0.52,
      profitMargins: 0.36,
      freeCashflow: 72e9,
      operatingCashflow: 118e9,
      marketCap: 3120e9,
      enterpriseValue: 3100e9,
      financialCurrency: 'USD'
    }));
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    closeDb();
    try { if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath); } catch {}
    try { if (fs.existsSync(`${testDbPath}-wal`)) fs.unlinkSync(`${testDbPath}-wal`); } catch {}
    try { if (fs.existsSync(`${testDbPath}-shm`)) fs.unlinkSync(`${testDbPath}-shm`); } catch {}
  });

  test('Views: /tools/prompt-test desktop & mobile routes, sidebar link, and /tools hub card', async () => {
    const unauth = await fetch(`${baseUrl}/tools/prompt-test`, { redirect: 'manual' });
    assert.equal(unauth.status, 302);

    const desktopRes = await fetch(`${baseUrl}/tools/prompt-test`, {
      headers: { Cookie: `foliotrack_token=${authToken}` }
    });
    assert.equal(desktopRes.status, 200);
    const desktopHtml = await desktopRes.text();
    assert.ok(desktopHtml.includes('Test Prompt IA Titoli'));
    assert.ok(desktopHtml.includes('/prompt_test.js'));
    assert.ok(desktopHtml.includes('href="/tools/prompt-test"'), 'Sidebar partial must link to /tools/prompt-test');

    const mobileRes = await fetch(`${baseUrl}/tools/prompt-test?view=mobile`, {
      headers: { Cookie: `foliotrack_token=${authToken}` }
    });
    assert.equal(mobileRes.status, 200);
    const mobileHtml = await mobileRes.text();
    assert.ok(mobileHtml.includes('Test Prompt IA'));
    assert.ok(mobileHtml.includes('/prompt_test.js'));

    const toolsDesktop = await (await fetch(`${baseUrl}/tools`, {
      headers: { Cookie: `foliotrack_token=${authToken}` }
    })).text();
    assert.ok(toolsDesktop.includes('/tools/prompt-test'));

    const toolsMobile = await (await fetch(`${baseUrl}/tools?view=mobile`, {
      headers: { Cookie: `foliotrack_token=${authToken}` }
    })).text();
    assert.ok(toolsMobile.includes('/tools/prompt-test'));
  });

  test('Presets & output detector: includes US/EU HTML 8-tab example and extracts fenced HTML artifacts cleanly', () => {
    const htmlPreset = PROMPT_TEST_PRESETS.find(p => p.id === 'us-eu-fundamental-html');
    assert.ok(htmlPreset, 'Must expose US & European Stock Fundamental Analyser preset');
    assert.ok(US_EU_FUNDAMENTAL_HTML_PROMPT.includes('CRITICAL OPERATING RULES'));
    assert.ok(US_EU_FUNDAMENTAL_HTML_PROMPT.includes('STEP 12 — RENDERING SPECIFICATION'));
    assert.ok(US_EU_FUNDAMENTAL_HTML_PROMPT.includes('id="p7"'));
    assert.ok(US_EU_FUNDAMENTAL_HTML_PROMPT.includes('function show(idx)'));

    const fenced = '```html\n<style>.wrap{max-width:860px}</style>\n<div class="wrap"><div class="tab-row"></div><div class="panel on" id="p7">OK</div></div>\n```';
    const parsedHtml = detectAndExtractPromptOutput(fenced);
    assert.equal(parsedHtml.detectedFormat, 'html');
    assert.ok(parsedHtml.cleanHtml.startsWith('<style>'));
    assert.ok(!parsedHtml.cleanHtml.includes('```'));

    const parsedMd = detectAndExtractPromptOutput('### Analisi\n- Margine EBITDA solido');
    assert.equal(parsedMd.detectedFormat, 'markdown');
    assert.equal(parsedMd.cleanHtml, null);

    const payload = buildPromptTestExecutionPayload({
      prompt: 'Analyze the stock cleanly',
      ticker: 'MSFT',
      horizon: '10 Years',
      autoAnswerStep1: true,
      injectFolioContext: false
    });
    assert.ok(payload.compiledUserPrompt.includes('1. Which stock?: MSFT'));
    assert.ok(payload.compiledUserPrompt.includes('2. Investment horizon?: 10 Years'));
  });

  test('API: GET /presets, POST/DELETE /saved, and POST /compile-context', async () => {
    const presetsRes = await fetch(`${baseUrl}/api/ai/prompt-test/presets`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(presetsRes.status, 200);
    const presetsData = await presetsRes.json();
    assert.equal(presetsData.success, true);
    assert.ok(presetsData.presets.some(p => p.id === 'us-eu-fundamental-html'));

    // Save custom prompt
    const saveRes = await fetch(`${baseUrl}/api/ai/prompt-test/saved`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        name: 'My Quality Checklist',
        prompt: 'Evaluate ROIC and FCF conversion for the target ticker.',
        defaultHorizon: '10 Years'
      })
    });
    assert.equal(saveRes.status, 200);
    const saveData = await saveRes.json();
    assert.equal(saveData.success, true);
    const savedId = saveData.savedPrompt.id;
    assert.ok(saveData.savedPrompts.some(s => s.id === savedId && s.name === 'My Quality Checklist'));

    // Delete saved prompt
    const delRes = await fetch(`${baseUrl}/api/ai/prompt-test/saved/${encodeURIComponent(savedId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert.equal(delRes.status, 200);
    const delData = await delRes.json();
    assert.ok(!delData.savedPrompts.some(s => s.id === savedId));

    // Compile snapshot context offline
    const ctxRes = await fetch(`${baseUrl}/api/ai/prompt-test/compile-context`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({ ticker: 'MSFT', skipLive: true })
    });
    assert.equal(ctxRes.status, 200);
    const ctxData = await ctxRes.json();
    assert.equal(ctxData.success, true);
    assert.equal(ctxData.ticker, 'MSFT');
    assert.ok(ctxData.snapshotText.includes('VERIFIED FOLIOTRACK DATA SNAPSHOT'));
    assert.ok(ctxData.folioStylePrompt.includes('MSFT'));
  });

  test('POST /api/ai/prompt-test/run executes against mocked OpenRouter, detects HTML artifact, records PROMPT_TEST tx, and leaves ai_reports untouched', async () => {
    const db = getDb();
    const reportsBefore = db.prepare('SELECT COUNT(*) AS cnt FROM ai_reports').get().cnt;
    const realFetch = global.fetch;

    global.fetch = async (url, opts) => {
      if (String(url).startsWith('https://openrouter.ai/api/v1/chat/completions')) {
        const body = JSON.parse(opts.body);
        assert.ok(body.messages[1].content.includes('MSFT'));
        assert.ok(body.messages[1].content.includes('5 Years'));
        assert.ok(body.messages[1].content.includes('VERIFIED FOLIOTRACK DATA SNAPSHOT'));
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: 'gen-prompt-test-001',
            model: 'anthropic/claude-sonnet-4.6',
            provider: 'Anthropic',
            choices: [{
              message: {
                content: '<style>.wrap{max-width:860px}</style><div class="wrap"><div class="tab-row"><button class="tab-btn active" onclick="show(7)">View</button></div><div class="panel on" id="p7">Microsoft STRONG</div></div><script>function show(){}</script>'
              }
            }],
            usage: { prompt_tokens: 1800, completion_tokens: 950, total_tokens: 2750, cost: 0.0145 }
          })
        };
      }
      return realFetch(url, opts);
    };

    try {
      const res = await fetch(`${baseUrl}/api/ai/prompt-test/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`
        },
        body: JSON.stringify({
          ticker: 'MSFT',
          horizon: '5 Years',
          prompt: US_EU_FUNDAMENTAL_HTML_PROMPT,
          provider: 'openrouter',
          model: 'anthropic/claude-sonnet-4.6',
          apiKey: 'sk-or-test-key',
          autoAnswerStep1: true,
          injectFolioContext: true,
          skipLive: true,
          maxTokens: 12000
        })
      });

      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.success, true);
      assert.equal(data.ticker, 'MSFT');
      assert.equal(data.detectedFormat, 'html');
      assert.ok(data.cleanHtml.includes('<div class="panel on" id="p7">Microsoft STRONG</div>'));
      assert.equal(data.openrouterTransaction.operationType, 'PROMPT_TEST');

      const reportsAfter = db.prepare('SELECT COUNT(*) AS cnt FROM ai_reports').get().cnt;
      assert.equal(reportsAfter, reportsBefore, 'Prompt Test sandbox must NOT write into ai_reports');
    } finally {
      global.fetch = realFetch;
    }
  });

  test('Frontend public/prompt_test.js compiles cleanly in Node VM', () => {
    const js = fs.readFileSync(path.join(__dirname, '../public/prompt_test.js'), 'utf8');
    assert.doesNotThrow(() => new vm.Script(js));
  });
});
