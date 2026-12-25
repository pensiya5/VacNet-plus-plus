import { expect, it } from 'vitest';
import { createReviewService } from '../../../src/portal/reviewService';
import { exportHistory } from '../../../src/storage/historyV4';
import { defaultStorageState } from '../../../src/storage/schema';
import { parseImport } from '../../../src/storage/transfer';
import { createMemoryStorage } from './memoryStorage';

const clipKey = 'video:abcd|start:47|end:12047';
const entry = {
  taskId: '123', videoId: 'abcd', sourceWebmUrl: 'https://replay-video.valve.net/cs_overwatch/cl_abcd.webm',
  range: { start: 0.04722, end: 12.04722 }, eventTime: -1, reviewType: 'cheating',
  cheating: 'positive', aimassist: 'skip', wallhack: 'skip', autobhop: 'skip', bot: 'skip',
  clipCount: '17', app: '730', matchTimestamp: 1700000000, webmDuration: 12.03,
  identityVersion: 2, clipKey, deduplication: 'new-match', timestamp: 1700000000000,
  badClip: false, verdictTick: 123.45,
};

function file(data: object) {
  return { version: 4, stats: { repeats: 3 }, entries: { [clipKey + '|task:123|at:1700000000000']: data } };
}

it('restores only the journal and preserves the independent v4 repeat count', async () => {
  const state = defaultStorageState();
  state.settings.presetsEnabled = true;
  const service = createReviewService(createMemoryStorage(state).repository);
  const input = file({ ...entry, sourceWebmUrl: entry.sourceWebmUrl + '?token=private#fragment' });
  expect((await service.importBackup(JSON.stringify(input))).ok).toBe(true);
  const saved = await service.loadState();
  if (!saved.ok) throw Error(saved.error.message);
  expect(saved.value.settings).toEqual(state.settings);
  expect(JSON.stringify(saved.value)).not.toContain('private');
  expect(JSON.parse(exportHistory(saved.value.history, saved.value.historyRepeats))).toEqual(file(entry));
});

it('merges v4 and full backups without replacing preferences, presets or counting repeats twice', async () => {
  const state = defaultStorageState();
  state.settings.presetsEnabled = true;
  state.presets.push({ slot: 1, name: 'Local', format: 'modern', instantSubmit: false,
    answers: [{ groupId: 'verdict', verdictId: 'positive' }] });
  const memory = createMemoryStorage(state);
  const service = createReviewService(memory.repository);
  expect((await service.mergeHistory('{')).ok).toBe(false);
  expect(memory.getWrites()).toBe(0);
  const v4 = JSON.stringify(file({ ...entry, deduplication: 'exact-duplicate' }));
  const first = await service.mergeHistory(v4);
  if (!first.ok) throw Error(first.error);
  expect(first.value.history).toHaveLength(1);
  const full = { ...defaultStorageState(), history: first.value.history, plugins: [] };
  await service.mergeHistory(JSON.stringify(full));
  await service.mergeHistory(v4);
  expect(memory.getValue()).toEqual({ ...state, history: first.value.history, historyRepeats: 3 });
});

it('maps legacy groups and rejects inconsistent clip keys and invalid answers', () => {
  const legacy = { ...entry, reviewType: 'legacy', cheating: undefined, aimassist: 'negative', autobhop: 'positive', verdictTick: null };
  const result = parseImport(JSON.stringify(file(legacy)));
  if (!result.ok) throw Error(result.error.message);
  expect(result.value.history[0]?.answers?.map(a => a.verdictId)).toEqual(['negative', 'unclear', 'positive', 'unclear']);
  expect(JSON.parse(exportHistory(result.value.history, result.value.historyRepeats))).toEqual(file(legacy));
  for (const patch of [{ clipKey: 'wrong' }, { bot: 'invalid' }, { range: { start: 10, end: 2 } }]) {
    expect(parseImport(JSON.stringify(file({ ...legacy, ...patch }))).ok).toBe(false);
  }
});

it('distinguishes segments from exact repeats when recording the same video', async () => {
  const service = createReviewService(createMemoryStorage(undefined).repository);
  for (const [taskId, start] of [['one', 0], ['two', 10], ['three', 10]] as const) {
    await service.recordObservedReview({
      taskId, videoId: 'abcd', clip: { range: { start, end: start + 10 } },
      format: 'modern', badClip: true, activeWatchSeconds: 0, taskSeconds: 1,
    });
  }
  const state = await service.loadState();
  if (!state.ok) throw Error(state.error.message);
  expect(state.value.history.map(r => r.clip?.deduplication)).toEqual(['new-match', 'new-clip', 'exact-duplicate']);
  expect(JSON.parse(exportHistory(state.value.history)).stats.repeats).toBe(1);
});
