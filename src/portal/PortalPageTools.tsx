import { createPortal } from 'preact/compat';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { liveCopy } from '../i18n/liveCopy';
import { messages } from '../i18n/messages';
import { useSystemLocale } from '../i18n/systemLocale';
import type { ReviewAppearance } from '../storage/schema';
import type { InitialLiveSnapshot } from './bootAppearance';
import { fitHeaderToolbar, mountSourceLink, observeMaskedNickname } from './headerChrome';
import { LiveGlass } from './LiveGlass';
import { LiveIcon } from './LiveIcon';
import { LiveThemeManager } from './LiveThemeManager';
import { LiveToasts, useToasts } from './LiveToasts';
import { observeNativeTranslation } from './nativeReview';
import { Snowfall } from './Snowfall';
import type { ThemeId } from './themes';
import { useLiveState } from './useLiveState';
import styles from './portal.module.css';
import live from './live.module.css';

export function PortalPageTools({
  header,
  contents,
  toolbarHost,
  themeBar,
  initialSnapshot,
}: {
  header: HTMLElement;
  contents: HTMLElement;
  toolbarHost: HTMLElement;
  themeBar: HTMLElement;
  initialSnapshot?: InitialLiveSnapshot;
}) {
  const locale = useSystemLocale();
  const t = messages[locale];
  const copy = liveCopy[locale];
  const { state, mutate, appearance: view, theme, themeLoaded } = useLiveState(initialSnapshot);
  const [hasAccount, setHasAccount] = useState(() => Boolean(header.querySelector('.right a[href*="/oauth/logout"]')));
  const [popoverOpen, setPopoverOpen] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const { toasts, push: pushToast, dismiss: dismissToast } = useToasts(view.notifications);

  useLayoutEffect(() => observeNativeTranslation(header.ownerDocument, locale), [header, locale]);

  useLayoutEffect(() => {
    if (themeLoaded && !theme.isNative) return mountSourceLink(header, copy.source);
  }, [header, copy.source, themeLoaded, theme.isNative]);

  useLayoutEffect(() => {
    if (!themeLoaded) return;
    toolbarHost.toggleAttribute('data-vacnet-toolbar-active', hasAccount);
    if (theme.isNative) {
      header.after(toolbarHost);
      toolbarHost.setAttribute('data-vacnet-toolbar-original', '');
      return () => {
        toolbarHost.removeAttribute('data-vacnet-toolbar-original');
        toolbarHost.removeAttribute('data-vacnet-toolbar-active');
      };
    }
    if (toolbarHost.parentElement !== header) header.append(toolbarHost);
    if (!hasAccount || !navRef.current) {
      header.removeAttribute('data-vacnet-toolbar-centered');
      return () => {
        toolbarHost.removeAttribute('data-vacnet-toolbar-active');
        header.removeAttribute('data-vacnet-toolbar-centered');
      };
    }
    const stop = fitHeaderToolbar(header, toolbarHost, navRef.current);
    return () => {
      stop();
      toolbarHost.removeAttribute('data-vacnet-toolbar-active');
    };
  }, [header, toolbarHost, hasAccount, themeLoaded, theme.isNative]);

  useEffect(() => {
    const syncAccount = () => setHasAccount(Boolean(header.querySelector('.right a[href*="/oauth/logout"]')));
    syncAccount();
    const observer = new MutationObserver(syncAccount);
    observer.observe(header, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [header]);

  useLayoutEffect(() => {
    if (!themeLoaded || !view.mask || !hasAccount) return;
    return observeMaskedNickname(header, copy.reviewer);
  }, [header, themeLoaded, view.mask, hasAccount, copy.reviewer]);

  useLayoutEffect(() => {
    if (!themeLoaded) return;
    contents.toggleAttribute('data-vacnet-portal-page', !theme.isNative);
    header.toggleAttribute('data-vacnet-portal-header', !theme.isNative);
    contents.setAttribute('data-vacnet-portal-theme', view.theme);
    contents.toggleAttribute('data-vacnet-portal-light', theme.light);
  }, [header, contents, themeLoaded, theme.isNative, view.theme, theme.light]);

  useLayoutEffect(() => () => {
    contents.removeAttribute('data-vacnet-portal-light');
    contents.removeAttribute('data-vacnet-portal-theme');
    contents.removeAttribute('data-vacnet-portal-page');
    header.removeAttribute('data-vacnet-portal-header');
  }, [header, contents]);

  useEffect(() => {
    if (!popoverOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (barRef.current && event.composedPath().includes(barRef.current)) return;
      setPopoverOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      setPopoverOpen(false);
      openerRef.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [popoverOpen]);

  function toggleAppearance(key: keyof Pick<ReviewAppearance, 'mask' | 'notifications' | 'snow'>, nextValue = !view[key]) {
    void mutate({ type: 'update-settings', patch: { reviewAppearance: { [key]: nextValue } } });
  }

  function selectTheme(nextTheme: ThemeId) {
    if (nextTheme === view.theme) return;
    void mutate({ type: 'update-settings', patch: { reviewAppearance: { theme: nextTheme } } });
    pushToast(copy.toastThemeChanged(copy.themeMeta[nextTheme].name));
  }

  function toggleLightMode(nextLight = !view.light) {
    if (nextLight === view.light) return;
    void mutate({ type: 'update-settings', patch: { reviewAppearance: { light: nextLight } } });
    pushToast(copy.toastModeChanged(nextLight ? copy.lightMode : copy.darkMode));
  }

  return <>
    {themeLoaded && view.snow && <Snowfall light={theme.light} />}
    {hasAccount && (
      <div className={styles.portal + ' ' + live.navigation + ' ' + live.toolbar} lang={locale}
        {...theme.attributes}>
        <nav ref={navRef} aria-label={t.tools}>
          {theme.isGlass && <LiveGlass radius={12} />}
          <button type="button" className={live.toolbarButton} aria-label={copy.nickname} title={copy.nicknameHint}
            aria-pressed={view.mask} disabled={!state} onClick={() => toggleAppearance('mask')}>
            <LiveIcon name={view.mask ? 'identityHidden' : 'identity'} />
          </button>
        </nav>
      </div>
    )}

    {createPortal(
      <div ref={barRef} className={styles.portal + ' ' + live.themeBarRoot} lang={locale}
        {...theme.attributes}>
        <div className={live.portalThemeWrap}>
          {popoverOpen && (
            <div className={live.portalThemePopover} role="dialog" aria-label={copy.themes}>
              {theme.isGlass && theme.light && <LiveGlass radius={14} />}
              <header className={live.portalThemePopoverHeader}>
                <h3>{copy.themes}</h3>
                <button type="button" className={live.iconButton + ' ' + live.headerActionButton}
                  aria-label={copy.close} title={copy.close} onClick={() => setPopoverOpen(false)}>
                  <LiveIcon name="close" />
                </button>
              </header>
              <LiveThemeManager
                locale={locale}
                appearance={view}
                compact
                disabled={!state}
                onSelectTheme={selectTheme}
                onToggleLight={(light) => toggleLightMode(light)}
                onToggleSnow={(enabled) => toggleAppearance('snow', enabled)}
                onToggleNotifications={(enabled) => toggleAppearance('notifications', enabled)}
                onTestNotification={() => pushToast(copy.testNotificationMessage, true)}
              />
            </div>
          )}
          <button ref={openerRef} type="button" className={live.footerThemeToggle}
            aria-expanded={popoverOpen} aria-pressed={popoverOpen} disabled={!state}
            onClick={() => setPopoverOpen((open) => !open)}>
            <span>{copy.themes}</span>
          </button>
        </div>
        <LiveToasts
          toasts={toasts}
          locale={locale}
          theme={theme}
          dismissLabel={copy.toastDismiss}
          onDismiss={dismissToast}
        />
      </div>,
      themeBar,
    )}
  </>;
}
