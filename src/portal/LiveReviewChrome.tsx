import { useLayoutEffect, useRef } from 'preact/hooks';
import { publicReplayUrl } from '../domain/clipMetadata';
import type { ClipNovelty } from '../domain/history';
import { isPublishedMatchId, isPublishedTaskId, type TaskFormat } from '../domain/task';
import { liveCopy } from '../i18n/liveCopy';
import { messages, type Locale } from '../i18n/messages';
import { mountSourceLink } from './headerChrome';
import {
  localFingerprint, MATCH_ID_LABELS, mediaIdentity, NATIVE_MARKER_SELECTOR, readPublishedDetails,
  resolveClipEventTime, TASK_ID_LABELS, type NativeReview,
} from './nativeReview';

const metadataSources = '#detailsModalContent, .ClipCount, .panel-clipcount';
const taskIdLabels = TASK_ID_LABELS;
const videoIdLabels = ['video id', 'id видео'];
const videoStatusLabels = [...new Set(Object.values(liveCopy).map(({ videoStatus }) => videoStatus.toLowerCase()))];
const clipStatusLabels = [...new Set(Object.values(liveCopy).map(({ clipStatus }) => clipStatus.toLowerCase()))];
const clipRangeLabels = ['segment', 'clip range', 'отрезок', 'отрезок клипа'];
const eventTimeLabels = ['event time', 'время события'];
const freshValues = new Set([...Object.values(liveCopy).map(({ clipNew }) => clipNew.toLowerCase()), 'новое']);
const repeatValues = new Set(Object.values(liveCopy).map(({ clipRepeat }) => clipRepeat.toLowerCase()));
const segmentPattern = /^(\d+(?:[.,]\d+)?)\s*[-–—]\s*(\d+(?:[.,]\d+)?)$/;

const metadataFields = [
  { key: 'videoStatus', aliases: videoStatusLabels },
  { key: 'clipStatus', aliases: clipStatusLabels },
  { key: 'clipDate', aliases: ['clip date', 'дата клипа'] },
  { key: 'videoId', aliases: videoIdLabels },
  { key: 'taskId', aliases: taskIdLabels },
  { key: 'clipRange', aliases: clipRangeLabels },
  { key: 'eventTime', aliases: eventTimeLabels },
] as const;

// Keep omitted portal fields out of the extra rows as well.
const knownAliases = new Set([
  ...metadataFields.flatMap((field) => [...field.aliases]),
  ...MATCH_ID_LABELS,
  'app',
  ...Object.values(liveCopy).flatMap(({ app, reviewType, clipFormat }) =>
    [app, reviewType, clipFormat].map((label) => label.toLowerCase())),
]);

export function readHistoryMetadata(document: Document, source?: string) {
  const { map, matchUrl } = readPublishedDetails(document);
  const pick = (aliases: readonly string[]) => aliases.map(key => map.get(key)).find(Boolean);
  const segment = pick(clipRangeLabels)?.replaceAll(',', '.').match(segmentPattern);
  const event = pick(eventTimeLabels)?.replace(',', '.');
  const readId = (labels: readonly string[]) => labels.map((label) => map.get(label)).find(isPublishedTaskId);
  return {
    range: segment && Number(segment[2]) >= Number(segment[1]) ? { start: Number(segment[1]), end: Number(segment[2]) } : undefined,
    eventTime: event && /^-?\d+(?:\.\d+)?$/.test(event) ? Number(event) : undefined,
    publishedTaskId: readId(taskIdLabels),
    publishedVideoId: readId(videoIdLabels) ?? publicReplayUrl(source)?.match(/\/cl_([a-f0-9]{64})\.webm$/i)?.[1],
    matchId: MATCH_ID_LABELS.map((label) => map.get(label)).find(isPublishedMatchId),
    matchUrl,
  };
}

export function describeClipFormat(video: HTMLVideoElement, identity?: string) {
  const matchingSource = Array.from(video.querySelectorAll('source')).find((source) => source.src === video.currentSrc);
  const mime = (matchingSource ?? video.querySelector('source'))?.type.split(';')[0]?.trim();
  const extension = identity?.match(/\.(webm|mp4|ogg)$/i)?.[1];
  const mediaType = mime && /^video\/[a-z0-9.+-]{1,32}$/i.test(mime) ? mime : extension && 'video/' + extension.toLowerCase();
  const dimensions = video.videoWidth > 0 && video.videoHeight > 0 ? `${video.videoWidth}×${video.videoHeight}` : undefined;
  return [mediaType, dimensions].filter(Boolean).join(' · ') || undefined;
}

export function LiveReviewChrome({
  review,
  locale,
  format,
  novelty,
  clipDate,
  eventTime,
}: {
  review: NativeReview;
  locale: Locale;
  format?: TaskFormat;
  novelty?: ClipNovelty;
  clipDate?: string;
  eventTime?: number;
}) {
  const copy = liveCopy[locale];
  const t = messages[locale];
  const noveltyRef = useRef<ClipNovelty | undefined>(novelty);
  noveltyRef.current = novelty;
  const clipDateRef = useRef<string | undefined>(clipDate);
  clipDateRef.current = clipDate;
  const formatRef = useRef<TaskFormat | undefined>(format);
  formatRef.current = format;
  const eventTimeRef = useRef<number | undefined>(eventTime);
  eventTimeRef.current = eventTime;
  const updateDetailsRef = useRef<(() => void) | undefined>(undefined);

  useLayoutEffect(() => {
    if (review.header) return mountSourceLink(review.header, copy.source);
  }, [review, copy.source]);

  useLayoutEffect(() => {
    const { verdictColumn, video } = review;
    const document = verdictColumn.ownerDocument;
    const heading = document.createElement('h2');
    heading.className = 'vacnet-verdict-title';
    heading.tabIndex = -1;
    heading.textContent = copy.verdict;
    heading.lang = locale;

    const subtitle = document.createElement('p');
    subtitle.className = 'vacnet-verdict-subtitle';
    subtitle.textContent = copy.verdictSubtitle;
    subtitle.lang = locale;

    if (!review.viewOnly) {
      const panelHeader = verdictColumn.querySelector(':scope > .panel-header');
      if (panelHeader) panelHeader.after(heading, subtitle);
      else verdictColumn.prepend(heading, subtitle);
    }

    const actions = verdictColumn.querySelector('.submitbuttons');
    if (format) verdictColumn.setAttribute('data-vacnet-format', format);

    const details = document.createElement('section');
    details.className = 'vacnet-clip-details';
    details.lang = locale;
    details.setAttribute('aria-label', copy.clipDetails);
    const detailsHeading = document.createElement('h3');
    detailsHeading.textContent = copy.clipDetails;
    const table = document.createElement('dl');
    const fields = metadataFields.map((field) => {
      const label = document.createElement('dt');
      label.textContent = field.key === 'taskId' ? t.taskId : field.key === 'videoId' ? t.videoId : copy[field.key];
      const cell = document.createElement('dd');
      cell.dataset.field = field.key;
      table.append(label, cell);
      return { ...field, label, cell };
    });
    const extraNodes: HTMLElement[] = [];
    details.append(detailsHeading, table);
    const total = document.createElement('p');
    total.className = 'vacnet-reviewed-total';
    if (actions) actions.after(details);
    else verdictColumn.append(details);
    if (!review.viewOnly) {
      total.lang = locale;
      details.after(total);
    }

    let active = true;
    let videoFingerprint: string | undefined;
    let lastIdentity: string | undefined;

    function syncVideoFingerprint() {
      const identity = mediaIdentity(video);
      if (identity === lastIdentity) return;
      lastIdentity = identity;
      videoFingerprint = undefined;
      if (!identity) return;
      void localFingerprint(identity).then((id) => {
        if (!active || lastIdentity !== identity) return;
        videoFingerprint = id;
        updateDetails();
      });
    }

    function updateDetails() {
      const { map, rows } = readPublishedDetails(document);
      const derivedRange = Number.isFinite(video.duration) && video.duration > 0 ? `0.000 → ${video.duration.toFixed(3)}` : undefined;
      const marker = resolveClipEventTime(review, formatRef.current, eventTimeRef.current);
      const derivedEvent = marker !== undefined ? `${marker.toFixed(3)} ${t.seconds}` : undefined;
      const currentNovelty = noveltyRef.current;

      for (const { key, aliases, label, cell } of fields) {
        const websiteValue = aliases.map((alias) => map.get(alias)).find((value) => value !== undefined);
        const derived = key === 'videoStatus' ? currentNovelty?.video
          : key === 'clipStatus' ? currentNovelty?.clip
            : key === 'videoId' ? videoFingerprint
              : key === 'eventTime' ? derivedEvent
                : undefined;
        const isStatus = key === 'videoStatus' || key === 'clipStatus';
        const resolved = key === 'clipRange'
          ? websiteValue?.replace(segmentPattern, '$1 → $2') ?? derivedRange
          : key === 'clipDate'
            ? clipDateRef.current ?? websiteValue
            : isStatus
              ? derived ?? websiteValue
              : websiteValue ?? derived;
        const normalized = isStatus ? resolved?.toLowerCase() : undefined;
        const fresh = normalized !== undefined && freshValues.has(normalized);
        const repeated = normalized !== undefined && repeatValues.has(normalized);
        const text = fresh ? copy.clipNew : repeated ? copy.clipRepeat : resolved ?? '';
        label.hidden = cell.hidden = !text;
        if (cell.textContent !== text) cell.textContent = text;
        cell.toggleAttribute('data-fresh', fresh);
        cell.toggleAttribute('data-repeat', repeated);
      }

      while (extraNodes.length > 0) extraNodes.pop()?.remove();
      for (const extra of rows) {
        if (knownAliases.has(extra.key)) continue;
        const dt = document.createElement('dt');
        dt.textContent = extra.label;
        const dd = document.createElement('dd');
        dd.textContent = extra.value;
        table.append(dt, dd);
        extraNodes.push(dt, dd);
      }

      const count = document.querySelector('.PageHeader .ClipCount')?.textContent?.match(/\d[\d.,\s]*\d|\d/)?.[0]
        ?? verdictColumn.querySelector('.panel-clipcount b')?.textContent?.trim();
      total.hidden = review.viewOnly || !count;
      const summary = count ? `${copy.reviewedTotal} ${count}` : '';
      if (total.textContent !== summary) total.textContent = summary;
      details.hidden = fields.every(({ cell }) => cell.hidden) && extraNodes.length === 0;
    }

    const observer = new MutationObserver((records) => {
      const changed = records.some(({ target, addedNodes, removedNodes }) => {
        const parent = target instanceof Element ? target : target.parentElement;
        return parent?.closest(metadataSources) || [...addedNodes, ...removedNodes].some((node) =>
          node instanceof Element && (node.matches(metadataSources) || node.querySelector(metadataSources)));
      });
      if (!changed) return;
      updateDetails();
    });
    const markerObserver = new MutationObserver((records) => {
      const markerChanged = records.some(({ target, addedNodes, removedNodes }) => {
        const el = target instanceof Element ? target : target.parentElement;
        return Boolean(el?.closest(NATIVE_MARKER_SELECTOR))
          || [...addedNodes, ...removedNodes].some((node) =>
            node instanceof Element && (node.matches(NATIVE_MARKER_SELECTOR) || node.querySelector(NATIVE_MARKER_SELECTOR)));
      });
      if (markerChanged) updateDetails();
    });
    const onMedia = () => {
      syncVideoFingerprint();
      updateDetails();
    };
    updateDetailsRef.current = updateDetails;
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    markerObserver.observe(review.videoColumn, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'class', 'hidden', 'data-time', 'data-event-time'],
    });
    verdictColumn.addEventListener('change', updateDetails);
    video.addEventListener('loadedmetadata', onMedia);
    video.addEventListener('durationchange', onMedia);
    video.addEventListener('emptied', onMedia);
    syncVideoFingerprint();
    updateDetails();

    return () => {
      active = false;
      updateDetailsRef.current = undefined;
      observer.disconnect();
      markerObserver.disconnect();
      verdictColumn.removeEventListener('change', updateDetails);
      video.removeEventListener('loadedmetadata', onMedia);
      video.removeEventListener('durationchange', onMedia);
      video.removeEventListener('emptied', onMedia);
      verdictColumn.removeAttribute('data-vacnet-format');
      [heading, subtitle, details, total].forEach((element) => element?.remove());
    };
  }, [review, locale, format, copy, t]);

  useLayoutEffect(() => {
    updateDetailsRef.current?.();
  }, [novelty?.video, novelty?.clip, clipDate, eventTime]);

  return null;
}
