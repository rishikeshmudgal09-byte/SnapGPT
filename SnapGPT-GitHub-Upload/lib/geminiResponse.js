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

  function parseOptionIds(letters, groups) {
    const ids = [];
    const seen = {};
    groups.forEach(function (g) {
      (g.options || []).forEach(function (opt) {
        const letter = (opt.letter || '').toUpperCase();
        if (letters.indexOf(letter) >= 0 && opt.id && !seen[opt.id]) {
          seen[opt.id] = true;
          ids.push(opt.id);
        }
      });
    });
    return ids;
  }

  function pickBestOption(text, groups) {
    const allowedLetters = [];
    groups.forEach(function (g) {
      (g.options || []).forEach(function (opt) {
        if (opt.letter) allowedLetters.push(opt.letter.toUpperCase());
      });
    });
    const letters = parseLetters(text, allowedLetters);
    if (letters.length > 0) {
      const ids = parseOptionIds(letters, groups);
      return { letters: letters, ids: ids };
    }
    return null;
  }

  function parseGeminiResponse(response, context) {
    const text = firstText(response, context);
    if (!text) return { ok: false, error: 'Empty Gemini response' };

    const json = extractJson(text);
    if (json) {
      const questionType = json.question_type || json.type || 'written_answer';
      const isMultipleChoice = questionType === 'multiple_choice' || questionType === 'multi_select' || (json.selected_option_ids && json.selected_option_ids.length);
      const hasOptionGroups = listGroups(context).length > 0;
      const groups = listGroups(context);
      const allowedLetters = [];
      groups.forEach(function (g) {
        (g.options || []).forEach(function (opt) {
          if (opt.letter) allowedLetters.push(opt.letter.toUpperCase());
        });
      });

      let answer = '';
      let answerText = '';
      let selectedOptionIds = [];
      let selectedLetters = [];
      let multipleCorrect = false;

      if (isMultipleChoice && hasOptionGroups) {
        if (json.selected_option_ids && Array.isArray(json.selected_option_ids)) {
          selectedOptionIds = normalizeOptionIds(json.selected_option_ids);
          selectedOptionIds.forEach(function (id) {
            groups.forEach(function (g) {
              (g.options || []).forEach(function (opt) {
                if (opt.id === id && opt.letter) selectedLetters.push(opt.letter.toUpperCase());
              });
            });
          });
        } else if (json.selected_letters && Array.isArray(json.selected_letters)) {
          selectedLetters = json.selected_letters.map(function (l) { return String(l).toUpperCase().trim(); });
          selectedLetters.forEach(function (letter) {
            groups.forEach(function (g) {
              (g.options || []).forEach(function (opt) {
                if (opt.letter && opt.letter.toUpperCase() === letter) selectedOptionIds.push(opt.id);
              });
            });
          });
        } else if (json.answer) {
          const pick = pickBestOption(json.answer, groups);
          if (pick) {
            selectedLetters = pick.letters;
            selectedOptionIds = pick.ids;
          }
        } else if (json.answer_text) {
          const pick = pickBestOption(json.answer_text, groups);
          if (pick) {
            selectedLetters = pick.letters;
            selectedOptionIds = pick.ids;
          }
        }

        if (selectedLetters.length > 0) {
          answer = selectedLetters.join(', ');
          answerText = selectedLetters.map(function (l) {
            let found = '';
            groups.forEach(function (g) {
              (g.options || []).forEach(function (opt) {
                if (opt.letter && opt.letter.toUpperCase() === l) found = opt.text || '';
              });
            });
            return found;
          }).filter(Boolean).join(', ');
          multipleCorrect = selectedLetters.length > 1;
        } else {
          answer = String(json.answer || json.answer_text || '').trim();
          answerText = answer;
        }
      } else {
        answer = String(json.answer || json.answer_text || json.text || '').trim();
        answerText = answer;
      }

      const explanation = String(json.explanation || json.reasoning || json.rationale || '').trim();
      const confidence = typeof json.confidence === 'number' ? json.confidence : undefined;

      return {
        ok: true,
        result: {
          question_type: questionType,
          answer: answer,
          answer_text: answerText,
          selected_option_ids: selectedOptionIds,
          selected_letters: selectedLetters,
          multiple_correct: multipleCorrect,
          explanation: explanation,
          confidence: confidence
        }
      };
    }

    const groups = listGroups(context);
    const hasOptionGroups = groups.length > 0;
    const pick = hasOptionGroups ? pickBestOption(text, groups) : null;

    if (pick && pick.letters.length > 0) {
      const answer = pick.letters.join(', ');
      const answerText = pick.letters.map(function (l) {
        let found = '';
        groups.forEach(function (g) {
          (g.options || []).forEach(function (opt) {
            if (opt.letter && opt.letter.toUpperCase() === l) found = opt.text || '';
          });
        });
        return found;
      }).filter(Boolean).join(', ');
      return {
        ok: true,
        result: {
          question_type: 'multiple_choice',
          answer: answer,
          answer_text: answerText,
          selected_option_ids: pick.ids,
          selected_letters: pick.letters,
          multiple_correct: pick.letters.length > 1,
          explanation: ''
        }
      };
    }

    const looksLikeMath = /[+\-=\/\*<>\u221a\\frac\\sqrt\\int\\sum\\prod]/.test(text) || /\d/.test(text);
    const questionType = looksLikeMath ? 'calculation' : 'written_answer';

    return {
      ok: true,
      result: {
        question_type: questionType,
        answer: text,
        answer_text: text,
        explanation: ''
      }
    };
  }

  function cleanAnswerText(text) {
    if (!text) return '';
    let out = String(text).trim();
    out = out.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    out = out.replace(/\\(?:frac|dfrac|tfrac)\{([^}]+)\}\{([^}]+)\}/g, '$1/$2');
    out = out.replace(/\\sqrt\{([^}]+)\}/g, '√($1)');
    out = out.replace(/\\sqrt(\w+)/g, '√$1');
    out = out.replace(/\\times/g, '×');
    out = out.replace(/\\div/g, '÷');
    out = out.replace(/\\pm/g, '±');
    out = out.replace(/\\cdot/g, '·');
    out = out.replace(/\\infty/g, '∞');
    out = out.replace(/\\approx/g, '≈');
    out = out.replace(/\\neq/g, '≠');
    out = out.replace(/\\le/g, '≤');
    out = out.replace(/\\ge/g, '≥');
    out = out.replace(/\\alpha/g, 'α');
    out = out.replace(/\\beta/g, 'β');
    out = out.replace(/\\gamma/g, 'γ');
    out = out.replace(/\\delta/g, 'δ');
    out = out.replace(/\\epsilon/g, 'ε');
    out = out.replace(/\\theta/g, 'θ');
    out = out.replace(/\\lambda/g, 'λ');
    out = out.replace(/\\mu/g, 'μ');
    out = out.replace(/\\pi/g, 'π');
    out = out.replace(/\\sigma/g, 'σ');
    out = out.replace(/\\phi/g, 'φ');
    out = out.replace(/\\omega/g, 'ω');
    out = out.replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, '$1/$2');
    out = out.replace(/\\(\w+)\s*/g, '');
    out = out.replace(/\s+/g, ' ').trim();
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

  const api = {
    parseGeminiResponse: parseGeminiResponse,
    cleanAnswerText: cleanAnswerText
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof root !== 'undefined') root.SnapGeminiResponse = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);