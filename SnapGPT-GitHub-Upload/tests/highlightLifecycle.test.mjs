import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Regression coverage for the content-script lifecycle: scrolling to a verified
// option and dismissing the answer toast must not erase its highlight.
const source = await readFile(new URL('../content.js', import.meta.url), 'utf8');
const css = await readFile(new URL('../content.css', import.meta.url), 'utf8');

assert.doesNotMatch(source, /addEventListener\(['"]scroll['"],\s*function\s*\(\)\s*\{\s*clearCurrentResultVisuals\(\)/,
  'scrolling must not clear the current answer and its highlight');
const toastExpiry = source.match(/answerOverlayTimer\s*=\s*window\.setTimeout\(function\s*\(\)\s*\{([\s\S]*?)\},\s*5500\)/);
assert.ok(toastExpiry, 'answer toast should retain its timed dismissal');
assert.doesNotMatch(toastExpiry[1], /clearHighlight\s*\(/,
  'toast dismissal must not clear the separate page highlight');
assert.match(css, /\.snapgpt-badge\s*\{[^}]*position:\s*absolute/s,
  'answer badges use document coordinates and stay attached while scrolling');
console.log('PASS highlight survives scroll and toast expiry; badge positioning matches document coordinates');
