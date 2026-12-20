# VacNet++ 5.1 Plugin API & Developer Guide

VacNet++ runs local JavaScript plugins inside isolated Chromium MV3 sandboxed extension pages (`plugin-sandbox.html`). Each enabled plugin runs in its own iframe with a dedicated `MessageChannel` port and zero direct access to the `counter-strike.net` DOM or `chrome.*` APIs.

> **Firefox MV3:** The plugin sandbox is excluded from Firefox MV3 builds; the **Plugins** panel displays an unsupported notice.

---

## 1. Quickstart

### Writing a plugin in the editor
1. Open **Plugins → Installed → New plugin** on a Chromium browser.
2. Fill **Identifier** (`^[a-z0-9]+(?:-[a-z0-9]+)*$`, max 36 chars), **Name**, **Version**, **API version** (`API 2` recommended), and grant only the **Permissions** your plugin needs.
3. Paste your JavaScript body (executed in `'use strict'` inside an `async` factory receiving `vacnet`). You can use top-level `await` and return an optional cleanup function `() => void | Promise<void>`.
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

### Publishing to a local or compatible Store catalog
Run `node serve.mjs` inside the separate [private plugin repository](https://github.com/pensiya5/VacNet-plus-plus-plugins), then open **Plugins → Store → Catalog URL → Load from link** (`http://127.0.0.1:47815/catalog.json`).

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

- **Pure-JS packages** (no `tool.*` permissions) can be added or updated dynamically from a connected catalog when a matching 64-hex `sha256` digest is present in `catalog.json`. Every install/update still opens the permission and code review screen.
- **Built-in `tool.*` packages** always require an exact match against the shipped extension build.
- Allowed catalog URLs: IPv4 loopback (`http://127.0.0.1:<1024-59999>/catalog.json`) and the fixed official raw GitHub catalog URL. Requests send no credentials, reject redirects, and cap responses at 512 KiB.
- Regenerate the 13 built-in packages and `catalog.json` with `node scripts/export-plugin-store.mjs ../VacNet-plus-plus-plugins` (Node.js 24+ with `registerHooks` and TypeScript stripping).

---

## 2. Built-in Store (13 packages)

| ID | Category | Type | Summary |
| :--- | :--- | :--- | :--- |
| `magnifier` | `player` | `tool` | Right-click hold lens (2×–8×, wheel adjusts zoom). |
| `hold-slow-motion` | `player` | `tool` | Hold standalone `Shift` to slow down (ignores `Alt+Shift`, `Ctrl+Shift`, `Meta+Shift`, and chord presses). |
| `mouse-control` | `player` | `tool` | Wheel seeks, `Shift + wheel` changes speed, middle click toggles zoom. |
| `custom-hotkeys` | `player` | `tool` | Rebind player keys using `hotkey` capture controls with conflict warnings and duplicate rejection. |
| `auto-slow-mo` | `player` | JS (API 2) | Auto-slows around `clip.eventTime`, shows an amber marker, and adds `Slow-Mo` / `Loop ±` player buttons. |
| `review-timer` | `player` | JS (API 2) | Active/elapsed timer, average, fastest, and unique task count; polls only when Metrics is open. |
| `sound-booster` | `audio` | `tool` | Gain (100–250%), bass/treble (±12 dB) via single `MediaElementAudioSourceNode` graph when CORS-readable (unity bypass when stopped); falls back to `captureStream()` on non-CORS cross-origin media. |
| `sound-pack` | `audio` | `tool` | Separate cached audio slots (`play`, `pause`, `submit`) with synth fallback; skips spurious pause chime at clip end. |
| `custom-background` | `look` | `tool` | Local PNG/JPEG/WebP background image (up to 2 MiB) and darkening slider. |
| `streamer-mode` | `look` | `tool` | Masks nickname (syncs toolbar icon), hides clip details, history, and metrics. |
| `video-filters` | `look` | JS (API 2) | Brightness, contrast, and saturation range sliders (`0–200%`). |
| `daily-goal` | `stats` | `tool` | Daily clip goal (1–500), streak, halfway/completion toasts, properly handles raising the target on the same day. |
| `session-insights` | `stats` | JS (API 2) | Session clip count, clips/hour pace, today count, watch time, verdict bars, reset, and break reminders. |

---

## 3. Permissions & Consent

| Permission | Granted Access |
| :--- | :--- |
| `clip.read` | Clip metadata and `clip-loaded` event. `deduplication` is `null` without `history.stats`. |
| `player.read` | `vacnet.player.getState()`, `getLoop()`, and `player-*` events. |
| `player.control` | `seek()`, `setSpeed()`, `setLoop()`, `clearLoop()`, and `emitPlayerCommand()`. |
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
- **Full backup (`Download backup`)** includes plugin drafts and settings (excluding binary assets and private runtime `plugin-data`). Restoring a backup strips `review.submit` and `media.frame` and disables any plugin that requested them until you re-review permissions.
- **5.0 scripts** stay disabled until you review permissions and save.
- **Repeated failures:** 3 consecutive failures on the same revision auto-disable the plugin and keep the last error visible in the row status. A successful start (`running`) resets the failure counter.

---

## 4. Limits & Security Boundaries

| Resource | Limit / Policy |
| :--- | :--- |
| Max plugins | `20` plugins (`^[a-z0-9]+(?:-[a-z0-9]+)*$`, max 36 chars) |
| Plugin script size | `256 KiB` UTF-8 JS (`strict` mode async factory receiving `vacnet`) |
| `vacnet.storage` | Up to `100` keys (`^[\w.:-]{1,80}$`), `64 KiB` JSON per key; serialized with draft delete/reset |
| `vacnet.session` | `64 KiB` JSON per plugin revision; survives task switches in the same tab, cleared on reload |
| `vacnet.settings` | Up to `12` fields (`^[a-z0-9][a-z0-9._-]{0,47}$`), `16 KiB` total serialized values |
| `vacnet.dom.addCss` | `64 KiB`. Strips `@import` and `url(...)`; rejects escapes, resource functions, and unsupported at-rules |
| `vacnet.net.fetch` | Loopback only (`127.0.0.1`, `localhost`, `[::1]`), no credentials, `redirect: 'error'`, `credentials: 'omit'`, `1 MiB` body, `2 MiB` response, `1–300 s` timeout (default `120 s`) |
| Media URL privacy | `clip.sourceWebmUrl` strips all query parameters (`origin + pathname` only) |
| Uploaded assets | PNG/JPEG/WebP or MP3/WAV/OGG (≤ 10 s), max `2 MiB` each, excluded from exports and backups |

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
`PlayerState`: `{ currentTime, duration, paused, ended, playbackRate, volume, muted, zoom, fullscreen, loop, watchSeconds, sessionSeconds }` (`loop` is `{ start, end } | null`).

- `getState(): Promise<PlayerState>` (`player.read`)
- `getLoop(): Promise<{ start: number; end: number } | null>` (`player.read`)
- `seek(seconds: number): Promise<boolean>` (`player.control`)
- `setSpeed(rate: 0.1 | 0.5 | 1 | 2 | 4): Promise<boolean>` (`player.control`)
- `setLoop(start: number, end: number): Promise<boolean>` (`player.control`, min 0.1 s, one owner at a time, rendered on timeline)
- `clearLoop(): Promise<boolean>` (`player.control`)
- `captureFrame(options?: { width?: number; quality?: number }): Promise<{ dataUrl: string; width: number; height: number; currentTime: number }>` (`media.frame`, `width` 64–1280 default 640, `quality` 0.3–0.92 default 0.8; rejects on tainted cross-origin media)

### History: `vacnet.history` *(API 2)*
- `getSummary(): Promise<{ total: number; repeats: number; todayCount: number; todayVerdicts: Record<string, number> }>` (`history.stats` or `history.read`)
- `query(filter?: { matchId?: string; videoId?: string; taskId?: string; verdict?: string; since?: string; limit?: number }): Promise<Array<SanitizedHistoryEntry>>` (`history.read`, `limit` 1–100 default 50, newest first, excludes `matchUrl` and auth tokens)

### UI & styles: `vacnet.ui` / `vacnet.dom`
- `vacnet.ui.setCard(card)` (`ui.cards`; skips redundant re-renders when payload is unchanged):
  - `slot: 'metrics' | 'review'`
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
- `vacnet.ui.copy(text): Promise<boolean>` *(API 2, `ui.cards`, max 16 KiB)*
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
return async () => {
  await vacnet.player.clearLoop();
  await vacnet.ui.setButtons([]);
};
```

### 3. Local AI Analyzer with Frame Capture (`clip.read`, `history.stats`, `media.frame`, `net.loopback`, `ui.cards`)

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
