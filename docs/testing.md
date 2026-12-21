# 5.1.0 release candidate

2026-12-21 · Windows · Node.js v26.13.1

`npm run check:all` passed: TypeScript (`wxt prepare && tsc --noEmit`) passed with 0 errors, Vitest passed 133 tests across 24 files, and Playwright passed 73 local Chromium fixture tests with `--workers=1`. All 6 `_locales/*/messages.json` files set `extensionName` to `VacNet++` (no `(Unofficial)` suffix). All 11 built-in plugins ship offline at version `1.0.0` (audio plugins removed). The Store **Catalog URL** field starts empty and accepts only user-entered IPv4 loopback URLs (`http://127.0.0.1:<1024-59999>/catalog.json`).

Both MV3 builds passed `npm run verify:builds` and match `.output/releases/SHA256SUMS.txt`:

- Chrome MV3 (`vacnet-plus-plus-5.1.0-chrome.zip`, 25 files, 385,425 bytes, sha256 `004bbfa66921790f49339a7ebe473f02c1de6baf16bc5aac43a2150dbf3e9367`): excludes `browser_specific_settings` and `licenses/quickjs.txt`; isolates plugins in `plugin-sandbox.html`.
- Firefox MV3 (`vacnet-plus-plus-5.1.0-firefox.zip`, 24 files, 661,384 bytes, sha256 `8e1a48bdd01f15f84475f5d9d171e92d6226802138015c4e34d50a48c8658556`): declares `strict_min_version: "142.0"` and `data_collection_permissions: { required: ["none"] }`, ships `licenses/quickjs.txt` for the bundled QuickJS WASM engine, and excludes `plugin-sandbox.html`.
- `addons-linter` 10.18.0 on `vacnet-plus-plus-5.1.0-firefox.zip` returned 0 errors, 0 notices, and 2 bundler `UNSAFE_VAR_ASSIGNMENT` (`innerHTML`) warnings in `content-scripts/portal-pages.js` and `content-scripts/live-review.js` (Preact `11.0.1` runtime).

The built-in store ships 11 plugins at `v1.0.0`: magnifier, hold-slow-motion, mouse-control, custom-hotkeys, streamer-mode, custom-background, daily-goal, review-timer, video-filters, auto-slow-mo, and session-insights.

Earlier on 2026-12-21, a local Firefox fixture probe (`artifacts/final-ff-probe.log`) installed and started all 11 bundled plugins plus a custom JS plugin, reloaded the fixture, and confirmed persisted goal state, Shift slow-motion speed/restoration, magnifier lens, timer, and custom card. Automated browser tests run against local Chromium fixtures only. Live authenticated VACNet portal operation, verdict delivery, and live Firefox portal behavior remain outside automated checks.

## Earlier 5.1 development checks for API v2 and the expanded store

TypeScript passed. Vitest passed 109 tests across 21 files. Playwright passed 63 local Chromium tests with two workers and `VACNET_STORE_TEST=1` against `node serve.mjs` in the separate plugin catalog checkout (`13` exported `.vacplugin` packages with `sha256` digests in `catalog.json`). Chrome MV3 (25 files) and Firefox MV3 (23 files, plugin sandbox excluded) passed build verification.

Coverage added for: `card.input` focus stability across `card.text` updates, duplicate hotkey rejection with `<select>` rollback, `hold-slow-motion` ignoring `Alt+Shift`, explicit duplicate-ID error message, auto-disable retaining the last error reason, shared storage queue preventing orphan writes after delete/reset, multi-slot asset cleanup, full backup plugin export/import stripping `review.submit` and `media.frame`, `DailyGoal` raising target on the same day, rich markers + `getLoop` + extended `player.getState()`, SHA-256 verification for external pure-JS store packages, and installation of the two new store plugins (`auto-slow-mo` and `session-insights`). Live authenticated portal operation, non-CORS `replay-video.valve.net` audio playback, and Firefox runtime behavior remain outside local Chromium fixture checks.

---

# 5.1.0 Plugins Update

TypeScript passed. Vitest passed 107 tests across 21 files. Playwright passed 61 local Chromium tests with two workers. Chrome MV3 (25 files) and Firefox MV3 (23 files) passed build verification. The Firefox build excludes the JavaScript sandbox.

Plugin coverage includes all eleven store installations, Russian store search and narrow layout, timer display, filter settings, reset, import and export, migration of a 5.0 draft, permission denial, error filtering and automatic disabling. Tests use synthetic portal responses. The daily goal fixture covers installation, settings sync, local retries, completion, notification, reload, disabling and re-enabling. To test URL installation, run `node serve.mjs` in the private plugin checkout and set `VACNET_STORE_TEST=1` for the Chromium test named "installs eight review tools". The default test uses the offline catalog. A separate Russian Chromium fixture loaded Daily goal through the private loopback catalog and displayed 2/10 from two existing local reviews. No authenticated portal or Firefox runtime testing was performed.

---

# Shared views and project cleanup

2026-12-13 · Windows · Local Chromium fixtures

TypeScript, 83 unit tests and 50 Playwright tests passed before and after the cleanup. Both MV3 builds passed `npm run verify:builds`. The browser tests covered shared views, notification toggles, test notifications, theme changes and the planned clip alert card. The authenticated portal and Firefox runtime were outside this check.

Playwright writes its current results to `artifacts/playwright/`. Screenshots captured by the portal tests stay in `artifacts/portal/`.

---

# 5.0.1 verification

2026-12-12 · Windows · Node.js 26.13.1 · npm 11.20.0 · WXT 0.21.4 · Vitest 5.0.5 · Playwright 1.64.1

`npm run check:all` passed using the installed dependencies in the original checkout.

| Check | Result |
| --- | --- |
| TypeScript | Passed |
| Vitest | 75 passed in 16 files |
| Local Chromium with one worker | 45 passed, including both review formats across all themes and widths |
| Chrome MV3 build and verification | Passed, 24 files |
| Firefox MV3 build and verification | Passed, 22 files, no plugin sandbox |

New tests cover restored preset consent, the latest observed answer on retry, signed media identity, offline update preferences, plugin task ID privacy, sandbox CSP enforcement, CSS input handling, release version checks and dependency notices. The full review workflow and both multi-theme geometry scenarios use Playwright's slow-test budget. Their assertions remain in place.

A separate smoke check changed the synthetic task marker 30 times in an isolated Chromium profile. After each switch the fixture had one video and one of each player, toolbar, footer, panel and overlay host. Playback advanced after the last switch. No page errors were observed during the loop.

Tests used synthetic data. Authenticated portal operation, delivery of verdicts, Firefox runtime behavior and long-session memory stability remain unverified.

---

# Alpha 1 testing record

Date: 2026-10-19 (Europe/Moscow). Windows, Node.js 26.8.1, npm 11.19.0, WXT 0.21.4, Vitest 5.0.5, Playwright 1.64.1, Chromium Headless Shell 156.0.8078.4.

| Check | Result |
| --- | --- |
| `npm run typecheck` | Passed |
| `npm test -- --run` | 6 files, 10 tests passed |
| `npm run build` | Chrome Manifest V3 passed |
| `npm run build:firefox` | Firefox Manifest V3 passed |
| `npx playwright test --workers=1 --timeout=15000 --global-timeout=40000` | 1 Chromium browser smoke test passed |
| UTF-8 regression | Restored original Russian UI expectations; they failed against the corrupted GitHub component and passed after restoring the original UTF-8 text |
| Manifest inspection | Only `storage` permission, no content scripts or host permissions |

The browser fixture mocks media play/pause and supplies synthetic duration metadata. It checks the Video.js play/pause controls, custom speed/volume/seek controls, frame stepping, and native-controls error fallback. It does not verify real media decoding, actual VACNet tasks, installed-extension operation, Firefox browser operation, or performance.

The original Playwright readiness check targeted `/`, which returns HTTP 404. The corrected check targets `/tests/fixtures/player.html`, which returns HTTP 200. Install the matching headless browser with `npx playwright install chromium --only-shell` before running the test.

No tests contact the live portal or submit real verdicts. The installed popup currently displays only the original review shell. Other feature work remains incomplete as documented in the release notes.

## Follow-up and repository consolidation

Later on 2026-10-19, real local WebM playback and an installed Chrome extension were checked separately through Playwright. Two player bugs were reproduced: initial volume mismatch and a Playing label while the video is paused. The earlier mocked smoke test does not cover them.

After consolidation to the single workspace root, a fresh `npm ci` applied the guarded WXT 0.21.4 path fix. Type checking, all 10 unit tests, the existing Chromium smoke test, and Chrome/Firefox MV3 builds passed from a path containing `++`. The path previously caused an invalid-regular-expression build failure. The patch was also rerun successfully to check idempotence.

Playwright then loaded `.output/chrome-mv3` from this root into an isolated Chrome 155 profile and verified its service worker, Russian UI, actual extension-storage round trip, 320/420-width layouts, and absence of page exceptions/HTTP requests during opening. The report is local at `artifacts/cleanup/installed-extension-report.json`. This is still a shell check, not live-portal verification. Original alpha release archive checksums are preserved.
