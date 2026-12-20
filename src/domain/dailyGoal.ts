import { localDay, type HistoryRecord } from './history';

export const DEFAULT_GOAL = 10;
export const GOAL_PROGRESS_KEY = 'vacnet.goal.notice';
export interface GoalStreak { day: string; days: number }
export function isGoalStreak(value: unknown): value is GoalStreak {
  return !!value && typeof value === 'object' && 'day' in value && typeof value.day === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(value.day) && 'days' in value && typeof value.days === 'number'
    && Number.isSafeInteger(value.days) && value.days > 0;
}

export function isGoal(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 500;
}

export function dailyProgress(
  history: readonly HistoryRecord[],
  target = DEFAULT_GOAL,
  streak?: GoalStreak,
  now = new Date(),
  prevStreak?: GoalStreak,
) {
  const today = localDay(now);
  const prior = new Date(now);
  prior.setDate(prior.getDate() - 1);
  const yesterday = localDay(prior);
  const seen = new Set<string>();
  for (const row of history) {
    if (row.verdict.id !== 'bad-clip' && localDay(new Date(row.completedAt)) === today) {
      seen.add(row.publishedTaskId ?? row.taskId ?? row.recordId);
    }
  }
  const done = seen.size >= target;
  const baseStreak = streak?.day === today ? prevStreak : streak;
  const previous = baseStreak?.day === yesterday ? baseStreak.days : 0;
  const days = done ? (streak?.day === today ? streak.days : previous + 1) : previous;
  return { today, target, count: seen.size, done, days };
}
