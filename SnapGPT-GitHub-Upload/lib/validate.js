(function (root) {
  'use strict';

  const VALID_TYPES = ['multiple_choice', 'written_answer', 'factual', 'calculation', 'other', 'unsupported_matching', 'unknown'];

  function normalizeLetter(x) {
    return String(x || '').toUpperCase().trim().replace(/\.$/, '');
  }

  function normalizeList(x) {
    if (!Array.isArray(x)) return [];
    const out = [];
    const seen = {};
    for (var i = 0; i < x.length; i++) {
      const v = String(x[i] || '').trim();
      if (v && !seen[v]) { seen[v] = true; out.push(v); }
    }
    return out;
  }

  function firstText(src, keys) {
    for (var i = 0; i < keys.length; i++) {
      const v = src && src[keys[i]];
      if (v === null || v === undefined) continue;
      if (typeof v === 'string') {
        const t = v.trim();
        if (t) return t;
      } else if (typeof v === 'number' || typeof v === 'boolean') {
        return String(v).trim();
      }
    }
    return '';
  }

  function recoverLetter(value) {
    const direct = normalizeLetter(value);
    if (/^[A-Z]{1,2}$/.test(direct)) return direct;
    const m = String(value || '').match(/^\s*([A-Za-z]{1,2})\s*[\)\.:\-]/);
    if (m && /^[A-Z]{1,2}$/.test(m[1].toUpperCase())) return m[1].toUpperCase();
    // Allow models that say "B — option text".
    const m2 = String(value || '').match(/^\s*([A-Za-z]{1,2})\s*[-—]/);
    if (m2 && /^[A-Z]{1,2}$/.test(m2[1].toUpperCase())) return m2[1].toUpperCase();
    return '';
  }

  function validateResult(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, error: 'Result is not a JSON object.' };
    }

    const questionTypeRaw = String(raw.question_type || raw.questionType || raw.type || '').trim().toLowerCase().replace(/\s+/g, '_');
    const questionType = VALID_TYPES.indexOf(questionTypeRaw) >= 0 ? questionTypeRaw : 'unknown';

    const question = String(raw.question || raw.prompt || '').trim().slice(0, 1000);

    const looksMatching = questionType === 'unsupported_matching' ||
      /\bmatch(ing)?\s+(the|each|column)/i.test(question) ||
      /\bconnect\s+(the|each)\b/i.test(question);

    const isMatching = looksMatching;

    const answerAliases = ['answer', 'answer_text', 'answerText', 'response', 'solution', 'result', 'output', 'text'];
    let answer = firstText(raw, answerAliases);
    let answerText = String(raw.answer_text || raw.answerText || '').trim().slice(0, 1000);
    const selectedOptionIds = normalizeList(raw.selected_option_ids || raw.selectedOptionIds || raw.option_ids || raw.optionIds || raw.selected_ids || (raw.answer_letter ? [raw.answer_letter] : []));
    const answerPartsSource = raw.answer_parts || raw.answerParts || raw.blanks || [];
    const answerParts = Array.isArray(answerPartsSource) ? answerPartsSource.map(function (part, index) {
      if (part && typeof part === 'object') {
        const value = firstText(part, ['answer', 'answer_text', 'value', 'text']);
        return value ? { label: firstText(part, ['label', 'blank', 'name']) || ('Blank ' + (index + 1)), answer: value } : null;
      }
      const value = String(part == null ? '' : part).trim();
      return value ? { label: 'Blank ' + (index + 1), answer: value } : null;
    }).filter(Boolean) : [];

    if (!answer && answerText) answer = answerText;
    if (!answer && answerParts.length) answer = answerParts[0].answer;

    const selectedLetters = normalizeList(raw.selected_letters || raw.selectedLetters || raw.selected_answers || raw.selectedAnswers || (answer ? [answer] : []))
      .map(normalizeLetter)
      .filter(function (s) { return /^[A-Z]{1,2}$/.test(s); });

    const selectedTexts = normalizeList(raw.selected_texts || raw.selectedTexts || (answerText ? [answerText] : []));

    let answerLetter = '';
    if (questionType === 'multiple_choice') {
      answerLetter = recoverLetter(answer) || recoverLetter(answerText);
      if (!answerLetter && selectedLetters.length) answerLetter = selectedLetters[0];
      // Recover from "B - option text" even if the letter field was empty.
      if (!answerLetter && answer && answerText === answer) {
        const maybe = normalizeLetter(answer.split(/\s+/)[0]);
        if (/^[A-Z]{1,2}$/.test(maybe)) answerLetter = maybe;
      }
    }

    const explanation = String(raw.explanation || raw.reasoning || raw.reason || '').trim().slice(0, 600);
    let confidence = Number(raw.confidence);
    if (!isFinite(confidence)) confidence = null;
    if (confidence !== null) confidence = Math.max(0, Math.min(1, confidence));

    const supportStatusRaw = String(raw.support_status || raw.supportStatus || '').trim().toLowerCase();
    const supportStatus = (supportStatusRaw === 'supported' || supportStatusRaw === 'uncertain' || supportStatusRaw === 'unsupported')
      ? supportStatusRaw
      : (confidence === null ? 'uncertain' : (confidence >= 0.65 ? 'supported' : 'uncertain'));

    const resolvedType = isMatching ? 'unsupported_matching' : questionType;
    const supported = !isMatching && supportStatus !== 'unsupported';

    if (resolvedType === 'multiple_choice') {
      if (!/^[A-Z]{1,2}$/.test(answerLetter)) {
        if (!answer) answer = answerText;
        return { ok: false, error: 'Missing or invalid answer letter for multiple choice.' };
      }
      if (!answerText && answer) answerText = answer;
    } else {
      if (!answer && !answerText && explanation) {
        answer = explanation.split(/\n/)[0].trim().split(/[.?!]/)[0].trim() || explanation;
        answerText = answer;
      }
      if (!answerText && answerParts.length) answerText = answerParts.map(function (part) { return part.answer; }).join('\n');
      if (!answer && !answerText) {
        return { ok: false, error: 'Missing written answer.' };
      }
    }

    if (!answer) answer = explanation || '(no explicit answer returned)';
    if (!answerText && resolvedType !== 'multiple_choice') answerText = answer;

    const multipleCorrect = selectedLetters.length > 1 || selectedTexts.length > 1;

    const result = {
      question_type: resolvedType,
      question: question,
      answer: resolvedType === 'multiple_choice' ? (selectedLetters.length > 1 ? selectedLetters.join(', ') : answerLetter) : (answer || answerText),
      answer_text: answerText || (resolvedType === 'multiple_choice' ? '' : (answer || '')),
      selected_letters: resolvedType === 'multiple_choice' ? (selectedLetters.length ? selectedLetters : [answerLetter]) : [],
      selected_texts: resolvedType === 'multiple_choice' ? (selectedTexts.length ? selectedTexts : (answerText ? [answerText] : [])) : [],
      selected_option_ids: resolvedType === 'multiple_choice' ? selectedOptionIds : [],
      explanation: explanation,
      confidence: confidence,
      support_status: isMatching ? 'unsupported' : supportStatus,
      supported: supported,
      multiple_correct: multipleCorrect,
      input_field_hint: String(raw.input_field_hint || raw.inputFieldHint || '').trim().slice(0, 300),
      answer_parts: resolvedType === 'multiple_choice' ? [] : answerParts
    };

    return { ok: true, result: result };
  }

  const api = { validateResult: validateResult, VALID_TYPES: VALID_TYPES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof root !== 'undefined') {
    root.SnapValidate = api;
    root.validateResult = validateResult;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
