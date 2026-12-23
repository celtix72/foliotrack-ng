/**
 * AI Provider & Model Catalog + Stock Analysis LLM Profile Configuration (max 4 selectable LLMs).
 */

const { getDb, getSetting } = require('../db');

const MAX_STOCK_ANALYSIS_LLMS = 10;
const VALID_AI_PROVIDERS = ['gemini', 'nvidia', 'openai', 'openrouter'];

const PROVIDER_CATALOG = {
  gemini: {
    id: 'gemini',
    name: 'Google Gemini',
    badge: '✦ Gemini',
    models: [
      { id: 'gemini-flash-latest', label: 'Google Gemini Flash Latest (Consigliato • Analisi Titoli)' },
      { id: 'gemini-2.5-flash', label: 'Google Gemini 2.5 Flash' },
      { id: 'gemini-2.5-pro', label: 'Google Gemini 2.5 Pro (Ragionamento Avanzato)' },
      { id: 'gemini-2.0-flash', label: 'Google Gemini 2.0 Flash' },
      { id: 'gemini-1.5-pro', label: 'Google Gemini 1.5 Pro' },
      { id: 'gemini-1.5-flash', label: 'Google Gemini 1.5 Flash' }
    ]
  },
  nvidia: {
    id: 'nvidia',
    name: 'NVIDIA NIM (Nemotron)',
    badge: '⚡ NVIDIA',
    models: [
      { id: 'nvidia/nemotron-3-ultra-550b-a55b', label: 'NVIDIA Nemotron 3 Ultra 550B (nvidia-ultramon)' },
      { id: 'nvidia/nemotron-3.5-lightning-30b-a3b', label: 'NVIDIA Nemotron 3.5 Lightning 30B' },
      { id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning', label: 'NVIDIA Nemotron 3 Reasoning' },
      { id: 'nvidia/llama-3.1-nemotron-70b-instruct', label: 'NVIDIA Llama 3.1 Nemotron 70B' },
      { id: 'meta/llama-3.3-70b-instruct', label: 'Meta Llama 3.3 70B (NVIDIA NIM)' },
      { id: 'deepseek-ai/deepseek-r1', label: 'DeepSeek R1 (NVIDIA NIM)' }
    ]
  },
  openai: {
    id: 'openai',
    name: 'OpenAI Platform',
    badge: '🤖 OpenAI',
    models: [
      { id: 'gpt-4o', label: 'OpenAI GPT-4o' },
      { id: 'gpt-4o-mini', label: 'OpenAI GPT-4o-mini' },
      { id: 'gpt-4.1', label: 'OpenAI GPT-4.1' },
      { id: 'gpt-4.1-mini', label: 'OpenAI GPT-4.1-mini' },
      { id: 'o3-mini', label: 'OpenAI o3-mini (Reasoning)' },
      { id: 'o1-mini', label: 'OpenAI o1-mini (Reasoning)' }
    ]
  },
  openrouter: {
    id: 'openrouter',
    name: 'OpenRouter Gateway',
    badge: '🌐 OpenRouter',
    models: [
      { id: 'google/gemini-3-flash-preview:batch', label: 'Gemini 3 Flash Preview :batch (Modalità Batch -50% • Consigliato)' },
      { id: 'google/gemini-4-hydrogen:batch', label: 'Gemini 4 Hydrogen :batch (Modalità Batch -50% • Reasoning Medium)' },
      { id: 'anthropic/claude-sonnet-5.5:batch', label: 'Claude Sonnet 5.5 :batch (Modalità Batch -50%)' },
      { id: 'google/gemini-3-flash-preview', label: 'Gemini 3 Flash Preview (Consigliato Budget/Flex -50% • Matrice OK)' },
      { id: 'google/gemini-4-hydrogen', label: 'Gemini 4 Hydrogen (Reasoning Medium / Flex -50%)' },
      { id: 'anthropic/claude-sonnet-5.5', label: 'Claude Sonnet 5.5 (Reasoning Medium / Batch -50%)' },
      { id: 'anthropic/claude-haiku-5.5', label: 'Claude Haiku 5.5 (Soglia Minima Matrice • Batch -50%)' },
      { id: 'google/gemini-2.5-pro-preview', label: 'Gemini 2.5 Pro Preview (OpenRouter • Batch -50%)' },
      { id: 'anthropic/claude-3.7-sonnet', label: 'Claude 3.7 Sonnet (OpenRouter • Batch -50%)' },
      { id: 'anthropic/claude-3.5-sonnet', label: 'Claude 3.5 Sonnet (OpenRouter • Batch -50%)' },
      { id: 'deepseek/deepseek-chat', label: 'DeepSeek V3 (OpenRouter)' },
      { id: 'deepseek/deepseek-r1', label: 'DeepSeek R1 Reasoning (OpenRouter)' },
      { id: 'nvidia/nemotron-3-ultra-550b-a55b', label: 'NVIDIA Nemotron Ultra (OpenRouter)' },
      { id: 'nvidia/nemotron-3-ultra-550b-a55b:free', label: 'NVIDIA Nemotron Ultra Free (OpenRouter :free)' },
      { id: 'meta-llama/llama-3.3-70b-instruct', label: 'Meta Llama 3.3 70B (OpenRouter)' },
      { id: 'qwen/qwen-2.5-72b-instruct', label: 'Qwen 2.5 72B (OpenRouter)' },
      { id: 'mistralai/mistral-large', label: 'Mistral Large (OpenRouter)' }
    ]
  }
};

const DEFAULT_STOCK_ANALYSIS_LLMS = [
  {
    provider: 'gemini',
    model: 'gemini-flash-latest',
    label: 'Google Gemini Flash Latest'
  }
];

function inferProviderForModel(model, fallback = 'gemini') {
  const m = String(model || '').trim();
  if (!m) return fallback;
  if (m.startsWith('gemini-')) return 'gemini';
  if (m.startsWith('gpt-') || m.startsWith('o1') || m.startsWith('o3') || m.startsWith('o4')) return 'openai';
  if (m.startsWith('nvidia/') || m.includes('nemotron') || m.includes('ultramon')) {
    return m.includes(':free') ? 'openrouter' : 'nvidia';
  }
  if (m.includes('/')) return 'openrouter';
  return fallback;
}

function getProviderBadge(provider) {
  return PROVIDER_CATALOG[provider]?.badge || String(provider || 'AI').toUpperCase();
}

function findModelLabel(provider, modelId) {
  const list = PROVIDER_CATALOG[provider]?.models || [];
  const found = list.find(m => m.id === modelId);
  return found ? found.label : modelId;
}

/**
 * Validates and normalizes the list of up to MAX_STOCK_ANALYSIS_LLMS (4) selectable models.
 */
function normalizeStockAnalysisLlms(rawInput, { strict = false, allowEmpty = false } = {}) {
  let arr = rawInput;
  if (typeof arr === 'string') {
    const trimmed = arr.trim();
    if (!trimmed) {
      arr = [];
    } else {
      try {
        arr = JSON.parse(trimmed);
      } catch {
        if (strict) throw new Error('Formato elenco LLM non valido.');
        arr = [];
      }
    }
  }

  if (!Array.isArray(arr)) {
    if (strict) throw new Error('La lista degli LLM per analisi titoli deve essere un array.');
    return DEFAULT_STOCK_ANALYSIS_LLMS.slice();
  }

  const normalized = [];
  const seen = new Set();

  for (const item of arr) {
    if (!item || typeof item !== 'object') continue;
    const rawProvider = String(item.provider || '').trim().toLowerCase();
    const model = String(item.model || '').trim();
    if (!rawProvider || rawProvider === 'none' || !model) continue;

    if (!VALID_AI_PROVIDERS.includes(rawProvider)) {
      if (strict) throw new Error(`Provider LLM non supportato: ${rawProvider}`);
      continue;
    }

    const dedupeKey = `${rawProvider}::${model}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const label = String(item.label || '').trim() || findModelLabel(rawProvider, model);
    normalized.push({ provider: rawProvider, model, label });
  }

  if (strict && normalized.length > MAX_STOCK_ANALYSIS_LLMS) {
    throw new Error(`Puoi configurare al massimo ${MAX_STOCK_ANALYSIS_LLMS} LLM selezionabili per le analisi dei titoli.`);
  }

  const capped = normalized.slice(0, MAX_STOCK_ANALYSIS_LLMS);
  if (capped.length === 0 && !allowEmpty) {
    return DEFAULT_STOCK_ANALYSIS_LLMS.slice();
  }
  return capped;
}

/**
 * Resolves the API key for a given provider from user encrypted settings or env vars.
 */
function resolveProviderApiKey(userId, provider, explicitKey = null) {
  if (explicitKey && String(explicitKey).trim()) return String(explicitKey).trim();

  const p = String(provider || '').trim().toLowerCase();
  if (p === 'gemini') {
    const k = getSetting(userId, 'gemini_api_key', true) || process.env.GEMINI_API_KEY || null;
    return k ? String(k).trim() : null;
  }
  if (p === 'nvidia' || p === 'nemotron') {
    const k = getSetting(userId, 'nvidia_api_key', true) || process.env.NVIDIA_API_KEY || null;
    return k ? String(k).trim() : null;
  }
  if (p === 'openai') {
    const k = getSetting(userId, 'openai_api_key', true) || process.env.OPENAI_API_KEY || null;
    return k ? String(k).trim() : null;
  }
  if (p === 'openrouter') {
    const k = getSetting(userId, 'openrouter_api_key', true) || process.env.OPENROUTER_API_KEY || null;
    return k ? String(k).trim() : null;
  }
  return null;
}

/**
 * Reads user's configured max-4 Stock Analysis LLMs from DB settings (with clean default fallback).
 */
function getConfiguredStockAnalysisLlms(dbInstance = getDb(), userId = 1) {
  try {
    let raw = getSetting(userId, 'stock_analysis_llms', false);
    if ((raw === undefined || raw === null) && dbInstance) {
      const row = dbInstance.prepare("SELECT value FROM settings WHERE user_id = ? AND key = 'stock_analysis_llms'").get(userId);
      raw = row ? row.value : null;
    }
    if (!raw) return DEFAULT_STOCK_ANALYSIS_LLMS.slice();
    return normalizeStockAnalysisLlms(raw, { strict: false, allowEmpty: false });
  } catch {
    return DEFAULT_STOCK_ANALYSIS_LLMS.slice();
  }
}

const providerModelsLiveCache = new Map();
const livePricingCacheByBaseId = new Map();

/**
 * Merges static catalog models with live models discovered from provider APIs when keys exist.
 */
async function discoverProviderModels({ provider, apiKey, forceRefresh = false } = {}) {
  const cleanProvider = String(provider || '').toLowerCase();
  const baseCatalog = (PROVIDER_CATALOG[cleanProvider]?.models || []).map(m => ({ ...m, source: 'catalog' }));
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey || !VALID_AI_PROVIDERS.includes(cleanProvider)) {
    return baseCatalog;
  }

  const cacheKey = `${cleanProvider}::${cleanKey.slice(0, 8)}:${cleanKey.slice(-4)}`;
  const now = Date.now();
  const cached = providerModelsLiveCache.get(cacheKey);
  if (!forceRefresh && cached && (now - cached.time < 10 * 60 * 1000)) {
    return cached.models;
  }

  const discovered = [];
  try {
    if (cleanProvider === 'gemini') {
      for (const ver of ['v1beta', 'v1']) {
        const res = await fetch(`https://generativelanguage.googleapis.com/${ver}/models?key=${cleanKey}`, {
          signal: AbortSignal.timeout(5000)
        });
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.models)) {
            for (const m of data.models) {
              if (Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent')) {
                const id = String(m.name || '').replace(/^models\//, '').trim();
                if (id) discovered.push({ id, label: m.displayName || id, source: 'live' });
              }
            }
          }
          break;
        }
      }
    } else if (cleanProvider === 'openai') {
      const res = await fetch('https://api.openai.com/v1/models', {
        signal: AbortSignal.timeout(5000),
        headers: { Authorization: `Bearer ${cleanKey}` }
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.data)) {
          for (const m of data.data) {
            const id = String(m.id || '').trim();
            if (/^(gpt-4|gpt-5|o1|o3|o4|chatgpt-4o)/i.test(id) && !/audio|realtime|transcribe|tts|image|search/i.test(id)) {
              discovered.push({ id, label: `OpenAI ${id}`, source: 'live' });
            }
          }
        }
      }
    } else if (cleanProvider === 'nvidia') {
      const res = await fetch('https://integrate.api.nvidia.com/v1/models', {
        signal: AbortSignal.timeout(5000),
        headers: { Authorization: `Bearer ${cleanKey}` }
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.data)) {
          for (const m of data.data.slice(0, 60)) {
            const id = String(m.id || '').trim();
            if (id) discovered.push({ id, label: id, source: 'live' });
          }
        }
      }
    } else if (cleanProvider === 'openrouter') {
      const res = await fetch('https://openrouter.ai/api/v1/models', {
        signal: AbortSignal.timeout(5000),
        headers: { Authorization: `Bearer ${cleanKey}` }
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.data)) {
          for (const m of data.data) {
            const id = String(m.id || '').trim();
            if (!id) continue;
            const mod = String(m?.architecture?.modality || '').toLowerCase();
            if (/(->image|->audio|image->image|tts|whisper|embedding|moderation)/i.test(mod) || /\/(dall-e|whisper|tts|embedding|flux|stable-diffusion)/i.test(id)) {
              continue;
            }
            const promptTokUsd = m?.pricing?.prompt !== undefined && m?.pricing?.prompt !== null ? Number(m.pricing.prompt) : null;
            const compTokUsd = m?.pricing?.completion !== undefined && m?.pricing?.completion !== null ? Number(m.pricing.completion) : null;
            const apiDiscount = m?.pricing?.discount !== undefined && m?.pricing?.discount !== null ? Number(m.pricing.discount) : 0;
            const suit = evaluateStockAnalysisModelSuitability('openrouter', id);
            const promptPer1M = (promptTokUsd !== null && isFinite(promptTokUsd) && promptTokUsd >= 0) ? Number((promptTokUsd * 1e6).toFixed(4)) : null;
            const completionPer1M = (compTokUsd !== null && isFinite(compTokUsd) && compTokUsd >= 0) ? Number((compTokUsd * 1e6).toFixed(4)) : null;
            const apiDiscountPercent = (isFinite(apiDiscount) && apiDiscount > 0) ? Math.round(apiDiscount > 1 ? apiDiscount : apiDiscount * 100) : 0;
            if (promptPer1M !== null && completionPer1M !== null) {
              livePricingCacheByBaseId.set(id.toLowerCase(), { promptPer1M, completionPer1M, apiDiscountPercent });
            }
            discovered.push({
              id,
              label: m.name || id,
              source: 'live',
              matrixWarning: suit.warning || null,
              promptPer1M,
              completionPer1M,
              apiDiscountPercent
            });
          }
        }
      }
    }
  } catch (_) {
    // Graceful fallback to static curated models when offline/blocked
  }

  const merged = [];
  const seen = new Set();
  for (const item of [...baseCatalog, ...discovered]) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }

  if (discovered.length > 0) {
    if (providerModelsLiveCache.size >= 50) providerModelsLiveCache.clear();
    providerModelsLiveCache.set(cacheKey, { models: merged, time: now });
  }
  return merged;
}

/**
 * Flags tiny / non-reasoning models below the minimum tier required for accurate
 * Sensitivity Matrix math and SMA comparisons (threshold: claude-haiku-5.5 / gemini-3-flash-preview).
 */
function evaluateStockAnalysisModelSuitability(provider, modelId) {
  const cleanId = String(modelId || '').trim().toLowerCase();
  if (!cleanId) return { ok: true, warning: null };
  const isTinyOrNoReasoning = /(flash-lite|\bnano\b|\bgpt-4o-mini\b|\bgpt-3\.5\b|llama-3\.[12]-[1378]b|\b[1-9]b\b|mistral-7b|mixtral-8x7b|haiku-3|claude-3-haiku)/i.test(cleanId);
  if (isTinyOrNoReasoning) {
    return {
      ok: false,
      warning: 'Modello piccolo/senza reasoning: alto rischio di errori aritmetici su Matrice di Sensibilità e SMA. Fascia minima consigliata: claude-haiku-5.5 o gemini-3-flash-preview.'
    };
  }
  return { ok: true, warning: null };
}

/**
 * Evaluates whether a provider + model combination genuinely supports Batch / Flex mode
 * with the -50% cost discount (OpenRouter `:batch` / `service_tier: "flex"` / `/api/v1/batches`).
 */
function evaluateBatchModeSupport(provider, modelId) {
  const cleanProv = String(provider || '').trim().toLowerCase();
  const cleanId = String(modelId || '').trim();
  const lowerId = cleanId.toLowerCase();

  if (cleanProv !== 'openrouter') {
    return {
      supported: false,
      discountPercent: 0,
      normalizedModel: cleanId,
      effectiveServiceTier: null,
      reason: `Il modello "${cleanId || '-'}" (${cleanProv ? cleanProv.toUpperCase() : 'N/D'}) non supporta la modalità Batch con sconto -50%. Seleziona un LLM OpenRouter compatibile Batch/Flex (es. google/gemini-3-flash-preview:batch, google/gemini-4-hydrogen:batch o anthropic/claude-sonnet-5.5:batch).`
    };
  }

  if (!cleanId || lowerId.endsWith(':free')) {
    return {
      supported: false,
      discountPercent: 0,
      normalizedModel: cleanId,
      effectiveServiceTier: null,
      reason: `Il modello "${cleanId || '-'}" non supporta la tariffa Batch/Flex -50% (i modelli :free non sono Batch). Seleziona un LLM OpenRouter compatibile (es. google/gemini-3-flash-preview:batch o google/gemini-4-hydrogen:batch).`
    };
  }

  const isExplicitBatch = lowerId.endsWith(':batch');
  const isBatchEligibleFamily = /^(google\/gemini-|anthropic\/claude-|openai\/(gpt-[456]|o[134]))/i.test(lowerId);
  if (!isExplicitBatch && !isBatchEligibleFamily) {
    return {
      supported: false,
      supportsSyncFlex: false,
      discountPercent: 0,
      normalizedModel: cleanId,
      effectiveServiceTier: null,
      reason: `Il modello "${cleanId}" non è previsto per la modalità Batch con sconto 50%. Seleziona un LLM compatibile Batch/Flex (es. google/gemini-3-flash-preview:batch, google/gemini-4-hydrogen:batch o anthropic/claude-sonnet-5.6:batch).`
    };
  }

  // Anthropic models on OpenRouter do NOT have a synchronous `flex` tier on /chat/completions:
  // their -50% discount ONLY applies via OpenRouter asynchronous Batch API (/api/v1/batches).
  const isAnthropic = /^anthropic\//i.test(lowerId);
  const supportsSyncFlex = !isAnthropic;

  return {
    supported: true,
    supportsSyncFlex,
    discountPercent: 50,
    normalizedModel: isExplicitBatch ? cleanId.slice(0, -6) : cleanId,
    effectiveServiceTier: supportsSyncFlex ? 'flex' : null,
    modeLabel: supportsSyncFlex ? 'OpenRouter Batch / Flex (-50%)' : 'Solo OpenRouter Batch API (-50%)'
  };
}

function isBatchSupportedLlm(provider, modelId) {
  return evaluateBatchModeSupport(provider, modelId).supported;
}

const PROMPT_ESTIMATED_INPUT_TOKENS = 2800;
const PROMPT_ESTIMATED_OUTPUT_TOKENS = 4500;

// Known reference OpenRouter prices ($ per 1M tokens) for offline curated entries;
// when live OpenRouter /api/v1/models is reachable, live API pricing overrides these cleanly.
const CURATED_OPENROUTER_PRICING_PER_1M = {
  'google/gemini-3-flash-preview': { promptPer1M: 0.50, completionPer1M: 3.00 },
  'google/gemini-4-hydrogen': { promptPer1M: 1.50, completionPer1M: 7.50 },
  'google/gemini-helium': { promptPer1M: 1.50, completionPer1M: 7.50 },
  'google/gemini-4-carbon': { promptPer1M: 4.00, completionPer1M: 20.00 },
  'anthropic/claude-sonnet-5.6': { promptPer1M: 2.00, completionPer1M: 10.00 },
  'anthropic/claude-opus-5.6': { promptPer1M: 4.00, completionPer1M: 20.00 },
  'anthropic/claude-sonnet-5.5': { promptPer1M: 3.00, completionPer1M: 15.00 },
  'anthropic/claude-haiku-5.5': { promptPer1M: 0.80, completionPer1M: 4.00 },
  'anthropic/claude-3.7-sonnet': { promptPer1M: 3.00, completionPer1M: 15.00 },
  'anthropic/claude-3.5-sonnet': { promptPer1M: 3.00, completionPer1M: 15.00 },
  'openai/gpt-6.3-astra': { promptPer1M: 8.00, completionPer1M: 40.00 },
  'openai/gpt-6.1-terra': { promptPer1M: 1.00, completionPer1M: 5.00 },
  'google/gemini-2.5-pro-preview': { promptPer1M: 1.25, completionPer1M: 10.00 },
  'deepseek/deepseek-chat': { promptPer1M: 0.27, completionPer1M: 1.10 },
  'deepseek/deepseek-r1': { promptPer1M: 0.55, completionPer1M: 2.19 }
};

/**
 * Looks up standard non-discounted OpenRouter pricing ($/1M tokens) for a model slug.
 */
function lookupStandardOpenRouterPricing(modelId) {
  const clean = String(modelId || '').trim().toLowerCase();
  if (!clean) return null;
  const base = clean.endsWith(':batch') ? clean.slice(0, -6) : clean;
  const baseNoFloor = base.replace(/:(floor|nitro|free)$/i, '');
  if (clean.endsWith(':free')) return { promptPer1M: 0, completionPer1M: 0, source: 'free' };
  const live = livePricingCacheByBaseId.get(base) || livePricingCacheByBaseId.get(baseNoFloor);
  if (live) return { ...live, source: 'live' };
  const curated = CURATED_OPENROUTER_PRICING_PER_1M[base] || CURATED_OPENROUTER_PRICING_PER_1M[baseNoFloor];
  if (curated) return { ...curated, source: 'curated' };
  return null;
}

function scoreModelAdequacyForStockAnalysis(provider, modelId) {
  const cleanId = String(modelId || '').trim().toLowerCase();
  const baseId = cleanId.endsWith(':batch') ? cleanId.slice(0, -6) : cleanId;
  const cleanProv = String(provider || '').trim().toLowerCase();

  if (/(flash-lite|\bnano\b|\bgpt-3\.5\b|claude-3-haiku|\b[1-4]b\b)/i.test(baseId)) {
    return { score: 1, label: '1/5 • Inadeguato', reason: 'Modello mini/nano: errori frequenti su Matrice e Step 0.' };
  }
  if (/(\bgpt-4o-mini\b|haiku-3\.5|mistral-7b|mixtral-8x7b|\b[789]b\b|nemotron-3\.5-lightning|lightning)/i.test(baseId)) {
    return { score: 2, label: '2/5 • Base', reason: 'Modello leggero: rischio imprecisioni aritmetiche su Matrice Bear/Base/Bull.' };
  }
  if (/(gemini-4-hydrogen|gemini-2\.5-pro|claude-sonnet-5|claude-3\.7-sonnet|claude-opus|\bgpt-5\b|\bo3\b(?!-mini)|deepseek-r1)/i.test(baseId)) {
    return { score: 5, label: '5/5 • Ottimale', reason: 'Massima precisione su Step 0 Audit, FY/CY e Matrice di Sensibilità.' };
  }
  if (/(gemini-3-flash|gemini-2\.5-flash|gemini-flash-latest|claude-haiku-5|claude-3\.5-sonnet|deepseek-chat|deepseek-v3|\bgpt-4\.1\b(?!-mini)|\bgpt-4o\b(?!-mini)|llama-3\.3-70b|llama-3\.1-405b|qwen-?2\.5-72b|qwen3-235b|mistral-large|nemotron-3-ultra)/i.test(baseId)) {
    if (baseId.endsWith(':free')) {
      return { score: 3, label: '3/5 • Discreto (Free)', reason: 'Buona qualità ma soggetto a rate-limit e nessun Batch -50%.' };
    }
    return { score: 4, label: '4/5 • Consigliato', reason: 'Ottimo equilibrio costo/precisione per analisi fondamentali e Matrice.' };
  }
  if (baseId.endsWith(':free') || /(14b|24b|32b|mini|1\.5-flash|2\.0-flash)/i.test(baseId)) {
    return { score: 3, label: '3/5 • Discreto', reason: 'Adeguato per sintesi, verificare con attenzione i calcoli della Matrice.' };
  }
  if (cleanProv === 'openrouter' || cleanProv === 'gemini' || cleanProv === 'openai' || cleanProv === 'nvidia') {
    return { score: 3, label: '3/5 • Standard', reason: 'Modello general-purpose non specificamente calibrato sui prompt azionari.' };
  }
  return { score: 3, label: '3/5 • Standard', reason: 'Valutazione standard.' };
}

function enrichModelCatalogEntry(provider, modelItem, livePricingByBaseId = null) {
  const cleanId = String(modelItem?.id || '').trim();
  const lowerId = cleanId.toLowerCase();
  const baseLower = lowerId.endsWith(':batch') ? lowerId.slice(0, -6) : lowerId;

  const batchMeta = evaluateBatchModeSupport(provider, cleanId);
  const adequacy = scoreModelAdequacyForStockAnalysis(provider, cleanId);
  const suit = evaluateStockAnalysisModelSuitability(provider, cleanId);

  const liveBase = livePricingByBaseId && livePricingByBaseId.get(baseLower);
  const curatedBase = CURATED_OPENROUTER_PRICING_PER_1M[baseLower] || null;

  let promptPer1M = (modelItem?.promptPer1M !== undefined && modelItem?.promptPer1M !== null)
    ? modelItem.promptPer1M
    : (liveBase?.promptPer1M ?? curatedBase?.promptPer1M ?? null);
  let completionPer1M = (modelItem?.completionPer1M !== undefined && modelItem?.completionPer1M !== null)
    ? modelItem.completionPer1M
    : (liveBase?.completionPer1M ?? curatedBase?.completionPer1M ?? null);

  if (lowerId.endsWith(':free')) {
    promptPer1M = 0;
    completionPer1M = 0;
  }

  const isFree = lowerId.endsWith(':free')
    || (promptPer1M !== null && completionPer1M !== null && Number(promptPer1M) === 0 && Number(completionPer1M) === 0);

  const apiDiscountPct = Number(modelItem?.apiDiscountPercent || liveBase?.apiDiscountPercent || 0);
  const isBatch = Boolean(batchMeta.supported);
  const discountPercent = isFree ? 0 : Math.max(isBatch ? batchMeta.discountPercent : 0, isFinite(apiDiscountPct) ? apiDiscountPct : 0);
  const isDiscounted = !isFree && discountPercent > 0;

  let estimatedCostUsd = null;
  let estimatedCostLabel = 'N/D';
  if (isFree) {
    estimatedCostUsd = 0;
    estimatedCostLabel = '$0.00 (FREE)';
  } else if (promptPer1M !== null && completionPer1M !== null && isFinite(promptPer1M) && isFinite(completionPer1M)) {
    const rawUsd = (PROMPT_ESTIMATED_INPUT_TOKENS * Number(promptPer1M) + PROMPT_ESTIMATED_OUTPUT_TOKENS * Number(completionPer1M)) / 1_000_000;
    const effectiveUsd = discountPercent > 0 ? rawUsd * (1 - discountPercent / 100) : rawUsd;
    estimatedCostUsd = Number(effectiveUsd.toFixed(5));
    estimatedCostLabel = estimatedCostUsd < 0.01
      ? `~$${estimatedCostUsd.toFixed(4)}`
      : `~$${estimatedCostUsd.toFixed(3)}`;
  }

  return {
    ...modelItem,
    matrixWarning: modelItem?.matrixWarning || suit.warning || null,
    batchSupported: isBatch,
    syncFlexSupported: Boolean(batchMeta.supportsSyncFlex),
    batchDiscountPercent: batchMeta.discountPercent,
    isFree,
    isBatch,
    isDiscounted,
    discountPercent,
    promptPer1M,
    completionPer1M,
    estimatedCostUsd,
    estimatedCostLabel,
    adequacyScore: adequacy.score,
    adequacyLabel: adequacy.label,
    adequacyReason: adequacy.reason
  };
}

/**
 * Builds complete provider + model matrix + active key status + user's max-10 stock LLMs.
 */
async function getAvailableAiModelsMatrix({ dbInstance = getDb(), userId, forceRefresh = false } = {}) {
  const providers = {};
  await Promise.all(VALID_AI_PROVIDERS.map(async (pid) => {
    const key = resolveProviderApiKey(userId, pid);
    const discoveredModels = await discoverProviderModels({ provider: pid, apiKey: key, forceRefresh });
    const livePricingByBaseId = new Map();
    if (pid === 'openrouter') {
      for (const m of discoveredModels) {
        const lid = String(m.id || '').toLowerCase();
        if (m.promptPer1M !== undefined && m.promptPer1M !== null) {
          livePricingByBaseId.set(lid, {
            promptPer1M: m.promptPer1M,
            completionPer1M: m.completionPer1M,
            apiDiscountPercent: m.apiDiscountPercent || 0
          });
        }
      }
    }
    const models = discoveredModels.map(m => enrichModelCatalogEntry(pid, m, livePricingByBaseId));
    providers[pid] = {
      id: pid,
      name: PROVIDER_CATALOG[pid].name,
      badge: PROVIDER_CATALOG[pid].badge,
      hasApiKey: Boolean(key),
      models
    };
  }));

  const stockAnalysisLlms = getConfiguredStockAnalysisLlms(dbInstance, userId).map(item => {
    const provModels = providers[item.provider]?.models || [];
    const liveMatch = provModels.find(m => m.id === item.model) || null;
    const enriched = liveMatch || enrichModelCatalogEntry(item.provider, { id: item.model, label: item.label });
    return {
      ...item,
      providerBadge: getProviderBadge(item.provider),
      hasApiKey: Boolean(resolveProviderApiKey(userId, item.provider)),
      matrixWarning: enriched.matrixWarning,
      batchSupported: Boolean(enriched.batchSupported),
      syncFlexSupported: Boolean(enriched.syncFlexSupported),
      batchDiscountPercent: enriched.batchDiscountPercent,
      batchNote: enriched.batchSupported
        ? (enriched.syncFlexSupported ? 'OpenRouter Batch / Flex (-50%)' : 'Solo OpenRouter Batch API (-50%)')
        : null,
      isFree: Boolean(enriched.isFree),
      isBatch: Boolean(enriched.isBatch),
      isDiscounted: Boolean(enriched.isDiscounted),
      discountPercent: enriched.discountPercent || 0,
      estimatedCostUsd: enriched.estimatedCostUsd,
      estimatedCostLabel: enriched.estimatedCostLabel,
      adequacyScore: enriched.adequacyScore,
      adequacyLabel: enriched.adequacyLabel
    };
  });

  return {
    maxStockLlms: MAX_STOCK_ANALYSIS_LLMS,
    openRouterOptimization: {
      reasoningEffort: 'medium',
      asyncServiceTier: 'flex',
      minimumMatrixFloor: ['anthropic/claude-haiku-5.5', 'google/gemini-3-flash-preview'],
      estimatedTokensPerAnalysis: {
        inputTokens: PROMPT_ESTIMATED_INPUT_TOKENS,
        outputTokens: PROMPT_ESTIMATED_OUTPUT_TOKENS
      }
    },
    providers,
    stockAnalysisLlms
  };
}

module.exports = {
  MAX_STOCK_ANALYSIS_LLMS,
  PROMPT_ESTIMATED_INPUT_TOKENS,
  PROMPT_ESTIMATED_OUTPUT_TOKENS,
  VALID_AI_PROVIDERS,
  PROVIDER_CATALOG,
  DEFAULT_STOCK_ANALYSIS_LLMS,
  inferProviderForModel,
  getProviderBadge,
  findModelLabel,
  evaluateStockAnalysisModelSuitability,
  evaluateBatchModeSupport,
  isBatchSupportedLlm,
  scoreModelAdequacyForStockAnalysis,
  enrichModelCatalogEntry,
  normalizeStockAnalysisLlms,
  resolveProviderApiKey,
  getConfiguredStockAnalysisLlms,
  discoverProviderModels,
  lookupStandardOpenRouterPricing,
  getAvailableAiModelsMatrix
};
