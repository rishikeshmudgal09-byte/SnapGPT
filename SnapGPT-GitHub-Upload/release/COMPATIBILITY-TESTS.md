# SnapGPT release compatibility and test report

## Package decision

One universal Chrome extension ZIP is appropriate. The extension uses Chrome Manifest V3 APIs and web technologies, and source inspection found no OS-specific commands, filesystem paths, or platform branches in its runtime code. Chrome’s Load unpacked flow is the same on macOS and Windows.

The folder named `SnapGPT for Windows` is not a Windows-specific build. It is an older Ollama/Beam edition. It lacks the current provider adapters, per-provider key handling, shared answer/copy validation, and the current regression tests. The ZIP therefore uses the newer `AI/SnapGPT` project as the canonical source; the two folders were not merged file-by-file because that would reintroduce older behavior.

## Automated checks

- Current Mac project: `npm test` passed (9 Node test files; 0 failed). Tests include mocked provider requests, key storage/switching, copy success/failure, answer mapping/validation, and highlight-lifecycle regression checks.
- Older Windows-folder project: `npm test` passed (6 Node test files; 0 failed). This was run on macOS and only confirms its automated tests still pass; it does not establish Windows compatibility.
- Current source JavaScript syntax checks: passed.
- Manifest JSON, Manifest V3 service-worker declaration, and referenced runtime-file checks: passed.
- ZIP structure was checked: `manifest.json` is at the archive root, and all required assets are included.
- Runtime npm dependencies: none.

## Platform/API verification limits

- No live Chrome extension installation or quiz-page interaction was performed on macOS. Although Google Chrome is installed on this Mac, `chrome://extensions` was not used for a live-load check.
- No Windows machine or Windows Chrome session was available. Windows behavior is inferred from the absence of platform-specific runtime code and the shared Chrome extension APIs; it was not directly tested.
- Provider/API tests use mocked HTTP responses. No live API keys or provider requests were used.

## ZIP contents

The archive contains only the README, Manifest V3 runtime files, required libraries/icon, and the project handoff guide. It excludes tests, local test pages, package/development files, diagnostic/review dumps, `.claude` settings, and other personal or temporary files. The ZIP has no nested project folder: extract it, then select the extracted folder containing `manifest.json` in Chrome's **Load unpacked** dialog.
