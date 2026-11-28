import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const M = require('../lib/match.js');

let pass = 0, fail = 0;
function test(name, fn) { try { fn(); console.log('PASS', name); pass++; } catch (e) { console.log('FAIL', name, '-', e.message); fail++; } }

test('normalizeText', () => {
  assert.equal(M.normalizeText('  Hello, World!  '), 'hello world');
});
test('isMatch exact true', () => {
  assert.equal(M.isMatch('ATP production', 'atp production'), true);
});
test('isMatch rejects weak partial', () => {
  assert.equal(M.isMatch('A', 'Antenna'), false);
});
test('findMatchingIndices avoids unrelated partials', () => {
  const cands = ['A) cell wall', 'B) mitochondria', 'C) ribosome', 'D) nucleus'];
  const idx = M.findMatchingIndices(cands, ['mitochondria']);
  assert.deepEqual(idx, [1]);
});
test('selectFieldScore prefers textarea answer', () => {
  const el = { tagName: 'TEXTAREA', getAttribute: function () { return ''; }, getBoundingClientRect: function(){ return {width:10,height:10}; } };
  assert.ok(M.selectFieldScore(el, 'q') >= 4);
});
console.log('Summary: ' + pass + ' passed, ' + fail + ' failed');
if (fail > 0) process.exit(1);
