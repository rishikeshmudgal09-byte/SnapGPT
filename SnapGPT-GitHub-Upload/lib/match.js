(function (root) {
  'use strict';

  function normalizeText(s) {
    return String(s || '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .replace(/[^\w\s]/g, '')
      .trim();
  }

  function tokenOverlap(a, b) {
    const ta = normalizeText(a).split(/\s+/).filter(Boolean);
    const tb = new Set(normalizeText(b).split(/\s+/).filter(Boolean));
    if (!ta.length || !tb.size) return 0;
    let hit = 0;
    for (var i = 0; i < ta.length; i++) if (tb.has(ta[i])) hit++;
    return hit / Math.max(ta.length, tb.size);
  }

  // Reliable matching: equality first, then containment only when the
  // shorter normalized string is reasonably long and clearly contained.
  function isMatch(text, target) {
    const a = normalizeText(text);
    const b = normalizeText(target);
    if (!a || !b) return false;
    if (a === b) return true;
    if (a.length < 4 || b.length < 4) return false;
    if (a.indexOf(b) === 0 || b.indexOf(a) === 0) return true;
    if (a.length >= 8 && b.length >= 8 && (a.indexOf(b) !== -1 || b.indexOf(a) !== -1) && (Math.min(a.length, b.length) / Math.max(a.length, b.length)) > 0.6) {
      return true;
    }
    return tokenOverlap(a, b) >= 0.85;
  }

  function findMatchingIndices(candidateTexts, targetTexts) {
    const targets = (targetTexts || []).map(normalizeText).filter(Boolean);
    const used = {};
    const result = [];
    for (var t = 0; t < targets.length; t++) {
      let found = -1;
      for (var i = 0; i < candidateTexts.length; i++) {
        if (used[i]) continue;
        if (isMatch(candidateTexts[i], targets[t])) { found = i; break; }
      }
      if (found >= 0) { used[found] = true; result.push(found); }
    }
    return result;
  }

  function selectFieldScore(el, questionText) {
    // Heuristic score for identifying a written-answer input field.
    let score = 0;
    const tag = (el.tagName || '').toLowerCase();
    if (tag === 'textarea') score += 4;
    if (tag === 'input') score += 2;
    const type = (el.getAttribute && el.getAttribute('type')) || '';
    if (/text|search|url|email/i.test(type) || !type) score += 1;
    const nameBits = [el.id, el.name, el.getAttribute && el.getAttribute('aria-label'),
      el.getAttribute && el.getAttribute('placeholder')].join(' ');
    if (/answer|response|solution|text/i.test(nameBits)) score += 3;
    if (questionText && normalizeText(nameBits).length === 0) score += 0;
    // visibility
    try {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) score -= 100;
    } catch (e) {}
    return score;
  }

  const api = { normalizeText: normalizeText, isMatch: isMatch, findMatchingIndices: findMatchingIndices, selectFieldScore: selectFieldScore };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof root !== 'undefined') {
    root.SnapMatch = api;
    root.snapMatch = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);