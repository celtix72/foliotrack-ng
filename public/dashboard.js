/**
 * FolioTrack 12-Column Modular Dashboard Engine
 * Powered by GridStack.js and Chart.js
 * Featuring the 14 official Wealthfolio-inspired widgets, live Rebalancing, layout persistence,
 * and comprehensive Multi-Portfolio filtering & aggregation.
 */

(function () {
  let grid = null;
  let isCustomizing = false;
  let activeCharts = {};
  let rawPortfolioData = null;
  let selectedPortfolioId = 'all';
  let cachedPortfolioNews = null;
  let isNewsLoading = false;
  let cachedAlerts = null;
  let isAlertsLoading = false;

  // HTML escaping helper (shared across widget renderers and alert banners)
  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  // 24 Official FolioTrack & Wealthfolio Widgets default grid definition
  const WIDGET_DEFINITIONS = [
    { id: 'alerts', name: 'Avvisi & Eventi (Trimestrali / Dividendi)', category: 'Avvisi', w: 12, h: 2, minW: 3, minH: 1 },
    { id: 'value', name: 'Patrimonio (NAV)', category: 'KPI', w: 4, h: 2, minW: 3, minH: 2 },
    { id: 'dayChange', name: 'Variazione Giornaliera (Oggi)', category: 'Performance', w: 3, h: 2, minW: 2, minH: 2 },
    { id: 'cash', name: 'Liquidità', category: 'KPI', w: 2, h: 2, minW: 2, minH: 2 },
    { id: 'invested', name: 'Versato', category: 'KPI', w: 2, h: 2, minW: 2, minH: 2 },
    { id: 'bookCost', name: 'Carico (PMC)', category: 'KPI', w: 2, h: 2, minW: 2, minH: 2 },
    { id: 'pnl', name: 'P&L Totale', category: 'KPI', w: 2, h: 2, minW: 2, minH: 2 },
    { id: 'twrr', name: 'Rendimento TWRR (Time-Weighted)', category: 'Performance', w: 3, h: 2, minW: 2, minH: 2 },
    { id: 'mwrr', name: 'Rendimento MWRR / XIRR', category: 'Performance', w: 3, h: 2, minW: 2, minH: 2 },
    { id: 'drawdown', name: 'Drawdown & Picco ATH', category: 'Rischio', w: 3, h: 2, minW: 2, minH: 2 },
    { id: 'riskMetrics', name: 'Rischio & Efficienza (Sharpe, Volatilità)', category: 'Rischio', w: 3, h: 2, minW: 2, minH: 2 },
    { id: 'performanceChart', name: 'Andamento Patrimonio & Performance', category: 'Grafici', w: 12, h: 5, minW: 6, minH: 4 },
    { id: 'weeklyGains', name: 'Gain Settimanali (Colonne)', category: 'Grafici', w: 6, h: 4, minW: 4, minH: 3 },
    { id: 'performanceMatrix', name: 'Matrice Rendimenti Multi-Periodo', category: 'Performance', w: 6, h: 4, minW: 4, minH: 3 },
    { id: 'accounts', name: 'Conti & Ripartizione', category: 'Allocazione', w: 3, h: 4, minW: 3, minH: 3 },
    { id: 'classes', name: 'Asset Class', category: 'Allocazione', w: 3, h: 4, minW: 3, minH: 3 },
    { id: 'regions', name: 'Aree Geografiche', category: 'Allocazione', w: 3, h: 4, minW: 3, minH: 3 },
    { id: 'sectors', name: 'Settori GICS', category: 'Allocazione', w: 3, h: 4, minW: 3, minH: 3 },
    { id: 'composition', name: 'Titoli & Sparkline', category: 'Dettaglio', w: 9, h: 8, minW: 6, minH: 6 },
    { id: 'holdingsCompact', name: 'Titoli Compatti (Var. Day)', category: 'Dettaglio', w: 12, h: 6, minW: 4, minH: 3 },
    { id: 'categoryQuotes', name: 'Quotazioni per Categoria', category: 'Dettaglio', w: 12, h: 8, minW: 6, minH: 5 },
    { id: 'categoryGains', name: 'Gain Categorie (Aperte / Chiuse)', category: 'Dettaglio', w: 12, h: 8, minW: 6, minH: 5 },
    { id: 'targets', name: 'Target & Rebalance', category: 'Strategia', w: 3, h: 8, minW: 3, minH: 6 },
    { id: 'breakdown', name: 'Holdings Dettagliate', category: 'Dettaglio', w: 12, h: 5, minW: 8, minH: 4 },
    { id: 'moversDay', name: 'Movers Giornalieri (1D)', category: 'Performance', w: 6, h: 6, minW: 4, minH: 4 },
    { id: 'moversAllTime', name: 'Movers All-Time', category: 'Performance', w: 6, h: 6, minW: 4, minH: 4 },
    { id: 'concentration', name: 'Concentrazione Portfolio', category: 'Rischio', w: 6, h: 6, minW: 4, minH: 4 },
    { id: 'news', name: 'Ultime Notizie Portafoglio', category: 'News', w: 6, h: 6, minW: 4, minH: 4 }
  ];

  // Dedicated 1 or 2-column layout definition for mobile devices
  const MOBILE_DEFAULT_LAYOUT = [
    // Alerts & Events banner (auto-collapsing)
    { id: 'alerts', name: 'Avvisi & Eventi (Trimestrali / Dividendi)', category: 'Avvisi', w: 2, h: 2, minW: 2, minH: 1, x: 0, y: 0 },

    // Hero KPI Banner (full width on smartphone)
    { id: 'value', name: 'Patrimonio (NAV)', category: 'KPI', w: 2, h: 2, minW: 2, x: 0, y: 2 },

    // Core KPIs paired side-by-side (1 column each = 50% width)
    { id: 'dayChange', name: 'Variazione Giornaliera (Oggi)', category: 'Performance', w: 1, h: 2, x: 0, y: 2 },
    { id: 'pnl', name: 'P&L Totale', category: 'KPI', w: 1, h: 2, x: 1, y: 2 },

    { id: 'cash', name: 'Liquidità', category: 'KPI', w: 1, h: 2, x: 0, y: 4 },
    { id: 'invested', name: 'Versato', category: 'KPI', w: 1, h: 2, x: 1, y: 4 },

    { id: 'twrr', name: 'Rendimento TWRR (Time-Weighted)', category: 'Performance', w: 1, h: 2, x: 0, y: 6 },
    { id: 'mwrr', name: 'Rendimento MWRR / XIRR', category: 'Performance', w: 1, h: 2, x: 1, y: 6 },

    { id: 'drawdown', name: 'Drawdown & Picco ATH', category: 'Rischio', w: 1, h: 2, x: 0, y: 8 },
    { id: 'bookCost', name: 'Carico (PMC)', category: 'KPI', w: 1, h: 2, x: 1, y: 8 },

    // Risk Metrics (full width)
    { id: 'riskMetrics', name: 'Rischio & Efficienza (Sharpe, Volatilità)', category: 'Rischio', w: 2, h: 2, x: 0, y: 10 },

    // Interactive Net Worth & Performance Chart (full width)
    { id: 'performanceChart', name: 'Andamento Patrimonio & Performance', category: 'Grafici', w: 2, h: 6, minW: 2, minH: 5, x: 0, y: 12 },

    // Weekly Gains Bar Chart (full width on mobile, 8 weeks default)
    { id: 'weeklyGains', name: 'Gain Settimanali (Colonne)', category: 'Grafici', w: 2, h: 5, minW: 2, minH: 4, x: 0, y: 18 },

    // Quotazioni per Categoria (Accordion live view - Photo 1 & 2)
    { id: 'categoryQuotes', name: 'Quotazioni per Categoria', category: 'Dettaglio', w: 2, h: 8, x: 0, y: 18 },

    // Gain Categorie (Aperte / Chiuse)
    { id: 'categoryGains', name: 'Gain Categorie (Aperte / Chiuse)', category: 'Dettaglio', w: 2, h: 8, x: 0, y: 26 },

    // Titoli Compatti in Singola Riga (Variazioni Giornaliere)
    { id: 'holdingsCompact', name: 'Titoli Compatti (Var. Day)', category: 'Dettaglio', w: 2, h: 6, x: 0, y: 34 },

    // Portfolio Composition with Sparklines (full width)
    { id: 'composition', name: 'Titoli & Sparkline', category: 'Dettaglio', w: 2, h: 7, x: 0, y: 40 },

    // Daily Movers and All-Time Movers (full width)
    { id: 'moversDay', name: 'Movers Giornalieri (1D)', category: 'Performance', w: 2, h: 5, x: 0, y: 47 },
    { id: 'moversAllTime', name: 'Movers All-Time', category: 'Performance', w: 2, h: 5, x: 0, y: 52 },

    // Multi-Period Return Matrix (full width)
    { id: 'performanceMatrix', name: 'Matrice Rendimenti Multi-Periodo', category: 'Performance', w: 2, h: 4, x: 0, y: 57 },

    // Ultime Notizie Portafoglio (full width)
    { id: 'news', name: 'Ultime Notizie Portafoglio', category: 'News', w: 2, h: 6, x: 0, y: 61 },

    // Allocation Donut Charts (full width)
    { id: 'classes', name: 'Asset Class', category: 'Allocazione', w: 2, h: 5, x: 0, y: 67 },
    { id: 'sectors', name: 'Settori GICS', category: 'Allocazione', w: 2, h: 5, x: 0, y: 72 },
    { id: 'regions', name: 'Aree Geografiche', category: 'Allocazione', w: 2, h: 5, x: 0, y: 77 },
    { id: 'accounts', name: 'Conti & Ripartizione', category: 'Allocazione', w: 2, h: 5, x: 0, y: 82 },

    // Strategy & Targets (full width)
    { id: 'targets', name: 'Target & Rebalance', category: 'Strategia', w: 2, h: 6, x: 0, y: 87 },

    // Portfolio Concentration (full width)
    { id: 'concentration', name: 'Concentrazione Portfolio', category: 'Rischio', w: 2, h: 5, x: 0, y: 93 },

    // Holdings Breakdown Table (full width)
    { id: 'breakdown', name: 'Holdings Dettagliate', category: 'Dettaglio', w: 2, h: 6, x: 0, y: 98 }
  ];

  const PERFORMANCE_WIDGET_IDS = new Set([
    'performanceChart',
    'twrr',
    'mwrr',
    'drawdown',
    'riskMetrics',
    'performanceMatrix',
    'moversAllTime',
    'categoryGains'
  ]);

  function isPerformancePage() {
    if (typeof window === 'undefined') return false;
    const p = (window.location && window.location.pathname) || '';
    if (p.startsWith('/performance')) return true;
    if (typeof document !== 'undefined' && document.body) {
      if (document.body.getAttribute('data-page') === 'performance') return true;
    }
    return false;
  }

  const PERFORMANCE_DESKTOP_LAYOUT = [
    { id: 'twrr', name: 'Rendimento TWRR (Time-Weighted)', category: 'Performance', w: 3, h: 2, minW: 2, minH: 2, x: 0, y: 0 },
    { id: 'mwrr', name: 'Rendimento MWRR / XIRR', category: 'Performance', w: 3, h: 2, minW: 2, minH: 2, x: 3, y: 0 },
    { id: 'drawdown', name: 'Drawdown & Picco ATH', category: 'Rischio', w: 3, h: 2, minW: 2, minH: 2, x: 6, y: 0 },
    { id: 'riskMetrics', name: 'Rischio & Efficienza (Sharpe, Volatilità)', category: 'Rischio', w: 3, h: 2, minW: 2, minH: 2, x: 9, y: 0 },
    { id: 'performanceChart', name: 'Andamento Patrimonio & Performance', category: 'Grafici', w: 12, h: 5, minW: 6, minH: 4, x: 0, y: 2 },
    { id: 'performanceMatrix', name: 'Matrice Rendimenti Multi-Periodo', category: 'Performance', w: 6, h: 6, minW: 4, minH: 4, x: 0, y: 7 },
    { id: 'moversAllTime', name: 'Movers All-Time', category: 'Performance', w: 6, h: 6, minW: 4, minH: 4, x: 6, y: 7 },
    { id: 'categoryGains', name: 'Gain Categorie (Aperte / Chiuse)', category: 'Dettaglio', w: 12, h: 8, minW: 6, minH: 5, x: 0, y: 13 }
  ];

  const PERFORMANCE_MOBILE_LAYOUT = [
    { id: 'twrr', name: 'Rendimento TWRR (Time-Weighted)', category: 'Performance', w: 1, h: 2, x: 0, y: 0 },
    { id: 'mwrr', name: 'Rendimento MWRR / XIRR', category: 'Performance', w: 1, h: 2, x: 1, y: 0 },
    { id: 'drawdown', name: 'Drawdown & Picco ATH', category: 'Rischio', w: 1, h: 2, x: 0, y: 2 },
    { id: 'riskMetrics', name: 'Rischio & Efficienza (Sharpe, Volatilità)', category: 'Rischio', w: 1, h: 2, x: 1, y: 2 },
    { id: 'performanceChart', name: 'Andamento Patrimonio & Performance', category: 'Grafici', w: 2, h: 6, minW: 2, minH: 5, x: 0, y: 4 },
    { id: 'performanceMatrix', name: 'Matrice Rendimenti Multi-Periodo', category: 'Performance', w: 2, h: 5, x: 0, y: 10 },
    { id: 'moversAllTime', name: 'Movers All-Time', category: 'Performance', w: 2, h: 5, x: 0, y: 15 },
    { id: 'categoryGains', name: 'Gain Categorie (Aperte / Chiuse)', category: 'Dettaglio', w: 2, h: 8, x: 0, y: 20 }
  ];

  const DASHBOARD_DESKTOP_LAYOUT = [
    { id: 'alerts', name: 'Avvisi & Eventi (Trimestrali / Dividendi)', category: 'Avvisi', w: 12, h: 2, minW: 3, minH: 1, x: 0, y: 0 },
    { id: 'value', name: 'Patrimonio (NAV)', category: 'KPI', w: 4, h: 2, minW: 3, minH: 2, x: 0, y: 2 },
    { id: 'dayChange', name: 'Variazione Giornaliera (Oggi)', category: 'Performance', w: 3, h: 2, minW: 2, minH: 2, x: 4, y: 2 },
    { id: 'cash', name: 'Liquidità', category: 'KPI', w: 2, h: 2, minW: 2, minH: 2, x: 7, y: 2 },
    { id: 'pnl', name: 'P&L Totale', category: 'KPI', w: 3, h: 2, minW: 2, minH: 2, x: 9, y: 2 },
    { id: 'invested', name: 'Versato', category: 'KPI', w: 6, h: 2, minW: 2, minH: 2, x: 0, y: 4 },
    { id: 'bookCost', name: 'Carico (PMC)', category: 'KPI', w: 6, h: 2, minW: 2, minH: 2, x: 6, y: 4 },
    { id: 'categoryQuotes', name: 'Quotazioni per Categoria', category: 'Dettaglio', w: 12, h: 8, minW: 6, minH: 5, x: 0, y: 4 },
    { id: 'holdingsCompact', name: 'Titoli Compatti (Var. Day)', category: 'Dettaglio', w: 12, h: 6, minW: 4, minH: 3, x: 0, y: 12 },
    { id: 'composition', name: 'Titoli & Sparkline', category: 'Dettaglio', w: 9, h: 8, minW: 6, minH: 6, x: 0, y: 18 },
    { id: 'targets', name: 'Target & Rebalance', category: 'Strategia', w: 3, h: 8, minW: 3, minH: 6, x: 9, y: 18 },
    { id: 'moversDay', name: 'Movers Giornalieri (1D)', category: 'Performance', w: 6, h: 6, minW: 4, minH: 4, x: 0, y: 26 },
    { id: 'concentration', name: 'Concentrazione Portfolio', category: 'Rischio', w: 6, h: 6, minW: 4, minH: 4, x: 6, y: 26 },
    { id: 'classes', name: 'Asset Class', category: 'Allocazione', w: 3, h: 4, minW: 3, minH: 3, x: 0, y: 32 },
    { id: 'sectors', name: 'Settori GICS', category: 'Allocazione', w: 3, h: 4, minW: 3, minH: 3, x: 3, y: 32 },
    { id: 'regions', name: 'Aree Geografiche', category: 'Allocazione', w: 3, h: 4, minW: 3, minH: 3, x: 6, y: 32 },
    { id: 'accounts', name: 'Conti & Ripartizione', category: 'Allocazione', w: 3, h: 4, minW: 3, minH: 3, x: 9, y: 32 },
    { id: 'weeklyGains', name: 'Gain Settimanali (Colonne)', category: 'Grafici', w: 12, h: 4, minW: 4, minH: 3, x: 0, y: 36 },
    { id: 'breakdown', name: 'Holdings Dettagliate', category: 'Dettaglio', w: 12, h: 5, minW: 8, minH: 4, x: 0, y: 40 },
    { id: 'news', name: 'Ultime Notizie Portafoglio', category: 'News', w: 12, h: 6, minW: 4, minH: 4, x: 0, y: 45 }
  ];

  const DASHBOARD_MOBILE_LAYOUT = (() => {
    const list = MOBILE_DEFAULT_LAYOUT.filter(item => !PERFORMANCE_WIDGET_IDS.has(item.id));
    let curY = 0;
    let col = 0;
    return list.map(item => {
      const w = item.w || 1;
      let x = 0;
      let y = curY;
      if (w === 2) {
        if (col === 1) { curY += 2; }
        x = 0;
        y = curY;
        curY += (item.h || 2);
        col = 0;
      } else {
        if (col === 0) {
          x = 0;
          y = curY;
          col = 1;
        } else {
          x = 1;
          y = curY;
          curY += (item.h || 2);
          col = 0;
        }
      }
      return { ...item, x, y };
    });
  })();

  function isMobileDashboard() {
    return document.querySelector('.grid-stack-2') !== null || document.getElementById('mDashboardPortfolioSelect') !== null;
  }

  function getLayoutSettingKey() {
    if (isPerformancePage()) {
      return isMobileDashboard() ? 'insightsPerformanceLayoutMobile' : 'insightsPerformanceLayout';
    }
    return isMobileDashboard() ? 'insightsOverviewLayoutMobile' : 'insightsOverviewLayout';
  }

  function getLayoutStorageKey() {
    if (isPerformancePage()) {
      return isMobileDashboard() ? 'foliotrack_perf_layout_mobile' : 'foliotrack_perf_layout';
    }
    return isMobileDashboard() ? 'foliotrack_dashboard_layout_mobile' : 'foliotrack_dashboard_layout';
  }

  function getHiddenWidgetsStorageKey() {
    return isPerformancePage() ? 'foliotrack_perf_hidden_widgets' : 'foliotrack_hidden_widgets';
  }

  function getHiddenWidgetsSettingKey() {
    return isPerformancePage() ? 'hiddenWidgetsPerf' : 'hiddenWidgets';
  }

  function getActiveWidgetDefinitions() {
    if (isPerformancePage()) {
      return WIDGET_DEFINITIONS.filter(w => PERFORMANCE_WIDGET_IDS.has(w.id));
    }
    return WIDGET_DEFINITIONS.filter(w => !PERFORMANCE_WIDGET_IDS.has(w.id));
  }

  function getActiveDefaultLayout() {
    const isMobile = isMobileDashboard();
    if (isPerformancePage()) {
      return isMobile ? PERFORMANCE_MOBILE_LAYOUT : PERFORMANCE_DESKTOP_LAYOUT;
    }
    return isMobile ? DASHBOARD_MOBILE_LAYOUT : DASHBOARD_DESKTOP_LAYOUT;
  }

  const PASTEL_COLORS = [
    '#4f6b92', '#b89a4c', '#8e7cb3', '#7b96c9', '#b74583',
    '#2f4f73', '#d2b98a', '#9c998e', '#cfccc6', '#357941', '#b3261e'
  ];

  let activeSparklinePeriod = '3M';
  let activeCompositionSort = localStorage.getItem('foliotrack_comp_sort') || 'day_desc';
  let activeHistoryRange = localStorage.getItem('foliotrack_perf_range') || '1Y';
  let activeWeeklyGainsWeeks = parseInt(localStorage.getItem('foliotrack_weekly_gains_weeks'), 10) || 8;
  let customHistoryRange = null; // { startDate, endDate } when mouse-selected directly on chart
  let activeHistoryMetric = localStorage.getItem('foliotrack_perf_metric') || 'NAV';
  let activePerfBenchmark = localStorage.getItem('foliotrack_perf_benchmark') || '';
  let activePerfScope = localStorage.getItem('foliotrack_perf_scope') || 'equity_only';
  let activeTwrrPeriod = localStorage.getItem('foliotrack_twrr_period') || '1Y';
  let currentPerformanceMetrics = null;
  let widgetSearchQuery = '';

  function getInitialHiddenWidgets() {
    const storageKey = getHiddenWidgetsStorageKey();
    let set = new Set();
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(storageKey) : null;
      if (raw) set = new Set(JSON.parse(raw));
    } catch {}
    if (set.has('movers')) {
      set.delete('movers');
      set.add('moversDay');
    }
    return set;
  }
  let hiddenWidgets = getInitialHiddenWidgets();
  let currentSavedLayout = null;
  let autoSaveTimer = null;

  function formatEur(val) {
    const num = Number(val) || 0;
    const kVal = formatKValue(num, false);
    if (kVal !== null) return kVal;
    const sign = num < 0 ? '-' : '';
    return `${sign}€ ${Math.abs(Math.round(num)).toLocaleString('it-IT')}`;
  }

  function formatEurSigned(val) {
    const num = Number(val) || 0;
    const kVal = formatKValue(num, true);
    if (kVal !== null) return kVal;
    const sign = num > 0 ? '+' : (num < 0 ? '-' : '');
    return `${sign}€ ${Math.abs(Math.round(num)).toLocaleString('it-IT')}`;
  }

  function formatEurSignedDec(val, decimals = 0) {
    const num = Number(val) || 0;
    const kVal = formatKValue(num, true);
    if (kVal !== null) return kVal;
    const d = Math.max(0, Number(decimals) || 0);
    const sign = num > 0 ? '+' : (num < 0 ? '-' : '');
    const absVal = d === 0 ? Math.abs(Math.round(num)) : Math.abs(num);
    return `${sign}€ ${absVal.toLocaleString('it-IT', { minimumFractionDigits: d, maximumFractionDigits: d })}`;
  }

  function formatKValue(num, withSign = false) {
    const abs = Math.abs(num);
    if (abs >= 1000) {
      const sign = num > 0 ? (withSign ? '+' : '') : (num < 0 ? '-' : '');
      return `${sign}${(abs / 1000).toFixed(1).replace('.', ',')}k`;
    }
    return null;
  }

  function formatPriceEur(val, curr = '€') {
    const num = Number(val) || 0;
    const hasSubCents = (num !== 0) && (Math.abs(num * 100 - Math.round(num * 100)) > 0.001);
    return (curr === '€' ? '€ ' : '') + num.toLocaleString('it-IT', {
      minimumFractionDigits: 2,
      maximumFractionDigits: hasSubCents ? 4 : 2
    }) + (curr !== '€' ? ' ' + curr : '');
  }

  function formatPct(val) {
    const num = Number(val) || 0;
    const sign = num >= 0 ? '+' : '';
    return `${sign}${num.toFixed(2).replace('.', ',')}%`;
  }

  function renderTooltip(text, title = '') {
    const esc = (s) => (typeof escapeHtml === 'function'
      ? escapeHtml(s)
      : String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;'));
    const cleanText = esc(text || '');
    const cleanTitle = esc(title || '');
    const titleHtml = cleanTitle ? `<strong class="block font-semibold text-emerald-400 dark:text-emerald-300 mb-0.5 text-[11px] leading-tight">${cleanTitle}</strong>` : '';
    const ariaLabel = cleanTitle ? `${cleanTitle}: ${cleanText}` : (cleanText || 'Info');
    return `<span class="ft-tooltip-wrapper inline-flex items-center ml-1 align-middle"><span class="ft-tooltip-btn inline-flex items-center justify-center w-3.5 h-3.5 rounded-full text-[9px] font-bold font-mono text-gray-400 hover:text-emerald-500 bg-gray-100 hover:bg-emerald-50 dark:bg-white/5 dark:hover:bg-emerald-950/40 border border-gray-200 dark:border-white/10 transition-colors cursor-help shrink-0" data-tooltip-title="${cleanTitle}" data-tooltip-text="${cleanText}" aria-label="${ariaLabel}" tabindex="0">i</span><span class="ft-tooltip-popup">${titleHtml}<span class="block">${cleanText}</span></span></span>`;
  }

  let activeMoversMode = (typeof localStorage !== 'undefined' ? localStorage.getItem('foliotrack_movers_mode') : null) || 'pct';
  let activeCompactSort = (typeof localStorage !== 'undefined' ? localStorage.getItem('foliotrack_compact_sort') : null) || 'day_desc';
  let activeCategoryQuotesFilter = (typeof localStorage !== 'undefined' ? localStorage.getItem('foliotrack_catquotes_filter') : null) || 'ALL';
  let activeCategoryGainsFilter = (typeof localStorage !== 'undefined' ? localStorage.getItem('foliotrack_catgains_filter') : null) || 'ALL';
  let activeCategoryGainsStatus = (typeof localStorage !== 'undefined' ? localStorage.getItem('foliotrack_catgains_status') : null) || 'ALL';
  let activePerfMatrixFilter = (typeof localStorage !== 'undefined' ? localStorage.getItem('foliotrack_perfmatrix_filter') : null) || 'ALL';
  let collapsedCategorySet = new Set();
  try {
    const rawCollapsed = typeof localStorage !== 'undefined' ? localStorage.getItem('foliotrack_collapsed_categories') : null;
    if (rawCollapsed) collapsedCategorySet = new Set(JSON.parse(rawCollapsed));
  } catch {}
  let collapsedCategoryGainsSet = new Set();
  try {
    const rawCollapsedGains = typeof localStorage !== 'undefined' ? localStorage.getItem('foliotrack_collapsed_catgains') : null;
    if (rawCollapsedGains) collapsedCategoryGainsSet = new Set(JSON.parse(rawCollapsedGains));
  } catch {}

  /**
   * Checks whether a holding was quoted/traded during the current calendar/trading day.
   * Excludes quotes originating from prior trading sessions.
   */
  function isHoldingQuotedToday(h) {
    if (!h) return false;
    if (h.hasTradesToday || (h.qtyBoughtToday !== undefined && h.qtyBoughtToday > 0)) {
      return true;
    }
    const now = new Date();
    const todayIso = now.toISOString().split('T')[0];
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    const todayLocal = `${y}-${m}-${d}`;
    let todayRome = '';
    try {
      todayRome = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(now);
    } catch {}

    const qd = h.quoteDate ? String(h.quoteDate).substring(0, 10) : '';
    if (qd && (qd === todayIso || qd === todayLocal || qd === todayRome)) {
      return true;
    }
    const rmt = h.regularMarketTime ? String(h.regularMarketTime).substring(0, 10) : '';
    if (rmt && (rmt === todayIso || rmt === todayLocal || rmt === todayRome)) {
      return true;
    }
    if (!qd && !rmt) return true;
    return false;
  }

  /**
   * Generates dynamic gradient background and styling for the Var. DAY minicard
   * scaling smoothly from green (positive) to red (negative) based on the % of variation,
   * or a neutral grey background when the market is closed.
   */
  function getDayVarCardStyle(dayPct, isClosed = false) {
    const pct = Number(dayPct) || 0;
    const isPos = pct >= 0;

    if (isClosed) {
      return {
        style: 'background-color: rgba(156, 163, 175, 0.14); border-color: rgba(156, 163, 175, 0.28);',
        titleCls: 'text-gray-400 dark:text-gray-400 font-medium',
        valCls: isPos ? 'text-emerald-600 dark:text-emerald-400 font-bold' : 'text-rose-600 dark:text-rose-400 font-bold',
        subCls: isPos ? 'text-emerald-600/80 dark:text-emerald-400/80' : 'text-rose-600/80 dark:text-rose-400/80'
      };
    }

    if (Math.abs(pct) < 0.001) {
      return {
        style: 'background-color: rgba(156, 163, 175, 0.10); border-color: rgba(156, 163, 175, 0.20);',
        titleCls: 'text-gray-400',
        valCls: 'text-gray-600 dark:text-gray-300 font-bold',
        subCls: 'text-gray-400'
      };
    }
    // Intensity factor from 0.12 to 1.0 based on % (max saturation reached around ±5%)
    const intensity = Math.min(1.0, Math.max(0.12, Math.abs(pct) / 5.0));
    if (pct > 0) {
      const a1 = (0.10 + intensity * 0.25).toFixed(3);
      const a2 = (0.16 + intensity * 0.30).toFixed(3);
      const bAlpha = (0.25 + intensity * 0.45).toFixed(3);
      return {
        style: `background: linear-gradient(135deg, rgba(16, 185, 129, ${a1}) 0%, rgba(5, 150, 105, ${a2}) 100%); border-color: rgba(16, 185, 129, ${bAlpha});`,
        titleCls: 'text-emerald-800 dark:text-emerald-300 font-bold',
        valCls: 'text-emerald-950 dark:text-emerald-100 font-extrabold',
        subCls: 'text-emerald-800/90 dark:text-emerald-200/90 font-semibold'
      };
    } else {
      const a1 = (0.10 + intensity * 0.25).toFixed(3);
      const a2 = (0.16 + intensity * 0.30).toFixed(3);
      const bAlpha = (0.25 + intensity * 0.45).toFixed(3);
      return {
        style: `background: linear-gradient(135deg, rgba(244, 63, 94, ${a1}) 0%, rgba(225, 29, 72, ${a2}) 100%); border-color: rgba(244, 63, 94, ${bAlpha});`,
        titleCls: 'text-rose-800 dark:text-rose-300 font-bold',
        valCls: 'text-rose-950 dark:text-rose-100 font-extrabold',
        subCls: 'text-rose-800/90 dark:text-rose-200/90 font-semibold'
      };
    }
  }

  /**
   * Evaluates whether an asset's stock market is currently CLOSED.
   * Recognizes active European markets (Borsa Italiana 09:00 - 17:30 CET) as OPEN,
   * while classifying US stocks (opening at 15:30 CET) or closed sessions as CHIUSO.
   *
   * @param {object} h Holding / asset object
   * @param {Date} [refDate=new Date()] Reference time
   * @returns {boolean}
   */
  function isAssetMarketClosed(h, refDate = new Date()) {
    if (!h) return false;

    // 0. DELISTED assets never trade
    if (h.dataSource === 'DELISTED') {
      return true;
    }

    // 1. Crypto trades 24/7/365 uninterrupted
    const type = (h.type || '').toUpperCase();
    if (type === 'CRYPTO') {
      return false;
    }

    // 2. Weekend check in Rome timezone (Sat & Sun: traditional exchanges closed)
    const romeDayFormatter = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Europe/Rome',
      weekday: 'short'
    });
    const dayOfWeek = romeDayFormatter.format(refDate);
    if (['Sat', 'Sun'].includes(dayOfWeek)) {
      return true;
    }

    // 3. Current Rome Time (HH:MM)
    const romeTimeFormatter = new Intl.DateTimeFormat('it-IT', {
      timeZone: 'Europe/Rome',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
    const currentRomeHHMM = romeTimeFormatter.format(refDate);

    const curr = (h.currency || 'EUR').toUpperCase();
    const exchange = (h.exchange || '').toUpperCase();

    // Determine exchange / market region
    const isUS = curr === 'USD' || ['NASDAQ', 'NYSE', 'NMS', 'NYQ', 'AMEX', 'OTC', 'BATS', 'ARCA'].some(ex => exchange.includes(ex));
    const isUK = curr === 'GBP' || ['LSE', 'LON'].some(ex => exchange.includes(ex));
    const isAsia = ['TYO', 'TSE', 'HKEX', 'HKG', 'SSE', 'SZSE'].some(ex => exchange.includes(ex));
    const isEuro = !isUS && !isUK && !isAsia; // Italian (MIL/BIT) and European (GER/AMS/EPA)

    // 4. Check explicit marketState from provider if available
    if (h.marketState) {
      const ms = String(h.marketState).toUpperCase();
      // If provider explicitly confirms REGULAR trading session, it is actively open!
      if (ms === 'REGULAR') {
        return false;
      }
      // If provider explicitly flags closed, pre-market, or post-market sessions:
      if (['CLOSED', 'POST', 'POSTPOST', 'PRE', 'PREPRE'].includes(ms)) {
        // Double check: if it's European and within 09:00-17:30, trust market hours over delayed provider flag
        if (isEuro && currentRomeHHMM >= '09:00' && currentRomeHHMM < '17:30') {
          return false;
        }
        return true;
      }
    }

    // 5. Official Exchange Trading Hours check in Europe/Rome (CET/CEST)
    if (isUS) {
      // US Markets: 09:30 - 16:00 EST -> 15:30 - 22:00 Europe/Rome
      return !(currentRomeHHMM >= '15:30' && currentRomeHHMM < '22:00');
    }

    if (isUK) {
      // UK Market: 08:00 - 16:30 London -> 09:00 - 17:30 Europe/Rome
      return !(currentRomeHHMM >= '09:00' && currentRomeHHMM < '17:30');
    }

    if (isAsia) {
      // Asian Markets: ~02:00 - 09:00 Europe/Rome
      return !(currentRomeHHMM >= '02:00' && currentRomeHHMM < '09:00');
    }

    // Default European / Italian Markets (Borsa Italiana / Euronext / XETRA): 09:00 - 17:30 Europe/Rome
    return !(currentRomeHHMM >= '09:00' && currentRomeHHMM < '17:30');
  }

  /**
   * Retrieves active pre-market quote details if the market is currently closed
   * and a live pre-market price is present.
   *
   * @param {object} h Holding / asset object
   * @returns {{ hasPreMarket: boolean, price: number, change: number, changePercent: number, pnlNative: number, pnlEur: number, time: string|null, currSym: string }}
   */
  function getHoldingPreMarketInfo(h) {
    if (!h) return { hasPreMarket: false };
    const price = Number(h.preMarketPrice);
    if (!price || isNaN(price) || price <= 0) {
      return { hasPreMarket: false };
    }

    // Only active when the regular market session is closed or in PRE state
    const isClosed = !isHoldingQuotedToday(h) || isAssetMarketClosed(h);
    const ms = String(h.marketState || '').toUpperCase();
    const isPreState = ms === 'PRE' || ms === 'PREPRE';

    if (!isClosed && !isPreState) {
      return { hasPreMarket: false };
    }

    const change = Number(h.preMarketChange) || 0.0;
    const changePercent = Number(h.preMarketChangePercent) || 0.0;
    const curr = (h.currency || 'EUR').toUpperCase();
    const currSym = curr === 'USD' ? '$' : (curr === 'EUR' ? '€' : curr);
    const qty = Number(h.quantity) || 0.0;

    let pnlNative = 0.0;
    if (h.preMarketPnlNative !== undefined && h.preMarketPnlNative !== null) {
      pnlNative = Number(h.preMarketPnlNative);
    } else if (qty > 0 && change !== 0) {
      pnlNative = change * qty;
    }

    let pnlEur = pnlNative;
    if (h.preMarketPnlEur !== undefined && h.preMarketPnlEur !== null) {
      pnlEur = Number(h.preMarketPnlEur);
    }

    return {
      hasPreMarket: true,
      price,
      change,
      changePercent,
      pnlNative,
      pnlEur,
      time: h.preMarketTime || null,
      currSym
    };
  }

  /**
   * Returns human-readable status metadata for an asset's market state.
   */
  function getAssetMarketStatusInfo(h, refDate = new Date()) {
    if (h && h.dataSource === 'DELISTED') {
      return {
        isClosed: true,
        label: 'DELISTED',
        reason: 'Titolo Delistato (Aggiornamenti quotazioni disattivati, storico preservato)'
      };
    }

    const isClosed = !isHoldingQuotedToday(h) || isAssetMarketClosed(h, refDate);
    const curr = (h.currency || 'EUR').toUpperCase();
    const exchange = (h.exchange || '').toUpperCase();
    const isUS = curr === 'USD' || ['NASDAQ', 'NYSE', 'NMS', 'NYQ', 'AMEX', 'OTC', 'BATS', 'ARCA'].some(ex => exchange.includes(ex));

    const preInfo = getHoldingPreMarketInfo(h);
    if (isClosed && preInfo.hasPreMarket) {
      const pSign = preInfo.changePercent >= 0 ? '+' : '';
      return {
        isClosed: true,
        isPreMarket: true,
        label: 'PRE-MKT',
        reason: `Mercato Chiuso - Pre-Market Live: ${preInfo.price.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${preInfo.currSym} (${pSign}${preInfo.changePercent.toFixed(2).replace('.', ',')}%)`,
        preInfo
      };
    }

    if (isClosed) {
      const romeDayFormatter = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Rome', weekday: 'short' });
      const isWeekend = ['Sat', 'Sun'].includes(romeDayFormatter.format(refDate));
      let reason = 'Mercato Chiuso';
      if (isWeekend) {
        reason = 'Mercato Chiuso (Fine settimana)';
      } else if (isUS) {
        reason = 'Mercato USA Chiuso (Apre alle 15:30 CET)';
      } else {
        reason = 'Mercato Chiuso (Orari di contrattazione: 09:00 - 17:30 CET)';
      }
      return {
        isClosed: true,
        label: 'CHIUSO',
        reason
      };
    }

    return {
      isClosed: false,
      label: 'LIVE',
      reason: 'Mercato Aperto (Contrattazioni regolari)'
    };
  }

  /**
   * Generates a mini sparkline SVG curve for an asset's historical price trend.
   */
  function generateSparklineData(quotes, period = '3M', ticker = '', fallbackHolding = null) {
    let filtered = [];
    const now = new Date();
    let cutoff = new Date();

    switch (period) {
      case '1M':
        cutoff.setMonth(now.getMonth() - 1);
        break;
      case '3M':
        cutoff.setMonth(now.getMonth() - 3);
        break;
      case '6M':
        cutoff.setMonth(now.getMonth() - 6);
        break;
      case '8M':
        cutoff.setMonth(now.getMonth() - 8);
        break;
      case '1Y':
        cutoff.setFullYear(now.getFullYear() - 1);
        break;
      case '3Y':
        cutoff.setFullYear(now.getFullYear() - 3);
        break;
      case '5Y':
        cutoff.setFullYear(now.getFullYear() - 5);
        break;
      default:
        cutoff.setMonth(now.getMonth() - 3);
        break;
    }

    const cutoffStr = cutoff.toISOString().split('T')[0];

    if (Array.isArray(quotes) && quotes.length > 0) {
      filtered = quotes.filter(q => q && q.date >= cutoffStr && q.close !== null && !isNaN(q.close));
      if (filtered.length < 2) {
        filtered = quotes.filter(q => q && q.close !== null && !isNaN(q.close));
      }
    }

    // Fallback if no quote history yet: use PMC and Current Price
    if (filtered.length < 2 && fallbackHolding) {
      const pmc = Number(fallbackHolding.pmc) || 0;
      const curr = Number(fallbackHolding.currentPrice) || pmc;
      if (pmc > 0 || curr > 0) {
        filtered = [
          { date: 'Carico', close: pmc || curr },
          { date: 'Attuale', close: curr }
        ];
      }
    }

    if (filtered.length < 2) {
      return {
        svg: `
          <div class="h-9 flex items-center justify-center text-[10px] text-gray-400 font-mono bg-gray-50/50 dark:bg-white/[0.02] rounded-lg">
            Serie storica in aggiornamento
          </div>
        `,
        periodPct: 0,
        isPos: true
      };
    }

    const closes = filtered.map(q => Number(q.close) || 0);
    const minVal = Math.min(...closes);
    const maxVal = Math.max(...closes);
    const range = maxVal - minVal || 1;
    const firstPrice = closes[0];
    const lastPrice = closes[closes.length - 1];
    const periodPct = firstPrice > 0 ? ((lastPrice - firstPrice) / firstPrice) * 100 : 0;
    const isPos = periodPct >= 0;

    const w = 200;
    const h = 42;
    const padY = 5;
    const effH = h - 2 * padY;

    // Resample down to max 60 points for light DOM footprint
    let sample = filtered;
    if (sample.length > 60) {
      const step = Math.ceil(sample.length / 60);
      const resampled = [];
      for (let i = 0; i < sample.length; i += step) {
        resampled.push(sample[i]);
      }
      if (resampled[resampled.length - 1] !== sample[sample.length - 1]) {
        resampled.push(sample[sample.length - 1]);
      }
      sample = resampled;
    }

    const coords = sample.map((p, i) => {
      const x = Number(((i / (sample.length - 1)) * w).toFixed(1));
      const y = Number((h - padY - ((Number(p.close) - minVal) / range) * effH).toFixed(1));
      return { x, y };
    });

    const strokeColor = isPos ? '#10b981' : '#f43f5e';
    const fillColor = isPos ? '#10b981' : '#f43f5e';
    const gradId = `spark-${ticker.replace(/[^a-zA-Z0-9]/g, '_')}-${Math.floor(Math.random() * 100000)}`;

    const linePath = coords.map((c, i) => (i === 0 ? `M ${c.x} ${c.y}` : `L ${c.x} ${c.y}`)).join(' ');
    const areaPath = `${linePath} L ${coords[coords.length - 1].x} ${h} L ${coords[0].x} ${h} Z`;
    const lastCoord = coords[coords.length - 1];

    const svg = `
      <svg viewBox="0 0 ${w} ${h}" class="w-full h-9 overflow-visible" preserveAspectRatio="none">
        <defs>
          <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${fillColor}" stop-opacity="0.32"/>
            <stop offset="100%" stop-color="${fillColor}" stop-opacity="0.0"/>
          </linearGradient>
        </defs>
        <path d="${areaPath}" fill="url(#${gradId})" />
        <path d="${linePath}" fill="none" stroke="${strokeColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
        <circle cx="${lastCoord.x}" cy="${lastCoord.y}" r="3" fill="${strokeColor}" stroke="#ffffff" stroke-width="1" />
      </svg>
    `;

    return {
      svg,
      periodPct,
      isPos
    };
  }

  /**
   * Returns true when a portfolio participates in aggregated totals, charts, and performance KPIs.
   */
  function isPortfolioIncludedInTotals(p) {
    return Boolean(p && p.include_in_totals !== 0 && p.include_in_totals !== false);
  }

  /**
   * Merges holdings across portfolios that are included in global totals.
   */
  function getAggregatedHoldings(portfolios) {
    const map = new Map();
    let totalNav = 0;

    for (const p of portfolios) {
      if (!isPortfolioIncludedInTotals(p)) continue;
      totalNav += (p.metrics?.totalValue || 0);
      const holdings = p.metrics?.holdings || [];

      for (const h of holdings) {
        const qty = Number(h.quantity) || 0;
        const cost = (Number(h.pmc || h.costBasis) || 0) * qty;
        const mv = Number(h.marketValue) || 0;
        const pnl = Number(h.unrealizedPnl || h.unrealizedPnL) || 0;

        if (!map.has(h.ticker)) {
          map.set(h.ticker, {
            ...h,
            quantity: qty,
            totalCost: cost,
            marketValue: mv,
            unrealizedPnl: pnl,
            sparkline: h.sparkline || []
          });
        } else {
          const item = map.get(h.ticker);
          item.quantity += qty;
          item.totalCost += cost;
          item.marketValue += mv;
          item.unrealizedPnl += pnl;
          item.marketValueNative = (item.marketValueNative || 0) + (h.marketValueNative || 0);
          item.bookValueNative = (item.bookValueNative || 0) + (h.bookValueNative || 0);
          item.unrealizedPnlNative = (item.unrealizedPnlNative || 0) + (h.unrealizedPnlNative || 0);
          item.dayPnlNative = (item.dayPnlNative || 0) + (h.dayPnlNative || 0);
          item.dayPnlEur = (item.dayPnlEur || 0) + (h.dayPnlEur || 0);
          item.preMarketPnlNative = (item.preMarketPnlNative || 0) + (h.preMarketPnlNative || 0);
          item.preMarketPnlEur = (item.preMarketPnlEur || 0) + (h.preMarketPnlEur || 0);
          if (!item.preMarketPrice && h.preMarketPrice) {
            item.preMarketPrice = h.preMarketPrice;
            item.preMarketChange = h.preMarketChange;
            item.preMarketChangePercent = h.preMarketChangePercent;
            item.preMarketTime = h.preMarketTime;
          }
          item.dividends = (item.dividends || 0) + (h.dividends || 0);
          item.dividendsNative = (item.dividendsNative || 0) + (h.dividendsNative || 0);
          item.fxImpact = (item.fxImpact || 0) + (h.fxImpact || 0);
          item.totalReturnNative = (item.totalReturnNative || 0) + (h.totalReturnNative || 0);
          if ((!item.sparkline || item.sparkline.length === 0) && h.sparkline && h.sparkline.length > 0) {
            item.sparkline = h.sparkline;
          }
          if (!item.changeValue && h.changeValue) {
            item.changeValue = h.changeValue;
          }
        }
      }
    }

    const result = Array.from(map.values());
    for (const h of result) {
      h.pmc = h.quantity > 0 ? h.totalCost / h.quantity : 0;
      h.pmcNative = h.quantity > 0 && h.bookValueNative > 0 ? h.bookValueNative / h.quantity : (h.currentPriceNative || h.pmc);
      h.unrealizedPnlPercent = h.totalCost > 0 ? (h.unrealizedPnl / h.totalCost) * 100 : 0;
      h.unrealizedPnlPercentNative = h.bookValueNative > 0 ? (h.unrealizedPnlNative / h.bookValueNative) * 100 : 0;
      h.totalReturnPercentNative = h.bookValueNative > 0 ? (h.totalReturnNative / h.bookValueNative) * 100 : 0;
      h.weight = totalNav > 0 ? (h.marketValue / totalNav) * 100 : 0;
    }

    result.sort((a, b) => b.marketValue - a.marketValue);
    return result;
  }

  /**
   * Merges closed positions across portfolios that are included in global totals.
   */
  function getAggregatedClosedPositions(portfolios) {
    const list = [];
    for (const p of (portfolios || [])) {
      if (!isPortfolioIncludedInTotals(p)) continue;
      const closed = p.closedPositions || p.metrics?.closedPositions || [];
      for (const cp of closed) {
        list.push(cp);
      }
    }
    return list;
  }

  /**
   * Fetches real-time quantitative performance metrics (TWRR, MWRR/XIRR, Drawdown, Volatility, Sharpe)
   * for the given portfolio or all portfolios.
   */
  async function fetchPerformanceMetrics(pId) {
    try {
      const res = await fetch(`/api/history/metrics?portfolioId=${pId || 'all'}`);
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.metrics) {
          currentPerformanceMetrics = data.metrics;
          return data.metrics;
        }
      }
    } catch (err) {
      console.warn('[Dashboard Warning] Error fetching performance metrics:', err);
    }
    return null;
  }

  /**
   * Fetches latest scraped portfolio news from backend API and updates news widget.
   */
  async function loadPortfolioNews(forceRefresh = false) {
    if (isNewsLoading) return;
    isNewsLoading = true;
    const iconEl = document.getElementById('news-refresh-icon');
    if (iconEl) iconEl.classList.add('animate-spin');

    try {
      const endpoint = forceRefresh ? '/api/news/refresh' : '/api/news?limit=5';
      const method = forceRefresh ? 'POST' : 'GET';
      const res = await fetch(endpoint, { method });
      if (res.ok) {
        const data = await res.json();
        if (data.success && Array.isArray(data.news)) {
          cachedPortfolioNews = data.news;
        }
      }
    } catch (err) {
      console.warn('[Dashboard Warning] Error fetching news:', err);
    } finally {
      isNewsLoading = false;
      if (iconEl) iconEl.classList.remove('animate-spin');
      const bodyEl = document.getElementById('widget-body-news');
      if (bodyEl && WIDGET_RENDERERS.news) {
        const activeView = getViewData(rawPortfolioData, selectedPortfolioId);
        bodyEl.innerHTML = WIDGET_RENDERERS.news(activeView);
      }
    }
  }

  /**
   * Produces the active view data given the raw API payload and selected portfolio.
   */
  /**
   * Builds normalized aggregate view data strictly excluding portfolios with include_in_totals = 0.
   */
  function buildAggregateViewData(raw) {
    const allPortfolios = raw.portfolios || [];
    const includedPortfolios = allPortfolios.filter(isPortfolioIncludedInTotals);
    const aggHoldings = getAggregatedHoldings(allPortfolios);
    const aggDayPnl = raw.totals?.dayPnl !== undefined
      ? Number(raw.totals.dayPnl)
      : aggHoldings.reduce((sum, h) => sum + (Number(h.dayPnlEur) || 0), 0);
    const aggTotVal = raw.totals?.totalValue !== undefined
      ? Number(raw.totals.totalValue)
      : includedPortfolios.reduce((sum, item) => sum + (Number(item.metrics?.totalValue ?? item.totalValue) || 0), 0);
    const aggNetVal = raw.totals?.netValue !== undefined
      ? Number(raw.totals.netValue)
      : includedPortfolios.reduce((sum, item) => sum + (Number(item.metrics?.netValue !== undefined ? item.metrics.netValue : (item.metrics?.totalValue ?? item.totalValue)) || 0), 0);
    const aggEstTax = raw.totals?.totalEstimatedTax !== undefined
      ? Number(raw.totals.totalEstimatedTax)
      : includedPortfolios.reduce((sum, item) => sum + (Number(item.metrics?.estimatedTax) || 0), 0);
    const aggPrevVal = aggTotVal - aggDayPnl;
    const aggDayPct = raw.totals?.dayPnlPercent !== undefined
      ? Number(raw.totals.dayPnlPercent)
      : (aggPrevVal > 0 ? (aggDayPnl / aggPrevVal) * 100 : 0);

    return {
      success: true,
      isAggregate: true,
      selectedPortfolioId: 'all',
      portfolios: includedPortfolios,
      excludedPortfoliosCount: allPortfolios.length - includedPortfolios.length,
      totals: {
        ...raw.totals,
        totalValue: aggTotVal,
        netValue: aggNetVal,
        totalEstimatedTax: aggEstTax,
        estimatedTax: aggEstTax,
        dayPnl: aggDayPnl,
        dayPnlPercent: aggDayPct
      },
      activeHoldings: aggHoldings,
      closedPositions: Array.isArray(raw.totals?.closedPositions) ? raw.totals.closedPositions : getAggregatedClosedPositions(allPortfolios),
      performanceMetrics: currentPerformanceMetrics
    };
  }

  function getViewData(raw, pId) {
    if (!raw || !raw.success) {
      return {
        success: false,
        portfolios: [],
        totals: {},
        activeHoldings: [],
        isAggregate: true,
        performanceMetrics: currentPerformanceMetrics
      };
    }

    if (!pId || pId === 'all') {
      return buildAggregateViewData(raw);
    }

    const p = (raw.portfolios || []).find(x => String(x.id) === String(pId));
    if (!p) {
      return buildAggregateViewData(raw);
    }

    const costBasis = (p.metrics?.totalValue || 0) - (p.metrics?.unrealizedPnl || 0) - (p.metrics?.currentCash || 0);
    const unrealizedPnlPercent = costBasis > 0 ? ((p.metrics?.unrealizedPnl || 0) / costBasis) * 100 : 0;
    const portHoldings = p.metrics?.holdings || [];
    const portDayPnl = p.metrics?.dayPnl !== undefined
      ? Number(p.metrics.dayPnl)
      : portHoldings.reduce((sum, h) => sum + (Number(h.dayPnlEur) || 0), 0);
    const portTotVal = Number(p.metrics?.totalValue) || 0;
    const portEstTax = Number(p.metrics?.estimatedTax !== undefined ? p.metrics.estimatedTax : (p.estimatedTax || 0)) || 0;
    const portNetVal = p.metrics?.netValue !== undefined
      ? Number(p.metrics.netValue)
      : (portTotVal - portEstTax);
    const portPrevVal = portTotVal - portDayPnl;
    const portDayPct = p.metrics?.dayPnlPercent !== undefined
      ? Number(p.metrics.dayPnlPercent)
      : (portPrevVal > 0 ? (portDayPnl / portPrevVal) * 100 : 0);

    return {
      success: true,
      isAggregate: false,
      selectedPortfolioId: String(p.id),
      selectedPortfolio: p,
      isExcludedFromTotals: !isPortfolioIncludedInTotals(p),
      portfolios: [p],
      totals: {
        totalValue: portTotVal,
        netValue: portNetVal,
        totalEstimatedTax: portEstTax,
        estimatedTax: portEstTax,
        currentCash: p.metrics?.currentCash || 0,
        investedCapital: p.metrics?.investedCapital || 0,
        realizedPnl: p.metrics?.realizedPnl || 0,
        unrealizedPnl: p.metrics?.unrealizedPnl || 0,
        unrealizedPnlPercent: p.metrics?.unrealizedPnlPercent ?? unrealizedPnlPercent,
        totalDividends: p.metrics?.totalDividends || 0,
        dayPnl: portDayPnl,
        dayPnlPercent: portDayPct,
        allocations: p.metrics?.allocations || { byAssetClass: {}, bySector: {}, byRegion: {} }
      },
      activeHoldings: portHoldings,
      closedPositions: p.closedPositions || p.metrics?.closedPositions || [],
      performanceMetrics: currentPerformanceMetrics
    };
  }

  /**
   * Resolves uniform asset category, title, currency, and sort priority for both holdings and closed positions.
   */
  function getAssetCategoryInfo(type, currency, ticker = '') {
    const rawType = String(type || 'EQUITY').trim().toUpperCase();
    const normType = rawType.replace(/[\s-]+/g, '_');
    const curr = String(currency || 'EUR').trim().toUpperCase();
    const tick = String(ticker || '').trim().toUpperCase();
    let catKey = 'AZIONI EUR';
    let catTitle = 'AZIONI EUR';
    let catCurrency = curr;
    let sortPriority = 10;

    const isDeposit = normType === 'DEPOSITO_VINCOLATO' ||
                      normType === 'DEPOSITO' ||
                      normType === 'CONTO_DEPOSITO' ||
                      normType === 'TIME_DEPOSIT' ||
                      normType === 'DEPOSITI_VINCOLATI' ||
                      normType === 'DEPOSITI' ||
                      tick.startsWith('CD_') ||
                      tick.startsWith('CD-') ||
                      tick.includes('IFIS');

    const isBuono = normType === 'BUONO_POSTALE' ||
                    normType === 'BUONI_POSTALI' ||
                    normType === 'POSTAL_BOND' ||
                    normType === 'BFP' ||
                    normType === 'BUONO' ||
                    normType === 'BUONI' ||
                    tick.startsWith('BP_') ||
                    tick.startsWith('BP-') ||
                    tick.startsWith('BFP');

    const isTfr = normType === 'TFR' || tick === 'TFR';

    const isFondoPens = normType === 'FONDO_PENSIONE' ||
                        normType === 'FONDI_PENSIONE' ||
                        normType === 'PENSION_FUND' ||
                        normType === 'PREVIDENZA' ||
                        normType === 'PENSIONE' ||
                        tick.includes('PENSIONE') ||
                        tick.includes('FONDO_PENS');

    if (isDeposit) {
      catKey = 'DEPOSITI VINCOLATI';
      catTitle = 'CONTI DEPOSITO';
      sortPriority = 65;
    } else if (isBuono) {
      catKey = 'BUONI POSTALI';
      catTitle = 'BUONI POSTALI';
      sortPriority = 45;
    } else if (isTfr) {
      catKey = 'TFR';
      catTitle = 'TFR';
      sortPriority = 66;
    } else if (isFondoPens) {
      catKey = 'FONDI PENSIONE';
      catTitle = 'FONDI PENSIONE';
      sortPriority = 67;
    } else if (normType === 'ETF') {
      catKey = curr === 'EUR' ? 'ETF' : `ETF ${curr}`;
      catTitle = catKey;
      sortPriority = 30;
    } else if (normType.includes('BOND') || normType === 'FIXED_INCOME') {
      catKey = curr === 'EUR' ? 'OBBLIGAZIONI' : `OBBLIGAZIONI ${curr}`;
      catTitle = catKey;
      sortPriority = 40;
    } else if (normType === 'CRYPTO') {
      catKey = 'CRYPTO';
      catTitle = 'CRYPTO';
      sortPriority = 50;
    } else if (normType.includes('COMMODIT') || normType === 'GOLD') {
      catKey = 'MATERIE PRIME / ORO';
      catTitle = 'MATERIE PRIME / ORO';
      sortPriority = 60;
    } else if (normType === 'CASH' || normType === 'LIQUIDITY') {
      catKey = 'LIQUIDITÀ';
      catTitle = 'LIQUIDITÀ';
      sortPriority = 70;
    } else {
      // Equity / Stocks fallback
      if (curr === 'EUR') {
        catKey = 'AZIONI EUR';
        catTitle = 'AZIONI EUR';
        sortPriority = 10;
      } else if (curr === 'USD') {
        catKey = 'AZIONI USD';
        catTitle = 'AZIONI USD';
        sortPriority = 20;
      } else {
        catKey = `AZIONI ${curr}`;
        catTitle = `AZIONI ${curr}`;
        sortPriority = 25;
      }
    }

    return {
      id: catKey.replace(/[^a-zA-Z0-9]/g, '_'),
      key: catKey,
      title: catTitle,
      currency: catCurrency,
      sortPriority
    };
  }

  function formatAssetTypeBadgeLabel(type, ticker = '') {
    const tick = String(ticker || '').trim().toUpperCase();
    const norm = String(type || 'EQUITY').trim().toUpperCase().replace(/[\s-]+/g, '_');
    if (norm === 'DEPOSITO_VINCOLATO' || norm === 'CONTO_DEPOSITO' || tick.startsWith('CD_') || tick.startsWith('CD-')) {
      return 'Conto Deposito';
    }
    if (norm === 'BUONO_POSTALE' || tick.startsWith('BP_') || tick.startsWith('BP-') || tick.startsWith('BFP')) {
      return 'Buono Postale';
    }
    if (norm === 'TFR') return 'TFR';
    if (norm === 'FONDO_PENSIONE') return 'Fondo Pensione';
    return type || 'EQUITY';
  }

  /**
   * Groups holdings by Asset Category & Currency for the mobile accordion view (Photos 1 & 2)
   */
  function groupHoldingsByCategory(holdings) {
    const groups = new Map();

    for (const h of holdings) {
      const info = getAssetCategoryInfo(h.type, h.currency, h.ticker);
      const catKey = info.key;

      if (!groups.has(catKey)) {
        groups.set(catKey, {
          id: info.id,
          key: catKey,
          title: info.title,
          currency: info.currency,
          sortPriority: info.sortPriority,
          holdings: []
        });
      }
      groups.get(catKey).holdings.push(h);
    }

    const categories = Array.from(groups.values());
    categories.sort((a, b) => a.sortPriority - b.sortPriority);

    for (const cat of categories) {
      const isUSD = cat.currency === 'USD';
      const isNonEur = cat.currency !== 'EUR';
      const currSym = isUSD ? '$' : (cat.currency === 'EUR' ? '€' : cat.currency);

      let totMarketVal = 0;
      let totCostBasis = 0;
      let totUnrealizedPnl = 0;
      let totDayPnl = 0;
      let totCostBasisEur = 0;
      let totUnrealizedPnlEur = 0;
      let totDayPnlEur = 0;

      for (const h of cat.holdings) {
        const isToday = isHoldingQuotedToday(h);
        const isClosed = !isToday;
        const preInfo = getHoldingPreMarketInfo(h);

        const mv = Number(isNonEur && h.marketValueNative !== undefined ? h.marketValueNative : h.marketValue) || 0;
        const cost = (Number(isNonEur && h.pmcNative !== undefined ? h.pmcNative : (h.pmc || h.costBasis)) || 0) * (Number(h.quantity) || 0);
        const pnl = Number(isNonEur && h.unrealizedPnlNative !== undefined ? h.unrealizedPnlNative : h.unrealizedPnl) || 0;

        let dayVal = 0;
        let dayValEur = 0;
        if (isToday && !isClosed) {
          const rawDay = isNonEur && h.dayPnlNative !== undefined ? h.dayPnlNative : h.dayPnlEur;
          if (rawDay !== undefined && rawDay !== null && !isNaN(rawDay)) {
            dayVal = Number(rawDay);
          } else if (h.changeValue && h.quantity) {
            dayVal = Number(h.changeValue) * Number(h.quantity);
          }
          if (h.dayPnlEur !== undefined && h.dayPnlEur !== null && !isNaN(h.dayPnlEur)) {
            dayValEur = Number(h.dayPnlEur);
          } else if (!isNonEur) {
            dayValEur = dayVal;
          }
        } else if (isClosed && preInfo.hasPreMarket) {
          dayVal = isNonEur ? preInfo.pnlNative : preInfo.pnlEur;
          dayValEur = Number(preInfo.pnlEur) || 0;
        }

        totMarketVal += mv;
        totCostBasis += cost;
        totUnrealizedPnl += pnl;
        totDayPnl += dayVal;
        totCostBasisEur += Number(h.bookValue ?? ((h.pmc || h.costBasis || 0) * (h.quantity || 0))) || 0;
        totUnrealizedPnlEur += Number(h.unrealizedPnl ?? h.unrealizedPnL ?? 0) || 0;
        totDayPnlEur += dayValEur;
        h._computedDayVal = Number(dayVal) || 0;
      }

      const totUnrealizedPnlPct = totCostBasis > 0 ? (totUnrealizedPnl / totCostBasis) * 100 : 0;

      cat.totMarketVal = totMarketVal;
      cat.totCostBasis = totCostBasis;
      cat.totUnrealizedPnl = totUnrealizedPnl;
      cat.totUnrealizedPnlPct = totUnrealizedPnlPct;
      cat.totDayPnl = totDayPnl;
      cat.totCostBasisEur = totCostBasisEur;
      cat.totUnrealizedPnlEur = totUnrealizedPnlEur;
      cat.totDayPnlEur = totDayPnlEur;
      cat.currSym = currSym;

      // Sort holdings inside each category section by "VAL GIORNO" descending (dal maggiore GAIN al minore GAIN)
      cat.holdings.sort((a, b) => {
        const aDayVal = a._computedDayVal !== undefined ? a._computedDayVal : 0;
        const bDayVal = b._computedDayVal !== undefined ? b._computedDayVal : 0;

        // Primary sort: VAL GIORNO descending
        if (Math.abs(bDayVal - aDayVal) > 0.0001) {
          return bDayVal - aDayVal;
        }

        // Secondary sort: % GIORNO descending
        const aPct = Number(a.changePercent) || 0;
        const bPct = Number(b.changePercent) || 0;
        if (Math.abs(bPct - aPct) > 0.0001) {
          return bPct - aPct;
        }

        // Tertiary sort: Ticker alphabetically
        return (a.ticker || '').localeCompare(b.ticker || '');
      });
    }

    return categories;
  }

  /**
   * Groups open holdings and closed positions by Macro Category, computing
   * open gain (latent PnL), closed gain (realized PnL), and overall total gain.
   */
  function groupGainsByCategory(holdings = [], closedPositions = []) {
    const categoryMap = new Map();

    function getOrCreateCategory(type, currency, ticker = '') {
      const info = getAssetCategoryInfo(type, currency, ticker);
      if (!categoryMap.has(info.key)) {
        categoryMap.set(info.key, {
          id: info.id,
          key: info.key,
          title: info.title,
          currency: info.currency,
          sortPriority: info.sortPriority,
          itemsMap: new Map()
        });
      }
      return categoryMap.get(info.key);
    }

    // 1. Process active open holdings
    for (const h of holdings) {
      if (!h || !h.ticker) continue;
      const cat = getOrCreateCategory(h.type, h.currency, h.ticker);
      const ticker = h.ticker;
      const qty = Number(h.quantity) || 0;
      const cost = Number(h.totalCost !== undefined ? h.totalCost : ((h.pmc || h.costBasis || 0) * qty)) || 0;
      const mv = Number(h.marketValue !== undefined ? h.marketValue : (h.currentValue || 0)) || 0;
      const pnl = Number(h.unrealizedPnl !== undefined ? h.unrealizedPnl : (h.unrealizedPnL || 0)) || 0;

      if (!cat.itemsMap.has(ticker)) {
        cat.itemsMap.set(ticker, {
          ticker,
          name: h.name || ticker,
          type: h.type || 'EQUITY',
          currency: h.currency || 'EUR',
          hasOpen: qty > 0 || Math.abs(pnl) > 0.001 || cost > 0,
          hasClosed: false,
          openQty: qty,
          openCost: cost,
          openMarketValue: mv,
          openGain: pnl,
          closedQty: 0,
          closedCost: 0,
          closedProceeds: 0,
          closedGain: 0
        });
      } else {
        const item = cat.itemsMap.get(ticker);
        item.hasOpen = true;
        item.openQty += qty;
        item.openCost += cost;
        item.openMarketValue += mv;
        item.openGain += pnl;
      }
    }

    // 2. Process closed positions
    for (const cp of closedPositions) {
      if (!cp || !cp.ticker) continue;
      let targetCat = null;
      for (const c of categoryMap.values()) {
        if (c.itemsMap.has(cp.ticker)) {
          targetCat = c;
          break;
        }
      }
      if (!targetCat) {
        targetCat = getOrCreateCategory(cp.type, cp.currency, cp.ticker);
      }

      const ticker = cp.ticker;
      const qty = Number(cp.quantity) || 0;
      const cost = Number(cp.costBasis) || 0;
      const proceeds = Number(cp.proceeds) || 0;
      const pnl = Number(cp.realizedPnl) || 0;

      if (!targetCat.itemsMap.has(ticker)) {
        targetCat.itemsMap.set(ticker, {
          ticker,
          name: cp.name || ticker,
          type: cp.type || 'EQUITY',
          currency: cp.currency || 'EUR',
          hasOpen: false,
          hasClosed: true,
          openQty: 0,
          openCost: 0,
          openMarketValue: 0,
          openGain: 0,
          closedQty: qty,
          closedCost: cost,
          closedProceeds: proceeds,
          closedGain: pnl
        });
      } else {
        const item = targetCat.itemsMap.get(ticker);
        item.hasClosed = true;
        item.closedQty += qty;
        item.closedCost += cost;
        item.closedProceeds += proceeds;
        item.closedGain += pnl;
      }
    }

    // 3. Finalize category items and rollups
    const categories = Array.from(categoryMap.values()).map(cat => {
      const isUSD = cat.currency === 'USD';
      const currSym = isUSD ? '$' : (cat.currency === 'EUR' ? '€' : cat.currency);

      const items = Array.from(cat.itemsMap.values()).map(item => {
        const openPct = item.openCost > 0 ? (item.openGain / item.openCost) * 100 : 0;
        const closedPct = item.closedCost > 0 ? (item.closedGain / item.closedCost) * 100 : 0;
        const totalGain = item.openGain + item.closedGain;
        const totalCost = item.openCost + item.closedCost;
        const totalPct = totalCost > 0 ? (totalGain / totalCost) * 100 : 0;

        let status = 'APERTA';
        if (item.hasOpen && item.hasClosed) {
          status = 'MISTA';
        } else if (!item.hasOpen && item.hasClosed) {
          status = 'CHIUSA';
        }

        return {
          ...item,
          openPct,
          closedPct,
          totalGain,
          totalCost,
          totalPct,
          status
        };
      });

      // Sort items by totalGain descending
      items.sort((a, b) => b.totalGain - a.totalGain);

      let totOpenGain = 0;
      let totOpenCost = 0;
      let totClosedGain = 0;
      let totClosedCost = 0;

      for (const item of items) {
        totOpenGain += item.openGain;
        totOpenCost += item.openCost;
        totClosedGain += item.closedGain;
        totClosedCost += item.closedCost;
      }

      const totOpenPct = totOpenCost > 0 ? (totOpenGain / totOpenCost) * 100 : 0;
      const totClosedPct = totClosedCost > 0 ? (totClosedGain / totClosedCost) * 100 : 0;
      const totGain = totOpenGain + totClosedGain;
      const totCost = totOpenCost + totClosedCost;
      const totGainPct = totCost > 0 ? (totGain / totCost) * 100 : 0;

      return {
        id: cat.id,
        key: cat.key,
        title: cat.title,
        currency: cat.currency,
        currSym,
        sortPriority: cat.sortPriority,
        items,
        totOpenGain,
        totOpenCost,
        totOpenPct,
        totClosedGain,
        totClosedCost,
        totClosedPct,
        totGain,
        totCost,
        totGainPct
      };
    });

    categories.sort((a, b) => a.sortPriority - b.sortPriority);
    return categories;
  }

  // Widget HTML Renderers for each of the widgets
  const WIDGET_RENDERERS = {
    // 0. Avvisi & Eventi (Trimestrali, Dividendi & Alert Watchlist - Auto-collapsing)
    alerts: () => {
      const alerts = cachedAlerts || [];
      if (alerts.length === 0) {
        if (isCustomizing) {
          return `
            <div class="h-full flex flex-col justify-between border-2 border-dashed border-amber-500/40 rounded-xl p-3 bg-amber-500/5 select-none">
              <div class="flex items-center justify-between">
                <div class="flex items-center space-x-1.5">
                  <span class="text-sm">🔔</span>
                  <span class="text-xs font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-400">Avvisi & Eventi (Trimestrali / Dividendi)</span>
                </div>
                <span class="text-[10px] font-mono px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-700 dark:text-amber-400 font-semibold">Vuoto (Auto-Collapse)</span>
              </div>
              <p class="text-xs text-gray-500 dark:text-gray-400 font-mono my-auto text-center py-2">
                Nessun avviso attivo al momento. Questo widget si espande automaticamente quando vi sono trimestrali o dividendi di giornata, e si collassa a spazio zero quando vuoto.
              </p>
              <div class="text-[10px] text-gray-400 font-mono text-right">Trascina o sposta per definire la posizione</div>
            </div>
          `;
        }
        return '';
      }

      const headerHtml = `
        <div class="flex items-center justify-between pb-2 border-b border-gray-100 dark:border-white/5 shrink-0">
          <div class="flex items-center space-x-2">
            <span class="text-sm">🔔</span>
            <span class="text-xs font-semibold uppercase tracking-wider text-gray-900 dark:text-white">Avvisi & Eventi di Giornata</span>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/20">${alerts.length} attiv${alerts.length > 1 ? 'i' : 'o'}</span>
          </div>
          ${alerts.length > 1 ? `
            <button type="button" data-ack-all-alerts class="text-[11px] font-mono font-medium text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer flex items-center gap-1 active:scale-95 transition">
              ✓ Acquisisci tutti
            </button>
          ` : ''}
        </div>
      `;

      const cardsHtml = alerts.map(a => formatDashboardAlertCard(a, { prominent: false })).join('');

      return `
        <div class="h-full flex flex-col justify-between">
          ${headerHtml}
          <div class="flex-1 overflow-y-auto space-y-2 mt-2 pr-1 custom-scrollbar min-h-0">
            ${cardsHtml}
          </div>
        </div>
      `;
    },

    // 1. Portfolio Value (P.LORDO, P.NETTO & VAR. OGGI)
    value: (data) => {
      const t = data.totals || {};
      const pct = Number(t.unrealizedPnlPercent) || 0;
      const isPos = pct >= 0;
      const label = data.isAggregate ? 'Patrimonio' : (data.selectedPortfolio?.name || 'Patrimonio');
      const lordoVal = Number(t.totalValue) || 0;
      const estTax = Number(t.totalEstimatedTax !== undefined ? t.totalEstimatedTax : (t.estimatedTax || 0)) || 0;
      const nettoVal = t.netValue !== undefined ? Number(t.netValue) : (lordoVal - estTax);

      // Variazione Giornaliera (1D)
      const dayVal = Number(t.dayPnl) || 0.0;
      const totalVal = lordoVal;
      const prevVal = totalVal - dayVal;
      const dayPct = t.dayPnlPercent !== undefined && !isNaN(t.dayPnlPercent)
        ? Number(t.dayPnlPercent)
        : (prevVal > 0 ? (dayVal / prevVal) * 100.0 : 0.0);
      const isDayPos = dayVal >= 0;

      return `
        <div class="h-full flex flex-col justify-between">
          <div class="flex items-center justify-between">
            <div class="flex items-center space-x-1.5 truncate">
              <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 truncate max-w-[130px] sm:max-w-[200px]">${label}</span>
              <span class="badge-profit text-[10px] uppercase font-mono">${data.isAggregate ? 'Aggr.' : 'Conto'}</span>
            </div>
            <div class="flex items-center space-x-1.5 shrink-0">
              <span class="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold uppercase ${isDayPos ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20' : 'bg-rose-500/10 text-rose-700 dark:text-rose-400 border border-rose-500/20'}" title="Variazione Giornaliera 1D: ${formatPct(dayPct)}">
                ${formatPct(dayPct)} 1D
              </span>
              ${estTax > 0 ? `<span class="px-1.5 py-0.5 rounded text-[9px] font-mono font-semibold bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20" title="Imposte stimate su plusvalenze con comp. minusvalenze: -${formatEur(estTax)}">Imp. -${formatEur(estTax)}</span>` : ''}
            </div>
          </div>
          <div class="my-1.5 grid grid-cols-3 gap-1.5 sm:gap-2 items-baseline">
            <div class="truncate" title="Patrimonio Lordo: € ${Math.abs(Math.round(lordoVal)).toLocaleString('it-IT')}">
              <div class="text-[10px] font-mono font-semibold uppercase text-gray-400 dark:text-gray-400 tracking-wider">P.Lordo</div>
              <div class="text-base sm:text-xl lg:text-2xl font-bold font-mono text-gray-900 dark:text-white tabular-nums tracking-tight truncate">${formatEur(lordoVal)}</div>
            </div>
            <div class="truncate text-center" title="Patrimonio Netto (al netto imposte): € ${Math.abs(Math.round(nettoVal)).toLocaleString('it-IT')}">
              <div class="text-[10px] font-mono font-semibold uppercase text-emerald-600 dark:text-emerald-400 tracking-wider">P.Netto</div>
              <div class="text-base sm:text-xl lg:text-2xl font-bold font-mono text-emerald-600 dark:text-emerald-400 tabular-nums tracking-tight truncate">${formatEur(nettoVal)}</div>
            </div>
            <div class="truncate text-right" title="Variazione Giornaliera: ${formatEurSignedDec(dayVal, 2)} (${formatPct(dayPct)})">
              <div class="text-[10px] font-mono font-semibold uppercase ${isDayPos ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'} tracking-wider">Var. Oggi</div>
              <div class="text-base sm:text-xl lg:text-2xl font-bold font-mono ${isDayPos ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'} tabular-nums tracking-tight truncate">${formatEurSignedDec(dayVal, 2)}</div>
            </div>
          </div>
          <div class="flex items-center justify-between text-xs pt-1 border-t border-gray-100 dark:border-white/5">
            <div class="flex items-center space-x-1.5 truncate">
              <span class="${isPos ? 'badge-profit' : 'badge-loss'} tabular-nums text-[10px]">${formatPct(pct)}</span>
              <span class="text-gray-400 font-mono text-[11px] truncate">${formatEur(t.unrealizedPnl)} lat.</span>
            </div>
            <div class="text-[10px] font-mono text-gray-400 truncate text-right">
              ${estTax > 0 ? `Tax: -${formatEur(estTax)}` : 'Tax: 0 €'}
            </div>
          </div>
        </div>
      `;
    },

    // 2. Day Change (Variazione Giornaliera in Valore e %)
    dayChange: (data) => {
      const t = data.totals || {};
      const dayVal = Number(t.dayPnl) || 0.0;
      const totalVal = Number(t.totalValue) || 0.0;
      const prevVal = totalVal - dayVal;
      const dayPct = t.dayPnlPercent !== undefined && !isNaN(t.dayPnlPercent)
        ? Number(t.dayPnlPercent)
        : (prevVal > 0 ? (dayVal / prevVal) * 100.0 : 0.0);

      const isPos = dayVal >= 0;
      const isAgg = data.isAggregate;
      const subtitle = isAgg ? 'Aggr.' : (data.selectedPortfolio?.name || 'Conto');

      return `
        <div class="h-full flex flex-col justify-between">
          <div class="flex items-center justify-between">
            <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 truncate max-w-[150px]">Var. Oggi</span>
            <span class="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold uppercase ${isPos ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20' : 'bg-rose-500/10 text-rose-700 dark:text-rose-400 border border-rose-500/20'}">
              ${formatPct(dayPct)}
            </span>
          </div>
          <div class="my-2">
            <div class="text-2xl font-bold font-mono tabular-nums tracking-tight ${isPos ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}">
              ${formatEurSignedDec(dayVal, 2)}
            </div>
          </div>
          <div class="flex items-center justify-between text-[11px] font-mono text-gray-400">
            <span>Prec: ${formatEur(prevVal)}</span>
            <span class="text-[10px] truncate max-w-[110px]" title="${subtitle}">${subtitle}</span>
          </div>
        </div>
      `;
    },

    // 2. Cash
    cash: (data) => {
      const t = data.totals || {};
      const cashPct = t.totalValue > 0 ? (t.currentCash / t.totalValue) * 100 : 0;
      return `
        <div class="h-full flex flex-col justify-between">
          <div class="flex items-center justify-between">
            <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Liquidità</span>
            <span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300 font-semibold">${cashPct.toFixed(1)}%</span>
          </div>
          <div class="my-2 text-2xl font-bold font-mono text-gray-900 dark:text-white tabular-nums tracking-tight">${formatEur(t.currentCash)}</div>
          <div class="flex items-center justify-between text-[11px] font-mono text-gray-400">
            <span>Disponibile</span>
            <span>c/c</span>
          </div>
        </div>
      `;
    },

    // 3. Invested Capital
    invested: (data) => {
      const t = data.totals || {};
      return `
        <div class="h-full flex flex-col justify-between">
          <div class="flex items-center justify-between">
            <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Versato</span>
            <span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300 font-semibold">Netto</span>
          </div>
          <div class="my-2 text-2xl font-bold font-mono text-gray-900 dark:text-white tabular-nums tracking-tight">${formatEur(t.investedCapital)}</div>
          <div class="flex items-center justify-between text-[11px] font-mono text-gray-400">
            <span>Depositi netti</span>
            <span>Capitale</span>
          </div>
        </div>
      `;
    },

    // 4. Book Cost (PMC Totale)
    bookCost: (data) => {
      const t = data.totals || {};
      const costBasis = (t.totalValue || 0) - (t.unrealizedPnl || 0) - (t.currentCash || 0);
      return `
        <div class="h-full flex flex-col justify-between">
          <div class="flex items-center justify-between">
            <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Carico (PMC)</span>
            <span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300 font-semibold">PMC</span>
          </div>
          <div class="my-2 text-2xl font-bold font-mono text-gray-900 dark:text-white tabular-nums tracking-tight">${formatEur(Math.max(0, costBasis))}</div>
          <div class="flex items-center justify-between text-[11px] font-mono text-gray-400">
            <span>Costo carico</span>
            <span>Fiscale</span>
          </div>
        </div>
      `;
    },

    // 5. Total PnL
    pnl: (data) => {
      const t = data.totals || {};
      const pnl = Number(t.unrealizedPnl) || 0;
      const pct = Number(t.unrealizedPnlPercent) || 0;
      const isPos = pnl >= 0;
      return `
        <div class="h-full flex flex-col justify-between">
          <div class="flex items-center justify-between">
            <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">P&L Tot.</span>
            <span class="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold uppercase ${isPos ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20' : 'bg-rose-500/10 text-rose-700 dark:text-rose-400 border border-rose-500/20'}">
              ${formatPct(pct)}
            </span>
          </div>
          <div class="my-2 text-2xl font-bold font-mono tabular-nums tracking-tight ${isPos ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}">${formatEur(pnl)}</div>
          <div class="flex items-center justify-between text-[11px] font-mono text-gray-400">
            <span>Plus/Minus</span>
            <span>Titoli</span>
          </div>
        </div>
      `;
    },

    // 6. Performance & Net Worth History Chart
    performanceChart: (data) => {
      const isAgg = data.isAggregate;
      const subtitle = isAgg ? 'Tutti i conti' : (data.selectedPortfolio?.name || 'Conto');
      const timeframes = ['1M', '3M', '6M', '1Y', '3Y', '5Y', 'ALL'];

      const isCustom = Boolean(customHistoryRange && customHistoryRange.startDate && customHistoryRange.endDate);
      const tfButtons = timeframes.map(tf => `
        <button type="button"
          class="perf-tf-btn px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-md text-[10px] font-mono font-medium transition shrink-0 ${!isCustom && activeHistoryRange === tf ? 'bg-emerald-600 text-white font-bold shadow-xs' : 'text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white bg-gray-100 dark:bg-white/5'}"
          data-perf-range="${tf}">
          ${tf}
        </button>
      `).join('');

      return `
        <div class="h-full flex flex-col justify-between overflow-hidden">
          <!-- Top Row: Title & Badges Left, Controls Right -->
          <div class="flex items-center justify-between gap-1.5 pb-2 border-b border-gray-100 dark:border-white/5 shrink-0">
            <div class="flex items-center space-x-2 min-w-0">
              <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 shrink-0">Performance</span>
              ${renderTooltip("Grafico interattivo del portafoglio: visualizza patrimonio netto totale (NAV), rendimento percentuale cumulato o volatilità rolling a 20 giorni annualizzata, confrontabile con indici di mercato.", "Grafico Performance")}
              <span class="badge-profit text-[9px] sm:text-[10px] uppercase font-mono shrink-0">${isAgg ? 'Aggr.' : 'Conto'}</span>
              <span class="text-[10px] font-mono text-gray-400 truncate hidden xs:inline" title="${subtitle}">${subtitle}</span>
            </div>

            <!-- Controls: Metric Toggle + Recalculate -->
            <div class="flex items-center space-x-1.5 shrink-0">
              <!-- Metric Toggle -->
              <div class="inline-flex rounded-lg bg-gray-100 dark:bg-white/5 p-0.5 text-xs font-mono">
                <button type="button" data-perf-metric="NAV" class="perf-metric-btn px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-md transition text-[10px] sm:text-[11px] ${activeHistoryMetric === 'NAV' ? 'bg-white dark:bg-[#1f1f22] text-gray-900 dark:text-white font-bold shadow-xs' : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'}" title="Mostra valore totale del patrimonio in Euro nel tempo">
                  Valore
                </button>
                <button type="button" data-perf-metric="RETURN" class="perf-metric-btn px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-md transition text-[10px] sm:text-[11px] ${activeHistoryMetric === 'RETURN' ? 'bg-white dark:bg-[#1f1f22] text-gray-900 dark:text-white font-bold shadow-xs' : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'}" title="Mostra rendimento percentuale cumulato nel tempo">
                  Rendimento
                </button>
                <button type="button" data-perf-metric="VOLATILITY" class="perf-metric-btn px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-md transition text-[10px] sm:text-[11px] ${activeHistoryMetric === 'VOLATILITY' ? 'bg-white dark:bg-[#1f1f22] text-gray-900 dark:text-white font-bold shadow-xs' : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'}" title="Mostra curva di volatilità rolling a 20 giorni annualizzata confrontabile con benchmark">
                  Volatilità
                </button>
              </div>

              <!-- Recalculate Performance on Demand Button -->
              <button type="button" id="btn-recalculate-perf" data-action="recalculate-perf" title="Ricalcola e ricostruisci performance storica su richiesta" class="p-1 sm:px-2 sm:py-1 rounded-md text-[10px] sm:text-[11px] font-mono border border-gray-200 dark:border-white/10 bg-white dark:bg-[#1f1f22] text-gray-600 dark:text-gray-300 hover:text-emerald-600 dark:hover:text-emerald-400 hover:border-emerald-500/30 transition flex items-center space-x-1 shadow-xs cursor-pointer">
                <svg id="icon-recalc-perf" class="w-3.5 h-3.5 text-gray-400 hover:text-emerald-500 transition-transform" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
                <span class="hidden md:inline font-semibold">Ricalcola</span>
              </button>
            </div>
          </div>

          <!-- Comparison Bar: Benchmark Index & Asset Scope -->
          <div class="flex flex-wrap items-center justify-between gap-1 py-1 px-1.5 my-0.5 rounded-lg bg-gray-50/80 dark:bg-white/[0.02] border border-gray-100 dark:border-white/5 text-[10px] sm:text-[11px] font-mono shrink-0">
            <div class="flex items-center space-x-1.5 min-w-0">
              <span class="text-gray-400 font-semibold uppercase text-[9px] sm:text-[10px] shrink-0 flex items-center">
                Vs Indice:${renderTooltip("Seleziona un indice di mercato di riferimento (S&P 500, FTSE MIB, NASDAQ, ecc.) per confrontare rendimento, volatilità, Beta e correlazione.", "Benchmark di Mercato")}
              </span>
              <select id="perf-benchmark-select" class="bg-white dark:bg-[#18181b] border border-gray-200 dark:border-white/10 text-gray-800 dark:text-gray-200 rounded px-1.5 py-0.5 text-[10px] sm:text-[11px] font-mono outline-hidden cursor-pointer truncate max-w-[150px] sm:max-w-none">
                <option value="" ${!activePerfBenchmark ? 'selected' : ''}>Nessun confronto</option>
                <option value="^GSPC" ${activePerfBenchmark === '^GSPC' ? 'selected' : ''}>S&P 500 (^GSPC)</option>
                <option value="FTSEMIB.MI" ${activePerfBenchmark === 'FTSEMIB.MI' ? 'selected' : ''}>FTSE MIB (FTSEMIB.MI)</option>
                <option value="^IXIC" ${activePerfBenchmark === '^IXIC' ? 'selected' : ''}>NASDAQ (^IXIC)</option>
                <option value="^STOXX50E" ${activePerfBenchmark === '^STOXX50E' ? 'selected' : ''}>Euro Stoxx 50 (^STOXX50E)</option>
                <option value="^GDAXI" ${activePerfBenchmark === '^GDAXI' ? 'selected' : ''}>DAX 40 (^GDAXI)</option>
                <option value="^FTSE" ${activePerfBenchmark === '^FTSE' ? 'selected' : ''}>FTSE 100 (^FTSE)</option>
                <option value="BTC-EUR" ${activePerfBenchmark === 'BTC-EUR' ? 'selected' : ''}>Bitcoin (BTC-EUR)</option>
                <option value="GC=F" ${activePerfBenchmark === 'GC=F' ? 'selected' : ''}>Oro USD (GC=F)</option>
              </select>
            </div>

            <div id="perf-scope-container" class="flex items-center space-x-1.5 ${!activePerfBenchmark ? 'opacity-40 pointer-events-none' : ''}">
              <span class="text-gray-400 font-semibold uppercase text-[9px] sm:text-[10px] shrink-0 flex items-center">
                Asset:${renderTooltip("Ambito del portafoglio da confrontare: 'Solo Azionario' (azioni + ETF azionari) oppure 'Intero Portafoglio' (tutti i titoli escludendo la sola liquidità liquida).", "Ambito di Confronto")}
              </span>
              <select id="perf-scope-select" class="bg-white dark:bg-[#18181b] border border-gray-200 dark:border-white/10 text-gray-800 dark:text-gray-200 rounded px-1.5 py-0.5 text-[10px] sm:text-[11px] font-mono outline-hidden cursor-pointer" ${!activePerfBenchmark ? 'disabled' : ''}>
                <option value="equity_only" ${activePerfScope === 'equity_only' ? 'selected' : ''}>Solo Azionario (Azioni + ETF)</option>
                <option value="all_no_liquidity" ${activePerfScope === 'all_no_liquidity' ? 'selected' : ''}>Intero Portafoglio (escl. Liq.)</option>
              </select>
            </div>
          </div>

          <!-- Dynamic Volatility & Risk Comparison Box (Populated when benchmark is selected or in Volatility mode) -->
          <div id="perf-volatility-box" class="hidden"></div>

          <!-- Middle Row: Timeframe Pills & Range Info -->
          <div class="flex items-center justify-between gap-1 py-1.5 shrink-0 overflow-hidden">
            <div class="flex items-center space-x-1 overflow-x-auto no-scrollbar py-0.5">
              <button type="button" id="btn-reset-perf-range" data-action="reset-perf-range" title="Ripristina intervallo predefinito (o doppio clic sul grafico)" class="${isCustom ? '' : 'hidden '}px-2 py-0.5 sm:py-1 rounded-md text-[10px] font-mono font-bold bg-sky-600 text-white hover:bg-sky-700 transition shrink-0 flex items-center space-x-1 cursor-pointer shadow-xs">
                <span id="perf-custom-range-lbl">${isCustom ? `${customHistoryRange.startDate} → ${customHistoryRange.endDate}` : ''}</span>
                <span>✕</span>
              </button>
              ${tfButtons}
            </div>
            <div class="text-[10px] sm:text-[11px] font-mono text-gray-400 shrink-0 text-right">
              <span id="perf-display-range-lbl">Per.: ${isCustom ? 'Pers.' : activeHistoryRange}</span>
            </div>
          </div>

          <!-- Dynamic Key Metric Bar -->
          <div class="flex items-center justify-between px-0.5 pb-1.5 shrink-0">
            <div class="flex items-baseline space-x-2 min-w-0">
              <span id="perf-display-val" class="text-xl sm:text-2xl font-bold font-mono text-gray-900 dark:text-white tabular-nums tracking-tight">--</span>
              <span id="perf-display-badge" class="badge-profit text-[10px] sm:text-xs font-mono font-semibold truncate">--</span>
            </div>
            <div class="flex items-center space-x-2 shrink-0">
              <span id="perf-display-vol" class="text-[10px] sm:text-[11px] font-mono text-gray-400 shrink-0 hidden">Vol: --</span>
              <span id="perf-display-dd" class="text-[10px] sm:text-[11px] font-mono text-gray-400 shrink-0">Max DD: --</span>
            </div>
          </div>

          <!-- Chart Area: Fills all remaining vertical space cleanly -->
          <div class="flex-1 relative w-full min-h-[170px] sm:min-h-[200px] overflow-hidden">
            <canvas id="chart-performance" class="block w-full h-full"></canvas>
            <div id="chart-perf-loading" class="hidden absolute inset-0 bg-white/50 dark:bg-black/40 backdrop-blur-xs flex items-center justify-center text-xs font-mono text-gray-500">
              Caricamento...
            </div>
          </div>
        </div>
      `;
    },

    // 6b. Weekly Gains Green/Red Bar Chart (Default: Last 8 Weeks)
    weeklyGains: (data) => {
      const isAgg = data.isAggregate;
      const subtitle = isAgg ? 'Tutti i conti' : (data.selectedPortfolio?.name || 'Conto');
      const weekOptions = [4, 8, 12, 26, 52];

      const weekButtons = weekOptions.map(w => `
        <button type="button"
          class="weekly-weeks-btn px-2 py-0.5 rounded-md text-[10px] font-mono font-medium transition shrink-0 cursor-pointer ${activeWeeklyGainsWeeks === w ? 'bg-emerald-600 text-white font-bold shadow-xs' : 'text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white bg-gray-100 dark:bg-white/5'}"
          data-weekly-weeks="${w}">
          ${w}S
        </button>
      `).join('');

      return `
        <div class="h-full flex flex-col justify-between overflow-hidden">
          <div class="flex flex-wrap items-center justify-between gap-1.5 pb-2 border-b border-gray-100 dark:border-white/5 shrink-0">
            <div class="flex items-center space-x-2 min-w-0">
              <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 shrink-0">Gain Settimanali</span>
              ${renderTooltip("Grafico a colonne verde/rosso del guadagno o perdita netta settimana per settimana (Lun–Ven, al netto di depositi e prelievi), ordinato con la settimana più recente a sinistra. Predefinito: ultime 8 settimane.", "Gain Settimanali (Lun–Ven)")}
              <span class="badge-profit text-[9px] sm:text-[10px] uppercase font-mono shrink-0">${isAgg ? 'Aggr.' : 'Conto'}</span>
              <span class="text-[10px] font-mono text-gray-400 truncate hidden sm:inline" title="${subtitle}">${subtitle}</span>
            </div>

            <div class="flex items-center space-x-1 shrink-0 overflow-x-auto">
              ${weekButtons}
            </div>
          </div>

          <div class="flex items-center justify-between gap-2 py-1.5 px-0.5 shrink-0 text-xs font-mono">
            <div class="flex items-baseline space-x-2 min-w-0">
              <span id="weekly-gains-total-val" class="text-lg sm:text-xl font-bold font-mono text-gray-900 dark:text-white tabular-nums tracking-tight">--</span>
              <span id="weekly-gains-summary-badge" class="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-gray-100 dark:bg-white/10 text-gray-500 dark:text-gray-400 truncate">--</span>
            </div>
            <div id="weekly-gains-best-worst" class="text-[10px] sm:text-[11px] font-mono text-gray-400 truncate text-right">
              Ultime ${activeWeeklyGainsWeeks} settimane
            </div>
          </div>

          <div class="flex-1 relative w-full min-h-[150px] overflow-hidden">
            <canvas id="chart-weekly-gains" class="block w-full h-full"></canvas>
            <div id="chart-weekly-gains-loading" class="hidden absolute inset-0 bg-white/50 dark:bg-black/40 backdrop-blur-xs flex items-center justify-center text-xs font-mono text-gray-500">
              Caricamento...
            </div>
            <div id="weekly-gains-empty" class="hidden absolute inset-0 flex items-center justify-center text-xs font-mono text-gray-400 text-center px-4">
              Dati storici insufficienti per calcolare i gain settimanali.
            </div>
          </div>
        </div>
      `;
    },

    // 7. Accounts / Brokers Donut
    accounts: (data) => `
      <div class="h-full flex flex-col">
        <div class="flex items-center justify-between mb-2">
          <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Conti</span>
          <span class="text-[10px] font-mono text-gray-400">${data.isAggregate ? 'Ripart.' : 'Asset/Cash'}</span>
        </div>
        <div class="flex-1 relative min-h-[140px]">
          <canvas id="chart-accounts"></canvas>
        </div>
      </div>
    `,

    // 7. Asset Classes Donut
    classes: () => `
      <div class="h-full flex flex-col">
        <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-2">Asset Class</span>
        <div class="flex-1 relative min-h-[140px]">
          <canvas id="chart-classes"></canvas>
        </div>
      </div>
    `,

    // 8. Geographic Regions Donut
    regions: () => `
      <div class="h-full flex flex-col">
        <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-2">Aree Geo</span>
        <div class="flex-1 relative min-h-[140px]">
          <canvas id="chart-regions"></canvas>
        </div>
      </div>
    `,

    // 9. GICS 11 Sectors
    sectors: () => `
      <div class="h-full flex flex-col">
        <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-2">Settori</span>
        <div class="flex-1 relative min-h-[140px]">
          <canvas id="chart-sectors"></canvas>
        </div>
      </div>
    `,

    // 10. Portfolio Composition Asset Cards
    composition: (data) => {
      const holdings = data.activeHoldings || [];
      const totalNav = data.totals?.totalValue || 1;

      // Sort holdings: active/open holdings first, closed/inactive holdings at the end!
      // Within each category, sort according to activeCompositionSort
      const sortedHoldings = [...holdings];
      sortedHoldings.sort((a, b) => {
        const aClosed = isAssetMarketClosed(a);
        const bClosed = isAssetMarketClosed(b);

        // Put closed markets at the end of the active sort order!
        if (!aClosed && bClosed) return -1;
        if (aClosed && !bClosed) return 1;

        const aDayPct = Number(a.changePercent !== undefined ? a.changePercent : (a.change24h || 0)) || 0;
        const bDayPct = Number(b.changePercent !== undefined ? b.changePercent : (b.change24h || 0)) || 0;

        switch (activeCompositionSort) {
          case 'day_desc':
            return bDayPct - aDayPct;
          case 'day_asc':
            return aDayPct - bDayPct;
          case 'weight_desc':
            return (b.weight || b.marketValue || 0) - (a.weight || a.marketValue || 0);
          case 'ticker_asc':
            return (a.ticker || '').localeCompare(b.ticker || '');
          case 'tot_desc':
            return (b.unrealizedPnlPercent || 0) - (a.unrealizedPnlPercent || 0);
          default:
            return bDayPct - aDayPct;
        }
      });

      const closedCount = sortedHoldings.filter(h => isAssetMarketClosed(h)).length;

      const periods = ['1M', '3M', '6M', '8M', '1Y', '3Y', '5Y'];

      const periodButtons = periods.map(p => `
        <button type="button"
          class="px-2 py-0.5 rounded transition text-[10px] font-mono ${activeSparklinePeriod === p ? 'bg-white dark:bg-white/10 text-gray-900 dark:text-white font-bold shadow-xs' : 'text-gray-400 hover:text-gray-800 dark:hover:text-gray-200'}"
          data-sparkline-period="${p}">
          ${p}
        </button>
      `).join('');

      return `
        <div class="h-full flex flex-col">
          <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div class="flex items-center space-x-2">
              <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Composizione</span>
              <span class="text-xs font-mono text-gray-400">${sortedHoldings.length} pos.</span>
              ${closedCount > 0 ? `
                <span class="text-[10px] font-mono px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-700 dark:text-amber-400 font-semibold border border-amber-500/20" title="${closedCount} titoli in mercati chiusi o senza contrattazioni negli ultimi 5m (posizionati a fine elenco)">
                  ${closedCount} Chiusi
                </span>
              ` : `
                <span class="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 font-semibold border border-emerald-500/20" title="Tutti i mercati dei titoli sono aperti">
                  Tutti Aperti
                </span>
              `}
            </div>

            <!-- Controls: Sort Selector + Timeframe Selector -->
            <div class="flex flex-wrap items-center gap-2">
              <!-- Sort Selector -->
              <div class="flex items-center space-x-1">
                <span class="text-[10px] font-mono text-gray-400 hidden sm:inline">Ordina:</span>
                <div class="inline-flex rounded-lg bg-gray-100 dark:bg-white/5 p-0.5 text-[10px] font-mono border border-gray-200/60 dark:border-white/5">
                  <button type="button" data-comp-sort="day_desc"
                    class="px-2 py-0.5 rounded transition ${activeCompositionSort === 'day_desc' ? 'bg-white dark:bg-white/10 text-emerald-600 dark:text-emerald-400 font-bold shadow-xs' : 'text-gray-400 hover:text-gray-800 dark:hover:text-gray-200'}"
                    title="Ordina per variazione % giornaliera (migliori in alto)">
                    DAY ▼
                  </button>
                  <button type="button" data-comp-sort="day_asc"
                    class="px-2 py-0.5 rounded transition ${activeCompositionSort === 'day_asc' ? 'bg-white dark:bg-white/10 text-rose-600 dark:text-rose-400 font-bold shadow-xs' : 'text-gray-400 hover:text-gray-800 dark:hover:text-gray-200'}"
                    title="Ordina per variazione % giornaliera (peggiori in alto)">
                    DAY ▲
                  </button>
                  <button type="button" data-comp-sort="weight_desc"
                    class="px-2 py-0.5 rounded transition ${activeCompositionSort === 'weight_desc' ? 'bg-white dark:bg-white/10 text-gray-900 dark:text-white font-bold shadow-xs' : 'text-gray-400 hover:text-gray-800 dark:hover:text-gray-200'}"
                    title="Ordina per peso nel portafoglio">
                    Peso
                  </button>
                  <button type="button" data-comp-sort="ticker_asc"
                    class="px-2 py-0.5 rounded transition ${activeCompositionSort === 'ticker_asc' ? 'bg-white dark:bg-white/10 text-gray-900 dark:text-white font-bold shadow-xs' : 'text-gray-400 hover:text-gray-800 dark:hover:text-gray-200'}"
                    title="Ordina alfabeticamente per Ticker">
                    A-Z
                  </button>
                </div>
              </div>

              <!-- Timeframe selector with 3M default -->
              <div class="flex items-center space-x-0.5 bg-gray-100 dark:bg-white/5 p-0.5 rounded-lg border border-gray-200/60 dark:border-white/5" title="Seleziona orizzonte temporale del mini grafico storico">
                ${periodButtons}
              </div>
            </div>
          </div>

          <div class="flex-1 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5 p-1.5 no-scrollbar">
            ${sortedHoldings.map((h, idx) => {
              const bgCol = PASTEL_COLORS[idx % PASTEL_COLORS.length];
              const weightPct = (h.marketValue / totalNav) * 100;
              const curr = (h.currency || 'EUR').toUpperCase();
              const isNonEur = curr !== 'EUR';
              const isUSD = curr === 'USD';
              const statusInfo = getAssetMarketStatusInfo(h);
              const isClosed = statusInfo.isClosed;

              // Sparkline mini chart
              const sparkData = generateSparklineData(h.sparkline, activeSparklinePeriod, h.ticker, h);

              // DAY Variation: strictly 0 if holding has not traded in today's regular session, unless in pre-market
              const isToday = isHoldingQuotedToday(h);
              const preInfo = getHoldingPreMarketInfo(h);
              const isPre = isClosed && preInfo.hasPreMarket;

              let dayPct = 0;
              let dayNative = 0;
              let dayEur = 0;

              if (isToday && !isClosed) {
                dayPct = Number(h.changePercent !== undefined ? h.changePercent : (h.change24h || 0)) || 0;
                dayNative = h.dayPnlNative !== undefined ? h.dayPnlNative : ((Number(h.changeValue) || 0) * (Number(h.quantity) || 0));
                if (h.dayPnlEur !== undefined && h.dayPnlEur !== null && !isNaN(h.dayPnlEur)) {
                  dayEur = Number(h.dayPnlEur);
                } else if (h.changeValue && h.quantity) {
                  dayEur = Number(h.changeValue) * Number(h.quantity);
                } else if (dayPct !== 0 && h.marketValue) {
                  dayEur = h.marketValue - (h.marketValue / (1 + (dayPct / 100)));
                }
              } else if (isPre) {
                dayPct = preInfo.changePercent;
                dayNative = preInfo.pnlNative;
                dayEur = preInfo.pnlEur;
              }

              const isDayPos = dayPct >= 0;

              // Dynamic gradient background style for open markets / pre-market, or grey background when market is closed without pre-market
              const dayStyle = isPre ? getDayVarCardStyle(dayPct, false) : getDayVarCardStyle(dayPct, isClosed);

              // Complessiva (Total P&L) Variation
              const totPct = Number(isNonEur && h.unrealizedPnlPercentNative !== undefined ? h.unrealizedPnlPercentNative : h.unrealizedPnlPercent) || 0;
              const totNative = isNonEur && h.unrealizedPnlNative !== undefined ? h.unrealizedPnlNative : Number(h.unrealizedPnl || 0);
              const totEur = Number(h.unrealizedPnl || 0);
              const isTotPos = totPct >= 0;

              // Native currency formatters (thousands abbreviated with k)
              const fmtNative = (v) => {
                const num = Number(v) || 0;
                const abs = Math.abs(num);
                const sign = num < 0 ? '-' : '';
                if (abs >= 1000) {
                  return `${sign}${(abs / 1000).toFixed(1).replace('.', ',')}k`;
                }
                const s = Math.round(abs).toLocaleString('it-IT');
                return isUSD ? `${sign}${s} USD` : (isNonEur ? `${sign}${s} ${curr}` : `${sign}€ ${s}`);
              };

              const fmtNativeSigned = (v) => {
                const num = Number(v) || 0;
                const abs = Math.abs(num);
                const sign = num > 0 ? '+' : (num < 0 ? '-' : '');
                if (abs >= 1000) {
                  return `${sign}${(abs / 1000).toFixed(1).replace('.', ',')}k`;
                }
                const s = Math.abs(Math.round(num)).toLocaleString('it-IT');
                return isUSD ? `${sign}${s} USD` : (isNonEur ? `${sign}${s} ${curr}` : `${sign}€ ${s}`);
              };

              const displayMv = isNonEur && h.marketValueNative !== undefined ? h.marketValueNative : h.marketValue;
              const displayPrice = isPre ? preInfo.price : (isNonEur && h.currentPriceNative !== undefined ? h.currentPriceNative : h.currentPrice);

              return `
                <div class="pt-5 pb-4 px-5 rounded-2xl border ${isClosed ? 'border-amber-400/40 dark:border-amber-500/30 bg-amber-50/[0.12] dark:bg-[#1a1917]' : 'border-gray-200/70 dark:border-white/10 bg-white dark:bg-[#18181a]'} flex flex-col justify-between transition hover:shadow-xl hover:border-emerald-500/60 dark:hover:border-emerald-500/60 shadow-sm cursor-pointer group"
                     style="border-top: 3px solid ${isClosed ? '#f59e0b' : bgCol};"
                     data-open-asset="${h.ticker}">
                  <!-- Header Titolo con Ticker, Tipo, Valuta nativa, Stato Mercato e Info ↗ -->
                  <div class="space-y-1.5 mb-1">
                    <div class="flex items-center justify-between">
                      <div class="flex items-center space-x-1.5 truncate">
                        <span class="font-bold font-mono text-xs sm:text-sm text-gray-900 dark:text-white tracking-tight group-hover:text-emerald-600 dark:group-hover:text-emerald-400 transition-colors">${h.ticker}</span>
                        <span class="text-[9px] font-mono px-1.5 py-0.5 rounded bg-gray-100 dark:bg-white/10 text-gray-500 dark:text-gray-400 font-semibold uppercase">${formatAssetTypeBadgeLabel(h.type, h.ticker)}</span>
                        ${((h.type === 'EQUITY' || h.type === 'STOCK') && h.equityCategory) ? (() => {
                          const m = {
                            DIFENSIVO: 'bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/30',
                            GROWTH: 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30',
                            VALUE: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
                            FINANCIAL_SERVICES: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/30',
                            GARP_QUALITY: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
                            CICLICO: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30'
                          }[h.equityCategory] || 'bg-gray-100 text-gray-500 border-gray-300';
                          const lbl = h.equityCategory === 'FINANCIAL_SERVICES'
                            ? 'Financial'
                            : (h.equityCategory === 'GARP_QUALITY'
                              ? 'GARP'
                              : (h.equityCategory.charAt(0) + h.equityCategory.slice(1).toLowerCase()));
                          return `<span class="text-[9px] font-mono px-1.5 py-0.5 rounded font-bold border ${m}" title="Categoria azionaria: ${lbl}">${lbl}</span>`;
                        })() : ''}
                        ${isNonEur ? `<span class="text-[9px] font-mono px-1.5 py-0.5 rounded font-bold ${isUSD ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20' : 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20'}">${curr}</span>` : ''}
                        ${isPre ? `
                          <span class="inline-flex items-center space-x-1 px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30 shrink-0" title="${statusInfo.reason}">
                            <span class="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse"></span>
                            <span>PRE-MKT</span>
                          </span>
                        ` : (isClosed ? `
                          <span class="inline-flex items-center space-x-1 px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30 shrink-0" title="${statusInfo.reason}">
                            <span class="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                            <span>CHIUSO</span>
                          </span>
                        ` : `
                          <span class="inline-flex items-center space-x-1 px-1.5 py-0.5 rounded text-[9px] font-mono font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20 shrink-0" title="${statusInfo.reason}">
                            <span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                            <span>LIVE</span>
                          </span>
                        `)}
                      </div>
                      <div class="flex items-center space-x-1 shrink-0">
                        <span class="text-[9px] font-mono px-1.5 py-0.5 rounded bg-gray-100 dark:bg-white/10 text-gray-400 group-hover:text-emerald-600 dark:group-hover:text-emerald-400 group-hover:bg-emerald-50 dark:group-hover:bg-emerald-950/40 transition flex items-center space-x-0.5" title="Espandi scheda dettagliata asset">
                          <span>Info</span>
                          <span>↗</span>
                        </span>
                        <span class="text-[10px] font-mono px-2 py-0.5 rounded-full bg-gray-100 dark:bg-white/10 font-bold text-gray-700 dark:text-gray-300">${weightPct.toFixed(1)}%</span>
                      </div>
                    </div>
                    <div class="text-xs text-gray-500 dark:text-gray-400 truncate" title="${h.name}">${h.name}</div>
                    
                    <!-- Valore & Prezzo (in USD per titoli nativi USD) -->
                    <div class="flex items-baseline justify-between pt-1 text-xs font-mono">
                      <div>
                        <span class="text-sm sm:text-base font-bold text-gray-900 dark:text-white tabular-nums">${fmtNative(displayMv)}</span>
                        ${isNonEur ? `<span class="text-[10px] text-gray-400 block sm:inline sm:ml-1 tabular-nums">(≈ ${formatEur(h.marketValue)})</span>` : ''}
                      </div>
                      <div class="text-right">
                        <span class="text-xs ${isPre ? 'text-amber-600 dark:text-amber-400 font-bold' : 'text-gray-400'} tabular-nums" ${isPre ? `title="Pre-Market: ${fmtNative(preInfo.price)} (Chiusura prec: ${fmtNative(h.currentPriceNative || h.currentPrice)})"` : ''}>${fmtNative(displayPrice)}${isPre ? ' (PRE)' : ''}</span>
                      </div>
                    </div>
                  </div>

                  <!-- Mini Grafico Storico -->
                  <div class="my-3 pt-2 border-t border-gray-100 dark:border-white/5">
                    <div class="flex items-center justify-between text-[10px] font-mono text-gray-400 mb-1.5">
                      <span>Trend ${activeSparklinePeriod}</span>
                      <span class="${sparkData.periodPct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'} font-semibold tabular-nums">
                        ${formatPct(sparkData.periodPct)}
                      </span>
                    </div>
                    <div class="w-full">
                      ${sparkData.svg}
                    </div>
                  </div>

                  <!-- Sotto: Variazione DAY con gradiente dinamico verde-rosso e Variazione Complessiva -->
                  <div class="pt-2.5 border-t border-gray-100 dark:border-white/5 grid grid-cols-2 gap-2 text-xs font-mono tabular-nums">
                    <div class="p-2 sm:p-2.5 rounded-xl border transition-all shadow-2xs"
                         style="${dayStyle.style}">
                      <div class="text-[9px] uppercase tracking-wider ${dayStyle.titleCls} flex items-center justify-between">
                        <span>DAY</span>
                        ${isPre ? `<span class="text-[8px] font-bold text-amber-600 dark:text-amber-400">PRE-MKT</span>` : (isClosed ? `<span class="text-[8px] font-bold text-amber-600 dark:text-amber-400">CHIUSO</span>` : `<span class="text-[8px] font-semibold text-emerald-600 dark:text-emerald-400">LIVE</span>`)}
                      </div>
                      <div class="text-[11px] leading-tight mt-0.5 ${dayStyle.valCls}">
                        ${formatPct(dayPct)}
                      </div>
                      <div class="text-[10px] ${dayStyle.subCls}">
                        ${isNonEur ? fmtNativeSigned(dayNative) : formatEurSigned(dayEur)}
                      </div>
                    </div>

                    <div class="p-2 sm:p-2.5 rounded-xl bg-gray-50 dark:bg-white/[0.03] border border-gray-100 dark:border-white/5">
                      <div class="text-[9px] font-bold uppercase text-gray-400 tracking-wider">Totale</div>
                      <div class="text-[11px] font-bold ${isTotPos ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'} leading-tight mt-0.5">
                        ${formatPct(totPct)}
                      </div>
                      <div class="text-[10px] ${isTotPos ? 'text-emerald-600/80 dark:text-emerald-400/80' : 'text-rose-600/80 dark:text-rose-400/80'}">
                        ${isNonEur ? fmtNativeSigned(totNative) : formatEurSigned(totEur)}
                      </div>
                    </div>
                  </div>
                </div>
              `;
            }).join('') || '<div class="col-span-full text-center py-12 text-xs text-gray-400 font-mono">Nessun titolo in portafoglio. Aggiungi il tuo primo movimento!</div>'}
          </div>
        </div>
      `;
    },

    // 10b. Titoli Compatti (Var. Day in 1 Sola Riga per Asset)
    holdingsCompact: (data) => {
      const holdings = data.activeHoldings || [];
      if (holdings.length === 0) {
        return `
          <div class="h-full flex flex-col items-center justify-center p-6 text-center">
            <span class="text-xs font-mono text-gray-400">Nessun titolo in portafoglio</span>
          </div>
        `;
      }

      const totalNav = data.totals?.totalValue || 1;
      const sortedHoldings = [...holdings];
      const closedCount = sortedHoldings.filter(h => !isHoldingQuotedToday(h)).length;

      sortedHoldings.sort((a, b) => {
        const aPre = getHoldingPreMarketInfo(a);
        const bPre = getHoldingPreMarketInfo(b);
        const aClosed = !isHoldingQuotedToday(a) && !aPre.hasPreMarket;
        const bClosed = !isHoldingQuotedToday(b) && !bPre.hasPreMarket;
        const aIsToday = isHoldingQuotedToday(a) || aPre.hasPreMarket;
        const bIsToday = isHoldingQuotedToday(b) || bPre.hasPreMarket;

        // In day sorts, open and pre-market/today-quoted assets come first
        if (activeCompactSort === 'day_desc' || activeCompactSort === 'day_asc') {
          const aActive = (aIsToday && !aClosed) || aPre.hasPreMarket;
          const bActive = (bIsToday && !bClosed) || bPre.hasPreMarket;
          if (aActive && !bActive) return -1;
          if (!aActive && bActive) return 1;

          const aDayPct = aPre.hasPreMarket ? aPre.changePercent : (aActive ? (Number(a.changePercent) || 0) : 0);
          const bDayPct = bPre.hasPreMarket ? bPre.changePercent : (bActive ? (Number(b.changePercent) || 0) : 0);
          if (activeCompactSort === 'day_desc') {
            if (bDayPct !== aDayPct) return bDayPct - aDayPct;
            const aVal = aPre.hasPreMarket ? aPre.pnlEur : (Number(a.dayPnlEur) || 0);
            const bVal = bPre.hasPreMarket ? bPre.pnlEur : (Number(b.dayPnlEur) || 0);
            return bVal - aVal;
          } else {
            if (aDayPct !== bDayPct) return aDayPct - bDayPct;
            const aVal = aPre.hasPreMarket ? aPre.pnlEur : (Number(a.dayPnlEur) || 0);
            const bVal = bPre.hasPreMarket ? bPre.pnlEur : (Number(b.dayPnlEur) || 0);
            return aVal - bVal;
          }
        }

        if (activeCompactSort === 'value_desc') {
          return (Number(b.marketValue) || 0) - (Number(a.marketValue) || 0);
        }

        if (activeCompactSort === 'ticker_asc') {
          return (a.ticker || '').localeCompare(b.ticker || '');
        }

        return 0;
      });

      return `
        <div class="h-full flex flex-col justify-between select-none">
          <!-- Header compatto con contatore e filtri ordinamento -->
          <div class="flex flex-wrap items-center justify-between gap-1.5 pb-2.5 border-b border-gray-100 dark:border-white/5 shrink-0">
            <div class="flex items-center space-x-2 min-w-0">
              <span class="text-xs sm:text-sm font-bold font-mono tracking-wider text-gray-800 dark:text-gray-100 uppercase truncate">
                Titoli (Var. Day)
              </span>
              <span class="text-[10px] font-mono px-2 py-0.5 rounded-full bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300 font-semibold shrink-0">
                ${sortedHoldings.length} ${closedCount > 0 ? `<span class="text-amber-600 dark:text-amber-400">(${closedCount} chiusi)</span>` : ''}
              </span>
            </div>

            <!-- Bottoni Ordinamento -->
            <div class="inline-flex p-0.5 rounded-lg bg-gray-100 dark:bg-white/5 border border-gray-200/60 dark:border-white/10 text-[10px] font-mono shrink-0">
              <button type="button" data-compact-sort="day_desc"
                class="px-2 py-0.5 rounded transition ${activeCompactSort === 'day_desc' ? 'bg-white dark:bg-white/15 text-gray-900 dark:text-white font-bold shadow-xs' : 'text-gray-400 hover:text-gray-700 dark:hover:text-gray-300'}"
                title="Ordina per variazione giornaliera migliore (1D)">
                Day ▼
              </button>
              <button type="button" data-compact-sort="day_asc"
                class="px-2 py-0.5 rounded transition ${activeCompactSort === 'day_asc' ? 'bg-white dark:bg-white/15 text-gray-900 dark:text-white font-bold shadow-xs' : 'text-gray-400 hover:text-gray-700 dark:hover:text-gray-300'}"
                title="Ordina per variazione giornaliera peggiore (1D)">
                Day ▲
              </button>
              <button type="button" data-compact-sort="value_desc"
                class="px-2 py-0.5 rounded transition ${activeCompactSort === 'value_desc' ? 'bg-white dark:bg-white/15 text-gray-900 dark:text-white font-bold shadow-xs' : 'text-gray-400 hover:text-gray-700 dark:hover:text-gray-300'}"
                title="Ordina per controvalore totale">
                Valore
              </button>
              <button type="button" data-compact-sort="ticker_asc"
                class="px-2 py-0.5 rounded transition ${activeCompactSort === 'ticker_asc' ? 'bg-white dark:bg-white/15 text-gray-900 dark:text-white font-bold shadow-xs' : 'text-gray-400 hover:text-gray-700 dark:hover:text-gray-300'}"
                title="Ordina alfabeticamente A-Z">
                A-Z
              </button>
            </div>
          </div>

          <!-- Intestazione colonne a 4 sezioni (1 riga) -->
          <div class="px-2 py-1.5 bg-gray-50/80 dark:bg-[#18181b] border-b border-gray-200/60 dark:border-white/5 text-[10px] sm:text-[11px] font-extrabold font-mono text-gray-500 uppercase tracking-wider shrink-0"
               style="display: grid; grid-template-columns: 1.15fr 1.15fr 1.05fr 1.25fr; align-items: center;">
            <div class="text-left pl-0.5">TICKER</div>
            <div class="text-right">PREZZO</div>
            <div class="text-right pr-1">% DAY</div>
            <div class="text-right pr-0.5">Δ VALORE</div>
          </div>

          <!-- Lista Titoli in Singola Riga -->
          <div class="flex-1 overflow-y-auto divide-y divide-gray-100 dark:divide-white/5 no-scrollbar">
            ${sortedHoldings.map(h => {
              const isToday = isHoldingQuotedToday(h);
              const isClosed = !isToday;
              const preInfo = getHoldingPreMarketInfo(h);
              const isPre = isClosed && preInfo.hasPreMarket;
              const isMarketClosed = isAssetMarketClosed(h);
              const isNonEur = h.currency && h.currency !== 'EUR';
              const currSym = h.currency === 'USD' ? '$' : (h.currency === 'EUR' ? '€' : (h.currency || '€'));

              let rawPrice = Number(isNonEur && h.currentPriceNative !== undefined ? h.currentPriceNative : h.currentPrice) || 0;
              if (isPre) {
                rawPrice = preInfo.price;
              }
              const priceStr = rawPrice.toLocaleString('it-IT', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2
              }) + ' ' + currSym;

              let dayVal = 0;
              let dayPct = 0;
              if (isToday && !isClosed) {
                const rawDay = isNonEur && h.dayPnlNative !== undefined ? h.dayPnlNative : h.dayPnlEur;
                if (rawDay !== undefined && rawDay !== null && !isNaN(rawDay)) {
                  dayVal = Number(rawDay);
                } else if (h.changeValue && h.quantity) {
                  dayVal = Number(h.changeValue) * Number(h.quantity);
                }
                dayPct = (Number(h.changePercent) || 0);
              } else if (isPre) {
                dayVal = isNonEur ? preInfo.pnlNative : preInfo.pnlEur;
                dayPct = preInfo.changePercent;
              }

              let pctBadgeHtml = '';
              if (isPre) {
                const preSign = dayPct > 0 ? '+' : '';
                const preBg = dayPct > 0 ? '#DCFCE7' : (dayPct < 0 ? '#FFE4E6' : '#FEF3C7');
                const preCol = dayPct > 0 ? '#15803D' : (dayPct < 0 ? '#BE123C' : '#B45309');
                const preBorder = dayPct > 0 ? '#86EFAC' : (dayPct < 0 ? '#FDA4AF' : '#FCD34D');
                pctBadgeHtml = `
                  <span class="inline-flex items-center space-x-1 px-1.5 py-0.5 rounded-md font-bold font-mono text-[9px] sm:text-[10px] tabular-nums border"
                        style="background-color: ${preBg}; color: ${preCol}; border-color: ${preBorder};"
                        title="Pre-Market Live: ${preSign}${dayPct.toFixed(2).replace('.', ',')}%">
                    <span class="opacity-80">PRE</span>
                    <span>${preSign}${dayPct.toFixed(2).replace('.', ',')}%</span>
                  </span>
                `;
              } else if (isClosed) {
                pctBadgeHtml = `
                  <span class="inline-flex items-center justify-center px-1.5 py-0.5 rounded-md font-bold font-mono text-[10px] sm:text-[11px] tracking-wide uppercase" style="background-color: #E2E8F0; color: #475569;">
                    CHIUSO
                  </span>
                `;
              } else if (Math.abs(dayPct) < 0.0001) {
                pctBadgeHtml = `
                  <span class="inline-flex items-center justify-center px-1.5 py-0.5 rounded-md font-bold font-mono text-[10px] sm:text-[11px] tabular-nums" style="background-color: #F1F5F9; color: #334155;">
                    0,00%
                  </span>
                `;
              } else if (dayPct > 0) {
                pctBadgeHtml = `
                  <span class="inline-flex items-center justify-center px-1.5 py-0.5 rounded-md font-bold font-mono text-[10px] sm:text-[11px] tabular-nums" style="background-color: #DCFCE7; color: #15803D;">
                    +${dayPct.toFixed(2).replace('.', ',')}%
                  </span>
                `;
              } else {
                pctBadgeHtml = `
                  <span class="inline-flex items-center justify-center px-1.5 py-0.5 rounded-md font-bold font-mono text-[10px] sm:text-[11px] tabular-nums" style="background-color: #FFE4E6; color: #BE123C;">
                    ${dayPct.toFixed(2).replace('.', ',')}%
                  </span>
                `;
              }

              let valGiornoHtml = '';
              const absDayVal = Math.abs(dayVal);
              let formattedDayVal = '';
              if (absDayVal >= 1000) {
                formattedDayVal = (absDayVal / 1000).toFixed(1).replace('.', ',') + 'k';
              } else {
                formattedDayVal = Math.abs(Math.round(dayVal)).toLocaleString('it-IT') + ' ' + currSym;
              }

              if (!isPre && (isClosed || (isToday && Math.abs(dayVal) < 0.001))) {
                valGiornoHtml = `
                  <span class="text-right font-extrabold font-mono text-xs sm:text-sm tabular-nums" style="color: #64748B;">
                    0 ${currSym}
                  </span>
                `;
              } else if (dayVal > 0) {
                valGiornoHtml = `
                  <span class="text-right font-extrabold font-mono text-xs sm:text-sm tabular-nums" style="color: #15803D;" ${isPre ? `title="Pre-Market: +${formattedDayVal}"` : ''}>
                    +${formattedDayVal}
                  </span>
                `;
              } else if (dayVal < 0) {
                valGiornoHtml = `
                  <span class="text-right font-extrabold font-mono text-xs sm:text-sm tabular-nums" style="color: #BE123C;" ${isPre ? `title="Pre-Market: -${formattedDayVal}"` : ''}>
                    -${formattedDayVal}
                  </span>
                `;
              } else {
                valGiornoHtml = `
                  <span class="text-right font-extrabold font-mono text-xs sm:text-sm tabular-nums" style="color: #64748B;">
                    0 ${currSym}
                  </span>
                `;
              }

              return `
                <div class="px-2 py-2 hover:bg-gray-50/70 dark:hover:bg-white/5 transition cursor-pointer select-none"
                     style="display: grid; grid-template-columns: 1.15fr 1.15fr 1.05fr 1.25fr; align-items: center;"
                     data-open-asset="${h.ticker}">
                  <!-- Ticker + Dot / Closed / Pre-Market indicator -->
                  <div class="flex items-center space-x-1.5 min-w-0 pl-0.5">
                    <span class="inline-flex items-center justify-center px-1.5 py-0.5 rounded font-black font-mono text-xs sm:text-sm tracking-tight cursor-pointer active:scale-95 transition bg-gray-100 dark:bg-white/10 text-gray-900 dark:text-gray-100 border border-gray-200/80 dark:border-white/10">
                      ${h.ticker}
                    </span>
                    ${isPre ? `
                      <span class="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse shrink-0" title="Pre-Market Live: ${priceStr}"></span>
                      <span class="text-[9px] font-mono font-bold text-amber-600 dark:text-amber-400">PRE</span>
                    ` : (!isClosed ? `
                      <span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0" title="Mercato Aperto"></span>
                    ` : '')}
                  </div>

                  <!-- Prezzo -->
                  <div class="text-right font-extrabold font-mono text-xs sm:text-sm text-gray-900 dark:text-gray-100 tabular-nums">
                    ${priceStr}
                    ${isPre ? `<span class="text-[9px] font-bold text-amber-600 dark:text-amber-400 font-mono ml-0.5" title="Pre-Market: ${priceStr}">PRE</span>` : ''}
                  </div>

                  <!-- % Day -->
                  <div class="text-right pr-1">
                    ${pctBadgeHtml}
                  </div>

                  <!-- Valore Day -->
                  <div class="text-right pr-0.5">
                    ${valGiornoHtml}
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      `;
    },

    // 11. Targets & Rebalancing Engine
    targets: (data) => {
      const holdings = data.activeHoldings || [];
      const totalNav = data.totals?.totalValue || 1;
      const targetPct = holdings.length > 0 ? 100 / holdings.length : 0;

      return `
        <div class="h-full flex flex-col justify-between">
          <div>
            <div class="flex items-center justify-between mb-2">
              <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Asset Target</span>
              <span class="badge-profit text-[9px] uppercase font-mono">Tgt</span>
            </div>
            <p class="text-[11px] text-gray-400 font-mono mb-2">Reale vs target</p>
          </div>
          <div class="flex-1 overflow-y-auto space-y-3 pr-1 no-scrollbar">
            ${holdings.slice(0, 6).map(h => {
              const actualPct = (h.marketValue / totalNav) * 100;
              const diffPct = actualPct - targetPct;
              const diffEur = (diffPct / 100) * totalNav;
              const isOver = diffPct > 0;

              return `
                <div class="p-2.5 rounded-xl bg-gray-50/70 dark:bg-white/5 border border-gray-100 dark:border-white/5 text-xs font-mono">
                  <div class="flex items-center justify-between">
                    <span class="font-bold text-gray-900 dark:text-white">${h.ticker}</span>
                    <span class="text-[11px] text-gray-400">Tgt: ${targetPct.toFixed(1)}%</span>
                  </div>
                  <div class="w-full bg-gray-200 dark:bg-white/10 h-1.5 rounded-full mt-2 overflow-hidden">
                    <div class="bg-emerald-500 h-full rounded-full" style="width: ${Math.min(100, actualPct * 2)}%"></div>
                  </div>
                  <div class="flex items-center justify-between mt-2 text-[10px]">
                    <span class="text-gray-500 dark:text-gray-400">Att.: ${actualPct.toFixed(1)}%</span>
                    <span class="${isOver ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'} font-semibold">
                      ${isOver ? 'Vendi ' + formatEur(diffEur) : 'Acquista ' + formatEur(Math.abs(diffEur))}
                    </span>
                  </div>
                </div>
              `;
            }).join('') || '<div class="text-center py-6 text-xs text-gray-400 font-mono">Aggiungi titoli per calcolare il rebalancing.</div>'}
          </div>
          <div class="pt-3 border-t border-gray-100 dark:border-white/5 text-center">
            <a href="/rebalancing" class="btn-pill w-full py-1.5 text-xs font-medium border border-gray-300 dark:border-white/10 hover:bg-gray-50 dark:hover:bg-white/5">
              Simula →
            </a>
          </div>
        </div>
      `;
    },

    // 11b. Quotazioni per Categoria (Compact live view with category selectors)
    categoryQuotes: (data) => {
      const holdings = data.activeHoldings || [];
      if (holdings.length === 0) {
        return `
          <div class="h-full flex flex-col items-center justify-center p-6 text-center">
            <span class="text-xs font-mono text-gray-400">Nessun titolo in portafoglio</span>
          </div>
        `;
      }

      const categories = groupHoldingsByCategory(holdings);

      let currentFilter = (typeof activeCategoryQuotesFilter !== 'undefined') ? activeCategoryQuotesFilter : 'ALL';
      if (currentFilter !== 'ALL' && !categories.some(c => c.id === currentFilter)) {
        currentFilter = 'ALL';
      }

      // Compute summary stats for the active filter scope
      let scopeHoldingsCount = 0;
      let scopeDayPnl = 0;
      let scopeCostBasis = 0;
      let scopeUnrealizedPnl = 0;

      const activeCategories = currentFilter === 'ALL'
        ? categories
        : categories.filter(c => c.id === currentFilter);

      for (const cat of activeCategories) {
        scopeHoldingsCount += cat.holdings.length;
        scopeDayPnl += (cat.totDayPnlEur ?? cat.totDayPnl);
        scopeCostBasis += (cat.totCostBasisEur ?? cat.totCostBasis);
        scopeUnrealizedPnl += (cat.totUnrealizedPnlEur ?? cat.totUnrealizedPnl);
      }
      const scopePnlPct = scopeCostBasis > 0 ? (scopeUnrealizedPnl / scopeCostBasis) * 100 : 0;

      const scopeDayNum = Math.round(scopeDayPnl);
      const scopeDaySign = scopeDayNum > 0 ? '+' : (scopeDayNum < 0 ? '-' : '');
      const scopeDayStr = Math.abs(scopeDayNum) >= 1000
        ? `${scopeDaySign}${(Math.abs(scopeDayNum) / 1000).toFixed(1).replace('.', ',')}k`
        : `${scopeDaySign}${Math.abs(scopeDayNum).toLocaleString('it-IT')} €`;

      const scopeTotNum = Math.round(scopeUnrealizedPnl);
      const scopeTotSign = scopeTotNum > 0 ? '+' : (scopeTotNum < 0 ? '-' : '');
      const scopeTotStr = Math.abs(scopeTotNum) >= 1000
        ? `${scopeTotSign}${(Math.abs(scopeTotNum) / 1000).toFixed(1).replace('.', ',')}k`
        : `${scopeTotSign}${Math.abs(scopeTotNum).toLocaleString('it-IT')} €`;

      const scopePctSign = scopePnlPct >= 0 ? '+' : '';
      const scopePctStr = `${scopePctSign}${scopePnlPct.toFixed(1).replace('.', ',')}%`;

      const pillButtons = [
        { id: 'ALL', label: 'Tutte', count: holdings.length },
        ...categories.map(c => ({ id: c.id, label: c.title, count: c.holdings.length }))
      ].map(tab => {
        const isActive = currentFilter === tab.id;
        return `
          <button type="button"
            class="px-1.5 py-0.5 rounded-md text-[9px] sm:text-[10px] font-mono font-medium transition shrink-0 cursor-pointer ${isActive ? 'bg-amber-600 text-white font-bold shadow-xs' : 'text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white bg-gray-100 dark:bg-white/5'}"
            data-catquotes-filter="${tab.id}">
            ${tab.label} <span class="opacity-75 text-[8px] sm:text-[9px]">(${tab.count})</span>
          </button>
        `;
      }).join('');

      const selectOptions = [
        `<option value="ALL" ${currentFilter === 'ALL' ? 'selected' : ''}>Tutte (${holdings.length})</option>`,
        ...categories.map(c => `<option value="${c.id}" ${currentFilter === c.id ? 'selected' : ''}>${c.title} (${c.holdings.length})</option>`)
      ].join('');

      return `
        <div class="h-full flex flex-col -m-2 sm:-m-3 overflow-hidden select-none">
          <!-- Top Control Header: Scope summary + Category selectors -->
          <div class="px-2 sm:px-2.5 pt-1 pb-1 border-b border-gray-100 dark:border-white/5 shrink-0 bg-white/40 dark:bg-black/20">
            <div class="flex items-center justify-between gap-1 mb-1">
              <div class="flex items-center space-x-1.5 min-w-0">
                <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 truncate">Quotazioni Categorie</span>
                <span class="px-1.5 py-0.2 rounded text-[9px] font-mono font-semibold bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300 shrink-0">${scopeHoldingsCount} Titoli</span>
              </div>

              <!-- Scope KPIs (DAILY & TOT P&L) -->
              <div class="flex items-center space-x-1.5 text-right shrink-0">
                <div class="leading-none">
                  <span class="text-[7px] sm:text-[8px] font-bold uppercase tracking-wider text-gray-400 font-mono block leading-none">DAILY</span>
                  <span class="text-[10px] sm:text-[11px] font-mono font-bold leading-tight ${scopeDayNum >= 0 ? 'text-[#16A34A] dark:text-[#4ADE80]' : 'text-[#E11D48] dark:text-[#FB7185]'}">${scopeDayStr}</span>
                </div>
                <div class="border-l border-gray-200 dark:border-white/10 pl-1.5 leading-none">
                  <span class="text-[7px] sm:text-[8px] font-bold uppercase tracking-wider text-gray-400 font-mono block leading-none">TOT P&L</span>
                  <span class="text-[9px] sm:text-[10px] font-mono font-bold leading-tight ${scopeUnrealizedPnl >= 0 ? 'text-[#16A34A] dark:text-[#4ADE80]' : 'text-[#E11D48] dark:text-[#FB7185]'}">${scopeTotStr} (${scopePctStr})</span>
                </div>
              </div>
            </div>

            <!-- Specific Category Selectors (Pills & Dropdown) -->
            <div class="flex items-center justify-between gap-1">
              <div class="flex items-center space-x-1 overflow-x-auto no-scrollbar py-0.5 flex-1 min-w-0">
                ${pillButtons}
              </div>
              <div class="shrink-0 pl-1">
                <select data-catquotes-select class="text-[9px] sm:text-[10px] font-mono font-semibold py-0.5 px-1 rounded bg-gray-100 dark:bg-white/10 text-gray-700 dark:text-gray-200 border-0 focus:ring-1 focus:ring-amber-500 cursor-pointer max-w-[100px] truncate" aria-label="Seleziona categoria">
                  ${selectOptions}
                </select>
              </div>
            </div>
          </div>

          <!-- Single Sticky Table Header -->
          <div class="px-2 py-0.5 bg-gray-50/95 dark:bg-[#18181b]/95 backdrop-blur border-b border-gray-200/60 dark:border-white/10 text-[9px] sm:text-[10px] font-bold font-mono text-gray-500 uppercase tracking-wider shrink-0 leading-none"
               style="display: grid; grid-template-columns: 1.15fr 1.25fr 1.1fr 1.2fr; align-items: center;">
            <div class="text-left pl-0.5">TICKER</div>
            <div class="text-right">PREZZO</div>
            <div class="text-right pr-1">% GIORNO</div>
            <div class="text-right pr-0.5">VAL GIORNO</div>
          </div>

          <!-- Table Body Content -->
          <div class="flex-1 overflow-y-auto no-scrollbar divide-y divide-gray-100/50 dark:divide-white/5">
            ${activeCategories.map(cat => {
              const isCollapsed = currentFilter === 'ALL' && collapsedCategorySet.has(cat.id);
              const dayNum = Math.round(cat.totDayPnl);
              const daySign = dayNum > 0 ? '+' : (dayNum < 0 ? '-' : '+');
              const dayStyleColor = dayNum > 0 ? '#15803D' : (dayNum < 0 ? '#DC2626' : '#78350F');
              const dayColor = dayNum > 0 ? 'text-[#16A34A] dark:text-[#4ADE80]' : (dayNum < 0 ? 'text-[#E11D48] dark:text-[#FB7185]' : 'text-[#6B7280] dark:text-gray-400');
              const dayStr = Math.abs(dayNum) >= 1000
                ? `${daySign}${(Math.abs(dayNum) / 1000).toFixed(1).replace('.', ',')}k`
                : `${daySign}${Math.abs(dayNum).toLocaleString('it-IT')} ${cat.currSym}`;

              const totNum = Math.round(cat.totUnrealizedPnl);
              const totSign = totNum > 0 ? '+' : (totNum < 0 ? '-' : '');
              const totStyleColor = totNum >= 0 ? '#15803D' : '#DC2626';
              const totColor = totNum >= 0 ? 'text-[#16A34A] dark:text-[#4ADE80]' : 'text-[#E11D48] dark:text-[#FB7185]';
              const totStr = Math.abs(totNum) >= 1000
                ? `${totSign}${(Math.abs(totNum) / 1000).toFixed(1).replace('.', ',')}k`
                : `${totSign}${Math.abs(totNum).toLocaleString('it-IT')} ${cat.currSym}`;

              const pctNum = Number(cat.totUnrealizedPnlPct) || 0;
              const pctSign = pctNum >= 0 ? '+' : '';
              const totPctStyleColor = pctNum >= 0 ? '#15803D' : '#DC2626';
              const totPctColor = pctNum >= 0 ? 'text-[#16A34A] dark:text-[#4ADE80]' : 'text-[#E11D48] dark:text-[#FB7185]';
              const totPctStr = `${pctSign}${pctNum.toFixed(1).replace('.', ',')} %`;

              return `
                <div class="category-block bg-white dark:bg-[#141416]">
                  <!-- Compact Category Banner -->
                  <div class="category-header cursor-pointer select-none px-2 py-0.5 flex items-center justify-between border-y border-amber-300/70 dark:border-amber-700/60 leading-none"
                       style="background-color: #FEF9C3;"
                       data-toggle-category="${cat.id}">
                    <!-- Left: Chevron + Dot + Title + Count -->
                    <div class="flex items-center space-x-1.5 min-w-0 pr-1">
                      <span id="cat-chevron-${cat.id}" class="transform transition-transform duration-150 font-black text-xs shrink-0 ${isCollapsed ? '-rotate-90' : 'rotate-0'}" style="color: #78350F !important;">
                        ⌄
                      </span>
                      <span class="w-1.5 h-1.5 rounded-full inline-block shrink-0 shadow-xs" style="background-color: #2563EB;"></span>
                      <span class="font-extrabold text-[10px] sm:text-[11px] tracking-wider uppercase font-mono truncate" style="color: #78350F !important;">
                        ${cat.title}
                      </span>
                      <span class="text-[8px] sm:text-[9px] font-mono font-bold" style="color: #92400E !important;">
                        (${cat.holdings.length})
                      </span>
                    </div>

                    <!-- Right: Compact Metrics (DAILY & TOT P&L) -->
                    <div class="flex items-center space-x-1.5 shrink-0 text-right">
                      <div class="leading-none">
                        <span class="text-[10px] sm:text-[11px] font-extrabold font-mono ${dayColor}" style="color: ${dayStyleColor} !important;">
                          ${dayStr}
                        </span>
                        <span class="text-[7px] sm:text-[8px] font-black uppercase font-mono ml-0.5" style="color: #92400E !important;">
                          DAILY
                        </span>
                      </div>
                      <div class="border-l border-amber-400/60 dark:border-amber-600/60 pl-1.5 leading-none">
                        <span class="text-[9px] sm:text-[10px] font-extrabold font-mono ${totColor}" style="color: ${totStyleColor} !important;">
                          ${totStr}
                        </span>
                        <span class="text-[8px] sm:text-[9px] font-extrabold font-mono ${totPctColor}" style="color: ${totPctStyleColor} !important;">
                          (${totPctStr})
                        </span>
                      </div>
                    </div>
                  </div>

                  <!-- Table Rows Section -->
                  <div id="cat-body-${cat.id}" class="${isCollapsed ? 'hidden' : ''} divide-y divide-gray-100 dark:divide-white/5 bg-white dark:bg-[#141416]">
                    ${cat.holdings.map(h => {
                      const isToday = isHoldingQuotedToday(h);
                      const isClosed = !isToday;
                      const isNonEur = cat.currency !== 'EUR';
                      const preInfo = getHoldingPreMarketInfo(h);
                      const isPre = isClosed && preInfo.hasPreMarket;

                      let rawPrice = Number(isNonEur && h.currentPriceNative !== undefined ? h.currentPriceNative : h.currentPrice) || 0;
                      if (isPre) {
                        rawPrice = preInfo.price;
                      }

                      const priceStr = rawPrice.toLocaleString('it-IT', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2
                      }) + ' ' + cat.currSym;

                      let dayVal = h._computedDayVal !== undefined ? h._computedDayVal : 0;
                      let dayPct = 0;

                      if (isToday && !isClosed) {
                        if (h._computedDayVal === undefined) {
                          const rawDay = isNonEur && h.dayPnlNative !== undefined ? h.dayPnlNative : h.dayPnlEur;
                          if (rawDay !== undefined && rawDay !== null && !isNaN(rawDay)) {
                            dayVal = Number(rawDay);
                          } else if (h.changeValue && h.quantity) {
                            dayVal = Number(h.changeValue) * Number(h.quantity);
                          }
                        }
                        dayPct = Number(h.changePercent) || 0;
                      } else if (isPre) {
                        if (h._computedDayVal === undefined) {
                          dayVal = isNonEur ? preInfo.pnlNative : preInfo.pnlEur;
                        }
                        dayPct = preInfo.changePercent;
                      }

                      let pctBadgeHtml = '';
                      if (isPre) {
                        const preSign = dayPct > 0 ? '+' : '';
                        const preBg = dayPct > 0 ? '#DCFCE7' : (dayPct < 0 ? '#FFE4E6' : '#FEF3C7');
                        const preCol = dayPct > 0 ? '#15803D' : (dayPct < 0 ? '#BE123C' : '#B45309');
                        const preBorder = dayPct > 0 ? '#86EFAC' : (dayPct < 0 ? '#FDA4AF' : '#FCD34D');
                        pctBadgeHtml = `
                          <span class="inline-flex items-center space-x-0.5 px-1 py-[1px] rounded font-bold font-mono text-[8px] sm:text-[9px] tabular-nums leading-none border"
                                style="background-color: ${preBg}; color: ${preCol}; border-color: ${preBorder};"
                                title="Pre-Market Live: ${preSign}${dayPct.toFixed(2).replace('.', ',')}%">
                            <span class="opacity-80">PRE</span>
                            <span>${preSign}${dayPct.toFixed(2).replace('.', ',')}%</span>
                          </span>
                        `;
                      } else if (isClosed) {
                        pctBadgeHtml = `
                          <span class="inline-flex items-center justify-center px-1 py-[1px] rounded font-bold font-mono text-[8px] sm:text-[9px] tracking-wide uppercase leading-none" style="background-color: #E2E8F0; color: #475569;">
                            CHIUSO
                          </span>
                        `;
                      } else if (Math.abs(dayPct) < 0.0001) {
                        pctBadgeHtml = `
                          <span class="inline-flex items-center justify-center px-1 py-[1px] rounded font-bold font-mono text-[9px] sm:text-[10px] tabular-nums leading-none" style="background-color: #F1F5F9; color: #334155;">
                            0,00%
                          </span>
                        `;
                      } else if (dayPct > 0) {
                        pctBadgeHtml = `
                          <span class="inline-flex items-center justify-center px-1 py-[1px] rounded font-bold font-mono text-[9px] sm:text-[10px] tabular-nums leading-none" style="background-color: #DCFCE7; color: #15803D;">
                            +${dayPct.toFixed(2).replace('.', ',')}%
                          </span>
                        `;
                      } else {
                        pctBadgeHtml = `
                          <span class="inline-flex items-center justify-center px-1 py-[1px] rounded font-bold font-mono text-[9px] sm:text-[10px] tabular-nums leading-none" style="background-color: #FFE4E6; color: #BE123C;">
                            ${dayPct.toFixed(2).replace('.', ',')}%
                          </span>
                        `;
                      }

                      let valGiornoHtml = '';
                      const absCatDayVal = Math.abs(dayVal);
                      let formattedCatDayDelta = '';
                      if (absCatDayVal >= 1000) {
                        formattedCatDayDelta = (absCatDayVal / 1000).toFixed(1).replace('.', ',') + 'k';
                      } else {
                        formattedCatDayDelta = Math.abs(Math.round(dayVal)).toLocaleString('it-IT') + ' ' + cat.currSym;
                      }

                      if (!isPre && (isClosed || (isToday && Math.abs(dayVal) < 0.001))) {
                        const zeroLabel = `0 ${cat.currSym}`;
                        valGiornoHtml = `
                          <span class="text-right font-extrabold font-mono text-[10px] sm:text-[11px] tabular-nums leading-none" style="color: #64748B;">
                            ${zeroLabel}
                          </span>
                        `;
                      } else if (dayVal > 0) {
                        valGiornoHtml = `
                          <span class="text-right font-extrabold font-mono text-[10px] sm:text-[11px] tabular-nums leading-none" style="color: #15803D;" ${isPre ? `title="Pre-Market: +${formattedCatDayDelta}"` : ''}>
                            +${formattedCatDayDelta}
                          </span>
                        `;
                      } else if (dayVal < 0) {
                        valGiornoHtml = `
                          <span class="text-right font-extrabold font-mono text-[10px] sm:text-[11px] tabular-nums leading-none" style="color: #BE123C;" ${isPre ? `title="Pre-Market: -${formattedCatDayDelta}"` : ''}>
                            -${formattedCatDayDelta}
                          </span>
                        `;
                      } else {
                        valGiornoHtml = `
                          <span class="text-right font-extrabold font-mono text-[10px] sm:text-[11px] tabular-nums leading-none" style="color: #64748B;">
                            0 ${cat.currSym}
                          </span>
                        `;
                      }

                      return `
                        <div class="px-2 py-[2px] border-b border-gray-100 dark:border-white/5 hover:bg-gray-50/70 dark:hover:bg-white/5 transition cursor-pointer select-none leading-tight"
                             style="display: grid; grid-template-columns: 1.15fr 1.25fr 1.1fr 1.2fr; align-items: center;"
                             data-open-asset="${h.ticker}">
                          <!-- Ticker Badge -->
                          <div class="text-left pl-0.5 flex items-center min-w-0">
                            <span class="inline-flex items-center justify-center px-1 py-[1px] rounded font-black font-mono text-[10px] sm:text-[11px] tracking-tight leading-none cursor-pointer active:scale-95 transition bg-gray-100 dark:bg-white/10 text-gray-900 dark:text-gray-100 border border-gray-200/80 dark:border-white/10">
                              ${h.ticker}
                            </span>
                            ${isPre ? `
                              <span class="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse ml-1 shrink-0" title="Pre-Market Live: ${priceStr}"></span>
                            ` : ''}
                          </div>

                          <!-- Prezzo -->
                          <div class="text-right font-extrabold font-mono text-[10px] sm:text-[11px] text-gray-900 dark:text-gray-100 tabular-nums leading-none">
                            ${priceStr}
                            ${isPre ? `<span class="text-[8px] font-bold text-amber-600 dark:text-amber-400 font-mono ml-0.5" title="Pre-Market Live: ${priceStr}">PRE</span>` : ''}
                          </div>

                          <!-- % Giorno -->
                          <div class="text-right pr-1 flex items-center justify-end leading-none">
                            ${pctBadgeHtml}
                          </div>

                          <!-- Val Giorno -->
                          <div class="text-right pr-0.5 font-extrabold font-mono text-[10px] sm:text-[11px] tabular-nums leading-none">
                            ${valGiornoHtml}
                          </div>
                        </div>
                      `;
                    }).join('')}
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      `;
    },

    // 11c. Gain Categorie (Aperte / Chiuse) - Full parity with categoryQuotes accordion & layout
    categoryGains: (data) => {
      const holdings = data.activeHoldings || [];
      const closedPositions = data.closedPositions || [];
      if (holdings.length === 0 && closedPositions.length === 0) {
        return `
          <div class="h-full flex flex-col items-center justify-center p-6 text-center">
            <span class="text-xs font-mono text-gray-400">Nessuna posizione aperta o chiusa</span>
          </div>
        `;
      }

      const allCategories = groupGainsByCategory(holdings, closedPositions);
      let currentFilter = (typeof activeCategoryGainsFilter !== 'undefined') ? activeCategoryGainsFilter : 'ALL';
      let currentStatus = (typeof activeCategoryGainsStatus !== 'undefined') ? activeCategoryGainsStatus : 'ALL';

      // Status filtering: ALL, OPEN (Solo Aperte), CLOSED (Solo Chiuse)
      const statusFilteredCategories = allCategories.map(cat => {
        let visibleItems = cat.items;
        if (currentStatus === 'OPEN') {
          visibleItems = visibleItems.filter(i => i.hasOpen);
        } else if (currentStatus === 'CLOSED') {
          visibleItems = visibleItems.filter(i => i.hasClosed);
        }
        return {
          ...cat,
          visibleItems
        };
      }).filter(cat => cat.visibleItems.length > 0);

      if (currentFilter !== 'ALL' && !statusFilteredCategories.some(c => c.id === currentFilter)) {
        currentFilter = 'ALL';
      }

      const activeCategories = currentFilter === 'ALL'
        ? statusFilteredCategories
        : statusFilteredCategories.filter(c => c.id === currentFilter);

      // Compute scope summary metrics
      let scopeItemsCount = 0;
      let scopeOpenGain = 0;
      let scopeOpenCost = 0;
      let scopeClosedGain = 0;
      let scopeClosedCost = 0;

      for (const cat of activeCategories) {
        for (const item of cat.visibleItems) {
          scopeItemsCount += 1;
          scopeOpenGain += item.openGain;
          scopeOpenCost += item.openCost;
          scopeClosedGain += item.closedGain;
          scopeClosedCost += item.closedCost;
        }
      }

      const scopeTotGain = scopeOpenGain + scopeClosedGain;
      const scopeTotCost = scopeOpenCost + scopeClosedCost;
      const scopeTotPct = scopeTotCost > 0 ? (scopeTotGain / scopeTotCost) * 100 : 0;

      function formatVal(val) {
        const num = Math.round(Number(val) || 0);
        const sign = num > 0 ? '+' : (num < 0 ? '-' : '');
        const abs = Math.abs(num);
        if (abs >= 100000) {
          return `${sign}${(abs / 1000).toFixed(0).replace('.', ',')}k €`;
        }
        if (abs >= 1000) {
          return `${sign}${(abs / 1000).toFixed(1).replace('.', ',')}k €`;
        }
        return `${sign}${abs.toLocaleString('it-IT')} €`;
      }

      function formatPctStr(pct) {
        if (pct === null || pct === undefined || isNaN(pct)) return '--';
        const num = Number(pct) || 0;
        const sign = num >= 0 ? '+' : '';
        return `${sign}${num.toFixed(1).replace('.', ',')}%`;
      }

      const scopeOpenStr = formatVal(scopeOpenGain);
      const scopeClosedStr = formatVal(scopeClosedGain);
      const scopeTotStr = formatVal(scopeTotGain);
      const scopeTotPctStr = formatPctStr(scopeTotPct);

      const totalItemsCount = statusFilteredCategories.reduce((sum, c) => sum + c.visibleItems.length, 0);

      const pillButtons = [
        { id: 'ALL', label: 'Tutte', count: totalItemsCount },
        ...statusFilteredCategories.map(c => ({ id: c.id, label: c.title, count: c.visibleItems.length }))
      ].map(tab => {
        const isActive = currentFilter === tab.id;
        return `
          <button type="button"
            class="px-1.5 py-0.5 rounded-md text-[9px] sm:text-[10px] font-mono font-medium transition shrink-0 cursor-pointer ${isActive ? 'bg-amber-600 text-white font-bold shadow-xs' : 'text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white bg-gray-100 dark:bg-white/5'}"
            data-catgains-filter="${tab.id}">
            ${tab.label} <span class="opacity-75 text-[8px] sm:text-[9px]">(${tab.count})</span>
          </button>
        `;
      }).join('');

      const selectOptions = [
        `<option value="ALL" ${currentFilter === 'ALL' ? 'selected' : ''}>Tutte (${totalItemsCount})</option>`,
        ...statusFilteredCategories.map(c => `<option value="${c.id}" ${currentFilter === c.id ? 'selected' : ''}>${c.title} (${c.visibleItems.length})</option>`)
      ].join('');

      return `
        <div class="h-full flex flex-col -m-2 sm:-m-3 overflow-hidden select-none">
          <!-- Top Control Header: Scope summary + Category selectors + Status filter -->
          <div class="px-2 sm:px-2.5 pt-1 pb-1 border-b border-gray-100 dark:border-white/5 shrink-0 bg-white/40 dark:bg-black/20">
            <div class="flex items-center justify-between gap-1 mb-1">
              <div class="flex items-center space-x-1.5 min-w-0">
                <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 truncate">Gain Categorie</span>
                ${renderTooltip("Ripartizione dettagliata dei guadagni e perdite cumulati per categoria di investimento, sia per le posizioni aperte che per quelle chiuse.", "Gain Categorie")}
                <span class="px-1.5 py-0.2 rounded text-[9px] font-mono font-semibold bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300 shrink-0">${scopeItemsCount} Titoli</span>
              </div>

              <!-- Scope KPIs (APERTO, CHIUSO, TOTALE) -->
              <div class="flex items-center space-x-1.5 text-right shrink-0">
                <div class="leading-none">
                  <span class="text-[7px] sm:text-[8px] font-bold uppercase tracking-wider text-gray-400 font-mono block leading-none">APERTO</span>
                  <span class="text-[9px] sm:text-[10px] font-mono font-bold leading-tight ${scopeOpenGain >= 0 ? 'text-[#16A34A] dark:text-[#4ADE80]' : 'text-[#E11D48] dark:text-[#FB7185]'}">${scopeOpenStr}</span>
                </div>
                <div class="border-l border-gray-200 dark:border-white/10 pl-1.5 leading-none">
                  <span class="text-[7px] sm:text-[8px] font-bold uppercase tracking-wider text-gray-400 font-mono block leading-none">CHIUSO</span>
                  <span class="text-[9px] sm:text-[10px] font-mono font-bold leading-tight ${scopeClosedGain >= 0 ? 'text-[#16A34A] dark:text-[#4ADE80]' : 'text-[#E11D48] dark:text-[#FB7185]'}">${scopeClosedStr}</span>
                </div>
                <div class="border-l border-gray-200 dark:border-white/10 pl-1.5 leading-none">
                  <span class="text-[7px] sm:text-[8px] font-bold uppercase tracking-wider text-gray-400 font-mono block leading-none">TOTALE</span>
                  <span class="text-[10px] sm:text-[11px] font-mono font-bold leading-tight ${scopeTotGain >= 0 ? 'text-[#16A34A] dark:text-[#4ADE80]' : 'text-[#E11D48] dark:text-[#FB7185]'}">${scopeTotStr} (${scopeTotPctStr})</span>
                </div>
              </div>
            </div>

            <!-- Specific Category Selectors (Pills & Dropdown) + Status Selector -->
            <div class="flex items-center justify-between gap-1">
              <div class="flex items-center space-x-1 overflow-x-auto no-scrollbar py-0.5 flex-1 min-w-0">
                ${pillButtons}
              </div>
              <div class="flex items-center space-x-1 shrink-0 pl-1">
                <!-- Status Mode Filter Pills -->
                <div class="inline-flex rounded p-0.5 bg-gray-100 dark:bg-white/5 shrink-0" role="group">
                  <button type="button" data-catgains-status="ALL"
                    class="px-1.5 py-0.5 rounded text-[8px] sm:text-[9px] font-mono font-bold transition cursor-pointer ${currentStatus === 'ALL' ? 'bg-amber-600 text-white shadow-xs' : 'text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white'}">
                    Tutti
                  </button>
                  <button type="button" data-catgains-status="OPEN"
                    class="px-1.5 py-0.5 rounded text-[8px] sm:text-[9px] font-mono font-bold transition cursor-pointer ${currentStatus === 'OPEN' ? 'bg-emerald-600 text-white shadow-xs' : 'text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white'}">
                    Aperte
                  </button>
                  <button type="button" data-catgains-status="CLOSED"
                    class="px-1.5 py-0.5 rounded text-[8px] sm:text-[9px] font-mono font-bold transition cursor-pointer ${currentStatus === 'CLOSED' ? 'bg-slate-700 text-white shadow-xs' : 'text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white'}">
                    Chiuse
                  </button>
                </div>
                <select data-catgains-select class="text-[9px] sm:text-[10px] font-mono font-semibold py-0.5 px-1 rounded bg-gray-100 dark:bg-white/10 text-gray-700 dark:text-gray-200 border-0 focus:ring-1 focus:ring-amber-500 cursor-pointer max-w-[90px] truncate" aria-label="Seleziona categoria">
                  ${selectOptions}
                </select>
              </div>
            </div>
          </div>

          <!-- Single Sticky Table Header -->
          <div class="px-2 py-0.5 bg-gray-50/95 dark:bg-[#18181b]/95 backdrop-blur border-b border-gray-200/60 dark:border-white/10 text-[9px] sm:text-[10px] font-bold font-mono text-gray-500 uppercase tracking-wider shrink-0 leading-none"
               style="display: grid; grid-template-columns: 1.25fr 1.05fr 1.05fr 1.15fr; align-items: center;">
            <div class="text-left pl-0.5">TICKER / STATO</div>
            <div class="text-right">GAIN APERTO</div>
            <div class="text-right">GAIN CHIUSO</div>
            <div class="text-right pr-0.5">GAIN TOTALE</div>
          </div>

          <!-- Table Body Content -->
          <div class="flex-1 overflow-y-auto no-scrollbar divide-y divide-gray-100/50 dark:divide-white/5">
            ${activeCategories.map(cat => {
              const isCollapsed = currentFilter === 'ALL' && collapsedCategoryGainsSet.has(cat.id);

              let catOpenGain = 0;
              let catOpenCost = 0;
              let catClosedGain = 0;
              let catClosedCost = 0;

              for (const item of cat.visibleItems) {
                catOpenGain += item.openGain;
                catOpenCost += item.openCost;
                catClosedGain += item.closedGain;
                catClosedCost += item.closedCost;
              }

              const catTotGain = catOpenGain + catClosedGain;
              const catTotCost = catOpenCost + catClosedCost;
              const catTotPct = catTotCost > 0 ? (catTotGain / catTotCost) * 100 : 0;

              const catOpenStyleColor = catOpenGain > 0 ? '#15803D' : (catOpenGain < 0 ? '#DC2626' : '#78350F');
              const catClosedStyleColor = catClosedGain > 0 ? '#15803D' : (catClosedGain < 0 ? '#DC2626' : '#78350F');
              const catTotStyleColor = catTotGain >= 0 ? '#15803D' : '#DC2626';

              const catOpenStr = formatVal(catOpenGain);
              const catClosedStr = formatVal(catClosedGain);
              const catTotStr = formatVal(catTotGain);
              const catTotPctStr = formatPctStr(catTotPct);

              return `
                <div class="category-block bg-white dark:bg-[#141416]">
                  <!-- Compact Category Banner matching categoryQuotes (#FEF9C3) -->
                  <div class="category-header cursor-pointer select-none px-2 py-0.5 flex items-center justify-between border-y border-amber-300/70 dark:border-amber-700/60 leading-none"
                       style="background-color: #FEF9C3;"
                       data-toggle-category-gains="${cat.id}">
                    <!-- Left: Chevron + Dot + Title + Count -->
                    <div class="flex items-center space-x-1.5 min-w-0 pr-1">
                      <span id="catgains-chevron-${cat.id}" class="transform transition-transform duration-150 font-black text-xs shrink-0 ${isCollapsed ? '-rotate-90' : 'rotate-0'}" style="color: #78350F !important;">
                        ⌄
                      </span>
                      <span class="w-1.5 h-1.5 rounded-full inline-block shrink-0 shadow-xs" style="background-color: #2563EB;"></span>
                      <span class="font-extrabold text-[10px] sm:text-[11px] tracking-wider uppercase font-mono truncate" style="color: #78350F !important;">
                        ${cat.title}
                      </span>
                      <span class="text-[8px] sm:text-[9px] font-mono font-bold" style="color: #92400E !important;">
                        (${cat.visibleItems.length})
                      </span>
                    </div>

                    <!-- Right: Compact Metrics (APERTO, CHIUSO, TOT) -->
                    <div class="flex items-center space-x-1.5 shrink-0 text-right">
                      <div class="leading-none">
                        <span class="text-[7px] sm:text-[8px] font-black uppercase font-mono" style="color: #92400E !important;">AP:</span>
                        <span class="text-[9px] sm:text-[10px] font-extrabold font-mono" style="color: ${catOpenStyleColor} !important;">${catOpenStr}</span>
                      </div>
                      <div class="border-l border-amber-400/60 dark:border-amber-600/60 pl-1 leading-none">
                        <span class="text-[7px] sm:text-[8px] font-black uppercase font-mono" style="color: #92400E !important;">CH:</span>
                        <span class="text-[9px] sm:text-[10px] font-extrabold font-mono" style="color: ${catClosedStyleColor} !important;">${catClosedStr}</span>
                      </div>
                      <div class="border-l border-amber-400/60 dark:border-amber-600/60 pl-1 leading-none">
                        <span class="text-[7px] sm:text-[8px] font-black uppercase font-mono" style="color: #92400E !important;">TOT:</span>
                        <span class="text-[10px] sm:text-[11px] font-black font-mono" style="color: ${catTotStyleColor} !important;">${catTotStr}</span>
                      </div>
                    </div>
                  </div>

                  <!-- Table Rows Section -->
                  <div id="catgains-body-${cat.id}" class="${isCollapsed ? 'hidden' : ''} divide-y divide-gray-100 dark:divide-white/5 bg-white dark:bg-[#141416]">
                    ${cat.visibleItems.map(item => {
                      let statusBadge = '';
                      if (item.status === 'APERTA') {
                        statusBadge = `<span class="px-1 py-[0.5px] rounded text-[7px] sm:text-[8px] font-mono font-bold uppercase leading-none bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/50">AP</span>`;
                      } else if (item.status === 'CHIUSA') {
                        statusBadge = `<span class="px-1 py-[0.5px] rounded text-[7px] sm:text-[8px] font-mono font-bold uppercase leading-none bg-slate-100 dark:bg-slate-800/50 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700/50">CH</span>`;
                      } else {
                        statusBadge = `<span class="px-1 py-[0.5px] rounded text-[7px] sm:text-[8px] font-mono font-bold uppercase leading-none bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800/50" title="Posizione aperta con chiusure parziali">MIX</span>`;
                      }

                      // Open Gain Column
                      let openColHtml = '';
                      if (item.hasOpen) {
                        const openColor = item.openGain >= 0 ? 'text-[#16A34A] dark:text-[#4ADE80]' : 'text-[#E11D48] dark:text-[#FB7185]';
                        openColHtml = `
                          <div class="text-right flex flex-col items-end leading-none">
                            <span class="font-extrabold font-mono text-[10px] sm:text-[11px] tabular-nums ${openColor}">${formatVal(item.openGain)}</span>
                            <span class="text-[8px] sm:text-[9px] font-mono font-semibold ${openColor} opacity-90">${formatPctStr(item.openPct)}</span>
                          </div>
                        `;
                      } else {
                        openColHtml = `
                          <div class="text-right flex flex-col items-end leading-none">
                            <span class="font-bold font-mono text-[10px] sm:text-[11px] text-gray-400 dark:text-gray-500">--</span>
                          </div>
                        `;
                      }

                      // Closed Gain Column
                      let closedColHtml = '';
                      if (item.hasClosed) {
                        const closedColor = item.closedGain >= 0 ? 'text-[#16A34A] dark:text-[#4ADE80]' : 'text-[#E11D48] dark:text-[#FB7185]';
                        closedColHtml = `
                          <div class="text-right flex flex-col items-end leading-none">
                            <span class="font-extrabold font-mono text-[10px] sm:text-[11px] tabular-nums ${closedColor}">${formatVal(item.closedGain)}</span>
                            <span class="text-[8px] sm:text-[9px] font-mono font-semibold ${closedColor} opacity-90">${formatPctStr(item.closedPct)}</span>
                          </div>
                        `;
                      } else {
                        closedColHtml = `
                          <div class="text-right flex flex-col items-end leading-none">
                            <span class="font-bold font-mono text-[10px] sm:text-[11px] text-gray-400 dark:text-gray-500">--</span>
                          </div>
                        `;
                      }

                      // Total Gain Column
                      const totColor = item.totalGain >= 0 ? 'text-[#16A34A] dark:text-[#4ADE80]' : 'text-[#E11D48] dark:text-[#FB7185]';
                      const totColHtml = `
                        <div class="text-right pr-0.5 flex flex-col items-end leading-none">
                          <span class="font-extrabold font-mono text-[10px] sm:text-[11px] tabular-nums ${totColor}">${formatVal(item.totalGain)}</span>
                          <span class="text-[8px] sm:text-[9px] font-mono font-semibold ${totColor} opacity-90">${formatPctStr(item.totalPct)}</span>
                        </div>
                      `;

                      return `
                        <div class="px-2 py-[2px] border-b border-gray-100 dark:border-white/5 hover:bg-gray-50/70 dark:hover:bg-white/5 transition cursor-pointer select-none leading-tight"
                             style="display: grid; grid-template-columns: 1.25fr 1.05fr 1.05fr 1.15fr; align-items: center;"
                             data-open-asset="${item.ticker}">
                          <!-- Ticker & Status Badge -->
                          <div class="text-left pl-0.5 flex items-center min-w-0 space-x-1">
                            <span class="inline-flex items-center justify-center px-1 py-[1px] rounded font-black font-mono text-[10px] sm:text-[11px] tracking-tight leading-none cursor-pointer active:scale-95 transition bg-gray-100 dark:bg-white/10 text-gray-900 dark:text-gray-100 border border-gray-200/80 dark:border-white/10 truncate">
                              ${item.ticker}
                            </span>
                            ${statusBadge}
                          </div>

                          <!-- Open Gain -->
                          ${openColHtml}

                          <!-- Closed Gain -->
                          ${closedColHtml}

                          <!-- Total Gain -->
                          ${totColHtml}
                        </div>
                      `;
                    }).join('')}
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      `;
    },

    // 12. Complete Breakdown Table
    breakdown: (data) => {
      if (isMobileDashboard()) {
        return WIDGET_RENDERERS.categoryQuotes(data);
      }
      const holdings = data.activeHoldings || [];
      return `
        <div class="h-full flex flex-col">
          <div class="flex items-center justify-between mb-3">
            <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Holdings</span>
            <span class="text-xs font-mono text-gray-400">${holdings.length} posizioni</span>
          </div>
          <div class="flex-1 overflow-auto rounded-xl border border-gray-100 dark:border-white/5">
            <table class="min-w-full divide-y divide-gray-200/60 dark:divide-white/5 text-left text-xs font-mono">
              <thead class="bg-gray-50/80 dark:bg-white/5 text-gray-500 uppercase tracking-wider text-[10px] sticky top-0 backdrop-blur">
                <tr>
                  <th class="px-4 py-2.5">Ticker</th>
                  <th class="px-4 py-2.5">Nome</th>
                  <th class="px-4 py-2.5">Settore</th>
                  <th class="px-4 py-2.5 text-right">Quote</th>
                  <th class="px-4 py-2.5 text-right">PMC</th>
                  <th class="px-4 py-2.5 text-right">Prezzo</th>
                  <th class="px-4 py-2.5 text-right">Valore</th>
                  <th class="px-4 py-2.5 text-right">P&L</th>
                  <th class="px-4 py-2.5 text-right">Peso</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-gray-200/40 dark:divide-white/5 tabular-nums">
                ${holdings.map(h => {
                  const sInfo = getAssetMarketStatusInfo(h);
                  const preInfo = getHoldingPreMarketInfo(h);
                  const statusBadge = sInfo.isPreMarket
                    ? `<span class="px-1.5 py-0.2 rounded text-[8px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/20" title="${sInfo.reason}">PRE-MKT</span>`
                    : (sInfo.isClosed
                        ? `<span class="px-1.5 py-0.2 rounded text-[8px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/20" title="${sInfo.reason}">CHIUSO</span>`
                        : `<span class="px-1.5 py-0.2 rounded text-[8px] font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20" title="${sInfo.reason}">LIVE</span>`);

                  return `
                  <tr class="hover:bg-gray-50/50 dark:hover:bg-white/5 transition cursor-pointer" data-open-asset="${h.ticker}">
                    <td class="px-4 py-3 font-bold text-gray-900 dark:text-white">
                      <div class="flex items-center space-x-1.5">
                        <span>${h.ticker}</span>
                        ${statusBadge}
                      </div>
                    </td>
                    <td class="px-4 py-3 text-gray-600 dark:text-gray-300 truncate max-w-[150px]">${h.name}</td>
                    <td class="px-4 py-3 text-gray-400">${h.sector || 'Unclassified'}</td>
                    <td class="px-4 py-3 text-right">${Math.round(h.quantity).toLocaleString('it-IT')}</td>
                    <td class="px-4 py-3 text-right">${formatPriceEur(h.pmc)}</td>
                    <td class="px-4 py-3 text-right">
                      <div>${formatPriceEur(h.currentPrice)}</div>
                      ${preInfo.hasPreMarket ? `
                        <div class="text-[9px] font-mono font-bold text-amber-600 dark:text-amber-400 flex items-center justify-end space-x-1 mt-0.5" title="Pre-Market Live: ${preInfo.price.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${preInfo.currSym}">
                          <span class="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse inline-block"></span>
                          <span>PRE: ${preInfo.price.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${preInfo.currSym}</span>
                        </div>
                      ` : ''}
                    </td>
                    <td class="px-4 py-3 text-right font-bold text-gray-900 dark:text-white">${formatEur(h.marketValue)}</td>
                    <td class="px-4 py-3 text-right font-semibold ${h.unrealizedPnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}">${formatPct(h.unrealizedPnlPercent)}</td>
                    <td class="px-4 py-3 text-right font-bold">${(Number(h.weight) || 0).toFixed(1)}%</td>
                  </tr>
                `;
                }).join('') || '<tr><td colspan="9" class="text-center py-8 text-gray-400">Nessuna posizione in portafoglio.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      `;
    },

    // 13a. Top Gainers & Losers Giornalieri (TOP WINNER / LOSER 1D)
    moversDay: (data) => {
      const allHoldings = data.activeHoldings || [];
      const dayHoldings = allHoldings
        .map(h => {
          const isToday = isHoldingQuotedToday(h);
          const preInfo = getHoldingPreMarketInfo(h);
          if (isToday) {
            const pct = Number(h.changePercent) || 0;
            const val = (h.dayPnlEur !== undefined && h.dayPnlEur !== null && !isNaN(h.dayPnlEur))
              ? Number(h.dayPnlEur)
              : ((Number(h.changeValue) || 0) * (Number(h.quantity) || 0));
            return {
              ...h,
              _isPre: false,
              _pct: pct,
              _val: val
            };
          } else if (preInfo.hasPreMarket) {
            return {
              ...h,
              _isPre: true,
              _pct: preInfo.changePercent,
              _val: preInfo.pnlEur
            };
          }
          return null;
        })
        .filter(Boolean);

      if (dayHoldings.length === 0) {
        return `
          <div class="h-full flex flex-col -m-2 sm:-m-3 overflow-hidden select-none">
            <!-- Top Control Header: Matches Matrice Rendimenti -->
            <div class="px-2 sm:px-2.5 pt-1 pb-1 border-b border-gray-100 dark:border-white/5 shrink-0 bg-white/40 dark:bg-black/20 flex items-center justify-between">
              <div class="flex items-center space-x-1.5 min-w-0">
                <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 truncate">TOP WINNER / LOSER (1D)</span>
                <span class="px-1.5 py-0.2 rounded text-[9px] font-mono font-semibold bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300 shrink-0">1D</span>
              </div>
              <span class="text-[9px] font-mono text-gray-400">Sessione Odierna</span>
            </div>
            <!-- Center Empty State -->
            <div class="flex-1 flex flex-col items-center justify-center text-center p-4">
              <svg class="w-7 h-7 text-gray-400/50 mb-1.5 mx-auto" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
              <span class="text-[11px] text-gray-500 dark:text-gray-400 font-mono font-semibold">Nessun titolo con scambi nella seduta odierna</span>
              <span class="text-[9px] text-gray-400 mt-0.5 block">I titoli con quotazioni della seduta precedente o senza scambi live/pre-market sono esclusi.</span>
            </div>
            <!-- Compact Footer -->
            <div class="px-2 py-1 border-t border-gray-100 dark:border-white/5 flex items-center justify-between text-[9px] sm:text-[10px] font-mono text-gray-400 shrink-0 bg-white/30 dark:bg-black/10">
              <span>Variazioni seduta odierna (1D)</span>
              <span>Aggiornamento live</span>
            </div>
          </div>
        `;
      }

      const gainers = dayHoldings
        .filter(h => h._pct > 0 || (h._pct === 0 && h._val >= 0))
        .sort((a, b) => {
          if (b._pct !== a._pct) return b._pct - a._pct;
          return b._val - a._val;
        })
        .slice(0, 5);

      const losers = dayHoldings
        .filter(h => h._pct < 0 || (h._pct === 0 && h._val < 0))
        .sort((a, b) => {
          if (a._pct !== b._pct) return a._pct - b._pct;
          return a._val - b._val;
        })
        .slice(0, 5);

      const isValMode = (typeof activeMoversMode !== 'undefined' ? activeMoversMode : 'pct') === 'val';

      return `
        <div class="h-full flex flex-col -m-2 sm:-m-3 overflow-hidden select-none">
          <!-- Top Control Header: Matches Matrice Rendimenti -->
          <div class="px-2 sm:px-2.5 pt-1 pb-1 border-b border-gray-100 dark:border-white/5 shrink-0 bg-white/40 dark:bg-black/20">
            <div class="flex items-center justify-between gap-1">
              <div class="flex items-center space-x-1.5 min-w-0">
                <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 truncate">TOP WINNER / LOSER (1D)</span>
                <span class="px-1.5 py-0.2 rounded text-[9px] font-mono font-semibold bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300 shrink-0">1D</span>
              </div>
              <div class="inline-flex p-0.5 rounded-lg bg-gray-100 dark:bg-white/10 border border-gray-200/60 dark:border-white/10 text-[9px] sm:text-[10px] font-mono shrink-0">
                <button type="button" data-movers-mode="pct"
                  class="px-2 py-0.5 rounded text-[9px] sm:text-[10px] font-mono transition cursor-pointer ${!isValMode ? 'bg-white dark:bg-white/15 text-gray-900 dark:text-white font-bold shadow-xs' : 'text-gray-400 hover:text-gray-700 dark:hover:text-gray-300'}">
                  %
                </button>
                <button type="button" data-movers-mode="val"
                  class="px-2 py-0.5 rounded text-[9px] sm:text-[10px] font-mono transition cursor-pointer ${isValMode ? 'bg-white dark:bg-white/15 text-gray-900 dark:text-white font-bold shadow-xs' : 'text-gray-400 hover:text-gray-700 dark:hover:text-gray-300'}">
                  Valore
                </button>
              </div>
            </div>
          </div>

          <!-- Sticky Subheader Bar (MIGLIORI & PEGGIORI) -->
          <div class="px-2 py-0.5 bg-gray-50/95 dark:bg-[#18181b]/95 backdrop-blur border-b border-gray-200/60 dark:border-white/10 text-[9px] sm:text-[10px] font-bold font-mono text-gray-500 uppercase tracking-wider shrink-0 leading-none grid grid-cols-2 divide-x divide-gray-200/60 dark:divide-white/10">
            <div class="flex items-center pl-0.5 space-x-1 min-w-0 pr-1">
              <span class="w-1.5 h-1.5 rounded-full bg-emerald-500 inline-block shrink-0"></span>
              <span class="truncate">MIGLIORI (1D)</span>
            </div>
            <div class="flex items-center pl-2 space-x-1 min-w-0">
              <span class="w-1.5 h-1.5 rounded-full bg-rose-500 inline-block shrink-0"></span>
              <span class="truncate">PEGGIORI (1D)</span>
            </div>
          </div>

          <!-- Two Columns Body Content -->
          <div role="region" tabindex="0" aria-label="Top Winner e Loser della seduta odierna" class="flex-1 overflow-y-auto no-scrollbar grid grid-cols-2 divide-x divide-gray-100/80 dark:divide-white/5">
            <!-- Gainers (MIGLIORI) -->
            <div class="divide-y divide-gray-100/50 dark:divide-white/5 min-w-0">
              ${gainers.map(g => {
                const dayVal = g._val;
                const displayTicker = g.ticker.length > 8 ? g.ticker.slice(0, 6) + '..' : g.ticker;
                const valStr = formatEurSignedDec(dayVal, 2);
                const pctStr = formatPct(g._pct);

                const contentStr = isValMode
                  ? `${valStr} (${pctStr})`
                  : `${pctStr} (${valStr})`;

                return `
                  <div class="px-2 py-[2.5px] border-b border-gray-100 dark:border-white/5 hover:bg-gray-50/70 dark:hover:bg-white/5 transition select-none leading-tight flex items-center justify-between cursor-pointer"
                       data-open-asset="${g.ticker}">
                    <div class="flex items-center min-w-0 pr-1 space-x-1">
                      <span class="inline-flex items-center justify-center px-1 py-[1px] rounded font-black font-mono text-[9px] sm:text-[10px] tracking-tight leading-none bg-gray-100 dark:bg-white/10 text-gray-900 dark:text-gray-100 border border-gray-200/80 dark:border-white/10 shrink-0" title="${g.ticker}">
                        ${displayTicker}
                      </span>
                      ${g._isPre ? `
                        <span class="px-1 py-0.2 rounded text-[7px] sm:text-[8px] font-mono font-bold bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30 shrink-0" title="Pre-Market Live">PRE</span>
                      ` : ''}
                      <span class="text-[9px] sm:text-[10px] font-medium text-gray-500 dark:text-gray-400 truncate hidden sm:inline" title="${g.name || g.ticker}">
                        ${g.name || ''}
                      </span>
                    </div>
                    <div class="text-right flex items-center justify-end font-extrabold font-mono text-[10px] sm:text-[11px] tabular-nums leading-none shrink-0 text-[#16A34A] dark:text-[#4ADE80]">
                      ${contentStr}
                    </div>
                  </div>
                `;
              }).join('') || '<div class="p-3 text-center text-[10px] text-gray-400 font-mono">Nessun rialzo</div>'}
            </div>

            <!-- Losers (PEGGIORI) -->
            <div class="divide-y divide-gray-100/50 dark:divide-white/5 min-w-0">
              ${losers.map(l => {
                const dayVal = l._val;
                const displayTicker = l.ticker.length > 8 ? l.ticker.slice(0, 6) + '..' : l.ticker;
                const valStr = formatEurSignedDec(dayVal, 2);
                const pctStr = formatPct(l._pct);

                const contentStr = isValMode
                  ? `${valStr} (${pctStr})`
                  : `${pctStr} (${valStr})`;

                return `
                  <div class="px-2 py-[2.5px] border-b border-gray-100 dark:border-white/5 hover:bg-gray-50/70 dark:hover:bg-white/5 transition select-none leading-tight flex items-center justify-between cursor-pointer"
                       data-open-asset="${l.ticker}">
                    <div class="flex items-center min-w-0 pr-1 space-x-1">
                      <span class="inline-flex items-center justify-center px-1 py-[1px] rounded font-black font-mono text-[9px] sm:text-[10px] tracking-tight leading-none bg-gray-100 dark:bg-white/10 text-gray-900 dark:text-gray-100 border border-gray-200/80 dark:border-white/10 shrink-0" title="${l.ticker}">
                        ${displayTicker}
                      </span>
                      ${l._isPre ? `
                        <span class="px-1 py-0.2 rounded text-[7px] sm:text-[8px] font-mono font-bold bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30 shrink-0" title="Pre-Market Live">PRE</span>
                      ` : ''}
                      <span class="text-[9px] sm:text-[10px] font-medium text-gray-500 dark:text-gray-400 truncate hidden sm:inline" title="${l.name || l.ticker}">
                        ${l.name || ''}
                      </span>
                    </div>
                    <div class="text-right flex items-center justify-end font-extrabold font-mono text-[10px] sm:text-[11px] tabular-nums leading-none shrink-0 text-[#E11D48] dark:text-[#FB7185]">
                      ${contentStr}
                    </div>
                  </div>
                `;
              }).join('') || '<div class="p-3 text-center text-[10px] text-gray-400 font-mono">Nessun ribasso</div>'}
            </div>
          </div>

          <!-- Compact Footer: Matches Matrice Rendimenti -->
          <div class="px-2 py-1 border-t border-gray-100 dark:border-white/5 flex items-center justify-between text-[9px] sm:text-[10px] font-mono text-gray-400 shrink-0 bg-white/30 dark:bg-black/10">
            <span>Variazioni seduta odierna (1D)</span>
            <span>Top 5 rialzi e ribassi</span>
          </div>
        </div>
      `;
    },

    // 13b. Top Gainers & Losers All-Time (Movers All-Time)
    moversAllTime: (data) => {
      const allHoldings = data.activeHoldings || [];
      const gainers = allHoldings
        .filter(h => (Number(h.unrealizedPnlPercent) || 0) > 0)
        .sort((a, b) => (Number(b.unrealizedPnlPercent) || 0) - (Number(a.unrealizedPnlPercent) || 0))
        .slice(0, 3);

      const losers = allHoldings
        .filter(h => (Number(h.unrealizedPnlPercent) || 0) < 0)
        .sort((a, b) => (Number(a.unrealizedPnlPercent) || 0) - (Number(b.unrealizedPnlPercent) || 0))
        .slice(0, 3);

      return `
        <div class="h-full flex flex-col justify-between">
          <div class="flex items-center justify-between mb-2">
            <div class="flex items-center space-x-1 min-w-0">
              <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Movers All-Time</span>
              ${renderTooltip("Classifica dei migliori (Gainers) e peggiori (Losers) titoli in portafoglio in base alla plusvalenza/minusvalenza percentuale complessiva (P&L All-Time).", "Movers All-Time")}
            </div>
            <span class="text-[10px] font-mono text-gray-400">Storico</span>
          </div>
          <div class="grid grid-cols-2 gap-4 flex-1">
            <!-- Gainers -->
            <div class="space-y-2">
              <span class="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 uppercase font-mono">Gainers ▲</span>
              ${gainers.map(g => `
                <div class="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-xs font-mono flex items-center justify-between cursor-pointer hover:opacity-80 transition" data-open-asset="${g.ticker}">
                  <div class="min-w-0 pr-2">
                    <span class="font-bold text-gray-900 dark:text-white block truncate">${g.ticker}</span>
                    <span class="text-[10px] text-gray-400 block">${formatEur(g.marketValue)}</span>
                  </div>
                  <div class="text-right flex-shrink-0">
                    <span class="badge-profit tabular-nums inline-block">${formatPct(g.unrealizedPnlPercent)}</span>
                    <span class="text-[11px] font-bold block mt-0.5 text-emerald-600 dark:text-emerald-400 tabular-nums">${formatEurSignedDec(g.unrealizedPnl)}</span>
                  </div>
                </div>
              `).join('') || '<div class="text-xs text-gray-400 font-mono py-2">Nessun titolo in guadagno</div>'}
            </div>
            <!-- Losers -->
            <div class="space-y-2">
              <span class="text-[11px] font-semibold text-rose-600 dark:text-rose-400 uppercase font-mono">Losers ▼</span>
              ${losers.map(l => `
                <div class="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs font-mono flex items-center justify-between cursor-pointer hover:opacity-80 transition" data-open-asset="${l.ticker}">
                  <div class="min-w-0 pr-2">
                    <span class="font-bold text-gray-900 dark:text-white block truncate">${l.ticker}</span>
                    <span class="text-[10px] text-gray-400 block">${formatEur(l.marketValue)}</span>
                  </div>
                  <div class="text-right flex-shrink-0">
                    <span class="badge-loss tabular-nums inline-block">${formatPct(l.unrealizedPnlPercent)}</span>
                    <span class="text-[11px] font-bold block mt-0.5 text-rose-600 dark:text-rose-400 tabular-nums">${formatEurSignedDec(l.unrealizedPnl)}</span>
                  </div>
                </div>
              `).join('') || '<div class="text-xs text-gray-400 font-mono py-2">Nessun titolo in perdita</div>'}
            </div>
          </div>
        </div>
      `;
    },

    // Backward compatibility alias for legacy 'movers' ID
    movers: (data) => WIDGET_RENDERERS.moversDay(data),
    topWinnersLosers: (data) => WIDGET_RENDERERS.moversDay(data),

    // 14. Risk Concentration Index
    concentration: (data) => {
      const holdings = [...(data.activeHoldings || [])];
      holdings.sort((a, b) => b.weight - a.weight);
      const top3Weight = holdings.slice(0, 3).reduce((acc, h) => acc + h.weight, 0);
      const top5Weight = holdings.slice(0, 5).reduce((acc, h) => acc + h.weight, 0);
      const diversificationScore = Math.max(10, Math.round(100 - top3Weight * 0.8));

      return `
        <div class="h-full flex flex-col justify-between">
          <div class="flex items-center justify-between">
            <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Concentrazione</span>
            <span class="text-xs font-mono font-bold ${diversificationScore > 60 ? 'text-emerald-600' : 'text-amber-500'}">Score: ${diversificationScore}/100</span>
          </div>

          <div class="my-4 space-y-4 font-mono text-xs">
            <div>
              <div class="flex items-center justify-between text-gray-600 dark:text-gray-300 mb-1">
                <span>Top 3</span>
                <span class="font-bold tabular-nums">${top3Weight.toFixed(1)}%</span>
              </div>
              <div class="w-full bg-gray-200 dark:bg-white/10 h-2 rounded-full overflow-hidden">
                <div class="${top3Weight > 50 ? 'bg-amber-500' : 'bg-emerald-500'} h-full rounded-full transition-all" style="width: ${top3Weight}%"></div>
              </div>
            </div>

            <div>
              <div class="flex items-center justify-between text-gray-600 dark:text-gray-300 mb-1">
                <span>Top 5</span>
                <span class="font-bold tabular-nums">${top5Weight.toFixed(1)}%</span>
              </div>
              <div class="w-full bg-gray-200 dark:bg-white/10 h-2 rounded-full overflow-hidden">
                <div class="${top5Weight > 70 ? 'bg-amber-500' : 'bg-emerald-500'} h-full rounded-full transition-all" style="width: ${top5Weight}%"></div>
              </div>
            </div>
          </div>

          <div class="text-[10px] text-gray-400 font-mono flex items-center justify-between">
            <span>Asset: ${holdings.length}</span>
            <span>Max: ${holdings[0] ? holdings[0].weight.toFixed(1) + '%' : '0%'}</span>
          </div>
        </div>
      `;
    },

    // 14b. Ultime Notizie Portafoglio (News Scraper Widget - Top 5)
    news: (data) => {
      if (cachedPortfolioNews === null) {
        setTimeout(() => loadPortfolioNews(false), 20);
        return `
          <div class="h-full flex flex-col justify-between">
            <div class="flex items-center justify-between pb-2 border-b border-gray-100 dark:border-white/5 shrink-0">
              <div class="flex items-center space-x-1.5">
                <span class="text-sm">📰</span>
                <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Ultime Notizie Portafoglio</span>
              </div>
              <span class="text-[10px] font-mono text-gray-400">Caricamento...</span>
            </div>
            <div class="flex-1 flex flex-col items-center justify-center p-6 space-y-2">
              <div class="w-5 h-5 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin"></div>
              <span class="text-xs font-mono text-gray-400">Scansione notizie per i titoli in portafoglio...</span>
            </div>
          </div>
        `;
      }

      const newsItems = cachedPortfolioNews || [];
      if (newsItems.length === 0) {
        return `
          <div class="h-full flex flex-col justify-between">
            <div class="flex items-center justify-between pb-2 border-b border-gray-100 dark:border-white/5 shrink-0">
              <div class="flex items-center space-x-1.5">
                <span class="text-sm">📰</span>
                <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Ultime Notizie Portafoglio</span>
              </div>
              <button type="button" onclick="FolioTrackDashboard.refreshNews()" class="p-1 rounded text-gray-400 hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-gray-100 dark:hover:bg-white/5 transition cursor-pointer" title="Ricarica notizie">
                <svg id="news-refresh-icon" class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
              </button>
            </div>
            <div class="flex-1 flex flex-col items-center justify-center p-4 text-center">
              <span class="text-xs font-mono text-gray-400">Nessuna notizia recente per i titoli in portafoglio</span>
              <button type="button" onclick="FolioTrackDashboard.refreshNews()" class="mt-2 text-xs font-mono text-emerald-600 dark:text-emerald-400 underline cursor-pointer">
                Cerca news adesso
              </button>
            </div>
          </div>
        `;
      }

      const rowsHtml = newsItems.slice(0, 5).map(item => {
        const safeTicker = escapeHtml(item.ticker || '');
        const safeTime = escapeHtml(item.timeAgo || '');
        const safeTitle = escapeHtml(item.title || '');
        const safePublisher = escapeHtml(item.publisher || 'News');
        const safeLink = sanitizeDashboardHttpUrl(item.link) || '#';
        const hasValidLink = safeLink !== '#';
        return `
        <div class="py-1.5 first:pt-0 last:pb-0 flex items-center gap-2 min-w-0 group" data-news-row="single-line">
          <span class="px-1.5 py-0.5 rounded font-mono text-[10px] font-bold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 shrink-0">${safeTicker}</span>
          <span class="font-mono text-[10px] text-gray-400 shrink-0 whitespace-nowrap tabular-nums">${safeTime}</span>
          ${hasValidLink
            ? `<a href="${safeLink}" target="_blank" rel="noopener noreferrer" title="${safeTitle} (${safePublisher})" class="flex-1 min-w-0 flex items-center gap-1 text-xs font-medium text-gray-900 dark:text-gray-100 group-hover:text-emerald-600 dark:group-hover:text-emerald-400 transition-colors">
                <span class="truncate">${safeTitle}</span>
                <svg class="w-3 h-3 text-gray-400 group-hover:text-emerald-500 shrink-0 opacity-60 group-hover:opacity-100" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                </svg>
              </a>`
            : `<span title="${safeTitle} (${safePublisher})" class="flex-1 min-w-0 truncate text-xs font-medium text-gray-900 dark:text-gray-100">${safeTitle}</span>`
          }
        </div>
      `;
      }).join('');

      return `
        <div class="h-full flex flex-col justify-between overflow-hidden">
          <div class="flex items-center justify-between pb-1.5 border-b border-gray-100 dark:border-white/5 shrink-0">
            <div class="flex items-center space-x-1.5">
              <span class="text-sm">📰</span>
              <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Ultime Notizie Portafoglio</span>
              <span class="text-[9px] font-mono text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-1 rounded font-bold">5 news</span>
            </div>
            <button type="button" onclick="FolioTrackDashboard.refreshNews()" class="p-1 rounded text-gray-400 hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-gray-100 dark:hover:bg-white/5 transition cursor-pointer" title="Rileggi le ultime news dal web">
              <svg id="news-refresh-icon" class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
            </button>
          </div>
          <div class="flex-1 overflow-y-auto no-scrollbar py-1.5 divide-y divide-gray-100 dark:divide-white/5">
            ${rowsHtml}
          </div>
          <div class="pt-1.5 border-t border-gray-100 dark:border-white/5 text-[10px] font-mono text-gray-400 flex items-center justify-between shrink-0">
            <span>Fonti: Google & Yahoo</span>
            <span>Titoli: ${data.activeHoldings ? data.activeHoldings.length : 0}</span>
          </div>
        </div>
      `;
    },

    // 15. TWRR (Time-Weighted Rate of Return)
    twrr: (data) => {
      const m = data.performanceMetrics || {};
      const twrMap = m.twr || {};
      const gainMap = m.periodGain || {};
      const twrrVal = twrMap[activeTwrrPeriod] !== undefined ? Number(twrMap[activeTwrrPeriod]) : (Number(data.totals?.unrealizedPnlPercent) || 0);
      const gainVal = gainMap[activeTwrrPeriod] !== undefined ? Number(gainMap[activeTwrrPeriod]) : (Number(data.totals?.unrealizedPnl) || 0);
      const isPos = twrrVal >= 0;
      const periods = ['1M', '3M', '6M', '1Y', '3Y', 'ALL'];

      const pillsHtml = periods.map(p => `
        <button type="button" data-twrr-period="${p}" class="px-1.5 py-0.5 rounded text-[10px] font-mono transition cursor-pointer ${activeTwrrPeriod === p ? 'bg-emerald-600 text-white font-bold shadow-xs' : 'text-gray-400 hover:text-gray-900 dark:hover:text-white bg-gray-100 dark:bg-white/5'}">
          ${p}
        </button>
      `).join('');

      return `
        <div class="h-full flex flex-col justify-between">
          <div class="flex items-center justify-between gap-1">
            <div class="flex items-center space-x-1 min-w-0">
              <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">TWRR</span>
              ${renderTooltip("TWRR (Time-Weighted Rate of Return): misura il rendimento percentuale puro generato dalla gestione degli investimenti, neutralizzando l'effetto distorsivo dei flussi di cassa in entrata e uscita. È lo standard istituzionale CFA/GIPS per valutare la reale efficacia della strategia.", "TWRR (Time-Weighted Return)")}
            </div>
            <div class="flex items-center space-x-1">
              ${pillsHtml}
            </div>
          </div>
          <div class="my-1.5">
            <div class="text-2xl font-bold font-mono tabular-nums tracking-tight ${isPos ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}">
              ${formatPct(twrrVal)}
            </div>
          </div>
          <div class="flex items-center justify-between text-[11px] font-mono text-gray-400">
            <span class="${gainVal >= 0 ? 'text-emerald-600/90 dark:text-emerald-400/90 font-semibold' : 'text-rose-600/90 dark:text-rose-400/90 font-semibold'}">${formatEurSigned(gainVal)} (${activeTwrrPeriod})</span>
            <span class="text-[10px] uppercase text-gray-400 tracking-wider" title="Time-Weighted Rate of Return">TWRR</span>
          </div>
        </div>
      `;
    },

    // 16. MWRR / XIRR (Money-Weighted Rate of Return)
    mwrr: (data) => {
      const m = data.performanceMetrics || {};
      const xirrVal = m.xirr !== undefined ? Number(m.xirr) : 0;
      const totVal = Number(data.totals?.totalValue) || 0;
      const invCap = Number(data.totals?.investedCapital) || 0;
      const fallbackRoi = invCap > 0 ? ((totVal - invCap) / invCap) * 100 : (Number(data.totals?.unrealizedPnlPercent) || 0);
      const roiVal = m.roi !== undefined ? Number(m.roi) : fallbackRoi;
      const isPos = xirrVal >= 0;
      return `
        <div class="h-full flex flex-col justify-between">
          <div class="flex items-center justify-between">
            <div class="flex items-center space-x-1 min-w-0">
              <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">MWRR</span>
              ${renderTooltip("MWRR / XIRR (Money-Weighted Rate of Return / Tasso Interno di Rendimento): calcola il rendimento annuo ponderato sull'esatto timing e importo dei conferimenti e prelievi di capitale. Riflette l'effettivo rendimento finanziario sperimentato dall'investitore.", "MWRR / XIRR (TIR)")}
            </div>
            <span class="badge-profit text-[10px] uppercase font-mono">XIRR</span>
          </div>
          <div class="my-1.5">
            <div class="text-2xl font-bold font-mono tabular-nums tracking-tight ${isPos ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}">
              ${formatPct(xirrVal)} <span class="text-xs font-normal text-gray-500">p.a.</span>
            </div>
          </div>
          <div class="flex items-center justify-between text-[11px] font-mono text-gray-400">
            <span class="flex items-center">ROI: <strong class="ml-1 ${roiVal >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}">${formatPct(roiVal)}</strong>${renderTooltip("ROI (Return on Investment): rendimento complessivo cumulato sul capitale totale netto versato.", "ROI")}</span>
            <span class="text-[10px] uppercase text-gray-400 tracking-wider" title="Money-Weighted Rate of Return (TIR / XIRR)">MWRR</span>
          </div>
        </div>
      `;
    },

    // 17. Drawdown & ATH (All-Time High)
    drawdown: (data) => {
      const m = data.performanceMetrics || {};
      const maxDd = Number(m.maxDrawdown) || 0;
      const curDd = Number(m.currentDrawdown) || 0;
      const peak = Number(m.peak) || (Number(data.totals?.totalValue) || 0);
      const recoveryPct = Math.max(0, Math.min(100, 100 - curDd));
      return `
        <div class="h-full flex flex-col justify-between">
          <div class="flex items-center justify-between">
            <div class="flex items-center space-x-1 min-w-0">
              <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">DD</span>
              ${renderTooltip("Drawdown: flessione percentuale dal massimo valore storico assoluto (ATH). Il 'Max DD' rappresenta la caduta massima registrata nella storia del portafoglio, fondamentale per valutare il rischio di perdita temporanea.", "Drawdown & Max DD")}
            </div>
            <span class="px-1.5 py-0.5 rounded text-[10px] font-mono font-medium ${curDd > 5 ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300' : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'}">Max -${maxDd.toFixed(2)}%</span>
          </div>
          <div class="my-1.5 flex items-baseline justify-between">
            <div class="text-2xl font-bold font-mono tabular-nums tracking-tight text-rose-600 dark:text-rose-400">
              ${curDd > 0.005 ? `-${curDd.toFixed(2)}%` : '0.00%'}
            </div>
            <div class="text-[11px] font-mono text-gray-500">da ATH</div>
          </div>
          <div>
            <div class="flex items-center justify-between text-[11px] font-mono text-gray-400 mb-1">
              <span class="flex items-center">ATH: ${formatEur(peak)}${renderTooltip("All-Time High: massimo valore patrimoniale assoluto mai raggiunto dal portafoglio nel tempo.", "ATH (Picco Storico)")}</span>
              <span>Data: ${m.maxDrawdownDate ? m.maxDrawdownDate.slice(0, 10) : '-'}</span>
            </div>
            <div class="w-full bg-gray-200 dark:bg-white/10 h-1.5 rounded-full overflow-hidden" title="Livello attuale rispetto al massimo storico ATH">
              <div class="bg-emerald-500 h-full rounded-full transition-all duration-500" style="width: ${recoveryPct}%"></div>
            </div>
          </div>
        </div>
      `;
    },

    // 18. Risk & Efficiency Metrics (Volatility, Sharpe, Historical Days)
    riskMetrics: (data) => {
      const m = data.performanceMetrics || {};
      const vol = Number(m.annualizedVolatility) || 0;
      const sharpe = m.sharpeRatio !== undefined && m.sharpeRatio !== null ? Number(m.sharpeRatio) : 0;
      const pts = m.dailyPointsCount || 0;
      return `
        <div class="h-full flex flex-col justify-between">
          <div class="flex items-center justify-between">
            <div class="flex items-center space-x-1 min-w-0">
              <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Rischio & Sharpe</span>
              ${renderTooltip("Indicatori di rischio ed efficienza del portafoglio: quantificano la volatilità annualizzata e la remunerazione del rischio assunto rispetto al tasso privo di rischio.", "Rischio & Efficienza")}
            </div>
            <span class="badge-profit text-[10px] uppercase font-mono">Rischio</span>
          </div>
          <div class="my-1.5 grid grid-cols-2 gap-2">
            <div class="bg-gray-50 dark:bg-white/5 p-2 rounded-lg border border-gray-100 dark:border-white/5">
              <div class="text-[10px] uppercase font-mono text-gray-400 flex items-center justify-between">
                <span>Vol. Ann.</span>
                ${renderTooltip("Deviazione standard dei rendimenti giornalieri annualizzata su 252 giorni di borsa. Misura l'ampiezza tipica delle oscillazioni di valore del portafoglio.", "Volatilità Annualizzata")}
              </div>
              <div class="text-sm sm:text-base font-bold font-mono text-gray-900 dark:text-white tabular-nums">${vol.toFixed(2)}%</div>
            </div>
            <div class="bg-gray-50 dark:bg-white/5 p-2 rounded-lg border border-gray-100 dark:border-white/5">
              <div class="text-[10px] uppercase font-mono text-gray-400 flex items-center justify-between">
                <span>Sharpe</span>
                ${renderTooltip("Indice di Sharpe: rapporto tra extra-rendimento annuo composto (CAGR TWRR rispetto al tasso risk-free del 2,5%) e la volatilità annualizzata sullo stesso orizzonte. Più è alto (> 1,0), migliore è l'efficienza rendimento/rischio.", "Indice di Sharpe")}
              </div>
              <div class="text-sm sm:text-base font-bold font-mono tabular-nums ${sharpe >= 1 ? 'text-emerald-600 dark:text-emerald-400' : (sharpe < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-gray-900 dark:text-white')}">${sharpe >= 0 ? '+' : ''}${sharpe.toFixed(2)}</div>
            </div>
          </div>
          <div class="flex items-center justify-between text-[11px] font-mono text-gray-400">
            <span>Dati: <strong>${pts} gg</strong></span>
            <span class="text-[10px] text-gray-400" title="Volatilità annualizzata calcolata su 252 giorni">252gg</span>
          </div>
        </div>
      `;
    },

    // 19. Multi-Period Performance Matrix (Redesigned with Ultra-Compact Category Quotes Density)
    performanceMatrix: (data) => {
      const m = data.performanceMetrics || {};
      const twrMap = m.twr || {};
      const gainMap = m.periodGain || {};

      const allPeriods = [
        { key: '1M', label: '1 Mese', years: 1/12, group: 'SHORT' },
        { key: '3M', label: '3 Mesi', years: 0.25, group: 'SHORT' },
        { key: '6M', label: '6 Mesi', years: 0.5, group: 'SHORT' },
        { key: '1Y', label: '1 Anno', years: 1.0, group: 'SHORT' },
        { key: '3Y', label: '3 Anni', years: 3.0, group: 'LONG' },
        { key: '5Y', label: '5 Anni', years: 5.0, group: 'LONG' },
        { key: 'ALL', label: 'Da Inizio', years: null, group: 'LONG' }
      ];

      let currentFilter = (typeof activePerfMatrixFilter !== 'undefined') ? activePerfMatrixFilter : 'ALL';
      let activePeriods = allPeriods;
      if (currentFilter === 'SHORT') {
        activePeriods = allPeriods.filter(p => p.group === 'SHORT');
      } else if (currentFilter === 'LONG') {
        activePeriods = allPeriods.filter(p => p.group === 'LONG');
      } else if (currentFilter !== 'ALL') {
        activePeriods = allPeriods.filter(p => p.key === currentFilter);
        if (activePeriods.length === 0) {
          currentFilter = 'ALL';
          activePeriods = allPeriods;
        }
      }

      // Summary KPIs for header (ALL period or current scope)
      const allTwr = twrMap['ALL'] !== undefined ? Number(twrMap['ALL']) : null;
      const allGain = gainMap['ALL'] !== undefined ? Number(gainMap['ALL']) : null;
      const allTwrStr = allTwr !== null ? formatPct(allTwr) : '--';
      const allGainStr = allGain !== null ? formatEurSigned(allGain) : '--';

      // Specific filter selectors (Pills & Dropdown) matching categoryQuotes
      const filterTabs = [
        { id: 'ALL', label: 'Tutti', count: allPeriods.length },
        { id: 'SHORT', label: 'Breve', count: 4 },
        { id: 'LONG', label: 'Lungo', count: 3 }
      ];

      const pillButtons = filterTabs.map(tab => {
        const isActive = currentFilter === tab.id;
        return `
          <button type="button"
            class="px-1.5 py-0.5 rounded-md text-[9px] sm:text-[10px] font-mono font-medium transition shrink-0 cursor-pointer ${isActive ? 'bg-amber-600 text-white font-bold shadow-xs' : 'text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white bg-gray-100 dark:bg-white/5'}"
            data-perfmatrix-filter="${tab.id}">
            ${tab.label} <span class="opacity-75 text-[8px] sm:text-[9px]">(${tab.count})</span>
          </button>
        `;
      }).join('');

      const selectOptions = [
        `<option value="ALL" ${currentFilter === 'ALL' ? 'selected' : ''}>Tutti i Periodi (${allPeriods.length})</option>`,
        `<option value="SHORT" ${currentFilter === 'SHORT' ? 'selected' : ''}>Breve (1M - 1A)</option>`,
        `<option value="LONG" ${currentFilter === 'LONG' ? 'selected' : ''}>Lungo (3A - All)</option>`,
        ...allPeriods.map(p => `<option value="${p.key}" ${currentFilter === p.key ? 'selected' : ''}>${p.label} (${p.key})</option>`)
      ].join('');

      const rowsHtml = activePeriods.map(p => {
        const tVal = twrMap[p.key] !== undefined ? Number(twrMap[p.key]) : null;
        const gVal = gainMap[p.key] !== undefined ? Number(gainMap[p.key]) : null;
        const hasData = tVal !== null;
        const isPos = (tVal || 0) >= 0;
        const actualYears = (m.periodYears && m.periodYears[p.key] !== undefined)
          ? Number(m.periodYears[p.key])
          : p.years;

        let annStr = '-';
        if (hasData && tVal > -100) {
          if (p.key === 'ALL' && actualYears && actualYears >= 1.0) {
            const ann = (Math.pow(1.0 + tVal / 100.0, 1.0 / actualYears) - 1.0) * 100.0;
            annStr = `${ann >= 0 ? '+' : ''}${ann.toFixed(1)}% a.`;
          } else if (p.years && p.years >= 2.0) {
            const effYears = (actualYears && actualYears > 0.25 && actualYears < p.years * 0.9) ? actualYears : p.years;
            const ann = (Math.pow(1.0 + tVal / 100.0, 1.0 / effYears) - 1.0) * 100.0;
            annStr = `${ann >= 0 ? '+' : ''}${ann.toFixed(1)}% a.`;
          } else if (p.years === 1.0) {
            if (actualYears && actualYears >= 0.95) {
              annStr = `${tVal >= 0 ? '+' : ''}${tVal.toFixed(1)}% a.`;
            } else if (!m.periodYears) {
              annStr = `${tVal >= 0 ? '+' : ''}${tVal.toFixed(1)}% a.`;
            }
          }
        }

        let twrBadgeHtml = '<span class="text-[10px] font-mono text-gray-400 leading-none">--</span>';
        if (hasData) {
          if (isPos) {
            twrBadgeHtml = `
              <span class="inline-flex items-center justify-center px-1 py-[1px] rounded font-bold font-mono text-[9px] sm:text-[10px] tabular-nums leading-none" style="background-color: #DCFCE7; color: #15803D;">
                ${formatPct(tVal)}
              </span>
            `;
          } else {
            twrBadgeHtml = `
              <span class="inline-flex items-center justify-center px-1 py-[1px] rounded font-bold font-mono text-[9px] sm:text-[10px] tabular-nums leading-none" style="background-color: #FFE4E6; color: #BE123C;">
                ${formatPct(tVal)}
              </span>
            `;
          }
        }

        let gainHtml = '<span class="text-[10px] font-mono text-gray-400 leading-none">--</span>';
        if (gVal !== null) {
          const gainColor = gVal > 0 ? 'text-[#15803D] dark:text-[#4ADE80]' : (gVal < 0 ? 'text-[#BE123C] dark:text-[#FB7185]' : 'text-gray-500');
          gainHtml = `
            <span class="text-right font-extrabold font-mono text-[10px] sm:text-[11px] tabular-nums leading-none ${gainColor}">
              ${formatEurSigned(gVal)}
            </span>
          `;
        }

        return `
          <div class="px-2 py-[2px] border-b border-gray-100 dark:border-white/5 hover:bg-gray-50/70 dark:hover:bg-white/5 transition select-none leading-tight"
               style="display: grid; grid-template-columns: 1.25fr 1.15fr 1.2fr 1.1fr; align-items: center;">
            <!-- Periodo Badge + Label -->
            <div class="text-left pl-0.5 flex items-center min-w-0">
              <span class="inline-flex items-center justify-center px-1 py-[1px] rounded font-black font-mono text-[9px] sm:text-[10px] tracking-tight leading-none bg-gray-100 dark:bg-white/10 text-gray-900 dark:text-gray-100 border border-gray-200/80 dark:border-white/10 mr-1.5 shrink-0">
                ${p.key}
              </span>
              <span class="text-[10px] sm:text-[11px] font-medium text-gray-800 dark:text-gray-200 truncate">
                ${p.label}
              </span>
            </div>

            <!-- TWRR -->
            <div class="text-right flex items-center justify-end leading-none">
              ${twrBadgeHtml}
            </div>

            <!-- Guadagno (P&L) -->
            <div class="text-right pr-1 flex items-center justify-end leading-none">
              ${gainHtml}
            </div>

            <!-- Annualizzato -->
            <div class="text-right pr-0.5 font-mono text-[10px] sm:text-[11px] text-gray-500 dark:text-gray-400 tabular-nums leading-none">
              ${annStr}
            </div>
          </div>
        `;
      }).join('');

      return `
        <div class="h-full flex flex-col -m-2 sm:-m-3 overflow-hidden select-none">
          <!-- Top Control Header: Scope summary + Period selectors -->
          <div class="px-2 sm:px-2.5 pt-1 pb-1 border-b border-gray-100 dark:border-white/5 shrink-0 bg-white/40 dark:bg-black/20">
            <div class="flex items-center justify-between gap-1 mb-1">
              <div class="flex items-center space-x-1.5 min-w-0">
                <span class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 truncate">Matrice Rendimenti</span>
                ${renderTooltip("Tabella comparativa dei rendimenti TWRR su orizzonti standardizzati (1M, 3M, 6M, 1A, 3A, 5A, Da Inizio). Per periodi superiori a 1 anno mostra anche il CAGR (tasso annuo composto equivalente).", "Matrice Rendimenti Multi-Periodo")}
                <span class="px-1.5 py-0.2 rounded text-[9px] font-mono font-semibold bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300 shrink-0">TWRR</span>
              </div>

              <!-- Scope KPIs (DA INIZIO & P&L TOT) + Recalculate Button -->
              <div class="flex items-center space-x-1.5 text-right shrink-0">
                <div class="leading-none">
                  <span class="text-[7px] sm:text-[8px] font-bold uppercase tracking-wider text-gray-400 font-mono block leading-none">DA INIZIO</span>
                  <span class="text-[10px] sm:text-[11px] font-mono font-bold leading-tight ${allTwr >= 0 ? 'text-[#16A34A] dark:text-[#4ADE80]' : 'text-[#E11D48] dark:text-[#FB7185]'}">${allTwrStr}</span>
                </div>
                <div class="border-l border-gray-200 dark:border-white/10 pl-1.5 leading-none">
                  <span class="text-[7px] sm:text-[8px] font-bold uppercase tracking-wider text-gray-400 font-mono block leading-none">P&L TOT.</span>
                  <span class="text-[9px] sm:text-[10px] font-mono font-bold leading-tight ${allGain >= 0 ? 'text-[#16A34A] dark:text-[#4ADE80]' : 'text-[#E11D48] dark:text-[#FB7185]'}">${allGainStr}</span>
                </div>
                <button type="button" data-action="recalculate-perf" title="Ricalcola rendimenti e serie storiche" class="p-1 text-gray-400 hover:text-emerald-500 rounded transition cursor-pointer">
                  <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                  </svg>
                </button>
              </div>
            </div>

            <!-- Specific Period Selectors (Pills & Dropdown) -->
            <div class="flex items-center justify-between gap-1">
              <div class="flex items-center space-x-1 overflow-x-auto no-scrollbar py-0.5 flex-1 min-w-0">
                ${pillButtons}
              </div>
              <div class="shrink-0 pl-1">
                <select data-perfmatrix-select class="text-[9px] sm:text-[10px] font-mono font-semibold py-0.5 px-1 rounded bg-gray-100 dark:bg-white/10 text-gray-700 dark:text-gray-200 border-0 focus:ring-1 focus:ring-amber-500 cursor-pointer max-w-[110px] truncate" aria-label="Seleziona periodo">
                  ${selectOptions}
                </select>
              </div>
            </div>
          </div>

          <!-- Single Sticky Table Header -->
          <div class="px-2 py-0.5 bg-gray-50/95 dark:bg-[#18181b]/95 backdrop-blur border-b border-gray-200/60 dark:border-white/10 text-[9px] sm:text-[10px] font-bold font-mono text-gray-500 uppercase tracking-wider shrink-0 leading-none"
               style="display: grid; grid-template-columns: 1.25fr 1.15fr 1.2fr 1.1fr; align-items: center;">
            <div class="text-left pl-0.5">PERIODO</div>
            <div class="text-right">TWRR</div>
            <div class="text-right pr-1">P&L TOT.</div>
            <div class="text-right pr-0.5">ANN.</div>
          </div>

          <!-- Table Body Content -->
          <div role="region" tabindex="0" aria-label="Elenco rendimenti per periodo" class="flex-1 overflow-y-auto no-scrollbar divide-y divide-gray-100/50 dark:divide-white/5">
            ${rowsHtml}
          </div>

          <!-- Compact Footer -->
          <div class="px-2 py-1 border-t border-gray-100 dark:border-white/5 flex items-center justify-between text-[9px] sm:text-[10px] font-mono text-gray-400 shrink-0 bg-white/30 dark:bg-black/10">
            <span>TWRR depurato da flussi</span>
            <span class="text-emerald-600 dark:text-emerald-400 font-semibold cursor-pointer hover:underline" onclick="FolioTrackDashboard.openDrawer()">Personalizza</span>
          </div>
        </div>
      `;
    }
  };

  /**
   * Helper to render or update a Chart.js Donut
   */
  function renderDonutChart(canvasId, labels, values) {
    const canvas = document.getElementById(canvasId);
    if (!canvas || typeof Chart === 'undefined') return;

    if (activeCharts[canvasId]) {
      activeCharts[canvasId].destroy();
      delete activeCharts[canvasId];
    }

    const hasData = values && values.some(v => v > 0);
    const chartLabels = hasData ? labels : ['Nessun Dato'];
    const chartData = hasData ? values : [1];
    const bgColors = hasData
      ? PASTEL_COLORS.slice(0, labels.length)
      : ['#9c998e33'];

    const isDark = document.documentElement.classList.contains('dark');
    const textColor = isDark ? '#a1a1aa' : '#71717a';

    activeCharts[canvasId] = new Chart(canvas, {
      type: 'doughnut',
      data: {
        labels: chartLabels,
        datasets: [{
          data: chartData,
          backgroundColor: bgColors,
          borderWidth: 1.5,
          borderColor: isDark ? '#141416' : '#ffffff'
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            position: 'right',
            labels: {
              boxWidth: 8,
              boxHeight: 8,
              color: textColor,
              font: { family: 'JetBrains Mono', size: 9 },
              padding: 6
            }
          },
          tooltip: {
            callbacks: {
              label: (ctx) => {
                if (!hasData) return ' Nessun Dato';
                return ` ${ctx.label}: ${formatEur(ctx.raw)}`;
              }
            }
          }
        },
        cutout: '68%'
      }
    });
  }

  /**
   * Renders all chart widgets with active data
   */
  function renderAllCharts(data) {
    if (!data) return;

    // Accounts Chart: Portfolios (Aggregate) or Assets vs Cash (Individual)
    if (data.isAggregate) {
      const accLabels = (data.portfolios || []).map(p => p.name);
      const accValues = (data.portfolios || []).map(p => p.totalValue);
      renderDonutChart('chart-accounts', accLabels, accValues);
    } else {
      const p = data.selectedPortfolio || (data.portfolios && data.portfolios[0]);
      const cashVal = p?.metrics?.currentCash || 0;
      const assetVal = Math.max(0, (p?.metrics?.totalValue || 0) - cashVal);
      renderDonutChart('chart-accounts', ['Titoli', 'Liquidità'], [assetVal, cashVal]);
    }

    // Asset Classes Chart
    const allocClasses = (data.totals && data.totals.allocations && data.totals.allocations.byAssetClass) || {};
    const clsKeys = Object.keys(allocClasses);
    const clsLabelMap = {
      DEPOSITO_VINCOLATO: 'Conto Deposito',
      CONTO_DEPOSITO: 'Conto Deposito',
      BUONO_POSTALE: 'Buono Postale',
      TFR: 'TFR',
      FONDO_PENSIONE: 'Fondo Pensione',
      EQUITY: 'Azioni',
      ETF: 'ETF',
      BOND: 'Obbligazioni',
      CASH: 'Liquidità',
      CRYPTO: 'Crypto',
      COMMODITY: 'Materie Prime'
    };
    const clsLabels = clsKeys.map(k => clsLabelMap[k] || k);
    const clsValues = clsKeys.map(k => allocClasses[k].value);
    renderDonutChart('chart-classes', clsLabels, clsValues);

    // Regions Chart
    const allocRegions = (data.totals && data.totals.allocations && data.totals.allocations.byRegion) || {};
    const regLabels = Object.keys(allocRegions);
    const regValues = regLabels.map(k => allocRegions[k].value);
    renderDonutChart('chart-regions', regLabels, regValues);

    // GICS Sectors Chart
    const allocSectors = (data.totals && data.totals.allocations && data.totals.allocations.bySector) || {};
    const secLabels = Object.keys(allocSectors);
    const secValues = secLabels.map(k => allocSectors[k].value);
    renderDonutChart('chart-sectors', secLabels, secValues);

    // Performance & Net Worth History Chart
    if (!hiddenWidgets.has('performanceChart')) {
      renderPerformanceChart(selectedPortfolioId, activeHistoryRange, activeHistoryMetric);
    }

    // Weekly Gains Bar Chart
    if (!hiddenWidgets.has('weeklyGains') && document.getElementById('chart-weekly-gains')) {
      renderWeeklyGainsChart(selectedPortfolioId, activeWeeklyGainsWeeks);
    }
  }

  /**
   * Helper to render or update the Performance & NAV history line chart
   */
  let perfChartRequestSeq = 0;

  async function renderPerformanceChart(portfolioId, range, metric) {
    const canvas = document.getElementById('chart-performance');
    if (!canvas || typeof Chart === 'undefined') return;

    const reqSeq = ++perfChartRequestSeq;
    const loadingEl = document.getElementById('chart-perf-loading');
    if (loadingEl) loadingEl.classList.remove('hidden');

    try {
      const qParams = new URLSearchParams();
      if (portfolioId && portfolioId !== 'all') {
        qParams.append('portfolioId', portfolioId);
      }
      qParams.append('range', range);
      const isCustom = Boolean(customHistoryRange && customHistoryRange.startDate && customHistoryRange.endDate);
      if (isCustom) {
        qParams.append('startDate', customHistoryRange.startDate);
        qParams.append('endDate', customHistoryRange.endDate);
      }
      let effectiveScope = 'all';
      if (activePerfBenchmark) {
        qParams.append('benchmark', activePerfBenchmark);
        if (activePerfScope) {
          effectiveScope = activePerfScope;
          qParams.append('scope', effectiveScope);
        }
      }

      let res = await fetch(`/api/history/performance?${qParams.toString()}`);
      if (reqSeq !== perfChartRequestSeq) return;
      if (!res.ok) throw new Error('Network error');
      let data = await res.json();
      if (reqSeq !== perfChartRequestSeq) return;
      if (!data.success) throw new Error(data.error || 'API error');

      // Fallback to full portfolio scope if filtered scope (e.g. equity_only on Buoni Postali / Bond / Deposit portfolio) returns empty
      if (Array.isArray(data.series) && data.series.length === 0 && effectiveScope !== 'all') {
        const fallbackParams = new URLSearchParams();
        if (portfolioId && portfolioId !== 'all') {
          fallbackParams.append('portfolioId', portfolioId);
        }
        fallbackParams.append('range', range);
        if (isCustom) {
          fallbackParams.append('startDate', customHistoryRange.startDate);
          fallbackParams.append('endDate', customHistoryRange.endDate);
        }
        if (activePerfBenchmark) {
          fallbackParams.append('benchmark', activePerfBenchmark);
        }
        fallbackParams.append('scope', 'all');
        const fbRes = await fetch(`/api/history/performance?${fallbackParams.toString()}`);
        if (reqSeq !== perfChartRequestSeq) return;
        if (fbRes.ok) {
          const fbData = await fbRes.json();
          if (reqSeq !== perfChartRequestSeq) return;
          if (fbData && fbData.success && Array.isArray(fbData.series) && fbData.series.length > 0) {
            data = fbData;
            effectiveScope = 'all';
          }
        }
      }

      const series = data.series || [];
      const hasBenchmark = Boolean(data.benchmark && Array.isArray(data.benchmark.series) && data.benchmark.series.length > 0);
      const isMetricNav = metric === 'NAV' && !hasBenchmark;
      const isMetricVol = metric === 'VOLATILITY';

      // Synchronize benchmark and scope DOM select elements if rendered
      const benchSelect = document.getElementById('perf-benchmark-select');
      const scopeSelect = document.getElementById('perf-scope-select');
      const scopeCont = document.getElementById('perf-scope-container');
      if (benchSelect && benchSelect.value !== activePerfBenchmark) {
        benchSelect.value = activePerfBenchmark;
      }
      if (scopeSelect && scopeSelect.value !== activePerfScope) {
        scopeSelect.value = activePerfScope;
      }
      if (scopeCont && scopeSelect) {
        if (activePerfBenchmark) {
          scopeCont.classList.remove('opacity-40', 'pointer-events-none');
          scopeSelect.disabled = false;
        } else {
          scopeCont.classList.add('opacity-40', 'pointer-events-none');
          scopeSelect.disabled = true;
        }
      }

      // Render or update volatility comparison banner
      const volBox = document.getElementById('perf-volatility-box');
      if (volBox) {
        if (hasBenchmark && data.benchmark && data.benchmark.volatilityComparison) {
          const vc = data.benchmark.volatilityComparison;
          const isLess = vc.isLessVolatile;
          const badgeClass = isLess
            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-500/20'
            : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-500/20';
          const badgeText = isLess
            ? `🛡️ -${Math.abs(vc.diff)}% Più Stabile`
            : `⚡ +${vc.diff}% Più Volatile`;
          volBox.className = 'flex flex-wrap items-center justify-between gap-1.5 py-1 px-2 my-0.5 rounded-lg bg-gray-50/90 dark:bg-white/[0.03] border border-gray-200/60 dark:border-white/10 text-[10px] sm:text-[11px] font-mono shrink-0 transition-all';
          volBox.innerHTML = `
            <div class="flex items-center space-x-1.5 min-w-0 flex-wrap">
              <span class="text-gray-400 font-semibold uppercase text-[9px] sm:text-[10px] shrink-0">Volatilità:</span>
              <span class="font-bold text-gray-900 dark:text-white shrink-0">Portafoglio ${(vc.portfolioVolatility || 0).toFixed(1)}%</span>
              <span class="text-gray-400 shrink-0">vs</span>
              <span class="font-bold text-purple-600 dark:text-purple-400 shrink-0">${data.benchmark.name} ${(vc.benchmarkVolatility || 0).toFixed(1)}%</span>
              <span class="px-1.5 py-0.2 rounded text-[9px] font-bold ${badgeClass} shrink-0">
                ${badgeText}
              </span>
            </div>
            <div class="flex items-center space-x-2 text-gray-500 dark:text-gray-400 text-[10px] shrink-0">
              <span title="Beta: sensibilità alle oscillazioni del mercato (< 1 = difensivo, > 1 = reattivo)">Beta: <strong class="text-gray-800 dark:text-gray-200">${vc.beta}</strong></span>
              <span title="Correlazione di Pearson (-1 a +1)">Corr: <strong class="text-gray-800 dark:text-gray-200">${vc.correlation}</strong></span>
            </div>
          `;
          volBox.classList.remove('hidden');
        } else if (isMetricVol) {
          volBox.className = 'flex items-center justify-between gap-1.5 py-1 px-2 my-0.5 rounded-lg bg-gray-50/90 dark:bg-white/[0.03] border border-gray-200/60 dark:border-white/10 text-[10px] sm:text-[11px] font-mono shrink-0 transition-all';
          volBox.innerHTML = `
            <div class="flex items-center space-x-1.5">
              <span class="text-gray-400 font-semibold uppercase text-[9px] sm:text-[10px]">Volatilità Portafoglio (${range}):</span>
              <span class="font-bold text-gray-900 dark:text-white">${(data.portfolioVolatility || 0).toFixed(2)}% annualizzata</span>
            </div>
            <div class="text-[10px] text-gray-400">
              Curva rolling 20 giorni (252 gg borsa)
            </div>
          `;
          volBox.classList.remove('hidden');
        } else {
          volBox.classList.add('hidden');
          volBox.innerHTML = '';
        }
      }

      // Update widget header dynamic badges
      const valEl = document.getElementById('perf-display-val');
      const badgeEl = document.getElementById('perf-display-badge');
      const ddEl = document.getElementById('perf-display-dd');
      const volEl = document.getElementById('perf-display-vol');
      const rangeLblEl = document.getElementById('perf-display-range-lbl');

      if (series.length > 0) {
        const first = series[0];
        const last = series[series.length - 1];

        // Period-congruent gain and return % (immune to deposits/withdrawals)
        const periodGain = data.periodGain !== undefined
          ? data.periodGain
          : (last.totalValue - first.totalValue - (last.netDeposits - first.netDeposits));
        
        const periodPct = data.periodReturnPercent !== undefined
          ? data.periodReturnPercent
          : (last.periodReturnPercent !== undefined ? last.periodReturnPercent : (first.totalValue > 0 ? (periodGain / first.totalValue) * 100 : 0));

        const isPos = isMetricNav ? (periodGain >= 0) : (periodPct >= 0);
        const portVol = data.portfolioVolatility || 0;

        if (volEl) {
          volEl.textContent = `Vol: ${portVol.toFixed(1)}%`;
          volEl.classList.remove('hidden');
        }

        if (valEl) {
          if (isMetricVol) {
            valEl.textContent = `${portVol.toFixed(2)}%`;
          } else if (isMetricNav) {
            valEl.textContent = formatEur(last.totalValue);
          } else {
            valEl.textContent = formatPct(periodPct);
          }
        }
        // Sync timeframe pills & custom-range pill
        document.querySelectorAll('[data-perf-range]').forEach(btn => {
          const isTarget = !isCustom && btn.getAttribute('data-perf-range') === activeHistoryRange;
          btn.className = `perf-tf-btn px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-md text-[10px] font-mono font-medium transition shrink-0 ${isTarget ? 'bg-emerald-600 text-white font-bold shadow-xs' : 'text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white bg-gray-100 dark:bg-white/5'}`;
        });
        const resetRangeBtn = document.getElementById('btn-reset-perf-range');
        const customRangeLbl = document.getElementById('perf-custom-range-lbl');
        if (resetRangeBtn && customRangeLbl) {
          if (isCustom) {
            customRangeLbl.textContent = `${first.date} → ${last.date}`;
            resetRangeBtn.classList.remove('hidden');
          } else {
            resetRangeBtn.classList.add('hidden');
          }
        }

        if (badgeEl) {
          if (isMetricVol) {
            if (hasBenchmark && data.benchmark) {
              const bVol = data.benchmark.annualizedVolatility || 0;
              const diff = portVol - bVol;
              badgeEl.className = diff <= 0 ? 'badge-profit text-xs font-mono font-semibold' : 'badge-loss text-xs font-mono font-semibold';
              badgeEl.textContent = `vs ${data.benchmark.name}: ${bVol.toFixed(1)}% (${diff <= 0 ? '' : '+'}${diff.toFixed(2)}%)`;
            } else {
              badgeEl.className = 'badge-profit text-xs font-mono font-semibold';
              badgeEl.textContent = `Vol. Annualizzata (${isCustom ? 'Pers.' : range})`;
            }
          } else if (hasBenchmark && data.benchmark) {
            const bPct = data.benchmark.periodReturnPercent || 0;
            const alpha = periodPct - bPct;
            const alphaSign = alpha >= 0 ? '+' : '';
            badgeEl.className = alpha >= 0 ? 'badge-profit text-xs font-mono font-semibold' : 'badge-loss text-xs font-mono font-semibold';
            badgeEl.textContent = `vs ${data.benchmark.name}: ${formatPct(bPct)} (Alpha: ${alphaSign}${alpha.toFixed(2)}%)`;
          } else {
            badgeEl.className = isPos ? 'badge-profit text-xs font-mono font-semibold' : 'badge-loss text-xs font-mono font-semibold';
            badgeEl.textContent = isMetricNav
              ? `${formatEurSigned(periodGain)} (${formatPct(periodPct)})`
              : `${formatEurSigned(periodGain)} nel periodo ${isCustom ? 'selezionato' : range}`;
          }
        }
        if (ddEl) {
          ddEl.textContent = `Max DD: -${(data.maxDrawdown || 0).toFixed(2)}%`;
        }
        if (rangeLblEl) {
          const isMob = isMobileDashboard();
          const tag = isCustom ? 'Pers.' : range;
          rangeLblEl.textContent = isMob ? tag : `Dal ${first.date} al ${last.date} (${tag})`;
        }
      } else {
        if (valEl) valEl.textContent = formatEur(0);
        if (badgeEl) {
          badgeEl.className = 'badge-profit text-xs font-mono';
          badgeEl.textContent = 'Inizializzazione...';
        }
        if (rangeLblEl) rangeLblEl.textContent = range;
        if (ddEl) ddEl.textContent = 'Max DD: 0.00%';
        if (volEl) volEl.textContent = 'Vol: 0.0%';
      }

      const liveCanvas = document.getElementById('chart-performance');
      if (!liveCanvas || liveCanvas.isConnected === false) return;

      if (activeCharts['chart-performance']) {
        activeCharts['chart-performance'].destroy();
        delete activeCharts['chart-performance'];
      }

      const isDark = document.documentElement.classList.contains('dark');
      const textColor = isDark ? '#a1a1aa' : '#71717a';
      const gridColor = isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.05)';

      const isMultiYear = range === '1Y' || range === '3Y' || range === '5Y' || range === 'ALL';
      const labels = series.map(s => {
        const parts = s.date.split('-');
        if (parts.length === 3) {
          return isMultiYear ? `${parts[1]}/${parts[0].slice(2)}` : `${parts[2]}/${parts[1]}`;
        }
        return s.date;
      });

      const values = series.map(s => {
        if (isMetricVol) {
          return s.rollingVolatility !== undefined ? s.rollingVolatility : (data.portfolioVolatility || 0);
        }
        if (isMetricNav) return s.totalValue;
        return s.periodReturnPercent !== undefined ? s.periodReturnPercent : s.returnPercent;
      });
      const periodPct = data.periodReturnPercent !== undefined ? data.periodReturnPercent : 0;
      const isPositiveOverall = isMetricVol
        ? true
        : (isMetricNav
          ? (values.length > 0 && values[values.length - 1] >= values[0])
          : (periodPct >= 0));
      const primaryColor = isMetricVol ? '#06b6d4' : (isPositiveOverall ? '#10b981' : '#f43f5e');
      const fillGradientColor = isMetricVol ? 'rgba(6, 182, 212, 0.20)' : (isPositiveOverall ? 'rgba(16, 185, 129, 0.22)' : 'rgba(244, 63, 94, 0.22)');

      const ctx = liveCanvas.getContext('2d');
      const gradient = ctx.createLinearGradient(0, 0, 0, liveCanvas.clientHeight || 200);
      gradient.addColorStop(0, fillGradientColor);
      gradient.addColorStop(1, 'rgba(0, 0, 0, 0.0)');

      const scopeTag = effectiveScope === 'equity_only'
        ? 'Azionario'
        : (effectiveScope === 'all_no_liquidity' ? 'escl. Liquidità' : 'Portafoglio');
      let mainDatasetLabel = '';
      if (isMetricVol) {
        mainDatasetLabel = `Volatilità Portafoglio (${scopeTag})`;
      } else if (hasBenchmark) {
        mainDatasetLabel = `Portafoglio (${scopeTag})`;
      } else if (isMetricNav) {
        mainDatasetLabel = 'Patrimonio (€)';
      } else {
        mainDatasetLabel = `Rendimento ${range} (%)`;
      }

      const isMetricReturn = !isMetricNav && !isMetricVol;

      // Build cash-flow markers (DEPOSIT, WITHDRAWAL, TRANSFER) along the line when displaying VALORE (NAV)
      const flowsByIdx = {};
      if (isMetricNav) {
        const idxByDate = {};
        series.forEach((s, i) => { idxByDate[s.date] = i; });
        series.forEach((s, i) => {
          if (Array.isArray(s.cashFlows) && s.cashFlows.length > 0) {
            flowsByIdx[i] = s.cashFlows.slice();
          }
        });
        if (Object.keys(flowsByIdx).length === 0 && Array.isArray(data.cashFlows)) {
          data.cashFlows.forEach(cf => {
            const idx = idxByDate[cf.date];
            if (idx !== undefined) {
              if (!flowsByIdx[idx]) flowsByIdx[idx] = [];
              flowsByIdx[idx].push(cf);
            }
          });
        }
      }

      const flowPointIndices = Object.keys(flowsByIdx).map(Number);
      const hasFlowMarkers = isMetricNav && flowPointIndices.length > 0;
      const flowDataPoints = [];
      const flowPointColors = [];
      const flowPointRadii = [];
      if (hasFlowMarkers) {
        const dotR = isMobileDashboard() ? 4.5 : 5.5;
        for (let i = 0; i < series.length; i++) {
          const list = flowsByIdx[i];
          if (list && list.length > 0) {
            flowDataPoints.push(series[i].totalValue);
            flowPointRadii.push(dotR);
            const hasTransfer = list.some(x => x.type === 'TRANSFER');
            const hasDep = list.some(x => x.type === 'DEPOSIT');
            const hasWdr = list.some(x => x.type === 'WITHDRAWAL');
            if (hasTransfer || (hasDep && hasWdr)) {
              flowPointColors.push('#8b5cf6'); // Violet: Transfer or mixed flows
            } else if (hasDep) {
              flowPointColors.push('#0ea5e9'); // Sky blue: Deposit
            } else {
              flowPointColors.push('#f97316'); // Orange: Withdrawal
            }
          } else {
            flowDataPoints.push(null);
            flowPointRadii.push(0);
            flowPointColors.push('transparent');
          }
        }
      }

      const formatCompactFlowBadge = (list) => {
        const net = list.reduce((sum, x) => sum + (Number(x.signedAmount) || 0), 0);
        const abs = Math.abs(net);
        const hasTransfer = list.some(x => x.type === 'TRANSFER');
        const hasDep = list.some(x => x.type === 'DEPOSIT');
        const hasWdr = list.some(x => x.type === 'WITHDRAWAL');
        const valStr = abs >= 1000
          ? `${(abs / 1000).toFixed(abs >= 10000 ? 0 : 1)}k`
          : `${Math.round(abs)}`;
        if (hasTransfer || (hasDep && hasWdr)) {
          const sign = net > 0 ? '+' : (net < 0 ? '-' : '');
          return `⇄ ${sign}€${valStr}`;
        }
        return `${net >= 0 ? '+' : '-'}€${valStr}`;
      };

      const cashFlowMarkersPlugin = {
        id: 'perfCashFlowMarkers',
        afterDatasetsDraw(chart) {
          if (!hasFlowMarkers) return;
          const dsIndex = chart.data.datasets.findIndex(d => d._isCashFlowOverlay);
          if (dsIndex < 0) return;
          const meta = chart.getDatasetMeta(dsIndex);
          if (!meta || !meta.data) return;

          const ctxChart = chart.ctx;
          const area = chart.chartArea;
          const isMob = isMobileDashboard();
          const minGap = isMob ? 56 : 50;
          let lastDrawnX = -Infinity;

          ctxChart.save();
          ctxChart.font = `bold ${isMob ? 8 : 9}px "JetBrains Mono", monospace`;
          ctxChart.textAlign = 'center';
          ctxChart.textBaseline = 'middle';

          meta.data.forEach((element, idx) => {
            const list = flowsByIdx[idx];
            if (!list || list.length === 0) return;
            const pos = element.tooltipPosition ? element.tooltipPosition() : { x: element.x, y: element.y };
            if (!pos || isNaN(pos.x) || isNaN(pos.y)) return;
            if (Math.abs(pos.x - lastDrawnX) < minGap) return;

            const badgeText = formatCompactFlowBadge(list);
            const textW = ctxChart.measureText(badgeText).width;
            const pillW = textW + 8;
            const pillH = isMob ? 13 : 15;
            const rawX = Math.max(area.left + pillW / 2 + 2, Math.min(area.right - pillW / 2 - 2, pos.x));
            const placeBelow = (pos.y - area.top) < 24;
            const pillY = placeBelow ? pos.y + 14 : pos.y - 14;
            const pillX = rawX - pillW / 2;

            ctxChart.fillStyle = flowPointColors[idx] || '#0ea5e9';
            ctxChart.beginPath();
            if (typeof ctxChart.roundRect === 'function') {
              ctxChart.roundRect(pillX, pillY - pillH / 2, pillW, pillH, 4);
            } else {
              ctxChart.rect(pillX, pillY - pillH / 2, pillW, pillH);
            }
            ctxChart.fill();
            ctxChart.strokeStyle = '#ffffff';
            ctxChart.lineWidth = 1;
            ctxChart.stroke();

            ctxChart.fillStyle = '#ffffff';
            ctxChart.fillText(badgeText, rawX, pillY);
            lastDrawnX = rawX;
          });

          ctxChart.restore();
        }
      };

      const datasets = [{
        label: mainDatasetLabel,
        data: values,
        borderColor: primaryColor,
        borderWidth: 2,
        backgroundColor: hasBenchmark ? 'rgba(0, 0, 0, 0.0)' : gradient,
        fill: !hasBenchmark,
        tension: 0.25,
        pointRadius: series.length > 60 ? 0 : 2,
        pointHoverRadius: 5,
        pointBackgroundColor: primaryColor,
        pointBorderColor: '#ffffff',
        pointBorderWidth: 1.5,
        order: 2
      }];

      if (hasFlowMarkers) {
        datasets.push({
          _isCashFlowOverlay: true,
          label: 'Depositi / Prelievi / Trasferimenti',
          data: flowDataPoints,
          borderColor: 'transparent',
          borderWidth: 0,
          showLine: false,
          pointRadius: flowPointRadii,
          pointHoverRadius: 8,
          pointBackgroundColor: flowPointColors,
          pointBorderColor: '#ffffff',
          pointBorderWidth: 2,
          pointStyle: 'circle',
          order: 1
        });
      }

      // Build BUY/SELL trade activity markers along the curve when displaying RENDIMENTO (%)
      const tradesByIdx = {};
      if (isMetricReturn) {
        const idxByDateT = {};
        series.forEach((s, i) => { idxByDateT[s.date] = i; });
        series.forEach((s, i) => {
          if (Array.isArray(s.tradeActivities) && s.tradeActivities.length > 0) {
            tradesByIdx[i] = s.tradeActivities.slice();
          }
        });
        if (Object.keys(tradesByIdx).length === 0 && Array.isArray(data.tradeActivities)) {
          data.tradeActivities.forEach(tr => {
            const idx = idxByDateT[tr.date];
            if (idx !== undefined) {
              if (!tradesByIdx[idx]) tradesByIdx[idx] = [];
              tradesByIdx[idx].push(tr);
            }
          });
        }
      }

      const tradePointIndices = Object.keys(tradesByIdx).map(Number);
      const hasTradeMarkers = isMetricReturn && tradePointIndices.length > 0;
      const tradeDataPoints = [];
      const tradePointColors = [];
      const tradePointRadii = [];
      const tradePointStyles = [];
      const tradePointRotations = [];
      if (hasTradeMarkers) {
        const dotR = isMobileDashboard() ? 5 : 6;
        for (let i = 0; i < series.length; i++) {
          const list = tradesByIdx[i];
          if (list && list.length > 0) {
            const yVal = series[i].periodReturnPercent !== undefined ? series[i].periodReturnPercent : series[i].returnPercent;
            tradeDataPoints.push(yVal);
            tradePointRadii.push(dotR);
            const hasBuy = list.some(x => x.type === 'BUY');
            const hasSell = list.some(x => x.type === 'SELL');
            if (hasBuy && hasSell) {
              tradePointColors.push('#8b5cf6'); // Violet diamond: both BUY & SELL
              tradePointStyles.push('rectRot');
              tradePointRotations.push(0);
            } else if (hasBuy) {
              tradePointColors.push('#10b981'); // Emerald upward triangle: BUY
              tradePointStyles.push('triangle');
              tradePointRotations.push(0);
            } else {
              tradePointColors.push('#f43f5e'); // Rose downward triangle: SELL
              tradePointStyles.push('triangle');
              tradePointRotations.push(180);
            }
          } else {
            tradeDataPoints.push(null);
            tradePointRadii.push(0);
            tradePointColors.push('transparent');
            tradePointStyles.push('circle');
            tradePointRotations.push(0);
          }
        }
      }

      const formatCompactTradeBadge = (list) => {
        if (!list || list.length === 0) return '';
        const buys = list.filter(x => x.type === 'BUY');
        const sells = list.filter(x => x.type === 'SELL');
        if (list.length === 1) {
          const t = list[0];
          const prefix = t.type === 'BUY' ? '▲' : '▼';
          return `${prefix} ${t.ticker}`;
        }
        const tickers = [...new Set(list.map(x => x.ticker))];
        if (buys.length > 0 && sells.length === 0) {
          return tickers.length === 1 ? `▲ ${tickers[0]} ×${buys.length}` : `▲ ${buys.length} BUY`;
        }
        if (sells.length > 0 && buys.length === 0) {
          return tickers.length === 1 ? `▼ ${tickers[0]} ×${sells.length}` : `▼ ${sells.length} SELL`;
        }
        return `⇅ ${buys.length}B/${sells.length}S`;
      };

      const tradeMarkersPlugin = {
        id: 'perfTradeMarkers',
        afterDatasetsDraw(chart) {
          if (!hasTradeMarkers) return;
          const dsIndex = chart.data.datasets.findIndex(d => d._isTradeOverlay);
          if (dsIndex < 0) return;
          const meta = chart.getDatasetMeta(dsIndex);
          if (!meta || !meta.data) return;

          const ctxChart = chart.ctx;
          const area = chart.chartArea;
          const isMob = isMobileDashboard();
          const minGap = isMob ? 58 : 54;
          let lastDrawnX = -Infinity;

          ctxChart.save();
          ctxChart.font = `bold ${isMob ? 8 : 9}px "JetBrains Mono", monospace`;
          ctxChart.textAlign = 'center';
          ctxChart.textBaseline = 'middle';

          meta.data.forEach((element, idx) => {
            const list = tradesByIdx[idx];
            if (!list || list.length === 0) return;
            const pos = element.tooltipPosition ? element.tooltipPosition() : { x: element.x, y: element.y };
            if (!pos || isNaN(pos.x) || isNaN(pos.y)) return;
            if (Math.abs(pos.x - lastDrawnX) < minGap) return;

            const badgeText = formatCompactTradeBadge(list);
            const textW = ctxChart.measureText(badgeText).width;
            const pillW = textW + 8;
            const pillH = isMob ? 13 : 15;
            const rawX = Math.max(area.left + pillW / 2 + 2, Math.min(area.right - pillW / 2 - 2, pos.x));
            const placeBelow = (pos.y - area.top) < 24;
            const pillY = placeBelow ? pos.y + 15 : pos.y - 15;
            const pillX = rawX - pillW / 2;

            ctxChart.fillStyle = tradePointColors[idx] || '#10b981';
            ctxChart.beginPath();
            if (typeof ctxChart.roundRect === 'function') {
              ctxChart.roundRect(pillX, pillY - pillH / 2, pillW, pillH, 4);
            } else {
              ctxChart.rect(pillX, pillY - pillH / 2, pillW, pillH);
            }
            ctxChart.fill();
            ctxChart.strokeStyle = '#ffffff';
            ctxChart.lineWidth = 1;
            ctxChart.stroke();

            ctxChart.fillStyle = '#ffffff';
            ctxChart.fillText(badgeText, rawX, pillY);
            lastDrawnX = rawX;
          });

          ctxChart.restore();
        }
      };

      let bValues = [];
      if (hasBenchmark && data.benchmark) {
        bValues = data.benchmark.series.map(b => isMetricVol ? (b.rollingVolatility !== undefined ? b.rollingVolatility : (data.benchmark.annualizedVolatility || 0)) : b.returnPercent);
        datasets.push({
          label: isMetricVol ? `Volatilità ${data.benchmark.name}` : `Benchmark: ${data.benchmark.name}`,
          data: bValues,
          borderColor: '#a855f7',
          borderWidth: 2,
          borderDash: [5, 4],
          backgroundColor: 'transparent',
          fill: false,
          tension: 0.25,
          pointRadius: series.length > 60 ? 0 : 2,
          pointHoverRadius: 5,
          pointBackgroundColor: '#a855f7',
          pointBorderColor: '#ffffff',
          pointBorderWidth: 1.5
        });
      }

      if (hasTradeMarkers) {
        datasets.push({
          _isTradeOverlay: true,
          label: 'Operazioni BUY / SELL',
          data: tradeDataPoints,
          borderColor: 'transparent',
          borderWidth: 0,
          showLine: false,
          pointRadius: tradePointRadii,
          pointHoverRadius: 8,
          pointBackgroundColor: tradePointColors,
          pointBorderColor: '#ffffff',
          pointBorderWidth: 1.5,
          pointStyle: tradePointStyles,
          rotation: tradePointRotations,
          order: 1
        });
      }

      const chartBrushPlugin = (typeof FolioTrackChartBrush !== 'undefined')
        ? FolioTrackChartBrush.attach(liveCanvas, {
            getChart: () => activeCharts['chart-performance'],
            getSeries: () => series,
            onSelectRange: (startDate, endDate) => {
              customHistoryRange = { startDate, endDate };
              renderPerformanceChart(selectedPortfolioId, activeHistoryRange, activeHistoryMetric);
            },
            onResetRange: () => {
              if (!customHistoryRange) return;
              customHistoryRange = null;
              renderPerformanceChart(selectedPortfolioId, activeHistoryRange, activeHistoryMetric);
            }
          })
        : null;

      const activePlugins = [];
      if (hasFlowMarkers) activePlugins.push(cashFlowMarkersPlugin);
      if (hasTradeMarkers) activePlugins.push(tradeMarkersPlugin);
      if (chartBrushPlugin) activePlugins.push(chartBrushPlugin);

      activeCharts['chart-performance'] = new Chart(liveCanvas, {
        type: 'line',
        plugins: activePlugins,
        data: {
          labels,
          datasets
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: {
            intersect: false,
            mode: 'index'
          },
          plugins: {
            legend: {
              display: hasBenchmark,
              position: 'top',
              align: 'end',
              labels: {
                boxWidth: 12,
                boxHeight: 2,
                font: { family: 'JetBrains Mono', size: isMobileDashboard() ? 8 : 9 },
                color: textColor,
                filter: (legendItem, chartData) => {
                  const ds = chartData?.datasets?.[legendItem.datasetIndex];
                  return !ds?._isCashFlowOverlay && !ds?._isTradeOverlay;
                }
              }
            },
            tooltip: {
              filter: (item) => item.raw !== null && item.raw !== undefined,
              backgroundColor: isDark ? 'rgba(20, 20, 22, 0.95)' : 'rgba(255, 255, 255, 0.95)',
              titleColor: isDark ? '#ffffff' : '#111827',
              bodyColor: isDark ? '#d1d5db' : '#374151',
              borderColor: isDark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.1)',
              borderWidth: 1,
              padding: 10,
              boxPadding: 4,
              usePointStyle: true,
              callbacks: {
                title: (items) => {
                  const idx = items[0]?.dataIndex;
                  return series[idx] ? `Data: ${series[idx].date}` : '';
                },
                label: (ctx) => {
                  const idx = ctx.dataIndex;
                  if (ctx.dataset._isCashFlowOverlay) {
                    const list = flowsByIdx[idx];
                    if (!list || list.length === 0) return null;
                    const showPortName = !portfolioId || portfolioId === 'all';
                    return list.map(cf => {
                      const icon = cf.type === 'DEPOSIT' ? '📥' : (cf.type === 'WITHDRAWAL' ? '📤' : '🔄');
                      const typeLbl = cf.type === 'DEPOSIT' ? 'Deposito' : (cf.type === 'WITHDRAWAL' ? 'Prelievo' : 'Trasferimento');
                      const signStr = cf.signedAmount >= 0 ? `+${formatEur(cf.amount)}` : `-${formatEur(cf.amount)}`;
                      const portTag = showPortName && cf.portfolioName ? ` [${cf.portfolioName}]` : '';
                      const noteTag = cf.notes ? ` — ${String(cf.notes).slice(0, 32)}` : '';
                      return ` ${icon} ${typeLbl}: ${signStr}${portTag}${noteTag}`;
                    });
                  }
                  if (ctx.dataset._isTradeOverlay) {
                    const list = tradesByIdx[idx];
                    if (!list || list.length === 0) return null;
                    const showPortName = !portfolioId || portfolioId === 'all';
                    return list.map(tr => {
                      const icon = tr.type === 'BUY' ? '🟢 BUY' : '🔴 SELL';
                      const qtyStr = Number(tr.quantity || 0).toLocaleString('it-IT', { maximumFractionDigits: 4 });
                      const ccySym = tr.currency === 'USD' ? '$' : (tr.currency === 'GBP' ? '£' : (tr.currency === 'CHF' ? 'CHF' : '€'));
                      const priceStr = `${ccySym} ${Number(tr.price || 0).toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
                      const amtStr = tr.amount > 0 ? ` (${formatEur(tr.amount)})` : '';
                      const portTag = showPortName && tr.portfolioName ? ` [${tr.portfolioName}]` : '';
                      return ` ${icon} ${tr.ticker}: ${qtyStr} @ ${priceStr}${amtStr}${portTag}`;
                    });
                  }
                  if (ctx.datasetIndex > 0 && !ctx.dataset._isCashFlowOverlay && !ctx.dataset._isTradeOverlay && hasBenchmark && data.benchmark) {
                    if (isMetricVol) {
                      const bVol = bValues[idx] !== undefined ? bValues[idx] : (data.benchmark.annualizedVolatility || 0);
                      return ` ${data.benchmark.name}: ${Number(bVol).toFixed(2)}% vol. rolling`;
                    }
                    const bVal = data.benchmark.series[idx]?.returnPercent || 0;
                    return ` ${data.benchmark.name}: ${formatPct(bVal)}`;
                  }
                  const item = series[idx];
                  if (!item) return '';
                  if (isMetricVol) {
                    const pVol = values[idx] !== undefined ? values[idx] : (data.portfolioVolatility || 0);
                    return ` Portafoglio (${scopeTag}): ${Number(pVol).toFixed(2)}% vol. rolling`;
                  }
                  const itemPeriodPct = item.periodReturnPercent !== undefined ? item.periodReturnPercent : item.returnPercent;
                  return isMetricNav && !hasBenchmark
                    ? ` Patrimonio: ${formatEur(item.totalValue)}`
                    : ` Portafoglio (${scopeTag}): ${formatPct(itemPeriodPct)}`;
                },
                afterLabel: (ctx) => {
                  if (ctx.dataset._isCashFlowOverlay || ctx.dataset._isTradeOverlay || (ctx.datasetIndex > 0 && hasBenchmark)) return [];
                  const idx = ctx.dataIndex;
                  const item = series[idx];
                  if (!item) return [];
                  const itemPeriodPct = item.periodReturnPercent !== undefined ? item.periodReturnPercent : item.returnPercent;
                  const rVol = item.rollingVolatility !== undefined ? item.rollingVolatility : (data.portfolioVolatility || 0);

                  if (isMetricVol) {
                    const out = [];
                    if (hasBenchmark && bValues && bValues[idx] !== undefined) {
                      const diff = (values[idx] || 0) - (bValues[idx] || 0);
                      const diffSign = diff >= 0 ? '+' : '';
                      out.push(` Diff. Volatilità: ${diffSign}${diff.toFixed(2)}%`);
                    }
                    out.push(` Vol. Media Periodo: ${(data.portfolioVolatility || 0).toFixed(2)}%`);
                    out.push(` Rendimento: ${formatPct(itemPeriodPct)}`);
                    out.push(` Drawdown: -${(item.drawdownPercent || 0).toFixed(2)}%`);
                    return out;
                  }

                  if (hasBenchmark && data.benchmark && data.benchmark.series[idx]) {
                    const bVal = data.benchmark.series[idx].returnPercent || 0;
                    const bVol = data.benchmark.series[idx].rollingVolatility !== undefined ? data.benchmark.series[idx].rollingVolatility : (data.benchmark.annualizedVolatility || 0);
                    const diff = itemPeriodPct - bVal;
                    const diffSign = diff >= 0 ? '+' : '';
                    return [
                      ` Differenziale (Alpha): ${diffSign}${diff.toFixed(2)}%`,
                      ` Volatilità Portafoglio: ${Number(rVol).toFixed(2)}%`,
                      ` Volatilità ${data.benchmark.name}: ${Number(bVol).toFixed(2)}%`,
                      ` Drawdown: -${(item.drawdownPercent || 0).toFixed(2)}%`
                    ];
                  }
                  return [
                    ` Titoli: ${formatEur(item.assetValue)}`,
                    ` Liquidità: ${formatEur(item.cashValue)}`,
                    ` Rendimento periodo: ${formatPct(itemPeriodPct)}`,
                    ` Volatilità rolling: ${Number(rVol).toFixed(2)}%`,
                    ` Drawdown: -${(item.drawdownPercent || 0).toFixed(2)}%`
                  ];
                }
              }
            }
          },
          layout: {
            padding: {
              left: 2,
              right: 6,
              top: 4,
              bottom: 2
            }
          },
          scales: {
            x: {
              grid: { display: false },
              ticks: {
                color: textColor,
                font: { family: 'JetBrains Mono', size: isMobileDashboard() ? 8 : 9 },
                maxTicksLimit: isMobileDashboard() ? 5 : 8,
                maxRotation: 0,
                autoSkip: true
              }
            },
            y: {
              grid: { color: gridColor },
              ticks: {
                color: textColor,
                font: { family: 'JetBrains Mono', size: isMobileDashboard() ? 8 : 9 },
                maxTicksLimit: 5,
                callback: (val) => isMetricNav ? formatEur(val) : (isMetricVol ? `${Number(val).toFixed(1)}%` : formatPct(val))
              }
            }
          }
        }
      });
    } catch (err) {
      console.warn('[Dashboard Warning] Performance chart update:', err.message);
    } finally {
      if (reqSeq === perfChartRequestSeq && loadingEl) {
        loadingEl.classList.add('hidden');
      }
    }
  }

  /**
   * Temporary dashboard toast notification
   */
  function showDashboardToast(msg, isError = false) {
    let t = document.getElementById('dashboard-live-toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'dashboard-live-toast';
      document.body.appendChild(t);
    }
    t.className = `fixed bottom-6 right-6 z-50 px-5 py-3 rounded-2xl shadow-xl flex items-center space-x-2 text-xs font-mono font-semibold transition-all transform duration-300 ${
      isError ? 'bg-rose-600 text-white' : 'bg-emerald-600 text-white'
    }`;
    t.innerHTML = `<span>${isError ? '⚠️' : '✓'}</span><span>${msg}</span>`;
    t.classList.remove('hidden', 'opacity-0', 'translate-y-4');
    setTimeout(() => {
      t.classList.add('opacity-0', 'translate-y-4');
      setTimeout(() => t.classList.add('hidden'), 300);
    }, 4500);
  }

  /**
   * Triggers historical performance recalculation and history reconstruction on demand
   */
  async function handleRecalculatePerformance(buttonEl) {
    if (buttonEl) buttonEl.disabled = true;
    const icon = buttonEl ? buttonEl.querySelector('svg') : null;
    if (icon) icon.classList.add('animate-spin');

    const loadingEl = document.getElementById('chart-perf-loading');
    if (loadingEl) {
      loadingEl.textContent = 'Ricostruzione storico e ricalcolo indicatori in corso...';
      loadingEl.classList.remove('hidden');
    }

    try {
      showDashboardToast('🚀 Avvio ricostruzione serie storica e ricalcolo indicatori...');
      const res = await fetch('/api/history/recalculate-performance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          portfolioId: selectedPortfolioId,
          daysBack: 1825,
          syncQuotes: true
        })
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Errore ricalcolo performance');

      // Refresh chart and entire dashboard view
      await renderPerformanceChart(selectedPortfolioId, activeHistoryRange, activeHistoryMetric);
      if (!hiddenWidgets.has('weeklyGains') && document.getElementById('chart-weekly-gains')) {
        await renderWeeklyGainsChart(selectedPortfolioId, activeWeeklyGainsWeeks);
      }
      
      const m = data.metrics || {};
      currentPerformanceMetrics = m;
      const activeView = getViewData(rawPortfolioData, selectedPortfolioId);
      updateWidgetContents(activeView);
      window.dispatchEvent(new CustomEvent('foliotrack:performance-recalculated', { detail: { portfolioId: selectedPortfolioId } }));

      const twr1y = m.twr && m.twr['1Y'] !== undefined ? `${m.twr['1Y'] >= 0 ? '+' : ''}${m.twr['1Y']}%` : 'N/D';
      const xirrStr = m.xirr !== undefined ? `${m.xirr >= 0 ? '+' : ''}${m.xirr}%` : 'N/D';
      const ddStr = m.maxDrawdown !== undefined ? `-${m.maxDrawdown}%` : 'N/D';

      showDashboardToast(`✓ Storico ricalcolato (${data.pointsReconstructed || 0} punti). TWR 1A: ${twr1y} • XIRR: ${xirrStr} • Max DD: ${ddStr}`);
    } catch (err) {
      console.warn('Error recalculating performance:', err);
      showDashboardToast('Errore durante il ricalcolo degli indicatori: ' + err.message, true);
    } finally {
      if (icon) icon.classList.remove('animate-spin');
      if (buttonEl) buttonEl.disabled = false;
      if (loadingEl) loadingEl.classList.add('hidden');
    }
  }

  /**
   * Returns the Monday ISO date (YYYY-MM-DD) for any YYYY-MM-DD date string.
   */
  function getMondayIsoDate(dateStr) {
    if (!dateStr || typeof dateStr !== 'string') return null;
    const clean = dateStr.trim().slice(0, 10);
    const d = new Date(`${clean}T12:00:00Z`);
    if (isNaN(d.getTime())) return null;
    const day = d.getUTCDay(); // 0=Sun, 1=Mon, ..., 6=Sat
    const diffToMon = day === 0 ? -6 : 1 - day;
    d.setUTCDate(d.getUTCDate() + diffToMon);
    return d.toISOString().split('T')[0];
  }

  function addUtcDays(dateStr, days) {
    const d = new Date(`${dateStr}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().split('T')[0];
  }

  function formatShortItalianDayMonth(dateStr) {
    const d = new Date(`${dateStr}T12:00:00Z`);
    if (isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString('it-IT', { day: '2-digit', month: 'short', timeZone: 'UTC' });
  }

  function isWeekdayIsoDate(dateStr) {
    if (!dateStr || typeof dateStr !== 'string') return false;
    const clean = dateStr.trim().slice(0, 10);
    const d = new Date(`${clean}T12:00:00Z`);
    if (isNaN(d.getTime())) return false;
    const day = d.getUTCDay(); // 1=Mon..5=Fri
    return day >= 1 && day <= 5;
  }

  function formatWeekdayRangeLabel(monStr, endStr) {
    const m = new Date(`${monStr}T12:00:00Z`);
    const e = new Date(`${endStr}T12:00:00Z`);
    if (isNaN(m.getTime()) || isNaN(e.getTime())) return monStr;
    if (monStr === endStr) return formatShortItalianDayMonth(monStr);
    if (m.getUTCMonth() === e.getUTCMonth() && m.getUTCFullYear() === e.getUTCFullYear()) {
      const d1 = String(m.getUTCDate()).padStart(2, '0');
      const d2 = String(e.getUTCDate()).padStart(2, '0');
      const monAbbr = e.toLocaleDateString('it-IT', { month: 'short', timeZone: 'UTC' });
      return `${d1}–${d2} ${monAbbr}`;
    }
    return `${formatShortItalianDayMonth(monStr)}–${formatShortItalianDayMonth(endStr)}`;
  }

  /**
   * Aggregates a daily portfolio_history series into trading weeks (Mon–Fri only),
   * computing pure investment gain (totalValue - netDeposits delta) and TWR % per week,
   * ordered with the most recent week first (leftmost on the chart).
   *
   * @param {Array<object>} dailySeries
   * @param {number} [weeksCount=8]
   * @returns {Array<object>}
   */
  function computeWeeklyGainsSeries(dailySeries, weeksCount = 8) {
    if (!Array.isArray(dailySeries) || dailySeries.length === 0) return [];

    // Keep strictly Monday-Friday market days
    const sorted = [...dailySeries]
      .filter(pt => pt && pt.date && isWeekdayIsoDate(pt.date))
      .sort((a, b) => String(a.date).localeCompare(String(b.date)));
    if (sorted.length === 0) return [];

    const weekBuckets = [];
    const bucketByMonday = new Map();

    for (const pt of sorted) {
      const monday = getMondayIsoDate(pt.date);
      if (!monday) continue;
      let bucket = bucketByMonday.get(monday);
      if (!bucket) {
        bucket = {
          weekStart: monday,
          weekEnd: addUtcDays(monday, 4), // Friday
          points: []
        };
        bucketByMonday.set(monday, bucket);
        weekBuckets.push(bucket);
      }
      bucket.points.push(pt);
    }

    const latestMonday = getMondayIsoDate(sorted[sorted.length - 1].date);
    const computedWeeks = [];

    for (let i = 0; i < weekBuckets.length; i++) {
      const b = weekBuckets[i];
      const firstPt = b.points[0];
      const lastPt = b.points[b.points.length - 1];
      const prevWeekLastPt = i > 0 ? weekBuckets[i - 1].points[weekBuckets[i - 1].points.length - 1] : null;
      const basePt = prevWeekLastPt || firstPt;

      const baseGain = (Number(basePt.totalValue) || 0) - (Number(basePt.netDeposits) || 0);
      const endGain = (Number(lastPt.totalValue) || 0) - (Number(lastPt.netDeposits) || 0);
      const gainEur = Number((endGain - baseGain).toFixed(2));

      // Chain daily TWR returns across points belonging to this Mon-Fri week
      let weekFactor = 1.0;
      let prevStepPt = prevWeekLastPt || firstPt;
      const startIdx = prevWeekLastPt ? 0 : 1;
      for (let j = startIdx; j < b.points.length; j++) {
        const currStepPt = b.points[j];
        const prevVal = Number(prevStepPt.totalValue) || 0;
        const currVal = Number(currStepPt.totalValue) || 0;
        const flow = (Number(currStepPt.netDeposits) || 0) - (Number(prevStepPt.netDeposits) || 0);
        if (prevVal > 0) {
          weekFactor *= (1.0 + (currVal - flow - prevVal) / prevVal);
        }
        prevStepPt = currStepPt;
      }
      const gainPercent = Number(((weekFactor - 1.0) * 100.0).toFixed(2));

      const isCurrentWeek = b.weekStart === latestMonday;
      const startLabel = formatShortItalianDayMonth(b.weekStart);
      const endLabel = formatShortItalianDayMonth(lastPt.date);
      const shortRange = formatWeekdayRangeLabel(b.weekStart, lastPt.date);

      computedWeeks.push({
        weekStart: b.weekStart,
        weekEnd: b.weekEnd,
        lastDataDate: lastPt.date,
        label: isCurrentWeek ? `${shortRange}*` : shortRange,
        rangeLabel: `${startLabel} – ${endLabel}`,
        isCurrentWeek,
        gainEur,
        gainPercent,
        endValue: Number(lastPt.totalValue) || 0
      });
    }

    const limit = Math.max(1, Number(weeksCount) || 8);
    // Most recent week on the left -> newest-to-oldest order
    return computedWeeks.slice(-limit).reverse();
  }

  let weeklyGainsRequestSeq = 0;

  async function renderWeeklyGainsChart(portfolioId, weeksCount = 8) {
    const canvas = document.getElementById('chart-weekly-gains');
    if (!canvas || typeof Chart === 'undefined') return;

    const reqSeq = ++weeklyGainsRequestSeq;
    const loadingEl = document.getElementById('chart-weekly-gains-loading');
    const emptyEl = document.getElementById('weekly-gains-empty');
    if (loadingEl) loadingEl.classList.remove('hidden');
    if (emptyEl) emptyEl.classList.add('hidden');

    try {
      const weeks = Math.max(1, Number(weeksCount) || 8);
      const rangeParam = weeks <= 8 ? '6M' : (weeks <= 26 ? '1Y' : '3Y');
      const qParams = new URLSearchParams({ range: rangeParam });
      if (portfolioId && portfolioId !== 'all') {
        qParams.append('portfolioId', portfolioId);
      }

      const res = await fetch(`/api/history/performance?${qParams.toString()}`);
      if (reqSeq !== weeklyGainsRequestSeq) return;
      if (!res.ok) throw new Error('Network error');
      const data = await res.json();
      if (reqSeq !== weeklyGainsRequestSeq) return;
      if (!data.success) throw new Error(data.error || 'API error');

      const weeklySeries = computeWeeklyGainsSeries(data.series || [], weeks);
      const totalValEl = document.getElementById('weekly-gains-total-val');
      const summaryBadgeEl = document.getElementById('weekly-gains-summary-badge');
      const bestWorstEl = document.getElementById('weekly-gains-best-worst');

      if (weeklySeries.length === 0) {
        if (activeCharts['chart-weekly-gains']) {
          activeCharts['chart-weekly-gains'].destroy();
          delete activeCharts['chart-weekly-gains'];
        }
        if (emptyEl) emptyEl.classList.remove('hidden');
        if (totalValEl) totalValEl.textContent = '--';
        if (summaryBadgeEl) summaryBadgeEl.textContent = 'Nessun dato';
        return;
      }

      const totalGain = weeklySeries.reduce((sum, w) => sum + w.gainEur, 0);
      const positiveCount = weeklySeries.filter(w => w.gainEur >= 0).length;
      const isTotalPos = totalGain >= 0;
      const bestWeek = weeklySeries.reduce((best, w) => (w.gainEur > best.gainEur ? w : best), weeklySeries[0]);
      const worstWeek = weeklySeries.reduce((worst, w) => (w.gainEur < worst.gainEur ? w : worst), weeklySeries[0]);

      if (totalValEl) {
        totalValEl.textContent = formatEurSigned(totalGain);
        totalValEl.className = `text-lg sm:text-xl font-bold font-mono tabular-nums tracking-tight ${isTotalPos ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`;
      }
      if (summaryBadgeEl) {
        summaryBadgeEl.textContent = `${positiveCount}/${weeklySeries.length} sett. +`;
        summaryBadgeEl.className = `text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded border ${isTotalPos ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20' : 'bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-500/20'}`;
      }
      if (bestWorstEl) {
        bestWorstEl.textContent = `Max: ${formatEurSigned(bestWeek.gainEur)} • Min: ${formatEurSigned(worstWeek.gainEur)}`;
      }

      const liveCanvas = document.getElementById('chart-weekly-gains');
      if (!liveCanvas) return;
      if (activeCharts['chart-weekly-gains']) {
        activeCharts['chart-weekly-gains'].destroy();
      }

      const isDark = document.documentElement.classList.contains('dark');
      const gridColor = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)';
      const zeroLineColor = isDark ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.22)';
      const tickColor = isDark ? '#9ca3af' : '#6b7280';

      const bgColors = weeklySeries.map(w => w.gainEur >= 0 ? 'rgba(16, 185, 129, 0.85)' : 'rgba(239, 68, 68, 0.85)');
      const hoverBgColors = weeklySeries.map(w => w.gainEur >= 0 ? 'rgba(16, 185, 129, 1)' : 'rgba(239, 68, 68, 1)');
      const borderColors = weeklySeries.map(w => w.gainEur >= 0 ? '#059669' : '#dc2626');

      activeCharts['chart-weekly-gains'] = new Chart(liveCanvas, {
        type: 'bar',
        data: {
          labels: weeklySeries.map(w => w.label),
          datasets: [{
            label: 'Gain Settimanale (€)',
            data: weeklySeries.map(w => w.gainEur),
            backgroundColor: bgColors,
            hoverBackgroundColor: hoverBgColors,
            borderColor: borderColors,
            borderWidth: 1.5,
            borderRadius: 5,
            borderSkipped: false,
            maxBarThickness: 44
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { display: false },
            tooltip: {
              backgroundColor: isDark ? 'rgba(20, 20, 24, 0.96)' : 'rgba(255, 255, 255, 0.97)',
              titleColor: isDark ? '#f3f4f6' : '#111827',
              bodyColor: isDark ? '#d1d5db' : '#374151',
              borderColor: isDark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.1)',
              borderWidth: 1,
              padding: 10,
              callbacks: {
                title: (items) => {
                  const idx = items?.[0]?.dataIndex;
                  const item = idx !== undefined ? weeklySeries[idx] : null;
                  if (!item) return '';
                  return `Sett. ${item.rangeLabel}${item.isCurrentWeek ? ' (in corso)' : ''}`;
                },
                label: (context) => {
                  const item = weeklySeries[context.dataIndex];
                  if (!item) return '';
                  const signEur = item.gainEur > 0 ? '+' : (item.gainEur < 0 ? '-' : '');
                  const formattedEur = `${signEur}€ ${Math.abs(item.gainEur).toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
                  return `Gain: ${formattedEur} (${formatPct(item.gainPercent)})`;
                },
                afterLabel: (context) => {
                  const item = weeklySeries[context.dataIndex];
                  if (!item) return '';
                  return `Patrimonio fine sett.: € ${Math.round(item.endValue).toLocaleString('it-IT')}`;
                }
              }
            }
          },
          scales: {
            x: {
              grid: { display: false },
              ticks: {
                color: tickColor,
                font: { family: '"JetBrains Mono", monospace', size: isMobileDashboard() ? 9 : 10 },
                maxRotation: 0,
                autoSkip: true
              }
            },
            y: {
              grid: {
                color: (ctx) => (ctx.tick && ctx.tick.value === 0 ? zeroLineColor : gridColor),
                lineWidth: (ctx) => (ctx.tick && ctx.tick.value === 0 ? 1.5 : 1)
              },
              ticks: {
                color: tickColor,
                font: { family: '"JetBrains Mono", monospace', size: 10 },
                callback: (val) => formatEurSigned(val)
              }
            }
          }
        }
      });
    } catch (err) {
      console.warn('[WeeklyGains Chart Error]', err);
      if (emptyEl) emptyEl.classList.remove('hidden');
    } finally {
      if (reqSeq === weeklyGainsRequestSeq && loadingEl) {
        loadingEl.classList.add('hidden');
      }
    }
  }

  /**
   * Updates only widget DOM contents and charts without destroying GridStack layout
   */
  function updateWidgetContents(viewData) {
    syncAlertsWidgetWithGrid();
    for (const item of WIDGET_DEFINITIONS) {
      if (hiddenWidgets.has(item.id)) continue;
      const bodyEl = document.getElementById(`widget-body-${item.id}`);
      const renderer = WIDGET_RENDERERS[item.id];
      if (bodyEl && renderer) {
        bodyEl.innerHTML = renderer(viewData);
      }
    }
    setTimeout(() => {
      renderAllCharts(viewData);
    }, 50);
  }

  /**
   * Automatically packs an ordered list of mobile widgets into a 2-column grid
   * ensuring 1-column widgets are paired side-by-side and 2-column widgets span full width.
   */
  function repackMobileCoordinates(orderedItems) {
    let curY = 0;
    let curCol = 0; // 0 or 1
    let col0Height = 0;
    let col1Height = 0;

    return orderedItems.map(item => {
      const isFullWidth = item.w === 2;
      const h = Number.isInteger(item.h) && item.h > 0 ? item.h : 2;
      let x = 0;
      let y = 0;

      if (isFullWidth) {
        if (curCol === 1) {
          curY += Math.max(col0Height, 2);
          curCol = 0;
          col0Height = 0;
          col1Height = 0;
        }
        x = 0;
        y = curY;
        curY += h;
      } else {
        if (curCol === 0) {
          x = 0;
          y = curY;
          col0Height = h;
          curCol = 1;
        } else {
          x = 1;
          y = curY;
          col1Height = h;
          curY += Math.max(col0Height, col1Height);
          curCol = 0;
          col0Height = 0;
          col1Height = 0;
        }
      }

      return {
        ...item,
        w: isFullWidth ? 2 : 1,
        h,
        x,
        y
      };
    });
  }

  /**
   * Moves a widget one step up in the visual flow and re-packs the layout
   */
  async function moveWidgetUp(widgetId) {
    const isMobile = isMobileDashboard();
    const layout = getCurrentGridLayout() || getActiveDefaultLayout();
    const sorted = [...layout].sort((a, b) => {
      const yDiff = (a.y ?? 0) - (b.y ?? 0);
      if (yDiff !== 0) return yDiff;
      return (a.x ?? 0) - (b.x ?? 0);
    });

    const idx = sorted.findIndex(item => item.id === widgetId);
    if (idx > 0) {
      const temp = sorted[idx];
      sorted[idx] = sorted[idx - 1];
      sorted[idx - 1] = temp;

      if (isMobile) {
        currentSavedLayout = repackMobileCoordinates(sorted);
      } else {
        const prevX = sorted[idx - 1].x;
        const prevY = sorted[idx - 1].y;
        sorted[idx - 1].x = sorted[idx].x;
        sorted[idx - 1].y = sorted[idx].y;
        sorted[idx].x = prevX;
        sorted[idx].y = prevY;
        currentSavedLayout = sorted;
      }

      await saveCurrentLayout(false);
      await initGrid(currentSavedLayout);
      updateVisibilityDrawerUI();
    }
  }

  /**
   * Moves a widget one step down in the visual flow and re-packs the layout
   */
  async function moveWidgetDown(widgetId) {
    const isMobile = isMobileDashboard();
    const layout = getCurrentGridLayout() || getActiveDefaultLayout();
    const sorted = [...layout].sort((a, b) => {
      const yDiff = (a.y ?? 0) - (b.y ?? 0);
      if (yDiff !== 0) return yDiff;
      return (a.x ?? 0) - (b.x ?? 0);
    });

    const idx = sorted.findIndex(item => item.id === widgetId);
    if (idx >= 0 && idx < sorted.length - 1) {
      const temp = sorted[idx];
      sorted[idx] = sorted[idx + 1];
      sorted[idx + 1] = temp;

      if (isMobile) {
        currentSavedLayout = repackMobileCoordinates(sorted);
      } else {
        const nextX = sorted[idx + 1].x;
        const nextY = sorted[idx + 1].y;
        sorted[idx + 1].x = sorted[idx].x;
        sorted[idx + 1].y = sorted[idx].y;
        sorted[idx].x = nextX;
        sorted[idx].y = nextY;
        currentSavedLayout = sorted;
      }

      await saveCurrentLayout(false);
      await initGrid(currentSavedLayout);
      updateVisibilityDrawerUI();
    }
  }

  /**
   * Updates the Widget Management Drawer with interactive visibility checkboxes
   */
  function updateVisibilityDrawerUI() {
    const listContainer = document.getElementById('widget-visibility-list');
    const drawerCountEl = document.getElementById('drawer-visible-count');
    const headerCountEl = document.getElementById('visible-widgets-count');

    const activeDefs = getActiveWidgetDefinitions();
    const totalCount = activeDefs.length;
    const visibleCount = totalCount - hiddenWidgets.size;

    if (drawerCountEl) drawerCountEl.textContent = `${visibleCount} / ${totalCount}`;
    if (headerCountEl) headerCountEl.textContent = `${visibleCount}`;

    if (!listContainer) return;

    const activeLayout = currentSavedLayout || getActiveDefaultLayout();
    const orderMap = new Map();
    activeLayout.forEach((item, index) => {
      orderMap.set(item.id, index);
    });

    const query = (widgetSearchQuery || '').toLowerCase().trim();
    const baseList = query
      ? activeDefs.filter(item => (item.name || '').toLowerCase().includes(query) || (item.category || '').toLowerCase().includes(query))
      : activeDefs;

    const sortedWidgets = [...baseList].sort((a, b) => {
      const orderA = orderMap.has(a.id) ? orderMap.get(a.id) : 999;
      const orderB = orderMap.has(b.id) ? orderMap.get(b.id) : 999;
      return orderA - orderB;
    });

    if (sortedWidgets.length === 0) {
      listContainer.innerHTML = `
        <div class="p-6 text-center text-xs font-mono text-gray-400">
          Nessun widget trovato per "${widgetSearchQuery}".
        </div>
      `;
      return;
    }

    listContainer.innerHTML = sortedWidgets.map((item, idx) => {
      const isVisible = !hiddenWidgets.has(item.id);
      return `
        <div class="flex items-center justify-between p-2 rounded-xl border transition ${isVisible ? 'bg-gray-50/70 dark:bg-white/[0.03] border-gray-200/80 dark:border-white/10' : 'bg-transparent border-gray-100 dark:border-white/5 opacity-60'}">
          <label class="flex items-center space-x-2.5 cursor-pointer flex-1 min-w-0" for="widget-chk-${item.id}">
            <input type="checkbox" id="widget-chk-${item.id}" data-widget-checkbox="${item.id}" ${isVisible ? 'checked' : ''} class="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer accent-emerald-600">
            <div class="truncate">
              <div class="text-xs font-semibold text-gray-900 dark:text-white truncate">${item.name}</div>
              <div class="text-[10px] text-gray-400 font-mono">${item.category || 'Widget'}</div>
            </div>
          </label>
          <div class="flex items-center space-x-1 shrink-0 ml-2">
            <button type="button" data-move-widget-up="${item.id}" class="p-1.5 rounded-lg text-gray-500 hover:text-emerald-500 bg-gray-100 dark:bg-white/5 active:scale-90 transition ${idx === 0 ? 'opacity-30 pointer-events-none' : ''}" title="Sposta in alto">
              <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M5 15l7-7 7 7" />
              </svg>
            </button>
            <button type="button" data-move-widget-down="${item.id}" class="p-1.5 rounded-lg text-gray-500 hover:text-emerald-500 bg-gray-100 dark:bg-white/5 active:scale-90 transition ${idx === sortedWidgets.length - 1 ? 'opacity-30 pointer-events-none' : ''}" title="Sposta in basso">
              <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M19 9l-7 7-7-7" />
              </svg>
            </button>
          </div>
        </div>
      `;
    }).join('');
  }

  /**
   * Toggles visibility for an individual widget
   */
  async function setWidgetVisibility(widgetId, isVisible) {
    // Capture current grid layout so any drag/resize isn't lost
    const current = getCurrentGridLayout();
    if (current && current.length > 0) {
      currentSavedLayout = current;
    }

    if (isVisible) {
      hiddenWidgets.delete(widgetId);
    } else {
      hiddenWidgets.add(widgetId);
    }
    localStorage.setItem(getHiddenWidgetsStorageKey(), JSON.stringify([...hiddenWidgets]));
    saveHiddenWidgetsSetting();
    scheduleAutoSaveLayout(true);
    await initGrid(currentSavedLayout);
  }

  /**
   * Shows all widgets
   */
  async function showAllWidgets() {
    const current = getCurrentGridLayout();
    if (current && current.length > 0) {
      currentSavedLayout = current;
    }
    hiddenWidgets.clear();
    localStorage.setItem(getHiddenWidgetsStorageKey(), JSON.stringify([]));
    saveHiddenWidgetsSetting();
    scheduleAutoSaveLayout(true);
    await initGrid(currentSavedLayout);
  }

  /**
   * Resets widgets to default visibility
   */
  async function resetDefaultWidgets() {
    hiddenWidgets.clear();
    localStorage.setItem(getHiddenWidgetsStorageKey(), JSON.stringify([]));
    saveHiddenWidgetsSetting();
    const defaultList = getActiveDefaultLayout();
    currentSavedLayout = defaultList.map(d => ({ ...d }));
    scheduleAutoSaveLayout(true);
    await initGrid(currentSavedLayout);
  }

  async function saveHiddenWidgetsSetting() {
    const storageKey = getHiddenWidgetsStorageKey();
    const settingKey = getHiddenWidgetsSettingKey();
    try {
      localStorage.setItem(storageKey, JSON.stringify([...hiddenWidgets]));
      await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: settingKey,
          value: JSON.stringify([...hiddenWidgets]),
          encrypted: false
        })
      });
    } catch {}
  }

  async function loadHiddenWidgets() {
    const storageKey = getHiddenWidgetsStorageKey();
    const settingKey = getHiddenWidgetsSettingKey();
    try {
      const local = localStorage.getItem(storageKey);
      if (local) {
        const arr = JSON.parse(local);
        if (Array.isArray(arr)) {
          hiddenWidgets = new Set(arr);
        }
      }
    } catch {}

    try {
      const res = await fetch(`/api/settings/${settingKey}`);
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.value) {
          const arr = typeof data.value === 'string' ? JSON.parse(data.value) : data.value;
          if (Array.isArray(arr)) {
            hiddenWidgets = new Set(arr);
            localStorage.setItem(storageKey, JSON.stringify(arr));
          }
        }
      }
    } catch {}
  }

  /**
   * Extracts current grid coordinates for all active widgets, guaranteeing
   * integer positions and preserving positions of hidden widgets.
   */
  function getCurrentGridLayout() {
    const isMobile = isMobileDashboard();
    const defaultList = getActiveDefaultLayout();
    if (!grid) return currentSavedLayout;

    const nodeMap = new Map();
    const currentNodes = grid.engine ? (grid.engine.nodes || []) : [];

    currentNodes.forEach(n => {
      if (n.id) {
        nodeMap.set(n.id, {
          id: n.id,
          x: Number.isInteger(n.x) ? (isMobile ? Math.min(1, Math.max(0, n.x)) : n.x) : 0,
          y: Number.isInteger(n.y) ? n.y : 0,
          w: (Number.isInteger(n.w) && n.w > 0) ? (isMobile ? Math.min(2, Math.max(1, n.w)) : n.w) : (isMobile ? 1 : 2),
          h: (Number.isInteger(n.h) && n.h > 0) ? n.h : 2
        });
      }
    });

    // Also inspect DOM elements in case node attributes have fresher values
    document.querySelectorAll('.grid-stack-item').forEach(el => {
      const card = el.querySelector('[data-widget-card-id]');
      const id = el.getAttribute('gs-id') || (card ? card.getAttribute('data-widget-card-id') : null);
      if (!id) return;
      const x = parseInt(el.getAttribute('gs-x'), 10);
      const y = parseInt(el.getAttribute('gs-y'), 10);
      let w = parseInt(el.getAttribute('gs-w'), 10);
      const h = parseInt(el.getAttribute('gs-h'), 10);
      if (isMobile && !isNaN(w) && w > 2) w = 2;
      if (!isNaN(x) && !isNaN(y)) {
        nodeMap.set(id, {
          id,
          x: isMobile ? Math.min(1, Math.max(0, x)) : x,
          y,
          w: !isNaN(w) && w > 0 ? (isMobile ? Math.min(2, Math.max(1, w)) : w) : (nodeMap.get(id)?.w || (isMobile ? 1 : 2)),
          h: !isNaN(h) && h > 0 ? h : (nodeMap.get(id)?.h || 2)
        });
      }
    });

    // Build complete layout for all widgets (visible + hidden)
    const fullLayout = [];
    for (const def of defaultList) {
      const active = nodeMap.get(def.id);
      if (active) {
        fullLayout.push({
          id: def.id,
          x: active.x,
          y: active.y,
          w: active.w || def.w || (isMobile ? 1 : 2),
          h: active.h || def.h || 2
        });
      } else {
        const prev = (currentSavedLayout || []).find(p => p.id === def.id);
        fullLayout.push({
          id: def.id,
          x: prev && Number.isInteger(prev.x) ? (isMobile ? Math.min(1, Math.max(0, prev.x)) : prev.x) : (def.x || 0),
          y: prev && Number.isInteger(prev.y) ? prev.y : (def.y || 0),
          w: prev && Number.isInteger(prev.w) && prev.w > 0 ? (isMobile ? Math.min(2, prev.w) : prev.w) : (def.w || (isMobile ? 1 : 2)),
          h: prev && Number.isInteger(prev.h) && prev.h > 0 ? prev.h : (def.h || 2)
        });
      }
    }

    return fullLayout;
  }

  /**
   * Persists layout changes to SQLite DB (/api/settings) and localStorage
   */
  async function saveCurrentLayout(showToast = false) {
    const layoutArray = getCurrentGridLayout();
    if (!layoutArray || layoutArray.length === 0) return;

    currentSavedLayout = layoutArray;

    const storageKey = getLayoutStorageKey();
    const settingKey = getLayoutSettingKey();

    // 1. Immediately store in localStorage for instant access
    try {
      localStorage.setItem(storageKey, JSON.stringify(layoutArray));
      if (!isPerformancePage() && !isMobileDashboard()) {
        localStorage.setItem('foliotrack_dashboard_layout', JSON.stringify(layoutArray));
      }
    } catch {}

    // 2. Persist to server database via PUT /api/settings
    try {
      await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: settingKey,
          value: JSON.stringify(layoutArray),
          encrypted: false
        })
      });

      await saveHiddenWidgetsSetting();

      if (showToast) {
        const toast = document.getElementById('save-toast');
        if (toast) {
          toast.classList.remove('hidden');
          setTimeout(() => toast.classList.add('hidden'), 2500);
        }
      }
    } catch (err) {
      console.error('[Dashboard Error] Failed to persist layout to server:', err);
    }
  }

  /**
   * Schedules debounced auto-save or executes immediately
   */
  function scheduleAutoSaveLayout(immediate = false) {
    if (autoSaveTimer) {
      clearTimeout(autoSaveTimer);
      autoSaveTimer = null;
    }
    if (immediate) {
      saveCurrentLayout(false);
    } else {
      autoSaveTimer = setTimeout(() => {
        saveCurrentLayout(false);
      }, 500);
    }
  }

  /**
   * Initializes GridStack with layout persistence, auto-save and visibility filtering
   */
  async function initGrid(savedLayout) {
    const gridContainer = document.querySelector('.grid-stack');
    if (!gridContainer || !window.GridStack) return;

    const isMobile = isMobileDashboard();
    const defaultList = getActiveDefaultLayout();
    const allowedIds = new Set(defaultList.map(d => d.id));

    if (savedLayout && Array.isArray(savedLayout) && savedLayout.length > 0) {
      if (isMobile && savedLayout.some(item => (item.w || 0) > 2)) {
        currentSavedLayout = defaultList.map(d => ({ ...d }));
      } else {
        const filtered = savedLayout.filter(item => allowedIds.has(item.id === 'movers' ? 'moversDay' : item.id));
        currentSavedLayout = filtered.length > 0 ? filtered : defaultList.map(d => ({ ...d }));
      }
    } else if (!currentSavedLayout || (isMobile && currentSavedLayout.some(item => (item.w || 0) > 2))) {
      currentSavedLayout = defaultList.map(d => ({ ...d }));
    }

    if (grid) {
      for (const chartId of Object.keys(activeCharts)) {
        try { activeCharts[chartId]?.destroy(); } catch {}
        delete activeCharts[chartId];
      }
      grid.destroy(false);
      gridContainer.innerHTML = '';
    }

    if (isMobile) {
      grid = GridStack.init({
        column: 2,
        cellHeight: 68,
        animate: true,
        margin: 4,
        staticGrid: !isCustomizing,
        draggable: { handle: '.widget-drag-handle' },
        resizable: { handles: 'se,sw' }
      }, gridContainer);
    } else {
      grid = GridStack.init({
        column: 12,
        cellHeight: 85,
        animate: true,
        margin: 12,
        staticGrid: !isCustomizing,
        draggable: { handle: '.widget-drag-handle' },
        resizable: { handles: 'se,sw' }
      }, gridContainer);
    }

    // Auto-save layout on any movement, drag or resize
    grid.on('change', function(event, items) {
      if (items && items.length > 0) {
        scheduleAutoSaveLayout(false);
      }
    });

    grid.on('dragstop', function() {
      scheduleAutoSaveLayout(false);
    });

    grid.on('resizestop', function() {
      scheduleAutoSaveLayout(false);
    });

    let layoutToApply = [];
    if (currentSavedLayout && Array.isArray(currentSavedLayout) && currentSavedLayout.length > 0) {
      const filtered = currentSavedLayout.filter(item => allowedIds.has(item.id === 'movers' ? 'moversDay' : item.id));
      const effectiveSaved = filtered.length > 0 ? filtered : defaultList.map(d => ({ ...d }));
      layoutToApply = effectiveSaved.map(item => {
        const effectiveId = item.id === 'movers' ? 'moversDay' : item.id;
        const def = defaultList.find(d => d.id === effectiveId) || {};
        let w = (Number.isInteger(item.w) && item.w > 0) ? item.w : (def.w || (isMobile ? 1 : 2));
        if (isMobile) {
          w = Math.min(2, Math.max(1, w));
        }
        let h = (Number.isInteger(item.h) && item.h > 0) ? item.h : (def.h || 2);
        if (isMobile && effectiveId === 'performanceChart' && h < 6) {
          h = 6;
        }
        return {
          ...def,
          ...item,
          id: effectiveId,
          w: w,
          h: h,
          x: Number.isInteger(item.x) ? (isMobile ? Math.min(1, item.x) : item.x) : (def.x !== undefined ? def.x : 0),
          y: Number.isInteger(item.y) ? item.y : (def.y !== undefined ? def.y : 0)
        };
      });
      for (const def of defaultList) {
        if (!layoutToApply.some(item => item.id === def.id)) {
          layoutToApply.push({ ...def });
        }
      }
    } else {
      layoutToApply = defaultList.map(d => ({ ...d }));
    }

    // Filter out hidden widgets
    let visibleWidgets = layoutToApply.filter(item => !hiddenWidgets.has(item.id));

    // Auto-collapse alerts widget when empty and not customizing
    if (!isCustomizing && (!cachedAlerts || cachedAlerts.length === 0)) {
      visibleWidgets = visibleWidgets.filter(item => item.id !== 'alerts');
    }

    // CRITICAL: Sort widgets by y ascending, then x ascending so GridStack places them top-to-bottom
    // without triggering cascading collision shifts that alter saved positions!
    visibleWidgets.sort((a, b) => {
      const yDiff = (a.y ?? 0) - (b.y ?? 0);
      if (yDiff !== 0) return yDiff;
      return (a.x ?? 0) - (b.x ?? 0);
    });

    const viewData = getViewData(rawPortfolioData, selectedPortfolioId);

    for (const item of visibleWidgets) {
      const renderer = WIDGET_RENDERERS[item.id];
      if (!renderer) continue;

      const widgetContent = renderer(viewData);

      const widgetNode = {
        id: item.id,
        x: item.x,
        y: item.y,
        w: item.w,
        h: item.h,
        minW: isMobile ? 1 : (item.minW || 2),
        maxW: isMobile ? 2 : undefined,
        minH: item.minH || 2,
        content: `
          <div class="signature-card h-full p-4 flex flex-col justify-between relative group overflow-hidden" data-widget-card-id="${item.id}">
            <div class="widget-controls ${isCustomizing ? '' : 'hidden'} absolute top-1.5 right-1.5 flex items-center space-x-0.5 z-20 bg-white/95 dark:bg-black/90 rounded-lg p-0.5 backdrop-blur shadow-md border border-gray-200/70 dark:border-white/10">
              <button type="button" class="p-1 text-gray-500 hover:text-emerald-600 dark:hover:text-emerald-400 active:scale-90 transition" data-move-widget-up="${item.id}" title="Sposta in alto">
                <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M5 15l7-7 7 7" />
                </svg>
              </button>
              <button type="button" class="p-1 text-gray-500 hover:text-emerald-600 dark:hover:text-emerald-400 active:scale-90 transition" data-move-widget-down="${item.id}" title="Sposta in basso">
                <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M19 9l-7 7-7-7" />
                </svg>
              </button>
              <button type="button" class="widget-hide-btn p-1 text-gray-400 hover:text-red-500 rounded transition" data-hide-widget="${item.id}" title="Nascondi questo widget">
                <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l18 18" />
                </svg>
              </button>
              <div class="widget-drag-handle p-1 text-gray-400 hover:text-gray-900 dark:hover:text-white cursor-move" title="Trascina per spostare">
                <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 8h16M4 16h16" />
                </svg>
              </div>
            </div>
            <div id="widget-body-${item.id}" class="h-full">${widgetContent}</div>
          </div>
        `
      };

      grid.addWidget(widgetNode);
    }

    updateVisibilityDrawerUI();

    setTimeout(() => {
      renderAllCharts(viewData);
    }, 50);
  }

  function openDrawer() {
    const drawer = document.getElementById('customize-drawer');
    const backdrop = document.getElementById('drawer-backdrop');
    drawer?.classList.remove('translate-x-full');
    backdrop?.classList.remove('hidden');
    widgetSearchQuery = '';
    document.querySelectorAll('#widget-search-input').forEach(inp => { inp.value = ''; });
    updateVisibilityDrawerUI();
  }

  function closeDrawer() {
    const drawer = document.getElementById('customize-drawer');
    const backdrop = document.getElementById('drawer-backdrop');
    drawer?.classList.add('translate-x-full');
    backdrop?.classList.add('hidden');
  }

  function toggleCustomization(enable) {
    if (!grid) return;
    const wasCustomizing = isCustomizing;
    isCustomizing = enable !== undefined ? enable : !isCustomizing;

    const banner = document.getElementById('customize-banner');
    const controls = document.querySelectorAll('.widget-controls');

    if (isCustomizing) {
      grid.setStatic(false);
      banner?.classList.remove('hidden');
      controls.forEach(c => c.classList.remove('hidden'));
      closeDrawer();
      syncAlertsWidgetWithGrid();
    } else {
      grid.setStatic(true);
      banner?.classList.add('hidden');
      controls.forEach(c => c.classList.add('hidden'));
      closeDrawer();
      syncAlertsWidgetWithGrid();
      if (wasCustomizing) {
        // Save immediately on exiting customization mode
        scheduleAutoSaveLayout(true);
      }
    }
  }

  async function saveLayout() {
    await saveCurrentLayout(true);
    toggleCustomization(false);
    closeDrawer();
  }

  async function loadSavedLayout() {
    const isMobile = isMobileDashboard();
    const settingKey = getLayoutSettingKey();
    const storageKey = getLayoutStorageKey();
    const defaultList = getActiveDefaultLayout();
    const allowedIds = new Set(defaultList.map(d => d.id));

    // 1. Try fetching persisted layout from backend settings API
    try {
      const res = await fetch(`/api/settings/${settingKey}`);
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.value) {
          const parsed = typeof data.value === 'string' ? JSON.parse(data.value) : data.value;
          if (Array.isArray(parsed) && parsed.length > 0) {
            if (isMobile && parsed.some(item => (item.w || 0) > 2)) {
              console.info('[Dashboard] Saved layout for mobile contained desktop width > 2, using mobile default.');
            } else {
              const filtered = parsed.filter(item => allowedIds.has(item.id === 'movers' ? 'moversDay' : item.id));
              currentSavedLayout = filtered.length > 0 ? filtered : defaultList.map(d => ({ ...d }));
              try {
                localStorage.setItem(storageKey, JSON.stringify(currentSavedLayout));
                if (!isPerformancePage() && !isMobile) {
                  localStorage.setItem('foliotrack_dashboard_layout', JSON.stringify(currentSavedLayout));
                }
              } catch {}
              return currentSavedLayout;
            }
          }
        }
      }
    } catch (err) {
      console.warn('[Dashboard] Could not fetch saved layout from server, using local fallback:', err);
    }

    // 2. Fallback to localStorage (e.g. during offline or fast server restart)
    try {
      const local = localStorage.getItem(storageKey);
      if (local) {
        const parsed = JSON.parse(local);
        if (Array.isArray(parsed) && parsed.length > 0) {
          if (isMobile && parsed.some(item => (item.w || 0) > 2)) {
            console.info('[Dashboard] Local layout for mobile contained desktop width > 2, skipping.');
          } else {
            const filtered = parsed.filter(item => allowedIds.has(item.id === 'movers' ? 'moversDay' : item.id));
            currentSavedLayout = filtered.length > 0 ? filtered : defaultList.map(d => ({ ...d }));
            return currentSavedLayout;
          }
        }
      }
    } catch {}

    currentSavedLayout = defaultList.map(d => ({ ...d }));
    return currentSavedLayout;
  }

  /**
   * Builds highlighted `<option>` / `<optgroup>` HTML for the portfolio selector,
   * distinguishing portfolios excluded from aggregate totals (`include_in_totals === 0`).
   */
  function buildPortfolioSelectOptionsHtml(portfolios, isCompact = false) {
    const safeList = Array.isArray(portfolios) ? portfolios : [];
    const included = safeList.filter(isPortfolioIncludedInTotals);
    const excluded = safeList.filter(p => !isPortfolioIncludedInTotals(p));

    const aggLabel = excluded.length > 0
      ? (isCompact ? `🌐 Tutti (escl. ${excluded.length})` : `🌐 Tutti i Portafogli (Aggregato • escl. ${excluded.length})`)
      : (isCompact ? '🌐 Tutti (Aggregato)' : '🌐 Tutti i Portafogli (Aggregato)');

    const renderIncludedOption = (p) =>
      `<option value="${p.id}">${p.name} (${p.currency})</option>`;
    const renderExcludedOption = (p) =>
      `<option value="${p.id}" data-excluded="true" class="bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-semibold">🚫 ${p.name} (${p.currency}) — Escluso dai totali</option>`;

    if (excluded.length === 0) {
      return `
        <option value="all">${aggLabel}</option>
        ${included.map(renderIncludedOption).join('')}
      `;
    }

    const includedGroup = included.length > 0
      ? `<optgroup label="✅ Inclusi nei Totali (${included.length})">${included.map(renderIncludedOption).join('')}</optgroup>`
      : '';
    const excludedGroup = `<optgroup label="🚫 Esclusi dai Totali (${excluded.length})">${excluded.map(renderExcludedOption).join('')}</optgroup>`;

    return `
      <option value="all">${aggLabel}</option>
      ${includedGroup}
      ${excludedGroup}
    `;
  }

  /**
   * Updates selector styling and exclusion status badge when viewing aggregate or an excluded portfolio.
   */
  function updatePortfolioSelectionExclusionUI(portfolios, activePortfolioId) {
    const safeList = Array.isArray(portfolios) ? portfolios : [];
    const excluded = safeList.filter(p => !isPortfolioIncludedInTotals(p));
    const selectedPortfolio = activePortfolioId && activePortfolioId !== 'all'
      ? safeList.find(p => String(p.id) === String(activePortfolioId))
      : null;
    const isSelectedExcluded = Boolean(selectedPortfolio && !isPortfolioIncludedInTotals(selectedPortfolio));

    const desktopSel = document.getElementById('dashboardPortfolioSelect');
    const mobileSel = document.getElementById('mDashboardPortfolioSelect');
    [desktopSel, mobileSel].forEach(sel => {
      if (!sel) return;
      sel.classList.toggle('border-amber-400', isSelectedExcluded);
      sel.classList.toggle('dark:border-amber-500/60', isSelectedExcluded);
      sel.classList.toggle('bg-amber-50/80', isSelectedExcluded);
      sel.classList.toggle('dark:bg-amber-950/30', isSelectedExcluded);
      sel.classList.toggle('text-amber-800', isSelectedExcluded);
      sel.classList.toggle('dark:text-amber-300', isSelectedExcluded);
    });

    const excludedNames = excluded.map(p => p.name).join(', ');
    [
      { id: 'perf-excluded-badge', compact: false },
      { id: 'mPerfExcludedBadge', compact: true }
    ].forEach(({ id, compact }) => {
      const badge = document.getElementById(id);
      if (!badge) return;
      if (isSelectedExcluded) {
        badge.textContent = '🚫 Escluso dai totali';
        badge.title = `${selectedPortfolio.name} è escluso dai totali aggregati, grafici e KPI globali (visualizzazione individuale).`;
        badge.classList.remove('hidden');
        badge.classList.add('inline-flex');
      } else if ((!activePortfolioId || activePortfolioId === 'all') && excluded.length > 0) {
        badge.textContent = compact
          ? `🚫 ${excluded.length} escl.`
          : `🚫 ${excluded.length} ${excluded.length === 1 ? 'portafoglio escluso' : 'portafogli esclusi'} da grafici e KPI`;
        badge.title = `Esclusi da grafici e KPI aggregati: ${excludedNames}`;
        badge.classList.remove('hidden');
        badge.classList.add('inline-flex');
      } else {
        badge.textContent = '';
        badge.removeAttribute('title');
        badge.classList.add('hidden');
        badge.classList.remove('inline-flex');
      }
    });
  }

  /**
   * Synchronizes and populates both desktop and mobile portfolio select dropdowns
   */
  function syncPortfolioDropdowns() {
    const desktopSel = document.getElementById('dashboardPortfolioSelect');
    const mobileSel = document.getElementById('mDashboardPortfolioSelect');

    const portfolios = rawPortfolioData?.portfolios || [];
    const prevSelectedId = selectedPortfolioId;
    let fellBackToAll = false;

    [
      { sel: desktopSel, compact: false },
      { sel: mobileSel, compact: true }
    ].forEach(({ sel, compact }) => {
      if (!sel) return;
      sel.innerHTML = buildPortfolioSelectOptionsHtml(portfolios, compact);
      if (portfolios.some(p => String(p.id) === String(selectedPortfolioId)) || selectedPortfolioId === 'all') {
        sel.value = selectedPortfolioId;
      } else {
        sel.value = 'all';
        selectedPortfolioId = 'all';
        fellBackToAll = true;
      }

      sel.onchange = async (e) => {
        selectedPortfolioId = e.target.value;
        localStorage.setItem('foliotrack_selected_portfolio', selectedPortfolioId);
        if (desktopSel && desktopSel !== e.target) desktopSel.value = selectedPortfolioId;
        if (mobileSel && mobileSel !== e.target) mobileSel.value = selectedPortfolioId;
        updatePortfolioSelectionExclusionUI(portfolios, selectedPortfolioId);
        await fetchPerformanceMetrics(selectedPortfolioId);
        const activeView = getViewData(rawPortfolioData, selectedPortfolioId);
        updateWidgetContents(activeView);
      };
    });

    if (fellBackToAll && prevSelectedId !== 'all') {
      try {
        localStorage.setItem('foliotrack_selected_portfolio', 'all');
      } catch {}
      if (window.FolioTrackCumulativeDrawdown && typeof window.FolioTrackCumulativeDrawdown.refresh === 'function') {
        window.FolioTrackCumulativeDrawdown.refresh();
      }
    }

    updatePortfolioSelectionExclusionUI(portfolios, selectedPortfolioId);
  }

  function sanitizeDashboardHttpUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return null;
    const trimmed = rawUrl.trim();
    if (!trimmed) return null;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      return parsed.href;
    } catch {
      return null;
    }
  }

  function formatDashboardAlertCard(a, opts = {}) {
    const prominent = Boolean(opts.prominent);
    const details = (a && a.details && typeof a.details === 'object') ? a.details : {};
    const isBuy = a.type === 'WATCHLIST_BUY';
    const isSell = a.type === 'WATCHLIST_SELL';
    const isWatchlistAlert = isBuy || isSell;
    const isEarnings = a.type === 'EARNINGS';

    let typeBadge;
    let iconBadge;
    let cardBorderClass;

    if (isBuy) {
      typeBadge = `<span class="px-2 py-0.5 rounded-md text-[10px] font-mono font-extrabold tracking-wider uppercase bg-emerald-600 text-white shadow-xs">🚨 ALERT BUY RAGGIUNTO</span>`;
      iconBadge = `<div class="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 font-bold text-sm shadow-md animate-pulse">📈</div>`;
      cardBorderClass = prominent
        ? 'border-2 border-emerald-500 bg-gradient-to-r from-emerald-50 via-emerald-50/90 to-white dark:from-emerald-950/80 dark:via-emerald-900/35 dark:to-[#111214] shadow-lg ring-2 ring-emerald-500/20'
        : 'border-emerald-500/50 bg-emerald-50/70 dark:bg-emerald-950/35 shadow-sm';
    } else if (isSell) {
      typeBadge = `<span class="px-2 py-0.5 rounded-md text-[10px] font-mono font-extrabold tracking-wider uppercase bg-rose-600 text-white shadow-xs">🚨 ALERT SELL RAGGIUNTO</span>`;
      iconBadge = `<div class="w-8 h-8 rounded-xl bg-rose-600 text-white flex items-center justify-center shrink-0 font-bold text-sm shadow-md animate-pulse">📉</div>`;
      cardBorderClass = prominent
        ? 'border-2 border-rose-500 bg-gradient-to-r from-rose-50 via-amber-50/80 to-white dark:from-rose-950/80 dark:via-rose-900/35 dark:to-[#111214] shadow-lg ring-2 ring-rose-500/20'
        : 'border-rose-500/50 bg-rose-50/70 dark:bg-rose-950/35 shadow-sm';
    } else if (isEarnings) {
      typeBadge = `<span class="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold tracking-wider uppercase bg-indigo-100 text-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-300">TRIMESTRALE</span>`;
      iconBadge = `<div class="w-7 h-7 rounded-lg bg-indigo-100 dark:bg-indigo-900/50 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0 font-bold text-xs shadow-2xs">📊</div>`;
      cardBorderClass = 'border-indigo-500/30 bg-indigo-50/40 dark:bg-indigo-950/20 shadow-2xs';
    } else {
      typeBadge = `<span class="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold tracking-wider uppercase bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300">STACCO DIVIDENDO</span>`;
      iconBadge = `<div class="w-7 h-7 rounded-lg bg-emerald-100 dark:bg-emerald-900/50 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0 font-bold text-xs shadow-2xs">💰</div>`;
      cardBorderClass = 'border-emerald-500/30 bg-emerald-50/40 dark:bg-emerald-950/20 shadow-2xs';
    }

    const safeAnalysisUrl = sanitizeDashboardHttpUrl(details.analysisUrl || a.analysisUrl);
    const noteText = (details.notes || a.notes || '').trim();
    const noteHtml = (isWatchlistAlert && noteText && !String(a.message || '').includes(noteText))
      ? `<p class="text-[11px] font-sans text-gray-700 dark:text-gray-200 mt-1 px-2 py-1 rounded bg-white/70 dark:bg-black/30 border border-gray-200/70 dark:border-white/10">📝 ${escapeHtml(noteText)}</p>`
      : '';

    const linkButtonsHtml = isWatchlistAlert
      ? `
        ${safeAnalysisUrl ? `
          <a href="${escapeHtml(safeAnalysisUrl)}" target="_blank" rel="noopener noreferrer"
            class="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-mono font-semibold transition flex items-center gap-1 shadow-xs"
            title="Apri analisi esterna: ${escapeHtml(safeAnalysisUrl)}"
          >
            <span>🔗</span>
            <span>Apri Analisi</span>
          </a>
        ` : ''}
        <a href="/analysis?filter=alerts"
          class="px-2.5 py-1 rounded-lg border border-gray-300 dark:border-white/15 bg-white/80 dark:bg-white/10 hover:bg-gray-100 dark:hover:bg-white/15 text-[11px] font-mono font-semibold text-gray-800 dark:text-gray-200 transition"
          title="Vai alla sezione Watchlist & Analisi"
        >
          Watchlist
        </a>
      `
      : '';

    return `
      <div ${prominent ? `id="banner-alert-card-${a.id}"` : `id="alert-card-${a.id}"`} data-alert-card="${a.id}" class="${prominent ? 'p-3 sm:p-3.5 rounded-2xl' : 'p-2.5 sm:p-3 rounded-xl'} border flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 transition-all duration-300 ${cardBorderClass}">
        <div class="flex items-start gap-2.5 min-w-0 flex-1">
          ${iconBadge}
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2 flex-wrap">
              ${typeBadge}
              <span class="font-mono font-extrabold text-xs sm:text-sm text-gray-900 dark:text-white">${escapeHtml(a.ticker)}</span>
              ${a.event_date ? `<span class="text-[10px] font-mono text-gray-500 dark:text-gray-400">${escapeHtml(a.event_date)}</span>` : ''}
            </div>
            <h4 class="text-xs sm:text-sm font-bold text-gray-900 dark:text-white mt-0.5 leading-snug">${escapeHtml(a.title)}</h4>
            <p class="text-[11px] text-gray-700 dark:text-gray-200 font-mono mt-0.5 leading-relaxed break-words">${escapeHtml(a.message)}</p>
            ${noteHtml}
          </div>
        </div>
        <div class="flex items-center flex-wrap gap-1.5 shrink-0 self-end sm:self-center">
          ${linkButtonsHtml}
          <button type="button" data-ack-alert="${a.id}" class="px-2.5 py-1 rounded-lg border border-gray-300 dark:border-white/10 bg-white dark:bg-white/10 hover:bg-emerald-50 hover:border-emerald-500/50 dark:hover:bg-emerald-900/30 text-xs font-mono font-medium text-gray-700 dark:text-gray-200 hover:text-emerald-700 dark:hover:text-emerald-300 transition-all flex items-center gap-1 active:scale-95 shadow-2xs cursor-pointer" title="Acquisisci e chiudi questa notifica">
            <span class="text-emerald-600 dark:text-emerald-400 font-bold">✓</span>
            <span>Acquisisci</span>
          </button>
        </div>
      </div>
    `;
  }

  /**
   * Renders the prominent top banner on Dashboard Desktop & Mobile when Watchlist BUY/SELL price alerts trigger.
   */
  function renderWatchlistAlertBanner() {
    const bannerEl = document.getElementById('watchlist-alert-banner');
    if (!bannerEl) return;

    const watchlistAlerts = (cachedAlerts || []).filter(
      a => a && (a.type === 'WATCHLIST_BUY' || a.type === 'WATCHLIST_SELL')
    );

    if (watchlistAlerts.length === 0) {
      bannerEl.innerHTML = '';
      bannerEl.classList.add('hidden');
      return;
    }

    bannerEl.classList.remove('hidden');
    bannerEl.innerHTML = watchlistAlerts
      .map(a => formatDashboardAlertCard(a, { prominent: true }))
      .join('');
  }

  /**
   * Loads earnings & dividend alerts for today and caches them.
   */
  async function loadDashboardAlerts(force = false) {
    if (isAlertsLoading && !force) return cachedAlerts || [];
    isAlertsLoading = true;
    try {
      const res = await fetch('/api/alerts');
      if (res.ok) {
        const data = await res.json();
        if (data.success && Array.isArray(data.alerts)) {
          cachedAlerts = data.alerts;
        } else {
          cachedAlerts = [];
        }
      } else {
        cachedAlerts = [];
      }
    } catch (err) {
      console.warn('[Dashboard Warning] Error fetching alerts:', err);
      cachedAlerts = [];
    } finally {
      isAlertsLoading = false;
    }

    syncAlertsWidgetWithGrid();
    renderWatchlistAlertBanner();
    return cachedAlerts;
  }

  /**
   * Collapses the alerts widget and removes it from the grid layout so it occupies zero space.
   */
  function collapseAlertsWidget() {
    renderWatchlistAlertBanner();
    if (!grid || isPerformancePage()) return;
    if (isCustomizing) {
      const bodyEl = document.getElementById('widget-body-alerts');
      if (bodyEl && WIDGET_RENDERERS.alerts) {
        bodyEl.innerHTML = WIDGET_RENDERERS.alerts();
      }
      return;
    }
    const alertItem = grid.getGridItems().find(el => el.gridstackNode?.id === 'alerts');
    if (alertItem) {
      alertItem.style.transition = 'all 0.3s cubic-bezier(0.16, 1, 0.3, 1)';
      alertItem.style.opacity = '0';
      alertItem.style.transform = 'scale(0.96)';
      setTimeout(() => {
        grid.removeWidget(alertItem, true);
        grid.compact();
      }, 300);
    }
  }

  /**
   * Synchronizes the alerts widget with GridStack:
   * - If empty and not customizing: collapses and takes zero space
   * - If populated or customizing: adds/updates widget in grid
   */
  function syncAlertsWidgetWithGrid() {
    renderWatchlistAlertBanner();
    if (!grid || isPerformancePage()) return;
    if (hiddenWidgets.has('alerts')) return;

    const alertItem = grid.getGridItems().find(el => el.gridstackNode?.id === 'alerts');
    const hasAlerts = cachedAlerts && cachedAlerts.length > 0;

    if (!hasAlerts && !isCustomizing) {
      if (alertItem) {
        grid.removeWidget(alertItem, true);
        grid.compact();
      }
    } else if (hasAlerts || isCustomizing) {
      if (alertItem) {
        const bodyEl = document.getElementById('widget-body-alerts');
        if (bodyEl && WIDGET_RENDERERS.alerts) {
          bodyEl.innerHTML = WIDGET_RENDERERS.alerts();
        }
      } else {
        const isMobile = isMobileDashboard();
        const defaultList = getActiveDefaultLayout();
        const def = defaultList.find(d => d.id === 'alerts') || { w: isMobile ? 2 : 12, h: 2, minW: isMobile ? 1 : 3, minH: 1, x: 0, y: 0 };
        const saved = (currentSavedLayout || []).find(d => d.id === 'alerts') || def;

        const widgetContent = WIDGET_RENDERERS.alerts ? WIDGET_RENDERERS.alerts() : '';
        const widgetNode = {
          id: 'alerts',
          x: saved.x !== undefined ? saved.x : 0,
          y: saved.y !== undefined ? saved.y : 0,
          w: saved.w || (isMobile ? 2 : 12),
          h: saved.h || 2,
          minW: isMobile ? 1 : 3,
          maxW: isMobile ? 2 : undefined,
          minH: 1,
          content: `
            <div class="signature-card h-full p-3 sm:p-4 flex flex-col justify-between relative group overflow-hidden" data-widget-card-id="alerts">
              <div class="widget-controls ${isCustomizing ? '' : 'hidden'} absolute top-1.5 right-1.5 flex items-center space-x-0.5 z-20 bg-white/95 dark:bg-black/90 rounded-lg p-0.5 backdrop-blur shadow-md border border-gray-200/70 dark:border-white/10">
                <button type="button" class="p-1 text-gray-500 hover:text-emerald-600 dark:hover:text-emerald-400 active:scale-90 transition" data-move-widget-up="alerts" title="Sposta in alto">
                  <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M5 15l7-7 7 7" /></svg>
                </button>
                <button type="button" class="p-1 text-gray-500 hover:text-emerald-600 dark:hover:text-emerald-400 active:scale-90 transition" data-move-widget-down="alerts" title="Sposta in basso">
                  <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M19 9l-7 7-7-7" /></svg>
                </button>
                <button type="button" class="widget-hide-btn p-1 text-gray-400 hover:text-red-500 rounded transition" data-hide-widget="alerts" title="Nascondi questo widget">
                  <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l18 18" /></svg>
                </button>
                <div class="widget-drag-handle p-1 text-gray-400 hover:text-gray-900 dark:hover:text-white cursor-move" title="Trascina per spostare">
                  <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 8h16M4 16h16" /></svg>
                </div>
              </div>
              <div id="widget-body-alerts" class="h-full">${widgetContent}</div>
            </div>
          `
        };
        grid.addWidget(widgetNode);
        grid.compact();
      }
    }
  }

  // Fetches live portfolio metrics and renders dashboard
  async function refreshDashboard(reinitGrid = false) {
    try {
      const res = await fetch('/api/portfolios');
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          rawPortfolioData = data;

          // Determine selected portfolio from URL or localStorage
          const urlParam = new URLSearchParams(window.location.search).get('portfolioId');
          const stored = localStorage.getItem('foliotrack_selected_portfolio');
          selectedPortfolioId = urlParam || stored || 'all';

          syncPortfolioDropdowns();

          await Promise.all([
            loadDashboardAlerts(),
            loadHiddenWidgets(),
            fetchPerformanceMetrics(selectedPortfolioId)
          ]);

          if (!grid || reinitGrid) {
            const savedLayout = await loadSavedLayout();
            await initGrid(savedLayout);
          } else {
            const activeView = getViewData(rawPortfolioData, selectedPortfolioId);
            updateWidgetContents(activeView);
          }
        }
      }
    } catch (err) {
      console.error('[Dashboard Error] Failed to refresh portfolio:', err);
    }
  }

  let marketSyncToastTimeout = null;

  function showMarketSyncToast(info = {}) {
    const toast = document.getElementById('market-sync-toast');
    const msgEl = document.getElementById('market-sync-toast-msg');
    if (!toast) return;

    if (msgEl) {
      if (info.updated !== undefined && info.total !== undefined) {
        msgEl.textContent = `Mercato riletto: ${info.updated}/${info.total} titoli aggiornati`;
      } else if (info.ticker) {
        msgEl.textContent = `Prezzo aggiornato per ${info.ticker}: widget allineati`;
      } else {
        msgEl.textContent = `Dati di mercato riletti: widget aggiornati`;
      }
    }

    toast.classList.remove('hidden');
    toast.classList.add('flex');

    if (marketSyncToastTimeout) clearTimeout(marketSyncToastTimeout);
    marketSyncToastTimeout = setTimeout(() => {
      toast.classList.add('hidden');
      toast.classList.remove('flex');
    }, 4000);
  }

  /**
   * Initializes real-time listener for market data update events via SSE stream
   * and cross-tab BroadcastChannel, immediately triggering widget refreshes.
   */
  function initMarketEventsListener() {
    let es = null;
    let bc = null;

    // 1. Server-Sent Events (SSE) stream
    if (typeof EventSource !== 'undefined') {
      try {
        es = new EventSource('/api/market/stream');
        es.onmessage = (e) => {
          try {
            const data = JSON.parse(e.data);
            if (data.type === 'MARKET_UPDATED') {
              console.log('[Dashboard SSE] Notifica rilettura mercato ricevuta:', data);
              refreshDashboard(false);
              showMarketSyncToast(data);
            }
          } catch (err) {
            // Ignore parse errors on ping
          }
        };
        es.onerror = () => {
          // EventSource handles reconnection automatically; close if explicitly closed
          if (es && es.readyState === EventSource.CLOSED) {
            es = null;
          }
        };
      } catch (err) {
        console.warn('[Dashboard SSE] Non disponibile:', err);
      }
    }

    // 2. Cross-tab BroadcastChannel
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        bc = new BroadcastChannel('foliotrack_market');
        bc.onmessage = (msg) => {
          if (msg.data?.type === 'MARKET_UPDATED') {
            refreshDashboard(false);
            showMarketSyncToast(msg.data);
          }
        };
      } catch {}
    }

    // 3. Clean teardown on page unload/hide
    window.addEventListener('pagehide', () => {
      try { es?.close(); } catch {}
      try { bc?.close(); } catch {}
    }, { once: true });

    // 4. Window DOM event for intra-page interactions (e.g. from transaction modal or settings)
    window.addEventListener('marketUpdated', (e) => {
      refreshDashboard(false);
      showMarketSyncToast(e.detail || {});
    });
  }

  /**
   * Manually triggers a batch market price refresh from the dashboard toolbar
   */
  async function handleManualMarketRefresh(btnEl) {
    const icon = document.getElementById('refreshMarketIcon') || document.getElementById('mobileRefreshMarketIcon') || btnEl?.querySelector('svg');
    if (btnEl?.disabled) return;

    if (btnEl) btnEl.disabled = true;
    if (icon) icon.classList.add('animate-spin');

    try {
      const res = await fetch('/api/market/update-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ delayMs: 100 })
      });
      const data = await res.json();
      if (data.success) {
        await refreshDashboard(false);
        await loadDashboardAlerts(true);
        showMarketSyncToast(data);
      }
    } catch (err) {
      console.error('[Dashboard Manual Refresh Error]:', err);
    } finally {
      if (btnEl) btnEl.disabled = false;
      if (icon) icon.classList.remove('animate-spin');
    }
  }

  // Initialize page components
  document.addEventListener('DOMContentLoaded', async () => {
    await refreshDashboard();
    initMarketEventsListener();

    // Bind customize and visibility buttons
    document.getElementById('customizeDashboardBtn')?.addEventListener('click', () => toggleCustomization(true));
    document.getElementById('mobileCustomizeBtn')?.addEventListener('click', () => toggleCustomization(true));
    document.getElementById('drawerStartCustomizeBtn')?.addEventListener('click', () => {
      closeDrawer();
      toggleCustomization(true);
    });
    document.getElementById('widgetVisibilityBtn')?.addEventListener('click', openDrawer);
    document.getElementById('mobileVisibilityBtn')?.addEventListener('click', openDrawer);
    document.getElementById('bannerVisibilityBtn')?.addEventListener('click', openDrawer);
    document.getElementById('cancelCustomizeBtn')?.addEventListener('click', () => toggleCustomization(false));
    document.getElementById('saveLayoutBtn')?.addEventListener('click', saveLayout);
    document.getElementById('closeDrawerBtn')?.addEventListener('click', closeDrawer);
    document.getElementById('closeDrawerFooterBtn')?.addEventListener('click', closeDrawer);
    document.getElementById('cancelDrawerBtn')?.addEventListener('click', closeDrawer);
    document.getElementById('drawer-backdrop')?.addEventListener('click', closeDrawer);
    document.getElementById('drawerShowAllBtn')?.addEventListener('click', showAllWidgets);
    document.getElementById('drawerResetDefaultBtn')?.addEventListener('click', resetDefaultWidgets);

    // Global click listener for touch-friendly move widget buttons (▲ and ▼) and alerts
    document.addEventListener('click', async (e) => {
      // Alert single acknowledge
      const ackBtn = e.target.closest('[data-ack-alert]');
      if (ackBtn) {
        e.preventDefault();
        const alertId = ackBtn.getAttribute('data-ack-alert');
        if (!alertId) return;

        ackBtn.disabled = true;
        const originalHtml = ackBtn.innerHTML;
        ackBtn.innerHTML = `<span class="animate-spin inline-block text-xs">↻</span>`;

        const cards = document.querySelectorAll(`[data-alert-card="${alertId}"]`);
        cards.forEach(card => {
          card.style.transition = 'all 0.3s cubic-bezier(0.16, 1, 0.3, 1)';
          card.style.opacity = '0';
          card.style.transform = 'scale(0.96)';
        });

        try {
          const res = await fetch(`/api/alerts/${alertId}/acknowledge`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
          });
          if (res.ok) {
            if (Array.isArray(cachedAlerts)) {
              cachedAlerts = cachedAlerts.filter(a => String(a.id) !== String(alertId));
            }
            cards.forEach(card => card.remove());

            if (!cachedAlerts || cachedAlerts.length === 0) {
              collapseAlertsWidget();
            } else {
              renderWatchlistAlertBanner();
              const bodyEl = document.getElementById('widget-body-alerts');
              if (bodyEl && WIDGET_RENDERERS.alerts) {
                bodyEl.innerHTML = WIDGET_RENDERERS.alerts();
              }
            }
            showDashboardToast('Notifica acquisita');
          } else {
            cards.forEach(card => {
              card.style.opacity = '1';
              card.style.transform = 'none';
            });
            ackBtn.disabled = false;
            ackBtn.innerHTML = originalHtml;
            showDashboardToast('Errore durante l\'acquisizione', true);
          }
        } catch (err) {
          cards.forEach(card => {
            card.style.opacity = '1';
            card.style.transform = 'none';
          });
          ackBtn.disabled = false;
          ackBtn.innerHTML = originalHtml;
          showDashboardToast('Errore di connessione', true);
        }
        return;
      }

      // Alert acknowledge all
      const ackAllBtn = e.target.closest('[data-ack-all-alerts]');
      if (ackAllBtn) {
        e.preventDefault();
        ackAllBtn.disabled = true;
        const allCards = document.querySelectorAll('[data-alert-card]');
        allCards.forEach(card => {
          card.style.transition = 'all 0.3s cubic-bezier(0.16, 1, 0.3, 1)';
          card.style.opacity = '0';
          card.style.transform = 'scale(0.96)';
        });

        try {
          const res = await fetch('/api/alerts/acknowledge-all', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
          });
          if (res.ok) {
            cachedAlerts = [];
            collapseAlertsWidget();
            showDashboardToast('Tutte le notifiche sono state acquisite');
          } else {
            allCards.forEach(card => {
              card.style.opacity = '1';
              card.style.transform = 'none';
            });
            ackAllBtn.disabled = false;
            showDashboardToast('Errore durante l\'acquisizione', true);
          }
        } catch (err) {
          allCards.forEach(card => {
            card.style.opacity = '1';
            card.style.transform = 'none';
          });
          ackAllBtn.disabled = false;
          showDashboardToast('Errore di connessione', true);
        }
        return;
      }

      const upBtn = e.target.closest('[data-move-widget-up]');
      if (upBtn) {
        e.preventDefault();
        e.stopPropagation();
        const id = upBtn.getAttribute('data-move-widget-up');
        if (id) await moveWidgetUp(id);
        return;
      }
      const downBtn = e.target.closest('[data-move-widget-down]');
      if (downBtn) {
        e.preventDefault();
        e.stopPropagation();
        const id = downBtn.getAttribute('data-move-widget-down');
        if (id) await moveWidgetDown(id);
        return;
      }
    });

    // Bind manual market refresh buttons
    document.getElementById('refreshMarketBtn')?.addEventListener('click', (e) => {
      handleManualMarketRefresh(e.currentTarget);
    });
    document.getElementById('mobileRefreshMarketBtn')?.addEventListener('click', (e) => {
      handleManualMarketRefresh(e.currentTarget);
    });
    document.getElementById('btn-recalculate-perf')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      const originalText = btn.innerHTML;
      btn.innerHTML = `<span class="animate-spin inline-block mr-1">↻</span> Calcolo...`;
      try {
        await fetchPerformanceMetrics(selectedPortfolioId);
        const activeView = getViewData(rawPortfolioData, selectedPortfolioId);
        updateWidgetContents(activeView);
        renderPerformanceChart(selectedPortfolioId, activeHistoryRange, activeHistoryMetric);
      } finally {
        btn.disabled = false;
        btn.innerHTML = originalText;
      }
    });

    // Bind search filter for widgets in drawer
    document.querySelectorAll('#widget-search-input').forEach(inp => {
      inp.addEventListener('input', (e) => {
        widgetSearchQuery = e.target.value;
        updateVisibilityDrawerUI();
      });
    });

    // Escape key closes drawer
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeDrawer();
      }
    });

    // Bind New Transaction button with current portfolio context
    const handleNewTx = () => {
      if (window.TransactionModal) {
        const pIdNum = selectedPortfolioId !== 'all' ? parseInt(selectedPortfolioId, 10) : undefined;
        window.TransactionModal.open({ portfolioId: pIdNum });
      }
    };
    document.getElementById('newTxBtn')?.addEventListener('click', handleNewTx);
    document.getElementById('mobileAddTxBtn')?.addEventListener('click', handleNewTx);

    // Listen to themeChanged event to re-render charts
    document.addEventListener('themeChanged', () => {
      const viewData = getViewData(rawPortfolioData, selectedPortfolioId);
      renderAllCharts(viewData);
    });

    // Listen to widgetTypographyChanged event to update charts with active typography
    document.addEventListener('widgetTypographyChanged', () => {
      const viewData = getViewData(rawPortfolioData, selectedPortfolioId);
      renderAllCharts(viewData);
    });

    // Listen to transaction updates
    document.addEventListener('transactionSaved', () => {
      refreshDashboard();
    });

    // Delegated click listeners
    document.addEventListener('click', (e) => {
      // 0. Tooltip interactive toggle fallback (when theme.js portal isn't bound)
      const tooltipBtn = e.target.closest('.ft-tooltip-btn');
      if (tooltipBtn) {
        if (window.FolioTrackTooltip) return;
        e.preventDefault();
        e.stopPropagation();
        const wrapper = tooltipBtn.closest('.ft-tooltip-wrapper');
        if (wrapper) {
          const wasActive = wrapper.classList.contains('active');
          document.querySelectorAll('.ft-tooltip-wrapper.active').forEach(w => w.classList.remove('active'));
          if (!wasActive) {
            wrapper.classList.add('active');
          }
        }
        return;
      }
      if (!window.FolioTrackTooltip && !e.target.closest('.ft-tooltip-popup')) {
        document.querySelectorAll('.ft-tooltip-wrapper.active').forEach(w => w.classList.remove('active'));
      }

      // 1. Metric toggle on Performance Chart (Valore € vs Rendimento % vs Volatilità %)
      const metricBtn = e.target.closest('[data-perf-metric]');
      if (metricBtn) {
        const m = metricBtn.getAttribute('data-perf-metric');
        if (m && m !== activeHistoryMetric) {
          activeHistoryMetric = m;
          localStorage.setItem('foliotrack_perf_metric', m);
          if (m === 'NAV' && activePerfBenchmark) {
            activePerfBenchmark = '';
            localStorage.setItem('foliotrack_perf_benchmark', '');
            const benchSelect = document.getElementById('perf-benchmark-select');
            if (benchSelect) benchSelect.value = '';
            const scopeCont = document.getElementById('perf-scope-container');
            const scopeSelect = document.getElementById('perf-scope-select');
            if (scopeCont && scopeSelect) {
              scopeCont.classList.add('opacity-40', 'pointer-events-none');
              scopeSelect.disabled = true;
            }
          }
          document.querySelectorAll('[data-perf-metric]').forEach(btn => {
            const isTarget = btn.getAttribute('data-perf-metric') === m;
            btn.className = `perf-metric-btn px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-md transition text-[10px] sm:text-[11px] ${isTarget ? 'bg-white dark:bg-[#1f1f22] text-gray-900 dark:text-white font-bold shadow-xs' : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'}`;
          });
          renderPerformanceChart(selectedPortfolioId, activeHistoryRange, activeHistoryMetric);
        }
      }

      // 2. Range toggle on Performance Chart (1M, 3M, 6M, 1Y, 3Y, 5Y, ALL)
      const rangeBtn = e.target.closest('[data-perf-range]');
      if (rangeBtn) {
        const r = rangeBtn.getAttribute('data-perf-range');
        if (r && (r !== activeHistoryRange || customHistoryRange)) {
          customHistoryRange = null;
          activeHistoryRange = r;
          localStorage.setItem('foliotrack_perf_range', r);
          document.querySelectorAll('[data-perf-range]').forEach(btn => {
            const isTarget = btn.getAttribute('data-perf-range') === r;
            btn.className = `perf-tf-btn px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-md text-[10px] font-mono font-medium transition shrink-0 ${isTarget ? 'bg-emerald-600 text-white font-bold shadow-xs' : 'text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white bg-gray-100 dark:bg-white/5'}`;
          });
          renderPerformanceChart(selectedPortfolioId, activeHistoryRange, activeHistoryMetric);
        }
      }

      const resetCustomBtn = e.target.closest('[data-action="reset-perf-range"]');
      if (resetCustomBtn && customHistoryRange) {
        customHistoryRange = null;
        renderPerformanceChart(selectedPortfolioId, activeHistoryRange, activeHistoryMetric);
      }

      // 2b. Weekly count toggle on Weekly Gains Bar Chart (4S, 8S, 12S, 26S, 52S)
      const weeklyBtn = e.target.closest('[data-weekly-weeks]');
      if (weeklyBtn) {
        const w = parseInt(weeklyBtn.getAttribute('data-weekly-weeks'), 10);
        if (w > 0 && w !== activeWeeklyGainsWeeks) {
          activeWeeklyGainsWeeks = w;
          localStorage.setItem('foliotrack_weekly_gains_weeks', String(w));
          document.querySelectorAll('[data-weekly-weeks]').forEach(btn => {
            const isTarget = parseInt(btn.getAttribute('data-weekly-weeks'), 10) === w;
            btn.className = `weekly-weeks-btn px-2 py-0.5 rounded-md text-[10px] font-mono font-medium transition shrink-0 cursor-pointer ${isTarget ? 'bg-emerald-600 text-white font-bold shadow-xs' : 'text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white bg-gray-100 dark:bg-white/5'}`;
          });
          renderWeeklyGainsChart(selectedPortfolioId, activeWeeklyGainsWeeks);
        }
      }

      // 1b. TWRR period toggle on TWRR widget
      const twrrBtn = e.target.closest('[data-twrr-period]');
      if (twrrBtn) {
        const p = twrrBtn.getAttribute('data-twrr-period');
        if (p && p !== activeTwrrPeriod) {
          activeTwrrPeriod = p;
          localStorage.setItem('foliotrack_twrr_period', p);
          const activeView = getViewData(rawPortfolioData, selectedPortfolioId);
          const bodyEl = document.getElementById('widget-body-twrr');
          if (bodyEl && WIDGET_RENDERERS.twrr) {
            bodyEl.innerHTML = WIDGET_RENDERERS.twrr(activeView);
          }
        }
      }

      // 2b. Recalculate Performance on Demand
      const recalcBtn = e.target.closest('#btn-recalculate-perf') || e.target.closest('[data-action="recalculate-perf"]');
      if (recalcBtn) {
        handleRecalculatePerformance(recalcBtn);
      }

      // 3. Hide widget button on widget card
      const hideBtn = e.target.closest('[data-hide-widget]');
      if (hideBtn) {
        const wId = hideBtn.getAttribute('data-hide-widget');
        if (wId) {
          setWidgetVisibility(wId, false);
        }
      }

      // 4. Sparkline period toggle on Titoli widget
      const sparkBtn = e.target.closest('[data-sparkline-period]');
      if (sparkBtn) {
        const p = sparkBtn.getAttribute('data-sparkline-period');
        if (p && p !== activeSparklinePeriod) {
          activeSparklinePeriod = p;
          const activeView = getViewData(rawPortfolioData, selectedPortfolioId);
          const bodyEl = document.getElementById('widget-body-composition');
          if (bodyEl && WIDGET_RENDERERS.composition) {
            bodyEl.innerHTML = WIDGET_RENDERERS.composition(activeView);
          }
        }
      }

      // 5. Sort toggle on Titoli widget
      const sortBtn = e.target.closest('[data-comp-sort]');
      if (sortBtn) {
        const s = sortBtn.getAttribute('data-comp-sort');
        if (s && s !== activeCompositionSort) {
          activeCompositionSort = s;
          localStorage.setItem('foliotrack_comp_sort', s);
          const activeView = getViewData(rawPortfolioData, selectedPortfolioId);
          const bodyEl = document.getElementById('widget-body-composition');
          if (bodyEl && WIDGET_RENDERERS.composition) {
            bodyEl.innerHTML = WIDGET_RENDERERS.composition(activeView);
          }
        }
      }

      // 5b. Sort toggle on Titoli Compatti widget
      const compactSortBtn = e.target.closest('[data-compact-sort]');
      if (compactSortBtn) {
        const s = compactSortBtn.getAttribute('data-compact-sort');
        if (s && s !== activeCompactSort) {
          activeCompactSort = s;
          localStorage.setItem('foliotrack_compact_sort', s);
          const activeView = getViewData(rawPortfolioData, selectedPortfolioId);
          const bodyEl = document.getElementById('widget-body-holdingsCompact');
          if (bodyEl && WIDGET_RENDERERS.holdingsCompact) {
            bodyEl.innerHTML = WIDGET_RENDERERS.holdingsCompact(activeView);
          }
        }
      }

      // 6. Open Asset Detail Drawer
      const assetCard = e.target.closest('[data-open-asset]');
      if (assetCard && !isCustomizing) {
        if (e.target.closest('[data-sparkline-period]') || e.target.closest('[data-comp-sort]')) return;
        const ticker = assetCard.getAttribute('data-open-asset');
        if (ticker) {
          openAssetDetail(ticker);
        }
      }

      // 6b. Category Quotes Filter (Pills)
      const catFilterBtn = e.target.closest('[data-catquotes-filter]');
      if (catFilterBtn) {
        const catFilter = catFilterBtn.getAttribute('data-catquotes-filter');
        setCategoryQuotesFilter(catFilter);
        return;
      }

      // 6d. Category Gains Filter (Pills)
      const catGainsFilterBtn = e.target.closest('[data-catgains-filter]');
      if (catGainsFilterBtn) {
        const catFilter = catGainsFilterBtn.getAttribute('data-catgains-filter');
        setCategoryGainsFilter(catFilter);
        return;
      }

      // 6e. Category Gains Status (ALL / OPEN / CLOSED)
      const catGainsStatusBtn = e.target.closest('[data-catgains-status]');
      if (catGainsStatusBtn) {
        const catStatus = catGainsStatusBtn.getAttribute('data-catgains-status');
        setCategoryGainsStatus(catStatus);
        return;
      }

      // 6c. Performance Matrix Filter (Pills)
      const perfFilterBtn = e.target.closest('[data-perfmatrix-filter]');
      if (perfFilterBtn) {
        const perfFilter = perfFilterBtn.getAttribute('data-perfmatrix-filter');
        setPerfMatrixFilter(perfFilter);
        return;
      }

      // 7. Category Accordion Toggle (Photos 1 & 2)
      const catHeader = e.target.closest('[data-toggle-category]');
      if (catHeader) {
        const catId = catHeader.getAttribute('data-toggle-category');
        toggleCategoryAccordion(catId);
        return;
      }

      // 7b. Category Gains Accordion Toggle
      const catGainsHeader = e.target.closest('[data-toggle-category-gains]');
      if (catGainsHeader) {
        const catId = catGainsHeader.getAttribute('data-toggle-category-gains');
        toggleCategoryGainsAccordion(catId);
        return;
      }

      // 8. Movers Mode Toggle (% vs Valore - Photo 3)
      const moversModeBtn = e.target.closest('[data-movers-mode]');
      if (moversModeBtn) {
        const mode = moversModeBtn.getAttribute('data-movers-mode');
        setMoversMode(mode);
        return;
      }
    });

    // Delegated change listeners for performance benchmark and scope selectors
    document.addEventListener('change', (e) => {
      if (e.target && e.target.id === 'perf-benchmark-select') {
        activePerfBenchmark = e.target.value;
        localStorage.setItem('foliotrack_perf_benchmark', activePerfBenchmark);

        const scopeCont = document.getElementById('perf-scope-container');
        const scopeSelect = document.getElementById('perf-scope-select');
        if (scopeCont && scopeSelect) {
          if (activePerfBenchmark) {
            scopeCont.classList.remove('opacity-40', 'pointer-events-none');
            scopeSelect.disabled = false;
          } else {
            scopeCont.classList.add('opacity-40', 'pointer-events-none');
            scopeSelect.disabled = true;
          }
        }

        if (activePerfBenchmark && activeHistoryMetric !== 'RETURN' && activeHistoryMetric !== 'VOLATILITY') {
          activeHistoryMetric = 'RETURN';
          localStorage.setItem('foliotrack_perf_metric', 'RETURN');
          document.querySelectorAll('[data-perf-metric]').forEach(btn => {
            const isTarget = btn.getAttribute('data-perf-metric') === 'RETURN';
            btn.className = `perf-metric-btn px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-md transition text-[10px] sm:text-[11px] ${isTarget ? 'bg-white dark:bg-[#1f1f22] text-gray-900 dark:text-white font-bold shadow-xs' : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'}`;
          });
        }

        renderPerformanceChart(selectedPortfolioId, activeHistoryRange, activeHistoryMetric);
      }

      if (e.target && e.target.id === 'perf-scope-select') {
        activePerfScope = e.target.value;
        localStorage.setItem('foliotrack_perf_scope', activePerfScope);
        renderPerformanceChart(selectedPortfolioId, activeHistoryRange, activeHistoryMetric);
      }
    });

    // Change events for filters & widget visibility
    document.addEventListener('change', (e) => {
      const catSelect = e.target.closest('[data-catquotes-select]');
      if (catSelect) {
        setCategoryQuotesFilter(catSelect.value);
        return;
      }

      const catGainsSelect = e.target.closest('[data-catgains-select]');
      if (catGainsSelect) {
        setCategoryGainsFilter(catGainsSelect.value);
        return;
      }

      const perfSelect = e.target.closest('[data-perfmatrix-select]');
      if (perfSelect) {
        setPerfMatrixFilter(perfSelect.value);
        return;
      }

      const chk = e.target.closest('[data-widget-checkbox]');
      if (chk) {
        const wId = chk.getAttribute('data-widget-checkbox');
        if (wId) {
          setWidgetVisibility(wId, chk.checked);
        }
      }
    });
  });

  function toggleCategoryAccordion(catId) {
    if (collapsedCategorySet.has(catId)) {
      collapsedCategorySet.delete(catId);
    } else {
      collapsedCategorySet.add(catId);
    }
    localStorage.setItem('foliotrack_collapsed_categories', JSON.stringify([...collapsedCategorySet]));

    const bodyEl = document.getElementById(`cat-body-${catId}`);
    const chevronEl = document.getElementById(`cat-chevron-${catId}`);
    if (bodyEl) {
      if (collapsedCategorySet.has(catId)) {
        bodyEl.classList.add('hidden');
        if (chevronEl) chevronEl.classList.add('-rotate-90');
      } else {
        bodyEl.classList.remove('hidden');
        if (chevronEl) chevronEl.classList.remove('-rotate-90');
      }
    }
  }

  function setMoversMode(mode) {
    if (mode === activeMoversMode) return;
    activeMoversMode = mode;
    localStorage.setItem('foliotrack_movers_mode', mode);
    if (rawPortfolioData) {
      const activeView = getViewData(rawPortfolioData, selectedPortfolioId);
      const moversEl = document.getElementById('widget-body-moversDay');
      if (moversEl && WIDGET_RENDERERS.moversDay) {
        moversEl.innerHTML = WIDGET_RENDERERS.moversDay(activeView);
      }
    }
  }

  function setCategoryQuotesFilter(filterId) {
    if (filterId === activeCategoryQuotesFilter) return;
    activeCategoryQuotesFilter = filterId;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('foliotrack_catquotes_filter', filterId);
      }
    } catch {}
    if (rawPortfolioData) {
      const activeView = getViewData(rawPortfolioData, selectedPortfolioId);
      const catEl = document.getElementById('widget-body-categoryQuotes');
      if (catEl && WIDGET_RENDERERS.categoryQuotes) {
        catEl.innerHTML = WIDGET_RENDERERS.categoryQuotes(activeView);
      }
      const brkEl = document.getElementById('widget-body-breakdown');
      if (brkEl && isMobileDashboard() && WIDGET_RENDERERS.categoryQuotes) {
        brkEl.innerHTML = WIDGET_RENDERERS.categoryQuotes(activeView);
      }
    }
  }

  function toggleCategoryGainsAccordion(catId) {
    if (collapsedCategoryGainsSet.has(catId)) {
      collapsedCategoryGainsSet.delete(catId);
    } else {
      collapsedCategoryGainsSet.add(catId);
    }
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('foliotrack_collapsed_catgains', JSON.stringify([...collapsedCategoryGainsSet]));
      }
    } catch {}

    const bodyEl = document.getElementById(`catgains-body-${catId}`);
    const chevronEl = document.getElementById(`catgains-chevron-${catId}`);
    if (bodyEl) {
      if (collapsedCategoryGainsSet.has(catId)) {
        bodyEl.classList.add('hidden');
        if (chevronEl) chevronEl.classList.add('-rotate-90');
      } else {
        bodyEl.classList.remove('hidden');
        if (chevronEl) chevronEl.classList.remove('-rotate-90');
      }
    }
  }

  function setCategoryGainsFilter(filterId) {
    if (filterId === activeCategoryGainsFilter) return;
    activeCategoryGainsFilter = filterId;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('foliotrack_catgains_filter', filterId);
      }
    } catch {}
    if (rawPortfolioData) {
      const activeView = getViewData(rawPortfolioData, selectedPortfolioId);
      const catEl = document.getElementById('widget-body-categoryGains');
      if (catEl && WIDGET_RENDERERS.categoryGains) {
        catEl.innerHTML = WIDGET_RENDERERS.categoryGains(activeView);
      }
    }
  }

  function setCategoryGainsStatus(statusId) {
    if (statusId === activeCategoryGainsStatus) return;
    activeCategoryGainsStatus = statusId;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('foliotrack_catgains_status', statusId);
      }
    } catch {}
    if (rawPortfolioData) {
      const activeView = getViewData(rawPortfolioData, selectedPortfolioId);
      const catEl = document.getElementById('widget-body-categoryGains');
      if (catEl && WIDGET_RENDERERS.categoryGains) {
        catEl.innerHTML = WIDGET_RENDERERS.categoryGains(activeView);
      }
    }
  }

  function setPerfMatrixFilter(filterId) {
    if (filterId === activePerfMatrixFilter) return;
    activePerfMatrixFilter = filterId;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('foliotrack_perfmatrix_filter', filterId);
      }
    } catch {}
    if (rawPortfolioData) {
      const activeView = getViewData(rawPortfolioData, selectedPortfolioId);
      const perfEl = document.getElementById('widget-body-performanceMatrix');
      if (perfEl && WIDGET_RENDERERS.performanceMatrix) {
        perfEl.innerHTML = WIDGET_RENDERERS.performanceMatrix(activeView);
      }
    }
  }

  function openAssetDetail(ticker) {
    if (!ticker) return;
    const activeView = getViewData(rawPortfolioData, selectedPortfolioId);
    const holdings = activeView?.activeHoldings || [];
    const holding = holdings.find(h => (h.ticker || '').toUpperCase() === ticker.toUpperCase());
    if (holding && window.AssetDrawer) {
      window.AssetDrawer.open(holding, selectedPortfolioId);
    } else if (window.AssetDrawer) {
      window.AssetDrawer.open({ ticker: ticker }, selectedPortfolioId);
    }
  }

  window.FolioTrackDashboard = {
    refresh: refreshDashboard,
    loadAlerts: loadDashboardAlerts,
    refreshMarket: handleManualMarketRefresh,
    refreshNews: () => loadPortfolioNews(true),
    loadNews: () => loadPortfolioNews(false),
    isAssetMarketClosed,
    getAssetMarketStatusInfo,
    toggleCustomization,
    openDrawer,
    closeDrawer,
    saveLayout,
    saveCurrentLayout,
    getCurrentGridLayout,
    loadSavedLayout,
    setWidgetVisibility,
    showAllWidgets,
    resetDefaultWidgets,
    openAssetDetail,
    toggleCategoryAccordion,
    toggleCategoryGainsAccordion,
    setCategoryQuotesFilter,
    setCategoryGainsFilter,
    setCategoryGainsStatus,
    getAssetCategoryInfo,
    groupHoldingsByCategory,
    groupGainsByCategory,
    setPerfMatrixFilter,
    setMoversMode,
    setCompactSort: (s) => {
      activeCompactSort = s;
      try { localStorage.setItem('foliotrack_compact_sort', s); } catch {}
      const activeView = getViewData(rawPortfolioData, selectedPortfolioId);
      const bodyEl = document.getElementById('widget-body-holdingsCompact');
      if (bodyEl && WIDGET_RENDERERS.holdingsCompact) {
        bodyEl.innerHTML = WIDGET_RENDERERS.holdingsCompact(activeView);
      }
    },
    WIDGET_DEFINITIONS,
    WIDGET_RENDERERS,
    MOBILE_DEFAULT_LAYOUT,
    isMobileDashboard,
    isPerformancePage,
    getActiveWidgetDefinitions,
    getActiveDefaultLayout,
    PERFORMANCE_WIDGET_IDS,
    PERFORMANCE_DESKTOP_LAYOUT,
    PERFORMANCE_MOBILE_LAYOUT,
    DASHBOARD_DESKTOP_LAYOUT,
    DASHBOARD_MOBILE_LAYOUT,
    moveWidgetUp,
    moveWidgetDown,
    repackMobileCoordinates,
    computeWeeklyGainsSeries,
    renderWeeklyGainsChart
  };
  window.refreshDashboard = refreshDashboard;
})();
