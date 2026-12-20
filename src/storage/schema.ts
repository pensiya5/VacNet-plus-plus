import { isClipMetadata } from '../domain/clipMetadata';
import { isGoal, isGoalStreak } from '../domain/dailyGoal';
import { isMatchUrl, limitHistory, type HistoryRecord } from '../domain/history';
import { isPublishedTaskId, REVIEW_VERDICT_GROUPS } from '../domain/task';
import { isVerdictSelection, matchesVerdictGroups, PRESET_COLORS, type PresetColor, type Verdict, type VerdictPreset } from '../domain/verdict';
import { failure, success, type Result } from '../domain/result';
import { DEFAULT_PLAYER_PREFERENCES, isPlayerPreferences, type PlayerPreferences } from '../player/playerState';
import { DEFAULT_THEME_ID, isThemeId, type ThemeId } from '../portal/themes';

export const CURRENT_SCHEMA_VERSION = 2;

export interface ReviewAppearance {
  theme: ThemeId;
  light: boolean;
  snow: boolean;
  mask: boolean;
  repeat: boolean;
  pinned: boolean;
  notifications: boolean;
}

export const DEFAULT_REVIEW_APPEARANCE: ReviewAppearance = {
  theme: DEFAULT_THEME_ID,
  light: false,
  snow: true,
  mask: true,
  repeat: false,
  pinned: false,
  notifications: true,
};

export interface StorageState {
  goalStreak?: import('../domain/dailyGoal').GoalStreak;
  schemaVersion: typeof CURRENT_SCHEMA_VERSION;
  history: HistoryRecord[];
  historyRepeats?: number;
  presets: VerdictPreset[];
  settings: {
    locale: 'ru' | 'en';
    /** Historical setting preserved for existing backups. Preset opt-in is stored per slot. */
    instantSubmit: boolean;
    /** Kept for compatibility with readers of v2 backups. */
    autoCheckUpdates: true;
    dailyGoal?: number;
    presetsEnabled: boolean;
    player: PlayerPreferences;
    reviewAppearance: ReviewAppearance;
  };
}

export type SchemaError = { code: 'invalid-state'; message: string };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isReviewAppearancePatch(value: unknown): value is Partial<ReviewAppearance> {
  return isObject(value) && Object.entries(value).every(([key, option]) => {
    if (!Object.hasOwn(DEFAULT_REVIEW_APPEARANCE, key)) return false;
    return key === 'theme' ? isThemeId(option) : typeof option === 'boolean';
  });
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function parseVerdict(value: unknown): value is Verdict {
  return isObject(value) && isNonEmptyString(value.id) && isNonEmptyString(value.label);
}

function parseHistoryRecord(value: unknown): value is HistoryRecord {
  if (!isObject(value)) return false;
  if (value.clip !== undefined && !isClipMetadata(value.clip)) return false;
  if (value.matchUrl !== undefined && !isMatchUrl(value.matchUrl)) return false;
  if (value.publishedVideoId !== undefined && !isPublishedTaskId(value.publishedVideoId)) return false;
  const optionalIds = ['taskId', 'videoId', 'matchId'] as const;
  if (optionalIds.some((key) => value[key] !== undefined && !isNonEmptyString(value[key]))) return false;

  return isNonEmptyString(value.recordId)
    && typeof value.completedAt === 'string'
    && Number.isFinite(Date.parse(value.completedAt))
    && parseVerdict(value.verdict)
    && (value.taskFormat === 'modern' || value.taskFormat === 'legacy')
    && typeof value.isRepeat === 'boolean'
    && typeof value.activeWatchSeconds === 'number'
    && Number.isFinite(value.activeWatchSeconds)
    && value.activeWatchSeconds >= 0
    && (value.answers === undefined || isVerdictSelection(value.answers))
    && (value.taskSeconds === undefined || (typeof value.taskSeconds === 'number'
      && Number.isFinite(value.taskSeconds) && value.taskSeconds >= value.activeWatchSeconds));
}

export function isVerdictPreset(value: unknown): value is VerdictPreset {
  return isObject(value)
    && typeof value.slot === 'number' && Number.isInteger(value.slot) && value.slot >= 1 && value.slot <= 9
    && isNonEmptyString(value.name) && value.name.length <= 60
    && (value.format === 'modern' || value.format === 'legacy')
    && matchesVerdictGroups(value.answers, REVIEW_VERDICT_GROUPS[value.format])
    && typeof value.instantSubmit === 'boolean'
    && (value.color === undefined || PRESET_COLORS.includes(value.color as PresetColor));
}

export function defaultStorageState(): StorageState {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    history: [],
    presets: [],
    settings: {
      locale: 'ru', instantSubmit: false, autoCheckUpdates: true, presetsEnabled: false,
      player: { ...DEFAULT_PLAYER_PREFERENCES }, reviewAppearance: { ...DEFAULT_REVIEW_APPEARANCE },
    },
  };
}

export function parseStorageState(input: unknown): Result<StorageState, SchemaError> {
  if (!isObject(input) || input.schemaVersion !== CURRENT_SCHEMA_VERSION) {
    return failure({ code: 'invalid-state', message: 'Unsupported or missing storage schema version.' });
  }
  if (!Array.isArray(input.history) || !input.history.every(parseHistoryRecord)) {
    return failure({ code: 'invalid-state', message: 'History contains an invalid record.' });
  }
  if (!Array.isArray(input.presets) || !input.presets.every(isVerdictPreset)
    || new Set(input.presets.map(({ slot }) => slot)).size !== input.presets.length) {
    return failure({ code: 'invalid-state', message: 'Presets are invalid.' });
  }
  // Retired speeds in older profiles and backups must not invalidate the entire history.
  const storedPlayer = isObject(input.settings) ? input.settings.player : undefined;
  const player = isObject(storedPlayer) && typeof storedPlayer.rate === 'number'
    && [0.25, 0.75, 1.25, 1.5, 1.75, 3].includes(storedPlayer.rate)
    ? { ...storedPlayer, rate: DEFAULT_PLAYER_PREFERENCES.rate } : storedPlayer;
  const storedAppearance = isObject(input.settings) ? input.settings.reviewAppearance : undefined;
  const appearance = isObject(storedAppearance) && storedAppearance.theme === 'carbon-amber'
    ? { ...storedAppearance, theme: 'linear' } : storedAppearance;
  if (!isObject(input.settings)
    || (input.settings.dailyGoal !== undefined && !isGoal(input.settings.dailyGoal))
    || (input.settings.locale !== 'ru' && input.settings.locale !== 'en')
    || typeof input.settings.instantSubmit !== 'boolean'
    || (input.settings.autoCheckUpdates !== undefined && typeof input.settings.autoCheckUpdates !== 'boolean')
    || (input.settings.presetsEnabled !== undefined && typeof input.settings.presetsEnabled !== 'boolean')
    || (appearance !== undefined && !isReviewAppearancePatch(appearance))
    || (player !== undefined && !isPlayerPreferences(player))) {
    return failure({ code: 'invalid-state', message: 'Settings are invalid.' });
  }

  const history = limitHistory(input.history).map((record) => {
    if (record.publishedTaskId === undefined || isPublishedTaskId(record.publishedTaskId)) return record;
    // Older backups accepted extra fields. Keep the entry if this new metadata is unusable.
    const { publishedTaskId: _, ...previous } = record;
    return previous;
  });
  return success({
    schemaVersion: CURRENT_SCHEMA_VERSION,
    history,
    ...(isGoalStreak(input.goalStreak)
      ? { goalStreak: { day: input.goalStreak.day, days: input.goalStreak.days } } : {}),
    ...(typeof input.historyRepeats === 'number' && Number.isSafeInteger(input.historyRepeats) && input.historyRepeats >= 0
      ? { historyRepeats: input.historyRepeats } : {}),
    presets: input.presets,
    settings: {
      locale: input.settings.locale,
      ...(input.settings.dailyGoal !== undefined ? { dailyGoal: input.settings.dailyGoal } : {}),
      instantSubmit: input.settings.instantSubmit,
      autoCheckUpdates: true,
      presetsEnabled: input.settings.presetsEnabled ?? true,
      player: player ?? { ...DEFAULT_PLAYER_PREFERENCES },
      reviewAppearance: { ...DEFAULT_REVIEW_APPEARANCE, ...appearance },
    },
  });
}
