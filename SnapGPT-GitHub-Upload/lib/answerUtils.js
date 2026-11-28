(function (root) {
  'use strict';

  function clean(value) { return String(value == null ? '' : value).normalize('NFKC').replace(/\s+/g, ' ').trim(); }
  function list(value) { return Array.isArray(value) ? value.map(clean).filter(Boolean) : []; }
  function parseLetters(value) {
    const text = clean(value).toUpperCase();
    if (!text) return [];
    const match = text.match(/^(?:OPTION\s+)?([A-Z](?:\s*[,;]\s*[A-Z])*)\s*[).:\-—]?$/);
    if (!match) return [];
    return match[1].split(/\s*[,;]\s*/).filter(Boolean);
  }
  function multisetEqual(left, right) {
    if (left.length !== right.length) return false;
    const a = left.slice().sort(); const b = right.slice().sort();
    return a.every(function (value, i) { return value === b[i]; });
  }
  function optionRows(groups) {
    const rows = []; const ids = new Set();
    (Array.isArray(groups) ? groups : []).forEach(function (group, groupIndex) {
      (group && Array.isArray(group.options) ? group.options : []).forEach(function (option, optionIndex) {
        const id = clean(option && option.id);
        if (!id || ids.has(id)) return;
        ids.add(id);
        rows.push({
          id: id,
          text: clean(option && option.text),
          letter: clean(option && option.letter || String.fromCharCode(65 + optionIndex)).toUpperCase(),
          groupIndex: groupIndex
        });
      });
    });
    return rows;
  }
  function failure(reason) { return { ok: false, ids: [], letters: [], texts: [], reason: reason }; }

  function resolveMultipleChoice(groups, result) {
    if (!result || result.question_type !== 'multiple_choice') return failure('This is not a multiple-choice answer.');
    if (result.supported === false || result.support_status === 'unsupported') return failure('Groq marked this answer as unsupported.');
    if (result.confidence !== null && result.confidence !== undefined && Number(result.confidence) < 0.65) return failure('The answer is too uncertain to highlight safely.');
    if (result.support_status !== 'supported' && !(Number(result.confidence) >= 0.65)) return failure('Groq could not identify the answer confidently enough to highlight.');
    const groupsList = Array.isArray(groups) ? groups : [];
    const rows = optionRows(groupsList);
    if (!rows.length) return failure('No current multiple-choice options were captured from the page.');

    let letters = list(result.selected_letters).map(function (v) { return v.toUpperCase(); });
    if (!letters.length) letters = parseLetters(result.answer);
    else {
      const answerLetters = parseLetters(result.answer);
      if (answerLetters.length && !multisetEqual(answerLetters, letters)) return failure('The selected answer letters do not match the answer shown.');
    }
    const texts = list(result.selected_texts);
    if (!texts.length) {
      const answerText = clean(result.answer_text);
      if (answerText && !parseLetters(answerText).length) texts.push(answerText);
    }
    const requestedIds = list(result.selected_option_ids);
    let selected = [];

    if (requestedIds.length) {
      if (new Set(requestedIds).size !== requestedIds.length) return failure('Groq returned duplicate option IDs.');
      selected = requestedIds.map(function (id) { return rows.find(function (row) { return row.id === id; }); });
      if (selected.some(function (row) { return !row; })) return failure('Groq returned an option ID that is not on the current page.');
      if (letters.length && !multisetEqual(selected.map(function (row) { return row.letter; }), letters)) {
        return failure('The selected option IDs do not match the answer letter shown.');
      }
      if (texts.length && !multisetEqual(selected.map(function (row) { return row.text; }), texts.map(clean))) {
        return failure('The selected option IDs do not match the answer text shown.');
      }
      if (letters.length && texts.length && letters.length === texts.length) {
        for (let i = 0; i < letters.length; i++) {
          if (selected.some(function (row) { return row.letter === letters[i]; }) && !selected.some(function (row) { return row.letter === letters[i] && row.text === clean(texts[i]); })) {
            return failure('The selected answer letters and option texts do not match each other.');
          }
        }
      }
    } else {
      if (groupsList.length !== 1) return failure('There are several option groups, so the answer cannot be mapped to one group safely.');
      const source = rows.filter(function (row) { return row.groupIndex === 0; });
      const count = Math.max(letters.length, texts.length);
      if (!count) return failure('Groq did not return a usable answer letter or option text.');
      for (let i = 0; i < count; i++) {
        const letter = letters[i] || '';
        const text = texts[i] || '';
        let matches = source.filter(function (row) {
          return (!letter || row.letter === letter) && (!text || row.text === clean(text));
        });
        if (!matches.length && letter && !text && source.filter(function (row) { return row.letter === letter; }).length === 1) {
          matches = source.filter(function (row) { return row.letter === letter; });
        }
        if (!matches.length && text && !letter && source.filter(function (row) { return row.text === clean(text); }).length === 1) {
          matches = source.filter(function (row) { return row.text === clean(text); });
        }
        if (matches.length !== 1) return failure('The answer does not match exactly one option on the page.');
        selected.push(matches[0]);
      }
    }

    if (!selected.length) return failure('No valid option was selected.');
    if (!result.multiple_correct && selected.length !== 1) return failure('Several options were returned for a single-answer question.');
    if (new Set(selected.map(function (row) { return row.id; })).size !== selected.length) return failure('The answer maps to duplicate page options.');
    return {
      ok: true,
      ids: selected.map(function (row) { return row.id; }),
      letters: selected.map(function (row) { return row.letter; }),
      texts: selected.map(function (row) { return row.text; }),
      reason: ''
    };
  }

  function applyMultipleChoiceResolution(result, resolution) {
    if (!result || !resolution || !resolution.ok) {
      if (result) {
        result.selected_option_ids = [];
        result.highlight_reason = resolution && resolution.reason || 'The answer could not be verified against the page options.';
      }
      return result;
    }
    result.answer = resolution.letters.join(', ');
    result.answer_text = resolution.texts.join('; ');
    result.selected_letters = resolution.letters.slice();
    result.selected_texts = resolution.texts.slice();
    result.selected_option_ids = resolution.ids.slice();
    result.multiple_correct = resolution.ids.length > 1;
    result.highlight_reason = '';
    return result;
  }

  function answerParts(result) {
    if (Array.isArray(result && result.answer_parts) && result.answer_parts.length) return result.answer_parts;
    if (Array.isArray(result && result.answerParts) && result.answerParts.length) return result.answerParts;
    return [];
  }
  function copyEntries(result) {
    if (!result) return [];
    if (result.question_type === 'unsupported_matching') return [];
    if (result.question_type === 'multiple_choice') {
      const letters = list(result.selected_letters);
      const texts = list(result.selected_texts);
      if (letters.length && texts.length === letters.length) return letters.map(function (letter, i) {
        return { label: 'Copy answer ' + letter, text: letter + ' — ' + texts[i] };
      });
      if (texts.length) return texts.map(function (text, i) { return { label: 'Copy answer' + (letters[i] ? ' ' + letters[i] : ''), text: letters[i] ? letters[i] + ' — ' + text : text }; });
      const letterList = letters.length ? letters : parseLetters(result.answer);
      if (letterList.length) return letterList.map(function (letter) { return { label: 'Copy answer ' + letter, text: letter }; });
      return [];
    }
    const parts = answerParts(result);
    if (parts.length) return parts.map(function (part, i) {
      const value = clean(typeof part === 'object' && part !== null ? part.answer : part);
      const label = clean(typeof part === 'object' && part !== null ? (part.label || part.blank) : '') || 'Blank ' + (i + 1);
      return { label: 'Copy ' + label, text: value };
    }).filter(function (entry) { return entry.text; });
    const value = clean(result.answer_text || result.answer);
    return value ? [{ label: 'Copy answer', text: value }] : [];
  }
  function displayAnswer(result) {
    if (!result) return '';
    if (result.question_type === 'multiple_choice') {
      const letters = list(result.selected_letters);
      const texts = list(result.selected_texts);
      if (letters.length && texts.length === letters.length) return letters.map(function (letter, i) { return letter + ' — ' + texts[i]; }).join('; ');
      return [clean(result.answer), clean(result.answer_text)].filter(Boolean).join(' — ');
    }
    const parts = answerParts(result);
    if (parts.length) return parts.map(function (part, i) {
      const value = clean(typeof part === 'object' && part !== null ? part.answer : part);
      const label = clean(typeof part === 'object' && part !== null ? (part.label || part.blank) : '') || 'Blank ' + (i + 1);
      return value ? label + ': ' + value : '';
    }).filter(Boolean).join('\n');
    return clean(result.answer_text || result.answer);
  }
  async function copyText(text, navigatorRef, documentRef) {
    const value = String(text == null ? '' : text);
    if (!value) return false;
    try {
      if (navigatorRef && navigatorRef.clipboard && typeof navigatorRef.clipboard.writeText === 'function') {
        await navigatorRef.clipboard.writeText(value);
        return true;
      }
    } catch (e) {}
    let area = null;
    try {
      if (!documentRef || !documentRef.body || typeof documentRef.execCommand !== 'function') return false;
      area = documentRef.createElement('textarea');
      area.value = value;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed'; area.style.opacity = '0';
      documentRef.body.appendChild(area);
      area.select();
      return documentRef.execCommand('copy') === true;
    } catch (e) { return false; }
    finally { if (area && area.parentNode) area.parentNode.removeChild(area); }
  }

  const api = { resolveMultipleChoice, applyMultipleChoiceResolution, copyEntries, displayAnswer, copyText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SnapAnswerUtils = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
