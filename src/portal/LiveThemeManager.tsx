import type { CSSProperties } from 'preact';
import { liveCopy } from '../i18n/liveCopy';
import type { Locale } from '../i18n/messages';
import type { ReviewAppearance } from '../storage/schema';
import { LiveIcon } from './LiveIcon';
import { DEFAULT_THEME_ID, THEME_CATALOG, type ThemeId } from './themes';
import live from './live.module.css';
import styles from './portal.module.css';

export function AppearanceModeControl({
  locale,
  appearance,
  disabled = false,
  onToggleLight,
}: {
  locale: Locale;
  appearance: ReviewAppearance;
  disabled?: boolean;
  onToggleLight: (light: boolean) => void;
}) {
  const copy = liveCopy[locale];
  const { light } = appearance;
  return (
    <div className={live.modeSegmented} role="group" aria-label={copy.appearanceMode}>
      <button
        type="button"
        className={live.modeButton}
        aria-pressed={!light}
        disabled={disabled}
        onClick={() => onToggleLight(false)}
      >
        <LiveIcon name="moon" />
        <span>{copy.darkMode}</span>
      </button>
      <button
        type="button"
        className={live.modeButton}
        aria-pressed={light}
        disabled={disabled}
        onClick={() => onToggleLight(true)}
      >
        <LiveIcon name="theme" />
        <span>{copy.lightMode}</span>
      </button>
    </div>
  );
}

export function ThemePresetList({
  locale,
  activeTheme,
  light,
  disabled = false,
  gridClassName,
  onSelectTheme,
}: {
  locale: Locale;
  activeTheme: ThemeId;
  light: boolean;
  disabled?: boolean;
  gridClassName?: string;
  onSelectTheme: (theme: ThemeId) => void;
}) {
  const copy = liveCopy[locale];
  return (
    <div className={gridClassName ?? live.themeGrid} role="group" aria-label={copy.themeSectionTitle}>
      {THEME_CATALOG.map((item) => {
        const swatch = light ? item.light : item.dark;
        const meta = copy.themeMeta[item.id];
        const selected = activeTheme === item.id;
        const swatchStyle = {
          '--swatch-bg': swatch.bg,
          '--swatch-surface': swatch.surface,
          '--swatch-border': swatch.border,
          '--swatch-accent': swatch.accent,
        } as unknown as CSSProperties;

        return (
          <button
            key={item.id}
            type="button"
            className={live.themeCard}
            aria-pressed={selected}
            disabled={disabled}
            onClick={() => onSelectTheme(item.id)}
          >
            <span
              className={live.themeSwatch}
              style={swatchStyle}
              data-glass={item.isGlass ? 'true' : undefined}
              aria-hidden="true"
            >
              <span className={live.themeSwatchFrame} />
              <span className={live.themeSwatchPanel} />
            </span>
            <span className={live.themeCardMeta}>
              <span className={live.themeCardTitleRow}>
                <strong>{meta.name}</strong>
                {item.id === DEFAULT_THEME_ID && (
                  <span className={live.themeBadge}>{copy.defaultBadge}</span>
                )}
              </span>
              <span>{meta.tagline}</span>
            </span>
            <span className={live.themeCheck} aria-hidden="true">
              <LiveIcon name="check" />
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function LiveThemeManager({
  locale,
  appearance,
  compact = false,
  disabled = false,
  onSelectTheme,
  onToggleLight,
  onToggleSnow,
  onToggleNotifications,
  onTestNotification,
  onOpenWelcome,
}: {
  locale: Locale;
  appearance: ReviewAppearance;
  compact?: boolean;
  disabled?: boolean;
  onSelectTheme: (theme: ThemeId) => void;
  onToggleLight: (light: boolean) => void;
  onToggleSnow: (enabled: boolean) => void;
  onToggleNotifications?: (enabled: boolean) => void;
  onTestNotification?: () => void;
  onOpenWelcome?: () => void;
}) {
  const copy = liveCopy[locale];

  return (
    <div className={live.themeManager}>
      <section className={live.sections}>
        <h3>{copy.appearanceMode}</h3>
        <AppearanceModeControl
          locale={locale}
          appearance={appearance}
          disabled={disabled}
          onToggleLight={onToggleLight}
        />
        <label className={live.snowToggle}>
          <LiveIcon name="snow" />
          {copy.snow}
          <button type="button" className={live.pluginSwitch} role="switch"
            aria-checked={appearance.snow} disabled={disabled}
            onClick={() => onToggleSnow(!appearance.snow)} />
        </label>
      </section>

      <section className={live.sections}>
        <h3>{copy.themeSectionTitle}</h3>
        <ThemePresetList
          locale={locale}
          activeTheme={appearance.theme}
          light={appearance.light}
          disabled={disabled}
          onSelectTheme={onSelectTheme}
        />
      </section>

      <section className={live.sections}>
        <h3>{copy.notificationsSectionTitle}</h3>
        <div className={live.notifyCard}>
          {onToggleNotifications && (
            <div className={live.notifyRow}>
              <div className={live.notifyCopy}>
                <strong>{copy.inPageNotifications}</strong>
                {!compact && <span>{copy.inPageNotificationsDesc}</span>}
              </div>
              <button
                type="button"
                role="switch"
                className={live.pluginSwitch}
                aria-label={copy.inPageNotifications}
                aria-checked={appearance.notifications}
                disabled={disabled}
                onClick={() => onToggleNotifications(!appearance.notifications)}
              />
            </div>
          )}
          {onTestNotification && (
            <div className={live.notifyActions}>
              <button
                type="button"
                className={styles.quiet + ' ' + live.outlineButton}
                disabled={disabled}
                onClick={onTestNotification}
              >
                {copy.testNotification}
              </button>
            </div>
          )}
          <div className={live.notifySubcard}>
            <div className={live.notifySubcardHeader}>
              <strong>{copy.clipAlertsTitle}</strong>
              <span className={live.comingSoonBadge}>{copy.comingSoon}</span>
            </div>
            <p>{copy.clipAlertsDesc}</p>
          </div>
        </div>
      </section>

      {onOpenWelcome && (
        <button
          type="button"
          className={styles.quiet + ' ' + live.outlineButton}
          disabled={disabled}
          onClick={onOpenWelcome}
        >
          {copy.reopenWelcome}
        </button>
      )}
    </div>
  );
}
