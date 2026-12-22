import type { Ref } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { liveCopy } from '../i18n/liveCopy';
import { messages, type Locale } from '../i18n/messages';
import { chromeStore, firefoxStore } from '../storeLinks';
import { readExtensionVersion, sendRuntimeMessage } from './browserReview';
import { LiveGlass } from './LiveGlass';
import { LiveIcon } from './LiveIcon';
import { RELEASES_PAGE_URL, UPDATE_CHECK_CHANNEL, type UpdateCheckStatus } from './updateChecker';
import type { LiveState } from './useLiveState';
import live from './live.module.css';
import styles from './portal.module.css';

const store = import.meta.env.FIREFOX ? firefoxStore : chromeStore;

export function LiveUpdates({ locale, liveState, containerRef, open, onToggle }: {
  locale: Locale;
  liveState: LiveState;
  containerRef: Ref<HTMLDivElement>;
  open: boolean;
  onToggle: (button: HTMLButtonElement) => void;
}) {
  const { theme } = liveState;
  const copy = liveCopy[locale];
  const t = messages[locale];
  const version = readExtensionVersion();
  const [updateStatus, setUpdateStatus] = useState<UpdateCheckStatus>();
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [manualCheckFailed, setManualCheckFailed] = useState(false);

  useEffect(() => {
    let active = true;
    void sendRuntimeMessage<{ ok?: boolean; value?: UpdateCheckStatus }>({ channel: UPDATE_CHECK_CHANNEL, type: 'get-status' })
      .then((response) => {
        if (active && response?.ok === true && response.value) setUpdateStatus(response.value);
      });
    return () => { active = false; };
  }, []);

  async function checkUpdatesNow() {
    if (checkingUpdates) return;
    setCheckingUpdates(true);
    setManualCheckFailed(false);
    try {
      const response = await sendRuntimeMessage<{ ok?: boolean; value?: UpdateCheckStatus }>({
        channel: UPDATE_CHECK_CHANNEL,
        type: 'check-now',
      });
      if (response?.ok === true && response.value) {
        const status = response.value;
        setUpdateStatus(status);
        if (status.checkFailed) setManualCheckFailed(true);
      } else {
        setManualCheckFailed(true);
      }
    } finally {
      setCheckingUpdates(false);
    }
  }

  return (
    <div ref={containerRef} className={live.updatesContainer}>
      {open && (
        <div className={live.updatesPopover} role="dialog" aria-label={copy.updatesTitle}>
          {theme.isGlass && theme.light && <LiveGlass radius={12} />}
          <h3>{copy.updatesTitle}</h3>
          <p className={styles.muted}>{copy.updatesInstalled(version)}</p>
          {updateStatus?.hasUpdate && updateStatus.latestVersion ? (
            <p className={live.updateAvailableText}>{copy.updateAvailable(updateStatus.latestVersion)}</p>
          ) : manualCheckFailed ? (
            <p className={styles.error} role="alert">{copy.updateCheckFailed}</p>
          ) : updateStatus?.checkedAt && !updateStatus.checkFailed ? (
            <p className={styles.muted}>{copy.updatesUpToDate}</p>
          ) : (
            <p className={styles.muted}>{copy.updatesNote}</p>
          )}
          <div className={live.updatesActions}>
            <button type="button" className={styles.quiet + ' ' + live.outlineButton + ' ' + live.updatesCheckButton}
              disabled={checkingUpdates} onClick={() => void checkUpdatesNow()}>
              {checkingUpdates ? t.checkingUpdates : copy.checkUpdatesNow}
            </button>
            <a className={live.updatesButton} href={store.url} target="_blank" rel="noopener noreferrer">
              {store.name}
              <LiveIcon name="external" />
            </a>
          </div>
          <a className={live.releasesLink} href={updateStatus?.releaseUrl ?? RELEASES_PAGE_URL} target="_blank" rel="noopener noreferrer">
            <LiveIcon name="source" />
            {copy.updatesReleases}
          </a>
        </div>
      )}
      <button type="button" className={live.updatesToggle} aria-label={copy.updates} title={copy.updates}
        data-has-update={updateStatus?.hasUpdate ? 'true' : undefined}
        aria-expanded={open} onClick={(event) => onToggle(event.currentTarget)}>
        <LiveIcon name="update" />
      </button>
    </div>
  );
}
