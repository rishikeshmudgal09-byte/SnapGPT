import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const cases = [];
function it(name, fn) { cases.push({ name, fn }); }
function makeChrome() {
  const store = {}, listeners = [];
  return {
    storage: { local: {
      get(keys, cb) { const out = {}; (Array.isArray(keys) ? keys : [keys]).forEach(k => { if (Object.hasOwn(store, k)) out[k] = store[k]; }); cb(out); },
      set(obj, cb) { Object.assign(store, obj); if (cb) cb(); },
      remove(keys, cb) { (Array.isArray(keys) ? keys : [keys]).forEach(k => delete store[k]); if (cb) cb(); }
    }, onChanged: { addListener() {} } },
    runtime: { onMessage: { listeners, addListener(fn) { listeners.push(fn); } }, lastError: null },
    tabs: { query(q, cb) { cb([]); }, sendMessage() {}, captureVisibleTab() {} },
    scripting: { executeScript() {}, insertCSS() {} },
    sendMessage(typeOrMsg, payload) {
      const msg = typeof typeOrMsg === 'string' ? { type: typeOrMsg, ...(payload || {}) } : typeOrMsg;
      return new Promise(resolve => { let done = false; const send = value => { if (!done) { done = true; resolve(value); } }; listeners.forEach(fn => fn(msg, { tab: { id: 1, windowId: 1 } }, send)); });
    }, store
  };
}
const chrome = makeChrome(); globalThis.chrome = chrome;
globalThis.crypto ||= (await import('node:crypto')).webcrypto;
function load(name) { eval(readFileSync(name, 'utf8').replace(/importScripts\([^)]*\);?/g, '')); }
load('lib/settings.js'); load('lib/validate.js'); load('lib/answerUtils.js'); load('lib/providers.js'); load('background.js');
function mockFetch(handler) { globalThis.fetch = async (url, opts) => handler(String(url), opts || {}); }
const openAiOk = content => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
const cohereOk = content => new Response(JSON.stringify({ message: { content: [{ type: 'text', text: content }] } }), { status: 200 });
async function configure(provider, apiKey, modelId, accountId) {
  const config = { provider, modelId, dailyQuotaLimit: 50 };
  if (accountId) config.accountId = accountId;
  const saved = await chrome.sendMessage({ type: 'setApiConfig', config });
  assert.equal(saved.ok, true);
  return chrome.sendMessage({ type: 'saveProviderKey', provider, apiKey });
}

it('defaults to Groq and keeps its existing model as the primary provider', async () => {
  const cfg = await chrome.sendMessage('getSettings');
  assert.equal(cfg.api.provider, 'groq');
  assert.equal(cfg.api.apiRoot, 'https://api.groq.com/openai/v1');
  assert.equal(cfg.api.modelId, 'qwen/qwen3.8-27b');
  assert.equal(cfg.api.configured.groq, false);
  assert.equal(JSON.stringify(cfg).includes('apiKeys'), false);
});

it('continues to recognize the former single Groq key without exposing it', async () => {
  chrome.store.apiKey = 'legacy-key';
  const cfg = await chrome.sendMessage('getSettings');
  assert.equal(cfg.api.configured.groq, true);
  assert.equal(chrome.store.apiKey, 'legacy-key');
  assert.equal(JSON.stringify(cfg).includes('legacy-key'), false);
});

it('keeps separate keys and model selections when switching providers', async () => {
  await configure('groq', 'groq-user-key', 'qwen/qwen3.8-27b');
  await configure('mistral', 'mistral-user-key', 'mistral-small-2603');
  await configure('cohere', 'cohere-user-key', 'command-r7b-12-2024');
  assert.equal(chrome.store.snapgptApiKey_groq, 'groq-user-key');
  assert.equal(chrome.store.snapgptApiKey_mistral, 'mistral-user-key');
  assert.equal(chrome.store.snapgptApiKey_cohere, 'cohere-user-key');
  assert.equal(chrome.store.providerConfigs.groq.modelId, 'qwen/qwen3.8-27b');
  assert.equal(chrome.store.providerConfigs.mistral.modelId, 'mistral-small-2603');
  assert.equal(chrome.store.providerConfigs.cohere.modelId, 'command-r7b-12-2024');
  const cfg = await chrome.sendMessage('getSettings');
  assert.equal(cfg.api.provider, 'cohere');
  assert.deepEqual(cfg.api.configured, { groq: true, openrouter: false, mistral: true, cloudflare: false, cohere: true, nvidia: false });
  assert.equal(JSON.stringify(cfg).includes('cohere-user-key'), false);
});

it('stores provider keys in independent entries when saved at the same time', async () => {
  await Promise.all([
    chrome.sendMessage({ type: 'saveProviderKey', provider: 'groq', apiKey: 'parallel-groq-key' }),
    chrome.sendMessage({ type: 'saveProviderKey', provider: 'cohere', apiKey: 'parallel-cohere-key' }),
    chrome.sendMessage({ type: 'saveProviderKey', provider: 'nvidia', apiKey: 'parallel-nvidia-key' })
  ]);
  assert.equal(chrome.store.snapgptApiKey_groq, 'parallel-groq-key');
  assert.equal(chrome.store.snapgptApiKey_cohere, 'parallel-cohere-key');
  assert.equal(chrome.store.snapgptApiKey_nvidia, 'parallel-nvidia-key');
});

it('verifies writes and removes only the selected provider key', async () => {
  const originalSet = chrome.storage.local.set;
  chrome.storage.local.set = (obj, cb) => {
    if (Object.hasOwn(obj, 'snapgptApiKey_openrouter')) { if (cb) cb(); return; }
    originalSet(obj, cb);
  };
  const failed = await chrome.sendMessage({ type: 'saveProviderKey', provider: 'openrouter', apiKey: 'not-persisted' });
  assert.equal(failed.ok, false);
  assert.match(failed.error, /was not saved/);
  chrome.storage.local.set = originalSet;
  await chrome.sendMessage({ type: 'saveProviderKey', provider: 'groq', apiKey: 'keep-groq' });
  await chrome.sendMessage({ type: 'saveProviderKey', provider: 'openrouter', apiKey: 'remove-openrouter' });
  const removed = await chrome.sendMessage({ type: 'removeProviderKey', provider: 'openrouter' });
  assert.equal(removed.ok, true);
  assert.equal(removed.hasApiKey, false);
  assert.equal(chrome.store.snapgptApiKey_groq, 'keep-groq');
  assert.equal(chrome.store.snapgptApiKey_openrouter, undefined);
});

it('uses the explicitly selected provider for a connection test even if selection persistence is still pending', async () => {
  await chrome.sendMessage({ type: 'saveProviderKey', provider: 'openrouter', apiKey: 'specific-provider-key' });
  let observed;
  mockFetch(async (url, options) => { observed = { url, auth: options.headers.Authorization, body: JSON.parse(options.body) }; return openAiOk('{"status":"OK"}'); });
  const result = await chrome.sendMessage({ type: 'testConnection', provider: 'openrouter' });
  assert.equal(result.ok, true);
  assert.equal(observed.url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(observed.auth, 'Bearer specific-provider-key');
  assert.equal(observed.body.model, 'openrouter/free');
});

it('routes one request through each provider adapter with its own endpoint, model, and auth', async () => {
  const casesByProvider = [
    ['groq', 'qwen/qwen3.8-27b', 'groq-key', 'https://api.groq.com/openai/v1/chat/completions'],
    ['openrouter', 'openrouter/free', 'openrouter-key', 'https://openrouter.ai/api/v1/chat/completions'],
    ['mistral', 'mistral-small-2603', 'mistral-key', 'https://api.mistral.ai/v1/chat/completions'],
    ['cloudflare', '@cf/meta/llama-3.2-11b-vision-instruct', 'cloudflare-key', 'https://api.cloudflare.com/client/v4/accounts/acct-123/ai/v1/chat/completions'],
    ['cohere', 'command-a-vision-07-2025', 'cohere-key', 'https://api.cohere.com/v2/chat'],
    ['nvidia', 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning', 'nvidia-key', 'https://integrate.api.nvidia.com/v1/chat/completions']
  ];
  for (const [provider, model, key, expectedUrl] of casesByProvider) {
    await configure(provider, key, model, provider === 'cloudflare' ? 'acct-123' : '');
    let seen;
    mockFetch(async (url, opts) => {
      seen = { url, opts, body: JSON.parse(opts.body) };
      return provider === 'cohere' ? cohereOk('{"status":"OK"}') : openAiOk('{"status":"OK"}');
    });
    const result = await chrome.sendMessage('testConnection');
    assert.equal(result.ok, true, provider);
    assert.equal(result.provider, provider);
    assert.equal(result.model, model);
    assert.equal(seen.url, expectedUrl);
    assert.equal(seen.opts.headers.Authorization, 'Bearer ' + key);
    assert.equal(seen.body.model, model);
    if (provider === 'cohere') assert.equal(seen.body.max_tokens, 2048);
    if (provider === 'groq') assert.equal(seen.body.max_completion_tokens, 2048);
    assert.equal(JSON.stringify(result).includes(key), false);
  }
});

it('uses the selected model for answer generation and preserves screenshot inputs', async () => {
  await configure('groq', 'groq-user-key', 'qwen/qwen3.8-27b');
  let sent;
  mockFetch(async (_url, opts) => { sent = JSON.parse(opts.body); return openAiOk(JSON.stringify({ question_type: 'written_answer', question: 'What is 2 + 2?', answer: '4', answer_text: '4' })); });
  const res = await chrome.sendMessage({ type: 'answerQuestion', payload: { image: 'data:image/png;base64,' + 'A'.repeat(120), context: { text: 'What is 2 + 2?' } } });
  assert.equal(res.answer, '4');
  assert.equal(sent.messages[1].content[1].type, 'image_url');
  assert.equal(sent.model, 'qwen/qwen3.8-27b');
});

it('loads live model lists and only offers OpenRouter free models', async () => {
  await configure('openrouter', 'or-key', 'openrouter/free');
  mockFetch(async url => {
    assert.equal(url, 'https://openrouter.ai/api/v1/models');
    return new Response(JSON.stringify({ data: [
      { id: 'author/free-chat:free', name: 'Free Chat', architecture: { input_modalities: ['text'], output_modalities: ['text'] }, pricing: { prompt: '0', completion: '0' } },
      { id: 'author/paid-chat', name: 'Paid Chat', architecture: { input_modalities: ['text'], output_modalities: ['text'] }, pricing: { prompt: '1', completion: '1' } }
    ] }), { status: 200 });
  });
  const response = await chrome.sendMessage({ type: 'listModels', provider: 'openrouter' });
  assert.equal(response.defaultModel, 'openrouter/free');
  assert.deepEqual(response.models.map(model => model.id), ['openrouter/free', 'author/free-chat:free']);
});

it('lists account models from Groq, Mistral, Cloudflare and Cohere APIs', async () => {
  const inputs = [
    ['groq', 'groq-list-key', 'https://api.groq.com/openai/v1/models', { data: [{ id: 'llama-3.3-70b-versatile', active: true }, { id: 'whisper-large-v3', active: true }] }, ['llama-3.3-70b-versatile']],
    ['mistral', 'mistral-list-key', 'https://api.mistral.ai/v1/models', [{ id: 'mistral-small-2603', capabilities: { completion_chat: true, vision: true } }, { id: 'mistral-embed', capabilities: { completion_chat: false } }], ['mistral-small-2603']],
    ['cloudflare', 'cf-list-key', 'https://api.cloudflare.com/client/v4/accounts/acct-list/ai/models/search?task=text-generation&hide_experimental=true&per_page=100', { success: true, result: [{ name: '@cf/meta/llama-3.2-11b-vision-instruct', task: 'text-generation', description: 'Vision model' }, { name: '@cf/zai-org/glm-5.3-flash', task: 'text-generation' }] }, ['@cf/meta/llama-3.2-11b-vision-instruct']],
    ['cohere', 'cohere-list-key', 'https://api.cohere.com/v1/models?endpoint=chat&page_size=1000', { models: [{ name: 'command-a-vision-07-2025', endpoints: ['chat'], is_deprecated: false }, { name: 'embed-v4', endpoints: ['embed'], is_deprecated: false }] }, ['command-a-vision-07-2025']]
  ];
  for (const [provider, key, expectedUrl, data, ids] of inputs) {
    await configure(provider, key, provider === 'cloudflare' ? '@cf/meta/llama-3.2-11b-vision-instruct' : undefined, provider === 'cloudflare' ? 'acct-list' : '');
    mockFetch(async url => { assert.equal(url, expectedUrl); return new Response(JSON.stringify(data), { status: 200 }); });
    const response = await chrome.sendMessage({ type: 'listModels', provider, accountId: provider === 'cloudflare' ? 'acct-list' : '' });
    assert.equal(response.provider, provider);
    assert.deepEqual(response.models.map(model => model.id), ids);
  }
});

it('uses the maintained NVIDIA catalog without inventing a model-list endpoint', async () => {
  const result = await chrome.sendMessage({ type: 'listModels', provider: 'nvidia' });
  assert.equal(result.source, 'maintained');
  assert.ok(result.models.some(model => model.id === 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning' && model.supportsVision));
});

it('reports invalid keys, rate limits, and quota errors without switching providers', async () => {
  await configure('mistral', 'bad-key', 'mistral-small-2603');
  let calls = 0;
  mockFetch(async () => { calls++; return new Response('{"message":"invalid API key"}', { status: 401 }); });
  const invalid = await chrome.sendMessage('testConnection');
  assert.equal(invalid.ok, false); assert.match(invalid.error, /Mistral AI rejected the API key/); assert.equal(calls, 1);
  mockFetch(async () => { calls++; return new Response('{"message":"too many requests"}', { status: 429, headers: { 'retry-after': '9' } }); });
  const limited = await chrome.sendMessage('testConnection');
  assert.match(limited.error, /Mistral AI rate limit or free-tier quota reached/); assert.match(limited.error, /9 seconds/); assert.equal(calls, 2);
  mockFetch(async () => new Response('{"message":"billing limit reached"}', { status: 402 }));
  const quota = await chrome.sendMessage('testConnection');
  assert.match(quota.error, /SnapGPT does not enable billing/);
  assert.equal((await chrome.sendMessage('getSettings')).api.provider, 'mistral');
});

it('requires a Cloudflare account ID and reports missing selected-provider keys', async () => {
  chrome.store.apiKeys = {};
  chrome.store.providerConfigs = {};
  Object.keys(chrome.store).filter(key => key.startsWith('snapgptApiKey_')).forEach(key => delete chrome.store[key]);
  const saved = await chrome.sendMessage({ type: 'setApiConfig', config: { provider: 'cloudflare', modelId: '@cf/meta/llama-3.2-11b-vision-instruct' } });
  assert.equal(saved.ok, true);
  const noAccount = await chrome.sendMessage({ type: 'listModels', provider: 'cloudflare' });
  assert.match(noAccount.error, /Account ID/);
  const noKey = await chrome.sendMessage('testConnection');
  assert.match(noKey.error, /No Cloudflare Workers AI API key saved/);
});

for (const { name, fn } of cases) { try { await fn(); console.log('PASS', name); } catch (error) { console.error('FAIL', name, error); process.exitCode = 1; } }
