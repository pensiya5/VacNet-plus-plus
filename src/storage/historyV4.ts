import { isClipMetadata, publicReplayUrl, rangeKey, type ClipMetadata } from '../domain/clipMetadata';
import { limitHistory, MAX_HISTORY_RECORDS, type HistoryRecord } from '../domain/history';
import { isPublishedTaskId } from '../domain/task';
import type { VerdictAnswer } from '../domain/verdict';

const legacy = { aim: 'aimassist', wall: 'wallhack', movement: 'autobhop', bot: 'bot' };

function clipKey(videoId: string, range: ClipMetadata['range']) {
  return 'video:' + videoId + rangeKey(range);
}

export function exportHistory(records: readonly HistoryRecord[], historyRepeats?: number) {
  const entries: Record<string, unknown> = {};
  let repeats = 0;
  for (const [index, record] of records.entries()) {
    const taskId = [record.publishedTaskId, record.taskId, record.recordId].find(isPublishedTaskId) ?? 'local-' + index;
    const videoId = [record.publishedVideoId, record.videoId].find(isPublishedTaskId) ?? taskId;
    const clip = record.clip ?? {};
    const key = clipKey(videoId, clip.range);
    const timestamp = Date.parse(record.completedAt);
    const modern = record.taskFormat === 'modern';
    const badClip = record.verdict.id === 'bad-clip';
    const answer = (group: string) => {
      const id = record.answers?.find(a => a.groupId === group)?.verdictId ?? record.verdict.id;
      return !badClip && (id === 'positive' || id === 'negative') ? id : 'skip';
    };
    const answers = Object.fromEntries(Object.entries(legacy).map(([group, field]) =>
      [field, modern ? 'skip' : answer(group)]));
    if (record.isRepeat) repeats++;
    const entryId = key + '|task:' + taskId + '|at:' + timestamp;
    entries[Object.hasOwn(entries, entryId) ? entryId + '|row:' + index : entryId] = {
      ...answers, ...(modern ? { cheating: answer('verdict') } : {}),
      taskId, sourceWebmUrl: publicReplayUrl(clip.sourceWebmUrl), videoId,
      range: clip.range, eventTime: clip.eventTime, reviewType: modern ? 'cheating' : 'legacy',
      clipCount: clip.clipCount, app: clip.app, matchTimestamp: clip.matchTimestamp,
      webmDuration: clip.webmDuration, identityVersion: 2, clipKey: key,
      deduplication: record.isRepeat ? 'exact-duplicate' : clip.deduplication ?? 'new-match',
      timestamp, badClip, verdictTick: clip.verdictTick ?? null,
    };
  }
  return JSON.stringify({ version: 4, entries, stats: { repeats: historyRepeats ?? repeats } }, null, 2);
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function readHistoryV4(input: Record<string, unknown>): { history: HistoryRecord[]; historyRepeats: number } | undefined {
  if (!object(input.entries) || !object(input.stats) || typeof input.stats.repeats !== 'number' || input.stats.repeats < 0 || !Number.isSafeInteger(input.stats.repeats)
    || Object.keys(input.entries).length > MAX_HISTORY_RECORDS) return;
  const records: HistoryRecord[] = [];
  for (const entry of Object.values(input.entries)) {
    if (!object(entry)) return;
    const { taskId, videoId, timestamp, reviewType, badClip, verdictTick } = entry;
    if (!isPublishedTaskId(taskId) || !isPublishedTaskId(videoId) || typeof timestamp !== 'number'
      || !Number.isSafeInteger(timestamp) || !Number.isFinite(new Date(timestamp).getTime())
      || (reviewType !== 'legacy' && reviewType !== 'cheating') || typeof badClip !== 'boolean'
      || entry.identityVersion !== 2) return;
    const clip = {
      sourceWebmUrl: publicReplayUrl(entry.sourceWebmUrl),
      range: entry.range, eventTime: entry.eventTime, clipCount: entry.clipCount, app: entry.app,
      matchTimestamp: entry.matchTimestamp, webmDuration: entry.webmDuration,
      deduplication: entry.deduplication, verdictTick: verdictTick ?? undefined,
    };
    if (!isClipMetadata(clip) || entry.clipKey !== clipKey(videoId, clip.range)) return;
    const modern = reviewType === 'cheating';
    const answers: VerdictAnswer[] = [];
    if (!badClip) {
      for (const [groupId, field] of Object.entries(modern ? { verdict: 'cheating' } : legacy)) {
        const value = entry[field];
        if (value !== 'positive' && value !== 'negative' && value !== 'skip') return;
        answers.push({ groupId, verdictId: value === 'skip' ? 'unclear' : value });
      }
    }
    const id = badClip ? 'bad-clip' : modern ? answers[0]!.verdictId : 'legacy';
    records.push({
      recordId: 'v4:' + records.length + ':' + taskId, taskId, publishedTaskId: taskId,
      videoId, publishedVideoId: videoId, clip, completedAt: new Date(timestamp).toISOString(),
      verdict: { id, label: id }, answers: badClip ? undefined : answers,
      taskFormat: modern ? 'modern' : 'legacy', activeWatchSeconds: 0,
      isRepeat: clip.deduplication === 'exact-duplicate',
    });
  }
  return { history: limitHistory(records), historyRepeats: input.stats.repeats };
}
