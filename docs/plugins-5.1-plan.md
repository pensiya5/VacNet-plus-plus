# VacNet++ 5.1 — Plugins Update

1. Define a versioned local package, runtime permissions and explicit migration of 5.0 scripts. Keep minimal browser permissions (`storage` and `https://replay-video.valve.net/*`), with Chromium sandboxed iframes and Firefox QuickJS WASM runtimes.
2. Give each enabled plugin a separate sandbox, port and lifecycle (with a direct host fast-path for unmodified built-in `tool.*` wrappers). Filter events, commands and UI effects by permission. Retain bounded local diagnostics and stop failing instances.
3. Extend the player bridge with state, events, seeking, speed, A–B repeat, markers and buttons. Keep playback and verdict validation in the host.
4. Add a searchable manager, store, permission review, settings, restart, reset, logs and portable packages with optional settings.
5. Ship eleven packages in the built-in catalog and compatible public catalog with verified installation by URL. Offer a configurable daily goal, streak and notifications as an optional plugin. Localize the manager and bundled scripts in all six locales.
6. Verify migration, isolation, permissions, storage, lifecycle and playback on local fixtures. Run typecheck, unit tests, Chromium fixture tests, both builds and manifest checks. Update user and developer documentation.
