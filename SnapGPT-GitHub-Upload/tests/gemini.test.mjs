import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const cases = [];
function it(name, fn) { cases.push({ name, fn }); }

function load(name) {
  const code = readFileSync(name, 'utf8').replace(/importScripts\([^)]*\);?/g, '');
  eval(code);
}
load('lib/gemini.js');

const gemini = globalThis.SnapGemini;

it('normalizeModel returns default for empty input', () => {
  assert.equal(gemini.normalizeModel(''), 'gemini-1.5-flash');
  assert.equal(gemini.normalizeModel(null), 'gemini-1.5-flash');
  assert.equal(gemini.normalizeModel(undefined), 'gemini-1.5-flash');
});

it('normalizeModel accepts exact model names', () => {
  assert.equal(gemini.normalizeModel('gemini-1.5-flash'), 'gemini-1.5-flash');
  assert.equal(gemini.normalizeModel('gemini-1.5-flash-8b'), 'gemini-1.5-flash-8b');
  assert.equal(gemini.normalizeModel('gemini-1.5-pro'), 'gemini-1.5-pro');
  assert.equal(gemini.normalizeModel('gemini-1.0-pro'), 'gemini-1.0-pro');
});

it('normalizeModel handles case variations', () => {
  assert.equal(gemini.normalizeModel('GEMINI-1.5-FLASH'), 'gemini-1.5-flash');
  assert.equal(gemini.normalizeModel('Gemini-1.5-Flash'), 'gemini-1.5-flash');
});

it('normalizeModel maps aliases to closest model', () => {
  assert.equal(gemini.normalizeModel('flash'), 'gemini-1.5-flash');
  assert.equal(gemini.normalizeModel('flash-8b'), 'gemini-1.5-flash-8b');
  assert.equal(gemini.normalizeModel('pro'), 'gemini-1.0-pro');
  assert.equal(gemini.normalizeModel('1.5-pro'), 'gemini-1.5-pro');
  assert.equal(gemini.normalizeModel('unknown-model'), 'gemini-1.5-flash');
});

it('getDefaultModel returns flash', () => {
  assert.equal(gemini.getDefaultModel(), 'gemini-1.5-flash');
});

it('getSupportedModels returns all models', () => {
  const models = gemini.getSupportedModels();
  assert.equal(models.length, 4);
  assert.deepEqual(models, ['gemini-1.5-flash', 'gemini-1.5-flash-8b', 'gemini-1.5-pro', 'gemini-1.0-pro']);
});

it('buildGenerateUrl creates correct URL', () => {
  const url = gemini.buildGenerateUrl('gemini-1.5-flash', 'test-key', false);
  assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=test-key');
});

it('buildGenerateUrl creates streaming URL when requested', () => {
  const url = gemini.buildGenerateUrl('gemini-1.5-flash', 'test-key', true);
  assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:streamGenerateContent?key=test-key');
});

it('createSystemPrompt returns expected prompt', () => {
  const prompt = gemini.createSystemPrompt();
  assert.ok(prompt.includes('SnapGPT'));
  assert.ok(prompt.includes('JSON'));
  assert.ok(prompt.includes('multiple_choice'));
  assert.ok(prompt.includes('fill-in-the-blank'));
});

it('createUserPrompt includes question and options', () => {
  const context = {
    option_groups: [{
      options: [
        { id: 'opt_0_0', text: 'Option A' },
        { id: 'opt_0_1', text: 'Option B' }
      ]
    }]
  };
  const prompt = gemini.createUserPrompt('What is 2+2?', context);
  assert.ok(prompt.includes('What is 2+2?'));
  assert.ok(prompt.includes('Option A'));
  assert.ok(prompt.includes('Option B'));
  assert.ok(prompt.includes('opt_0_0'));
  assert.ok(prompt.includes('opt_0_1'));
  assert.ok(prompt.includes('JSON'));
});

it('createUserPrompt works without context', () => {
  const prompt = gemini.createUserPrompt('What is 2+2?', null);
  assert.ok(prompt.includes('What is 2+2?'));
  assert.ok(prompt.includes('JSON'));
});

it('buildRequestBody creates valid request structure', () => {
  const body = gemini.buildRequestBody('sys', 'user');
  assert.ok(body.contents);
  assert.equal(body.contents.length, 3);
  assert.equal(body.contents[0].role, 'user');
  assert.equal(body.contents[1].role, 'model');
  assert.equal(body.contents[2].role, 'user');
  assert.ok(body.generationConfig);
  assert.equal(body.generationConfig.responseMimeType, 'application/json');
  assert.ok(body.safetySettings);
});

it('buildRequestBody allows custom generationConfig', () => {
  const body = gemini.buildRequestBody('sys', 'user', { temperature: 0.5, maxOutputTokens: 1000 });
  assert.equal(body.generationConfig.temperature, 0.5);
  assert.equal(body.generationConfig.maxOutputTokens, 1000);
});

it('parseGeminiResponse parses valid JSON', () => {
  const json = '{"question_type": "multiple_choice", "answer": "A", "explanation": "Test"}';
  const parsed = gemini.parseGeminiResponse(json);
  assert.ok(parsed);
  assert.equal(parsed.question_type, 'multiple_choice');
  assert.equal(parsed.answer, 'A');
});

it('parseGeminiResponse handles markdown fenced JSON', () => {
  const md = '```json\n{"question_type": "written_answer", "answer": "42"}\n```';
  const parsed = gemini.parseGeminiResponse(md);
  assert.ok(parsed);
  assert.equal(parsed.question_type, 'written_answer');
  assert.equal(parsed.answer, '42');
});

it('parseGeminiResponse extracts JSON from mixed text', () => {
  const mixed = 'Here is the answer:\n{"question_type": "calculation", "answer": "3.14"}\nEnd.';
  const parsed = gemini.parseGeminiResponse(mixed);
  assert.ok(parsed);
  assert.equal(parsed.question_type, 'calculation');
  assert.equal(parsed.answer, '3.14');
});

it('parseGeminiResponse returns null for invalid JSON', () => {
  assert.equal(gemini.parseGeminiResponse('not json'), null);
  assert.equal(gemini.parseGeminiResponse(''), null);
  assert.equal(gemini.parseGeminiResponse(null), null);
});

it('parseGeminiResponse rejects control characters', () => {
  const withControl = '{"answer": "test\x00value"}';
  assert.equal(gemini.parseGeminiResponse(withControl), null);
});

it('extractTextFromResponse handles candidates format', () => {
  const resp = {
    candidates: [{
      content: { parts: [{ text: 'Hello' }, { text: ' World' }] }
    }]
  };
  assert.equal(gemini.extractTextFromResponse(resp), 'Hello World');
});

it('extractTextFromResponse handles content format', () => {
  const resp = { content: { parts: [{ text: 'Direct' }] }};
  assert.equal(gemini.extractTextFromResponse(resp), 'Direct');
});

it('extractTextFromResponse handles string', () => {
  assert.equal(gemini.extractTextFromResponse('plain string'), 'plain string');
});

it('extractTextFromResponse returns empty for invalid', () => {
  assert.equal(gemini.extractTextFromResponse(null), '');
  assert.equal(gemini.extractTextFromResponse({}), '');
  assert.equal(gemini.extractTextFromResponse({ candidates: [] }), '');
});

it('mapError returns correct messages for status codes', () => {
  const err400 = gemini.mapError('bad request', 400);
  assert.equal(err400.ok, false);
  assert.ok(err400.error.includes('Invalid request'));

  const err401 = gemini.mapError('unauthorized', 401);
  assert.ok(err401.error.includes('Invalid API key'));

  const err429 = gemini.mapError('rate limit', 429);
  assert.ok(err429.error.includes('Rate limit'));
  assert.ok(err429.error.includes('15 requests/minute'));
});

let pass = 0, fail = 0;
for (const c of cases) {
  try { await c.fn(); console.log('PASS', c.name); pass++; }
  catch (e) { console.log('FAIL', c.name, '-', e.message); fail++; }
}
console.log('Summary: ' + pass + ' passed, ' + fail + ' failed');
if (fail > 0) process.exit(1);