/**
 * FolioTrack - Rebalancing Worksheet & Target Allocation Engine Client Script
 * Wealthfolio-style portfolio rebalancing, drift tracking, and interactive trade planning.
 */

(function () {
  'use strict';

  // --- STATE ---
  let state = {
    portfolioId: 'all',
    portfolioIds: null, // Array of explicit portfolio IDs when customized, or null for all included
    selectedTargetKey: 'classic_60_40', // 'preset:classic_60_40' or 'target:123'
    strategy: 'CASH_FIRST', // 'CASH_FIRST' or 'FULL_REBALANCE'
    scope: 'all', // 'all', 'AZIONARIO', 'OBBLIGAZIONARIO'
    addedCash: 0.0,
    toleranceBand: 2.0,
    allowFractional: false,
    minTradeSize: 25.0,
    cashBuffer: 0.0,
    portfolios: [],
    presets: [],
    customTargets: [],
    worksheet: null,
    targetName: '',
    portfolioName: 'Tutti i Portafogli',
    currency: 'EUR',
    macroChartInstance: null
  };

  // --- FORMATTERS ---
  const fmtEur = (v) => {
    const num = Math.round(Number(v) || 0);
    return '€ ' + num.toLocaleString('it-IT', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
  };

  const fmtEurSigned = (v) => {
    const num = Math.round(Number(v) || 0);
    const sign = num > 0 ? '+' : '';
    return `${sign}€ ` + num.toLocaleString('it-IT', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
  };

  const fmtPrice = (v) => {
    const num = Number(v) || 0;
    return '€ ' + num.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };

  const fmtPct = (v) => {
    const num = Number(v) || 0;
    return num.toFixed(2) + '%';
  };

  const fmtPctSigned = (v) => {
    const num = Number(v) || 0;
    const sign = num > 0 ? '+' : '';
    return `${sign}${num.toFixed(2)}%`;
  };

  const fmtQty = (q, allowDec = false) => {
    const num = Number(q) || 0;
    return allowDec
      ? num.toLocaleString('it-IT', { minimumFractionDigits: 0, maximumFractionDigits: 4 })
      : Math.round(num).toLocaleString('it-IT');
  };

  // --- TOAST HELPER ---
  function showToast(msg, type = 'success') {
    const existing = document.getElementById('rebalance-toast');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.id = 'rebalance-toast';
    const bg = type === 'success' ? 'bg-emerald-600' : (type === 'error' ? 'bg-rose-600' : 'bg-gray-800');
    toast.className = `fixed top-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl ${bg} text-white text-xs font-semibold shadow-xl backdrop-blur animate-fade-in font-sans flex items-center space-x-2`;
    toast.innerHTML = `<span>${msg}</span>`;
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 4000);
  }

  // --- INIT & DATA LOADING ---
  async function init() {
    setupEventListeners();
    await loadPortfolios();
    await loadTargets();

    await calculateWorksheet();
  }

  function isPortfolioIncludedByDefault(p) {
    return p && (p.include_in_totals === 1 || p.include_in_totals === null || p.include_in_totals === undefined);
  }

  function getSelectedPortfolioIds() {
    if (Array.isArray(state.portfolioIds)) {
      return state.portfolioIds;
    }
    const included = state.portfolios.filter(isPortfolioIncludedByDefault).map(p => Number(p.id));
    return included.length > 0 ? included : state.portfolios.map(p => Number(p.id));
  }

  function syncPortfolioSelectionState(selectedIds) {
    const cleanIds = [...new Set((selectedIds || []).map(id => parseInt(id, 10)).filter(n => !isNaN(n) && n > 0))];
    const defaultIncludedIds = state.portfolios.filter(isPortfolioIncludedByDefault).map(p => Number(p.id));
    const matchesDefaultAll = cleanIds.length > 0
      && cleanIds.length === defaultIncludedIds.length
      && defaultIncludedIds.every(id => cleanIds.includes(id));

    if (matchesDefaultAll) {
      state.portfolioId = 'all';
      state.portfolioIds = null;
      localStorage.setItem('foliotrack_rebalance_portfolios', 'all');
    } else if (cleanIds.length === 1) {
      state.portfolioId = String(cleanIds[0]);
      state.portfolioIds = cleanIds;
      localStorage.setItem('foliotrack_rebalance_portfolios', JSON.stringify(cleanIds));
    } else {
      state.portfolioId = cleanIds.length === 0 ? 'none' : 'custom';
      state.portfolioIds = cleanIds;
      localStorage.setItem('foliotrack_rebalance_portfolios', JSON.stringify(cleanIds));
    }

    renderPortfolioChecklist();
    updatePortfolioDropdownLabel();
  }

  async function loadPortfolios() {
    try {
      const res = await fetch('/api/portfolios');
      const data = await res.json();
      if (data && data.success && Array.isArray(data.portfolios)) {
        state.portfolios = data.portfolios;
        const validIdSet = new Set(state.portfolios.map(p => Number(p.id)));

        const urlParams = new URLSearchParams(window.location.search);
        const pParam = urlParams.get('portfolioId');
        if (pParam && pParam !== 'all') {
          const parsed = pParam.split(',').map(x => parseInt(x.trim(), 10)).filter(n => validIdSet.has(n));
          if (parsed.length > 0) {
            state.portfolioIds = parsed;
            state.portfolioId = parsed.length === 1 ? String(parsed[0]) : 'custom';
          }
        } else {
          const saved = localStorage.getItem('foliotrack_rebalance_portfolios');
          if (saved && saved !== 'all') {
            try {
              const parsed = JSON.parse(saved);
              if (Array.isArray(parsed)) {
                const validSaved = parsed.map(x => parseInt(x, 10)).filter(n => validIdSet.has(n));
                if (validSaved.length > 0) {
                  state.portfolioIds = validSaved;
                  state.portfolioId = validSaved.length === 1 ? String(validSaved[0]) : 'custom';
                }
              }
            } catch {}
          }
        }

        populatePortfolioSelects();
      }
    } catch (err) {
      console.warn('[Rebalance] Errore caricamento portafogli:', err);
    }
  }

  function updatePortfolioDropdownLabel() {
    const labelEl = document.getElementById('rebalancePortfolioDropdownLabel');
    const badgeEl = document.getElementById('rebalancePortfolioCountBadge');
    const selectedIds = getSelectedPortfolioIds();
    const selectedPorts = state.portfolios.filter(p => selectedIds.includes(Number(p.id)));

    if (labelEl) {
      if (selectedPorts.length === 0) {
        labelEl.textContent = 'Nessun portafoglio selezionato';
      } else if (state.portfolioId === 'all') {
        labelEl.textContent = 'Tutti i Portafogli (nei totali)';
      } else if (selectedPorts.length === state.portfolios.length && state.portfolios.length > 1) {
        labelEl.textContent = `Tutti i Portafogli (${selectedPorts.length})`;
      } else if (selectedPorts.length === 1) {
        labelEl.textContent = `${selectedPorts[0].name} (${fmtEur(selectedPorts[0].totalValue)})`;
      } else if (selectedPorts.length === 2) {
        labelEl.textContent = `${selectedPorts[0].name} + ${selectedPorts[1].name}`;
      } else {
        labelEl.textContent = `${selectedPorts.length} portafogli selezionati`;
      }
    }

    if (badgeEl) {
      if (selectedPorts.length === 0) {
        badgeEl.textContent = '0';
      } else if (state.portfolioId === 'all') {
        badgeEl.textContent = `${selectedPorts.length}/${state.portfolios.length}`;
      } else {
        badgeEl.textContent = `${selectedPorts.length} sel.`;
      }
    }
  }

  function renderPortfolioChecklist() {
    const listEl = document.getElementById('rebalancePortfolioChecklist');
    if (!listEl) return;
    const selectedSet = new Set(getSelectedPortfolioIds());

    listEl.innerHTML = state.portfolios.map((p) => {
      const pId = Number(p.id);
      const checked = selectedSet.has(pId);
      const isExcluded = !isPortfolioIncludedByDefault(p);
      return `
        <div class="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg hover:bg-gray-50 dark:hover:bg-white/5 transition text-xs font-mono">
          <label class="flex items-center space-x-2 min-w-0 flex-1 cursor-pointer select-none">
            <input type="checkbox" data-rebalance-portfolio-cb="${pId}" ${checked ? 'checked' : ''} class="w-3.5 h-3.5 rounded text-emerald-600 border-gray-300 dark:border-white/20 focus:ring-emerald-500 cursor-pointer shrink-0">
            <span class="truncate font-medium text-gray-800 dark:text-gray-200">${p.name}</span>
            ${isExcluded ? '<span class="text-[9px] px-1 rounded bg-gray-100 dark:bg-white/10 text-gray-400 shrink-0">escl.</span>' : ''}
          </label>
          <div class="flex items-center space-x-1.5 shrink-0">
            <span class="text-[10px] text-gray-400 tabular-nums">${fmtEur(p.totalValue)}</span>
            <button type="button" data-rebalance-portfolio-only="${pId}" class="px-1.5 py-0.5 rounded text-[9px] font-bold bg-gray-100 dark:bg-white/5 text-gray-500 hover:bg-emerald-600 hover:text-white transition cursor-pointer" title="Analizza solo ${p.name}">
              Solo
            </button>
          </div>
        </div>
      `;
    }).join('');
  }

  function populatePortfolioSelects() {
    renderPortfolioChecklist();
    updatePortfolioDropdownLabel();

    const modalSel = document.getElementById('targetModalPortfolio');
    if (modalSel) {
      const curVal = modalSel.value;
      modalSel.innerHTML = '<option value="">Globale (Tutti i Portafogli)</option>';
      state.portfolios.forEach((p) => {
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = `${p.name} (${fmtEur(p.totalValue)})`;
        modalSel.appendChild(opt);
      });
      if (curVal) modalSel.value = curVal;
    }
  }

  async function loadTargets() {
    try {
      const res = await fetch('/api/rebalancing/targets');
      const data = await res.json();
      if (data && data.success) {
        state.presets = data.presets || [];
        state.customTargets = data.targets || [];
        populateTargetSelect();
      }
    } catch (err) {
      console.warn('[Rebalance] Errore caricamento target:', err);
    }
  }

  function populateTargetSelect() {
    const sel = document.getElementById('rebalanceTargetSelect');
    if (!sel) return;

    sel.innerHTML = '';

    // Group presets into Categories vs Holdings
    const categoryPresets = state.presets.filter(p => p.type !== 'HOLDING');
    const holdingPresets = state.presets.filter(p => p.type === 'HOLDING');

    // 1. Single Holdings Group (All Holdings, Equal Weight)
    if (holdingPresets.length > 0) {
      const holdingGroup = document.createElement('optgroup');
      holdingGroup.label = '🏷️ Modelli per Singolo Titolo (Tutti i Titoli)';
      holdingPresets.forEach((p) => {
        const opt = document.createElement('option');
        opt.value = `preset:${p.id}`;
        opt.textContent = p.name;
        holdingGroup.appendChild(opt);
      });
      sel.appendChild(holdingGroup);
    }

    // 2. Category Presets Group (60/40, All Weather, etc.)
    if (categoryPresets.length > 0) {
      const presetGroup = document.createElement('optgroup');
      presetGroup.label = '📂 Modelli per Categoria (Macro Asset Class)';
      categoryPresets.forEach((p) => {
        const opt = document.createElement('option');
        opt.value = `preset:${p.id}`;
        opt.textContent = p.name;
        presetGroup.appendChild(opt);
      });
      sel.appendChild(presetGroup);
    }

    // 3. Custom Targets Group
    if (state.customTargets.length > 0) {
      const customGroup = document.createElement('optgroup');
      customGroup.label = '⭐ Modelli Personalizzati';
      state.customTargets.forEach((t) => {
        const opt = document.createElement('option');
        opt.value = `target:${t.id}`;
        opt.textContent = `${t.name} (±${t.toleranceBand}%)`;
        customGroup.appendChild(opt);
      });
      sel.appendChild(customGroup);
    }

    // Default or restore selection
    if (state.selectedTargetKey) {
      sel.value = state.selectedTargetKey.startsWith('preset:') || state.selectedTargetKey.startsWith('target:')
        ? state.selectedTargetKey
        : `preset:${state.selectedTargetKey}`;
    }
  }

  function updateModeButtons(targetType) {
    const isAssetClass = targetType === 'ASSET_CLASS';
    const activeClasses = ['bg-white', 'dark:bg-white/10', 'text-gray-900', 'dark:text-white', 'shadow-sm', 'font-bold'];
    const inactiveClasses = ['text-gray-500', 'hover:text-gray-900', 'dark:hover:text-white', 'font-normal'];

    document.querySelectorAll('#btnModeAssetClass').forEach((btn) => {
      if (isAssetClass) {
        btn.classList.add(...activeClasses);
        btn.classList.remove(...inactiveClasses);
      } else {
        btn.classList.remove(...activeClasses);
        btn.classList.add(...inactiveClasses);
      }
    });

    document.querySelectorAll('#btnModeHoldings').forEach((btn) => {
      if (!isAssetClass) {
        btn.classList.add(...activeClasses);
        btn.classList.remove(...inactiveClasses);
      } else {
        btn.classList.remove(...activeClasses);
        btn.classList.add(...inactiveClasses);
      }
    });
  }

  function buildRebalanceRequestPayload() {
    const targetKey = state.selectedTargetKey || 'preset:classic_60_40';
    let presetId = null;
    let targetId = null;

    if (targetKey.startsWith('preset:')) {
      presetId = targetKey.replace('preset:', '');
    } else if (targetKey.startsWith('target:')) {
      targetId = parseInt(targetKey.replace('target:', ''), 10);
    } else {
      presetId = targetKey;
    }

    return {
      portfolioId: state.portfolioId,
      portfolioIds: Array.isArray(state.portfolioIds) ? state.portfolioIds : null,
      presetId,
      targetId,
      strategy: state.strategy,
      scope: state.scope,
      addedCash: Number(state.addedCash) || 0.0,
      toleranceBand: Number(state.toleranceBand) || 2.0,
      allowFractional: Boolean(state.allowFractional),
      minTradeSize: Number(state.minTradeSize) || 25.0,
      cashBuffer: Number(state.cashBuffer) || 0.0
    };
  }

  // --- CALCULATION ---
  async function calculateWorksheet() {
    if (Array.isArray(state.portfolioIds) && state.portfolioIds.length === 0) {
      showToast('Seleziona almeno un portafoglio su cui effettuare l\'analisi di ribilanciamento.', 'info');
      return;
    }

    showLoading(true);
    const payload = buildRebalanceRequestPayload();

    try {
      const res = await fetch('/api/rebalancing/calculate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();

      if (data && data.success && data.worksheet) {
        state.worksheet = data.worksheet;
        state.targetName = data.targetName;
        state.portfolioName = data.portfolioName;
        state.currency = data.currency || 'EUR';

        updateModeButtons(data.worksheet.targetType);
        if (data.worksheet.macroAllocation) {
          renderMacroAllocation(data.worksheet.macroAllocation);
        }
        if (data.worksheet.bySector) {
          renderSectorAggregation(data.worksheet.bySector, data.worksheet.byRegion);
        }
        renderSummaryKpis(data.worksheet);
        renderWorksheetTable(data.worksheet);
        renderDriftChart(data.worksheet);
      } else {
        showToast(data.error || 'Errore durante il calcolo del ribilanciamento', 'error');
      }
    } catch (err) {
      console.error('[Rebalance] Errore API:', err);
      showToast('Errore di connessione durante il calcolo del ribilanciamento.', 'error');
    } finally {
      showLoading(false);
    }
  }

  function showLoading(isLoading) {
    const spinner = document.getElementById('rebalanceLoading');
    if (spinner) {
      spinner.classList.toggle('hidden', !isLoading);
    }
  }

  // --- RENDERING TOP MACRO ALLOCATION (Azionario, Obbligazionario, Liquidità, Oro) ---
  function renderMacroAllocation(macro) {
    if (!macro || !macro.categories) return;

    // 1. Center Total
    const centerEl = document.getElementById('macroChartCenterTotal');
    if (centerEl) centerEl.textContent = fmtEur(macro.totalValue);

    // 2. Azionario Card
    const valAz = document.getElementById('macroValAzionario');
    const pctAz = document.getElementById('macroPctAzionario');
    const countAz = document.getElementById('macroCountAzionario');
    if (valAz) valAz.textContent = fmtEur(macro.categories.AZIONARIO?.value || 0);
    if (pctAz) pctAz.textContent = `${(macro.categories.AZIONARIO?.weight || 0).toFixed(1)}%`;
    if (countAz) countAz.textContent = `${macro.categories.AZIONARIO?.holdingsCount || 0} titoli attivi`;

    // 3. Obbligazionario Card
    const valOb = document.getElementById('macroValObbligazionario');
    const pctOb = document.getElementById('macroPctObbligazionario');
    const countOb = document.getElementById('macroCountObbligazionario');
    if (valOb) valOb.textContent = fmtEur(macro.categories.OBBLIGAZIONARIO?.value || 0);
    if (pctOb) pctOb.textContent = `${(macro.categories.OBBLIGAZIONARIO?.weight || 0).toFixed(1)}%`;
    if (countOb) countOb.textContent = `${macro.categories.OBBLIGAZIONARIO?.holdingsCount || 0} titoli / depositi`;

    // 4. Liquidità Card
    const valLiq = document.getElementById('macroValLiquidita');
    const pctLiq = document.getElementById('macroPctLiquidita');
    const countLiq = document.getElementById('macroCountLiquidita');
    if (valLiq) valLiq.textContent = fmtEur(macro.categories.LIQUIDITA?.value || 0);
    if (pctLiq) pctLiq.textContent = `${(macro.categories.LIQUIDITA?.weight || 0).toFixed(1)}%`;
    if (countLiq) countLiq.textContent = `Cassa: ${fmtEur(macro.totalCashPool || 0)}`;

    // 5. Oro Card
    const valOro = document.getElementById('macroValOro');
    const pctOro = document.getElementById('macroPctOro');
    const countOro = document.getElementById('macroCountOro');
    if (valOro) valOro.textContent = fmtEur(macro.categories.ORO?.value || 0);
    if (pctOro) pctOro.textContent = `${(macro.categories.ORO?.weight || 0).toFixed(1)}%`;
    if (countOro) countOro.textContent = `${macro.categories.ORO?.holdingsCount || 0} ETC / metalli`;

    // 6. Highlight active Scope Pills
    const curScope = (state.scope || 'all').toUpperCase();
    document.querySelectorAll('.scope-pill-btn, [data-scope-btn]').forEach(btn => {
      const bScope = (btn.getAttribute('data-scope-btn') || 'all').toUpperCase();
      if (bScope === curScope) {
        btn.classList.add('bg-emerald-600', 'text-white', 'font-semibold', 'shadow-sm');
        btn.classList.remove('text-gray-600', 'dark:text-gray-400', 'text-gray-500');
      } else {
        btn.classList.remove('bg-emerald-600', 'text-white', 'shadow-sm');
        btn.classList.add('text-gray-600', 'dark:text-gray-400');
      }
    });

    // 7. Active Card Ring
    const cardAz = document.getElementById('cardMacroAzionario');
    const cardOb = document.getElementById('cardMacroObbligazionario');
    if (cardAz) {
      if (curScope === 'AZIONARIO') {
        cardAz.classList.add('ring-2', 'ring-blue-500', 'border-transparent');
      } else {
        cardAz.classList.remove('ring-2', 'ring-blue-500', 'border-transparent');
      }
    }
    if (cardOb) {
      if (curScope === 'OBBLIGAZIONARIO') {
        cardOb.classList.add('ring-2', 'ring-emerald-500', 'border-transparent');
      } else {
        cardOb.classList.remove('ring-2', 'ring-emerald-500', 'border-transparent');
      }
    }

    // 8. Chart.js Doughnut Chart
    const canvas = document.getElementById('macroAllocationChart');
    if (canvas && typeof Chart !== 'undefined') {
      const vals = [
        Number(macro.categories.AZIONARIO?.value) || 0,
        Number(macro.categories.OBBLIGAZIONARIO?.value) || 0,
        Number(macro.categories.LIQUIDITA?.value) || 0,
        Number(macro.categories.ORO?.value) || 0
      ];
      const total = vals.reduce((a, b) => a + b, 0);

      if (state.macroChartInstance) {
        state.macroChartInstance.data.datasets[0].data = vals;
        state.macroChartInstance.update();
      } else {
        state.macroChartInstance = new Chart(canvas, {
          type: 'doughnut',
          data: {
            labels: ['Azionario', 'Obbligazionario', 'Liquidità', 'Oro'],
            datasets: [{
              data: vals,
              backgroundColor: ['#3b82f6', '#10b981', '#06b6d4', '#f59e0b'],
              borderWidth: 2,
              borderColor: document.documentElement.classList.contains('dark') ? '#18181b' : '#ffffff',
              hoverOffset: 4
            }]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '72%',
            plugins: {
              legend: { display: false },
              tooltip: {
                callbacks: {
                  label: function(context) {
                    const label = context.label || '';
                    const val = context.raw || 0;
                    const pct = total > 0 ? ((val / total) * 100).toFixed(1) : '0.0';
                    return ` ${label}: € ${Math.round(val).toLocaleString('it-IT')} (${pct}%)`;
                  }
                }
              }
            }
          }
        });
      }
    }
  }

  // --- RENDERING SECTOR & REGION AGGREGATION ---
  function renderSectorAggregation(bySector, byRegion) {
    const secContainer = document.getElementById('sectorAggregationSection');
    const curScope = (state.scope || 'all').toUpperCase();

    if (curScope === 'OBBLIGAZIONARIO') {
      if (secContainer) secContainer.classList.add('hidden');
      return;
    } else {
      if (secContainer) secContainer.classList.remove('hidden');
    }

    const badgeEl = document.getElementById('equityHoldingsCountBadge');
    if (badgeEl && bySector) {
      const totalTitoli = bySector.sectors?.reduce((a, s) => a + s.holdingsCount, 0) || 0;
      badgeEl.textContent = `${totalTitoli} Titoli (${fmtEur(bySector.totalEquityValue)})`;
    }

    const sectorContainer = document.getElementById('sectorBreakdownContainer');
    if (sectorContainer && bySector && Array.isArray(bySector.sectors)) {
      if (bySector.sectors.length === 0) {
        sectorContainer.innerHTML = '<div class="text-xs text-gray-400 py-4 font-mono text-center">Nessun titolo azionario presente.</div>';
      } else {
        sectorContainer.innerHTML = bySector.sectors.map((s) => `
          <div class="p-2.5 rounded-xl bg-gray-50/80 dark:bg-white/[0.03] border border-gray-100 dark:border-white/5 space-y-1.5 hover:bg-gray-100/50 dark:hover:bg-white/[0.05] transition">
            <div class="flex items-center justify-between text-xs font-mono">
              <div class="flex items-center space-x-1.5 truncate">
                <span class="w-2 h-2 rounded-full bg-blue-500"></span>
                <span class="font-bold text-gray-900 dark:text-white truncate">${s.name}</span>
                <span class="text-[10px] text-gray-400">(${s.holdingsCount})</span>
              </div>
              <div class="flex items-center space-x-2">
                <span class="font-bold text-blue-600 dark:text-blue-400 font-mono">${s.weightInEquity.toFixed(1)}%</span>
                <span class="text-gray-400 text-[10px] font-mono">${fmtEur(s.value)}</span>
              </div>
            </div>
            <div class="w-full h-1.5 rounded-full bg-gray-200 dark:bg-white/10 overflow-hidden">
              <div class="h-full bg-blue-500 rounded-full transition-all duration-300" style="width: ${Math.min(100, s.weightInEquity)}%"></div>
            </div>
            <div class="flex items-center justify-between text-[10px] font-mono text-gray-400">
              <span>% su Portafoglio Totale: <strong class="text-gray-700 dark:text-gray-200">${s.weightInPortfolio.toFixed(1)}%</strong></span>
              <span class="truncate max-w-[220px] text-gray-500">${s.assets.slice(0, 3).map(a => a.ticker).join(', ')}${s.assets.length > 3 ? '...' : ''}</span>
            </div>
          </div>
        `).join('');
      }
    }

    const regionContainer = document.getElementById('regionBreakdownContainer');
    if (regionContainer && byRegion && Array.isArray(byRegion.regions)) {
      if (byRegion.regions.length === 0) {
        regionContainer.innerHTML = '<div class="text-xs text-gray-400 py-4 font-mono text-center">Nessuna area geografica presente.</div>';
      } else {
        regionContainer.innerHTML = byRegion.regions.map((r) => `
          <div class="p-2.5 rounded-xl bg-gray-50/80 dark:bg-white/[0.03] border border-gray-100 dark:border-white/5 flex items-center justify-between text-xs font-mono">
            <div>
              <div class="font-bold text-gray-900 dark:text-white flex items-center space-x-1">
                <span>🌍</span>
                <span class="truncate">${r.name}</span>
              </div>
              <div class="text-[10px] text-gray-400 mt-0.5">${fmtEur(r.value)} (${r.holdingsCount} titoli)</div>
            </div>
            <div class="text-right">
              <div class="font-bold text-indigo-600 dark:text-indigo-400">${r.weightInEquity.toFixed(1)}% <span class="text-[9px] text-gray-400">Azionario</span></div>
              <div class="text-[10px] text-gray-400">${r.weightInPortfolio.toFixed(1)}% <span class="text-[9px]">Totale</span></div>
            </div>
          </div>
        `).join('');
      }
    }
  }

  // --- ONLINE ENRICHMENT FOR EQUITIES ---
  async function enrichEquities() {
    const icon = document.getElementById('enrichEquitiesIcon');
    const btns = document.querySelectorAll('#btnEnrichEquities');
    btns.forEach(b => b.disabled = true);
    if (icon) icon.innerHTML = '<svg class="animate-spin h-3.5 w-3.5 inline" fill="none" viewBox="0 0 24 24"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path></svg>';

    try {
      showToast('🔍 Ricerca e associazione settore/area geografica in corso su Internet...', 'info');
      const res = await fetch('/api/rebalancing/enrich-equities', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force: false })
      });
      const data = await res.json();
      if (data && data.success) {
        showToast(`✅ ${data.message || 'Settori e aree geografiche verificati e aggiornati!'}`, 'success');
        await calculateWorksheet();
      } else {
        showToast(data.error || 'Errore durante l\'arricchimento dei titoli azionari.', 'error');
      }
    } catch (err) {
      console.error('[Enrichment Client Error]', err);
      showToast('Errore durante la connessione per l\'analisi settoriale.', 'error');
    } finally {
      btns.forEach(b => b.disabled = false);
      if (icon) icon.textContent = '🔍';
    }
  }

  // --- RENDERING KPIS ---
  function renderSummaryKpis(w) {
    // 1. Total Portfolio Value
    const totalValEl = document.getElementById('kpiTotalPortfolioValue');
    if (totalValEl) totalValEl.textContent = fmtEur(w.totalPortfolioValue);

    // 2. Available Cash & Injected Cash
    const cashEl = document.getElementById('kpiAvailableCash');
    if (cashEl) {
      cashEl.textContent = fmtEur(w.availableCash);
      const sub = document.getElementById('kpiAvailableCashSub');
      if (sub) {
        sub.textContent = w.addedCash > 0
          ? `(Inclusi +${fmtEur(w.addedCash)} versamento)`
          : `Liquidità netta disponibile`;
      }
    }

    // 3. Planned Orders (Buys / Sells)
    const ordersEl = document.getElementById('kpiTotalTrades');
    if (ordersEl) {
      const buys = fmtEur(w.totalBuys);
      const sells = fmtEur(w.totalSells);
      if (w.strategy === 'CASH_FIRST') {
        ordersEl.textContent = buys;
        const sub = document.getElementById('kpiTotalTradesSub');
        if (sub) sub.textContent = `${w.tradeCount} ordini di acquisto`;
      } else {
        ordersEl.textContent = `${buys} / ${sells}`;
        const sub = document.getElementById('kpiTotalTradesSub');
        if (sub) sub.textContent = `Acquisti: ${buys} | Vendite: ${sells}`;
      }
    }

    // 4. Funding Left (Cassa residua)
    const fundingEl = document.getElementById('kpiFundingLeft');
    if (fundingEl) {
      fundingEl.textContent = fmtEur(w.fundingLeft);
      fundingEl.className = `text-xl sm:text-2xl font-bold font-mono ${w.fundingLeft >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`;
    }

    // 5. Drift Improvement
    const driftEl = document.getElementById('kpiMaxDrift');
    if (driftEl) {
      driftEl.innerHTML = `
        <span class="text-rose-500 font-mono">${w.maxDriftBefore.toFixed(2)}%</span>
        <span class="text-gray-400 font-sans mx-1">➔</span>
        <span class="text-emerald-500 font-mono font-bold">${w.maxDriftAfter.toFixed(2)}%</span>
      `;
    }

    // 6. Target Coverage Badge
    const coverageEl = document.getElementById('kpiCoverage');
    if (coverageEl) {
      coverageEl.textContent = `${w.inBandAfter} di ${w.totalCategories} In Tolleranza (±${w.toleranceBand}%)`;
    }
  }

  // --- RENDERING WORKSHEET TABLE ---
  function renderWorksheetTable(w) {
    const tbody = document.getElementById('rebalanceWorksheetTbody');
    if (!tbody) return;

    if (!w.lines || w.lines.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="8" class="text-center py-10 text-gray-400 font-mono text-xs">
            Nessuna posizione trovata per il portafoglio o ambito selezionato.
          </td>
        </tr>
      `;
      return;
    }

    const isAssetClassMode = w.targetType === 'ASSET_CLASS';

    tbody.innerHTML = w.lines.map((line, idx) => {
      // Status badge
      let statusBadge = '';
      if (line.status === 'IN_BAND') {
        statusBadge = '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">In Tolleranza</span>';
      } else if (line.status === 'OVERWEIGHT') {
        statusBadge = '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">Sovrappesato</span>';
      } else {
        statusBadge = '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">Sottopesato</span>';
      }

      // Action badge
      let actionBadge = '';
      if (line.action === 'BUY') {
        actionBadge = '<span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-600 text-white shadow-sm">COMPRA</span>';
      } else if (line.action === 'SELL') {
        actionBadge = '<span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-600 text-white shadow-sm">VENDI</span>';
      } else {
        actionBadge = '<span class="px-2 py-0.5 rounded-md text-[10px] font-medium bg-gray-100 dark:bg-white/5 text-gray-500">HOLD</span>';
      }

      // Drift formatting
      const driftColor = line.driftPercent > 0
        ? 'text-amber-600 dark:text-amber-400'
        : (line.driftPercent < 0 ? 'text-blue-600 dark:text-blue-400' : 'text-gray-400');

      const projDriftColor = line.projectedInBand
        ? 'text-emerald-600 dark:text-emerald-400 font-bold'
        : (line.projectedDriftPercent > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-blue-600 dark:text-blue-400');

      // Presentation
      let col1Html = '';
      let col2Html = '';
      let colWeightHtml = '';

      if (isAssetClassMode || line.isAssetClass) {
        const count = line.holdingCount || (line.categoryHoldings ? line.categoryHoldings.length : 0);
        col1Html = `
          <div>
            <div class="flex items-center space-x-2">
              <span class="font-bold text-gray-900 dark:text-white text-xs sm:text-sm">${line.name}</span>
              <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">${count} titoli</span>
            </div>
            ${count > 0 ? `
              <button type="button" class="btn-toggle-cat-detail text-[11px] text-emerald-600 hover:text-emerald-500 font-sans mt-0.5 flex items-center space-x-1 cursor-pointer focus:outline-none" data-cat-idx="${idx}">
                <span class="cat-toggle-label">Mostra dettagli titoli (${count}) ▾</span>
              </button>
            ` : `<div class="text-[10px] text-gray-400 font-mono mt-0.5">Nessun titolo attivo</div>`}
          </div>
        `;

        col2Html = `
          <div class="font-bold text-gray-900 dark:text-white">${fmtEur(line.currentValue)}</div>
          <div class="text-[11px] text-gray-500">${count} posizioni</div>
        `;

        colWeightHtml = `
          <td class="px-4 py-3 whitespace-nowrap text-right font-mono">
            <div class="font-bold text-gray-900 dark:text-white text-sm">${fmtPct(line.currentPercent)}</div>
            <div class="text-[10px] text-gray-400 font-mono">su portafoglio</div>
          </td>
        `;
      } else {
        col1Html = `
          <div>
            <div class="flex items-center space-x-1.5 flex-wrap gap-1">
              <span class="font-bold text-gray-900 dark:text-white font-mono text-xs sm:text-sm">${line.ticker}</span>
              ${line.sector ? `<span class="px-1.5 py-0.5 rounded text-[9px] font-mono bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">${line.sector}</span>` : ''}
              ${line.region ? `<span class="px-1.5 py-0.5 rounded text-[9px] font-mono bg-gray-500/10 text-gray-500 dark:text-gray-400 border border-gray-500/20">${line.region}</span>` : ''}
            </div>
            <div class="text-gray-400 text-[11px] font-sans truncate max-w-[200px]" title="${line.name}">${line.name}</div>
            <div class="text-[10px] text-gray-400 font-mono mt-0.5">Prezzo: ${fmtPrice(line.currentPrice)}</div>
          </div>
        `;

        col2Html = `
          <div class="font-bold text-gray-900 dark:text-white">${fmtEur(line.currentValue)}</div>
          <div class="text-[11px] text-gray-500">${fmtQty(line.currentQuantity, w.allowFractional)} quote</div>
        `;

        colWeightHtml = `
          <td class="px-4 py-3 whitespace-nowrap text-right font-mono">
            <div class="font-bold text-gray-900 dark:text-white text-sm">${fmtPct(line.weightInPortfolio || line.currentPercent)}</div>
            <div class="text-[10px] text-indigo-600 dark:text-indigo-400 font-semibold" title="Peso all'interno della macro-classe o ambito">
              ${fmtPct(line.weightInClass || line.currentPercent)} ambito
            </div>
          </td>
        `;
      }

      let html = `
        <tr class="hover:bg-gray-50/70 dark:hover:bg-white/5 transition border-b border-gray-100 dark:border-white/5 text-xs font-mono" data-line-index="${idx}">
          <!-- 1. Category / Ticker -->
          <td class="px-4 py-3 whitespace-nowrap">
            ${col1Html}
          </td>

          <!-- 2. Current State (Valore & Quote) -->
          <td class="px-4 py-3 whitespace-nowrap text-right">
            ${col2Html}
          </td>

          <!-- 3. % di Possesso (Totale + Ambito) -->
          ${colWeightHtml}

          <!-- 4. Target Weight -->
          <td class="px-4 py-3 whitespace-nowrap text-center">
            <span class="font-bold text-base text-gray-900 dark:text-white font-mono">${fmtPct(line.targetPercent)}</span>
            <div class="text-[10px] text-gray-400">Target: ${fmtEur(line.targetValue)}</div>
          </td>

          <!-- 5. Drift (Scostamento) -->
          <td class="px-4 py-3 whitespace-nowrap text-right">
            <div class="font-bold ${driftColor} text-sm">${fmtPctSigned(line.driftPercent)}</div>
            <div class="text-[10px] text-gray-400">${fmtEurSigned(line.driftValue)}</div>
            <div class="mt-1">${statusBadge}</div>
          </td>

          <!-- 6. Proposed Action -->
          <td class="px-4 py-3 whitespace-nowrap text-center">
            ${actionBadge}
          </td>

          <!-- 7. Interactive Order Quantity & Amount -->
          <td class="px-4 py-3 whitespace-nowrap">
            <div class="flex items-center justify-center space-x-1">
              <button type="button" class="btn-qty-minus p-1 rounded-md bg-gray-100 hover:bg-gray-200 dark:bg-white/10 dark:hover:bg-white/20 text-gray-700 dark:text-gray-300 font-bold leading-none w-6 h-6 flex items-center justify-center text-xs cursor-pointer" data-idx="${idx}">-</button>
              <input type="number" step="${w.allowFractional ? '0.01' : '1'}" min="0" value="${line.suggestedQuantity}" 
                class="input-qty w-16 px-1.5 py-1 text-center rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-[#141416] text-xs font-mono font-bold text-gray-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500" data-idx="${idx}">
              <button type="button" class="btn-qty-plus p-1 rounded-md bg-gray-100 hover:bg-gray-200 dark:bg-white/10 dark:hover:bg-white/20 text-gray-700 dark:text-gray-300 font-bold leading-none w-6 h-6 flex items-center justify-center text-xs cursor-pointer" data-idx="${idx}">+</button>
            </div>
            <div class="text-center text-[10px] text-gray-400 mt-1 font-mono">
              Tot: <span class="line-order-amount font-bold text-gray-800 dark:text-gray-200">${fmtEur(line.suggestedAmount)}</span>
            </div>
          </td>

          <!-- 8. Projected Outcome (Valore & Peso Previsto) -->
          <td class="px-4 py-3 whitespace-nowrap text-right">
            <div class="font-bold text-gray-900 dark:text-white line-proj-val">${fmtEur(line.projectedValue)}</div>
            <div class="text-[11px] font-semibold ${projDriftColor}">
              <span class="line-proj-pct">${fmtPct(line.projectedPercent)}</span>
              (<span class="line-proj-drift">${fmtPctSigned(line.projectedDriftPercent)}</span>)
            </div>
          </td>
        </tr>
      `;

      // Collapsible category holdings table
      if (isAssetClassMode || line.isAssetClass) {
        const holdingsList = line.categoryHoldings || [];
        html += `
          <tr id="cat-detail-${idx}" class="cat-detail-row hidden bg-gray-50/50 dark:bg-white/[0.02] border-b border-gray-100 dark:border-white/5">
            <td colspan="8" class="px-4 py-3">
              <div class="p-3 rounded-xl bg-white dark:bg-[#141416] border border-gray-200/70 dark:border-white/10 shadow-inner">
                <div class="text-[11px] font-bold text-gray-700 dark:text-gray-300 font-mono mb-2 flex items-center justify-between">
                  <span>Dettaglio Titoli per "${line.name}" (${holdingsList.length} titoli)</span>
                  <span class="text-gray-400 font-normal">Quota categoria: ${fmtPct(line.currentPercent)} (${fmtEur(line.currentValue)})</span>
                </div>
                ${holdingsList.length > 0 ? `
                  <div class="overflow-x-auto">
                    <table class="w-full text-left text-[11px] font-mono">
                      <thead>
                        <tr class="text-gray-400 uppercase text-[9px] border-b border-gray-100 dark:border-white/5">
                          <th class="py-1 px-2">Ticker / Nome</th>
                          <th class="py-1 px-2">Settore & Area</th>
                          <th class="py-1 px-2 text-right">Quantità</th>
                          <th class="py-1 px-2 text-right">Prezzo</th>
                          <th class="py-1 px-2 text-right">Controvalore</th>
                          <th class="py-1 px-2 text-right">% Portafoglio</th>
                          <th class="py-1 px-2 text-right">% Categoria</th>
                        </tr>
                      </thead>
                      <tbody class="divide-y divide-gray-100 dark:divide-white/5">
                        ${holdingsList.map(h => `
                          <tr class="hover:bg-gray-50 dark:hover:bg-white/5">
                            <td class="py-1.5 px-2">
                              <span class="font-bold text-gray-900 dark:text-white">${h.ticker}</span>
                              <div class="text-gray-400 font-sans text-[10px] truncate max-w-[150px]">${h.name}</div>
                            </td>
                            <td class="py-1.5 px-2">
                              <div class="text-[10px] font-mono text-gray-700 dark:text-gray-300">${h.sector || 'N/D'}</div>
                              <div class="text-[9px] text-gray-400">${h.region || ''} ${h.country ? `(${h.country})` : ''}</div>
                            </td>
                            <td class="py-1.5 px-2 text-right">${fmtQty(h.quantity, true)}</td>
                            <td class="py-1.5 px-2 text-right">${fmtPrice(h.currentPrice)}</td>
                            <td class="py-1.5 px-2 text-right font-bold text-gray-900 dark:text-white">${fmtEur(h.marketValue)}</td>
                            <td class="py-1.5 px-2 text-right font-mono font-semibold text-gray-900 dark:text-white">${fmtPct(h.weightInPortfolio || h.weight)}</td>
                            <td class="py-1.5 px-2 text-right font-mono font-bold text-indigo-600 dark:text-indigo-400">${fmtPct(h.weightInClass || h.weight)}</td>
                          </tr>
                        `).join('')}
                      </tbody>
                    </table>
                  </div>
                ` : `
                  <div class="text-gray-400 text-xs py-2 italic font-sans">Nessun titolo attualmente presente in questa categoria.</div>
                `}
              </div>
            </td>
          </tr>
        `;
      }

      return html;
    }).join('');

    // Attach interactive listeners for quantity tweaking
    tbody.querySelectorAll('.btn-qty-minus').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.getAttribute('data-idx'), 10);
        updateLineQuantity(idx, -1);
      });
    });

    tbody.querySelectorAll('.btn-qty-plus').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.getAttribute('data-idx'), 10);
        updateLineQuantity(idx, 1);
      });
    });

    tbody.querySelectorAll('.input-qty').forEach((inp) => {
      inp.addEventListener('input', () => {
        const idx = parseInt(inp.getAttribute('data-idx'), 10);
        const val = parseFloat(inp.value) || 0;
        setLineQuantity(idx, val);
      });
    });

    // Toggle category detail accordion
    tbody.querySelectorAll('.btn-toggle-cat-detail').forEach((btn) => {
      btn.addEventListener('click', () => {
        const catIdx = btn.getAttribute('data-cat-idx');
        const detailRow = document.getElementById(`cat-detail-${catIdx}`);
        const label = btn.querySelector('.cat-toggle-label');
        if (detailRow) {
          const isHidden = detailRow.classList.contains('hidden');
          detailRow.classList.toggle('hidden');
          if (label) {
            const count = state.worksheet?.lines[catIdx]?.holdingCount || 0;
            label.textContent = isHidden ? `Nascondi titoli (${count}) ▴` : `Mostra titoli (${count}) ▾`;
          }
        }
      });
    });
  }

  // Interactive quantity adjustment on worksheet line
  function updateLineQuantity(idx, delta) {
    if (!state.worksheet || !state.worksheet.lines[idx]) return;
    const line = state.worksheet.lines[idx];
    const currentQty = Number(line.suggestedQuantity) || 0;
    const newQty = Math.max(0, currentQty + delta);
    setLineQuantity(idx, newQty);
  }

  function setLineQuantity(idx, newQty) {
    if (!state.worksheet || !state.worksheet.lines[idx]) return;
    const line = state.worksheet.lines[idx];
    line.suggestedQuantity = newQty;
    line.suggestedAmount = newQty * line.currentPrice;

    // Recalculate action
    if (newQty <= 0) {
      line.action = 'HOLD';
    } else if (line.action === 'HOLD') {
      line.action = line.driftPercent < 0 ? 'BUY' : 'SELL';
    }

    // Recalculate projected values
    const isCat = Boolean(line.isAssetClass || (state.worksheet && state.worksheet.targetType === 'ASSET_CLASS'));
    if (isCat) {
      const orderAmt = line.action === 'BUY'
        ? line.suggestedAmount
        : (line.action === 'SELL' ? -line.suggestedAmount : 0.0);
      line.projectedValue = Math.max(0, line.currentValue + orderAmt);
      line.projectedQuantity = line.currentQuantity;
    } else {
      const qtyChange = line.action === 'BUY'
        ? line.suggestedQuantity
        : (line.action === 'SELL' ? -line.suggestedQuantity : 0.0);
      line.projectedQuantity = Math.max(0, line.currentQuantity + qtyChange);
      line.projectedValue = line.projectedQuantity * line.currentPrice;
    }

    // Recalculate total buys / sells and funding left
    let totalBuys = 0.0;
    let totalSells = 0.0;
    for (const l of state.worksheet.lines) {
      if (l.action === 'BUY') totalBuys += Number(l.suggestedAmount) || 0;
      if (l.action === 'SELL') totalSells += Number(l.suggestedAmount) || 0;
    }

    state.worksheet.totalBuys = totalBuys;
    state.worksheet.totalSells = totalSells;
    state.worksheet.fundingLeft = (state.worksheet.currentCash + state.worksheet.addedCash - totalBuys + totalSells);

    const totalVal = state.worksheet.totalPortfolioValue;
    for (const l of state.worksheet.lines) {
      l.projectedPercent = totalVal > 0 ? (l.projectedValue / totalVal) * 100 : 0;
      l.projectedDriftPercent = l.projectedPercent - l.targetPercent;
      l.projectedInBand = Math.abs(l.projectedDriftPercent) <= state.worksheet.toleranceBand;
    }

    state.worksheet.maxDriftAfter = state.worksheet.lines.reduce((max, l) => Math.max(max, Math.abs(l.projectedDriftPercent)), 0);
    state.worksheet.inBandAfter = state.worksheet.lines.filter(l => l.projectedInBand).length;

    // Update UI elements in-place without losing input focus
    renderSummaryKpis(state.worksheet);

    const tr = document.querySelector(`tr[data-line-index="${idx}"]`);
    if (tr) {
      const inp = tr.querySelector('.input-qty');
      if (inp && parseFloat(inp.value) !== newQty) inp.value = newQty;

      const amtEl = tr.querySelector('.line-order-amount');
      if (amtEl) amtEl.textContent = fmtEur(line.suggestedAmount);

      const valEl = tr.querySelector('.line-proj-val');
      if (valEl) valEl.textContent = fmtEur(line.projectedValue);

      const pctEl = tr.querySelector('.line-proj-pct');
      if (pctEl) pctEl.textContent = fmtPct(line.projectedPercent);

      const driftEl = tr.querySelector('.line-proj-drift');
      if (driftEl) driftEl.textContent = fmtPctSigned(line.projectedDriftPercent);
    }
  }

  // --- DRIFT VISUAL CHART (Mini Bars) ---
  function renderDriftChart(w) {
    const container = document.getElementById('rebalanceDriftChartContainer');
    if (!container) return;

    if (!w.lines || w.lines.length === 0) {
      container.innerHTML = '';
      return;
    }

    container.innerHTML = `
      <div class="space-y-2">
        ${w.lines.map((l) => {
          const curPct = Math.min(100, Math.max(0, l.currentPercent));
          const targetPct = Math.min(100, Math.max(0, l.targetPercent));
          const projPct = Math.min(100, Math.max(0, l.projectedPercent));

          return `
            <div class="space-y-1">
              <div class="flex items-center justify-between text-[11px] font-mono">
                <span class="font-bold text-gray-900 dark:text-white truncate">${l.isAssetClass ? l.name : l.ticker}</span>
                <span class="text-gray-400">Attuale: <strong class="text-gray-700 dark:text-gray-200">${curPct.toFixed(1)}%</strong> ➔ Previsto: <strong class="text-emerald-500">${projPct.toFixed(1)}%</strong> (Target: ${targetPct.toFixed(1)}%)</span>
              </div>
              <div class="relative w-full h-3 rounded-full bg-gray-100 dark:bg-white/5 overflow-hidden">
                <!-- Target Marker Line -->
                <div class="absolute top-0 bottom-0 w-0.5 bg-gray-900 dark:bg-white z-20 shadow-sm" style="left: ${targetPct}%" title="Target: ${targetPct.toFixed(1)}%"></div>
                <!-- Current Bar -->
                <div class="absolute top-0 bottom-0 left-0 bg-gray-400/30 rounded-full z-10" style="width: ${curPct}%"></div>
                <!-- Projected Bar -->
                <div class="absolute top-0 bottom-0 left-0 bg-emerald-500/80 rounded-full transition-all duration-300" style="width: ${projPct}%"></div>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  // --- ACTIONS: CLIPBOARD, CSV, APPLY ---
  async function copyOrdersToClipboard() {
    if (!state.worksheet) return;
    try {
      const res = await fetch('/api/rebalancing/calculate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildRebalanceRequestPayload())
      });
      const data = await res.json();
      if (data && data.clipboardText) {
        await navigator.clipboard.writeText(data.clipboardText);
        showToast('📋 Lista ordini copiata negli appunti! Pronta da incollare nel tuo broker.', 'success');
      }
    } catch (err) {
      console.error('[Rebalance Copy Error]', err);
      showToast('Impossibile copiare negli appunti.', 'error');
    }
  }

  async function exportCsv() {
    if (!state.worksheet) return;
    try {
      const res = await fetch('/api/rebalancing/export-csv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          worksheet: state.worksheet,
          portfolioName: state.portfolioName
        })
      });

      if (!res.ok) throw new Error('Download CSV fallito.');
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `rebalancing-worksheet-${new Date().toISOString().split('T')[0]}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      showToast('📥 Foglio di rebalancing esportato in CSV con successo.', 'success');
    } catch (err) {
      showToast('Errore durante l\'esportazione del file CSV.', 'error');
    }
  }

  function getSingleApplyPortfolioId() {
    if (Array.isArray(state.portfolioIds)) {
      return state.portfolioIds.length === 1 ? String(state.portfolioIds[0]) : null;
    }
    return (state.portfolioId && state.portfolioId !== 'all' && state.portfolioId !== 'custom' && state.portfolioId !== 'none')
      ? String(state.portfolioId)
      : null;
  }

  function openApplyModal() {
    if (!state.worksheet) return;
    const singlePId = getSingleApplyPortfolioId();
    if (!singlePId) {
      showToast('Seleziona un singolo portafoglio per poter applicare direttamente gli ordini.', 'error');
      return;
    }

    const trades = state.worksheet.lines.filter(l => (l.action === 'BUY' || l.action === 'SELL') && l.suggestedQuantity > 0);
    if (trades.length === 0) {
      showToast('Nessun ordine BUY o SELL presente da applicare.', 'info');
      return;
    }

    const modal = document.getElementById('applyTradesModal');
    const listEl = document.getElementById('applyTradesList');
    if (!modal || !listEl) return;

    listEl.innerHTML = trades.map((t) => {
      const isBuy = t.action === 'BUY';
      return `
        <div class="flex items-center justify-between p-3 rounded-xl bg-gray-50 dark:bg-white/5 border border-gray-100 dark:border-white/5 text-xs font-mono">
          <div class="flex items-center space-x-2">
            <span class="px-2 py-0.5 rounded font-bold text-[10px] ${isBuy ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'}">
              ${t.action}
            </span>
            <span class="font-bold text-gray-900 dark:text-white">${t.ticker}</span>
          </div>
          <div class="text-right">
            <span class="font-bold text-gray-900 dark:text-white">${fmtQty(t.suggestedQuantity, state.worksheet.allowFractional)} quote</span>
            <span class="text-gray-400 block text-[11px]">${fmtEur(t.suggestedAmount)}</span>
          </div>
        </div>
      `;
    }).join('');

    modal.classList.remove('hidden');
  }

  async function confirmApplyTrades() {
    const singlePId = getSingleApplyPortfolioId();
    if (!state.worksheet || !singlePId) return;
    const trades = state.worksheet.lines.filter(l => (l.action === 'BUY' || l.action === 'SELL') && l.suggestedQuantity > 0);

    const btn = document.getElementById('btnConfirmApplyTrades');
    if (btn) btn.disabled = true;

    try {
      const res = await fetch('/api/rebalancing/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          portfolioId: singlePId,
          orders: trades.map(t => ({
            ticker: t.ticker,
            action: t.action,
            quantity: t.suggestedQuantity,
            price: t.currentPrice
          })),
          note: `Ribilanciamento Wealthfolio: ${state.targetName}`
        })
      });

      const data = await res.json();
      if (data && data.success) {
        showToast(`✅ ${data.appliedCount} transazioni registrate con successo!`, 'success');
        document.getElementById('applyTradesModal')?.classList.add('hidden');
        await calculateWorksheet();
      } else {
        showToast(data.error || 'Errore durante la registrazione delle transazioni.', 'error');
      }
    } catch (err) {
      showToast('Errore di comunicazione con il server.', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // --- TARGET ALLOCATION MODAL (CREATE / EDIT) ---
  let modalAllocations = [];

  function openCreateTargetModal() {
    modalAllocations = [
      { id: 'EQUITY', label: 'Azioni (Equity)', targetPercent: 60.0 },
      { id: 'BOND', label: 'Obbligazioni (Bond)', targetPercent: 30.0 },
      { id: 'CASH', label: 'Liquidità (Cash)', targetPercent: 10.0 }
    ];

    document.getElementById('targetModalTitle').textContent = 'Nuovo Modello di Allocazione';
    document.getElementById('targetModalName').value = '';
    document.getElementById('targetModalTolerance').value = '2.0';
    document.getElementById('targetModalMode').value = 'CASH_FIRST';
    document.getElementById('targetModalPortfolio').value = '';

    renderModalAllocations();
    document.getElementById('targetModal').classList.remove('hidden');
  }

  function renderModalAllocations() {
    const list = document.getElementById('targetModalAllocationsList');
    if (!list) return;

    list.innerHTML = modalAllocations.map((a, i) => `
      <div class="flex items-center space-x-2 p-2 rounded-xl bg-gray-50 dark:bg-white/5 border border-gray-100 dark:border-white/5">
        <input type="text" value="${a.label || a.id}" placeholder="Es. Azioni Mondiali o SWDA" 
          class="flex-1 px-3 py-1.5 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-[#141416] text-xs font-medium text-gray-900 dark:text-white"
          onchange="window.RebalancePage.updateModalItem(${i}, 'label', this.value)">
        
        <div class="flex items-center space-x-1">
          <input type="number" step="0.5" min="0" max="100" value="${a.targetPercent}" 
            class="w-16 px-2 py-1.5 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-[#141416] text-xs font-mono font-bold text-center text-gray-900 dark:text-white"
            oninput="window.RebalancePage.updateModalItem(${i}, 'targetPercent', parseFloat(this.value) || 0)">
          <span class="text-xs text-gray-400 font-mono">%</span>
        </div>

        <button type="button" onclick="window.RebalancePage.removeModalItem(${i})" class="p-1 text-gray-400 hover:text-red-500 rounded-lg">✕</button>
      </div>
    `).join('');

    updateModalSum();
  }

  function updateModalSum() {
    const sum = modalAllocations.reduce((acc, a) => acc + (Number(a.targetPercent) || 0), 0);
    const sumEl = document.getElementById('targetModalSum');
    const barEl = document.getElementById('targetModalSumBar');
    const saveBtn = document.getElementById('btnSaveTargetModal');

    if (sumEl) sumEl.textContent = `${sum.toFixed(1)}%`;
    if (barEl) {
      barEl.style.width = `${Math.min(100, sum)}%`;
      if (Math.abs(sum - 100) < 0.1) {
        barEl.className = 'h-full bg-emerald-500 transition-all';
        sumEl.className = 'font-mono font-bold text-emerald-500';
        if (saveBtn) saveBtn.disabled = false;
      } else {
        barEl.className = 'h-full bg-amber-500 transition-all';
        sumEl.className = 'font-mono font-bold text-amber-500';
        if (saveBtn) saveBtn.disabled = true;
      }
    }
  }

  function addModalItem() {
    modalAllocations.push({ id: 'NEW_ASSET', label: 'Nuova Categoria / Ticker', targetPercent: 0.0 });
    renderModalAllocations();
  }

  function removeModalItem(i) {
    if (modalAllocations.length <= 1) return;
    modalAllocations.splice(i, 1);
    renderModalAllocations();
  }

  function updateModalItem(i, field, val) {
    if (!modalAllocations[i]) return;
    modalAllocations[i][field] = val;
    if (field === 'label' && (!modalAllocations[i].id || modalAllocations[i].id === 'NEW_ASSET')) {
      modalAllocations[i].id = String(val).toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    }
    updateModalSum();
  }

  async function saveTargetModal() {
    const name = document.getElementById('targetModalName')?.value.trim();
    if (!name) {
      showToast('Inserisci un nome per il modello di allocazione.', 'error');
      return;
    }

    const toleranceBand = parseFloat(document.getElementById('targetModalTolerance')?.value) || 2.0;
    const rebalanceMode = document.getElementById('targetModalMode')?.value || 'CASH_FIRST';
    const portfolioId = document.getElementById('targetModalPortfolio')?.value || null;

    try {
      const res = await fetch('/api/rebalancing/targets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          portfolioId,
          name,
          type: 'ASSET_CLASS',
          toleranceBand,
          rebalanceMode,
          allocations: modalAllocations
        })
      });

      const data = await res.json();
      if (data && data.success) {
        showToast('Modello di allocazione salvato con successo!', 'success');
        document.getElementById('targetModal')?.classList.add('hidden');
        await loadTargets();
        state.selectedTargetKey = `target:${data.target.id}`;
        populateTargetSelect();
        await calculateWorksheet();
      } else {
        showToast(data.error || 'Errore durante il salvataggio del modello.', 'error');
      }
    } catch (err) {
      showToast('Errore di connessione durante il salvataggio.', 'error');
    }
  }

  // --- EVENT LISTENERS ---
  function setupEventListeners() {
    // Multi-portfolio picker dropdown
    const pickerCont = document.getElementById('rebalancePortfolioPickerContainer');
    const pickerBtn = document.getElementById('rebalancePortfolioDropdownBtn');
    const pickerPanel = document.getElementById('rebalancePortfolioDropdownPanel');
    const pickerChevron = document.getElementById('rebalancePortfolioChevron');
    let calcDebounceTimer = null;

    const closePortfolioPanel = () => {
      if (pickerPanel) pickerPanel.classList.add('hidden');
      if (pickerChevron) pickerChevron.classList.remove('rotate-180');
    };

    if (pickerBtn && pickerPanel) {
      pickerBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const isHidden = pickerPanel.classList.toggle('hidden');
        if (pickerChevron) pickerChevron.classList.toggle('rotate-180', !isHidden);
      });

      pickerPanel.addEventListener('click', (e) => {
        const presetBtn = e.target.closest('[data-rebalance-preset]');
        if (presetBtn) {
          const preset = presetBtn.getAttribute('data-rebalance-preset');
          if (preset === 'included') {
            syncPortfolioSelectionState(state.portfolios.filter(isPortfolioIncludedByDefault).map(p => Number(p.id)));
          } else if (preset === 'all') {
            syncPortfolioSelectionState(state.portfolios.map(p => Number(p.id)));
          } else if (preset === 'none') {
            syncPortfolioSelectionState([]);
            return;
          }
          clearTimeout(calcDebounceTimer);
          calculateWorksheet();
          return;
        }

        const onlyBtn = e.target.closest('[data-rebalance-portfolio-only]');
        if (onlyBtn) {
          const pId = parseInt(onlyBtn.getAttribute('data-rebalance-portfolio-only'), 10);
          if (!isNaN(pId)) {
            syncPortfolioSelectionState([pId]);
            closePortfolioPanel();
            clearTimeout(calcDebounceTimer);
            calculateWorksheet();
          }
        }
      });

      pickerPanel.addEventListener('change', (e) => {
        const cb = e.target.closest('[data-rebalance-portfolio-cb]');
        if (!cb) return;
        const checkedIds = Array.from(pickerPanel.querySelectorAll('[data-rebalance-portfolio-cb]:checked'))
          .map(el => parseInt(el.getAttribute('data-rebalance-portfolio-cb'), 10))
          .filter(n => !isNaN(n));
        syncPortfolioSelectionState(checkedIds);
        clearTimeout(calcDebounceTimer);
        if (checkedIds.length > 0) {
          calcDebounceTimer = setTimeout(() => calculateWorksheet(), 150);
        }
      });

      document.addEventListener('click', (e) => {
        if (pickerCont && !pickerCont.contains(e.target)) {
          closePortfolioPanel();
        }
      });
    }

    // Target change
    document.getElementById('rebalanceTargetSelect')?.addEventListener('change', (e) => {
      state.selectedTargetKey = e.target.value;
      calculateWorksheet();
    });

    // Mode Switcher buttons (Asset Class vs Holdings)
    const handleModeSwitch = (mode) => {
      if (mode === 'ASSET_CLASS') {
        const isCurrentlyAssetClass = state.worksheet && state.worksheet.targetType === 'ASSET_CLASS';
        if (!isCurrentlyAssetClass) {
          state.selectedTargetKey = 'preset:classic_60_40';
          const sel = document.getElementById('rebalanceTargetSelect');
          if (sel) sel.value = 'preset:classic_60_40';
        }
      } else {
        const isCurrentlyHolding = state.worksheet && state.worksheet.targetType === 'HOLDING';
        if (!isCurrentlyHolding) {
          state.selectedTargetKey = 'preset:all_holdings';
          const sel = document.getElementById('rebalanceTargetSelect');
          if (sel) sel.value = 'preset:all_holdings';
        }
      }
      calculateWorksheet();
    };

    document.querySelectorAll('#btnModeAssetClass').forEach((btn) => {
      btn.addEventListener('click', () => handleModeSwitch('ASSET_CLASS'));
    });

    document.querySelectorAll('#btnModeHoldings').forEach((btn) => {
      btn.addEventListener('click', () => handleModeSwitch('HOLDING'));
    });

    // Strategy pill buttons (CASH_FIRST vs FULL_REBALANCE)
    document.querySelectorAll('[data-strategy-btn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const strat = btn.getAttribute('data-strategy-btn');
        state.strategy = strat;
        document.querySelectorAll('[data-strategy-btn]').forEach((b) => {
          b.classList.remove('bg-emerald-600', 'text-white', 'shadow-sm');
          b.classList.add('text-gray-600', 'dark:text-gray-400');
        });
        btn.classList.add('bg-emerald-600', 'text-white', 'shadow-sm');
        btn.classList.remove('text-gray-600', 'dark:text-gray-400');
        calculateWorksheet();
      });
    });

    // Added Cash input
    const addedCashInp = document.getElementById('rebalanceAddedCash');
    if (addedCashInp) {
      let debounceTimer;
      addedCashInp.addEventListener('input', (e) => {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          state.addedCash = parseFloat(e.target.value) || 0.0;
          calculateWorksheet();
        }, 300);
      });
    }

    // Advanced settings toggles
    document.getElementById('btnToggleAdvancedSettings')?.addEventListener('click', () => {
      const panel = document.getElementById('rebalanceAdvancedPanel');
      if (panel) panel.classList.toggle('hidden');
    });

    document.getElementById('rebalanceToleranceBand')?.addEventListener('change', (e) => {
      state.toleranceBand = parseFloat(e.target.value) || 2.0;
      calculateWorksheet();
    });

    document.getElementById('rebalanceAllowFractional')?.addEventListener('change', (e) => {
      state.allowFractional = e.target.checked;
      calculateWorksheet();
    });

    document.getElementById('rebalanceMinTradeSize')?.addEventListener('change', (e) => {
      state.minTradeSize = parseFloat(e.target.value) || 25.0;
      calculateWorksheet();
    });

    document.getElementById('rebalanceCashBuffer')?.addEventListener('change', (e) => {
      state.cashBuffer = parseFloat(e.target.value) || 0.0;
      calculateWorksheet();
    });

    // Action buttons
    document.getElementById('btnCopyOrders')?.addEventListener('click', copyOrdersToClipboard);
    document.getElementById('btnExportCsv')?.addEventListener('click', exportCsv);
    document.getElementById('btnApplyTrades')?.addEventListener('click', openApplyModal);
    document.getElementById('btnConfirmApplyTrades')?.addEventListener('click', confirmApplyTrades);
    document.getElementById('btnCancelApplyTrades')?.addEventListener('click', () => {
      document.getElementById('applyTradesModal')?.classList.add('hidden');
    });

    // Scope pill buttons (all vs AZIONARIO vs OBBLIGAZIONARIO)
    document.querySelectorAll('.scope-pill-btn, [data-scope-btn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const scope = btn.getAttribute('data-scope-btn') || 'all';
        state.scope = scope;
        calculateWorksheet();
      });
    });

    // Macro KPI Card triggers
    document.querySelectorAll('[data-scope-trigger]').forEach((card) => {
      card.addEventListener('click', () => {
        const scope = card.getAttribute('data-scope-trigger');
        if (scope) {
          state.scope = state.scope === scope ? 'all' : scope;
          calculateWorksheet();
        }
      });
    });

    // Enrich equities button
    document.querySelectorAll('#btnEnrichEquities').forEach((btn) => {
      btn.addEventListener('click', enrichEquities);
    });

    // Target modal buttons
    document.getElementById('btnOpenNewTargetModal')?.addEventListener('click', openCreateTargetModal);
    document.getElementById('btnCloseTargetModal')?.addEventListener('click', () => {
      document.getElementById('targetModal')?.classList.add('hidden');
    });
    document.getElementById('btnAddModalAllocation')?.addEventListener('click', addModalItem);
    document.getElementById('btnSaveTargetModal')?.addEventListener('click', saveTargetModal);
  }

  // Expose global methods for inline HTML event handlers
  window.RebalancePage = {
    init,
    calculateWorksheet,
    openCreateTargetModal,
    addModalItem,
    removeModalItem,
    updateModalItem,
    saveTargetModal,
    copyOrdersToClipboard,
    exportCsv,
    openApplyModal,
    confirmApplyTrades,
    enrichEquities
  };

  // Run on DOM ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

