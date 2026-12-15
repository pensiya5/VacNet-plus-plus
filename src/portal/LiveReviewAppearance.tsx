import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { isWelcomeState, WELCOME_STORAGE_KEY, type WelcomeReason } from '../domain/welcomeTrigger';
import { useSystemLocale } from '../i18n/systemLocale';
import { listenStorageChanges, sendRuntimeMessage } from './browserReview';
import type { InitialLiveSnapshot } from './bootAppearance';
import { LiveWelcomeOverlay } from './LiveWelcomeOverlay';
import { Snowfall } from './Snowfall';
import { useLiveState, type LiveState } from './useLiveState';
import { WELCOME_CHANNEL } from './welcomeProtocol';
import styles from './portal.module.css';
import live from './live.module.css';

type WelcomeSession = { reason: WelcomeReason; autoDismiss: boolean };
export interface ReviewWelcomeControls {
  isOpen: () => boolean;
  open: () => void;
}

export function LiveReviewAppearance({
  initialSnapshot,
  renderReview,
}: {
  initialSnapshot?: InitialLiveSnapshot;
  renderReview: (liveState: LiveState, welcome: ReviewWelcomeControls) => ComponentChildren;
}) {
  const locale = useSystemLocale();
  const liveState = useLiveState(initialSnapshot);
  const { state, appearance, theme, mutate } = liveState;
  const playerFit = state?.settings.player.fit ?? 'contain';
  const [session, setSession] = useState<WelcomeSession | null>(null);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const [presetsPending, setPresetsPending] = useState(false);

  useEffect(() => {
    let active = true;
    void sendRuntimeMessage<{ ok?: boolean; value?: unknown }>({ channel: WELCOME_CHANNEL, type: 'get-status' })
      .then((response) => {
        if (active && response?.ok === true && isWelcomeState(response.value) && response.value.pending) {
          const reason = response.value.reason ?? 'install';
          setSession((current) => current ?? { reason, autoDismiss: true });
        }
      });

    const stop = listenStorageChanges((changes, area) => {
      if (area !== 'local' || !changes[WELCOME_STORAGE_KEY]) return;
      const next = changes[WELCOME_STORAGE_KEY].newValue;
      if (!isWelcomeState(next)) return;
      setSession((current) => next.pending
        ? current ?? { reason: next.reason ?? 'install', autoDismiss: true }
        : current?.autoDismiss ? null : current);
    });
    return () => { active = false; stop(); };
  }, []);

  const setAppearance = (patch: Partial<typeof appearance>) =>
    void mutate({ type: 'update-settings', patch: { reviewAppearance: patch } });
  const selectTheme = (theme: typeof appearance.theme) => setAppearance({ theme });

  async function togglePresets() {
    if (!state || presetsPending) return;
    setPresetsPending(true);
    await mutate({ type: 'update-settings', patch: { presetsEnabled: !state.settings.presetsEnabled } });
    setPresetsPending(false);
  }

  function closeWelcome() {
    setSession(null);
    if (session?.autoDismiss) void sendRuntimeMessage({ channel: WELCOME_CHANNEL, type: 'dismiss' });
  }

  const welcome = state && session ? (
    <div className={styles.portal + ' ' + live.overlayRoot} lang={locale}
      {...theme.attributes}>
      <LiveWelcomeOverlay locale={locale} reason={session.reason} appearance={appearance}
        presetsEnabled={state.settings.presetsEnabled} presetsPending={presetsPending} playerFit={playerFit}
        onSelectTheme={selectTheme} onToggleLight={(light) => setAppearance({ light })}
        onTogglePresets={() => void togglePresets()}
        onToggleAppearance={(key) => setAppearance({ [key]: !appearance[key] })}
        onToggleStretch={() => void mutate({
          type: 'update-settings', patch: { player: { fit: playerFit === 'fill' ? 'contain' : 'fill' } },
        })}
        onClose={closeWelcome} />
    </div>
  ) : null;

  return <>
    {renderReview(liveState, {
      isOpen: () => sessionRef.current !== null,
      open: () => setSession({ reason: 'install', autoDismiss: false }),
    })}
    {welcome}
    {liveState.themeLoaded && appearance.snow && <Snowfall light={theme.light} />}
  </>;
}
