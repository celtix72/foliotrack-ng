/**
 * Shared Cumulative Performance & Drawdown chart controller
 * Powers both Desktop (#performanceChart) and Mobile (#mPerformanceChart) cards
 * on the Performance page, integrating Cash Flow markers and drag-to-select date range.
 */
(function () {
  'use strict';

  const RANGE_BTN_ACTIVE_CLASS = 'px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold';
  const RANGE_BTN_IDLE_CLASS = 'px-2.5 py-1 rounded-lg text-gray-500 hover:text-gray-900 dark:hover:text-white';

  const fmtEur = (v) => '€ ' + Math.round(Number(v) || 0).toLocaleString('it-IT', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  });

  function initCumulativeDrawdownChart() {
    const desktopCanvas = document.getElementById('performanceChart');
    const mobileCanvas = document.getElementById('mPerformanceChart');
    const isMobile = !desktopCanvas && Boolean(mobileCanvas);
    const canvas = desktopCanvas || mobileCanvas;
    if (!canvas) return;

    const ddBadge = document.getElementById(isMobile ? 'mMaxDdBadge' : 'maxDdBadge');
    const rangeSelector = document.getElementById('perfRangeSelector');
    const resetBtn = document.getElementById(isMobile ? 'mResetPerfRangeBtn' : 'resetPerfRangeBtn');
    const customLbl = document.getElementById(isMobile ? 'mPerfCustomRangeLbl' : 'perfCustomRangeLbl');

    let chartInstance = null;
    let currentRange = '1Y';
    let customRange = null;
    let requestSeq = 0;

    function getPortfolioSelect() {
      return document.getElementById('dashboardPortfolioSelect')
        || document.getElementById('mDashboardPortfolioSelect')
        || document.getElementById('portfolioSelect')
        || document.getElementById('mPortfolioSelect');
    }

    function getSelectedPortfolioId() {
      const sel = getPortfolioSelect();
      if (sel && sel.options && sel.options.length > 1 && sel.value) {
        return sel.value;
      }
      try {
        return localStorage.getItem('foliotrack_selected_portfolio') || 'all';
      } catch (_) {
        return 'all';
      }
    }

    function syncRangeButtons() {
      if (resetBtn && customLbl) {
        if (customRange && customRange.startDate && customRange.endDate) {
          customLbl.textContent = `${customRange.startDate} → ${customRange.endDate}`;
          resetBtn.classList.remove('hidden');
          if (rangeSelector) {
            rangeSelector.querySelectorAll('button[data-range]').forEach(b => {
              b.className = RANGE_BTN_IDLE_CLASS;
            });
          }
          return;
        }
        resetBtn.classList.add('hidden');
      }

      if (rangeSelector) {
        rangeSelector.querySelectorAll('button[data-range]').forEach(b => {
          b.className = b.getAttribute('data-range') === currentRange
            ? RANGE_BTN_ACTIVE_CLASS
            : RANGE_BTN_IDLE_CLASS;
        });
      }
    }

    function resetCustomRange() {
      if (!customRange) return;
      customRange = null;
      syncRangeButtons();
      loadData();
    }

    function renderChart(series, cashFlows = [], selectedPId = 'all') {
      if (typeof Chart === 'undefined') return;

      const labels = series.map(s => (s.date ? s.date.slice(5) : ''));
      const values = series.map(s => s.totalValue);
      const drawdowns = series.map(s => -s.drawdownPercent);

      const flowOverlay = window.FolioTrackCashFlows
        ? window.FolioTrackCashFlows.buildOverlay(series, cashFlows, { isMobile, yAxisID: 'y' })
        : { hasMarkers: false, dataset: null, plugin: null, formatTooltipLines: () => null };

      if (chartInstance) chartInstance.destroy();

      const isDark = document.documentElement.classList.contains('dark');
      const datasets = isMobile
        ? [{
            label: 'Valore NAV (€)',
            data: values,
            borderColor: '#10b981',
            borderWidth: 2,
            pointRadius: 0,
            pointHoverRadius: 4,
            fill: true,
            backgroundColor: 'rgba(16, 185, 129, 0.08)',
            order: 2
          }]
        : [
            {
              label: 'NAV Portafoglio (€)',
              data: values,
              borderColor: '#10b981',
              borderWidth: 2,
              pointRadius: 0,
              pointHoverRadius: 4,
              yAxisID: 'y',
              order: 2
            },
            {
              label: 'Drawdown (%)',
              data: drawdowns,
              borderColor: '#f43f5e',
              borderWidth: 1.5,
              backgroundColor: 'rgba(244, 63, 94, 0.1)',
              fill: true,
              pointRadius: 0,
              yAxisID: 'y1',
              order: 3
            }
          ];

      if (flowOverlay.hasMarkers && flowOverlay.dataset) {
        datasets.push(flowOverlay.dataset);
      }

      const brushPlugin = window.FolioTrackChartBrush
        ? window.FolioTrackChartBrush.attach(canvas, {
            getChart: () => chartInstance,
            getSeries: () => series,
            onSelectRange: (startDate, endDate) => {
              customRange = { startDate, endDate };
              loadData();
            },
            onResetRange: () => {
              resetCustomRange();
            }
          })
        : null;

      const chartPlugins = [];
      if (flowOverlay.hasMarkers && flowOverlay.plugin) chartPlugins.push(flowOverlay.plugin);
      if (brushPlugin) chartPlugins.push(brushPlugin);

      const scales = isMobile
        ? {
            x: {
              grid: { display: false },
              ticks: { maxTicksLimit: 5, font: { family: 'JetBrains Mono', size: 9 }, color: isDark ? '#9ca3af' : '#6b7280' }
            },
            y: {
              grid: { color: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)' },
              ticks: { font: { family: 'JetBrains Mono', size: 9 }, color: isDark ? '#9ca3af' : '#6b7280' }
            }
          }
        : {
            x: {
              grid: { display: false },
              ticks: { maxTicksLimit: 8, font: { family: 'JetBrains Mono', size: 10 }, color: isDark ? '#9ca3af' : '#6b7280' }
            },
            y: {
              type: 'linear',
              position: 'left',
              grid: { color: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)' },
              ticks: {
                font: { family: 'JetBrains Mono', size: 10 },
                color: isDark ? '#9ca3af' : '#6b7280',
                callback: (v) => '€ ' + (v >= 1000 ? (v / 1000).toFixed(0) + 'k' : v)
              }
            },
            y1: {
              type: 'linear',
              position: 'right',
              grid: { display: false },
              ticks: {
                font: { family: 'JetBrains Mono', size: 10 },
                color: '#f43f5e',
                callback: (v) => v.toFixed(0) + '%'
              }
            }
          };

      chartInstance = new Chart(canvas, {
        type: 'line',
        plugins: chartPlugins,
        data: { labels, datasets },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: {
            intersect: false,
            mode: 'index'
          },
          plugins: {
            legend: { display: false },
            tooltip: {
              filter: (item) => item.raw !== null && item.raw !== undefined,
              backgroundColor: isDark ? 'rgba(20, 20, 22, 0.95)' : 'rgba(255, 255, 255, 0.95)',
              titleColor: isDark ? '#ffffff' : '#111827',
              bodyColor: isDark ? '#d1d5db' : '#374151',
              borderColor: isDark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.1)',
              borderWidth: 1,
              padding: isMobile ? 8 : 10,
              boxPadding: isMobile ? 3 : 4,
              usePointStyle: true,
              callbacks: {
                title: (items) => {
                  const idx = items[0]?.dataIndex;
                  return series[idx] ? `Data: ${series[idx].date}` : '';
                },
                label: (ctx) => {
                  const idx = ctx.dataIndex;
                  if (ctx.dataset._isCashFlowOverlay) {
                    return flowOverlay.formatTooltipLines(idx, !selectedPId || selectedPId === 'all');
                  }
                  if (!isMobile && ctx.dataset.yAxisID === 'y1') {
                    return ` Drawdown: ${Number(ctx.parsed.y || 0).toFixed(2)}%`;
                  }
                  return `${isMobile ? ' Valore: ' : ' Valore NAV: '}${fmtEur(ctx.parsed.y || 0)}`;
                }
              }
            }
          },
          scales
        }
      });
    }

    async function loadData() {
      const seq = ++requestSeq;
      const pId = getSelectedPortfolioId();
      let url = `/api/history/performance?range=${currentRange}`;
      if (pId && pId !== 'all') url += `&portfolioId=${encodeURIComponent(pId)}`;
      if (customRange && customRange.startDate && customRange.endDate) {
        url += `&startDate=${encodeURIComponent(customRange.startDate)}&endDate=${encodeURIComponent(customRange.endDate)}`;
      }

      syncRangeButtons();

      try {
        const res = await fetch(url);
        const data = await res.json();
        if (seq !== requestSeq) return;
        if (!data.success || !data.series) return;

        if (ddBadge) {
          const decimals = isMobile ? 1 : 2;
          ddBadge.textContent = `-${(data.maxDrawdown || 0).toFixed(decimals)}%`;
        }
        renderChart(data.series, data.cashFlows || [], pId);
      } catch (err) {
        console.error('[CumulativeDrawdownChart]', err);
      }
    }

    if (rangeSelector) {
      rangeSelector.addEventListener('click', (e) => {
        const clickedReset = e.target.closest('#resetPerfRangeBtn');
        if (clickedReset) {
          customRange = null;
          syncRangeButtons();
          loadData();
          return;
        }
        const btn = e.target.closest('button[data-range]');
        if (!btn) return;
        customRange = null;
        currentRange = btn.getAttribute('data-range') || '1Y';
        syncRangeButtons();
        loadData();
      });
    } else if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        resetCustomRange();
      });
    }

    ['dashboardPortfolioSelect', 'mDashboardPortfolioSelect', 'portfolioSelect', 'mPortfolioSelect'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener('change', () => {
          loadData();
        });
      }
    });

    window.addEventListener('foliotrack:performance-recalculated', () => {
      loadData();
    });

    window.FolioTrackCumulativeDrawdown = {
      refresh: loadData,
      resetCustomRange
    };

    loadData();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initCumulativeDrawdownChart);
  } else {
    initCumulativeDrawdownChart();
  }
})();
