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
