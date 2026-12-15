import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { WelcomeReason } from '../domain/welcomeTrigger';
import { liveCopy } from '../i18n/liveCopy';
import { messages, type Locale } from '../i18n/messages';
import type { PlayerPreferences } from '../player/playerState';
import type { ReviewAppearance } from '../storage/schema';
import { LiveIcon } from './LiveIcon';
import { AppearanceModeControl, ThemePresetList } from './LiveThemeManager';
import { useModalFocus } from './useModalFocus';
import type { ThemeId } from './themes';
import live from './live.module.css';
import styles from './portal.module.css';

export interface LiveWelcomeOverlayProps {
  locale: Locale;
  reason: WelcomeReason;
  appearance: ReviewAppearance;
  presetsEnabled: boolean;
  playerFit: PlayerPreferences['fit'];
  presetsPending?: boolean;
  onSelectTheme: (theme: ThemeId) => void;
  onToggleLight: (light: boolean) => void;
  onTogglePresets: () => void;
  onToggleAppearance: (key: 'mask' | 'repeat' | 'pinned' | 'notifications') => void;
  onToggleStretch: () => void;
  onClose: () => void;
}

export function LiveWelcomeOverlay({
  locale,
  reason,
  appearance,
  presetsEnabled,
  playerFit,
  presetsPending = false,
  onSelectTheme,
  onToggleLight,
  onTogglePresets,
  onToggleAppearance,
  onToggleStretch,
  onClose,
}: LiveWelcomeOverlayProps) {
  const t = messages[locale];
  const copy = liveCopy[locale];
  const titleId = useId();
  const [closing, setClosing] = useState(false);
  const modalRef = useModalFocus();
  const closeTimerRef = useRef<number | undefined>(undefined);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const requestClose = useCallback(() => {
    if (closing) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      onCloseRef.current();
      return;
    }
    setClosing(true);
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = undefined;
      onCloseRef.current();
    }, 180);
  }, [closing]);

  useEffect(() => () => {
    if (closeTimerRef.current !== undefined) window.clearTimeout(closeTimerRef.current);
  }, []);

  // Handle Escape as soon as useModalFocus moves focus into the dialog.
  useLayoutEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      requestClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [requestClose]);

  const featureToggles: ReadonlyArray<{
    key: string;
    label: string;
    hint: string;
    enabled: boolean;
    disabled?: boolean;
    onToggle: () => void;
  }> = [
    {
      key: 'presets',
      label: t.presets,
      hint: copy.presetsHint,
      enabled: presetsEnabled,
      disabled: presetsPending,
      onToggle: onTogglePresets,
    },
    {
      key: 'mask',
      label: copy.nickname,
      hint: copy.nicknameHint,
      enabled: appearance.mask,
      onToggle: () => onToggleAppearance('mask'),
    },
    {
      key: 'repeat',
      label: copy.repeat,
      hint: copy.repeatHint,
      enabled: appearance.repeat,
      onToggle: () => onToggleAppearance('repeat'),
    },
    {
      key: 'pinned',
      label: copy.pin,
      hint: copy.pinHint,
      enabled: appearance.pinned,
      onToggle: () => onToggleAppearance('pinned'),
    },
    {
      key: 'stretch',
      label: copy.stretch,
      hint: copy.stretchHint,
      enabled: playerFit === 'fill',
      onToggle: onToggleStretch,
    },
    {
      key: 'notifications',
      label: copy.inPageNotifications,
      hint: copy.inPageNotificationsDesc,
      enabled: appearance.notifications,
      onToggle: () => onToggleAppearance('notifications'),
    },
  ];

  return (
    <div
      className={live.welcomeBackdrop}
      data-closing={closing ? 'true' : undefined}
      onClick={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <section
        ref={modalRef}
        className={live.welcomeModal}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header className={live.welcomeHeader}>
          <div className={live.welcomeHeaderCopy}>
            <span className={live.welcomeBadge}>{copy.welcomeBadge}</span>
            <h2 id={titleId}>{reason === 'upgrade' ? copy.welcomeTitleUpgrade : copy.welcomeTitleInstall}</h2>
            <p>{copy.welcomeSubtitle}</p>
          </div>
          <button
            type="button"
            className={live.iconButton + ' ' + live.headerActionButton}
            aria-label={copy.welcomeClose}
            title={copy.welcomeClose}
            onClick={requestClose}
          >
            <LiveIcon name="close" />
          </button>
        </header>

        <div className={live.welcomeBody}>
          <section className={live.welcomeSection}>
            <div className={live.welcomeSectionHeader}>
              <h3>{copy.welcomeThemesHeading}</h3>
              <AppearanceModeControl
                locale={locale}
                appearance={appearance}
                onToggleLight={onToggleLight}
              />
            </div>
            <ThemePresetList
              locale={locale}
              activeTheme={appearance.theme}
              light={appearance.light}
              gridClassName={live.welcomeThemesGrid}
              onSelectTheme={onSelectTheme}
            />
          </section>

          <section className={live.welcomeSection}>
            <div className={live.welcomeSectionHeader}>
              <h3>{copy.welcomeFeaturesHeading}</h3>
            </div>
            <div className={live.welcomeFeaturesGrid}>
              {featureToggles.map((item) => (
                <div key={item.key} className={live.welcomeFeatureCard} data-enabled={item.enabled ? 'true' : undefined}>
                  <div className={live.welcomeFeatureCopy}>
                    <strong>{item.label}</strong>
                    <span>{item.hint}</span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    className={live.pluginSwitch}
                    aria-label={item.label}
                    aria-checked={item.enabled}
                    disabled={item.disabled}
                    onClick={item.onToggle}
                  />
                </div>
              ))}
            </div>
          </section>
        </div>

        <footer className={live.welcomeFooter}>
          <span className={live.welcomeFooterNote}>{copy.welcomeFooterNote}</span>
          <button
            type="button"
            className={styles.primary + ' ' + live.welcomeStartBtn}
            onClick={requestClose}
          >
            {copy.welcomeStart}
          </button>
        </footer>
      </section>
    </div>
  );
}
