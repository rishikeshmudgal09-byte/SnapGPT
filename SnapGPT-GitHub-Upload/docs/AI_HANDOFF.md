# SnapGPT: AI Handoff Guide

This guide is a quick orientation for an AI assistant or developer continuing work on SnapGPT. It describes the project as inspected on 2026-11-28. Treat the current source code as authoritative if it differs from this guide. Read the focused files before changing behavior; avoid replacing working code wholesale.

## What SnapGPT does

SnapGPT is a Chrome Manifest V3 extension. The user can select a question region on a page for a screenshot-based answer, ask SnapGPT to inspect the visible page, or ask a follow-up in AI Chat. It sends the question to the explicitly selected AI provider, presents the answer in the popup and/or page toast, offers copy actions, and may highlight a verified multiple-choice option in the page. It does not submit answers automatically by default.

## Project map

| File or folder | Responsibility |
| --- | --- |
| `manifest.json` | Extension permissions, service worker, popup, content scripts, provider host permissions. |
| `popup.html`, `popup.css`, `popup.js` | Main extension panel, capture/page/chat actions, provider/model/key settings, result display and copy buttons. |
| `background.js` | Service worker: storage, provider requests, model-list requests, connection test, quota/cache, answer parsing, and message routing. |
| `content.js`, `content.css` | Floating capture button, region selection, page text/option extraction, result toast/copy actions, and page highlighting. |
| `lib/providers.js` | Provider endpoints, request adapters, response extraction, error mapping, model normalization, and maintained NVIDIA model catalog. |
| `lib/settings.js` | Default settings, default provider/model values, provider normalization and API roots. |
| `lib/validate.js` | Validates and normalizes model answers before they reach the UI. |
| `lib/answerUtils.js` | Maps multiple-choice answers to captured options, formats copy/display values, and copies text with a fallback. |
| `lib/match.js` | DOM text matching and answer-field scoring helpers. |
| `test-pages/` | Local HTML pages for manual testing of question layouts. |
| `tests/` | Automated Node test suite and mocked provider/UI checks. |

The popup loads `match.js`, `settings.js`, `validate.js`, `answerUtils.js`, `providers.js`, then `popup.js`. The manifest content-script sequence loads `match.js`, `answerUtils.js`, then `content.js`. The background service worker imports `validate.js`, `answerUtils.js`, and `providers.js`.

## Main request flow

1. The popup's **Snap it** action asks the active tab to start region selection. The injected content script also provides a floating SnapGPT button for the same capture flow.
2. The page returns a selected rectangle. The background captures the visible tab; the content script crops that image and calls `gatherContext(rect)` to collect nearby text, interactive candidates, inputs, and option groups.
3. Each captured option gets a stable ID for that capture. The content script keeps the ID-to-page-element map and option group data on that tab, scoped by `captureId`.
4. `background.js` builds a question request, calls only the selected provider, parses JSON, and validates the result. The question request asks for exact selected option IDs, letters, and texts for multiple choice; fill-in blanks should be returned as exact per-blank values without explanations.
5. `lib/answerUtils.js` validates any multiple-choice answer against the current captured option groups. The background sends the result back to the page with its capture ID; the content script checks it again before adding visual marks.
6. The popup reads the last result and provides status, display text, and copy controls. Provider/API errors should remain visible as errors; requests must not silently fall back to another provider.

**Solve page** skips the screenshot and asks the content script to extract visible page text/DOM data. AI Chat is a separate follow-up request. The daily quota counter applies to generated question answers; the background also caches question answers briefly to avoid repeating an identical request.

## Provider and API-key system

The settings dropdown supports Groq, OpenRouter, Mistral AI, Cloudflare Workers AI, Cohere, and NVIDIA NIM. Groq is the default. Each provider has its own adapter in `lib/providers.js`; do not assume identical request bodies, endpoints, response formats, model IDs, or free-tier rules. Provider calls run in `background.js`.

Model discovery uses each provider's model-list API where implemented. NVIDIA currently uses a maintained catalog in `lib/providers.js`. Never invent an endpoint or copy a model ID across providers. Default model constants also appear in `lib/settings.js` and `background.js`; keep them consistent if defaults change. Prefer the provider's refreshed, account-visible model list when available, and check provider documentation before changing models or request formats.

API keys are entered in **Settings → AI Hosting / AI Settings → API key**. The password-style field is cleared after saving; saved status is shown without showing the secret. `background.js` saves separate entries named `snapgptApiKey_<provider>` in `chrome.storage.local` and verifies the saved value by reading it back. Legacy Groq key storage is still recognized for compatibility. The key is not returned to the popup in settings responses and should never be logged, displayed in an error, or committed to the repository. Chrome extension local storage is not encrypted by SnapGPT; document this limitation rather than claiming encrypted storage.

Cloudflare also requires an Account ID. Test Connection checks the selected provider/model. SnapGPT does not enable billing and does not switch providers when a call fails. Rate limits, quota exhaustion, invalid keys, unsupported models, and network errors should be explained in the UI. Provider free-tier access and quotas vary; do not promise unlimited usage or that every provider is free for every account.

## Answer, copy, and highlight behavior

### Multiple choice

- `content.js` gathers candidate option elements, groups them, assigns capture-scoped IDs, and remembers the corresponding DOM nodes.
- `background.js` asks the selected model to return option IDs, letters, and text consistently.
- `lib/answerUtils.js:resolveMultipleChoice` requires a supported/confident answer and checks it against the captured page options. It rejects missing IDs, duplicate IDs, mismatched letters/text, ambiguous groups, or multiple answers when the question is single-answer.
- `applyMultipleChoiceResolution` canonicalizes the displayed answer to the validated letters/text and clears IDs on failure.
- `content.js:applyResult` rejects stale capture IDs, checks highlighting preference, revalidates, and highlights only the mapped live elements. Do not add a fallback to option A, the first element, or a loose text match when exact validation fails. Explain why an answer was not highlighted.
- Multi-select answers may highlight multiple options only when the result and captured IDs validate as multiple-correct.

### Written and fill-in answers

`lib/answerUtils.js:copyEntries` creates copy payloads. For multiple-choice it uses the validated answer letter and option text. For fill-in questions it creates a separate concise copy action for each `answer_parts` value, avoiding explanations. `copyText` tries the Clipboard API and then a document copy fallback; the UI must show success only when the helper returns success. Fill-in answers are not highlighted.

Both popup results and the page toast have copy actions. When changing answer formats, update the shared utility and tests rather than duplicating answer formatting in each UI.

### Highlight lifetime

Highlights are cleared when a new selection/result begins, the user turns highlighting off, or the user explicitly clears highlights. Page scrolling and the toast timeout must not clear a valid result highlight. `content.css` positions answer badges in page coordinates; keep badge positioning consistent with the coordinates computed by `content.js`.

## Settings and features to preserve

- Groq remains the default provider; changing provider/model UI must not overwrite another provider's key or saved model.
- The floating button, popup menu/actions, region capture, Solve page, AI Chat, result notifications, copy actions, highlight toggle, explicit clear, quota display, and provider connection test are existing features.
- `autoHighlight` is a setting. `autoSelect`, `autoSubmit`, and `autoTap` exist but are guarded so submit requires the appropriate automation settings. Do not enable automatic submission or remove settings as an unrelated cleanup.
- Matching questions are intentionally reported unsupported; do not guess a match.

## Safe change workflow

1. Inspect the current files and any local project instructions first. Check the working tree and compare existing behavior before replacing a file.
2. Keep changes scoped to the requested behavior. Do not change the selected provider or add another provider as an automatic fallback.
3. Never ask the user to paste a key into source code. Do not print keys or full request headers in logs. Use fake keys in tests.
4. Add regression tests at the layer where the bug occurs. Cover valid A/B/C/D options, invalid and ambiguous answers, multiple-correct cases, stale capture IDs, one/multiple blanks, clipboard success/failure, and provider error/rate-limit handling when relevant.
5. Run the full suite with `npm test` from the project root. Run syntax checks for changed JavaScript as appropriate. Provider tests mock HTTP; they do not prove live API access.
6. Clearly say whether verification was automated, a local page test, or an actual Chrome/provider check. Never claim browser or live API tests that were not performed.

Current test command is defined in `package.json` and includes `tests/highlightLifecycle.test.mjs`. Most tests use mocked Chrome APIs or fetch. Local manual pages are in `test-pages/`; using them in Chrome requires loading the unpacked extension and, for `file://`, enabling file URL access.

## Where to start for common changes

- Provider endpoint/auth/body/model behavior: `lib/providers.js` and provider adapter tests.
- Provider key save/switch/test, model loading, or status that hangs: `background.js`, then `popup.js` and `tests/popup.test.mjs`.
- Answer schema or unsupported question handling: `lib/validate.js`, `background.js`, validation/integration tests.
- Wrong or missing multiple-choice highlight: `content.js`, `lib/answerUtils.js`, `lib/match.js`, `content.css`, and answer/highlight tests. Follow the capture ID end-to-end.
- Wrong/extra copied text: `lib/answerUtils.js` and copy UI tests.
- Floating button or popup action: `content.js` or `popup.js`, plus their CSS/HTML and UI tests.

## Known limits

- AI answers can be wrong. Highlight validation confirms the chosen option maps to the captured page, not that the model's reasoning is factually correct.
- A webpage may hide, virtualize, or render options in a way the DOM extractor cannot group. In that case, the safe behavior is to show the answer without highlighting and explain the reason.
- Free access, available models, model IDs, and quotas change. Refresh live model lists where possible and verify official provider docs before updating the maintained NVIDIA catalog or defaults.
- Automated mocks do not replace a live Chrome check, a real provider API call, or manual review on representative quiz pages.
