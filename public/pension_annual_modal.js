/**
 * FolioTrack Pension Fund Statements Modal (Desktop & Mobile)
 * Supports BOTH:
 * 1. Detailed periodic operations (CT, Switch, etc. with Contr. lav / dat. lav / TFR / Spese / Val. quota / N. quota)
 * 2. Annual year-end position statements ("Posizione individuale a fine YYYY", including compartment switches)
 */
(function () {
  let modalEl = null;
  let activePortfolioId = null;
  let activePortfolioName = '';
  let activeTab = 'operations'; // 'operations' | 'annual'

  let draftEntries = [];
  let savedSnapshots = [];
  let savedYearsSummary = [];

  let draftOperations = [];
  let savedOperations = [];
  let savedOpsSummary = [];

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
      <div class="w-full max-w-5xl rounded-2xl bg-white dark:bg-[#141417] border border-gray-200 dark:border-white/10 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        <!-- Header -->
        <div class="px-5 py-4 border-b border-gray-100 dark:border-white/5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div class="flex items-center space-x-2">
              <span class="text-lg">🛡️</span>
              <h3 class="text-base font-bold text-gray-900 dark:text-white">Dati Fondo Pensione</h3>
              <span id="paPortfolioBadge" class="px-2 py-0.5 rounded-full text-[10px] font-mono bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20"></span>
            </div>
            <p class="text-[11px] font-mono text-gray-500 dark:text-gray-400 mt-0.5">
              Importa versamenti dettagliati mese per mese (CT / TFR / Spese) oppure prospetti sintetici di fine anno
            </p>
          </div>
          <div class="flex items-center space-x-2">
            <div class="inline-flex rounded-full bg-gray-100 dark:bg-white/5 p-0.5 border border-gray-200/80 dark:border-white/10 text-xs">
              <button type="button" data-pa-tab="operations" class="px-3 py-1 rounded-full font-semibold bg-emerald-600 text-white transition cursor-pointer">📅 Movimenti Dettagliati</button>
              <button type="button" data-pa-tab="annual" class="px-3 py-1 rounded-full font-medium text-gray-600 dark:text-gray-300 transition cursor-pointer">📊 Fine Anno</button>
            </div>
            <button type="button" id="paCloseBtn" class="p-1.5 text-gray-400 hover:text-gray-700 dark:hover:text-white rounded-lg hover:bg-gray-100 dark:hover:bg-white/5 transition">✕</button>
          </div>
        </div>

        <!-- Scrollable Body -->
        <div class="p-5 overflow-y-auto space-y-5 flex-1">
          <div id="paModalAlert" class="hidden"></div>

          <!-- ==================== TAB 1: DETAILED OPERATIONS ==================== -->
          <div id="paTabOperations" class="space-y-5">
            <div class="space-y-2.5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <label for="paOpsRawInput" class="text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-200">
                  1. Incolla Dettaglio Versamenti / Operazioni (Mensile o Trimestrale)
                </label>
                <div class="flex items-center space-x-2">
                  <button type="button" id="paOpsParseBtn" class="btn-pill px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition shadow-sm cursor-pointer">
                    🔎 Analizza Movimenti
                  </button>
                  <button type="button" id="paOpsAddRowBtn" class="btn-pill px-3 py-1.5 border border-gray-300 dark:border-white/10 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 text-xs font-mono transition cursor-pointer">
                    + Riga Manuale
                  </button>
                </div>
              </div>
              <textarea id="paOpsRawInput" rows="5" placeholder="CT 17/01/22 YELLOW 108,71 35,33 29,90 0,00 0,00 0,00 173,94 31/01 24,278 7,165&#10;CT 17/01/22 YELLOW 108,71 35,33 29,90 0,00 0,00 20,00 153,94 31/01 24,278 6,341&#10;TOTALE YELLOW 1.326,73 431,23 364,87 0,00 0,00 20,00 2.102,83 90,582"
                class="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-white/10 bg-gray-50/70 dark:bg-black/30 text-[11px] font-mono leading-relaxed focus:outline-none focus:ring-2 focus:ring-emerald-500/40"></textarea>
              <label class="inline-flex items-center space-x-2 text-xs text-gray-600 dark:text-gray-300 cursor-pointer">
                <input type="checkbox" id="paOpsReplaceYearsChk" checked class="rounded border-gray-300 text-emerald-600 focus:ring-emerald-500" />
                <span>Sostituisci eventuali movimenti dettagliati già presenti per gli anni caricati (evita duplicati se re-incolli l'anno)</span>
              </label>
            </div>

            <div class="space-y-2">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-200">
                  2. Anteprima Modificabile Movimenti (<span id="paOpsDraftCount">0</span>)
                </span>
                <span id="paOpsDraftTotalsHint" class="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 font-semibold"></span>
              </div>
              <div class="overflow-x-auto rounded-xl border border-gray-200 dark:border-white/10">
                <table class="min-w-full divide-y divide-gray-200 dark:divide-white/5 text-[11px] font-mono">
                  <thead class="bg-gray-50 dark:bg-white/5 text-gray-500 text-[10px] uppercase">
                    <tr>
                      <th class="px-2 py-2 text-left">Tipo</th>
                      <th class="px-2 py-2 text-left">Data Ope</th>
                      <th class="px-2 py-2 text-left">Data Val.</th>
                      <th class="px-2 py-2 text-left">Comparto</th>
                      <th class="px-2 py-2 text-right">Lav.</th>
                      <th class="px-2 py-2 text-right">Dat.</th>
                      <th class="px-2 py-2 text-right">TFR</th>
                      <th class="px-2 py-2 text-right">Altro</th>
                      <th class="px-2 py-2 text-right">Uscite</th>
                      <th class="px-2 py-2 text-right">Spese</th>
                      <th class="px-2 py-2 text-right">Investito</th>
                      <th class="px-2 py-2 text-right">Val. Quota</th>
                      <th class="px-2 py-2 text-right">N. Quote</th>
                      <th class="px-1.5 py-2 text-center">✕</th>
                    </tr>
                  </thead>
                  <tbody id="paOpsDraftTbody" class="divide-y divide-gray-100 dark:divide-white/5">
                    <tr>
                      <td colspan="14" class="px-3 py-6 text-center text-gray-400 text-[11px]">
                        Incolla i versamenti mensili/trimestrali sopra e clicca "Analizza Movimenti".
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <div class="space-y-2 pt-2 border-t border-gray-100 dark:border-white/5">
              <div class="flex items-center justify-between">
                <span class="text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-200">
                  3. Movimenti Dettagliati Già Registrati
                </span>
                <span id="paOpsSavedYearsCount" class="text-[11px] font-mono text-gray-400">0 anni</span>
              </div>
              <div id="paOpsSavedYearsContainer" class="space-y-2 text-xs font-mono text-gray-500">
                Nessun movimento dettagliato registrato.
              </div>
            </div>
          </div>

          <!-- ==================== TAB 2: ANNUAL YEAR-END SNAPSHOTS ==================== -->
          <div id="paTabAnnual" class="hidden space-y-5">
            <div class="space-y-2.5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <label for="paRawTextInput" class="text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-200">
                  1. Incolla Tabella Posizione a Fine Anno
                </label>
                <div class="flex items-center space-x-2">
                  <button type="button" id="paParseBtn" class="btn-pill px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition shadow-sm cursor-pointer">
                    🔎 Analizza Fine Anno
                  </button>
                  <button type="button" id="paAddManualRowBtn" class="btn-pill px-3 py-1.5 border border-gray-300 dark:border-white/10 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 text-xs font-mono transition cursor-pointer">
                    + Aggiungi Riga
                  </button>
                </div>
              </div>
              <textarea id="paRawTextInput" rows="5" placeholder="(valori in euro) Posizione individuale a fine 2024 Posizione individuale a fine 2025&#10;DINAMICO 100,00% 1.604,512 25,843 41.465,41&#10;PRUDENTE 100,00% 2.148,708 24,629 52.920,54&#10;TOTALE 100,00% 41.465,41 100,00% 52.920,54"
                class="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-white/10 bg-gray-50/70 dark:bg-black/30 text-[11px] font-mono leading-relaxed focus:outline-none focus:ring-2 focus:ring-emerald-500/40"></textarea>
            </div>

            <div class="space-y-2">
              <div class="flex items-center justify-between">
                <span class="text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-200">
                  2. Anteprima Modificabile Posizioni Annuali (<span id="paDraftCount">0</span>)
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
                        Incolla un prospetto sopra e clicca "Analizza Fine Anno", oppure clicca "+ Aggiungi Riga".
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <div class="space-y-2 pt-2 border-t border-gray-100 dark:border-white/5">
              <div class="flex items-center justify-between">
                <span class="text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-200">
                  3. Storico Fine Anno Già Registrato
                </span>
                <span id="paSavedYearsCount" class="text-[11px] font-mono text-gray-400">0 anni</span>
              </div>
              <div id="paSavedYearsContainer" class="space-y-2 text-xs font-mono text-gray-500">
                Nessun dato di fine anno salvato.
              </div>
            </div>
          </div>
        </div>

        <!-- Footer -->
        <div class="px-5 py-3.5 border-t border-gray-100 dark:border-white/5 bg-gray-50/70 dark:bg-white/[0.02] flex flex-wrap items-center justify-end gap-2">
          <button type="button" id="paCancelBtn" class="btn-pill px-4 py-2 border border-gray-300 dark:border-white/10 text-gray-700 dark:text-gray-300 text-xs font-medium hover:bg-gray-100 dark:hover:bg-white/5 transition">Chiudi</button>
          <button type="button" id="paSaveBtn" class="btn-pill px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition shadow-md shadow-emerald-600/20 disabled:opacity-50 cursor-pointer">
            💾 Salva &amp; Sincronizza Movimenti
          </button>
        </div>
      </div>
    `;
    document.body.appendChild(div);
    return div;
  }

  function updateTabView() {
    document.getElementById('paTabOperations')?.classList.toggle('hidden', activeTab !== 'operations');
    document.getElementById('paTabAnnual')?.classList.toggle('hidden', activeTab !== 'annual');
    document.querySelectorAll('[data-pa-tab]').forEach(btn => {
      const isAct = btn.getAttribute('data-pa-tab') === activeTab;
      btn.className = isAct
        ? 'px-3 py-1 rounded-full font-semibold bg-emerald-600 text-white transition cursor-pointer'
        : 'px-3 py-1 rounded-full font-medium text-gray-600 dark:text-gray-300 transition cursor-pointer';
    });
    const saveBtn = document.getElementById('paSaveBtn');
    if (saveBtn) {
      saveBtn.textContent = activeTab === 'operations'
        ? '💾 Salva & Sincronizza Movimenti'
        : '💾 Salva & Aggiorna Posizioni Annuali';
    }
  }

  // ==================== OPERATIONS RENDERING ====================

  function updateOpsTotalsHint() {
    const hintEl = document.getElementById('paOpsDraftTotalsHint');
    if (!hintEl) return;
    if (!draftOperations.length) {
      hintEl.textContent = '';
      return;
    }
    const inflows = draftOperations.reduce((s, o) => s + (Number(o.contrLav) || 0) + (Number(o.contrDatLav) || 0) + (Number(o.tfr) || 0) + (Number(o.altro) || 0), 0);
    const spese = draftOperations.reduce((s, o) => s + (Number(o.spese) || 0), 0);
    const inv = draftOperations.reduce((s, o) => s + (Number(o.investedAmount) || 0), 0);
    const units = draftOperations.reduce((s, o) => s + ((o.actionType === 'SELL' ? -1 : 1) * (Number(o.units) || 0)), 0);
    hintEl.textContent = `Entrate: ${fmtEur(inflows)} • Spese: ${fmtEur(spese)} • Investito: ${fmtEur(inv)} • Quote: ${units.toLocaleString('it-IT', { maximumFractionDigits: 3 })}`;
  }

  function renderOpsDraftTable() {
    const tbody = document.getElementById('paOpsDraftTbody');
    const countEl = document.getElementById('paOpsDraftCount');
    if (!tbody) return;

    if (countEl) countEl.textContent = String(draftOperations.length);
    updateOpsTotalsHint();

    if (draftOperations.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="14" class="px-3 py-6 text-center text-gray-400 text-[11px]">
            Incolla i versamenti mensili/trimestrali sopra e clicca "Analizza Movimenti".
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = draftOperations.map((op, idx) => `
      <tr class="hover:bg-gray-50/70 dark:hover:bg-white/[0.02]">
        <td class="px-1.5 py-1"><input type="text" data-ops-field="opType" data-idx="${idx}" value="${escapeHtml(op.opType)}" class="w-12 px-1.5 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 uppercase" /></td>
        <td class="px-1.5 py-1"><input type="date" data-ops-field="opDate" data-idx="${idx}" value="${escapeHtml(op.opDate)}" class="px-1.5 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5" /></td>
        <td class="px-1.5 py-1"><input type="date" data-ops-field="valDate" data-idx="${idx}" value="${escapeHtml(op.valDate)}" class="px-1.5 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5" /></td>
        <td class="px-1.5 py-1"><input type="text" data-ops-field="compartment" data-idx="${idx}" value="${escapeHtml(op.compartment)}" class="w-24 px-1.5 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 uppercase" /></td>
        <td class="px-1 py-1"><input type="number" step="0.01" data-ops-field="contrLav" data-idx="${idx}" value="${escapeHtml(op.contrLav)}" class="w-16 px-1 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-right" /></td>
        <td class="px-1 py-1"><input type="number" step="0.01" data-ops-field="contrDatLav" data-idx="${idx}" value="${escapeHtml(op.contrDatLav)}" class="w-16 px-1 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-right" /></td>
        <td class="px-1 py-1"><input type="number" step="0.01" data-ops-field="tfr" data-idx="${idx}" value="${escapeHtml(op.tfr)}" class="w-16 px-1 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-right" /></td>
        <td class="px-1 py-1"><input type="number" step="0.01" data-ops-field="altro" data-idx="${idx}" value="${escapeHtml(op.altro)}" class="w-14 px-1 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-right" /></td>
        <td class="px-1 py-1"><input type="number" step="0.01" data-ops-field="uscite" data-idx="${idx}" value="${escapeHtml(op.uscite)}" class="w-14 px-1 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-right" /></td>
        <td class="px-1 py-1"><input type="number" step="0.01" data-ops-field="spese" data-idx="${idx}" value="${escapeHtml(op.spese)}" class="w-14 px-1 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-right" /></td>
        <td class="px-1 py-1"><input type="number" step="0.01" data-ops-field="investedAmount" data-idx="${idx}" value="${escapeHtml(op.investedAmount)}" class="w-20 px-1 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-right font-bold" /></td>
        <td class="px-1 py-1"><input type="number" step="0.0001" data-ops-field="unitValue" data-idx="${idx}" value="${escapeHtml(op.unitValue)}" class="w-20 px-1 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-right" /></td>
        <td class="px-1 py-1"><input type="number" step="0.0001" data-ops-field="units" data-idx="${idx}" value="${escapeHtml(op.units)}" class="w-20 px-1 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-right font-semibold" /></td>
        <td class="px-1 py-1 text-center"><button type="button" data-ops-remove="${idx}" class="p-1 text-rose-500 hover:bg-rose-500/10 rounded">✕</button></td>
      </tr>
    `).join('');
  }

  function renderSavedOpsSummary() {
    const container = document.getElementById('paOpsSavedYearsContainer');
    const countEl = document.getElementById('paOpsSavedYearsCount');
    if (!container) return;

    if (countEl) countEl.textContent = `${savedOpsSummary.length} anni`;
    if (!savedOpsSummary || savedOpsSummary.length === 0) {
      container.innerHTML = '<div class="p-3 rounded-xl bg-gray-50 dark:bg-white/[0.02] text-gray-400 text-[11px]">Nessun movimento dettagliato salvato finora.</div>';
      return;
    }

    container.innerHTML = savedOpsSummary.map(y => `
      <div class="p-3 rounded-xl border border-gray-200/80 dark:border-white/10 bg-gray-50/70 dark:bg-white/[0.02] flex flex-wrap items-center justify-between gap-2">
        <div class="space-y-1">
          <div class="flex flex-wrap items-center gap-2 text-xs">
            <span class="font-bold text-gray-900 dark:text-white">Anno ${y.year}</span>
            <span class="px-2 py-0.5 rounded bg-blue-500/10 text-blue-700 dark:text-blue-300 text-[10px]">${y.count} operazioni (${escapeHtml((y.compartments || []).join(', '))})</span>
            <span class="font-bold text-emerald-600 dark:text-emerald-400">${fmtEur(y.totalInvested)} investiti</span>
            <span class="text-gray-500">• ${Number(y.totalUnits).toLocaleString('it-IT', { maximumFractionDigits: 3 })} quote</span>
          </div>
          <div class="text-[10px] text-gray-400">
            Lav: ${fmtEur(y.totalContrLav)} • Dat.Lav: ${fmtEur(y.totalContrDatLav)} • TFR: ${fmtEur(y.totalTfr)} • Altro: ${fmtEur(y.totalAltro)} • Spese: ${fmtEur(y.totalSpese)}
          </div>
        </div>
        <div class="flex items-center space-x-1.5">
          <button type="button" data-ops-edit-year="${y.year}" class="px-2.5 py-1 rounded-lg border border-gray-300 dark:border-white/10 text-[10px] hover:bg-gray-100 dark:hover:bg-white/5 transition cursor-pointer">✏️ Modifica</button>
          <button type="button" data-ops-del-year="${y.year}" class="px-2.5 py-1 rounded-lg border border-rose-500/30 text-rose-600 text-[10px] hover:bg-rose-500/10 transition cursor-pointer">🗑️ Elimina</button>
        </div>
      </div>
    `).join('');
  }

  // ==================== ANNUAL SNAPSHOTS RENDERING ====================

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
            Incolla un prospetto sopra e clicca "Analizza Fine Anno", oppure clicca "+ Aggiungi Riga".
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
      container.innerHTML = '<div class="p-3 rounded-xl bg-gray-50 dark:bg-white/[0.02] text-gray-400 text-[11px]">Nessun dato di fine anno salvato finora.</div>';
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

  // ==================== API INTERACTIONS ====================

  async function loadSavedAnnualData() {
    if (!activePortfolioId) return;
    try {
      const res = await fetch(`/api/portfolios/${activePortfolioId}/pension-annual`);
      const data = await res.json();
      if (data.success) {
        savedSnapshots = data.snapshots || [];
        savedYearsSummary = data.yearsSummary || [];
        savedOperations = data.operations || [];
        savedOpsSummary = data.operationsSummary || [];
        if (data.portfolio?.name) {
          activePortfolioName = data.portfolio.name;
          const b = document.getElementById('paPortfolioBadge');
          if (b) b.textContent = activePortfolioName;
        }
        renderSavedYears();
        renderSavedOpsSummary();
      }
    } catch (err) {
      console.warn('Error loading pension data:', err);
    }
  }

  async function handleParseOperations() {
    hideAlert();
    const rawText = String(document.getElementById('paOpsRawInput')?.value || '').trim();
    if (!rawText) {
      showAlert('Incolla prima i dati dei movimenti del fondo pensione.', true);
      return;
    }

    try {
      const res = await fetch(`/api/portfolios/${activePortfolioId}/pension-operations/parse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText })
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Impossibile interpretare i movimenti.');

      draftOperations = (data.parsed?.operations || []).map(o => ({ ...o }));
      renderOpsDraftTable();
      const warns = data.parsed?.warnings || [];
      if (warns.length > 0) {
        showAlert(`Estratti ${draftOperations.length} movimenti (${(data.parsed.years || []).join(', ')}). Attenzione: ${warns.join(' ')}`);
      } else {
        showAlert(`Estratti ${draftOperations.length} movimenti (${(data.parsed.years || []).join(', ')}). Verifica e clicca "Salva & Sincronizza Movimenti".`);
      }
    } catch (err) {
      showAlert(err.message, true);
    }
  }

  async function handleParseAnnualText() {
    hideAlert();
    const rawText = String(document.getElementById('paRawTextInput')?.value || '').trim();
    if (!rawText) {
      showAlert('Incolla prima i dati del prospetto di fine anno.', true);
      return;
    }

    try {
      const res = await fetch(`/api/portfolios/${activePortfolioId}/pension-annual/parse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText })
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Impossibile interpretare il prospetto.');

      draftEntries = (data.parsed?.entries || []).map(e => ({ ...e }));
      renderDraftTable();
      const warns = data.parsed?.warnings || [];
      if (warns.length > 0) {
        showAlert(`Riconosciuti ${draftEntries.length} comparti/anni (${(data.parsed.years || []).join(', ')}). Attenzione: ${warns.join(' ')}`);
      } else {
        showAlert(`Analisi completata: ${draftEntries.length} righe estratte per gli anni ${(data.parsed.years || []).join(', ')}. Verifica e clicca "Salva & Aggiorna Posizioni Annuali".`);
      }
    } catch (err) {
      showAlert(err.message, true);
    }
  }

  async function handleSave() {
    hideAlert();
    const btn = document.getElementById('paSaveBtn');
    if (btn) btn.disabled = true;

    try {
      if (activeTab === 'operations') {
        if (!draftOperations.length) {
          throw new Error('Nessun movimento da salvare. Analizza il testo o aggiungi almeno una riga.');
        }
        const replaceExistingForYears = Boolean(document.getElementById('paOpsReplaceYearsChk')?.checked);
        const res = await fetch(`/api/portfolios/${activePortfolioId}/pension-operations`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ operations: draftOperations, replaceExistingForYears })
        });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || 'Errore durante il salvataggio.');

        savedOperations = data.operations || [];
        savedOpsSummary = data.operationsSummary || [];
        savedSnapshots = data.snapshots || [];
        savedYearsSummary = data.yearsSummary || [];
        draftOperations = [];
        renderOpsDraftTable();
        renderSavedOpsSummary();
        renderSavedYears();
        showAlert(data.message || 'Movimenti dettagliati salvati e portafoglio aggiornato.');
        document.dispatchEvent(new CustomEvent('transactionsImported', { detail: data }));
      } else {
        if (!draftEntries.length) {
          throw new Error('Nessuna riga annuale da salvare. Analizza un prospetto o aggiungi una riga.');
        }
        const res = await fetch(`/api/portfolios/${activePortfolioId}/pension-annual`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            entries: draftEntries,
            replaceYears: [...new Set(draftEntries.map(e => parseInt(e.year, 10)).filter(Number.isInteger))]
          })
        });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || 'Errore durante il salvataggio.');

        savedSnapshots = data.snapshots || [];
        savedYearsSummary = data.yearsSummary || [];
        savedOperations = data.operations || [];
        savedOpsSummary = data.operationsSummary || [];
        draftEntries = [];
        renderDraftTable();
        renderSavedYears();
        renderSavedOpsSummary();
        showAlert(data.message || 'Dati annuali salvati e portafoglio aggiornato.');
        document.dispatchEvent(new CustomEvent('transactionsImported', { detail: data }));
      }

      if (typeof window.loadPortfolioDetail === 'function') {
        await window.loadPortfolioDetail();
      }
    } catch (err) {
      showAlert(err.message, true);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function handleDeleteAnnualYear(year) {
    if (!confirm(`Eliminare i dati di fine anno ${year}?`)) return;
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
      if (typeof window.loadPortfolioDetail === 'function') await window.loadPortfolioDetail();
    } catch (err) {
      showAlert(err.message, true);
    }
  }

  async function handleDeleteOpsYear(year) {
    if (!confirm(`Eliminare tutti i movimenti dettagliati dell'anno ${year}?`)) return;
    hideAlert();
    try {
      const res = await fetch(`/api/portfolios/${activePortfolioId}/pension-operations/${year}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Errore eliminazione.');
      savedOperations = data.operations || [];
      savedOpsSummary = data.operationsSummary || [];
      renderSavedOpsSummary();
      showAlert(data.message || `Movimenti ${year} eliminati.`);
      document.dispatchEvent(new CustomEvent('transactionsImported', { detail: data }));
      if (typeof window.loadPortfolioDetail === 'function') await window.loadPortfolioDetail();
    } catch (err) {
      showAlert(err.message, true);
    }
  }

  function setupEvents() {
    document.getElementById('paCloseBtn')?.addEventListener('click', close);
    document.getElementById('paCancelBtn')?.addEventListener('click', close);
    document.getElementById('paSaveBtn')?.addEventListener('click', handleSave);

    document.querySelectorAll('[data-pa-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        activeTab = btn.getAttribute('data-pa-tab') || 'operations';
        hideAlert();
        updateTabView();
      });
    });

    // Operations events
    document.getElementById('paOpsParseBtn')?.addEventListener('click', handleParseOperations);
    document.getElementById('paOpsAddRowBtn')?.addEventListener('click', () => {
      const today = new Date().toISOString().slice(0, 10);
      draftOperations.push({
        opType: 'CT',
        opDate: today,
        valDate: today,
        year: parseInt(today.slice(0, 4), 10),
        compartment: 'YELLOW',
        contrLav: 0,
        contrDatLav: 0,
        tfr: 0,
        altro: 0,
        uscite: 0,
        spese: 0,
        investedAmount: 0,
        unitValue: 1,
        units: 0,
        actionType: 'BUY'
      });
      renderOpsDraftTable();
    });

    document.getElementById('paOpsDraftTbody')?.addEventListener('input', (e) => {
      const field = e.target.getAttribute('data-ops-field');
      const idx = parseInt(e.target.getAttribute('data-idx'), 10);
      if (!field || isNaN(idx) || !draftOperations[idx]) return;
      const op = draftOperations[idx];
      const val = e.target.value;
      if (field === 'opType' || field === 'compartment') {
        op[field] = String(val || '').toUpperCase();
      } else if (field === 'opDate' || field === 'valDate') {
        op[field] = val;
        if (field === 'valDate' && val.length >= 4) {
          const y = parseInt(val.slice(0, 4), 10);
          if (Number.isInteger(y)) op.year = y;
        }
      } else {
        op[field] = isFinite(Number(val)) ? Number(val) : 0;
        if (field === 'units' || field === 'unitValue') {
          op.investedAmount = Number(((Number(op.units) || 0) * (Number(op.unitValue) || 0)).toFixed(2));
          const invInp = document.querySelector(`input[data-ops-field="investedAmount"][data-idx="${idx}"]`);
          if (invInp) invInp.value = op.investedAmount;
        }
        op.actionType = Number(op.uscite) > 0 ? 'SELL' : 'BUY';
      }
      updateOpsTotalsHint();
    });

    document.getElementById('paOpsDraftTbody')?.addEventListener('click', (e) => {
      const rm = e.target.closest('[data-ops-remove]');
      if (!rm) return;
      const idx = parseInt(rm.getAttribute('data-ops-remove'), 10);
      if (!isNaN(idx)) {
        draftOperations.splice(idx, 1);
        renderOpsDraftTable();
      }
    });

    document.getElementById('paOpsSavedYearsContainer')?.addEventListener('click', (e) => {
      const del = e.target.closest('[data-ops-del-year]');
      if (del) {
        handleDeleteOpsYear(del.getAttribute('data-ops-del-year'));
        return;
      }
      const ed = e.target.closest('[data-ops-edit-year]');
      if (ed) {
        const yr = parseInt(ed.getAttribute('data-ops-edit-year'), 10);
        draftOperations = savedOperations.filter(o => o.year === yr).map(o => ({ ...o }));
        renderOpsDraftTable();
        showAlert(`Caricate ${draftOperations.length} operazioni dell'anno ${yr} nell'editor.`);
      }
    });

    // Annual events
    document.getElementById('paParseBtn')?.addEventListener('click', handleParseAnnualText);
    document.getElementById('paAddManualRowBtn')?.addEventListener('click', () => {
      draftEntries.push({
        year: new Date().getFullYear(),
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
        handleDeleteAnnualYear(delBtn.getAttribute('data-pa-del-year'));
        return;
      }
      const editBtn = e.target.closest('[data-pa-edit-year]');
      if (editBtn) {
        const yr = parseInt(editBtn.getAttribute('data-pa-edit-year'), 10);
        draftEntries = savedSnapshots.filter(s => s.year === yr).map(s => ({ ...s }));
        renderDraftTable();
        showAlert(`Caricate ${draftEntries.length} righe di fine anno ${yr} nell'editor.`);
      }
    });
  }

  async function open(options = {}) {
    activePortfolioId = parseInt(options.portfolioId, 10);
    activePortfolioName = options.portfolioName || `Portafoglio #${activePortfolioId}`;
    activeTab = options.tab === 'annual' ? 'annual' : 'operations';

    if (!modalEl) {
      modalEl = createModalHtml();
      setupEvents();
    }

    hideAlert();
    const badge = document.getElementById('paPortfolioBadge');
    if (badge) badge.textContent = activePortfolioName;
    draftEntries = [];
    draftOperations = [];
    renderDraftTable();
    renderOpsDraftTable();
    updateTabView();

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
