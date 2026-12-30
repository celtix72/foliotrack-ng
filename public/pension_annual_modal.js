/**
 * FolioTrack Pension Fund Annual Statements Modal (Desktop & Mobile)
 * Lets users paste annual statements ("Posizione individuale a fine YYYY") or edit annual rows manually
 * for Pension portfolios, automatically handling multi-year compartments and switches.
 */
(function () {
  let modalEl = null;
  let activePortfolioId = null;
  let activePortfolioName = '';
  let draftEntries = [];
  let savedSnapshots = [];
  let savedYearsSummary = [];

  function escapeHtml(str) {
    if (str === undefined || str === null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtEur(v) {
    const n = Number(v) || 0;
    return '€ ' + n.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function showAlert(msg, isError = false) {
    const box = document.getElementById('paModalAlert');
    if (!box) return;
    box.className = isError
      ? 'p-3 rounded-xl text-xs font-mono bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/40'
      : 'p-3 rounded-xl text-xs font-mono bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/40';
    box.textContent = msg;
    box.classList.remove('hidden');
  }

  function hideAlert() {
    document.getElementById('paModalAlert')?.classList.add('hidden');
  }

  function createModalHtml() {
    const div = document.createElement('div');
    div.id = 'pension-annual-modal-backdrop';
    div.className = 'fixed inset-0 z-50 hidden flex items-center justify-center p-3 sm:p-5 bg-black/60 backdrop-blur-sm overflow-y-auto';
    div.innerHTML = `
      <div class="w-full max-w-4xl rounded-2xl bg-white dark:bg-[#141417] border border-gray-200 dark:border-white/10 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        <!-- Header -->
        <div class="px-5 py-4 border-b border-gray-100 dark:border-white/5 flex items-center justify-between">
          <div>
            <div class="flex items-center space-x-2">
              <span class="text-lg">🛡️</span>
              <h3 class="text-base font-bold text-gray-900 dark:text-white">Dati Annuali Fondo Pensione</h3>
              <span id="paPortfolioBadge" class="px-2 py-0.5 rounded-full text-[10px] font-mono bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20"></span>
            </div>
            <p class="text-[11px] font-mono text-gray-500 dark:text-gray-400 mt-0.5">
              Incolla la tabella del prospetto annuale (anche con cambio comparto tra un anno e l'altro) oppure inserisci le righe manualmente
            </p>
          </div>
          <button type="button" id="paCloseBtn" class="p-1.5 text-gray-400 hover:text-gray-700 dark:hover:text-white rounded-lg hover:bg-gray-100 dark:hover:bg-white/5 transition">✕</button>
        </div>

        <!-- Scrollable Body -->
        <div class="p-5 overflow-y-auto space-y-5 flex-1">
          <div id="paModalAlert" class="hidden"></div>

          <!-- Section 1: Paste PDF / Annual Statement Table -->
          <div class="space-y-2.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <label for="paRawTextInput" class="text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-200">
                1. Incolla Tabella Prospetto Annuale
              </label>
              <div class="flex items-center space-x-2">
                <button type="button" id="paParseBtn" class="btn-pill px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition shadow-sm cursor-pointer">
                  🔎 Analizza Testo Incollato
                </button>
                <button type="button" id="paAddManualRowBtn" class="btn-pill px-3 py-1.5 border border-gray-300 dark:border-white/10 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 text-xs font-mono transition cursor-pointer">
                  + Aggiungi Riga
                </button>
              </div>
            </div>
            <textarea id="paRawTextInput" rows="5" placeholder="(valori in euro) Posizione individuale a fine 2024 Posizione individuale a fine 2025&#10;Comparto Quota % N. quote Valore quota Valore posizione individuale ...&#10;DINAMICO 100,00% 1.604,512 25,843 41.465,41&#10;PRUDENTE 100,00% 2.148,708 24,629 52.920,54&#10;TOTALE 100,00% 41.465,41 100,00% 52.920,54"
              class="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-white/10 bg-gray-50/70 dark:bg-black/30 text-[11px] font-mono leading-relaxed focus:outline-none focus:ring-2 focus:ring-emerald-500/40"></textarea>
          </div>

          <!-- Section 2: Interactive Preview / Edit Table -->
          <div class="space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-200">
                2. Anteprima Modificabile Righe da Salvare (<span id="paDraftCount">0</span>)
              </span>
              <span id="paDraftTotalsHint" class="text-[11px] font-mono text-gray-400"></span>
            </div>
            <div class="overflow-x-auto rounded-xl border border-gray-200 dark:border-white/10">
              <table class="min-w-full divide-y divide-gray-200 dark:divide-white/5 text-xs font-mono">
                <thead class="bg-gray-50 dark:bg-white/5 text-gray-500 text-[10px] uppercase">
                  <tr>
                    <th class="px-2.5 py-2 text-left">Anno</th>
                    <th class="px-2.5 py-2 text-left">Comparto</th>
                    <th class="px-2.5 py-2 text-right">Quota %</th>
                    <th class="px-2.5 py-2 text-right">N. Quote</th>
                    <th class="px-2.5 py-2 text-right">Valore Quota (€)</th>
                    <th class="px-2.5 py-2 text-right">Valore Posizione (€)</th>
                    <th class="px-2 py-2 text-center">Azioni</th>
                  </tr>
                </thead>
                <tbody id="paDraftTbody" class="divide-y divide-gray-100 dark:divide-white/5">
                  <tr>
                    <td colspan="7" class="px-3 py-6 text-center text-gray-400 text-[11px]">
                      Incolla un prospetto sopra e clicca "Analizza Testo Incollato", oppure clicca "+ Aggiungi Riga".
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <!-- Section 3: Saved Annual History -->
          <div class="space-y-2 pt-2 border-t border-gray-100 dark:border-white/5">
            <div class="flex items-center justify-between">
              <span class="text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-200">
                3. Storico Annuale Già Registrato
              </span>
              <span id="paSavedYearsCount" class="text-[11px] font-mono text-gray-400">0 anni</span>
            </div>
            <div id="paSavedYearsContainer" class="space-y-2 text-xs font-mono text-gray-500">
              Nessun dato annuale salvato.
            </div>
          </div>
        </div>

        <!-- Footer -->
        <div class="px-5 py-3.5 border-t border-gray-100 dark:border-white/5 bg-gray-50/70 dark:bg-white/[0.02] flex flex-wrap items-center justify-end gap-2">
          <button type="button" id="paCancelBtn" class="btn-pill px-4 py-2 border border-gray-300 dark:border-white/10 text-gray-700 dark:text-gray-300 text-xs font-medium hover:bg-gray-100 dark:hover:bg-white/5 transition">Chiudi</button>
          <button type="button" id="paSaveBtn" class="btn-pill px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition shadow-md shadow-emerald-600/20 disabled:opacity-50 cursor-pointer">
            💾 Salva &amp; Aggiorna Portafoglio
          </button>
        </div>
      </div>
    `;
    document.body.appendChild(div);
    return div;
  }

  function renderDraftTable() {
    const tbody = document.getElementById('paDraftTbody');
    const countEl = document.getElementById('paDraftCount');
    const totalsEl = document.getElementById('paDraftTotalsHint');
    if (!tbody) return;

    if (countEl) countEl.textContent = String(draftEntries.length);

    if (draftEntries.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="7" class="px-3 py-6 text-center text-gray-400 text-[11px]">
            Incolla un prospetto sopra e clicca "Analizza Testo Incollato", oppure clicca "+ Aggiungi Riga".
          </td>
        </tr>
      `;
      if (totalsEl) totalsEl.textContent = '';
      return;
    }

    const sumByYear = {};
    draftEntries.forEach(r => {
      const y = parseInt(r.year, 10);
      if (Number.isInteger(y)) {
        sumByYear[y] = (sumByYear[y] || 0) + (Number(r.positionValue) || 0);
      }
    });
    if (totalsEl) {
      totalsEl.textContent = Object.keys(sumByYear).sort().map(y => `${y}: ${fmtEur(sumByYear[y])}`).join(' • ');
    }

    tbody.innerHTML = draftEntries.map((row, idx) => `
      <tr class="hover:bg-gray-50/70 dark:hover:bg-white/[0.02]" data-pa-row="${idx}">
        <td class="px-2 py-1.5">
          <input type="number" data-pa-field="year" data-idx="${idx}" value="${escapeHtml(row.year)}" min="1990" max="2100"
            class="w-20 px-2 py-1 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-xs font-mono" />
        </td>
        <td class="px-2 py-1.5">
          <input type="text" data-pa-field="compartment" data-idx="${idx}" value="${escapeHtml(row.compartment)}"
            class="w-32 px-2 py-1 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-xs font-mono uppercase" />
        </td>
        <td class="px-2 py-1.5 text-right">
          <input type="number" step="0.01" data-pa-field="quotaPct" data-idx="${idx}" value="${escapeHtml(row.quotaPct)}"
            class="w-20 px-2 py-1 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-xs font-mono text-right" />
        </td>
        <td class="px-2 py-1.5 text-right">
          <input type="number" step="0.0001" data-pa-field="units" data-idx="${idx}" value="${escapeHtml(row.units)}"
            class="w-28 px-2 py-1 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-xs font-mono text-right" />
        </td>
        <td class="px-2 py-1.5 text-right">
          <input type="number" step="0.0001" data-pa-field="unitValue" data-idx="${idx}" value="${escapeHtml(row.unitValue)}"
            class="w-24 px-2 py-1 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-xs font-mono text-right" />
        </td>
        <td class="px-2 py-1.5 text-right">
          <input type="number" step="0.01" data-pa-field="positionValue" data-idx="${idx}" value="${escapeHtml(row.positionValue)}"
            class="w-28 px-2 py-1 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-xs font-mono text-right font-bold" />
        </td>
        <td class="px-2 py-1.5 text-center">
          <button type="button" data-pa-remove="${idx}" class="p-1 text-rose-500 hover:bg-rose-500/10 rounded transition" title="Rimuovi riga">✕</button>
        </td>
      </tr>
    `).join('');
  }

  function renderSavedYears() {
    const container = document.getElementById('paSavedYearsContainer');
    const countEl = document.getElementById('paSavedYearsCount');
    if (!container) return;

    if (countEl) countEl.textContent = `${savedYearsSummary.length} anni`;
    if (!savedYearsSummary || savedYearsSummary.length === 0) {
      container.innerHTML = '<div class="p-3 rounded-xl bg-gray-50 dark:bg-white/[0.02] text-gray-400 text-[11px]">Nessun dato annuale salvato finora per questo fondo pensione.</div>';
      return;
    }

    container.innerHTML = savedYearsSummary.map(yItem => {
      const compsHtml = (yItem.compartments || []).map(c => `
        <span class="inline-flex items-center px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20 text-[10px]">
          ${escapeHtml(c.compartment)}: ${Number(c.units).toLocaleString('it-IT', { maximumFractionDigits: 3 })} q. × € ${Number(c.unitValue).toLocaleString('it-IT', { maximumFractionDigits: 4 })} = <strong>${fmtEur(c.positionValue)}</strong>
        </span>
      `).join(' ');
      return `
        <div class="p-3 rounded-xl border border-gray-200/80 dark:border-white/10 bg-gray-50/70 dark:bg-white/[0.02] flex flex-wrap items-center justify-between gap-2">
          <div class="space-y-1">
            <div class="flex items-center space-x-2">
              <span class="font-bold text-gray-900 dark:text-white text-xs">Fine ${yItem.year}</span>
              <span class="font-bold text-emerald-600 dark:text-emerald-400">${fmtEur(yItem.totalValue)}</span>
            </div>
            <div class="flex flex-wrap gap-1.5">${compsHtml}</div>
          </div>
          <div class="flex items-center space-x-1.5">
            <button type="button" data-pa-edit-year="${yItem.year}" class="px-2.5 py-1 rounded-lg border border-gray-300 dark:border-white/10 text-[10px] hover:bg-gray-100 dark:hover:bg-white/5 transition cursor-pointer">✏️ Modifica</button>
            <button type="button" data-pa-del-year="${yItem.year}" class="px-2.5 py-1 rounded-lg border border-rose-500/30 text-rose-600 text-[10px] hover:bg-rose-500/10 transition cursor-pointer">🗑️ Elimina</button>
          </div>
        </div>
      `;
    }).join('');
  }

  async function loadSavedAnnualData() {
    if (!activePortfolioId) return;
    try {
      const res = await fetch(`/api/portfolios/${activePortfolioId}/pension-annual`);
      const data = await res.json();
      if (data.success) {
        savedSnapshots = data.snapshots || [];
        savedYearsSummary = data.yearsSummary || [];
        if (data.portfolio?.name) {
          activePortfolioName = data.portfolio.name;
          const b = document.getElementById('paPortfolioBadge');
          if (b) b.textContent = activePortfolioName;
        }
        renderSavedYears();
      }
    } catch (err) {
      console.warn('Error loading pension annual data:', err);
    }
  }

  async function handleParseText() {
    hideAlert();
    const rawText = String(document.getElementById('paRawTextInput')?.value || '').trim();
    if (!rawText) {
      showAlert('Incolla prima i dati della tabella del fondo pensione.', true);
      return;
    }

    try {
      const res = await fetch(`/api/portfolios/${activePortfolioId}/pension-annual/parse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Impossibile interpretare il prospetto.');
      }

      draftEntries = (data.parsed?.entries || []).map(e => ({ ...e }));
      renderDraftTable();
      const warns = data.parsed?.warnings || [];
      if (warns.length > 0) {
        showAlert(`Riconosciuti ${draftEntries.length} comparti/anni (${(data.parsed.years || []).join(', ')}). Attenzione: ${warns.join(' ')}`);
      } else {
        showAlert(`Analisi completata: ${draftEntries.length} righe estratte per gli anni ${(data.parsed.years || []).join(', ')}. Verifica e clicca "Salva & Aggiorna Portafoglio".`);
      }
    } catch (err) {
      showAlert(err.message, true);
    }
  }

  async function handleSaveEntries() {
    hideAlert();
    if (!draftEntries || draftEntries.length === 0) {
      showAlert('Nessuna riga da salvare. Analizza un prospetto o aggiungi almeno una riga manuale.', true);
      return;
    }

    const btn = document.getElementById('paSaveBtn');
    if (btn) btn.disabled = true;

    try {
      const res = await fetch(`/api/portfolios/${activePortfolioId}/pension-annual`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entries: draftEntries,
          replaceYears: [...new Set(draftEntries.map(e => parseInt(e.year, 10)).filter(Number.isInteger))]
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Errore durante il salvataggio.');
      }

      savedSnapshots = data.snapshots || [];
      savedYearsSummary = data.yearsSummary || [];
      draftEntries = [];
      renderDraftTable();
      renderSavedYears();
      showAlert(data.message || 'Dati annuali salvati e portafoglio aggiornato con successo.');

      document.dispatchEvent(new CustomEvent('transactionsImported', { detail: data }));
      if (typeof window.loadPortfolioDetail === 'function') {
        await window.loadPortfolioDetail();
      }
    } catch (err) {
      showAlert(err.message, true);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function handleDeleteYear(year) {
    if (!confirm(`Eliminare i dati annuali del fondo pensione per l'anno ${year}?`)) return;
    hideAlert();
    try {
      const res = await fetch(`/api/portfolios/${activePortfolioId}/pension-annual/${year}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Errore eliminazione.');
      savedSnapshots = data.snapshots || [];
      savedYearsSummary = data.yearsSummary || [];
      renderSavedYears();
      showAlert(data.message || `Anno ${year} eliminato.`);
      document.dispatchEvent(new CustomEvent('transactionsImported', { detail: data }));
      if (typeof window.loadPortfolioDetail === 'function') {
        await window.loadPortfolioDetail();
      }
    } catch (err) {
      showAlert(err.message, true);
    }
  }

  function setupEvents() {
    document.getElementById('paCloseBtn')?.addEventListener('click', close);
    document.getElementById('paCancelBtn')?.addEventListener('click', close);
    document.getElementById('paParseBtn')?.addEventListener('click', handleParseText);
    document.getElementById('paSaveBtn')?.addEventListener('click', handleSaveEntries);

    document.getElementById('paAddManualRowBtn')?.addEventListener('click', () => {
      const defaultYear = new Date().getFullYear();
      draftEntries.push({
        year: defaultYear,
        compartment: 'COMPARTO',
        quotaPct: 100,
        units: 0,
        unitValue: 1,
        positionValue: 0
      });
      renderDraftTable();
    });

    document.getElementById('paDraftTbody')?.addEventListener('input', (e) => {
      const field = e.target.getAttribute('data-pa-field');
      const idx = parseInt(e.target.getAttribute('data-idx'), 10);
      if (!field || isNaN(idx) || !draftEntries[idx]) return;

      const val = e.target.value;
      if (field === 'compartment') {
        draftEntries[idx].compartment = String(val || '').toUpperCase();
      } else {
        const num = Number(val);
        draftEntries[idx][field] = isFinite(num) ? num : 0;
        if (field === 'units' || field === 'unitValue') {
          const calc = Number(((Number(draftEntries[idx].units) || 0) * (Number(draftEntries[idx].unitValue) || 0)).toFixed(2));
          draftEntries[idx].positionValue = calc;
          const posInp = document.querySelector(`input[data-pa-field="positionValue"][data-idx="${idx}"]`);
          if (posInp) posInp.value = calc;
        }
      }

      const totalsEl = document.getElementById('paDraftTotalsHint');
      if (totalsEl) {
        const sumByYear = {};
        draftEntries.forEach(r => {
          const y = parseInt(r.year, 10);
          if (Number.isInteger(y)) sumByYear[y] = (sumByYear[y] || 0) + (Number(r.positionValue) || 0);
        });
        totalsEl.textContent = Object.keys(sumByYear).sort().map(y => `${y}: ${fmtEur(sumByYear[y])}`).join(' • ');
      }
    });

    document.getElementById('paDraftTbody')?.addEventListener('click', (e) => {
      const rmBtn = e.target.closest('[data-pa-remove]');
      if (!rmBtn) return;
      const idx = parseInt(rmBtn.getAttribute('data-pa-remove'), 10);
      if (!isNaN(idx)) {
        draftEntries.splice(idx, 1);
        renderDraftTable();
      }
    });

    document.getElementById('paSavedYearsContainer')?.addEventListener('click', (e) => {
      const delBtn = e.target.closest('[data-pa-del-year]');
      if (delBtn) {
        handleDeleteYear(delBtn.getAttribute('data-pa-del-year'));
        return;
      }
      const editBtn = e.target.closest('[data-pa-edit-year]');
      if (editBtn) {
        const yr = parseInt(editBtn.getAttribute('data-pa-edit-year'), 10);
        const rows = savedSnapshots.filter(s => s.year === yr).map(s => ({
          year: s.year,
          compartment: s.compartment,
          quotaPct: s.quotaPct,
          units: s.units,
          unitValue: s.unitValue,
          positionValue: s.positionValue
        }));
        draftEntries = rows;
        renderDraftTable();
        showAlert(`Caricate ${rows.length} righe dell'anno ${yr} nell'editor per la modifica.`);
      }
    });
  }

  async function open(options = {}) {
    activePortfolioId = parseInt(options.portfolioId, 10);
    activePortfolioName = options.portfolioName || `Portafoglio #${activePortfolioId}`;
    if (!modalEl) {
      modalEl = createModalHtml();
      setupEvents();
    }

    hideAlert();
    const badge = document.getElementById('paPortfolioBadge');
    if (badge) badge.textContent = activePortfolioName;
    draftEntries = [];
    renderDraftTable();

    modalEl.classList.remove('hidden');
    document.body.classList.add('overflow-hidden');
    await loadSavedAnnualData();
  }

  function close() {
    if (modalEl) {
      modalEl.classList.add('hidden');
      document.body.classList.remove('overflow-hidden');
    }
  }

  window.PensionAnnualModal = {
    open,
    close
  };
})();
