import { success, type Result } from '../domain/result';
import type { StorageArea } from '../storage/repository';

export const UPDATE_CHECK_CHANNEL = 'vacnet-live-updates';
export const UPDATE_CACHE_KEY = 'vacnet.live.update-check.v1';
export const UPDATE_TTL_MS = 6 * 60 * 60 * 1000;
export const LATEST_RELEASE_API = 'https://api.github.com/repos/pensiya5/VacNet-plus-plus/releases/latest';
export const RELEASES_PAGE_URL = 'https://github.com/pensiya5/VacNet-plus-plus/releases';

interface CachedUpdateCheck {
  checkedAt: number;
  latestVersion: string;
  releaseUrl: string;
}

export interface UpdateCheckStatus {
  installed: string;
  latestVersion?: string;
  releaseUrl: string;
  hasUpdate: boolean;
  checkedAt?: number;
  checkFailed: boolean;
}

export type UpdateCheckCommand =
  | { channel: typeof UPDATE_CHECK_CHANNEL; type: 'get-status' | 'check-now' };

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseVersionParts(raw: string): { nums: number[]; pre: boolean } | null {
  const cleaned = raw.trim().replace(/^v/i, '');
  const match = /^(\d+(?:\.\d+)*)(?:-([0-9a-z.-]+))?(?:\+[0-9a-z.-]+)?$/i.exec(cleaned);
  if (!match) return null;
  const nums = match[1]!.split('.').map((segment) => Number(segment));
  if (nums.some((part) => !Number.isSafeInteger(part))) return null;
  return { nums, pre: Boolean(match[2]) };
}

export function isNewerVersion(installed: string, latestTag: string): boolean {
  // The Alpha 2 manifests used a four-part version to distinguish the preview.
  return isNewerPackageVersion(installed === '5.0.0.2' ? '5.0.0-alpha.2' : installed, latestTag);
}

export function isNewerPackageVersion(installed: string, latestTag: string): boolean {
  const current = parseVersionParts(installed);
  const candidate = parseVersionParts(latestTag);
  if (!current || !candidate) return false;
  const maxLength = Math.max(current.nums.length, candidate.nums.length);
  for (let index = 0; index < maxLength; index++) {
    const a = current.nums[index] ?? 0;
    const b = candidate.nums[index] ?? 0;
    if (b > a) return true;
    if (b < a) return false;
  }
  return current.pre && !candidate.pre;
}

function isAllowedReleaseUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && url.href.startsWith(RELEASES_PAGE_URL);
  } catch {
    return false;
  }
}

function parseCachedUpdateCheck(value: unknown): CachedUpdateCheck | undefined {
  if (!isObject(value)) return undefined;
  const { checkedAt, latestVersion, releaseUrl } = value;
  if (typeof checkedAt !== 'number' || !Number.isFinite(checkedAt) || checkedAt <= 0) return undefined;
  if (typeof latestVersion !== 'string' || !parseVersionParts(latestVersion)) return undefined;
  if (!isAllowedReleaseUrl(releaseUrl)) return undefined;
  return { checkedAt, latestVersion, releaseUrl };
}

export function parseUpdateCheckRequest(value: unknown): UpdateCheckCommand | null {
  if (!isObject(value) || value.channel !== UPDATE_CHECK_CHANNEL) return null;
  if (value.type !== 'get-status' && value.type !== 'check-now') return null;
  return { channel: UPDATE_CHECK_CHANNEL, type: value.type };
}

export function createUpdateChecker(
  storage: Pick<StorageArea, 'get' | 'set'>,
  getInstalledVersion: () => string,
  fetchImpl: typeof fetch = fetch,
  now: () => number = Date.now,
) {
  let pending: Promise<Result<UpdateCheckStatus, 'update-check'>> | undefined;

  async function runCheck(force: boolean): Promise<Result<UpdateCheckStatus, 'update-check'>> {
    const installed = getInstalledVersion();
    let cached: CachedUpdateCheck | undefined;
    try {
      const stored = await storage.get(UPDATE_CACHE_KEY);
      cached = parseCachedUpdateCheck(stored[UPDATE_CACHE_KEY]);
    } catch {
      cached = undefined;
    }

    const currentTime = now();
    if (!force && cached && currentTime - cached.checkedAt < UPDATE_TTL_MS) {
      return success({
        installed,
        ...cached,
        hasUpdate: isNewerVersion(installed, cached.latestVersion),
        checkFailed: false,
      });
    }

    try {
      const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(8_000) : undefined;
      const response = await fetchImpl(LATEST_RELEASE_API, {
        method: 'GET',
        headers: { Accept: 'application/vnd.github+json' },
        credentials: 'omit',
        ...(signal ? { signal } : {}),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = (await response.json()) as unknown;
      if (!isObject(payload) || typeof payload.tag_name !== 'string' || !parseVersionParts(payload.tag_name)) {
        throw new Error('Invalid release payload');
      }
      const latestVersion = payload.tag_name.trim().replace(/^v/i, '');
      const releaseUrl = isAllowedReleaseUrl(payload.html_url) ? payload.html_url : RELEASES_PAGE_URL;
      const checkedAt = now();
      const nextCache: CachedUpdateCheck = { checkedAt, latestVersion, releaseUrl };
      await storage.set({ [UPDATE_CACHE_KEY]: nextCache }).catch(() => {});
      return success({
        installed,
        latestVersion,
        releaseUrl,
        hasUpdate: isNewerVersion(installed, latestVersion),
        checkedAt,
        checkFailed: false,
      });
    } catch {
      return success({
        installed,
        latestVersion: cached?.latestVersion,
        releaseUrl: cached?.releaseUrl ?? RELEASES_PAGE_URL,
        hasUpdate: cached ? isNewerVersion(installed, cached.latestVersion) : false,
        checkedAt: cached?.checkedAt,
        checkFailed: true,
      });
    }
  }

  return (command: UpdateCheckCommand): Promise<Result<UpdateCheckStatus, 'update-check'>> => {
    if (pending && command.type !== 'check-now') return pending;
    const job = runCheck(command.type === 'check-now').finally(() => {
      if (pending === job) pending = undefined;
    });
    pending = job;
    return job;
  };
}
