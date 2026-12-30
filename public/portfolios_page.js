/**
 * FolioTrack Portfolios Page Controller
 * Manages Create, Read, Update, Delete for Portfolios and coordinates multi-portfolio views.
 */

let allPortfolios = [];
let globalTotals = null;
let archivedPortfoliosCount = 0;

document.addEventListener('DOMContentLoaded', () => {
  loadPortfolios();

  document.getElementById('addPortfolioBtn')?.addEventListener('click', () => openPortfolioModal());
  document.getElementById('closePortfolioModalBtn')?.addEventListener('click', closePortfolioModal);
  document.getElementById('cancelPortfolioModalBtn')?.addEventListener('click', closePortfolioModal);
  document.getElementById('portfolioForm')?.addEventListener('submit', handleSavePortfolio);

  const typeSelect = document.getElementById('modalPortfolioType');
  if (typeSelect) {
    typeSelect.addEventListener('change', () => {
      const pensionGroup = document.getElementById('modalPensionTaxGroup');
      const tfrGroup = document.getElementById('modalTfrTaxGroup');
      const taxInput = document.getElementById('modalPortfolioTaxRate');
      const tfrSalInput = document.getElementById('modalPortfolioTfrSalary');
      if (pensionGroup) {
        if (typeSelect.value === 'Pensione') {
          pensionGroup.classList.remove('hidden');
          if (taxInput && (!taxInput.value || taxInput.value === '0')) {
            taxInput.value = '15';
          }
        } else {
          pensionGroup.classList.add('hidden');
        }
      }
      if (tfrGroup) {
        if (typeSelect.value === 'TFR') {
          tfrGroup.classList.remove('hidden');
          if (tfrSalInput && (!tfrSalInput.value || Number(tfrSalInput.value) <= 0)) {
            tfrSalInput.value = '35000';
          }
        } else {
          tfrGroup.classList.add('hidden');
        }
      }
    });
  }

  // Close modal when clicking on backdrop
  document.getElementById('portfolioModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'portfolioModal') closePortfolioModal();
  });
});

function showToast(msg, isError = false) {
  const toast = document.createElement('div');
  toast.className = `fixed bottom-6 right-6 z-50 px-4 py-3 rounded-2xl shadow-xl border text-xs font-mono transition-all transform duration-300 ${
    isError
      ? 'bg-rose-50 dark:bg-rose-950/80 border-rose-500/30 text-rose-700 dark:text-rose-300'
      : 'bg-emerald-50 dark:bg-emerald-950/80 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
  }`;
  toast.innerHTML = msg;
  document.body.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    setTimeout(() => toast.remove(), 300);
  }, 4000);
}

const fmtEur = (v) => '€ ' + Math.round(Number(v) || 0).toLocaleString('it-IT', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 0
});

const fmtEurSigned = (v) => {
  const n = Math.round(Number(v) || 0);
  const sign = n > 0 ? '+' : (n < 0 ? '-' : '');
  return `${sign}€ ${Math.abs(n).toLocaleString('it-IT', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  })}`;
};

const fmtPct = (v) => {
  const n = Number(v) || 0;
  return (n >= 0 ? '+' : '') + n.toFixed(2) + '%';
};

function isMobileView() {
  return window.innerWidth < 768 ||
    document.title.includes('Mobile') ||
    Boolean(document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')) ||
    new URLSearchParams(window.location.search).get('view') === 'mobile';
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderMobilePortfolios(portfolios) {
  const totValue = globalTotals?.totalValue !== undefined
    ? Number(globalTotals.totalValue) || 0
    : portfolios.reduce((sum, p) => p.include_in_totals ? sum + (Number(p.totalValue) || 0) : sum, 0);
  const totCash = globalTotals?.currentCash !== undefined
    ? Number(globalTotals.currentCash) || 0
    : portfolios.reduce((sum, p) => p.include_in_totals ? sum + (Number(p.currentCash) || 0) : sum, 0);
  const totGain = globalTotals?.unrealizedPnl !== undefined
    ? Number(globalTotals.unrealizedPnl) || 0
    : portfolios.reduce((sum, p) => p.include_in_totals ? sum + (Number(p.unrealizedPnl ?? p.metrics?.unrealizedPnl) || 0) : sum, 0);
  const totRealized = globalTotals?.realizedPnl !== undefined
    ? Number(globalTotals.realizedPnl) || 0
    : portfolios.reduce((sum, p) => p.include_in_totals ? sum + (Number(p.realizedPnl ?? p.metrics?.realizedPnl) || 0) : sum, 0);
  const isTotGainPos = totGain >= 0;
  const isTotRealizedPos = totRealized >= 0;
  const activeCount = portfolios.filter(p => p.include_in_totals).length;

  let summaryHtml = '';
  if (portfolios.length > 1 || (portfolios.length >= 1 && archivedPortfoliosCount > 0)) {
    summaryHtml = `
      <div class="signature-card p-2.5 px-3 bg-gradient-to-r from-emerald-500/10 via-emerald-500/5 to-transparent border border-emerald-500/20">
        <div class="flex items-center justify-between text-[10px] font-mono font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
          <span>Totale Portafogli</span>
          <span>${activeCount}/${portfolios.length} inclusi nei calcoli</span>
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-1 pt-1 border-t border-emerald-500/15 font-mono">
          <div>
            <span class="text-[9px] uppercase font-bold text-gray-400 block tracking-wider">Controvalore</span>
            <div class="mt-0.5">
              <span class="text-xs font-bold text-gray-900 dark:text-white tabular-nums">${fmtEur(totValue)}</span>
            </div>
          </div>
          <div>
            <span class="text-[9px] uppercase font-bold text-gray-400 block tracking-wider">Liquidità</span>
            <div class="mt-0.5">
              <span class="text-xs font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">${fmtEur(totCash)}</span>
            </div>
          </div>
          <div>
            <span class="text-[9px] uppercase font-bold text-gray-400 block tracking-wider truncate">Gain Aperte</span>
            <div class="mt-0.5">
              <span class="text-xs font-bold tabular-nums ${isTotGainPos ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}">${fmtEurSigned(totGain)}</span>
            </div>
          </div>
          <div class="text-right sm:text-left">
            <span class="text-[9px] uppercase font-bold text-gray-400 block tracking-wider truncate">Gain Chiuse</span>
            <div class="mt-0.5">
              <span class="text-xs font-bold tabular-nums ${isTotRealizedPos ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}">${fmtEurSigned(totRealized)}</span>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  const cardsHtml = portfolios.map(p => {
    const pnl = p.unrealizedPnl !== undefined ? Number(p.unrealizedPnl) : (p.metrics?.unrealizedPnl || 0);
    const pnlPct = p.unrealizedPnlPercent !== undefined ? Number(p.unrealizedPnlPercent) : (p.metrics?.unrealizedPnlPercent || 0);
    const isPos = pnl >= 0;
    const badgePnlClass = isPos ? 'text-emerald-600 dark:text-emerald-400 font-bold' : 'text-rose-600 dark:text-rose-400 font-bold';
    const realizedPnl = p.realizedPnl !== undefined ? Number(p.realizedPnl) : (p.metrics?.realizedPnl || 0);
    const isRealizedPos = realizedPnl >= 0;
    const isIncluded = Boolean(p.include_in_totals);
    const isTfr = p.type === 'TFR' || Boolean(p.taxation?.isTfr);
    const isPension = p.type === 'Pensione' && !isTfr;
    const hasNetNavTax = isPension || isTfr;
    const pensionTaxRate = p.taxRate !== null && p.taxRate !== undefined && !isNaN(Number(p.taxRate)) ? Number(p.taxRate) : 15.0;
    const isComposedTax = Boolean(p.taxation?.isComposed);
    const pensionTaxBadgeLabel = isTfr
      ? (p.taxation?.taxRateFormatted || '25% IRPEF')
      : (isComposedTax
        ? `${Number(p.taxation.effectiveRateOnNavPct || 0).toLocaleString('it-IT', { maximumFractionDigits: 2 })}% su NAV`
        : `-${pensionTaxRate}%`);
    const netValue = p.netValue !== undefined ? Number(p.netValue) : (p.metrics?.netValue !== undefined ? Number(p.metrics.netValue) : (p.totalValue * (1 - pensionTaxRate / 100)));
    const activeHoldingsCount = Array.isArray(p.metrics?.holdings) ? p.metrics.holdings.filter(h => (Number(h.quantity) || 0) > 1e-6).length : (Number(p.assetCount) || 0);
    const canArchive = Math.abs(Number(p.currentCash) || 0) <= 0.01 && activeHoldingsCount === 0;

    return `
      <div class="signature-card p-2.5 px-3 flex flex-col justify-between gap-1.5 hover:bg-gray-50/50 dark:hover:bg-white/[0.02] active:scale-[0.99] transition cursor-pointer ${!isIncluded ? 'opacity-85 border-dashed border-gray-300 dark:border-white/10' : ''}" onclick="location.href='/portfolios/${p.id}'">
        <!-- Line 1: Header (Name, Type Badge, Pillow Switch & Actions) -->
        <div class="flex items-center justify-between min-w-0">
          <div class="flex items-center space-x-1.5 min-w-0 overflow-hidden">
            <span class="w-2.5 h-2.5 rounded-full shrink-0 shadow-xs" style="background-color: ${p.color || '#4f6b92'};"></span>
            <h3 class="text-xs font-bold text-gray-900 dark:text-white truncate font-sans tracking-tight">${escapeHtml(p.name)}</h3>
            <span class="text-[9px] font-mono px-1.5 py-0.2 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-semibold shrink-0">
              ${escapeHtml(p.type)}
            </span>
          </div>

          <div class="flex items-center space-x-2 shrink-0 ml-1" onclick="event.stopPropagation()">
            <!-- Pillow Switch Only -->
            <label class="ft-switch-container inline-flex items-center cursor-pointer select-none shrink-0" title="${isIncluded ? 'Incluso nei calcoli e totali. Tocca per escludere.' : 'Escluso dai calcoli e totali. Tocca per includere.'}">
              <input type="checkbox" switch class="sr-only" ${isIncluded ? 'checked' : ''} onchange="togglePortfolioInclude(${p.id}, this.checked, event)">
              <div class="ft-pillow-switch sm ${isIncluded ? 'active' : ''}" data-switch-id="${p.id}">
                <span class="ft-switch-knob"></span>
              </div>
            </label>

            <button onclick="openPortfolioModal(${p.id})" class="p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 rounded transition" title="Modifica dati portafoglio">
              <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
              </svg>
            </button>
            <button onclick="archivePortfolio(${p.id}, '${escapeQuote(p.name)}')" class="p-1 rounded transition ${canArchive ? 'text-amber-600 dark:text-amber-400 hover:bg-amber-500/10' : 'text-gray-300 dark:text-gray-600 cursor-not-allowed'}" title="${canArchive ? 'Archivia portafoglio (storico preservato)' : 'Archiviabile solo con liquidità 0 e nessun asset presente'}">
              <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4" />
              </svg>
            </button>
            <button onclick="deletePortfolio(${p.id}, '${escapeQuote(p.name)}')" class="p-1 text-gray-400 hover:text-rose-500 rounded transition" title="Elimina portafoglio">
              <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
              </svg>
            </button>
            <span class="text-gray-400 text-xs ml-0.5">&rarr;</span>
          </div>
        </div>

        <!-- Line 2: Dati essenziali: Controvalore e Liquidità -->
        <div class="grid grid-cols-2 gap-2 pt-1 border-t border-gray-100 dark:border-white/5 font-mono">
          <div>
            ${hasNetNavTax ? `
              <span class="text-[9px] uppercase font-bold text-gray-400 block tracking-wider">Lordo &bull; <span class="text-emerald-600 dark:text-emerald-400">Netto (${escapeHtml(pensionTaxBadgeLabel)})</span></span>
              <div class="flex items-baseline space-x-1 mt-0.5">
                <span class="text-xs font-bold text-gray-900 dark:text-white tabular-nums">${fmtEur(p.totalValue)}</span>
                <span class="text-xs font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">/ ${fmtEur(netValue)}</span>
              </div>
            ` : `
              <span class="text-[9px] uppercase font-bold text-gray-400 block tracking-wider">Controvalore</span>
              <div class="mt-0.5">
                <span class="text-sm font-bold text-gray-900 dark:text-white tabular-nums">${fmtEur(p.totalValue)}</span>
              </div>
            `}
          </div>

          <div class="text-right">
            <span class="text-[9px] uppercase font-bold text-gray-400 block tracking-wider">Liquidità</span>
            <div class="mt-0.5">
              <span class="text-sm font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">${fmtEur(p.currentCash)}</span>
            </div>
          </div>
        </div>

        <!-- Line 3: Gain Posizioni Aperte e Chiuse -->
        <div class="grid grid-cols-2 gap-1.5 font-mono text-[10px]">
          <div class="p-1.5 px-2 rounded-lg bg-gray-50/80 dark:bg-white/[0.03] border border-gray-100 dark:border-white/5">
            <span class="uppercase font-bold text-gray-400 tracking-wider block text-[9px]">Gain Pos. Aperte</span>
            <div class="flex items-baseline space-x-1 mt-0.5">
              <span class="font-bold tabular-nums ${badgePnlClass}">${fmtEurSigned(pnl)}</span>
              <span class="text-[9px] font-semibold tabular-nums ${badgePnlClass}">(${fmtPct(pnlPct)})</span>
            </div>
          </div>
          <div class="p-1.5 px-2 rounded-lg bg-gray-50/80 dark:bg-white/[0.03] border border-gray-100 dark:border-white/5">
            <span class="uppercase font-bold text-gray-400 tracking-wider block text-[9px]">Gain Pos. Chiuse</span>
            <div class="mt-0.5">
              <span class="font-bold tabular-nums ${isRealizedPos ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}">${fmtEurSigned(realizedPnl)}</span>
            </div>
          </div>
        </div>
      </div>
    `;
  }).join('');

  return summaryHtml + cardsHtml;
}

function renderDesktopPortfolios(portfolios) {
  const totValue = globalTotals?.totalValue !== undefined
    ? Number(globalTotals.totalValue) || 0
    : portfolios.reduce((sum, p) => p.include_in_totals ? sum + (Number(p.totalValue) || 0) : sum, 0);
  const totCash = globalTotals?.currentCash !== undefined
    ? Number(globalTotals.currentCash) || 0
    : portfolios.reduce((sum, p) => p.include_in_totals ? sum + (Number(p.currentCash) || 0) : sum, 0);
  const totInvested = globalTotals?.investedCapital !== undefined
    ? Number(globalTotals.investedCapital) || 0
    : portfolios.reduce((sum, p) => p.include_in_totals ? sum + (Number(p.investedCapital) || 0) : sum, 0);
  const totGain = globalTotals?.unrealizedPnl !== undefined
    ? Number(globalTotals.unrealizedPnl) || 0
    : portfolios.reduce((sum, p) => p.include_in_totals ? sum + (Number(p.unrealizedPnl ?? p.metrics?.unrealizedPnl) || 0) : sum, 0);
  const totRealized = globalTotals?.realizedPnl !== undefined
    ? Number(globalTotals.realizedPnl) || 0
    : portfolios.reduce((sum, p) => p.include_in_totals ? sum + (Number(p.realizedPnl ?? p.metrics?.realizedPnl) || 0) : sum, 0);
  const totCostBasis = totValue - totGain - totCash;
  const totGainPct = totCostBasis > 0 ? (totGain / totCostBasis) * 100 : 0;
  const isTotGainPos = totGain >= 0;
  const isTotRealizedPos = totRealized >= 0;
  const activeCount = portfolios.filter(p => p.include_in_totals).length;

  let summaryHtml = '';
  if (portfolios.length > 1 || (portfolios.length >= 1 && archivedPortfoliosCount > 0)) {
    const archivedNote = archivedPortfoliosCount > 0 ? ` • ${archivedPortfoliosCount} archiviato/i (storico incluso)` : '';
    summaryHtml = `
      <div class="col-span-full signature-card p-4 px-6 bg-gradient-to-r from-emerald-500/10 via-emerald-500/5 to-transparent border border-emerald-500/20 flex flex-wrap items-center justify-between gap-4">
        <div class="flex items-center space-x-3">
          <div class="w-3 h-3 rounded-full bg-emerald-500 animate-pulse"></div>
          <div>
            <div class="text-xs font-mono font-bold text-gray-900 dark:text-white uppercase tracking-wider">Patrimonio Globale Aggregato</div>
            <div class="text-[11px] font-mono text-gray-500 dark:text-gray-400 mt-0.5">
              ${activeCount} su ${portfolios.length} portafogli attivi inclusi nei calcoli e nelle performance${archivedNote}
            </div>
          </div>
        </div>
        <div class="flex items-center gap-6 font-mono text-xs">
          <div>
            <span class="text-[10px] uppercase font-bold text-gray-400 block tracking-wider">Controvalore Totale</span>
            <span class="text-base font-bold text-gray-900 dark:text-white tabular-nums">${fmtEur(totValue)}</span>
          </div>
          <div>
            <span class="text-[10px] uppercase font-bold text-gray-400 block tracking-wider">Liquidità Totale</span>
            <span class="text-base font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">${fmtEur(totCash)}</span>
          </div>
          <div>
            <span class="text-[10px] uppercase font-bold text-gray-400 block tracking-wider">Capitale Versato</span>
            <span class="text-base font-bold text-gray-700 dark:text-gray-300 tabular-nums">${fmtEur(totInvested)}</span>
          </div>
          <div>
            <span class="text-[10px] uppercase font-bold text-gray-400 block tracking-wider">Gain Pos. Aperte</span>
            <span class="text-base font-bold tabular-nums ${isTotGainPos ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}">
              ${fmtEurSigned(totGain)} <span class="text-xs font-semibold">(${fmtPct(totGainPct)})</span>
            </span>
          </div>
          <div>
            <span class="text-[10px] uppercase font-bold text-gray-400 block tracking-wider">Gain Pos. Chiuse</span>
            <span class="text-base font-bold tabular-nums ${isTotRealizedPos ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}">
              ${fmtEurSigned(totRealized)}
            </span>
          </div>
        </div>
      </div>
    `;
  }

  const cardsHtml = portfolios.map(p => {
    const pnl = p.unrealizedPnl !== undefined ? Number(p.unrealizedPnl) : (p.metrics?.unrealizedPnl || 0);
    const pnlPct = p.unrealizedPnlPercent !== undefined ? Number(p.unrealizedPnlPercent) : (p.metrics?.unrealizedPnlPercent || 0);
    const isPos = pnl >= 0;
    const badgePnlClass = isPos ? 'badge-profit' : 'badge-loss';
    const realizedPnl = p.realizedPnl !== undefined ? Number(p.realizedPnl) : (p.metrics?.realizedPnl || 0);
    const isRealizedPos = realizedPnl >= 0;
    const isIncluded = Boolean(p.include_in_totals);
    const isTfr = p.type === 'TFR' || Boolean(p.taxation?.isTfr);
    const isPension = p.type === 'Pensione' && !isTfr;
    const hasNetNavTax = isPension || isTfr;
    const pensionTaxRate = p.taxRate !== null && p.taxRate !== undefined && !isNaN(Number(p.taxRate)) ? Number(p.taxRate) : 15.0;
    const isComposedTax = Boolean(p.taxation?.isComposed);
    const pensionTaxShortLabel = isTfr
      ? (p.taxation?.taxRateFormatted || '25% IRPEF')
      : (isComposedTax
        ? `${Number(p.taxation.effectiveRateOnNavPct || 0).toLocaleString('it-IT', { maximumFractionDigits: 2 })}% su NAV`
        : `-${pensionTaxRate}%`);
    const netValue = p.netValue !== undefined ? Number(p.netValue) : (p.metrics?.netValue !== undefined ? Number(p.metrics.netValue) : (p.totalValue * (1 - pensionTaxRate / 100)));
    const estimatedTax = p.estimatedTax !== undefined ? Number(p.estimatedTax) : (p.metrics?.estimatedTax !== undefined ? Number(p.metrics.estimatedTax) : (p.totalValue * (pensionTaxRate / 100)));
    const activeHoldingsCount = Array.isArray(p.metrics?.holdings) ? p.metrics.holdings.filter(h => (Number(h.quantity) || 0) > 1e-6).length : (Number(p.assetCount) || 0);
    const canArchive = Math.abs(Number(p.currentCash) || 0) <= 0.01 && activeHoldingsCount === 0;

    return `
      <div class="signature-card p-6 flex flex-col justify-between relative group hover:shadow-lg transition-all duration-200 ${!isIncluded ? 'opacity-85 border-dashed border-gray-300 dark:border-white/10' : ''}">
        <div>
          <!-- Card Header -->
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center space-x-2.5 min-w-0">
              <span class="w-3.5 h-3.5 rounded-full shrink-0 shadow-sm" style="background-color: ${p.color || '#4f6b92'};"></span>
              <span class="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-mono">
                ${escapeHtml(p.type)}
              </span>
              <span class="text-[10px] font-mono px-2 py-0.5 rounded-full bg-gray-100 dark:bg-white/5 text-gray-500 uppercase font-semibold">
                ${escapeHtml(p.currency)}
              </span>
              <span class="text-[10px] font-mono px-2 py-0.5 rounded-full bg-gray-100 dark:bg-white/5 text-gray-400 uppercase">
                ${escapeHtml(p.costBasisMethod)}
              </span>
            </div>
            
            <!-- Pillow Switch Only -->
            <label class="ft-switch-container inline-flex items-center cursor-pointer select-none shrink-0" onclick="event.stopPropagation()" title="${isIncluded ? 'Incluso nei calcoli, performance e totali globali. Clicca per escludere.' : 'Escluso da ogni calcolo e totale globale. Clicca per includere.'}">
              <input type="checkbox" switch class="sr-only" ${isIncluded ? 'checked' : ''} onchange="togglePortfolioInclude(${p.id}, this.checked, event)">
              <div class="ft-pillow-switch ${isIncluded ? 'active' : ''}" data-switch-id="${p.id}">
                <span class="ft-switch-knob"></span>
              </div>
            </label>
          </div>

          <!-- Title & Total Value -->
          <div class="mt-4">
            <h3 class="text-lg font-bold text-gray-900 dark:text-white tracking-tight">${escapeHtml(p.name)}</h3>
            ${hasNetNavTax ? `
              <div class="mt-2 flex items-baseline gap-4 flex-wrap">
                <div>
                  <span class="text-[10px] font-mono uppercase tracking-wider text-gray-400 block font-semibold">Lordo</span>
                  <div class="text-3xl font-bold font-mono text-gray-900 dark:text-white tabular-nums tracking-tight">
                    ${fmtEur(p.totalValue)}
                  </div>
                </div>
                <div class="border-l border-gray-200 dark:border-white/10 pl-3">
                  <span class="text-[10px] font-mono uppercase tracking-wider text-emerald-600 dark:text-emerald-400 block font-semibold">
                    Netto (${escapeHtml(pensionTaxShortLabel)})
                  </span>
                  <div class="text-2xl font-bold font-mono text-emerald-600 dark:text-emerald-400 tabular-nums tracking-tight">
                    ${fmtEur(netValue)}
                  </div>
                </div>
              </div>
            ` : `
              <div class="mt-2 text-3xl font-bold font-mono text-gray-900 dark:text-white tabular-nums tracking-tight">
                ${fmtEur(p.totalValue)}
              </div>
            `}
          </div>

          <!-- P&L Blocks: Posizioni Aperte e Chiuse -->
          <div class="mt-3.5 grid grid-cols-2 gap-2.5 font-mono">
            <div class="p-2.5 rounded-xl bg-gray-50/80 dark:bg-white/[0.03] border border-gray-100 dark:border-white/5 flex flex-col justify-between">
              <div>
                <span class="text-[10px] uppercase font-bold text-gray-400 block tracking-wider truncate" title="Gain Posizioni Aperte">Gain Pos. Aperte</span>
                <span class="text-[10px] text-gray-400 dark:text-gray-500">non realizzato</span>
              </div>
              <div class="mt-1">
                <span class="text-sm font-bold tabular-nums block ${isPos ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}">
                  ${fmtEurSigned(pnl)}
                </span>
                <span class="${badgePnlClass} text-[10px] tabular-nums inline-block mt-0.5">
                  ${fmtPct(pnlPct)}
                </span>
              </div>
            </div>

            <div class="p-2.5 rounded-xl bg-gray-50/80 dark:bg-white/[0.03] border border-gray-100 dark:border-white/5 flex flex-col justify-between">
              <div>
                <span class="text-[10px] uppercase font-bold text-gray-400 block tracking-wider truncate" title="Gain Posizioni Chiuse">Gain Pos. Chiuse</span>
                <span class="text-[10px] text-gray-400 dark:text-gray-500">realizzato</span>
              </div>
              <div class="mt-1">
                <span class="text-sm font-bold tabular-nums block ${isRealizedPos ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}">
                  ${fmtEurSigned(realizedPnl)}
                </span>
                <span class="text-[10px] text-gray-400 font-semibold inline-block mt-0.5">
                  ${(p.closedPositions || p.metrics?.closedPositions || []).length} vendite
                </span>
              </div>
            </div>
          </div>

          <!-- Metrics Breakdown Grid -->
          <div class="mt-4 pt-4 border-t border-gray-100 dark:border-white/5 grid grid-cols-2 gap-3 text-xs font-mono">
            <div>
              <span class="text-gray-400 text-[10px] uppercase block">Liquidità</span>
              <span class="font-bold text-gray-800 dark:text-gray-200 tabular-nums">${fmtEur(p.currentCash)}</span>
            </div>
            <div>
              <span class="text-gray-400 text-[10px] uppercase block">Versato</span>
              <span class="font-bold text-gray-800 dark:text-gray-200 tabular-nums">${fmtEur(p.investedCapital)}</span>
            </div>
            <div>
              <span class="text-gray-400 text-[10px] uppercase block">Asset Censiti</span>
              <span class="font-bold text-gray-800 dark:text-gray-200 tabular-nums">${p.assetCount} titoli</span>
            </div>
            <div>
              ${hasNetNavTax ? `
                <span class="text-gray-400 text-[10px] uppercase block">Imp. Stimata (${escapeHtml(pensionTaxShortLabel)})</span>
                <span class="font-bold text-blue-600 dark:text-blue-400 tabular-nums">${fmtEur(estimatedTax)}</span>
              ` : `
                <span class="text-gray-400 text-[10px] uppercase block">Data Inizio</span>
                <span class="text-gray-600 dark:text-gray-400 tabular-nums">${escapeHtml(p.startDate || '-')}</span>
              `}
            </div>
          </div>
        </div>

        <!-- Bottom Action Buttons -->
        <div class="mt-6 pt-4 border-t border-gray-100 dark:border-white/5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div class="flex items-center space-x-1.5">
            <a href="/portfolios/${p.id}" class="btn-pill px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-medium inline-flex items-center space-x-1 shadow-sm" title="Scheda Dettaglio">
              <span>🔍 Dettaglio</span>
            </a>
            <a href="/transactions?portfolioId=${p.id}" class="btn-pill px-2 py-1.5 border border-gray-300 dark:border-white/10 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 font-mono text-[11px]" title="Movimenti del portafoglio">
              📋 Movimenti
            </a>
            <a href="/history?portfolioId=${p.id}" class="btn-pill px-2 py-1.5 border border-gray-300 dark:border-white/10 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 font-mono text-[11px]" title="Flussi & Fisco">
              📈 Flussi
            </a>
            ${isPension ? `
              <a href="/portfolios/${p.id}?openPensionAnnual=1" class="btn-pill px-2 py-1.5 border border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-300 hover:bg-teal-500/20 font-mono text-[11px]" title="Inserisci dati annuali del fondo pensione">
                🛡️ Annuale
              </a>
            ` : ''}
          </div>

          <div class="flex items-center space-x-1.5">
            <button onclick="openPortfolioModal(${p.id})" class="btn-pill px-2.5 py-1.5 border border-gray-300 dark:border-white/10 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 inline-flex items-center space-x-1" title="Modifica dati portafoglio">
              <span>✏️</span>
            </button>
            <button onclick="archivePortfolio(${p.id}, '${escapeQuote(p.name)}')" class="btn-pill px-2.5 py-1.5 border inline-flex items-center space-x-1 ${canArchive ? 'border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10' : 'border-gray-200 dark:border-white/5 text-gray-300 dark:text-gray-600 cursor-not-allowed'}" title="${canArchive ? 'Archivia portafoglio (solo con liquidità 0 e 0 asset • storico mantenuto)' : 'Archiviabile solo con liquidità 0 e nessun asset presente'}">
              <span>📦</span>
            </button>
            <button onclick="deletePortfolio(${p.id}, '${escapeQuote(p.name)}')" class="btn-pill px-2.5 py-1.5 border border-rose-500/30 text-rose-600 hover:bg-rose-500/10 inline-flex items-center space-x-1" title="Elimina portafoglio e tutti i movimenti">
              <span>🗑️</span>
            </button>
          </div>
        </div>
      </div>
    `;
  }).join('');

  return summaryHtml + cardsHtml;
}

function renderPortfolios(portfolios) {
  const container = document.getElementById('portfolios-list');
  if (!container) return;

  if (!portfolios || portfolios.length === 0) {
    container.innerHTML = `
      <div class="col-span-full signature-card p-12 text-center text-xs font-mono text-gray-400 space-y-4">
        <p class="text-base font-bold text-gray-700 dark:text-gray-300">Nessun portafoglio configurato</p>
        <p>Crea il tuo primo portafoglio per iniziare a tracciare titoli, liquidità e movimenti.</p>
        <button onclick="openPortfolioModal()" class="btn-pill px-5 py-2.5 bg-emerald-600 text-white font-semibold shadow-md">
          + Crea Portafoglio Ora
        </button>
      </div>
    `;
    return;
  }

  if (isMobileView()) {
    container.innerHTML = renderMobilePortfolios(portfolios);
  } else {
    container.innerHTML = renderDesktopPortfolios(portfolios);
  }
}

/**
 * Loads portfolios from API and renders the cards.
 */
async function loadPortfolios() {
  const container = document.getElementById('portfolios-list');
  if (!container) return;

  try {
    const res = await fetch('/api/portfolios');
    const data = await res.json();
    if (!data.success) {
      container.innerHTML = `<div class="col-span-full text-center py-12 text-xs font-mono text-rose-500">Errore: ${data.error}</div>`;
      return;
    }

    allPortfolios = data.portfolios || [];
    globalTotals = data.totals || null;
    archivedPortfoliosCount = Number(data.archivedCount) || 0;
    renderPortfolios(allPortfolios);
  } catch (err) {
    container.innerHTML = `<div class="col-span-full text-center py-12 text-xs font-mono text-rose-500">Errore di rete: ${err.message}</div>`;
  }
}

let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (allPortfolios.length > 0) {
      renderPortfolios(allPortfolios);
    }
  }, 150);
});

function escapeQuote(str) {
  return String(str || '').replace(/'/g, "\\'").replace(/"/g, '&quot;');
}

/**
 * Opens the modal in create or edit mode.
 * @param {number} [portfolioId]
 */
function openPortfolioModal(portfolioId = null) {
  const modal = document.getElementById('portfolioModal');
  const title = document.getElementById('portfolioModalTitle');
  const form = document.getElementById('portfolioForm');
  const pensionGroup = document.getElementById('modalPensionTaxGroup');
  const tfrGroup = document.getElementById('modalTfrTaxGroup');
  const taxInput = document.getElementById('modalPortfolioTaxRate');
  const irpefInput = document.getElementById('modalPortfolioIrpefRate');
  const enrollInput = document.getElementById('modalPortfolioEnrollmentYear');
  const tfrSalInput = document.getElementById('modalPortfolioTfrSalary');
  if (!modal || !form) return;

  form.reset();
  document.getElementById('modalPortfolioId').value = portfolioId || '';

  if (portfolioId) {
    title.textContent = 'Modifica Portafoglio';
    const p = allPortfolios.find(x => x.id === portfolioId);
    if (p) {
      document.getElementById('modalPortfolioName').value = p.name || '';
      document.getElementById('modalPortfolioType').value = p.type || 'Investimento';
      document.getElementById('modalPortfolioCurrency').value = p.currency || 'EUR';
      document.getElementById('modalPortfolioCostBasis').value = p.costBasisMethod || 'WAC';
      document.getElementById('modalPortfolioStartDate').value = p.startDate || new Date().toISOString().split('T')[0];
      document.getElementById('modalPortfolioInitialCash').value = p.initialCash || 0;
      document.getElementById('modalPortfolioColor').value = p.color || '#4f6b92';
      document.getElementById('modalPortfolioIncludeTotals').checked = Boolean(p.include_in_totals);

      if (p.type === 'Pensione') {
        if (pensionGroup) pensionGroup.classList.remove('hidden');
        if (tfrGroup) tfrGroup.classList.add('hidden');
        if (taxInput) taxInput.value = p.taxRate !== null && p.taxRate !== undefined ? p.taxRate : 15;
        if (irpefInput) irpefInput.value = p.pensionIrpefRate !== null && p.pensionIrpefRate !== undefined ? p.pensionIrpefRate : 25;
        if (enrollInput) enrollInput.value = p.pensionEnrollmentYear || '';
      } else if (p.type === 'TFR') {
        if (pensionGroup) pensionGroup.classList.add('hidden');
        if (tfrGroup) tfrGroup.classList.remove('hidden');
        if (tfrSalInput) tfrSalInput.value = p.tfrAvgSalary !== null && p.tfrAvgSalary !== undefined ? p.tfrAvgSalary : 35000;
      } else {
        if (pensionGroup) pensionGroup.classList.add('hidden');
        if (tfrGroup) tfrGroup.classList.add('hidden');
        if (taxInput) taxInput.value = '';
        if (irpefInput) irpefInput.value = '25';
        if (enrollInput) enrollInput.value = '';
        if (tfrSalInput) tfrSalInput.value = '35000';
      }
    }
  } else {
    title.textContent = 'Nuovo Portafoglio';
    document.getElementById('modalPortfolioStartDate').value = new Date().toISOString().split('T')[0];
    document.getElementById('modalPortfolioInitialCash').value = 0;
    document.getElementById('modalPortfolioColor').value = '#4f6b92';
    document.getElementById('modalPortfolioIncludeTotals').checked = true;
    if (pensionGroup) pensionGroup.classList.add('hidden');
    if (tfrGroup) tfrGroup.classList.add('hidden');
    if (taxInput) taxInput.value = '15';
    if (irpefInput) irpefInput.value = '25';
    if (enrollInput) enrollInput.value = '';
    if (tfrSalInput) tfrSalInput.value = '35000';
  }

  modal.classList.remove('hidden');
}

function closePortfolioModal() {
  const modal = document.getElementById('portfolioModal');
  if (modal) modal.classList.add('hidden');
}

/**
 * Handles Form submission for Create and Edit.
 */
async function handleSavePortfolio(e) {
  e.preventDefault();
  const saveBtn = document.getElementById('savePortfolioBtn');
  if (saveBtn) saveBtn.disabled = true;

  const id = document.getElementById('modalPortfolioId').value;
  const isEdit = Boolean(id);

  const type = document.getElementById('modalPortfolioType').value;
  const taxRateInput = document.getElementById('modalPortfolioTaxRate');
  const irpefInput = document.getElementById('modalPortfolioIrpefRate');
  const enrollInput = document.getElementById('modalPortfolioEnrollmentYear');
  const tfrSalInput = document.getElementById('modalPortfolioTfrSalary');
  let taxRateVal = null;
  let irpefRateVal = null;
  let enrollYearVal = null;
  let tfrAvgSalaryVal = null;
  if (type === 'Pensione') {
    if (taxRateInput) {
      taxRateVal = parseFloat(taxRateInput.value);
      if (isNaN(taxRateVal) || taxRateVal < 0) taxRateVal = 15.0;
    }
    if (irpefInput) {
      const parsedIrpef = parseFloat(irpefInput.value);
      irpefRateVal = (!isNaN(parsedIrpef) && parsedIrpef >= 0 && parsedIrpef <= 60) ? parsedIrpef : 25.0;
    }
    if (enrollInput && enrollInput.value.trim() !== '') {
      const parsedYr = parseInt(enrollInput.value, 10);
      if (!isNaN(parsedYr) && parsedYr >= 1970 && parsedYr <= 2100) enrollYearVal = parsedYr;
    }
  } else if (type === 'TFR' && tfrSalInput) {
    const parsedSal = parseFloat(tfrSalInput.value);
    tfrAvgSalaryVal = (!isNaN(parsedSal) && parsedSal >= 1000 && parsedSal <= 500000) ? parsedSal : 35000;
  }

  const payload = {
    name: document.getElementById('modalPortfolioName').value.trim(),
    type: type,
    currency: document.getElementById('modalPortfolioCurrency').value,
    costBasisMethod: document.getElementById('modalPortfolioCostBasis').value,
    startDate: document.getElementById('modalPortfolioStartDate').value,
    initialCash: parseFloat(document.getElementById('modalPortfolioInitialCash').value) || 0,
    color: document.getElementById('modalPortfolioColor').value,
    include_in_totals: document.getElementById('modalPortfolioIncludeTotals').checked ? 1 : 0,
    taxRate: taxRateVal,
    pensionIrpefRate: irpefRateVal,
    pensionEnrollmentYear: enrollYearVal,
    tfrAvgSalary: tfrAvgSalaryVal
  };

  try {
    const url = isEdit ? `/api/portfolios/${id}` : '/api/portfolios';
    const method = isEdit ? 'PUT' : 'POST';

    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const data = await res.json();
    if (!data.success) {
      showToast(data.error || 'Errore salvataggio portafoglio', true);
      return;
    }

    showToast(isEdit ? '✓ Portafoglio aggiornato con successo' : '✓ Nuovo portafoglio creato con successo');
    closePortfolioModal();
    loadPortfolios();
  } catch (err) {
    showToast('Errore di connessione: ' + err.message, true);
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }
}

/**
 * Deletes a portfolio and all associated transactions, projections and history.
 * @param {number} id 
 * @param {string} name 
 */
async function deletePortfolio(id, name) {
  const confirmation = confirm(`Sei sicuro di voler eliminare definitivamente il portafoglio "${name}"?\n\nATTENZIONE: verranno eliminati anche TUTTI i movimenti (transazioni), dividendi e snapshot storici associati.`);
  if (!confirmation) return;

  try {
    const res = await fetch(`/api/portfolios/${id}`, {
      method: 'DELETE'
    });

    const data = await res.json();
    if (!data.success) {
      showToast(data.error || 'Errore durante l\'eliminazione', true);
      return;
    }

    showToast(`✓ Portafoglio "${name}" e tutti i movimenti associati eliminati con successo`);
    loadPortfolios();
  } catch (err) {
    showToast('Errore di connessione: ' + err.message, true);
  }
}

/**
 * Archives a portfolio when cash is 0 and no active assets remain,
 * removing it from the portfolios list while preserving historical transactions and gains.
 */
async function archivePortfolio(id, name) {
  const p = allPortfolios.find(x => x.id === id);
  if (p) {
    const cash = Number(p.currentCash) || 0;
    const activeHoldingsCount = Array.isArray(p.metrics?.holdings) ? p.metrics.holdings.filter(h => (Number(h.quantity) || 0) > 1e-6).length : (Number(p.assetCount) || 0);
    if (Math.abs(cash) > 0.01 || activeHoldingsCount > 0) {
      showToast(`Impossibile archiviare "${name}": richiede liquidità 0 e nessun asset presente (Attuale: ${fmtEur(cash)}, ${activeHoldingsCount} asset).`, true);
      return;
    }
  }

  const confirmation = confirm(
    `Archiviare il portafoglio "${name}"?\n\nIl conto non comparirà più nella lista dei portafogli, ma lo storico completo delle transazioni, i gain realizzati e le metriche storiche verranno mantenuti.`
  );
  if (!confirmation) return;

  try {
    const res = await fetch(`/api/portfolios/${id}/archive`, {
      method: 'POST'
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      showToast(data.error || 'Errore durante l\'archiviazione del portafoglio', true);
      return;
    }

    showToast(`✓ ${data.message || `Portafoglio "${name}" archiviato`}`);
    loadPortfolios();
  } catch (err) {
    showToast('Errore di connessione: ' + err.message, true);
  }
}

/**
 * Toggles the portfolio's include_in_totals flag directly from the card.
 * @param {number} id
 * @param {boolean} checked
 * @param {Event} e
 */
async function togglePortfolioInclude(id, checked, e) {
  if (e) {
    e.stopPropagation();
  }

  const p = allPortfolios.find(x => x.id === id);
  const oldVal = p ? Boolean(p.include_in_totals) : !checked;

  // Immediate optimistic UI animation of the pillow switch
  const switchEl = document.querySelector(`.ft-pillow-switch[data-switch-id="${id}"]`);
  if (switchEl) {
    switchEl.classList.toggle('active', checked);
  }

  try {
    const res = await fetch(`/api/portfolios/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ include_in_totals: checked ? 1 : 0 })
    });

    const data = await res.json();
    if (!data.success) {
      // Revert optimistic state
      if (e && e.target) e.target.checked = oldVal;
      if (switchEl) switchEl.classList.toggle('active', oldVal);
      showToast(data.error || 'Errore durante l\'aggiornamento dello stato', true);
      return;
    }

    if (p) {
      p.include_in_totals = checked ? 1 : 0;
    }

    showToast(`✓ Portafoglio "${p ? p.name : ''}" ${checked ? 'incluso nei calcoli e totali' : 'escluso dai calcoli e totali'}`);
    loadPortfolios();
  } catch (err) {
    if (e && e.target) e.target.checked = oldVal;
    if (switchEl) switchEl.classList.toggle('active', oldVal);
    showToast('Errore di connessione: ' + err.message, true);
  }
}

window.openPortfolioModal = openPortfolioModal;
window.closePortfolioModal = closePortfolioModal;
window.deletePortfolio = deletePortfolio;
window.togglePortfolioInclude = togglePortfolioInclude;
