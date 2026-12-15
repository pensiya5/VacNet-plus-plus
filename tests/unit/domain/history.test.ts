import { expect, it } from 'vitest';
import { computeClipNovelty, limitHistory, selectHistory, summarizeHistory, type HistoryRecord } from '../../../src/domain/history';

function record(index: number): HistoryRecord {
  return {
    recordId: String(index),
    completedAt: new Date(index * 1000).toISOString(),
    verdict: { id: 'reviewed', label: 'Reviewed' },
    taskFormat: 'modern',
    isRepeat: false,
    activeWatchSeconds: 1,
  };
}

it('keeps only the newest 1000 history records', () => {
  const records = Array.from({ length: 1001 }, (_, index) => record(index));

  const limited = limitHistory(records);

  expect(limited).toHaveLength(1000);
  expect(limited[0]?.recordId).toBe('1');
  expect(limited.at(-1)?.recordId).toBe('1000');
});

it('finds matching video IDs and limits the date range to completed records', () => {
  const records = [
    { ...record(1), completedAt: new Date(2026, 10, 18, 12).toISOString(), videoId: 'VIDEO-42', matchId: 'MATCH-7' },
    { ...record(2), completedAt: new Date(2026, 10, 19, 12).toISOString(), videoId: 'VIDEO-42', matchId: 'MATCH-7', isRepeat: true },
    { ...record(3), completedAt: new Date(2026, 10, 19, 12).toISOString(), videoId: 'VIDEO-50', matchId: 'MATCH-9' },
  ];

  expect(selectHistory(records, { query: 'video-42', from: '2026-11-18', to: '2026-11-18' }))
    .toEqual([records[0]]);
  expect(selectHistory(records, { query: 'video-42', repeats: 'only' })).toEqual([records[1]]);
  expect(selectHistory(records, { query: 'match-9' })).toEqual([records[2]]);
  expect(selectHistory([records[0]!, records[2]!], { sort: 'oldest' }).map((item) => item.recordId))
    .toEqual(['1', '3']);
  expect(selectHistory([records[0]!, records[2]!], { sort: 'newest' }).map((item) => item.recordId))
    .toEqual(['3', '1']);
});

it('computes totals from saved reviews and skips unknown task durations in the average', () => {
  const records = [record(1), { ...record(2), taskSeconds: 18, activeWatchSeconds: 6, isRepeat: true }];

  expect(summarizeHistory(records)).toEqual({
    reviewCount: 2, repeatCount: 1, activeWatchSeconds: 7, averageTaskSeconds: 18,
    verdicts: [{ id: 'reviewed', count: 2 }],
    legacyOutcomes: [],
  });
});

it('counts answers per legacy category instead of classifying the task format as a verdict', () => {
  const legacy = {
    ...record(2), taskFormat: 'legacy' as const, verdict: { id: 'legacy', label: 'legacy' },
    answers: [{ groupId: 'aim', verdictId: 'positive' as const }],
  };
  const records = [legacy, { ...legacy, recordId: '3', answers: [{ groupId: 'aim', verdictId: 'negative' as const }] }];

  expect(summarizeHistory(records)).toMatchObject({
    verdicts: [],
    legacyOutcomes: [{ groupId: 'aim', total: 2, counts: { positive: 1, unclear: 0, negative: 1 } }],
  });
});

it('sorts unsorted records by completion timestamp when limiting history', () => {
  const limited = limitHistory([record(30), record(10), record(20)]);
  expect(limited.map((item) => item.recordId)).toEqual(['10', '20', '30']);
});

it('compares video novelty against video ID and clip novelty against clip ID independently', () => {
  const history: HistoryRecord[] = [{
    ...record(1),
    taskId: 'task-fp-1',
    publishedTaskId: 'clip-101',
    videoId: 'video-fp-1',
    publishedVideoId: 'video-432',
    matchId: 'match-777',
  }];

  expect(computeClipNovelty(history, {})).toEqual({ video: undefined, clip: undefined });
  expect(computeClipNovelty(history, {
    publishedVideoId: 'video-999',
    publishedTaskId: 'clip-202',
    matchId: 'match-777',
  })).toEqual({ video: 'new', clip: 'new' });
  expect(computeClipNovelty(history, {
    publishedVideoId: 'video-432',
    publishedTaskId: 'clip-202',
  })).toEqual({ video: 'repeat', clip: 'new' });
  expect(computeClipNovelty(history, {
    publishedVideoId: 'video-999',
    publishedTaskId: 'clip-101',
  })).toEqual({ video: 'new', clip: 'repeat' });
  expect(computeClipNovelty(history, {
    publishedVideoId: 'video-432',
    publishedTaskId: 'clip-101',
  })).toEqual({ video: 'repeat', clip: 'repeat' });
  expect(computeClipNovelty(history, {
    videoId: 'video-fp-1',
    taskId: 'task-fp-2',
  })).toEqual({ video: 'repeat', clip: 'new' });
});
