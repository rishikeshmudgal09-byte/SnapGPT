(function () {
  'use strict';
  const $ = function (id) { return document.getElementById(id); };

  let apiConfig = { provider: 'groq', apiRoot: 'https://api.groq.com/openai/v1', modelId: 'qwen/qwen3.8-27b', dailyQuotaLimit: 50, configured: {} }
  let activeProvider = 'groq';
  let providerConfigs = {};
  let providerModels = {};
  let resultClearTimer = null;
  let settings = (typeof SnapSettings !== 'undefined') ? SnapSettings.normalizeSettings({}) : { autoHighlight: true, autoSelect: false, autoSubmit: false, autoTap: false };
  let chatBusy = false;
  let capturedKeyPresent = false;
  let highlightEnabled = true;
  const ANSWER_UTILS = (typeof SnapAnswerUtils !== 'undefined') ? SnapAnswerUtils : null;

  function storageGet(keys, cb) {
    try {
      chrome.storage.local.get(keys, function (res) {
        if (chrome.runtime && chrome.runtime.lastError) { cb({ __storageError: chrome.runtime.lastError.message }); return; }
        cb(res || {});
      });
    } catch (e) { cb({ __storageError: String(e && e.message ? e.message : e) }); }
  }

  function setStatus(text) {
    const el = $('status-text');
    if (el) el.textContent = text;
  }

  function isRestrictedUrl(url) {
    if (!url) return true;
    return /^(chrome|edge|brave|devtools|about):/i.test(url) || url.startsWith('chrome-extension://') || url.startsWith('file://') === false && false;
  }

  // file:// pages are supported only if extension has file access; don't block, attempt injection.

  async function ensureContentScript(tabId) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tabId },
        files: ['lib/settings.js', 'lib/match.js', 'lib/validate.js', 'lib/answerUtils.js', 'content.js']
      });
    } catch (e) {
      // Already injected or permission issue; continue and let message call report real cause.
    }
    try {
      await chrome.scripting.insertCSS({ target: { tabId: tabId }, files: ['content.css'] });
    } catch (e) {}
    return true;
  }

  function updateQuotaUI(q) {
    const el = $('quota-text');
    if (!el) return;
    if (q && typeof q.used === 'number') el.textContent = 'Daily quota: ' + q.used + '/' + (q.limit || apiConfig.dailyQuotaLimit);
  }

  function loadQuota() {
    chrome.runtime.sendMessage({ type: 'getQuota' }, function (q) {
      if (q && !q.error) { if (q.limit) apiConfig.dailyQuotaLimit = q.limit; updateQuotaUI(q); }
    });
  }

  function loadSettings(cb) {
    storageGet(['highlightEnabled', 'snapgptDebug'], function (direct) {
      const d = direct || {};
      if (d.__storageError) { setStatus('Storage read failed — ' + d.__storageError); if (cb) cb(); return; }
      if (typeof d.highlightEnabled === 'boolean') highlightEnabled = d.highlightEnabled;
      syncHighlightToggleUI(highlightEnabled);
      chrome.runtime.sendMessage({ type: 'getSettings' }, function (response) {
        if (chrome.runtime.lastError || !response || response.error || !response.api) {
          setStatus('Settings could not be loaded — ' + ((response && response.error) || (chrome.runtime.lastError && chrome.runtime.lastError.message) || 'background unavailable'));
          if (cb) cb(); return;
        }
        apiConfig = Object.assign({}, response.api);
        activeProvider = apiConfig.provider || 'groq';
        providerConfigs = apiConfig.providerConfigs || {};
        settings = (typeof SnapSettings !== 'undefined') ? SnapSettings.normalizeSettings(response.settings || {}) : settings;
        capturedKeyPresent = !!(apiConfig.configured && apiConfig.configured[activeProvider]);
        if ($('provider-select')) $('provider-select').value = activeProvider;
        if ($('quotalimit')) $('quotalimit').value = apiConfig.dailyQuotaLimit || 50;
        updateProviderSettingsUI();
        setStatus(capturedKeyPresent ? 'Selected provider ready — API key saved' : 'Selected provider needs an API key');
        loadProviderModels(activeProvider, false);
        loadQuota();
        if (cb) cb();
      });
    });
  }
  function providerApiRoot(provider) {
    const root = SnapSettings.normalizeApiRoot('', provider);
    return provider === 'cloudflare' && $('account-id') && $('account-id').value.trim()
      ? 'https://api.cloudflare.com/client/v4/accounts/' + $('account-id').value.trim() + '/ai/v1'
      : root;
  }
  function updateProviderSettingsUI() {
    if ($('baseurl')) $('baseurl').value = providerApiRoot(activeProvider);
    if ($('provider-key-label')) $('provider-key-label').textContent = (SnapProviders.providerById(activeProvider).name) + ' API key';
    if ($('apikey')) { $('apikey').value = ''; $('apikey').placeholder = 'Paste your ' + SnapProviders.providerById(activeProvider).name + ' API key'; }
    if ($('account-id-row')) $('account-id-row').hidden = activeProvider !== 'cloudflare';
    if ($('account-id')) $('account-id').value = (providerConfigs[activeProvider] && providerConfigs[activeProvider].accountId) || apiConfig.accountId || '';
    capturedKeyPresent = !!(apiConfig.configured && apiConfig.configured[activeProvider]);
    if ($('provider-key-status')) $('provider-key-status').textContent = capturedKeyPresent ? 'A key is saved for this provider.' : 'No key saved for this provider.';
    if ($('provider-free-note')) $('provider-free-note').textContent = freeTierNote(activeProvider);
  }
  function freeTierNote(provider) {
    const notes = {
      groq: 'Groq’s developer limits apply to free API usage.',
      openrouter: 'Only OpenRouter’s free router and models marked :free are shown.',
      mistral: 'Mistral evaluation access is limited; paid account keys may use paid rates.',
      cloudflare: 'Workers AI includes a daily free allocation; some models or account plans may require paid access.',
      cohere: 'Cohere trial keys are free with limits; production keys may be billed.',
      nvidia: 'NVIDIA Developer Program hosted endpoints are for prototyping within their free limits.'
    };
    return (notes[provider] || '') + ' SnapGPT never enables billing or switches providers automatically. Provider account plan and limits still apply.';
  }
  function loadProviderModels(provider, preserveSelection) {
    const modelSelect = $('model');
    if (!modelSelect) return;
    const saved = (providerConfigs[provider] && providerConfigs[provider].modelId) || (provider === activeProvider && apiConfig.modelId) || SnapSettings.DEFAULT_MODELS[provider];
    const locallyKnown = providerModels[provider];
    if (locallyKnown) { renderModelOptions(provider, locallyKnown, saved, preserveSelection); }
    else {
      renderModelOptions(provider, [{ id: saved, name: saved, supportsVision: /vision|qwen/i.test(saved) }], saved, preserveSelection);
      if (provider !== 'nvidia' && !(apiConfig.configured && apiConfig.configured[provider])) {
        if ($('model-list-status')) $('model-list-status').textContent = 'Save a key for ' + SnapProviders.providerById(provider).name + ' to load your account’s current models.';
        return;
      }
    }
    if ($('model-list-status')) $('model-list-status').textContent = provider === 'nvidia' ? 'Model choices come from SnapGPT’s maintained NVIDIA NIM list.' : 'Loading current provider models…';
    chrome.runtime.sendMessage({ type: 'listModels', provider: provider, accountId: $('account-id') && $('account-id').value.trim() }, function (result) {
      if (provider !== activeProvider) return;
      if (chrome.runtime.lastError || !result || result.error) {
        if ($('model-list-status')) $('model-list-status').textContent = result && result.error ? result.error : 'Could not load the model list.';
        if (provider === 'nvidia' && result && result.models) providerModels[provider] = result.models;
        return;
      }
      providerModels[provider] = result.models || [];
      const currentSaved = (providerConfigs[provider] && providerConfigs[provider].modelId) || (provider === activeProvider && apiConfig.modelId) || '';
      const selected = preserveSelection && modelSelect.value ? modelSelect.value : currentSaved;
      const modelId = result.models.some(function (m) { return m.id === selected; }) ? selected : (currentSaved && result.models.some(function (m) { return m.id === currentSaved; }) ? currentSaved : result.defaultModel);
      renderModelOptions(provider, result.models, modelId, preserveSelection);
      if ($('model-list-status')) $('model-list-status').textContent = result.source === 'maintained' ? 'NVIDIA models come from the maintained list in lib/providers.js.' : 'Loaded ' + result.models.length + ' models from ' + SnapProviders.providerById(provider).name + '.';
      if (provider === activeProvider && modelId && (!currentSaved || modelId !== currentSaved)) persistProviderConfig(provider, modelId);
    });
  }
  function renderModelOptions(provider, models, selected, preserveSelection) {
    const select = $('model'); if (!select) return;
    const chosen = preserveSelection && select.value ? select.value : selected;
    select.textContent = '';
    (models || []).forEach(function (model) {
      const option = document.createElement('option');
      option.value = model.id;
      option.textContent = model.name + (model.supportsVision ? ' · vision' : '');
      select.appendChild(option);
    });
    if (chosen && Array.from(select.options || []).some(function (option) { return option.value === chosen; })) select.value = chosen;
    else if (select.options && select.options.length) select.selectedIndex = 0;
    if ($('model-provider-label')) $('model-provider-label').textContent = 'Models for ' + SnapProviders.providerById(provider).name;
  }
  function persistProviderConfig(provider, modelId) {
    const config = { provider: provider, modelId: modelId || SnapSettings.DEFAULT_MODELS[provider], dailyQuotaLimit: parseInt($('quotalimit').value, 10) || 50 };
    if (provider === 'cloudflare') config.accountId = ($('account-id').value || '').trim();
    chrome.runtime.sendMessage({ type: 'setApiConfig', config: config }, function (result) {
      if (result && result.error) setStatus('Settings save failed — ' + result.error);
      else {
        apiConfig.provider = provider; apiConfig.modelId = config.modelId; apiConfig.apiRoot = providerApiRoot(provider);
        if (!providerConfigs[provider]) providerConfigs[provider] = {};
        providerConfigs[provider].modelId = config.modelId;
        if (config.accountId !== undefined) providerConfigs[provider].accountId = config.accountId;
      }
    });
  }

  function renderResult(body, data) {
    if (!data) { body.textContent = 'No result yet.'; return; }
    if (data.error) {
      body.innerHTML = '<span style="color:#ff5a3c;">Error: ' + escapeHtml(data.error) + '</span>';
      return;
    }
    const result = data.result || data;
    let html = '';
    const type = (result && result.question_type) || 'unknown';
    if (result && result.question) {
      html += '<div class="muted" style="margin-bottom:6px;"><strong>QUESTION DETECTED:</strong> ' + escapeHtml(result.question) + '</div>';
    }
    if (type === 'multiple_choice') {
      const shownAnswer = ANSWER_UTILS ? ANSWER_UTILS.displayAnswer(result) : [result.answer, result.answer_text].filter(Boolean).join(' — ');
      html += '<div style="font-weight:700;font-size:18px;color:#39d353;">ANSWER: ' + formatResultHtml(shownAnswer) + '</div>';
      if (result.multiple_correct) html += '<div class="muted">Select all answers that apply.</div>';
      if (result.highlight_reason) html += '<div class="muted">Not highlighted: ' + escapeHtml(result.highlight_reason) + '</div>';
    } else if (type === 'unsupported_matching') {
      html += '<div><strong>Matching question detected</strong></div><div>Matching is not supported yet.</div>';
      const rawAnswers = answerValues(result);
      if (rawAnswers.length) {
        rawAnswers.forEach(function (value) {
          html += '<button class="snap-copy-btn" type="button" data-copy="' + escapeHtml(value) + '"><span class="snap-copy-icon">📋</span> ' + escapeHtml(value) + ' <span class="snap-copy-status">Copy</span></button>';
        });
      } else {
        html += '<div>' + formatResultHtml(result.answer || result.answer_text || '') + '</div>';
      }
    } else if (type !== 'unsupported_matching') {
      const shownAnswer = ANSWER_UTILS ? ANSWER_UTILS.displayAnswer(result) : String(result.answer_text || result.answer || '');
      html += '<div class="snap-answer-text">' + formatResultHtml(shownAnswer) + '</div>';
    }
    const copyEntries = ANSWER_UTILS ? ANSWER_UTILS.copyEntries(result) : [];
    copyEntries.forEach(function (entry) {
      html += '<button class="snap-copy-btn" type="button" data-copy="' + escapeAttribute(entry.text) + '"><span class="snap-copy-icon">📋</span> ' + escapeHtml(entry.label) + ' <span class="snap-copy-status">Copy</span></button>';
    });
    if (result && result.explanation) html += '<div class="muted" style="margin-top:6px;">' + formatResultHtml(result.explanation) + '</div>';
    const conf = (result && typeof result.confidence === 'number') ? Math.round(result.confidence * 100) + '%' : '';
    const located = data.highlighted === true || data.highlightCount > 0 || data.fieldHighlighted;
    html += '<div style="margin-top:8px;font-size:11px;" class="muted">' + escapeHtml(result.support_status || 'unknown') + (conf ? ' · ' + conf : '');
    html += located ? ' · element located' : ' · highlight not applied';
    html += '</div>';
    if (resultClearTimer) window.clearTimeout(resultClearTimer);
    resultClearTimer = window.setTimeout(function () { const b = $('result-body'); if (b) b.textContent = 'No result yet.'; }, 7000);
    body.innerHTML = html;
  }

  function answerValues(result) {
    const values = [];
    if (!result) return values;
    if (Array.isArray(result.answerParts) && result.answerParts.length) {
      result.answerParts.forEach(function (item) { if (item && item.answer != null) values.push(String(item.answer)); });
    } else if (Array.isArray(result.answer_parts) && result.answer_parts.length) {
      result.answer_parts.forEach(function (item) { if (item && item.answer != null) values.push(String(item.answer)); });
    } else if (Array.isArray(result.answers)) {
      result.answers.forEach(function (item) { values.push(String(item)); });
    } else if (result.answer || result.answer_text) {
      values.push(String(result.answer || result.answer_text));
    }
    return values.filter(function (v) { return String(v).trim(); });
  }

  function escapeHtml(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function escapeAttribute(s) { return escapeHtml(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
  function formatResultHtml(text) {
    var lines = escapeHtml(text).split(/\r?\n/);
    var out = [];
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) { out.push('<br>'); continue; }
      var hm = line.match(/^(#{1,3})\s+(.*)$/);
      if (hm) {
        var lvl = hm[1].length;
        var tag = lvl === 1 ? 'h3' : lvl === 2 ? 'h4' : 'h5';
        var size = lvl === 1 ? 15 : (lvl === 2 ? 13.5 : 12.5);
        out.push('<' + tag + ' style="margin:6px 0 2px;font-size:' + size + 'px;color:#ff5a3c;">' + hm[2] + '</' + tag + '>');
        continue;
      }
      if (/^[-*]\s+/.test(line)) { out.push('<div style="margin-left:16px;">• ' + line.replace(/^[-*]\s+/, '') + '</div>'); continue; }
      var nm = line.match(/^(\d+)\.\s+(.*)$/);
      if (nm) { out.push('<div style="margin-left:18px;"><strong>' + nm[1] + '.</strong> ' + nm[2] + '</div>'); continue; }
      out.push(line.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)/g, '<em>$1</em>'));
    }
    return out.join('\n');
  }

  function loadLastResult() {
    chrome.runtime.sendMessage({ type: 'getLastResult' }, function (lr) {
      if (lr && lr.state === 'processing') { $('result-body').textContent = 'Processing question...'; return; }
      if (lr && lr.result) renderResult($('result-body'), Object.assign({}, lr.result, lr));
      else if (lr && lr.error) renderResult($('result-body'), { error: lr.error });
    });
  }

  async function captureRegion() {
    setStatus('Preparing capture...');
    const tabs = await new Promise(function (resolve) { chrome.tabs.query({ active: true, currentWindow: true }, resolve); });
    const tab = tabs && tabs[0];
    if (!tab || !tab.id) { setStatus('No active tab.'); return; }
    if (isRestrictedUrl(tab.url)) { setStatus('Unsupported page: ' + (tab.url || '')); return; }
    try {
      await ensureContentScript(tab.id);
    } catch (e) {
      setStatus('Cannot inject into this page: ' + (e && e.message ? e.message : e));
      return;
    }
    setStatus('Select a region (Esc to cancel)...');
    chrome.tabs.sendMessage(tab.id, { type: 'startSelection' }, function () {
      if (chrome.runtime.lastError) setStatus('Cannot access this page: ' + chrome.runtime.lastError.message);
    });
  }

  async function shrinkImageDataUrl(dataUrl, maxWidth, quality) {
    return new Promise(function (resolve) {
      if (!dataUrl) { resolve(dataUrl); return; }
      const img = new Image();
      img.onload = function () {
        try {
          const scale = img.width > maxWidth ? maxWidth / img.width : 1;
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', quality));
        } catch (e) {
          resolve(dataUrl);
        }
      };
      img.onerror = function () { resolve(dataUrl); };
      img.src = dataUrl;
    });
  }

  function solvePage() {
    setStatus('Reading page...');
    chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
      const tab = tabs && tabs[0];
      if (!tab || !tab.id) { setStatus('No active tab.'); return; }
      if (isRestrictedUrl(tab.url)) { setStatus('Unsupported page.'); return; }
      ensureContentScript(tab.id).then(function () {
        chrome.tabs.sendMessage(tab.id, { type: 'preparePageSolve' }, function (prepared) {
          if (chrome.runtime.lastError) { setStatus('Page read failed — ' + chrome.runtime.lastError.message); return; }
          const page = prepared && prepared.context;
          const captureId = prepared && prepared.captureId;
          if (!page || !page.text || page.text.length < 12) { setStatus('Solve page failed: not enough readable page text.'); return; }
        setStatus('Processing question...');
        chrome.runtime.sendMessage({ type: 'answerQuestion', payload: { question: 'Solve the visible question on this page.', context: page, captureId: captureId } }, function (result) {
          if (!result || result.error) {
            setStatus(result && result.error ? result.error : 'No response.');
            renderResult($('result-body'), result || { error: 'No response.' });
            return;
          }
          chrome.tabs.sendMessage(tab.id, { type: 'applyResult', result: result, captureId: captureId }, function (r) {
              if (chrome.runtime.lastError) { setStatus('Answer ready; page highlight could not be updated.'); renderResult($('result-body'), result); return; }
              if (r) {
                if (r.stale) { setStatus('A newer question replaced this answer.'); return; }
                result.highlighted = r.highlightedCount > 0 || r.field;
                result.highlightCount = r.highlightedCount;
                result.fieldHighlighted = r.field;
                if (r.reason) result.highlight_reason = r.reason;
                const shown = ANSWER_UTILS ? ANSWER_UTILS.displayAnswer(result) : (result.answer || result.answer_text || '');
                setStatus('Answer: ' + shown);
                renderResult($('result-body'), result);
              }
          });
        });
        });
      });
    });
  }


  function syncHighlightToggleUI(enabled) {
    const toggle = $('highlight-toggle');
    const state = $('highlight-state-text');
    if (toggle) toggle.checked = enabled !== false;
    if (document && document.getElementById && document.getElementById('highlight-switch-label')) {
      document.getElementById('highlight-switch-label').classList.toggle('is-on', enabled !== false);
    }
    if (state) state.textContent = enabled !== false ? 'ON' : 'OFF';
  }

  function removeVisualHighlights(cause) {
    chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
      const tab = tabs && tabs[0];
      if (tab && tab.id) chrome.tabs.sendMessage(tab.id, { type: 'clear' }, function () {});
    });
  }

  function setHighlightEnabled(enabled) {
    highlightEnabled = enabled !== false;
    syncHighlightToggleUI(highlightEnabled);
    chrome.storage.local.set({ highlightEnabled: highlightEnabled }, function () {
      if (!highlightEnabled) removeVisualHighlights();
    });
  }

  function clearHighlights() {
    chrome.runtime.sendMessage({ type: 'clearHighlights' }, function () { setStatus('Highlights cleared.'); });
    chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
      const tab = tabs && tabs[0];
      if (tab && tab.id) chrome.tabs.sendMessage(tab.id, { type: 'clear' }, function () {});
    });
    chrome.runtime.sendMessage({ type: 'clearLastResult' }, function () {});
    const body = $('result-body'); if (body) body.textContent = 'No result yet.';
  }

  function appendChat(role, text) {
    const log = $('chat-log');
    if (!log) return;
    const div = document.createElement('div');
    div.className = 'chat-msg ' + (role === 'user' ? 'user' : 'assistant');
    div.textContent = text;
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
  }

  function sendChat() {
    const input = $('chat-input');
    const msg = (input.value || '').trim();
    if (!msg || chatBusy) return;
    chatBusy = true;
    appendChat('user', msg);
    input.value = '';
    setStatus('Chatting...');
    chrome.runtime.sendMessage({ type: 'chat', payload: { message: msg } }, function (resp) {
      chatBusy = false;
      if (!resp || resp.error) { appendChat('assistant', (resp && resp.error) ? resp.error : 'No response.'); setStatus('Ready.'); return; }
      appendChat('assistant', resp.reply);
      setStatus('Ready.');
    });
  }

  function saveSettings() {
    const cfg = {
      provider: activeProvider,
      modelId: ($('model').value || '').trim(),
      dailyQuotaLimit: parseInt($('quotalimit').value, 10) || 50
    };
    if (activeProvider === 'cloudflare') cfg.accountId = ($('account-id').value || '').trim();
    chrome.runtime.sendMessage({ type: 'setApiConfig', config: cfg, settings: settings }, function (result) {
      if (chrome.runtime.lastError || !result || result.error) {
        const error = (result && result.error) || (chrome.runtime.lastError && chrome.runtime.lastError.message) || 'Settings could not be saved.';
        setStatus('Settings save failed — ' + error);
        if ($('settings-status')) $('settings-status').textContent = error;
        return;
      }
      apiConfig.provider = activeProvider;
      apiConfig.modelId = cfg.modelId;
      apiConfig.dailyQuotaLimit = cfg.dailyQuotaLimit;
      apiConfig.apiRoot = providerApiRoot(activeProvider);
      providerConfigs[activeProvider] = Object.assign({}, providerConfigs[activeProvider] || {}, { modelId: cfg.modelId, accountId: cfg.accountId || '' });
      if ($('settings-status')) $('settings-status').textContent = SnapProviders.providerById(activeProvider).name + ' settings saved.';
      setStatus('Settings saved for ' + SnapProviders.providerById(activeProvider).name + '.');
      updateProviderSettingsUI();
      loadProviderModels(activeProvider, true);
      loadQuota();
    });
  }
  function removeKey() {
    chrome.runtime.sendMessage({ type: 'removeProviderKey', provider: activeProvider }, function (result) {
      if (chrome.runtime.lastError || !result || !result.ok) {
        const error = (result && result.error) || (chrome.runtime.lastError && chrome.runtime.lastError.message) || 'Could not remove the key.';
        setStatus('Remove failed — ' + error); return;
      }
      capturedKeyPresent = false;
      apiConfig.configured[activeProvider] = false;
      if ($('apikey')) $('apikey').value = '';
      if ($('provider-key-status')) $('provider-key-status').textContent = 'No key saved for this provider.';
      if ($('settings-status')) $('settings-status').textContent = SnapProviders.providerById(activeProvider).name + ' API key removed.';
      setStatus(SnapProviders.providerById(activeProvider).name + ' key removed.');
    });
  }
  function testStorage() {
    const key = 'snapgpt_storage_test';
    const value = 'storage-ok';
    const s = $('settings-status');
    if (s) s.textContent = 'Testing storage...';
    chrome.storage.local.set({ [key]: value }, function () {
      if (chrome.runtime.lastError) {
        if (s) s.textContent = 'Storage write failed: ' + chrome.runtime.lastError.message;
        return;
      }
      chrome.storage.local.get([key], function (direct) {
        if (chrome.runtime.lastError || !direct || direct[key] !== value) {
          if (s) s.textContent = 'Storage write succeeded, but read-back failed';
          return;
        }
        chrome.runtime.sendMessage({ type: 'storageSelfTest', key: key }, function (bg) {
          chrome.storage.local.remove([key], function () {});
          if (s) s.textContent = 'Direct storage: ok. Background storage read: ' + ((bg && bg.ok && bg.hasValue) ? 'ok' : ('failed — ' + ((bg && bg.error) ? bg.error : 'unknown'))) + '. Test field removed.';
        });
      });
    });
  }
  function writeProviderKey(provider, key, callback) {
    const storageKey = 'snapgptApiKey_' + provider;
    let finished = false;
    const timeoutId = setTimeout(function () {
      finish({ ok: false, error: 'Chrome storage did not respond within 5 seconds. Reload SnapGPT and try again.' });
    }, 5000);
    function finish(result) {
      if (finished) return;
      finished = true;
      clearTimeout(timeoutId);
      callback(result);
    }
    try {
      chrome.storage.local.set({ [storageKey]: key }, function () {
        if (finished) return;
        if (chrome.runtime.lastError) { finish({ ok: false, error: chrome.runtime.lastError.message }); return; }
        chrome.storage.local.get([storageKey], function (stored) {
          if (finished) return;
          if (chrome.runtime.lastError) { finish({ ok: false, error: chrome.runtime.lastError.message }); return; }
          if (!stored || stored[storageKey] !== key) { finish({ ok: false, error: 'The key did not verify after saving. Check Chrome storage and try again.' }); return; }
          finish({ ok: true, hasApiKey: true });
        });
      });
    } catch (e) { finish({ ok: false, error: String(e && e.message ? e.message : e) }); }
  }
  function saveApiKey() {
    const st = $('settings-status');
    const button = $('save-api-key');
    const key = ($('apikey').value || '').trim();
    if (!key) {
      if (st) st.textContent = 'Save failed: API key cannot be empty';
      setStatus('No API key saved');
      return;
    }
    if (button) button.disabled = true;
    if (st) st.textContent = 'Saving ' + SnapProviders.providerById(activeProvider).name + ' key…';
    writeProviderKey(activeProvider, key, function (result) {
      if (button) button.disabled = false;
      if (!result || !result.ok || !result.hasApiKey) {
        const error = (result && result.error) || 'Key could not be saved.';
        if (st) st.textContent = 'Save failed — ' + error;
        setStatus('Key save failed — ' + error);
        return;
      }
      capturedKeyPresent = true;
      apiConfig.configured[activeProvider] = true;
      if ($('apikey')) $('apikey').value = '';
      if ($('provider-key-status')) $('provider-key-status').textContent = 'A key is saved for this provider.';
      if (st) st.textContent = SnapProviders.providerById(activeProvider).name + ' API key saved.';
      setStatus(SnapProviders.providerById(activeProvider).name + ' key saved.');
      loadProviderModels(activeProvider, false);
      loadQuota();
    });
  }

  function testConnection() {
    const providerName = SnapProviders.providerById(activeProvider).name;
    const key = ($('apikey').value || '').trim();
    const testButton = $('test-conn');
    const runTest = function () {
      if ($('settings-status')) $('settings-status').textContent = 'Testing ' + providerName + ' connection…';
      if (testButton) testButton.disabled = true;
      setStatus('Testing ' + providerName + ' connection…');
      let finished = false;
      const timeoutId = setTimeout(function () {
        if (finished) return;
        finished = true;
        if (testButton) testButton.disabled = false;
        const message = 'Connection test timed out. Your key remains saved; reload SnapGPT and try again.';
        if ($('settings-status')) $('settings-status').textContent = message;
        setStatus(message);
      }, 35000);
      chrome.runtime.sendMessage({ type: 'testConnection', provider: activeProvider, modelId: $('model').value, accountId: $('account-id') && $('account-id').value.trim() }, function (res) {
      if (finished) return;
      finished = true;
      clearTimeout(timeoutId);
      if (testButton) testButton.disabled = false;
      const s = $('settings-status');
      if (chrome.runtime.lastError) {
        const error = 'Background communication failed — ' + chrome.runtime.lastError.message;
        setStatus(error); if (s) s.textContent = error; return;
      }
      if (res && res.ok) {
        if (s) s.textContent = providerName + ' connection successful. Model: ' + res.model;
        setStatus('Connected — ' + providerName);
      } else {
        const message = (res && res.error) ? res.error : 'Connection failed';
        if (s) s.textContent = message;
        setStatus('Connection failed — ' + message);
      }
      });
    };
    if (!key) { runTest(); return; }
    if (testButton) testButton.disabled = true;
    if ($('settings-status')) $('settings-status').textContent = 'Saving key, then testing ' + providerName + '…';
    writeProviderKey(activeProvider, key, function (saved) {
      if (testButton) testButton.disabled = false;
      if (!saved || !saved.ok || !saved.hasApiKey) {
        const error = (saved && saved.error) || 'Key could not be saved.';
        if ($('settings-status')) $('settings-status').textContent = 'Key save failed — ' + error;
        setStatus('Key save failed — ' + error);
        return;
      }
      capturedKeyPresent = true;
      apiConfig.configured[activeProvider] = true;
      $('apikey').value = '';
      if ($('provider-key-status')) $('provider-key-status').textContent = 'A key is saved for this provider.';
      runTest();
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    loadSettings();
    loadLastResult();

    $('capture-btn').addEventListener('click', captureRegion);
    $('scrape-btn').addEventListener('click', solvePage);
    // Clear Highlights button removed; automatic lifecycle now handles cleanup.    $('chat-send').addEventListener('click', sendChat);
    $('refresh-quota').addEventListener('click', loadQuota);
    $('save-settings').addEventListener('click', saveSettings);
    const providerSelect = $('provider-select');
    if (providerSelect) providerSelect.addEventListener('change', function () {
      activeProvider = providerSelect.value;
      const current = providerConfigs[activeProvider] || {};
      const defaultModel = current.modelId || SnapSettings.DEFAULT_MODELS[activeProvider];
      apiConfig.provider = activeProvider;
      apiConfig.modelId = defaultModel;
      apiConfig.accountId = current.accountId || '';
      updateProviderSettingsUI();
      loadProviderModels(activeProvider, false);
      persistProviderConfig(activeProvider, defaultModel);
    });
    const refreshModels = $('refresh-models');
    if (refreshModels) refreshModels.addEventListener('click', function () { loadProviderModels(activeProvider, true); });
    const accountInput = $('account-id');
    if (accountInput) accountInput.addEventListener('change', function () {
      if (activeProvider !== 'cloudflare') return;
      if ($('baseurl')) $('baseurl').value = providerApiRoot(activeProvider);
      loadProviderModels(activeProvider, false);
    });
    const hlLabel = $('highlight-switch-label');
    const hlToggle = $('highlight-toggle');
    if (hlToggle) hlToggle.addEventListener('change', function () { setHighlightEnabled(hlToggle.checked); });
    if (hlLabel) hlLabel.addEventListener('click', function (event) {
      if (event && event.detail !== undefined) event.preventDefault();
      setHighlightEnabled(!highlightEnabled);
      hlToggle && (hlToggle.checked = highlightEnabled);
    });
    syncHighlightToggleUI(highlightEnabled);
    const _saveKeyBtn = $('save-api-key'); if (_saveKeyBtn) _saveKeyBtn.addEventListener('click', saveApiKey);
    $('remove-key').addEventListener('click', removeKey);
    $('test-conn').addEventListener('click', testConnection);
    $('storage-test-btn').addEventListener('click', testStorage);
    $('chat-input').addEventListener('keydown', function (e) { if (e.key === 'Enter') sendChat(); });
    document.addEventListener('click', function (event) {
      const btn = event.target && event.target.closest ? event.target.closest('.snap-copy-btn') : null;
      if (!btn || !btn.dataset) return;
      const value = btn.dataset.copy || '';
      const status = btn.querySelector('.snap-copy-status');
      const previous = status ? status.textContent : '';
      const mark = function () {
        if (status) { status.textContent = 'Copied!'; btn.classList.add('copied'); }
        window.setTimeout(function () { if (status) { status.textContent = previous || 'Copy'; btn.classList.remove('copied'); } }, 1200);
      };
      const copy = ANSWER_UTILS ? ANSWER_UTILS.copyText(value, navigator, document) : Promise.resolve(false);
      Promise.resolve(copy).then(function (ok) {
        if (ok) mark();
        else if (status) { status.textContent = 'Copy failed'; btn.classList.remove('copied'); }
      }).catch(function () { if (status) status.textContent = 'Copy failed'; });
    });

    try {
      chrome.storage.onChanged.addListener(function (changes, area) {
        if (area === 'local' && changes.highlightEnabled) {
          highlightEnabled = changes.highlightEnabled.newValue !== false;
          syncHighlightToggleUI(highlightEnabled);
          if (!highlightEnabled) {
            chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
              const tab = tabs && tabs[0];
              if (tab && tab.id) chrome.tabs.sendMessage(tab.id, { type: 'clear' }, function () {});
            });
          }
        }
        if (area !== 'local' || !changes.lastResult) return;
        const lr = changes.lastResult.newValue;
        if (!lr) { $('result-body').textContent = 'No result yet.'; return; }
        if (lr.state === 'processing') { $('result-body').textContent = 'Processing question...'; return; }
        if (lr.result) renderResult($('result-body'), Object.assign({}, lr.result, lr));
        else if (lr.error) renderResult($('result-body'), { error: lr.error });
      });
    } catch (e) {}
  });
})();
