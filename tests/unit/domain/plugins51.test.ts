import { expect, it, vi } from 'vitest';
import { isPluginDraft, parsePackage, exportPackage, isStoredPluginDraft } from '../../../src/portal/plugins/pluginDrafts';
import { pluginLibrary } from '../../../src/portal/plugins/pluginLibrary';
import { allowedEvent } from '../../../src/portal/plugins/pluginPermissions';
import { createPluginPlayer } from '../../../src/portal/plugins/pluginPlayer';

it('exports and restores all four localized library plugins without grants to change verdicts or contact services', () => {
  for (const locale of ['en', 'ru', 'es', 'de', 'pt-BR', 'zh-CN'] as const) {
    const library = pluginLibrary(locale);
    expect(library.map(item => item.id)).toEqual(['review-timer', 'video-filters', 'auto-slow-mo', 'session-insights']);
    for (const item of library) {
      expect(isPluginDraft(item)).toBe(true);
      expect(item.description).toBeTruthy();
      expect(item.permissions?.some(key => ['net.loopback', 'review.submit', 'review.write', 'media.frame'].includes(key))).toBe(false);
      const exported = exportPackage(item, { interval: 3 });
      expect(JSON.parse(exported)).not.toHaveProperty('enabled');
      expect(parsePackage(exported)).toMatchObject({ draft: item, settings: { interval: 3 } });
    }
  }
});

it('keeps 5.0 drafts readable and rejects malformed packages, API versions, grants and excessive settings', () => {
  const legacy = { name: 'Plugin', id: 'legacy', version: '1', source: '// ok' };
  expect(isStoredPluginDraft(legacy)).toBe(true);
  expect(parsePackage(JSON.stringify(legacy))).toBeNull();
  expect(parsePackage('{')).toBeNull();
  const item = pluginLibrary('en')[0]!;
  for (const patch of [{ apiVersion: 3 }, { apiVersion: '1' }, { permissions: ['admin'] },
    { permissions: ['player.read', 'player.read'] }, { settings: { key: 'я'.repeat(8193) } },
    { settings: { foo: {} } }, { description: 'a'.repeat(301) }]) {
    expect(parsePackage(JSON.stringify({ ...item, ...patch }))).toBeNull();
  }
});

it('filters both initial and live payloads on independent permission boundaries', () => {
  const clip = { taskId: '123' };
  const loaded = { clip, deduplication: 'exact-duplicate' };
  expect(allowedEvent([], 'clip-loaded', loaded)).toBeUndefined();
  expect(allowedEvent(['clip.read'], 'clip-loaded', loaded)).toEqual({ clip, deduplication: null });
  expect(allowedEvent(['clip.read', 'history.stats'], 'clip-loaded', loaded)).toEqual(loaded);
  const submitted = { clip, verdicts: { cheating: 'negative' }, badClip: false };
  expect(allowedEvent(['clip.read'], 'verdict-submitted', submitted)).toBeUndefined();
  expect(allowedEvent(['review.read'], 'verdict-submitted', submitted)).not.toHaveProperty('clip');
  expect(allowedEvent(['ui.cards'], 'verdict-changed', {})).toBeUndefined();
  expect(allowedEvent(['review.read'], 'verdict-changed', { confirmAvailable: true })).toEqual({ confirmAvailable: true });
  expect(allowedEvent([], 'panel-changed', { panel: 'metrics' })).toEqual({ panel: 'metrics' });
  for (const ev of ['player-ended', 'player-time-changed', 'history-changed', 'preferences-changed', 'snapshot-changed'] as const) {
    expect(allowedEvent(['ui.cards'], ev, {})).toBeUndefined();
  }
});

it('validates loop bounds, exposes getLoop and rich markers, isolates owners and cleans up', () => {
  const video = document.createElement('video');
  Object.defineProperty(video, 'duration', { value: 10 });
  const command = vi.fn(() => true);
  const emit = vi.fn();
  const publish = vi.fn();
  const player = createPluginPlayer(
    video,
    command,
    () => ({ watchSeconds: 1, sessionSeconds: 5 }),
    emit,
    publish,
    vi.fn(),
    () => ({ zoom: 2, fullscreen: true }),
  );
  for (const [a, b] of [[-1, 2], [1, Infinity], [NaN, 1], [1, 1], [2, 1], [0, 11]]) {
    expect(player.setLoop('a', a, b)).toBe(false);
  }
  expect(command).not.toHaveBeenCalled();
  expect(player.getLoop()).toBeNull();
  expect(player.setLoop('a', 1, 3)).toBe(true);
  expect(player.getLoop()).toEqual({ start: 1, end: 3 });
  expect(publish.mock.lastCall?.[0].loop).toEqual({ start: 1, end: 3 });
  expect(command).toHaveBeenCalledWith({ type: 'seek', seconds: 1 });
  expect(player.setLoop('b', 2, 3)).toBe(false);
  expect(player.clearLoop('b')).toBe(false);
  expect(player.setMarkers('a', [Infinity])).toBe(false);
  expect(player.setMarkers('a', [1, { time: 3, label: 'Flick', color: 'amber' }])).toBe(true);
  expect(publish.mock.lastCall?.[0].markers).toEqual([
    { time: 1, pluginId: 'a' },
    { time: 3, label: 'Flick', color: 'amber', pluginId: 'a' },
  ]);
  player.remove('a');
  expect(player.getLoop()).toBeNull();
  expect(publish.mock.lastCall?.[0].markers).toEqual([]);
  expect(publish.mock.lastCall?.[0].loop).toBeUndefined();
  expect(player.setLoop('b', 2, 3)).toBe(true);
  video.dispatchEvent(new Event('timeupdate'));
  expect(emit).toHaveBeenCalledWith('player-time-changed', expect.objectContaining({
    sessionSeconds: 5,
    zoom: 2,
    fullscreen: true,
    loop: { start: 2, end: 3 },
  }));
  player.destroy();
  video.dispatchEvent(new Event('pause'));
  expect(emit).toHaveBeenCalledTimes(1);
});

it('stops an unseekable loop on the first seeked event without retrying', () => {
  const video = document.createElement('video');
  Object.defineProperty(video, 'duration', { value: 10 });
  Object.defineProperty(video, 'currentTime', { value: 0, writable: true });
  const command = vi.fn(() => true);
  const player = createPluginPlayer(
    video,
    command,
    () => ({ watchSeconds: 0, sessionSeconds: 0 }),
    vi.fn(),
    vi.fn(),
    vi.fn(),
  );
  expect(player.setLoop('a', 3, 6)).toBe(true);
  expect(command).toHaveBeenCalledTimes(1);
  // Clip refuses seek and resolves seeked back at 0 (outside [3, 6]).
  video.dispatchEvent(new Event('seeked'));
  expect(player.getLoop()).toBeNull();
  expect(command).toHaveBeenCalledTimes(1);
  player.destroy();
});
