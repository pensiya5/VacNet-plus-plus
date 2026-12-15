export const PRESET_COLORS = ['green', 'gold', 'blue', 'red', 'purple', 'teal', 'orange', 'pink', 'gray'] as const;
export type PresetColor = (typeof PRESET_COLORS)[number];

export interface Verdict {
  id: string;
  label: string;
}

export const VERDICT_IDS = ['positive', 'unclear', 'negative'] as const;
export type VerdictId = (typeof VERDICT_IDS)[number];

export interface VerdictAnswer {
  groupId: string;
  verdictId: VerdictId;
}

export interface VerdictPreset {
  slot: number;
  name: string;
  format: 'modern' | 'legacy';
  answers: VerdictAnswer[];
  instantSubmit: boolean;
  color?: PresetColor;
}

export function isVerdictAnswer(value: unknown): value is VerdictAnswer {
  if (!value || typeof value !== 'object' || !('groupId' in value) || !('verdictId' in value)) return false;
  return typeof value.groupId === 'string'
    && /^[a-z][a-z0-9-]{0,31}$/.test(value.groupId)
    && VERDICT_IDS.some((id) => id === value.verdictId);
}

export function isVerdictSelection(value: unknown): value is [VerdictAnswer, ...VerdictAnswer[]] {
  return Array.isArray(value) && value.length >= 1 && value.length <= 4
    && value.every(isVerdictAnswer)
    && new Set(value.map(({ groupId }) => groupId)).size === value.length;
}

export function matchesVerdictGroups(value: unknown, groups: readonly string[]): value is [VerdictAnswer, ...VerdictAnswer[]] {
  return isVerdictSelection(value) && value.length === groups.length
    && value.every(({ groupId }) => groups.includes(groupId));
}

export function sameVerdictAnswers(a: readonly VerdictAnswer[], b: readonly VerdictAnswer[]) {
  return a.length === b.length && a.every(({ groupId, verdictId }) =>
    b.some((answer) => answer.groupId === groupId && answer.verdictId === verdictId));
}

export function sameVerdictPreset(a: VerdictPreset | undefined, b: VerdictPreset | undefined): boolean {
  if (!a || !b) return a === b;
  return a.slot === b.slot && a.name === b.name && a.format === b.format
    && a.instantSubmit === b.instantSubmit && a.color === b.color
    && sameVerdictAnswers(a.answers, b.answers);
}
