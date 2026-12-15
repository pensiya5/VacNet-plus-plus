export interface ClipMetadata {
  sourceWebmUrl?: string;
  range?: { start: number; end: number };
  eventTime?: number;
  clipCount?: string;
  app?: string;
  matchTimestamp?: number;
  webmDuration?: number;
  verdictTick?: number;
  deduplication?: 'new-match' | 'new-clip' | 'exact-duplicate';
}

export function publicReplayUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  return value.split(/[?#]/, 1)[0]?.match(/^https:\/\/replay-video\.valve\.net\/cs_overwatch\/cl_[a-z0-9_-]{1,120}\.webm$/i)?.[0];
}

export function isClipMetadata(value: unknown): value is ClipMetadata {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const clip = value as ClipMetadata;
  return Object.keys(clip).every(key => [
    'sourceWebmUrl', 'range', 'eventTime', 'clipCount', 'app', 'matchTimestamp',
    'webmDuration', 'verdictTick', 'deduplication',
  ].includes(key))
    && (clip.sourceWebmUrl === undefined || publicReplayUrl(clip.sourceWebmUrl) === clip.sourceWebmUrl)
    && (clip.range === undefined || (!!clip.range && Object.keys(clip.range).length === 2
      && Number.isFinite(clip.range.start) && Number.isFinite(clip.range.end)
      && clip.range.start >= 0 && clip.range.end >= clip.range.start))
    && [clip.clipCount, clip.app].every(n => n === undefined || (typeof n === 'string' && /^\d{1,20}$/.test(n)))
    && [clip.eventTime, clip.matchTimestamp, clip.webmDuration, clip.verdictTick].every(n => n === undefined || Number.isFinite(n))
    && (clip.deduplication === undefined || clip.deduplication === 'new-match'
      || clip.deduplication === 'new-clip' || clip.deduplication === 'exact-duplicate');
}

export function rangeKey(range: ClipMetadata['range']) {
  return range ? '|start:' + Math.round(range.start * 1000) + '|end:' + Math.round(range.end * 1000) : '';
}
