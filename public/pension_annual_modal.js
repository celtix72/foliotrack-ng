/**
 * FolioTrack Pension Fund Statements Modal (Desktop & Mobile)
 * Supports:
 * 1. Initial cumulative position (for all prior periods without detailed breakdown)
 * 2. Detailed periodic operations (CT, Switch, etc. with Contr. lav / dat. lav / TFR / Spese / Val. quota / N. quota)
 * 3. Annual year-end position statements ("Posizione individuale a fine YYYY", including compartment switches)
 */
(function () {
  let modalEl = null;
  let activePortfolioId = null;
  let activePortfolioName = '';
  let activeTab = 'pdf'; // 'pdf' | 'initial' | 'operations' | 'annual'

  let draftPdfParsed = null;

  let draftInitial = [];
  let savedInitial = [];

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
    const defaultInitDate = `${new Date().getFullYear() - 1}-12-31`;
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
              Posizione iniziale cumulata, movimenti dettagliati mensili/trimestrali e prospetti di fine anno
            </p>
          </div>
          <div class="flex items-center space-x-2">
            <div class="inline-flex flex-wrap rounded-full bg-gray-100 dark:bg-white/5 p-0.5 border border-gray-200/80 dark:border-white/10 text-xs">
              <button type="button" data-pa-tab="pdf" class="px-3 py-1 rounded-full font-semibold bg-emerald-600 text-white transition cursor-pointer">📄 Importa PDF</button>
              <button type="button" data-pa-tab="operations" class="px-3 py-1 rounded-full font-medium text-gray-600 dark:text-gray-300 transition cursor-pointer">📅 Movimenti</button>
              <button type="button" data-pa-tab="initial" class="px-3 py-1 rounded-full font-medium text-gray-600 dark:text-gray-300 transition cursor-pointer">🏁 Pos. Iniziale</button>
              <button type="button" data-pa-tab="annual" class="px-3 py-1 rounded-full font-medium text-gray-600 dark:text-gray-300 transition cursor-pointer">📊 Fine Anno</button>
            </div>
            <button type="button" id="paCloseBtn" class="p-1.5 text-gray-400 hover:text-gray-700 dark:hover:text-white rounded-lg hover:bg-gray-100 dark:hover:bg-white/5 transition">✕</button>
          </div>
        </div>

        <!-- Scrollable Body -->
        <div class="p-5 overflow-y-auto space-y-5 flex-1">
          <div id="paModalAlert" class="hidden"></div>

          <!-- ==================== TAB PDF: FULL TELEMACO PDF STATEMENT UPLOAD ==================== -->
          <div id="paTabPdf" class="space-y-4">
            <div class="p-4 rounded-xl border border-emerald-500/20 bg-emerald-50/40 dark:bg-emerald-950/15 space-y-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 class="text-xs font-bold uppercase tracking-wider text-gray-800 dark:text-gray-100">
                    1. Carica Estratto Contributivo Completo in PDF (Fondo Telemaco)
                  </h4>
                  <p class="text-[11px] font-mono text-gray-500 dark:text-gray-400">
                    Estrae tutti i movimenti (Contributi, Arretrati, Premio Produttività, Spese, Avanzi, Storni, Anticipazioni, Switch/LifeCycle e IN CORSO) senza tasse/plusvalenze fittizie sugli switch.
                  </p>
                </div>
                <button type="button" id="paResetPortfolioBtn" class="btn-pill px-3 py-1.5 border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs font-mono transition cursor-pointer">
                  🗑️ Azzera Tutto (Riparti da 0)
                </button>
              </div>

              <div class="flex flex-col sm:flex-row sm:items-center gap-3">
                <input type="file" id="paPdfFileInput" accept=".pdf,application/pdf"
                  class="block w-full text-xs font-mono text-gray-600 dark:text-gray-300 file:mr-3 file:py-1.5 file:px-3 file:rounded-full file:border-0 file:text-xs file:font-semibold file:bg-emerald-600 file:text-white hover:file:bg-emerald-700 cursor-pointer" />
                <button type="button" id="paPdfParseBtn" class="btn-pill px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition shadow-sm whitespace-nowrap cursor-pointer">
                  🔎 Analizza PDF
                </button>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-xs font-mono">
                <label class="flex items-start space-x-2 p-2.5 rounded-xl border border-gray-200 dark:border-white/10 bg-white/70 dark:bg-black/20 cursor-pointer">
                  <input type="radio" name="paPdfImportMode" value="append" checked class="mt-0.5 text-emerald-600 focus:ring-emerald-500" />
                  <div>
                    <span class="font-bold text-gray-800 dark:text-gray-100 block">Aggiorna / Aggiungi solo nuovi</span>
                    <span class="text-[10px] text-gray-400">Salta righe già importate e aggiorna eventuali "IN CORSO"</span>
                  </div>
                </label>
                <label class="flex items-start space-x-2 p-2.5 rounded-xl border border-gray-200 dark:border-white/10 bg-white/70 dark:bg-black/20 cursor-pointer">
                  <input type="radio" name="paPdfImportMode" value="reset" class="mt-0.5 text-rose-600 focus:ring-rose-500" />
                  <div>
                    <span class="font-bold text-rose-600 dark:text-rose-400 block">Riparti da 0 con questo PDF</span>
                    <span class="text-[10px] text-gray-400">Cancella i vecchi dati e ricrea l'intero storico dal PDF</span>
                  </div>
                </label>
              </div>
            </div>

            <div id="paPdfSummaryBox" class="hidden p-3.5 rounded-xl border border-gray-200 dark:border-white/10 bg-gray-50/70 dark:bg-white/[0.02] space-y-2 text-xs font-mono"></div>

            <div id="paPdfPreviewWrap" class="hidden space-y-2">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-200">
                  Anteprima Righe Estratte (<span id="paPdfPreviewCount">0</span>)
                </span>
                <span id="paPdfDedupBadge" class="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 font-semibold"></span>
              </div>
              <div class="overflow-x-auto max-h-64 rounded-xl border border-gray-200 dark:border-white/10">
                <table class="min-w-full divide-y divide-gray-200 dark:divide-white/5 text-[11px] font-mono">
                  <thead class="bg-gray-50 dark:bg-white/5 text-gray-500 text-[10px] uppercase sticky top-0">
                    <tr>
                      <th class="px-2 py-1.5 text-left">Operazione</th>
                      <th class="px-2 py-1.5 text-left">Comp.</th>
                      <th class="px-2 py-1.5 text-left">Val. Quota</th>
                      <th class="px-2 py-1.5 text-left">Comparto</th>
                      <th class="px-2 py-1.5 text-right">Ader.</th>
                      <th class="px-2 py-1.5 text-right">Azienda</th>
                      <th class="px-2 py-1.5 text-right">TFR</th>
                      <th class="px-2 py-1.5 text-right">Altro</th>
                      <th class="px-2 py-1.5 text-right">Spese</th>
                      <th class="px-2 py-1.5 text-right">Netto</th>
                      <th class="px-2 py-1.5 text-right">Quote</th>
                      <th class="px-2 py-1.5 text-right">Val.</th>
                    </tr>
                  </thead>
                  <tbody id="paPdfPreviewTbody" class="divide-y divide-gray-100 dark:divide-white/5"></tbody>
                </table>
              </div>
            </div>
          </div>

          <!-- ==================== TAB 0: INITIAL CUMULATIVE POSITION ==================== -->
          <div id="paTabInitial" class="hidden space-y-5">
            <div class="space-y-2.5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <label for="paInitRawInput" class="text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-200">
                    1. Posizione Iniziale Cumulata (tutti i periodi precedenti senza dettaglio)
                  </label>
                  <p class="text-[11px] font-mono text-gray-400">
                    Incolla la tabella riepilogativa (anche senza % o anni) oppure inserisci manualmente quote, valore quota e eventuale versato cumulato
                  </p>
                </div>
                <div class="flex items-center space-x-2">
                  <button type="button" id="paInitParseBtn" class="btn-pill px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition shadow-sm cursor-pointer">
                    🔎 Analizza Posizione Iniziale
                  </button>
                  <button type="button" id="paInitAddRowBtn" class="btn-pill px-3 py-1.5 border border-gray-300 dark:border-white/10 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 text-xs font-mono transition cursor-pointer">
                    + Riga Manuale
                  </button>
                </div>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label for="paInitDateInput" class="block text-[10px] font-mono uppercase text-gray-400 mb-1">Data Posizione Iniziale</label>
                  <input type="date" id="paInitDateInput" value="${defaultInitDate}" class="w-full px-3 py-1.5 rounded-xl border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-xs font-mono" />
                </div>
                <div>
                  <label for="paInitYearsInput" class="block text-[10px] font-mono uppercase text-gray-400 mb-1">Anni colonne incollate (opz. se tabella a 2 colonne, es: 2019, 2020)</label>
                  <input type="text" id="paInitYearsInput" placeholder="es. 2019, 2020 (usa l'ultimo come posizione di partenza)" class="w-full px-3 py-1.5 rounded-xl border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-xs font-mono" />
                </div>
              </div>

              <textarea id="paInitRawInput" rows="4" placeholder="Comparto Quota % N. quote Valore quota Valore posizione individuale ...&#10;YELLOW 100,00 1.137,339 21,975 24.993,04 100,00 1.229,643 23,055 28.349,41&#10;TOTALE 100,00 24.993,04 100,00 28.349,41"
                class="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-white/10 bg-gray-50/70 dark:bg-black/30 text-[11px] font-mono leading-relaxed focus:outline-none focus:ring-2 focus:ring-emerald-500/40"></textarea>
            </div>

            <div class="space-y-2">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-200">
                  2. Anteprima Modificabile Posizione Iniziale (<span id="paInitDraftCount">0</span>)
                </span>
                <span id="paInitDraftTotalHint" class="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 font-semibold"></span>
              </div>
              <div class="overflow-x-auto rounded-xl border border-gray-200 dark:border-white/10">
                <table class="min-w-full divide-y divide-gray-200 dark:divide-white/5 text-xs font-mono">
                  <thead class="bg-gray-50 dark:bg-white/5 text-gray-500 text-[10px] uppercase">
                    <tr>
                      <th class="px-2.5 py-2 text-left">Data Riferimento</th>
                      <th class="px-2.5 py-2 text-left">Comparto</th>
                      <th class="px-2.5 py-2 text-right">N. Quote</th>
                      <th class="px-2.5 py-2 text-right">Valore Quota (€)</th>
                      <th class="px-2.5 py-2 text-right">Valore Posizione (€)</th>
                      <th class="px-2.5 py-2 text-right" title="Lascia vuoto se non conosci il versato storico cumulato">Versato Storico Opz. (€)</th>
                      <th class="px-2 py-2 text-center">✕</th>
                    </tr>
                  </thead>
                  <tbody id="paInitDraftTbody" class="divide-y divide-gray-100 dark:divide-white/5">
                    <tr>
                      <td colspan="7" class="px-3 py-6 text-center text-gray-400 text-[11px]">
                        Incolla i dati sopra o clicca "+ Riga Manuale" per impostare la posizione iniziale precedente ai movimenti dettagliati.
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <div class="space-y-2 pt-2 border-t border-gray-100 dark:border-white/5">
              <div class="flex items-center justify-between">
                <span class="text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-200">
                  3. Posizione Iniziale Già Registrata
                </span>
                <span id="paInitSavedCount" class="text-[11px] font-mono text-gray-400">0 comparti</span>
              </div>
              <div id="paInitSavedContainer" class="space-y-2 text-xs font-mono text-gray-500">
                Nessuna posizione iniziale salvata.
              </div>
            </div>
          </div>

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
              <div>
                <input type="text" id="paAnnualFallbackYearsInput" placeholder="Anni colonne opzionali (se mancanti nell'intestazione, es. 2019, 2020)"
                  class="w-full px-3 py-1.5 rounded-xl border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-xs font-mono mb-1.5" />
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
    document.getElementById('paTabPdf')?.classList.toggle('hidden', activeTab !== 'pdf');
    document.getElementById('paTabInitial')?.classList.toggle('hidden', activeTab !== 'initial');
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
      if (activeTab === 'pdf') saveBtn.textContent = '💾 Importa & Sincronizza PDF';
      else if (activeTab === 'initial') saveBtn.textContent = '💾 Salva Posizione Iniziale';
      else if (activeTab === 'operations') saveBtn.textContent = '💾 Salva & Sincronizza Movimenti';
      else saveBtn.textContent = '💾 Salva & Aggiorna Posizioni Annuali';
    }
  }

  function renderPdfPreview() {
    const sumBox = document.getElementById('paPdfSummaryBox');
    const wrap = document.getElementById('paPdfPreviewWrap');
    const cntEl = document.getElementById('paPdfPreviewCount');
    const dedupEl = document.getElementById('paPdfDedupBadge');
    const tbody = document.getElementById('paPdfPreviewTbody');
    if (!sumBox || !wrap || !tbody) return;

    if (!draftPdfParsed || !Array.isArray(draftPdfParsed.operations) || draftPdfParsed.operations.length === 0) {
      sumBox.classList.add('hidden');
      wrap.classList.add('hidden');
      return;
    }

    const ops = draftPdfParsed.operations;
    const meta = draftPdfParsed.statementMeta || {};
    const dedup = draftPdfParsed.dedup || {};
    const tots = meta.pdfTotals || {};

    sumBox.classList.remove('hidden');
    sumBox.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="font-bold text-gray-900 dark:text-white">
          Anni estratti: ${(draftPdfParsed.years || [])[0] || '-'} – ${(draftPdfParsed.years || []).slice(-1)[0] || '-'} (${ops.length} righe)
        </span>
        ${meta.reportedPositionValue ? `<span class="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-bold">Valore Posizione PDF: ${fmtEur(meta.reportedPositionValue)}${meta.reportedNavDate ? ' al ' + escapeHtml(meta.reportedNavDate) : ''}</span>` : ''}
      </div>
      ${tots.netto !== undefined ? `
        <div class="grid grid-cols-3 sm:grid-cols-6 gap-2 pt-1 text-[11px]">
          <div><span class="text-gray-400 block">Aderente</span><strong>${fmtEur(tots.aderente)}</strong></div>
          <div><span class="text-gray-400 block">Azienda</span><strong>${fmtEur(tots.azienda)}</strong></div>
          <div><span class="text-gray-400 block">TFR</span><strong>${fmtEur(tots.tfr)}</strong></div>
          <div><span class="text-gray-400 block">Altro/Ant.</span><strong>${fmtEur(tots.altro)}</strong></div>
          <div><span class="text-gray-400 block">Spese</span><strong>${fmtEur(tots.spese)}</strong></div>
          <div><span class="text-gray-400 block">Netto PDF</span><strong class="text-emerald-600 dark:text-emerald-400">${fmtEur(tots.netto)}</strong></div>
        </div>
      ` : ''}
    `;

    wrap.classList.remove('hidden');
    if (cntEl) cntEl.textContent = String(ops.length);
    if (dedupEl) {
      dedupEl.textContent = `Nuovi: ${dedup.newCount ?? ops.length} • Aggiornati: ${dedup.upgradeCount ?? 0} • Già presenti: ${dedup.duplicateCount ?? 0}`;
    }

    const previewSlice = [...ops].reverse().slice(0, 60);
    tbody.innerHTML = previewSlice.map(op => {
      const sign = op.actionType === 'SELL' ? -1 : 1;
      const isSw = ['SO', 'SIA+'].includes(op.opType) || /switch|lifecycle/i.test(op.opLabel || '');
      const rowCls = op.isPending
        ? 'bg-amber-50/50 dark:bg-amber-950/20'
        : (isSw ? 'bg-blue-50/40 dark:bg-blue-950/15' : '');
      return `
        <tr class="${rowCls}">
          <td class="px-2 py-1 whitespace-nowrap font-semibold">${escapeHtml(op.opLabel || op.opType)}</td>
          <td class="px-2 py-1 whitespace-nowrap">${escapeHtml(op.opDate)}</td>
          <td class="px-2 py-1 whitespace-nowrap">${op.isPending ? '<span class="text-amber-600 font-bold">IN CORSO</span>' : escapeHtml(op.valDate)}</td>
          <td class="px-2 py-1 whitespace-nowrap">${escapeHtml(op.compartment)}</td>
          <td class="px-2 py-1 text-right">${fmtEur(op.contrLav)}</td>
          <td class="px-2 py-1 text-right">${fmtEur(op.contrDatLav)}</td>
          <td class="px-2 py-1 text-right">${fmtEur(op.tfr)}</td>
          <td class="px-2 py-1 text-right">${fmtEur(op.altro)}</td>
          <td class="px-2 py-1 text-right">${fmtEur(op.spese)}</td>
          <td class="px-2 py-1 text-right font-bold ${sign < 0 ? 'text-rose-600' : 'text-emerald-600'}">${fmtEur(sign * op.investedAmount)}</td>
          <td class="px-2 py-1 text-right">${(sign * op.units).toLocaleString('it-IT', { minimumFractionDigits: 3, maximumFractionDigits: 3 })}</td>
          <td class="px-2 py-1 text-right">${Number(op.unitValue || 0).toLocaleString('it-IT', { minimumFractionDigits: 3, maximumFractionDigits: 3 })}</td>
        </tr>
      `;
    }).join('');
  }

  // ==================== INITIAL POSITION RENDERING ====================

  function updateInitTotalsHint() {
    const hint = document.getElementById('paInitDraftTotalHint');
    if (!hint) return;
    if (!draftInitial.length) {
      hint.textContent = '';
      return;
    }
    const totPos = draftInitial.reduce((s, r) => s + (Number(r.positionValue) || 0), 0);
    const totUnits = draftInitial.reduce((s, r) => s + (Number(r.units) || 0), 0);
    hint.textContent = `Totale: ${fmtEur(totPos)} • ${totUnits.toLocaleString('it-IT', { maximumFractionDigits: 3 })} quote`;
  }

  function renderInitDraftTable() {
    const tbody = document.getElementById('paInitDraftTbody');
    const countEl = document.getElementById('paInitDraftCount');
    if (!tbody) return;
    if (countEl) countEl.textContent = String(draftInitial.length);
    updateInitTotalsHint();

    if (draftInitial.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="7" class="px-3 py-6 text-center text-gray-400 text-[11px]">
            Incolla i dati sopra o clicca "+ Riga Manuale" per impostare la posizione iniziale precedente ai movimenti dettagliati.
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = draftInitial.map((row, idx) => `
      <tr class="hover:bg-gray-50/70 dark:hover:bg-white/[0.02]">
        <td class="px-2 py-1.5"><input type="date" data-init-field="positionDate" data-idx="${idx}" value="${escapeHtml(row.positionDate)}" class="px-2 py-1 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-xs font-mono" /></td>
        <td class="px-2 py-1.5"><input type="text" data-init-field="compartment" data-idx="${idx}" value="${escapeHtml(row.compartment)}" class="w-32 px-2 py-1 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-xs font-mono uppercase" /></td>
        <td class="px-2 py-1.5 text-right"><input type="number" step="0.0001" data-init-field="units" data-idx="${idx}" value="${escapeHtml(row.units)}" class="w-28 px-2 py-1 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-xs font-mono text-right" /></td>
        <td class="px-2 py-1.5 text-right"><input type="number" step="0.0001" data-init-field="unitValue" data-idx="${idx}" value="${escapeHtml(row.unitValue)}" class="w-24 px-2 py-1 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-xs font-mono text-right" /></td>
        <td class="px-2 py-1.5 text-right"><input type="number" step="0.01" data-init-field="positionValue" data-idx="${idx}" value="${escapeHtml(row.positionValue)}" class="w-28 px-2 py-1 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-xs font-mono text-right font-bold" /></td>
        <td class="px-2 py-1.5 text-right"><input type="number" step="0.01" data-init-field="costBasis" data-idx="${idx}" value="${row.costBasis !== null && row.costBasis !== undefined ? escapeHtml(row.costBasis) : ''}" placeholder="= Valore" class="w-28 px-2 py-1 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-xs font-mono text-right" /></td>
        <td class="px-2 py-1.5 text-center"><button type="button" data-init-remove="${idx}" class="p-1 text-rose-500 hover:bg-rose-500/10 rounded">✕</button></td>
      </tr>
    `).join('');
  }

  function renderSavedInitialPositions() {
    const container = document.getElementById('paInitSavedContainer');
    const countEl = document.getElementById('paInitSavedCount');
    if (!container) return;
    if (countEl) countEl.textContent = `${savedInitial.length} comparti`;

    if (!savedInitial || savedInitial.length === 0) {
      container.innerHTML = '<div class="p-3 rounded-xl bg-gray-50 dark:bg-white/[0.02] text-gray-400 text-[11px]">Nessuna posizione iniziale salvata finora.</div>';
      return;
    }

    container.innerHTML = savedInitial.map(p => `
      <div class="p-3 rounded-xl border border-gray-200/80 dark:border-white/10 bg-gray-50/70 dark:bg-white/[0.02] flex flex-wrap items-center justify-between gap-2">
        <div class="space-y-0.5 text-xs">
          <div class="flex flex-wrap items-center gap-2">
            <span class="font-bold text-gray-900 dark:text-white">${escapeHtml(p.compartment)}</span>
            <span class="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[10px]">al ${escapeHtml(p.positionDate)}</span>
            <span class="font-bold text-emerald-600 dark:text-emerald-400">${fmtEur(p.positionValue)}</span>
            <span class="text-gray-500">(${Number(p.units).toLocaleString('it-IT', { maximumFractionDigits: 3 })} q. × € ${Number(p.unitValue).toLocaleString('it-IT', { maximumFractionDigits: 4 })})</span>
          </div>
          ${p.costBasis ? `<div class="text-[10px] text-gray-400">Versato cumulato storico indicato: ${fmtEur(p.costBasis)}</div>` : ''}
        </div>
        <div class="flex items-center space-x-1.5">
          <button type="button" data-init-edit="${p.id}" class="px-2.5 py-1 rounded-lg border border-gray-300 dark:border-white/10 text-[10px] hover:bg-gray-100 dark:hover:bg-white/5 transition cursor-pointer">✏️ Modifica</button>
          <button type="button" data-init-del="${p.id}" class="px-2.5 py-1 rounded-lg border border-rose-500/30 text-rose-600 text-[10px] hover:bg-rose-500/10 transition cursor-pointer">🗑️ Elimina</button>
        </div>
      </div>
    `).join('');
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
    const inv = draftOperations.reduce((s, o) => s + ((o.actionType === 'SELL' ? -1 : 1) * (Number(o.investedAmount) || 0)), 0);
    const units = draftOperations.reduce((s, o) => s + ((o.actionType === 'SELL' ? -1 : 1) * (Number(o.units) || 0)), 0);
    hintEl.textContent = `Entrate: ${fmtEur(inflows)} • Spese: ${fmtEur(spese)} • Saldo Inv.: ${fmtEur(inv)} • Quote: ${units.toLocaleString('it-IT', { maximumFractionDigits: 3 })}`;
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

    tbody.innerHTML = draftOperations.map((op, idx) => {
      const isSell = op.actionType === 'SELL';
      const isSwitchIn = /^(?:SIA\+?|SI|SWI|SC|SWITCH)/i.test(String(op.opType || ''));
      const rowCls = isSell
        ? 'bg-rose-50/50 dark:bg-rose-950/10 hover:bg-rose-50 dark:hover:bg-rose-950/20'
        : (isSwitchIn ? 'bg-blue-50/50 dark:bg-blue-950/10 hover:bg-blue-50 dark:hover:bg-blue-950/20' : 'hover:bg-gray-50/70 dark:hover:bg-white/[0.02]');
      return `
      <tr class="${rowCls}">
        <td class="px-1.5 py-1"><input type="text" data-ops-field="opType" data-idx="${idx}" value="${escapeHtml(op.opType)}" title="${isSell ? 'Disinvestimento / Switch Out' : (isSwitchIn ? 'Switch In' : 'Versamento / Acquisto')}" class="w-14 px-1.5 py-1 rounded border ${isSell ? 'border-rose-300 text-rose-700 dark:text-rose-300' : (isSwitchIn ? 'border-blue-300 text-blue-700 dark:text-blue-300' : 'border-gray-200 dark:border-white/10')} bg-white dark:bg-white/5 uppercase font-semibold" /></td>
        <td class="px-1.5 py-1"><input type="date" data-ops-field="opDate" data-idx="${idx}" value="${escapeHtml(op.opDate)}" class="px-1.5 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5" /></td>
        <td class="px-1.5 py-1"><input type="date" data-ops-field="valDate" data-idx="${idx}" value="${escapeHtml(op.valDate)}" class="px-1.5 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5" /></td>
        <td class="px-1.5 py-1"><input type="text" data-ops-field="compartment" data-idx="${idx}" value="${escapeHtml(op.compartment)}" class="w-24 px-1.5 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 uppercase" /></td>
        <td class="px-1 py-1"><input type="number" step="0.01" data-ops-field="contrLav" data-idx="${idx}" value="${escapeHtml(op.contrLav)}" class="w-16 px-1 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-right" /></td>
        <td class="px-1 py-1"><input type="number" step="0.01" data-ops-field="contrDatLav" data-idx="${idx}" value="${escapeHtml(op.contrDatLav)}" class="w-16 px-1 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-right" /></td>
        <td class="px-1 py-1"><input type="number" step="0.01" data-ops-field="tfr" data-idx="${idx}" value="${escapeHtml(op.tfr)}" class="w-16 px-1 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-right" /></td>
        <td class="px-1 py-1"><input type="number" step="0.01" data-ops-field="altro" data-idx="${idx}" value="${escapeHtml(op.altro)}" class="w-14 px-1 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-right" /></td>
        <td class="px-1 py-1"><input type="number" step="0.01" data-ops-field="uscite" data-idx="${idx}" value="${escapeHtml(op.uscite)}" class="w-14 px-1 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-right ${isSell ? 'text-rose-600 font-semibold' : ''}" /></td>
        <td class="px-1 py-1"><input type="number" step="0.01" data-ops-field="spese" data-idx="${idx}" value="${escapeHtml(op.spese)}" class="w-14 px-1 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-right" /></td>
        <td class="px-1 py-1"><input type="number" step="0.01" data-ops-field="investedAmount" data-idx="${idx}" value="${escapeHtml(op.investedAmount)}" class="w-20 px-1 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-right font-bold ${isSell ? 'text-rose-600' : ''}" /></td>
        <td class="px-1 py-1"><input type="number" step="0.0001" data-ops-field="unitValue" data-idx="${idx}" value="${escapeHtml(op.unitValue)}" class="w-20 px-1 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-right" /></td>
        <td class="px-1 py-1"><input type="number" step="0.0001" data-ops-field="units" data-idx="${idx}" value="${escapeHtml(op.units)}" class="w-20 px-1 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-right font-semibold ${isSell ? 'text-rose-600' : ''}" /></td>
        <td class="px-1 py-1 text-center"><button type="button" data-ops-remove="${idx}" class="p-1 text-rose-500 hover:bg-rose-500/10 rounded">✕</button></td>
      </tr>`;
    }).join('');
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

  function applyServerState(data) {
    savedInitial = data.initialPositions || [];
    savedSnapshots = data.snapshots || [];
    savedYearsSummary = data.yearsSummary || [];
    savedOperations = data.operations || [];
    savedOpsSummary = data.operationsSummary || [];
    renderSavedInitialPositions();
    renderSavedYears();
    renderSavedOpsSummary();
  }

  async function loadSavedAnnualData() {
    if (!activePortfolioId) return;
    try {
      const res = await fetch(`/api/portfolios/${activePortfolioId}/pension-annual`);
      const data = await res.json();
      if (data.success) {
        if (data.portfolio?.name) {
          activePortfolioName = data.portfolio.name;
          const b = document.getElementById('paPortfolioBadge');
          if (b) b.textContent = activePortfolioName;
        }
        applyServerState(data);
      }
    } catch (err) {
      console.warn('Error loading pension data:', err);
    }
  }

  async function handleParseInitial() {
    hideAlert();
    const rawText = String(document.getElementById('paInitRawInput')?.value || '').trim();
    if (!rawText) {
      showAlert('Incolla prima la tabella riepilogativa o clicca "+ Riga Manuale".', true);
      return;
    }

    const positionDate = document.getElementById('paInitDateInput')?.value || '';
    const fallbackYears = document.getElementById('paInitYearsInput')?.value || '';

    try {
      const res = await fetch(`/api/portfolios/${activePortfolioId}/pension-initial/parse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText, positionDate, fallbackYears })
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Impossibile interpretare la posizione iniziale.');

      draftInitial = (data.parsed?.initialPositions || []).map(p => ({ ...p }));
      renderInitDraftTable();
      const yrsCount = (data.parsed?.years || []).length;
      const msgExtra = yrsCount > 1
        ? ` Estratta l'ultima colonna come posizione cumulata al ${draftInitial[0]?.positionDate || positionDate} (oppure usa la tab "Fine Anno" con anni ${data.parsed.years.join(', ')} se vuoi tracciare entrambi gli anni).`
        : '';
      showAlert(`Posizione iniziale pronta (${draftInitial.length} comparti).${msgExtra}`);
    } catch (err) {
      showAlert(err.message, true);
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
    const fallbackYears = document.getElementById('paAnnualFallbackYearsInput')?.value || '';

    try {
      const res = await fetch(`/api/portfolios/${activePortfolioId}/pension-annual/parse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText, fallbackYears })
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

  async function handleParsePdf() {
    hideAlert();
    const fileInput = document.getElementById('paPdfFileInput');
    const file = fileInput?.files?.[0];
    if (!file) {
      showAlert('Seleziona prima il file PDF dell\'estratto contributivo.', true);
      return;
    }

    const parseBtn = document.getElementById('paPdfParseBtn');
    if (parseBtn) parseBtn.disabled = true;

    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch(`/api/portfolios/${activePortfolioId}/pension-pdf/parse`, {
        method: 'POST',
        body: formData
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Impossibile leggere il PDF.');

      draftPdfParsed = data.parsed;
      renderPdfPreview();
      const warns = data.parsed?.warnings || [];
      if (warns.length > 0) {
        showAlert(`Estratte ${data.parsed.operations.length} operazioni dal PDF. Avvisi: ${warns.join(' ')}`);
      } else {
        showAlert(`Estratte ${data.parsed.operations.length} operazioni dal PDF. Controlla l'anteprima e clicca "Importa & Sincronizza PDF".`);
      }
    } catch (err) {
      showAlert(err.message, true);
    } finally {
      if (parseBtn) parseBtn.disabled = false;
    }
  }

  async function handleResetPensionPortfolio() {
    if (!confirm(`Vuoi davvero azzerare completamente tutti i dati e i movimenti di "${activePortfolioName}" per ripartire da 0?`)) return;
    hideAlert();
    try {
      const res = await fetch(`/api/portfolios/${activePortfolioId}/pension-reset`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Errore azzeramento portafoglio.');
      draftPdfParsed = null;
      renderPdfPreview();
      applyServerState(data);
      showAlert(data.message || 'Portafoglio azzerato.');
      document.dispatchEvent(new CustomEvent('transactionsImported', { detail: data }));
      if (typeof window.loadPortfolioDetail === 'function') await window.loadPortfolioDetail();
    } catch (err) {
      showAlert(err.message, true);
    }
  }

  async function handleSave() {
    hideAlert();
    const btn = document.getElementById('paSaveBtn');
    if (btn) btn.disabled = true;

    try {
      if (activeTab === 'pdf') {
        if (!draftPdfParsed || !Array.isArray(draftPdfParsed.operations) || draftPdfParsed.operations.length === 0) {
          throw new Error('Carica e analizza prima un file PDF.');
        }
        const mode = document.querySelector('input[name="paPdfImportMode"]:checked')?.value || 'append';
        const res = await fetch(`/api/portfolios/${activePortfolioId}/pension-pdf/import`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            operations: draftPdfParsed.operations,
            statementMeta: draftPdfParsed.statementMeta || null,
            mode
          })
        });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || 'Errore durante importazione PDF.');

        draftPdfParsed = null;
        const fi = document.getElementById('paPdfFileInput');
        if (fi) fi.value = '';
        renderPdfPreview();
        applyServerState(data);
        showAlert(data.message || 'PDF importato e portafoglio sincronizzato.');
        document.dispatchEvent(new CustomEvent('transactionsImported', { detail: data }));
      } else if (activeTab === 'initial') {
        if (!draftInitial.length) {
          throw new Error('Nessuna posizione iniziale da salvare. Analizza i dati o aggiungi una riga.');
        }
        const res = await fetch(`/api/portfolios/${activePortfolioId}/pension-initial`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ positions: draftInitial, replaceAll: true })
        });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || 'Errore durante il salvataggio.');

        draftInitial = [];
        renderInitDraftTable();
        applyServerState(data);
        showAlert(data.message || 'Posizione iniziale salvata.');
        document.dispatchEvent(new CustomEvent('transactionsImported', { detail: data }));
      } else if (activeTab === 'operations') {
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

        draftOperations = [];
        renderOpsDraftTable();
        applyServerState(data);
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

        draftEntries = [];
        renderDraftTable();
        applyServerState(data);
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

  async function handleDeleteInitial(posId) {
    if (!confirm('Eliminare questa posizione iniziale?')) return;
    hideAlert();
    try {
      const res = await fetch(`/api/portfolios/${activePortfolioId}/pension-initial/${posId}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Errore eliminazione.');
      applyServerState(data);
      showAlert(data.message || 'Posizione iniziale eliminata.');
      document.dispatchEvent(new CustomEvent('transactionsImported', { detail: data }));
      if (typeof window.loadPortfolioDetail === 'function') await window.loadPortfolioDetail();
    } catch (err) {
      showAlert(err.message, true);
    }
  }

  async function handleDeleteAnnualYear(year) {
    if (!confirm(`Eliminare i dati di fine anno ${year}?`)) return;
    hideAlert();
    try {
      const res = await fetch(`/api/portfolios/${activePortfolioId}/pension-annual/${year}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Errore eliminazione.');
      applyServerState(data);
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
      applyServerState(data);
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
    document.getElementById('paPdfParseBtn')?.addEventListener('click', handleParsePdf);
    document.getElementById('paResetPortfolioBtn')?.addEventListener('click', handleResetPensionPortfolio);

    document.querySelectorAll('[data-pa-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        activeTab = btn.getAttribute('data-pa-tab') || 'operations';
        hideAlert();
        updateTabView();
      });
    });

    // Initial position events
    document.getElementById('paInitParseBtn')?.addEventListener('click', handleParseInitial);
    document.getElementById('paInitAddRowBtn')?.addEventListener('click', () => {
      const posDate = document.getElementById('paInitDateInput')?.value || `${new Date().getFullYear() - 1}-12-31`;
      draftInitial.push({
        positionDate: posDate,
        compartment: 'YELLOW',
        units: 0,
        unitValue: 1,
        positionValue: 0,
        costBasis: null
      });
      renderInitDraftTable();
    });

    document.getElementById('paInitDraftTbody')?.addEventListener('input', (e) => {
      const field = e.target.getAttribute('data-init-field');
      const idx = parseInt(e.target.getAttribute('data-idx'), 10);
      if (!field || isNaN(idx) || !draftInitial[idx]) return;
      const row = draftInitial[idx];
      const val = e.target.value;
      if (field === 'compartment') {
        row.compartment = String(val || '').toUpperCase();
      } else if (field === 'positionDate') {
        row.positionDate = val;
      } else if (field === 'costBasis') {
        row.costBasis = val === '' ? null : (isFinite(Number(val)) ? Number(val) : null);
      } else {
        row[field] = isFinite(Number(val)) ? Number(val) : 0;
        if (field === 'units' || field === 'unitValue') {
          row.positionValue = Number(((Number(row.units) || 0) * (Number(row.unitValue) || 0)).toFixed(2));
          const posInp = document.querySelector(`input[data-init-field="positionValue"][data-idx="${idx}"]`);
          if (posInp) posInp.value = row.positionValue;
        }
      }
      updateInitTotalsHint();
    });

    document.getElementById('paInitDraftTbody')?.addEventListener('click', (e) => {
      const rm = e.target.closest('[data-init-remove]');
      if (!rm) return;
      const idx = parseInt(rm.getAttribute('data-init-remove'), 10);
      if (!isNaN(idx)) {
        draftInitial.splice(idx, 1);
        renderInitDraftTable();
      }
    });

    document.getElementById('paInitSavedContainer')?.addEventListener('click', (e) => {
      const del = e.target.closest('[data-init-del]');
      if (del) {
        handleDeleteInitial(del.getAttribute('data-init-del'));
        return;
      }
      const ed = e.target.closest('[data-init-edit]');
      if (ed) {
        const id = parseInt(ed.getAttribute('data-init-edit'), 10);
        const found = savedInitial.find(p => p.id === id);
        if (found) {
          draftInitial = [{ ...found }];
          renderInitDraftTable();
          showAlert(`Caricata posizione iniziale "${found.compartment}" nell'editor.`);
        }
      }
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
        if (field === 'opType') {
          op.actionType = (Number(op.uscite) !== 0 || Number(op.investedAmount) < 0 || Number(op.units) < 0 || ['SU', 'SO', 'SWU', 'SWO', 'LIQ', 'ANT', 'USC'].includes(op.opType.trim()))
            ? 'SELL'
            : 'BUY';
        }
      } else if (field === 'opDate' || field === 'valDate') {
        op[field] = val;
        if (field === 'valDate' && val.length >= 4) {
          const y = parseInt(val.slice(0, 4), 10);
          if (Number.isInteger(y)) op.year = y;
        }
      } else {
        op[field] = isFinite(Number(val)) ? Number(val) : 0;
        if (field === 'units' || field === 'unitValue') {
          op.investedAmount = Number((Math.abs(Number(op.units) || 0) * (Number(op.unitValue) || 0)).toFixed(2));
          const invInp = document.querySelector(`input[data-ops-field="investedAmount"][data-idx="${idx}"]`);
          if (invInp) invInp.value = op.investedAmount;
        }
        op.actionType = (Number(op.uscite) !== 0 || Number(op.investedAmount) < 0 || Number(op.units) < 0 || ['SU', 'SO', 'SWU', 'SWO', 'LIQ', 'ANT', 'USC'].includes(String(op.opType || '').trim()))
          ? 'SELL'
          : 'BUY';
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
    activeTab = (options.tab === 'annual' || options.tab === 'initial' || options.tab === 'operations') ? options.tab : 'pdf';

    if (!modalEl) {
      modalEl = createModalHtml();
      setupEvents();
    }

    hideAlert();
    const badge = document.getElementById('paPortfolioBadge');
    if (badge) badge.textContent = activePortfolioName;
    draftPdfParsed = null;
    draftInitial = [];
    draftEntries = [];
    draftOperations = [];
    renderPdfPreview();
    renderInitDraftTable();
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
