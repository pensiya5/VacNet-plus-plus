import { VERSION } from '@videojs/core';
import { createPortal } from 'preact/compat';
import { useEffect, useState } from 'preact/hooks';
import { liveCopy } from '../i18n/liveCopy';
import { messages, verdictLabel, type Locale } from '../i18n/messages';
import { describeClipFormat } from './LiveReviewChrome';
import {
  CLIP_RANGE_LABELS, displayMediaUrl, formatDecisionTime, localFingerprint, MATCH_ID_LABELS, mediaIdentity,
  nativeTaskMarker, nativeVerdictFields, readNativeSubmissionTick, readPublishedDetails, readScriptClipRange,
  resolveClipEventTime, selectedNativeVerdict, TASK_ID_LABELS, type NativeReview,
} from './nativeReview';
import { LiveIcon } from './LiveIcon';
import { PluginCards } from './plugins/PluginCards';
import type { PluginCard } from './plugins/pluginTypes';
import styles from './portal.module.css';
import live from './live.module.css';

export function LiveMetrics({
  locale,
  review,
  header,
  decisionSeconds,
  clipDate,
  eventTime,
  pluginCards = [],
  onCardAction,
  onCopied,
}: {
  locale: Locale;
  review: NativeReview;
  header: HTMLElement | null;
  decisionSeconds?: number;
  clipDate?: string;
  eventTime?: number;
  pluginCards?: readonly PluginCard[];
  onCardAction?: (pluginId: string, key: string, input?: string) => void;
  onCopied?: (ok: boolean) => void;
}) {
  const t = messages[locale];
  const copy = liveCopy[locale];
  const [, renderSample] = useState(0);
  const [copied, setCopied] = useState<boolean>();
  const [ids, setIds] = useState<{ task?: string; video?: string; composite?: string }>({});
  const { video } = review;
  const identity = mediaIdentity(video);
  const webmDisplay = displayMediaUrl(video);
  const marker = nativeTaskMarker(review);

  useEffect(() => {
    const timer = window.setInterval(() => renderSample((tick) => tick + 1), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    const compositeSource = marker || identity ? `${marker ?? ''}|${identity ?? ''}` : undefined;
    void Promise.all([
      localFingerprint(marker),
      localFingerprint(identity),
      localFingerprint(compositeSource),
    ]).then(([task, videoId, composite]) => {
      if (active) setIds({ task, video: videoId, composite });
    });
    return () => { active = false; };
  }, [marker, identity]);

  const { map } = readPublishedDetails(review.layout.ownerDocument);
  const published = (aliases: readonly string[]) => aliases.map((alias) => map.get(alias)).find(Boolean);
  const selection = selectedNativeVerdict(review.verdictColumn);
  const format = nativeVerdictFields(review.verdictColumn)?.format;
  const decision = selection?.answers.map(({ verdictId }) => verdictLabel(locale, selection.format, verdictId)).join(' · ');
  const submissionTick = readNativeSubmissionTick(review);
  const clipFormat = published(['clip format', 'формат клипа']) ?? describeClipFormat(video, identity);
  const scriptRange = readScriptClipRange(review.layout.ownerDocument);
  const derivedRange = scriptRange
    ? `${scriptRange.start.toFixed(3)} – ${scriptRange.end.toFixed(3)}`
    : Number.isFinite(video.duration) && video.duration > 0 ? `0.000 – ${video.duration.toFixed(3)}` : undefined;
  const eventSeconds = resolveClipEventTime(review, format, eventTime);
  const derivedEvent = eventSeconds !== undefined ? `${eventSeconds.toFixed(3)} ${t.seconds}` : undefined;
  const statusText = video.error ? copy.unavailable : video.readyState >= 1 ? copy.ready : copy.checkingMedia;
  const confirmButton = review.verdictColumn.querySelector<HTMLButtonElement>('#submitVerdictButton:not([hidden])');
  const confirmAvailable = Boolean(confirmButton && !confirmButton.disabled && !confirmButton.classList.contains('arming'));
  const submitting = Boolean(confirmButton?.classList.contains('arming'));

  const sections = [
    {
      title: copy.clip,
      rows: [
        [t.taskId, published(TASK_ID_LABELS) ?? ids.task],
        [copy.webmUrl, webmDisplay],
        [t.videoId, published(['video id', 'id видео']) ?? ids.video],
        [copy.matchId, published(MATCH_ID_LABELS)],
        [copy.app, published(['application', 'app', 'приложение'])],
        [copy.reviewType, published(['review type', 'тип проверки']) ?? (format ? t[format] : undefined)],
        [copy.clipFormat, clipFormat],
        [copy.clipRange, published(CLIP_RANGE_LABELS) ?? derivedRange],
        [copy.eventTime, published(['event time', 'время события']) ?? derivedEvent],
        [copy.clipDate, clipDate ?? published(['clip date', 'дата клипа'])],
        [copy.compositeKey, ids.composite],
        [copy.identificationStatus, statusText],
      ],
    },
    {
      title: copy.reviewStatus,
      rows: [
        [copy.reviewStage, statusText],
        [copy.verdictDraft, decision],
        [copy.decisionTime, decisionSeconds !== undefined ? formatDecisionTime(decisionSeconds) : undefined],
        [copy.submissionTick, submissionTick],
        [copy.confirmAvailability, confirmAvailable ? copy.available : copy.unavailable],
        [copy.submissionStatus, submitting ? (confirmButton?.textContent?.trim() || t.submitting) : copy.notRunning],
      ],
    },
    {
      title: copy.metricsRuntime,
      rows: [
        [copy.playerVersion, VERSION],
        [t.language, locale],
        [t.speed, video.playbackRate + '×'],
        [t.seek, video.currentTime.toFixed(2) + ' ' + t.seconds],
      ],
    },
  ];

  async function copyMetrics() {
    try {
      await navigator.clipboard.writeText(sections.map(({ title, rows }) =>
        [title, ...rows.map(([label, value]) => label + ': ' + (value ?? '–'))].join('\n')).join('\n\n'));
      setCopied(true);
      onCopied?.(true);
    } catch {
      setCopied(false);
      onCopied?.(false);
    }
  }

  return <div className={live.sections}>
    {header && createPortal(<button type="button" className={live.iconButton + ' ' + live.headerActionButton}
      onClick={() => void copyMetrics()} title={copy.copyMetricsHint} aria-label={copy.copyMetrics}>
      <LiveIcon name="copy" />
    </button>, header)}
    <PluginCards cards={pluginCards} variant="metrics" onAction={(pluginId, key, input) => onCardAction?.(pluginId, key, input)} />
    {copied !== undefined && <p className={copied ? styles.muted : styles.error} role="status">{copied ? copy.copied : copy.copyFailed}</p>}
    {sections.map(({ title, rows }) => <section key={title}>
      <h3>{title}</h3>
      <dl className={styles.stats}>{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? '–'}</dd></div>)}</dl>
    </section>)}
  </div>;
}
