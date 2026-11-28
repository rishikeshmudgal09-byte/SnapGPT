import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const U = require('../lib/answerUtils.js');

const groups = [{ options: ['Alpha', 'Beta', 'Gamma', 'Delta'].map((text, i) => ({
  id: `opt-${i}`, letter: String.fromCharCode(65 + i), text
})) }];
const base = { question_type: 'multiple_choice', support_status: 'supported', confidence: 0.95 };

for (const [letter, text, index] of [['A', 'Alpha', 0], ['B', 'Beta', 1], ['C', 'Gamma', 2], ['D', 'Delta', 3]]) {
  const resolution = U.resolveMultipleChoice(groups, { ...base, answer: letter, answer_text: text,
    selected_letters: [letter], selected_texts: [text], selected_option_ids: [`opt-${index}`] });
  assert.equal(resolution.ok, true, `${letter} should resolve`);
  assert.deepEqual(resolution.ids, [`opt-${index}`]);
}

for (const invalid of [
  { ...base, answer: 'A', selected_letters: ['A'], selected_texts: ['Alpha'], selected_option_ids: ['missing'] },
  { ...base, answer: 'A', selected_letters: ['B'], selected_texts: ['Beta'], selected_option_ids: ['opt-1'] },
  { ...base, answer: 'A', selected_letters: ['A'], selected_texts: ['Wrong'], selected_option_ids: ['opt-0'] },
  { ...base, answer: 'Z', selected_letters: ['Z'], selected_texts: ['Nowhere'] },
  { ...base, answer: 'A', selected_letters: ['A'], selected_texts: ['Alpha'], confidence: 0.4 }
]) {
  const resolution = U.resolveMultipleChoice(groups, invalid);
  assert.equal(resolution.ok, false);
  assert.deepEqual(resolution.ids, []);
}

const ambiguous = U.resolveMultipleChoice([
  { options: [{ id: 'a1', letter: 'A', text: 'Yes' }] },
  { options: [{ id: 'a2', letter: 'A', text: 'Yes' }] }
], { ...base, answer: 'A', selected_letters: ['A'], selected_texts: ['Yes'] });
assert.equal(ambiguous.ok, false);
assert.match(ambiguous.reason, /several option groups/i);

const oneBlank = { question_type: 'fill_in_the_blank', answer: '12', answer_text: '12', answer_parts: [{ label: 'Blank 1', answer: '12' }] };
assert.deepEqual(U.copyEntries(oneBlank).map(x => x.text), ['12']);
assert.equal(U.displayAnswer(oneBlank), 'Blank 1: 12');
const twoBlanks = { question_type: 'fill_in_the_blank', answer_parts: [{ label: 'Blank 1', answer: 'red' }, { label: 'Blank 2', answer: 'blue' }], explanation: 'A long explanation.' };
assert.deepEqual(U.copyEntries(twoBlanks).map(x => x.text), ['red', 'blue']);

let copied = '';
assert.equal(await U.copyText('exact answer', { clipboard: { async writeText(value) { copied = value; } } }, null), true);
assert.equal(copied, 'exact answer');
assert.equal(await U.copyText('answer', { clipboard: { async writeText() { throw new Error('denied'); } } }, {
  body: {}, execCommand() { return false; }, createElement() { return { style: {}, setAttribute() {}, select() {}, parentNode: { removeChild() {} } }; }
}), false);
console.log('PASS answer mapping, ambiguity, fill-in copying, and clipboard outcomes');
