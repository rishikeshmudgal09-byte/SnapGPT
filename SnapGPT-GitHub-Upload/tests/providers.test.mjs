import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const P = require('../lib/providers.js');

const providers = [
  ['groq', 'https://api.groq.com/openai/v1/chat/completions', 'qwen/qwen3.8-27b'],
  ['openrouter', 'https://openrouter.ai/api/v1/chat/completions', 'openrouter/free'],
  ['mistral', 'https://api.mistral.ai/v1/chat/completions', 'mistral-small-2603'],
  ['cloudflare', 'https://api.cloudflare.com/client/v4/accounts/acct%2F1/ai/v1/chat/completions', '@cf/meta/llama-3.2-11b-vision-instruct'],
  ['cohere', 'https://api.cohere.com/v2/chat', 'command-a-vision-07-2025'],
  ['nvidia', 'https://integrate.api.nvidia.com/v1/chat/completions', 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning']
];
for (const [provider, endpoint, modelId] of providers) {
  assert.equal(P.chatEndpoint(provider, provider === 'cloudflare' ? 'acct/1' : ''), endpoint, provider + ' endpoint');
  const request = P.createChatRequest(provider, { modelId, accountId: 'acct/1', apiKey: 'test-key' }, [{ role: 'user', content: 'hello' }], true);
  assert.equal(request.endpoint, endpoint, provider + ' request endpoint');
  assert.equal(request.headers.Authorization, 'Bearer test-key', provider + ' auth');
  assert.equal(request.body.model, modelId, provider + ' model');
  if (provider === 'cohere') {
    assert.equal(request.body.max_tokens, 2048);
    assert.equal(request.body.response_format.type, 'json_object');
    assert.equal(P.extractChatText(provider, { message: { content: [{ type: 'text', text: 'done' }] } }), 'done');
  } else {
    assert.equal(request.body.max_completion_tokens, provider === 'groq' ? 2048 : undefined);
    assert.equal(P.extractChatText(provider, { choices: [{ message: { content: 'done' } }] }), 'done');
  }
}
assert.deepEqual(P.normalizeModels('openrouter', { data: [
  { id: 'vendor/eligible:free', architecture: { input_modalities: ['text'], output_modalities: ['text'] } },
  { id: 'vendor/paid', architecture: { input_modalities: ['text'], output_modalities: ['text'] } }
] }).map(model => model.id), ['vendor/eligible:free']);
assert.match(P.classifyHttp('groq', 401, '{"message":"no"}', '', 'secret-value'), /rejected the API key/);
assert.match(P.classifyHttp('groq', 429, '{"message":"secret-value"}', '12', 'secret-value'), /Retry after 12 seconds.*\[hidden\]/);
assert.equal(P.PROVIDERS.length, 6);
console.log('PASS six provider endpoints, auth, models, format-specific parsing, free filtering, and error messages');
