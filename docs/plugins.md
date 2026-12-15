# VacNet++ 5.0 Plugin API

VacNet++ supports local JavaScript plugins in Chromium MV3 in a sandboxed extension page (`plugin-sandbox.html`). Plugins never receive direct DOM access to `counter-strike.net` and communicate with the content script only through a structured `MessageChannel` bridge.

Only enable plugins you trust. A plugin receives clip information and can activate enabled review controls. The Chromium sandbox CSP blocks direct network connections and resource loads by default. The supported network bridge is limited to loopback addresses.

> **Firefox MV3:** The plugin sandbox is excluded from Firefox MV3 builds; the **Plugins** panel shows an unsupported notice.

---

## Limits and security boundaries

| Resource | Limit / Policy |
| :--- | :--- |
| Max plugins | `20` plugins (`^[a-z0-9]+(?:-[a-z0-9]+)*$`, max 36 chars) |
| Plugin script size | `256 KiB` UTF-8 JavaScript (`strict` mode factory receiving `vacnet`) |
| Plugin storage | Up to `100` keys per plugin (`^[\w.:-]{1,80}$`), up to `64 KiB` JSON per key |
| Plugin settings | Up to `12` fields (`^[a-z0-9][a-z0-9._-]{0,47}$`), `16 KiB` serialized values |
| Injected CSS | `64 KiB`. Imports and URL references are stripped. Escapes, resource functions and unsupported at-rules are rejected. |
| Network access | `vacnet.net.fetch` allows **loopback only** (`127.0.0.1`, `localhost`, `[::1]`), no credentials, `redirect: 'error'`, `credentials: 'omit'`, max `1 MiB` request body, `2 MiB` response text, `1–300 s` timeout (default `120 s`) |
| Media URL privacy | `clip.sourceWebmUrl` strips all query parameters (`origin + pathname` only) so signed access tokens are never exposed to plugins |

Use top-level `await` to initialize storage or settings. Once initialization completes, the runtime delivers the latest available `clip-loaded`, `snapshot-changed`, `history-changed`, and `preferences-changed` events to your subscriptions. Return an optional cleanup function (`() => void | Promise<void>`) to release timers or resources when the plugin stops or reloads.

---

## `vacnet` API reference

### Metadata & logging
- `vacnet.plugin` — frozen `{ id, name, version }`.
- `vacnet.log(...args)` — forwards safe serialized arguments to the page console as `[vacnet-plugin:<id>]`.

### Lifecycle events: `vacnet.on(event, handler)`
Subscribes to an event and returns an unsubscribe function `() => void`.

1. **`'clip-loaded'`** → `{ clip, deduplication }`
   - `clip`:
     - `taskId?: string` — published Task ID or local SHA-256 fingerprint
     - `publishedTaskId?: string` — published Task ID from page details (if present)
     - `sourceWebmUrl?: string` — sanitized media URL (`origin + pathname`, no query parameters)
     - `videoId?: string` — published Video ID or local SHA-256 fingerprint
     - `matchId?: string` — published Match ID (when valid)
     - `matchTimestamp?: number` — Unix timestamp in seconds extracted from WebM metadata (or parsed from Match Timestamp / Clip Date)
     - `range?: { start: number; end: number }`
     - `eventTime?: number` — event offset in seconds (from portal trigger marker, WebM metadata, or published details)
     - `reviewType?: 'modern' | 'legacy'`
     - `clipCount?: number`
     - `clipDate?: string` — formatted WebM clip date (`DD.MM.YY | HH:mm:ss`, local time) or published Clip Date
     - `app?: string`
     - `webmDuration?: number`
   - `deduplication`: `'new-match' | 'new-clip' | 'exact-duplicate' | null`
2. **`'snapshot-changed'`** → `{ snapshot: { format, selectedAnswers, decisionSeconds, submissionTick, confirmAvailable } }`
3. **`'verdict-submitted'`** → `{ clip, verdicts, badClip }`. Each event represents a locally observed attempt. Server acceptance remains unknown. Retries may emit more than one event per task.
4. **`'history-changed'`** → `{ entryCount, repeats }`
5. **`'preferences-changed'`** → `{ preferences }`
6. **`'settings-changed'`** → `{ pluginId, values }`
7. **`'card-action'`** → `{ pluginId, key }`

### Persistent isolated storage: `vacnet.storage`
- `get(): Promise<Record<string, unknown>>`
- `set(key: string, value: unknown): Promise<void>`
- `remove(key: string): Promise<void>`

### Auto-rendered settings UI: `vacnet.settings`
- `define(schema): Promise<void>` — defines up to `12` fields rendered automatically under the plugin in the **Plugins** panel:
  - `{ key, type: 'toggle', label, default }`
  - `{ key, type: 'choice', label, options, default }`
  - `{ key, type: 'number', label, default, min?, max? }`
  - `{ key, type: 'text', label, default }`
- `get(): Promise<Record<string, boolean | number | string>>`

### UI cards & styles: `vacnet.ui` / `vacnet.dom`
- `vacnet.ui.setCard(card)` — renders a card in either `'metrics'` (Developer metrics panel) or `'review'` (below the verdict card):
  - `{ slot: 'metrics' | 'review', title?, text?, bars?: [{ label, value }], progress?: { value, label? }, actions?: [{ key, label }] }`
  - Max `8` bars (`value` clamped `0..1`), `progress.value` clamped `0..1`, max `3` actions.
- `vacnet.ui.clearCard(slot = 'metrics')`
- `vacnet.dom.addCss(css | null)` — injects sanitized CSS into the page document (pass `null` to clear).

### Player & review commands
- `vacnet.emitPlayerCommand(command): Promise<boolean>`
  - `{ type: 'toggle-playback' | 'restart' | 'toggle-zoom' | 'jump-to-event' }`
  - `{ type: 'change-speed', direction: -1 | 1 }`
  - `{ type: 'step', direction: -1 | 1 }`
- `vacnet.emitReviewCommand(command): Promise<boolean>`
  - `{ type: 'confirm-verdict' }` — clicks the native Confirm button if enabled and no site dialog is open
  - `{ type: 'set-verdicts', verdicts }` — fills enabled verdict choices (`{ cheating: 'positive' | 'unclear' | 'negative' }` for modern; `{ aim, wall, movement, bot }` for legacy)
  - `{ type: 'submit', verdicts }` — applies verdicts and triggers native Confirm
  - `{ type: 'submit', badClip: true }` — triggers the native Bad Clip report action when available

---

## Examples

### 1. Review timer (`metrics` card + isolated storage)

```js
let stats = { count: 0, totalSeconds: 0 };
let clipStartedAt = Date.now();
let currentTask = null;

function render() {
  const currentSec = Math.max(0, (Date.now() - clipStartedAt) / 1000);
  const avgSec = stats.count > 0 ? stats.totalSeconds / stats.count : 0;
  vacnet.ui.setCard({
    slot: 'metrics',
    title: 'Review timer',
    text: [
      `Current clip: ${currentSec.toFixed(1)} s`,
      `Average: ${stats.count > 0 ? `${avgSec.toFixed(1)} s` : '–'}`,
      `Completed: ${stats.count}`,
    ].join('\n'),
  });
}

void vacnet.storage.get().then((stored) => {
  if (typeof stored.count === 'number' && typeof stored.totalSeconds === 'number') {
    stats = { count: stored.count, totalSeconds: stored.totalSeconds };
  }
  render();
});

vacnet.on('clip-loaded', (event) => {
  const nextTask = event?.clip?.taskId ?? null;
  if (nextTask !== currentTask) {
    currentTask = nextTask;
    clipStartedAt = Date.now();
  }
  render();
});

vacnet.on('verdict-submitted', () => {
  const elapsed = Math.max(0, (Date.now() - clipStartedAt) / 1000);
  stats = { count: stats.count + 1, totalSeconds: stats.totalSeconds + elapsed };
  void vacnet.storage.set('count', stats.count);
  void vacnet.storage.set('totalSeconds', stats.totalSeconds);
  render();
});

const timer = setInterval(render, 500);
render();
return () => clearInterval(timer);
```

### 2. Local loopback analyzer template (`review` card + settings + actions)

```js
await vacnet.settings.define([
  { key: 'endpoint', type: 'text', label: 'Local analyzer URL', default: 'http://127.0.0.1:8770/analyze' },
  { key: 'auto-analyze', type: 'toggle', label: 'Analyze on clip load', default: true },
]);

let lastPayload = null;

async function analyzeCurrent(payload) {
  if (!payload?.clip) return;
  const settings = await vacnet.settings.get();
  vacnet.ui.setCard({
    slot: 'review',
    title: 'Local analyzer',
    text: `Deduplication: ${payload.deduplication ?? 'unknown'}`,
    progress: { value: 0.25, label: 'Requesting local service…' },
  });
  try {
    const response = await vacnet.net.fetch(String(settings.endpoint), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const result = JSON.parse(response.text);
    vacnet.ui.setCard({
      slot: 'review',
      title: 'Local analyzer',
      text: String(result.summary ?? 'Done'),
      bars: Array.isArray(result.bars) ? result.bars : undefined,
      actions: [{ key: 'recheck', label: 'Re-run' }],
    });
  } catch (error) {
    vacnet.ui.setCard({
      slot: 'review',
      title: 'Local analyzer',
      text: `Error: ${error instanceof Error ? error.message : String(error)}`,
      actions: [{ key: 'recheck', label: 'Retry' }],
    });
  }
}

vacnet.on('clip-loaded', async (payload) => {
  lastPayload = payload;
  const settings = await vacnet.settings.get();
  if (settings['auto-analyze']) await analyzeCurrent(payload);
});

vacnet.on('card-action', async (event) => {
  if (event.key === 'recheck') await analyzeCurrent(lastPayload);
});
```
