import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const S = require('../lib/settings.js');

let pass = 0, fail = 0;
function test(name, fn) { try { fn(); console.log('PASS', name); pass++; } catch (e) { console.log('FAIL', name, '-', e.message); fail++; } }

test('defaults automation', () => {
  const d = S.DEFAULT_SETTINGS;
  assert.equal(d.autoHighlight, true);
  assert.equal(d.autoSelect, false);
  assert.equal(d.autoSubmit, false);
  assert.equal(d.autoTap, false);
});
test('normalize ignores junk', () => {
  const n = S.normalizeSettings({ autoHighlight: 'yes' });
  assert.equal(n.autoHighlight, true);
});
test('normalizeApiConfig defaults to Groq', () => {
  const c = S.normalizeApiConfig({});
  assert.equal(c.apiRoot, 'https://api.groq.com/openai/v1');
  assert.equal(c.baseUrl, 'https://api.groq.com/openai/v1');
  assert.equal(c.model, 'qwen/qwen3.8-27b');
  assert.equal(c.dailyQuotaLimit, 50);
});
test('normalizeApiConfig canonicalizes settings key URL', () => {
  const c = S.normalizeApiConfig({ baseUrl: 'https://api.groq.com/openai/v1/chat/completions' });
  assert.equal(c.apiRoot, 'https://api.groq.com/openai/v1');
  assert.equal(c.corrected, false);
});
test('provider models and API roots stay scoped to each provider', () => {
  assert.equal(S.DEFAULT_MODELS.groq, 'qwen/qwen3.8-27b');
  assert.equal(S.DEFAULT_MODELS.mistral, 'mistral-small-2603');
  assert.equal(S.normalizeApiRoot('', 'cohere'), 'https://api.cohere.com/v2');
  assert.equal(S.normalizeApiRoot('', 'cloudflare'), 'https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1');
});
test('normalizeApiConfig strips chat endpoint', () => {
  const c = S.normalizeApiConfig({ baseUrl: 'https://ollama.com/api/chat' });
  assert.equal(c.apiRoot, 'https://api.groq.com/openai/v1');
});
test('automationPlan submit gate', () => {
  const p = S.automationPlan({ autoHighlight: false, autoSelect: true, autoSubmit: true, autoTap: true });
  assert.equal(p.selectTile, true);
  assert.equal(p.submit, true);
});
console.log('Summary: ' + pass + ' passed, ' + fail + ' failed');
if (fail > 0) process.exit(1);
