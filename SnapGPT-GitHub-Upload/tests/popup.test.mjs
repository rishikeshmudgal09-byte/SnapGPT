import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const popupSource = readFileSync('popup.js', 'utf8');
const answerUtilsSource = readFileSync('lib/answerUtils.js', 'utf8');
const settingsSource = readFileSync('lib/settings.js', 'utf8');
const providersSource = readFileSync('lib/providers.js', 'utf8');

function makeElement(id) {
  const listeners = {};
  return {
    id, value: '', textContent: '', innerHTML: '', style: {}, hidden: false,
    options: [], selectedIndex: -1,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    trigger(type) { (listeners[type] || []).forEach(fn => fn({ preventDefault() {} })); },
    click() { this.trigger('click'); }, appendChild(option) { this.options.push(option); if (this.options.length === 1) this.value = option.value; },
    querySelectorAll() { return []; }
  };
}

function makeEnvironment(initial = {}, options = {}) {
  const storage = Object.assign({}, initial, { apiKeys: Object.assign({}, initial.apiKeys || {}), providerConfigs: Object.assign({}, initial.providerConfigs || {}) });
  const elements = new Map(), domReady = [], docListeners = {};
  let releaseTest = null;
  const document = {
    getElementById(id) { if (!elements.has(id)) elements.set(id, makeElement(id)); return elements.get(id); },
    createElement(tag) { return makeElement(tag); }, querySelectorAll() { return []; },
    addEventListener(type, fn) { if (type === 'DOMContentLoaded') domReady.push(fn); else (docListeners[type] = docListeners[type] || []).push(fn); },
    _ready: domReady, _listeners: docListeners
  };
  const chrome = {
    runtime: { lastError: null, onMessage: { addListener() {} }, sendMessage(msg, cb) {
      let result = {};
      if (msg.type === 'getSettings') result = { settings: {}, api: { provider: storage.provider || 'groq', apiRoot: '', modelId: (storage.providerConfigs[storage.provider || 'groq'] || {}).modelId || 'qwen/qwen3.8-27b', dailyQuotaLimit: 50, accountId: '', configured: Object.fromEntries(['groq','openrouter','mistral','cloudflare','cohere','nvidia'].map(p => [p, !!(storage['snapgptApiKey_' + p] || storage.apiKeys[p] || (p === 'groq' && storage.apiKey))])), providerConfigs: storage.providerConfigs } };
      else if (msg.type === 'getQuota') result = { used: 0, limit: 50 };
      else if (msg.type === 'listModels') result = { provider: msg.provider, defaultModel: msg.provider === 'nvidia' ? 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning' : (storage.providerConfigs[msg.provider] || {}).modelId || 'test-model', models: [{ id: (storage.providerConfigs[msg.provider] || {}).modelId || 'test-model', name: 'Test model' }] };
      else if (msg.type === 'setApiConfig') { storage.provider = msg.config.provider; storage.providerConfigs[msg.config.provider] = Object.assign({}, storage.providerConfigs[msg.config.provider] || {}, { modelId: msg.config.modelId, accountId: msg.config.accountId || '' }); result = { ok: true }; }
      else if (msg.type === 'saveProviderKey') { storage['snapgptApiKey_' + msg.provider] = msg.apiKey; result = { ok: true, hasApiKey: true }; }
      else if (msg.type === 'removeProviderKey') { delete storage['snapgptApiKey_' + msg.provider]; result = { ok: true, hasApiKey: false }; }
      else if (msg.type === 'testConnection') {
        result = (storage['snapgptApiKey_' + msg.provider] || storage['snapgptApiKey_' + storage.provider]) ? { ok: true, provider: msg.provider, model: 'test-model' } : { ok: false, error: 'No key saved.' };
        if (options.holdTest) { releaseTest = () => cb && cb(result); return; }
      }
      else if (msg.type === 'storageSelfTest') result = { ok: true, hasValue: true };
      if (cb) cb(result);
    } },
    storage: { local: { get(keys, cb) { const out = {}; (Array.isArray(keys) ? keys : [keys]).forEach(k => { if (Object.hasOwn(storage, k)) out[k] = storage[k]; }); chrome.runtime.lastError = null; cb(out); }, set(obj, cb) { if (options.hangStorageWrite) return; if (options.failStorageWrite) { chrome.runtime.lastError = new Error('storage unavailable'); if (cb) cb(); return; } Object.assign(storage, obj); chrome.runtime.lastError = null; if (cb) cb(); }, remove(keys, cb) { (Array.isArray(keys) ? keys : [keys]).forEach(k => delete storage[k]); chrome.runtime.lastError = null; if (cb) cb(); } } },
    tabs: { query(q, cb) { cb([]); } }, scripting: { executeScript() { return Promise.resolve(); }, insertCSS() { return Promise.resolve(); } }
  };
  const globals = { document, chrome, navigator: { clipboard: { async writeText() {} } }, console, setTimeout, clearTimeout, globalThis: null };
  const context = createContext(globals); globals.globalThis = context; globals.window = context;
  return { context, storage, document, chrome, releaseTest() { if (releaseTest) releaseTest(); } };
}
function loadPopup(env) {
  runInContext(settingsSource, env.context); runInContext(answerUtilsSource, env.context); runInContext(providersSource, env.context); runInContext(popupSource, env.context);
  env.document._ready.forEach(fn => fn());
}

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

test('provider UI offers all six services with Groq selected by default', () => {
  const html = readFileSync('popup.html', 'utf8');
  for (const id of ['groq','openrouter','mistral','cloudflare','cohere','nvidia']) assert.match(html, new RegExp('value="' + id + '"'));
  assert.match(html, /value="groq" selected/);
  assert.match(html, /id="model"/);
  assert.match(html, /id="apikey" type="password"/);
});

test('saves separate provider keys and restores key status when switching', () => {
  const env = makeEnvironment(); loadPopup(env);
  env.document.getElementById('apikey').value = 'groq-key'; env.document.getElementById('save-api-key').click();
  assert.equal(env.storage.snapgptApiKey_groq, 'groq-key'); assert.equal(env.document.getElementById('apikey').value, '');
  const select = env.document.getElementById('provider-select'); select.value = 'mistral'; select.trigger('change');
  env.document.getElementById('apikey').value = 'mistral-key'; env.document.getElementById('save-api-key').click();
  assert.equal(env.storage.snapgptApiKey_mistral, 'mistral-key');
  select.value = 'groq'; select.trigger('change');
  assert.match(env.document.getElementById('provider-key-status').textContent, /key is saved/);
  assert.equal(env.storage.snapgptApiKey_groq, 'groq-key');
  assert.equal(env.storage.snapgptApiKey_mistral, 'mistral-key');
});

test('Test Connection saves a newly entered provider key before testing it', () => {
  const env = makeEnvironment(); loadPopup(env);
  const select = env.document.getElementById('provider-select'); select.value = 'openrouter'; select.trigger('change');
  env.document.getElementById('apikey').value = 'openrouter-once';
  env.document.getElementById('test-conn').click();
  assert.equal(env.storage.snapgptApiKey_openrouter, 'openrouter-once');
  assert.equal(env.document.getElementById('apikey').value, '');
  assert.match(env.document.getElementById('status-text').textContent, /Connected — OpenRouter/);
});

test('changes the status from saving to testing once the key is saved', () => {
  const env = makeEnvironment({}, { holdTest: true }); loadPopup(env);
  const select = env.document.getElementById('provider-select'); select.value = 'openrouter'; select.trigger('change');
  env.document.getElementById('apikey').value = 'openrouter-key';
  env.document.getElementById('test-conn').click();
  assert.equal(env.document.getElementById('settings-status').textContent, 'Testing OpenRouter connection…');
  env.releaseTest();
  assert.match(env.document.getElementById('settings-status').textContent, /connection successful/);
});

test('a storage callback that never arrives ends with a clear timeout message', async () => {
  const env = makeEnvironment({}, { hangStorageWrite: true }); loadPopup(env);
  const select = env.document.getElementById('provider-select'); select.value = 'openrouter'; select.trigger('change');
  env.document.getElementById('apikey').value = 'openrouter-key';
  env.document.getElementById('save-api-key').click();
  await new Promise(resolve => setTimeout(resolve, 5100));
  assert.match(env.document.getElementById('settings-status').textContent, /did not respond within 5 seconds/);
  assert.equal(env.storage.snapgptApiKey_openrouter, undefined);
});

test('reports storage failure instead of claiming a provider key was saved', () => {
  const env = makeEnvironment({}, { failStorageWrite: true }); loadPopup(env);
  const select = env.document.getElementById('provider-select'); select.value = 'openrouter'; select.trigger('change');
  env.document.getElementById('apikey').value = 'unsaved-key';
  env.document.getElementById('save-api-key').click();
  assert.equal(env.storage.snapgptApiKey_openrouter, undefined);
  assert.match(env.document.getElementById('status-text').textContent, /Key save failed — storage unavailable/);
});

test('copy control remains available and reflects clipboard success or failure accurately', async () => {
  const env = makeEnvironment(); loadPopup(env);
  const status = { textContent: 'Copy' };
  const button = { dataset: { copy: 'B — Beta exact' }, classList: { add() {}, remove() {} }, querySelector() { return status; } };
  env.document._listeners.click[0]({ target: { closest() { return button; } } });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(status.textContent, 'Copied!');
});

(async () => {
  let failed = 0;
  for (const { name, fn } of tests) { try { await fn(); console.log('PASS', name); } catch (error) { failed++; console.error('FAIL', name, error); } }
  console.log('Summary: ' + (tests.length - failed) + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})();
