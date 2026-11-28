try { importScripts('lib/validate.js'); importScripts('lib/answerUtils.js'); importScripts('lib/providers.js'); } catch (e) {}

const SYSTEM_PROMPT = 'You are SnapGPT. Solve educational questions. Return ONLY compact JSON. Never return an empty answer. When question_groups include IDs, use selected_option_ids. For multiple choice, return selected_option_ids, selected_letters, and answer_text. For fill-in-the-blank, written answers, and calculations, return the actual answer. Detect unsupported_matching and leave it unanswered. Do not include markdown or HTML.';

function getStorage(keys) {
  return new Promise(function (resolve, reject) {
    try {
      chrome.storage.local.get(keys, function (result) {
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else resolve(result || {});
      });
    } catch (e) { reject(e); }
  });
}
function setStorage(obj) {
  return new Promise(function (resolve, reject) {
    try {
      chrome.storage.local.set(obj, function () {
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else resolve();
      });
    } catch (e) { reject(e); }
  });
}

const PROVIDER_DEFAULTS = {
  groq: 'qwen/qwen3.8-27b', openrouter: 'openrouter/free', mistral: 'mistral-small-2603',
  cloudflare: '@cf/meta/llama-3.2-11b-vision-instruct', cohere: 'command-a-vision-07-2025',
  nvidia: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning'
};
const VALID_PROVIDERS = Object.keys(PROVIDER_DEFAULTS);
const PROVIDER_NAMES = { groq: 'Groq', openrouter: 'OpenRouter', mistral: 'Mistral AI', cloudflare: 'Cloudflare Workers AI', cohere: 'Cohere', nvidia: 'NVIDIA NIM' };
function providerKeyStorageKey(provider) { return 'snapgptApiKey_' + normalizeProvider(provider); }
async function getProviderApiKeys() {
  const keysToRead = ['apiKey', 'apiKeys'].concat(VALID_PROVIDERS.map(providerKeyStorageKey));
  const stored = await getStorage(keysToRead);
  const keys = {};
  VALID_PROVIDERS.forEach(function (provider) {
    keys[provider] = stored[providerKeyStorageKey(provider)] || (stored.apiKeys && stored.apiKeys[provider]) || (provider === 'groq' ? stored.apiKey : '') || '';
  });
  return keys;
}
async function saveProviderApiKey(provider, apiKey) {
  const storageKey = providerKeyStorageKey(provider);
  await setStorage({ [storageKey]: apiKey });
  const check = await getStorage([storageKey]);
  if (check[storageKey] !== apiKey) throw new Error('The API key was not saved. Check Chrome storage and try again.');
  return true;
}
async function removeProviderApiKey(provider) {
  const storageKey = providerKeyStorageKey(provider);
  const stored = await getStorage(['apiKeys']);
  const legacyKeys = Object.assign({}, stored.apiKeys || {});
  delete legacyKeys[provider];
  await setStorage({ apiKeys: legacyKeys });
  await new Promise(function (resolve, reject) {
    try { chrome.storage.local.remove([storageKey].concat(provider === 'groq' ? ['apiKey'] : []), function () {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message)); else resolve();
    }); } catch (e) { reject(e); }
  });
  const check = await getProviderApiKeys();
  if (check[provider]) throw new Error('The saved API key could not be removed.');
  return true;
}

function normalizeProvider(value) { return VALID_PROVIDERS.indexOf(String(value || '').toLowerCase()) >= 0 ? String(value).toLowerCase() : 'groq'; }
function normalizeApiConfig(raw) {
  const src = raw || {};
  const provider = normalizeProvider(src.provider);
  const providerConfigs = src.providerConfigs || {};
  const current = providerConfigs[provider] || {};
  const modelId = String(current.modelId || (provider === normalizeProvider(src.provider) ? (src.modelId || src.model || '') : '') || PROVIDER_DEFAULTS[provider]).trim();
  let dailyQuotaLimit = Number(src.dailyQuotaLimit);
  if (!Number.isFinite(dailyQuotaLimit) || dailyQuotaLimit < 1) dailyQuotaLimit = 50;
  dailyQuotaLimit = Math.min(1000, Math.max(1, Math.round(dailyQuotaLimit)));
  const roots = { groq: 'https://api.groq.com/openai/v1', openrouter: 'https://openrouter.ai/api/v1', mistral: 'https://api.mistral.ai/v1', cloudflare: 'https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1', cohere: 'https://api.cohere.com/v2', nvidia: 'https://integrate.api.nvidia.com/v1' };
  return { provider: provider, apiRoot: roots[provider], modelId: modelId, accountId: String(current.accountId || (provider === 'cloudflare' ? src.accountId || '' : '')).trim(), dailyQuotaLimit: dailyQuotaLimit };
}

async function getApiConfig(providerOverride) {
  const s = await getStorage(['provider', 'providerConfigs', 'modelId', 'model', 'accountId', 'dailyQuotaLimit', 'settings']);
  const apiKeys = await getProviderApiKeys();
  const providerConfigs = Object.assign({}, s.providerConfigs || {});
  if (!providerConfigs.groq && (s.modelId || s.model)) providerConfigs.groq = { modelId: PROVIDER_DEFAULTS.groq };
  const provider = normalizeProvider(providerOverride || s.provider);
  const cfg = normalizeApiConfig({ provider: provider, providerConfigs: providerConfigs, modelId: provider === 'groq' ? (s.modelId || s.model) : '', accountId: s.accountId, dailyQuotaLimit: s.dailyQuotaLimit || (s.settings && s.settings.dailyQuotaLimit) });
  return { apiKey: apiKeys[provider] || '', apiKeys: apiKeys, provider: provider, providerConfigs: providerConfigs, apiRoot: cfg.apiRoot, modelId: cfg.modelId, accountId: cfg.accountId, dailyQuotaLimit: cfg.dailyQuotaLimit };
}

async function getQuota() {
  const today = new Date().toISOString().slice(0, 10);
  const s = await getStorage(['quota']);
  const cfg = await getApiConfig();
  const q = (s.quota && s.quota.date === today) ? s.quota : { date: today, used: 0 };
  q.limit = cfg.dailyQuotaLimit;
  return q;
}

async function consumeQuota() {
  const today = new Date().toISOString().slice(0, 10);
  const q = await getQuota();
  q.used = (q.used || 0) + 1;
  q.date = today;
  await setStorage({ quota: q });
  return q;
}

async function sha256(source) {
  const enc = new TextEncoder().encode(source || '');
  const buf = await crypto.subtle.digest('SHA-256', enc);
  return Array.from(new Uint8Array(buf)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
}

const CACHE_TTL = 10 * 60 * 1000;
const CACHE_MAX = 40;

async function cacheGet(hash) {
  const s = await getStorage(['cache']);
  const cache = s.cache || {};
  const entry = cache[hash];
  if (!entry) return null;
  if (Date.now() > (entry.expires || 0)) { delete cache[hash]; await setStorage({ cache: cache }); return null; }
  return entry.result || null;
}

async function cacheSet(hash, result) {
  const s = await getStorage(['cache']);
  const cache = s.cache || {};
  cache[hash] = { result: result, expires: Date.now() + CACHE_TTL };
  const keys = Object.keys(cache);
  if (keys.length > CACHE_MAX) { for (var i = 0; i < keys.length - CACHE_MAX; i++) delete cache[keys[i]]; }
  await setStorage({ cache: cache });
}

async function providerChat(cfg, messages, jsonMode, timeoutMs) {
  const provider = normalizeProvider(cfg.provider);
  const label = PROVIDER_NAMES[provider];
  if (!cfg.apiKey) throw new Error('No ' + label + ' API key saved. Enter it in SnapGPT Settings.');
  if (provider === 'cloudflare' && !cfg.accountId) throw new Error('Cloudflare Workers AI needs your Cloudflare Account ID as well as an API token.');
  let request;
  try { request = SnapProviders.createChatRequest(provider, cfg, messages, jsonMode); }
  catch (e) { throw new Error(label + ': ' + (e && e.message ? e.message : 'Could not prepare the request.')); }
  const controller = new AbortController();
  const timeout = setTimeout(function () { controller.abort(); }, timeoutMs || 45000);
  let res;
  try {
    res = await fetch(request.endpoint, { method: 'POST', headers: request.headers, body: JSON.stringify(request.body), signal: controller.signal });
  } catch (e) {
    clearTimeout(timeout);
    const timedOut = e && (e.name === 'AbortError' || /abort/i.test(String(e.message || '')));
    throw new Error(timedOut ? label + ' request timed out. Try again.' : 'Network error contacting ' + label + '. Check your connection and try again.');
  }
  clearTimeout(timeout);
  const bodyText = await res.text();
  if (!res.ok) throw new Error(SnapProviders.classifyHttp(provider, res.status, bodyText, res.headers && res.headers.get('retry-after'), cfg.apiKey));
  let data;
  try { data = JSON.parse(bodyText); } catch (e) { throw new Error(label + ' returned an invalid JSON response.'); }
  const content = SnapProviders.extractChatText(provider, data);
  if (!content) throw new Error(label + ' returned an empty response.');
  return { content: content, data: data, response: res };
}

async function listProviderModels(provider, apiKey, accountId) {
  provider = normalizeProvider(provider);
  if (provider === 'nvidia') return { provider: provider, models: SnapProviders.normalizeModels(provider, []), defaultModel: PROVIDER_DEFAULTS[provider], source: 'maintained' };
  if (provider === 'cloudflare' && !String(accountId || '').trim()) throw new Error('Enter your Cloudflare Account ID before loading Workers AI models.');
  if (provider !== 'nvidia' && !apiKey) throw new Error('Save a ' + PROVIDER_NAMES[provider] + ' API key first to load the models available to your account.');
  const spec = SnapProviders.PROVIDERS.find(function (item) { return item.id === provider; });
  let url = spec.modelsUrl;
  if (provider === 'cloudflare') url = 'https://api.cloudflare.com/client/v4/accounts/' + encodeURIComponent(accountId) + '/ai/models/search?task=text-generation&hide_experimental=true&per_page=100';
  const headers = apiKey ? { 'Authorization': 'Bearer ' + apiKey } : {};
  const controller = new AbortController();
  const timeout = setTimeout(function () { controller.abort(); }, 20000);
  let response;
  try { response = await fetch(url, { method: 'GET', headers: headers, signal: controller.signal }); }
  catch (e) { clearTimeout(timeout); throw new Error('Could not load the ' + PROVIDER_NAMES[provider] + ' model list. Check your connection and try again.'); }
  clearTimeout(timeout);
  const text = await response.text();
  if (!response.ok) throw new Error(SnapProviders.classifyHttp(provider, response.status, text, response.headers && response.headers.get('retry-after'), apiKey));
  let data;
  try { data = JSON.parse(text); } catch (e) { throw new Error(PROVIDER_NAMES[provider] + ' returned an invalid model list.'); }
  if (provider === 'cloudflare' && data.success === false) throw new Error('Cloudflare could not list Workers AI models. Check the Account ID and Workers AI token permissions.');
  let models = SnapProviders.normalizeModels(provider, data);
  if (provider === 'openrouter') {
    models = [{ id: 'openrouter/free', name: 'OpenRouter Free Router (free models only)', supportsVision: true, chat: true }].concat(models);
  }
  if (!models.length) throw new Error('No chat models were available from ' + PROVIDER_NAMES[provider] + '.');
  const preferred = PROVIDER_DEFAULTS[provider];
  let defaultModel = models.some(function (model) { return model.id === preferred; }) ? preferred : '';
  if (!defaultModel && provider === 'mistral') defaultModel = models.find(function (model) { return /mistral-small-latest|mistral-small-2603/.test(model.id); })?.id || '';
  if (!defaultModel && provider === 'cohere') defaultModel = models.find(function (model) { return model.id === 'command-a-vision-07-2025'; })?.id || '';
  if (!defaultModel) defaultModel = (models.find(function (model) { return model.supportsVision; }) || models[0]).id;
  return { provider: provider, models: models.map(function (m) { return { id: m.id, name: m.name, supportsVision: !!m.supportsVision }; }), defaultModel: defaultModel, source: 'provider-api' };
}

function formatContext(context) {
  if (!context) return '';
  const parts = [];
  if (context.url) parts.push('URL: ' + context.url);
  if (context.title) parts.push('TITLE: ' + context.title);
  if (context.text) parts.push('VISIBLE_TEXT: ' + String(context.text).slice(0, 2500));
  if (Array.isArray(context.elements) && context.elements.length) {
    const lines = context.elements.slice(0, 36).map(function (e, i) { return (i + 1) + ': [' + (e.tag || 'el') + '] ' + (e.text || '').slice(0, 220) + (e.aria ? ' (aria: ' + e.aria.slice(0, 90) + ')' : ''); });
    parts.push('ELEMENTS:\n' + lines.join('\n'));
  }
  if (Array.isArray(context.inputs) && context.inputs.length) {
    const lines = context.inputs.slice(0, 20).map(function (f, i) { return (i + 1) + ': ' + (f.tag || 'input') + ' type=' + (f.type || '') + ' id=' + (f.id || '') + ' placeholder=' + (f.placeholder || '') + ' aria=' + (f.ariaLabel || ''); });
    parts.push('INPUT_FIELDS:\n' + lines.join('\n'));
  }
  if (Array.isArray(context.option_groups) && context.option_groups.length) {
    const gLines = ['QUESTION_GROUPS (generated candidates in the selected region):'];
    context.option_groups.forEach(function (group, index) {
      gLines.push('Group ' + (index + 1) + ': ' + (group.question || 'Unknown question'));
      (group.options || []).forEach(function (option) {
        gLines.push('  ' + (option.id || '') + ': ' + (option.letter || '') + ': ' + (option.text || ''));
      });
      if (group.multiple_answers) gLines.push('  This group may select more than one answer.');
    });
    parts.push(gLines.join('\n'));
  }
  return parts.join('\n\n');
}

function extractJson(text) {
  const raw = String(text || '').trim();
  try { return JSON.parse(raw); } catch (e) {}
  const stripped = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try { return JSON.parse(stripped); } catch (e) {}
  const m = stripped.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch (e) {} }
  return null;
}


async function answerQuestion(payload) {
  const cfg = await getApiConfig();
  if (!cfg.apiKey) return { error: 'No ' + PROVIDER_NAMES[cfg.provider] + ' API key saved. Open Settings and save a key for the selected provider.' };
  if (cfg.provider === 'cloudflare' && !cfg.accountId) return { error: 'Enter your Cloudflare Account ID in Settings before using Workers AI.' };
  const context = (payload && payload.context) || null;
  const manualQuestion = (payload && payload.question) || '';
  const manualOptions = (payload && payload.options) || [];
  let image = (payload && payload.image) || '';
  if (typeof image === 'string') {
    if (/^data:image\//i.test(image)) { /* data URL is ready */ }
    else if (/^[A-Za-z0-9+/]+=*$/.test(image) && image.length > 100) image = 'data:image/png;base64,' + image;
    else image = '';
  } else image = '';
  const manualText = [
    manualQuestion ? 'MANUAL_QUESTION: ' + manualQuestion : '',
    (manualOptions && manualOptions.length) ? 'MANUAL_OPTIONS:\n' + manualOptions.map(function (o, i) { return (o.label || String.fromCharCode(65 + i)) + ') ' + (o.text || ''); }).join('\n') : ''
  ].filter(Boolean).join('\n');
  const contextText = formatContext(context);
  const questionText = [manualText, contextText].filter(Boolean).join('\n\n');
  if (!image && questionText.trim().length < 12) return { error: 'Could not extract enough readable question text.' };
  const hash = await sha256(cfg.provider + ':' + cfg.modelId + '\n' + questionText + '\n' + image);
  const cached = await cacheGet(hash);
  if (cached) {
    if (cached.question_type === 'multiple_choice') {
      SnapAnswerUtils.applyMultipleChoiceResolution(cached, SnapAnswerUtils.resolveMultipleChoice(context && context.option_groups, cached));
    }
    cached.cached = true;
    return cached;
  }
  const system = SYSTEM_PROMPT + ' Return valid JSON with question_type, question, answer, answer_text, answer_parts, selected_letters, selected_texts, selected_option_ids, explanation, confidence, support_status, multiple_correct, and input_field_hint. For multiple choice, choose only among supplied options and include their exact IDs, exact selected_letters, and exact selected_texts; keep all three consistent. For multiple question groups, include one exact ID per answer. For ambiguous or uncertain questions, set support_status to uncertain and confidence below 0.65. For fill-in-the-blank, return only the exact text for each blank in answer_parts (each item has a label such as Blank 1 and an answer); keep answer/answer_text free of explanations. If matching columns are required, set question_type to unsupported_matching and leave the answer blank.';
  const userParts = [{ type: 'text', text: (questionText || 'Read the question in the image and answer it.') + '\n\nReturn JSON only.' }];
  if (image) userParts.push({ type: 'image_url', image_url: { url: image } });
  let completion;
  try {
    completion = await providerChat(cfg, [{ role: 'system', content: system }, { role: 'user', content: userParts }], true, 60000);
  } catch (e) { return { error: String(e && e.message ? e.message : e) }; }
  const raw = extractJson(completion.content);
  if (!raw) return { error: PROVIDER_NAMES[cfg.provider] + ' did not return valid JSON. Please retry or simplify the question.' };
  const validated = (typeof SnapValidate !== 'undefined' && SnapValidate.validateResult) ? SnapValidate.validateResult(raw) : null;
  if (!validated || !validated.ok) return { error: (validated && validated.error) || PROVIDER_NAMES[cfg.provider] + ' returned an invalid answer.' };
  const result = validated.result;
  if (manualQuestion && !result.question) result.question = manualQuestion;
  if (result.question_type === 'multiple_choice') {
    const resolution = SnapAnswerUtils.resolveMultipleChoice(context && context.option_groups, result);
    SnapAnswerUtils.applyMultipleChoiceResolution(result, resolution);
    if (resolution.ok && !result.question && context.option_groups[0].question) result.question = context.option_groups[0].question;
  }
  if (payload && payload.captureId) result.capture_id = payload.captureId;
  await consumeQuota();
  await cacheSet(hash, result);
  return result;
}

async function chatQuestion(payload) {
  const cfg = await getApiConfig();
  if (!cfg.apiKey) return { error: 'No ' + PROVIDER_NAMES[cfg.provider] + ' API key saved.' };
  const message = String((payload && payload.message) || '').trim();
  if (!message) return { error: 'Empty message.' };
  try {
    const result = await providerChat(cfg, [{ role: 'system', content: 'You are SnapGPT. Give a clear, concise answer.' }, { role: 'user', content: message }], false, 45000);
    return { reply: result.content };
  } catch (e) { return { error: String(e && e.message ? e.message : e) }; }
}

async function testConnection(providerOverride, modelOverride, accountIdOverride) {
  const cfg = await getApiConfig(providerOverride);
  if (modelOverride) cfg.modelId = String(modelOverride).trim();
  if (cfg.provider === 'cloudflare' && accountIdOverride !== undefined) cfg.accountId = String(accountIdOverride || '').trim();
  if (!cfg.apiKey) return { ok: false, failedStage: 'reading-saved-configuration', error: 'No ' + PROVIDER_NAMES[cfg.provider] + ' API key saved. Enter it and click Save API Key.', hasApiKey: false, apiRoot: cfg.apiRoot, endpointPath: '/chat/completions' };
  if (cfg.provider === 'cloudflare' && !cfg.accountId) return { ok: false, failedStage: 'reading-saved-configuration', error: 'Enter your Cloudflare Account ID in Settings before testing Workers AI.', hasApiKey: true, apiRoot: cfg.apiRoot };
  try {
    const result = await providerChat(cfg, [{ role: 'system', content: 'Reply with a JSON object containing a single key status and value OK.' }, { role: 'user', content: 'Test the connection. Return {"status":"OK"}.' }], true, 30000);
    return { ok: true, failedStage: null, provider: cfg.provider, model: cfg.modelId, reply: result.content.slice(0, 120), apiRoot: cfg.apiRoot, endpointPath: '/chat/completions', httpStatus: result.response.status, hasApiKey: true, receivedHttpResponse: true };
  } catch (e) {
    return { ok: false, failedStage: 'testing-' + cfg.provider + '-chat-completion', error: String(e && e.message ? e.message : e), provider: cfg.provider, model: cfg.modelId, apiRoot: cfg.apiRoot, endpointPath: '/chat/completions', hasApiKey: true };
  }
}

function applyHighlightOnTab(tabId, result) {
  if (!tabId || !result) return;
  try {
    const captureId = result && result.capture_id ? result.capture_id : (result && result.captureId) || null;
    chrome.tabs.sendMessage(tabId, { type: 'applyResult', result: result, captureId: captureId }, function (resp) {
      if (chrome.runtime.lastError) {}
      getStorage(['lastResult']).then(async function (s) {
        const lr = s.lastResult || {};
        lr.highlighted = !!(resp && (resp.highlightedCount > 0 || resp.field));
        lr.highlightCount = resp ? resp.highlightedCount : 0;
        lr.fieldHighlighted = resp ? !!resp.field : false;
        if (lr.result && resp && resp.reason) lr.result.highlight_reason = resp.reason;
        await setStorage({ lastResult: lr });
      });
    });
  } catch (e) {}
}

chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg || !msg.type) return;

  if (msg.type === 'getSettings') {
    getApiConfig().then(function (cfg) {
      return getStorage(['settings']).then(function (s) {
        const configured = {};
        VALID_PROVIDERS.forEach(function (id) { configured[id] = !!cfg.apiKeys[id]; });
        sendResponse({ settings: s.settings || {}, api: { provider: cfg.provider, apiRoot: cfg.apiRoot, modelId: cfg.modelId, accountId: cfg.accountId, dailyQuotaLimit: cfg.dailyQuotaLimit, hasApiKey: !!cfg.apiKey, configured: configured, providerConfigs: cfg.providerConfigs } });
      });
    }).catch(function (e) { sendResponse({ error: String(e && e.message ? e.message : e) }); });
    return true;
  }
  if (msg.type === 'getQuota') { getQuota().then(sendResponse).catch(function (e) { sendResponse({ error: String(e) }); }); return true; }
  if (msg.type === 'verifyApiKeyPresence') {
    (async function () {
      try {
        const cfg = await getApiConfig();
        const hasKey = !!cfg.apiKey;
        sendResponse({ ok: true, hasKey: hasKey, isNonEmpty: hasKey });
      } catch (e) { sendResponse({ ok: false, error: String(e && e.message ? e.message : e) }); }
    })();
    return true;
  }
  if (msg.type === 'storageSelfTest') {
    (async function () {
      try {
        const key = String(msg.key || '').trim();
        if (!key) { sendResponse({ ok: false, error: 'Test key is empty.' }); return; }
        const s = await getStorage([key]);
        sendResponse({ ok: true, hasValue: !!(s && s[key]), valueLength: s && s[key] ? String(s[key]).length : 0 });
      } catch (e) { sendResponse({ ok: false, error: String(e && e.message ? e.message : e) }); }
    })();
    return true;
  }
  if (msg.type === 'setApiConfig') {
    (async function () {
      try {
        const raw = msg.config || {};
        const provider = normalizeProvider(raw.provider || msg.provider || 'groq');
        const currentStore = await getStorage(['providerConfigs']);
        const providerConfigs = Object.assign({}, currentStore.providerConfigs || {});
        const prior = Object.assign({}, providerConfigs[provider] || {});
        const requestedModel = String(raw.modelId || raw.model || '').trim();
        if (requestedModel) prior.modelId = requestedModel;
        if (provider === 'cloudflare' && raw.accountId !== undefined) prior.accountId = String(raw.accountId || '').trim();
        providerConfigs[provider] = prior;
        const cfg = normalizeApiConfig({ provider: provider, providerConfigs: providerConfigs, dailyQuotaLimit: raw.dailyQuotaLimit });
        const toSave = { provider: provider, providerConfigs: providerConfigs, apiRoot: cfg.apiRoot, modelId: cfg.modelId, dailyQuotaLimit: cfg.dailyQuotaLimit };
        if (msg.settings) toSave.settings = msg.settings;
        await setStorage(toSave);
        let hasApiKey = false;
        if (msg.removeKey === true) await removeProviderApiKey(provider);
        else if (typeof msg.apiKey === 'string' && msg.apiKey.trim()) await saveProviderApiKey(provider, msg.apiKey.trim());
        const keys = await getProviderApiKeys();
        hasApiKey = !!keys[provider];
        sendResponse({ ok: true, provider: provider, apiRoot: cfg.apiRoot, modelId: cfg.modelId, hasApiKey: hasApiKey });
      } catch (e) { sendResponse({ error: String(e && e.message ? e.message : e) }); }
    })();
    return true;
  }
  if (msg.type === 'saveProviderKey' || msg.type === 'removeProviderKey') {
    (async function () {
      try {
        const provider = normalizeProvider(msg.provider);
        if (msg.type === 'removeProviderKey') await removeProviderApiKey(provider);
        else {
          const key = String(msg.apiKey || '').trim();
          if (!key) { sendResponse({ ok: false, error: 'Enter an API key before saving.' }); return; }
          await saveProviderApiKey(provider, key);
        }
        const apiKeys = await getProviderApiKeys();
        sendResponse({ ok: true, provider: provider, hasApiKey: !!apiKeys[provider] });
      } catch (e) { sendResponse({ ok: false, error: String(e && e.message ? e.message : e) }); }
    })();
    return true;
  }
  if (msg.type === 'listModels') {
    (async function () {
      try {
        const provider = normalizeProvider(msg.provider);
        const s = await getStorage(['providerConfigs']);
        const saved = (s.providerConfigs && s.providerConfigs[provider]) || {};
        const apiKey = (await getProviderApiKeys())[provider];
        sendResponse(await listProviderModels(provider, apiKey, msg.accountId || saved.accountId || ''));
      } catch (e) { sendResponse({ error: String(e && e.message ? e.message : e) }); }
    })();
    return true;
  }
  if (msg.type === 'setSettings') { setStorage({ settings: msg.settings || {} }).then(function () { sendResponse({ ok: true }); }).catch(function (e) { sendResponse({ error: String(e) }); }); return true; }
  if (msg.type === 'answerQuestion') {
    (async function () {
      try {
        const result = await answerQuestion(msg.payload || {});
        if (result && !result.error) await setStorage({ lastResult: { result: result, state: 'answer', timestamp: Date.now(), highlighted: null } });
        else await setStorage({ lastResult: { result: result, state: 'error', error: (result && result.error) || 'Unknown error', timestamp: Date.now(), highlighted: false } });
        sendResponse(result);
      } catch (e) { sendResponse({ error: String(e && e.message ? e.message : e) }); }
    })();
    return true;
  }
  if (msg.type === 'chat') {
    (async function () { try { sendResponse(await chatQuestion(msg.payload || {})); } catch (e) { sendResponse({ error: String(e && e.message ? e.message : e) }); } })();
    return true;
  }
  if (msg.type === 'testConnection') {
    (async function () { try { sendResponse(await testConnection(msg.provider, msg.modelId, msg.accountId)); } catch (e) { sendResponse({ ok: false, error: String(e && e.message ? e.message : e) }); } })();
    return true;
  }
  if (msg.type === 'regionSelected') {
    (async function () {
      try {
        const windowId = sender.tab ? sender.tab.windowId : null;
        const dataUrl = await new Promise(function (resolve) { try { chrome.tabs.captureVisibleTab(windowId, { format: 'png' }, resolve); } catch (e) { resolve(null); } });
        sendResponse({ image: dataUrl, rect: msg.rect, dpr: (msg.dpr || 1) });
      } catch (e) { sendResponse({ image: null, error: String(e && e.message ? e.message : e) }); }
    })();
    return true;
  }
  if (msg.type === 'getLastResult') { getStorage(['lastResult']).then(function (s) { sendResponse(s.lastResult || null); }).catch(function (e) { sendResponse(null); }); return true; }
  if (msg.type === 'clearLastResult') { setStorage({ lastResult: null }).then(function () { sendResponse({ ok: true }); }); return true; }
  if (msg.type === 'clearHighlights') {
    chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) { const tabId = tabs && tabs[0] ? tabs[0].id : null; if (tabId) chrome.tabs.sendMessage(tabId, { type: 'clear' }, function () {}); });
    sendResponse({ ok: true });
    return true;
  }
});

chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg || msg.type !== 'solveRegion') return;
  (async function () {
    try {
      const tabId = sender.tab ? sender.tab.id : null;
      await setStorage({ lastResult: { state: 'processing', timestamp: Date.now(), highlighted: null } });
      const result = await answerQuestion({ image: msg.image, context: msg.context, captureId: msg.captureId });
      if (result && !result.error) {
        if (msg.captureId) result.capture_id = msg.captureId;
        await setStorage({ lastResult: { result: result, state: 'answer', timestamp: Date.now(), highlighted: null, capture_id: msg.captureId } });
        applyHighlightOnTab(tabId, result);
      } else {
        await setStorage({ lastResult: { result: result, state: 'error', error: (result && result.error) || 'Unknown error', timestamp: Date.now(), highlighted: false } });
        try {
          chrome.tabs.sendMessage(tabId, { type: 'showAnswerOverlay', text: 'Answer error: ' + ((result && result.error) || 'Unknown error') }, function () {
            if (chrome.runtime.lastError) {}
          });
        } catch (e) {}
      }
    } catch (e) {}
  })();
  sendResponse({ ok: true });
  return true;
});
