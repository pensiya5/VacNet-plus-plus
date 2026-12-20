import { render } from 'preact';
import { createPortal } from 'preact/compat';
import { createShadowRootUi } from 'wxt/utils/content-script-ui/shadow-root';
import { readInitialLiveSnapshot, startBootCloak } from '../src/portal/bootAppearance';
import { LIVE_REVIEW_URL, SHARED_VIEW_PREFIX, isLiveReviewUrl } from '../src/portal/liveScope';
import { LiveMediaTools } from '../src/portal/LiveMediaTools';
import { LiveReviewAppearance } from '../src/portal/LiveReviewAppearance';
import { signal } from '@preact/signals';
import type { PlayerExtras } from '../src/portal/plugins/pluginPlayer';
import { LiveReviewTools } from '../src/portal/LiveReviewTools';
import hostStyles from '../src/portal/live-site.css?inline';
import liveStyles from '../src/portal/live.module.css?inline';
import portalStyles from '../src/portal/portal.module.css?inline';
import { findNativeReview, keepNativeVerdictsUnlocked, keepNativeWatchedFull, NATIVE_TASK_MARKER, nativeTaskMarker, sameNativeReview, type NativeReview, type PluginPlayerCommand } from '../src/portal/nativeReview';

const landmark = `.PageHeader, .review-layout, video, #submitverdictform, .footer-container, .footer-buttons, ${NATIVE_TASK_MARKER}`;
const shadowStyles = portalStyles + '\n' + liveStyles;
const shadowOptions = { position: 'inline' as const, css: shadowStyles, inheritStyles: true, isolateEvents: ['keydown', 'keyup', 'keypress'] };

export default defineContentScript({
  matches: [`${LIVE_REVIEW_URL}*`, `${SHARED_VIEW_PREFIX}*`],
  runAt: 'document_start',
  cssInjectionMode: 'manual',
  main(ctx) {
    const initialSnapshotPromise = readInitialLiveSnapshot();
    const boot = startBootCloak(initialSnapshotPromise, () => isLiveReviewUrl(location.href));
    let tracked: NativeReview | null = null;
    let trackedUrl = location.href;
    let trackedMarker: string | undefined;
    let dispose: (() => void) | undefined;
    let generation = 0;
    const watchSession = { activeWatchSeconds: 0 };

    async function followReview() {
      const url = location.href;
      const review = isLiveReviewUrl(url) ? findNativeReview(document) : null;
      const marker = review ? nativeTaskMarker(review) : undefined;
      if (sameNativeReview(review, tracked) && url === trackedUrl && marker === trackedMarker) return;
      tracked = review;
      trackedUrl = url;
      trackedMarker = marker;
      const currentGeneration = ++generation;
      if (!review) {
        dispose?.();
        dispose = undefined;
        return;
      }

      const previousDispose = dispose;
      // WXT binds each surface's remove callback to its context. Scope those
      // callbacks to this review so a replaced task can release its DOM.
      const lifetime = new AbortController();
      const surfaceContext: typeof ctx = Object.assign(Object.create(ctx), {
        onInvalidated(cleanup: () => void) {
          if (lifetime.signal.aborted) cleanup();
          else lifetime.signal.addEventListener('abort', cleanup, { once: true });
          return () => lifetime.signal.removeEventListener('abort', cleanup);
        },
      });

      let panelOpen = false;
      let runPlayerCommand: ((command: PluginPlayerCommand) => boolean) | undefined;
      let getUiState: (() => { zoom: 1 | 2; fullscreen: boolean }) | undefined;
      const [snapshot, controls, trigger, toolbar, footer, presets, right, verdictGlass, overlay, reviewCards, repeatCard] = await Promise.all([
        initialSnapshotPromise,
        createShadowRootUi(surfaceContext, {
          name: 'vacnet-live-player',
          ...shadowOptions,
          anchor: review.frame,
          onMount() {},
        }),
        createShadowRootUi(surfaceContext, {
          name: 'vacnet-live-trigger',
          ...shadowOptions,
          anchor: review.frame,
          onMount() {},
        }),
        createShadowRootUi(surfaceContext, {
          name: 'vacnet-live-toolbar', ...shadowOptions, anchor: review.header ?? review.layout,
          append: review.header ? 'last' : 'before',
          onMount() {},
        }),
        createShadowRootUi(surfaceContext, {
          name: 'vacnet-live-tools', ...shadowOptions, anchor: review.footerButtons ?? review.footer ?? review.layout,
          append: review.footer ? 'last' : 'after',
          onMount() {},
        }),
        createShadowRootUi(surfaceContext, {
          name: 'vacnet-live-presets', ...shadowOptions, anchor: review.verdictColumn, append: 'before',
          onMount() {},
        }),
        createShadowRootUi(surfaceContext, {
          name: 'vacnet-live-panel', ...shadowOptions, anchor: review.verdictColumn, append: 'last',
          onMount() {},
        }),
        createShadowRootUi(surfaceContext, {
          name: 'vacnet-live-verdict-glass', ...shadowOptions, css: liveStyles, anchor: review.verdictColumn,
          onMount() {},
        }),
        createShadowRootUi(surfaceContext, {
          name: 'vacnet-live-overlay', ...shadowOptions, anchor: document.body, append: 'last',
          onMount() {},
        }),
        createShadowRootUi(surfaceContext, {
          name: 'vacnet-live-review-cards', ...shadowOptions, anchor: review.verdictColumn, append: 'after',
          onMount() {},
        }),
        createShadowRootUi(surfaceContext, {
          name: 'vacnet-live-repeat', ...shadowOptions, anchor: review.verdictColumn, append: 'last',
          onMount() {},
        }),
      ]).catch((error) => { lifetime.abort(); throw error; });
      if (ctx.isInvalid || currentGeneration !== generation || lifetime.signal.aborted || tracked !== review || !review.video.isConnected) {
        lifetime.abort();
        return;
      }
      previousDispose?.();
      if (!review.viewOnly) {
        keepNativeVerdictsUnlocked(review, lifetime.signal);
        keepNativeWatchedFull(review, lifetime.signal);
      }
      const style = document.createElement('style');
      style.textContent = hostStyles;
      overlay.mount();
      const appearanceRoot = document.createElement('div');
      const reviewOverlayRoot = document.createElement('div');
      overlay.uiContainer.append(appearanceRoot, reviewOverlayRoot);

      (document.head ?? document.documentElement).append(style);

      const surfaces = [toolbar, footer, presets, right, controls, trigger, repeatCard, verdictGlass];
      if (!import.meta.env.FIREFOX) surfaces.push(reviewCards);
      for (const host of review.verdictColumn.querySelectorAll(':scope > vacnet-live-verdict-glass')) {
        if (!host.shadowRoot) host.remove();
      }
      for (const surface of surfaces) surface.mount();

      review.layout.setAttribute('data-vacnet-review', '');
      review.frame.setAttribute('data-vacnet-video', '');
      review.header?.toggleAttribute('data-vacnet-toolbar-positioning', getComputedStyle(review.header).position === 'static');
      review.header?.setAttribute('data-vacnet-header', '');
      if (snapshot?.loaded) {
        review.layout.setAttribute('data-vacnet-theme', snapshot.appearance.theme);
        review.layout.toggleAttribute('data-vacnet-light', snapshot.appearance.light);
        review.layout.toggleAttribute('data-vacnet-presets-on', !review.viewOnly && snapshot.presetsEnabled);
      }

      const pluginExtras = signal<PlayerExtras>();
      const onPanelChange = (open: boolean) => { panelOpen = open; };
      const onBindCommand = (runner: typeof runPlayerCommand) => { runPlayerCommand = runner; };
      const onBindUiState = (getter: typeof getUiState) => { getUiState = getter; };
      const runCommand = (command: PluginPlayerCommand) => runPlayerCommand?.(command) ?? false;
      const getPlayerUiState = () => getUiState?.() ?? { zoom: 1 as const, fullscreen: false };

      dispose = () => {
        render(null, appearanceRoot);
        lifetime.abort();
        review.header?.removeAttribute('data-vacnet-header');
        review.header?.removeAttribute('data-vacnet-toolbar-positioning');
        review.frame.removeAttribute('data-vacnet-video');
        review.layout.removeAttribute('data-vacnet-review');
        review.layout.removeAttribute('data-vacnet-theme');
        review.layout.removeAttribute('data-vacnet-light');
        review.layout.removeAttribute('data-vacnet-presets-on');
        style.remove();
      };

      // One state subscription drives all Shadow DOM surfaces for the lifetime of the task.
      render(<LiveReviewAppearance initialSnapshot={snapshot} renderReview={(liveState, welcome) => <>
        {createPortal(<LiveMediaTools pluginExtras={pluginExtras} review={review} liveState={liveState}
          triggerOverlay={trigger.uiContainer}
          panelOpen={() => panelOpen || welcome.isOpen()} onBindCommand={onBindCommand} onBindUiState={onBindUiState} />, controls.uiContainer)}
        {createPortal(<LiveReviewTools pluginExtras={pluginExtras} review={review} liveState={liveState} watchSession={watchSession}
          toolbar={toolbar.uiContainer} toolbarHost={toolbar.shadowHost} footer={footer.uiContainer}
          overlay={reviewOverlayRoot} verdictGlass={verdictGlass.uiContainer} presetColumn={presets.uiContainer}
          reviewCards={!import.meta.env.FIREFOX ? reviewCards.uiContainer : undefined}
          repeatCard={repeatCard.uiContainer} runPlayerCommand={runCommand} getPlayerUiState={getPlayerUiState}
          onPanelChange={onPanelChange} welcome={welcome} />, right.uiContainer)}
      </>} />, appearanceRoot);
      boot.finish();
    }

    const refresh = () => {
      syncObserver();
      void followReview().catch(() => {});
    };
    const observer = new MutationObserver((changes) => {
      for (const { type, target, addedNodes, removedNodes } of changes) {
        if ((type === 'attributes' && target instanceof Element && target.matches(NATIVE_TASK_MARKER))
          || [...addedNodes, ...removedNodes].some((node) =>
            node instanceof Element && (node.matches(landmark) || node.querySelector(landmark)))) {
          refresh();
          break;
        }
      }
    });
    let observing = false;
    function syncObserver() {
      const active = isLiveReviewUrl(location.href);
      const root = document.documentElement;
      if (active && !observing && root) {
        observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['value'] });
        observing = true;
      } else if (!active && observing) {
        observer.disconnect();
        observing = false;
      }
    }
    // WXT can report a navigation before the browser updates location.href.
    ctx.addEventListener(window, 'wxt:locationchange', () => ctx.setTimeout(refresh, 0));
    if (document.readyState === 'loading') {
      ctx.addEventListener(document, 'DOMContentLoaded', refresh, { once: true });
    }
    ctx.onInvalidated(() => { observer.disconnect(); dispose?.(); boot.finish(); });
    refresh();
  },
});
