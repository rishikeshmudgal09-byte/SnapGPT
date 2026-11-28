(function (root) {
  'use strict';

  const DEFAULT_MODEL = 'gemini-1.5-flash';
  const SUPPORTED_MODELS = [
    'gemini-1.5-flash',
    'gemini-1.5-flash-8b',
    'gemini-1.5-pro',
    'gemini-1.0-pro'
  ];
  const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

  function normalizeModel(model) {
    const m = String(model || '').trim().toLowerCase();
    if (!m) return DEFAULT_MODEL;
    if (SUPPORTED_MODELS.some(sm => sm.toLowerCase() === m)) return m;
    if (m.includes('flash') && !m.includes('8b')) return 'gemini-1.5-flash';
    if (m.includes('flash-8b') || m.includes('flash8b')) return 'gemini-1.5-flash-8b';
    if (m.includes('pro') && !m.includes('1.5')) return 'gemini-1.0-pro';
    if (m.includes('1.5-pro') || m.includes('1.5 pro')) return 'gemini-1.5-pro';
    return DEFAULT_MODEL;
  }

  function buildGenerateUrl(model, apiKey, stream = false) {
    const action = stream ? 'streamGenerateContent' : 'generateContent';
    return `${BASE_URL}/models/${model}:${action}?key=${encodeURIComponent(apiKey)}`;
  }

  function buildCountTokensUrl(model, apiKey) {
    return `${BASE_URL}/models/${model}:countTokens?key=${encodeURIComponent(apiKey)}`;
  }

  function buildListModelsUrl(apiKey) {
    return `${BASE_URL}/models?key=${encodeURIComponent(apiKey)}`;
  }

  function createSystemPrompt() {
    return `You are SnapGPT. Solve educational questions. Return ONLY compact JSON. Never return an empty answer.
When question_groups include IDs, use selected_option_ids.
For multiple choice, return selected_option_ids, selected_letters, and answer_text.
For fill-in-the-blank, written answers, and calculations, return the actual answer.
Detect unsupported_matching and leave it unanswered.
Do not include markdown or HTML.`;
  }

  function createUserPrompt(question, context) {
    let prompt = `Question: ${question}\n\n`;
    
    if (context) {
      if (context.option_groups && context.option_groups.length > 0) {
        prompt += 'Options:\n';
        context.option_groups.forEach((group, gi) => {
          if (group.options && group.options.length > 0) {
            group.options.forEach((opt, oi) => {
              const id = opt.id || `opt_${gi}_${oi}`;
              const text = opt.text || opt.label || opt.value || '';
              prompt += `  ${id}: ${text}\n`;
            });
          }
        });
        prompt += '\n';
      }
      if (context.text && context.text.trim()) {
        prompt += `Additional context: ${context.text.trim().slice(0, 2000)}\n\n`;
      }
    }

    prompt += `Return JSON with:
- question_type: "multiple_choice" | "written_answer" | "factual" | "calculation" | "other" | "unsupported_matching"
- question: the question text
- answer: for multiple choice, the letter (A, B, C...); for others, the answer text
- answer_text: the full answer text
- selected_letters: array of letters for multiple choice
- selected_texts: array of answer texts
- selected_option_ids: array of option IDs for multiple choice
- explanation: brief reasoning
- confidence: 0-1 number
- support_status: "supported" | "uncertain" | "unsupported"
- input_field_hint: CSS selector or description for fill-in-the-blank

Return ONLY the JSON object.`;
    return prompt;
  }

  function buildRequestBody(systemPrompt, userPrompt, generationConfig = {}) {
    const contents = [
      { role: 'user', parts: [{ text: userPrompt }] }
    ];
    if (systemPrompt) {
      contents.unshift({ role: 'user', parts: [{ text: systemPrompt }] });
      contents.unshift({ role: 'model', parts: [{ text: 'Understood. I will return only valid JSON.' }] });
    }
    return {
      contents: contents,
      generationConfig: {
        temperature: 0.1,
        topP: 0.95,
        topK: 40,
        maxOutputTokens: 2048,
        responseMimeType: 'application/json',
        ...generationConfig
      },
      safetySettings: [
        { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_ONLY_HIGH' },
        { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_ONLY_HIGH' },
        { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_ONLY_HIGH' },
        { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_ONLY_HIGH' }
      ]
    };
  }

  function extractTextFromResponse(response) {
    if (!response) return '';
    if (typeof response === 'string') return response.trim();
    if (response.candidates && response.candidates.length > 0) {
      const candidate = response.candidates[0];
      if (candidate.content && candidate.content.parts && candidate.content.parts.length > 0) {
        return candidate.content.parts.map(p => p.text || '').join('').trim();
      }
    }
    if (response.content && response.content.parts && response.content.parts.length > 0) {
      return response.content.parts.map(p => p.text || '').join('').trim();
    }
    return '';
  }

  function parseGeminiResponse(text) {
    if (!text) return null;
    const raw = String(text).trim();
    const candidates = [
      raw,
      raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
    ];
    const match = candidates[1].match(/\{[\s\S]*\}/);
    if (match && candidates[1] !== match[0]) candidates.push(match[0]);

    for (let i = 0; i < candidates.length; i++) {
      const value = candidates[i];
      if (!value) continue;
      try {
        const parsed = JSON.parse(value);
        const textFields = [
          parsed.answer, parsed.answer_text, parsed.answerText,
          parsed.explanation, parsed.question
        ];
        const hasControlChars = textFields.some(v =>
          typeof v === 'string' && /[\x00-\x08\x0b\x0e-\x1f\x7f]/.test(v)
        );
        if (!hasControlChars) {
          return parsed;
        }
      } catch (e) {}
    }
    return null;
  }

  function mapError(response, status) {
    const errorMessages = {
      400: 'Invalid request. Check your API key and model name.',
      401: 'Invalid API key. Please check your Google AI Studio API key.',
      403: 'API key does not have permission. Enable the Generative Language API.',
      404: 'Model not found. The model may not be available in your region.',
      429: 'Rate limit exceeded. Free tier: 15 requests/minute, 1500 requests/day.',
      500: 'Gemini API server error. Please try again later.',
      503: 'Gemini API temporarily unavailable. Please try again later.'
    };
    let message = errorMessages[status] || `HTTP ${status}: ${response}`;
    try {
      const err = JSON.parse(response);
      if (err.error && err.error.message) {
        message = `${errorMessages[status] || `HTTP ${status}`}: ${err.error.message}`;
      }
    } catch (e) {}
    return { ok: false, error: message, status: status };
  }

  async function generateContent(apiKey, model, question, context, options = {}) {
    const normalizedModel = normalizeModel(model);
    const url = buildGenerateUrl(normalizedModel, apiKey, false);
    const systemPrompt = options.systemPrompt || createSystemPrompt();
    const userPrompt = createUserPrompt(question, context);
    const body = buildRequestBody(systemPrompt, userPrompt, options.generationConfig);

    const controller = new AbortController();
    const timeout = options.timeout || 60000;
    const timeoutId = setTimeout(() => controller.abort(), timeout);

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body),
        signal: controller.signal
      });

      clearTimeout(timeoutId);

      const responseText = await response.text();

      if (!response.ok) {
        return mapError(responseText, response.status);
      }

      const parsed = parseGeminiResponse(responseText);
      if (!parsed) {
        return { ok: false, error: 'Failed to parse Gemini response as JSON', raw: responseText };
      }

      return { ok: true, model: normalizedModel, raw: parsed, responseText: responseText };
    } catch (e) {
      clearTimeout(timeoutId);
      if (e.name === 'AbortError' || e.name === 'TimeoutError') {
        return { ok: false, error: 'Request timeout. The API took too long to respond.' };
      }
      if (e instanceof TypeError && e.message.includes('fetch')) {
        return { ok: false, error: 'Network error. Check your internet connection.' };
      }
      return { ok: false, error: String(e && e.message ? e.message : e) };
    }
  }

  async function testConnection(apiKey, model) {
    const normalizedModel = normalizeModel(model);
    const url = buildGenerateUrl(normalizedModel, apiKey, false);
    const body = {
      contents: [{ role: 'user', parts: [{ text: 'Return {"test": "ok"}' }] }],
      generationConfig: { temperature: 0, maxOutputTokens: 50, responseMimeType: 'application/json' }
    };

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });

      const responseText = await response.text();

      if (!response.ok) {
        return mapError(responseText, response.status);
      }

      return { ok: true, model: normalizedModel };
    } catch (e) {
      if (e instanceof TypeError && e.message.includes('fetch')) {
        return { ok: false, error: 'Network error. Check your internet connection.' };
      }
      return { ok: false, error: String(e && e.message ? e.message : e) };
    }
  }

  async function listModels(apiKey) {
    const url = buildListModelsUrl(apiKey);
    try {
      const response = await fetch(url);
      const responseText = await response.text();
      if (!response.ok) {
        return mapError(responseText, response.status);
      }
      const data = JSON.parse(responseText);
      const models = (data.models || [])
        .filter(m => m.name && m.name.includes('gemini'))
        .map(m => ({
          name: m.name.replace('models/', ''),
          displayName: m.displayName || m.name,
          supportedMethods: m.supportedGenerationMethods || []
        }));
      return { ok: true, models };
    } catch (e) {
      return { ok: false, error: String(e && e.message ? e.message : e) };
    }
  }

  function getDefaultModel() {
    return DEFAULT_MODEL;
  }

  function getSupportedModels() {
    return [...SUPPORTED_MODELS];
  }

  const api = {
    generateContent,
    testConnection,
    listModels,
    normalizeModel,
    getDefaultModel,
    getSupportedModels,
    buildGenerateUrl,
    parseGeminiResponse,
    createSystemPrompt,
    createUserPrompt,
    buildRequestBody,
    extractTextFromResponse,
    DEFAULT_MODEL,
    SUPPORTED_MODELS,
    BASE_URL
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof root !== 'undefined') root.SnapGemini = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);