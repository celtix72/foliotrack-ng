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
          // Prioritize curated popular families + top live chat models
          for (const m of data.data) {
            const id = String(m.id || '').trim();
            if (/^(anthropic\/claude|deepseek\/|google\/gemini|openai\/gpt-[45]|openai\/o|meta-llama\/llama-3\.[34]|qwen\/qwen|mistralai\/mistral|nvidia\/)/i.test(id)) {
              const suit = evaluateStockAnalysisModelSuitability('openrouter', id);
              discovered.push({ id, label: m.name || id, source: 'live', matrixWarning: suit.warning || null });
            }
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
  const isBatchEligibleFamily = /^(google\/gemini-|anthropic\/claude-|openai\/(gpt-[45]|o[134]))/i.test(lowerId);
  if (!isExplicitBatch && !isBatchEligibleFamily) {
    return {
      supported: false,
      discountPercent: 0,
      normalizedModel: cleanId,
      effectiveServiceTier: null,
      reason: `Il modello "${cleanId}" non è previsto per la modalità Batch con sconto 50%. Seleziona un LLM compatibile Batch/Flex (es. google/gemini-3-flash-preview:batch, google/gemini-4-hydrogen:batch o anthropic/claude-sonnet-5.5).`
    };
  }

  return {
    supported: true,
    discountPercent: 50,
    normalizedModel: isExplicitBatch ? cleanId.slice(0, -6) : cleanId,
    effectiveServiceTier: 'flex',
    modeLabel: 'OpenRouter Batch / Flex (-50%)'
  };
}

function isBatchSupportedLlm(provider, modelId) {
  return evaluateBatchModeSupport(provider, modelId).supported;
}

/**
 * Builds complete provider + model matrix + active key status + user's max-4 stock LLMs.
 */
async function getAvailableAiModelsMatrix({ dbInstance = getDb(), userId, forceRefresh = false } = {}) {
  const providers = {};
  await Promise.all(VALID_AI_PROVIDERS.map(async (pid) => {
    const key = resolveProviderApiKey(userId, pid);
    const models = (await discoverProviderModels({ provider: pid, apiKey: key, forceRefresh })).map(m => {
      const batchMeta = evaluateBatchModeSupport(pid, m.id);
      return {
        ...m,
        matrixWarning: m.matrixWarning || evaluateStockAnalysisModelSuitability(pid, m.id).warning || null,
        batchSupported: Boolean(batchMeta.supported),
        batchDiscountPercent: batchMeta.discountPercent
      };
    });
    providers[pid] = {
      id: pid,
      name: PROVIDER_CATALOG[pid].name,
      badge: PROVIDER_CATALOG[pid].badge,
      hasApiKey: Boolean(key),
      models
    };
  }));

  const stockAnalysisLlms = getConfiguredStockAnalysisLlms(dbInstance, userId).map(item => {
    const suit = evaluateStockAnalysisModelSuitability(item.provider, item.model);
    const batchMeta = evaluateBatchModeSupport(item.provider, item.model);
    return {
      ...item,
      providerBadge: getProviderBadge(item.provider),
      hasApiKey: Boolean(resolveProviderApiKey(userId, item.provider)),
      matrixWarning: suit.warning,
      batchSupported: Boolean(batchMeta.supported),
      batchDiscountPercent: batchMeta.discountPercent,
      batchNote: batchMeta.supported ? batchMeta.modeLabel : null
    };
  });

  return {
    maxStockLlms: MAX_STOCK_ANALYSIS_LLMS,
    openRouterOptimization: {
      reasoningEffort: 'medium',
      asyncServiceTier: 'flex',
      minimumMatrixFloor: ['anthropic/claude-haiku-5.5', 'google/gemini-3-flash-preview']
    },
    providers,
    stockAnalysisLlms
  };
}

module.exports = {
  MAX_STOCK_ANALYSIS_LLMS,
  VALID_AI_PROVIDERS,
  PROVIDER_CATALOG,
  DEFAULT_STOCK_ANALYSIS_LLMS,
  inferProviderForModel,
  getProviderBadge,
  findModelLabel,
  evaluateStockAnalysisModelSuitability,
  evaluateBatchModeSupport,
  isBatchSupportedLlm,
  normalizeStockAnalysisLlms,
  resolveProviderApiKey,
  getConfiguredStockAnalysisLlms,
  discoverProviderModels,
  getAvailableAiModelsMatrix
};
