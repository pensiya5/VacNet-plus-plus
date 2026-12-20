import type { ClipMetadata } from '../domain/clipMetadata';
import { isMatchUrl } from '../domain/history';
import { REVIEW_VERDICT_GROUPS, type TaskFormat } from '../domain/task';
import { matchesVerdictGroups, type VerdictAnswer, type VerdictId } from '../domain/verdict';
import { isValidClipEventTime, parseEventTimeString } from '../domain/webmMetadata';
import { liveCopy } from '../i18n/liveCopy';
import { messages, verdictGroupLabel, verdictLabel, type Locale } from '../i18n/messages';
import { DECISION_PREFIXES, DECISION_PREFIX_SOURCES, nativeLabels, watchToUnlock } from '../i18n/nativeReviewCopy';
import { originalLegacyCopy } from '../i18n/originalLegacyCopy';
import { PLAYBACK_RATES, stepFrame, type LiveMediaAction, type PlayerPreferences } from '../player/playerState';
import type { LiveVideoStore } from '../player/liveVideoStore';
import { findReviewLayout } from './layout';
import { isLiveReviewUrl, isSharedViewUrl } from './liveScope';

export function findNativeReview(document: Document) {
  const layout = findReviewLayout(document);
  const videoColumn = layout?.querySelector<HTMLElement>(':scope > .video-column');
  const verdictColumn = layout?.querySelector<HTMLElement>(':scope > .verdict-column');
  const video = videoColumn?.querySelector('video');
  if (!layout || !videoColumn || !verdictColumn || !video) return null;
  const form = verdictColumn.querySelector<HTMLFormElement>('form#submitverdictform');
  const header = document.querySelector<HTMLElement>('.PageHeader');
  const footer = document.querySelector<HTMLElement>('.footer-container');
  const footerButtons = footer?.querySelector<HTMLElement>('.footer-buttons');
  const frame = video.closest<HTMLElement>('.videocontainer') ?? videoColumn;
  const viewOnly = isSharedViewUrl(document.URL);
  return { layout, videoColumn, verdictColumn, video, frame, form, header, footer, footerButtons, viewOnly };
}

export type NativeReview = NonNullable<ReturnType<typeof findNativeReview>>;

export function sameNativeReview(a: NativeReview | null, b: NativeReview | null) {
  return a?.viewOnly === b?.viewOnly && a?.layout === b?.layout && a?.video === b?.video && a?.videoColumn === b?.videoColumn
    && a?.frame === b?.frame && a?.verdictColumn === b?.verdictColumn && a?.form === b?.form
    && a?.header === b?.header && a?.footer === b?.footer && a?.footerButtons === b?.footerButtons;
}

export function isCurrentNativeReview(review: NativeReview) {
  const document = review.layout.ownerDocument;
  return isLiveReviewUrl(document.URL) && sameNativeReview(review, findNativeReview(document));
}

export const NATIVE_TASK_MARKER = 'input[type=hidden][name=verdict_task]';

export function nativeTaskMarker(review: NativeReview) {
  return review.form?.querySelector<HTMLInputElement>(NATIVE_TASK_MARKER)?.value;
}

const SECRET_LIKE_PATTERN = /token|cookie|session[_.-]?id|auth|password|secret|credential|api[_.-]?key|[?&](?:access|s|sig|signature|key)=/i;
const translatedMetadata = new WeakMap<Text, [string, string]>();

export interface PublishedDetailRow {
  key: string;
  label: string;
  value: string;
}

function readMetadataText(cell: HTMLTableCellElement | undefined) {
  if (!cell) return;
  const walker = cell.ownerDocument.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
  let value = '';
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const translation = translatedMetadata.get(node);
    value += translation?.[1] === node.data ? translation[0] : node.data;
  }
  return value.trim();
}

export const TASK_ID_LABELS = [
  'task id', 'id задания', 'id de tarea', 'aufgaben-id', 'id da tarefa', '任务 id',
  'clip id', 'id клипа', 'id del clip', 'id de clip', 'clip-id', 'id do clipe', '片段 id',
] as const;

export const MATCH_ID_LABELS = [
  ...new Set([
    'match id', 'id матча', 'match', 'матч',
    ...Object.values(liveCopy).map(({ matchId }) => matchId.toLowerCase()),
  ]),
];

// Read the share link only on demand. Keep it out of the metadata used by history and plugins.
export function readClipShareUrl(document: Document, taskMarker?: string): string | undefined {
  if (isSharedViewUrl(document.URL)) return document.URL;
  for (const row of document.querySelectorAll<HTMLTableRowElement>('#detailsModalContent .detailstable tr')) {
    const label = readMetadataText(row.cells[0])?.replace(/:+$/, '').toLowerCase();
    if (!label || !(TASK_ID_LABELS as readonly string[]).includes(label)) continue;
    const link = row.cells[1]?.querySelector<HTMLAnchorElement>('a[href]');
    if (!link || (taskMarker && /^\d+$/.test(taskMarker) && link.textContent.trim() !== taskMarker)) return;
    if (isSharedViewUrl(link.href)) return link.href;
  }
}

export function readPublishedDetails(document: Document) {
  const map = new Map<string, string>();
  const rows: PublishedDetailRow[] = [];
  let matchUrl: string | undefined;
  for (const row of document.querySelectorAll<HTMLTableRowElement>('#detailsModalContent .detailstable tr')) {
    const rawLabel = readMetadataText(row.cells[0])?.replace(/:+$/, '').replace(/\s+/g, ' ');
    const value = readMetadataText(row.cells[1])?.replace(/\s+/g, ' ');
    const key = rawLabel?.toLowerCase();
    if (key && [...MATCH_ID_LABELS, 'match link', 'ссылка на матч'].includes(key)) {
      const url = row.cells[1]?.querySelector<HTMLAnchorElement>('a[href]')?.href;
      if (isMatchUrl(url)) matchUrl ??= url;
    }
    if (!rawLabel || !key || !value || value.length > 120 || /^[-–—]+$/.test(value)) continue;
    if (SECRET_LIKE_PATTERN.test(rawLabel) || SECRET_LIKE_PATTERN.test(value)) continue;
    if (!map.has(key)) {
      map.set(key, value);
      rows.push({ key, label: rawLabel, value });
    }
  }
  return { map, rows, matchUrl };
}

export function readNativeInstructions(review: NativeReview, includeLegacyQuestions = false) {
  const section = review.verdictColumn.querySelector('.task-instructions');
  const startup = review.frame.querySelector('.vjs-start-message');
  const title = section?.querySelector('.task-title')?.textContent?.trim();
  const startupTitle = startup?.querySelector('h2')?.textContent?.trim();
  const entries = [...(startup?.querySelectorAll('li') ?? []), ...(section?.querySelectorAll('.task-guidelines li') ?? [])];
  const format = nativeVerdictFields(review.verdictColumn)?.format;
  if (format === 'modern') {
    const prompt = review.verdictColumn.querySelector('.verdict-block > .verdict-desc');
    if (prompt) entries.unshift(prompt);
  } else if (format === 'legacy' && includeLegacyQuestions) {
    entries.push(...review.verdictColumn.querySelectorAll('.verdict-block > .verdict-desc'));
  }
  const items = entries.map((entry) => entry.textContent?.trim()).filter((entry): entry is string => Boolean(entry));
  return { title, startupTitle: startupTitle === title ? undefined : startupTitle, items: [...new Set(items)] };
}

const groupNames = new Map<string, string>([
  ['cheating', 'verdict'], ['aim', 'aim'], ['aimassist', 'aim'],
  ['wall', 'wall'], ['wallhack', 'wall'], ['bhop', 'movement'],
  ['autobhop', 'movement'], ['movement', 'movement'], ['bot', 'bot'],
]);
const outcomeNames = new Map<string, VerdictId>([
  ['positive', 'positive'], ['skip', 'unclear'], ['unclear', 'unclear'], ['negative', 'negative'],
]);

export function nativeVerdictFields(container: HTMLElement) {
  const fields = new Map<string, Map<VerdictId, HTMLInputElement>>();
  for (const radio of container.querySelectorAll<HTMLInputElement>('.verdictbuttons input[type=radio]')) {
    const group = groupNames.get(radio.name.toLowerCase().replace(/[-_]/g, ''));
    const outcome = outcomeNames.get(radio.value);
    if (!group || !outcome) continue;
    const options = fields.get(group) ?? new Map<VerdictId, HTMLInputElement>();
    if (options.has(outcome)) return null;
    options.set(outcome, radio);
    fields.set(group, options);
  }
  for (const format of ['modern', 'legacy'] as const) {
    const groups = REVIEW_VERDICT_GROUPS[format];
    if (fields.size === groups.length && groups.every((group) => fields.get(group)?.size === 3)) {
      return { format, fields, groups };
    }
  }
  return null;
}

export function applyNativePreset(container: HTMLElement, format: TaskFormat, answers: readonly VerdictAnswer[]) {
  const native = nativeVerdictFields(container);
  if (!native || native.format !== format || !matchesVerdictGroups(answers, native.groups)) return false;
  const radios = answers.map(({ groupId, verdictId }) => native.fields.get(groupId)?.get(verdictId));
  if (!radios.every((radio) => radio?.isConnected && !radio.matches(':disabled'))) return false;
  for (const radio of radios) {
    if (!radio || !radio.isConnected || radio.matches(':disabled')) return false;
    if (!radio.checked) radio.click();
    if (!radio.checked) return false;
  }
  return true;
}

export function selectNativeUnclear(container: HTMLElement) {
  const native = nativeVerdictFields(container);
  if (!native || native.format !== 'modern') return false;
  const radio = native.fields.get('verdict')?.get('unclear');
  if (!radio || !radio.isConnected || radio.matches(':disabled')) return false;
  if (!radio.checked) radio.click();
  return radio.checked;
}

export function selectedNativeVerdict(container: HTMLElement) {
  const native = nativeVerdictFields(container);
  if (!native) return null;
  const answers = native.groups.flatMap((groupId) =>
    [...(native.fields.get(groupId) ?? [])].filter(([, radio]) => radio.checked)
      .map(([verdictId]) => ({ groupId, verdictId })));
  return matchesVerdictGroups(answers, native.groups) ? { format: native.format, answers } : null;
}

export function readNativeSubmissionTick(review: NativeReview) {
  const selection = selectedNativeVerdict(review.verdictColumn);
  if (selection?.format !== 'modern' || selection.answers[0]?.verdictId !== 'positive') return;
  const field = review.form?.querySelector<HTMLInputElement>('input[type="hidden"][name="verdict_tick"]');
  if (!field || field.form !== review.form || field.matches(':disabled')) return;
  return /^-?\d+(\.\d+)?$/.test(field.value) ? field.value : undefined;
}

const NATIVE_COPY = '.review-layout .verdictbuttons label, .task-title, .task-guidelines li, .verdict-desc, .verdict-lock-hint, '
  + '#submitbuttons button, #submithint, .panel-clipcount, .PageHeader :is(.invitebutton, .ClipCount, a[href*="/oauth/logout"], a[href$="/vacnet/login"]), '
  + '.footer-buttons a, .vjs-start-message :is(h2, li, button), .detailsbutton, #detailsModalHeader, '
  + '.PageContents :is(.intro-text-p, .SecondaryButton, .CopyToClipboardButton)';
const NATIVE_DETAILS = '#detailsModalContent .detailstable tr > :is(td, th)';
const NATIVE_PLAYER_COPY = '.video-js .vjs-control-text';
const NATIVE_ONLY_COPY = [NATIVE_DETAILS, NATIVE_PLAYER_COPY].join(', ');

export function localizeNativeReview(
  container: Document | HTMLElement, locale: Locale, changes = new Map<Text, [string, string]>(), compact = true,
) {
  const verdictColumn = container.querySelector<HTMLElement>('.verdict-column')
    ?? (container instanceof HTMLElement ? container : null);
  const native = verdictColumn && nativeVerdictFields(verdictColumn);
  const compactLabels = new Map<Element, string>();
  const copy = liveCopy[locale];
  if ((compact || locale === 'ru') && native?.format === 'modern') {
    const answers: Record<VerdictId, string> = { positive: copy.cheater, unclear: copy.unsure, negative: copy.notCheater };
    for (const [id, input] of native.fields.get('verdict') ?? []) {
      for (const label of input.labels ?? []) {
        if (verdictColumn?.contains(label)) compactLabels.set(label, answers[id]);
      }
    }
  } else if (native?.format === 'legacy') {
    const originalCopy = originalLegacyCopy[locale];
    const title = verdictColumn?.querySelector('.task-instructions .task-title');
    if (!compact && title) compactLabels.set(title, originalCopy.watch);
    for (const [groupId, options] of native.fields) {
      let groupDesc: Element | null | undefined;
      for (const [id, input] of options) {
        groupDesc ??= input.closest('.verdict-block')?.querySelector(':scope > .verdict-desc');
        const labelText = !compact && id !== 'unclear' ? originalCopy.answers[groupId]?.[id] : undefined;
        for (const label of input.labels ?? []) {
          if (verdictColumn?.contains(label)) compactLabels.set(label, labelText ?? verdictLabel(locale, 'legacy', id));
        }
      }
      if (compact && groupDesc && verdictColumn?.contains(groupDesc)) {
        compactLabels.set(groupDesc, verdictGroupLabel(locale, groupId));
      }
    }
  }
  const replacements = new Map<string, string>();
  for (const entry of nativeLabels) {
    // Keep the portal's original phrases as lookup keys for the hint and instructions.
    const target = locale === 'ru' && native?.format === 'modern'
      ? entry.ru.replaceAll('«Читы используются»', `«${copy.cheater}»`)
        .replace(/«Читы не (?:используются|замечены)»/g, `«${copy.notCheater}»`)
      : entry[locale];
    for (const alias of entry.aliases ?? []) replacements.set(alias, target);
    for (const source of [entry.en, entry.ru, entry.es, entry.de, entry['pt-BR'], entry['zh-CN']]) {
      replacements.set(source, target);
    }
  }
  if (!compact) {
    if (native?.format === 'legacy') {
      const { reviewed, next } = originalLegacyCopy[locale];
      replacements.set('— роликов промаркировано', reviewed);
      replacements.set('— clips labeled', reviewed);
      replacements.set('Продолжить', next);
      replacements.set('Continue', next);
    }
    for (const key of ['videoStatus', 'clipStatus', 'clipDate', 'clipRange', 'clipNew', 'clipRepeat', 'app', 'reviewType', 'clipFormat', 'eventTime', 'matchId'] as const) {
      replacements.set(liveCopy.en[key], copy[key]);
    }
    for (const key of ['taskId', 'videoId', 'play', 'pause', 'mute', 'unmute', 'fullscreen', 'exitFullscreen', 'volume', 'speed'] as const) {
      replacements.set(messages.en[key], messages[locale][key]);
    }
    replacements.set('Task ID', messages[locale].taskId);
    replacements.set('ID задания', messages[locale].taskId);
    replacements.set('Playback Rate', messages[locale].speed);
  }
  for (const node of changes.keys()) if (!node.isConnected) changes.delete(node);
  const targetDecision = DECISION_PREFIXES[locale];
  // Smaller containers are used by the native adapter and its fixtures.
  const selectors = compact ? NATIVE_COPY : NATIVE_COPY + ', ' + NATIVE_ONLY_COPY;
  for (const label of container.querySelectorAll(selectors + (container instanceof HTMLElement ? ', .verdictbuttons label' : ''))) {
    let compactName = compactLabels.get(label);
    const compactHint = compact && native?.format === 'modern' && verdictColumn?.contains(label) && label.matches('.verdict-lock-hint');
    const walker = label.ownerDocument.createTreeWalker(label, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      const current = node.data;
      const trimmed = current.trim();
      if (!trimmed) continue;
      const matchedDecision = DECISION_PREFIX_SOURCES.find((prefix) => trimmed.startsWith(prefix));
      const translated = compactName
        ?? (compactHint && watchToUnlock.some((hint) => hint === trimmed) ? copy.unlockAnswers : undefined)
        ?? replacements.get(trimmed)
        ?? (matchedDecision && matchedDecision !== targetDecision ? targetDecision + trimmed.slice(matchedDecision.length) : undefined);
      if (compactName !== undefined) compactName = '';
      if (translated !== undefined && translated !== trimmed) {
        const next = current.replace(trimmed, translated);
        const change = changes.get(node);
        const translation: [string, string] = [change?.[1] === current ? change[0] : current, next];
        changes.set(node, translation);
        if (label.matches(NATIVE_DETAILS)) translatedMetadata.set(node, translation);
        node.data = next;
      }
    }
  }
  return () => {
    for (const [node, [previous, translated]] of changes) {
      translatedMetadata.delete(node);
      if (node.data === translated) node.data = previous;
    }
  };
}

export function observeNativeTranslation(document: Document, locale: Locale, onTranslation?: () => void) {
  const changes = new Map<Text, [string, string]>();
  const restore = localizeNativeReview(document, locale, changes, false);
  onTranslation?.();
  const selectors = NATIVE_COPY + ', ' + NATIVE_ONLY_COPY;
  const observer = new MutationObserver((records) => {
    if (!records.some(({ target, addedNodes }) =>
      (target instanceof Element ? target : target.parentElement)?.closest(selectors)
      || [...addedNodes].some((node) => node instanceof Element
        && (node.matches(selectors) || node.querySelector(selectors))))) return;
    localizeNativeReview(document, locale, changes, false);
    observer.takeRecords();
    onTranslation?.();
  });
  if (document.body) observer.observe(document.body, { childList: true, characterData: true, subtree: true });
  return () => { observer.disconnect(); restore(); };
}

function isVisibleNativeDialog(element: HTMLElement) {
  return element.getClientRects().length > 0
    && getComputedStyle(element).visibility === 'visible' && getComputedStyle(element).opacity !== '0'
    && !element.closest('[aria-hidden=true]');
}

function nativeStartMessage(review: NativeReview) {
  return Array.from(review.frame.querySelectorAll<HTMLElement>('.vjs-start-message:not(.vjs-hidden):not([hidden])'))
    .find((message) => !message.closest('.vjs-has-started') && isVisibleNativeDialog(message));
}

function nativeStartButton(message: HTMLElement) {
  return Array.from(message.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
    .find((button) => !button.closest('[hidden], [inert], [aria-hidden="true"], [aria-disabled="true"]')
      && button.style.display !== 'none' && button.style.visibility !== 'hidden');
}

export function nativeStartState(review: NativeReview) {
  const message = nativeStartMessage(review);
  if (!message) return 'inactive';
  return nativeStartButton(message) ? 'available' : 'blocked';
}

export function siteModalIsOpen(review: NativeReview) {
  return Array.from(review.layout.ownerDocument.querySelectorAll<HTMLElement>('.modaloverlay, dialog[open], [role=dialog]'))
    .some(isVisibleNativeDialog);
}

export function siteDialogIsOpen(review: NativeReview) {
  return nativeStartMessage(review) !== undefined || siteModalIsOpen(review);
}

export function isPlaybackLocked(review: NativeReview): boolean {
  if (!review.frame.querySelector('.vjs-play-locked')) return false;
  return selectedNativeVerdict(review.verdictColumn) === null;
}

export function startNativePlayback(review: NativeReview) {
  const message = nativeStartMessage(review);
  const button = message && nativeStartButton(message);
  if (!button || isPlaybackLocked(review) || siteModalIsOpen(review)) return false;
  button.click();
  return true;
}

export const NATIVE_MARKER_SELECTOR = '.vjs-cheating-marker, .vjs-event-marker, .vjs-trigger-marker';
const EVENT_TIME_ALIASES = ['event time', 'время события'] as const;
const SCRIPT_EVENT_PATTERN = /\b(?:g_flEventTime|m_flEventTime|flEventTime|event_time|eventTime|trigger_time|triggerTime|vacnet_trigger|vacnetTrigger)\s*[:=]\s*(-?\d+(?:\.\d+)?)\b/;

export function markerTime(review: NativeReview): number | undefined {
  const { video, videoColumn } = review;
  const marker = videoColumn.querySelector<HTMLElement>(
    ':is(.vjs-cheating-marker, .vjs-event-marker, .vjs-trigger-marker):not([hidden]):not(.vjs-hidden)',
  );
  if (!marker || marker.style.display === 'none' || marker.closest('[hidden], .vjs-hidden')) return;
  const maxDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : undefined;

  const rawTime = marker.dataset.eventTime ?? marker.dataset.time;
  if (rawTime !== undefined) {
    const parsed = parseEventTimeString(rawTime, maxDuration);
    if (parsed !== null) return parsed;
  }

  const left = marker.style.left;
  const percentMatch = /^(?:calc\(\s*)?(\d+(?:\.\d+)?)%/.exec(left.trim());
  if (!percentMatch || maxDuration === undefined) return;
  const fraction = parseFloat(percentMatch[1]!) / 100;
  if (fraction >= 0 && fraction <= 1) return maxDuration * fraction;
}

export const CLIP_RANGE_LABELS = ['segment', 'clip range', 'отрезок', 'отрезок клипа'] as const;
export const CLIP_RANGE_PATTERN = /^(\d+(?:[.,]\d+)?)\s*[-–—]\s*(\d+(?:[.,]\d+)?)$/;

export function parsePublishedClipRange(map: ReadonlyMap<string, string>): ClipMetadata['range'] | undefined {
  const raw = CLIP_RANGE_LABELS.map((key) => map.get(key)).find(Boolean);
  const segment = raw?.replaceAll(',', '.').match(CLIP_RANGE_PATTERN);
  if (!segment) return undefined;
  const start = Number(segment[1]);
  const end = Number(segment[2]);
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? { start, end } : undefined;
}

function stripJsComment(raw: string): string {
  return raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/, '').trim();
}

export function readScriptClipRange(document: Document): ClipMetadata['range'] | undefined {
  const element = document.querySelector<HTMLElement>('[data-start-time], [data-clip-start]');
  if (element) {
    const startRaw = (element.dataset.startTime ?? element.dataset.clipStart)?.trim();
    const endRaw = (element.dataset.endTime ?? element.dataset.clipEnd)?.trim();
    if (startRaw && endRaw) {
      const start = Number(startRaw);
      const end = Number(endRaw);
      if (Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end > start) {
        return { start, end };
      }
    }
  }

  for (const script of document.querySelectorAll('script:not([src])')) {
    const text = script.textContent;
    if (!text || !/\bvideojs\s*\(/.test(text)) continue;
    let startExpr: string | undefined;
    let endExpr: string | undefined;
    for (const match of text.matchAll(/(?:^|[;{\n])\s*(?:const|let|var)\s+([^;\n}]+)/g)) {
      for (const part of match[1]!.split(',')) {
        const binding = /^\s*(startTime|endTime)\s*=\s*(.+)$/.exec(part);
        if (!binding) continue;
        const cleaned = stripJsComment(binding[2]!);
        if (binding[1] === 'startTime' && startExpr === undefined) startExpr = cleaned;
        else if (binding[1] === 'endTime' && endExpr === undefined) endExpr = cleaned;
      }
    }
    if (!startExpr || !endExpr || !/^\d+(?:\.\d+)?$/.test(startExpr)) continue;
    const start = Number(startExpr);
    let end: number | undefined;
    if (/^\d+(?:\.\d+)?$/.test(endExpr)) {
      end = Number(endExpr);
    } else {
      const offset = /^startTime\s*([+-])\s*(\d+(?:\.\d+)?)$/.exec(endExpr);
      if (offset) end = offset[1] === '-' ? start - Number(offset[2]) : start + Number(offset[2]);
    }
    if (end !== undefined && Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end > start) {
      return { start, end };
    }
  }
  return undefined;
}

export function readScriptEventTime(document: Document, maxDuration?: number): number | undefined {
  const validMax = maxDuration !== undefined && Number.isFinite(maxDuration) && maxDuration > 0 ? maxDuration : undefined;
  for (const script of document.querySelectorAll('script:not([src])')) {
    const text = script.textContent;
    if (!text) continue;
    const match = SCRIPT_EVENT_PATTERN.exec(text);
    if (!match) continue;
    const parsed = Number(match[1]);
    if (isValidClipEventTime(parsed, validMax)) return parsed;
  }
  return undefined;
}

export function resolveClipEventTime(
  review: NativeReview,
  format?: TaskFormat,
  webmEventTime?: number,
): number | undefined {
  const doc = review.layout.ownerDocument;
  const maxDuration = Number.isFinite(review.video.duration) && review.video.duration > 0 ? review.video.duration : undefined;
  const { map } = readPublishedDetails(doc);
  for (const alias of EVENT_TIME_ALIASES) {
    const raw = map.get(alias);
    if (!raw) continue;
    const parsed = parseEventTimeString(raw, maxDuration);
    if (parsed !== null) return parsed;
  }

  const domMarker = markerTime(review);
  if (domMarker !== undefined) {
    const resolvedFormat = format ?? nativeVerdictFields(review.verdictColumn)?.format;
    const isModernPositive = resolvedFormat === 'modern' && (
      selectedNativeVerdict(review.verdictColumn)?.answers[0]?.verdictId === 'positive'
      || readNativeSubmissionTick(review) !== undefined
    );
    if (!isModernPositive) return domMarker;
  }

  if (isValidClipEventTime(webmEventTime, maxDuration)) return webmEventTime;
  return readScriptEventTime(doc, maxDuration);
}

export function resolveTimelineMarker(review: NativeReview, webmEventTime?: number): number | undefined {
  const domMarker = markerTime(review);
  if (domMarker !== undefined) return domMarker;
  const resolved = resolveClipEventTime(review, nativeVerdictFields(review.verdictColumn)?.format, webmEventTime);
  if (resolved === undefined) return undefined;
  const { duration } = review.video;
  if (Number.isFinite(duration) && duration > 0) return Math.max(0, Math.min(resolved, duration));
  return resolved;
}

export function nativeWatchedFraction(review: NativeReview): number | undefined {
  const width = review.frame.querySelector<HTMLElement>('.vjs-watched-progress')?.style.width;
  if (width && /^\d+(\.\d+)?%$/.test(width)) return Math.min(1, parseFloat(width) / 100);
}

const verdictRadioSelector = '.verdictbuttons input[type=radio]';

// The portal reveals "Cheating" only after playback starts, and "Unclear" /
// "No cheating" only after the whole clip was watched. VacNet++ keeps all
// three answers selectable from page load so a reviewer can rewind and change
// the verdict. The native confirm step stays intact: answers remain locked
// while the verdict column is in its `confirming` state.
export function keepNativeVerdictsUnlocked(
  review: Pick<NativeReview, 'verdictColumn'>,
  signal: AbortSignal,
) {
  const { verdictColumn } = review;
  const unlock = () => {
    if (verdictColumn.classList.contains('confirming')) return;
    for (const radio of verdictColumn.querySelectorAll<HTMLInputElement>(verdictRadioSelector)) {
      if (radio.disabled) radio.disabled = false;
    }
  };
  unlock();
  const observer = new MutationObserver(unlock);
  observer.observe(verdictColumn, {
    attributes: true, attributeFilter: ['class', 'disabled'], childList: true, subtree: true,
  });
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
}

// Keep the portal's watched bar full so the clip reads as watched and the
// shared player overlay shows the same state. This mirrors the unlocked
// answers visually; it does not change native checks or submission behaviour.
export function keepNativeWatchedFull(review: Pick<NativeReview, 'frame'>, signal: AbortSignal) {
  const { frame } = review;
  const fill = () => {
    const bar = frame.querySelector<HTMLElement>('.vjs-watched-progress');
    if (bar && bar.style.width !== '100%') bar.style.width = '100%';
  };
  fill();
  const observer = new MutationObserver(fill);
  observer.observe(frame, { attributes: true, attributeFilter: ['style'], childList: true, subtree: true });
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
}

async function seekBypassingFurthestWatched(video: HTMLVideoElement, player: LiveVideoStore, next: number) {
  // Valve clamps `seeking` to `furthestWatched` and can revert overshoots on `timeupdate` while progress is frozen.
  // Shield only this extension-triggered seek; native confirmation and server checks are unchanged.
  const shieldValveSeekEvent = (event: Event) => {
    event.stopImmediatePropagation();
    event.stopPropagation();
  };
  video.addEventListener('seeking', shieldValveSeekEvent, true);
  video.addEventListener('timeupdate', shieldValveSeekEvent, true);
  try {
    await player.seek(next);
  } finally {
    video.removeEventListener('seeking', shieldValveSeekEvent, true);
    video.removeEventListener('timeupdate', shieldValveSeekEvent, true);
  }
}

export function seekNativeVideo(review: NativeReview, player: LiveVideoStore, seconds: number): number | undefined {
  const { duration } = review.video;
  if (!Number.isFinite(seconds) || !Number.isFinite(duration) || duration <= 0) return;
  const next = Math.max(0, Math.min(seconds, duration));
  review.video.setAttribute('data-vacnet-manual-seek', '');
  if (next !== review.video.currentTime) void seekBypassingFurthestWatched(review.video, player, next).catch(() => {});
  return next;
}

const SEEK_ACTIONS = new Set<LiveMediaAction>([
  'previous-frame', 'next-frame', 'seek-backward', 'seek-forward', 'restart', 'next-marker',
]);

export type PluginPlayerCommand =
  | { type: 'seek'; seconds: number }
  | { type: 'set-speed'; rate: number }
  | { type: 'toggle-playback' | 'restart' | 'toggle-zoom' | 'jump-to-event' }
  | { type: 'change-speed'; direction: -1 | 1 }
  | { type: 'step'; direction: -1 | 1 };

export function runNativePlayback(
  review: NativeReview, player: LiveVideoStore, action: LiveMediaAction, prefs: PlayerPreferences,
  update: (patch: Partial<PlayerPreferences>) => void,
  onPlayError?: () => void,
  fallbackMarker?: number,
): boolean {
  const { video, frame } = review;
  if (action !== 'fullscreen' && !SEEK_ACTIONS.has(action) && siteDialogIsOpen(review)) return false;
  const seek = (seconds: number) => seekNativeVideo(review, player, seconds) !== undefined;
  switch (action) {
    case 'toggle-playback':
      if (isPlaybackLocked(review)) return false;
      if (video.paused) {
        void player.play().catch((error: unknown) => {
          if (error instanceof DOMException && error.name === 'AbortError') return;
          onPlayError?.();
        });
      }
      else player.pause();
      return true;
    case 'previous-frame': return seek(stepFrame(video.currentTime, -1, video.duration));
    case 'next-frame': return seek(stepFrame(video.currentTime, 1, video.duration));
    case 'seek-backward': return seek(video.currentTime - 5);
    case 'seek-forward': return seek(video.currentTime + 5);
    case 'restart': {
      const ok = seek(0);
      if (ok && !isPlaybackLocked(review) && video.paused) {
        void player.play().catch((error: unknown) => {
          if (error instanceof DOMException && error.name === 'AbortError') return;
          onPlayError?.();
        });
      }
      return ok;
    }
    case 'next-marker': {
      const marker = markerTime(review) ?? fallbackMarker;
      return marker !== undefined && seek(marker);
    }
    case 'toggle-mute':
      update({ muted: !video.muted });
      return true;
    case 'slower':
    case 'faster': {
      const rates = action === 'faster' ? PLAYBACK_RATES : [...PLAYBACK_RATES].reverse();
      const next = rates.find((rate) => action === 'faster' ? rate > video.playbackRate : rate < video.playbackRate);
      if (next === undefined) return false;
      update({ rate: next });
      return true;
    }
    case 'zoom': update({ zoom: prefs.zoom === 2 ? 1 : 2 }); return true;
    case 'fullscreen': {
      if (!frame.requestFullscreen) return false;
      void (review.layout.ownerDocument.fullscreenElement
        ? review.layout.ownerDocument.exitFullscreen() : frame.requestFullscreen()).catch(() => {});
      return true;
    }
  }
}

export function observeWatchTime(video: HTMLVideoElement, signal: AbortSignal) {
  let seconds = 0;
  let playingSince: number | null = null;
  const start = () => {
    if (!video.paused && !video.ended && !video.seeking) playingSince ??= performance.now();
  };
  const stop = () => {
    if (playingSince !== null) seconds += (performance.now() - playingSince) / 1000;
    playingSince = null;
  };
  video.addEventListener('playing', start, { signal });
  video.addEventListener('seeked', () => { if (video.readyState >= 3) start(); }, { signal });
  for (const event of ['waiting', 'seeking', 'pause', 'ended', 'emptied', 'error']) {
    video.addEventListener(event, stop, { signal });
  }
  if (video.readyState >= 3) start();
  return () => seconds + (playingSince === null ? 0 : (performance.now() - playingSince) / 1000);
}

export async function localFingerprint(value: string | undefined): Promise<string | undefined> {
  if (!value) return;
  try {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return Array.from(new Uint8Array(hash).slice(0, 12), (byte) => byte.toString(16).padStart(2, '0')).join('');
  } catch {
    return undefined;
  }
}

export function formatDecisionTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00.00';
  const minutes = Math.floor(seconds / 60);
  const rem = seconds - minutes * 60;
  const whole = Math.floor(rem);
  const centis = Math.floor((rem - whole) * 100);
  return `${minutes}:${String(whole).padStart(2, '0')}.${String(centis).padStart(2, '0')}`;
}

export function displayMediaUrl(video: HTMLVideoElement): string | undefined {
  try {
    const url = new URL(video.currentSrc);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.origin + url.pathname;
  } catch {
    return undefined;
  }
}

const SENSITIVE_QUERY_NAME = /^(?:access|s|sig|signature|key|session|ticket|expires|exp|hmac|hash|nonce|jwt|hdnts|hdnea|policy|keypairid|x(?:amz|goog).*)$/i;

export function mediaIdentity(video: HTMLVideoElement): string | undefined {
  try {
    const url = new URL(video.currentSrc);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    const kept = [...url.searchParams.entries()]
      .filter(([name, value]) => name.length > 0 && name.length <= 40 && value.length <= 80
        && !SENSITIVE_QUERY_NAME.test(name.replace(/[^a-z0-9]/gi, ''))
        && !SECRET_LIKE_PATTERN.test(name) && !SECRET_LIKE_PATTERN.test(value))
      .sort(([aKey, aVal], [bKey, bVal]) => aKey.localeCompare(bKey) || aVal.localeCompare(bVal));
    const safeQuery = new URLSearchParams(kept).toString();
    return url.origin + url.pathname + (safeQuery ? '?' + safeQuery : '');
  } catch {
    return undefined;
  }
}
