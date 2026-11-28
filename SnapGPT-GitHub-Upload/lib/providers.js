(function (root) {
  'use strict';

  const PROVIDERS = [
    { id: 'groq', name: 'Groq', defaultModel: 'qwen/qwen3.8-27b', modelsUrl: 'https://api.groq.com/openai/v1/models' },
    { id: 'openrouter', name: 'OpenRouter', defaultModel: 'openrouter/free', modelsUrl: 'https://openrouter.ai/api/v1/models' },
    { id: 'mistral', name: 'Mistral AI', defaultModel: 'mistral-small-2603', modelsUrl: 'https://api.mistral.ai/v1/models' },
    { id: 'cloudflare', name: 'Cloudflare Workers AI', defaultModel: '@cf/meta/llama-3.2-11b-vision-instruct', modelsUrl: 'account-model-search' },
    { id: 'cohere', name: 'Cohere', defaultModel: 'command-a-vision-07-2025', modelsUrl: 'https://api.cohere.com/v1/models?endpoint=chat&page_size=1000' },
    { id: 'nvidia', name: 'NVIDIA NIM', defaultModel: 'nvidia/nvidia-nemotron-nano-9b-v2', modelsUrl: null }
  ];

  // NVIDIA publishes its hosted LLM catalog as model-specific API reference pages, not a documented list endpoint.
  // Keep this list in one place so it can be updated alongside the official catalog.
  const NVIDIA_MODELS = [
    { id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning', name: 'NVIDIA Nemotron 3 Nano Omni 30B A3B Reasoning', supportsVision: true },
    { id: 'nvidia/nvidia-nemotron-nano-9b-v2', name: 'NVIDIA Nemotron Nano 9B v2', supportsVision: false },
    { id: 'meta/llama-3.3-70b-instruct', name: 'Llama 3.3 70B Instruct', supportsVision: false },
    { id: 'meta/llama-3.1-8b-instruct', name: 'Llama 3.1 8B Instruct', supportsVision: false },
    { id: 'microsoft/phi-4-mini-instruct', name: 'Phi-4 Mini Instruct', supportsVision: false },
    { id: 'qwen/qwen2.5-coder-32b-instruct', name: 'Qwen 2.5 Coder 32B Instruct', supportsVision: false },
    { id: 'qwen/qwen3-next-80b-a3b-instruct', name: 'Qwen 3 Next 80B Instruct', supportsVision: false },
    { id: 'nvidia/nemotron-3.5-lightning-30b-a3b', name: 'Nemotron 3.5 Lightning 30B', supportsVision: false },
    { id: 'deepseek-ai/deepseek-v4-flash', name: 'DeepSeek V4 Flash', supportsVision: false }
  ];
  const CLOUDFLARE_MODELS_REQUIRING_PAID_ACCESS = [
    '@cf/moonshotai/kimi-k2.6', '@cf/moonshotai/kimi-k2.7-code', '@cf/zai-org/glm-5.2',
    '@cf/zai-org/glm-5.3', '@cf/zai-org/glm-5.3-flash', '@cf/deepseek-ai/deepseek-v4-flash-0731',
    '@cf/deepseek-ai/deepseek-v4.1-flash-1017', '@cf/deepseek-ai/deepseek-v4-pro-0813',
    '@cf/thinkingmachines/inkling-2-small'
  ];

  function providerById(id) { return PROVIDERS.find(function (p) { return p.id === id; }) || PROVIDERS[0]; }
  function defaultConfig(provider) {
    return { modelId: providerById(provider).defaultModel, accountId: '' };
  }
  function chatEndpoint(provider, accountId) {
    switch (provider) {
      case 'groq': return 'https://api.groq.com/openai/v1/chat/completions';
      case 'openrouter': return 'https://openrouter.ai/api/v1/chat/completions';
      case 'mistral': return 'https://api.mistral.ai/v1/chat/completions';
      case 'cloudflare': return 'https://api.cloudflare.com/client/v4/accounts/' + encodeURIComponent(accountId || '') + '/ai/v1/chat/completions';
      case 'cohere': return 'https://api.cohere.com/v2/chat';
      case 'nvidia': return 'https://integrate.api.nvidia.com/v1/chat/completions';
      default: throw new Error('Choose a supported AI provider.');
    }
  }
  function createChatRequest(provider, config, messages, jsonMode) {
    const cfg = config || {};
    const model = String(cfg.modelId || '').trim();
    if (!model) throw new Error('Choose a model for this provider in Settings.');
    const endpoint = chatEndpoint(provider, cfg.accountId);
    if (provider === 'cohere') {
      const body = { model: model, messages: messages, max_tokens: 2048, temperature: 0 };
      if (jsonMode) body.response_format = { type: 'json_object' };
      return { endpoint: endpoint, headers: { 'Authorization': 'Bearer ' + cfg.apiKey, 'Content-Type': 'application/json' }, body: body };
    }
    const body = { model: model, messages: messages, temperature: provider === 'groq' ? 0 : 0.1 };
    if (provider === 'groq') body.max_completion_tokens = 2048;
    else body.max_tokens = 2048;
    if (jsonMode && provider !== 'cloudflare') body.response_format = { type: 'json_object' };
    return { endpoint: endpoint, headers: { 'Authorization': 'Bearer ' + cfg.apiKey, 'Content-Type': 'application/json' }, body: body };
  }
  function extractChatText(provider, data) {
    if (provider === 'cohere') {
      const content = data && data.message && data.message.content;
      if (typeof content === 'string') return content.trim();
      return Array.isArray(content) ? content.filter(function (part) { return part && typeof part.text === 'string'; }).map(function (part) { return part.text; }).join('').trim() : '';
    }
    const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    if (typeof content === 'string') return content.trim();
    if (Array.isArray(content)) return content.filter(function (part) { return part && typeof part.text === 'string'; }).map(function (part) { return part.text; }).join('').trim();
    return '';
  }
  function extractErrorDetail(body) {
    try {
      const parsed = JSON.parse(body || '{}');
      if (parsed.error && typeof parsed.error === 'object' && parsed.error.message) return String(parsed.error.message);
      if (typeof parsed.error === 'string') return parsed.error;
      if (parsed.message) return String(parsed.message);
      if (Array.isArray(parsed.errors) && parsed.errors.length) return parsed.errors.map(function (item) { return item.message || item.code || ''; }).filter(Boolean).join('; ');
    } catch (e) {}
    return String(body || '').slice(0, 300);
  }
  function classifyHttp(provider, status, body, retryAfter, apiKey) {
    const label = providerById(provider).name;
    let detail = extractErrorDetail(body).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 280);
    if (apiKey) detail = detail.split(apiKey).join('[hidden]');
    if (status === 401 || status === 498) return label + ' rejected the API key (HTTP ' + status + '). Check the key in Settings.';
    if (status === 402) return label + ' reports a billing or quota limit (HTTP 402). SnapGPT does not enable billing; check the provider account’s free or trial allowance.';
    if (status === 403) return label + ' denied access (HTTP 403). Check the key permissions, model access, and free-tier eligibility.';
    if (status === 404) return label + ' could not find the selected model or API endpoint (HTTP 404). Refresh the model list and choose an available model.';
    if (status === 429) return label + ' rate limit or free-tier quota reached (HTTP 429).' + (retryAfter ? ' Retry after ' + retryAfter + (String(retryAfter).match(/^\d+(\.\d+)?$/) ? ' seconds.' : '.') : ' Wait, then retry.') + (detail ? ' ' + detail : '');
    if (/<html/i.test(detail)) return label + ' returned a web page instead of API JSON. Check the provider endpoint.';
    return label + ' API error (HTTP ' + status + '): ' + detail;
  }
  function normalizeModels(provider, data) {
    if (provider === 'nvidia') return NVIDIA_MODELS.map(function (m) { return Object.assign({}, m); });
    let items = [];
    if (provider === 'mistral') items = Array.isArray(data) ? data : (data && (data.data || data.models)) || [];
    else if (provider === 'cohere') items = (data && data.models) || [];
    else if (provider === 'cloudflare') items = (data && (data.result || data.data)) || [];
    else items = (data && (data.data || data.models)) || [];
    return items.map(function (item) {
      const id = String(item.id || item.name || item.model || '').trim();
      let chat = true;
      let vision = false;
      if (provider === 'mistral') { chat = !!(item.capabilities && item.capabilities.completion_chat) && !item.archived; vision = !!(item.capabilities && item.capabilities.vision); }
      if (provider === 'cohere') { chat = Array.isArray(item.endpoints) && item.endpoints.includes('chat') && !item.is_deprecated; vision = /vision/i.test(id) || (Array.isArray(item.features) && item.features.some(function (v) { return /vision|image/i.test(v); })); }
      if (provider === 'cloudflare') { chat = (/text[- ]generation/i.test(String(item.task || item.task_name || '')) || /text[- ]generation/i.test(String(item.task && item.task.name || ''))) && CLOUDFLARE_MODELS_REQUIRING_PAID_ACCESS.indexOf(id) < 0; vision = /vision/i.test(id) || /vision/i.test(String(item.description || '')); }
      if (provider === 'groq') { chat = item.active !== false && !/whisper|speech|embedding|guard|moderation|tts|transcrib/i.test(id); vision = /vision|llama-4|qwen/i.test(id); }
      if (provider === 'openrouter') {
        chat = id.endsWith(':free') && (!item.architecture || (item.architecture.output_modalities || ['text']).includes('text'));
        vision = !!(item.architecture && (item.architecture.input_modalities || []).includes('image'));
      }
      return { id: id, name: String(item.name || item.display_name || id), supportsVision: vision, chat: chat, raw: item };
    }).filter(function (item) { return item.id && item.chat; });
  }

  const api = { PROVIDERS: PROVIDERS, NVIDIA_MODELS: NVIDIA_MODELS, CLOUDFLARE_MODELS_REQUIRING_PAID_ACCESS: CLOUDFLARE_MODELS_REQUIRING_PAID_ACCESS, providerById: providerById, defaultConfig: defaultConfig, chatEndpoint: chatEndpoint, createChatRequest: createChatRequest, extractChatText: extractChatText, classifyHttp: classifyHttp, normalizeModels: normalizeModels };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SnapProviders = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
