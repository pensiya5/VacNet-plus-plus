import { useEffect, useRef, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { LIVE_STORAGE_STATE_KEY } from '../storage/repository';
import { DEFAULT_REVIEW_APPEARANCE, parseStorageState, type ReviewAppearance, type StorageState } from '../storage/schema';
import type { InitialLiveSnapshot } from './bootAppearance';
import { listenStorageChanges, requestLiveReview } from './browserReview';
import type { LiveCommand } from './reviewProtocol';
import { resolveTheme } from './themes';

export type LiveState = ReturnType<typeof useLiveState>;

export function loadLiveState() {
  return requestLiveReview<StorageState>({ type: 'load-state' });
}

export function useLiveState(initial?: InitialLiveSnapshot) {
  const [state, setState] = useState<StorageState>();
  const [savedAppearance, setSavedAppearance] = useState<ReviewAppearance | undefined>(
    () => (initial?.loaded ? initial.appearance : undefined),
  );
  const [savedPresetsEnabled, setSavedPresetsEnabled] = useState<boolean | undefined>(
    () => (initial?.loaded ? initial.presetsEnabled : undefined),
  );
  const [initialResolved] = useState(() => Boolean(initial?.loaded));
  const [storageError, setStorageError] = useState(false);
  const [backupError, setBackupError] = useState(false);
  const mounted = useRef(false);
  const storageRevision = useRef(0);
  useEffect(() => {
    mounted.current = true;
    const loadingRevision = storageRevision.current;
    let loading = true;
    // Apply saved colors/presets immediately without waiting on the background service.
    // Only the background response enables review controls.
    if (!initial) {
      void browser.storage.local.get(LIVE_STORAGE_STATE_KEY).then((items) => {
        if (!loading || loadingRevision !== storageRevision.current) return;
        const parsed = parseStorageState(items[LIVE_STORAGE_STATE_KEY]);
        if (parsed.ok) {
          setSavedAppearance(parsed.value.settings.reviewAppearance);
          setSavedPresetsEnabled(parsed.value.settings.presetsEnabled);
        }
      }).catch(() => {});
    }
    const onChanged: Parameters<typeof browser.storage.onChanged.addListener>[0] = (changes, area) => {
      if (area !== 'local' || !changes[LIVE_STORAGE_STATE_KEY]) return;
      const parsed = parseStorageState(changes[LIVE_STORAGE_STATE_KEY].newValue);
      if (parsed.ok) {
        storageRevision.current += 1;
        setState(parsed.value);
        setStorageError(false);
        setBackupError(false);
      }
    };
    const stopListening = listenStorageChanges(onChanged);
    void loadLiveState().then((result) => {
      loading = false;
      if (!mounted.current || loadingRevision !== storageRevision.current) return;
      if (result.ok) setState(result.value);
      else setStorageError(true);
    });
    return () => {
      loading = false;
      mounted.current = false;
      stopListening();
    };
  }, [initial]);
  async function mutate(command: LiveCommand) {
    const revision = storageRevision.current;
    const result = await requestLiveReview<StorageState>(command);
    if (mounted.current) {
      if (result.ok) {
        setStorageError(false);
        setBackupError(false);
        if (revision === storageRevision.current) setState(result.value);
      } else if ((command.type === 'import-backup' || command.type === 'merge-history') && result.error === 'invalid-import') {
        setBackupError(true);
      } else if (result.error !== 'invalid-preset') {
        setStorageError(true);
      }
    }
    return result.ok;
  }
  const appearance = state?.settings.reviewAppearance ?? savedAppearance ?? DEFAULT_REVIEW_APPEARANCE;
  const themeLoaded = state !== undefined || savedAppearance !== undefined || initialResolved || storageError;
  return {
    state, appearance, savedPresetsEnabled, theme: resolveTheme(appearance), themeLoaded, storageError, backupError,
    clearBackupError: () => setBackupError(false), mutate,
  };
}
