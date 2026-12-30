/**
 * FolioTrack Universal Transaction Modal
 * Interactive modal for creating and editing multi-asset transactions
 * with live ticker search, automatic countervalue calculation in native currency ($/€),
 * dynamic FX conversion, and strict validation controls for SELL operations.
 */

(function () {
  let modalContainer = null;
  let currentEditingTxId = null;
  let currentEditingOriginalTx = null;
  let searchDebounceTimer = null;
  let userPortfolios = [];
  let currentOpenToken = 0;

  function normalizePortfolioId(val) {
    if (val === undefined || val === null) return '';
    const str = String(val).trim();
    if (!str || str === 'all' || str === 'undefined' || str === 'null') return '';
    const parsed = parseInt(str, 10);
    return Number.isFinite(parsed) && parsed > 0 ? String(parsed) : '';
  }

  function resolveDefaultPortfolioId(options = {}, triggerEl = null) {
    const explicitId = normalizePortfolioId(options.portfolioId);
    if (explicitId) return explicitId;

    if (triggerEl && typeof triggerEl.getAttribute === 'function') {
      const attrId = normalizePortfolioId(triggerEl.getAttribute('data-portfolio-id'));
      if (attrId) return attrId;
    }

    try {
      const pathMatch = String(window.location?.pathname || '').match(/\/portfolios\/(\d+)(?:\/|$)/);
      if (pathMatch && pathMatch[1]) {
        const pathId = normalizePortfolioId(pathMatch[1]);
        if (pathId) return pathId;
      }

      const urlParams = new URLSearchParams(window.location?.search || '');
      const queryId = normalizePortfolioId(urlParams.get('portfolioId'));
      if (queryId) return queryId;
    } catch {}

    const selectorIds = [
      'filterPortfolio',
      'mFilterPortfolio',
      'portfolioSwitcher',
      'mPortfolioSwitcher',
      'dashboardPortfolioSelect',
      'mDashboardPortfolioSelect'
    ];
    for (const id of selectorIds) {
      const el = document.getElementById(id);
      const domId = normalizePortfolioId(el?.value);
      if (domId) return domId;
    }

    try {
      const selectedGlobal = normalizePortfolioId(localStorage.getItem('foliotrack_selected_portfolio'));
      if (selectedGlobal) return selectedGlobal;
      const lastTxPort = normalizePortfolioId(localStorage.getItem('foliotrack_last_tx_portfolio'));
      if (lastTxPort) return lastTxPort;
    } catch {}

    return '';
  }

  function getCurrencySymbol(curr) {
    const c = (curr || 'EUR').toUpperCase();
    if (c === 'USD') return '$';
    if (c === 'GBP') return '£';
    if (c === 'CHF') return 'CHF';
    return '€';
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getPortfolioHoldings(portfolioId) {
    if (!portfolioId) return [];
    const p = userPortfolios.find(x => String(x.id) === String(portfolioId));
    return (p && p.metrics && Array.isArray(p.metrics.holdings)) ? p.metrics.holdings : [];
  }

  function getOpenHoldingsInPortfolio(portfolioId) {
    return getPortfolioHoldings(portfolioId).filter(h => (Number(h.quantity) || 0) > 1e-9);
  }

  function getHoldingInPortfolio(portfolioId, ticker) {
    if (!ticker) return null;
    const cleanTicker = ticker.trim().toUpperCase();
    const holdings = getPortfolioHoldings(portfolioId);
    return holdings.find(h => (h.ticker || '').toUpperCase() === cleanTicker) || null;
  }

  async function fetchLiveFxRate(currency) {
    const c = (currency || 'EUR').toUpperCase();
    if (c === 'EUR') return 1.0;
    if (c === 'USD') {
      try {
        const res = await fetch('/api/market/quote/EURUSD=X');
        const data = await res.json();
        if (data.success && data.quote && Number(data.quote.currentPrice) > 0) {
          return Number(Number(data.quote.currentPrice).toFixed(4));
        }
      } catch {}
      return 1.085;
    }
    if (c === 'GBP') return 0.855;
    if (c === 'CHF') return 0.94;
    return 1.0;
  }

  function createModalHtml() {
    const div = document.createElement('div');
    div.id = 'transaction-modal-backdrop';
    div.className = 'fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm hidden animate-fade-in';

    div.innerHTML = `
      <div id="transaction-modal-card" class="signature-card w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl border border-gray-200 dark:border-white/10 bg-white dark:bg-[#18181a]">
        <!-- Header -->
        <div class="px-6 py-4 border-b border-gray-100 dark:border-white/5 flex items-center justify-between">
          <div class="flex items-center space-x-2">
            <span id="txModalBadgeDot" class="w-2.5 h-2.5 rounded-full bg-emerald-500"></span>
            <h3 id="txModalTitle" class="text-base font-bold text-gray-900 dark:text-white">Nuova Transazione</h3>
          </div>
          <button type="button" id="txModalCloseBtn" class="p-1.5 text-gray-400 hover:text-gray-700 dark:hover:text-white rounded-lg hover:bg-gray-100 dark:hover:bg-white/5 transition">
            <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <!-- Body Form (Scrollable) -->
        <form id="transactionForm" class="p-6 space-y-4 overflow-y-auto font-sans flex-1">
          <!-- Alert Box -->
          <div id="txModalAlert" class="hidden p-3 rounded-xl text-xs font-medium font-mono"></div>

          <!-- Portfolio & Type -->
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label for="txPortfolio" class="block text-xs font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-300">
                Portafoglio *
              </label>
              <select id="txPortfolio" name="portfolioId" required
                class="mt-1 block w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-white/10 bg-gray-50/50 dark:bg-[#141416] text-gray-900 dark:text-white text-xs font-medium focus:ring-2 focus:ring-emerald-500 focus:outline-none">
                <!-- Dynamically loaded -->
              </select>
            </div>

            <div>
              <label for="txType" class="block text-xs font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-300">
                Tipo Operazione *
              </label>
              <select id="txType" name="type" required
                class="mt-1 block w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-white/10 bg-gray-50/50 dark:bg-[#141416] text-gray-900 dark:text-white text-xs font-semibold focus:ring-2 focus:ring-emerald-500 focus:outline-none font-mono">
                <option value="BUY">BUY - Acquisto Titolo</option>
                <option value="SELL">SELL - Vendita Titolo</option>
                <option value="DIVIDEND">DIVIDEND - Incasso Dividendo</option>
                <option value="INTEREST">INTEREST - Cedola Obbligazione / BTP</option>
                <option value="DEPOSIT">DEPOSIT - Versamento Liquidità</option>
                <option value="WITHDRAWAL">WITHDRAWAL - Prelievo Liquidità</option>
                <option value="TRANSFER">TRANSFER - Trasferimento tra Portafogli</option>
                <option value="FEE">FEE - Commissioni di Gestione</option>
                <option value="TAX">TAX - Imposta di Bollo / Capital Gain</option>
                <option value="SPLIT">SPLIT - Frazionamento Azionario</option>
              </select>
            </div>
          </div>

          <!-- Transfer Target Portfolio & Liquidity Check (Visible on TRANSFER) -->
          <div id="transferTargetRow" class="hidden space-y-2 p-3 rounded-xl border border-indigo-500/25 bg-indigo-50/40 dark:bg-indigo-950/20">
            <div>
              <label for="txTargetPortfolio" class="block text-xs font-semibold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                Portafoglio di Destinazione *
              </label>
              <select id="txTargetPortfolio" name="targetPortfolioId"
                class="mt-1 block w-full px-3 py-2 rounded-xl border border-indigo-300/70 dark:border-indigo-500/30 bg-white dark:bg-[#141416] text-gray-900 dark:text-white text-xs font-medium focus:ring-2 focus:ring-indigo-500 focus:outline-none">
                <!-- Dynamically loaded -->
              </select>
            </div>
            <div id="transferLiquidityBanner" class="text-[11px] font-mono p-2 rounded-lg border"></div>
          </div>

          <!-- Quick-Pick Holdings in Portfolio (Visible on SELL & DIVIDEND) -->
          <div id="holdingsQuickPickRow" class="hidden">
            <label for="txPortfolioHoldingPick" class="block text-xs font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-300 flex items-center justify-between">
              <span id="holdingsQuickPickLabel">Seleziona Titolo in Portafoglio</span>
              <span class="text-[10px] text-gray-400 font-mono font-normal">Solo posizioni aperte</span>
            </label>
            <select id="txPortfolioHoldingPick"
              class="mt-1 block w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-white/10 bg-gray-50/50 dark:bg-[#141416] text-gray-900 dark:text-white text-xs font-mono font-medium focus:ring-2 focus:ring-emerald-500 focus:outline-none">
              <option value="">-- Seleziona un titolo --</option>
            </select>
          </div>

          <!-- Ticker Search & Autocomplete -->
          <div id="tickerRow" class="relative">
            <div id="tickerInputWrap">
              <label for="txTicker" class="block text-xs font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-300">
                Ticker o ISIN <span id="tickerRequiredStar">*</span>
              </label>
              <div class="mt-1 relative">
                <input type="text" id="txTicker" name="assetTicker" autocomplete="off"
                  placeholder="Cerca es. AAPL, NVDA, CSPX.MI, IT0005518524..."
                  class="block w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-white/10 bg-gray-50/50 dark:bg-[#141416] text-gray-900 dark:text-white text-xs font-mono uppercase focus:ring-2 focus:ring-emerald-500 focus:outline-none">
                <span id="tickerSearchSpinner" class="hidden absolute right-3 top-2.5 animate-spin w-4 h-4 border-2 border-emerald-500 border-t-transparent rounded-full"></span>
              </div>

              <!-- Autocomplete Results Dropdown -->
              <div id="tickerDropdown" class="hidden absolute left-0 right-0 top-full mt-1 max-h-48 overflow-y-auto bg-white dark:bg-[#1a1a1c] border border-gray-200 dark:border-white/10 rounded-xl shadow-xl z-50 divide-y divide-gray-100 dark:divide-white/5">
              </div>
            </div>

            <!-- Holding Info Banner (Quote possedute, PMC, etc) -->
            <div id="holdingInfoBanner" class="hidden mt-2 p-2.5 rounded-xl text-xs font-mono border"></div>
          </div>

          <!-- Date & Quantity -->
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label for="txDate" class="block text-xs font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-300">
                Data Operazione *
              </label>
              <input type="date" id="txDate" name="date" required
                class="mt-1 block w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-white/10 bg-gray-50/50 dark:bg-[#141416] text-gray-900 dark:text-white text-xs font-mono focus:ring-2 focus:ring-emerald-500 focus:outline-none">
            </div>

            <div id="quantityCol">
              <label for="txQuantity" class="block text-xs font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-300">
                Quantità Quote *
              </label>
              <input type="number" step="any" min="0" id="txQuantity" name="quantity" placeholder="0.00"
                class="mt-1 block w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-white/10 bg-gray-50/50 dark:bg-[#141416] text-gray-900 dark:text-white text-xs font-mono tabular-nums focus:ring-2 focus:ring-emerald-500 focus:outline-none">
            </div>
          </div>

          <!-- Price & Currency / FX -->
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3" id="priceRow">
            <div class="sm:col-span-1">
              <label for="txPrice" class="block text-xs font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-300">
                Prezzo Unitario <span id="txPriceCurrencyLabel" class="text-emerald-600 dark:text-emerald-400 font-mono font-bold">(€)</span> *
              </label>
              <input type="number" step="any" min="0" id="txPrice" name="price" placeholder="0.00"
                class="mt-1 block w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-white/10 bg-gray-50/50 dark:bg-[#141416] text-gray-900 dark:text-white text-xs font-mono tabular-nums focus:ring-2 focus:ring-emerald-500 focus:outline-none">
            </div>

            <div>
              <label for="txCurrency" class="block text-xs font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-300">
                Valuta Titolo
              </label>
              <select id="txCurrency"
                class="mt-1 block w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-white/10 bg-gray-50/50 dark:bg-[#141416] text-gray-900 dark:text-white text-xs font-mono focus:ring-2 focus:ring-emerald-500 focus:outline-none font-bold">
                <option value="EUR">EUR (€)</option>
                <option value="USD">USD ($)</option>
                <option value="GBP">GBP (£)</option>
                <option value="CHF">CHF</option>
              </select>
            </div>

            <div>
              <label for="txFxRate" class="block text-xs font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-300">
                Cambio FX <span id="txFxCurrencyHint" class="text-gray-400 font-mono text-[10px]">(EUR/USD)</span>
              </label>
              <input type="number" step="any" min="0.0001" id="txFxRate" name="exchangeRate" value="1.0"
                class="mt-1 block w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-white/10 bg-gray-50/50 dark:bg-[#141416] text-gray-900 dark:text-white text-xs font-mono tabular-nums focus:ring-2 focus:ring-emerald-500 focus:outline-none">
            </div>
          </div>

          <!-- Commission & Tax -->
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4" id="feesRow">
            <div>
              <label for="txCommission" class="block text-xs font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-300">
                Commissione <span id="txCommCurrencyLabel" class="text-gray-400 font-mono">(€)</span>
              </label>
              <input type="number" step="any" min="0" id="txCommission" name="commission" value="0.00"
                class="mt-1 block w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-white/10 bg-gray-50/50 dark:bg-[#141416] text-gray-900 dark:text-white text-xs font-mono tabular-nums focus:ring-2 focus:ring-emerald-500 focus:outline-none">
            </div>

            <div>
              <label for="txTax" class="block text-xs font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-300">
                Ritenute / Tasse <span id="txTaxCurrencyLabel" class="text-gray-400 font-mono">(€)</span>
              </label>
              <input type="number" step="any" min="0" id="txTax" name="tax" value="0.00"
                class="mt-1 block w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-white/10 bg-gray-50/50 dark:bg-[#141416] text-gray-900 dark:text-white text-xs font-mono tabular-nums focus:ring-2 focus:ring-emerald-500 focus:outline-none">
            </div>
          </div>

          <!-- Direct Amount (for Cash / Dividends) -->
          <div id="directAmountRow" class="hidden">
            <label for="txAmount" class="block text-xs font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-300">
              Importo Diretto <span id="txAmountCurrencyLabel" class="text-gray-400 font-mono">(€)</span> *
            </label>
            <input type="number" step="any" min="0" id="txAmount" name="amount" placeholder="0.00"
              class="mt-1 block w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-white/10 bg-gray-50/50 dark:bg-[#141416] text-gray-900 dark:text-white text-xs font-mono tabular-nums focus:ring-2 focus:ring-emerald-500 focus:outline-none">
          </div>

          <!-- Notes -->
          <div>
            <label for="txNotes" class="block text-xs font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-300">
              Note (Opzionale)
            </label>
            <input type="text" id="txNotes" name="notes" placeholder="es. Vendita parziale, realizzo profitto, PAC..."
              class="mt-1 block w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-white/10 bg-gray-50/50 dark:bg-[#141416] text-gray-900 dark:text-white text-xs focus:ring-2 focus:ring-emerald-500 focus:outline-none">
          </div>

          <!-- Countervalue Preview Card -->
          <div class="signature-card p-4 bg-gray-50/70 dark:bg-white/[0.03] border border-gray-200/80 dark:border-white/10 flex flex-col space-y-1.5 shadow-2xs">
            <div class="flex items-center justify-between">
              <span id="countervalueLabel" class="text-xs text-gray-500 dark:text-gray-400 font-medium font-mono uppercase">Controvalore Calcolato:</span>
              <span id="calculatedCountervalue" class="text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">€ 0,00</span>
            </div>
            <div id="countervalueFxRow" class="hidden text-[11px] font-mono text-gray-400 flex items-center justify-between pt-1.5 border-t border-gray-200/50 dark:border-white/5">
              <span>Controvalore Cassa Stimato (EUR):</span>
              <strong id="countervalueEur" class="text-gray-800 dark:text-gray-200 font-bold">€ 0,00</strong>
            </div>
          </div>

          <!-- Footer Actions -->
          <div class="pt-4 flex items-center justify-end space-x-3">
            <button type="button" id="txModalCancelBtn" class="btn-pill px-4 py-2 border border-gray-300 dark:border-white/10 text-gray-700 dark:text-gray-300 text-xs font-medium hover:bg-gray-100 dark:hover:bg-white/5 transition">
              Annulla
            </button>
            <button type="submit" id="txModalSubmitBtn" class="btn-pill px-6 py-2 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white text-xs font-medium transition shadow-md shadow-emerald-600/20">
              Salva Movimento
            </button>
          </div>
        </form>
      </div>
    `;

    document.body.appendChild(div);
    return div;
  }

  function updateCurrencyLabels() {
    const curr = (document.getElementById('txCurrency')?.value || 'EUR').toUpperCase();
    const currSym = getCurrencySymbol(curr);

    const priceLabel = document.getElementById('txPriceCurrencyLabel');
    if (priceLabel) priceLabel.textContent = `(${currSym})`;

    const commLabel = document.getElementById('txCommCurrencyLabel');
    if (commLabel) commLabel.textContent = `(${currSym})`;

    const taxLabel = document.getElementById('txTaxCurrencyLabel');
    if (taxLabel) taxLabel.textContent = curr === 'EUR' ? '(€)' : `(EUR / ${currSym})`;

    const amtLabel = document.getElementById('txAmountCurrencyLabel');
    if (amtLabel) amtLabel.textContent = `(${currSym})`;

    const fxHint = document.getElementById('txFxCurrencyHint');
    if (fxHint) {
      fxHint.textContent = curr === 'EUR' ? '(1.0)' : `(EUR/${curr})`;
    }
  }

  function isHoldingQuickPickType(type) {
    return type === 'SELL' || type === 'DIVIDEND';
  }

  async function applySelectedHolding(holding, options = {}) {
    if (!holding) return;
    const type = document.getElementById('txType')?.value || 'BUY';
    const tickerEl = document.getElementById('txTicker');
    const pickEl = document.getElementById('txPortfolioHoldingPick');
    const currEl = document.getElementById('txCurrency');
    const qtyEl = document.getElementById('txQuantity');
    const priceEl = document.getElementById('txPrice');
    const fxEl = document.getElementById('txFxRate');

    if (tickerEl) tickerEl.value = holding.ticker;
    if (pickEl) pickEl.value = holding.ticker;

    const curr = (options.currency || holding.currency || 'EUR').toUpperCase();
    if (currEl && !options.preserveCurrency) {
      currEl.value = curr;
    }

    if (qtyEl && options.setQuantity !== false) {
      const maxQty = Number(holding.quantity) || 0;
      qtyEl.value = maxQty > 0 ? maxQty : '';
    }

    if (priceEl) {
      if (options.setPrice && type === 'SELL') {
        const prc = Number(holding.currentPriceNative || holding.currentPrice || holding.pmcNative || holding.pmc || 0);
        priceEl.value = prc > 0 ? prc.toFixed(2) : '';
        if (priceEl.dataset) priceEl.dataset.autoFilledPrice = 'true';
      } else if (options.clearAutoPrice && type === 'DIVIDEND' && priceEl.dataset && priceEl.dataset.autoFilledPrice === 'true') {
        priceEl.value = '';
        delete priceEl.dataset.autoFilledPrice;
      }
    }

    updateCurrencyLabels();
    recalculateModalCountervalue();

    if (options.resolveFx !== false && fxEl) {
      const targetTicker = String(holding.ticker || '').trim().toUpperCase();
      const targetCurr = (currEl?.value || curr).toUpperCase();
      const fxRate = await fetchLiveFxRate(targetCurr);
      const currentTicker = String(tickerEl?.value || '').trim().toUpperCase();
      const currentCurr = String(currEl?.value || '').toUpperCase();
      if (currentTicker === targetTicker && currentCurr === targetCurr) {
        fxEl.value = fxRate;
        updateCurrencyLabels();
        recalculateModalCountervalue();
      }
    }
  }

  function updateHoldingsQuickPick(options = {}) {
    const type = document.getElementById('txType')?.value;
    const pId = document.getElementById('txPortfolio')?.value;
    const quickPickRow = document.getElementById('holdingsQuickPickRow');
    const quickPickLabel = document.getElementById('holdingsQuickPickLabel');
    const select = document.getElementById('txPortfolioHoldingPick');
    const tickerInputWrap = document.getElementById('tickerInputWrap');
    const tickerEl = document.getElementById('txTicker');

    if (!quickPickRow || !select) return;

    if (!isHoldingQuickPickType(type) || !pId) {
      quickPickRow.classList.add('hidden');
      if (tickerInputWrap && !['DEPOSIT', 'WITHDRAWAL', 'TRANSFER'].includes(type)) {
        tickerInputWrap.classList.remove('hidden');
      }
      select.innerHTML = '<option value="">-- Seleziona un titolo --</option>';
      return;
    }

    if (quickPickLabel) {
      quickPickLabel.textContent = type === 'SELL'
        ? 'Titolo in Portafoglio da Vendere *'
        : 'Titolo in Portafoglio (Dividendo) *';
    }
    select.className = type === 'SELL'
      ? 'mt-1 block w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-white/10 bg-gray-50/50 dark:bg-[#141416] text-gray-900 dark:text-white text-xs font-mono font-medium focus:ring-2 focus:ring-rose-500 focus:outline-none'
      : 'mt-1 block w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-white/10 bg-gray-50/50 dark:bg-[#141416] text-gray-900 dark:text-white text-xs font-mono font-medium focus:ring-2 focus:ring-emerald-500 focus:outline-none';

    const openHoldings = getOpenHoldingsInPortfolio(pId);
    const currentTicker = String(tickerEl?.value || '').trim().toUpperCase();
    const matchedHolding = currentTicker
      ? openHoldings.find(h => String(h.ticker || '').toUpperCase() === currentTicker)
      : null;

    // On creation of SELL / DIVIDEND, hide free-text global ticker search so only open holdings are proposed
    if (tickerInputWrap) {
      if (!currentEditingTxId || matchedHolding) {
        tickerInputWrap.classList.add('hidden');
      } else {
        tickerInputWrap.classList.remove('hidden');
      }
    }

    quickPickRow.classList.remove('hidden');

    if (openHoldings.length === 0) {
      select.innerHTML = '<option value="">Nessuna posizione aperta in questo portafoglio</option>';
      if (currentEditingTxId && currentTicker) {
        select.innerHTML += `<option value="${escapeHtml(currentTicker)}">${escapeHtml(currentTicker)} (posizione chiusa)</option>`;
        select.value = currentTicker;
      } else if (!currentEditingTxId && !options.preserveInputs) {
        if (tickerEl) tickerEl.value = '';
        const qtyEl = document.getElementById('txQuantity');
        const priceEl = document.getElementById('txPrice');
        if (qtyEl) qtyEl.value = '';
        if (priceEl && (type === 'SELL' || (priceEl.dataset && priceEl.dataset.autoFilledPrice === 'true'))) {
          priceEl.value = '';
          if (priceEl.dataset) delete priceEl.dataset.autoFilledPrice;
        }
      }
      return;
    }

    let optionsHtml = openHoldings.map(h => {
      const curr = (h.currency || 'EUR').toUpperCase();
      const currSym = getCurrencySymbol(curr);
      const qty = Number(h.quantity) || 0;
      const prc = Number(h.currentPriceNative || h.currentPrice || h.pmcNative || h.pmc || 0);
      return `<option value="${escapeHtml(h.ticker)}" data-curr="${escapeHtml(curr)}" data-qty="${qty}" data-prc="${prc}" data-pmc="${h.pmc || 0}">
          ${escapeHtml(h.ticker)} - ${escapeHtml(h.name || h.ticker)} (${qty} quote - ${currSym} ${prc.toFixed(2)})
        </option>`;
    }).join('');

    if (currentEditingTxId && currentTicker && !matchedHolding) {
      optionsHtml = `<option value="${escapeHtml(currentTicker)}">${escapeHtml(currentTicker)} (posizione chiusa)</option>` + optionsHtml;
    }
    select.innerHTML = optionsHtml;

    const targetHolding = matchedHolding || (!currentEditingTxId ? openHoldings[0] : null);
    if (targetHolding) {
      select.value = targetHolding.ticker;
      if (!currentEditingTxId && !options.preserveInputs) {
        applySelectedHolding(targetHolding, {
          setQuantity: true,
          setPrice: type === 'SELL',
          clearAutoPrice: type === 'DIVIDEND',
          resolveFx: true
        });
      }
    } else if (currentEditingTxId && currentTicker) {
      select.value = currentTicker;
    }
  }

  function validateSellQuantity() {
    const type = document.getElementById('txType')?.value;
    const ticker = (document.getElementById('txTicker')?.value || '').trim().toUpperCase();
    const pId = document.getElementById('txPortfolio')?.value;
    const qty = parseFloat(document.getElementById('txQuantity')?.value) || 0;
    const price = parseFloat(document.getElementById('txPrice')?.value) || 0;
    const alertBox = document.getElementById('txModalAlert');
    const submitBtn = document.getElementById('txModalSubmitBtn');
    const banner = document.getElementById('holdingInfoBanner');

    if (!isHoldingQuickPickType(type) || !pId) {
      if (banner) banner.classList.add('hidden');
      if (alertBox && alertBox.dataset.sellError) {
        alertBox.classList.add('hidden');
        delete alertBox.dataset.sellError;
      }
      if (submitBtn) submitBtn.disabled = false;
      return true;
    }

    const openHoldings = getOpenHoldingsInPortfolio(pId);
    const holding = ticker ? getHoldingInPortfolio(pId, ticker) : null;
    const availableQty = holding ? (Number(holding.quantity) || 0) : 0;

    if (type === 'DIVIDEND') {
      if (alertBox && alertBox.dataset.sellError) {
        alertBox.classList.add('hidden');
        delete alertBox.dataset.sellError;
      }

      if (!currentEditingTxId && openHoldings.length === 0) {
        if (banner) {
          banner.className = 'mt-2 p-2.5 rounded-xl text-xs font-mono bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20';
          banner.innerHTML = '⚠️ <strong>Nessuna posizione aperta:</strong> questo portafoglio non contiene titoli posseduti per registrare un dividendo.';
          banner.classList.remove('hidden');
        }
        if (submitBtn) submitBtn.disabled = true;
        return false;
      }

      if (holding && availableQty > 1e-9 && banner) {
        const curr = (holding.currency || 'EUR').toUpperCase();
        const currSym = getCurrencySymbol(curr);
        const pmc = holding.pmcNative || holding.pmc || 0;
        const curP = holding.currentPriceNative || holding.currentPrice || pmc;
        banner.className = 'mt-2 p-2.5 rounded-xl text-xs font-mono bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20 flex items-center justify-between';
        banner.innerHTML = `
          <div class="truncate mr-2">
            <span>In Portafoglio: <strong>${availableQty} quote</strong> (${escapeHtml(curr)})</span>
            <span class="text-[10px] text-gray-500 dark:text-gray-400 block">PMC: ${currSym} ${Number(pmc).toFixed(2)} | Attuale: ${currSym} ${Number(curP).toFixed(2)}</span>
          </div>
          <button type="button" id="btnMaxDividendQty" class="shrink-0 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white text-[10px] font-bold transition shadow-xs">
            Q.tà Max (${availableQty})
          </button>
        `;
        banner.classList.remove('hidden');

        const btnMaxDiv = document.getElementById('btnMaxDividendQty');
        if (btnMaxDiv) {
          btnMaxDiv.onclick = (e) => {
            e.preventDefault();
            document.getElementById('txQuantity').value = availableQty;
            recalculateModalCountervalue();
          };
        }
      } else if (banner) {
        banner.classList.add('hidden');
      }

      if (submitBtn) submitBtn.disabled = false;
      return true;
    }

    if (!ticker) {
      if (banner) {
        if (openHoldings.length === 0) {
          banner.className = 'mt-2 p-2.5 rounded-xl text-xs font-mono bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20';
          banner.innerHTML = '⚠️ <strong>Nessuna posizione aperta:</strong> non ci sono titoli posseduti da vendere in questo portafoglio.';
          banner.classList.remove('hidden');
        } else {
          banner.classList.add('hidden');
        }
      }
      if (submitBtn) submitBtn.disabled = true;
      return false;
    }

    if (!holding || availableQty <= 1e-9) {
      if (banner) {
        banner.className = 'mt-2 p-2.5 rounded-xl text-xs font-mono bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20';
        banner.innerHTML = `⚠️ <strong>Nessuna quota posseduta:</strong> il titolo <strong>${escapeHtml(ticker)}</strong> non è presente in questo portafoglio. Impossibile registrare una vendita.`;
        banner.classList.remove('hidden');
      }
      if (submitBtn) submitBtn.disabled = true;
      return false;
    }

    const curr = (holding.currency || 'EUR').toUpperCase();
    const currSym = getCurrencySymbol(curr);
    const pmc = holding.pmcNative || holding.pmc || 0;
    const curP = holding.currentPriceNative || holding.currentPrice || pmc;

    if (banner) {
      banner.className = 'mt-2 p-2.5 rounded-xl text-xs font-mono bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20 flex items-center justify-between';
      banner.innerHTML = `
        <div class="truncate mr-2">
          <span>In Portafoglio: <strong>${availableQty} quote</strong> (${escapeHtml(curr)})</span>
          <span class="text-[10px] text-gray-500 dark:text-gray-400 block">PMC: ${currSym} ${Number(pmc).toFixed(2)} | Attuale: ${currSym} ${Number(curP).toFixed(2)}</span>
        </div>
        <button type="button" id="btnSellAll" class="shrink-0 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 active:scale-95 text-white text-[10px] font-bold transition shadow-xs">
          Vendi Tutte (${availableQty})
        </button>
      `;
      banner.classList.remove('hidden');

      const btnSellAll = document.getElementById('btnSellAll');
      if (btnSellAll) {
        btnSellAll.onclick = (e) => {
          e.preventDefault();
          document.getElementById('txQuantity').value = availableQty;
          recalculateModalCountervalue();
        };
      }
    }

    if (qty > availableQty + 1e-9) {
      if (alertBox) {
        alertBox.className = 'p-3 rounded-xl text-xs font-medium font-mono bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300 border border-rose-200 dark:border-rose-800/40';
        alertBox.textContent = `⚠️ Quantità da vendere (${qty}) superiore alle ${availableQty} quote possedute in portafoglio!`;
        alertBox.classList.remove('hidden');
        alertBox.dataset.sellError = 'true';
      }
      if (submitBtn) submitBtn.disabled = true;
      return false;
    }

    if (qty <= 0) {
      if (submitBtn) submitBtn.disabled = true;
      return false;
    }

    if (price <= 0) {
      if (submitBtn) submitBtn.disabled = true;
      return false;
    }

    if (alertBox && alertBox.dataset.sellError) {
      alertBox.classList.add('hidden');
      delete alertBox.dataset.sellError;
    }
    if (submitBtn) submitBtn.disabled = false;
    return true;
  }

  function populateTargetPortfolioOptions(preserveSelection = true) {
    const srcSelect = document.getElementById('txPortfolio');
    const dstSelect = document.getElementById('txTargetPortfolio');
    if (!srcSelect || !dstSelect) return;

    const srcId = String(srcSelect.value || '');
    const prevDst = preserveSelection ? String(dstSelect.value || '') : '';
    const others = userPortfolios.filter(p => String(p.id) !== srcId);

    if (others.length === 0) {
      dstSelect.innerHTML = '<option value="">-- Nessun altro portafoglio disponibile --</option>';
      dstSelect.value = '';
      return;
    }

    dstSelect.innerHTML = others.map(p => {
      const cashVal = Number(p.currentCash) || 0;
      const sym = getCurrencySymbol(p.currency || 'EUR');
      const cashFmt = `${sym} ${cashVal.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      return `<option value="${p.id}">${escapeHtml(p.name)} (${escapeHtml(p.currency || 'EUR')} • Liq: ${escapeHtml(cashFmt)})</option>`;
    }).join('');

    if (prevDst && dstSelect.querySelector(`option[value="${prevDst}"]`)) {
      dstSelect.value = prevDst;
    }
  }

  function validateTransferLiquidity() {
    const type = document.getElementById('txType')?.value || 'BUY';
    const banner = document.getElementById('transferLiquidityBanner');
    const submitBtn = document.getElementById('txModalSubmitBtn');
    const srcId = document.getElementById('txPortfolio')?.value;
    const dstId = document.getElementById('txTargetPortfolio')?.value;
    const directAmt = parseFloat(document.getElementById('txAmount')?.value) || 0;

    if (type !== 'TRANSFER') {
      if (banner) {
        banner.textContent = '';
        banner.className = 'hidden text-[11px] font-mono p-2 rounded-lg border';
      }
      return true;
    }

    const srcPort = userPortfolios.find(p => String(p.id) === String(srcId));
    const dstPort = userPortfolios.find(p => String(p.id) === String(dstId));
    if (!srcPort || !dstPort) {
      if (banner) {
        banner.className = 'text-[11px] font-mono p-2 rounded-lg border bg-rose-50 dark:bg-rose-950/30 border-rose-500/30 text-rose-700 dark:text-rose-300';
        banner.textContent = '⚠️ Crea almeno un secondo portafoglio per eseguire un trasferimento.';
      }
      if (submitBtn) submitBtn.disabled = true;
      return false;
    }

    const srcCurr = (srcPort.currency || 'EUR').toUpperCase();
    const srcSym = getCurrencySymbol(srcCurr);
    let availableCash = Number(srcPort.currentCash) || 0;
    if (
      currentEditingTxId &&
      currentEditingOriginalTx &&
      currentEditingOriginalTx.type === 'TRANSFER' &&
      String(currentEditingOriginalTx.portfolioId) === String(srcPort.id) &&
      Number(currentEditingOriginalTx.amount) < 0
    ) {
      availableCash += Math.abs(Number(currentEditingOriginalTx.amount) || 0);
    }

    const fmtCash = (v) => `${srcSym} ${Number(v || 0).toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

    if (directAmt > availableCash + 1e-6) {
      if (banner) {
        banner.className = 'text-[11px] font-mono p-2 rounded-lg border bg-rose-50 dark:bg-rose-950/30 border-rose-500/30 text-rose-700 dark:text-rose-300';
        banner.textContent = `⚠️ Liquidità insufficiente in ${srcPort.name}: disponibile ${fmtCash(availableCash)}, richiesto ${fmtCash(directAmt)}.`;
      }
      if (submitBtn) submitBtn.disabled = true;
      return false;
    }

    const dstCurr = (dstPort.currency || 'EUR').toUpperCase();
    const fxNote = srcCurr !== dstCurr ? ` • Cambio automatico ${srcCurr} → ${dstCurr}` : '';
    if (banner) {
      banner.className = 'text-[11px] font-mono p-2 rounded-lg border bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-500/30 text-emerald-800 dark:text-emerald-300';
      banner.textContent = `💧 Disponibile in ${srcPort.name}: ${fmtCash(availableCash)} → Deposito in ${dstPort.name}${fxNote}`;
    }
    if (submitBtn) submitBtn.disabled = false;
    return true;
  }

  function recalculateModalCountervalue() {
    const type = document.getElementById('txType')?.value || 'BUY';
    const qty = parseFloat(document.getElementById('txQuantity')?.value) || 0;
    const price = parseFloat(document.getElementById('txPrice')?.value) || 0;
    const comm = parseFloat(document.getElementById('txCommission')?.value) || 0;
    const tax = parseFloat(document.getElementById('txTax')?.value) || 0;
    const fx = parseFloat(document.getElementById('txFxRate')?.value) || 1.0;
    const directAmt = parseFloat(document.getElementById('txAmount')?.value) || 0;
    const curr = (document.getElementById('txCurrency')?.value || 'EUR').toUpperCase();
    const currSym = getCurrencySymbol(curr);

    updateCurrencyLabels();
    validateSellQuantity();
    if (type === 'TRANSFER') {
      validateTransferLiquidity();
    }

    // 1. Calculate native countervalue in asset currency ($ if USD, € if EUR)
    const isDirectType = ['DEPOSIT', 'WITHDRAWAL', 'TRANSFER'].includes(type);
    const effectiveDirectAmt = isDirectType ? directAmt : 0;
    const taxInNative = (curr !== 'EUR' && fx > 0) ? (tax * fx) : tax;

    let grossNative = qty * price;
    let netNative = grossNative;

    if (type === 'SELL') {
      netNative = Math.max(0, grossNative - comm - taxInNative);
    } else if (type === 'BUY') {
      netNative = grossNative + comm + taxInNative;
    } else if (isDirectType) {
      netNative = effectiveDirectAmt > 0 ? effectiveDirectAmt : grossNative;
    } else if (type === 'DIVIDEND' || type === 'INTEREST') {
      netNative = Math.max(0, grossNative - comm - taxInNative);
    } else if (type === 'FEE' || type === 'TAX') {
      netNative = comm + taxInNative;
    }

    // Format native countervalue string
    const fmtNative = currSym + ' ' + netNative.toLocaleString('it-IT', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });

    const mainCounterEl = document.getElementById('calculatedCountervalue');
    if (mainCounterEl) {
      mainCounterEl.textContent = fmtNative;
      mainCounterEl.className = 'text-lg font-bold font-mono tabular-nums ' +
        (type === 'SELL' ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400');
    }

    const counterLabelEl = document.getElementById('countervalueLabel');
    if (counterLabelEl) {
      if (type === 'SELL') {
        counterLabelEl.textContent = `Controvalore Vendita (${curr}):`;
      } else if (type === 'BUY') {
        counterLabelEl.textContent = `Controvalore Acquisto (${curr}):`;
      } else if (type === 'DIVIDEND') {
        counterLabelEl.textContent = `Controvalore Netto Dividendo (${curr}):`;
      } else if (type === 'INTEREST') {
        counterLabelEl.textContent = `Controvalore Netto Cedola (${curr}):`;
      } else if (type === 'TRANSFER') {
        const srcName = userPortfolios.find(p => String(p.id) === String(document.getElementById('txPortfolio')?.value))?.name || 'Origine';
        const dstName = userPortfolios.find(p => String(p.id) === String(document.getElementById('txTargetPortfolio')?.value))?.name || 'Destinazione';
        counterLabelEl.textContent = `Trasferimento ${srcName} → ${dstName} (${curr}):`;
      } else {
        counterLabelEl.textContent = `Controvalore (${curr}):`;
      }
    }

    // 2. Converted EUR equivalent when currency is foreign (e.g. USD $)
    const fxRow = document.getElementById('countervalueFxRow');
    const eurValEl = document.getElementById('countervalueEur');
    if (fxRow && eurValEl) {
      if (curr !== 'EUR' && fx > 0) {
        fxRow.classList.remove('hidden');
        const grossEur = (qty * price) / fx;
        const commEur = comm > 0 ? (comm / fx) : 0;
        let netEur = 0;
        if (type === 'SELL' || type === 'DIVIDEND' || type === 'INTEREST') {
          netEur = Math.max(0, grossEur - commEur - tax);
        } else if (type === 'BUY') {
          netEur = grossEur + commEur + tax;
        } else if (type === 'FEE' || type === 'TAX') {
          netEur = commEur + tax;
        } else if (isDirectType) {
          netEur = (effectiveDirectAmt > 0 ? effectiveDirectAmt : (qty * price)) / fx;
        } else {
          netEur = grossEur;
        }
        eurValEl.textContent = '€ ' + netEur.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) +
          ` (@ FX 1 EUR = ${Number(fx).toFixed(4)} ${curr})`;
      } else {
        fxRow.classList.add('hidden');
      }
    }
  }

  function handleTypeChange(options = {}) {
    const type = document.getElementById('txType').value;
    const tickerRow = document.getElementById('tickerRow');
    const tickerInputWrap = document.getElementById('tickerInputWrap');
    const tickerRequiredStar = document.getElementById('tickerRequiredStar');
    const directAmountRow = document.getElementById('directAmountRow');
    const transferTargetRow = document.getElementById('transferTargetRow');
    const feesRow = document.getElementById('feesRow');
    const priceRow = document.getElementById('priceRow');
    const quantityCol = document.getElementById('quantityCol');
    const badgeDot = document.getElementById('txModalBadgeDot');
    const submitBtn = document.getElementById('txModalSubmitBtn');
    const srcSelect = document.getElementById('txPortfolio');
    const dstSelect = document.getElementById('txTargetPortfolio');

    if (['DEPOSIT', 'WITHDRAWAL', 'TRANSFER'].includes(type)) {
      tickerRow.classList.add('hidden');
      tickerRequiredStar.classList.add('hidden');
      directAmountRow.classList.remove('hidden');
      feesRow.classList.add('hidden');
      priceRow.classList.add('hidden');
      quantityCol.classList.add('hidden');
    } else {
      tickerRow.classList.remove('hidden');
      if (tickerInputWrap && !isHoldingQuickPickType(type)) {
        tickerInputWrap.classList.remove('hidden');
      }
      tickerRequiredStar.classList.remove('hidden');
      directAmountRow.classList.add('hidden');
      feesRow.classList.remove('hidden');
      priceRow.classList.remove('hidden');
      quantityCol.classList.remove('hidden');
    }

    if (transferTargetRow) {
      if (type === 'TRANSFER') {
        transferTargetRow.classList.remove('hidden');
        populateTargetPortfolioOptions(true);
        const srcPort = userPortfolios.find(p => String(p.id) === String(srcSelect?.value));
        if (srcPort && srcPort.currency) {
          const currSel = document.getElementById('txCurrency');
          if (currSel) currSel.value = srcPort.currency.toUpperCase();
        }
        if (srcSelect && dstSelect) {
          const isEditingTransfer = Boolean(currentEditingTxId && currentEditingOriginalTx?.type === 'TRANSFER');
          srcSelect.disabled = isEditingTransfer;
          dstSelect.disabled = isEditingTransfer;
        }
      } else {
        transferTargetRow.classList.add('hidden');
        if (srcSelect) srcSelect.disabled = false;
        if (dstSelect) dstSelect.disabled = false;
      }
    }

    if (badgeDot && submitBtn) {
      if (type === 'SELL') {
        badgeDot.className = 'w-2.5 h-2.5 rounded-full bg-rose-500';
        submitBtn.className = 'btn-pill px-6 py-2 bg-rose-600 hover:bg-rose-700 active:bg-rose-800 text-white text-xs font-medium transition shadow-md shadow-rose-600/20';
        submitBtn.textContent = currentEditingTxId ? 'Aggiorna Vendita (SELL)' : 'Conferma Vendita (SELL)';
      } else if (type === 'TRANSFER') {
        badgeDot.className = 'w-2.5 h-2.5 rounded-full bg-indigo-500';
        submitBtn.className = 'btn-pill px-6 py-2 bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white text-xs font-medium transition shadow-md shadow-indigo-600/20';
        submitBtn.textContent = currentEditingTxId ? 'Aggiorna Trasferimento' : 'Esegui Trasferimento';
      } else {
        badgeDot.className = 'w-2.5 h-2.5 rounded-full bg-emerald-500';
        submitBtn.className = 'btn-pill px-6 py-2 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white text-xs font-medium transition shadow-md shadow-emerald-600/20';
        submitBtn.textContent = currentEditingTxId ? 'Aggiorna Movimento' : 'Salva Movimento';
      }
    }

    updateHoldingsQuickPick(options);
    updateCurrencyLabels();
    recalculateModalCountervalue();
    validateTransferLiquidity();
  }

  async function searchTickers(query) {
    const dropdown = document.getElementById('tickerDropdown');
    const spinner = document.getElementById('tickerSearchSpinner');

    if (!query || query.trim().length < 2) {
      dropdown.classList.add('hidden');
      dropdown.innerHTML = '';
      return;
    }

    spinner.classList.remove('hidden');

    try {
      const res = await fetch(`/api/market/search?q=${encodeURIComponent(query)}`);
      const data = await res.json();
      spinner.classList.add('hidden');

      if (data.success && data.results && data.results.length > 0) {
        dropdown.innerHTML = data.results.slice(0, 8).map(item => `
          <div class="px-4 py-2 hover:bg-emerald-50 dark:hover:bg-white/5 cursor-pointer flex items-center justify-between transition" data-select-ticker="${item.ticker}">
            <div class="truncate pr-2">
              <span class="font-bold font-mono text-xs text-gray-900 dark:text-white">${item.ticker}</span>
              <span class="text-[11px] text-gray-500 dark:text-gray-400 truncate block">${item.name || ''}</span>
            </div>
            <span class="badge-profit uppercase text-[9px] font-mono shrink-0">${item.type || 'ASSET'}</span>
          </div>
        `).join('');

        dropdown.classList.remove('hidden');

        dropdown.querySelectorAll('[data-select-ticker]').forEach(el => {
          el.addEventListener('click', async () => {
            const ticker = el.getAttribute('data-select-ticker');
            document.getElementById('txTicker').value = ticker;
            dropdown.classList.add('hidden');

            // Auto-fetch real-time price & currency
            try {
              const qRes = await fetch(`/api/market/quote/${encodeURIComponent(ticker)}`);
              const qData = await qRes.json();
              if (qData.success && qData.quote) {
                if (qData.quote.currentPrice) {
                  const priceEl = document.getElementById('txPrice');
                  priceEl.value = qData.quote.currentPrice;
                  if (priceEl.dataset) priceEl.dataset.autoFilledPrice = 'true';
                }
                if (qData.quote.currency) {
                  const curr = (qData.quote.currency || 'EUR').toUpperCase();
                  document.getElementById('txCurrency').value = curr;
                  const fxRate = await fetchLiveFxRate(curr);
                  document.getElementById('txFxRate').value = fxRate;
                }
                updateCurrencyLabels();
                recalculateModalCountervalue();
              }
            } catch {}
          });
        });
      } else {
        dropdown.innerHTML = '<div class="p-3 text-xs text-gray-400 text-center font-mono">Nessun titolo trovato</div>';
        dropdown.classList.remove('hidden');
      }
    } catch {
      spinner.classList.add('hidden');
    }
  }

  async function loadUserPortfolios() {
    try {
      const res = await fetch('/api/portfolios');
      const data = await res.json();
      if (data.success && data.portfolios) {
        userPortfolios = data.portfolios;
        const select = document.getElementById('txPortfolio');
        if (select) {
          const currentVal = select.value;
          select.innerHTML = userPortfolios.map(p => `
            <option value="${p.id}">${p.name} (${p.currency} - ${p.costBasisMethod})</option>
          `).join('');
          if (currentVal && select.querySelector(`option[value="${currentVal}"]`)) {
            select.value = currentVal;
          }
        }
        updateHoldingsQuickPick({ preserveInputs: true });
      }
    } catch (err) {
      console.warn('Error loading portfolios in modal:', err);
    }
  }

  async function open(options = {}) {
    const openToken = ++currentOpenToken;
    const resolvedPortfolioId = resolveDefaultPortfolioId(options);

    if (!modalContainer) {
      modalContainer = createModalHtml();
      setupEvents();
    }

    await loadUserPortfolios();
    if (openToken !== currentOpenToken) return;

    document.getElementById('transactionForm')?.reset();
    const priceInput = document.getElementById('txPrice');
    if (priceInput && priceInput.dataset) delete priceInput.dataset.autoFilledPrice;
    currentEditingTxId = options.id || null;
    currentEditingOriginalTx = currentEditingTxId ? { ...options } : null;
    const titleEl = document.getElementById('txModalTitle');
    const cleanType = (options.type || 'BUY').toUpperCase();
    const isSell = cleanType === 'SELL';
    const isDirectType = ['DEPOSIT', 'WITHDRAWAL', 'TRANSFER'].includes(cleanType);
    titleEl.textContent = currentEditingTxId
      ? 'Modifica Transazione'
      : (isSell ? 'Nuova Vendita Titolo (SELL)' : (cleanType === 'TRANSFER' ? 'Nuovo Trasferimento tra Portafogli' : 'Nuova Transazione'));

    // Set default date to today
    document.getElementById('txDate').value = options.date ? String(options.date).slice(0, 10) : new Date().toISOString().split('T')[0];

    const txPortfolioSelect = document.getElementById('txPortfolio');
    if (
      txPortfolioSelect &&
      resolvedPortfolioId &&
      (userPortfolios.some(p => String(p.id) === resolvedPortfolioId) || Boolean(normalizePortfolioId(options.portfolioId)))
    ) {
      txPortfolioSelect.value = resolvedPortfolioId;
    }
    if (options.type) document.getElementById('txType').value = cleanType;
    if (cleanType === 'TRANSFER') {
      populateTargetPortfolioOptions(false);
      if (options.linkedPortfolioId) {
        const dstEl = document.getElementById('txTargetPortfolio');
        if (dstEl && dstEl.querySelector(`option[value="${options.linkedPortfolioId}"]`)) {
          dstEl.value = options.linkedPortfolioId;
        }
      }
    }

    const selectedPortfolioId = document.getElementById('txPortfolio').value;
    const openHoldings = getOpenHoldingsInPortfolio(selectedPortfolioId);
    let preselectedHolding = null;
    if (options.assetTicker) {
      preselectedHolding = openHoldings.find(h => String(h.ticker || '').toUpperCase() === String(options.assetTicker).trim().toUpperCase()) || null;
    } else if (!currentEditingTxId && isHoldingQuickPickType(cleanType) && openHoldings.length > 0) {
      preselectedHolding = openHoldings[0];
    }

    const effectiveTicker = options.assetTicker || (preselectedHolding ? preselectedHolding.ticker : '');
    if (effectiveTicker) document.getElementById('txTicker').value = effectiveTicker;
    document.getElementById('txCommission').value = options.commission !== undefined && options.commission !== null ? options.commission : '0.00';
    document.getElementById('txTax').value = options.tax !== undefined && options.tax !== null ? options.tax : '0.00';
    document.getElementById('txNotes').value = options.notes || '';

    // Currency handling
    let curr = options.currency ? options.currency.toUpperCase() : 'EUR';
    // If not passed explicitly, check if effectiveTicker is in portfolio
    if (!options.currency && effectiveTicker) {
      const h = preselectedHolding || getHoldingInPortfolio(selectedPortfolioId, effectiveTicker);
      if (h && h.currency) curr = h.currency.toUpperCase();
    }
    document.getElementById('txCurrency').value = curr;

    // Exchange rate handling
    let resolvedFx = 1.0;
    if (options.exchangeRate && Number(options.exchangeRate) > 0) {
      resolvedFx = Number(options.exchangeRate);
    } else {
      resolvedFx = await fetchLiveFxRate(curr);
    }
    if (openToken !== currentOpenToken) return;
    document.getElementById('txFxRate').value = resolvedFx;

    const optQty = Number(options.quantity) || 0;
    const optPrice = Number(options.price) || 0;
    const optAmt = Number(options.amount) || 0;
    const optComm = Number(options.commission) || 0;
    const optTax = Number(options.tax) || 0;

    if (isDirectType) {
      document.getElementById('txQuantity').value = optQty > 0 ? optQty : '';
      document.getElementById('txPrice').value = optPrice > 0 ? optPrice : '';
      const directVal = Math.abs(Number(options.amount) || 0);
      document.getElementById('txAmount').value = directVal > 0 ? directVal : (optQty > 0 && optPrice > 0 ? Number((optQty * optPrice).toFixed(2)) : '');
    } else {
      // Never leak hidden stale txAmount into quantity*price+/-fees transactions (BUY/SELL/DIVIDEND/INTEREST)
      document.getElementById('txAmount').value = '';
      if ((cleanType === 'DIVIDEND' || cleanType === 'INTEREST') && optQty <= 0 && optPrice <= 0 && optAmt > 0) {
        const fxScale = (curr !== 'EUR' && resolvedFx > 0) ? resolvedFx : 1.0;
        const impliedGross = Math.max(0, (optAmt + optTax) * fxScale + optComm);
        document.getElementById('txQuantity').value = 1;
        document.getElementById('txPrice').value = Number(impliedGross.toFixed(4));
      } else if (!currentEditingTxId && isHoldingQuickPickType(cleanType) && preselectedHolding) {
        const maxQty = Number(preselectedHolding.quantity) || 0;
        document.getElementById('txQuantity').value = optQty > 0 ? optQty : (maxQty > 0 ? maxQty : '');
        if (optPrice > 0) {
          document.getElementById('txPrice').value = optPrice;
        } else if (cleanType === 'SELL') {
          const marketPrc = Number(preselectedHolding.currentPriceNative || preselectedHolding.currentPrice || preselectedHolding.pmcNative || preselectedHolding.pmc || 0);
          document.getElementById('txPrice').value = marketPrc > 0 ? marketPrc.toFixed(2) : '';
          if (priceInput && priceInput.dataset) priceInput.dataset.autoFilledPrice = 'true';
        } else {
          document.getElementById('txPrice').value = '';
        }
      } else {
        document.getElementById('txQuantity').value = optQty > 0 ? optQty : '';
        document.getElementById('txPrice').value = optPrice > 0 ? optPrice : '';
      }
    }

    handleTypeChange({ preserveInputs: true });
    updateCurrencyLabels();
    recalculateModalCountervalue();

    modalContainer.classList.remove('hidden');
    document.body.classList.add('overflow-hidden');
  }

  function close() {
    if (modalContainer) {
      modalContainer.classList.add('hidden');
      document.body.classList.remove('overflow-hidden');
      document.getElementById('transactionForm').reset();
      document.getElementById('txModalAlert').classList.add('hidden');
      const srcEl = document.getElementById('txPortfolio');
      const dstEl = document.getElementById('txTargetPortfolio');
      if (srcEl) srcEl.disabled = false;
      if (dstEl) dstEl.disabled = false;
      currentEditingTxId = null;
      currentEditingOriginalTx = null;
    }
  }

  function setupEvents() {
    document.getElementById('txModalCloseBtn').addEventListener('click', close);
    document.getElementById('txModalCancelBtn').addEventListener('click', close);

    document.getElementById('txPortfolio').addEventListener('change', () => {
      updateHoldingsQuickPick();
      validateSellQuantity();
      if (document.getElementById('txType')?.value === 'TRANSFER') {
        populateTargetPortfolioOptions(true);
        const srcPort = userPortfolios.find(p => String(p.id) === String(document.getElementById('txPortfolio')?.value));
        if (srcPort?.currency && document.getElementById('txCurrency')) {
          document.getElementById('txCurrency').value = srcPort.currency.toUpperCase();
        }
      }
      recalculateModalCountervalue();
    });

    document.getElementById('txTargetPortfolio')?.addEventListener('change', () => {
      recalculateModalCountervalue();
    });

    document.getElementById('txType').addEventListener('change', () => handleTypeChange());

    // Quick-pick holding in portfolio for SELL & DIVIDEND
    document.getElementById('txPortfolioHoldingPick')?.addEventListener('change', async (e) => {
      const ticker = e.target.value;
      if (!ticker) return;

      const type = document.getElementById('txType')?.value;
      const pId = document.getElementById('txPortfolio').value;
      const h = getOpenHoldingsInPortfolio(pId).find(item => String(item.ticker || '').toUpperCase() === ticker.toUpperCase());
      if (h) {
        await applySelectedHolding(h, {
          setQuantity: true,
          setPrice: type === 'SELL',
          clearAutoPrice: type === 'DIVIDEND',
          resolveFx: true
        });
      }
    });

    // Clear auto-filled marker when user manually edits price
    document.getElementById('txPrice')?.addEventListener('input', (e) => {
      if (e.target && e.target.dataset) delete e.target.dataset.autoFilledPrice;
    });

    // Valuta change event
    document.getElementById('txCurrency').addEventListener('change', async (e) => {
      const curr = e.target.value;
      const fxRate = await fetchLiveFxRate(curr);
      document.getElementById('txFxRate').value = fxRate;
      updateCurrencyLabels();
      recalculateModalCountervalue();
    });

    // Dynamic countervalue and validation updates
    ['txQuantity', 'txPrice', 'txCommission', 'txTax', 'txFxRate', 'txAmount'].forEach(id => {
      document.getElementById(id).addEventListener('input', recalculateModalCountervalue);
    });

    document.getElementById('txTicker').addEventListener('input', (e) => {
      validateSellQuantity();
      recalculateModalCountervalue();
      clearTimeout(searchDebounceTimer);
      const val = e.target.value;
      searchDebounceTimer = setTimeout(() => searchTickers(val), 250);
    });

    // Close autocomplete on click outside
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#tickerRow')) {
        const dd = document.getElementById('tickerDropdown');
        if (dd) dd.classList.add('hidden');
      }
    });

    // Form submission
    document.getElementById('transactionForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const alertBox = document.getElementById('txModalAlert');
      const submitBtn = document.getElementById('txModalSubmitBtn');

      const formData = new FormData(e.target);
      const cleanType = (document.getElementById('txType')?.value || formData.get('type') || '').toUpperCase().trim();
      const isDirectType = ['DEPOSIT', 'WITHDRAWAL', 'TRANSFER'].includes(cleanType);
      const selectedPortId = parseInt(document.getElementById('txPortfolio')?.value || formData.get('portfolioId'), 10);
      const selectedTargetPortRaw = document.getElementById('txTargetPortfolio')?.value || formData.get('targetPortfolioId');
      const selectedTargetPortId = selectedTargetPortRaw ? parseInt(selectedTargetPortRaw, 10) : null;
      const payload = {
        portfolioId: selectedPortId,
        type: cleanType,
        assetTicker: formData.get('assetTicker') ? formData.get('assetTicker').trim().toUpperCase() : null,
        date: formData.get('date'),
        quantity: parseFloat(formData.get('quantity')) || 0,
        price: parseFloat(formData.get('price')) || 0,
        commission: parseFloat(formData.get('commission')) || 0,
        tax: parseFloat(formData.get('tax')) || 0,
        exchangeRate: parseFloat(formData.get('exchangeRate')) || 1.0,
        amount: isDirectType ? (parseFloat(formData.get('amount')) || 0) : 0,
        notes: formData.get('notes') ? formData.get('notes').trim() : '',
        ...(cleanType === 'TRANSFER' && selectedTargetPortId ? { targetPortfolioId: selectedTargetPortId } : {})
      };

      // Strict validation before dispatch
      if (payload.type === 'TRANSFER') {
        if (!selectedTargetPortId || selectedTargetPortId === payload.portfolioId) {
          alertBox.className = 'p-3 rounded-xl text-xs font-medium font-mono bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300 border border-rose-200 dark:border-rose-800/40';
          alertBox.textContent = 'Errore: Seleziona un portafoglio di destinazione valido e diverso da quello di origine.';
          alertBox.classList.remove('hidden');
          return;
        }
        if (payload.amount <= 0) {
          alertBox.className = 'p-3 rounded-xl text-xs font-medium font-mono bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300 border border-rose-200 dark:border-rose-800/40';
          alertBox.textContent = 'Errore: Inserisci un importo di trasferimento maggiore di 0.';
          alertBox.classList.remove('hidden');
          return;
        }
        if (!validateTransferLiquidity()) {
          return;
        }
      }

      if (payload.type === 'SELL') {
        if (!validateSellQuantity()) {
          return;
        }
        if (payload.price <= 0) {
          alertBox.className = 'p-3 rounded-xl text-xs font-medium font-mono bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300 border border-rose-200 dark:border-rose-800/40';
          alertBox.textContent = 'Errore: Il prezzo di vendita deve essere maggiore di 0.';
          alertBox.classList.remove('hidden');
          return;
        }
      }

      submitBtn.disabled = true;
      submitBtn.textContent = 'Salvataggio in corso...';

      try {
        const url = currentEditingTxId ? `/api/transactions/${currentEditingTxId}` : '/api/transactions';
        const method = currentEditingTxId ? 'PUT' : 'POST';

        const res = await fetch(url, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });

        const data = await res.json();

        if (res.ok && data.success) {
          try {
            if (selectedPortId) {
              localStorage.setItem('foliotrack_last_tx_portfolio', String(selectedPortId));
            }
          } catch {}
          close();
          // Dispatch custom event to refresh dashboard or transactions table
          document.dispatchEvent(new CustomEvent('transactionSaved', { detail: data }));
          if (typeof window.refreshDashboard === 'function') {
            window.refreshDashboard();
          }
          if (typeof window.loadTransactions === 'function') {
            window.loadTransactions();
          }
          if (typeof window.loadPortfolioDetail === 'function') {
            window.loadPortfolioDetail();
          }
        } else {
          alertBox.className = 'p-3 rounded-xl text-xs font-medium font-mono bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300 border border-rose-200 dark:border-rose-800/40';
          alertBox.textContent = data.error || 'Errore nel salvataggio della transazione.';
          alertBox.classList.remove('hidden');
        }
      } catch (err) {
        alertBox.className = 'p-3 rounded-xl text-xs font-medium font-mono bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300 border border-rose-200 dark:border-rose-800/40';
        alertBox.textContent = 'Errore di connessione: ' + err.message;
        alertBox.classList.remove('hidden');
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = payload.type === 'SELL'
          ? (currentEditingTxId ? 'Aggiorna Vendita (SELL)' : 'Conferma Vendita (SELL)')
          : (payload.type === 'TRANSFER'
            ? (currentEditingTxId ? 'Aggiorna Trasferimento' : 'Esegui Trasferimento')
            : (currentEditingTxId ? 'Aggiorna Movimento' : 'Salva Movimento'));
      }
    });
  }

  // Auto-bind generic [data-open-tx-modal] and #addTxBtn buttons (avoid overriding explicit #newTxBtn handlers)
  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('[data-open-tx-modal], #addTxBtn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        const pId = resolveDefaultPortfolioId({}, btn);
        open(pId ? { portfolioId: parseInt(pId, 10) } : {});
      });
    });
  });

  window.TransactionModal = {
    open,
    close,
    recalculateModalCountervalue,
    validateSellQuantity,
    getCurrencySymbol,
    resolveDefaultPortfolioId
  };
})();
