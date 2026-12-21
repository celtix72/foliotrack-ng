const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadDashboardSandbox({ fetchImpl, onChartCreate } = {}) {
  const code = fs.readFileSync(path.join(__dirname, '../public/dashboard.js'), 'utf8');
  const elements = new Map();

  const makeEl = (id) => ({
    id,
    innerHTML: '',
    textContent: '',
    className: '',
    _hidden: false,
    classList: {
      add(c) { if (c === 'hidden') this._hidden = true; },
      remove(c) { if (c === 'hidden') this._hidden = false; }
    }
  });

  for (const id of [
    'chart-weekly-gains',
    'chart-weekly-gains-loading',
    'weekly-gains-empty',
    'weekly-gains-total-val',
    'weekly-gains-summary-badge',
    'weekly-gains-best-worst'
  ]) {
    elements.set(id, makeEl(id));
  }

  function ChartMock(canvas, config) {
    this.canvas = canvas;
    this.config = config;
    if (typeof onChartCreate === 'function') onChartCreate(config);
  }
  ChartMock.prototype.destroy = () => {};

  const sandbox = {
    window: { location: { pathname: '/', search: '' }, innerWidth: 1280 },
    document: {
      documentElement: { classList: { contains: () => false } },
      body: { getAttribute: () => 'dashboard' },
      addEventListener: () => {},
      getElementById: (id) => elements.get(id) || null,
      querySelector: () => null,
      querySelectorAll: () => []
    },
    localStorage: { getItem: () => null, setItem: () => {} },
    fetch: fetchImpl || (async () => ({ ok: false, json: async () => ({}) })),
    Chart: ChartMock,
    URL,
    URLSearchParams,
    Intl,
    console,
    setTimeout,
    clearTimeout
  };
  sandbox.window.window = sandbox.window;
  sandbox.window.document = sandbox.document;
  sandbox.self = sandbox.window;

  vm.runInNewContext(code, sandbox);
  return { sandbox, elements };
}

describe('Dashboard Weekly Gains Bar Chart Widget (8 Weeks Default)', () => {
  test('weeklyGains is registered in WIDGET_DEFINITIONS, DASHBOARD_DESKTOP_LAYOUT, and DASHBOARD_MOBILE_LAYOUT', () => {
    const { sandbox } = loadDashboardSandbox();
    const api = sandbox.window.FolioTrackDashboard;

    const def = api.WIDGET_DEFINITIONS.find(w => w.id === 'weeklyGains');
    assert.ok(def, 'weeklyGains must exist in WIDGET_DEFINITIONS');
    assert.equal(api.PERFORMANCE_WIDGET_IDS.has('weeklyGains'), false, 'weeklyGains belongs on main Dashboard');
    assert.ok(api.DASHBOARD_DESKTOP_LAYOUT.some(w => w.id === 'weeklyGains'), 'weeklyGains must exist in Desktop layout');
    assert.ok(api.DASHBOARD_MOBILE_LAYOUT.some(w => w.id === 'weeklyGains'), 'weeklyGains must exist in Mobile layout');
  });

  test('computeWeeklyGainsSeries uses Mon-Fri market days, ignores Sat/Sun, places newest week leftmost, and defaults to 8 weeks', () => {
    const { sandbox } = loadDashboardSandbox();
    const { computeWeeklyGainsSeries } = sandbox.window.FolioTrackDashboard;

    // Generate 11 full Mon-Sun weeks starting 2026-10-05;
    // inject artificial Sat/Sun gain spikes (+9999 / -9999) which MUST be ignored for Mon-Fri calculation.
    const baseMonday = new Date('2026-10-05T12:00:00Z');
    const expectedWeeklyDeltas = [100, 300, -150, 500, -250, 400, -100, 220, 610, -80, 175];
    const dailySeries = [];

    let cumDeposits = 10000;
    let cumGain = 0;

    for (let w = 0; w < expectedWeeklyDeltas.length; w++) {
      const weekDelta = expectedWeeklyDeltas[w];
      for (let d = 0; d < 5; d++) {
        const dt = new Date(baseMonday.getTime() + (w * 7 + d) * 86400000);
        const dateStr = dt.toISOString().split('T')[0];
        if (w === 5 && d === 2) {
          cumDeposits += 5000; // Mid-week cash deposit must NOT inflate weekly gain
        }
        if (w === 7 && d === 3) {
          cumDeposits -= 1200; // Mid-week withdrawal must NOT create fake weekly loss
        }
        if (w > 0 || d > 0) {
          const stepGain = w === 0 ? weekDelta / 4 : weekDelta / 5;
          cumGain += stepGain;
        }
        dailySeries.push({
          date: dateStr,
          totalValue: Number((cumDeposits + cumGain).toFixed(4)),
          netDeposits: cumDeposits
        });
      }

      // Add Saturday & Sunday snapshots with noisy valuation spikes that should NOT skew Mon-Fri weeks
      for (const weekendDay of [5, 6]) {
        const wkDt = new Date(baseMonday.getTime() + (w * 7 + weekendDay) * 86400000);
        dailySeries.push({
          date: wkDt.toISOString().split('T')[0],
          totalValue: Number((cumDeposits + cumGain + (weekendDay === 5 ? 9999 : -9999)).toFixed(4)),
          netDeposits: cumDeposits
        });
      }
    }

    const result8 = computeWeeklyGainsSeries(dailySeries);
    assert.equal(result8.length, 8, 'Must default to last 8 weeks');
    // Most recent week must be leftmost (index 0) -> reversed chronological order
    assert.deepEqual(
      Array.from(result8, w => Math.round(w.gainEur)),
      expectedWeeklyDeltas.slice(-8).reverse()
    );
    // Verify Mon-Fri weekEnd (Friday = weekStart + 4 days)
    assert.equal(result8[0].weekStart > result8[1].weekStart, true, 'Newest week must be at index 0 (left)');
    assert.equal(result8[0].weekEnd, '2026-12-18'); // Friday of week 10
    assert.equal(result8[0].lastDataDate, '2026-12-18');

    const result4 = computeWeeklyGainsSeries(dailySeries, 4);
    assert.equal(result4.length, 4);
    assert.deepEqual(
      Array.from(result4, w => Math.round(w.gainEur)),
      expectedWeeklyDeltas.slice(-4).reverse()
    );
  });

  test('WIDGET_RENDERERS.weeklyGains & renderWeeklyGainsChart render green/red columns with newest week leftmost', async () => {
    let capturedChartConfig = null;
    const mockSeries = [
      { date: '2026-11-30', totalValue: 10000, netDeposits: 10000 }, // Mon
      { date: '2026-12-04', totalValue: 10450, netDeposits: 10000 }, // Fri Week 1: +450 (green)
      { date: '2026-12-06', totalValue: 19999, netDeposits: 10000 }, // Sun (ignored)
      { date: '2026-12-11', totalValue: 10250, netDeposits: 10000 }, // Fri Week 2: -200 (red)
      { date: '2026-12-18', totalValue: 10600, netDeposits: 10000 }  // Fri Week 3: +350 (green)
    ];

    const { sandbox, elements } = loadDashboardSandbox({
      fetchImpl: async (url) => {
        assert.ok(url.includes('/api/history/performance?'));
        return {
          ok: true,
          json: async () => ({ success: true, series: mockSeries })
        };
      },
      onChartCreate: (cfg) => { capturedChartConfig = cfg; }
    });

    const api = sandbox.window.FolioTrackDashboard;
    const html = api.WIDGET_RENDERERS.weeklyGains({ isAggregate: true });
    assert.ok(html.includes('id="chart-weekly-gains"'));
    assert.ok(html.includes('data-weekly-weeks="8"'));
    assert.ok(html.includes('Ultime 8 settimane'));

    await api.renderWeeklyGainsChart('all', 8);
    assert.ok(capturedChartConfig, 'Chart.js bar chart must be created');
    assert.equal(capturedChartConfig.type, 'bar');
    // Order: newest week (Week 3: +350) leftmost, then Week 2 (-200), then Week 1 (+450)
    assert.deepEqual(Array.from(capturedChartConfig.data.datasets[0].data), [350, -200, 450]);
    assert.deepEqual(Array.from(capturedChartConfig.data.datasets[0].backgroundColor), [
      'rgba(16, 185, 129, 0.85)',
      'rgba(239, 68, 68, 0.85)',
      'rgba(16, 185, 129, 0.85)'
    ]);
    assert.equal(elements.get('weekly-gains-summary-badge').textContent, '2/3 sett. +');
    assert.ok(elements.get('weekly-gains-total-val').textContent.includes('+'));
  });
});
