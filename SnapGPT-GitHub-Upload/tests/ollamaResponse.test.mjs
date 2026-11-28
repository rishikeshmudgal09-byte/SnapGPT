import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const SnapOllamaResponse = require('../lib/ollamaResponse.js');

function pass(name, fn) {
  try { fn(); console.log('PASS', name); } catch (e) { console.log('FAIL', name, '-', e.message); throw e; }
}

pass('Valid JSON response is accepted', () => {
  const res = SnapOllamaResponse.normalizeOllamaAnswer('{"question_type":"multiple_choice","answer":"B","answer_text":"4 pounds"}', {});
  assert.equal(res.ok, true);
  assert.equal(res.result.question_type, 'multiple_choice');
  assert.equal(res.result.answer, 'B');
  assert.equal(res.result.answer_text, '4 pounds');
});

pass('Markdown-fenced JSON is accepted', () => {
  const res = SnapOllamaResponse.normalizeOllamaAnswer('```json\n{"question_type":"written_answer","answer":"x = 5"}\n```', {});
  assert.equal(res.ok, true);
  assert.equal(res.result.answer, 'x = 5');
});

pass('Plain mathematics response is preserved completely', () => {
  const text = 'Let x be the pounds added.\n(5+0.2x)/(10+x)=0.4\nx=5\nCashews total = 4';
  const res = SnapOllamaResponse.normalizeOllamaAnswer(text, {});
  assert.equal(res.ok, true);
  assert.equal(res.result.question_type, 'written_answer');
  assert.equal(res.result.answer, text);
});

pass('LaTeX survives unchanged', () => {
  const text = 'ANSWER: B\nOPTION: 4 pounds\nEXPLANATION: $\\frac{1}{2}x + 3 = 7$, so $x=8$.';
  const res = SnapOllamaResponse.normalizeOllamaAnswer(text, { option_groups: [{ options: [{ id: 'a', text: '4 pounds', letter: 'B' }] }] });
  assert.equal(res.ok, true);
  assert.equal(res.result.answer, 'B');
  assert.equal(res.result.answer_text, '4 pounds');
  assert(res.result.explanation.includes('$\\frac{1}{2}'));
});

pass('Plain multiple-choice answer is detected', () => {
  const text = 'ANSWER: B\nOPTION: 4 pounds\nEXPLANATION: 2 + 2 = 4';
  const res = SnapOllamaResponse.normalizeOllamaAnswer(text, {});
  assert.equal(res.ok, true);
  assert.equal(res.result.answer, 'B');
  assert.equal(res.result.answer_text, '4 pounds');
});

pass('Multiple correct options are preserved', () => {
  const text = 'ANSWER: B, D';
  const res = SnapOllamaResponse.normalizeOllamaAnswer(text, { option_groups: [{ options: [{ id: 'b', text: 'photosynthesis', letter: 'B' }, { id: 'd', text: 'mitochondria', letter: 'D' }] }] });
  assert.equal(res.ok, true);
  assert.equal(res.result.multiple_correct, true);
  assert.deepEqual(res.result.selected_letters, ['B', 'D']);
  assert.deepEqual(res.result.selected_option_ids, ['b', 'd']);
});

pass('Empty assistant response is rejected', () => {
  const res = SnapOllamaResponse.normalizeOllamaAnswer('', {});
  assert.equal(res.ok, false);
  assert.match(res.error, /empty assistant response/i);
});

pass('Response parser handles content length', () => {
  const parsed = SnapOllamaResponse.parseOllamaChatResponse({ message: { content: 'answer' } }, { status: 200 });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.content, 'answer');
  assert.equal(parsed.metadata.contentLength, 6);
});

pass('Response parser detects empty content', () => {
  const parsed = SnapOllamaResponse.parseOllamaChatResponse({ message: { content: '', thinking: 'hidden' } }, { status: 200 });
  assert.equal(parsed.ok, false);
  assert(parsed.error.includes('contentLength=0'));
});

pass('LaTeX backslash survives JSON parsing', () => {
  const text = '{"question_type":"written_answer","answer":"?= \\\\frac{146}{4}"}';
  const res = SnapOllamaResponse.normalizeOllamaAnswer(text, {});
  assert.equal(res.ok, true);
assert.equal(res.result.answer, '?= 146 / 4');
});

