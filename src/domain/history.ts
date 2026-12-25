import type { TaskFormat } from './task';
import type { Verdict, VerdictAnswer, VerdictId } from './verdict';
import { rangeKey, type ClipMetadata } from './clipMetadata';

export interface HistoryRecord {
  clip?: ClipMetadata;
  recordId: string;
  taskId?: string;
  publishedTaskId?: string;
  videoId?: string;
  publishedVideoId?: string;
  matchUrl?: string;
  completedAt: string;
  verdict: Verdict;
  answers?: VerdictAnswer[];
  taskFormat: TaskFormat;
  matchId?: string;
  isRepeat: boolean;
  activeWatchSeconds: number;
  taskSeconds?: number;
}

interface ClipIdentity {
  taskId?: string;
  publishedTaskId?: string;
  videoId?: string;
  publishedVideoId?: string;
  range?: ClipMetadata['range'];
  matchId?: string;
}

function sameVideo(entry: HistoryRecord, current: ClipIdentity) {
  // Native records have a media fingerprint. A v4 file only carries the public ID.
  if (current.videoId && entry.videoId && entry.videoId !== entry.publishedVideoId) {
    return entry.videoId === current.videoId;
  }
  return (current.publishedVideoId !== undefined && entry.publishedVideoId === current.publishedVideoId)
    || (current.videoId !== undefined && entry.videoId === current.videoId);
}

export function sameSegment(entry: HistoryRecord, current: ClipIdentity) {
  return sameVideo(entry, current) && (!current.range || !entry.clip?.range
    || rangeKey(current.range) === rangeKey(entry.clip.range));
}

export interface ClipNovelty {
  video?: 'new' | 'repeat';
  clip?: 'new' | 'repeat';
}

function matchesVideoId(entry: HistoryRecord, current: ClipIdentity) {
  if (current.publishedVideoId !== undefined && entry.publishedVideoId !== undefined) {
    return entry.publishedVideoId === current.publishedVideoId;
  }
  return sameVideo(entry, current);
}

function matchesClipId(entry: HistoryRecord, current: ClipIdentity) {
  if (current.publishedTaskId !== undefined && entry.publishedTaskId !== undefined) {
    return entry.publishedTaskId === current.publishedTaskId;
  }
  if (current.taskId && entry.taskId && entry.taskId !== entry.publishedTaskId) {
    return entry.taskId === current.taskId;
  }
  return (current.publishedTaskId !== undefined && entry.publishedTaskId === current.publishedTaskId)
    || (current.taskId !== undefined && entry.taskId === current.taskId);
}

export function computeClipNovelty(
  history: readonly HistoryRecord[],
  current: ClipIdentity,
): ClipNovelty {
  const hasVideoId = Boolean(current.publishedVideoId || current.videoId);
  const hasClipId = Boolean(current.publishedTaskId || current.taskId);
  return {
    video: hasVideoId
      ? (history.some((entry) => matchesVideoId(entry, current)) ? 'repeat' : 'new')
      : undefined,
    clip: hasClipId
      ? (history.some((entry) => matchesClipId(entry, current)) ? 'repeat' : 'new')
      : undefined,
  };
}

export function computeClipDeduplication(
  history: readonly HistoryRecord[],
  current: ClipIdentity,
): NonNullable<ClipMetadata['deduplication']> | null {
  if (!current.publishedVideoId && !current.videoId && !current.publishedTaskId && !current.taskId && !current.matchId) return null;
  const isExact = history.some((entry) =>
    sameSegment(entry, current)
    || (current.publishedTaskId !== undefined && entry.publishedTaskId === current.publishedTaskId)
    || (current.taskId !== undefined && entry.taskId === current.taskId));
  if (isExact) return 'exact-duplicate';
  if (history.some(entry => sameVideo(entry, current) || (current.matchId !== undefined && entry.matchId === current.matchId))) {
    return 'new-clip';
  }
  return 'new-match';
}

// Only accept public match paths. Never persist signed media URLs or query strings.
export function isMatchUrl(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 256
    && /^https:\/\/www\.counter-strike\.net\/(?:[a-zA-Z0-9_-]+\/)*match(?:es)?\/[a-zA-Z0-9_-]+\/?$/.test(value);
}

export const MAX_HISTORY_RECORDS = 1_000;

export function mergeHistory(local: readonly HistoryRecord[], incoming: readonly HistoryRecord[]): HistoryRecord[] {
  const records = new Set<string>();
  const tasks = new Set<string>();
  function remember(record: HistoryRecord) {
    records.add(record.recordId);
    if (record.taskId) tasks.add(record.taskId);
    if (record.publishedTaskId) tasks.add(record.publishedTaskId);
  }
  local.forEach(remember);
  const additions: HistoryRecord[] = [];
  // Both import formats are chronological. Prefer the last attempt within the file.
  for (const record of [...incoming].reverse()) {
    if (records.has(record.recordId) || (record.taskId && tasks.has(record.taskId))
      || (record.publishedTaskId && tasks.has(record.publishedTaskId))) continue;
    remember(record);
    additions.push(record);
  }
  return limitHistory([...additions.reverse(), ...local]);
}

export function limitHistory(records: HistoryRecord[]): HistoryRecord[] {
  if (records.length <= 1) return [...records];
  const parsed = records.map((record) => ({ record, timestamp: Date.parse(record.completedAt) }));
  let sorted = true;
  for (let index = 1; index < parsed.length; index++) {
    if (parsed[index - 1]!.timestamp > parsed[index]!.timestamp) {
      sorted = false;
      break;
    }
  }
  if (!sorted) parsed.sort((left, right) => left.timestamp - right.timestamp);
  return parsed.slice(-MAX_HISTORY_RECORDS).map(({ record }) => record);
}

export interface HistoryFilters {
  query?: string;
  verdict?: string;
  repeats?: 'only' | 'exclude';
  from?: string;
  to?: string;
  sort?: 'newest' | 'oldest';
}

export function localDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function selectHistory(records: readonly HistoryRecord[], filters: HistoryFilters = {}): HistoryRecord[] {
  const query = filters.query?.trim().toLowerCase();
  const order = filters.sort === 'oldest' ? 1 : -1;
  return records.filter((record) => {
    if (query && ![record.recordId, record.publishedTaskId, record.publishedVideoId, record.taskId, record.videoId, record.matchId].some((id) => id?.toLowerCase().includes(query))) return false;
    if (filters.verdict && filters.verdict !== record.verdict.id
      && !record.answers?.some(({ verdictId }) => verdictId === filters.verdict)) return false;
    if (filters.repeats && record.isRepeat !== (filters.repeats === 'only')) return false;
    const day = localDay(new Date(record.completedAt));
    return (!filters.from || day >= filters.from) && (!filters.to || day <= filters.to);
  }).sort((a, b) => order * (Date.parse(a.completedAt) - Date.parse(b.completedAt)));
}

export function summarizeHistory(records: readonly HistoryRecord[]) {
  const verdicts = new Map<string, number>();
  const legacyOutcomes = new Map<string, { groupId: string; total: number; counts: Record<VerdictId, number> }>();
  let repeatCount = 0;
  let activeWatchSeconds = 0;
  let measuredTasks = 0;
  let totalTaskSeconds = 0;

  for (const record of records) {
    if (record.taskFormat === 'legacy' && record.answers?.length) {
      for (const { groupId, verdictId } of record.answers) {
        const group = legacyOutcomes.get(groupId) ?? { groupId, total: 0, counts: { positive: 0, unclear: 0, negative: 0 } };
        group.total += 1;
        group.counts[verdictId] += 1;
        legacyOutcomes.set(groupId, group);
      }
    } else {
      verdicts.set(record.verdict.id, (verdicts.get(record.verdict.id) ?? 0) + 1);
    }
    if (record.isRepeat) repeatCount += 1;
    activeWatchSeconds += record.activeWatchSeconds;
    if (record.taskSeconds !== undefined) {
      measuredTasks += 1;
      totalTaskSeconds += record.taskSeconds;
    }
  }

  return {
    reviewCount: records.length, repeatCount, activeWatchSeconds,
    averageTaskSeconds: measuredTasks ? totalTaskSeconds / measuredTasks : null,
    verdicts: [...verdicts].map(([id, count]) => ({ id, count })),
    legacyOutcomes: [...legacyOutcomes.values()],
  };
}
