import { expect, it, vi } from 'vitest';
import {
  createUpdateChecker, isNewerVersion, parseUpdateCheckRequest,
  RELEASES_PAGE_URL, UPDATE_CACHE_KEY, UPDATE_CHECK_CHANNEL, UPDATE_TTL_MS,
} from '../../../src/portal/updateChecker';

it('compares semantic and 4-part version strings cleanly', () => {
  expect(isNewerVersion('5.0.0.2', 'v5.0.1')).toBe(true);
  expect(isNewerVersion('5.0.0.2', 'v5.0.0')).toBe(true);
  expect(isNewerVersion('5.0.0.2', 'v5.0.0-alpha.2')).toBe(false);
  expect(isNewerVersion('5.0.0', 'v5.0.0')).toBe(false);
  expect(isNewerVersion('5.0.0-alpha.2', 'v5.0.0')).toBe(true);
  expect(isNewerVersion('5.1.0.2', 'v5.1.0.2-beta.1')).toBe(false);
  expect(isNewerVersion('5.0.0.2', 'not-a-version')).toBe(false);
});

it('caches valid GitHub release metadata and rejects invalid channels', async () => {
  expect(parseUpdateCheckRequest({ channel: 'other', type: 'get-status' })).toBeNull();
  expect(parseUpdateCheckRequest({ channel: UPDATE_CHECK_CHANNEL, type: 'check-now' })).toEqual({
    channel: UPDATE_CHECK_CHANNEL, type: 'check-now',
  });

  const store = new Map<string, unknown>();
  let time = 1_000_000;
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
    tag_name: 'v5.1.0',
    html_url: 'https://github.com/pensiya5/VacNet-plus-plus/releases/tag/v5.1.0',
  }), { status: 200 }));

  const checker = createUpdateChecker(
    {
      async get(key) { return store.has(key) ? { [key]: store.get(key) } : {}; },
      async set(items) { for (const [k, v] of Object.entries(items)) store.set(k, v); },
    },
    () => '5.0.0.2',
    fetchMock,
    () => time,
  );

  const first = await checker({ channel: UPDATE_CHECK_CHANNEL, type: 'get-status' });
  expect(first).toEqual({
    ok: true,
    value: {
      installed: '5.0.0.2',
      latestVersion: '5.1.0',
      releaseUrl: 'https://github.com/pensiya5/VacNet-plus-plus/releases/tag/v5.1.0',
      hasUpdate: true,
      checkedAt: 1_000_000,
      checkFailed: false,
    },
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);

  // Within TTL, get-status reuses cache without hitting the network.
  time += 60_000;
  const cached = await checker({ channel: UPDATE_CHECK_CHANNEL, type: 'get-status' });
  expect(cached.ok && cached.value.latestVersion).toBe('5.1.0');
  expect(fetchMock).toHaveBeenCalledTimes(1);

  // Disallowed external URLs fall back to the repository releases page.
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
    tag_name: 'v5.2.0',
    html_url: 'https://evil.example/malicious.zip',
  }), { status: 200 }));
  const manual = await checker({ channel: UPDATE_CHECK_CHANNEL, type: 'check-now' });
  expect(manual.ok && manual.value.releaseUrl).toBe(RELEASES_PAGE_URL);
  expect(store.has(UPDATE_CACHE_KEY)).toBe(true);
});

it('falls back gracefully without throwing when offline', async () => {
  const checker = createUpdateChecker(
    { async get() { return {}; }, async set() {} },
    () => '5.0.0.2',
    vi.fn<typeof fetch>().mockRejectedValue(new Error('Network offline')),
    () => 2_000_000,
  );
  const res = await checker({ channel: UPDATE_CHECK_CHANNEL, type: 'check-now' });
  expect(res).toEqual({
    ok: true,
    value: {
      installed: '5.0.0.2',
      latestVersion: undefined,
      releaseUrl: RELEASES_PAGE_URL,
      hasUpdate: false,
      checkedAt: undefined,
      checkFailed: true,
    },
  });
});

it('automatically refreshes expired metadata and retains the last release when offline', async () => {
  const store: Record<string, unknown> = {};
  const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ tag_name: 'v5.2.0' }));
  let time = 10;
  const checker = createUpdateChecker({
    async get() { return store; },
    async set(items) { Object.assign(store, items); },
  }, () => '5.0.1', fetchMock, () => time);
  const status = { channel: UPDATE_CHECK_CHANNEL, type: 'get-status' } as const;
  expect(await checker(status)).toMatchObject({ value: { hasUpdate: true, checkedAt: 10 } });
  time += UPDATE_TTL_MS - 1;
  expect(await checker(status)).toMatchObject({ value: { checkedAt: 10 } });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  time += 1;
  fetchMock.mockRejectedValueOnce(new Error('Network offline'));
  expect(await checker(status)).toMatchObject({
    value: { latestVersion: '5.2.0', checkedAt: 10, hasUpdate: true, checkFailed: true },
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(await checker(status)).toMatchObject({ value: { checkedAt: time, checkFailed: false } });
});
