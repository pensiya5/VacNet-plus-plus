# Working on VacNet++

This directory is the only source checkout for VacNet++ 5.1 (targeting publication to `pensiya5/VacNet-plus-plus`).
Start by reading `git status` and `README.md`.

## Repository & Build Layout

- Keep code organized: `src/` (source), `entrypoints/` (extension entrypoints), `public/` (icons and `_locales/`), `tests/` (Vitest unit tests and Playwright local fixtures), `scripts/` (build and fixture helpers), `docs/` (plugins, testing, redesign notes). Do not create nested repositories or temporary source copies.
- Unpacked extensions live in `.output/chrome-mv3/` and `.output/firefox-mv3/`; release archives belong in `.output/releases/`; local reports and screenshots belong in ignored `artifacts/`. Do not create duplicate `install/` copies or commit `.output/` or `artifacts/`.
- `npm ci` runs `scripts/patch-wxt-paths.mjs` to apply a guarded literal-path fix for WXT `0.21.4` so builds succeed inside paths containing `++` (such as `Vacnet++5.0`). Do not relocate the repository to avoid `++`; review `scripts/patch-wxt-paths.mjs` whenever upgrading WXT.

## Product & Architecture Boundaries (5.0)

- **Live-only scope:** target `https://www.counter-strike.net/vacnet/clips` (review overlay) plus `https://www.counter-strike.net/vacnet` and `https://www.counter-strike.net/vacnet/createinvite` (Welcome/Invite theme styling). The standalone demo entrypoint and demo build mode were removed; do not restore them unless explicitly requested.
- **Stack & styles:** WXT `0.21.4`, Preact 11 + `@preact/signals`, Video.js `10.10.0` over the native `<video>`, CSS Modules, and Shadow DOM (`createShadowRootUi`). Content-script CSS is injected via `?inline`, and `wxt.config.ts` intentionally deletes `content-scripts/live-review.css` and `content-scripts/portal-pages.css`—preserve this behavior.
- **Cross-browser MV3:** Chrome MV3 includes `plugin-sandbox.html` (`web_accessible_resources` and `entrypoints/plugin-sandbox.sandbox/`, excluding `licenses/quickjs.txt` and `browser_specific_settings`); Firefox MV3 excludes the sandbox (`manifest.exclude: ['firefox']`, `!import.meta.env.FIREFOX` guards), runs JS plugins in isolated per-plugin QuickJS WASM runtimes (`script-src 'self' 'wasm-unsafe-eval'; object-src 'self'`, shipping `licenses/quickjs.txt`), and requires `browser_specific_settings.gecko.strict_min_version: '142.0'` and `data_collection_permissions: { required: ['none'] }`. Keep both targets building cleanly.
- **Localization & encoding:** keep all files strictly UTF-8 (watch for Cyrillic/non-ASCII corruption). Update user-facing strings across all 6 locales (`en`, `ru`, `es`, `de`, `pt-BR`, `zh-CN`) in `src/i18n/` (and `public/_locales/` when manifest metadata changes).
- **Privacy & security:** keep minimal permissions (`storage` and `host_permissions: ['https://replay-video.valve.net/*']` for WebM clip metadata probing; do not add broader host permissions unless explicitly approved). Never store or expose auth/token query parameters in history, metrics, `mediaIdentity`, or plugin `clip.sourceWebmUrl`. Keep plugin `net.fetch` loopback-only, sanitize injected plugin CSS, and never relax native portal confirmation or access checks.

## Scope Discipline

- Implement from public documentation and existing code conventions—never invent endpoints or live submission contracts. Never consult archived legacy source.
- Do not restore archived legacy source, merge legacy Git history, modify user browser profiles, or overwrite published releases without explicit owner approval.
- Do not mix unrelated feature changes into structural refactoring.

## Verification

- Run checks relevant to each change before claiming success: `npm run typecheck`, `npm test -- --run`, `npm run test:browser`, `npm run build`, and `npm run build:firefox`.
- Browser tests run against local fixtures in Chromium only and must never contact the live portal or submit real verdicts. Never claim live-portal or Firefox runtime verification when only local Chromium fixture tests ran.
