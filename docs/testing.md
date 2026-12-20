# 5.1.0 release candidate

2026-12-20 · Windows · Node.js 26.13.1

TypeScript, 125 Vitest tests in 24 files and 71 Chromium fixture tests passed. Earlier runs had intermittent timeouts, including two light-mode checks. The final Chromium run passed all 71 without retries. A separate Chromium run installed the eight review tools from the loopback server on port 47815. The Chrome and Firefox MV3 builds passed manifest verification. Both ZIPs contain version 5.1.0 and match the generated SHA-256 checksums.

The plugin checks cover nickname-only Streamer Mode, magnifier edges, configurable mouse actions, background previews, playback speed changes and loops, audio effects and analytics. A simulated session included 1,100 decisions and a correction. With a synthetic audio track in Chromium, the measured amplitude roughly doubled at 200% gain and returned to baseline when disabled. This check did not use Valve recordings.

The new tests cover mismatched scripts claiming a bundled release, malformed catalog digests, four-part plugin versions and disabling Auto Slow-Mo during an event. Temporary slow motion leaves the saved speed intact.

Firefox passed the installation and reload checks below with both the built-in catalog and a compatible server on port 47816. The older server running on port 47815 returned HTTP 403 for Firefox extension origins. Only local fixtures were used.

## Firefox plugin support

The Firefox 157 check used a temporary extension install in a fresh Playwright profile. The review page and WebM came from local fixtures. All 13 plugins started from the built-in catalog and from a loopback catalog. After reload, all 13 and an additional locally written plugin started again. The saved daily goal, Shift playback speed and restoration, magnifier canvas, statistics timer and custom statistics card were checked.

The Vitest suite exercises the embedded engine, isolation, timers, event delivery and runaway script interruption. The regular Playwright suite runs in Chromium. The Firefox check did not use an authenticated portal, access real replay media or send verdicts.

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
