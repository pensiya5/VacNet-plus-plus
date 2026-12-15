import { browser } from 'wxt/browser';
import { LIVE_STORAGE_STATE_KEY } from '../storage/repository';
import { DEFAULT_REVIEW_APPEARANCE, parseStorageState, type ReviewAppearance } from '../storage/schema';
import { getThemeDefinition } from './themes';

export type InitialLiveSnapshot =
  | { loaded: true; appearance: ReviewAppearance; presetsEnabled: boolean }
  | { loaded: false };

export async function readInitialLiveSnapshot(): Promise<InitialLiveSnapshot | undefined> {
  try {
    const items = await browser.storage.local.get(LIVE_STORAGE_STATE_KEY);
    const raw = items[LIVE_STORAGE_STATE_KEY];
    if (raw === undefined || raw === null) {
      return { loaded: true, appearance: { ...DEFAULT_REVIEW_APPEARANCE }, presetsEnabled: false };
    }
    const parsed = parseStorageState(raw);
    if (!parsed.ok) return { loaded: false };
    return {
      loaded: true,
      appearance: parsed.value.settings.reviewAppearance,
      presetsEnabled: parsed.value.settings.presetsEnabled,
    };
  } catch {
    return undefined;
  }
}

export function startBootCloak(
  snapshotPromise: Promise<InitialLiveSnapshot | undefined>,
  isActiveUrl: () => boolean,
): { finish: () => void } {
  if (!isActiveUrl()) return { finish() {} };
  const root = document.documentElement;
  if (!root) return { finish() {} };

  let finished = false;
  let frame = 0;
  root.setAttribute('data-vacnet-booting', '');

  const style = document.createElement('style');
  style.setAttribute('data-vacnet-boot', '');
  style.textContent = 'html[data-vacnet-booting], html[data-vacnet-booting] * { transition: none !important; }';
  root.append(style);

  const cleanup = () => {
    if (finished) return;
    finished = true;
    window.clearTimeout(timer);
    if (frame) cancelAnimationFrame(frame);
    root.removeAttribute('data-vacnet-booting');
    style.remove();
  };

  const timer = window.setTimeout(cleanup, 400);

  void snapshotPromise.then((snapshot) => {
    if (finished || !snapshot?.loaded) return;
    const { theme, light } = snapshot.appearance;
    const scheme = light ? 'light' : 'dark';
    const overrideBg = theme !== 'native' || light;
    const bgRule = overrideBg
      ? `background: ${getThemeDefinition(theme)[scheme].bg} !important;`
      : '';
    style.textContent =
      `html[data-vacnet-booting], html[data-vacnet-booting] * { transition: none !important; }\n` +
      `html[data-vacnet-booting] { color-scheme: ${scheme}; ${bgRule} }`;
  });

  return {
    finish() {
      if (finished || frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        cleanup();
      });
    },
  };
}
