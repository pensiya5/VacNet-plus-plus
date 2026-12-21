# VacNet++ 5.1 Plugin API & Developer Guide

VacNet++ runs local JavaScript plugins inside isolated Chromium MV3 sandboxed extension pages (`plugin-sandbox.html`). Each enabled plugin runs in its own iframe with a dedicated `MessageChannel` port and zero direct access to the `counter-strike.net` DOM or `chrome.*` APIs.

> **Firefox MV3** runs the same plugin API in a separate QuickJS runtime per plugin (unmodified built-in `tool.*` wrappers activate directly in the host without spinning up a VM or iframe). The WebAssembly engine ships with the extension (`licenses/quickjs.txt` is Firefox-only). The guest provides JavaScript, the VacNet++ API, timers, `console`, `performance.now`, `queueMicrotask`, `atob`/`btoa`, `TextEncoder`/`TextDecoder`, `URL`, `URLSearchParams`, `structuredClone`, `Intl.NumberFormat`, and `Intl.DateTimeFormat`. Browser globals such as `document`, `fetch`, `localStorage`, and `browser` are unavailable. Each runtime has a 24 MiB heap limit, up to 64 timers, and a 150 ms execution budget per event. Due to a QuickJS FFI limitation (`v0.32`), detached unhandled promise rejections (fire-and-forget async calls without `.catch`) are not reported automatically. Use a catalog server that accepts Firefox extension origins.

---

## 1. Quickstart

### Writing a plugin in the editor
1. Open **Plugins → Installed → New plugin** in Chromium or Firefox.
2. Fill **Identifier** (`^[a-z0-9]+(?:-[a-z0-9]+)*$`, max 36 chars), **Name**, **Version**, **API version** (`API 2` recommended), and grant only the **Permissions** your plugin needs.
3. Paste your JavaScript body (executed in `'use strict'` inside an `async` factory receiving `vacnet`). You can use top-level `await` and return an optional cleanup function `() => void | Promise<void>`. On disable, edit, or restart, the host grants a 500 ms grace window for `cleanup()` to flush `vacnet.storage` / `vacnet.session`, clear timers, and log messages (UI cards, buttons, loops, and CSS are auto-cleared by the host).
4. Click **Save and apply**. Errors and `vacnet.log(...)` messages appear under **Plugins → Logs** (last 100 entries for the current review, with text search and **Errors only** filter).

### Sharing via `.vacplugin` packages
Use **Manage → Export** to download `<id>.vacplugin` (UTF-8 JSON, optional settings included, runtime data/assets/consent excluded). Importing a `.vacplugin` opens a permission and source inspection screen before installing.

Minimal `.vacplugin` package:

```json
{
  "id": "playback-clock",
  "name": "Playback clock",
  "author": "Example",
  "description": "Show the current playback time and jump markers.",
  "version": "1.0.0",
  "apiVersion": 2,
  "permissions": ["player.read", "ui.cards"],
  "source": "vacnet.on('player-time-changed', s => vacnet.ui.setCard({ slot: 'review', text: s.currentTime.toFixed(2) }));"
}
```

### Publishing to a public or local Store catalog
Open **Plugins → Store → Catalog URL → Load from link** to load the default public catalog (`https://raw.githubusercontent.com/pensiya5/VacNet-plus-plus-plugins/main/catalog.json`) from the [public plugin repository](https://github.com/pensiya5/VacNet-plus-plus-plugins). For local testing, run `node serve.mjs` in its checkout and use `http://127.0.0.1:47815/catalog.json`.

`catalog.json` schema (`version: 1`):

```json
{
  "version": 1,
  "packages": [
    {
      "id": "my-plugin",
      "name": "My Plugin",
      "version": "1.0.0",
      "author": "Author",
      "description": "Short description.",
      "category": "player",
      "icon": "🧩",
      "sha256": "<64 lowercase hex characters of the .vacplugin file>"
    }
  ]
}
```

- **Pure-JS packages** can be added or updated from a connected catalog when the package matches the 64-hex `sha256` digest in `catalog.json`. Install from a catalog you trust. A digest checks that the package matches the catalog. It does not authenticate the publisher.
- The extension checks installed plugins on review page startup and hourly while the page is open. Bundled installs use the extension's catalog. Linked installs use the original catalog URL and also check when you reload that catalog. Only a higher version with the same author, API version and no additional or sensitive permissions can install automatically. Other updates require manual review.
- Changing a plugin's source or metadata detaches it from automatic updates. Updates preserve settings, files, plugin data and enabled state. The catalog URL is local to the installation and excluded from exports.
- A catalog entry matching a bundled ID and version must contain the original package. A declared digest must be valid even for bundled releases. Publish script changes under a new version. Packages with `tool.*` permissions must match a bundled release or its recognized migration copy.
- If Firefox cannot load a catalog that works in Chromium, check whether the server allows `moz-extension://` origins. Restart the server after updating it. If you run it on a different port, enter the matching URL in the Store. The bundled catalog works without a server.
- Allowed catalog URLs: IPv4 loopback (`http://127.0.0.1:<1024-59999>/catalog.json`) and the fixed official raw GitHub catalog URL. Requests send no credentials, reject redirects, and cap responses at 512 KiB.
- Regenerate the 11 built-in packages and `catalog.json` with `node scripts/export-plugin-store.mjs ../VacNet-plus-plus-plugins` (Node.js 24+ with `registerHooks` and TypeScript stripping).

---

## 2. Built-in Store (11 packages)

| ID | Category | Type | Summary |
| :--- | :--- | :--- | :--- |
| `magnifier` | `player` | `tool` | Right-click hold lens (2×–8×, wheel adjusts zoom). |
| `hold-slow-motion` | `player` | `tool` | Hold standalone `Shift` to slow down (ignores `Alt+Shift`, `Ctrl+Shift`, `Meta+Shift`, and chord presses). |
| `mouse-control` | `player` | `tool` | Assign seek, speed or frame steps to the wheel and Shift + wheel. Invert scrolling or use middle click for zoom, play/pause or jumping to the event. |
| `custom-hotkeys` | `player` | `tool` | Rebind player keys using `hotkey` capture controls with conflict warnings and duplicate rejection. |
| `auto-slow-mo` | `player` | JS (API 2) | Temporarily slows playback around `clip.eventTime` without changing the saved speed. Adds an amber marker and `Slow-Mo` / `Loop ±` buttons. |
| `review-timer` | `stats` | JS (API 2) | Statistics shows active viewing time for the current clip and distinct tasks reviewed in the last 60 minutes while the plugin was enabled. Retries count once. Bad clip reports are excluded. |
| `custom-background` | `look` | `tool` | Preview a local PNG, JPEG or WebP up to 2 MiB. Adjust fit, vertical position and darkening. |
| `streamer-mode` | `look` | `tool` | Replaces the nickname with the localized reviewer label. All panels and clip details remain visible. |
| `video-filters` | `look` | JS (API 2) | Brightness, contrast, and saturation range sliders (`0–200%`). |
| `daily-goal` | `stats` | `tool` | Set a daily target (1–500) in Plugins. Progress and the streak appear below the verdict panel by default. Disable `below-verdict` to move them to Statistics. Notifications mark halfway and completion. |
| `session-insights` | `stats` | JS (API 2) | Show time, pace, verdicts and break reminders in Metrics, Statistics or below the verdict. Retries replace the previous answer for up to 1,000 recent IDs within the 64 KiB session limit. A four-category answer is positive if any category is positive, clean if all are negative, and unclear otherwise. |

---

## 3. Permissions & Consent

| Permission | Granted Access |
| :--- | :--- |
| `clip.read` | Clip metadata and `clip-loaded` event. `deduplication` is `null` without `history.stats`. |
| `player.read` | `vacnet.player.getState()`, `getLoop()`, and `player-*` events. |
| `player.control` | `seek()`, `setSpeed()`, `setTemporarySpeed()`, `setLoop()`, `clearLoop()`, and `emitPlayerCommand()`. |
| `history.stats` | `history-changed`, `deduplication` on `clip-loaded`, and `vacnet.history.getSummary()`. |
| `history.read` | `vacnet.history.getSummary()` and sanitized `vacnet.history.query()` (never exposes `matchUrl` or signed tokens). |
| `preferences.read` | `preferences-changed` event. |
| `ui.cards` | `setCard()`, `clearCard()`, `setButtons()`, `setMarkers()`, `notify()`, `copy()`, `card-action`, and `player-action`. |
| `ui.styles` | Sanitized CSS via `vacnet.dom.addCss()`. |
| `review.read` | `snapshot-changed`, `verdict-changed`, and `verdict-submitted` (omits `clip` without `clip.read`). |
| `review.write` | `emitReviewCommand({ type: 'set-verdicts', verdicts })`. |
| `review.submit` | **Sensitive (explicit consent checkbox required):** `confirm-verdict` and `submit` (also requires `review.write` unless `badClip: true`). |
| `media.frame` | **Sensitive (explicit consent checkbox required):** `vacnet.player.captureFrame()`. |
| `net.loopback` | `vacnet.net.fetch()` restricted strictly to loopback addresses. |
| `tool.<id>` | Internal built-in tool activation (`vacnet.tools.activate(id)`), allowed only when matching the package ID. |

Every plugin can use its own `storage`, `session`, `settings`, `log`, and receive `settings-changed` and `panel-changed` without extra permissions.

API version `1` keeps legacy `storage`, `settings`, `ui.setCard`, `ui.clearCard`, `dom.addCss`, `net.fetch`, `emitPlayerCommand`, and `emitReviewCommand`. All newer API v2 calls require `apiVersion: 2` (selectable in the editor).

### Backups & Migration
- **Full backup (`Download backup`)** includes plugin drafts and settings (excluding binary assets and private runtime `plugin-data`). Restoring a backup strips `review.submit` and `media.frame`, flags affected plugins for permission re-review (`Review permissions to run`), and keeps them disabled until you re-review and save.
- **5.0 scripts** stay disabled until you review permissions and save.
- **Repeated failures:** 3 consecutive failures on the same revision (tracked in tab `sessionStorage`) auto-disable the plugin and keep the last error visible until the draft is edited or re-enabled. A successful start (`running`) resets the failure counter.

---

## 4. Limits & Security Boundaries

| Resource | Limit / Policy |
| :--- | :--- |
| Plugin count & ID | No fixed plugin count limit (bounded by browser `storage.local` quota); ID `^[a-z0-9]+(?:-[a-z0-9]+)*$`, max 36 chars |
| Plugin script size | `256 KiB` UTF-8 JS (`strict` mode async factory receiving `vacnet`) |
| `vacnet.storage` | Up to `100` keys (`^[\w.:-]{1,80}$`), `64 KiB` JSON per key; serialized with draft delete/reset |
| `vacnet.session` | `64 KiB` JSON per plugin revision; survives task switches in the same tab, cleared on reload |
| `vacnet.settings` | Up to `12` fields (`^[a-z0-9][a-z0-9._-]{0,47}$`), `16 KiB` total serialized values |
| `vacnet.dom.addCss` | `64 KiB`. Strips `@import` and `url(...)`; rejects escapes, resource functions, unsupported at-rules, and selectors targeting `vacnet-live-*` hosts or native verdict controls (`#submitverdictform`, `#submitVerdictButton`, `#backbutton`, `ReportBadClip`) |
| `vacnet.net.fetch` | Loopback only (`127.0.0.1`, `localhost`, `[::1]`), verified in background against an enabled draft holding `net.loopback`, no credentials, `redirect: 'error'`, `credentials: 'omit'`, `1 MiB` body, `2 MiB` max response (returns `'response-too-large'` instead of truncating), `1–300 s` timeout (default `120 s`). Without loopback `host_permissions`, the local server must return CORS headers (`Access-Control-Allow-Origin`) and handle `OPTIONS` preflight requests |
| Media URL privacy | `clip.sourceWebmUrl` strips all query parameters (`origin + pathname` only) |
| Uploaded assets | PNG/JPEG/WebP or MP3/WAV/OGG (≤ 10 s), max `2 MiB` each, `4.5 MiB` combined budget across all plugin assets, serialized through background storage queue, excluded from exports and backups |

---

## 5. `vacnet` API Reference (v2)

### Metadata & logging
- `vacnet.plugin` — frozen `{ id, name, version, apiVersion }`.
- `vacnet.log(...args)` — logs up to 12 safe serialized arguments to the page console and **Plugins → Logs** (query strings stripped).

### Events: `vacnet.on(event, handler) => () => void`

| Event | Permission | Payload |
| :--- | :--- | :--- |
| `'clip-loaded'` *(replayed)* | `clip.read` | `{ clip, deduplication }` (`deduplication` is `null` without `history.stats`) |
| `'snapshot-changed'` *(replayed)* | `review.read` | `{ snapshot: { format, selectedAnswers, decisionSeconds, submissionTick, confirmAvailable } }` |
| `'verdict-changed'` | `review.read` | `{ format, selectedAnswers, confirmAvailable }` (emits only when verdict state changes, not every second) |
| `'verdict-submitted'` | `review.read` | `{ clip?, verdicts, badClip }` (observed local attempt; `clip` omitted without `clip.read`) |
| `'history-changed'` *(replayed)* | `history.stats` | `{ entryCount, repeats }` |
| `'preferences-changed'` *(replayed)* | `preferences.read` | `{ preferences }` |
| `'panel-changed'` *(replayed)* | none | `{ panel: 'history' \| 'statistics' \| 'metrics' \| 'plugins' \| 'themes' \| null }` |
| `'settings-changed'` | none | `{ pluginId, values }` |
| `'player-time-changed'` | `player.read` | `PlayerState` |
| `'player-speed-changed'` | `player.read` | `PlayerState` |
| `'player-playing'` | `player.read` | `PlayerState` |
| `'player-paused'` | `player.read` | `PlayerState` |
| `'player-ended'` | `player.read` | `PlayerState` |
| `'player-action'` | `ui.cards` | `{ pluginId, key }` |
| `'card-action'` | `ui.cards` | `{ pluginId, key, input? }` |

`clip` fields: `taskId?`, `publishedTaskId?`, `sourceWebmUrl?` (query-stripped), `videoId?`, `matchId?`, `matchTimestamp?`, `range?`, `eventTime?`, `reviewType?`, `clipCount?`, `clipDate?`, `app?`, `webmDuration?`.

### Persistent storage: `vacnet.storage`
- `get(): Promise<Record<string, unknown>>`
- `set(key: string, value: unknown): Promise<void>`
- `remove(key: string): Promise<void>`
- `keys(): Promise<string[]>` *(API 2)*
- `clear(): Promise<void>` *(API 2)*

### Tab session storage: `vacnet.session` *(API 2)*
- `get(): Promise<unknown>`
- `set(value: unknown): Promise<void>`
- `clear(): Promise<void>`

### Auto-rendered settings UI: `vacnet.settings`
- `define(schema): Promise<void>` — up to 12 fields:
  - `{ key, type: 'toggle', label, default }`
  - `{ key, type: 'choice', label, options, default }`
  - `{ key, type: 'number', label, default, min?, max? }`
  - `{ key, type: 'range', label, default, min, max, step?, unit? }`
  - `{ key, type: 'hotkey', label, default }` (`'A'..'Z'`, key capture button + conflict warning + duplicate rejection)
  - `{ key, type: 'text', label, default, maxLength? }` (commits on blur or `Enter`)
  - `{ key, type: 'textarea', label, default, maxLength? }` (commits on blur)
  - `{ key, type: 'asset', label, accept: 'image' | 'audio' }` (stored locally, never included in settings JSON or exports)
- `get(): Promise<Record<string, boolean | number | string>>`

### Player: `vacnet.player` *(API 2)*
`PlayerState`: `{ currentTime, duration, paused, ended, playbackRate, preferredRate, volume, muted, zoom, fullscreen, loop, watchSeconds, sessionSeconds }` (`loop` is `{ start, end } | null`).

- `getState(): Promise<PlayerState>` (`player.read`)
- `getLoop(): Promise<{ start: number; end: number } | null>` (`player.read`)
- `seek(seconds: number): Promise<boolean>` (`player.control`)
- `setTemporarySpeed(rate: 0.1 | 0.5 | null): Promise<boolean>` (`player.control`, API 2). The lowest active speed wins. Pass `null` to release your override. The host also releases it on shutdown. A manual speed change takes precedence.
- `setSpeed(rate: 0.1 | 0.5 | 1 | 2 | 4): Promise<boolean>` (`player.control`)
- `setLoop(start: number, end: number): Promise<boolean>` (`player.control`, min 0.1 s, one owner at a time, rendered on timeline)
- `clearLoop(): Promise<boolean>` (`player.control`)
- `captureFrame(options?: { width?: number; quality?: number }): Promise<{ dataUrl: string; width: number; height: number; currentTime: number }>` (`media.frame`, `width` 64–1280 default 640, `quality` 0.3–0.92 default 0.8; rejects on tainted cross-origin media)

### History: `vacnet.history` *(API 2)*
- `getSummary(): Promise<{ total: number; repeats: number; todayCount: number; todayVerdicts: Record<string, number> }>` (`history.stats` or `history.read`)
- `query(filter?: { matchId?: string; videoId?: string; taskId?: string; verdict?: string; since?: string; limit?: number }): Promise<Array<SanitizedHistoryEntry>>` (`history.read`, `limit` 1–100 default 50, newest first, excludes `matchUrl` and auth tokens)

### UI & styles: `vacnet.ui` / `vacnet.dom`
- `vacnet.ui.setCard(card)` (`ui.cards`; skips redundant re-renders when payload is unchanged):
  - `slot: 'metrics' | 'review' | 'statistics'`
  - `tone?: 'info' | 'warn' | 'danger' | 'success'`
  - `title?: string` (max 120), `text?: string` (max 2000)
  - `rows?: [{ label, value }]` (max 12)
  - `progress?: { value: 0..1, label? }`
  - `bars?: [{ label, value: 0..1 }]` (max 8)
  - `input?: { id?, label, value, placeholder?, maxLength?, multiline? }` (stable focus across `card.text` updates!)
  - `actions?: [{ key, label, active?, title? }]` (max 3; `card-action` includes `input` value)
- `vacnet.ui.clearCard(slot = 'metrics')`
- `vacnet.ui.setButtons([{ key, label, active?, title? }])` *(API 2, `ui.cards`, max 3 per plugin, `active` sets `aria-pressed`)*
- `vacnet.ui.setMarkers(Array<number | { time: number; label?: string; color?: 'accent' | 'red' | 'amber' | 'green' | 'blue' | 'purple' }>)` *(API 2, `ui.cards`, max 32; clickable, tooltip label, cycled via `E`)*
- `vacnet.ui.notify(text)` *(API 2, `ui.cards`, respects notification setting)*
- `vacnet.ui.copy(text): Promise<boolean>` *(API 2, `ui.cards`, max 16 KiB, requires document focus)*
- `vacnet.dom.addCss(css | null)` (`ui.styles`)

### Commands & network
- `vacnet.emitPlayerCommand(command): Promise<boolean>` (`player.control`)
  - `{ type: 'toggle-playback' | 'restart' | 'toggle-zoom' | 'jump-to-event' }`
  - `{ type: 'change-speed' | 'step', direction: -1 | 1 }`
  - `{ type: 'seek', seconds: number }`, `{ type: 'set-speed', rate: number }`
- `vacnet.emitReviewCommand(command): Promise<boolean>`
  - `{ type: 'confirm-verdict' }` (`review.submit`)
  - `{ type: 'set-verdicts', verdicts }` (`review.write`)
  - `{ type: 'submit', verdicts }` (`review.write` + `review.submit`)
  - `{ type: 'submit', badClip: true }` (`review.submit`)
- `vacnet.net.fetch(url, { method?, headers?, body?, timeoutMs? })` (`net.loopback`) → `{ status, ok, text }`

---

## 6. Examples

### 1. Clip Notes with stable input, markers & copy (`clip.read`, `player.read`, `ui.cards`)

```js
let key = null;
let notes = {};

async function load() {
  notes = await vacnet.storage.get();
}

function render(status = '') {
  const note = (key && notes[key]?.text) || '';
  vacnet.ui.setCard({
    slot: 'review',
    tone: note ? 'info' : undefined,
    title: 'Clip notes',
    text: status,
    input: { id: 'note', label: 'Note', value: note, placeholder: 'Add timing or remark…', multiline: true },
    actions: [
      { key: 'save', label: 'Save' },
      { key: 'mark', label: 'Mark time' },
      { key: 'copy', label: 'Copy' },
    ],
  });
}

await load();
vacnet.on('clip-loaded', async ({ clip }) => {
  key = clip.videoId || clip.taskId || null;
  await vacnet.ui.setMarkers(key && notes[key]?.markers ? notes[key].markers : []);
  render();
});

vacnet.on('card-action', async ({ key: action, input }) => {
  if (!key) return;
  const entry = notes[key] ?? { text: '', markers: [] };
  if (action === 'save') {
    entry.text = String(input ?? '');
    notes[key] = entry;
    await vacnet.storage.set(key, entry);
    render('Saved');
  } else if (action === 'mark') {
    const state = await vacnet.player.getState();
    entry.markers = [...entry.markers.slice(-31), { time: state.currentTime, label: 'Note', color: 'blue' }];
    notes[key] = entry;
    await vacnet.storage.set(key, entry);
    await vacnet.ui.setMarkers(entry.markers);
    render(`Marked ${state.currentTime.toFixed(1)} s`);
  } else if (action === 'copy') {
    const ok = await vacnet.ui.copy(String(input ?? entry.text));
    render(ok ? 'Copied' : 'Copy failed');
  }
});

render();
```

### 2. A–B Loop Bar (`player.read`, `player.control`, `ui.cards`)

```js
let pointA = null;
let pointB = null;

async function sync() {
  const loop = await vacnet.player.getLoop();
  await vacnet.ui.setButtons([
    { key: 'a', label: pointA != null ? `A:${pointA.toFixed(1)}` : 'A', active: pointA != null },
    { key: 'b', label: pointB != null ? `B:${pointB.toFixed(1)}` : 'B', active: Boolean(loop) },
    { key: 'clear', label: '×', title: 'Clear A-B loop' },
  ]);
}

vacnet.on('player-action', async ({ key }) => {
  const state = await vacnet.player.getState();
  if (key === 'a') {
    pointA = state.currentTime;
  } else if (key === 'b' && pointA != null) {
    pointB = state.currentTime;
    const [start, end] = pointA < pointB ? [pointA, pointB] : [pointB, pointA];
    await vacnet.player.setLoop(start, end);
  } else if (key === 'clear') {
    pointA = null;
    pointB = null;
    await vacnet.player.clearLoop();
  }
  await sync();
});

await sync();
// Host automatically clears loops and player buttons on unmount.
// During edit/disable/restart, cleanup() gets a 500 ms grace window for storage/session/log calls.
return async () => {
  vacnet.log('A-B loop plugin stopped');
};
```

### 3. Local AI Analyzer with Frame Capture (`clip.read`, `history.stats`, `media.frame`, `net.loopback`, `ui.cards`)

> Note: `captureFrame()` rejects on tainted cross-origin media lacking CORS headers. Local analyzers reached via `vacnet.net.fetch()` must answer `OPTIONS` preflight requests with `Access-Control-Allow-Origin` and `Access-Control-Allow-Headers: Content-Type`.

```js
await vacnet.settings.define([
  { key: 'endpoint', type: 'text', label: 'Local analyzer URL', default: 'http://127.0.0.1:8770/analyze' },
  { key: 'sendFrame', type: 'toggle', label: 'Include current video frame', default: true },
]);

let lastPayload = null;

async function analyze() {
  if (!lastPayload?.clip) return;
  const settings = await vacnet.settings.get();
  let frame = null;
  if (settings.sendFrame) {
    try {
      frame = await vacnet.player.captureFrame({ width: 640, quality: 0.75 });
    } catch (error) {
      vacnet.log('Frame skipped:', error instanceof Error ? error.message : String(error));
    }
  }
  vacnet.ui.setCard({
    slot: 'review',
    tone: 'info',
    title: 'Local analyzer',
    progress: { value: 0.3, label: 'Sending to local service…' },
  });
  try {
    const response = await vacnet.net.fetch(String(settings.endpoint), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...lastPayload, frame }),
    });
    const result = JSON.parse(response.text);
    vacnet.ui.setCard({
      slot: 'review',
      tone: result.tone,
      title: 'Local analyzer',
      text: String(result.summary ?? 'Done'),
      bars: Array.isArray(result.bars) ? result.bars : undefined,
      actions: [{ key: 'recheck', label: 'Re-run' }],
    });
  } catch (error) {
    vacnet.ui.setCard({
      slot: 'review',
      tone: 'danger',
      title: 'Local analyzer',
      text: `Error: ${error instanceof Error ? error.message : String(error)}`,
      actions: [{ key: 'recheck', label: 'Retry' }],
    });
  }
}

vacnet.on('clip-loaded', (payload) => { lastPayload = payload; });
vacnet.on('card-action', ({ key }) => { if (key === 'recheck') void analyze(); });
vacnet.ui.setCard({
  slot: 'review',
  title: 'Local analyzer',
  text: 'Ready',
  actions: [{ key: 'recheck', label: 'Analyze' }],
});
```
