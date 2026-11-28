(function (root) {
  'use strict';

  const DEFAULT_SETTINGS = {
    autoHighlight: true,
    autoSelect: false,
    autoSubmit: false,
    autoTap: false
  };

  const DEFAULT_API = {
    provider: 'groq',
    apiRoot: 'https://api.groq.com/openai/v1',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'qwen/qwen3.8-27b',
    modelId: 'qwen/qwen3.8-27b',
    dailyQuotaLimit: 50
  };

  const PROVIDER_IDS = ['groq', 'openrouter', 'mistral', 'cloudflare', 'cohere', 'nvidia'];
  const DEFAULT_MODELS = {
    groq: 'qwen/qwen3.8-27b',
    openrouter: 'openrouter/free',
    mistral: 'mistral-small-2603',
    cloudflare: '@cf/meta/llama-3.2-11b-vision-instruct',
    cohere: 'command-a-vision-07-2025',
    nvidia: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning'
  };

  function normalizeSettings(raw) {
    const out = {};
    const src = raw || {};
    for (var k in DEFAULT_SETTINGS) {
      if (Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, k)) {
        out[k] = (typeof src[k] === 'boolean') ? src[k] : DEFAULT_SETTINGS[k];
      }
    }
    return out;
  }

  function toggleSetting(settings, key) {
    const next = normalizeSettings(settings || {});
    if (Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, key)) {
      next[key] = !next[key];
    }
    return next;
  }

  function automationPlan(settings) {
    const s = normalizeSettings(settings || {});
    const master = s.autoTap === true;
    return {
      highlight: s.autoHighlight === true,
      selectTile: master && s.autoSelect === true,
      submit: master && s.autoSubmit === true && master && s.autoSelect === true
    };
  }

  function normalizeProvider(value) { return PROVIDER_IDS.indexOf(String(value || '').toLowerCase()) >= 0 ? String(value).toLowerCase() : 'groq'; }
  function normalizeApiRoot(value, provider) {
    const roots = {
      groq: 'https://api.groq.com/openai/v1',
      openrouter: 'https://openrouter.ai/api/v1',
      mistral: 'https://api.mistral.ai/v1',
      cloudflare: 'https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1',
      cohere: 'https://api.cohere.com/v2',
      nvidia: 'https://integrate.api.nvidia.com/v1'
    };
    return roots[normalizeProvider(provider)] || DEFAULT_API.apiRoot;
  }

  function normalizeApiConfig(raw) {
    const src = raw || {};
    const provider = normalizeProvider(src.provider);
    const apiRoot = normalizeApiRoot('', provider);
    const providerConfigs = src.providerConfigs || {};
    const currentConfig = providerConfigs[provider] || {};
    const rawModel = String(currentConfig.modelId || (normalizeProvider(src.provider) === provider ? (src.modelId || src.model || '') : '')).trim();
    const model = rawModel || DEFAULT_MODELS[provider] || DEFAULT_API.model;
    let limit = Number(src.dailyQuotaLimit);
    if (!isFinite(limit) || limit < 1) limit = DEFAULT_API.dailyQuotaLimit;
    limit = Math.min(1000, Math.max(1, Math.round(limit)));
    return {
      provider: provider,
      apiRoot: apiRoot,
      baseUrl: apiRoot,
      model: model,
      modelId: model,
      accountId: String(currentConfig.accountId || (provider === 'cloudflare' ? src.accountId || '' : '')).trim(),
      providerConfigs: providerConfigs,
      dailyQuotaLimit: limit,
      corrected: false
    };
  }

  const api = {
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    DEFAULT_API: DEFAULT_API,
    PROVIDER_IDS: PROVIDER_IDS,
    DEFAULT_MODELS: DEFAULT_MODELS,
    normalizeSettings: normalizeSettings,
    toggleSetting: toggleSetting,
    automationPlan: automationPlan,
    normalizeApiConfig: normalizeApiConfig,
    normalizeApiRoot: normalizeApiRoot
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof root !== 'undefined') {
    root.KHSettings = api;
    root.SnapSettings = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
