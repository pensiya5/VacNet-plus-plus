import { computeClipDeduplication, limitHistory, mergeHistory, type HistoryRecord } from '../domain/history';
import type { TaskFormat } from '../domain/task';
import { failure, success, type Result } from '../domain/result';
import { sameVerdictPreset, type VerdictAnswer, type VerdictPreset } from '../domain/verdict';
import type { PlayerPreferences } from '../player/playerState';
import { loadStorageState, type MigrationError } from '../storage/migrations';
import type { StorageRepository } from '../storage/repository';
import { isVerdictPreset, type ReviewAppearance, type StorageState } from '../storage/schema';
import { parseImport } from '../storage/transfer';

export type LiveObservation = {
  clip?: HistoryRecord['clip'];
  taskId: string;
  publishedTaskId?: string;
  videoId?: string;
  matchId?: string;
  publishedVideoId?: string;
  matchUrl?: string;
  format: TaskFormat;
  activeWatchSeconds: number;
  taskSeconds: number;
} & ({ answers: VerdictAnswer[]; badClip?: never } | { badClip: true; answers?: never });

type StorageError = 'storage' | 'invalid-import' | 'invalid-preset';
export type EditableSettings = Pick<StorageState['settings'], 'presetsEnabled'> & {
  player: Partial<PlayerPreferences>;
  reviewAppearance: Partial<ReviewAppearance>;
};

export function createReviewService(repository: StorageRepository) {
  let queue = Promise.resolve();

  function runExclusive<T>(operation: () => Promise<T>): Promise<T> {
    const pending = queue.then(operation);
    queue = pending.then(() => undefined, () => undefined);
    return pending;
  }

  function loadState(): Promise<Result<StorageState, MigrationError>> {
    return runExclusive(() => loadStorageState(repository));
  }

  function updateState(transform: (state: StorageState) => StorageState | 'invalid-preset'): Promise<Result<StorageState, StorageError>> {
    return runExclusive(async () => {
      try {
        const state = await loadStorageState(repository);
        if (!state.ok) return failure('storage');
        const next = transform(state.value);
        if (next === 'invalid-preset') return failure(next);
        await repository.write(next);
        return success(next);
      } catch {
        return failure('storage');
      }
    });
  }

  async function savePreset(preset: VerdictPreset, expected?: VerdictPreset): Promise<Result<StorageState, StorageError>> {
    if (!isVerdictPreset(preset) || (expected !== undefined && !isVerdictPreset(expected))) {
      return failure('invalid-preset');
    }
    const { slot, name, format, instantSubmit, color } = preset;
    const sanitized: VerdictPreset = {
      slot,
      name: name.trim(),
      format,
      instantSubmit,
      answers: preset.answers.map(({ groupId, verdictId }) => ({ groupId, verdictId })),
      ...(color !== undefined ? { color } : {}),
    };
    return updateState((state) => {
      const sourceSlot = expected?.slot ?? slot;
      const source = state.presets.find((item) => item.slot === sourceSlot);
      if (!sameVerdictPreset(source, expected)
        || (sourceSlot !== slot && state.presets.some((item) => item.slot === slot))) {
        return 'invalid-preset';
      }
      return {
        ...state,
        presets: [...state.presets.filter((item) => item.slot !== sourceSlot), sanitized]
          .sort((a, b) => a.slot - b.slot),
      };
    });
  }

  async function importBackup(text: string): Promise<Result<StorageState, StorageError>> {
    const parsed = parseImport(text);
    if (!parsed.ok) return failure('invalid-import');
    if (parsed.value.historyOnly) return updateState(state => ({
      ...state, goalStreak: undefined, history: parsed.value.history, historyRepeats: parsed.value.historyRepeats,
    }));
    return runExclusive(async () => {
      try {
        await repository.write(parsed.value);
        return success(parsed.value);
      } catch {
        return failure('storage');
      }
    });
  }

  return {
    loadState,
    savePreset,
    importBackup,
    mergeHistory: async (text: string): Promise<Result<StorageState, StorageError>> => {
      const parsed = parseImport(text);
      if (!parsed.ok) return failure('invalid-import');
      return updateState(state => {
        const history = mergeHistory(state.history, parsed.value.history);
        // Lifetime totals may overlap. Never add them together on repeated imports.
        const historyRepeats = state.historyRepeats === undefined && parsed.value.historyRepeats === undefined
          ? undefined
          : Math.max(state.historyRepeats ?? 0, parsed.value.historyRepeats ?? 0, history.filter(r => r.isRepeat).length);
        return { ...state, history, historyRepeats };
      });
    },
    recordObservedReview: (observed: LiveObservation) => updateState((state) => {
      const recordId = `native:${observed.taskId}`;
      // A retry can correct a previous answer. Keep one observation per task.
      const previous = state.history.find(item => item.recordId === recordId
        || (observed.publishedTaskId !== undefined && item.publishedTaskId === observed.publishedTaskId));
      const others = previous ? state.history.filter(item => item !== previous) : state.history;
      const outcome = observed.badClip ? 'bad-clip'
        : observed.format === 'modern' ? observed.answers[0]?.verdictId ?? 'unclear' : 'legacy';
      const deduplication = computeClipDeduplication(others, {
        ...observed, range: observed.clip?.range,
      }) ?? undefined;
      const record: HistoryRecord = {
        ...(observed.clip ? { clip: { ...observed.clip, deduplication: previous?.clip?.deduplication ?? deduplication } } : {}),
        recordId, taskId: observed.taskId, publishedTaskId: observed.publishedTaskId, videoId: observed.videoId, taskFormat: observed.format,
        ...(observed.publishedVideoId ? { publishedVideoId: observed.publishedVideoId } : {}),
        ...(observed.matchUrl ? { matchUrl: observed.matchUrl } : {}),
        ...(observed.matchId !== undefined ? { matchId: observed.matchId } : {}),
        completedAt: new Date().toISOString(), verdict: { id: outcome, label: outcome },
        answers: observed.answers?.map(({ groupId, verdictId }) => ({ groupId, verdictId })),
        activeWatchSeconds: observed.activeWatchSeconds, taskSeconds: observed.taskSeconds,
        isRepeat: previous?.isRepeat ?? (deduplication === 'exact-duplicate'),
      };
      const history = limitHistory([...others, record]);
      if (state.historyRepeats === undefined) return { ...state, history };
      const added = !previous && record.isRepeat ? 1 : 0;
      return { ...state, history, historyRepeats: state.historyRepeats + added };
    }),
    clearHistory: () => updateState((state) => ({ ...state, history: [], historyRepeats: undefined, goalStreak: undefined })),
    deletePreset: (expected: VerdictPreset) => updateState((state) => {
      const current = state.presets.find((preset) => preset.slot === expected.slot);
      if (!sameVerdictPreset(current, expected)) return 'invalid-preset';
      return { ...state, presets: state.presets.filter((preset) => preset.slot !== expected.slot) };
    }),
    updateSettings: (patch: Partial<EditableSettings>) => updateState((state) => ({
      ...state,
      settings: {
        ...state.settings, ...patch,
        player: { ...state.settings.player, ...patch.player },
        reviewAppearance: { ...state.settings.reviewAppearance, ...patch.reviewAppearance },
      },
    })),
  };
}
