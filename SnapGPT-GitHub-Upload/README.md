# SnapGPT

For an AI/developer handoff guide covering the architecture, providers, answer and highlight safety, key storage, and test workflow, see [`docs/AI_HANDOFF.md`](docs/AI_HANDOFF.md).

Chrome extension (Manifest V3) that captures a question region, solves it with an AI provider, and highlights reliable multiple-choice matches on the original page.

## Install

The same SnapGPT extension package works on macOS and Windows. You need Google Chrome on either system.

1. Download `SnapGPT-Universal.zip` from the GitHub release and extract it.
2. In Chrome, open `chrome://extensions` and turn on **Developer mode**.
3. Select **Load unpacked** and choose the extracted SnapGPT folder—the folder that contains `manifest.json`. Do not select the ZIP itself.
4. Pin SnapGPT from Chrome’s Extensions menu if you want quick access.

These steps are the same on macOS and Windows. Chrome’s extension page and the unpacked extension format are the same on both systems. Keep the extracted folder in a stable location; Chrome loads the extension from that folder.

## Choose an AI provider

Open **Settings → AI Hosting / AI Settings**. Groq is selected by default. Choose Groq, OpenRouter, Mistral AI, Cloudflare Workers AI, Cohere, or NVIDIA NIM. Each provider has its own model selection and API key. For Groq, OpenRouter, Mistral, Cloudflare, and Cohere, **Refresh models** loads the current account-visible chat models from that provider. NVIDIA NIM currently uses the maintained catalog in `lib/providers.js`, since its hosted API documentation does not provide a model-list endpoint.

Default models are:

- Groq: `qwen/qwen3.8-27b`
- OpenRouter: `openrouter/free` (the free-model router; the model list only includes models marked `:free`)
- Mistral AI: `mistral-small-2603`
- Cloudflare Workers AI: `@cf/meta/llama-3.2-11b-vision-instruct`
- Cohere: `command-a-vision-07-2025`
- NVIDIA NIM: `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`

Cloudflare also needs your Cloudflare Account ID. Paste each key in the password-style API key field and click **Save API Key**. The field clears when saved; SnapGPT never shows saved key values. To remove a key, switch to that provider and use **Remove this provider key**. **Test Connection** checks the selected provider and model.

Keys are stored separately under provider-specific entries in Chrome extension `storage.local`. Saving verifies the value by reading that provider's entry back, and the field clears after the save. They are not written into source files or logs. Chrome's local extension storage is not encrypted by SnapGPT; anyone with access to your browser profile or a sufficiently privileged extension may be able to access it. Protect your browser profile and use revocable API keys.

SnapGPT never configures provider billing, switches providers on failure, or selects OpenRouter models that are not marked free. Free access depends on the provider key, plan, model availability, and account quota. Groq, OpenRouter free models, Mistral evaluation access, Cohere trial keys, Cloudflare Workers AI's daily free allocation, and NVIDIA's developer hosted access all have limits and can change. SnapGPT displays rate-limit and quota errors rather than retrying with another provider. Cloudflare, Cohere, and other accounts may have paid plans or overage rules outside SnapGPT's control, so check the account's own billing settings before using its key; the extension cannot guarantee that a provider account will never bill.

## Use

1. Open a page with a question.
2. Click **Snap it** and drag around the question and options.
3. SnapGPT sends the capture and available page text to the selected provider, then shows the answer.
4. For multiple choice, a matching option is highlighted only when the match is reliable.
5. For written and fill-in-the-blank answers, the response includes separate copy actions for answer text; fill-in answers are not highlighted.
6. **Solve page** runs text and DOM analysis without a screenshot.
7. Use AI Chat for follow-up questions.

## Tests

In the source repository, run `npm test` from the project folder. Provider adapter and request-flow tests use mocked HTTP responses; they do not make live calls to provider services. Live API tests require your provider keys and are not part of the automated suite. The release ZIP contains only the extension files needed to install and run SnapGPT; it does not include the development test suite.

## Supported question types

- Multiple choice, including multiple correct options
- Written and fill-in-the-blank answers, math, science, and calculations
- Many ordinary web pages through screenshot and DOM-text context

## Limitations

- Matching questions are detected but not automated.
- Highlighting requires a reliable text or option match; SnapGPT still shows the answer when it cannot highlight safely.
- `file://` test pages need "Allow access to file URLs" enabled in `chrome://extensions`.
- Nothing is submitted automatically.
