import { render } from 'preact';
import { createShadowRootUi } from 'wxt/utils/content-script-ui/shadow-root';
import { readInitialLiveSnapshot, startBootCloak } from '../src/portal/bootAppearance';
import { isPortalPageUrl, PORTAL_INVITE_URL, PORTAL_WELCOME_URL } from '../src/portal/liveScope';
import { PortalPageTools } from '../src/portal/PortalPageTools';
import portalPagesStyles from '../src/portal/portal-pages.css?inline';
import liveStyles from '../src/portal/live.module.css?inline';
import portalStyles from '../src/portal/portal.module.css?inline';

const shadowStyles = portalStyles + '\n' + liveStyles;
const landmark = '.PageHeader, .PageContents, .footer-container, .review-layout';

interface MountedPortalPage {
  header: HTMLElement;
  contents: HTMLElement;
  footer?: HTMLElement;
}

function findPortalPage(document: Document): MountedPortalPage | null {
  if (document.querySelector('.review-layout')) return null;
  const header = document.querySelector<HTMLElement>('.PageHeader');
  const contents = document.querySelector<HTMLElement>('.PageContents');
  if (!header || !contents) return null;
  const footer = document.querySelector<HTMLElement>('.footer-container') ?? undefined;
  return { header, contents, footer };
}

export default defineContentScript({
  matches: [
    PORTAL_WELCOME_URL,
    `${PORTAL_WELCOME_URL}/`,
    `${PORTAL_INVITE_URL}*`,
  ],
  runAt: 'document_start',
  cssInjectionMode: 'manual',
  main(ctx) {
    const initialSnapshotPromise = readInitialLiveSnapshot();
    const boot = startBootCloak(initialSnapshotPromise, () => isPortalPageUrl(location.href));
    let tracked: MountedPortalPage | null = null;
    let trackedUrl = location.href;
    let dispose: (() => void) | undefined;
    let generation = 0;

    async function followPortalPage() {
      const url = location.href;
      const page = isPortalPageUrl(url) ? findPortalPage(document) : null;
      if (page?.header === tracked?.header
        && page?.contents === tracked?.contents
        && page?.footer === tracked?.footer
        && url === trackedUrl) return;
      tracked = page;
      trackedUrl = url;
      const currentGeneration = ++generation;
      if (!page) {
        dispose?.();
        dispose = undefined;
        return;
      }

      const previousDispose = dispose;
      const { header, contents, footer } = page;
      const lifetime = new AbortController();
      const surfaceContext: typeof ctx = Object.assign(Object.create(ctx), {
        onInvalidated(cleanup: () => void) {
          if (lifetime.signal.aborted) cleanup();
          else lifetime.signal.addEventListener('abort', cleanup, { once: true });
          return () => lifetime.signal.removeEventListener('abort', cleanup);
        },
      });

      const [snapshot, toolbar, themeBar] = await Promise.all([
        initialSnapshotPromise,
        createShadowRootUi(surfaceContext, {
          name: 'vacnet-portal-toolbar',
          position: 'inline',
          css: shadowStyles,
          inheritStyles: true,
          isolateEvents: ['keydown', 'keyup', 'keypress'],
          anchor: header,
          append: 'last',
          onMount() {},
        }),
        createShadowRootUi(surfaceContext, {
          name: 'vacnet-portal-theme-bar',
          position: 'inline',
          css: shadowStyles,
          inheritStyles: true,
          isolateEvents: ['keydown', 'keyup', 'keypress'],
          anchor: footer ?? document.body,
          append: 'last',
          onMount() {},
        }),
      ]).catch((error) => {
        lifetime.abort();
        throw error;
      });

      if (ctx.isInvalid || currentGeneration !== generation || lifetime.signal.aborted || tracked?.header !== header || tracked?.contents !== contents) {
        lifetime.abort();
        return;
      }

      previousDispose?.();
      const style = document.createElement('style');
      style.textContent = portalPagesStyles;
      dispose = () => {
        render(null, toolbar.uiContainer);
        lifetime.abort();
        contents.removeAttribute('data-vacnet-portal-page');
        contents.removeAttribute('data-vacnet-portal-light');
        contents.removeAttribute('data-vacnet-portal-theme');
        header.removeAttribute('data-vacnet-portal-header');
        header.removeAttribute('data-vacnet-toolbar-centered');
        style.remove();
      };
      (document.head ?? document.documentElement).append(style);
      if (snapshot?.loaded) {
        const isNative = snapshot.appearance.theme === 'native';
        contents.toggleAttribute('data-vacnet-portal-page', !isNative);
        header.toggleAttribute('data-vacnet-portal-header', !isNative || !!header.querySelector('.right a[href*="/oauth/logout"]'));
        contents.setAttribute('data-vacnet-portal-theme', snapshot.appearance.theme);
        contents.toggleAttribute('data-vacnet-portal-light', snapshot.appearance.light);
      }
      toolbar.mount();
      themeBar.mount();
      render(<PortalPageTools header={header} contents={contents} toolbarHost={toolbar.shadowHost}
        themeBar={themeBar.uiContainer} initialSnapshot={snapshot} />, toolbar.uiContainer);
      boot.finish();
    }

    const refresh = () => {
      syncObserver();
      void followPortalPage().catch(() => {});
    };

    const observer = new MutationObserver((changes) => {
      for (const { addedNodes, removedNodes } of changes) {
        if ([...addedNodes, ...removedNodes].some((node) =>
          node instanceof Element && (node.matches(landmark) || node.querySelector(landmark)))) {
          refresh();
          break;
        }
      }
    });

    let observing = false;
    function syncObserver() {
      const active = isPortalPageUrl(location.href);
      const root = document.documentElement;
      if (active && !observing && root) {
        observer.observe(root, { childList: true, subtree: true });
        observing = true;
      } else if (!active && observing) {
        observer.disconnect();
        observing = false;
      }
    }

    ctx.addEventListener(window, 'wxt:locationchange', () => ctx.setTimeout(refresh, 0));
    if (document.readyState === 'loading') {
      ctx.addEventListener(document, 'DOMContentLoaded', refresh, { once: true });
    }
    ctx.onInvalidated(() => { observer.disconnect(); dispose?.(); boot.finish(); });
    refresh();
  },
});
