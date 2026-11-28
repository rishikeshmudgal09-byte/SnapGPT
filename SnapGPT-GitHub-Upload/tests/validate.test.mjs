import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const V = require('../lib/validate.js');

let pass = 0, fail = 0;
function test(name, fn) { try { fn(); console.log('PASS', name); pass++; } catch (e) { console.log('FAIL', name, '-', e.message); fail++; } }

test('valid multiple choice', () => {
  const r = V.validateResult({ question_type: 'multiple_choice', question: 'Q', answer: 'b', answer_text: 'Beta', confidence: 1.2 });
  assert.equal(r.ok, true);
  assert.equal(r.result.answer, 'B');
  assert.equal(r.result.confidence, 1);
});
test('missing letter fails', () => {
  const r = V.validateResult({ question_type: 'multiple_choice', question: 'Q', answer: 'Z9' });
  assert.equal(r.ok, false);
});
test('written answer accepted', () => {
  const r = V.validateResult({ question_type: 'written_answer', question: 'Solve x+2=9', answer: 'x = 7' });
  assert.equal(r.ok, true);
  assert.equal(r.result.answer, 'x = 7');
});
test('matching forced unsupported', () => {
  const r = V.validateResult({ question_type: 'factual', question: 'Match the following terms', answer: 'foo' });
  assert.equal(r.ok, true);
  assert.equal(r.result.question_type, 'unsupported_matching');
  assert.equal(r.result.supported, false);
});
test('multiple correct flag', () => {
  const r = V.validateResult({ question_type: 'multiple_choice', question: 'Q', answer: 'A', selected_letters: ['A', 'C'], selected_texts: ['one', 'two'] });
  assert.equal(r.result.multiple_correct, true);
});
test('fill-in answers keep one or more exact blank values', () => {
  const one = V.validateResult({ question_type: 'fill_in_the_blank', answer_parts: [{ label: 'Blank 1', answer: '12' }] });
  assert.equal(one.ok, true);
  assert.deepEqual(one.result.answer_parts, [{ label: 'Blank 1', answer: '12' }]);
  const two = V.validateResult({ question_type: 'fill_in_the_blank', answer_parts: [{ answer: 'red' }, { answer: 'blue' }], explanation: 'Ignore this when copying.' });
  assert.equal(two.ok, true);
  assert.deepEqual(two.result.answer_parts.map(x => x.answer), ['red', 'blue']);
});
console.log('Summary: ' + pass + ' passed, ' + fail + ' failed');
if (fail > 0) process.exit(1);
