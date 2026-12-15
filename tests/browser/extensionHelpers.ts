import type { BrowserContext, Locator } from '@playwright/test';
import { LIVE_STORAGE_STATE_KEY } from '../../src/storage/repository';
import { defaultStorageState } from '../../src/storage/schema';

export function verdictFill(answer: Locator) {
  return answer.evaluate(node => node.querySelector('input:checked')
    ? getComputedStyle(node.parentElement!, '::before').backgroundColor
    : getComputedStyle(node).backgroundColor);
}

interface ChromeStorageWorkerScope {
  chrome: {
    storage: {
      local: {
        get(key: string): Promise<Record<string, unknown>>;
        set(values: Record<string, unknown>): Promise<void>;
      };
      onChanged: {
        addListener(callback: (changes: Record<string, unknown>, area: string) => void): void;
        removeListener(callback: (changes: Record<string, unknown>, area: string) => void): void;
      };
    };
  };
}

export async function dismissFirstRunWelcome(context: BrowserContext): Promise<void> {
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  await worker.evaluate(async () => {
    const scope = globalThis as unknown as ChromeStorageWorkerScope;
    const key = 'vacnet.welcome.v1';
    const current = await scope.chrome.storage.local.get(key);
    if (current[key] === undefined) {
      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          scope.chrome.storage.onChanged.removeListener(onChanged);
          resolve();
        };
        const timer = setTimeout(finish, 1_000);
        const onChanged = (changes: Record<string, unknown>, area: string) => {
          if (area === 'local' && key in changes) finish();
        };
        scope.chrome.storage.onChanged.addListener(onChanged);
        void scope.chrome.storage.local.get(key).then((latest) => {
          if (latest[key] !== undefined) finish();
        });
      });
    }
    await scope.chrome.storage.local.set({ [key]: { pending: false, completedMajor: 5 } });
  });
}

export async function useLinearFixture(context: BrowserContext, light = false): Promise<void> {
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const state = defaultStorageState();
  state.settings.reviewAppearance.theme = 'linear';
  state.settings.reviewAppearance.light = light;
  await worker.evaluate(async ({ key, state }) => {
    const scope = globalThis as unknown as ChromeStorageWorkerScope;
    await scope.chrome.storage.local.set({ [key]: state });
  }, { key: LIVE_STORAGE_STATE_KEY, state });
}
