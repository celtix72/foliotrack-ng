/**
 * FolioTrack Asset Detail Drawer
 * Comprehensive slide-over panel displaying native currency figures (USD/EUR),
 * position details, performance & FX impact, daily range, interactive Chart.js price chart,
 * fundamentals, and dividend history.
 */

(function () {
  let drawerContainer = null;
  let chartInstance = null;
  let currentAssetData = null;
  let currentPortfolioId = null;
  let drawerAbortController = null;
  let currentAssetTxPromise = null;

  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtNumber(v, decimals = 0) {
    const num = Number(v) || 0;
    return num.toLocaleString('it-IT', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    });
  }

  function fmtCurrency(v, currency = 'EUR', decimals = 0) {
    const num = Math.round(Number(v) || 0);
    const curr = (currency || 'EUR').toUpperCase();
    const formatted = num.toLocaleString('it-IT', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 0
    });
    if (curr === 'USD') return `${formatted} USD`;
    if (curr === 'EUR') return `€ ${formatted}`;
    return `${formatted} ${curr}`;
  }

  function fmtCurrencySigned(v, currency = 'EUR', decimals = 0) {
    const num = Math.round(Number(v) || 0);
    const sign = num > 0 ? '+' : (num < 0 ? '-' : '');
    const abs = Math.abs(num);
    const curr = (currency || 'EUR').toUpperCase();
    const formatted = abs.toLocaleString('it-IT', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 0
    });
    if (curr === 'USD') return `${sign}${formatted} USD`;
    if (curr === 'EUR') return `${sign}€ ${formatted}`;
    return `${sign}${formatted} ${curr}`;
  }

  function fmtPrice(v, currency = 'EUR', decimals = null) {
    const num = Number(v) || 0;
    const curr = (currency || 'EUR').toUpperCase();
    const abs = Math.abs(num);
    const hasSubCents = (num !== 0) && (Math.abs(num * 100 - Math.round(num * 100)) > 0.001);

    let dec;
    if (decimals !== null && decimals !== undefined) {
      dec = decimals;
    } else if (abs >= 10) {
      dec = 1;
    } else {
      dec = hasSubCents ? 4 : 2;
    }

    const formatted = num.toLocaleString('it-IT', {
      minimumFractionDigits: dec,
      maximumFractionDigits: dec
    });
    if (curr === 'USD') return `${formatted} USD`;
    if (curr === 'EUR') return `€ ${formatted}`;
    return `${formatted} ${curr}`;
  }

  function fmtPercent(v, decimals = 1) {
    const num = Number(v) || 0;
    const sign = num > 0 ? '+' : (num < 0 ? '-' : '');
    return `${sign}${Math.abs(num).toFixed(decimals).replace('.', ',')}%`;
  }

  function createDrawerHtml() {
    const existing = document.getElementById('asset-drawer-backdrop');
    if (existing) existing.remove();

    const div = document.createElement('div');
    div.id = 'asset-drawer-backdrop';
    div.className = 'fixed inset-0 z-50 overflow-hidden bg-black/60 backdrop-blur-xs hidden transition-opacity duration-300';

    div.innerHTML = `
      <div class="fixed inset-y-0 right-0 w-full sm:w-auto max-w-full flex pl-0 sm:pl-6 md:pl-10">
        <div id="asset-drawer-panel" class="w-full sm:w-screen max-w-full sm:max-w-xl md:max-w-2xl h-full h-[100dvh] bg-white dark:bg-[#161618] shadow-2xl border-l-0 sm:border-l border-gray-200 dark:border-white/10 flex flex-col transform translate-x-full transition-transform duration-300 ease-in-out">
          
          <!-- Drawer Header -->
          <div class="sticky top-0 z-30 px-3.5 py-3 sm:px-5 sm:py-3.5 border-b border-gray-100 dark:border-white/5 bg-white/95 dark:bg-[#161618]/95 backdrop-blur-md flex items-center justify-between gap-2.5">
            <div class="flex items-center gap-2.5 min-w-0 flex-1">
              <button type="button" id="drawerBackBtn" class="sm:hidden -ml-1 p-2 text-gray-600 hover:text-gray-900 dark:text-gray-300 dark:hover:text-white rounded-lg hover:bg-gray-100 dark:hover:bg-white/5 active:scale-95 transition shrink-0" aria-label="Chiudi e torna indietro">
                <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M15 19l-7-7 7-7" />
                </svg>
              </button>
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1.5 flex-wrap">
                  <h3 id="drawerAssetTicker" class="text-lg sm:text-xl font-bold font-mono text-gray-900 dark:text-white leading-tight tracking-tight">-</h3>
                  <span id="drawerAssetTypeBadge" class="px-1.5 py-0.5 rounded text-[10px] font-bold font-mono bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 uppercase">
                    EQUITY
                  </span>
                  <span id="drawerEquityCategoryBadge" class="hidden px-1.5 py-0.5 rounded text-[10px] font-bold font-mono border">
                  </span>
                  <span id="drawerRiskBadge" class="hidden px-1.5 py-0.5 rounded text-[10px] font-bold font-mono">
                  </span>
                  <span id="drawerCurrencyBadge" class="px-1.5 py-0.5 rounded text-[10px] font-bold font-mono bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                    USD
                  </span>
                  <span id="drawerMarketStateBadge" class="hidden px-1.5 py-0.5 rounded text-[10px] font-bold font-mono">
                  </span>
                </div>
                <p id="drawerAssetName" class="text-xs text-gray-500 dark:text-gray-400 truncate mt-0.5 max-w-full">-</p>
              </div>
            </div>
            <button type="button" id="drawerCloseBtn" class="p-2 text-gray-400 hover:text-gray-700 dark:hover:text-white rounded-lg hover:bg-gray-100 dark:hover:bg-white/5 active:scale-95 transition shrink-0" title="Chiudi">
              <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          <!-- Drawer Body (Scrollable, High Information Density) -->
          <div class="flex-1 overflow-y-auto overscroll-contain p-2.5 sm:p-4 space-y-2.5 sm:space-y-3.5 text-xs font-mono">

            <!-- 1. Principali Indicatori (Hero Highlights Strip) -->
            <div class="p-2.5 sm:p-3.5 rounded-xl bg-gray-50/80 dark:bg-white/[0.02] border border-gray-200/80 dark:border-white/10 shadow-2xs">
              <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-2.5 tabular-nums">
                
                <!-- 1.1 Prezzo & Variazione 1D -->
                <div class="p-2 sm:p-2.5 rounded-lg bg-white dark:bg-white/[0.03] border border-gray-100 dark:border-white/5 flex flex-col justify-between">
                  <div class="flex items-center justify-between">
                    <span class="text-[10px] uppercase font-semibold text-gray-400 truncate">PREZZO</span>
                    <span id="drawerCurrentPriceEur" class="text-[10px] text-gray-400"></span>
                  </div>
                  <div class="mt-1">
                    <strong id="drawerCurrentPrice" class="text-sm sm:text-base font-bold text-gray-900 dark:text-white block leading-tight truncate">0,0 USD</strong>
                    <div id="drawerPreMarketWrap" class="hidden mt-1 flex items-center space-x-1">
                      <span class="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse shrink-0"></span>
                      <span id="drawerPreMarketText" class="text-[9px] font-bold font-mono text-amber-600 dark:text-amber-400 truncate">PRE: 0,0 USD (+0,0%)</span>
                    </div>
                  </div>
                  <div class="mt-1.5 pt-1 border-t border-gray-100 dark:border-white/5">
                    <div id="drawerDayChangeBadge" class="text-[10px] font-bold px-1.5 py-0.5 rounded inline-block truncate max-w-full">
                      0,0 USD (+0,0%)
                    </div>
                  </div>
                </div>

                <!-- 1.2 Controvalore di Mercato (CTRV) -->
                <div class="p-2 sm:p-2.5 rounded-lg bg-white dark:bg-white/[0.03] border border-gray-100 dark:border-white/5 flex flex-col justify-between">
                  <div class="flex items-center justify-between">
                    <span class="text-[10px] uppercase font-semibold text-gray-400 truncate">CTRV</span>
                    <span id="drawerMarketValueEur" class="text-[10px] text-gray-400"></span>
                  </div>
                  <div class="mt-1">
                    <strong id="drawerMarketValue" class="text-sm sm:text-base font-extrabold text-gray-900 dark:text-white block leading-tight truncate">0,00 USD</strong>
                  </div>
                  <div class="mt-1.5 pt-1 border-t border-gray-100 dark:border-white/5 flex items-center justify-between text-[10px] text-gray-500 dark:text-gray-400">
                    <span id="drawerSharesQty" class="truncate font-medium">0 quote</span>
                    <span id="drawerPortfolioWeight" class="font-bold text-gray-700 dark:text-gray-300 ml-1 shrink-0">0,0%</span>
                  </div>
                </div>

                <!-- 1.3 Prezzo Medio di Carico (PMC) & Valore di Carico -->
                <div class="p-2 sm:p-2.5 rounded-lg bg-white dark:bg-white/[0.03] border border-gray-100 dark:border-white/5 flex flex-col justify-between">
                  <div class="flex items-center justify-between">
                    <span class="text-[10px] uppercase font-semibold text-gray-400 truncate">PMC / CAR.</span>
                    <span id="drawerAverageCostEur" class="text-[10px] text-gray-400"></span>
                  </div>
                  <div class="mt-1">
                    <strong id="drawerAverageCost" class="text-sm sm:text-base font-bold text-gray-900 dark:text-white block leading-tight truncate">0,0 USD</strong>
                  </div>
                  <div class="mt-1.5 pt-1 border-t border-gray-100 dark:border-white/5 flex items-center justify-between text-[10px] text-gray-500 dark:text-gray-400">
                    <span class="truncate">Car.:</span>
                    <div class="text-right truncate ml-1">
                      <strong id="drawerBookValue" class="text-gray-800 dark:text-gray-200 font-semibold">0,00 USD</strong>
                      <span id="drawerBookValueEur" class="text-[9px] text-gray-400 ml-0.5"></span>
                    </div>
                  </div>
                </div>

                <!-- 1.4 P&L Non Realizzato -->
                <div class="p-2 sm:p-2.5 rounded-lg bg-white dark:bg-white/[0.03] border border-gray-100 dark:border-white/5 flex flex-col justify-between">
                  <div class="flex items-center justify-between">
                    <span class="text-[10px] uppercase font-semibold text-gray-400 truncate">P&L N.REAL.</span>
                    <span id="drawerPerfPriceReturn" class="text-[10px] text-gray-400">0,0%</span>
                  </div>
                  <div class="mt-1">
                    <strong id="drawerPerfUnrealizedPnl" class="text-sm sm:text-base font-bold block leading-tight truncate">0,00 USD</strong>
                  </div>
                  <div class="mt-1.5 pt-1 border-t border-gray-100 dark:border-white/5 flex items-center justify-between text-[10px]">
                    <span class="text-gray-400 truncate">Rend.:</span>
                    <span id="drawerPerfUnrealizedPct" class="font-bold shrink-0">0,0%</span>
                  </div>
                </div>

              </div>
            </div>

            <!-- 2. Interactive Historical Chart with Operations -->
            <div class="p-2.5 sm:p-3.5 rounded-xl bg-gray-50/80 dark:bg-white/[0.02] border border-gray-200/80 dark:border-white/10 shadow-2xs space-y-2">
              <div class="flex items-center justify-between gap-1.5">
                <h4 class="text-[11px] font-bold uppercase tracking-wider text-gray-700 dark:text-gray-300 truncate">
                  <span class="sm:hidden">Andamento</span>
                  <span class="hidden sm:inline">Andamento, Volumi & Operazioni</span>
                </h4>
                <div class="flex items-center space-x-0.5 sm:space-x-1 font-mono text-[10px] shrink-0" id="chartRangeButtons">
                  <button data-range="1M" class="px-1.5 py-0.5 rounded text-gray-500 hover:text-gray-900 dark:hover:text-white transition">1M</button>
                  <button data-range="3M" class="px-1.5 py-0.5 rounded text-gray-500 hover:text-gray-900 dark:hover:text-white transition">3M</button>
                  <button data-range="6M" class="px-1.5 py-0.5 rounded text-gray-500 hover:text-gray-900 dark:hover:text-white transition">6M</button>
                  <button data-range="1Y" class="px-1.5 py-0.5 rounded bg-emerald-600 text-white font-bold transition shadow-xs">1Y</button>
                  <button data-range="3Y" class="px-1.5 py-0.5 rounded text-gray-500 hover:text-gray-900 dark:hover:text-white transition">3Y</button>
                  <button data-range="ALL" class="px-1.5 py-0.5 rounded text-gray-500 hover:text-gray-900 dark:hover:text-white transition">ALL</button>
                </div>
              </div>
              <div class="relative w-full rounded-lg bg-white dark:bg-white/[0.03] p-2 sm:p-2.5 border border-gray-100 dark:border-white/5">
                <div class="h-48 sm:h-52 relative w-full">
                  <canvas id="drawerChartCanvas"></canvas>
                  <div id="drawerChartLoading" class="hidden absolute inset-0 bg-white/70 dark:bg-black/70 backdrop-blur-2xs flex items-center justify-center text-xs font-mono text-gray-500">
                    Caricamento grafico e operazioni...
                  </div>
                </div>

                <!-- Operations Legend & Summary -->
                <div id="drawerTxSummaryBar" class="mt-1.5 pt-1.5 border-t border-gray-100 dark:border-white/5 flex items-center justify-between gap-1 text-[10px] font-mono">
                  <div class="flex flex-wrap items-center gap-x-2 sm:gap-x-3 gap-y-1">
                    <span class="inline-flex items-center space-x-1">
                      <span class="w-1.5 h-1.5 rounded-full bg-emerald-500 inline-block shadow-2xs"></span>
                      <span class="font-semibold text-emerald-700 dark:text-emerald-300 text-[9px] sm:text-[10px]">BUY</span>
                    </span>
                    <span class="inline-flex items-center space-x-1">
                      <span class="w-1.5 h-1.5 rounded-full bg-rose-500 inline-block shadow-2xs"></span>
                      <span class="font-semibold text-rose-700 dark:text-rose-300 text-[9px] sm:text-[10px]">SELL</span>
                    </span>
                    <span class="inline-flex items-center space-x-1">
                      <span class="w-1.5 h-1.5 rounded-full bg-amber-500 inline-block shadow-2xs"></span>
                      <span class="font-semibold text-amber-700 dark:text-amber-300 text-[9px] sm:text-[10px]">DIV</span>
                    </span>
                    <span id="drawerAiFvLegend" class="hidden inline-flex items-center px-1.5 py-0.2 rounded bg-violet-500/15 text-violet-700 dark:text-violet-300 border border-violet-500/30 font-bold text-[9px]" title="Linee tratteggiate Fair Value Bear / Base / Bull e data esecuzione Analisi IA">🤖 FV IA</span>
                    <span class="inline-flex items-center space-x-1">
                      <span class="w-1.5 h-1.5 rounded-2xs bg-gray-400/60 dark:bg-gray-500/60 inline-block"></span>
                      <span class="font-semibold text-gray-500 dark:text-gray-400 text-[9px] sm:text-[10px]">Vol</span>
                    </span>
                  </div>
                  <div id="drawerTxCountsBadge" class="text-gray-400 font-medium truncate text-[9px] sm:text-[10px]">
                    0 operazioni
                  </div>
                </div>
              </div>
            </div>

            <!-- 3. Dettaglio Performance -->
            <div class="p-2.5 sm:p-3.5 rounded-xl bg-gray-50/80 dark:bg-white/[0.02] border border-gray-200/80 dark:border-white/10 shadow-2xs space-y-2">
              <div class="flex items-center justify-between border-b border-gray-100 dark:border-white/5 pb-1.5">
                <h4 class="text-[11px] font-bold uppercase tracking-wider text-gray-700 dark:text-gray-300">PERFORMANCE</h4>
                <span class="text-[10px] text-gray-400 font-medium">G/P & REND.</span>
              </div>
              <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 tabular-nums">
                <div class="p-2 sm:p-2.5 rounded-lg bg-white dark:bg-white/[0.03] border border-gray-100 dark:border-white/5">
                  <span class="text-gray-400 block text-[9px] uppercase font-semibold">REND. OGGI</span>
                  <strong id="drawerPerfDayPnl" class="text-xs sm:text-sm font-bold block mt-0.5">0,00 USD</strong>
                  <span id="drawerPerfDayPct" class="text-[10px] font-semibold block mt-0.5">+0,0%</span>
                </div>
                <div class="p-2 sm:p-2.5 rounded-lg bg-white dark:bg-white/[0.03] border border-gray-100 dark:border-white/5">
                  <span class="text-gray-400 block text-[9px] uppercase font-semibold">G/P REAL.</span>
                  <strong id="drawerPerfRealizedPnl" class="text-xs sm:text-sm font-bold text-gray-900 dark:text-white block mt-0.5">N/D</strong>
                  <span class="text-[10px] text-gray-400 block mt-0.5">Vendite</span>
                </div>
                <div class="p-2 sm:p-2.5 rounded-lg bg-white dark:bg-white/[0.03] border border-gray-100 dark:border-white/5">
                  <span class="text-gray-400 block text-[9px] uppercase font-semibold">DIVIDENDI</span>
                  <strong id="drawerPerfIncome" class="text-xs sm:text-sm font-bold text-emerald-600 dark:text-emerald-400 block mt-0.5">0,00 USD</strong>
                  <span class="text-[10px] text-gray-400 block mt-0.5">Cedole</span>
                </div>
                <div class="p-2 sm:p-2.5 rounded-lg bg-white dark:bg-white/[0.03] border border-gray-100 dark:border-white/5">
                  <span class="text-gray-400 block text-[9px] uppercase font-semibold">EFF. CAMBIO</span>
                  <strong id="drawerPerfFxImpact" class="text-xs sm:text-sm font-bold block mt-0.5">+0,00 €</strong>
                  <span class="text-[10px] text-gray-400 block mt-0.5">FX EUR</span>
                </div>
                <div class="p-2 sm:p-2.5 rounded-lg bg-white dark:bg-white/[0.03] border border-gray-100 dark:border-white/5 col-span-1 sm:col-span-2">
                  <span class="text-gray-400 block text-[9px] uppercase font-semibold">G/P TOTALE</span>
                  <strong id="drawerPerfTotalPnl" class="text-xs sm:text-sm font-bold block mt-0.5">0,00 USD</strong>
                  <span id="drawerPerfTotalPct" class="text-[10px] font-semibold block mt-0.5">0,0%</span>
                </div>
                <div class="p-2 sm:p-2.5 rounded-lg bg-white dark:bg-white/[0.03] border border-gray-100 dark:border-white/5 col-span-1 sm:col-span-2">
                  <div class="flex items-center justify-between">
                    <div>
                      <span class="text-gray-400 block text-[9px] uppercase font-semibold">TOTAL RETURN</span>
                      <strong id="drawerPerfTotalReturn" class="text-xs sm:text-sm font-extrabold block mt-0.5">0,00 USD</strong>
                    </div>
                    <div class="text-right">
                      <span class="text-gray-400 block text-[9px] uppercase font-semibold">% TOT.</span>
                      <strong id="drawerPerfTotalReturnPct" class="text-xs sm:text-sm font-extrabold block mt-0.5">0,0%</strong>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <!-- 4. Sessione di Borsa & Dati Fondamentali (2 Colonne Compatte) -->
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
              <!-- Sessione Borsa -->
              <div class="p-2.5 sm:p-3 rounded-xl bg-gray-50/80 dark:bg-white/[0.02] border border-gray-200/80 dark:border-white/10 shadow-2xs space-y-2">
                <div class="flex items-center justify-between border-b border-gray-100 dark:border-white/5 pb-1">
                  <h4 class="text-[10px] font-bold uppercase tracking-wider text-gray-700 dark:text-gray-300">SESSIONE BORSA</h4>
                  <span class="text-[9px] text-gray-400">RANGE 1D</span>
                </div>
                <div class="grid grid-cols-2 gap-1.5 text-[10px] tabular-nums">
                  <div class="p-1.5 rounded-md bg-white dark:bg-white/[0.03] border border-gray-100 dark:border-white/5">
                    <span class="text-gray-400 block text-[9px]">APER.</span>
                    <strong id="drawerRangeOpen" class="text-gray-900 dark:text-white block truncate">0,0 USD</strong>
                  </div>
                  <div class="p-1.5 rounded-md bg-white dark:bg-white/[0.03] border border-gray-100 dark:border-white/5">
                    <span class="text-gray-400 block text-[9px]">CHIU.</span>
                    <strong id="drawerRangeClose" class="text-gray-900 dark:text-white block truncate">0,0 USD</strong>
                  </div>
                  <div class="p-1.5 rounded-md bg-white dark:bg-white/[0.03] border border-gray-100 dark:border-white/5">
                    <span class="text-gray-400 block text-[9px]">MIN</span>
                    <strong id="drawerRangeLow" class="text-gray-900 dark:text-white block truncate">0,0 USD</strong>
                  </div>
                  <div class="p-1.5 rounded-md bg-white dark:bg-white/[0.03] border border-gray-100 dark:border-white/5">
                    <span class="text-gray-400 block text-[9px]">MAX</span>
                    <strong id="drawerRangeHigh" class="text-gray-900 dark:text-white block truncate">0,0 USD</strong>
                  </div>
                  <div class="p-1.5 rounded-md bg-white dark:bg-white/[0.03] border border-gray-100 dark:border-white/5 col-span-2">
                    <span class="text-gray-400 block text-[9px]">CHIU. PREC.</span>
                    <strong id="drawerRangeAdjClose" class="text-gray-900 dark:text-white block truncate">0,0 USD</strong>
                  </div>
                </div>
              </div>

              <!-- Dati Fondamentali -->
              <div class="p-2.5 sm:p-3 rounded-xl bg-gray-50/80 dark:bg-white/[0.02] border border-gray-200/80 dark:border-white/10 shadow-2xs space-y-2">
                <div class="flex items-center justify-between border-b border-gray-100 dark:border-white/5 pb-1">
                  <h4 class="text-[10px] font-bold uppercase tracking-wider text-gray-700 dark:text-gray-300">FONDAMENTALI</h4>
                  <span class="text-[9px] text-gray-400">INFO</span>
                </div>
                <div class="grid grid-cols-2 gap-1.5 text-[10px] tabular-nums">
                  <div class="p-1.5 rounded-md bg-white dark:bg-white/[0.03] border border-gray-100 dark:border-white/5">
                    <span class="text-gray-400 block text-[9px]">SETTORE</span>
                    <strong id="drawerSector" class="text-gray-900 dark:text-white block truncate">-</strong>
                  </div>
                  <div class="p-1.5 rounded-md bg-white dark:bg-white/[0.03] border border-gray-100 dark:border-white/5">
                    <span class="text-gray-400 block text-[9px]">PAESE</span>
                    <strong id="drawerRegion" class="text-gray-900 dark:text-white block truncate">-</strong>
                  </div>
                  <div class="p-1.5 rounded-md bg-white dark:bg-white/[0.03] border border-gray-100 dark:border-white/5">
                    <span class="text-gray-400 block text-[9px]">P/E</span>
                    <strong id="drawerPE" class="text-gray-900 dark:text-white block truncate">-</strong>
                  </div>
                  <div class="p-1.5 rounded-md bg-white dark:bg-white/[0.03] border border-gray-100 dark:border-white/5">
                    <span class="text-gray-400 block text-[9px]">DIV. YIELD</span>
                    <strong id="drawerDivYield" class="text-gray-900 dark:text-white block truncate">0,0%</strong>
                  </div>
                  <div id="drawerEquityCategoryWrap" class="hidden p-1.5 rounded-md bg-white dark:bg-white/[0.03] border border-gray-100 dark:border-white/5 col-span-2">
                    <div class="flex items-center justify-between gap-2">
                      <span class="text-gray-400 text-[9px] shrink-0">CAT. AZIONARIA</span>
                      <span id="drawerEquityCategorySource" class="text-[9px] text-gray-400">Auto</span>
                    </div>
                    <select id="drawerEquityCategorySelect" class="mt-1 w-full px-2 py-1 rounded border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-[#141416] text-gray-900 dark:text-white text-[11px] font-bold font-mono focus:outline-none focus:ring-1 focus:ring-emerald-500">
                      <option value="DIFENSIVO">🛡️ Difensivo</option>
                      <option value="GROWTH">🚀 Growth</option>
                      <option value="VALUE">💎 Value</option>
                      <option value="FINANCIAL_SERVICES">🏦 Financial Services</option>
                      <option value="GARP_QUALITY">🌟 GARP / Quality</option>
                      <option value="CICLICO">🔄 Ciclico</option>
                      <option value="AUTO">🤖 Ricalcola Automaticamente</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>

            <!-- 5. Storico Movimenti Asset (BUY, SELL, DIVIDENDI & CEDOLE) -->
            <div class="p-2.5 sm:p-3.5 rounded-xl bg-gray-50/80 dark:bg-white/[0.02] border border-gray-200/80 dark:border-white/10 shadow-2xs space-y-2">
              <div class="flex items-center justify-between border-b border-gray-100 dark:border-white/5 pb-1.5 gap-2">
                <div class="flex items-center space-x-2 min-w-0">
                  <h4 class="text-[11px] font-bold uppercase tracking-wider text-gray-700 dark:text-gray-300 truncate">MOVIMENTI ASSET</h4>
                  <span class="text-[9px] font-mono px-1.5 py-0.2 rounded-full bg-gray-100 dark:bg-white/10 text-gray-500 font-semibold shrink-0" id="drawerMovementsCount">
                    0 op.
                  </span>
                </div>
                <div class="flex items-center space-x-1 shrink-0" id="drawerMovementsFilterBtns">
                  <button type="button" data-tx-filter="ALL" class="drawer-tx-filter-btn px-2 py-0.5 rounded text-[9px] font-mono font-bold bg-emerald-600 text-white shadow-2xs">TUTTI</button>
                  <button type="button" data-tx-filter="BUY" class="drawer-tx-filter-btn px-2 py-0.5 rounded text-[9px] font-mono font-semibold bg-gray-200/80 dark:bg-white/5 text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white">BUY</button>
                  <button type="button" data-tx-filter="SELL" class="drawer-tx-filter-btn px-2 py-0.5 rounded text-[9px] font-mono font-semibold bg-gray-200/80 dark:bg-white/5 text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white">SELL</button>
                  <button type="button" data-tx-filter="DIV" class="drawer-tx-filter-btn px-2 py-0.5 rounded text-[9px] font-mono font-semibold bg-gray-200/80 dark:bg-white/5 text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white">DIV</button>
                </div>
              </div>
              <div class="overflow-x-auto rounded-lg border border-gray-200/60 dark:border-white/10 max-h-52 overflow-y-auto">
                <table class="min-w-full divide-y divide-gray-200 dark:divide-white/5 text-left text-xs font-mono">
                  <thead class="bg-gray-100/70 dark:bg-white/5 text-gray-500 sticky top-0 text-[10px] uppercase">
                    <tr>
                      <th class="px-2.5 sm:px-3 py-1.5 font-semibold whitespace-nowrap">DATA</th>
                      <th class="px-2 sm:px-2.5 py-1.5 font-semibold whitespace-nowrap">TIPO</th>
                      <th class="px-2.5 sm:px-3 py-1.5 font-semibold whitespace-nowrap">QTÀ @ PREZZO</th>
                      <th class="px-2.5 sm:px-3 py-1.5 text-right font-semibold whitespace-nowrap">IMPORTO</th>
                      <th class="px-2.5 sm:px-3 py-1.5 font-semibold">NOTE</th>
                    </tr>
                  </thead>
                  <tbody id="drawerMovementsTbody" class="divide-y divide-gray-200/50 dark:divide-white/5 tabular-nums text-[10px] sm:text-[11px]">
                    <tr><td colspan="5" class="px-2.5 sm:px-3 py-3 text-center text-gray-400 font-mono">Caricamento movimenti in corso...</td></tr>
                  </tbody>
                </table>
              </div>
            </div>

          </div>

          <!-- Drawer Footer Actions -->
          <div class="sticky bottom-0 z-30 px-3 py-2.5 sm:px-5 sm:py-3 bg-white/95 dark:bg-[#161618]/95 backdrop-blur-md border-t border-gray-100 dark:border-white/5 flex items-center justify-between gap-2">
            <button type="button" id="drawerCloseBtn2" class="px-3 py-2 rounded-xl text-xs font-semibold text-gray-600 dark:text-gray-300 bg-gray-100 dark:bg-white/5 hover:bg-gray-200 dark:hover:bg-white/10 active:scale-95 transition shrink-0">
              Chiudi
            </button>
            <div class="flex items-center gap-1.5 sm:gap-2 flex-1 justify-end min-w-0">
              <button type="button" id="drawerSellBtn" class="flex-1 sm:flex-none justify-center inline-flex items-center px-2.5 sm:px-3.5 py-2 bg-rose-600 hover:bg-rose-700 active:scale-95 text-white text-xs font-semibold rounded-xl transition shadow-sm shadow-rose-600/30 truncate">
                <span class="sm:hidden">🔴 Vendi</span>
                <span class="hidden sm:inline">🔴 Vendi Titolo (SELL)</span>
              </button>
              <button type="button" id="drawerNewTxBtn" class="flex-1 sm:flex-none justify-center inline-flex items-center px-2.5 sm:px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white text-xs font-semibold rounded-xl transition shadow-sm shadow-emerald-600/30 truncate">
                <span class="sm:hidden">+ Operazione</span>
                <span class="hidden sm:inline">+ Nuova Operazione</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(div);
    return div;
  }

  async function loadHistoricalChart(ticker, range = '1Y', currency = 'EUR', portfolioId = null) {
    if (portfolioId === null && currentPortfolioId) {
      portfolioId = currentPortfolioId;
    }
    const canvas = document.getElementById('drawerChartCanvas');
    if (!canvas || typeof Chart === 'undefined') return;

    const loadingEl = document.getElementById('drawerChartLoading');
    if (loadingEl) loadingEl.classList.remove('hidden');

    try {
      const signal = drawerAbortController ? drawerAbortController.signal : undefined;
      // 1. Fetch historical quotes
      const chartRes = await fetch(`/api/market/chart/${encodeURIComponent(ticker)}?range=${encodeURIComponent(range)}`, { signal });
      const chartData = await chartRes.json();
      const points = (chartData && (chartData.points || chartData.data)) || [];

      if (!points || points.length === 0) {
        if (loadingEl) loadingEl.classList.add('hidden');
        return;
      }

      // 2. Reuse single shared transactions fetch for this asset
      let allTxs = [];
      try {
        if (currentAssetTxPromise) {
          allTxs = await currentAssetTxPromise;
        } else {
          let txUrl = `/api/transactions?assetTicker=${encodeURIComponent(ticker)}&limit=500`;
          if (portfolioId && portfolioId !== 'all') {
            txUrl += `&portfolioId=${encodeURIComponent(portfolioId)}`;
          }
          const txRes = await fetch(txUrl, { signal });
          const txData = await txRes.json();
          if (txData.success && Array.isArray(txData.transactions)) {
            allTxs = txData.transactions;
          }
        }
      } catch (e) {
        if (e?.name === 'AbortError') return;
        console.warn('Failed to fetch transactions for asset chart:', e);
      }

      // Determine date window of visible chart
      const minDate = points[0].date;
      const maxDate = points[points.length - 1].date;

      // Filter transactions that fall within chart range
      const visibleTxs = allTxs.filter(t => t.date && t.date >= minDate && t.date <= maxDate);

      // Match transactions to point indices
      const txMapByPointIndex = {};
      let buyCount = 0;
      let sellCount = 0;
      let divCount = 0;

      visibleTxs.forEach(t => {
        const tType = (t.type || '').toUpperCase();
        if (tType === 'BUY') buyCount++;
        else if (tType === 'SELL') sellCount++;
        else if (tType === 'DIVIDEND' || tType === 'INTEREST') divCount++;

        let matchIdx = points.findIndex(p => p.date === t.date);
        if (matchIdx === -1) {
          const tTime = new Date(t.date).getTime();
          let closestDist = Infinity;
          let bestIdx = -1;
          for (let i = 0; i < points.length; i++) {
            const dist = Math.abs(new Date(points[i].date).getTime() - tTime);
            if (dist < closestDist) {
              closestDist = dist;
              bestIdx = i;
            }
          }
          if (closestDist <= 4 * 24 * 60 * 60 * 1000) {
            matchIdx = bestIdx;
          }
        }

        if (matchIdx !== -1) {
          if (!txMapByPointIndex[matchIdx]) {
            txMapByPointIndex[matchIdx] = [];
          }
          txMapByPointIndex[matchIdx].push(t);
        }
      });

      // Update summary bar count
      const countsBadge = document.getElementById('drawerTxCountsBadge');
      if (countsBadge) {
        countsBadge.textContent = `${visibleTxs.length} operazioni nel periodo (${buyCount} acq, ${sellCount} vend, ${divCount} div/ced)`;
      }

      // Format labels & prices
      const isMultiYear = range === '1Y' || range === '3Y' || range === '5Y' || range === 'ALL';
      const labels = points.map(p => {
        if (!p.date) return '';
        const parts = p.date.split('-');
        if (parts.length === 3) {
          return isMultiYear ? `${parts[1]}/${parts[0].slice(2)}` : `${parts[2]}/${parts[1]}`;
        }
        return p.date;
      });
      const prices = points.map(p => p.close);

      // Construct Operation Marker Data Points
      const txDataPoints = [];
      const txPointRadii = [];
      const txColors = [];
      const txBorderColors = [];
      const txStyles = [];

      for (let i = 0; i < points.length; i++) {
        const txList = txMapByPointIndex[i];
        if (txList && txList.length > 0) {
          const mainTx = txList.find(x => x.type === 'BUY' || x.type === 'SELL') || txList[0];
          const isDivOrInterest = mainTx.type === 'DIVIDEND' || mainTx.type === 'INTEREST';

          // Operation markers (especially DIVIDEND and INTEREST, whose tx.price is a dividend rate e.g. 0.14 or dummy 1.0, NOT a share price)
          // must always be anchored directly on the asset price curve (points[i].close) to avoid floating at 0 on the x-axis or in arbitrary detached positions.
          let yVal = (points[i] && typeof points[i].close === 'number' && points[i].close > 0)
            ? points[i].close
            : null;

          if (yVal === null) {
            // Find nearest valid close price in points
            for (let k = 1; k < points.length; k++) {
              if (i - k >= 0 && points[i - k]?.close > 0) { yVal = points[i - k].close; break; }
              if (i + k < points.length && points[i + k]?.close > 0) { yVal = points[i + k].close; break; }
            }
          }

          if (yVal === null && !isDivOrInterest && mainTx.price && Number(mainTx.price) > 0) {
            yVal = Number(mainTx.price);
          }

          txDataPoints.push(yVal);
          txPointRadii.push(7);

          if (mainTx.type === 'BUY') {
            txColors.push('#10b981'); // Emerald
            txBorderColors.push('#ffffff');
            txStyles.push('circle');
          } else if (mainTx.type === 'SELL') {
            txColors.push('#f43f5e'); // Rose
            txBorderColors.push('#ffffff');
            txStyles.push('circle');
          } else if (mainTx.type === 'DIVIDEND' || mainTx.type === 'INTEREST') {
            txColors.push('#f59e0b'); // Amber
            txBorderColors.push('#ffffff');
            txStyles.push('circle');
          } else {
            txColors.push('#8b5cf6'); // Purple
            txBorderColors.push('#ffffff');
            txStyles.push('circle');
          }
        } else {
          txDataPoints.push(null);
          txPointRadii.push(0);
          txColors.push('transparent');
          txBorderColors.push('transparent');
          txStyles.push('circle');
        }
      }

      if (chartInstance) {
        chartInstance.destroy();
        chartInstance = null;
      }

      const isDark = document.documentElement.classList.contains('dark');
      const isPositive = prices.length > 0 && prices[prices.length - 1] >= prices[0];
      const strokeColor = isPositive ? '#10b981' : '#f43f5e';
      const fillColor = isPositive ? 'rgba(16, 185, 129, 0.08)' : 'rgba(244, 63, 94, 0.08)';

      const aiFvOverlay = (typeof window.FolioTrackAiFairValues !== 'undefined')
        ? window.FolioTrackAiFairValues.buildOverlay({
            points,
            aiFairValue: chartData?.aiFairValue || null,
            currency,
            txMapByPointIndex,
            isDark
          })
        : { active: false, dataset: null, linesPlugin: null, pillPlugin: null, scaleBounds: null };

      const drawerAiLegendEl = document.getElementById('drawerAiFvLegend');
      if (drawerAiLegendEl) {
        if (aiFvOverlay.active) {
          drawerAiLegendEl.classList.remove('hidden');
        } else {
          drawerAiLegendEl.classList.add('hidden');
        }
      }

      // Volume series & coloring (emerald on up days, rose on down days)
      const volumes = points.map(p => Number(p.volume) || 0);
      const hasVolumes = volumes.some(v => v > 0);
      const maxVolume = hasVolumes ? Math.max(...volumes) : 0;
      const volumeColors = points.map((p, idx) => {
        const prevClose = idx > 0 ? (points[idx - 1].close || p.close) : p.close;
        const isUp = (p.close || 0) >= prevClose;
        return isDark
          ? (isUp ? 'rgba(16, 185, 129, 0.30)' : 'rgba(244, 63, 94, 0.30)')
          : (isUp ? 'rgba(16, 185, 129, 0.40)' : 'rgba(244, 63, 94, 0.40)');
      });

      function fmtVolume(v) {
        if (!v || isNaN(v) || v <= 0) return null;
        if (v >= 1e9) return (v / 1e9).toFixed(2) + ' B';
        if (v >= 1e6) return (v / 1e6).toFixed(2) + ' M';
        if (v >= 1e3) return (v / 1e3).toFixed(1) + ' K';
        return Math.round(v).toLocaleString('it-IT');
      }

      // Custom Plugin to Draw Operation Badges/Labels above/below dots
      const transactionLabelsPlugin = {
        id: 'drawerTransactionLabels',
        afterDatasetsDraw(chart) {
          const ctx = chart.ctx;
          const meta = chart.getDatasetMeta(1); // operations dataset
          if (!meta || !meta.data) return;

          ctx.save();
          ctx.font = 'bold 9px "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';

          meta.data.forEach((element, index) => {
            const txList = txMapByPointIndex[index];
            if (!txList || txList.length === 0) return;

            const pos = element.tooltipPosition ? element.tooltipPosition() : { x: element.x, y: element.y };
            if (!pos || isNaN(pos.x) || isNaN(pos.y)) return;

            const primaryTx = txList.find(x => x.type === 'BUY' || x.type === 'SELL') || txList[0];
            const isBuy = primaryTx.type === 'BUY';
            const isSell = primaryTx.type === 'SELL';
            const isDiv = primaryTx.type === 'DIVIDEND';
            const isInterest = primaryTx.type === 'INTEREST';

            let text = isBuy ? 'BUY' : (isSell ? 'SELL' : (isDiv ? 'DIV' : (isInterest ? 'CED' : primaryTx.type)));
            if (primaryTx.quantity && (isBuy || isSell)) {
              text += ` ${isBuy ? '+' : '-'}${Math.round(primaryTx.quantity)}`;
            } else if ((isDiv || isInterest) && primaryTx.amount) {
              text += ` +${fmtCurrency(primaryTx.amount, currency, 0)}`;
            }

            const textWidth = ctx.measureText(text).width;
            const padX = 5;
            const pillWidth = textWidth + padX * 2;
            const pillHeight = 15;
            const pillY = isSell ? pos.y + 16 : pos.y - 16;
            const pillX = pos.x - pillWidth / 2;

            // Background pill
            ctx.fillStyle = isBuy ? '#10b981' : (isSell ? '#f43f5e' : ((isDiv || isInterest) ? '#f59e0b' : '#8b5cf6'));
            ctx.beginPath();
            const r = 4;
            if (typeof ctx.roundRect === 'function') {
              ctx.roundRect(pillX, pillY - pillHeight / 2, pillWidth, pillHeight, r);
            } else {
              ctx.rect(pillX, pillY - pillHeight / 2, pillWidth, pillHeight);
            }
            ctx.fill();

            // Border
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1;
            ctx.stroke();

            // Text
            ctx.fillStyle = '#ffffff';
            ctx.fillText(text, pos.x, pillY);
          });

          ctx.restore();
        }
      };

      const drawerPlugins = [transactionLabelsPlugin];
      if (aiFvOverlay.active && aiFvOverlay.linesPlugin) drawerPlugins.push(aiFvOverlay.linesPlugin);
      if (aiFvOverlay.active && aiFvOverlay.pillPlugin) drawerPlugins.push(aiFvOverlay.pillPlugin);

      chartInstance = new Chart(canvas, {
        type: 'line',
        plugins: drawerPlugins,
        data: {
          labels,
          datasets: [
            // Dataset 0: Continuous price history line
            {
              label: 'Prezzo',
              data: prices,
              borderColor: strokeColor,
              borderWidth: 2,
              pointRadius: 0,
              pointHoverRadius: 4,
              pointBackgroundColor: strokeColor,
              fill: true,
              backgroundColor: fillColor,
              tension: 0.15,
              order: 2
            },
            // Dataset 1: Operation dots overlay with custom colors
            {
              label: 'Operazioni',
              data: txDataPoints,
              borderColor: 'transparent',
              borderWidth: 0,
              showLine: false,
              pointRadius: txPointRadii,
              pointHoverRadius: 9,
              pointBackgroundColor: txColors,
              pointBorderColor: txBorderColors,
              pointBorderWidth: 2,
              pointStyle: txStyles,
              order: 1
            },
            // Dataset 2+: AI Fair Value execution marker (when date falls in visible range)
            ...(aiFvOverlay.active && aiFvOverlay.dataset ? [aiFvOverlay.dataset] : []),
            // Volume bars along time axis
            ...(hasVolumes ? [{
              type: 'bar',
              label: 'Volume',
              data: volumes,
              yAxisID: 'yVolume',
              backgroundColor: volumeColors,
              borderWidth: 0,
              borderRadius: 2,
              barPercentage: 0.7,
              categoryPercentage: 0.95,
              order: 3
            }] : [])
          ]
        },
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
                  const p = points[idx];
                  return p ? `Data: ${p.date}` : '';
                },
                label: (ctx) => {
                  const idx = ctx.dataIndex;
                  if (ctx.dataset._isAiAnalysisMarker && aiFvOverlay.active) {
                    return aiFvOverlay.formatTooltipLines();
                  } else if (ctx.datasetIndex === 0) {
                    return ` Prezzo: ${fmtCurrency(ctx.raw, currency)}`;
                  } else if (ctx.dataset.label === 'Volume') {
                    const vStr = fmtVolume(ctx.raw);
                    return vStr ? ` Volume: ${vStr}` : null;
                  } else if (ctx.datasetIndex === 1) {
                    const txList = txMapByPointIndex[idx];
                    if (!txList || txList.length === 0) return null;
                    return txList.map(t => {
                      const isB = t.type === 'BUY';
                      const isS = t.type === 'SELL';
                      const isD = t.type === 'DIVIDEND';
                      const isI = t.type === 'INTEREST';
                      const typeLabel = isB ? '🟢 ACQUISTO (BUY)' : (isS ? '🔴 VENDITA (SELL)' : (isD ? '🟡 DIVIDENDO' : (isI ? '🟡 CEDOLA (INTEREST)' : `🟣 ${t.type}`)));
                      const qStr = t.quantity ? `${Math.round(t.quantity)} quote` : '';
                      const pStr = (!isD && !isI && t.price) ? `@ ${fmtCurrency(t.price, currency)}` : '';
                      const amtStr = t.amount ? `[Tot: ${fmtCurrency(t.amount, currency)}]` : '';
                      return ` ${typeLabel}: ${qStr} ${pStr} ${amtStr}`.trim();
                    });
                  }
                  return null;
                },
                afterLabel: (ctx) => {
                  if (ctx.dataset._isAiAnalysisMarker && aiFvOverlay.active) {
                    return aiFvOverlay.getAfterLabelLines();
                  }
                  if (ctx.datasetIndex === 1) {
                    const txList = txMapByPointIndex[ctx.dataIndex];
                    if (txList && txList[0] && txList[0].notes) {
                      return ` Note: ${txList[0].notes}`;
                    }
                  }
                  return '';
                }
              }
            }
          },
          scales: {
            x: {
              grid: { display: false },
              ticks: {
                maxTicksLimit: (typeof window !== 'undefined' && window.innerWidth < 640) ? 5 : 7,
                font: { family: 'JetBrains Mono', size: 10 },
                color: isDark ? '#9ca3af' : '#6b7280'
              }
            },
            y: {
              position: 'left',
              ...(aiFvOverlay.scaleBounds ? {
                suggestedMin: aiFvOverlay.scaleBounds.suggestedMin,
                suggestedMax: aiFvOverlay.scaleBounds.suggestedMax
              } : {}),
              grid: { color: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)' },
              ticks: {
                font: { family: 'JetBrains Mono', size: 10 },
                color: isDark ? '#9ca3af' : '#6b7280',
                callback: (v) => fmtCurrency(v, currency)
              }
            },
            ...(hasVolumes ? {
              yVolume: {
                type: 'linear',
                position: 'right',
                display: false,
                min: 0,
                suggestedMax: maxVolume > 0 ? maxVolume * 3.8 : 100,
                grid: { display: false }
              }
            } : {})
          }
        }
      });
    } catch (err) {
      console.warn('Error loading asset chart:', err);
    } finally {
      if (loadingEl) loadingEl.classList.add('hidden');
    }
  }

  let currentAssetMovements = [];
  let currentAssetCurrency = 'EUR';
  let activeMovementsFilter = 'ALL';

  function filterAndRenderMovements() {
    const tbody = document.getElementById('drawerMovementsTbody');
    const countEl = document.getElementById('drawerMovementsCount');
    if (!tbody) return;

    let filtered = currentAssetMovements;
    if (activeMovementsFilter === 'BUY') {
      filtered = currentAssetMovements.filter(t => (t.type || '').toUpperCase() === 'BUY');
    } else if (activeMovementsFilter === 'SELL') {
      filtered = currentAssetMovements.filter(t => (t.type || '').toUpperCase() === 'SELL');
    } else if (activeMovementsFilter === 'DIV') {
      filtered = currentAssetMovements.filter(t => {
        const tp = (t.type || '').toUpperCase();
        return tp === 'DIVIDEND' || tp === 'INTEREST';
      });
    }

    if (countEl) {
      countEl.textContent = `${filtered.length} op.`;
    }

    if (!filtered || filtered.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="5" class="px-3 py-4 text-center text-gray-400 font-mono text-xs">
            Nessun movimento registrato ${activeMovementsFilter !== 'ALL' ? `per il filtro ${activeMovementsFilter}` : 'per questo asset'}
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = filtered.map(t => {
      const tp = (t.type || '').toUpperCase();
      const isBuy = tp === 'BUY';
      const isSell = tp === 'SELL';
      const isDiv = tp === 'DIVIDEND';
      const isInterest = tp === 'INTEREST';

      // Type Badge
      let badgeHtml = '';
      if (isBuy) {
        badgeHtml = '<span class="inline-flex items-center px-1.5 py-0.2 rounded text-[9px] font-bold font-mono bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">🟢 BUY</span>';
      } else if (isSell) {
        badgeHtml = '<span class="inline-flex items-center px-1.5 py-0.2 rounded text-[9px] font-bold font-mono bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30">🔴 SELL</span>';
      } else if (isDiv) {
        badgeHtml = '<span class="inline-flex items-center px-1.5 py-0.2 rounded text-[9px] font-bold font-mono bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30">🟡 DIV</span>';
      } else if (isInterest) {
        badgeHtml = '<span class="inline-flex items-center px-1.5 py-0.2 rounded text-[9px] font-bold font-mono bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30">🟡 CED</span>';
      } else {
        badgeHtml = `<span class="inline-flex items-center px-1.5 py-0.2 rounded text-[9px] font-bold font-mono bg-gray-500/15 text-gray-600 dark:text-gray-300 border border-gray-500/30">${escapeHtml(tp)}</span>`;
      }

      // Quantity & Price
      let qtyPriceStr = '-';
      if (t.quantity && t.price) {
        const qFormatted = fmtNumber(t.quantity, t.quantity % 1 === 0 ? 0 : 2);
        qtyPriceStr = `${qFormatted} @ ${fmtPrice(t.price, currentAssetCurrency)}`;
      } else if (t.quantity) {
        qtyPriceStr = `${fmtNumber(t.quantity, t.quantity % 1 === 0 ? 0 : 2)} quote`;
      } else if (t.price) {
        qtyPriceStr = `@ ${fmtPrice(t.price, currentAssetCurrency)}`;
      }

      // Amount / Controvalore
      const amt = Number(t.amount) || 0;
      let amtClass = 'text-gray-900 dark:text-white font-bold';
      let amtPrefix = '';
      if (isSell || isDiv || isInterest) {
        amtClass = 'text-emerald-600 dark:text-emerald-400 font-bold';
        amtPrefix = '+';
      } else if (isBuy) {
        amtClass = 'text-gray-900 dark:text-white font-bold';
        amtPrefix = '-';
      }
      const amtStr = `${amtPrefix}${fmtPrice(amt, currentAssetCurrency)}`;

      return `
        <tr class="hover:bg-gray-50/50 dark:hover:bg-white/5 transition">
          <td class="px-2.5 sm:px-3 py-1.5 text-gray-500 whitespace-nowrap font-mono text-[10px] sm:text-[11px]">${escapeHtml(t.date || '-')}</td>
          <td class="px-2 sm:px-2.5 py-1.5 whitespace-nowrap">${badgeHtml}</td>
          <td class="px-2.5 sm:px-3 py-1.5 text-gray-700 dark:text-gray-300 font-mono whitespace-nowrap text-[10px] sm:text-[11px]">${qtyPriceStr}</td>
          <td class="px-2.5 sm:px-3 py-1.5 text-right ${amtClass} font-mono whitespace-nowrap text-[10px] sm:text-[11px]">${amtStr}</td>
          <td class="px-2.5 sm:px-3 py-1.5 text-gray-400 truncate max-w-[130px] font-sans text-[10px] sm:text-[11px]" title="${escapeHtml(t.notes || '')}">${escapeHtml(t.notes || '-')}</td>
        </tr>
      `;
    }).join('');
  }

  async function loadAssetMovements(ticker, portfolioId, currency = 'EUR') {
    currentAssetCurrency = currency || 'EUR';
    const tbody = document.getElementById('drawerMovementsTbody');
    const countEl = document.getElementById('drawerMovementsCount');
    if (!tbody) return;

    try {
      if (currentAssetTxPromise) {
        currentAssetMovements = await currentAssetTxPromise;
      } else {
        const signal = drawerAbortController ? drawerAbortController.signal : undefined;
        let url = `/api/transactions?assetTicker=${encodeURIComponent(ticker)}&limit=500`;
        if (portfolioId && portfolioId !== 'all') url += `&portfolioId=${portfolioId}`;

        const res = await fetch(url, { signal });
        const data = await res.json();

        if (data.success && Array.isArray(data.transactions)) {
          currentAssetMovements = data.transactions;
        } else {
          currentAssetMovements = [];
        }
      }
      filterAndRenderMovements();
    } catch (err) {
      if (err?.name === 'AbortError') return;
      console.warn('Error loading asset movements:', err);
      if (tbody) {
        tbody.innerHTML = '<tr><td colspan="5" class="px-3 py-3 text-center text-rose-500 font-mono text-xs">Errore nel caricamento dei movimenti</td></tr>';
      }
    }
  }

  // Alias for backward compatibility
  const loadDividendHistory = loadAssetMovements;

  function setupEvents() {
    const close = () => {
      const panel = document.getElementById('asset-drawer-panel');
      const backdrop = document.getElementById('asset-drawer-backdrop');
      if (panel) panel.classList.add('translate-x-full');
      setTimeout(() => {
        if (backdrop) backdrop.classList.add('hidden');
        document.body.classList.remove('overflow-hidden');
      }, 300);
    };

    const backBtn = document.getElementById('drawerBackBtn');
    if (backBtn) backBtn.addEventListener('click', close);
    document.getElementById('drawerCloseBtn').addEventListener('click', close);
    document.getElementById('drawerCloseBtn2').addEventListener('click', close);

    document.getElementById('asset-drawer-backdrop').addEventListener('click', (e) => {
      if (e.target.id === 'asset-drawer-backdrop') close();
    });

    const eqCatSelect = document.getElementById('drawerEquityCategorySelect');
    if (eqCatSelect) {
      eqCatSelect.addEventListener('change', async (e) => {
        if (!currentAssetData || !currentAssetData.ticker) return;
        const ticker = currentAssetData.ticker;
        const nextVal = e.target.value;
        try {
          const res = await fetch(`/api/assets/${encodeURIComponent(ticker)}/classification`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ equityCategory: nextVal })
          });
          const data = await res.json();
          if (!res.ok || !data.success || !data.asset) {
            throw new Error(data.error || 'Errore aggiornamento categoria');
          }
          currentAssetData.equityCategory = data.asset.equityCategory;
          currentAssetData.equityCategorySource = data.asset.equityCategorySource;
          updateDrawerEquityCategoryUI(currentAssetData);
          if (typeof window.loadPortfolioDetail === 'function') window.loadPortfolioDetail();
          if (typeof window.refreshDashboard === 'function') window.refreshDashboard();
        } catch (err) {
          alert('Impossibile aggiornare categoria azionaria: ' + err.message);
          updateDrawerEquityCategoryUI(currentAssetData);
        }
      });
    }

    // Range selector
    document.getElementById('chartRangeButtons').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-range]');
      if (!btn || !currentAssetData) return;

      document.querySelectorAll('#chartRangeButtons button').forEach(b => {
        b.className = 'px-1.5 py-0.5 rounded text-gray-500 hover:text-gray-900 dark:hover:text-white transition';
      });
      btn.className = 'px-1.5 py-0.5 rounded bg-emerald-600 text-white font-bold transition shadow-xs';

      const range = btn.getAttribute('data-range');
      loadHistoricalChart(currentAssetData.ticker, range, currentAssetData.currency || 'EUR', currentPortfolioId);
    });

    // New transaction button inside drawer
    document.getElementById('drawerNewTxBtn').addEventListener('click', () => {
      close();
      if (window.TransactionModal && currentAssetData) {
        window.TransactionModal.open({
          portfolioId: currentPortfolioId !== 'all' ? currentPortfolioId : null,
          assetTicker: currentAssetData.ticker,
          type: 'BUY'
        });
      }
    });

    // Sell transaction button inside drawer
    const drawerSellBtn = document.getElementById('drawerSellBtn');
    if (drawerSellBtn) {
      drawerSellBtn.addEventListener('click', () => {
        const asset = currentAssetData;
        const portId = currentPortfolioId;
        close();
        if (window.TransactionModal && asset) {
          window.TransactionModal.open({
            portfolioId: (portId && portId !== 'all') ? portId : (asset.portfolioId || null),
            assetTicker: asset.ticker,
            type: 'SELL',
            currency: asset.currency || 'USD',
            price: asset.currentPriceNative || asset.currentPrice || null,
            quantity: asset.quantity || null
          });
        }
      });
    }

    // Movements filter buttons
    const filterContainer = document.getElementById('drawerMovementsFilterBtns');
    if (filterContainer) {
      filterContainer.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-tx-filter]');
        if (!btn) return;
        activeMovementsFilter = btn.getAttribute('data-tx-filter') || 'ALL';
        filterContainer.querySelectorAll('button[data-tx-filter]').forEach(b => {
          if (b === btn) {
            b.className = 'drawer-tx-filter-btn px-2 py-0.5 rounded text-[9px] font-mono font-bold bg-emerald-600 text-white shadow-2xs';
          } else {
            b.className = 'drawer-tx-filter-btn px-2 py-0.5 rounded text-[9px] font-mono font-semibold bg-gray-200/80 dark:bg-white/5 text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white';
          }
        });
        filterAndRenderMovements();
      });
    }
  }

  const DRAWER_EQUITY_STYLE_META = {
    DIFENSIVO: { text: '🛡️ Difensivo', cls: 'px-1.5 py-0.5 rounded text-[10px] font-bold font-mono border bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300 border-teal-500/30' },
    GROWTH: { text: '🚀 Growth', cls: 'px-1.5 py-0.5 rounded text-[10px] font-bold font-mono border bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300 border-violet-500/30' },
    VALUE: { text: '💎 Value', cls: 'px-1.5 py-0.5 rounded text-[10px] font-bold font-mono border bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-500/30' },
    FINANCIAL_SERVICES: { text: '🏦 Financial Services', cls: 'px-1.5 py-0.5 rounded text-[10px] font-bold font-mono border bg-cyan-100 text-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-300 border-cyan-500/30' },
    GARP_QUALITY: { text: '🌟 GARP / Quality', cls: 'px-1.5 py-0.5 rounded text-[10px] font-bold font-mono border bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 border-indigo-500/30' },
    CICLICO: { text: '🔄 Ciclico', cls: 'px-1.5 py-0.5 rounded text-[10px] font-bold font-mono border bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300 border-sky-500/30' }
  };

  function updateDrawerEquityCategoryUI(holding) {
    const badge = document.getElementById('drawerEquityCategoryBadge');
    const wrap = document.getElementById('drawerEquityCategoryWrap');
    const sel = document.getElementById('drawerEquityCategorySelect');
    const srcEl = document.getElementById('drawerEquityCategorySource');
    const normT = String(holding?.type || '').toUpperCase().trim();
    const isEquity = normT === 'EQUITY' || normT === 'STOCK';

    if (!isEquity) {
      if (badge) badge.classList.add('hidden');
      if (wrap) wrap.classList.add('hidden');
      return;
    }

    const cat = holding.equityCategory || '';
    const src = holding.equityCategorySource === 'MANUAL' ? 'Manuale' : 'Auto';
    if (badge) {
      const meta = DRAWER_EQUITY_STYLE_META[cat];
      if (meta) {
        badge.textContent = meta.text;
        badge.className = meta.cls;
      } else {
        badge.classList.add('hidden');
      }
    }
    if (wrap) wrap.classList.remove('hidden');
    if (srcEl) srcEl.textContent = src;
    if (sel && cat) sel.value = cat;
  }

  function open(holding, portfolioId = null) {
    if (!holding || !holding.ticker) return;

    currentAssetData = holding;
    currentPortfolioId = portfolioId;

    if (!drawerContainer) {
      drawerContainer = createDrawerHtml();
      setupEvents();
    }

    const curr = (holding.currency || 'EUR').toUpperCase();
    const isUSD = curr === 'USD';
    const isNonEur = curr !== 'EUR';

    // Header badges
    document.getElementById('drawerAssetTicker').textContent = holding.ticker;
    document.getElementById('drawerAssetName').textContent = holding.name || holding.ticker;
    const tickUpper = String(holding.ticker || '').trim().toUpperCase();
    const normType = String(holding.type || 'EQUITY').trim().toUpperCase().replace(/[\s-]+/g, '_');
    let typeBadgeText = holding.type || 'EQUITY';
    if (normType === 'DEPOSITO_VINCOLATO' || normType === 'CONTO_DEPOSITO' || tickUpper.startsWith('CD_') || tickUpper.startsWith('CD-')) {
      typeBadgeText = 'Conto Deposito';
    } else if (normType === 'BUONO_POSTALE' || tickUpper.startsWith('BP_') || tickUpper.startsWith('BP-') || tickUpper.startsWith('BFP')) {
      typeBadgeText = 'Buono Postale';
    } else if (normType === 'TFR') {
      typeBadgeText = 'TFR';
    } else if (normType === 'FONDO_PENSIONE') {
      typeBadgeText = 'Fondo Pensione';
    }
    document.getElementById('drawerAssetTypeBadge').textContent = typeBadgeText;
    updateDrawerEquityCategoryUI(holding);

    const riskBadge = document.getElementById('drawerRiskBadge');
    if (riskBadge) {
      const riskVal = String(holding.riskCategory || '').toUpperCase().trim();
      if (riskVal === 'LOW') {
        riskBadge.textContent = 'Rischio Basso';
        riskBadge.className = 'px-1.5 py-0.5 rounded text-[10px] font-bold font-mono bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20';
      } else if (riskVal === 'HIGH') {
        riskBadge.textContent = 'Rischio Alto';
        riskBadge.className = 'px-1.5 py-0.5 rounded text-[10px] font-bold font-mono bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20';
      } else if (riskVal === 'MEDIUM') {
        riskBadge.textContent = 'Rischio Medio';
        riskBadge.className = 'px-1.5 py-0.5 rounded text-[10px] font-bold font-mono bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20';
      } else {
        riskBadge.classList.add('hidden');
      }
    }

    const currBadge = document.getElementById('drawerCurrencyBadge');
    currBadge.textContent = curr;
    if (isUSD) {
      currBadge.className = 'px-2 py-0.5 rounded text-[10px] font-bold font-mono bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20';
    } else {
      currBadge.className = 'px-2 py-0.5 rounded text-[10px] font-bold font-mono bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20';
    }

    // Hero Highlights
    const qty = Number(holding.quantity) || 0;
    document.getElementById('drawerSharesQty').textContent = `${fmtNumber(qty, qty % 1 === 0 ? 0 : 4)} quote`;

    const mvNative = holding.marketValueNative !== undefined ? holding.marketValueNative : (isNonEur ? (holding.quantity * (holding.currentPriceNative || holding.rawPrice || 0)) : holding.marketValue);
    document.getElementById('drawerMarketValue').textContent = fmtCurrency(mvNative, curr);

    const mvEurEl = document.getElementById('drawerMarketValueEur');
    if (isNonEur && holding.marketValue) {
      mvEurEl.textContent = `(≈ € ${fmtNumber(holding.marketValue, 0)})`;
    } else {
      mvEurEl.textContent = '';
    }

    const priceNative = holding.currentPriceNative !== undefined ? holding.currentPriceNative : (holding.rawPrice || holding.currentPrice);
    document.getElementById('drawerCurrentPrice').textContent = fmtPrice(priceNative, curr);

    const priceEurEl = document.getElementById('drawerCurrentPriceEur');
    if (isNonEur && holding.currentPrice) {
      priceEurEl.textContent = `(€ ${fmtPrice(holding.currentPrice, 'EUR')})`;
    } else {
      priceEurEl.textContent = '';
    }

    // Pre-Market Live Display
    const preMarketPrice = Number(holding.preMarketPrice) || 0;
    const preMarketChangePercent = Number(holding.preMarketChangePercent) || 0;
    const preWrap = document.getElementById('drawerPreMarketWrap');
    const preText = document.getElementById('drawerPreMarketText');
    const stateBadge = document.getElementById('drawerMarketStateBadge');

    if (preMarketPrice > 0) {
      const preSign = preMarketChangePercent > 0 ? '+' : (preMarketChangePercent < 0 ? '-' : '');
      const prePctFormatted = `${preSign}${Math.abs(preMarketChangePercent).toFixed(1).replace('.', ',')}%`;
      const prePriceFormatted = fmtPrice(preMarketPrice, curr);
      preText.textContent = `PRE: ${prePriceFormatted} (${prePctFormatted})`;
      preWrap.classList.remove('hidden');

      stateBadge.textContent = 'PRE-MKT';
      stateBadge.className = 'px-2 py-0.5 rounded text-[10px] font-bold font-mono bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30';
      stateBadge.classList.remove('hidden');
    } else {
      preWrap.classList.add('hidden');
      stateBadge.classList.add('hidden');
    }

    // 1D Change Badge: strictly 0 if holding has not traded in today's regular session
    let todayRomeStr = '';
    try {
      todayRomeStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date());
    } catch {
      todayRomeStr = new Date().toISOString().split('T')[0];
    }
    const holdingDate = holding.quoteDate ? String(holding.quoteDate).substring(0, 10) : null;
    const isPriorDay = Boolean(holdingDate && holdingDate < todayRomeStr && !holding.hasTradesToday && !(holding.qtyBoughtToday > 0));

    const rawDayChgPct = Number(holding.changePercent !== undefined ? holding.changePercent : (holding.change24h || 0)) || 0;
    const rawDayPnlVal = (holding.dayPnlNative !== undefined && holding.dayPnlNative !== null && !isNaN(holding.dayPnlNative))
      ? Number(holding.dayPnlNative)
      : ((Number(holding.changeValue) || 0) * qty);

    const dayChgPct = isPriorDay ? 0.0 : rawDayChgPct;
    const dayPnlVal = isPriorDay ? 0.0 : rawDayPnlVal;

    const dayBadge = document.getElementById('drawerDayChangeBadge');
    dayBadge.textContent = `${fmtCurrencySigned(dayPnlVal, curr)} (${fmtPercent(dayChgPct)})`;
    dayBadge.className = `mt-1 text-[11px] font-bold px-2 py-0.5 rounded-md inline-block ${dayChgPct >= 0 ? 'badge-profit' : 'badge-loss'}`;

    // 1. Posizione (Position)
    const bvNative = holding.bookValueNative !== undefined ? holding.bookValueNative : (isNonEur && holding.pmcNative ? qty * holding.pmcNative : holding.bookValue);
    document.getElementById('drawerBookValue').textContent = fmtCurrency(bvNative, curr);

    const bvEurEl = document.getElementById('drawerBookValueEur');
    if (isNonEur && holding.bookValue) {
      bvEurEl.textContent = `≈ € ${fmtNumber(holding.bookValue, 0)}`;
    } else {
      bvEurEl.textContent = '';
    }

    const pmcNative = holding.pmcNative !== undefined ? holding.pmcNative : (holding.costBasisNative || holding.pmc);
    document.getElementById('drawerAverageCost').textContent = fmtPrice(pmcNative, curr);

    const pmcEurEl = document.getElementById('drawerAverageCostEur');
    if (isNonEur && holding.pmc) {
      pmcEurEl.textContent = `(€ ${fmtPrice(holding.pmc, 'EUR')})`;
    } else {
      pmcEurEl.textContent = '';
    }

    const weight = Number(holding.weight) || 0;
    document.getElementById('drawerPortfolioWeight').textContent = `${weight.toFixed(1).replace('.', ',')}%`;

    // 2. Performance
    // Rendimento di oggi
    const perfDayEl = document.getElementById('drawerPerfDayPnl');
    perfDayEl.textContent = fmtCurrencySigned(dayPnlVal, curr);
    perfDayEl.className = `text-xs sm:text-sm font-bold block mt-0.5 ${dayPnlVal >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`;
    const perfDayPctEl = document.getElementById('drawerPerfDayPct');
    perfDayPctEl.textContent = fmtPercent(dayChgPct);
    perfDayPctEl.className = `text-[10px] font-semibold block mt-0.5 ${dayChgPct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`;

    // G/P non realizzato
    const unrealizedPnlNative = holding.unrealizedPnlNative !== undefined ? holding.unrealizedPnlNative : (mvNative - bvNative);
    const unrealizedPnlPctNative = holding.unrealizedPnlPercentNative !== undefined ? holding.unrealizedPnlPercentNative : (bvNative > 0 ? (unrealizedPnlNative / bvNative) * 100 : 0);

    const perfUnrealizedEl = document.getElementById('drawerPerfUnrealizedPnl');
    perfUnrealizedEl.textContent = fmtCurrencySigned(unrealizedPnlNative, curr);
    perfUnrealizedEl.className = `text-xs sm:text-sm font-bold block mt-0.5 ${unrealizedPnlNative >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`;
    const perfUnrealizedPctEl = document.getElementById('drawerPerfUnrealizedPct');
    perfUnrealizedPctEl.textContent = fmtPercent(unrealizedPnlPctNative);
    perfUnrealizedPctEl.className = `text-[10px] font-semibold block mt-0.5 ${unrealizedPnlPctNative >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`;

    // G/P realizzato
    const perfRealizedEl = document.getElementById('drawerPerfRealizedPnl');
    if (holding.realizedPnlNative && Math.abs(holding.realizedPnlNative) > 0.001) {
      perfRealizedEl.textContent = fmtCurrencySigned(holding.realizedPnlNative, curr);
      perfRealizedEl.className = `text-xs sm:text-sm font-bold block mt-0.5 ${holding.realizedPnlNative >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`;
    } else {
      perfRealizedEl.textContent = 'N/D';
      perfRealizedEl.className = 'text-xs sm:text-sm font-bold text-gray-400 block mt-0.5';
    }

    // Reddito (Dividendi)
    const incomeNative = holding.dividendsNative !== undefined ? holding.dividendsNative : (holding.dividends || 0);
    document.getElementById('drawerPerfIncome').textContent = fmtCurrency(incomeNative, curr);

    // Effetto cambio (sempre in EUR)
    const impliedFx = (holding.currentPriceNative && holding.currentPrice) ? (holding.currentPrice / holding.currentPriceNative) : 1.0;
    const fxImpact = holding.fxImpact !== undefined ? holding.fxImpact : (isNonEur ? ((holding.unrealizedPnl || 0) - (unrealizedPnlNative * impliedFx)) : 0);
    const fxEl = document.getElementById('drawerPerfFxImpact');
    fxEl.textContent = isNonEur ? fmtCurrencySigned(fxImpact, 'EUR') : '0,00 € (N/A)';
    fxEl.className = `text-xs sm:text-sm font-bold block mt-0.5 ${fxImpact >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`;

    // Rendimento da prezzo
    const priceReturnPct = holding.priceReturnPercent !== undefined ? holding.priceReturnPercent : (pmcNative > 0 ? ((priceNative - pmcNative) / pmcNative) * 100 : 0);
    const priceRetEl = document.getElementById('drawerPerfPriceReturn');
    priceRetEl.textContent = fmtPercent(priceReturnPct);
    priceRetEl.className = `text-xs sm:text-sm font-bold block mt-0.5 ${priceReturnPct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`;

    // G/P totale
    const perfTotalPnlEl = document.getElementById('drawerPerfTotalPnl');
    perfTotalPnlEl.textContent = fmtCurrencySigned(unrealizedPnlNative, curr);
    perfTotalPnlEl.className = `text-xs sm:text-sm font-bold block mt-0.5 ${unrealizedPnlNative >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`;
    const perfTotalPctEl = document.getElementById('drawerPerfTotalPct');
    perfTotalPctEl.textContent = fmtPercent(unrealizedPnlPctNative);
    perfTotalPctEl.className = `text-[10px] font-semibold block mt-0.5 ${unrealizedPnlPctNative >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`;

    // Rendimento totale
    const totalReturnNative = holding.totalReturnNative !== undefined ? holding.totalReturnNative : (unrealizedPnlNative + incomeNative);
    const totalReturnPctNative = holding.totalReturnPercentNative !== undefined ? holding.totalReturnPercentNative : (bvNative > 0 ? (totalReturnNative / bvNative) * 100 : 0);

    const perfTotalRetEl = document.getElementById('drawerPerfTotalReturn');
    perfTotalRetEl.textContent = fmtCurrencySigned(totalReturnNative, curr);
    perfTotalRetEl.className = `text-xs sm:text-sm font-bold block mt-0.5 ${totalReturnNative >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`;
    const perfTotalRetPctEl = document.getElementById('drawerPerfTotalReturnPct');
    perfTotalRetPctEl.textContent = fmtPercent(totalReturnPctNative);
    perfTotalRetPctEl.className = `text-[10px] font-semibold block mt-0.5 ${totalReturnPctNative >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`;

    // 3. Intervallo giornaliero
    const openP = holding.openPrice !== undefined && holding.openPrice > 0 ? holding.openPrice : priceNative;
    const closeP = holding.closePrice !== undefined && holding.closePrice > 0 ? holding.closePrice : priceNative;
    const highP = holding.highPrice !== undefined && holding.highPrice > 0 ? holding.highPrice : Math.max(openP, closeP);
    const lowP = holding.lowPrice !== undefined && holding.lowPrice > 0 ? holding.lowPrice : Math.min(openP, closeP);
    const adjCloseP = holding.previousClose !== undefined && holding.previousClose > 0 ? holding.previousClose : closeP;

    document.getElementById('drawerRangeOpen').textContent = fmtPrice(openP, curr);
    document.getElementById('drawerRangeClose').textContent = fmtPrice(closeP, curr);
    document.getElementById('drawerRangeHigh').textContent = fmtPrice(highP, curr);
    document.getElementById('drawerRangeLow').textContent = fmtPrice(lowP, curr);
    document.getElementById('drawerRangeAdjClose').textContent = fmtPrice(adjCloseP, curr);

    // 5. Tassonomia & Fondamentali
    document.getElementById('drawerSector').textContent = holding.sector || 'N/D';
    document.getElementById('drawerRegion').textContent = holding.region || holding.country || 'N/D';
    document.getElementById('drawerPE').textContent = holding.pe ? Number(holding.pe).toFixed(1) : 'N/D';
    document.getElementById('drawerDivYield').textContent = holding.dividendYield ? fmtPercent(holding.dividendYield) : '0,0%';

    // Cancel any in-flight fetches from a previously opened asset
    if (drawerAbortController) {
      try { drawerAbortController.abort(); } catch {}
    }
    drawerAbortController = new AbortController();
    const openSignal = drawerAbortController.signal;

    let txUrl = `/api/transactions?assetTicker=${encodeURIComponent(holding.ticker)}&limit=500`;
    if (portfolioId && portfolioId !== 'all') {
      txUrl += `&portfolioId=${encodeURIComponent(portfolioId)}`;
    }
    currentAssetTxPromise = fetch(txUrl, { signal: openSignal })
      .then(r => r.json())
      .then(d => (d && d.success && Array.isArray(d.transactions)) ? d.transactions : [])
      .catch(err => {
        if (err?.name === 'AbortError') throw err;
        return [];
      });

    // Load interactive chart and asset movements (sharing single transaction fetch)
    loadHistoricalChart(holding.ticker, '1Y', curr, portfolioId);
    activeMovementsFilter = 'ALL';
    const filterContainer = document.getElementById('drawerMovementsFilterBtns');
    if (filterContainer) {
      filterContainer.querySelectorAll('button[data-tx-filter]').forEach(b => {
        if (b.getAttribute('data-tx-filter') === 'ALL') {
          b.className = 'drawer-tx-filter-btn px-2 py-0.5 rounded text-[9px] font-mono font-bold bg-emerald-600 text-white shadow-2xs';
        } else {
          b.className = 'drawer-tx-filter-btn px-2 py-0.5 rounded text-[9px] font-mono font-semibold bg-gray-200/80 dark:bg-white/5 text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white';
        }
      });
    }
    loadAssetMovements(holding.ticker, portfolioId, curr);

    // Asynchronously fetch extra asset data from API if any daily values were fallback
    fetch(`/api/assets/${encodeURIComponent(holding.ticker)}`, { signal: openSignal })
      .then(res => res.json())
      .then(assetRes => {
        if (assetRes.success && assetRes.asset) {
          const a = assetRes.asset;
          if (a.openPrice) document.getElementById('drawerRangeOpen').textContent = fmtPrice(a.openPrice, curr);
          if (a.currentPrice) document.getElementById('drawerRangeClose').textContent = fmtPrice(a.currentPrice, curr);
          if (a.highPrice) document.getElementById('drawerRangeHigh').textContent = fmtPrice(a.highPrice, curr);
          if (a.lowPrice) document.getElementById('drawerRangeLow').textContent = fmtPrice(a.lowPrice, curr);
          if (a.previousClose) document.getElementById('drawerRangeAdjClose').textContent = fmtPrice(a.previousClose, curr);
          if (a.pe) document.getElementById('drawerPE').textContent = Number(a.pe).toFixed(1);
          if (a.dividendYield) document.getElementById('drawerDivYield').textContent = fmtPercent(a.dividendYield);
          if (a.sector) document.getElementById('drawerSector').textContent = a.sector;
          if (a.country || a.region) document.getElementById('drawerRegion').textContent = a.country || a.region;
          if (a.equityCategory !== undefined) {
            currentAssetData.equityCategory = a.equityCategory;
            currentAssetData.equityCategorySource = a.equityCategorySource || 'AUTO';
            updateDrawerEquityCategoryUI(currentAssetData);
          }

          const pmPrice = Number(a.preMarketPrice) || 0;
          if (pmPrice > 0) {
            const pmChgPct = Number(a.preMarketChangePercent) || 0;
            const pmSign = pmChgPct > 0 ? '+' : (pmChgPct < 0 ? '-' : '');
            const pmPctFormatted = `${pmSign}${Math.abs(pmChgPct).toFixed(1).replace('.', ',')}%`;
            const pmPriceFormatted = fmtPrice(pmPrice, curr);
            document.getElementById('drawerPreMarketText').textContent = `PRE: ${pmPriceFormatted} (${pmPctFormatted})`;
            document.getElementById('drawerPreMarketWrap').classList.remove('hidden');

            const sBadge = document.getElementById('drawerMarketStateBadge');
            sBadge.textContent = 'PRE-MKT';
            sBadge.className = 'px-2 py-0.5 rounded text-[10px] font-bold font-mono bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30';
            sBadge.classList.remove('hidden');
          }
        }
      })
      .catch(() => {});

    // Show backdrop & slide panel
    const backdrop = document.getElementById('asset-drawer-backdrop');
    const panel = document.getElementById('asset-drawer-panel');
    backdrop.classList.remove('hidden');
    document.body.classList.add('overflow-hidden');

    setTimeout(() => {
      panel.classList.remove('translate-x-full');
    }, 10);
  }

  window.AssetDrawer = {
    open
  };
})();
