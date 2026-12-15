import { failure, success, type Result } from '../domain/result';
import type { StorageArea } from '../storage/repository';

export const WELCOME_TARGET_MAJOR = 5;
export const WELCOME_STORAGE_KEY = 'vacnet.welcome.v1';

export type WelcomeReason = 'install' | 'upgrade';

export interface WelcomeState {
  pending: boolean;
  completedMajor: number;
  reason?: WelcomeReason;
}

export interface InstalledDetails {
  reason: string;
  previousVersion?: string;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseMajorVersion(version: unknown): number | null {
  if (typeof version !== 'string') return null;
  const trimmed = version.trim();
  const match = /^(\d+)(?:\.\d+)*$/.exec(trimmed);
  if (!match?.[1]) return null;
  const major = Number(match[1]);
  return Number.isSafeInteger(major) && major >= 0 ? major : null;
}

export function shouldTriggerWelcomeOnInstalled(
  details: InstalledDetails,
  targetMajor = WELCOME_TARGET_MAJOR,
): boolean {
  if (details.reason === 'install') return true;
  if (details.reason !== 'update') return false;
  const previousMajor = parseMajorVersion(details.previousVersion);
  return previousMajor !== null && previousMajor < targetMajor;
}

export function defaultWelcomeState(): WelcomeState {
  return { pending: false, completedMajor: 0 };
}

export function isWelcomeState(value: unknown): value is WelcomeState {
  return isObject(value)
    && typeof value.pending === 'boolean'
    && typeof value.completedMajor === 'number'
    && Number.isInteger(value.completedMajor)
    && value.completedMajor >= 0
    && (value.reason === undefined || value.reason === 'install' || value.reason === 'upgrade');
}

export function readWelcomeState(raw: unknown): WelcomeState {
  return isWelcomeState(raw) ? raw : defaultWelcomeState();
}

export function createWelcomeService(area: StorageArea) {
  let queue = Promise.resolve();

  function runExclusive<T>(operation: () => Promise<T>): Promise<T> {
    const pending = queue.then(operation);
    queue = pending.then(() => undefined, () => undefined);
    return pending;
  }

  async function readStored(): Promise<WelcomeState> {
    const items = await area.get(WELCOME_STORAGE_KEY);
    return readWelcomeState(items[WELCOME_STORAGE_KEY]);
  }

  async function writeStored(next: WelcomeState): Promise<WelcomeState> {
    await area.set({ [WELCOME_STORAGE_KEY]: next });
    return next;
  }

  return {
    getStatus(): Promise<Result<WelcomeState, 'storage'>> {
      return runExclusive(async () => {
        try {
          return success(await readStored());
        } catch {
          return failure('storage');
        }
      });
    },

    handleInstalled(details: InstalledDetails): Promise<WelcomeState> {
      return runExclusive(async () => {
        const current = await readStored();
        if (details.reason === 'install') {
          if (current.completedMajor >= WELCOME_TARGET_MAJOR) {
            return current;
          }
          return writeStored({
            pending: true,
            completedMajor: current.completedMajor,
            reason: 'install',
          });
        }
        if (details.reason === 'update') {
          const previousMajor = parseMajorVersion(details.previousVersion);
          if (previousMajor !== null && previousMajor < WELCOME_TARGET_MAJOR) {
            if (current.completedMajor >= WELCOME_TARGET_MAJOR) {
              return current;
            }
            return writeStored({
              pending: true,
              completedMajor: current.completedMajor,
              reason: 'upgrade',
            });
          }
          if (previousMajor !== null && previousMajor >= WELCOME_TARGET_MAJOR) {
            return writeStored({
              pending: false,
              completedMajor: Math.max(current.completedMajor, WELCOME_TARGET_MAJOR),
            });
          }
        }
        return current;
      });
    },

    dismiss(): Promise<Result<WelcomeState, 'storage'>> {
      return runExclusive(async () => {
        try {
          return success(await writeStored({
            pending: false,
            completedMajor: WELCOME_TARGET_MAJOR,
          }));
        } catch {
          return failure('storage');
        }
      });
    },
  };
}
