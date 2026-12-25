import { isClipMetadata } from '../domain/clipMetadata';
import { isMatchUrl } from '../domain/history';
import { isPublishedMatchId, isPublishedTaskId, REVIEW_VERDICT_GROUPS } from '../domain/task';
import { matchesVerdictGroups, type VerdictPreset } from '../domain/verdict';
import { DEFAULT_PLAYER_PREFERENCES, isPlayerPreferences } from '../player/playerState';
import { isReviewAppearancePatch, isVerdictPreset } from '../storage/schema';
import { MAX_IMPORT_BYTES } from '../storage/transfer';
import type { EditableSettings, LiveObservation } from './reviewService';

export type ReviewCommand =
  | { type: 'load-state' }
  | { type: 'save-preset'; preset: VerdictPreset; expected?: VerdictPreset }
  | { type: 'delete-preset'; expected: VerdictPreset }
  | { type: 'update-settings'; patch: Partial<EditableSettings> }
  | { type: 'import-backup' | 'merge-history'; text: string }
  | { type: 'clear-history' };

export type LiveCommand = ReviewCommand | { type: 'record-observed'; observation: LiveObservation };

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseCommand(input: Record<string, unknown>): ReviewCommand | null {
  switch (input.type) {
    case 'load-state':
    case 'clear-history':
      return { type: input.type };
    case 'save-preset': {
      if (!isVerdictPreset(input.preset)) return null;
      if (input.expected !== undefined && !isVerdictPreset(input.expected)) return null;
      return {
        type: input.type,
        preset: input.preset,
        ...(input.expected !== undefined ? { expected: input.expected } : {}),
      };
    }
    case 'delete-preset':
      return isVerdictPreset(input.expected) ? { type: input.type, expected: input.expected } : null;
    case 'update-settings': {
      if (!isObject(input.patch)) return null;
      const { locale, player, presetsEnabled, reviewAppearance } = input.patch;
      const patch: Partial<EditableSettings> = {};
      if (locale !== undefined) return null;
      if (presetsEnabled !== undefined) {
        if (typeof presetsEnabled !== 'boolean') return null;
        patch.presetsEnabled = presetsEnabled;
      }
      if (player !== undefined) {
        if (!isObject(player) || Object.keys(player).some((key) => !Object.hasOwn(DEFAULT_PLAYER_PREFERENCES, key))
          || !isPlayerPreferences({ ...DEFAULT_PLAYER_PREFERENCES, ...player })) return null;
        patch.player = player;
      }
      if (reviewAppearance !== undefined) {
        if (!isReviewAppearancePatch(reviewAppearance)) return null;
        patch.reviewAppearance = reviewAppearance;
      }
      return { type: input.type, patch };
    }
    case 'merge-history':
    case 'import-backup':
      return typeof input.text === 'string' && input.text.length <= MAX_IMPORT_BYTES
        ? { type: input.type, text: input.text } : null;
    default:
      return null;
  }
}

export function parseLiveRequest(input: unknown): LiveCommand | null {
  if (!isObject(input) || input.channel !== 'vacnet-live') return null;
  if (input.type !== 'record-observed') {
    return parseCommand(input);
  }
  if (!isObject(input.observation)) return null;
  const { clip } = input.observation;
  if (clip !== undefined && !isClipMetadata(clip)) return null;
  const { taskId, publishedTaskId, videoId, publishedVideoId, matchId, matchUrl, format, answers, badClip, activeWatchSeconds, taskSeconds } = input.observation;
  const isFingerprint = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value);
  if (!isFingerprint(taskId) || (videoId !== undefined && !isFingerprint(videoId))
    || (publishedTaskId !== undefined && !isPublishedTaskId(publishedTaskId))
    || (publishedVideoId !== undefined && !isPublishedTaskId(publishedVideoId))
    || (matchUrl !== undefined && !isMatchUrl(matchUrl))
    || (matchId !== undefined && !isPublishedMatchId(matchId))
    || (format !== 'modern' && format !== 'legacy')
    || typeof activeWatchSeconds !== 'number' || !Number.isFinite(activeWatchSeconds) || activeWatchSeconds < 0
    || typeof taskSeconds !== 'number' || !Number.isFinite(taskSeconds) || taskSeconds < activeWatchSeconds) return null;
  const data = {
    ...(clip ? { clip } : {}),
    taskId,
    publishedTaskId,
    videoId,
    ...(publishedVideoId ? { publishedVideoId } : {}),
    ...(matchUrl ? { matchUrl } : {}),
    ...(matchId !== undefined ? { matchId } : {}),
    format,
    activeWatchSeconds,
    taskSeconds,
  } as const;
  if (badClip === true && answers === undefined) return { type: 'record-observed', observation: { ...data, badClip } };
  return badClip === undefined && matchesVerdictGroups(answers, REVIEW_VERDICT_GROUPS[format])
    ? { type: 'record-observed', observation: { ...data, answers } } : null;
}
