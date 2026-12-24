/**
 * FolioTrack AI Reports & Monte Carlo Frontend Controller
 */

(function () {
  let monteCarloChart = null;
  let lastSimulationData = null;
  let lastAiAnalysisData = null;
  const chatHistory = [];
  let isAiGenerating = false;
  let lastConsoleRawOutput = '';
  let activeConsoleScheduleId = null;

  function resolveAiAdvisorSectionMode() {
    const p = String(window?.location?.pathname || '').toLowerCase();
    const params = new URLSearchParams(window?.location?.search || '');
    const qMode = String(params.get('section') || params.get('mode') || '').toLowerCase();
    if (p.startsWith('/ai-advisor-openrouter') || p.startsWith('/ai-advisor/openrouter') || qMode === 'openrouter') {
      return 'openrouter';
    }
    if (p.startsWith('/ai-advisor-asset') || p.startsWith('/ai-advisor/asset') || qMode === 'asset') {
      return 'asset';
    }
    return 'portfolio';
  }

  function applyAiAdvisorSectionLayout(forcedMode = null) {
    const mode = forcedMode || resolveAiAdvisorSectionMode();
    const isAsset = mode === 'asset';
    const isOpenRouter = mode === 'openrouter';

    const portfolioOnlyIds = [
      'portfolioPromptChipsSection',
      'portfolioScorecardSection',
      'reportPortfolioSelect',
      'chatModelSelect',
      'btnSaveCustomPrompt',
      'btnResetChat',
      'chatActivePortfolioLabel',
      'aiChatThread',
      'portfolioChatInputSection'
    ];
    const assetOnlyIds = ['assetWatchlistPanelSection', 'batchScheduledAssetsSection', 'stockAnalysesHistorySection'];
    const primaryCard = document.getElementById('aiInteractivePrimaryCard');
    if (primaryCard) {
      primaryCard.classList.toggle('hidden', isOpenRouter);
      if (primaryCard.style) primaryCard.style.display = isOpenRouter ? 'none' : '';
    }

    portfolioOnlyIds.forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      const hidePortfolio = isAsset || isOpenRouter;
      el.classList.toggle('hidden', hidePortfolio);
      if (el.style) el.style.display = hidePortfolio ? 'none' : '';
    });
    if (isAsset || isOpenRouter) {
      const threadEl = document.getElementById('aiChatThread');
      if (threadEl) threadEl.innerHTML = '';
    }
    assetOnlyIds.forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      el.classList.toggle('hidden', !isAsset);
      if (el.style) el.style.display = !isAsset ? 'none' : '';
    });

    const orMonitorSec = document.getElementById('openrouterMonitorSection');
    if (orMonitorSec) {
      const showOr = isAsset || isOpenRouter;
      orMonitorSec.classList.toggle('hidden', !showOr);
      if (orMonitorSec.style) orMonitorSec.style.display = !showOr ? 'none' : '';
    }
    if (isOpenRouter) {
      const orBody = document.getElementById('openrouterMonitorBody');
      const orChev = document.getElementById('openrouterMonitorChevron');
      if (orBody) orBody.classList.remove('hidden');
      if (orChev) orChev.textContent = '▾';
    }

    const titleEl = document.getElementById('aiPageMainTitle');
    const subEl = document.getElementById('aiPageMainSubtitle');
    if (titleEl) {
      titleEl.textContent = isOpenRouter
        ? 'Costi & Sconti OpenRouter'
        : (isAsset ? 'AI Advisor Asset' : 'AI Advisor Portafoglio');
    }
    if (subEl) {
      subEl.textContent = isOpenRouter
        ? 'Crediti account, transazioni, costo per singola analisi e verifica tariffe scontate (-50%)'
        : (isAsset
          ? 'Analisi fondamentale dei singoli titoli in Watchlist e Portafoglio'
          : 'Analisi quantitativa e qualitativa dell\'asset allocation con AI');
    }

    const cardTitle = document.getElementById('aiCardTitle');
    const cardSub = document.getElementById('aiCardSubtitle');
    if (cardTitle) cardTitle.textContent = isAsset ? 'Analisi Titoli & Scheduler LLM' : 'Chat & Prompt sul Portafoglio';
    if (cardSub) {
      cardSub.textContent = isAsset
        ? 'Prompt automatico per stile, console stato esecuzione e coda schedulata'
        : 'Domande personalizzate e report con contesto portafoglio in tempo reale';
    }

    const welcomeBanner = document.getElementById('chatWelcomeBanner');
    if (welcomeBanner && mode === 'portfolio') {
      welcomeBanner.innerHTML = `<span class="font-bold text-emerald-600 dark:text-emerald-400 block">✦ AI Advisor Portafoglio pronto</span>
           <p class="text-gray-600 dark:text-gray-300 leading-relaxed">Seleziona un suggerimento rapido o scrivi una domanda: i dati del portafoglio (pesi %, liquidità, P&amp;L e settori) vengono allegati automaticamente.</p>`;
    }

    const promptInput = document.getElementById('aiPromptInput');
    if (promptInput && mode === 'portfolio') {
      promptInput.placeholder = 'Fai una domanda sul tuo portafoglio o seleziona un suggerimento in alto...';
    }

    return mode;
  }

  function updateConsoleStatusBadge(status = 'running', badgeText = null) {
    const dot = document.getElementById('aiConsoleStatusDot');
    const badge = document.getElementById('aiConsoleStatusBadge');
    const wrapper = document.getElementById('aiExecutionConsole');
    if (dot) {
      if (status === 'error') {
        dot.className = 'w-2 h-2 rounded-full bg-rose-400 shrink-0';
      } else if (status === 'done') {
        dot.className = 'w-2 h-2 rounded-full bg-emerald-400 shrink-0';
      } else {
        dot.className = 'w-2 h-2 rounded-full bg-amber-400 animate-pulse shrink-0';
      }
    }
    if (badge) {
      if (status === 'error') {
        badge.textContent = badgeText || 'ERRORE';
        badge.className = 'px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-rose-500/20 text-rose-300 border border-rose-500/30';
      } else if (status === 'done') {
        badge.textContent = badgeText || 'COMPLETATA';
        badge.className = 'px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30';
      } else {
        badge.textContent = badgeText || 'IN ESECUZIONE';
        badge.className = 'px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30';
      }
    }
    if (wrapper) {
      wrapper.classList.toggle('border-rose-500/40', status === 'error');
      wrapper.classList.toggle('border-emerald-500/35', status !== 'error');
    }
  }

  function openAiConsole({ title = '🖥️ Mini-Console Output Analisi IA', status = 'running', badgeText = null, clearLogs = true } = {}) {
    const consoleBox = document.getElementById('aiExecutionConsole');
    const titleEl = document.getElementById('aiConsoleTitle');
    const logsEl = document.getElementById('aiConsoleLogLines');
    const outEl = document.getElementById('aiConsoleOutputText');
    if (!consoleBox) return;

    consoleBox.classList.remove('hidden');
    if (titleEl) titleEl.textContent = title;
    if (clearLogs) {
      if (logsEl) logsEl.innerHTML = '';
      if (outEl) {
        outEl.textContent = '';
        outEl.classList.add('hidden');
      }
      lastConsoleRawOutput = '';
    }
    updateConsoleStatusBadge(status, badgeText);
  }

  function formatConsoleTimestamp() {
    return new Date().toLocaleString('it-IT', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  }

  function logAiConsole(message, level = 'info') {
    const logsEl = document.getElementById('aiConsoleLogLines');
    const bodyEl = document.getElementById('aiExecutionConsoleBody');
    document.getElementById('aiExecutionConsole')?.classList.remove('hidden');
    if (!logsEl) return;

    const ts = formatConsoleTimestamp();
    const row = document.createElement('div');
    const clsMap = {
      step: 'text-cyan-300',
      success: 'text-emerald-300 font-semibold',
      error: 'text-rose-400 font-semibold',
      info: 'text-slate-300'
    };
    const prefixMap = { step: '▶', success: '✓', error: '✖', info: '•' };
    const lineText = `[${ts}] ${prefixMap[level] || '•'} ${message}`;
    row.className = `${clsMap[level] || clsMap.info} whitespace-nowrap truncate`;
    row.title = lineText;
    row.textContent = lineText;
    logsEl.appendChild(row);
    lastConsoleRawOutput = Array.from(logsEl.children).map(el => el.textContent).join('\n');
    if (bodyEl) bodyEl.scrollTop = bodyEl.scrollHeight;
  }

  function logAiConsoleSingleLine(rowKey, message, level = 'info') {
    const logsEl = document.getElementById('aiConsoleLogLines');
    const bodyEl = document.getElementById('aiExecutionConsoleBody');
    document.getElementById('aiExecutionConsole')?.classList.remove('hidden');
    if (!logsEl) return;

    const ts = formatConsoleTimestamp();
    const clsMap = {
      step: 'text-cyan-300',
      success: 'text-emerald-300 font-semibold',
      error: 'text-rose-400 font-semibold',
      info: 'text-slate-300'
    };
    const prefixMap = { step: '▶', success: '✓', error: '✖', info: '•' };
    const lineText = `[${ts}] ${prefixMap[level] || '•'} ${message}`;

    const children = Array.isArray(logsEl.children) ? logsEl.children : Array.from(logsEl.children || []);
    let row = children.find(c => (c.dataset?.consoleKey || c.getAttribute?.('data-console-key')) === String(rowKey));
    if (!row) {
      row = document.createElement('div');
      if (row.dataset) row.dataset.consoleKey = String(rowKey);
      else row.dataset = { consoleKey: String(rowKey) };
      row.setAttribute?.('data-console-key', String(rowKey));
      logsEl.appendChild(row);
    }
    row.className = `${clsMap[level] || clsMap.info} whitespace-nowrap truncate`;
    row.title = lineText;
    row.textContent = lineText;
    const allRows = Array.isArray(logsEl.children) ? logsEl.children : Array.from(logsEl.children || []);
    lastConsoleRawOutput = allRows.map(el => el.textContent).join('\n');
    if (bodyEl) bodyEl.scrollTop = bodyEl.scrollHeight;
  }

  function setAiConsoleOutput(outputText, { status = 'done', badgeText = null, title = null, statusOnly = null } = {}) {
    const outEl = document.getElementById('aiConsoleOutputText');
    const bodyEl = document.getElementById('aiExecutionConsoleBody');
    const titleEl = document.getElementById('aiConsoleTitle');
    document.getElementById('aiExecutionConsole')?.classList.remove('hidden');
    if (title && titleEl) titleEl.textContent = title;
    updateConsoleStatusBadge(status, badgeText);

    clearAiConsoleThinking();
    const isStatusOnly = statusOnly !== null ? Boolean(statusOnly) : true;
    if (isStatusOnly) {
      if (outEl) {
        outEl.textContent = '';
        outEl.classList.add('hidden');
      }
      const logsEl = document.getElementById('aiConsoleLogLines');
      if (logsEl) {
        lastConsoleRawOutput = Array.from(logsEl.children).map(el => el.textContent).join('\n');
      }
    } else {
      const text = String(outputText || '').trim();
      lastConsoleRawOutput = text;
      if (outEl) {
        outEl.textContent = text;
        outEl.classList.toggle('hidden', !text);
      }
    }
    if (bodyEl) bodyEl.scrollTop = bodyEl.scrollHeight;
  }

  function clearAiConsole() {
    const logsEl = document.getElementById('aiConsoleLogLines');
    const outEl = document.getElementById('aiConsoleOutputText');
    document.getElementById('aiConsoleLiveThinkingLine')?.remove();
    if (logsEl) logsEl.innerHTML = '';
    if (outEl) {
      outEl.textContent = '';
      outEl.classList.add('hidden');
    }
    lastConsoleRawOutput = '';
  }

  function setAiConsoleThinking(text) {
    const logsEl = document.getElementById('aiConsoleLogLines');
    const bodyEl = document.getElementById('aiExecutionConsoleBody');
    document.getElementById('aiExecutionConsole')?.classList.remove('hidden');
    if (!logsEl) return;
    document.getElementById('aiConsoleLiveThinkingLine')?.remove();
    if (!text) return;
    const row = document.createElement('div');
    row.id = 'aiConsoleLiveThinkingLine';
    row.className = 'flex items-center space-x-2 text-amber-300 font-semibold py-0.5';
    row.innerHTML = `
      <span class="animate-spin inline-block w-3 h-3 border-2 border-amber-400 border-t-transparent rounded-full shrink-0"></span>
      <span class="animate-pulse">${escapeHtml(text)}</span>
    `;
    logsEl.appendChild(row);
    if (bodyEl) bodyEl.scrollTop = bodyEl.scrollHeight;
  }

  function clearAiConsoleThinking() {
    document.getElementById('aiConsoleLiveThinkingLine')?.remove();
  }

  function closeAiConsole() {
    document.getElementById('aiExecutionConsole')?.classList.add('hidden');
  }

  const fmtEur = (v) => '€ ' + (Number(v) || 0).toLocaleString('it-IT', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
  const fmtPct = (v) => (Number(v) || 0).toFixed(1) + '%';

  /**
   * Escape HTML to prevent XSS
   */
  function escapeHtml(str) {
    if (!str) return '';
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  /**
   * Lightweight, robust Markdown to HTML renderer for AI financial answers.
   */
  function renderMarkdown(md) {
    if (!md) return '';

    // First preserve code blocks
    const codeBlocks = [];
    let text = md.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (match, lang, code) => {
      const idx = codeBlocks.length;
      codeBlocks.push(`<pre class="p-3 my-2 rounded-xl bg-gray-900 text-gray-100 font-mono text-[11px] overflow-x-auto border border-white/10"><code>${escapeHtml(code.trim())}</code></pre>`);
      return `__CODE_BLOCK_${idx}__`;
    });

    // Escape raw HTML outside of code blocks
    text = escapeHtml(text);

    // Headers
    text = text.replace(/^### (.*$)/gim, '<h3 class="text-xs font-bold text-gray-900 dark:text-white uppercase tracking-wider mt-3 mb-1.5 flex items-center space-x-1.5"><span class="text-emerald-500 font-mono">▸</span><span>$1</span></h3>');
    text = text.replace(/^## (.*$)/gim, '<h2 class="text-sm font-bold text-gray-900 dark:text-white mt-4 mb-2 pb-1 border-b border-gray-100 dark:border-white/5">$1</h2>');
    text = text.replace(/^# (.*$)/gim, '<h1 class="text-base font-extrabold text-gray-900 dark:text-white mt-4 mb-2">$1</h1>');

    // Horizontal Rules
    text = text.replace(/^---$/gim, '<hr class="my-3 border-gray-200 dark:border-white/10">');

    // Blockquotes
    text = text.replace(/^> (.*$)/gim, '<blockquote class="border-l-4 border-emerald-500 pl-3 py-1 my-2 text-gray-600 dark:text-gray-300 italic bg-emerald-50/20 dark:bg-emerald-950/20 rounded-r text-xs leading-relaxed">$1</blockquote>');

    // Bold & Italic
    text = text.replace(/\*\*(.*?)\*\*/g, '<strong class="font-bold text-gray-900 dark:text-white">$1</strong>');
    text = text.replace(/__(.*?)__/g, '<strong class="font-bold text-gray-900 dark:text-white">$1</strong>');
    text = text.replace(/\*(.*?)\*/g, '<em class="italic text-gray-700 dark:text-gray-300">$1</em>');

    // Inline Code
    text = text.replace(/`([^`]+)`/g, '<code class="px-1.5 py-0.5 rounded bg-gray-100 dark:bg-white/10 font-mono text-emerald-600 dark:text-emerald-400 text-[11px]">$1</code>');

    // Markdown Tables
    const tableRegex = /((?:\|[^\n]+\|\n?)+)/g;
    text = text.replace(tableRegex, (match) => {
      const rows = match.trim().split('\n').map(r => r.trim()).filter(Boolean);
      if (rows.length < 2) return match;

      let html = '<div class="overflow-x-auto my-3"><table class="min-w-full text-xs divide-y divide-gray-200 dark:divide-white/10 border border-gray-200 dark:border-white/10 rounded-xl">';
      let isHeader = true;

      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        if (row.includes('---')) {
          isHeader = false;
          continue;
        }

        const cols = row.split('|').slice(1, -1).map(c => c.trim());
        if (isHeader) {
          html += '<thead class="bg-gray-50 dark:bg-white/[0.03]"><tr>';
          cols.forEach(c => {
            html += `<th class="px-3 py-2 text-left font-mono font-bold text-gray-600 dark:text-gray-400 text-[11px]">${c}</th>`;
          });
          html += '</tr></thead><tbody class="divide-y divide-gray-100 dark:divide-white/5">';
        } else {
          html += '<tr class="hover:bg-gray-50/50 dark:hover:bg-white/[0.01] transition">';
          cols.forEach(c => {
            html += `<td class="px-3 py-2 font-mono text-gray-800 dark:text-gray-200">${c}</td>`;
          });
          html += '</tr>';
        }
      }

      html += '</tbody></table></div>';
      return html;
    });

    // Unordered Lists
    text = text.replace(/^\s*[-*]\s+(.*$)/gim, '<li class="flex items-start space-x-2 my-1"><span class="text-emerald-500 font-bold select-none">&bull;</span><span class="flex-1">$1</span></li>');
    text = text.replace(/((?:<li class="flex items-start space-x-2 my-1">[\s\S]*?<\/li>\n?)+)/g, '<ul class="my-2 space-y-1">$1</ul>');

    // Numbered Lists
    text = text.replace(/^\s*(\d+)\.\s+(.*$)/gim, '<li class="flex items-start space-x-2 my-1"><span class="text-emerald-500 font-mono font-bold text-xs select-none">$1.</span><span class="flex-1">$2</span></li>');

    // Restore Code Blocks
    codeBlocks.forEach((block, idx) => {
      text = text.replace(`__CODE_BLOCK_${idx}__`, block);
    });

    // Paragraph line breaks
    text = text.replace(/\n\n+/g, '<div class="h-2"></div>');

    return text;
  }

  // ==========================================
  // RETIREMENT / MONTE CARLO SIMULATION
  // ==========================================
  async function loadSavedGoals() {
    if (!document.getElementById('goalCurrentAge')) return;
    try {
      const res = await fetch('/api/goals/saved');
      const data = await res.json();
      if (data.success && data.params) {
        const p = data.params;
        const setVal = (id, val) => { const el = document.getElementById(id); if (el && val !== undefined) el.value = val; };
        setVal('goalCurrentAge', p.currentAge);
        setVal('goalRetirementAge', p.retirementAge);
        setVal('goalMonthlySavings', p.monthlySavings);
        setVal('goalMonthlyExpenses', p.monthlyExpenses);
        if (p.expectedReturn !== undefined) setVal('goalExpectedReturn', (p.expectedReturn * 100).toFixed(1));
        if (p.volatility !== undefined) setVal('goalVolatility', (p.volatility * 100).toFixed(1));
      }
    } catch (err) {
      console.warn('Error loading saved goals:', err);
    }
  }

  async function runSimulation() {
    if (!document.getElementById('goalCurrentAge')) return;
    const portfolioSelect = document.getElementById('reportPortfolioSelect');
    const portfolioId = portfolioSelect ? portfolioSelect.value : 'all';
    const currentAge = parseInt(document.getElementById('goalCurrentAge')?.value, 10);
    const retirementAge = parseInt(document.getElementById('goalRetirementAge')?.value, 10);
    const monthlySavings = parseFloat(document.getElementById('goalMonthlySavings')?.value) || 0;
    const monthlyExpenses = parseFloat(document.getElementById('goalMonthlyExpenses')?.value) || 0;
    const expectedReturn = (parseFloat(document.getElementById('goalExpectedReturn')?.value) || 7.0) / 100.0;
    const volatility = (parseFloat(document.getElementById('goalVolatility')?.value) || 14.0) / 100.0;

    const payload = {
      portfolioId: portfolioId === 'all' ? null : portfolioId,
      currentAge,
      retirementAge,
      monthlySavings,
      monthlyExpenses,
      expectedReturn,
      volatility
    };

    const runBtn = document.getElementById('runSimulationBtn');
    if (runBtn) {
      runBtn.disabled = true;
      runBtn.textContent = 'Simulazione in corso...';
    }

    try {
      const res = await fetch('/api/goals/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const data = await res.json();
      if (!data.success) {
        if (runBtn) alert(data.error || 'Errore durante la simulazione.');
        return;
      }

      lastSimulationData = data;
      renderSimulationResults(data);
    } catch (err) {
      if (runBtn) alert('Errore di comunicazione: ' + err.message);
    } finally {
      if (runBtn) {
        runBtn.disabled = false;
        runBtn.textContent = 'Esegui Simulazione Monte Carlo';
      }
    }
  }

  function renderSimulationResults(data) {
    const m = data.metrics;

    const successEl = document.getElementById('statSuccessRate');
    if (successEl) {
      successEl.textContent = fmtPct(m.successRate);
      if (m.successRate >= 85) successEl.className = 'text-2xl font-bold font-mono text-emerald-600 dark:text-emerald-400 tabular-nums';
      else if (m.successRate >= 70) successEl.className = 'text-2xl font-bold font-mono text-amber-500 tabular-nums';
      else successEl.className = 'text-2xl font-bold font-mono text-rose-600 tabular-nums';
    }

    const fireNumEl = document.getElementById('statFireNumber');
    if (fireNumEl) fireNumEl.textContent = fmtEur(m.fireNumber);

    const retMedEl = document.getElementById('statRetirementMedian');
    if (retMedEl) retMedEl.textContent = fmtEur(m.wealthAtRetirementMedian);

    const sorrEl = document.getElementById('statSorrDepleted');
    if (sorrEl) {
      sorrEl.textContent = typeof m.sorrDepletedAge === 'number'
        ? `Esaurimento all'età di ${m.sorrDepletedAge} anni`
        : 'Capitale resiliente (Nessun esaurimento)';
    }

    renderMonteCarloChart(data.percentiles, data.sorr);
  }

  function renderMonteCarloChart(percentiles, sorr) {
    const canvas = document.getElementById('monteCarloChart');
    if (!canvas) return;

    if (typeof Chart === 'undefined') {
      console.warn('[AI Reports] Libreria Chart.js non caricata.');
      return;
    }

    const labels = percentiles.map(p => `Età ${p.age}`);
    const p10 = percentiles.map(p => Math.round(p.p10));
    const p50 = percentiles.map(p => Math.round(p.p50));
    const p90 = percentiles.map(p => Math.round(p.p90));
    const sorrVals = (sorr || []).map(s => Math.round(s.wealth));

    if (monteCarloChart) {
      monteCarloChart.destroy();
    }

    const isDark = document.documentElement.classList.contains('dark');

    monteCarloChart = new Chart(canvas, {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: 'P90 (Scenario Ottimistico)',
            data: p90,
            borderColor: 'rgba(16, 185, 129, 0.7)',
            backgroundColor: 'rgba(16, 185, 129, 0.08)',
            fill: '+1',
            tension: 0.2,
            borderDash: [4, 4],
            pointRadius: 0
          },
          {
            label: 'P50 (Mediana)',
            data: p50,
            borderColor: 'rgba(16, 185, 129, 1)',
            backgroundColor: 'transparent',
            fill: false,
            tension: 0.2,
            borderWidth: 2.5,
            pointRadius: 0
          },
          {
            label: 'P10 (Scenario Conservativo)',
            data: p10,
            borderColor: 'rgba(239, 68, 68, 0.7)',
            backgroundColor: 'transparent',
            fill: false,
            tension: 0.2,
            borderDash: [4, 4],
            pointRadius: 0
          },
          {
            label: 'SORR (Sequenza Rendimenti Avversa)',
            data: sorrVals,
            borderColor: 'rgba(245, 158, 11, 0.9)',
            backgroundColor: 'transparent',
            borderWidth: 1.8,
            pointRadius: 0,
            fill: false,
            tension: 0.1
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            display: true,
            labels: {
              boxWidth: 12,
              font: { family: 'JetBrains Mono', size: 10 },
              color: isDark ? '#d1d5db' : '#374151'
            }
          },
          tooltip: {
            callbacks: {
              label: (ctx) => ` ${ctx.dataset.label}: ${fmtEur(ctx.raw)}`
            }
          }
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { maxTicksLimit: 12, font: { family: 'JetBrains Mono', size: 9 }, color: isDark ? '#9ca3af' : '#6b7280' }
          },
          y: {
            grid: { color: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)' },
            ticks: {
              font: { family: 'JetBrains Mono', size: 10 },
              color: isDark ? '#9ca3af' : '#6b7280',
              callback: (v) => '€ ' + (v >= 1000 ? (v / 1000).toFixed(0) + 'k' : v)
            }
          }
        }
      }
    });
  }

  // ==========================================
  // STRUCTURED AI ADVISOR ASSESSMENT
  // ==========================================
  async function runAiAnalysis() {
    const portfolioSelect = document.getElementById('reportPortfolioSelect');
    const portfolioId = portfolioSelect ? portfolioSelect.value : 'all';

    const providerSelect = document.getElementById('aiProviderSelect');
    const provider = providerSelect ? providerSelect.value : 'auto';

    const aiBtn = document.getElementById('runAiBtn');
    if (aiBtn) {
      aiBtn.disabled = true;
      aiBtn.textContent = 'Analisi in elaborazione...';
    }

    const container = document.getElementById('aiResultsContainer');
    if (container) container.classList.remove('hidden');
    document.getElementById('aiLoadingSpinner')?.classList.remove('hidden');
    document.getElementById('aiAnalysisContent')?.classList.add('hidden');

    openAiConsole({
      title: `🖥️ Scorecard Portafoglio • ${provider.toUpperCase()}`,
      status: 'running',
      badgeText: 'IN ESECUZIONE'
    });
    logAiConsole(`Avvio scorecard quantitativa (Portafoglio: ${portfolioId}, Provider: ${provider})`, 'step');
    logAiConsole('Elaborazione composizione, pesi %, rischio e raccomandazioni...', 'info');

    try {
      const res = await fetch('/api/ai/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ portfolioId, provider })
      });

      const data = await res.json();
      if (!data.success || !data.analysis) {
        logAiConsole(data.error || 'Impossibile completare l\'analisi AI.', 'error');
        updateConsoleStatusBadge('error');
        alert(data.error || 'Impossibile completare l\'analisi AI.');
        return;
      }

      lastAiAnalysisData = data.analysis;
      renderAiResults(data.analysis);
      const a = data.analysis;
      const summaryLines = [
        `Provider: ${a.provider || provider} (${a.model || '-'})`,
        `Qualità Asset Allocation: ${a.assetAllocationQuality || 'Buona'}`,
        `Risk Score: ${a.riskScore}/100 | Diversification Score: ${a.diversificationScore}/100`,
        '',
        'PUNTI DI FORZA:',
        ...(a.strengths || []).map(x => `• ${x}`),
        '',
        'AREE DI ATTENZIONE:',
        ...(a.weaknesses || []).map(x => `• ${x}`),
        '',
        'RACCOMANDAZIONI TATTICHE:',
        ...(a.tacticalRecommendations || []).map(x => `• ${x}`),
        '',
        'RACCOMANDAZIONI STRATEGICHE:',
        ...(a.strategicRecommendations || []).map(x => `• ${x}`),
        a.marketContextSummary ? `\nCONTESTO MERCATO:\n${a.marketContextSummary}` : ''
      ].join('\n');
      logAiConsole(`Scorecard completata con ${a.provider || provider}`, 'success');
      setAiConsoleOutput(summaryLines, { status: 'done', badgeText: 'COMPLETATA' });
      if (typeof loadOpenRouterMonitor === 'function') {
        loadOpenRouterMonitor({ refresh: false });
      }
      loadSavedReportsCount();
      if (typeof refreshActiveReportsList === 'function') {
        refreshActiveReportsList();
      }
    } catch (err) {
      logAiConsole(`Errore di comunicazione: ${err.message}`, 'error');
      updateConsoleStatusBadge('error');
      alert('Errore di comunicazione: ' + err.message);
    } finally {
      if (aiBtn) {
        aiBtn.disabled = false;
        aiBtn.textContent = 'Genera Analisi con AI Advisor';
      }
      document.getElementById('aiLoadingSpinner')?.classList.add('hidden');
    }
  }

  function renderAiResults(a) {
    document.getElementById('aiAnalysisContent')?.classList.remove('hidden');

    const badge = document.getElementById('aiProviderBadge');
    if (badge) badge.textContent = `${a.provider} (${a.model || ''})`;

    const riskEl = document.getElementById('aiRiskScore');
    if (riskEl) riskEl.textContent = `${a.riskScore}/100`;

    const divEl = document.getElementById('aiDiversificationScore');
    if (divEl) divEl.textContent = `${a.diversificationScore}/100`;

    const qualEl = document.getElementById('aiQualityBadge');
    if (qualEl) qualEl.textContent = a.assetAllocationQuality || 'Buona';

    const renderList = (items, elementId, bulletClass = 'text-emerald-500') => {
      const ul = document.getElementById(elementId);
      if (!ul) return;
      ul.innerHTML = (items || []).map(item => `
        <li class="flex items-start space-x-2">
          <span class="${bulletClass} font-bold select-none">&bull;</span>
          <span class="text-xs text-gray-700 dark:text-gray-300 leading-relaxed">${item}</span>
        </li>
      `).join('');
    };

    renderList(a.strengths, 'aiStrengthsList', 'text-emerald-500');
    renderList(a.weaknesses, 'aiWeaknessesList', 'text-amber-500');
    renderList(a.tacticalRecommendations, 'aiTacticalList', 'text-blue-500');
    renderList(a.strategicRecommendations, 'aiStrategicList', 'text-purple-500');

    if (a.marketContextSummary) {
      const mc = document.getElementById('aiMarketContext');
      if (mc) mc.textContent = a.marketContextSummary;
    }
  }

  // ==========================================
  // GEMINI PRO INTERACTIVE CHAT & PROMPT ENGINE
  // ==========================================
  function updateAiChatPortfolioLabel() {
    const sel = document.getElementById('reportPortfolioSelect');
    const label = document.getElementById('chatActivePortfolioLabel');
    if (sel && label) {
      const selectedText = sel.options[sel.selectedIndex]?.text || 'Globale Aggregato';
      label.textContent = `Portafoglio: ${selectedText}`;
    }
  }

  async function checkGeminiStatus() {
    try {
      const res = await fetch('/api/ai/status');
      const data = await res.json();
      const dot = document.getElementById('geminiStatusDot');
      const label = document.getElementById('geminiStatusLabel');

      const activeProviders = [];
      if (data.hasGeminiKey) activeProviders.push('Gemini');
      if (data.hasOpenRouterKey) activeProviders.push('OpenRouter');
      if (data.hasNvidiaKey) activeProviders.push('NVIDIA');
      if (data.hasOpenAiKey) activeProviders.push('OpenAI');

      if (data.success && activeProviders.length > 0) {
        if (dot) dot.className = 'w-2 h-2 rounded-full bg-emerald-500';
        if (label) label.textContent = `AI: ${activeProviders.join('+')} Attiva`;
      } else {
        if (dot) dot.className = 'w-2 h-2 rounded-full bg-amber-500 animate-pulse';
        if (label) label.textContent = '⚙️ Configura Chiavi AI';
      }

      // Update and filter model dropdowns based on active keys in settings
      updateChatModelDropdown(data);
      updateAiProviderSelect(data);
    } catch (err) {
      console.warn('Errore verifica status AI:', err);
    }
  }

  function updateChatModelDropdown(data) {
    const sel = document.getElementById('chatModelSelect');
    if (!sel) return;

    const keyMap = {
      gemini: !!data.hasGeminiKey,
      openrouter: !!data.hasOpenRouterKey,
      nvidia: !!data.hasNvidiaKey,
      openai: !!data.hasOpenAiKey
    };

    const hasAnyKey = Object.values(keyMap).some(Boolean);
    const optgroups = sel.querySelectorAll('optgroup');

    let firstActiveOptionValue = null;
    const currentSelectedValue = sel.value;
    const savedModel = localStorage.getItem('foliotrack_ai_chat_model');

    optgroups.forEach(og => {
      const prov = og.getAttribute('data-provider');
      const isActive = keyMap[prov];
      const baseLabel = og.getAttribute('data-base-label') || og.label.replace(/\s*\([^)]*\)/g, '').trim();
      if (!og.hasAttribute('data-base-label')) {
        og.setAttribute('data-base-label', baseLabel);
      }

      if (isActive) {
        og.label = `${baseLabel} (✓ Chiave Attiva)`;
        og.querySelectorAll('option').forEach(opt => {
          opt.disabled = false;
          const origText = opt.getAttribute('data-base-text') || opt.textContent.replace(/\s*\[.*?\]/g, '').trim();
          if (!opt.hasAttribute('data-base-text')) opt.setAttribute('data-base-text', origText);
          opt.textContent = origText;
          if (!firstActiveOptionValue) firstActiveOptionValue = opt.value;
        });
      } else {
        og.label = `${baseLabel} (Nessuna chiave - vedi Impostazioni)`;
        og.querySelectorAll('option').forEach(opt => {
          const origText = opt.getAttribute('data-base-text') || opt.textContent.replace(/\s*\[.*?\]/g, '').trim();
          if (!opt.hasAttribute('data-base-text')) opt.setAttribute('data-base-text', origText);
          if (hasAnyKey) {
            opt.textContent = `${origText} [Manca Chiave]`;
            opt.disabled = true;
          } else {
            opt.textContent = origText;
            opt.disabled = false;
          }
        });
      }
    });

    // Check if current selection or savedModel is valid and active
    let targetValue = null;
    if (savedModel) {
      const savedOpt = sel.querySelector(`option[value="${savedModel}"]`);
      if (savedOpt && !savedOpt.disabled) {
        targetValue = savedModel;
      }
    }

    if (!targetValue) {
      const currentOpt = sel.querySelector(`option[value="${currentSelectedValue}"]`);
      if (currentOpt && !currentOpt.disabled) {
        targetValue = currentSelectedValue;
      }
    }

    if (!targetValue && firstActiveOptionValue) {
      targetValue = firstActiveOptionValue;
    }

    if (targetValue) {
      sel.value = targetValue;
    }
    updateSendButtonLabel();
  }

  function updateSendButtonLabel() {
    const sel = document.getElementById('chatModelSelect');
    const labelEl = document.getElementById('btnSendPromptLabel');
    if (!sel || !labelEl) return;
    const opt = sel.selectedOptions?.[0];
    const prov = opt?.getAttribute('data-provider') || opt?.parentElement?.getAttribute('data-provider') || '';
    if (prov === 'openrouter') {
      labelEl.textContent = 'Invia a OpenRouter';
    } else if (prov === 'nvidia') {
      labelEl.textContent = 'Invia a NVIDIA';
    } else if (prov === 'openai') {
      labelEl.textContent = 'Invia a OpenAI';
    } else if (prov === 'gemini') {
      labelEl.textContent = 'Chiedi a Gemini';
    } else {
      labelEl.textContent = 'Invia Prompt';
    }
  }

  // ==========================================
  // CUSTOM & QUICK PROMPT CHIPS MANAGEMENT
  // ==========================================
  const SAVED_PROMPTS_KEY = 'foliotrack_saved_prompts';

  function getSavedPrompts() {
    try {
      const raw = localStorage.getItem(SAVED_PROMPTS_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch (_) {
      return [];
    }
  }

  function setSavedPrompts(list) {
    try {
      localStorage.setItem(SAVED_PROMPTS_KEY, JSON.stringify(list));
    } catch (_) {}
  }

  function showPromptFeedback(message, isError = false) {
    const el = document.getElementById('promptActionFeedback');
    if (!el) return;
    el.textContent = message;
    el.className = isError
      ? 'text-[11px] font-mono text-rose-500 font-medium'
      : 'text-[11px] font-mono text-emerald-600 dark:text-emerald-400 font-medium';
    el.classList.remove('hidden');
    clearTimeout(el._timer);
    el._timer = setTimeout(() => {
      el.classList.add('hidden');
    }, 3500);
  }

  function loadPromptIntoInput(promptText) {
    const promptInput = document.getElementById('aiPromptInput');
    if (!promptInput || !promptText) return;

    promptInput.value = promptText;
    promptInput.style.height = 'auto';
    promptInput.style.height = Math.min(promptInput.scrollHeight, 180) + 'px';
    promptInput.focus();
    promptInput.setSelectionRange(promptInput.value.length, promptInput.value.length);
    promptInput.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    showPromptFeedback('✏️ Prompt pronto nell\'editor: puoi modificarlo o salvarlo prima di inviarlo.');
  }

  function renderSavedPrompts() {
    const container = document.getElementById('customPromptChipsContainer');
    if (!container) return;
    const inner = document.getElementById('customPromptChipsInner') || container;

    const saved = getSavedPrompts();
    if (!saved || saved.length === 0) {
      container.classList.add('hidden');
      inner.innerHTML = '';
      return;
    }

    container.classList.remove('hidden');
    inner.innerHTML = `
      <div class="flex items-center space-x-1 text-[10px] font-mono text-gray-400 py-0.5 w-full">
        <span>⭐ Prompt salvati:</span>
      </div>
    `;

    saved.forEach(item => {
      const chipWrapper = document.createElement('div');
      chipWrapper.className = 'inline-flex items-center rounded-lg text-xs font-mono bg-emerald-50/80 dark:bg-emerald-950/40 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 shadow-sm transition hover:border-emerald-500/70 mr-1.5 mb-1';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'px-2.5 py-1 text-left flex items-center space-x-1 hover:text-emerald-900 dark:hover:text-emerald-100 transition';
      btn.innerHTML = `<span class="text-xs">💡</span> <span class="font-medium">${escapeHtml(item.label || item.prompt.slice(0, 20))}</span>`;
      btn.title = item.prompt;
      btn.addEventListener('click', () => loadPromptIntoInput(item.prompt));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'px-1.5 py-1 text-gray-400 hover:text-rose-500 dark:hover:text-rose-400 transition text-xs font-bold leading-none';
      delBtn.title = 'Rimuovi dai salvati';
      delBtn.innerHTML = '&times;';
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const updated = getSavedPrompts().filter(p => p.id !== item.id);
        setSavedPrompts(updated);
        renderSavedPrompts();
        showPromptFeedback('Prompt rimosso dai suggerimenti.');
      });

      chipWrapper.appendChild(btn);
      chipWrapper.appendChild(delBtn);
      inner.appendChild(chipWrapper);
    });
  }

  function initPromptChipsLogic() {
    const promptInput = document.getElementById('aiPromptInput');

    // Quick chips click: load into input, DO NOT auto-execute immediately
    document.querySelectorAll('.quick-chip').forEach(btn => {
      btn.addEventListener('click', async () => {
        const promptType = btn.getAttribute('data-prompt-type');
        if (promptType === 'weekly-report') {
          const portfolioSelect = document.getElementById('reportPortfolioSelect');
          const portfolioId = portfolioSelect ? portfolioSelect.value : 'all';
          showPromptFeedback('Compilazione report settimanale con i dati del portafoglio in corso...');
          try {
            const res = await fetch(`/api/ai/prompts/weekly-report?portfolioId=${encodeURIComponent(portfolioId)}`);
            const data = await res.json();
            if (data.success && data.prompt) {
              loadPromptIntoInput(data.prompt);
              showPromptFeedback('✓ Report settimanale compilato con i dati del portafoglio! Puoi modificarlo o inviarlo.');
              return;
            }
          } catch (err) {
            console.warn('Errore caricamento prompt report settimanale:', err);
          }
        }

        const promptText = btn.getAttribute('data-prompt');
        if (promptText) {
          loadPromptIntoInput(promptText);
        }
      });
    });

    // Save custom prompt button
    document.getElementById('btnSaveCustomPrompt')?.addEventListener('click', () => {
      const text = promptInput?.value?.trim();
      if (!text) {
        showPromptFeedback('Scrivi o seleziona prima un prompt da salvare.', true);
        promptInput?.focus();
        return;
      }

      const defaultLabel = text.length > 25 ? text.slice(0, 22) + '...' : text;
      const userLabel = window.prompt('Inserisci un nome breve per salvare questo prompt tra i suggerimenti:', defaultLabel);
      if (userLabel === null) return;

      const label = userLabel.trim() || defaultLabel;
      const saved = getSavedPrompts();
      saved.push({
        id: Date.now(),
        label,
        prompt: text
      });
      setSavedPrompts(saved);
      renderSavedPrompts();
      showPromptFeedback('✓ Prompt salvato nei tuoi suggerimenti!');
    });

    renderSavedPrompts();
  }

  function updateAiProviderSelect(data) {
    const sel = document.getElementById('aiProviderSelect');
    if (!sel) return;

    const keyMap = {
      gemini: !!data.hasGeminiKey,
      openrouter: !!data.hasOpenRouterKey,
      nvidia: !!data.hasNvidiaKey,
      openai: !!data.hasOpenAiKey
    };

    sel.querySelectorAll('option').forEach(opt => {
      const val = opt.value;
      if (val === 'auto' || val === 'heuristic') return;
      const baseText = opt.getAttribute('data-base-text') || opt.textContent.replace(/\s*\([^)]*\)/g, '').trim();
      if (!opt.hasAttribute('data-base-text')) opt.setAttribute('data-base-text', baseText);

      if (keyMap[val]) {
        opt.textContent = `${baseText} (✓ Attivo)`;
        opt.disabled = false;
      } else {
        opt.textContent = `${baseText} (Nessuna chiave)`;
      }
    });
  }

  function appendUserMessage(text) {
    if (resolveAiAdvisorSectionMode() === 'asset') return;
    const thread = document.getElementById('aiChatThread');
    if (!thread) return;

    // Remove welcome banner if present
    document.getElementById('chatWelcomeBanner')?.classList.add('hidden');

    const msgDiv = document.createElement('div');
    msgDiv.className = 'flex justify-end';
    msgDiv.innerHTML = `
      <div class="max-w-[85%] rounded-2xl rounded-tr-sm bg-emerald-600 text-white px-4 py-2.5 text-xs shadow-sm leading-relaxed whitespace-pre-wrap">
        ${escapeHtml(text)}
      </div>
    `;
    thread.appendChild(msgDiv);
    thread.scrollTop = thread.scrollHeight;
  }

  function appendModelMessage(text, meta = {}) {
    if (resolveAiAdvisorSectionMode() === 'asset') return;
    const thread = document.getElementById('aiChatThread');
    if (!thread) return;

    const msgDiv = document.createElement('div');
    msgDiv.className = 'flex flex-col space-y-1.5 max-w-full';

    const timestamp = new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
    const modelLabel = meta.model || 'Gemini Pro';
    const verdictBadgeHtml = meta.verdict ? getVerdictBadge(meta.verdict) : '';

    msgDiv.innerHTML = `
      <div class="flex items-center justify-between text-[10px] font-mono text-gray-400 px-1 gap-2 flex-wrap">
        <span class="flex items-center space-x-1.5 text-emerald-600 dark:text-emerald-400 font-bold flex-wrap gap-y-1">
          <span>✦</span>
          <span>${escapeHtml(modelLabel)} • ${timestamp}</span>
          ${verdictBadgeHtml}
        </span>
        <button class="copy-btn hover:text-emerald-500 flex items-center space-x-1 transition cursor-pointer" title="Copia risposta">
          <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"/></svg>
          <span class="copy-label">Copia</span>
        </button>
      </div>
      <div class="signature-card p-4 bg-white dark:bg-[#18181b] border border-gray-200/80 dark:border-white/10 text-xs text-gray-800 dark:text-gray-200 leading-relaxed shadow-sm space-y-2 ai-markdown-body">
        ${renderMarkdown(text)}
      </div>
    `;

    // Copy action
    const copyBtn = msgDiv.querySelector('.copy-btn');
    const copyLabel = msgDiv.querySelector('.copy-label');
    if (copyBtn) {
      copyBtn.addEventListener('click', () => {
        navigator.clipboard.writeText(text).then(() => {
          if (copyLabel) copyLabel.textContent = 'Copiato!';
          setTimeout(() => { if (copyLabel) copyLabel.textContent = 'Copia'; }, 2000);
        }).catch(() => {
          if (copyLabel) copyLabel.textContent = 'Errore copia';
        });
      });
    }

    thread.appendChild(msgDiv);
    thread.scrollTop = thread.scrollHeight;
  }

  function showThinkingIndicator(modelLabel = 'AI Advisor') {
    if (resolveAiAdvisorSectionMode() === 'asset') return;
    const thread = document.getElementById('aiChatThread');
    if (!thread) return;

    const scopeMsg = resolveAiAdvisorSectionMode() === 'asset'
      ? 'sta analizzando il titolo...'
      : 'sta analizzando il portafoglio...';

    const ind = document.createElement('div');
    ind.id = 'aiThinkingIndicator';
    ind.className = 'flex items-center space-x-2 text-xs font-mono text-emerald-600 dark:text-emerald-400 py-2 px-1';
    ind.innerHTML = `
      <span class="animate-spin w-3.5 h-3.5 border-2 border-emerald-500 border-t-transparent rounded-full"></span>
      <span class="animate-pulse">${escapeHtml(modelLabel)} ${scopeMsg}</span>
    `;
    thread.appendChild(ind);
    thread.scrollTop = thread.scrollHeight;
  }

  function removeThinkingIndicator() {
    document.getElementById('aiThinkingIndicator')?.remove();
  }

  function resolveSelectedChatModelAndProvider() {
    if (resolveAiAdvisorSectionMode() === 'asset') {
      const stockLlm = getSelectedStockLlm(false);
      return {
        model: stockLlm.model || 'gemini-flash-latest',
        provider: stockLlm.provider || 'gemini',
        modelDisplayName: stockLlm.model || 'gemini-flash-latest'
      };
    }

    const modelSelect = document.getElementById('chatModelSelect');
    const model = modelSelect ? modelSelect.value : 'gemini-flash-latest';
    const selectedOpt = modelSelect?.selectedOptions?.[0];

    let provider = selectedOpt?.getAttribute('data-provider') || 'auto';
    if (!provider || provider === 'auto') {
      if (selectedOpt?.parentElement?.tagName === 'OPTGROUP') {
        provider = selectedOpt.parentElement.getAttribute('data-provider') || 'auto';
      }
    }
    if (!provider || provider === 'auto') {
      if (model.includes(':free') || model.startsWith('openrouter/') || model.startsWith('deepseek/') || model.startsWith('anthropic/') || model.startsWith('meta-llama/') || model.startsWith('qwen/') || model.startsWith('mistralai/')) {
        provider = 'openrouter';
      } else if (model.startsWith('nvidia/') || model.includes('nemotron') || model.includes('ultramon')) {
        provider = 'nvidia';
      } else if (model.startsWith('gpt-')) {
        provider = 'openai';
      } else if (model.startsWith('gemini-')) {
        provider = 'gemini';
      } else if (model.includes('/')) {
        provider = 'openrouter';
      }
    }

    const modelDisplayName = selectedOpt?.textContent?.replace(/\s*\([^)]*\)/g, '')?.replace(/\[.*?\]/g, '')?.trim() || model;
    return { model, provider, modelDisplayName };
  }

  async function sendAiChatPrompt(customPrompt = null) {
    if (resolveAiAdvisorSectionMode() === 'asset') return;
    if (isAiGenerating) return;

    const input = document.getElementById('aiPromptInput');
    const promptText = (customPrompt || input?.value || '').trim();
    if (!promptText) return;

    const portfolioSelect = document.getElementById('reportPortfolioSelect');
    const portfolioId = portfolioSelect ? portfolioSelect.value : 'all';

    // Clear input
    if (input) {
      input.value = '';
      input.style.height = 'auto';
    }

    const { model, provider, modelDisplayName } = resolveSelectedChatModelAndProvider();

    // UI Updates
    appendUserMessage(promptText);
    showThinkingIndicator(modelDisplayName);
    openAiConsole({
      title: `🖥️ Analisi AI Portafoglio • ${modelDisplayName}`,
      status: 'running',
      badgeText: 'IN ESECUZIONE'
    });
    logAiConsole(`Avvio prompt su portafoglio "${portfolioId}" (${provider} / ${model})`, 'step');
    logAiConsole('Invio contesto aggiornato e attesa risposta dal modello...', 'info');

    const sendBtn = document.getElementById('btnSendPrompt');
    if (sendBtn) sendBtn.disabled = true;
    isAiGenerating = true;

    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          portfolioId,
          prompt: promptText,
          history: chatHistory,
          model,
          provider
        })
      });

      const data = await res.json();
      removeThinkingIndicator();

      if (!data.success || !data.response) {
        logAiConsole(data.error || 'Errore di connessione o chiave API non valida.', 'error');
        updateConsoleStatusBadge('error');
        appendModelMessage(`⚠️ **Impossibile completare l'analisi con ${escapeHtml(modelDisplayName)}:**\n\n${data.error || 'Errore di connessione o chiave API non valida.'}\n\n*Puoi verificare o aggiornare le tue chiavi API (Google Gemini, OpenRouter, NVIDIA Nemotron, OpenAI) nella pagina [Impostazioni > Chiavi API](/settings#ai).*`, { model: 'Errore' });
        return;
      }

      logAiConsole(`Risposta ricevuta da ${data.model || model}`, 'success');
      setAiConsoleOutput(data.response, {
        status: 'done',
        badgeText: data.verdict || 'COMPLETATA',
        title: `🖥️ Output Analisi AI • ${data.model || modelDisplayName}`
      });

      // Append model response
      appendModelMessage(data.response, {
        model: data.model || model,
        verdict: data.verdict || null,
        verdictSummary: data.verdictSummary || null
      });

      // Save turns in session history
      chatHistory.push({ role: 'user', content: promptText });
      chatHistory.push({ role: 'model', content: data.response });

      // Auto-refresh reports archive and counter
      if (typeof loadOpenRouterMonitor === 'function') {
        loadOpenRouterMonitor({ refresh: false });
      }
      loadSavedReportsCount();
      if (typeof refreshActiveReportsList === 'function') {
        refreshActiveReportsList();
      }
      if ((data.verdict || data.ticker) && typeof loadStockAnalysesHistory === 'function') {
        loadStockAnalysesHistory();
      }

    } catch (err) {
      clearAiConsoleThinking();
      logAiConsole(`Errore di rete: ${err.message}`, 'error');
      updateConsoleStatusBadge('error');
      appendModelMessage(`⚠️ **Errore di rete:** ${err.message}`, { model: 'Errore' });
    } finally {
      if (sendBtn) sendBtn.disabled = false;
      isAiGenerating = false;
    }
  }

  function resetChatHistory() {
    chatHistory.length = 0;
    if (resolveAiAdvisorSectionMode() === 'asset') return;
    const thread = document.getElementById('aiChatThread');
    if (thread) {
      thread.innerHTML = `
        <div id="chatWelcomeBanner" class="p-4 rounded-xl bg-white dark:bg-[#18181b] border border-gray-200/60 dark:border-white/5 space-y-2 text-xs">
          <div class="flex items-center space-x-2 text-emerald-600 dark:text-emerald-400 font-bold">
            <span>✦</span>
            <span>Conversazione azzerata. Assistente Gemini Pro pronto</span>
          </div>
          <p class="text-gray-600 dark:text-gray-300 leading-relaxed">
            Scrivi una nuova richiesta o seleziona un suggerimento in alto per analizzare i tuoi investimenti con dati di portafoglio aggiornati in tempo reale.
          </p>
        </div>
      `;
    }
  }

  // ==========================================
  // AI REPORTS ARCHIVE & CHRONOLOGICAL HISTORY
  // ==========================================
  let cachedReportsList = [];
  let currentViewedReport = null;

  function formatReportDate(dateStr) {
    if (!dateStr) return '-';
    try {
      const d = new Date(dateStr.replace(' ', 'T'));
      if (isNaN(d.getTime())) return dateStr;
      return d.toLocaleDateString('it-IT', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch (_) {
      return dateStr;
    }
  }

  // ==========================================
  // WATCHLIST STOCK AI ANALYSIS (GROWTH / VALUE / CICLICO / DIFENSIVO)
  // ==========================================
  const WATCHLIST_STYLE_META = {
    DIFENSIVO: { label: 'Difensivo', icon: '🛡️', cls: 'bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300 border-teal-500/30' },
    GROWTH: { label: 'Growth', icon: '🚀', cls: 'bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300 border-violet-500/30' },
    VALUE: { label: 'Value', icon: '💎', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-500/30' },
    FINANCIAL_SERVICES: { label: 'Financial Services', icon: '🏦', cls: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-300 border-cyan-500/30' },
    GARP_QUALITY: { label: 'GARP / Quality', icon: '🌟', cls: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 border-indigo-500/30' },
    CICLICO: { label: 'Ciclico', icon: '🔄', cls: 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300 border-sky-500/30' }
  };

  let cachedWatchlistStocks = [];
  const selectedWatchlistFlags = new Set();

  function getSelectedWatchlistTickers() {
    const valid = new Set(cachedWatchlistStocks.map(s => String(s.ticker || '').toUpperCase()));
    return Array.from(selectedWatchlistFlags).filter(t => valid.size === 0 || valid.has(t));
  }

  function updateSelectedWatchlistCountUi() {
    const selected = getSelectedWatchlistTickers();
    const count = selected.length;
    const badge = document.getElementById('watchlistSelectedCountBadge');
    if (badge) {
      badge.textContent = count === 1 ? '1 selezionato' : `${count} selezionati`;
    }
    const focused = (document.getElementById('watchlistStockSelect')?.value || '').trim().toUpperCase();
    const focusedBadge = document.getElementById('watchlistFocusedTickerBadge');
    if (focusedBadge) {
      focusedBadge.textContent = selected.length > 0
        ? (selected.length <= 2 ? `Flag: ${selected.join(', ')}` : `Flag: ${selected[0]} +${selected.length - 1}`)
        : `Attivo: ${focused || '-'}`;
    }
    const batchBtn = document.getElementById('btnScheduleBatchSelected');
    if (batchBtn) {
      batchBtn.innerHTML = count > 0
        ? `<span>🗓️ Schedula Batch (${count})</span>`
        : '<span>🗓️ Schedula Batch</span>';
    }
  }

  function renderWatchlistStocksChecklist(items = []) {
    const container = document.getElementById('watchlistStocksChecklistContainer');
    if (!container) return;

    if (!Array.isArray(items) || items.length === 0) {
      container.innerHTML = '<div class="p-2 text-[11px] font-mono text-gray-400">Nessun titolo azionario disponibile.</div>';
      updateSelectedWatchlistCountUi();
      return;
    }

    const inWatch = items.filter(i => i.inWatchlist);
    const others = items.filter(i => !i.inWatchlist);
    const ordered = [...inWatch, ...others];

    container.innerHTML = ordered.map(s => {
      const t = String(s.ticker || '').toUpperCase();
      const checked = selectedWatchlistFlags.has(t);
      const meta = WATCHLIST_STYLE_META[s.equityCategory] || { icon: '•', label: 'Az.', cls: 'bg-gray-100 text-gray-700 border-gray-200 dark:bg-white/10 dark:text-gray-300 dark:border-white/10' };
      const prc = Number(s.currentPrice) > 0 ? `${Number(s.currentPrice).toFixed(2)} ${escapeHtml(s.currency || '')}` : '-';
      const originTag = s.inWatchlist
        ? '<span class="px-1 py-0.5 rounded bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 text-[9px]">📌 WL</span>'
        : '<span class="px-1 py-0.5 rounded bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300 text-[9px]">💼 PTF</span>';

      return `
        <label class="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg cursor-pointer hover:bg-violet-50/50 dark:hover:bg-white/[0.04] transition ${checked ? 'bg-violet-50/70 dark:bg-violet-950/20' : ''}">
          <div class="flex items-center space-x-2 min-w-0">
            <input type="checkbox" class="watchlist-stock-flag-checkbox rounded border-gray-300 text-violet-600 focus:ring-violet-500 cursor-pointer shrink-0" value="${escapeHtml(t)}" ${checked ? 'checked' : ''} />
            <span class="font-mono font-bold text-[11px] text-gray-900 dark:text-white shrink-0">${escapeHtml(t)}</span>
            <span class="text-[11px] text-gray-500 dark:text-gray-400 truncate">${escapeHtml(s.name || t)}</span>
          </div>
          <div class="flex items-center space-x-1.5 shrink-0 font-mono text-[10px]">
            ${originTag}
            <span class="hidden sm:inline-block px-1.5 py-0.5 rounded border text-[9px] font-bold ${meta.cls}">${meta.icon} ${escapeHtml(meta.label)}</span>
            <span class="text-gray-600 dark:text-gray-300">${prc}</span>
          </div>
        </label>
      `;
    }).join('');

    container.querySelectorAll('.watchlist-stock-flag-checkbox').forEach(cb => {
      cb.addEventListener('change', (e) => {
        const t = String(e.target.value || '').toUpperCase();
        if (!t) return;
        if (e.target.checked) {
          selectedWatchlistFlags.add(t);
          const sel = document.getElementById('watchlistStockSelect');
          if (sel) {
            sel.value = t;
            updateWatchlistStyleBadgeForTicker(t);
            prepareWatchlistStockPrompt(t);
          }
        } else {
          selectedWatchlistFlags.delete(t);
        }
        e.target.closest('label')?.classList.toggle('bg-violet-50/70', e.target.checked);
        e.target.closest('label')?.classList.toggle('dark:bg-violet-950/20', e.target.checked);
        updateSelectedWatchlistCountUi();
      });
    });

    updateSelectedWatchlistCountUi();
  }

  function updateWatchlistStyleBadgeForTicker(ticker) {
    const badge = document.getElementById('watchlistStockStyleBadge');
    if (!badge) return;
    const item = cachedWatchlistStocks.find(s => s.ticker === String(ticker || '').toUpperCase());
    if (!item || !item.equityCategory || !WATCHLIST_STYLE_META[item.equityCategory]) {
      badge.classList.add('hidden');
      return;
    }
    const meta = WATCHLIST_STYLE_META[item.equityCategory];
    const src = item.equityCategorySource === 'MANUAL' ? 'Man.' : 'Auto';
    badge.textContent = `${meta.icon} ${meta.label} (${src})`;
    badge.className = `px-2 py-0.5 rounded text-[10px] font-mono font-bold border ${meta.cls}`;
    badge.classList.remove('hidden');
  }

  async function loadWatchlistStocksForAi() {
    const sel = document.getElementById('watchlistStockSelect');
    if (!sel) return;

    try {
      const res = await fetch('/api/ai/watchlist-stocks');
      const data = await res.json();
      if (!data.success || !Array.isArray(data.items) || data.items.length === 0) {
        sel.innerHTML = '<option value="">Nessun titolo azionario in Watchlist</option>';
        cachedWatchlistStocks = [];
        renderWatchlistStocksChecklist([]);
        updateWatchlistStyleBadgeForTicker('');
        return;
      }

      cachedWatchlistStocks = data.items;
      const inWatch = data.items.filter(i => i.inWatchlist);
      const others = data.items.filter(i => !i.inWatchlist);

      const renderOpt = (s) => {
        const meta = WATCHLIST_STYLE_META[s.equityCategory] || { icon: '•', label: 'Azionario' };
        const prc = Number(s.currentPrice) > 0 ? ` — ${Number(s.currentPrice).toFixed(2)} ${s.currency}` : '';
        return `<option value="${escapeHtml(s.ticker)}">${escapeHtml(s.ticker)} • ${escapeHtml(s.name || s.ticker)} [${meta.icon} ${meta.label}]${prc}</option>`;
      };

      let html = '';
      if (inWatch.length > 0) {
        html += `<optgroup label="📌 Titoli in Watchlist (${inWatch.length})">${inWatch.map(renderOpt).join('')}</optgroup>`;
      }
      if (others.length > 0) {
        html += `<optgroup label="💼 Azioni in Portafoglio / Storico (${others.length})">${others.map(renderOpt).join('')}</optgroup>`;
      }

      const prevVal = sel.value;
      sel.innerHTML = html;
      if (prevVal && sel.querySelector(`option[value="${prevVal}"]`)) {
        sel.value = prevVal;
      }
      renderWatchlistStocksChecklist(data.items);
      updateWatchlistStyleBadgeForTicker(sel.value);
      if (sel.value) {
        prepareWatchlistStockPrompt(sel.value);
      }
    } catch (err) {
      console.warn('[AI Watchlist] Errore caricamento titoli:', err);
      sel.innerHTML = '<option value="">Errore caricamento watchlist</option>';
      renderWatchlistStocksChecklist([]);
    }
  }

  const DEDICATED_STOCK_MODEL = 'gemini-flash-latest';
  const preparedWatchlistPrompts = new Map();
  let configuredStockLlms = [{ provider: 'gemini', model: DEDICATED_STOCK_MODEL, label: 'Google Gemini Flash Latest' }];

  function isBatchSupportedClientLlm(llm) {
    if (!llm) return false;
    if (llm.batchSupported === true) return true;
    const prov = String(llm.provider || '').trim().toLowerCase();
    const model = String(llm.model || '').trim().toLowerCase();
    if (prov !== 'openrouter' || !model || model.endsWith(':free')) return false;
    return model.endsWith(':batch') || /^(google\/gemini-|anthropic\/claude-|openai\/(gpt-[45]|o[134]))/i.test(model);
  }

  function getBatchUnsupportedWarningText(llm) {
    const modelName = llm?.model || 'selezionato';
    return `Il modello "${modelName}" non supporta la modalità Batch (-50% sconto). Seleziona un LLM specifico OpenRouter Batch/Flex (es. google/gemini-3-flash-preview:batch, google/gemini-4-hydrogen:batch o anthropic/claude-sonnet-5.5:batch) per eseguire analisi Batch.`;
  }

  function isSyncFlexSupportedClientLlm(llm) {
    if (!llm) return false;
    if (llm.syncFlexSupported === true) return true;
    if (llm.syncFlexSupported === false) return false;
    const prov = String(llm.provider || '').trim().toLowerCase();
    const model = String(llm.model || '').trim().toLowerCase();
    if (prov !== 'openrouter') return false;
    if (/^anthropic\//i.test(model)) return false;
    return isBatchSupportedClientLlm(llm);
  }

  function updateBatchLlmSupportUi(emphasizeWarning = false) {
    const alertEl = document.getElementById('batchLlmSupportAlert');
    const chkBatchApi = document.getElementById('chkUseOpenRouterBatchApi');
    const llm = getSelectedStockLlm(false);
    const supported = isBatchSupportedClientLlm(llm);
    const syncFlexOk = isSyncFlexSupportedClientLlm(llm);
    const isExplicitBatch = String(llm?.model || '').trim().toLowerCase().endsWith(':batch');

    if (chkBatchApi && !chkBatchApi.dataset.userTouched) {
      chkBatchApi.checked = supported && (isExplicitBatch || !syncFlexOk);
    }

    if (!alertEl) return supported;

    alertEl.classList.remove('hidden');
    if (supported && !syncFlexOk) {
      alertEl.className = 'px-2.5 py-1.5 rounded-lg border border-indigo-500/35 bg-indigo-50/70 dark:bg-indigo-950/25 text-indigo-900 dark:text-indigo-200 text-[10px] font-mono leading-snug';
      alertEl.innerHTML = `📦 <strong>Solo OpenRouter Batch API (-50%):</strong> <code>${escapeHtml(llm.model)}</code> (Anthropic) ottiene il -50% <u>solo</u> tramite <strong>Schedula Batch</strong> (/v1/batches). ⚠️ In Tempo Reale o Flex sincrono Anthropic addebita la <strong>tariffa Standard 100%</strong>.`;
    } else if (supported) {
      alertEl.className = 'px-2.5 py-1.5 rounded-lg border border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-950/25 text-emerald-800 dark:text-emerald-200 text-[10px] font-mono leading-snug';
      alertEl.innerHTML = `✅ <strong>Batch -50% &amp; Flex attivo:</strong> ${escapeHtml(llm.model)} (${escapeHtml(llm.provider.toUpperCase())} /v1/batches o Flex)`;
    } else {
      const borderCls = emphasizeWarning
        ? 'border-rose-500/70 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 ring-2 ring-rose-500/30'
        : 'border-amber-500/40 bg-amber-50/80 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200';
      alertEl.className = `px-2.5 py-1.5 rounded-lg border ${borderCls} text-[10px] font-mono leading-snug`;
      alertEl.innerHTML = `⚠️ <strong>Modello non abilitato al Batch -50%:</strong> ${escapeHtml(llm.model)} non prevede sconto Batch. Seleziona un LLM Batch/Flex (es. <code>google/gemini-3-flash-preview:batch</code>, <code>anthropic/claude-sonnet-5.6:batch</code>) da <a href="/settings#ai" class="underline font-bold">Impostazioni &gt; AI &amp; API Keys</a> oppure usa <strong>Esegui Subito (Tempo Reale)</strong>.`;
    }
    return supported;
  }

  function getSelectedStockLlm(preferScheduleModal = false) {
    const sel = preferScheduleModal
      ? (document.getElementById('scheduleLlmSelect') || document.getElementById('watchlistLlmSelect'))
      : document.getElementById('watchlistLlmSelect');

    const rawVal = sel?.value || '';
    if (rawVal.includes('::')) {
      const [provider, model] = rawVal.split('::');
      if (provider && model) {
        const opt = sel?.selectedOptions?.[0];
        const label = opt?.textContent?.trim() || model;
        const matched = configuredStockLlms.find(x => x.provider === provider && x.model === model);
        const batchSupported = matched
          ? Boolean(matched.batchSupported)
          : opt?.getAttribute?.('data-batch-supported') === '1';
        const syncFlexSupported = matched
          ? (matched.syncFlexSupported !== undefined ? Boolean(matched.syncFlexSupported) : isSyncFlexSupportedClientLlm({ provider, model, batchSupported }))
          : opt?.getAttribute?.('data-sync-flex') !== '0';
        return { provider, model, label, batchSupported, syncFlexSupported };
      }
    }
    const first = configuredStockLlms[0] || { provider: 'gemini', model: DEDICATED_STOCK_MODEL, label: DEDICATED_STOCK_MODEL, batchSupported: false, syncFlexSupported: false };
    return {
      provider: first.provider,
      model: first.model,
      label: first.label || first.model,
      batchSupported: Boolean(first.batchSupported),
      syncFlexSupported: Boolean(first.syncFlexSupported)
    };
  }

  async function loadConfiguredStockLlms() {
    const mainSel = document.getElementById('watchlistLlmSelect');
    const schedSel = document.getElementById('scheduleLlmSelect');
    if (!mainSel && !schedSel) return [];

    try {
      const res = await fetch('/api/ai/models');
      const data = await res.json();
      if (data.success && Array.isArray(data.stockAnalysisLlms) && data.stockAnalysisLlms.length > 0) {
        configuredStockLlms = data.stockAnalysisLlms.slice(0, 10);
      }
    } catch (err) {
      console.warn('[AI Watchlist] Errore caricamento LLM configurati:', err);
    }

    const savedVal = localStorage.getItem('foliotrack_stock_analysis_llm');
    const optsHtml = configuredStockLlms.slice(0, 10).map(item => {
      const val = `${item.provider}::${item.model}`;
      const badge = item.providerBadge || item.provider.toUpperCase();
      const isBatch = isBatchSupportedClientLlm(item);
      const isSyncFlex = isSyncFlexSupportedClientLlm(item);
      const batchTag = isBatch ? ' [Batch -50%]' : '';
      const keyWarn = item.hasApiKey === false ? ' [Manca Chiave]' : '';
      return `<option value="${escapeHtml(val)}" data-provider="${escapeHtml(item.provider)}" data-model="${escapeHtml(item.model)}" data-batch-supported="${isBatch ? '1' : '0'}" data-sync-flex="${isSyncFlex ? '1' : '0'}">${escapeHtml(`${badge} • ${item.model}${batchTag}${keyWarn}`)}</option>`;
    }).join('');

    [mainSel, schedSel].forEach(sel => {
      if (!sel) return;
      sel.innerHTML = optsHtml;
      if (savedVal && sel.querySelector(`option[value="${CSS.escape ? CSS.escape(savedVal) : savedVal}"]`)) {
        sel.value = savedVal;
      }
    });

    updateBatchLlmSupportUi(false);
    return configuredStockLlms;
  }

  function setAutoPromptStatus(text, isReady = false) {
    const el = document.getElementById('watchlistAutoPromptStatus');
    if (!el) return;
    el.textContent = text;
    el.className = isReady
      ? 'text-[10px] font-mono text-emerald-600 dark:text-emerald-400 font-semibold'
      : 'text-[10px] font-mono text-gray-500 dark:text-gray-400';
  }

  async function prepareWatchlistStockPrompt(ticker, { force = false } = {}) {
    const cleanTicker = String(ticker || '').trim().toUpperCase();
    if (!cleanTicker) return null;

    if (!force && preparedWatchlistPrompts.has(cleanTicker)) {
      const cached = preparedWatchlistPrompts.get(cleanTicker);
      setAutoPromptStatus(`✓ Prompt pronto automaticamente per ${cleanTicker} (${cached.styleLabel || cached.equityCategory})`, true);
      return cached;
    }

    setAutoPromptStatus(`⏳ Preparazione automatica prompt per ${cleanTicker}...`, false);
    try {
      const res = await fetch(`/api/ai/prompts/watchlist-stock?ticker=${encodeURIComponent(cleanTicker)}`);
      const data = await res.json();
      if (!res.ok || !data.success || !data.prompt) {
        throw new Error(data.error || 'Impossibile compilare il prompt del titolo.');
      }

      preparedWatchlistPrompts.set(cleanTicker, data);
      const item = cachedWatchlistStocks.find(s => s.ticker === cleanTicker);
      if (item && data.equityCategory) {
        item.equityCategory = data.equityCategory;
        item.equityCategorySource = data.equityCategorySource;
        updateWatchlistStyleBadgeForTicker(cleanTicker);
      }
      setAutoPromptStatus(`✓ Prompt pronto automaticamente per ${cleanTicker} (${data.styleLabel || data.equityCategory})`, true);
      return data;
    } catch (err) {
      setAutoPromptStatus(`⚠️ ${err.message}`, false);
      return null;
    }
  }

  async function openWatchlistPromptPreviewModal() {
    const sel = document.getElementById('watchlistStockSelect');
    const ticker = (sel?.value || '').trim().toUpperCase();
    if (!ticker) {
      showPromptFeedback('Seleziona prima un titolo azionario dalla lista.', true);
      return;
    }

    const modal = document.getElementById('watchlistPromptPreviewModal');
    const titleEl = document.getElementById('watchlistPromptPreviewTitle');
    const badgeEl = document.getElementById('watchlistPromptPreviewBadge');
    const textEl = document.getElementById('watchlistPromptPreviewText');
    const feedbackEl = document.getElementById('watchlistPromptCopyFeedback');

    if (feedbackEl) feedbackEl.classList.add('hidden');
    if (titleEl) titleEl.textContent = `Prompt Analisi Titolo — ${ticker}`;
    if (textEl) textEl.value = `⏳ Preparazione prompt in corso per ${ticker}...`;
    modal?.classList.remove('hidden');

    const data = await prepareWatchlistStockPrompt(ticker);
    if (!data || !data.prompt) {
      if (textEl) textEl.value = `Impossibile caricare il prompt per ${ticker}.`;
      return;
    }

    if (textEl) textEl.value = data.prompt;
    if (badgeEl) {
      const cat = (data.equityCategory || '').toUpperCase();
      const meta = WATCHLIST_STYLE_META[cat];
      if (meta) {
        badgeEl.textContent = `${meta.icon} ${meta.label}`;
        badgeEl.className = `px-2 py-0.5 rounded text-[10px] font-mono font-bold border ${meta.cls}`;
        badgeEl.classList.remove('hidden');
      } else {
        badgeEl.classList.add('hidden');
      }
    }
  }

  function getLocalDateTimeInputValue(date = new Date()) {
    const d = (date instanceof Date && !isNaN(date.getTime())) ? date : new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  async function executeSingleImmediateStockAnalysis(ticker, selectedLlm) {
    const item = cachedWatchlistStocks.find(s => s.ticker === ticker);
    const cachedPromptObj = preparedWatchlistPrompts.get(ticker);
    const nowLocalIso = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace('T', ' ');
    const liveResId = `live-${ticker}-${Date.now()}`;
    const lineKey = `live-${ticker}`;

    activeLiveStockAnalyses.set(liveResId, {
      reservationId: liveResId,
      reservationType: 'LIVE',
      ticker,
      equity_category: item?.equityCategory || null,
      prompt_version: cachedPromptObj?.promptVersion || resolvePromptVersionTag({ equity_category: item?.equityCategory }) || null,
      model: selectedLlm.model,
      provider: selectedLlm.provider,
      status: 'IN CORSO',
      progressPct: 20,
      progressText: 'Preparazione snapshot & prompt...',
      created_at: nowLocalIso,
      currentPrice: item?.currentPrice || null,
      currency: item?.currency || 'USD',
      prompt: cachedPromptObj?.prompt || ''
    });
    renderStockAnalysesHistory(cachedStockHistoryReports, getMergedReservedHistoryItems());

    const liveStages = [
      { pct: 45, text: 'Elaborazione fondamentali & trimestrale...' },
      { pct: 70, text: 'Calcolo Matrice Bear / Base / Bull...' },
      { pct: 88, text: 'Finalizzazione rating & sintesi...' }
    ];
    let stageIdx = 0;
    const progressTimer = setInterval(() => {
      if (stageIdx >= liveStages.length) return;
      const st = liveStages[stageIdx++];
      updateLiveReservationProgress(liveResId, st.pct, st.text);
    }, 3500);

    logAiConsoleSingleLine(lineKey, `${ticker} • Tempo Reale • ${selectedLlm.model} — Analisi in corso...`, 'step');

    try {
      const res = await fetch('/api/ai/watchlist-analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ticker,
          model: selectedLlm.model,
          provider: selectedLlm.provider,
          customPrompt: cachedPromptObj?.prompt || undefined
        })
      });
      const data = await res.json();
      clearInterval(progressTimer);

      if (!res.ok || !data.success || !data.response || data.provider === 'heuristic' || data.usedFallback) {
        activeLiveStockAnalyses.delete(liveResId);
        renderStockAnalysesHistory(cachedStockHistoryReports, getMergedReservedHistoryItems());
        const errText = (data.provider === 'heuristic' || data.usedFallback)
          ? 'Fallback su motore interno disabilitato: il modello LLM non ha risposto.'
          : (data.error || 'Il modello LLM non ha risposto o ha restituito un errore.');
        logAiConsoleSingleLine(lineKey, `${ticker} • Tempo Reale • ${selectedLlm.model} — Esito: ERRORE (${errText})`, 'error');
        if (resolveAiAdvisorSectionMode() !== 'asset') {
          appendModelMessage(`⚠️ **Errore analisi ${escapeHtml(ticker)}:**\n\n${errText}`, { model: 'Errore' });
        }
        return false;
      }

      updateLiveReservationProgress(liveResId, 100, 'Analisi completata — salvataggio...');
      const usedModel = data.model || selectedLlm.model;
      const orUsage = data.openrouterUsage;
      let costSuffix = '';
      if (orUsage) {
        const cStr = formatUsdCost(orUsage.costUsd);
        const tierFlag = orUsage.isDiscounted ? `✅ ${orUsage.servedTier || 'Sconto'}` : '⚠️ Standard';
        const tokStr = orUsage.totalTokens ? ` • ${Number(orUsage.totalTokens).toLocaleString('it-IT')} tok` : '';
        costSuffix = ` • 💰 ${cStr} (${tierFlag}${tokStr})`;
      }
      logAiConsoleSingleLine(
        lineKey,
        `${ticker} • Tempo Reale • ${usedModel} — Esito: ${data.verdict || 'COMPLETATA'}${costSuffix}`,
        'success'
      );

      if (data.prompt) {
        preparedWatchlistPrompts.set(ticker, {
          ...(cachedPromptObj || {}),
          ticker,
          equityCategory: data.equityCategory,
          styleLabel: data.styleLabel,
          prompt: data.prompt
        });
      }

      if (item && data.equityCategory) {
        item.equityCategory = data.equityCategory;
        item.equityCategorySource = data.equityCategorySource;
        updateWatchlistStyleBadgeForTicker(ticker);
      }

      if (resolveAiAdvisorSectionMode() !== 'asset') {
        appendModelMessage(data.response, {
          model: `${usedModel} • ${ticker} (${data.styleLabel || data.equityCategory})`,
          verdict: data.verdict || null,
          verdictSummary: data.verdictSummary || null
        });
        chatHistory.push({ role: 'user', content: `Analisi titolo ${ticker} (${data.styleLabel || data.equityCategory})` });
        chatHistory.push({ role: 'model', content: data.response });
      }

      activeLiveStockAnalyses.delete(liveResId);
      return true;
    } catch (err) {
      clearInterval(progressTimer);
      activeLiveStockAnalyses.delete(liveResId);
      renderStockAnalysesHistory(cachedStockHistoryReports, getMergedReservedHistoryItems());
      logAiConsoleSingleLine(lineKey, `${ticker} • Tempo Reale • ${selectedLlm.model} — Esito: ERRORE (${err.message})`, 'error');
      if (resolveAiAdvisorSectionMode() !== 'asset') {
        appendModelMessage(`⚠️ **Errore di rete:** ${err.message}`, { model: 'Errore' });
      }
      return false;
    } finally {
      clearInterval(progressTimer);
      if (activeLiveStockAnalyses.has(liveResId)) {
        activeLiveStockAnalyses.delete(liveResId);
        renderStockAnalysesHistory(cachedStockHistoryReports, getMergedReservedHistoryItems());
      }
    }
  }

  async function runWatchlistStockAnalysis() {
    if (isAiGenerating) return;
    const flaggedTickers = getSelectedWatchlistTickers();
    const sel = document.getElementById('watchlistStockSelect');
    const focusedTicker = (sel?.value || '').trim().toUpperCase();
    const targetTickers = flaggedTickers.length > 0 ? flaggedTickers : (focusedTicker ? [focusedTicker] : []);

    if (targetTickers.length === 0) {
      showPromptFeedback('Seleziona almeno un titolo azionario dalla lista.', true);
      return;
    }

    const selectedLlm = getSelectedStockLlm(false);
    const isExplicitBatchModel = String(selectedLlm.model || '').trim().toLowerCase().endsWith(':batch');
    if (isExplicitBatchModel && typeof window !== 'undefined' && typeof window.confirm === 'function') {
      const flexWarn = !isSyncFlexSupportedClientLlm(selectedLlm)
        ? `Anthropic NON supporta il tier Flex in Tempo Reale: verrà addebitata la TARIFFA STANDARD (100%) anziché Batch -50%!`
        : `La modalità Tempo Reale invia richieste sincrone e NON usa OpenRouter Batch API (-50%).`;
      const okProceed = window.confirm(
        `⚠️ Hai selezionato il modello "${selectedLlm.model}".\n\n${flexWarn}\n\nVuoi procedere comunque in Tempo Reale, oppure annulla e clicca "🗓️ Schedula Batch" (OpenRouter Batch API -50%)?`
      );
      if (!okProceed) return;
    }

    openAiConsole({
      title: `🖥️ Console Esito Analisi AI (Tempo Reale • ${selectedLlm.model})`,
      status: 'running',
      badgeText: targetTickers.length > 1 ? `0/${targetTickers.length}` : 'IN ESECUZIONE'
    });

    const runBtn = document.getElementById('btnRunWatchlistAnalysis');
    const sendBtn = document.getElementById('btnSendPrompt');
    if (runBtn) runBtn.disabled = true;
    if (sendBtn) sendBtn.disabled = true;
    isAiGenerating = true;

    let okCount = 0;
    try {
      for (const t of targetTickers) {
        const ok = await executeSingleImmediateStockAnalysis(t, selectedLlm);
        if (ok) okCount += 1;
      }

      setAiConsoleOutput('', {
        status: okCount > 0 ? 'done' : 'error',
        statusOnly: true,
        badgeText: okCount === targetTickers.length ? 'COMPLETATA' : (okCount > 0 ? `${okCount}/${targetTickers.length}` : 'ERRORE'),
        title: `🖥️ Console Esito Analisi AI • ${targetTickers.join(', ')} (${selectedLlm.model})`
      });

      if (typeof loadOpenRouterMonitor === 'function') {
        loadOpenRouterMonitor({ refresh: false });
      }
      loadSavedReportsCount();
      if (typeof loadStockAnalysesHistory === 'function') {
        loadStockAnalysesHistory();
      }
      if (typeof refreshActiveReportsList === 'function') {
        refreshActiveReportsList();
      }
    } finally {
      if (runBtn) runBtn.disabled = false;
      if (sendBtn) sendBtn.disabled = false;
      isAiGenerating = false;
    }
  }

  // ==========================================
  // STOCK AI ANALYSIS SCHEDULER & PACED QUEUE
  // ==========================================
  let watchlistSchedulePollTimer = null;
  let lastScheduleCompletedSnapshot = '';
  const seenScheduleOutcomeStatus = new Map();
  const seenBatchOutcomeStatus = new Map();

  const SCHEDULE_STATUS_META = {
    PENDING: { icon: '⏳', label: 'In Coda', cls: 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300 border-blue-500/30' },
    RUNNING: { icon: '⚙️', label: 'Analisi in corso', cls: 'bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300 border-violet-500/30 animate-pulse' },
    RETRY_WAIT: { icon: '🔄', label: 'Riprova Auto', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-500/30' },
    COMPLETED: { icon: '✅', label: 'Completata', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-500/30' },
    FAILED: { icon: '⚠️', label: 'Errore Motore', cls: 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border-rose-500/30' },
    PAUSED: { icon: '⏸️', label: 'In Pausa', cls: 'bg-gray-100 text-gray-700 dark:bg-white/10 dark:text-gray-300 border-gray-300 dark:border-white/20' }
  };

  function formatScheduleFrequency(s) {
    const f = String(s.frequency || 'ONCE').toUpperCase();
    const hh = String(s.run_hour ?? 22).padStart(2, '0');
    const mm = String(s.run_minute ?? 0).padStart(2, '0');
    if (f === 'DAILY') return `Giornaliera • ${hh}:${mm}`;
    if (f === 'WEEKLY') return `Settimanale • ${hh}:${mm}`;
    if (f === 'MONTHLY') return `Mensile • ${hh}:${mm}`;
    return 'Batch Temporizzato';
  }

  function renderWatchlistSchedules(schedules = [], batches = []) {
    const container = document.getElementById('watchlistSchedulesContainer');
    const countBadge = document.getElementById('watchlistScheduleCountBadge');
    const totalCount = (schedules?.length || 0) + (batches?.length || 0);
    if (countBadge) countBadge.textContent = String(totalCount);
    if (!container) return;

    if (totalCount === 0) {
      container.innerHTML = '<div class="text-[11px] font-mono text-gray-400">Nessun asset schedulato in modalità batch al momento.</div>';
      return;
    }

    const batchRowsHtml = (batches || []).map(b => {
      const dtStr = formatReportDate(b.completed_at || b.updated_at || b.created_at);
      const isDone = b.status === 'COMPLETED';
      const isFail = ['FAILED', 'EXPIRED', 'CANCELLED'].includes(b.status);
      const cls = isDone
        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-500/30'
        : (isFail
          ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border-rose-500/30'
          : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-500/30');
      return `
        <div class="p-2 rounded-xl bg-amber-50/40 dark:bg-amber-950/15 border border-amber-500/25 flex items-center justify-between gap-2 text-[11px] font-mono">
          <div class="min-w-0 flex-1 space-y-0.5">
            <div class="flex items-center flex-wrap gap-1.5">
              <strong>📦 BATCH #${b.id} (${b.request_count || 0} titoli)</strong>
              <span class="px-1.5 py-0.5 rounded text-[9px] font-bold border ${cls}">${escapeHtml(b.status)}</span>
              <span class="px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 text-[9px]">🤖 ${escapeHtml(b.model || '-')}</span>
              <span class="text-[10px] text-gray-400">📅 ${escapeHtml(dtStr)}</span>
            </div>
            ${b.last_error ? `<div class="text-[10px] text-rose-500 truncate">⚠️ ${escapeHtml(b.last_error)}</div>` : ''}
          </div>
        </div>
      `;
    }).join('');

    const schedRowsHtml = (schedules || []).map(s => {
      const st = SCHEDULE_STATUS_META[s.status] || SCHEDULE_STATUS_META.PENDING;
      const runTime = s.last_run_at ? formatReportDate(s.last_run_at) : (s.next_run_at ? formatReportDate(s.next_run_at) : '-');
      const errNote = s.last_error ? `<div class="text-[10px] font-mono text-rose-500 truncate" title="${escapeHtml(s.last_error)}">⚠️ ${escapeHtml(s.last_error)}</div>` : '';

      return `
        <div class="p-2 rounded-xl bg-white/80 dark:bg-[#141416] border border-gray-200/70 dark:border-white/10 flex items-center justify-between gap-2 text-[11px] font-mono">
          <div class="min-w-0 flex-1 space-y-0.5">
            <div class="flex items-center flex-wrap gap-1.5">
              <strong class="text-gray-900 dark:text-white">${escapeHtml(s.ticker)}</strong>
              <span class="px-1.5 py-0.5 rounded text-[9px] font-bold border ${st.cls}">${st.icon} ${st.label}</span>
              ${s.last_verdict ? getVerdictBadge(s.last_verdict) : ''}
              <span class="px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 text-[9px]">🤖 ${escapeHtml(s.model || DEDICATED_STOCK_MODEL)}</span>
              <span class="text-[10px] text-gray-400">${formatScheduleFrequency(s)}</span>
              <span class="text-[10px] text-gray-400">• ${s.last_run_at ? `Esito: ${runTime}` : `Avvio: ${runTime}`}</span>
            </div>
            ${errNote}
          </div>
          <div class="flex items-center space-x-1 shrink-0">
            ${s.last_report_id ? `<button type="button" class="btn-sched-open px-1.5 py-1 rounded bg-gray-100 dark:bg-white/5 hover:bg-gray-200 dark:hover:bg-white/10 text-[10px] cursor-pointer" data-report-id="${s.last_report_id}" title="Apri ultimo report">👁️</button>` : ''}
            <button type="button" class="btn-sched-run px-1.5 py-1 rounded bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 text-[10px] cursor-pointer" data-sched-id="${s.id}" title="Esegui ora">▶</button>
            <button type="button" class="btn-sched-toggle px-1.5 py-1 rounded bg-gray-100 dark:bg-white/5 hover:bg-gray-200 dark:hover:bg-white/10 text-[10px] cursor-pointer" data-sched-id="${s.id}" data-enabled="${s.enabled ? 1 : 0}" title="${s.enabled ? 'Metti in pausa' : 'Riprendi'}">${s.enabled ? '⏸' : '⏯'}</button>
            <button type="button" class="btn-sched-del px-1.5 py-1 rounded text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 text-[10px] cursor-pointer" data-sched-id="${s.id}" title="Elimina">🗑️</button>
          </div>
        </div>
      `;
    }).join('');

    container.innerHTML = batchRowsHtml + schedRowsHtml;

    container.querySelectorAll('.btn-sched-open').forEach(b => {
      b.addEventListener('click', () => openAiReportViewer(b.getAttribute('data-report-id')));
    });
    container.querySelectorAll('.btn-sched-run').forEach(b => {
      b.addEventListener('click', () => runWatchlistScheduleNow(b.getAttribute('data-sched-id')));
    });
    container.querySelectorAll('.btn-sched-toggle').forEach(b => {
      b.addEventListener('click', () => toggleWatchlistSchedule(b.getAttribute('data-sched-id'), b.getAttribute('data-enabled') !== '1'));
    });
    container.querySelectorAll('.btn-sched-del').forEach(b => {
      b.addEventListener('click', () => deleteWatchlistSchedule(b.getAttribute('data-sched-id')));
    });
  }

  async function loadWatchlistSchedules() {
    if (!document.getElementById('watchlistSchedulesContainer')) return [];
    try {
      const res = await fetch('/api/ai/watchlist-schedules');
      const data = await res.json();
      if (!data.success || !Array.isArray(data.schedules)) return [];

      const batches = Array.isArray(data.batches) ? data.batches : [];
      renderWatchlistSchedules(data.schedules, batches);

      // Refresh archived stock analyses automatically when a queued/scheduled run completes
      const completedSig = data.schedules.map(s => `${s.id}:${s.status}:${s.last_report_id || ''}`).join('|')
        + '||' + batches.map(b => `${b.id}:${b.status}`).join('|');

      if (lastScheduleCompletedSnapshot && lastScheduleCompletedSnapshot !== completedSig) {
        if (typeof loadStockAnalysesHistory === 'function') loadStockAnalysesHistory();
        if (typeof loadOpenRouterMonitor === 'function') {
        loadOpenRouterMonitor({ refresh: false });
      }
      loadSavedReportsCount();

        data.schedules.forEach(s => {
          const prevStatus = seenScheduleOutcomeStatus.get(s.id);
          if (prevStatus && prevStatus !== s.status) {
            if (s.status === 'COMPLETED' && s.last_report_id) {
              logAiConsoleSingleLine(
                `sched-${s.id}`,
                `${s.ticker} • Batch • ${s.model || '-'} — Esito: ${s.last_verdict || 'COMPLETATA'}`,
                'success'
              );
              if (Number(activeConsoleScheduleId) === Number(s.id)) {
                setAiConsoleOutput('', { status: 'done', statusOnly: true, badgeText: s.last_verdict || 'COMPLETATA' });
                activeConsoleScheduleId = null;
              }
            } else if (s.status === 'FAILED' || s.status === 'RETRY_WAIT') {
              const attemptSuffix = s.status === 'RETRY_WAIT' ? ` (tentativo ${s.attempts || 1}/${s.max_attempts || 3})` : '';
              logAiConsoleSingleLine(
                `sched-${s.id}`,
                `${s.ticker} • Batch • ${s.model || '-'} — Esito: ERRORE${attemptSuffix} (${s.last_error || 'LLM non ha risposto'})`,
                'error'
              );
              if (s.status === 'FAILED' && Number(activeConsoleScheduleId) === Number(s.id)) {
                updateConsoleStatusBadge('error', 'ERRORE');
                activeConsoleScheduleId = null;
              }
            }
          }
        });

        batches.forEach(b => {
          const prevBatchStatus = seenBatchOutcomeStatus.get(b.id);
          if (prevBatchStatus && prevBatchStatus !== b.status) {
            if (b.status === 'COMPLETED') {
              logAiConsoleSingleLine(
                `orbatch-${b.id}`,
                `Batch #${b.id} (${b.request_count || 0} titoli) • ${b.model || '-'} — Esito: COMPLETATA`,
                'success'
              );
            } else if (['FAILED', 'EXPIRED', 'CANCELLED'].includes(b.status)) {
              logAiConsoleSingleLine(
                `orbatch-${b.id}`,
                `Batch #${b.id} (${b.request_count || 0} titoli) • ${b.model || '-'} — Esito: ERRORE (${b.last_error || b.status})`,
                'error'
              );
            }
          }
        });
      }
      data.schedules.forEach(s => seenScheduleOutcomeStatus.set(s.id, s.status));
      batches.forEach(b => seenBatchOutcomeStatus.set(b.id, b.status));
      lastScheduleCompletedSnapshot = completedSig;

      const hasActiveQueue = data.schedules.some(s => s.enabled && ['PENDING', 'RUNNING', 'RETRY_WAIT'].includes(s.status))
        || batches.some(b => ['SUBMITTED', 'VALIDATING', 'IN_PROGRESS'].includes(b.status));
      clearTimeout(watchlistSchedulePollTimer);
      if (hasActiveQueue) {
        watchlistSchedulePollTimer = setTimeout(() => loadWatchlistSchedules(), 10000);
      }

      return data.schedules;
    } catch (e) {
      console.warn('[AI Schedules] Errore caricamento coda:', e);
      return [];
    }
  }

  async function submitSelectedBatchSchedule() {
    const selectedTickers = getSelectedWatchlistTickers();
    if (selectedTickers.length === 0) {
      showPromptFeedback('Seleziona almeno un titolo con il flag dalla lista.', true);
      return null;
    }

    const dtInput = document.getElementById('batchStartDateTimeInput');
    const intervalInput = document.getElementById('batchIntervalMinutesInput');
    const intervalVal = parseInt(intervalInput?.value || '5', 10);
    if (isNaN(intervalVal) || intervalVal < 1 || intervalVal > 120) {
      showPromptFeedback('L\'intervallo tra esecuzioni batch deve essere tra 1 e 120 minuti.', true);
      intervalInput?.focus();
      return null;
    }

    let startIso = new Date().toISOString();
    let startDisplay = 'Adesso';
    if (dtInput && dtInput.value) {
      const parsedDt = new Date(dtInput.value);
      if (isNaN(parsedDt.getTime())) {
        showPromptFeedback('Data/Ora di inizio schedulazione batch non valida.', true);
        dtInput.focus();
        return null;
      }
      startIso = parsedDt.toISOString();
      startDisplay = parsedDt.toLocaleString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    }

    const selectedLlm = getSelectedStockLlm(false);
    if (!isBatchSupportedClientLlm(selectedLlm)) {
      const warnMsg = getBatchUnsupportedWarningText(selectedLlm);
      updateBatchLlmSupportUi(true);
      openAiConsole({ title: `🖥️ Console Esito Analisi AI`, status: 'error', badgeText: 'LLM NON BATCH', clearLogs: false });
      logAiConsoleSingleLine(`batch-llm-warn-${Date.now()}`, warnMsg, 'error');
      showPromptFeedback(warnMsg, true);
      if (typeof window !== 'undefined' && typeof window.alert === 'function') {
        window.alert(warnMsg);
      }
      return null;
    }

    const chkOrBatchApi = document.getElementById('chkUseOpenRouterBatchApi');
    const wantOrBatchApi = selectedLlm.provider === 'openrouter' && (
      chkOrBatchApi
        ? Boolean(chkOrBatchApi.checked)
        : (String(selectedLlm.model || '').toLowerCase().endsWith(':batch') || !isSyncFlexSupportedClientLlm(selectedLlm))
    );

    if (wantOrBatchApi) {
      try {
        const res = await fetch('/api/ai/watchlist-schedules', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tickers: selectedTickers,
            provider: selectedLlm.provider,
            model: selectedLlm.model,
            frequency: 'ONCE',
            useBatch: true,
            executionMode: 'BATCH'
          })
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.error || 'Impossibile inviare il Batch su OpenRouter.');
        }

        const batchIdTxt = data.batchJob?.external_batch_id || data.batchJob?.id || 'in coda';
        const msg = `${selectedTickers.join(', ')} • OpenRouter Batch API (-50% • ID: ${batchIdTxt}) • ${data.model || selectedLlm.model} — Esito: INVIATO`;
        openAiConsole({
          title: `🖥️ Console Esito Analisi AI`,
          status: 'running',
          badgeText: 'BATCH -50% INVIATO',
          clearLogs: false
        });
        logAiConsoleSingleLine(`or-batch-create-${Date.now()}`, msg, 'step');
        showPromptFeedback(`✓ Batch -50% inviato su OpenRouter (${data.count} titoli, ref ${batchIdTxt}).`);
        await Promise.all([loadWatchlistSchedules(), loadStockAnalysesHistory()]);
        return data;
      } catch (err) {
        openAiConsole({ title: `🖥️ Console Esito Analisi AI`, status: 'error', badgeText: 'ERRORE BATCH', clearLogs: false });
        logAiConsoleSingleLine(`or-batch-err-${Date.now()}`, `OpenRouter Batch API — Esito: ERRORE (${err.message})`, 'error');
        showPromptFeedback(err.message, true);
        return null;
      }
    }

    try {
      const res = await fetch('/api/ai/watchlist-schedules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tickers: selectedTickers,
          provider: selectedLlm.provider,
          model: selectedLlm.model,
          frequency: 'ONCE',
          startAt: startIso,
          intervalMinutes: intervalVal,
          executionMode: 'TIMED_BATCH'
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Impossibile creare la schedulazione batch.');
      }

      const msg = `${selectedTickers.join(', ')} • Batch (${data.count} titoli, inizio ${startDisplay}, ogni ${intervalVal} min) • ${data.model || selectedLlm.model} — Esito: SCHEDULATA`;
      openAiConsole({
        title: `🖥️ Console Esito Analisi AI`,
        status: 'running',
        badgeText: 'BATCH SCHEDULATO',
        clearLogs: false
      });
      logAiConsoleSingleLine(`batch-create-${Date.now()}`, msg, 'step');
      showPromptFeedback(`✓ Schedulati ${data.count} titoli in modalità batch (inizio ${startDisplay}, ogni ${intervalVal} min).`);
      await Promise.all([loadWatchlistSchedules(), loadStockAnalysesHistory()]);
      return data;
    } catch (err) {
      openAiConsole({ title: `🖥️ Console Esito Analisi AI`, status: 'error', badgeText: 'ERRORE', clearLogs: false });
      logAiConsoleSingleLine(`batch-err-${Date.now()}`, `Schedulazione Batch — Esito: ERRORE (${err.message})`, 'error');
      showPromptFeedback(err.message, true);
      return null;
    }
  }

  async function submitWatchlistSchedule({ scope = null, frequency = null, runHour = null, runMinute = null, dayOfWeek = null, useBatch = null } = {}) {
    const sel = document.getElementById('watchlistStockSelect');
    const ticker = (sel?.value || '').trim().toUpperCase();
    const effScope = scope || document.getElementById('scheduleScopeSelect')?.value || 'SINGLE';
    const effFreq = frequency || document.getElementById('scheduleFrequencySelect')?.value || 'ONCE';
    const effHour = runHour !== null ? runHour : parseInt(document.getElementById('scheduleHourInput')?.value || '22', 10);
    const effMin = runMinute !== null ? runMinute : parseInt(document.getElementById('scheduleMinuteInput')?.value || '15', 10);
    const effDow = dayOfWeek !== null ? dayOfWeek : document.getElementById('scheduleDowSelect')?.value;
    const effBatch = useBatch !== null ? Boolean(useBatch) : Boolean(document.getElementById('scheduleBatchModeCheckbox')?.checked);
    const selectedLlm = getSelectedStockLlm(scope === null);

    if (effBatch && !isBatchSupportedClientLlm(selectedLlm)) {
      const warnMsg = getBatchUnsupportedWarningText(selectedLlm);
      updateBatchLlmSupportUi(true);
      openAiConsole({ title: `🖥️ Console Esito Analisi AI`, status: 'error', badgeText: 'LLM NON BATCH', clearLogs: false });
      logAiConsoleSingleLine(`batch-llm-warn-${Date.now()}`, warnMsg, 'error');
      showPromptFeedback(warnMsg, true);
      if (typeof window !== 'undefined' && typeof window.alert === 'function') {
        window.alert(warnMsg);
      }
      return;
    }

    if (effScope === 'SINGLE' && !ticker) {
      showPromptFeedback('Seleziona un titolo azionario dalla lista.', true);
      return;
    }

    try {
      const res = await fetch('/api/ai/watchlist-schedules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: effScope,
          ticker: effScope === 'SINGLE' ? ticker : undefined,
          provider: selectedLlm.provider,
          model: selectedLlm.model,
          frequency: effFreq,
          runHour: effHour,
          runMinute: effMin,
          dayOfWeek: effFreq === 'WEEKLY' ? Number(effDow) : null,
          useBatch: effBatch,
          executionMode: effBatch ? 'BATCH' : 'QUEUE'
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Impossibile creare la schedulazione.');
      }

      document.getElementById('watchlistScheduleModal')?.classList.add('hidden');
      const modeMsg = data.executionMode === 'OPENROUTER_BATCH'
        ? `✓ Inviata richiesta Batch OpenRouter (${data.count} titoli) — tabelle prenotate nello storico.`
        : `✓ Prenotate ${data.count} analisi con ${data.model || selectedLlm.model}.`;
      showPromptFeedback(modeMsg);
      openAiConsole({
        title: `🖥️ Stato Coda Schedulatore AI`,
        status: 'running',
        badgeText: data.executionMode === 'OPENROUTER_BATCH' ? 'BATCH' : 'IN CODA',
        clearLogs: false
      });
      logAiConsole(`${modeMsg} (LLM: ${data.model || selectedLlm.model})`, 'step');
      await Promise.all([loadWatchlistSchedules(), loadStockAnalysesHistory()]);
    } catch (err) {
      logAiConsole(`Errore schedulazione: ${err.message}`, 'error');
      updateConsoleStatusBadge('error', 'ERRORE');
      showPromptFeedback(err.message, true);
    }
  }

  async function processDueSchedulesNow() {
    openAiConsole({
      title: `🖥️ Stato Coda Schedulatore AI`,
      status: 'running',
      badgeText: 'AVVIO CODA',
      clearLogs: false
    });
    logAiConsole('Avvio elaborazione coda schedulata e verifica Batch attivi...', 'step');
    try {
      const res = await fetch('/api/ai/watchlist-schedules/process-due', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Errore avvio coda.');
      logAiConsole(data.message || 'Coda avviata.', 'success');
      updateConsoleStatusBadge(data.queuedCount > 0 ? 'running' : 'done', data.queuedCount > 0 ? 'IN CORSO' : 'AGGIORNATA');
      await Promise.all([loadWatchlistSchedules(), loadStockAnalysesHistory()]);
    } catch (err) {
      logAiConsole(`Errore avvio coda: ${err.message}`, 'error');
      updateConsoleStatusBadge('error', 'ERRORE');
    }
  }

  async function clearCompletedSchedules() {
    try {
      const res = await fetch('/api/ai/watchlist-schedules/completed', { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Errore pulizia coda.');
      logAiConsole(`Pulizia coda completata (${data.deletedSchedules || 0} job, ${data.deletedBatches || 0} batch rimossi dalla lista).`, 'info');
      await loadWatchlistSchedules();
    } catch (err) {
      showPromptFeedback(err.message, true);
    }
  }

  async function runWatchlistScheduleNow(scheduleId) {
    activeConsoleScheduleId = Number(scheduleId) || null;
    openAiConsole({
      title: `🖥️ Coda Schedulatore AI • Job #${scheduleId}`,
      status: 'running',
      badgeText: 'IN CODA'
    });
    logAiConsole(`Avvio manuale job schedulato #${scheduleId}...`, 'step');
    try {
      const res = await fetch(`/api/ai/watchlist-schedules/${scheduleId}/run-now`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sync: false })
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Errore avvio coda.');
      logAiConsole(`Elaborazione avviata su ${data.schedule?.ticker || 'titolo'} con ${data.schedule?.model || DEDICATED_STOCK_MODEL}`, 'info');
      showPromptFeedback(`⏳ Esecuzione avviata con ${data.schedule?.model || DEDICATED_STOCK_MODEL}...`);
      await Promise.all([loadWatchlistSchedules(), loadStockAnalysesHistory()]);
    } catch (err) {
      logAiConsole(err.message, 'error');
      updateConsoleStatusBadge('error');
      showPromptFeedback(err.message, true);
    }
  }

  async function toggleWatchlistSchedule(scheduleId, nextEnabled) {
    try {
      await fetch(`/api/ai/watchlist-schedules/${scheduleId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: nextEnabled })
      });
      await loadWatchlistSchedules();
    } catch (err) {
      showPromptFeedback(err.message, true);
    }
  }

  async function deleteWatchlistSchedule(scheduleId) {
    try {
      await fetch(`/api/ai/watchlist-schedules/${scheduleId}`, { method: 'DELETE' });
      await loadWatchlistSchedules();
    } catch (err) {
      showPromptFeedback(err.message, true);
    }
  }

  function initWatchlistScheduleUiHandlers() {
    const previewModal = document.getElementById('watchlistPromptPreviewModal');
    const schedModal = document.getElementById('watchlistScheduleModal');
    const freqSelect = document.getElementById('scheduleFrequencySelect');
    const timeRow = document.getElementById('scheduleTimeConfigRow');
    const dowRow = document.getElementById('scheduleDowRow');
    const dtInput = document.getElementById('batchStartDateTimeInput');
    if (dtInput && !dtInput.value) {
      dtInput.value = getLocalDateTimeInputValue(new Date());
    }

    const updateFreqVisibility = () => {
      const v = freqSelect?.value || 'ONCE';
      if (timeRow) timeRow.classList.toggle('hidden', v === 'ONCE');
      if (dowRow) dowRow.classList.toggle('hidden', v !== 'WEEKLY');
    };
    freqSelect?.addEventListener('change', updateFreqVisibility);

    document.getElementById('btnToggleWatchlistChecklist')?.addEventListener('click', () => {
      const body = document.getElementById('watchlistStocksChecklistBody');
      const chev = document.getElementById('watchlistChecklistChevron');
      if (!body) return;
      const collapsed = body.classList.toggle('hidden');
      if (chev) {
        chev.classList.toggle('-rotate-90', collapsed);
      }
    });

    document.getElementById('btnFlagAllWatchlist')?.addEventListener('click', () => {
      selectedWatchlistFlags.clear();
      cachedWatchlistStocks.filter(s => s.inWatchlist).forEach(s => selectedWatchlistFlags.add(String(s.ticker).toUpperCase()));
      renderWatchlistStocksChecklist(cachedWatchlistStocks);
    });
    document.getElementById('btnFlagAllStocks')?.addEventListener('click', () => {
      selectedWatchlistFlags.clear();
      cachedWatchlistStocks.forEach(s => selectedWatchlistFlags.add(String(s.ticker).toUpperCase()));
      renderWatchlistStocksChecklist(cachedWatchlistStocks);
    });
    document.getElementById('btnClearFlagStocks')?.addEventListener('click', () => {
      selectedWatchlistFlags.clear();
      renderWatchlistStocksChecklist(cachedWatchlistStocks);
    });

    document.getElementById('btnBatchDateTimePicker')?.addEventListener('click', () => {
      const inp = document.getElementById('batchStartDateTimeInput');
      if (!inp) return;
      if (!inp.value) inp.value = getLocalDateTimeInputValue(new Date());
      if (typeof inp.showPicker === 'function') {
        try { inp.showPicker(); } catch { inp.focus(); }
      } else {
        inp.focus();
      }
    });
    document.getElementById('btnScheduleBatchSelected')?.addEventListener('click', submitSelectedBatchSchedule);
    document.getElementById('chkUseOpenRouterBatchApi')?.addEventListener('change', (e) => {
      e.target.dataset.userTouched = '1';
    });

    document.getElementById('btnPreviewWatchlistPrompt')?.addEventListener('click', openWatchlistPromptPreviewModal);
    document.getElementById('btnClosePromptPreviewModal')?.addEventListener('click', () => previewModal?.classList.add('hidden'));
    previewModal?.addEventListener('click', (e) => { if (e.target === previewModal) previewModal.classList.add('hidden'); });

    document.getElementById('btnCopyPreparedPrompt')?.addEventListener('click', () => {
      const txt = document.getElementById('watchlistPromptPreviewText')?.value || '';
      if (!txt) return;
      navigator.clipboard.writeText(txt).then(() => {
        const fb = document.getElementById('watchlistPromptCopyFeedback');
        if (fb) {
          fb.textContent = '✓ Prompt copiato negli appunti! Pronto da incollare in altri contesti.';
          fb.classList.remove('hidden');
        }
      });
    });

    document.getElementById('btnRunFromPromptPreview')?.addEventListener('click', () => {
      previewModal?.classList.add('hidden');
      runWatchlistStockAnalysis();
    });

    document.getElementById('btnOpenScheduleModal')?.addEventListener('click', () => {
      updateFreqVisibility();
      const mainSel = document.getElementById('watchlistLlmSelect');
      const schedSel = document.getElementById('scheduleLlmSelect');
      if (mainSel && schedSel && mainSel.value) schedSel.value = mainSel.value;
      schedModal?.classList.remove('hidden');
    });
    document.getElementById('btnCloseScheduleModal')?.addEventListener('click', () => schedModal?.classList.add('hidden'));
    document.getElementById('btnCancelScheduleModal')?.addEventListener('click', () => schedModal?.classList.add('hidden'));
    schedModal?.addEventListener('click', (e) => { if (e.target === schedModal) schedModal.classList.add('hidden'); });
    document.getElementById('btnSubmitStockSchedule')?.addEventListener('click', () => submitWatchlistSchedule());
    document.getElementById('btnScheduleAllWatchlistQuick')?.addEventListener('click', () => {
      submitWatchlistSchedule({ scope: 'ALL_WATCHLIST', frequency: 'ONCE', useBatch: true });
    });
    document.getElementById('btnProcessDueSchedulesNow')?.addEventListener('click', processDueSchedulesNow);
    document.getElementById('btnClearCompletedSchedules')?.addEventListener('click', clearCompletedSchedules);
  }

  function getReportTypeBadge(type, title) {
    const t = type || 'CHAT_ADVISOR';
    if (t === 'WATCHLIST_STOCK_ANALYSIS') {
      return '<span class="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-violet-100 text-violet-800 dark:bg-violet-950/40 dark:text-violet-300 border border-violet-500/20">🔎 Titolo Watchlist</span>';
    }
    if (t === 'REPORT_SETTIMANALE') {
      return '<span class="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300 border border-emerald-500/20">📰 Settimanale</span>';
    }
    if (t === 'SCORECARD_QUANTITATIVA') {
      return '<span class="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-blue-100 text-blue-800 dark:bg-blue-950/40 dark:text-blue-300 border border-blue-500/20">📊 Scorecard</span>';
    }
    if (t === 'RISCHIO_CONCENTRAZIONE') {
      return '<span class="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300 border border-amber-500/20">🎯 Rischio</span>';
    }
    if (t === 'RIBILANCIAMENTO') {
      return '<span class="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-purple-100 text-purple-800 dark:bg-purple-950/40 dark:text-purple-300 border border-purple-500/20">⚖️ Ribilanciamento</span>';
    }
    if (t === 'STRESS_TEST') {
      return '<span class="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-rose-100 text-rose-800 dark:bg-rose-950/40 dark:text-rose-300 border border-rose-500/20">📉 Stress Test</span>';
    }
    if (t === 'EFFICIENZA_FISCALE') {
      return '<span class="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-teal-100 text-teal-800 dark:bg-teal-950/40 dark:text-teal-300 border border-teal-500/20">💰 Fiscale</span>';
    }
    return '<span class="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-gray-100 text-gray-700 dark:bg-white/10 dark:text-gray-300 border border-gray-200 dark:border-white/10">💬 Chat Advisor</span>';
  }

  const STOCK_VERDICT_META = {
    'STRONG BUY': { icon: '🟢', label: 'STRONG BUY', cls: 'bg-emerald-600 text-white border-emerald-500 shadow-xs' },
    BUY: { icon: '🟢', label: 'BUY', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-500/30' },
    ACCUMULATE: { icon: '🟣', label: 'ACCUMULATE', cls: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 border-indigo-500/30' },
    HOLD: { icon: '🟡', label: 'HOLD', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-500/30' },
    WATCHLIST: { icon: '🔵', label: 'WATCHLIST', cls: 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300 border-blue-500/30' },
    SELL: { icon: '🔴', label: 'SELL', cls: 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border-rose-500/30' }
  };

  function getVerdictBadge(verdict) {
    if (!verdict) return '';
    const key = String(verdict).trim().toUpperCase();
    const meta = STOCK_VERDICT_META[key] || {
      icon: '🏷️',
      label: key,
      cls: 'bg-gray-100 text-gray-800 dark:bg-white/10 dark:text-gray-200 border-gray-300 dark:border-white/20'
    };
    return `<span class="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-extrabold tracking-wide border shrink-0 ${meta.cls}"><span>${meta.icon}</span><span>${escapeHtml(meta.label)}</span></span>`;
  }

  let cachedStockHistoryReports = [];
  let cachedReservedBatchItems = [];
  let stockHistoryBatchPollTimer = null;
  const activeLiveStockAnalyses = new Map();

  function getMergedReservedHistoryItems(serverReserved = cachedReservedBatchItems) {
    const live = Array.from(activeLiveStockAnalyses.values());
    return [...live, ...(Array.isArray(serverReserved) ? serverReserved : [])];
  }

  function updateLiveReservationProgress(reservationId, progressPct, progressText) {
    const entry = activeLiveStockAnalyses.get(reservationId);
    if (entry) {
      entry.progressPct = progressPct;
      if (progressText) entry.progressText = progressText;
    }
    const card = document.querySelector(`[data-reservation-id="${reservationId}"]`);
    if (!card) return;
    const barEl = card.querySelector('.live-progress-bar');
    const txtEl = card.querySelector('.live-progress-text');
    const pctEl = card.querySelector('.live-progress-pct');
    if (barEl) barEl.style.width = `${Math.min(100, Math.max(5, Number(progressPct) || 0))}%`;
    if (txtEl && progressText) txtEl.textContent = progressText;
    if (pctEl) pctEl.textContent = `⚙️ ${Math.round(Number(progressPct) || 0)}%`;
  }

  async function fetchAiReports(portfolioId = null, filters = {}) {
    try {
      const params = new URLSearchParams();
      if (portfolioId && portfolioId !== 'all') params.set('portfolioId', portfolioId);
      if (filters.reportType && filters.reportType !== 'ALL') params.set('reportType', filters.reportType);
      if (filters.ticker && filters.ticker !== 'ALL') params.set('ticker', filters.ticker);
      if (filters.equityCategory && filters.equityCategory !== 'ALL') params.set('equityCategory', filters.equityCategory);
      if (filters.verdict && filters.verdict !== 'ALL') params.set('verdict', filters.verdict);
      if (filters.q && String(filters.q).trim()) params.set('q', String(filters.q).trim());
      if (filters.dateFrom) params.set('dateFrom', filters.dateFrom);
      if (filters.dateTo) params.set('dateTo', filters.dateTo);

      const qs = params.toString();
      const url = qs ? `/api/ai/reports?${qs}` : '/api/ai/reports';
      const res = await fetch(url);
      const data = await res.json();
      if (data.success && Array.isArray(data.reports)) {
        if (!qs || (filters && Object.keys(filters).length === 0)) {
          cachedReportsList = data.reports;
        }
        return filters.includeMeta ? data : data.reports;
      }
      return filters.includeMeta ? { reports: [], availableTickers: [] } : [];
    } catch (e) {
      console.warn('Errore fetchAiReports:', e);
      return filters.includeMeta ? { reports: [], availableTickers: [] } : [];
    }
  }

  function populateStockHistoryTickerFilter(tickers = []) {
    const sel = document.getElementById('stockHistoryTickerFilter');
    if (!sel) return;
    const prev = sel.value || 'ALL';
    const isMobileCompact = Boolean(document.getElementById('mobileArchiveReportsList'));
    sel.innerHTML = `<option value="ALL">${isMobileCompact ? 'Titolo' : 'Tutti i Titoli'}</option>`;
    tickers.forEach(t => {
      const opt = document.createElement('option');
      opt.value = t;
      opt.textContent = t;
      sel.appendChild(opt);
    });
    if (prev === 'ALL' || tickers.includes(prev)) {
      sel.value = prev;
    }
  }

  function resolveSensitivityColumnMap(headerCells) {
    const lowers = headerCells.map(c => String(c || '').trim().toLowerCase());
    let deltaIdx = -1;
    for (let i = lowers.length - 1; i >= 1; i--) {
      if (/(scarto|delta|variaz|upside|downside|\bvs\b|diff)/i.test(lowers[i])) {
        deltaIdx = i;
        break;
      }
    }

    let multipleIdx = -1;
    for (let i = 1; i < lowers.length; i++) {
      if (i === deltaIdx) continue;
      if (/(multipl|yield|\bp\/e\b|\bp\/fcf\b|\bp\/s\b|\bp\/b\b|\bev\/)/i.test(lowers[i])) {
        multipleIdx = i;
        break;
      }
    }

    let fairValueIdx = -1;
    for (let i = lowers.length - 1; i >= 1; i--) {
      if (i === deltaIdx || i === multipleIdx) continue;
      if (/(\bfair\s*value\b|valore\s*(equo|intrinseco|stimato)|prezzo\s*(equo|fair|target|stimato)|target\s*price|\/azione|per\s*azione)/i.test(lowers[i])) {
        fairValueIdx = i;
        break;
      }
    }
    if (fairValueIdx < 0) {
      for (let i = lowers.length - 1; i >= 1; i--) {
        if (i === deltaIdx || i === multipleIdx) continue;
        if (/(equity\s*value|fair)/i.test(lowers[i])) {
          fairValueIdx = i;
          break;
        }
      }
    }
    if (fairValueIdx < 0 && deltaIdx > 1 && deltaIdx - 1 !== multipleIdx) {
      fairValueIdx = deltaIdx - 1;
    }

    let assumptionsIdx = -1;
    for (let i = 1; i < lowers.length; i++) {
      if (i === deltaIdx || i === multipleIdx || i === fairValueIdx) continue;
      if (/(assunzion|ipotes|driver|crescita|margini)/i.test(lowers[i])) {
        assumptionsIdx = i;
        break;
      }
    }
    if (assumptionsIdx < 0 && lowers.length >= 5 && 1 !== multipleIdx && 1 !== fairValueIdx && 1 !== deltaIdx) {
      assumptionsIdx = 1;
    }

    return { headerLength: lowers.length, assumptionsIdx, multipleIdx, fairValueIdx, deltaIdx };
  }

  function extractStockSensitivityScenarios(markdownText) {
    const raw = String(markdownText || '');
    if (!raw) return null;
    const stripMdCell = (s) => String(s || '').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();
    let referenceLabel = 'Scarto %';
    let activeColMap = null;
    const rows = [];
    const seen = new Set();

    for (const rawLine of raw.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      if (/^#{1,6}\s+/.test(line)) {
        activeColMap = null;
        continue;
      }
      let cells = [];
      if (line.includes('|')) {
        cells = line.replace(/^\|/, '').replace(/\|$/, '').split('|').map(stripMdCell);
      } else if (line.includes('\t')) {
        cells = line.split('\t').map(stripMdCell);
      } else {
        continue;
      }
      if (cells.length < 3 || cells.every(c => /^:?-{2,}:?$/.test(c) || c === '')) continue;

      const firstLower = cells[0].toLowerCase();
      if (firstLower.includes('scenario') && cells.some(c => /scarto|delta|var|fair\s*value|vs\b/i.test(c))) {
        activeColMap = resolveSensitivityColumnMap(cells);
        if (activeColMap.deltaIdx >= 0 && cells[activeColMap.deltaIdx]) {
          referenceLabel = cells[activeColMap.deltaIdx];
        } else {
          const hdr = [...cells].reverse().find(c => /scarto|delta|vs\b/i.test(c));
          if (hdr) referenceLabel = hdr;
        }
        continue;
      }

      let key = null;
      if (/\bbear\b/i.test(firstLower)) key = 'BEAR';
      else if (/\bbase\b/i.test(firstLower)) key = 'BASE';
      else if (/\bbull\b/i.test(firstLower)) key = 'BULL';
      if (!key || seen.has(key)) continue;
      seen.add(key);

      let assumptions = '';
      let multiple = '';
      let fairValue = '';
      let delta = '';
      if (activeColMap && activeColMap.headerLength === cells.length) {
        assumptions = activeColMap.assumptionsIdx >= 0 ? (cells[activeColMap.assumptionsIdx] || '') : '';
        multiple = activeColMap.multipleIdx >= 0 ? (cells[activeColMap.multipleIdx] || '') : '';
        fairValue = activeColMap.fairValueIdx >= 0 ? (cells[activeColMap.fairValueIdx] || '') : '';
        delta = activeColMap.deltaIdx >= 0 ? (cells[activeColMap.deltaIdx] || '') : '';
      } else if (cells.length >= 5) {
        assumptions = cells[1];
        multiple = cells[2];
        fairValue = cells[cells.length - 2];
        delta = cells[cells.length - 1];
      } else if (cells.length === 4) {
        assumptions = cells[1];
        if (/^[\d.,]+x\b|^n\/d$/i.test(cells[1])) {
          multiple = cells[1];
          assumptions = '';
        }
        fairValue = cells[2];
        delta = cells[3];
      } else {
        fairValue = cells[1];
        delta = cells[2];
      }

      rows.push({
        key,
        label: cells[0],
        assumptions,
        multiple: multiple || '-',
        fairValue: fairValue || '-',
        delta: delta || '-'
      });
    }

    if (rows.length === 0) return null;
    const ord = { BEAR: 0, BASE: 1, BULL: 2 };
    rows.sort((a, b) => (ord[a.key] ?? 9) - (ord[b.key] ?? 9));
    return { referenceLabel, rows };
  }

  function formatCompactMultiple(rawMultiple) {
    const str = String(rawMultiple || '').trim();
    if (!str || /^n\/d$/i.test(str) || str === '-') return '-';
    const multMatch = str.match(/(\d+(?:[.,]\d+)?)\s*x\b/i);
    if (multMatch) {
      const cleanNum = multMatch[1].replace(/[.,]0+$/, '');
      return `${cleanNum}x`;
    }
    const pctMatch = str.match(/(\d+(?:[.,]\d+)?)\s*%/);
    if (pctMatch) {
      const cleanNum = pctMatch[1].replace(/[.,]0+$/, '');
      return `${cleanNum}%`;
    }
    return str.length > 8 ? `${str.slice(0, 8)}…` : str;
  }

  function formatCompactDelta(rawDelta) {
    const str = String(rawDelta || '').trim();
    if (!str || /^n\/d$/i.test(str) || str === '-') return '-';
    const normalized = str
      .replace(/[\u2212\u2013\u2014\u2012\u2010\u2011]/g, '-')
      .replace(/[≈~]/g, '');
    const signedPct = normalized.match(/([+-]\s*\d+(?:[.,]\d+)?\s*%)/);
    if (signedPct) return signedPct[1].replace(/\s+/g, '');
    const plainPct = normalized.match(/(\d+(?:[.,]\d+)?\s*%)/);
    if (plainPct) return plainPct[1].replace(/\s+/g, '');
    return normalized;
  }

  function formatCompactStockDate(dateStr) {
    if (!dateStr) return '-';
    try {
      const d = new Date(String(dateStr).replace(' ', 'T'));
      if (isNaN(d.getTime())) return String(dateStr).slice(0, 10);
      const dd = String(d.getDate()).padStart(2, '0');
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const yyyy = d.getFullYear();
      return `${dd}/${mm}/${yyyy}`;
    } catch (_) {
      return String(dateStr).slice(0, 10);
    }
  }

  const COMPACT_VERDICT_ABBR = {
    'STRONG BUY': 'SBUY',
    BUY: 'BUY',
    ACCUMULATE: 'ACC',
    HOLD: 'HOLD',
    WATCHLIST: 'WATCH',
    SELL: 'SELL'
  };

  function getCompactVerdictBadge(verdict) {
    if (!verdict) return '';
    const key = String(verdict).trim().toUpperCase();
    const abbr = COMPACT_VERDICT_ABBR[key] || key.slice(0, 5);
    const meta = STOCK_VERDICT_META[key] || {
      cls: 'bg-gray-100 text-gray-800 dark:bg-white/10 dark:text-gray-200 border-gray-300 dark:border-white/20'
    };
    return `<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-mono font-extrabold leading-none tracking-tight border shrink-0 ${meta.cls}" title="Rating: ${escapeHtml(key)}">${escapeHtml(abbr)}</span>`;
  }

  function formatCompactSensitivityRowsHtml(matrix, bodyRowsHtml) {
    const refLabel = String(matrix?.referenceLabel || 'Scarto')
      .replace(/^Scarto\s+vs\s+/i, 'vs ')
      .trim() || 'Scarto';

    return `
      <table class="w-full text-[10px] font-mono border-collapse leading-tight">
        <thead>
          <tr class="border-b border-gray-200/70 dark:border-white/10 text-gray-400 uppercase text-[9px] bg-gray-50/70 dark:bg-white/[0.02]">
            <th class="text-center px-1.5 py-0.5 font-semibold" title="Scenario (↓ Bear, = Base, ↑ Bull)">Sc.</th>
            <th class="text-right px-1.5 py-0.5 font-semibold">Mult.</th>
            <th class="text-right px-1.5 py-0.5 font-semibold">Fair Value</th>
            <th class="text-right px-1.5 py-0.5 font-semibold">${escapeHtml(refLabel)}</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-gray-100 dark:divide-white/5">
          ${bodyRowsHtml}
        </tbody>
      </table>
    `;
  }

  function renderCompactSensitivityMatrix(matrix) {
    if (!matrix || !Array.isArray(matrix.rows) || matrix.rows.length === 0) return '';

    const keyMeta = {
      BEAR: { icon: '↓', cls: 'text-rose-600 dark:text-rose-400' },
      BASE: { icon: '=', cls: 'text-amber-600 dark:text-amber-400' },
      BULL: { icon: '↑', cls: 'text-emerald-600 dark:text-emerald-400' }
    };

    const bodyHtml = matrix.rows.map(row => {
      const meta = keyMeta[row.key] || { icon: row.label?.slice(0, 1) || '-', cls: 'text-gray-700 dark:text-gray-300' };
      const deltaStr = formatCompactDelta(row.delta);
      const isPos = deltaStr.startsWith('+');
      const isNeg = deltaStr.startsWith('-');
      const deltaCls = isPos
        ? 'text-emerald-600 dark:text-emerald-400 font-bold'
        : (isNeg ? 'text-rose-600 dark:text-rose-400 font-bold' : 'text-gray-600 dark:text-gray-300 font-semibold');
      const compactMult = formatCompactMultiple(row.multiple);
      const tooltipText = row.assumptions ? `${row.label}: ${row.assumptions}` : row.label;

      return `
        <tr class="hover:bg-gray-50/70 dark:hover:bg-white/[0.02]" title="${escapeHtml(tooltipText)}">
          <td class="px-1.5 py-0.5 text-center font-extrabold text-[11px] leading-tight whitespace-nowrap ${meta.cls}">${meta.icon}</td>
          <td class="px-1.5 py-0.5 text-right text-gray-500 dark:text-gray-400 whitespace-nowrap">${escapeHtml(compactMult)}</td>
          <td class="px-1.5 py-0.5 text-right font-bold text-gray-900 dark:text-white whitespace-nowrap">${escapeHtml(row.fairValue || '-')}</td>
          <td class="px-1.5 py-0.5 text-right whitespace-nowrap ${deltaCls}">${escapeHtml(deltaStr)}</td>
        </tr>
      `;
    }).join('');

    return `
      <div class="stock-history-sensitivity-wrap w-full overflow-x-auto bg-white/90 dark:bg-[#111114]">
        ${formatCompactSensitivityRowsHtml(matrix, bodyHtml)}
      </div>
    `;
  }

  function formatCompactLlmName(modelStr) {
    const raw = String(modelStr || '-').trim();
    const parts = raw.split('/');
    return parts.length > 1 ? parts.slice(1).join('/') : raw;
  }

  function renderReservedBatchTableCard(resItem) {
    const rawDt = resItem.created_at || resItem.scheduled_for;
    const shortDt = formatCompactStockDate(rawDt);
    const fullDt = formatReportDate(rawDt);
    const shortLlm = formatCompactLlmName(resItem.model);
    const pxNum = Number(resItem.currentPrice);
    const curSym = resItem.currency === 'EUR' ? '€' : '$';
    const refLabel = (pxNum && isFinite(pxNum))
      ? `vs ${curSym} ${pxNum.toLocaleString('it-IT', { maximumFractionDigits: 2 })}`
      : 'Scarto %';
    const isLive = resItem.reservationType === 'LIVE';
    const isBatch = resItem.reservationType === 'BATCH';
    const isRunning = isLive || String(resItem.status || '').toUpperCase() === 'RUNNING';
    const pctVal = isLive ? Math.min(100, Math.max(5, Number(resItem.progressPct) || 20)) : (isRunning ? 55 : 0);
    const shortStatus = isLive
      ? `⚙️ ${Math.round(pctVal)}%`
      : (isRunning ? '⚙️ IN CORSO' : (isBatch ? '⏳ BATCH' : '⏳ CODA'));
    const batchRef = resItem.externalBatchId ? `${resItem.externalBatchId}` : (resItem.batchJobId ? `Batch #${resItem.batchJobId}` : (resItem.scheduleId ? `Coda #${resItem.scheduleId}` : 'Live'));
    const progressLine = isLive
      ? (resItem.progressText || 'Analisi AI in corso...')
      : (isRunning ? 'Elaborazione in corso in background...' : `📦 Prenotata • ${batchRef}`);

    const cardBorder = isRunning
      ? 'border-violet-500/60 bg-violet-50/40 dark:bg-violet-950/15 hover:border-violet-500'
      : 'border-dashed border-amber-500/50 bg-amber-50/30 dark:bg-amber-950/10 hover:border-amber-500';
    const hdrBg = isRunning
      ? 'bg-violet-100/70 dark:bg-violet-950/40 border-violet-500/20'
      : 'bg-amber-100/60 dark:bg-amber-950/30 border-amber-500/20';
    const hdrTxt = isRunning ? 'text-violet-900 dark:text-violet-200' : 'text-amber-900 dark:text-amber-200';
    const llmTxt = isRunning ? 'text-violet-800 dark:text-violet-300' : 'text-amber-900/90 dark:text-amber-300';
    const badgeCls = isRunning
      ? 'bg-violet-600/20 text-violet-800 dark:text-violet-200 animate-pulse'
      : 'bg-amber-500/20 text-amber-800 dark:text-amber-200';
    const footerCls = isRunning
      ? 'bg-violet-50/80 dark:bg-violet-950/25 border-violet-500/15 text-violet-800 dark:text-violet-300'
      : 'bg-amber-50/80 dark:bg-amber-950/20 border-amber-500/15 text-amber-800 dark:text-amber-300';

    const emptyRows = ['↓', '=', '↑'].map(icon => `
      <tr class="text-gray-400/70 dark:text-gray-500/70">
        <td class="px-1.5 py-0.5 text-center font-extrabold text-[11px]">${icon}</td>
        <td class="px-1.5 py-0.5 text-right">—</td>
        <td class="px-1.5 py-0.5 text-right">—</td>
        <td class="px-1.5 py-0.5 text-right">—</td>
      </tr>
    `).join('');

    const promptVerPill = renderPromptVersionPill(resolvePromptVersionTag(resItem), { small: true });

    return `
      <div class="stock-history-reserved-card w-full sm:w-auto sm:min-w-[210px] sm:max-w-[260px] rounded-xl border ${cardBorder} transition overflow-hidden cursor-pointer flex flex-col" data-reservation-id="${escapeHtml(resItem.reservationId)}" title="Analisi in corso / prenotata (${escapeHtml(batchRef)}) — clicca per i dettagli">
        <div class="px-2 py-1 ${hdrBg} border-b text-[10px] font-mono space-y-0.5">
          <div class="flex items-center justify-between gap-1.5">
            <span class="${hdrTxt} font-semibold whitespace-nowrap" title="${escapeHtml(fullDt)}">${escapeHtml(shortDt)}</span>
            <span class="live-progress-pct px-1.5 py-0.5 rounded ${badgeCls} text-[9px] font-extrabold leading-none whitespace-nowrap">${escapeHtml(shortStatus)}</span>
          </div>
          <div class="flex items-center justify-between gap-1">
            <div class="text-[9px] ${llmTxt} font-bold truncate" title="${escapeHtml(resItem.model || '-')}">
              🤖 ${escapeHtml(shortLlm)}
            </div>
            ${promptVerPill}
          </div>
        </div>
        <div class="stock-history-sensitivity-wrap w-full overflow-x-auto bg-white/70 dark:bg-[#111114]/80">
          ${formatCompactSensitivityRowsHtml({ referenceLabel: refLabel }, emptyRows)}
        </div>
        <div class="px-2 py-1 ${footerCls} border-t text-[9px] font-mono space-y-1">
          ${isRunning ? `<div class="w-full h-1 rounded-full bg-violet-500/20 overflow-hidden"><div class="live-progress-bar h-full bg-violet-600 dark:bg-violet-400 transition-all duration-500" style="width: ${pctVal}%"></div></div>` : ''}
          <div class="live-progress-text truncate">${escapeHtml(progressLine)}</div>
        </div>
      </div>
    `;
  }

  function formatUsdCost(val) {
    if (val === null || val === undefined || val === '' || isNaN(Number(val))) return 'N/D';
    const n = Number(val);
    if (n === 0) return '$0.00';
    if (Math.abs(n) < 1) return `$${n.toFixed(4)}`;
    return `$${n.toFixed(2)}`;
  }

  function getCompactOpenRouterCostBadge(usage) {
    if (!usage) return '';
    const costStr = formatUsdCost(usage.costUsd);
    if (usage.servedTier === 'free' || (usage.costUsd === 0 && String(usage.requestedModel || '').toLowerCase().endsWith(':free'))) {
      return `<span class="px-1 py-0.5 rounded bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 text-[8px] font-bold leading-none shrink-0" title="${escapeHtml(usage.discountNote || 'Modello Free')}">FREE</span>`;
    }
    const cls = usage.isDiscounted
      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
      : 'bg-amber-500/15 text-amber-800 dark:text-amber-300';
    const tag = usage.isDiscounted
      ? (usage.estimatedSavingsPct ? `-${usage.estimatedSavingsPct}%` : (usage.servedTier === 'batch' ? 'BATCH' : 'FLEX'))
      : 'STD';
    const lbl = costStr !== 'N/D' ? `${costStr} · ${tag}` : tag;
    return `<span class="px-1 py-0.5 rounded ${cls} text-[8px] font-bold leading-none shrink-0 whitespace-nowrap" title="${escapeHtml(usage.discountNote || 'Costo OpenRouter')}">${escapeHtml(lbl)}</span>`;
  }

  function renderCompletedStockTableCard(r) {
    const shortDt = formatCompactStockDate(r.created_at);
    const fullDt = formatReportDate(r.created_at);
    const shortLlm = formatCompactLlmName(r.model);
    const costBadgeHtml = getCompactOpenRouterCostBadge(r.openrouterUsage);
    const promptVerPillHtml = renderPromptVersionPill(resolvePromptVersionTag(r), { small: true });
    const matrix = (r.sensitivityMatrix && Array.isArray(r.sensitivityMatrix.rows) && r.sensitivityMatrix.rows.length > 0)
      ? r.sensitivityMatrix
      : extractStockSensitivityScenarios(r.content);
    const matrixHtml = matrix
      ? renderCompactSensitivityMatrix(matrix)
      : `
        <div class="p-2 text-[10px] font-mono text-gray-500 dark:text-gray-400">
          ${escapeHtml(r.verdict_summary || 'Clicca per aprire il report completo.')}
        </div>
      `;

    return `
      <div class="stock-history-analysis-card group w-full sm:w-auto sm:min-w-[210px] sm:max-w-[260px] rounded-xl border border-gray-200/80 dark:border-white/10 bg-white dark:bg-[#111114] hover:border-violet-500/50 hover:shadow-sm transition overflow-hidden cursor-pointer flex flex-col" data-report-id="${r.id}" title="Clicca sulla tabella per aprire il dettaglio completo dell'analisi">
        <div class="px-2 py-1 bg-gray-50/90 dark:bg-white/[0.03] border-b border-gray-200/70 dark:border-white/10 text-[10px] font-mono space-y-0.5">
          <div class="flex items-center justify-between gap-1.5">
            <span class="text-gray-700 dark:text-gray-200 font-semibold whitespace-nowrap" title="${escapeHtml(fullDt)}">${escapeHtml(shortDt)}</span>
            <div class="flex items-center space-x-1 shrink-0">
              ${getCompactVerdictBadge(r.verdict)}
              <button type="button" class="btn-complete-stock-pdf p-0.5 rounded hover:bg-indigo-100 dark:hover:bg-indigo-950/50 text-indigo-600 dark:text-indigo-300 text-[10px] leading-none cursor-pointer" data-report-id="${r.id}" title="Report Completo PDF (Input + Fonti + Prompt + Analisi IA)">📄</button>
              ${resolveAiAdvisorSectionMode() !== 'asset' ? `<button type="button" class="btn-recall-stock-analysis p-0.5 rounded hover:bg-violet-100 dark:hover:bg-violet-950/50 text-violet-600 dark:text-violet-300 text-[10px] leading-none cursor-pointer" data-report-id="${r.id}" title="Richiama in chat">💬</button>` : ''}
              <button type="button" class="btn-delete-stock-analysis p-0.5 rounded hover:bg-rose-100 dark:hover:bg-rose-950/40 text-rose-500 text-[10px] leading-none cursor-pointer" data-report-id="${r.id}" title="Elimina analisi">🗑️</button>
            </div>
          </div>
          <div class="flex items-center justify-between gap-1">
            <div class="text-[9px] text-violet-700 dark:text-violet-300 font-bold truncate" title="${escapeHtml(r.model || '-')}">
              🤖 ${escapeHtml(shortLlm)}
            </div>
            <div class="flex items-center gap-1 shrink-0">
              ${promptVerPillHtml}
              ${costBadgeHtml}
            </div>
          </div>
        </div>
        ${matrixHtml}
      </div>
    `;
  }

  function renderStockAnalysesHistory(reports = [], reservedItems = []) {
    const listEl = document.getElementById('stockAnalysesHistoryList');
    const countEl = document.getElementById('stockAnalysesHistoryCount');
    const totalCount = (reports?.length || 0) + (reservedItems?.length || 0);
    if (countEl) countEl.textContent = String(totalCount);
    if (!listEl) return;

    if (totalCount === 0) {
      listEl.innerHTML = `
        <div class="p-6 text-center rounded-xl border border-dashed border-gray-200 dark:border-white/10 space-y-1.5">
          <div class="text-2xl">🔎</div>
          <div class="text-xs font-bold text-gray-800 dark:text-gray-200">Nessuna analisi titolo trovata</div>
          <p class="text-[11px] font-mono text-gray-400">Esegui un'analisi dal selettore Watchlist in alto o modifica i filtri di ricerca.</p>
        </div>
      `;
      return;
    }

    // Group completed analyses and reserved batch items by asset ticker (allowing multiple analyses per asset)
    const groupsMap = new Map();
    const ensureGroup = (rawTicker, cat, titleHint) => {
      const t = String(rawTicker || 'TITOLO').trim().toUpperCase();
      if (!groupsMap.has(t)) {
        groupsMap.set(t, {
          ticker: t,
          equityCategory: cat ? String(cat).trim().toUpperCase() : '',
          titleHint: titleHint || `Analisi AI ${t}`,
          reserved: [],
          reports: []
        });
      }
      const g = groupsMap.get(t);
      if (!g.equityCategory && cat) g.equityCategory = String(cat).trim().toUpperCase();
      return g;
    };

    for (const resItem of (reservedItems || [])) {
      const g = ensureGroup(resItem.ticker, resItem.equity_category, `Analisi AI ${resItem.ticker}`);
      g.reserved.push(resItem);
    }

    for (const r of (reports || [])) {
      const t = r.ticker || (r.report_title || '').replace(/^Analisi AI\s+/i, '').split(/\s+/)[0] || 'TITOLO';
      const g = ensureGroup(t, r.equity_category, r.report_title);
      g.reports.push(r);
    }

    const groups = Array.from(groupsMap.values());
    listEl.innerHTML = groups.map(group => {
      const catMeta = group.equityCategory && WATCHLIST_STYLE_META[group.equityCategory]
        ? WATCHLIST_STYLE_META[group.equityCategory]
        : null;
      const latestReport = group.reports[0] || null;
      const countParts = [];
      if (group.reports.length > 0) countParts.push(`${group.reports.length} analisi`);
      if (group.reserved.length > 0) countParts.push(`${group.reserved.length} batch`);

      const cardsHtml = [
        ...group.reserved.map(renderReservedBatchTableCard),
        ...group.reports.map(renderCompletedStockTableCard)
      ].join('');

      return `
        <div class="p-3 sm:p-3.5 rounded-xl border border-gray-200/80 dark:border-white/10 bg-gray-50/50 dark:bg-white/[0.02] space-y-2.5" data-stock-ticker-group="${escapeHtml(group.ticker)}">
          <div class="flex items-center justify-between flex-wrap gap-2">
            <div class="flex items-center flex-wrap gap-1.5 min-w-0">
              <span class="px-2 py-0.5 rounded-md text-[11px] font-mono font-extrabold bg-gray-900 text-white dark:bg-white/15 dark:text-white">
                ${escapeHtml(group.ticker)}
              </span>
              ${latestReport ? getVerdictBadge(latestReport.verdict) : ''}
              ${catMeta ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border ${catMeta.cls}">${catMeta.icon} ${catMeta.label}</span>` : ''}
              <span class="px-2 py-0.5 rounded-full text-[10px] font-mono bg-gray-200/70 dark:bg-white/10 text-gray-700 dark:text-gray-300">
                ${escapeHtml(countParts.join(' + '))}
              </span>
            </div>
            <div class="flex items-center gap-2 flex-wrap">
              ${latestReport?.verdict_summary ? `<span class="text-[11px] text-gray-500 dark:text-gray-400 truncate max-w-md">${escapeHtml(latestReport.verdict_summary)}</span>` : ''}
              ${group.reports.length > 0 ? `
                <button type="button" class="btn-export-asset-pdf btn-pill px-2 py-0.5 rounded-md bg-white dark:bg-white/10 hover:bg-violet-50 dark:hover:bg-violet-950/50 text-[10px] font-mono font-semibold text-gray-700 dark:text-gray-200 border border-gray-200/80 dark:border-white/15 transition cursor-pointer inline-flex items-center space-x-1 shrink-0" data-ticker="${escapeHtml(group.ticker)}" title="Esporta tutte le analisi di ${escapeHtml(group.ticker)} in un unico file PDF">
                  <span>📄</span><span>Esporta PDF (${group.reports.length})</span>
                </button>
              ` : ''}
            </div>
          </div>
          <div class="flex flex-wrap gap-2 items-stretch">
            ${cardsHtml}
          </div>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('.stock-history-analysis-card').forEach(card => {
      card.addEventListener('click', () => openAiReportViewer(card.getAttribute('data-report-id')));
    });
    listEl.querySelectorAll('.stock-history-reserved-card').forEach(card => {
      card.addEventListener('click', () => openReservedBatchViewer(card.getAttribute('data-reservation-id')));
    });
    listEl.querySelectorAll('.btn-export-asset-pdf').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        exportAssetAnalysesToPdf(btn.getAttribute('data-ticker'));
      });
    });
    listEl.querySelectorAll('.btn-complete-stock-pdf').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        exportSingleStockReportPdf(btn.getAttribute('data-report-id'), { complete: true });
      });
    });
    listEl.querySelectorAll('.btn-recall-stock-analysis').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        recallStockAnalysisIntoChat(btn.getAttribute('data-report-id'));
      });
    });
    listEl.querySelectorAll('.btn-delete-stock-analysis').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        deleteAiReport(btn.getAttribute('data-report-id'));
      });
    });
  }

  const PROMPT_VERSION_CATEGORY_PREFIX = {
    GROWTH: 'Growth',
    VALUE: 'Value',
    FINANCIAL_SERVICES: 'FinancialServices',
    CICLICO: 'Ciclico',
    DIFENSIVO: 'Difensivo',
    GARP_QUALITY: 'GarpQuality'
  };

  function resolvePromptVersionTag(r) {
    if (!r || typeof r !== 'object') return null;
    if (r.prompt_version && String(r.prompt_version).trim()) return String(r.prompt_version).trim();
    if (r.promptVersion && String(r.promptVersion).trim()) return String(r.promptVersion).trim();
    if (r.inputSnapshot?.promptVersion && String(r.inputSnapshot.promptVersion).trim()) {
      return String(r.inputSnapshot.promptVersion).trim();
    }
    if (r.metadata) {
      try {
        const meta = typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata;
        const pv = meta?.promptVersion || meta?.inputSnapshot?.promptVersion;
        if (pv && String(pv).trim()) return String(pv).trim();
      } catch {}
    }
    const cat = String(r.equity_category || r.equityCategory || '').trim().toUpperCase();
    if (cat && PROMPT_VERSION_CATEGORY_PREFIX[cat]) {
      return `${PROMPT_VERSION_CATEGORY_PREFIX[cat]}_v1`;
    }
    return null;
  }

  function renderPromptVersionPill(versionTag, { print = false, small = false } = {}) {
    const tag = String(versionTag || '').trim();
    if (!tag) return '';
    if (print) {
      return `<span style="display:inline-block;padding:${small ? '1px 5px' : '2px 7px'};border-radius:999px;background:#f5f3ff;border:1px solid #c4b5fd;color:#5b21b6;font-size:${small ? '9px' : '10px'};font-weight:700;font-family:monospace;white-space:nowrap;">🏷️ ${escapeHtml(tag)}</span>`;
    }
    const sizeCls = small ? 'px-1.5 py-0.5 text-[8.5px]' : 'px-2 py-0.5 text-[10px]';
    return `<span class="inline-flex items-center ${sizeCls} rounded-full font-mono font-bold bg-violet-100 text-violet-800 dark:bg-violet-950/50 dark:text-violet-300 border border-violet-500/25 whitespace-nowrap leading-none" title="Versione Prompt Analisi Asset">🏷️ ${escapeHtml(tag)}</span>`;
  }

  function resolvePdfDataSourceTag(r, snap = null) {
    let resolvedSnap = snap || r?.inputSnapshot || null;
    if (!resolvedSnap && r?.metadata) {
      try {
        const meta = typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata;
        if (meta && meta.inputSnapshot) resolvedSnap = meta.inputSnapshot;
      } catch {}
    }
    const promptTxt = String(r?.prompt || '');
    const legendHasEdgar = Array.isArray(resolvedSnap?.sourcesLegend) && resolvedSnap.sourcesLegend.some(s => /SEC\s*EDGAR/i.test(String(s?.code || '')));
    const srcStr = String(resolvedSnap?.fundamentalsSource || '');
    const promptHasEdgar = /Fonte Contabile SEC EDGAR[^\n]*Campi GAAP:|Crescita Ricavi (?:FY|6M|Q) GAAP/i.test(promptTxt);
    const hasEdgar = resolvedSnap && Array.isArray(resolvedSnap.sourcesLegend)
      ? (legendHasEdgar || /SEC\s*EDGAR/i.test(srcStr))
      : (legendHasEdgar || /SEC\s*EDGAR/i.test(srcStr) || promptHasEdgar);

    let formTag = '';
    const formMatch = srcStr.match(/SEC EDGAR\s*\(([^)]+)\)/i)
      || promptTxt.match(/Fonte Contabile SEC EDGAR\s*\(([^)]+)\):\s*\*{0,2}Form\s+([A-Z0-9/-]+)/i);
    if (formMatch) {
      formTag = formMatch[2] ? `Form ${formMatch[2]} · ${formMatch[1]}` : formMatch[1];
    }

    if (hasEdgar) {
      return {
        hasEdgar: true,
        shortLabel: `🏛️ SEC EDGAR${formTag ? ` (${formTag})` : ''} + Yahoo Finance`,
        pillHtml: `<span style="display:inline-block;padding:2px 7px;border-radius:999px;background:#ecfdf5;border:1px solid #6ee7b7;color:#065f46;font-size:10px;font-weight:700;font-family:monospace;">🏛️ Fonti Dati: SEC EDGAR${escapeHtml(formTag ? ` (${formTag})` : '')} + Yahoo Finance (+ Finviz/DB)</span>`
      };
    }
    return {
      hasEdgar: false,
      shortLabel: '📊 Yahoo Finance (+ Finviz/DB)',
      pillHtml: `<span style="display:inline-block;padding:2px 7px;border-radius:999px;background:#f0f9ff;border:1px solid #7dd3fc;color:#075985;font-size:10px;font-weight:700;font-family:monospace;">📊 Fonti Dati: Yahoo Finance (+ Finviz/DB)</span>`
    };
  }

  function buildAssetAnalysesPdfHtml(ticker, reports = []) {
    const cleanTicker = String(ticker || 'TITOLO').trim().toUpperCase();
    const list = Array.isArray(reports) ? reports : [];
    const generatedAt = new Date().toLocaleString('it-IT', {
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'
    });
    const firstCat = String(list[0]?.equity_category || '').toUpperCase();
    const catLabel = WATCHLIST_STYLE_META[firstCat]?.label || firstCat || '-';
    const dossierSource = list.map(r => resolvePdfDataSourceTag(r)).find(t => t.hasEdgar) || resolvePdfDataSourceTag(list[0] || {});

    const summaryRowsHtml = list.map((r, idx) => {
      const m = (r.sensitivityMatrix && Array.isArray(r.sensitivityMatrix.rows) && r.sensitivityMatrix.rows.length > 0)
        ? r.sensitivityMatrix
        : extractStockSensitivityScenarios(r.content);
      const findRow = (k) => m?.rows?.find(x => x.key === k);
      const bear = findRow('BEAR');
      const base = findRow('BASE');
      const bull = findRow('BULL');
      const fmtCell = (row) => row ? `${escapeHtml(row.fairValue || '-')} (${escapeHtml(formatCompactDelta(row.delta))})` : '-';
      const llmLabel = `${r.model || '-'}${r.provider ? ` (${r.provider})` : ''}`;
      const promptVerPill = renderPromptVersionPill(resolvePromptVersionTag(r), { print: true, small: true });

      return `
        <tr>
          <td style="padding:5px 6px;border:1px solid #d1d5db;text-align:center;">#${idx + 1}</td>
          <td style="padding:5px 6px;border:1px solid #d1d5db;white-space:nowrap;">${escapeHtml(formatReportDate(r.created_at))}</td>
          <td style="padding:5px 6px;border:1px solid #d1d5db;">${escapeHtml(llmLabel)}</td>
          <td style="padding:5px 6px;border:1px solid #d1d5db;white-space:nowrap;">${promptVerPill || '-'}</td>
          <td style="padding:5px 6px;border:1px solid #d1d5db;font-weight:700;">${escapeHtml(r.verdict || '-')}</td>
          <td style="padding:5px 6px;border:1px solid #d1d5db;text-align:right;">${fmtCell(bear)}</td>
          <td style="padding:5px 6px;border:1px solid #d1d5db;text-align:right;">${fmtCell(base)}</td>
          <td style="padding:5px 6px;border:1px solid #d1d5db;text-align:right;">${fmtCell(bull)}</td>
        </tr>
      `;
    }).join('');

    const sectionsHtml = list.map((r, idx) => {
      const dtFull = formatReportDate(r.created_at);
      const llmFull = `${r.model || '-'}${r.provider ? ` (${r.provider})` : ''}`;
      const srcTag = resolvePdfDataSourceTag(r);
      const secPromptPill = renderPromptVersionPill(resolvePromptVersionTag(r), { print: true });
      const pageBreakStyle = idx > 0 ? 'page-break-before: always; break-before: page; padding-top: 4px;' : 'margin-top: 16px;';
      return `
        <article class="asset-pdf-analysis-section" style="${pageBreakStyle}">
          <div style="border:1px solid #cbd5e1;border-radius:8px;padding:10px 12px;background:#f8fafc;margin-bottom:12px;page-break-inside:avoid;break-inside:avoid;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;">
              <strong style="font-size:14px;color:#0f172a;">Analisi #${idx + 1} di ${list.length} — ${escapeHtml(r.report_title || `Analisi AI ${cleanTicker}`)}</strong>
              ${r.verdict ? `<span style="padding:2px 8px;border-radius:999px;border:1px solid #94a3b8;font-size:11px;font-weight:700;font-family:monospace;">${escapeHtml(r.verdict)}</span>` : ''}
            </div>
            <div style="font-size:11px;font-family:monospace;color:#334155;display:flex;flex-wrap:wrap;align-items:center;gap:14px;">
              <span><strong>Data / Ora:</strong> ${escapeHtml(dtFull)}</span>
              <span><strong>LLM utilizzato:</strong> ${escapeHtml(llmFull)}</span>
              ${r.equity_category ? `<span><strong>Categoria:</strong> ${escapeHtml(r.equity_category)}</span>` : ''}
              ${secPromptPill}
              ${srcTag.pillHtml}
            </div>
          </div>
          <div class="ai-markdown-body" style="font-size:12px;line-height:1.5;color:#111827;">
            ${renderMarkdown(r.content || '')}
          </div>
        </article>
      `;
    }).join('');

    return `
      <div style="font-family:system-ui,-apple-system,sans-serif;color:#111827;background:#ffffff;padding:8px;">
        <header style="border-bottom:2px solid #0f172a;padding-bottom:10px;margin-bottom:14px;">
          <div style="display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:8px;">
            <h1 style="font-size:20px;font-weight:800;margin:0;">FolioTrack AI • Dossier Analisi ${escapeHtml(cleanTicker)}</h1>
            <span style="font-size:11px;font-family:monospace;color:#475569;">Esportato il ${escapeHtml(generatedAt)}</span>
          </div>
          <div style="font-size:12px;font-family:monospace;color:#334155;margin-top:4px;display:flex;flex-wrap:wrap;align-items:center;gap:10px;">
            <span>Titolo: <strong>${escapeHtml(cleanTicker)}</strong> • Categoria: <strong>${escapeHtml(catLabel)}</strong> • Totale analisi incluse: <strong>${list.length}</strong></span>
            ${dossierSource.pillHtml}
          </div>
        </header>

        <section style="margin-bottom:16px;page-break-inside:avoid;break-inside:avoid;">
          <h2 style="font-size:13px;font-weight:700;text-transform:uppercase;margin:0 0 6px 0;color:#1e293b;">Riepilogo Comparativo Analisi (${list.length})</h2>
          <table style="width:100%;border-collapse:collapse;font-size:10px;font-family:monospace;">
            <thead>
              <tr style="background:#f1f5f9;">
                <th style="padding:5px 6px;border:1px solid #d1d5db;text-align:center;">#</th>
                <th style="padding:5px 6px;border:1px solid #d1d5db;text-align:left;">Data / Ora</th>
                <th style="padding:5px 6px;border:1px solid #d1d5db;text-align:left;">LLM utilizzato</th>
                <th style="padding:5px 6px;border:1px solid #d1d5db;text-align:left;">Prompt</th>
                <th style="padding:5px 6px;border:1px solid #d1d5db;text-align:left;">Rating</th>
                <th style="padding:5px 6px;border:1px solid #d1d5db;text-align:right;">Bear ↓</th>
                <th style="padding:5px 6px;border:1px solid #d1d5db;text-align:right;">Base =</th>
                <th style="padding:5px 6px;border:1px solid #d1d5db;text-align:right;">Bull ↑</th>
              </tr>
            </thead>
            <tbody>
              ${summaryRowsHtml}
            </tbody>
          </table>
        </section>

        ${sectionsHtml}

        <footer style="margin-top:18px;padding-top:8px;border-top:1px solid #e2e8f0;font-size:10px;font-family:monospace;color:#64748b;text-align:center;">
          FolioTrack AI Advisor • Documento generato il ${escapeHtml(generatedAt)} — Analisi a scopo informativo ed educativo, non costituisce consulenza finanziaria personalizzata.
        </footer>
      </div>
    `;
  }

  function ensureAssetPdfPrintStyle() {
    if (document.getElementById('foliotrack-asset-pdf-style')) return;
    const style = document.createElement('style');
    style.id = 'foliotrack-asset-pdf-style';
    style.textContent = `
      @media screen {
        #stockAssetPdfPrintContainer { display: none !important; }
      }
      @media print {
        @page { size: A4 portrait; margin: 10mm 12mm 12mm 12mm; }
        body.printing-stock-asset-pdf > *:not(#stockAssetPdfPrintContainer) {
          display: none !important;
        }
        body.printing-stock-asset-pdf #stockAssetPdfPrintContainer {
          display: block !important;
          position: static !important;
          width: 100% !important;
          background: #ffffff !important;
          color: #111827 !important;
          overflow: visible !important;
        }
        body.printing-stock-asset-pdf #stockAssetPdfPrintContainer table {
          width: 100% !important;
          border-collapse: collapse !important;
          page-break-inside: auto !important;
        }
        body.printing-stock-asset-pdf #stockAssetPdfPrintContainer tr {
          page-break-inside: avoid !important;
          break-inside: avoid !important;
        }
      }
    `;
    document.head.appendChild(style);
  }

  async function exportAssetAnalysesToPdf(ticker) {
    const cleanTicker = String(ticker || '').trim().toUpperCase();
    if (!cleanTicker) return;

    const matchesExactTicker = (r) => {
      const storedTicker = String(r?.ticker || '').trim().toUpperCase();
      if (storedTicker) return storedTicker === cleanTicker;
      const titleUpper = String(r?.report_title || '').trim().toUpperCase();
      const titleMatch = titleUpper.match(/^ANALISI\s+AI\s+([A-Z0-9._-]+)(?:\s|$|\()/);
      return Boolean(titleMatch && titleMatch[1] === cleanTicker);
    };

    let reports = [];
    try {
      const payload = await fetchAiReports(null, {
        reportType: 'WATCHLIST_STOCK_ANALYSIS',
        ticker: cleanTicker,
        includeMeta: true
      });
      if (Array.isArray(payload?.reports)) {
        reports = payload.reports.filter(matchesExactTicker);
      }
    } catch (_) {}

    if (reports.length === 0) {
      reports = cachedStockHistoryReports.filter(matchesExactTicker);
    }

    if (reports.length === 0) {
      showPromptFeedback(`Nessuna analisi completata disponibile da esportare per ${cleanTicker}.`, true);
      return;
    }

    ensureAssetPdfPrintStyle();
    let container = document.getElementById('stockAssetPdfPrintContainer');
    if (!container) {
      container = document.createElement('div');
      container.id = 'stockAssetPdfPrintContainer';
      document.body.appendChild(container);
    }
    container.innerHTML = buildAssetAnalysesPdfHtml(cleanTicker, reports);

    const prevTitle = document.title;
    const dateStamp = new Date().toISOString().slice(0, 10);
    document.title = `FolioTrack_Analisi_${cleanTicker}_${dateStamp}`;
    document.body.classList.add('printing-stock-asset-pdf');

    const cleanup = () => {
      document.body.classList.remove('printing-stock-asset-pdf');
      document.title = prevTitle;
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    setTimeout(cleanup, 15000);

    if (typeof window.print === 'function') {
      window.print();
    }
  }

  function extractInlinePromptInputSections(promptText) {
    const raw = String(promptText || '');
    if (!raw.trim()) return [];
    const stripMd = (s) => String(s || '').replace(/\*\*/g, '').replace(/`/g, '').replace(/\s+/g, ' ').trim();
    const inferSrc = (field, val) => {
      const fLow = field.toLowerCase();
      const vLow = val.toLowerCase();
      if (/finviz/i.test(vLow)) return 'Finviz (PEG) / yF';
      if (/peter lynch/i.test(vLow)) return 'Calc (da yF)';
      if (/watchlist|stop loss|take profit|alert utente|note tesi/i.test(fLow)) return 'DB (Watchlist Utente)';
      if (/sedute|storico disponibile/i.test(fLow)) return 'DB (asset_quotes da yF)';
      if (/performance|chiusure annuali|reazione post-trimestrale/i.test(fLow)) return 'DB (asset_quotes da yF) + Calc';
      if (/fcf|pfn|ev\/|p\/fcf|medie mobili|range 52|crescita|margini/i.test(fLow)) return 'yF + Calc';
      return 'yF (Yahoo Finance)';
    };
    const matchers = [
      { title: '1. Prezzo, Posizionamento & Contesto Tecnico', re: /####?\s*1\.\s*PREZZO[^\n]*\n([\s\S]*?)(?=\n####?\s*2\.|\n###\s|$)/i },
      { title: '2. Fondamentali, Multipli & Consenso', re: /####?\s*2\.\s*FONDAMENTALI[^\n]*\n([\s\S]*?)(?=\n####?\s*3\.|\n###\s|$)/i },
      { title: '3. Ultima Trimestrale', re: /####?\s*3\.\s*(?:ULTIMA TRIMESTRALE|ANDAMENTO RISPETTO)[^\n]*\n([\s\S]*?)(?=\n####?\s*4\.|\n###\s|$)/i },
      { title: '4. Storico Multi-Periodo & Bilanci Annuali', re: /####?\s*4\.\s*STORICO[^\n]*\n([\s\S]*?)(?=\n---\n|\n###\s|$)/i }
    ];
    const sections = [];
    for (const sm of matchers) {
      const m = raw.match(sm.re);
      if (!m || !m[1]) continue;
      const rows = [];
      for (const line of m[1].split(/\r?\n/)) {
        const t = line.trim();
        if (!t.startsWith('- ')) continue;
        const clean = stripMd(t.slice(2));
        const cIdx = clean.indexOf(':');
        if (cIdx > 0) {
          const field = clean.slice(0, cIdx).trim();
          const value = clean.slice(cIdx + 1).trim();
          if (field && value) rows.push({ field, value, source: inferSrc(field, value) });
        }
      }
      if (rows.length > 0) sections.push({ title: sm.title, rows });
    }
    return sections;
  }

  function buildSingleReportCompletePdfHtml(report, { includeInputsAndPrompt = true } = {}) {
    const r = report || {};
    const cleanTicker = String(r.ticker || (r.report_title || '').replace(/^Analisi AI\s+/i, '').split(/\s+/)[0] || 'ASSET').trim().toUpperCase();
    const generatedAt = new Date().toLocaleString('it-IT', {
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'
    });
    const reportDt = formatReportDate(r.created_at);
    const llmLabel = `${r.model || '-'}${r.provider ? ` (${r.provider})` : ''}`;
    const catKey = String(r.equity_category || '').toUpperCase();
    const catLabel = WATCHLIST_STYLE_META[catKey]?.label || catKey || '-';

    let snap = r.inputSnapshot || null;
    if (!snap && r.metadata) {
      try {
        const meta = typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata;
        if (meta && meta.inputSnapshot) snap = meta.inputSnapshot;
      } catch {}
    }
    if (!snap && r.prompt) {
      const fallbackSecs = extractInlinePromptInputSections(r.prompt);
      const hasEdgarPrompt = /Fonte Contabile SEC EDGAR[^\n]*Campi GAAP:|Crescita Ricavi (?:FY|6M|Q) GAAP/i.test(String(r.prompt || ''));
      if (fallbackSecs.length > 0) {
        snap = {
          generatedAt: reportDt,
          sourcesLegend: [
            { code: 'yF', label: 'Yahoo Finance (quotazioni live, fondamentali, trimestrali, bilanci, consenso analisti)' },
            ...(hasEdgarPrompt ? [{ code: 'SEC EDGAR', label: 'SEC EDGAR XBRL (edgartools — Form 10-K/10-Q/20-F)' }] : []),
            { code: 'Finviz', label: 'Finviz Quote (fallback consenso Wall Street per PEG Ratio)' },
            { code: 'DB', label: 'Database locale FolioTrack (serie storiche sedute, livelli Watchlist)' },
            { code: 'Calc', label: 'Metrica derivata/normalizzata localmente dai dati yF/DB' }
          ],
          sections: fallbackSecs
        };
      }
    }
    const sourceBadgeInfo = resolvePdfDataSourceTag(r, snap);
    const promptVerTag = resolvePromptVersionTag(r);
    const promptVerPillHtml = promptVerTag ? renderPromptVersionPill(promptVerTag, { print: true }) : '';

    const orU = r.openrouterUsage;
    const estDiscountedCost = (orU && orU.costUsd === null && orU.isDiscounted && orU.standardEstimatedCostUsd !== null)
      ? Number((Number(orU.standardEstimatedCostUsd) * (1 - ((Number(orU.estimatedSavingsPct) || 50) / 100))).toFixed(6))
      : null;
    const openrouterHtml = orU ? `
      <div style="margin-top:8px;padding:7px 10px;border-radius:6px;background:#eef2ff;border:1px solid #c7d2fe;font-size:10px;font-family:monospace;color:#1e1b4b;">
        <strong>OpenRouter Audit:</strong> Costo addebitato: <strong>${escapeHtml(formatUsdCost(orU.costUsd))}</strong>
        ${estDiscountedCost !== null ? ` (Stima scontata: ~${escapeHtml(formatUsdCost(estDiscountedCost))})` : ''}
        ${orU.standardEstimatedCostUsd !== null ? ` (Listino Std: ${escapeHtml(formatUsdCost(orU.standardEstimatedCostUsd))})` : ''}
        • Stato: <strong>${orU.isDiscounted ? `Sconto applicato (${escapeHtml(orU.servedTier || 'discounted')})` : `Tariffa Standard (${escapeHtml(orU.servedTier || 'standard')})`}</strong>
        ${orU.totalTokens ? ` • Token Tot: ${Number(orU.totalTokens).toLocaleString('it-IT')}` : ''}
        ${orU.upstreamProvider ? ` • Provider: ${escapeHtml(orU.upstreamProvider)}` : ''}
        ${orU.generationId ? ` • ID: ${escapeHtml(orU.generationId)}` : ''}
      </div>
    ` : '';

    const legendItems = (snap?.sourcesLegend && Array.isArray(snap.sourcesLegend))
      ? snap.sourcesLegend
      : [
          { code: 'yF', label: 'Yahoo Finance' },
          { code: 'Finviz', label: 'Finviz Quote (PEG fallback)' },
          { code: 'DB', label: 'Database FolioTrack (storico sedute & Watchlist)' },
          { code: 'Calc', label: 'Calcolato localmente dai dati yF/DB' }
        ];

    const inputsSectionHtml = includeInputsAndPrompt ? `
      <section style="margin-bottom:18px;">
        <h2 style="font-size:13px;font-weight:800;text-transform:uppercase;margin:0 0 6px 0;color:#0f172a;border-bottom:1.5px solid #cbd5e1;padding-bottom:4px;">
          1. Dati di Input &amp; Fonti di Provenienza
        </h2>
        <div style="font-size:9.5px;font-family:monospace;color:#334155;background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:6px 8px;margin-bottom:10px;">
          <strong>Legenda Fonti:</strong>
          ${legendItems.map(l => `<span style="margin-right:10px;"><strong>[${escapeHtml(l.code)}]</strong> ${escapeHtml(l.label)}</span>`).join(' ')}
        </div>
        ${snap && Array.isArray(snap.sections) && snap.sections.length > 0 ? snap.sections.map(sec => `
          <div style="margin-bottom:10px;page-break-inside:avoid;break-inside:avoid;">
            <h3 style="font-size:11px;font-weight:700;margin:0 0 4px 0;color:#1e293b;">${escapeHtml(sec.title)}</h3>
            <table style="width:100%;border-collapse:collapse;font-size:9.5px;font-family:monospace;">
              <thead>
                <tr style="background:#f1f5f9;">
                  <th style="padding:4px 6px;border:1px solid #cbd5e1;text-align:left;width:26%;">Parametro Input</th>
                  <th style="padding:4px 6px;border:1px solid #cbd5e1;text-align:left;width:54%;">Valore Snapshot</th>
                  <th style="padding:4px 6px;border:1px solid #cbd5e1;text-align:left;width:20%;">Fonte Dati</th>
                </tr>
              </thead>
              <tbody>
                ${(sec.rows || []).map(row => `
                  <tr>
                    <td style="padding:4px 6px;border:1px solid #cbd5e1;font-weight:700;vertical-align:top;">${escapeHtml(row.field)}</td>
                    <td style="padding:4px 6px;border:1px solid #cbd5e1;vertical-align:top;word-break:break-word;">${escapeHtml(row.value)}</td>
                    <td style="padding:4px 6px;border:1px solid #cbd5e1;vertical-align:top;font-weight:700;color:#3730a3;">${escapeHtml(row.source || 'yF')}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `).join('') : '<p style="font-size:11px;font-family:monospace;color:#64748b;">Dettagli snapshot input estratti dal prompt nella sezione successiva.</p>'}
      </section>

      <section style="margin-bottom:18px;page-break-before:always;break-before:page;">
        <h2 style="font-size:13px;font-weight:800;text-transform:uppercase;margin:0 0 6px 0;color:#0f172a;border-bottom:1.5px solid #cbd5e1;padding-bottom:4px;">
          2. Prompt IA Completo Inviato al Modello ${promptVerPillHtml}
        </h2>
        <pre style="white-space:pre-wrap;word-break:break-word;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:9px;line-height:1.42;background:#f8fafc;border:1px solid #cbd5e1;border-radius:6px;padding:10px;color:#0f172a;margin:0;">${escapeHtml(r.prompt || 'Prompt non archiviato per questo report.')}</pre>
      </section>
    ` : '';

    const outputHeadingNum = includeInputsAndPrompt ? '3. ' : '';
    const outputPageBreak = includeInputsAndPrompt ? 'page-break-before:always;break-before:page;' : '';
    const docTypeLabel = includeInputsAndPrompt
      ? 'Report Completo di Analisi IA (Dati di Input + Fonti + Prompt + Output IA)'
      : 'Report Standard di Analisi IA';

    return `
      <div style="font-family:system-ui,-apple-system,sans-serif;color:#111827;background:#ffffff;padding:8px;">
        <header style="border-bottom:2px solid #0f172a;padding-bottom:10px;margin-bottom:14px;">
          <div style="display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:8px;">
            <h1 style="font-size:18px;font-weight:800;margin:0;">FolioTrack AI • ${escapeHtml(r.report_title || `Analisi AI ${cleanTicker}`)}</h1>
            <span style="font-size:10px;font-family:monospace;color:#475569;">Esportato il ${escapeHtml(generatedAt)}</span>
          </div>
          <div style="font-size:11px;font-family:monospace;color:#334155;margin-top:4px;display:flex;flex-wrap:wrap;align-items:center;gap:12px;">
            <span><strong>Tipo:</strong> ${escapeHtml(docTypeLabel)}</span>
            <span><strong>Titolo:</strong> ${escapeHtml(cleanTicker)}</span>
            <span><strong>Categoria:</strong> ${escapeHtml(catLabel)}</span>
            <span><strong>Rating:</strong> ${escapeHtml(r.verdict || '-')}</span>
            <span><strong>Data Analisi:</strong> ${escapeHtml(reportDt)}</span>
            <span><strong>LLM:</strong> ${escapeHtml(llmLabel)}</span>
            ${promptVerPillHtml}
            ${sourceBadgeInfo.pillHtml}
          </div>
          ${openrouterHtml}
        </header>

        ${inputsSectionHtml}

        <section style="${outputPageBreak}">
          <h2 style="font-size:13px;font-weight:800;text-transform:uppercase;margin:0 0 8px 0;color:#0f172a;border-bottom:1.5px solid #cbd5e1;padding-bottom:4px;">
            ${outputHeadingNum}Output Completo dell'Analisi IA
          </h2>
          <div class="ai-markdown-body" style="font-size:11.5px;line-height:1.5;color:#111827;">
            ${renderMarkdown(r.content || '')}
          </div>
        </section>

        <footer style="margin-top:18px;padding-top:8px;border-top:1px solid #e2e8f0;font-size:10px;font-family:monospace;color:#64748b;text-align:center;">
          FolioTrack AI Advisor • Documento generato il ${escapeHtml(generatedAt)} — Scopo informativo ed educativo, non costituisce consulenza finanziaria personalizzata.
        </footer>
      </div>
    `;
  }

  async function exportSingleStockReportPdf(reportOrId, { complete = true } = {}) {
    let report = (typeof reportOrId === 'object' && reportOrId !== null) ? reportOrId : null;
    const reportId = report ? report.id : reportOrId;

    if (!report || !report.prompt || !report.content || (complete && !report.inputSnapshot)) {
      if (!reportId) return;
      try {
        const res = await fetch(`/api/ai/reports/${reportId}`);
        const data = await res.json();
        if (data.success && data.report) {
          report = data.report;
        }
      } catch (_) {}
    }

    if (!report) {
      showPromptFeedback('Impossibile caricare i dati completi del report per il PDF.', true);
      return;
    }

    ensureAssetPdfPrintStyle();
    let container = document.getElementById('stockAssetPdfPrintContainer');
    if (!container) {
      container = document.createElement('div');
      container.id = 'stockAssetPdfPrintContainer';
      document.body.appendChild(container);
    }
    container.innerHTML = buildSingleReportCompletePdfHtml(report, { includeInputsAndPrompt: complete });

    const prevTitle = document.title;
    const cleanTicker = String(report.ticker || 'REPORT').trim().toUpperCase();
    const dateStamp = new Date().toISOString().slice(0, 10);
    document.title = `FolioTrack_${complete ? 'Completo' : 'Standard'}_${cleanTicker}_${dateStamp}`;
    document.body.classList.add('printing-stock-asset-pdf');

    const cleanup = () => {
      document.body.classList.remove('printing-stock-asset-pdf');
      document.title = prevTitle;
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    setTimeout(cleanup, 15000);

    if (typeof window.print === 'function') {
      window.print();
    }
  }

  function openReservedBatchViewer(reservationId) {
    const resItem = getMergedReservedHistoryItems().find(x => String(x.reservationId) === String(reservationId));
    if (!resItem) return;

    currentViewedReport = null;
    const modal = document.getElementById('aiReportViewerModal');
    if (!modal) return;

    const titleEl = document.getElementById('viewerReportTitle');
    const dateEl = document.getElementById('viewerReportDate');
    const modelEl = document.getElementById('viewerReportModel');
    const portEl = document.getElementById('viewerReportPortfolio');
    const typeEl = document.getElementById('viewerReportTypeBadge');
    const verdictEl = document.getElementById('viewerReportVerdictBadge');
    const promptVerBadgeEl = document.getElementById('viewerReportPromptVersionBadge');
    const promptEl = document.getElementById('viewerReportPrompt');
    const contentEl = document.getElementById('viewerReportContent');

    const dtText = formatReportDate(resItem.created_at || resItem.scheduled_for);
    const promptVerTag = resolvePromptVersionTag(resItem);
    if (titleEl) titleEl.textContent = `Analisi Batch Prenotata — ${resItem.ticker}`;
    if (dateEl) dateEl.textContent = dtText;
    if (modelEl) modelEl.textContent = `${resItem.model || '-'} (${resItem.provider || 'openrouter'})`;
    if (portEl) portEl.textContent = `Watchlist (${resItem.ticker})`;
    if (typeEl) typeEl.innerHTML = '<span class="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300 border border-amber-500/20">📦 Batch Asincrona</span>';
    if (verdictEl) verdictEl.innerHTML = `<span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-amber-500/20 text-amber-800 dark:text-amber-200 border border-amber-500/30">⏳ ${escapeHtml(resItem.status || 'SUBMITTED')}</span>`;
    if (promptVerBadgeEl) promptVerBadgeEl.innerHTML = promptVerTag ? renderPromptVersionPill(promptVerTag) : '';
    if (promptEl) promptEl.textContent = resItem.prompt || 'Prompt preparato automaticamente al momento dell\'accodamento.';

    const mdDetail = [
      `### Prenotazione Analisi Batch in Corso`,
      ``,
      `- **Titolo:** ${resItem.ticker}${resItem.equity_category ? ` (${resItem.equity_category})` : ''}`,
      promptVerTag ? `- **Versione Prompt:** \`${promptVerTag}\`` : null,
      `- **Stato Batch:** \`${resItem.status || 'SUBMITTED'}\``,
      `- **Modello LLM:** \`${resItem.model || '-'}\` (${resItem.provider || '-'})`,
      `- **Richiesta il:** ${dtText}`,
      resItem.externalBatchId ? `- **OpenRouter Batch ID:** \`${resItem.externalBatchId}\`` : null,
      resItem.batchJobId ? `- **Job Locale Batch:** #${resItem.batchJobId}` : null,
      resItem.scheduleId ? `- **Coda Schedulata:** #${resItem.scheduleId} (${resItem.frequency || 'ONCE'})` : null,
      resItem.currentPrice ? `- **Prezzo Snapshot alla prenotazione:** ${resItem.currency === 'EUR' ? '€' : '$'} ${resItem.currentPrice}` : null,
      ``,
      `> Questa analisi è stata prenotata in modalità asincrona Batch. Appena il provider completerà l'elaborazione (fino a 24h su OpenRouter Batch, o al termine della coda schedulata), la tabella nello Storico verrà popolata automaticamente con Fair Value, multipli, scarto % e rating operativo.`
    ].filter(Boolean).join('\n');

    if (contentEl) contentEl.innerHTML = renderMarkdown(mdDetail);
    modal.classList.remove('hidden');
  }

  async function recallStockAnalysisIntoChat(reportId) {
    if (resolveAiAdvisorSectionMode() === 'asset') {
      return openAiReportViewer(reportId);
    }
    try {
      let report = cachedStockHistoryReports.find(x => String(x.id) === String(reportId));
      if (!report || !report.content) {
        const res = await fetch(`/api/ai/reports/${reportId}`);
        const data = await res.json();
        if (!data.success || !data.report) {
          showPromptFeedback(data.error || 'Impossibile richiamare l\'analisi.', true);
          return;
        }
        report = data.report;
      }

      const tickerLabel = report.ticker || report.report_title || 'Titolo';
      const recallUserLabel = `📌 Richiamo analisi storicizzata — ${tickerLabel} (${formatReportDate(report.created_at)})`;
      appendUserMessage(recallUserLabel);
      appendModelMessage(report.content || '', {
        model: `${report.model || 'AI'} • ${tickerLabel} (Storico)`,
        verdict: report.verdict || null,
        verdictSummary: report.verdict_summary || null
      });

      chatHistory.push({ role: 'user', content: report.prompt || recallUserLabel });
      chatHistory.push({ role: 'model', content: report.content || '' });

      // Close modal if recalled from archive modal
      document.getElementById('aiReportsArchiveModal')?.classList.add('hidden');

      const thread = document.getElementById('aiChatThread');
      if (thread) {
        thread.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      if (report.ticker) {
        const sel = document.getElementById('watchlistStockSelect');
        if (sel && Array.from(sel.options).some(o => o.value === report.ticker)) {
          sel.value = report.ticker;
          updateWatchlistStyleBadgeForTicker(report.ticker);
        }
      }
      showPromptFeedback(`Analisi ${tickerLabel} richiamata in chat.`);
    } catch (err) {
      showPromptFeedback(`Errore richiamo analisi: ${err.message}`, true);
    }
  }

  async function loadStockAnalysesHistory() {
    const listEl = document.getElementById('stockAnalysesHistoryList');
    if (!listEl) return [];

    const q = document.getElementById('stockHistorySearchInput')?.value || '';
    const ticker = document.getElementById('stockHistoryTickerFilter')?.value || 'ALL';
    const equityCategory = document.getElementById('stockHistoryCategoryFilter')?.value || 'ALL';
    const verdict = document.getElementById('stockHistoryVerdictFilter')?.value || 'ALL';

    const payload = await fetchAiReports(null, {
      reportType: 'WATCHLIST_STOCK_ANALYSIS',
      ticker,
      equityCategory,
      verdict,
      q,
      includeMeta: true
    });

    const reports = Array.isArray(payload?.reports) ? payload.reports : [];
    const reservedItems = Array.isArray(payload?.reservedBatchAnalyses) ? payload.reservedBatchAnalyses : [];
    cachedStockHistoryReports = reports;
    cachedReservedBatchItems = reservedItems;
    if (Array.isArray(payload?.availableTickers)) {
      populateStockHistoryTickerFilter(payload.availableTickers);
    }
    renderStockAnalysesHistory(reports, getMergedReservedHistoryItems(reservedItems));

    clearTimeout(stockHistoryBatchPollTimer);
    if (reservedItems.length > 0) {
      stockHistoryBatchPollTimer = setTimeout(async () => {
        if (reservedItems.some(x => x.reservationType === 'BATCH')) {
          try { await fetch('/api/ai/watchlist-batches/poll', { method: 'POST' }); } catch {}
        }
        loadStockAnalysesHistory();
      }, 20000);
    }

    return reports;
  }

  function initStockHistoryHandlers() {
    const searchEl = document.getElementById('stockHistorySearchInput');
    const tickerEl = document.getElementById('stockHistoryTickerFilter');
    const catEl = document.getElementById('stockHistoryCategoryFilter');
    const verdictEl = document.getElementById('stockHistoryVerdictFilter');
    const refreshBtn = document.getElementById('btnRefreshStockHistory');
    const clearBtn = document.getElementById('btnClearStockHistoryFilters');

    let searchTimer = null;
    searchEl?.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => loadStockAnalysesHistory(), 220);
    });
    tickerEl?.addEventListener('change', loadStockAnalysesHistory);
    catEl?.addEventListener('change', loadStockAnalysesHistory);
    verdictEl?.addEventListener('change', loadStockAnalysesHistory);
    refreshBtn?.addEventListener('click', loadStockAnalysesHistory);
    clearBtn?.addEventListener('click', () => {
      if (searchEl) searchEl.value = '';
      if (tickerEl) tickerEl.value = 'ALL';
      if (catEl) catEl.value = 'ALL';
      if (verdictEl) verdictEl.value = 'ALL';
      loadStockAnalysesHistory();
    });
  }

  async function loadSavedReportsCount() {
    try {
      const reports = await fetchAiReports();
      const count = reports.length;
      document.querySelectorAll('#savedReportsCount, #savedAiReportsCountReportsPage, #mSavedAiReportsCount, .savedReportsCountBadge').forEach(el => {
        el.textContent = String(count);
      });
      return count;
    } catch (_) {
      return 0;
    }
  }

  function renderAiReportsTable(container, reports, isMobile = false) {
    if (!container) return;
    if (!reports || reports.length === 0) {
      container.innerHTML = `
        <div class="p-8 text-center space-y-2">
          <div class="text-3xl">📜</div>
          <div class="text-sm font-bold text-gray-900 dark:text-white">Nessun report IA archiviato</div>
          <p class="text-xs font-mono text-gray-400 max-w-sm mx-auto">
            I report settimanali e le analisi generate con l'AI Advisor verranno salvati automaticamente qui in ordine cronologico con data/ora, titolo e modello LLM utilizzato.
          </p>
        </div>
      `;
      return;
    }

    container.innerHTML = `
      <div class="space-y-3">
        <!-- List Toolbar: count & toggle expand/collapse all -->
        <div class="flex items-center justify-between pb-2 px-1 border-b border-gray-100 dark:border-white/5 select-none">
          <div class="flex items-center space-x-2 text-xs font-mono text-gray-500">
            <span>📜</span>
            <span><strong class="text-gray-900 dark:text-white">${reports.length}</strong> report in archivio</span>
            <span class="text-gray-300 dark:text-white/10">•</span>
            <span class="text-[11px] text-gray-400">Clicca su una voce per espanderla o comprimerla</span>
          </div>
          <button type="button" class="btn-toggle-all-reports text-[11px] font-mono text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 font-semibold cursor-pointer">
            Espandi tutti
          </button>
        </div>

        <!-- Collapsible Reports List -->
        <div class="space-y-2.5" id="reportsAccordionContainer">
          ${reports.map(r => `
            <details class="report-accordion group signature-card p-0 overflow-hidden border border-gray-200/80 dark:border-white/10 bg-white dark:bg-[#18181b] transition-all hover:border-emerald-500/40">
              <!-- Summary: Initially COLLAPSED showing ONLY Data/Ora, Titolo del Report, LLM Usato -->
              <summary class="list-none [&::-webkit-details-marker]:hidden cursor-pointer p-3 sm:px-4 sm:py-3.5 flex items-center justify-between gap-3 select-none hover:bg-gray-50/80 dark:hover:bg-white/[0.03] transition">
                <div class="flex items-center space-x-2.5 sm:space-x-3 min-w-0 flex-1">
                  <!-- 1. Data e Ora -->
                  <span class="text-xs font-mono text-gray-500 dark:text-gray-400 shrink-0 flex items-center space-x-1">
                    <svg class="w-3.5 h-3.5 text-emerald-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"/>
                    </svg>
                    <span>${formatReportDate(r.created_at)}</span>
                  </span>

                  <span class="text-gray-300 dark:text-white/10 hidden sm:inline">•</span>

                  <!-- 2. Titolo del Report + Verdetto -->
                  <div class="flex items-center space-x-2 min-w-0">
                    ${getVerdictBadge(r.verdict)}
                    <span class="text-xs sm:text-sm font-bold text-gray-900 dark:text-white truncate">
                      ${escapeHtml(r.report_title)}
                    </span>
                  </div>
                </div>

                <div class="flex items-center space-x-2 shrink-0">
                  <!-- 3. LLM Usato -->
                  <span class="px-2 py-0.5 rounded-lg text-[10px] sm:text-[11px] font-mono bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20 font-semibold truncate max-w-[130px] sm:max-w-[200px]" title="Modello LLM: ${escapeHtml(r.model)}">
                    🤖 ${escapeHtml(r.model)}
                  </span>

                  <!-- Expand/Collapse Chevron Indicator -->
                  <span class="w-5 h-5 rounded-md flex items-center justify-center text-gray-400 group-open:rotate-180 transition-transform duration-200">
                    <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"/>
                    </svg>
                  </span>
                </div>
              </summary>

              <!-- Expanded Details (Revealed on click) -->
              <div class="border-t border-gray-100 dark:border-white/5 p-4 sm:p-5 space-y-4 bg-gray-50/40 dark:bg-black/10">
                <!-- Meta Info & Action Buttons -->
                <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-gray-100 dark:border-white/5 text-xs font-mono">
                  <div class="flex items-center space-x-2 flex-wrap gap-y-1">
                    ${getReportTypeBadge(r.report_type, r.report_title)}
                    ${getVerdictBadge(r.verdict)}
                    ${r.equity_category && WATCHLIST_STYLE_META[String(r.equity_category).toUpperCase()] ? `<span class="px-2 py-0.5 rounded text-[10px] font-mono font-bold border ${WATCHLIST_STYLE_META[String(r.equity_category).toUpperCase()].cls}">${WATCHLIST_STYLE_META[String(r.equity_category).toUpperCase()].icon} ${WATCHLIST_STYLE_META[String(r.equity_category).toUpperCase()].label}</span>` : ''}
                    <span class="px-2 py-0.5 rounded bg-gray-100 dark:bg-white/5 text-[10px] text-gray-600 dark:text-gray-300">
                      💼 ${escapeHtml(r.portfolio_name || 'Tutti i portafogli')}
                    </span>
                    <span class="px-2 py-0.5 rounded bg-gray-100 dark:bg-white/5 text-[10px] text-gray-600 dark:text-gray-300">
                      Gateway: ${escapeHtml(r.provider || 'AI')}
                    </span>
                  </div>

                  <div class="flex items-center space-x-1.5">
                    <button type="button" class="btn-recall-archive-report btn-pill px-2.5 py-1 text-[11px] bg-violet-600 hover:bg-violet-700 text-white font-semibold flex items-center space-x-1 transition cursor-pointer" data-report-id="${r.id}" title="Richiama in chat">
                      <span>💬 Richiama</span>
                    </button>
                    <button type="button" class="btn-copy-report-content btn-pill px-2.5 py-1 text-[11px] bg-white dark:bg-white/5 hover:bg-gray-100 dark:hover:bg-white/10 text-gray-700 dark:text-gray-200 border border-gray-200/60 dark:border-white/10 flex items-center space-x-1 transition cursor-pointer" data-report-id="${r.id}">
                      <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"/>
                      </svg>
                      <span class="copy-lbl">Copia</span>
                    </button>
                    <button type="button" class="btn-fullscreen-report btn-pill px-2.5 py-1 text-[11px] bg-white dark:bg-white/5 hover:bg-gray-100 dark:hover:bg-white/10 text-gray-700 dark:text-gray-200 border border-gray-200/60 dark:border-white/10 flex items-center space-x-1 transition cursor-pointer" data-report-id="${r.id}" title="Apri a schermo intero">
                      <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4"/>
                      </svg>
                      <span>Schermo Intero</span>
                    </button>
                    <button type="button" class="btn-delete-report btn-pill px-2.5 py-1 text-[11px] text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 border border-red-200 dark:border-red-900/30 flex items-center space-x-1 transition cursor-pointer" data-report-id="${r.id}" title="Elimina definitivamente">
                      <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/>
                      </svg>
                      <span>Elimina</span>
                    </button>
                  </div>
                </div>

                <!-- Prompt Inviato (se disponibile) -->
                ${r.prompt ? `
                  <details class="text-[11px] border border-gray-200/60 dark:border-white/5 rounded-xl p-2.5 bg-white dark:bg-[#151518]">
                    <summary class="font-mono text-gray-500 cursor-pointer select-none flex items-center justify-between">
                      <span>📝 Prompt inviato all'AI</span>
                      <span class="text-xs text-gray-400">▾</span>
                    </summary>
                    <div class="mt-2 font-mono text-gray-700 dark:text-gray-300 whitespace-pre-wrap text-[10px] pt-1.5 border-t border-gray-100 dark:border-white/5 leading-relaxed">
                      ${escapeHtml(r.prompt)}
                    </div>
                  </details>
                ` : ''}

                <!-- Contenuto del Report Formattato in Markdown -->
                <div class="signature-card p-4 sm:p-5 bg-white dark:bg-[#18181b] border border-gray-200/80 dark:border-white/10 text-xs text-gray-800 dark:text-gray-100 leading-relaxed space-y-3 ai-markdown-body">
                  ${renderMarkdown(r.content || r.preview || '')}
                </div>
              </div>
            </details>
          `).join('')}
        </div>
      </div>
    `;

    // Attach listeners
    const toggleAllBtn = container.querySelector('.btn-toggle-all-reports');
    if (toggleAllBtn) {
      toggleAllBtn.addEventListener('click', () => {
        const items = container.querySelectorAll('.report-accordion');
        const anyClosed = Array.from(items).some(it => !it.open);
        items.forEach(it => { it.open = anyClosed; });
        toggleAllBtn.textContent = anyClosed ? 'Comprimi tutti' : 'Espandi tutti';
      });
    }

    // Copy Content
    container.querySelectorAll('.btn-copy-report-content').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.getAttribute('data-report-id');
        const report = reports.find(x => String(x.id) === String(id));
        if (!report || !report.content) return;
        navigator.clipboard.writeText(report.content).then(() => {
          const lbl = btn.querySelector('.copy-lbl') || btn;
          const orig = lbl.textContent;
          lbl.textContent = 'Copiato!';
          setTimeout(() => { lbl.textContent = orig; }, 2000);
        });
      });
    });

    // Fullscreen / Modal Viewer
    container.querySelectorAll('.btn-fullscreen-report, .btn-view-report').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.getAttribute('data-report-id');
        if (id) openAiReportViewer(id);
      });
    });

    // Recall in chat
    container.querySelectorAll('.btn-recall-archive-report').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.getAttribute('data-report-id');
        if (id) recallStockAnalysisIntoChat(id);
      });
    });

    // Delete
    container.querySelectorAll('.btn-delete-report').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.getAttribute('data-report-id');
        if (id) deleteAiReport(id);
      });
    });
  }

  function renderViewerOpenRouterTelemetry(report) {
    const box = document.getElementById('viewerOpenRouterTelemetryBox');
    if (!box) return;

    const u = report?.openrouterUsage;
    if (!u && String(report?.provider || '').toLowerCase() !== 'openrouter') {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }

    if (!u) {
      box.classList.remove('hidden');
      box.innerHTML = `<div class="text-gray-500 dark:text-gray-400">🌐 Analisi OpenRouter legacy — dettagli telemetria/costi non presenti per questo report storico.</div>`;
      return;
    }

    const tierBadge = u.isDiscounted
      ? `<span class="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 font-bold">✅ Sconto Applicato (${escapeHtml(u.servedTier || 'discounted')})</span>`
      : `<span class="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30 font-bold">⚠️ Tariffa Standard (${escapeHtml(u.servedTier || 'standard')})</span>`;

    const realCost = formatUsdCost(u.costUsd);
    const stdCost = formatUsdCost(u.standardEstimatedCostUsd);
    const savCost = (u.estimatedSavingsUsd !== null && u.estimatedSavingsUsd !== undefined && Number(u.estimatedSavingsUsd) > 0)
      ? `-${formatUsdCost(u.estimatedSavingsUsd)}${u.estimatedSavingsPct ? ` (-${u.estimatedSavingsPct}%)` : ''}`
      : '—';

    const txId = u.id || u.transactionId || null;
    const tokSummary = [
      u.promptTokens !== null && u.promptTokens !== undefined ? `In: ${Number(u.promptTokens).toLocaleString('it-IT')}` : null,
      u.completionTokens !== null && u.completionTokens !== undefined ? `Out: ${Number(u.completionTokens).toLocaleString('it-IT')}` : null,
      u.reasoningTokens !== null && u.reasoningTokens !== undefined ? `Reas: ${Number(u.reasoningTokens).toLocaleString('it-IT')}` : null,
      u.totalTokens !== null && u.totalTokens !== undefined ? `Tot: ${Number(u.totalTokens).toLocaleString('it-IT')}` : null
    ].filter(Boolean).join(' • ') || 'N/D';

    box.classList.remove('hidden');
    box.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center flex-wrap gap-1.5">
          <span class="font-bold text-indigo-800 dark:text-indigo-200">🌐 Costo &amp; Verifica Sconto OpenRouter</span>
          ${tierBadge}
        </div>
        ${txId && u.generationId ? `<button id="btnVerifyViewerOpenRouterTx" type="button" data-tx-id="${escapeHtml(String(txId))}" class="px-2 py-0.5 rounded bg-white dark:bg-white/10 hover:bg-indigo-100 dark:hover:bg-indigo-950/60 border border-indigo-500/30 text-[10px] font-semibold text-indigo-700 dark:text-indigo-300 cursor-pointer">🔄 Verifica su OpenRouter</button>` : ''}
      </div>
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[10px]">
        <div><span class="text-gray-400">Costo Addebitato:</span> <strong class="text-gray-900 dark:text-white">${escapeHtml(realCost)}</strong></div>
        <div><span class="text-gray-400">Stima Listino Std:</span> <strong>${escapeHtml(stdCost)}</strong></div>
        <div><span class="text-gray-400">Risparmio Stimato:</span> <strong class="text-emerald-600 dark:text-emerald-400">${escapeHtml(savCost)}</strong></div>
        <div><span class="text-gray-400">Upstream Provider:</span> <strong>${escapeHtml(u.upstreamProvider || 'Auto')}</strong></div>
      </div>
      <div class="text-[10px] text-gray-600 dark:text-gray-300 flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <span>Modello: <code>${escapeHtml(u.requestedModel || '-')}</code> → <code>${escapeHtml(u.servedModel || '-')}</code> • Token: ${escapeHtml(tokSummary)}</span>
        ${u.generationId ? `<span class="text-gray-400">ID: <code>${escapeHtml(u.generationId)}</code></span>` : ''}
      </div>
      ${u.discountNote ? `<div class="text-[10px] text-indigo-700 dark:text-indigo-300">${escapeHtml(u.discountNote)}</div>` : ''}
    `;

    document.getElementById('btnVerifyViewerOpenRouterTx')?.addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      btn.disabled = true;
      btn.textContent = '⏳ Verifica...';
      try {
        await verifyOpenRouterTransaction(txId);
        if (currentViewedReport?.id) await openAiReportViewer(currentViewedReport.id);
      } finally {
        btn.disabled = false;
      }
    });
  }

  function formatOpenRouterDiscountBadge(tx) {
    if (String(tx.status || '').toUpperCase() === 'FAILED') {
      return `<span class="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30 font-bold" title="${escapeHtml(tx.errorMessage || 'Errore')}">❌ ERRORE</span>`;
    }
    if (tx.servedTier === 'free' || (tx.costUsd === 0 && String(tx.requestedModel || '').toLowerCase().endsWith(':free'))) {
      return `<span class="px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border border-cyan-500/30 font-bold" title="${escapeHtml(tx.discountNote || '')}">🆓 FREE</span>`;
    }
    if (tx.isDiscounted) {
      const lbl = tx.servedTier === 'batch' ? '📦 Batch -50%' : `✅ ${tx.servedTier || 'Sconto'}`;
      return `<span class="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 font-bold" title="${escapeHtml(tx.discountNote || '')}">${escapeHtml(lbl)}</span>`;
    }
    return `<span class="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30 font-bold" title="${escapeHtml(tx.discountNote || '')}">⚠️ Standard</span>`;
  }

  function renderOpenRouterMonitor(data) {
    if (!data || !data.success) return;
    const acct = data.account || {};
    const keyInfo = acct.keyInfo || {};
    const credInfo = acct.creditsInfo || {};
    const summary = data.summary || {};
    const txs = Array.isArray(data.transactions) ? data.transactions : [];

    const remVal = credInfo.creditsRemainingUsd ?? keyInfo.limitRemainingUsd ?? null;
    const remBadge = document.getElementById('orMonRemainingBadge');
    const todayBadge = document.getElementById('orMonTodayBadge');
    const ratioBadge = document.getElementById('orMonDiscountRatioBadge');
    const savBadge = document.getElementById('orMonSavingsBadge');

    if (remBadge) {
      remBadge.textContent = acct.configured === false
        ? 'Chiave non config.'
        : (remVal !== null ? `Residuo: ${formatUsdCost(remVal)}` : (keyInfo.limitUsd === null && keyInfo.usageTotalUsd !== undefined ? `Usato Key: ${formatUsdCost(keyInfo.usageTotalUsd)}` : 'Credito: N/D'));
    }
    if (todayBadge) {
      const dayVal = keyInfo.usageDailyUsd !== null && keyInfo.usageDailyUsd !== undefined ? keyInfo.usageDailyUsd : summary.todayCostUsd;
      todayBadge.textContent = `Oggi: ${formatUsdCost(dayVal)}`;
    }
    if (ratioBadge) {
      const disc = Number(summary.discountedCount || 0);
      const std = Number(summary.standardCount || 0);
      ratioBadge.textContent = `Scontate: ${disc} • Std: ${std}`;
      ratioBadge.className = std > 0 && disc === 0
        ? 'px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-amber-100/90 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-500/30'
        : 'px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-100/80 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border border-emerald-500/25';
    }
    if (savBadge) {
      savBadge.textContent = `Risparmio: ${formatUsdCost(summary.totalSavingsUsd || 0)}`;
    }

    const gridEl = document.getElementById('openrouterAccountCardsGrid');
    if (gridEl) {
      const acctCards = [
        {
          lbl: 'Saldo / Limite Chiave',
          val: credInfo.creditsRemainingUsd !== undefined && credInfo.creditsRemainingUsd !== null
            ? formatUsdCost(credInfo.creditsRemainingUsd)
            : (keyInfo.limitRemainingUsd !== undefined && keyInfo.limitRemainingUsd !== null ? formatUsdCost(keyInfo.limitRemainingUsd) : 'Illimitato / N/D'),
          sub: credInfo.totalCreditsUsd !== undefined && credInfo.totalCreditsUsd !== null
            ? `Acquistati ${formatUsdCost(credInfo.totalCreditsUsd)}`
            : (keyInfo.label || (acct.configured ? 'OpenRouter Key attiva' : 'Nessuna chiave'))
        },
        {
          lbl: 'Spesa Account OpenRouter',
          val: keyInfo.usageMonthlyUsd !== undefined && keyInfo.usageMonthlyUsd !== null
            ? `${formatUsdCost(keyInfo.usageMonthlyUsd)} / mese`
            : formatUsdCost(summary.totalCostUsd),
          sub: `Oggi: ${formatUsdCost(keyInfo.usageDailyUsd ?? summary.todayCostUsd)} • Tot: ${formatUsdCost(keyInfo.usageTotalUsd ?? summary.totalCostUsd)}`
        },
        {
          lbl: 'Elaborazioni Tracciate',
          val: `${summary.completedCount || 0} OK${summary.failedCount ? ` • ${summary.failedCount} err` : ''}`,
          sub: `✅ ${summary.discountedCount || 0} scontate • ⚠️ ${summary.standardCount || 0} standard`
        },
        {
          lbl: 'Token & Risparmio Sconti',
          val: `${Number(summary.totalTokens || 0).toLocaleString('it-IT')} tok`,
          sub: `Risparmio stimato: ${formatUsdCost(summary.totalSavingsUsd || 0)} (Reas: ${Number(summary.totalReasoningTokens || 0).toLocaleString('it-IT')})`
        }
      ];
      gridEl.innerHTML = acctCards.map(c => `
        <div class="p-2.5 rounded-xl bg-white/95 dark:bg-[#141416] border border-gray-200/70 dark:border-white/10 space-y-0.5">
          <div class="text-[9px] text-gray-400 uppercase">${escapeHtml(c.lbl)}</div>
          <div class="text-xs font-bold text-gray-900 dark:text-white truncate">${escapeHtml(c.val)}</div>
          <div class="text-[9px] text-gray-500 dark:text-gray-400 truncate">${escapeHtml(c.sub)}</div>
        </div>
      `).join('');
    }

    const txContainer = document.getElementById('openrouterTransactionsContainer');
    if (txContainer) {
      if (txs.length === 0) {
        txContainer.innerHTML = `<div class="p-3 text-[11px] font-mono text-gray-400">Nessuna transazione OpenRouter registrata finora. Esegui un'analisi con un modello OpenRouter per monitorare costo, provider e sconto effettivo.</div>`;
      } else {
        txContainer.innerHTML = `
          <table class="w-full text-left border-collapse text-[10px] font-mono">
            <thead class="bg-gray-50 dark:bg-white/[0.04] text-gray-500 dark:text-gray-400 sticky top-0 border-b border-gray-200/70 dark:border-white/10">
              <tr>
                <th class="px-2.5 py-1.5">Data/Ora</th>
                <th class="px-2.5 py-1.5">Asset / Tipo</th>
                <th class="px-2.5 py-1.5">Modello &amp; Provider</th>
                <th class="px-2.5 py-1.5">Sconto / Tier</th>
                <th class="px-2.5 py-1.5 text-right">Token</th>
                <th class="px-2.5 py-1.5 text-right">Costo (vs Std)</th>
                <th class="px-2.5 py-1.5 text-right">Azioni</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-gray-100 dark:divide-white/5">
              ${txs.map(tx => {
                const tok = tx.totalTokens !== null ? `${Number(tx.totalTokens).toLocaleString('it-IT')}` : '-';
                const costStr = formatUsdCost(tx.costUsd);
                const stdStr = tx.standardEstimatedCostUsd !== null ? `vs ${formatUsdCost(tx.standardEstimatedCostUsd)}` : '';
                const savStr = (tx.estimatedSavingsUsd && tx.estimatedSavingsUsd > 0) ? `(-${formatUsdCost(tx.estimatedSavingsUsd)})` : '';
                const opLabel = tx.operationType === 'STOCK_BATCH' ? 'Batch' : (tx.operationType === 'STOCK_SCHEDULE' ? 'Coda' : 'Live');
                return `
                  <tr class="hover:bg-gray-50/80 dark:hover:bg-white/[0.02]">
                    <td class="px-2.5 py-1.5 whitespace-nowrap text-gray-500 dark:text-gray-400">${escapeHtml(formatCompactStockDate(tx.createdAt))}</td>
                    <td class="px-2.5 py-1.5 whitespace-nowrap font-bold text-gray-900 dark:text-white">${escapeHtml(tx.ticker || '-')} <span class="font-normal text-gray-400">(${escapeHtml(opLabel)})</span></td>
                    <td class="px-2.5 py-1.5 max-w-[190px]">
                      <div class="truncate text-gray-900 dark:text-gray-100 font-semibold" title="${escapeHtml(`${tx.requestedModel} -> ${tx.servedModel}`)}">${escapeHtml(formatCompactLlmName(tx.servedModel || tx.requestedModel))}</div>
                      <div class="text-[9px] text-gray-400 truncate">${escapeHtml(tx.upstreamProvider || 'Auto')}${tx.generationId ? ` • ${escapeHtml(tx.generationId.slice(0, 12))}` : ''}</div>
                    </td>
                    <td class="px-2.5 py-1.5">
                      ${formatOpenRouterDiscountBadge(tx)}
                      ${tx.discountNote ? `<div class="text-[9px] text-gray-500 dark:text-gray-400 truncate max-w-[180px]" title="${escapeHtml(tx.discountNote)}">${escapeHtml(tx.discountNote)}</div>` : ''}
                    </td>
                    <td class="px-2.5 py-1.5 text-right whitespace-nowrap text-gray-700 dark:text-gray-300" title="Prompt: ${tx.promptTokens ?? '-'} / Output: ${tx.completionTokens ?? '-'} / Reasoning: ${tx.reasoningTokens ?? '-'}">${escapeHtml(tok)}</td>
                    <td class="px-2.5 py-1.5 text-right whitespace-nowrap">
                      <div class="font-bold text-gray-900 dark:text-white">${escapeHtml(costStr)}</div>
                      ${stdStr ? `<div class="text-[9px] text-emerald-600 dark:text-emerald-400">${escapeHtml(`${stdStr} ${savStr}`.trim())}</div>` : ''}
                    </td>
                    <td class="px-2.5 py-1.5 text-right whitespace-nowrap space-x-1">
                      ${tx.generationId ? `<button type="button" class="btn-verify-or-tx px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/40 hover:bg-indigo-100 text-indigo-700 dark:text-indigo-300 border border-indigo-500/25 cursor-pointer" data-tx-id="${tx.id}" title="Verifica su OpenRouter">🔄</button>` : ''}
                      ${tx.reportId ? `<button type="button" class="btn-open-or-report px-1.5 py-0.5 rounded bg-gray-100 dark:bg-white/10 hover:bg-gray-200 text-gray-700 dark:text-gray-200 cursor-pointer" data-report-id="${tx.reportId}" title="Apri report">👁️</button>` : ''}
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        `;

        txContainer.querySelectorAll('.btn-verify-or-tx').forEach(btn => {
          btn.addEventListener('click', () => verifyOpenRouterTransaction(btn.getAttribute('data-tx-id')));
        });
        txContainer.querySelectorAll('.btn-open-or-report').forEach(btn => {
          btn.addEventListener('click', () => openAiReportViewer(btn.getAttribute('data-report-id')));
        });
      }
    }
  }

  async function loadOpenRouterMonitor({ refresh = false } = {}) {
    if (!document.getElementById('openrouterMonitorSection')) return null;
    try {
      const res = await fetch(`/api/ai/openrouter/monitor${refresh ? '?refresh=1' : ''}`);
      const data = await res.json();
      if (data.success) {
        renderOpenRouterMonitor(data);
      }
      return data;
    } catch (err) {
      console.warn('[OpenRouter Monitor] Errore caricamento:', err);
      return null;
    }
  }

  async function verifyOpenRouterTransaction(txId) {
    if (!txId) return null;
    try {
      const res = await fetch(`/api/ai/openrouter/transactions/${txId}/verify`, { method: 'POST' });
      const data = await res.json();
      await loadOpenRouterMonitor({ refresh: true });
      await loadStockAnalysesHistory();
      return data;
    } catch (err) {
      console.warn('[OpenRouter Monitor] Errore verifica transazione:', err);
      return null;
    }
  }

  async function verifyPendingOpenRouterTransactions() {
    const btn = document.getElementById('btnVerifyPendingOpenRouter');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ Verifica...';
    }
    try {
      const res = await fetch('/api/ai/openrouter/verify-pending', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: 15 })
      });
      await res.json();
      await loadOpenRouterMonitor({ refresh: true });
      await loadStockAnalysesHistory();
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '🔍 Verifica Costi';
      }
    }
  }

  function initOpenRouterMonitorHandlers() {
    const toggleBtn = document.getElementById('btnToggleOpenRouterMonitor');
    const bodyEl = document.getElementById('openrouterMonitorBody');
    const chevEl = document.getElementById('openrouterMonitorChevron');
    toggleBtn?.addEventListener('click', () => {
      if (!bodyEl) return;
      const nowHidden = bodyEl.classList.toggle('hidden');
      if (chevEl) chevEl.textContent = nowHidden ? '▸' : '▾';
    });
    document.getElementById('btnRefreshOpenRouterMonitor')?.addEventListener('click', () => loadOpenRouterMonitor({ refresh: true }));
    document.getElementById('btnVerifyPendingOpenRouter')?.addEventListener('click', verifyPendingOpenRouterTransactions);
  }

  async function openAiReportViewer(reportId) {
    try {
      const res = await fetch(`/api/ai/reports/${reportId}`);
      const data = await res.json();
      if (!data.success || !data.report) {
        alert(data.error || 'Impossibile caricare il report.');
        return;
      }

      currentViewedReport = data.report;
      const r = data.report;

      const modal = document.getElementById('aiReportViewerModal');
      if (!modal) {
        console.warn('aiReportViewerModal non presente nel DOM');
        return;
      }

      const titleEl = document.getElementById('viewerReportTitle');
      const dateEl = document.getElementById('viewerReportDate');
      const modelEl = document.getElementById('viewerReportModel');
      const portEl = document.getElementById('viewerReportPortfolio');
      const typeEl = document.getElementById('viewerReportTypeBadge');
      const verdictEl = document.getElementById('viewerReportVerdictBadge');
      const promptVerBadgeEl = document.getElementById('viewerReportPromptVersionBadge');
      const promptEl = document.getElementById('viewerReportPrompt');
      const contentEl = document.getElementById('viewerReportContent');

      if (titleEl) titleEl.textContent = r.report_title || 'Report IA';
      if (dateEl) dateEl.textContent = formatReportDate(r.created_at);
      if (modelEl) modelEl.textContent = `${r.model} (${r.provider})`;
      if (portEl) portEl.textContent = r.portfolio_name || 'Tutti i portafogli';
      if (typeEl) typeEl.innerHTML = getReportTypeBadge(r.report_type, r.report_title);
      if (verdictEl) verdictEl.innerHTML = getVerdictBadge(r.verdict);
      if (promptVerBadgeEl) {
        const pvTag = resolvePromptVersionTag(r);
        promptVerBadgeEl.innerHTML = pvTag ? renderPromptVersionPill(pvTag) : '';
      }
      renderViewerOpenRouterTelemetry(r);
      if (promptEl) promptEl.textContent = r.prompt || '';
      if (contentEl) contentEl.innerHTML = renderMarkdown(r.content || '');

      modal.classList.remove('hidden');
    } catch (err) {
      alert('Errore caricamento report: ' + err.message);
    }
  }

  async function deleteAiReport(reportId) {
    if (!confirm('Sei sicuro di voler eliminare definitivamente questo report dall\'archivio?')) {
      return;
    }

    try {
      const res = await fetch(`/api/ai/reports/${reportId}`, { method: 'DELETE' });
      const data = await res.json();
      if (!data.success) {
        alert(data.error || 'Errore eliminazione report.');
        return;
      }

      // Close modal if deleted report was currently open
      const modal = document.getElementById('aiReportViewerModal');
      if (modal && currentViewedReport && String(currentViewedReport.id) === String(reportId)) {
        modal.classList.add('hidden');
        currentViewedReport = null;
      }

      await loadSavedReportsCount();
      await loadStockAnalysesHistory();
      await refreshActiveReportsList();
    } catch (err) {
      alert('Errore eliminazione: ' + err.message);
    }
  }

  async function refreshActiveReportsList() {
    const isMobile = window.innerWidth < 768 || !!document.getElementById('mobileArchiveReportsList');
    const container = document.getElementById('archiveReportsListContainer') || document.getElementById('mobileArchiveReportsList');
    if (container) {
      const pSel = document.getElementById('reportPortfolioSelect')?.value || 'all';
      const archiveFilters = {
        q: document.getElementById('archiveSearchInput')?.value || '',
        reportType: document.getElementById('archiveTypeFilter')?.value || 'ALL',
        verdict: document.getElementById('archiveVerdictFilter')?.value || 'ALL'
      };
      const reports = await fetchAiReports(pSel, archiveFilters);
      renderAiReportsTable(container, reports, isMobile);
    }

    // Also update reports page container if present
    const reportsPageContainer = document.getElementById('aiReportsContainerReportsPage');
    if (reportsPageContainer) {
      const pSel = document.getElementById('portfolioSelect')?.value || 'all';
      const reports = await fetchAiReports(pSel);
      renderAiReportsTable(reportsPageContainer, reports, false);
    }

    // Also update mobile reports page container if present
    const mReportsPageContainer = document.getElementById('mAiReportsContainer');
    if (mReportsPageContainer) {
      const pSel = document.getElementById('mobilePortfolioSelect')?.value || 'all';
      const reports = await fetchAiReports(pSel);
      renderAiReportsTable(mReportsPageContainer, reports, true);
    }
  }

  function initArchiveModalHandlers() {
    const archiveModal = document.getElementById('aiReportsArchiveModal');
    const openArchiveBtn = document.getElementById('btnOpenReportsArchive');
    const closeArchiveBtn = document.getElementById('btnCloseArchiveModal');
    const refreshArchiveBtn = document.getElementById('btnRefreshArchive');

    const showArchive = async () => {
      if (!archiveModal) return;
      archiveModal.classList.remove('hidden');
      await refreshActiveReportsList();
    };

    const hideArchive = () => {
      if (!archiveModal) return;
      archiveModal.classList.add('hidden');
    };

    openArchiveBtn?.addEventListener('click', showArchive);
    closeArchiveBtn?.addEventListener('click', hideArchive);
    refreshArchiveBtn?.addEventListener('click', refreshActiveReportsList);

    let archiveSearchTimer = null;
    document.getElementById('archiveSearchInput')?.addEventListener('input', () => {
      clearTimeout(archiveSearchTimer);
      archiveSearchTimer = setTimeout(() => refreshActiveReportsList(), 220);
    });
    document.getElementById('archiveTypeFilter')?.addEventListener('change', refreshActiveReportsList);
    document.getElementById('archiveVerdictFilter')?.addEventListener('change', refreshActiveReportsList);

    archiveModal?.addEventListener('click', (e) => {
      if (e.target === archiveModal) hideArchive();
    });

    // Viewer Modal Handlers
    const viewerModal = document.getElementById('aiReportViewerModal');
    const closeViewerTop = document.getElementById('viewerCloseBtnTop');
    const closeViewerBottom = document.getElementById('viewerCloseBtn');
    const copyViewerBtn = document.getElementById('viewerCopyBtn');
    const deleteViewerBtn = document.getElementById('viewerDeleteBtn');
    const printViewerBtn = document.getElementById('viewerPrintBtn');
    const completePdfViewerBtn = document.getElementById('viewerCompletePdfBtn');

    const hideViewer = () => {
      if (!viewerModal) return;
      viewerModal.classList.add('hidden');
    };

    closeViewerTop?.addEventListener('click', hideViewer);
    closeViewerBottom?.addEventListener('click', hideViewer);
    viewerModal?.addEventListener('click', (e) => {
      if (e.target === viewerModal) hideViewer();
    });

    copyViewerBtn?.addEventListener('click', () => {
      if (!currentViewedReport?.content) return;
      navigator.clipboard.writeText(currentViewedReport.content).then(() => {
        const span = copyViewerBtn.querySelector('span:last-child') || copyViewerBtn;
        const orig = span.textContent;
        span.textContent = 'Copiato!';
        setTimeout(() => { span.textContent = orig; }, 2000);
      });
    });

    deleteViewerBtn?.addEventListener('click', () => {
      if (currentViewedReport?.id) {
        deleteAiReport(currentViewedReport.id);
      }
    });

    printViewerBtn?.addEventListener('click', () => {
      if (currentViewedReport?.id) {
        exportSingleStockReportPdf(currentViewedReport, { complete: false });
      } else {
        window.print();
      }
    });

    completePdfViewerBtn?.addEventListener('click', () => {
      if (currentViewedReport?.id) {
        exportSingleStockReportPdf(currentViewedReport, { complete: true });
      }
    });
  }

  // ==========================================
  // AI KEY CONFIGURATION & MODAL CONTROLLER
  // ==========================================
  function initKeyModal() {
    const modal = document.getElementById('geminiKeyModal');
    const openBtn = document.getElementById('geminiKeyModalBtn');

    if (!modal) {
      if (openBtn && openBtn.tagName !== 'A') {
        openBtn.addEventListener('click', () => {
          window.location.href = '/settings#ai';
        });
      }
      return;
    }

    const closeBtn = document.getElementById('btnCloseKeyModal');
    const cancelBtn = document.getElementById('btnCancelKeyModal');
    const saveBtn = document.getElementById('btnSaveKeyModal');
    const toggleVisBtn = document.getElementById('toggleApiKeyVisibility');
    const input = document.getElementById('modalGeminiApiKeyInput');

    const showModal = () => {
      if (!modal) return;
      modal.classList.remove('hidden');
      if (input) input.focus();
    };

    const hideModal = () => {
      if (!modal) return;
      modal.classList.add('hidden');
    };

    openBtn?.addEventListener('click', showModal);
    closeBtn?.addEventListener('click', hideModal);
    cancelBtn?.addEventListener('click', hideModal);

    modal?.addEventListener('click', (e) => {
      if (e.target === modal) hideModal();
    });

    toggleVisBtn?.addEventListener('click', () => {
      if (!input) return;
      input.type = input.type === 'password' ? 'text' : 'password';
    });

    saveBtn?.addEventListener('click', async () => {
      const key = input?.value?.trim();
      if (!key) {
        alert('Inserisci una chiave API Gemini valida (inizia solitamente con AIzaSy...).');
        return;
      }

      saveBtn.disabled = true;
      saveBtn.textContent = 'Salvataggio...';

      try {
        const res = await fetch('/api/settings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ gemini_api_key: key })
        });
        const data = await res.json();
        if (data.success) {
          hideModal();
          await checkGeminiStatus();
          alert('Google Gemini API Key salvata con successo e cifrata sul database.');
        } else {
          alert('Errore salvataggio: ' + (data.error || 'Riprova.'));
        }
      } catch (err) {
        alert('Errore di comunicazione: ' + err.message);
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Salva Chiave';
      }
    });
  }

  // ==========================================
  // INITIALIZATION
  // ==========================================
  document.addEventListener('DOMContentLoaded', async () => {
    applyAiAdvisorSectionLayout();

    document.getElementById('btnCopyConsoleOutput')?.addEventListener('click', () => {
      const txt = lastConsoleRawOutput || document.getElementById('aiConsoleLogLines')?.textContent || '';
      if (!txt) return;
      navigator.clipboard.writeText(txt).then(() => {
        const btn = document.getElementById('btnCopyConsoleOutput');
        if (btn) {
          const orig = btn.textContent;
          btn.textContent = '✓ Copiato';
          setTimeout(() => { btn.textContent = orig; }, 1800);
        }
      }).catch(() => {});
    });
    document.getElementById('btnClearConsole')?.addEventListener('click', clearAiConsole);
    document.getElementById('btnCloseConsole')?.addEventListener('click', closeAiConsole);

    if (document.getElementById('goalCurrentAge')) {
      await loadSavedGoals();
    }

    document.getElementById('runSimulationBtn')?.addEventListener('click', runSimulation);
    document.getElementById('runAiBtn')?.addEventListener('click', runAiAnalysis);

    document.getElementById('saveGoalsBtn')?.addEventListener('click', async () => {
      const currentAge = parseInt(document.getElementById('goalCurrentAge')?.value, 10);
      const retirementAge = parseInt(document.getElementById('goalRetirementAge')?.value, 10);
      const monthlySavings = parseFloat(document.getElementById('goalMonthlySavings')?.value);
      const monthlyExpenses = parseFloat(document.getElementById('goalMonthlyExpenses')?.value);
      const expectedReturn = (parseFloat(document.getElementById('goalExpectedReturn')?.value) || 7) / 100;
      const volatility = (parseFloat(document.getElementById('goalVolatility')?.value) || 14) / 100;

      await fetch('/api/goals/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentAge, retirementAge, monthlySavings, monthlyExpenses, expectedReturn, volatility })
      });
      alert('Parametri previdenziali salvati con successo.');
    });

    if (document.getElementById('runSimulationBtn')) {
      setTimeout(runSimulation, 400);
    }

    // Interactive Chat Handlers
    document.getElementById('btnSendPrompt')?.addEventListener('click', () => sendAiChatPrompt());

    const promptInput = document.getElementById('aiPromptInput');
    if (promptInput) {
      promptInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          sendAiChatPrompt();
        }
      });

      // Auto-resize textarea
      promptInput.addEventListener('input', () => {
        promptInput.style.height = 'auto';
        promptInput.style.height = Math.min(promptInput.scrollHeight, 140) + 'px';
      });
    }

    // Prompt Chips (Quick Suggestions + User Custom Saved)
    initPromptChipsLogic();

    // Reset Chat
    document.getElementById('btnResetChat')?.addEventListener('click', resetChatHistory);

    // Save model choice
    document.getElementById('chatModelSelect')?.addEventListener('change', (e) => {
      localStorage.setItem('foliotrack_ai_chat_model', e.target.value);
      updateSendButtonLabel();
    });

    // Key Modal
    initKeyModal();

    // Archive Modal & Viewer Handlers
    initArchiveModalHandlers();
    loadSavedReportsCount();
    initStockHistoryHandlers();
    loadStockAnalysesHistory();
    initOpenRouterMonitorHandlers();
    loadOpenRouterMonitor({ refresh: resolveAiAdvisorSectionMode() === 'openrouter' });

    // Check Gemini API Status
    await checkGeminiStatus();
    updateSendButtonLabel();
    updateAiChatPortfolioLabel();

    // Watchlist Stock AI Analysis & Scheduler Controls
    initWatchlistScheduleUiHandlers();
    await loadConfiguredStockLlms();
    await loadWatchlistStocksForAi();
    await loadWatchlistSchedules();
    document.getElementById('watchlistLlmSelect')?.addEventListener('change', (e) => {
      localStorage.setItem('foliotrack_stock_analysis_llm', e.target.value);
      const schedSel = document.getElementById('scheduleLlmSelect');
      if (schedSel && e.target.value) schedSel.value = e.target.value;
      updateBatchLlmSupportUi(false);
    });
    document.getElementById('watchlistStockSelect')?.addEventListener('change', (e) => {
      updateWatchlistStyleBadgeForTicker(e.target.value);
      prepareWatchlistStockPrompt(e.target.value);
    });
    document.getElementById('btnRunWatchlistAnalysis')?.addEventListener('click', runWatchlistStockAnalysis);

    // Auto-trigger weekly report if passed in URL query (?prompt=weekly-report)
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('prompt') === 'weekly-report') {
      const weeklyBtn = document.querySelector('.weekly-report-chip');
      if (weeklyBtn) {
        setTimeout(() => weeklyBtn.click(), 200);
      }
    }
  });

  window.updateAiChatPortfolioLabel = updateAiChatPortfolioLabel;

  window.AiReportsController = {
    resolveAiAdvisorSectionMode,
    applyAiAdvisorSectionLayout,
    openAiConsole,
    logAiConsole,
    logAiConsoleSingleLine,
    setAiConsoleOutput,
    clearAiConsole,
    closeAiConsole,
    runSimulation,
    runAiAnalysis,
    sendAiChatPrompt,
    appendModelMessage,
    appendUserMessage,
    resetChatHistory,
    renderMarkdown,
    loadWatchlistStocksForAi,
    renderWatchlistStocksChecklist,
    getSelectedWatchlistTickers,
    submitSelectedBatchSchedule,
    loadConfiguredStockLlms,
    getSelectedStockLlm,
    isBatchSupportedClientLlm,
    updateBatchLlmSupportUi,
    prepareWatchlistStockPrompt,
    openWatchlistPromptPreviewModal,
    runWatchlistStockAnalysis,
    loadWatchlistSchedules,
    submitWatchlistSchedule,
    runWatchlistScheduleNow,
    processDueSchedulesNow,
    clearCompletedSchedules,
    getVerdictBadge,
    getCompactVerdictBadge,
    formatCompactStockDate,
    loadStockAnalysesHistory,
    renderStockAnalysesHistory,
    extractStockSensitivityScenarios,
    formatCompactMultiple,
    formatCompactDelta,
    renderCompactSensitivityMatrix,
    openReservedBatchViewer,
    buildAssetAnalysesPdfHtml,
    exportAssetAnalysesToPdf,
    buildSingleReportCompletePdfHtml,
    exportSingleStockReportPdf,
    resolvePromptVersionTag,
    renderPromptVersionPill,
    renderCompletedStockTableCard,
    renderReservedBatchTableCard,
    recallStockAnalysisIntoChat,
    fetchAiReports,
    loadSavedReportsCount,
    formatUsdCost,
    getCompactOpenRouterCostBadge,
    loadOpenRouterMonitor,
    renderOpenRouterMonitor,
    verifyOpenRouterTransaction,
    verifyPendingOpenRouterTransactions,
    renderAiReportsTable,
    openAiReportViewer,
    deleteAiReport,
    refreshActiveReportsList,
    getLastSimulation: () => lastSimulationData,
    getLastAiAnalysis: () => lastAiAnalysisData
  };
})();
