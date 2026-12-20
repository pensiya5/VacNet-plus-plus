export type PluginSettingField =
  | { key: string; type: 'toggle'; label: string; default: boolean }
  | { key: string; type: 'choice'; label: string; options: readonly string[]; default: string }
  | { key: string; type: 'number'; label: string; default: number; min?: number; max?: number }
  | { key: string; type: 'range'; label: string; default: number; min: number; max: number; step?: number; unit?: string }
  | { key: string; type: 'hotkey'; label: string; default: string }
  | { key: string; type: 'text'; label: string; default: string; maxLength?: number }
  | { key: string; type: 'textarea'; label: string; default: string; maxLength?: number }
  | { key: string; type: 'asset'; label: string; accept: 'image' | 'audio' };

export type PluginSettingValue = boolean | number | string;

export type PluginMarkerColor = 'accent' | 'red' | 'amber' | 'green' | 'blue' | 'purple';

export interface PluginTimelineMarker {
  time: number;
  label?: string;
  color?: PluginMarkerColor;
}

export type PluginCardTone = 'info' | 'warn' | 'danger' | 'success';

export interface PluginCardRow {
  label: string;
  value: string;
}

export interface PluginCardBar {
  label: string;
  value: number;
}

export interface PluginCardProgress {
  value: number;
  label?: string;
}

export interface PluginCardAction {
  key: string;
  label: string;
  active?: boolean;
  title?: string;
}

export interface PluginCard {
  pluginId: string;
  pluginName: string;
  slot: 'metrics' | 'review' | 'statistics';
  tone?: PluginCardTone;
  title: string;
  text: string;
  rows?: readonly PluginCardRow[];
  bars?: readonly PluginCardBar[];
  progress?: PluginCardProgress;
  input?: { id?: string; label: string; value: string; placeholder?: string; maxLength: number; multiline?: boolean };
  actions?: readonly PluginCardAction[];
}

export interface PluginRuntimeStatus {
  state: 'running' | 'disabled' | 'error';
  error?: string;
}

export interface PluginClipPayload {
  taskId?: string;
  publishedTaskId?: string;
  sourceWebmUrl?: string;
  videoId?: string;
  matchId?: string;
  matchTimestamp?: number;
  range?: { start: number; end: number };
  eventTime?: number;
  reviewType?: 'modern' | 'legacy';
  clipCount?: number;
  clipDate?: string;
  app?: string;
  webmDuration?: number;
}

export type PluginDeduplicationStatus = 'new-match' | 'new-clip' | 'exact-duplicate' | null;

export type PluginEventName =
  | 'clip-loaded'
  | 'snapshot-changed'
  | 'verdict-changed'
  | 'verdict-submitted'
  | 'history-changed'
  | 'preferences-changed'
  | 'settings-changed'
  | 'panel-changed'
  | 'player-time-changed' | 'player-speed-changed' | 'player-paused' | 'player-playing' | 'player-ended'
  | 'player-action' | 'card-action';

export const PLUGIN_STATE_EVENTS: ReadonlySet<PluginEventName> = new Set([
  'clip-loaded', 'snapshot-changed', 'history-changed', 'preferences-changed', 'panel-changed',
]);

export const PLUGIN_SETTING_KEY_PATTERN = /^[a-z0-9][a-z0-9._-]{0,47}$/;
export const MAX_PLUGIN_SETTINGS = 12;
export const MAX_CARD_BARS = 8;
export const MAX_CARD_ROWS = 12;
export const MAX_CARD_ACTIONS = 3;
export const MAX_PLUGIN_CSS_BYTES = 64 * 1024;
