import { expect, it, vi } from 'vitest';
import { computeClipDeduplication, type HistoryRecord } from '../../../src/domain/history';
import { resolveSystemLocale } from '../../../src/i18n/systemLocale';
import { findNativeReview } from '../../../src/portal/nativeReview';
import {
  buildClipEventPayload, parsePublishedClipTimestamp, sanitizePluginCss,
} from '../../../src/portal/plugins/pluginHost';
import {
  createPluginRuntimeHandler, parseLoopbackFetchUrl, parsePluginRuntimeRequest, PLUGIN_RUNTIME_CHANNEL,
} from '../../../src/portal/plugins/pluginRuntimeProtocol';

it('resolves all six supported UI locales and falls back unsupported ones to English', () => {
  expect(resolveSystemLocale(['en-US'])).toBe('en');
  expect(resolveSystemLocale(['ru-RU'])).toBe('ru');
  expect(resolveSystemLocale(['es-ES'])).toBe('es');
  expect(resolveSystemLocale(['de-DE'])).toBe('de');
  expect(resolveSystemLocale(['pt-BR'])).toBe('pt-BR');
  expect(resolveSystemLocale(['pt-PT'])).toBe('pt-BR');
  expect(resolveSystemLocale(['zh-CN'])).toBe('zh-CN');
  expect(resolveSystemLocale(['fr-FR', 'de-AT'])).toBe('de');
  expect(resolveSystemLocale(['fr-FR'])).toBe('en');
});

it('restricts plugin net.fetch strictly to loopback addresses without credentials', async () => {
  expect(parseLoopbackFetchUrl('http://127.0.0.1:8770/analyze')?.hostname).toBe('127.0.0.1');
  expect(parseLoopbackFetchUrl('http://localhost:3000/status')?.hostname).toBe('localhost');
  expect(parseLoopbackFetchUrl('http://[::1]:8080/')?.hostname).toContain('::1');

  for (const blocked of [
    'https://www.counter-strike.net/vacnet/clips',
    'https://evil.example/steal',
    'http://localhost.evil.com:8080/',
    'http://127.0.0.2:8080/',
    'http://user:pass@127.0.0.1:8080/',
    'file:///etc/passwd',
  ]) {
    expect(parseLoopbackFetchUrl(blocked)).toBeNull();
    expect(parsePluginRuntimeRequest({
      channel: PLUGIN_RUNTIME_CHANNEL,
      type: 'loopback-fetch',
      pluginId: 'ai-helper',
      url: blocked,
    })).toBeNull();
  }

  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
  const handler = createPluginRuntimeHandler(
    { async get() { return {}; }, async set() {}, async remove() {} },
    fetchMock,
  );
  const req = parsePluginRuntimeRequest({
    channel: PLUGIN_RUNTIME_CHANNEL,
    type: 'loopback-fetch',
    pluginId: 'ai-helper',
    url: 'http://127.0.0.1:8770/analyze',
    method: 'POST',
    body: '{"clip":1}',
    timeoutMs: 5_000,
  })!;
  expect(req).not.toBeNull();
  const res = await handler(req);
  expect(res).toEqual({ ok: true, value: { status: 200, ok: true, text: '{"ok":true}' } });
  expect(fetchMock).toHaveBeenCalledWith('http://127.0.0.1:8770/analyze', expect.objectContaining({
    method: 'POST',
    redirect: 'error',
    credentials: 'omit',
  }));
});

it('strips external imports and remote URLs from plugin CSS', () => {
  const raw = `@import url("https://evil.example/a.css"); body { background: url(https://evil.example/track?x=1); color: red; }`;
  const cleaned = sanitizePluginCss(raw)!;
  expect(cleaned).not.toContain('@import');
  expect(cleaned).not.toContain('https://evil.example');
  expect(cleaned).toContain('color: red;');
  expect(sanitizePluginCss('p { background: url(/asset); }')).not.toContain('/asset');
  expect(sanitizePluginCss('p { background: url("https://evil.example/track?a=(1)"); color: teal; }')).not.toContain('evil.example');
  expect(sanitizePluginCss('p { background: image-set("asset" 1x); }')).toBeNull();
  expect(sanitizePluginCss('p { background: image-@import;set("https://evil.example/leak" 1x); }')).toBeNull();
  expect(sanitizePluginCss('p { background: im@import ;age-set("https://evil.example/leak" 1x); }')).toBeNull();
  expect(sanitizePluginCss('p { background: s@import;rc("https://evil.example/leak"); }')).toBeNull();
  expect(sanitizePluginCss('p { background: image-set @import; ("https://evil.example/leak" 1x); }')).toBeNull();
  expect(sanitizePluginCss('p { background: u\\72l(/asset); }')).toBeNull();
  expect(sanitizePluginCss('/* \\72 */ p { color: red; }')).toBeNull();
  expect(sanitizePluginCss('字'.repeat(24000))).toBeNull();
  for (const protectedCss of [
    'vacnet-live-panel { display: none; }',
    'vacnet-live-tools { opacity: 0; }',
    '#submitVerdictButton { pointer-events: none; }',
    '#submitverdictform { display: none; }',
    '#backbutton { visibility: hidden; }',
    'a[onclick*="ReportBadClip"] { display: none; }',
  ]) {
    expect(sanitizePluginCss(protectedCss)).toBeNull();
  }
});

it('checks net.loopback grant in background and rejects oversized loopback responses', async () => {
  const stored = new Map<string, unknown>();
  const handler = createPluginRuntimeHandler(
    {
      async get(key) { return stored.has(key) ? { [key]: stored.get(key) } : {}; },
      async set(items) { for (const [k, v] of Object.entries(items)) stored.set(k, v); },
      async remove(key) { stored.delete(key); },
    },
    async () => new Response('x'.repeat(2 * 1024 * 1024 + 1), { status: 200 }),
    { verifyDraftExists: true },
  );
  const req = parsePluginRuntimeRequest({
    channel: PLUGIN_RUNTIME_CHANNEL,
    type: 'loopback-fetch',
    pluginId: 'ai-helper',
    url: 'http://127.0.0.1:8770/analyze',
  })!;
  expect(await handler(req)).toEqual({ ok: false, error: 'forbidden' });
  stored.set('vacnet.live.plugin-draft.ai-helper', {
    id: 'ai-helper', name: 'AI', version: '1.0.0', apiVersion: 2, permissions: ['ui.cards'], enabled: true, source: '//',
  });
  expect(await handler(req)).toEqual({ ok: false, error: 'forbidden' });
  stored.set('vacnet.live.plugin-draft.ai-helper', {
    id: 'ai-helper', name: 'AI', version: '1.0.0', apiVersion: 2, permissions: ['net.loopback'], enabled: false, source: '//',
  });
  expect(await handler(req)).toEqual({ ok: false, error: 'forbidden' });
  stored.set('vacnet.live.plugin-draft.ai-helper', {
    id: 'ai-helper', name: 'AI', version: '1.0.0', apiVersion: 2, permissions: ['net.loopback'], enabled: true, source: '//',
  });
  expect(await handler(req)).toEqual({ ok: false, error: 'response-too-large' });
});

it('computes plugin deduplication, matchTimestamp, matchId, and query-stripped sourceWebmUrl', () => {
  const history: HistoryRecord[] = [{
    recordId: 'native:t1',
    taskId: 'a'.repeat(24),
    publishedTaskId: '100',
    videoId: 'b'.repeat(24),
    matchId: 'match-42',
    completedAt: '2026-11-19T12:00:00.000Z',
    verdict: { id: 'negative', label: 'negative' },
    taskFormat: 'modern',
    isRepeat: false,
    activeWatchSeconds: 2,
  }];

  expect(computeClipDeduplication(history, {})).toBeNull();
  expect(computeClipDeduplication(history, { videoId: 'b'.repeat(24) })).toBe('exact-duplicate');
  expect(computeClipDeduplication(history, { publishedTaskId: '100' })).toBe('exact-duplicate');
  expect(computeClipDeduplication(history, { taskId: 'c'.repeat(24), matchId: 'match-42' })).toBe('new-clip');
  expect(computeClipDeduplication(history, { taskId: 'c'.repeat(24), matchId: 'match-99' })).toBe('new-match');

  expect(parsePublishedClipTimestamp('1795118400')).toBe(1795118400);
  expect(parsePublishedClipTimestamp('1795118400123')).toBe(1795118400);
  expect(parsePublishedClipTimestamp('19.11.2026 20:00')).toBe(Date.UTC(2026, 10, 19, 20, 0, 0) / 1000);
  expect(parsePublishedClipTimestamp('30.11.26 | 09:05:02')).toBe(Date.UTC(2026, 10, 30, 9, 5, 2) / 1000);
  expect(parsePublishedClipTimestamp('31.02.2026 20:00')).toBeUndefined();
  expect(parsePublishedClipTimestamp('not-a-date')).toBeUndefined();

  const container = document.createElement('div');
  container.className = 'page-container';
  container.innerHTML = `<div class="review-layout">
    <div class="video-column"><div class="videocontainer"><video></video></div></div>
    <div class="verdict-column"><form id="submitverdictform">
      <input type="hidden" name="verdict_task" value="private-marker">
    </form></div>
  </div>
  <div id="detailsModalContent"><table class="detailstable">
    <tr><td>Task ID</td><td>task-555</td></tr>
    <tr><td>Match ID</td><td>match-42</td></tr>
    <tr><td>Clip date</td><td>19.11.2026 20:00</td></tr>
  </table></div>`;
  document.body.append(container);
  try {
    const review = findNativeReview(document)!;
    Object.defineProperty(review.video, 'currentSrc', {
      value: 'https://cdn.example.net/clips/clip.webm?token=secret',
    });
    const payload = buildClipEventPayload(review, 'modern', 'd'.repeat(24), 'new-clip');
    expect(payload.deduplication).toBe('new-clip');
    expect(payload.clip.sourceWebmUrl).toBe('https://cdn.example.net/clips/clip.webm');
    expect(payload.clip.matchId).toBe('match-42');
    expect(payload.clip.taskId).toBe('task-555');
    container.querySelector('.detailstable tr')!.remove();
    const fallback = buildClipEventPayload(review, 'modern', undefined, null, 'f'.repeat(24));
    expect(fallback.clip.taskId).toBe('f'.repeat(24));
    expect(buildClipEventPayload(review, 'modern', undefined, null).clip.taskId).toBeUndefined();
    expect(JSON.stringify(fallback)).not.toContain('private-marker');
    expect(payload.clip.matchTimestamp).toBe(Date.UTC(2026, 10, 19, 20, 0, 0) / 1000);

    const webmTs = Math.floor(new Date(2026, 10, 30, 9, 5, 2).getTime() / 1000);
    const fromWebm = buildClipEventPayload(review, 'modern', 'd'.repeat(24), 'new-clip', undefined, webmTs);
    expect(fromWebm.clip.matchTimestamp).toBe(webmTs);
    expect(fromWebm.clip.clipDate).toBe('30.11.26 | 09:05:02');

    const matchCell = container.querySelector('.detailstable tr:nth-child(1) td:nth-child(2)')!;
    for (const placeholder of ['none', 'None']) {
      matchCell.textContent = placeholder;
      expect(buildClipEventPayload(review, 'modern', 'd'.repeat(24), 'new-clip').clip.matchId).toBeUndefined();
    }

    Object.defineProperty(review.video, 'duration', { value: 120, configurable: true });
    const script = document.createElement('script');
    script.textContent = 'const startTime = 20; const endTime = startTime + 15; if (typeof videojs === "function") videojs("video");';
    container.append(script);
    expect(buildClipEventPayload(review, 'modern', 'd'.repeat(24), 'new-clip').clip.range).toEqual({ start: 20, end: 35 });

    const segmentRow = document.createElement('tr');
    segmentRow.innerHTML = '<td>Segment</td><td>5.000 - 12.000</td>';
    container.querySelector('.detailstable')!.append(segmentRow);
    expect(buildClipEventPayload(review, 'modern', 'd'.repeat(24), 'new-clip').clip.range).toEqual({ start: 5, end: 12 });
  } finally {
    container.remove();
  }
});
