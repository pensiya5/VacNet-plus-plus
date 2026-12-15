export type TaskFormat = 'modern' | 'legacy';

export function isPublishedTaskId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,119}$/i.test(value);
}

export function isPublishedMatchId(value: unknown): value is string {
  return isPublishedTaskId(value) && value.toLowerCase() !== 'none';
}

export const REVIEW_VERDICT_GROUPS: Record<TaskFormat, readonly string[]> = {
  modern: ['verdict'],
  legacy: ['aim', 'wall', 'movement', 'bot'],
};
