/**
 * FolioTrack AI Prompt Test Lab Controller (Desktop & Mobile)
 * Lets users test custom or preset stock analysis prompts (including self-contained HTML artifacts
 * and Markdown prompts) with optional live Yahoo Finance + SEC EDGAR snapshot injection.
 */
(function () {
  let presets = [];
  let savedPrompts = [];
  let watchlistStocks = [];
  let modelsMatrix = null;
  let lastRunResult = null;
  let currentOutputTab = 'preview';
  let activeTimerInterval = null;

  function escapeHtml(str) {
    if (str === undefined || str === null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderBasicMarkdown(md) {
    if (!md) return '';
    let html = escapeHtml(md);
    // Code blocks
    html = html.replace(/```(\w*)\n([\s\S]*?)```/g, (_, lang, code) =>
      `<pre class="p-3 rounded-xl bg-gray-900 text-gray-100 text-[11px] font-mono overflow-x-auto my-2"><code>${code.trim()}</code></pre>`
    );
    // Headings
    html = html.replace(/^####\s+(.+)$/gm, '<h4 class="text-sm font-bold text-gray-900 dark:text-white mt-4 mb-1.5">$1</h4>');
    html = html.replace(/^###\s+(.+)$/gm, '<h3 class="text-base font-bold text-gray-900 dark:text-white mt-4 mb-2">$1</h3>');
    html = html.replace(/^##\s+(.+)$/gm, '<h2 class="text-lg font-bold text-gray-900 dark:text-white mt-5 mb-2 border-b border-gray-200 dark:border-white/10 pb-1">$1</h2>');
    html = html.replace(/^#\s+(.+)$/gm, '<h1 class="text-xl font-bold text-gray-900 dark:text-white mt-5 mb-2">$1</h1>');
    // Markdown tables
    html = html.replace(/(?:^\|.+\|\s*\n)+/gm, (block) => {
      const rows = block.trim().split('\n').filter(Boolean);
      if (rows.length < 2) return block;
      const parseCells = (r) => r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
      const headers = parseCells(rows[0]);
      const isSep = /^[\s|:-]+$/.test(rows[1]);
      const bodyStart = isSep ? 2 : 1;
      const thead = `<thead><tr>${headers.map(h => `<th class="px-2.5 py-1.5 text-left text-[11px] font-mono uppercase bg-gray-100 dark:bg-white/5 border-b border-gray-200 dark:border-white/10">${h}</th>`).join('')}</tr></thead>`;
      const tbody = `<tbody>${rows.slice(bodyStart).map(r => {
        const cells = parseCells(r);
        return `<tr class="border-b border-gray-100 dark:border-white/5">${cells.map(c => `<td class="px-2.5 py-1.5 text-xs">${c}</td>`).join('')}</tr>`;
      }).join('')}</tbody>`;
      return `<div class="overflow-x-auto my-3 rounded-xl border border-gray-200 dark:border-white/10"><table class="w-full border-collapse">${thead}${tbody}</table></div>`;
    });
    // Bold, italic, inline code
    html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong class="font-semibold text-gray-900 dark:text-white">$1</strong>');
    html = html.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
    html = html.replace(/`([^`\n]+)`/g, '<code class="px-1 py-0.5 rounded bg-gray-100 dark:bg-white/10 font-mono text-[11px]">$1</code>');
    // Lists
    html = html.replace(/^\s*[-*•]\s+(.+)$/gm, '<li class="ml-4 list-disc text-xs leading-relaxed my-0.5">$1</li>');
    html = html.replace(/(<li[\s\S]*?<\/li>\n?)+/g, (m) => `<ul class="my-2 space-y-0.5">${m}</ul>`);
    // Paragraphs / line breaks
    html = html.replace(/\n{2,}/g, '</p><p class="text-xs leading-relaxed my-2 text-gray-700 dark:text-gray-300">');
    html = html.replace(/\n/g, '<br>');
    return `<div class="prose-sm max-w-none text-xs leading-relaxed text-gray-700 dark:text-gray-300"><p class="text-xs leading-relaxed my-2 text-gray-700 dark:text-gray-300">${html}</p></div>`;
  }

  function buildSandboxedArtifactDocument(fragmentHtml) {
    const isDark = document.documentElement.classList.contains('dark');
    const hostVars = isDark
      ? `--color-text-primary:#f3f4f6;--color-text-secondary:#9ca3af;--color-background-primary:#18181b;--color-background-secondary:#27272a;--color-border-primary:rgba(255,255,255,0.22);--color-border-secondary:rgba(255,255,255,0.14);--color-border-tertiary:rgba(255,255,255,0.09);`
      : `--color-text-primary:#111827;--color-text-secondary:#6b7280;--color-background-primary:#ffffff;--color-background-secondary:#f8fafc;--color-border-primary:rgba(15,23,42,0.25);--color-border-secondary:rgba(15,23,42,0.14);--color-border-tertiary:rgba(15,23,42,0.08);`;

    // If the model emitted a full HTML document, inject theme vars & resize notifier
    const hasDocRoot = /<!doctype|<html[\s>]/i.test(fragmentHtml);
    const resizeScript = `
      <script>
        if (typeof window.show !== 'function') {
          window.show = function(idx) {
            var btns = document.querySelectorAll('.tab-btn');
            var panels = document.querySelectorAll('.panel');
            for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('active', i === idx);
            for (var j = 0; j < panels.length; j++) panels[j].classList.toggle('on', j === idx);
          };
        }
        function notifyHeight() {
          try {
            var h = Math.max(document.documentElement.scrollHeight || 0, document.body ? document.body.scrollHeight : 0);
            window.parent.postMessage({ type: 'foliotrack-pt-resize', height: h + 24 }, '*');
          } catch (e) {}
        }
        window.addEventListener('load', notifyHeight);
        document.addEventListener('click', function() { setTimeout(notifyHeight, 30); });
        if (typeof ResizeObserver !== 'undefined') {
          try { new ResizeObserver(notifyHeight).observe(document.documentElement); } catch (e) {}
        }
        setTimeout(notifyHeight, 80);
      <\/script>
    `;

    if (hasDocRoot) {
      return `${fragmentHtml}\n${resizeScript}`;
    }

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    :root {
      --font-sans: 'Inter', system-ui, -apple-system, sans-serif;
      ${hostVars}
    }
    html, body {
      margin: 0;
      padding: 12px;
      background: ${isDark ? '#111114' : '#f9fafb'};
      color: var(--color-text-primary);
      font-family: var(--font-sans);
    }
  </style>
</head>
<body>
  ${fragmentHtml}
  ${resizeScript}
</body>
</html>`;
  }

  function showToast(msg, isError = false) {
    const box = document.getElementById('ptStatusAlert');
    if (!box) return;
    box.className = isError
      ? 'p-3 rounded-xl text-xs font-mono bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/40'
      : 'p-3 rounded-xl text-xs font-mono bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/40';
    box.textContent = msg;
    box.classList.remove('hidden');
  }

  function hideToast() {
    const box = document.getElementById('ptStatusAlert');
    if (box) box.classList.add('hidden');
  }

  function renderPresetOptions(selectedId = null) {
    const sel = document.getElementById('ptPresetSelect');
    if (!sel) return;

    const builtinOpts = presets.map(p =>
      `<option value="preset:${escapeHtml(p.id)}">${escapeHtml(p.name)} [${escapeHtml(p.badge || 'Preset')}]</option>`
    ).join('');

    const savedOpts = savedPrompts.length > 0
      ? `<optgroup label="I miei Prompt Salvati">${savedPrompts.map(s =>
          `<option value="saved:${escapeHtml(s.id)}">${escapeHtml(s.name)} (Salvato)</option>`
        ).join('')}</optgroup>`
      : '';

    sel.innerHTML = `<optgroup label="Prompt di Esempio">${builtinOpts}</optgroup>${savedOpts}`;
    if (selectedId && sel.querySelector(`option[value="${selectedId}"]`)) {
      sel.value = selectedId;
    } else if (presets.length > 0) {
      sel.value = `preset:${presets[0].id}`;
    }
    updateDeleteSavedButton();
  }

  function updateDeleteSavedButton() {
    const sel = document.getElementById('ptPresetSelect');
    const delBtn = document.getElementById('ptDeleteSavedBtn');
    if (!sel || !delBtn) return;
    const isSaved = String(sel.value || '').startsWith('saved:');
    delBtn.classList.toggle('hidden', !isSaved);
  }

  async function applySelectedPreset(triggerCompile = false) {
    const sel = document.getElementById('ptPresetSelect');
    if (!sel) return;
    const val = String(sel.value || '');
    updateDeleteSavedButton();

    let item = null;
    if (val.startsWith('preset:')) {
      const id = val.slice(7);
      item = presets.find(p => p.id === id) || null;
    } else if (val.startsWith('saved:')) {
      const id = val.slice(6);
      item = savedPrompts.find(s => s.id === id) || null;
    }
    if (!item) return;

    const descEl = document.getElementById('ptPresetDesc');
    if (descEl) descEl.textContent = item.description || '';

    const promptEl = document.getElementById('ptPromptText');
    const sysEl = document.getElementById('ptSystemPrompt');
    const horizonEl = document.getElementById('ptHorizonSelect');

    if (sysEl) sysEl.value = item.systemPrompt || '';
    if (horizonEl && item.defaultHorizon) {
      const match = Array.from(horizonEl.options).some(o => o.value === item.defaultHorizon);
      if (match) horizonEl.value = item.defaultHorizon;
    }

    if (item.prompt === '{{LOAD_FOLIOTRACK_STYLE_PROMPT}}') {
      const ticker = (document.getElementById('ptTickerInput')?.value || '').trim().toUpperCase();
      if (ticker && triggerCompile) {
        await compileContextForTicker(true);
      } else if (promptEl) {
        promptEl.value = '{{LOAD_FOLIOTRACK_STYLE_PROMPT}}';
        showToast('Selezionato il prompt FolioTrack Standard: inserisci un ticker e clicca "Compila Snapshot / Prompt" o avvia direttamente il test.');
      }
    } else if (promptEl) {
      promptEl.value = item.prompt || '';
    }
  }

  function renderWatchlistQuickPick() {
    const sel = document.getElementById('ptWatchlistPick');
    if (!sel) return;
    if (!watchlistStocks.length) {
      sel.innerHTML = '<option value="">-- Watchlist/Portafoglio vuota --</option>';
      return;
    }
    const opts = watchlistStocks.map(s => {
      const originLabel = s.inPortfolio ? 'PTF' : 'WL';
      return `<option value="${escapeHtml(s.ticker)}">${escapeHtml(s.ticker)} · ${escapeHtml((s.name || '').slice(0, 26))} (${originLabel})</option>`;
    }).join('');
    sel.innerHTML = `<option value="">-- Scegli da Portafoglio / Watchlist (${watchlistStocks.length}) --</option>${opts}`;
  }

  function renderModelsSelect() {
    const sel = document.getElementById('ptModelSelect');
    if (!sel || !modelsMatrix) return;

    const configured = Array.isArray(modelsMatrix.stockAnalysisLlms) ? modelsMatrix.stockAnalysisLlms : [];
    const openrouterModels = Array.isArray(modelsMatrix.providers?.openrouter?.models) ? modelsMatrix.providers.openrouter.models : [];
    const geminiModels = Array.isArray(modelsMatrix.providers?.gemini?.models) ? modelsMatrix.providers.gemini.models : [];
    const openaiModels = Array.isArray(modelsMatrix.providers?.openai?.models) ? modelsMatrix.providers.openai.models : [];
    const nvidiaModels = Array.isArray(modelsMatrix.providers?.nvidia?.models) ? modelsMatrix.providers.nvidia.models : [];

    const groups = [];
    if (configured.length > 0) {
      const opts = configured.map(m => {
        const badge = m.isBatchCapable ? ' [BATCH -50%]' : (m.isFree ? ' [FREE]' : '');
        return `<option value="${escapeHtml(m.provider)}::${escapeHtml(m.model)}">${escapeHtml(m.label || m.model)} (${escapeHtml(m.provider)})${badge}</option>`;
      }).join('');
      groups.push(`<optgroup label="LLM Configurati per Analisi Titoli">${opts}</optgroup>`);
    }

    const pushProviderGroup = (label, providerId, list) => {
      if (!Array.isArray(list) || list.length === 0) return;
      const opts = list.slice(0, 45).map(m => {
        const id = typeof m === 'string' ? m : m.id;
        const name = typeof m === 'string' ? m : (m.name || m.id);
        return `<option value="${providerId}::${escapeHtml(id)}">${escapeHtml(name)}</option>`;
      }).join('');
      groups.push(`<optgroup label="${label}">${opts}</optgroup>`);
    };

    pushProviderGroup('OpenRouter (Catalogo)', 'openrouter', openrouterModels);
    pushProviderGroup('Google Gemini', 'gemini', geminiModels);
    pushProviderGroup('OpenAI', 'openai', openaiModels);
    pushProviderGroup('NVIDIA NIM', 'nvidia', nvidiaModels);

    groups.push('<optgroup label="Altro"><option value="custom::manual">Inserisci ID modello OpenRouter personalizzato...</option></optgroup>');
    sel.innerHTML = groups.join('');
    toggleCustomModelInput();
  }

  function toggleCustomModelInput() {
    const sel = document.getElementById('ptModelSelect');
    const wrap = document.getElementById('ptCustomModelWrap');
    if (!sel || !wrap) return;
    wrap.classList.toggle('hidden', sel.value !== 'custom::manual');
  }

  function getSelectedProviderAndModel() {
    const sel = document.getElementById('ptModelSelect');
    const val = String(sel?.value || '');
    if (val === 'custom::manual') {
      const customId = String(document.getElementById('ptCustomModelInput')?.value || '').trim();
      return { provider: 'openrouter', model: customId || 'deepseek/deepseek-chat' };
    }
    const sep = val.indexOf('::');
    if (sep > 0) {
      return { provider: val.slice(0, sep), model: val.slice(sep + 2) };
    }
    return { provider: 'auto', model: '' };
  }

  async function compileContextForTicker(loadFolioPromptIntoEditor = false) {
    const ticker = (document.getElementById('ptTickerInput')?.value || '').trim().toUpperCase();
    if (!ticker) {
      showToast('Inserisci prima un ticker azionario (es. AAPL, MSFT, ASML.AS, ISP.MI).', true);
      return;
    }

    const btn = document.getElementById('ptCompileCtxBtn');
    if (btn) btn.disabled = true;
    hideToast();

    try {
      const res = await fetch('/api/ai/prompt-test/compile-context', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticker, skipLive: false })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Impossibile caricare i dati del titolo.');
      }

      if (loadFolioPromptIntoEditor && data.folioStylePrompt) {
        const promptEl = document.getElementById('ptPromptText');
        if (promptEl) promptEl.value = data.folioStylePrompt;
      }

      const ctxBox = document.getElementById('ptContextPreviewBox');
      const ctxMeta = document.getElementById('ptContextPreviewMeta');
      const ctxPre = document.getElementById('ptContextPreviewText');
      if (ctxBox && ctxMeta && ctxPre) {
        ctxMeta.textContent = `${data.ticker} (${data.name || ''}) · Categoria: ${data.equityCategory || 'VALUE'} (${data.promptVersion || ''}) · Fonti: ${data.dataSourcesSummary || 'Yahoo Finance'}`;
        ctxPre.textContent = data.snapshotText || '';
        ctxBox.classList.remove('hidden');
      }
      showToast(`Dati verificati caricati per ${data.ticker}: ${data.dataSourcesSummary || 'Yahoo Finance'}.`);
    } catch (err) {
      showToast(err.message, true);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function renderOutputPanel() {
    const emptyEl = document.getElementById('ptResultEmpty');
    const contentWrap = document.getElementById('ptResultContentWrap');
    const metaBar = document.getElementById('ptResultMetaBar');
    const previewContainer = document.getElementById('ptPreviewRenderPane');
    const rawPre = document.getElementById('ptRawOutputPre');
    const compiledPre = document.getElementById('ptCompiledPromptPre');

    if (!lastRunResult) {
      emptyEl?.classList.remove('hidden');
      contentWrap?.classList.add('hidden');
      return;
    }

    emptyEl?.classList.add('hidden');
    contentWrap?.classList.remove('hidden');

    // Update tab visibility
    const panes = {
      preview: document.getElementById('ptPanePreview'),
      raw: document.getElementById('ptPaneRaw'),
      compiled: document.getElementById('ptPaneCompiled')
    };
    Object.entries(panes).forEach(([k, el]) => {
      if (el) el.classList.toggle('hidden', k !== currentOutputTab);
    });
    document.querySelectorAll('[data-pt-out-tab]').forEach(btn => {
      const active = btn.getAttribute('data-pt-out-tab') === currentOutputTab;
      btn.className = active
        ? 'px-3 py-1 rounded-full text-xs font-semibold bg-emerald-600 text-white shadow-xs transition'
        : 'px-3 py-1 rounded-full text-xs font-medium text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white bg-gray-100 dark:bg-white/5 transition';
    });

    if (metaBar) {
      const fmtBadge = lastRunResult.detectedFormat === 'html'
        ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-violet-500/15 text-violet-700 dark:text-violet-300 border border-violet-500/25">HTML ARTIFACT</span>'
        : '<span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-500/25">MARKDOWN</span>';

      const usage = lastRunResult.usage || {};
      const orTx = lastRunResult.openrouterTransaction || {};
      const inTok = usage.prompt_tokens ?? orTx.promptTokens ?? null;
      const outTok = usage.completion_tokens ?? orTx.completionTokens ?? null;
      const costUsd = usage.cost ?? orTx.costUsd ?? null;
      const costStr = (costUsd !== null && costUsd !== undefined) ? ` · Costo: $${Number(costUsd).toFixed(4)}` : '';
      const tokStr = (inTok || outTok) ? ` · Token: ${inTok || 0} in / ${outTok || 0} out` : '';
      const secStr = lastRunResult.latencyMs ? `${(lastRunResult.latencyMs / 1000).toFixed(1)}s` : '';
      const srcStr = lastRunResult.dataSourcesSummary ? ` · Fonti: ${escapeHtml(lastRunResult.dataSourcesSummary)}` : '';

      metaBar.innerHTML = `
        <div class="flex flex-wrap items-center gap-2 text-[11px] font-mono text-gray-600 dark:text-gray-300">
          ${fmtBadge}
          <span class="font-bold text-gray-900 dark:text-white">${escapeHtml(lastRunResult.ticker || 'NO TICKER')}</span>
          <span>•</span>
          <span>${escapeHtml(lastRunResult.provider?.toUpperCase() || '')} / ${escapeHtml(lastRunResult.model || '')}</span>
          ${secStr ? `<span>• ${secStr}</span>` : ''}
          ${tokStr ? `<span>${tokStr}</span>` : ''}
          ${costStr ? `<span class="text-emerald-600 dark:text-emerald-400 font-semibold">${costStr}</span>` : ''}
          ${srcStr ? `<span class="text-gray-400">${srcStr}</span>` : ''}
        </div>
      `;
    }

    if (rawPre) rawPre.textContent = lastRunResult.output || '';
    if (compiledPre) {
      compiledPre.textContent = `=== SYSTEM PROMPT ===\n${lastRunResult.systemPromptUsed || ''}\n\n=== USER PROMPT ===\n${lastRunResult.compiledUserPrompt || ''}`;
    }

    if (previewContainer && currentOutputTab === 'preview') {
      if (lastRunResult.detectedFormat === 'html' && lastRunResult.cleanHtml) {
        const docHtml = buildSandboxedArtifactDocument(lastRunResult.cleanHtml);
        previewContainer.innerHTML = `
          <div class="flex flex-wrap items-center justify-between gap-2 mb-2 text-[11px] font-mono">
            <span class="text-gray-500 dark:text-gray-400">Widget HTML interattivo isolato in sandbox: puoi cambiare tab direttamente dentro l'anteprima.</span>
            <div class="flex items-center space-x-2">
              <button type="button" id="ptOpenArtifactNewTabBtn" class="px-2.5 py-1 rounded-lg border border-violet-500/30 text-violet-700 dark:text-violet-300 hover:bg-violet-500/10 transition cursor-pointer">↗ Apri a schermo intero</button>
              <button type="button" id="ptCopyHtmlBtn" class="px-2.5 py-1 rounded-lg border border-gray-300 dark:border-white/10 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 transition cursor-pointer">📋 Copia HTML</button>
            </div>
          </div>
          <iframe id="ptHtmlArtifactFrame" sandbox="allow-scripts" class="w-full rounded-xl border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-[#111114]" style="min-height:620px;height:720px;"></iframe>
        `;
        const frame = document.getElementById('ptHtmlArtifactFrame');
        if (frame) frame.srcdoc = docHtml;

        document.getElementById('ptOpenArtifactNewTabBtn')?.addEventListener('click', () => {
          const blob = new Blob([docHtml], { type: 'text/html;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          window.open(url, '_blank', 'noopener,noreferrer');
          setTimeout(() => URL.revokeObjectURL(url), 60000);
        });
        document.getElementById('ptCopyHtmlBtn')?.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(lastRunResult.cleanHtml);
            showToast('HTML copiato negli appunti.');
          } catch {}
        });
      } else {
        previewContainer.innerHTML = `
          <div class="flex justify-end mb-2">
            <button type="button" id="ptCopyMdBtn" class="px-2.5 py-1 rounded-lg border border-gray-300 dark:border-white/10 text-[11px] font-mono text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 transition cursor-pointer">📋 Copia Testo</button>
          </div>
          <div class="p-4 rounded-xl border border-gray-200 dark:border-white/10 bg-white/70 dark:bg-black/20">
            ${renderBasicMarkdown(lastRunResult.output || '')}
          </div>
        `;
        document.getElementById('ptCopyMdBtn')?.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(lastRunResult.output || '');
            showToast('Testo copiato negli appunti.');
          } catch {}
        });
      }
    }
  }

  async function runPromptTest() {
    hideToast();
    const prompt = String(document.getElementById('ptPromptText')?.value || '').trim();
    if (!prompt) {
      showToast('Inserisci o seleziona un prompt da testare.', true);
      return;
    }

    const ticker = String(document.getElementById('ptTickerInput')?.value || '').trim().toUpperCase();
    const horizon = String(document.getElementById('ptHorizonSelect')?.value || '5 Years').trim();
    const systemPrompt = String(document.getElementById('ptSystemPrompt')?.value || '');
    const autoAnswerStep1 = Boolean(document.getElementById('ptAutoStep1Chk')?.checked);
    const injectFolioContext = Boolean(document.getElementById('ptInjectContextChk')?.checked);
    const enableWebSearch = Boolean(document.getElementById('ptWebSearchChk')?.checked);
    const maxTokens = parseInt(document.getElementById('ptMaxTokensInput')?.value || '12000', 10) || 12000;
    const temperature = parseFloat(document.getElementById('ptTemperatureInput')?.value || '0.3');
    const { provider, model } = getSelectedProviderAndModel();

    const runBtn = document.getElementById('ptRunBtn');
    const loadingEl = document.getElementById('ptLoadingBanner');
    const timerEl = document.getElementById('ptLoadingElapsed');
    if (runBtn) runBtn.disabled = true;
    loadingEl?.classList.remove('hidden');

    const startedAt = Date.now();
    if (activeTimerInterval) clearInterval(activeTimerInterval);
    activeTimerInterval = setInterval(() => {
      if (timerEl) timerEl.textContent = `${((Date.now() - startedAt) / 1000).toFixed(0)}s`;
    }, 500);

    try {
      const res = await fetch('/api/ai/prompt-test/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ticker,
          horizon,
          prompt,
          systemPrompt,
          provider,
          model,
          autoAnswerStep1,
          injectFolioContext,
          maxTokens,
          temperature: isNaN(temperature) ? 0.3 : temperature,
          enableWebSearch
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Errore durante l\'esecuzione del test.');
      }

      lastRunResult = data;
      currentOutputTab = 'preview';
      renderOutputPanel();
      if (data.contextWarning) {
        showToast(`Test completato (${data.model}). Nota contesto: ${data.contextWarning}`);
      } else {
        showToast(`Test completato in ${(data.latencyMs / 1000).toFixed(1)}s con ${data.model}.`);
      }
      document.getElementById('ptResultCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      showToast(err.message, true);
    } finally {
      if (activeTimerInterval) {
        clearInterval(activeTimerInterval);
        activeTimerInterval = null;
      }
      loadingEl?.classList.add('hidden');
      if (runBtn) runBtn.disabled = false;
    }
  }

  async function saveCurrentPrompt() {
    const prompt = String(document.getElementById('ptPromptText')?.value || '').trim();
    if (!prompt) {
      showToast('Non puoi salvare un prompt vuoto.', true);
      return;
    }
    const sel = document.getElementById('ptPresetSelect');
    const curVal = String(sel?.value || '');
    const existingSaved = curVal.startsWith('saved:')
      ? savedPrompts.find(s => s.id === curVal.slice(6))
      : null;

    const defaultName = existingSaved ? existingSaved.name : 'Nuovo Prompt Test';
    const name = window.prompt('Nome del prompt da salvare:', defaultName);
    if (!name || !name.trim()) return;

    try {
      const res = await fetch('/api/ai/prompt-test/saved', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: existingSaved && existingSaved.name === name.trim() ? existingSaved.id : undefined,
          name: name.trim(),
          systemPrompt: document.getElementById('ptSystemPrompt')?.value || '',
          prompt,
          defaultHorizon: document.getElementById('ptHorizonSelect')?.value || '5 Years'
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Errore salvataggio.');
      savedPrompts = data.savedPrompts || [];
      renderPresetOptions(`saved:${data.savedPrompt.id}`);
      showToast(`Prompt "${data.savedPrompt.name}" salvato correttamente.`);
    } catch (err) {
      showToast(err.message, true);
    }
  }

  async function deleteSelectedSavedPrompt() {
    const sel = document.getElementById('ptPresetSelect');
    const val = String(sel?.value || '');
    if (!val.startsWith('saved:')) return;
    const id = val.slice(6);
    if (!window.confirm('Eliminare questo prompt salvato?')) return;

    try {
      const res = await fetch(`/api/ai/prompt-test/saved/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Errore eliminazione.');
      savedPrompts = data.savedPrompts || [];
      renderPresetOptions();
      await applySelectedPreset(false);
      showToast('Prompt salvato eliminato.');
    } catch (err) {
      showToast(err.message, true);
    }
  }

  async function init() {
    try {
      const [presetsRes, stocksRes, modelsRes] = await Promise.all([
        fetch('/api/ai/prompt-test/presets'),
        fetch('/api/ai/watchlist-stocks'),
        fetch('/api/ai/models')
      ]);

      const presetsData = await presetsRes.json().catch(() => ({}));
      if (presetsData.success) {
        presets = presetsData.presets || [];
        savedPrompts = presetsData.savedPrompts || [];
        renderPresetOptions();
        await applySelectedPreset(false);
      }

      const stocksData = await stocksRes.json().catch(() => ({}));
      if (stocksData.success) {
        watchlistStocks = stocksData.stocks || [];
        renderWatchlistQuickPick();
        // Pre-fill ticker from query string or first stock
        const qTicker = new URLSearchParams(window.location.search).get('ticker');
        const tickerInput = document.getElementById('ptTickerInput');
        if (tickerInput) {
          if (qTicker) tickerInput.value = qTicker.toUpperCase();
          else if (!tickerInput.value && watchlistStocks.length > 0) tickerInput.value = watchlistStocks[0].ticker;
        }
      }

      const modelsData = await modelsRes.json().catch(() => ({}));
      if (modelsData.success) {
        modelsMatrix = modelsData;
        renderModelsSelect();
      }
    } catch (err) {
      showToast('Errore caricamento laboratorio prompt: ' + err.message, true);
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('ptPresetSelect')?.addEventListener('change', () => applySelectedPreset(false));
    document.getElementById('ptLoadExampleBtn')?.addEventListener('click', async () => {
      renderPresetOptions('preset:us-eu-fundamental-html');
      await applySelectedPreset(false);
      showToast('Caricato il prompt di esempio "US & European Stock Fundamental Analyser (HTML 8-Tab)".');
    });
    document.getElementById('ptWatchlistPick')?.addEventListener('change', (e) => {
      const t = e.target.value;
      const inp = document.getElementById('ptTickerInput');
      if (t && inp) inp.value = t.toUpperCase();
    });
    document.getElementById('ptModelSelect')?.addEventListener('change', toggleCustomModelInput);
    document.getElementById('ptCompileCtxBtn')?.addEventListener('click', () => {
      const isFolioPreset = document.getElementById('ptPresetSelect')?.value === 'preset:foliotrack-style-prompt';
      compileContextForTicker(isFolioPreset);
    });
    document.getElementById('ptRunBtn')?.addEventListener('click', runPromptTest);
    document.getElementById('ptSavePromptBtn')?.addEventListener('click', saveCurrentPrompt);
    document.getElementById('ptDeleteSavedBtn')?.addEventListener('click', deleteSelectedSavedPrompt);

    document.querySelectorAll('[data-pt-out-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        currentOutputTab = btn.getAttribute('data-pt-out-tab') || 'preview';
        renderOutputPanel();
      });
    });

    window.addEventListener('message', (ev) => {
      if (ev.data && ev.data.type === 'foliotrack-pt-resize') {
        const frame = document.getElementById('ptHtmlArtifactFrame');
        if (frame && Number(ev.data.height) > 200) {
          frame.style.height = `${Math.min(1800, Number(ev.data.height))}px`;
        }
      }
    });

    init();
  });

  window.FolioTrackPromptTest = {
    detectAndExtractOutputPreview: () => lastRunResult,
    compileContextForTicker,
    runPromptTest
  };
})();
