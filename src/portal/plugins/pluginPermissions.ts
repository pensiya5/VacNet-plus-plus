import type { PluginEventName } from './pluginTypes';

export const toolIds = ["magnifier","hold-slow-motion","mouse-control","sound-booster","custom-hotkeys","streamer-mode","custom-background","sound-pack","daily-goal"] as const;
export type ToolId = typeof toolIds[number];

export const permissions = [
  ...toolIds.map(id => `tool.${id}` as const),
  'clip.read', 'player.read', 'player.control', 'history.stats', 'history.read', 'preferences.read',
  'ui.cards', 'ui.styles', 'review.read', 'review.write', 'review.submit', 'media.frame', 'net.loopback',
] as const;
export type Permission = typeof permissions[number];

export const SENSITIVE_PERMISSIONS: readonly Permission[] = ['review.submit', 'media.frame'];

export function validPermissions(value: unknown): value is Permission[] {
  return Array.isArray(value) && value.length <= permissions.length && new Set(value).size === value.length
    && value.every(item => permissions.includes(item));
}

const required: Record<PluginEventName, Permission | null> = {
  'clip-loaded': 'clip.read',
  'snapshot-changed': 'review.read',
  'verdict-changed': 'review.read',
  'verdict-submitted': 'review.read',
  'history-changed': 'history.stats',
  'preferences-changed': 'preferences.read',
  'panel-changed': null,
  'player-time-changed': 'player.read',
  'player-speed-changed': 'player.read',
  'player-playing': 'player.read',
  'player-paused': 'player.read',
  'player-ended': 'player.read',
  'settings-changed': null,
  'card-action': 'ui.cards',
  'player-action': 'ui.cards',
};

export function allowedEvent(grants: readonly Permission[], event: PluginEventName, payload: unknown) {
  const grant = required[event];
  if (grant !== null && !grants.includes(grant)) return undefined;
  if (event === 'verdict-submitted' && !grants.includes('clip.read')) {
    const { verdicts, badClip } = payload as { verdicts: unknown; badClip: unknown };
    return { verdicts, badClip };
  }
  if (event === 'clip-loaded' && !grants.includes('history.stats')) {
    return { clip: (payload as { clip: unknown }).clip, deduplication: null };
  }
  return payload;
}
