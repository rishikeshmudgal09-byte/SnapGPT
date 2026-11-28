(function () {
  'use strict';
  if (window.__snapgptContentInstalled) return;
  window.__snapgptContentInstalled = true;

  const MATCH = (typeof window.SnapMatch !== 'undefined') ? window.SnapMatch : (typeof snapMatch !== 'undefined' ? snapMatch : null);
  const ANSWER_UTILS = window.SnapAnswerUtils;
  let answerOverlayTimer = null;
  let resultOverlayToken = null;
  let activeCaptureId = null;
  function textOf(el) {
    if (!el) return '';
    const parts = [];
    if (el.innerText) parts.push(el.innerText);
    else if (el.textContent) parts.push(el.textContent);
    if (el.getAttribute) {
      const aria = el.getAttribute('aria-label');
      const title = el.getAttribute('title');
      if (aria) parts.push(aria);
      if (title) parts.push(title);
    }
    if (el.alt) parts.push(el.alt);
    if (el.tagName && el.tagName.toLowerCase() === 'svg') {
      try {
        const texts = el.querySelectorAll('text, title, desc');
        for (var i = 0; i < texts.length; i++) if (texts[i].textContent) parts.push(texts[i].textContent);
      } catch (e) {}
    }
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  }

  function isDashboardOnlyCapture(context) {
  if (!context || !context.text || context.text.trim().length < 15) return true;
  const lowered = context.text.toLowerCase();

  // If there is a recognizable multiple-choice option / input, this is an actual question, not just a dashboard.
  if ((context.option_groups && context.option_groups.length > 0) || (context.inputs && context.inputs.length > 0)) {
    return false;
  }

  // Often math questions do not contain a "?". Check for math notation or numbers, which a pure text dashboard has less of.
  const hasMath = /[+\-=\/\*<>\u221a]/.test(lowered);
  const hasNumbers = (context.text.match(/\d/g) || []).length >= 1;
  const hasQuestionWord = /\b(solve|find|evaluate|simplify|calculate|what|which|factor|choose|compute|determine)\b/.test(lowered);

  if (hasMath || hasQuestionWord) return false;

  // Pure dashboard detection: it must have dashboard words AND otherwise only plain sentence text WITHOUT any math symbols or numbers.
  const dashboardMarkers = ['dashboard','assignments','applet','module overview','level 1','due date'];
  let matches = 0;
  dashboardMarkers.forEach(function(m){ if (lowered.indexOf(m) !== -1) matches++; });

  if (matches >= 2 && !hasNumbers) return true;
  return false;
}

function isVisible(el) {
    try {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return false;
      const style = window.getComputedStyle(el);
      return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
    } catch (e) { return false; }
  }

  function isClickable(el) {
    const tag = (el.tagName || '').toLowerCase();
    if (tag === 'button' || tag === 'a' || tag === 'label' || tag === 'li') return true;
    if (tag === 'input') {
      const t = (el.getAttribute('type') || '').toLowerCase();
      if (t === 'button' || t === 'submit' || t === 'radio' || t === 'checkbox') return true;
    }
    if (el.getAttribute && (el.getAttribute('role') === 'button' || el.getAttribute('role') === 'radio' ||
        el.getAttribute('role') === 'option' || el.getAttribute('role') === 'checkbox')) return true;
    try { if (window.getComputedStyle(el).cursor === 'pointer') return true; } catch (e) {}
    return false;
  }

  function intersectsRect(a, b) {
    return !(a.right < b.left || b.right < a.left || a.bottom < b.top || b.bottom < a.top);
  }

  function visibleTextsInRect(rect) {
    const padded = { left: rect.left - 24, top: Math.max(0, rect.top - 96), right: rect.right + 24, bottom: rect.bottom + 24 };
    const out = [];
    const seen = {};
    const nodes = Array.from(document.querySelectorAll('h1,h2,h3,h4,h5,h6,p,label,legend,span,div,li,td,th'));
    for (var i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (!isVisible(el)) continue;
      const r = el.getBoundingClientRect();
      if (!intersectsRect(r, padded)) continue;
      const t = textOf(el);
      if (!t || t.length > 500) continue;
      if (seen[t]) continue;
      seen[t] = true;
      out.push(t);
      if (out.length >= 24) break;
    }
    return out;
  }

  function rectOf(el) {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  }

  function intersectsRect(a, b) {
    return !(a.right < b.left || b.right < a.left || a.bottom < b.top || b.bottom < a.top);
  }

  function optionGroupRoot(el, candidates) {
    let parent = el.parentNode;
    while (parent && parent !== document.body && parent.nodeType === 1) {
      const direct = candidates.filter(function (c) {
        return c.el.parentNode === parent;
      }).length;
      if (direct >= 2) return parent;
      parent = parent.parentNode;
    }
    return null;
  }

  function questionTextForGroup(group) {
    let previous = group.previousElementSibling;
    while (previous) {
      const text = textOf(previous);
      if (text && text.length > 8) return text.slice(0, 300);
      previous = previous.previousElementSibling;
    }
    try {
      const rootRect = group.getBoundingClientRect();
      const scanRect = { left: Math.max(0, rootRect.left - 80), top: Math.max(0, rootRect.top - 250), right: rootRect.right + 80, bottom: rootRect.top };
      const nearby = visibleTextsInRect(scanRect).filter(function (t) { return t.length > 8; });
      if (nearby.length) return nearby[nearby.length - 1].slice(0, 300);
    } catch (e) {}
    return '';
  }

  function extractOptionGroups(candidates) {
    const map = new Map();
    const roots = [];
    candidates.forEach(function (c, index) {
      c.id = 'opt_' + index;
      const root = optionGroupRoot(c.el, candidates);
      if (!root) return;
      if (!map.has(root)) {
        map.set(root, { root: root, options: [], multipleLikely: false });
        roots.push(root);
      }
      map.get(root).options.push(c);
    });
    return roots.map(function (root, groupIndex) {
      const group = map.get(root);
      let multipleLikely = group.options.some(function (c) {
        return c.el.tagName.toLowerCase() === 'input' && /checkbox/i.test(c.el.getAttribute('type') || '') ||
          (c.el.getAttribute && c.el.getAttribute('role') === 'checkbox');
      });
      group.options.forEach(function (c, i) {
        c.id = 'g' + groupIndex + 'o' + i;
        c.groupIndex = groupIndex;
        c.optionIndex = i;
      });
      return {
        group_id: 'group_' + groupIndex,
        question: questionTextForGroup(root),
        multiple_answers: multipleLikely,
        options: group.options.map(function (c) { return { id: c.id, text: c.text, letter: String.fromCharCode(65 + c.optionIndex) }; })
      };
    }).filter(function (g) { return g.options.length >= 2; });
  }

  function clickableCandidates() {
    const nodes = Array.from(document.querySelectorAll('button, a, label, li, [role="button"], [role="radio"], [role="option"], [role="checkbox"], input[type="button"], input[type="submit"], div, span'));
    const out = [];
    const seen = {};
    for (var i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (!isVisible(el) || !isClickable(el)) continue;
      const t = textOf(el);
      if (!t || t.length > 260) continue;
      const r = el.getBoundingClientRect();
      if (r.width * r.height < 16) continue;
      const key = t.toLowerCase() + '|' + Math.round(r.left) + '|' + Math.round(r.top);
      if (seen[key]) continue;
      seen[key] = true;
      out.push({ el: el, text: t, rect: rectOf(el) });
      if (out.length >= 160) break;
    }
    return out;
  }

  function inputCandidates() {
    const nodes = Array.from(document.querySelectorAll('input, textarea, [contenteditable="true"]'));
    const out = [];
    for (var i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (!isVisible(el)) continue;
      const type = ((el.getAttribute && el.getAttribute('type')) || '').toLowerCase();
      if (type === 'hidden' || type === 'checkbox' || type === 'radio' || type === 'submit' || type === 'button' || type === 'file') continue;
      out.push(el);
    }
    return out;
  }

  function gatherContext(selectedRect) {
    let candidates = clickableCandidates();
    if (selectedRect) {
      const filterRect = { left: selectedRect.x, top: selectedRect.y, right: selectedRect.x + selectedRect.width, bottom: selectedRect.y + selectedRect.height };
      candidates = candidates.filter(function (c) {
        const r = c.rect;
        return r.left < filterRect.right && (r.left + r.width) > filterRect.left &&
          r.top < filterRect.bottom && (r.top + r.height) > filterRect.top;
      });
    }
    const regionText = selectedRect ? visibleTextsInRect(selectedRect) : [];
    const text = selectedRect
      ? (regionText.length ? regionText.join(' ') : candidates.map(function (c) { return c.text; }).join(' ')).slice(0, 2000)
      : (document.body && document.body.innerText ? document.body.innerText : '').replace(/\s+/g, ' ').trim().slice(0, 3000);
    const groups = extractOptionGroups(candidates);
    const optionMap = {};
    groups.forEach(function (group) {
      group.options.forEach(function (option) {
        const candidate = candidates.find(function (c) { return c.id === option.id; });
        if (candidate) optionMap[option.id] = candidate.el;
      });
    });
    const scopeId = activeCaptureId || window.__snapgptLastCaptureId;
    window.__snapgptOptionMaps = window.__snapgptOptionMaps || {};
    window.__snapgptOptionGroupMaps = window.__snapgptOptionGroupMaps || {};
    if (scopeId) {
      window.__snapgptOptionMaps[scopeId] = optionMap;
      window.__snapgptOptionGroupMaps[scopeId] = groups;
    }
    window.__snapgptOptionMap = optionMap;
    window.__snapgptLastOptionMap = optionMap;
    const flat = candidates.map(function (c, i) {
      return {
        i: i,
        id: 'el_' + i,
        option_id: c.id,
        group_id: groups.reduce(function (found, group) {
          return found || (group.options.some(function (o) { return o.id === c.id; }) ? group.group_id : null);
        }, null),
        tag: c.el.tagName.toLowerCase(),
        text: c.text.slice(0, 240),
        aria: (c.el.getAttribute && (c.el.getAttribute('aria-label') || c.el.getAttribute('title') || '')) || '',
        role: (c.el.getAttribute && c.el.getAttribute('role')) || '',
        rect: c.rect
      };
    });
    const inputs = inputCandidates().map(function (el) {
      return {
        tag: el.tagName.toLowerCase(),
        type: (el.getAttribute && el.getAttribute('type')) || '',
        id: el.id || '',
        name: el.name || '',
        placeholder: (el.getAttribute && el.getAttribute('placeholder')) || '',
        ariaLabel: (el.getAttribute && el.getAttribute('aria-label')) || ''
      };
    });
    return {
      url: selectedRect ? '' : location.href,
      title: selectedRect ? '' : (document.title || ''),
      text: text,
      elements: selectedRect ? [] : flat,
      inputs: inputs,
      option_groups: groups
    };
  }

  function cropImage(dataUrl, rect, dpr) {
    return new Promise(function (resolve) {
      const img = new Image();
      img.onload = function () {
        try {
          const scale = dpr || 1;
          const sx = Math.max(0, Math.round(rect.x * scale));
          const sy = Math.max(0, Math.round(rect.y * scale));
          const sw = Math.max(1, Math.round(rect.width * scale));
          const sh = Math.max(1, Math.round(rect.height * scale));
          const maxWidth = 1200;
          const outputScale = sw > maxWidth ? maxWidth / sw : 1;
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(sw * outputScale));
          canvas.height = Math.max(1, Math.round(sh * outputScale));
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.93));
        } catch (e) {
          resolve(dataUrl);
        }
      };
      img.onerror = function () { resolve(dataUrl); };
      img.src = dataUrl;
    });
  }

  // ---------- selection ----------
  let selectionOverlay = null;
  let selectionBox = null;
  let selectionStart = null;

  function startSelection() {
    if (selectionOverlay) return;
    clearCurrentResultVisuals();
    activeCaptureId = (Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9));
    window.__snapgptLastCaptureId = activeCaptureId;
    selectionOverlay = document.createElement('div');
    selectionOverlay.className = 'snapgpt-selection-overlay';
    selectionBox = document.createElement('div');
    selectionBox.className = 'snapgpt-selection-box';
    selectionOverlay.appendChild(selectionBox);
    document.body.appendChild(selectionOverlay);

    function cancelSelection() {
      cleanup();
      selectionStart = null;
      clearCurrentResultVisuals();
      const snapButton = document.getElementById('snapgpt-bottom-left-capture');
      if (snapButton) {
        snapButton.style.display = '';
        snapButton.innerHTML = '';
        const img = document.createElement('img');
        img.src = chrome.runtime.getURL('icons/icon128.png');
        img.style.width = '24px';
        img.style.height = '24px';
        img.style.objectFit = 'contain';
        img.onerror = function () { snapButton.textContent = '📸'; };
        snapButton.appendChild(img);
      }
    }
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); cancelSelection(); }
    }
    document.addEventListener('keydown', onKey, true);

    function onDown(e) {
      selectionStart = { x: e.clientX, y: e.clientY };
      selectionBox.style.left = e.clientX + 'px';
      selectionBox.style.top = e.clientY + 'px';
      selectionBox.style.width = '0px';
      selectionBox.style.height = '0px';
    }
    function onMove(e) {
      if (!selectionStart) return;
      const x = Math.min(selectionStart.x, e.clientX);
      const y = Math.min(selectionStart.y, e.clientY);
      const w = Math.abs(e.clientX - selectionStart.x);
      const h = Math.abs(e.clientY - selectionStart.y);
      selectionBox.style.left = x + 'px';
      selectionBox.style.top = y + 'px';
      selectionBox.style.width = w + 'px';
      selectionBox.style.height = h + 'px';
    }
    function onUp(e) {
      cleanup();
      if (!selectionStart) return;
      const x = Math.min(selectionStart.x, e.clientX);
      const y = Math.min(selectionStart.y, e.clientY);
      const w = Math.abs(e.clientX - selectionStart.x);
      const h = Math.abs(e.clientY - selectionStart.y);
      selectionStart = null;
      const snapButton = document.getElementById('snapgpt-bottom-left-capture');
      if (snapButton) snapButton.style.display = 'none';
      if (w < 8 || h < 8) {
        if (snapButton) {
          snapButton.style.display = '';
          snapButton.innerHTML = '';
          const img = document.createElement('img');
          img.src = chrome.runtime.getURL('icons/icon128.png');
          img.style.width = '24px';
          img.style.height = '24px';
          img.style.objectFit = 'contain';
          img.onerror = function () { snapButton.textContent = '📸'; };
          snapButton.appendChild(img);
        }
        return;
      }
      const rect = { x: x, y: y, width: w, height: h };
      showProcessingAnswerOverlay();
      const _dpr = window.devicePixelRatio || 1;
      chrome.runtime.sendMessage({ type: 'regionSelected', rect: rect, dpr: _dpr }, function (resp) {
        if (!resp || !resp.image) {
          const contextFallback = gatherContext(rect);
          contextFallback.regionRect = rect;
          if (isDashboardOnlyCapture(contextFallback)) { showAnswerOverlay('Select an actual DeltaMath question, not the assignment dashboard.', activeCaptureId); resetButton(); return; }
          chrome.runtime.sendMessage({ type: 'solveRegion', captureId: activeCaptureId, context: contextFallback }, function () { resetButton(); });
          return;
        }
        const dpr = resp.dpr || window.devicePixelRatio || 1;
        cropImage(resp.image, resp.rect || rect, dpr).then(function (cropped) {
          const context = gatherContext(rect);
          if (isDashboardOnlyCapture(context)) { showAnswerOverlay('Select an actual DeltaMath question, not the assignment dashboard.', activeCaptureId); resetButton(); return; }
          chrome.runtime.sendMessage({ type: 'solveRegion', captureId: activeCaptureId, image: cropped, context: context }, function () { resetButton(); });
        });
      });
      function resetButton() {
        if (snapButton) {
          snapButton.style.display = '';
          snapButton.innerHTML = '';
          const img = document.createElement('img');
          img.src = chrome.runtime.getURL('icons/icon128.png');
          img.style.width = '24px';
          img.style.height = '24px';
          img.style.objectFit = 'contain';
          img.onerror = function () { snapButton.textContent = '📸'; };
          snapButton.appendChild(img);
        }
      }
    }
    function cleanup() {
      if (selectionOverlay && selectionOverlay.parentNode) selectionOverlay.parentNode.removeChild(selectionOverlay);
      selectionOverlay = null;
      selectionBox = null;
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('mousemove', onMove, true);
      document.removeEventListener('mouseup', onUp, true);
    }
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('mousemove', onMove, true);
    document.addEventListener('mouseup', onUp, true);
  }

  // ---------- highlight ----------
  function clearHighlight() {
    document.querySelectorAll('.snapgpt-highlight').forEach(function (n) { n.classList.remove('snapgpt-highlight'); });
    document.querySelectorAll('.snapgpt-field-highlight').forEach(function (n) { n.classList.remove('snapgpt-field-highlight'); });
    document.querySelectorAll('.snapgpt-badge').forEach(function (n) { n.remove(); });
  }

  function highlightNodes(nodes, label) {
    let count = 0;
    nodes.forEach(function (el) {
      el.classList.add('snapgpt-highlight');
      const badge = document.createElement('div');
      badge.className = 'snapgpt-badge';
      badge.textContent = label || 'Answer';
      const r = el.getBoundingClientRect();
      badge.style.left = (r.left + window.scrollX + Math.max(0, r.width / 2 - 28)) + 'px';
      badge.style.top = (r.top + window.scrollY - 22) + 'px';
      document.body.appendChild(badge);
      count++;
    });
    if (nodes.length) {
      try { nodes[0].scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' }); } catch (e) {}
    }
    return count;
  }

  function highlightByAnswers(result) {
    const texts = (result.selected_texts && result.selected_texts.length) ? result.selected_texts :
      (result.answer_text ? [result.answer_text] : []);
    if (!texts.length) return 0;
    const cands = clickableCandidates();
    const candidateTexts = cands.map(function (c) { return c.text; });
    const idx = MATCH ? MATCH.findMatchingIndices(candidateTexts, texts) : [];
    const nodes = idx.map(function (i) { return cands[i].el; });
    return highlightNodes(nodes, result.answer ? String(result.answer) : 'Answer');
  }

  function bestInputField(result) {
    const inputs = inputCandidates();
    if (!inputs.length) return null;
    const scoreFn = (MATCH && MATCH.selectFieldScore) ? MATCH.selectFieldScore : function () { return 0; };
    let best = null;
    let bestScore = -Infinity;
    for (var i = 0; i < inputs.length; i++) {
      const s = scoreFn(inputs[i], result.question || '');
      if (s > bestScore) { bestScore = s; best = inputs[i]; }
    }
    if (!best || bestScore < 1) return null;
    return best;
  }

  function highlightInputField(result) {
    const field = bestInputField(result);
    if (!field) return false;
    field.classList.add('snapgpt-field-highlight');
    try { field.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
    return true;
  }

  function clearAnswerOverlay(expectedToken) {
    if (expectedToken && expectedToken !== resultOverlayToken) return;
    document.querySelectorAll('.snapgpt-toast').forEach(function (n) { n.remove(); });
    if (answerOverlayTimer) { window.clearTimeout(answerOverlayTimer); answerOverlayTimer = null; }
    resultOverlayToken = null;
  }

  function clearCurrentResultVisuals() {
    resultOverlayToken = null;
    clearAnswerOverlay();
    clearHighlight();
  }

  function currentHighlightEnabled(callback) {
    if (chrome.storage && chrome.storage.local && typeof chrome.storage.local.get === 'function') {
      chrome.storage.local.get(['highlightEnabled'], function (cfg) {
        callback(!cfg || cfg.highlightEnabled !== false);
      });
    } else {
      callback(true);
    }
  }

  function showProcessingAnswerOverlay() {
    clearAnswerOverlay();
    const overlay = document.createElement('div');
    overlay.className = 'snapgpt-toast';
    overlay.textContent = 'Processing question...';
    document.body.appendChild(overlay);
  }

  function showAnswerOverlay(resultOrText, resultId) {
    clearAnswerOverlay();
    const thisToken = resultId || (resultOrText && resultOrText.capture_id) || Date.now().toString(36);
    resultOverlayToken = thisToken;
    const result = (typeof resultOrText === 'object' && resultOrText) ? resultOrText : null;
    let text = typeof resultOrText === 'string' ? resultOrText : '';
    if (result) {
      if (result.error) text = 'Error: ' + result.error;
      else if (result.question_type === 'unsupported_matching') text = 'Matching question: not supported yet.';
      else text = 'Answer: ' + (ANSWER_UTILS ? ANSWER_UTILS.displayAnswer(result) : String(result.answer_text || result.answer || ''));
    }
    if (!text) return;
    const overlay = document.createElement('div');
    overlay.className = 'snapgpt-toast';
    overlay.textContent = (text + (result && result.explanation ? '\n' + String(result.explanation).trim() : '') +
      (result && result.highlight_reason ? '\nNot highlighted: ' + result.highlight_reason : ''))
      .replace(/\*\*/g, '').replace(/\|QR/g, 'IQR');
    const entries = (result && ANSWER_UTILS) ? ANSWER_UTILS.copyEntries(result) : [];
    entries.forEach(function (entry) {
      const copyBtn = document.createElement('button');
      const status = document.createElement('span');
      copyBtn.type = 'button';
      copyBtn.textContent = entry.label + ' ';
      copyBtn.style.width = '100%';
      copyBtn.style.margin = '6px 0';
      copyBtn.style.fontWeight = '600';
      status.textContent = 'Copy';
      copyBtn.appendChild(status);
      copyBtn.addEventListener('click', function () {
        ANSWER_UTILS.copyText(entry.text, navigator, document).then(function (ok) {
          status.textContent = ok ? 'Copied!' : 'Copy failed';
          if (ok) window.setTimeout(function () { status.textContent = 'Copy'; }, 1400);
        });
      });
      overlay.appendChild(copyBtn);
    });

    document.body.appendChild(overlay);
    answerOverlayTimer = window.setTimeout(function () {
      if (resultOverlayToken !== thisToken) return;
      overlay.classList.add('snapgpt-toast--hide');
      window.setTimeout(function () {
        if (resultOverlayToken !== thisToken) return;
        resultOverlayToken = null;
        overlay.remove();
      }, 250);
    }, 5500);
  }

  function highlightByOptionIds(ids, label, captureId) {
    const maps = window.__snapgptOptionMaps || {};
    const map = (captureId && maps[captureId]) || window.__snapgptOptionMap || {};
    const nodes = ids.map(function (id) { return map[id]; });
    if (!nodes.length || nodes.some(function (node) { return !node || !node.isConnected; })) return 0;
    return highlightNodes(nodes, label || (ids.length > 1 ? 'Answers' : 'Answer'));
  }

  function applyResult(result, captureId, finished) {
    console.info('[SnapGPT][CONTENT] applyResult input:', { captureId: captureId, latest: window.__snapgptLastCaptureId, ids: (result && (result.selected_option_ids || [])), result: result });
    finished = finished || function () {};
    if (captureId && window.__snapgptLastCaptureId && captureId !== window.__snapgptLastCaptureId) {
      finished({ ok: false, highlightedCount: 0, field: false, stale: true });
      return;
    }
    clearCurrentResultVisuals();
    if (!result) { finished({ ok: false, highlightedCount: 0, field: false }); return; }
    if (result.question_type === 'multiple_choice') {
      const groups = ((window.__snapgptOptionGroupMaps || {})[captureId]) || [];
      const resolution = ANSWER_UTILS.resolveMultipleChoice(groups, result);
      ANSWER_UTILS.applyMultipleChoiceResolution(result, resolution);
      if (!captureId || !window.__snapgptLastCaptureId || captureId !== window.__snapgptLastCaptureId) {
        result.selected_option_ids = [];
        result.highlight_reason = 'This answer is not tied to the current page capture.';
      }
    }
    currentHighlightEnabled(function (enabled) {
      let count = 0;
      let reason = result.highlight_reason || '';
      if (result.question_type === 'multiple_choice') {
        if (!enabled) reason = 'Highlighting is turned off in SnapGPT settings.';
        else if (!reason && result.selected_option_ids.length) {
          count = highlightByOptionIds(result.selected_option_ids, result.selected_option_ids.length > 1 ? 'Answers' : 'Answer', captureId);
          if (count !== result.selected_option_ids.length) {
            clearHighlight();
            count = 0;
            reason = 'One or more selected options are no longer present on the page.';
          }
        } else if (!reason) reason = 'No verified option is available to highlight.';
        if (reason) result.highlight_reason = reason;
      }
      showAnswerOverlay(result, captureId);
      finished({ ok: count > 0, highlightedCount: count, field: false, verified: count > 0, reason: reason });
    });
  }

  chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    if (!msg || !msg.type) return;
    if (msg.type === 'showAnswerOverlay') {
      showAnswerOverlay(msg.text || '');
      sendResponse({ ok: true });
      return true;
    }
    if (msg.type === 'startSelection') {
      startSelection();
      sendResponse({ ok: true });
      return true;
    }
    if (msg.type === 'scrape') {
      activeCaptureId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
      window.__snapgptLastCaptureId = activeCaptureId;
      const context = gatherContext(null);
      sendResponse({ captureId: activeCaptureId, context: context });
      return true;
    }
    if (msg.type === 'preparePageSolve') {
      activeCaptureId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
      window.__snapgptLastCaptureId = activeCaptureId;
      clearCurrentResultVisuals();
      sendResponse({ captureId: activeCaptureId, context: gatherContext(null) });
      return true;
    }
    if (msg.type === 'clear') {
      clearHighlight();
      sendResponse({ ok: true });
      return true;
    }
    if (msg.type === 'applyResult') {
      applyResult(msg.result || null, msg.captureId, function (resp) {
        sendResponse(resp);
      });
      return true;
    }
  });

  function setSnapCaptureButtonVisible(visible) {
    const button = document.getElementById('snapgpt-bottom-left-capture');
    if (button) button.style.display = visible ? '' : 'none';
  }

  function createSnapCaptureButton() {
    if (!document.body || document.getElementById('snapgpt-bottom-left-capture')) return;
    const button = document.createElement('button');
    button.id = 'snapgpt-bottom-left-capture';
    button.type = 'button';
    button.title = 'SnapGPT - Capture question';
    Object.assign(button.style, {
      position: 'fixed',
      left: '14px',
      bottom: '14px',
      zIndex: '2147483646',
      width: '36px',
      height: '36px',
      padding: '0',
      border: '0',
      borderRadius: '10px',
      background: '#ff5a3c',
      color: '#fff',
      cursor: 'pointer',
      boxShadow: '0 6px 16px rgba(0,0,0,0.35)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden'
    });
    const img = document.createElement('img');
    img.src = chrome.runtime.getURL('icons/icon128.png');
    img.alt = 'SnapGPT';
    img.style.width = '24px';
    img.style.height = '24px';
    img.style.objectFit = 'contain';
    img.onerror = function () { button.textContent = '📸'; };
    button.appendChild(img);
    button.addEventListener('click', function () {
      const overlay = document.querySelector('.snapgpt-selection-overlay');
      if (overlay) { cancelSelection(); return; }
      button.innerHTML = '✕';
      startSelection();
    });
    document.body.appendChild(button);
  }

  createSnapCaptureButton();
  if (!document.body) window.addEventListener('DOMContentLoaded', createSnapCaptureButton, { once: true });
  if (window.MutationObserver && document.body) {
    const observer = new MutationObserver(function () {
      if (!document.getElementById('snapgpt-bottom-left-capture')) createSnapCaptureButton();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  // Expose for tests/debug.
  // Scrolling to an answer must not clear the answer mark. Highlights are
  // cleared when a new result arrives, the user turns them off, or clears them.

  window.__snapgpt = { gatherContext: gatherContext, clickableCandidates: clickableCandidates, inputCandidates: inputCandidates };
})();
