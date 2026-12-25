import { createPortal } from 'preact/compat';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { publicReplayUrl, rangeKey } from '../domain/clipMetadata';
import { computeClipDeduplication, computeClipNovelty, sameSegment } from '../domain/history';
import type { TaskFormat } from '../domain/task';
import type { VerdictAnswer, VerdictPreset } from '../domain/verdict';
import { storeCopy } from '../i18n/storeCopy';
import { liveCopy } from '../i18n/liveCopy';
import { messages, verdictGroupLabel, verdictLabel } from '../i18n/messages';
import { useSystemLocale } from '../i18n/systemLocale';
import type { ReviewAppearance } from '../storage/schema';
import { requestLiveReview } from './browserReview';
import { fitHeaderToolbar, observeMaskedNickname } from './headerChrome';
import { DailyGoal, useGoal } from './plugins/DailyGoal';
import { HistoryPanel } from './HistoryPanel';
import { LiveGlass } from './LiveGlass';
import { LiveIcon } from './LiveIcon';
import { LiveMetrics } from './LiveMetrics';
import type { ReviewWelcomeControls } from './LiveReviewAppearance';
import { LiveReviewChrome, readHistoryMetadata } from './LiveReviewChrome';
import { LiveStatistics } from './LiveStatistics';
import { LiveThemeManager } from './LiveThemeManager';
import { LiveToasts, useToasts } from './LiveToasts';
import { LiveUpdates } from './LiveUpdates';
import {
  applyNativePreset, displayMediaUrl, isCurrentNativeReview, localFingerprint, mediaIdentity,
  NATIVE_MARKER_SELECTOR, nativeTaskMarker, nativeVerdictFields, observeNativeTranslation, observeWatchTime,
  readNativeInstructions, readNativeSubmissionTick, selectedNativeVerdict, selectNativeUnclear,
  siteDialogIsOpen, siteModalIsOpen,
  type NativeReview, type PluginPlayerCommand,
} from './nativeReview';
import { LivePluginDrafts } from './plugins/LivePluginDrafts';
import { PluginCards } from './plugins/PluginCards';
import { goalPlacementField } from './plugins/storePackages';
import { buildClipEventPayload, createPluginHost, type PluginRuntimeSnapshot } from './plugins/pluginHost';
import type { PluginDeduplicationStatus } from './plugins/pluginTypes';
import { PresetModal } from './PresetModal';
import { getReviewShortcut } from './shortcuts';
import type { ThemeId } from './themes';
import { useDecisionTime } from './useDecisionTime';
import { loadLiveState, type LiveState } from './useLiveState';
import { useWebmClipTimestamp } from './webmClipDate';
import styles from './portal.module.css';
import live from './live.module.css';

type LivePanel = 'history' | 'statistics' | 'metrics' | 'plugins' | 'themes';
type ToolbarPopover = 'instructions' | 'hotkeys' | 'updates';
type PresetModalState = { mode: 'create' } | { mode: 'edit'; preset: VerdictPreset };
type BooleanAppearanceKey = Exclude<keyof ReviewAppearance, 'theme'>;

function focusPanelControl(element: HTMLElement | null, block: ScrollLogicalPosition = 'nearest', spaceBelow = 0) {
  if (!element) return;
  element.focus({ preventScroll: true });
  const bounds = element.getBoundingClientRect();
  if (bounds.top < 0 || bounds.bottom + spaceBelow > element.ownerDocument.documentElement.clientHeight) {
    element.scrollIntoView({ block, inline: 'nearest' });
  }
}

export function LiveReviewTools({
  pluginExtras,
  review,
  watchSession,
  toolbar,
  footer,
  overlay,
  verdictGlass,
  presetColumn,
  reviewCards,
  repeatCard,
  runPlayerCommand,
  getPlayerUiState,
  onModalChange,
  welcome,
  liveState,
  toolbarHost,
}: {
  review: NativeReview;
  pluginExtras?: import('@preact/signals').Signal<import('./plugins/pluginPlayer').PlayerExtras | undefined>;
  watchSession: { activeWatchSeconds: number };
  toolbar: HTMLElement;
  footer: HTMLElement;
  overlay: HTMLElement;
  verdictGlass?: HTMLElement;
  presetColumn: HTMLElement;
  reviewCards?: HTMLElement;
  repeatCard?: HTMLElement;
  runPlayerCommand?: (command: PluginPlayerCommand) => boolean;
  getPlayerUiState?: () => { zoom: 1 | 2; fullscreen: boolean };
  onModalChange: (open: boolean) => void;
  welcome: ReviewWelcomeControls;
  liveState: LiveState;
  toolbarHost: HTMLElement;
}) {
  const locale = useSystemLocale();
  const t = messages[locale];
  const copy = liveCopy[locale];
  const { state, storageError, backupError, clearBackupError, mutate, appearance: view, theme, themeLoaded } = liveState;
  const playerFit = state?.settings.player.fit ?? 'contain';
  const [panel, setPanel] = useState<LivePanel>();
  const [popover, setPopover] = useState<ToolbarPopover>();
  const [presetModal, setPresetModal] = useState<PresetModalState>();
  const { toasts, push: pushToast, dismiss: dismissToast } = useToasts(view.notifications);
  const [streaming, setStreaming] = useState(false);
  const blockedRef = useRef({ modal: false, panel: false });
  blockedRef.current = { modal: Boolean(presetModal || welcome.isOpen()), panel: Boolean(panel || popover) };
  const [panelMotion, setPanelMotion] = useState(false);
  const [pendingPresetSetting, setPendingPresetSetting] = useState<boolean>();
  const [notice, setNotice] = useState<'locked' | 'ready'>();
  const [instructions, setInstructions] = useState(() => readNativeInstructions(review));
  const [header, setHeader] = useState<HTMLSpanElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const popoverOpener = useRef<HTMLElement | null>(null);
  const modalOpener = useRef<HTMLElement | null>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const updatesRef = useRef<HTMLDivElement>(null);
  const presetRequest = useRef(0);
  const watch = useRef<() => number>(() => 0);
  const reviewLifetime = useRef<AbortSignal | undefined>(undefined);
  const binding = useRef({ url: location.href, marker: nativeTaskMarker(review) });
  const [verdictRevision, refresh] = useState(0);
  const [clipFingerprints, setClipFingerprints] = useState<{ resolved: boolean; taskId?: string; videoId?: string }>({ resolved: false });
  const [mediaRevision, setMediaRevision] = useState(0);
  const [detailsRevision, setDetailsRevision] = useState(0);
  const [pluginSnapshot, setPluginSnapshot] = useState<PluginRuntimeSnapshot>({
    logs: [], statuses: {}, metricsCards: [], statisticsCards: [], reviewCards: [], settingSchemas: {}, settingValues: {},
  });
  const goal = useGoal(state, locale, pushToast, review.viewOnly ? undefined : pluginSnapshot.dailyGoal);
  const belowVerdict = pluginSnapshot.settingValues['daily-goal']?.['below-verdict'] === true;
  const reviewGoal = belowVerdict ? goal : undefined;
  const statisticsGoal = belowVerdict ? undefined : goal;
  const showReviewCards = !panel && !!reviewCards && (!!reviewGoal || pluginSnapshot.reviewCards.length > 0);
  const allowSyntheticConfirm = useRef(false);
  const allowSyntheticBadClip = useRef(false);
  const internalVerdictChange = useRef(false);
  const autoAppliedTaskKey = useRef<string | undefined>(undefined);
  const notifyRef = useRef(pushToast);
  notifyRef.current = pushToast;
  const localeRef = useRef({
    locale,
    duplicate: storeCopy(locale).duplicate,
    goalPlacement: goalPlacementField(locale),
  });
  localeRef.current = {
    locale,
    duplicate: storeCopy(locale).duplicate,
    goalPlacement: goalPlacementField(locale),
  };
  const pluginHostRef = useRef<ReturnType<typeof createPluginHost> | undefined>(undefined);
  const lastClipEmitKeyRef = useRef<string | undefined>(undefined);
  const lastVerdictKeyRef = useRef<string | undefined>(undefined);
  const stateRef = useRef(state);
  stateRef.current = state;
  const getPlayerUiStateRef = useRef(getPlayerUiState);
  getPlayerUiStateRef.current = getPlayerUiState;
  const runPlayerCommandRef = useRef(runPlayerCommand);
  runPlayerCommandRef.current = runPlayerCommand;
  const applyAnswersRef = useRef<(format: TaskFormat, answers: readonly VerdictAnswer[], instant?: boolean) => boolean>(() => false);
  const triggerConfirmRef = useRef<() => boolean>(() => false);
  const triggerBadClipRef = useRef<() => boolean>(() => false);
  const native = review.viewOnly ? null : nativeVerdictFields(review.verdictColumn);
  const compactLegacy = native?.format === 'legacy';
  const presetsEnabled = !review.viewOnly && (pendingPresetSetting ?? state?.settings.presetsEnabled ?? liveState.savedPresetsEnabled ?? false);
  const presetsEnabledRef = useRef(presetsEnabled);
  presetsEnabledRef.current = presetsEnabled;
  const { publishedTaskId, publishedVideoId, range, matchId: publishedMatchId } = readHistoryMetadata(review.layout.ownerDocument, displayMediaUrl(review.video));
  const repeatId = clipFingerprints.videoId;
  const currentRepeatTaskKey = repeatId ? `${binding.current.marker ?? ''}|${repeatId}${rangeKey(range)}` : undefined;
  const currentRepeatTaskKeyRef = useRef(currentRepeatTaskKey);
  currentRepeatTaskKeyRef.current = currentRepeatTaskKey;
  const clipIdentity = {
    taskId: clipFingerprints.taskId,
    publishedTaskId, publishedVideoId, range,
    videoId: clipFingerprints.videoId,
    matchId: publishedMatchId,
  };
  const clipDeduplication: PluginDeduplicationStatus = state && clipFingerprints.resolved
    ? computeClipDeduplication(state.history, clipIdentity)
    : null;
  const clipNovelty = state && clipFingerprints.resolved
    ? computeClipNovelty(state.history, clipIdentity)
    : undefined;
  const clipDeduplicationRef = useRef<PluginDeduplicationStatus>(clipDeduplication);
  clipDeduplicationRef.current = clipDeduplication;
  const decisionSeconds = useDecisionTime(review, locale);
  const webmDate = useWebmClipTimestamp(review.video);

  useEffect(() => {
    let active = true;
    lastClipEmitKeyRef.current = undefined;
    const host = createPluginHost({
      getLocale: () => localeRef.current.locale,
      review,
      blocked: (tool) => blockedRef.current.modal || (tool !== 'hold-slow-motion' && blockedRef.current.panel),
      onStream: value => { if (active) setStreaming(value); },
      getDuplicate: () => localeRef.current.duplicate,
      getGoalPlacement: () => localeRef.current.goalPlacement,
      getWatch: () => ({ watchSeconds: watch.current(), sessionSeconds: watchSession.activeWatchSeconds + watch.current() }),
      publish: extras => { if (pluginExtras) pluginExtras.value = extras; },
      notify: text => notifyRef.current(text),
      getHistory: () => stateRef.current?.history ?? [],
      getPlayerUiState: () => getPlayerUiStateRef.current?.() ?? { zoom: 1, fullscreen: false },
      runPlayerCommand: (command) => runPlayerCommandRef.current?.(command) ?? false,
      applyReviewVerdicts: (format, answers, submit) => applyAnswersRef.current(format, answers, submit),
      confirmVerdict: () => triggerConfirmRef.current(),
      reportBadClip: () => triggerBadClipRef.current(),
      onStateChange: (snapshot) => {
        if (active) setPluginSnapshot(snapshot);
      },
    });
    pluginHostRef.current = host;

    return () => {
      active = false;
      lastClipEmitKeyRef.current = undefined;
      host.destroy();
      if (pluginHostRef.current === host) pluginHostRef.current = undefined;
    };
  }, [review]);

  useEffect(() => {
    if (!clipFingerprints.resolved || !pluginHostRef.current) return;
    const payload = buildClipEventPayload(
      review, native?.format, clipFingerprints.videoId, clipDeduplication, clipFingerprints.taskId,
      webmDate.timestamp, webmDate.eventTime,
    );
    const emitKey = JSON.stringify(payload);
    if (emitKey === lastClipEmitKeyRef.current) return;
    lastClipEmitKeyRef.current = emitKey;
    pluginHostRef.current.emitEvent('clip-loaded', payload);
  }, [
    review,
    native?.format,
    clipFingerprints.resolved,
    clipFingerprints.taskId,
    clipFingerprints.videoId,
    publishedTaskId,
    publishedMatchId,
    range?.start,
    range?.end,
    clipDeduplication,
    mediaRevision,
    detailsRevision,
    webmDate.timestamp,
    webmDate.eventTime,
  ]);

  useEffect(() => {
    if (!state) return;
    pluginHostRef.current?.emitEvent('preferences-changed', { preferences: state.settings });
    pluginHostRef.current?.emitEvent('history-changed', {
      entryCount: state.history.length,
      repeats: state.history.filter(({ isRepeat }) => isRepeat).length,
    });
  }, [state]);

  useEffect(() => {
    const selected = native && selectedNativeVerdict(review.verdictColumn);
    const confirm = !review.viewOnly && review.verdictColumn.querySelector<HTMLButtonElement>('#submitVerdictButton:not(:disabled):not([hidden]):not(.arming)');
    const verdictPayload = {
      format: native?.format,
      selectedAnswers: selected?.answers ?? [],
      confirmAvailable: Boolean(confirm),
    };
    const verdictKey = JSON.stringify(verdictPayload);
    if (verdictKey !== lastVerdictKeyRef.current) {
      lastVerdictKeyRef.current = verdictKey;
      pluginHostRef.current?.emitEvent('verdict-changed', verdictPayload);
    }
    pluginHostRef.current?.emitEvent('snapshot-changed', {
      snapshot: {
        ...verdictPayload,
        decisionSeconds,
        submissionTick: readNativeSubmissionTick(review),
      },
    });
  }, [review, verdictRevision, decisionSeconds, native?.format]);

  useEffect(() => {
    pluginHostRef.current?.emitEvent('panel-changed', { panel: panel ?? null });
  }, [panel, review]);

  function canEditVerdict() {
    return !review.viewOnly && binding.current.url === location.href && binding.current.marker === nativeTaskMarker(review)
      && isCurrentNativeReview(review);
  }

  function toggleLayout(key: BooleanAppearanceKey, nextValue = !view[key]) {
    void mutate({ type: 'update-settings', patch: { reviewAppearance: { [key]: nextValue } } });
  }

  function selectTheme(nextTheme: ThemeId) {
    if (nextTheme === view.theme) return;
    void mutate({ type: 'update-settings', patch: { reviewAppearance: { theme: nextTheme } } });
    pushToast(copy.toastThemeChanged(copy.themeMeta[nextTheme].name));
  }

  function toggleLightMode(nextLight = !view.light) {
    if (nextLight === view.light) return;
    toggleLayout('light', nextLight);
    pushToast(copy.toastModeChanged(nextLight ? copy.lightMode : copy.darkMode));
  }

  function toggleStretch() {
    const nextFit = playerFit === 'fill' ? 'contain' : 'fill';
    void mutate({ type: 'update-settings', patch: { player: { fit: nextFit } } });
  }

  async function togglePresets() {
    if (!state || pendingPresetSetting !== undefined) return;
    presetRequest.current++;
    const next = !presetsEnabledRef.current;
    presetsEnabledRef.current = next;
    setPendingPresetSetting(next);
    setNotice(undefined);
    await mutate({ type: 'update-settings', patch: { presetsEnabled: next } });
    setPendingPresetSetting(undefined);
  }

  useEffect(() => {
    const stop = observeNativeTranslation(review.layout.ownerDocument, locale, () => {
      const hint = review.verdictColumn.querySelector('#submithint');
      hint?.toggleAttribute('data-vacnet-empty', !hint.textContent?.trim());
      setInstructions(readNativeInstructions(review, true));
    });
    return () => {
      stop();
      review.verdictColumn.querySelector('#submithint')?.removeAttribute('data-vacnet-empty');
    };
  }, [locale, review]);

  useLayoutEffect(() => {
    if (!themeLoaded || (!view.mask && !streaming)) return;
    return observeMaskedNickname(review.header, copy.reviewer);
  }, [review, themeLoaded, view.mask, streaming, copy.reviewer]);

  useLayoutEffect(() => {
    const nav = toolbar.querySelector('nav');
    if (review.header && nav) return fitHeaderToolbar(review.header, toolbarHost, nav);
  }, [review, toolbar, toolbarHost]);

  useLayoutEffect(() => {
    if (themeLoaded) review.layout.setAttribute('data-vacnet-theme', view.theme);
  }, [review, view.theme, themeLoaded]);

  useLayoutEffect(() => {
    review.layout.toggleAttribute('data-vacnet-light', theme.light);
  }, [review, theme.light]);

  useLayoutEffect(() => {
    review.frame.toggleAttribute('data-vacnet-pinned', view.pinned);
  }, [review, view.pinned]);

  useLayoutEffect(() => () => {
    review.layout.removeAttribute('data-vacnet-light');
    review.layout.removeAttribute('data-vacnet-theme');
    review.frame.removeAttribute('data-vacnet-pinned');
  }, [review]);

  useLayoutEffect(() => {
    if (!compactLegacy) return;
    const groups = nativeVerdictFields(review.verdictColumn)?.fields;
    const labelsAdded: Array<{ element: HTMLElement; addedRole: boolean; label: string }> = [];
    for (const [group, choices] of groups ?? []) {
      const element = choices.get('positive')?.closest<HTMLElement>('.verdictbuttons');
      if (!element || element.hasAttribute('aria-label') || element.hasAttribute('aria-labelledby')) continue;
      const label = verdictGroupLabel(locale, group);
      const addedRole = !element.hasAttribute('role');
      if (addedRole) element.setAttribute('role', 'group');
      element.setAttribute('aria-label', label);
      labelsAdded.push({ element, addedRole, label });
    }
    return () => {
      for (const { element, addedRole, label } of labelsAdded) {
        if (element.getAttribute('aria-label') === label) element.removeAttribute('aria-label');
        if (addedRole && element.getAttribute('role') === 'group') element.removeAttribute('role');
      }
    };
  }, [review, compactLegacy, locale, verdictRevision]);

  useEffect(() => {
    if (review.viewOnly) return;
    const { verdictColumn } = review;
    const invalidatePreset = () => {
      presetRequest.current++;
      setNotice(undefined);
    };
    const onVerdictChange = () => {
      if (!internalVerdictChange.current) autoAppliedTaskKey.current = currentRepeatTaskKeyRef.current;
      invalidatePreset();
      refresh((value) => value + 1);
    };
    const onVerdictClick = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest('#backbutton')) {
        autoAppliedTaskKey.current = currentRepeatTaskKeyRef.current;
        invalidatePreset();
      }
    };
    const observer = new MutationObserver((records) => {
      if (records.some(({ target }) => target instanceof Element && !target.matches('vacnet-live-panel'))) {
        refresh((value) => value + 1);
      }
    });
    observer.observe(verdictColumn, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'disabled'] });
    verdictColumn.addEventListener('change', onVerdictChange);
    verdictColumn.addEventListener('click', onVerdictClick, true);
    return () => {
      observer.disconnect();
      verdictColumn.removeEventListener('change', onVerdictChange);
      verdictColumn.removeEventListener('click', onVerdictClick, true);
    };
  }, [review]);

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    reviewLifetime.current = signal;
    const watchTask = observeWatchTime(review.video, signal);
    watch.current = watchTask;
    const started = performance.now();
    let previousMarker = nativeTaskMarker(review);
    let resolvedTaskId: string | undefined;
    let taskFingerprint = localFingerprint(previousMarker).then((id) => (resolvedTaskId = id));
    let previousMedia = mediaIdentity(review.video);
    let resolvedVideoId: string | undefined;
    let videoFingerprint = localFingerprint(previousMedia).then((id) => (resolvedVideoId = id));
    const syncMedia = () => {
      const identity = mediaIdentity(review.video);
      if (previousMedia !== identity) {
        previousMedia = identity;
        resolvedVideoId = undefined;
        videoFingerprint = localFingerprint(identity).then((id) => (resolvedVideoId = id));
      }
    };
    const record = (badClip: boolean) => {
      if (!isCurrentNativeReview(review)) return;
      const format = nativeVerdictFields(review.verdictColumn)?.format;
      const selected = badClip && format ? { format, badClip: true as const } : selectedNativeVerdict(review.verdictColumn);
      if (!selected) return;
      const marker = nativeTaskMarker(review);
      if (marker !== previousMarker) {
        previousMarker = marker;
        resolvedTaskId = undefined;
        taskFingerprint = localFingerprint(marker).then((id) => (resolvedTaskId = id));
      }
      const activeWatchSeconds = watchTask();
      const taskSeconds = Math.max(activeWatchSeconds, (performance.now() - started) / 1000);
      const doc = review.layout.ownerDocument;
      const { range, eventTime, ...metadata } = readHistoryMetadata(doc, displayMediaUrl(review.video));
      const tick = badClip ? undefined : readNativeSubmissionTick(review);
      syncMedia();
      const sendObserved = (taskId: string | undefined, videoId: string | undefined) => {
        if (!taskId) return;
        const clipPayload = buildClipEventPayload(
          review, format, videoId, clipDeduplicationRef.current, taskId,
          webmDate.currentRef.current, webmDate.eventTimeRef.current,
        ).clip;
        const verdictsMap: Record<string, string> = {};
        if ('answers' in selected && selected.answers) {
          for (const item of selected.answers) verdictsMap[item.groupId] = item.verdictId;
        }
        pluginHostRef.current?.emitEvent('verdict-submitted', {
          clip: clipPayload,
          verdicts: verdictsMap,
          badClip,
        });
        return requestLiveReview({
          type: 'record-observed',
          observation: {
            taskId,
            ...metadata,
            videoId,
            clip: {
              sourceWebmUrl: publicReplayUrl(clipPayload.sourceWebmUrl),
              range: range ?? clipPayload.range,
              eventTime: eventTime ?? clipPayload.eventTime ?? -1,
              clipCount: clipPayload.clipCount?.toString(),
              app: clipPayload.app?.match(/^\d{1,20}$/)?.[0],
              matchTimestamp: clipPayload.matchTimestamp,
              webmDuration: clipPayload.webmDuration,
              verdictTick: tick !== undefined && Number.isFinite(Number(tick)) ? Number(tick) : undefined,
            },
            ...selected,
            activeWatchSeconds,
            taskSeconds,
          },
        });
      };
      if (resolvedTaskId && (previousMedia === undefined || resolvedVideoId !== undefined)) {
        void sendObserved(resolvedTaskId, resolvedVideoId);
      } else {
        void Promise.all([taskFingerprint, videoFingerprint]).then(([taskId, videoId]) => sendObserved(taskId, videoId));
      }
    };
    review.video.addEventListener('loadedmetadata', syncMedia, { signal });
    review.video.addEventListener('emptied', syncMedia, { signal });
    let pending: { badClip: boolean } | undefined;
    let clearPending: number | undefined;
    const observeAction = (event: Event, badClip = false, trustedSynthetic = false) => {
      if ((!event.isTrusted && !trustedSynthetic) || event.defaultPrevented) return;
      pending = { badClip };
      window.clearTimeout(clearPending);
      clearPending = window.setTimeout(() => { pending = undefined; }, 0);
    };
    if (!review.viewOnly && review.form) {
      review.form.addEventListener('submit', (event) => observeAction(event), { signal, capture: true });
      review.form.addEventListener('formdata', (event) => {
        if (!event.isTrusted || !pending) return;
        const badClip = event.formData.get('verdict_labels[]') === 'tag_badclip';
        if (badClip === pending.badClip) record(badClip);
        pending = undefined;
      }, { signal });
      review.verdictColumn.addEventListener('click', (event) => {
        const target = event.target instanceof Element && event.target.closest('button#submitVerdictButton:not(:disabled):not(.arming)');
        if (target) observeAction(event, false, allowSyntheticConfirm.current);
      }, { signal, capture: true });
      review.footer?.addEventListener('click', (event) => {
        const target = event.target instanceof Element && event.target.closest('.footer-buttons a[onclick*="ReportBadClip"]');
        if (target) observeAction(event, true, allowSyntheticBadClip.current);
      }, { signal, capture: true });
    }
    return () => {
      window.clearTimeout(clearPending);
      watchSession.activeWatchSeconds += watchTask();
      controller.abort();
    };
  }, [review, watchSession]);

  useEffect(() => {
    let revision = 0;
    const updateFingerprints = () => {
      const current = ++revision;
      setMediaRevision((value) => value + 1);
      void Promise.all([
        localFingerprint(nativeTaskMarker(review)),
        localFingerprint(mediaIdentity(review.video)),
      ]).then(([taskId, videoId]) => {
        if (current === revision) setClipFingerprints({ resolved: true, taskId, videoId });
      });
    };
    const doc = review.layout.ownerDocument;
    const detailsObserver = new MutationObserver((records) => {
      const touched = records.some(({ target, addedNodes, removedNodes }) => {
        const parent = target instanceof Element ? target : target.parentElement;
        return Boolean(parent?.closest('#detailsModalContent'))
          || [...addedNodes, ...removedNodes].some((node) =>
            node instanceof Element && (node.id === 'detailsModalContent' || node.querySelector('#detailsModalContent')));
      });
      if (touched) setDetailsRevision((value) => value + 1);
    });
    if (doc.body) detailsObserver.observe(doc.body, { childList: true, subtree: true, characterData: true });
    const markerObserver = new MutationObserver((records) => {
      const touched = records.some(({ target, addedNodes, removedNodes }) => {
        const el = target instanceof Element ? target : target.parentElement;
        return Boolean(el?.closest(NATIVE_MARKER_SELECTOR))
          || [...addedNodes, ...removedNodes].some((node) =>
            node instanceof Element && (node.matches(NATIVE_MARKER_SELECTOR) || node.querySelector(NATIVE_MARKER_SELECTOR)));
      });
      if (touched) setDetailsRevision((value) => value + 1);
    });
    markerObserver.observe(review.videoColumn, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'class', 'hidden', 'data-time', 'data-event-time'],
    });
    review.video.addEventListener('loadedmetadata', updateFingerprints);
    review.video.addEventListener('emptied', updateFingerprints);
    updateFingerprints();
    return () => {
      revision++;
      detailsObserver.disconnect();
      markerObserver.disconnect();
      review.video.removeEventListener('loadedmetadata', updateFingerprints);
      review.video.removeEventListener('emptied', updateFingerprints);
    };
  }, [review]);

  useEffect(() => {
    if (!popover) return;
    const onPointerDown = (event: PointerEvent) => {
      const path = event.composedPath();
      const targetRef = popover === 'updates' ? updatesRef.current : toolbarRef.current;
      if (targetRef && path.includes(targetRef)) return;
      setPopover(undefined);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [popover]);

  let previous: NonNullable<typeof state>['history'][number] | undefined;
  if ((native || review.viewOnly) && clipFingerprints.resolved && repeatId && state?.history.length) {
    for (let index = state.history.length - 1; index >= 0; index--) {
      const entry = state.history[index]!;
      if (!review.viewOnly) {
        if (clipFingerprints.taskId && entry.taskId === clipFingerprints.taskId) continue;
        if (publishedTaskId && entry.publishedTaskId === publishedTaskId) continue;
      }
      if (
        sameSegment(entry, { videoId: repeatId, publishedVideoId, range })
        && (!native || entry.taskFormat === native.format)
        && entry.verdict.id !== 'bad-clip'
        && entry.answers?.length
      ) {
        previous = entry;
        break;
      }
    }
  }
  const hasSelection = review.verdictColumn.querySelector('.verdictbuttons input:checked') !== null;
  const currentSelection = hasSelection ? selectedNativeVerdict(review.verdictColumn) : undefined;
  // The portal preselects "Unclear" for all four categories. Manual edits are tracked by autoAppliedTaskKey.
  const legacyDefaults = currentSelection?.format === 'legacy'
    && currentSelection.answers.every(({ verdictId }) => verdictId === 'unclear');
  const previousApplied = Boolean(
    previous?.answers?.length
    && currentSelection?.answers.length === previous.answers.length
    && previous.answers.every((item) => currentSelection.answers.some((cur) => cur.groupId === item.groupId && cur.verdictId === item.verdictId)),
  );
  const showRepeatCard = Boolean(repeatCard && !panel && previous?.answers?.length);

  useEffect(() => {
    if (!view.repeat || !previous?.answers || !currentRepeatTaskKey || autoAppliedTaskKey.current === currentRepeatTaskKey) return;
    if (panel || presetModal || (hasSelection && !legacyDefaults) || siteDialogIsOpen(review) || !canEditVerdict()) return;
    internalVerdictChange.current = true;
    try {
      if (applyNativePreset(review.verdictColumn, previous.taskFormat, previous.answers)) {
        autoAppliedTaskKey.current = currentRepeatTaskKey;
        setNotice('ready');
      }
    } finally {
      internalVerdictChange.current = false;
    }
  }, [view.repeat, previous, currentRepeatTaskKey, panel, presetModal, hasSelection, legacyDefaults, verdictRevision, review]);

  useLayoutEffect(() => {
    const open = panel !== undefined;
    review.layout.toggleAttribute('data-vacnet-tools-open', open);
    review.layout.toggleAttribute('data-vacnet-presets-on', presetsEnabled);
    onModalChange(presetModal !== undefined);
    if (!presetsEnabled) presetRequest.current++;
  }, [panel, presetsEnabled, presetModal, onModalChange, review]);

  useLayoutEffect(() => {
    review.verdictColumn.toggleAttribute('data-vacnet-repeat-card', showRepeatCard);
    return () => review.verdictColumn.removeAttribute('data-vacnet-repeat-card');
  }, [review, showRepeatCard]);

  useLayoutEffect(() => {
    review.verdictColumn.toggleAttribute('data-vacnet-review-cards', showReviewCards);
    return () => review.verdictColumn.removeAttribute('data-vacnet-review-cards');
  }, [review, showReviewCards]);

  useLayoutEffect(() => {
    if (panel) {
      review.verdictColumn.scrollTop = 0;
      focusPanelControl(heading.current, 'start', 96);
    } else if (opener.current) {
      focusPanelControl(opener.current.isConnected ? opener.current : null);
      opener.current = null;
    }
  }, [panel, review]);

  useLayoutEffect(() => () => {
    review.layout.removeAttribute('data-vacnet-tools-open');
    review.layout.removeAttribute('data-vacnet-presets-on');
    onModalChange(false);
  }, [review, onModalChange]);

  useEffect(() => {
    if (panel !== 'statistics') return;
    const timer = window.setInterval(() => refresh((value) => value + 1), 1_000);
    return () => window.clearInterval(timer);
  }, [panel]);

  function choosePanel(name: LivePanel, button: HTMLElement, animate: boolean) {
    presetRequest.current++;
    setNotice(undefined);
    clearBackupError();
    if (name === panel) {
      setPanel(undefined);
    } else {
      opener.current = button;
      setPanelMotion(animate);
      setPanel(name);
    }
  }

  function togglePopover(name: ToolbarPopover, button: HTMLElement) {
    presetRequest.current++;
    if (popover === name) {
      setPopover(undefined);
    } else {
      popoverOpener.current = button;
      setPopover(name);
    }
  }

  function closePanel() {
    clearBackupError();
    setPanel(undefined);
  }

  function closeModal() {
    setPresetModal(undefined);
    const target = modalOpener.current;
    modalOpener.current = null;
    if (target?.isConnected) requestAnimationFrame(() => focusPanelControl(target));
  }

  function triggerNativeConfirm() {
    if (!canEditVerdict() || siteDialogIsOpen(review)) return false;
    const confirm = review.verdictColumn.querySelector<HTMLButtonElement>('#submitVerdictButton:not(:disabled):not([hidden]):not(.arming)');
    if (!confirm) return false;
    allowSyntheticConfirm.current = true;
    try {
      confirm.click();
    } finally {
      allowSyntheticConfirm.current = false;
    }
    return true;
  }
  triggerConfirmRef.current = triggerNativeConfirm;

  function triggerNativeBadClip() {
    if (!canEditVerdict() || siteDialogIsOpen(review)) return false;
    const link = review.footer?.querySelector<HTMLAnchorElement>('.footer-buttons a[onclick*="ReportBadClip"]');
    if (!link || !link.isConnected) return false;
    allowSyntheticBadClip.current = true;
    try {
      link.click();
    } finally {
      allowSyntheticBadClip.current = false;
    }
    return true;
  }
  triggerBadClipRef.current = triggerNativeBadClip;

  function applyAnswers(format: TaskFormat, answers: readonly VerdictAnswer[], instant = false) {
    presetRequest.current++;
    if (!canEditVerdict()) return false;
    internalVerdictChange.current = true;
    let applied = false;
    try {
      applied = !siteDialogIsOpen(review) && applyNativePreset(review.verdictColumn, format, answers);
    } finally {
      internalVerdictChange.current = false;
    }
    if (!applied) {
      setNotice('locked');
      return false;
    }
    autoAppliedTaskKey.current = currentRepeatTaskKey;
    setPanel(undefined);
    if (instant && triggerNativeConfirm()) {
      setNotice(undefined);
      return true;
    }
    setNotice('ready');
    return true;
  }
  applyAnswersRef.current = applyAnswers;

  function applyPreset(preset: VerdictPreset) {
    if (presetsEnabledRef.current && applyAnswers(preset.format, preset.answers, preset.instantSubmit)) {
      pushToast(copy.toastPresetApplied(preset.name));
    }
  }

  function resetNativeVerdict() {
    presetRequest.current++;
    autoAppliedTaskKey.current = currentRepeatTaskKey;
    setNotice(undefined);
    const back = review.verdictColumn.querySelector<HTMLButtonElement>('#backbutton');
    if (back && !back.disabled && !back.hidden) {
      back.click();
      return;
    }
    const checked = Array.from(review.verdictColumn.querySelectorAll<HTMLInputElement>('.verdictbuttons input:checked'));
    if (!checked.length) return;
    for (const input of checked) input.checked = false;
    checked[0]?.closest('.verdictbuttons')?.dispatchEvent(new Event('change', { bubbles: true }));
  }

  const keyHandlerRef = useRef<(event: KeyboardEvent) => void>(() => {});
  keyHandlerRef.current = (event: KeyboardEvent) => {
    if (!event.isTrusted) return;
    if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing && !siteModalIsOpen(review)) {
      if (welcome.isOpen()) return;
      if (presetModal) {
        event.preventDefault();
        event.stopPropagation();
        closeModal();
        return;
      }
      if (popover) {
        event.preventDefault();
        event.stopPropagation();
        const target = popoverOpener.current;
        popoverOpener.current = null;
        setPopover(undefined);
        if (target?.isConnected) focusPanelControl(target);
        return;
      }
      if (panel) {
        event.preventDefault();
        event.stopPropagation();
        closePanel();
        return;
      }
    }
    if (panel || presetModal || popover || welcome.isOpen()) return;
    const shortcut = getReviewShortcut(event);
    if (!shortcut || !canEditVerdict()) return;
    if (shortcut === 'select-unclear') {
      if (!siteDialogIsOpen(review) && selectNativeUnclear(review.verdictColumn)) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (shortcut === 'confirm') {
      if (triggerNativeConfirm()) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (typeof shortcut !== 'object' || !presetsEnabledRef.current) return;
    const preset = state?.presets.find(({ slot, format }) => slot === shortcut.slot && format === native?.format);
    if (!preset) return;
    const signal = reviewLifetime.current;
    const source = review.video.currentSrc;
    const request = ++presetRequest.current;
    event.preventDefault();
    event.stopPropagation();
    void loadLiveState().then((result) => {
      if (request !== presetRequest.current || !result.ok || !result.value.settings.presetsEnabled || !presetsEnabledRef.current
        || !signal || signal.aborted || review.video.currentSrc !== source || !canEditVerdict()) return;
      const latest = result.value.presets.find(({ slot, format }) => slot === shortcut.slot && format === native?.format);
      if (latest) applyPreset(latest);
    });
  };

  useLayoutEffect(() => {
    const onKey = (event: KeyboardEvent) => keyHandlerRef.current(event);
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const title = panel && (panel === 'statistics' ? t[panel] : copy[panel]);
  const presetSlots = state?.presets.filter(({ format }) => format === native?.format) ?? [];
  const totalReviewed = review.verdictColumn.querySelector('.panel-clipcount b')?.textContent?.trim();
  const noticeText = notice === 'locked' ? t.nativePresetLocked : t.nativePresetReady;

  const footerItems: ReadonlyArray<{ name: LivePanel; label: string }> = [
    { name: 'metrics', label: copy.metrics },
    { name: 'history', label: copy.history },
    { name: 'statistics', label: t.statistics },
    { name: 'plugins', label: copy.plugins },
    { name: 'themes', label: copy.themes },
  ];

  return <>
    <LiveReviewChrome review={review} locale={locale} format={native?.format}
      novelty={clipNovelty} clipDate={webmDate.formatted} eventTime={webmDate.eventTime} />

    {verdictGlass && theme.isGlass && theme.light && createPortal(
      <LiveGlass radius={12} />,
      verdictGlass,
    )}

    {createPortal(
      <div ref={toolbarRef} className={styles.portal + ' ' + live.navigation + ' ' + live.toolbar} lang={locale}
        {...theme.attributes}>
        <nav aria-label={t.tools}>
          {theme.isGlass && <LiveGlass radius={12} />}
          <button type="button" className={live.toolbarButton} aria-label={copy.instructions} title={copy.instructionsHint}
            aria-expanded={popover === 'instructions'} onClick={(event) => togglePopover('instructions', event.currentTarget)}>
            <LiveIcon name="instructions" />
          </button>
          <button type="button" className={live.toolbarButton} aria-label={copy.hotkeys} title={copy.hotkeysHint}
            aria-expanded={popover === 'hotkeys'} onClick={(event) => togglePopover('hotkeys', event.currentTarget)}>
            <LiveIcon name="keyboard" />
          </button>
          {!review.viewOnly && <button type="button" className={live.toolbarButton} aria-label={t.presets} title={copy.presetsHint}
            aria-pressed={presetsEnabled} disabled={!state} aria-disabled={pendingPresetSetting !== undefined}
            onClick={() => void togglePresets()}>
            <LiveIcon name="presets" />
          </button>}
          <button type="button" className={live.toolbarButton} aria-label={copy.nickname} title={copy.nicknameHint}
            aria-pressed={view.mask || streaming} disabled={!state || streaming} onClick={() => toggleLayout('mask')}>
            <LiveIcon name={view.mask || streaming ? 'identityHidden' : 'identity'} />
          </button>
          {!review.viewOnly && <button type="button" className={live.toolbarButton} aria-label={copy.repeat} title={copy.repeatHint}
            aria-pressed={view.repeat} disabled={!state} onClick={() => toggleLayout('repeat')}>
            <LiveIcon name="sparkles" />
          </button>}
          <button type="button" className={live.toolbarButton} aria-label={copy.pin} title={copy.pinHint}
            aria-pressed={view.pinned} disabled={!state} onClick={() => toggleLayout('pinned')}>
            <LiveIcon name="pin" />
          </button>
          <button type="button" className={live.toolbarButton} aria-label={copy.stretch} title={copy.stretchHint}
            aria-pressed={playerFit === 'fill'} disabled={!state} onClick={toggleStretch}>
            <LiveIcon name="stretch" />
          </button>
        </nav>
        {popover === 'instructions' && (
          <div className={live.popover} role="dialog" aria-label={copy.instructions}>
            {theme.isGlass && theme.light && <LiveGlass radius={12} />}
            <div className={live.instructions}>
              <p>{instructions.title ?? instructions.startupTitle ?? t.instructionText}</p>
              {instructions.title && instructions.startupTitle && <p>{instructions.startupTitle}</p>}
              {instructions.items.length > 0 && <ul>
                {instructions.items.map((item, index) => <li key={index}>{item}</li>)}
              </ul>}
            </div>
          </div>
        )}
        {popover === 'hotkeys' && (
          <div className={live.popover + ' ' + live.hotkeysPopover} role="dialog" aria-label={copy.hotkeys}>
            {theme.isGlass && theme.light && <LiveGlass radius={12} />}
            <h3>{copy.hotkeys}</h3>
            <ul className={live.hotkeyList}>
              {copy.hotkeyItems.map((item) => <li key={item}>{item}</li>)}
              {!review.viewOnly && copy.verdictHotkeys.map((item) => <li key={item}>{item}</li>)}
            </ul>
          </div>
        )}
      </div>,
      toolbar,
    )}

    {createPortal(
      <div className={styles.portal + ' ' + live.navigation + ' ' + live.footerLinks} lang={locale}
        {...theme.attributes}>
        <nav aria-label={t.tools}>
          {footerItems.map(({ name, label }) => (
            <button key={name} type="button" className={live.footerLink}
              aria-expanded={panel === name}
              aria-current={panel === name ? 'page' : undefined}
              onClick={(event) => choosePanel(name, event.currentTarget, event.detail > 0)}>
              {label}{name === 'statistics' && statisticsGoal?.done && <span aria-hidden="true"> 🔥</span>}
            </button>
          ))}
        </nav>
        <LiveUpdates locale={locale} liveState={liveState} containerRef={updatesRef}
          open={popover === 'updates'} onToggle={(button) => togglePopover('updates', button)} />
        {storageError && !panel && <p className={styles.error} role="alert">{t.storageError}</p>}
      </div>,
      footer,
    )}

    {createPortal(
      <div className={styles.portal + ' ' + live.overlayRoot} lang={locale} {...theme.attributes}>
        {presetModal && state && (
          <PresetModal
            locale={locale}
            taskFormat={native?.format}
            presets={state.presets}
            editing={presetModal.mode === 'edit' ? presetModal.preset : undefined}
            onSave={(preset, expected) => mutate({
              type: 'save-preset',
              preset,
              ...(expected !== undefined ? { expected } : {}),
            })}
            onDelete={(expected) => mutate({ type: 'delete-preset', expected })}
            onClose={closeModal}
          />
        )}
        <LiveToasts
          toasts={toasts}
          locale={locale}
          theme={theme}
          dismissLabel={copy.toastDismiss}
          onDismiss={dismissToast}
        />
      </div>,
      overlay,
    )}

    {showRepeatCard && repeatCard && previous?.answers && createPortal(
      <div className={styles.portal + ' ' + live.repeatRoot} lang={locale} {...theme.attributes}>
        <section className={live.repeatBox} aria-label={copy.previousChoice}>
          <header className={live.repeatHeader}>
            <h3>{copy.previousChoice}</h3>
            <time dateTime={previous.completedAt}>
              {new Date(previous.completedAt).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })}
            </time>
          </header>
          {previous.taskFormat === 'modern' ? (
            <div className={live.repeatSingle}>
              <span className={live.repeatPill} data-verdict={previous.answers[0]?.verdictId}>
                {verdictLabel(locale, 'modern', previous.answers[0]?.verdictId ?? 'unclear')}
              </span>
            </div>
          ) : (
            <dl className={live.repeatAnswers}>
              {previous.answers.map((item) => {
                const label = item.groupId === 'aim' ? t.aim
                  : item.groupId === 'wall' ? t.wall
                    : item.groupId === 'movement' ? t.movement
                      : item.groupId === 'bot' ? t.bot
                        : item.groupId;
                return (
                  <div key={item.groupId} className={live.repeatAnswerRow}>
                    <dt>{label}</dt>
                    <dd>
                      <span className={live.repeatPill} data-verdict={item.verdictId}>
                        {verdictLabel(locale, 'legacy', item.verdictId)}
                      </span>
                    </dd>
                  </div>
                );
              })}
            </dl>
          )}
          {!review.viewOnly && (
            <button
              type="button"
              className={live.repeatApplyButton}
              disabled={previousApplied}
              onClick={() => applyAnswers(previous.taskFormat, previous.answers ?? [])}
            >
              {previousApplied ? copy.previousApplied : copy.applyRepeat}
            </button>
          )}
        </section>
      </div>,
      repeatCard,
    )}

    {showReviewCards && createPortal(
      <div className={styles.portal + ' ' + live.reviewCardsRoot} lang={locale} {...theme.attributes}>
        {reviewGoal && <DailyGoal locale={locale} progress={reviewGoal} compact />}
        <PluginCards cards={pluginSnapshot.reviewCards} variant="review"
          onAction={(id, key, input) => pluginHostRef.current?.triggerCardAction(id, key, input)} />
      </div>,
      reviewCards,
    )}

    {panel ? (
      <section className={styles.portal + ' ' + live.panel} role="dialog" lang={locale}
        {...theme.attributes} aria-label={title}>
        <header className={live.panelHeader}>
          <h2 ref={heading} tabIndex={-1}>{title}</h2>
          <div className={live.headerActions}>
            <span ref={setHeader} className={live.headerActions} />
            <button type="button" className={live.iconButton + ' ' + live.headerActionButton}
              aria-label={copy.close} title={copy.close} onClick={closePanel}>
              <LiveIcon name="close" />
            </button>
          </div>
        </header>
        <div className={live.panelBody} key={panel} data-panel-motion={panelMotion ? '' : undefined}>
          {storageError && <p className={styles.error} role="alert">{t.storageError}</p>}
          {backupError && panel === 'history' && <p className={styles.error} role="alert">{t.invalidBackup}</p>}
          {!state && !storageError && ['history', 'statistics'].includes(panel) && <p className={styles.muted}>{t.loading}</p>}
          {panel === 'history' && (state || storageError) && <HistoryPanel locale={locale} header={header} state={state} onMutate={mutate}
            totalReviewed={totalReviewed} />}
          {panel === 'statistics' && statisticsGoal && <DailyGoal locale={locale} progress={statisticsGoal} />}
          {panel === 'statistics' && <PluginCards cards={pluginSnapshot.statisticsCards} variant="statistics"
            onAction={(id, key, input) => pluginHostRef.current?.triggerCardAction(id, key, input)} />}
          {panel === 'statistics' && state && <LiveStatistics locale={locale} history={state.history}
            sessionTime={watchSession.activeWatchSeconds + watch.current()} />}
          {panel === 'metrics' && <LiveMetrics locale={locale} review={review} header={header} decisionSeconds={decisionSeconds}
            clipDate={webmDate.formatted} eventTime={webmDate.eventTime} pluginCards={pluginSnapshot.metricsCards}
            onCardAction={(id, key, input) => pluginHostRef.current?.triggerCardAction(id, key, input)}
            onCopied={(ok) => pushToast(ok ? copy.copied : copy.copyFailed)} />}
          {panel === 'plugins' && <LivePluginDrafts locale={locale}
            logs={pluginSnapshot.logs} onClearLogs={() => pluginHostRef.current?.clearLogs()}
            onRestart={id => pluginHostRef.current?.restart(id)} statuses={pluginSnapshot.statuses}
            settingSchemas={pluginSnapshot.settingSchemas} settingValues={pluginSnapshot.settingValues}
            onPreviewSetting={(id, key, value) => pluginHostRef.current?.previewSettingValue(id, key, value) ?? false}
            onUpdateSetting={(id, key, value) => pluginHostRef.current?.updateSettingValue(id, key, value) ?? Promise.resolve(false)} />}
          {panel === 'themes' && <LiveThemeManager
            locale={locale}
            appearance={view}
            disabled={!state}
            onSelectTheme={selectTheme}
            onToggleLight={(light) => toggleLightMode(light)}
            onToggleSnow={(enabled) => toggleLayout('snow', enabled)}
            onToggleNotifications={(enabled) => toggleLayout('notifications', enabled)}
            onTestNotification={() => pushToast(copy.testNotificationMessage, true)}
            onOpenWelcome={welcome.open}
          />}
        </div>
      </section>
    ) : null}

    {presetsEnabled && createPortal(
      <section className={styles.portal + ' ' + live.presetCard} lang={locale}
        {...theme.attributes} aria-label={t.presets} inert={!!panel}>
        {theme.isGlass && theme.light && <LiveGlass radius={16} />}
        <h2>{t.presets}</h2>
        <div className={live.presetGrid}>
          {presetSlots.map((preset) => (
            <div key={preset.slot} className={live.presetTile} data-color={preset.color ?? 'blue'}
              data-instant={preset.instantSubmit || undefined}>
              <button type="button" className={live.presetTileApply}
                title={`${preset.slot}: ${preset.name}`} aria-keyshortcuts={String(preset.slot)}
                onClick={() => applyPreset(preset)}>
                <kbd aria-hidden="true">{preset.slot}</kbd>
                {preset.instantSubmit && <span className={live.presetInstantIcon} aria-hidden="true"><LiveIcon name="bolt" /></span>}
                <span>{preset.name}</span>
              </button>
              <button type="button" className={live.presetTileEdit}
                aria-label={`${copy.editPreset} ${preset.name}`}
                onClick={(event) => {
                  presetRequest.current++;
                  modalOpener.current = event.currentTarget;
                  setPresetModal({ mode: 'edit', preset });
                }}>
                <LiveIcon name="more" />
              </button>
            </div>
          ))}
          {(state?.presets.length ?? 0) < 9 && (
            <button type="button" className={live.presetAddTile} aria-label={copy.createPreset}
              onClick={(event) => {
                presetRequest.current++;
                modalOpener.current = event.currentTarget;
                setPresetModal({ mode: 'create' });
              }}>
              <LiveIcon name="plus" />
            </button>
          )}
        </div>
        <button type="button" className={live.resetButton} disabled={!hasSelection} onClick={resetNativeVerdict}>
          {copy.reset}
        </button>
        {notice && <p className={styles.muted} role="status">{noticeText}</p>}
      </section>,
      presetColumn,
    )}
  </>;
}
