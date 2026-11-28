(function (root) {
  'use strict';

  function normalizeList(value) {
    if (!Array.isArray(value)) return [];
    const out = [];
    const seen = {};
    for (let i = 0; i < value.length; i++) {
      const item = String(value[i] || '').trim();
      if (item && !seen[item]) { seen[item] = true; out.push(item); }
    }
    return out;
  }

  function normalizeOptionIds(value) {
    if (!Array.isArray(value)) return [];
    const out = [];
    const seen = {};
    value.forEach(function (item) {
      const id = String(item || '').trim();
      if (id && !seen[id]) { seen[id] = true; out.push(id); }
    });
    return out;
  }

  function firstText(response, data) {
    if (typeof response === 'string' && response.trim()) return response.trim();
    if (response && response.message && typeof response.message.content === 'string' && response.message.content.trim()) {
      return response.message.content.trim();
    }
    if (typeof response === 'string') return response.trim();
    if (response && typeof response.content === 'string' && response.content.trim()) return response.content.trim();
    return '';
  }

  function listGroups(context) {
    if (Array.isArray(context && context.option_groups)) return context.option_groups;
    if (Array.isArray(context && context.optionGroups)) return context.optionGroups;
    if (Array.isArray(context && context.question_groups)) return context.question_groups;
    return [];
  }

  function extractJson(text) {
    const raw = String(text || '').trim();
    const candidates = [raw, raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()];
    const match = candidates[1].match(/\{[\s\S]*\}/);
    if (match && candidates[1] !== match[0]) candidates.push(match[0]);

    for (var i = 0; i < candidates.length; i++) {
      const value = candidates[i];
      if (!value) continue;
      try {
        const parsed = JSON.parse(value);
        // JSON.parse silently converts unescaped \f, \t, \b, etc. into control
        // characters for LaTeX commands such as \frac, \text, \beta.
        // If any extracted text contains a control character that is not a legitimate
        // newline or tab, reject the structure and fall back to plain text.
        const textFields = [
          parsed && parsed.answer, parsed && parsed.answer_text, parsed && parsed.answerText,
          parsed && parsed.explanation, parsed && parsed.question
        ];
        const hasControlChars = textFields.some(function (v) {
          return typeof v === 'string' && /[\x00-\x08\x0b\x0e-\x1f\x7f]/.test(v);
        });
        if (!hasControlChars) {
          return parsed;
        }
      } catch (e) {}
    }
    return null;
  }

  function labeledValue(text, labels) {
    const names = labels.join('|');
    const pattern = new RegExp('(?:^|\\n)\\s*(?:' + names + ')\\s*[:=]\\s*([\\s\\S]*?)(?=\\n\\s*(?:' + names + ')\\s*[:=]|\\n\\s*[A-Za-z ]+(?:OPTIONS|OPTION|EXPLANATION|ANSWER|REASONING|ANSWERS)\\s*[:=]|$)', 'i');
    const match = pattern.exec(text);
    const value = match ? match[1].trim() : '';
    return value ? value.replace(/[ \t]+\n/g, '\n').trim() : '';
  }

  function parseLetters(value, allowed) {
    const firstLine = String(value || '').trim().split(/\n/)[0].trim();
    const match = firstLine.match(/^([A-E](?:\s*[, ]+\s*[A-E])*)$/i);
    if (!match) return [];
    const letters = [];
    const seen = {};
    firstLine.toUpperCase().split(/[,\s]+/).forEach(function (letter) {
      const item = letter.trim();
      if (/^[A-E]$/.test(item) && (allowed ? allowed.indexOf(item) >= 0 : true) && !seen[item]) {
        seen[item] = true;
        letters.push(item);
      }
    });
    return letters;
  }

  function optionFromLetter(groups, letter) {
    const group = (Array.isArray(groups) ? groups : [])[0];
    return group ? group.options.find(function (option) {
      return String(option.letter || '').toUpperCase().trim() === letter;
    }) : null;
  }

  function normalizeOllamaAnswer(rawResponse, context) {
    const contextGroups = listGroups(context || {});
    const responseText = firstText(rawResponse, {});
    if (!responseText) {
      return { ok: false, error: 'Ollama returned an empty assistant response.', result: null };
    }

    const rawJson = extractJson(responseText);
    if (rawJson && typeof rawJson === 'object' && !Array.isArray(rawJson)) {
      const questionTypeRaw = String(rawJson.question_type || rawJson.questionType || '').trim().toLowerCase().replace(/\s+/g, '_');
      const questionType = questionTypeRaw || 'unknown';
      const answer = cleanAnswerText(String(rawJson.answer || rawJson.answer_text || '').trim());
      let answerText = cleanAnswerText(String(rawJson.answer_text || rawJson.answer || '').trim());
      const explanation = cleanAnswerText(String(rawJson.explanation || '').trim());
      const selectedLetters = normalizeList(rawJson.selected_letters || rawJson.selectedLetters || rawJson.answer || rawJson.answers);
      const selectedTexts = normalizeList(rawJson.selected_texts || rawJson.selectedTexts || answerText);
      const selectedOptionIds = normalizeOptionIds(rawJson.selected_option_ids || rawJson.selectedOptionIds || rawJson.option_ids || rawJson.optionIds || []);
      const isMatching = questionType === 'unsupported_matching';
      return {
        ok: true,
        result: {
          question_type: isMatching ? 'unsupported_matching' : (questionType === 'unknown' && selectedLetters.length ? 'multiple_choice' : (questionType === 'unknown' ? 'written_answer' : questionType)),
          question: cleanAnswerText(String(rawJson.question || (context && context.question) || '').trim()).slice(0, 0),
          answer: selectedLetters.length ? selectedLetters[0] : answer,
          answer_text: answerText,
          selected_letters: selectedLetters,
          selected_texts: selectedTexts,
          selected_option_ids: selectedOptionIds,
          explanation: explanation,
          confidence: null,
          support_status: isMatching ? 'unsupported' : 'uncertain',
          supported: !isMatching,
          multiple_correct: selectedLetters.length > 1 || selectedTexts.length > 1,
          input_field_hint: String(rawJson.input_field_hint || '').trim().slice(0, 300)
        }
      };
    }

    const answerMatch = labeledValue(responseText, ['ANSWER', 'ANSWERS', 'ANSWER_LETTER', 'ANSWER TEXT']);
    const optionMatch = labeledValue(responseText, ['OPTION', 'OPTIONS', 'ANSWER_TEXT', 'ANSWER OPTION']).split(/\r?\n/)[0].trim();
    const explanationMatch = labeledValue(responseText, ['EXPLANATION', 'REASON', 'REASONING']);
    const answerLeadMatch = String(answerMatch || '').match(/^\s*([A-E])\s*[\)\.:-\u2013\u2014]/);
    const letters = (answerLeadMatch && /^[A-E]$/.test(answerLeadMatch[1].toUpperCase())) ? [answerLeadMatch[1].toUpperCase()] : parseLetters(answerMatch, null);
    const isMultiple = letters.length > 1;
    const firstOption = optionFromLetter(contextGroups, letters[0] || '');
    const answerText = optionMatch || firstOption?.text || (letters.length ? firstOption?.text || '' : responseText);
    const optionIds = letters.length ? letters.map(function (letter) { const option = optionFromLetter(contextGroups, letter); return option && option.id ? option.id : null; }).filter(Boolean) : [];

    let questionType;
    let answerResult;
    let answerTextResult;
    let selectedLetters = [];
    let selectedTexts = [];
    let selectedOptionIds = [];
    let explanation = explanationMatch || '';
    let leadingOption = null;

    if (letters.length) {
      questionType = 'multiple_choice';
      selectedLetters = letters;
      answerResult = letters[0];
      answerTextResult = answerText || (firstOption ? firstOption.text : '');
      selectedTexts = answerText ? [answerText] : [];
      selectedOptionIds = optionIds;
    } else {
      const leadingOption = responseText.match(/^([A-E])\s*[\)\.:\-]\s*(.+)$/m);
      if (leadingOption && (contextGroups.some(function (group) {
        return group.options.some(function (option) { return String(option.letter).toUpperCase() === leadingOption[1].toUpperCase(); });
      }))) {
        questionType = 'multiple_choice';
        selectedLetters = [leadingOption[1].toUpperCase()];
        answerResult = leadingOption[1].toUpperCase();
        answerTextResult = leadingOption[2].trim();
        selectedOptionIds = [];
        explanation = responseText.replace(leadingOption[0], '').trim();
      } else {
        questionType = 'written_answer';
        answerResult = cleanAnswerText(responseText);
        answerTextResult = cleanAnswerText(responseText);
      }
    }

    // If text was explicit but no known option match: preserve as written answer.
    if (questionType === 'multiple_choice' && !answerTextResult && letters.length) {
      answerTextResult = cleanAnswerText(responseText);
    }

    if (!explanation && (letters.length || leadingOption)) explanation = responseText;

    return {
      ok: true,
      result: {
        question_type: questionType,
        question: String((context && context.question) || '').slice(0, 1000),
        answer: answerResult,
        answer_text: answerTextResult,
        selected_answers: selectedLetters,
        selected_texts: selectedTexts.length ? selectedTexts : selectedOptionIds.length ? [] : (questionType === 'multiple_choice' ? [answerTextResult] : [answerResult]),
        selected_letters: selectedLetters,
        selected_option_ids: selectedOptionIds,
        explanation: explanation,
        confidence: null,
        support_status: 'uncertain',
        supported: true,
        multiple_correct: selectedLetters.length > 1,
        input_field_hint: ''
      }
    };
  }

  function parseOllamaChatResponse(data, response) {
    const rawContent = (data && data.message && typeof data.message.content === 'string') ? data.message.content : '';
    const metadata = {
      httpStatus: (response && typeof response.status === 'number') ? response.status : null,
      model: (data && (data.model || (data.message && data.message.model))) || '',
      done: !!(data && data.done),
      done_reason: (data && data.done_reason) ? String(data.done_reason) : '',
      thinkingPresent: !!(data && data.message && typeof data.message.thinking === 'string' && data.message.thinking.trim()),
      contentLength: rawContent.trim().length,
      eval_count: data && typeof data.eval_count === 'number' ? data.eval_count : null,
      messageKeys: (data && data.message && typeof data.message === 'object') ? Object.keys(data.message) : []
    };
    const content = rawContent.trim();
    if (!content) {
      return {
        ok: false,
        content: '',
        metadata: metadata,
        error: 'Ollama returned an empty assistant response. Safe diagnostics: HTTP ' + metadata.httpStatus + ', model="' + metadata.model + '", done=' + metadata.done + ', done_reason="' + metadata.done_reason + '", thinkingPresent=' + metadata.thinkingPresent + ', contentLength=0, eval_count=' + (metadata.eval_count === null ? 'unknown' : metadata.eval_count) + ', message keys=[' + metadata.messageKeys.join(', ') + '].'
      };
    }
    return { ok: true, content: rawContent, metadata: metadata };
  }

function cleanAnswerText(text) {
  let out = String(text || '');

  out = out.replace(/&#x20;\b/gi, ' ')
           .replace(/&amp;/gi, '&')
           .replace(/&quot;/gi, '"')
           .replace(/&#39;/gi, "'");

  out = out.replace(/\\([*_])/g, '$1');
  out = out.replace(/\*\*/g, '');
  out = out.replace(/__/g, '');

  out = out.replace(/\\frac\s*\{(\d+)\}\s*\{(\d+)\}/g, '$1 / $2');

  out = out.replace(/\\text\s*[\[\{][\s\S]*?(\}|\])/g, 'IQR');
  out = out.replace(/\\text\b/g, '');
  out = out.replace(/\$/g, '');
  out = out.replace(/[{}\[\]]/g, '');
  out = out.replace(/I\s*\|\s*R/g, 'IQR');

  out = out.replace(/Q_3\b/g, 'Q₃')
           .replace(/Q3\b/g, 'Q₃')
           .replace(/Q_1\b/g, 'Q₁')
           .replace(/Q1\b/g, 'Q₁');

  out = out.replace(/\|QR\b/g, 'IQR')
           .replace(/\|QR/g, 'IQR')
           .replace(/IQR=/g, 'IQR =');

  out = out.replace(/Calculation[^\n]*/gi, 'Calculation:');

  out = out.replace(/(Q₁=\d+)(Q₃=\d+)/g, '$1\n$2');

  out = out.replace(/[\x00-\x08\x0b\x0e-\x1f\x7f]/g, '');
  return out;
}
const api = { parseOllamaChatResponse: parseOllamaChatResponse, normalizeOllamaAnswer: normalizeOllamaAnswer, cleanAnswerText: cleanAnswerText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof root !== 'undefined') root.SnapOllamaResponse = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
