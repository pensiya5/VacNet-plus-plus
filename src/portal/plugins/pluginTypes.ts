export type PluginSettingField =
  | { key: string; type: 'toggle'; label: string; default: boolean }
  | { key: string; type: 'choice'; label: string; options: readonly string[]; default: string }
  | { key: string; type: 'number'; label: string; default: number; min?: number; max?: number }
  | { key: string; type: 'text'; label: string; default: string };

export type PluginSettingValue = boolean | number | string;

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
}

export interface PluginCard {
  pluginId: string;
  pluginName: string;
  slot: 'metrics' | 'review';
  title: string;
  text: string;
  bars?: readonly PluginCardBar[];
  progress?: PluginCardProgress;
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
  | 'verdict-submitted'
  | 'history-changed'
  | 'preferences-changed'
  | 'settings-changed'
  | 'card-action';

export const PLUGIN_STATE_EVENTS: ReadonlySet<PluginEventName> = new Set([
  'clip-loaded', 'snapshot-changed', 'history-changed', 'preferences-changed',
]);

export const PLUGIN_SETTING_KEY_PATTERN = /^[a-z0-9][a-z0-9._-]{0,47}$/;
export const MAX_PLUGIN_SETTINGS = 12;
export const MAX_CARD_BARS = 8;
export const MAX_CARD_ACTIONS = 3;
export const MAX_PLUGIN_CSS_BYTES = 64 * 1024;
