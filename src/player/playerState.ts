const DEFAULT_FRAME_SECONDS = 1 / 60;

export const PLAYBACK_RATES = [0.1, 0.5, 1, 2, 4];

export type LiveMediaAction =
  | 'toggle-playback' | 'previous-frame' | 'next-frame' | 'seek-backward' | 'seek-forward'
  | 'slower' | 'faster' | 'restart' | 'zoom' | 'next-marker' | 'toggle-mute' | 'fullscreen';

export interface PlayerPreferences {
  rate: number;
  volume: number;
  muted: boolean;
  fit: 'contain' | 'cover' | 'fill';
  zoom: 1 | 2;
}

export const DEFAULT_PLAYER_PREFERENCES: Readonly<PlayerPreferences> = {
  rate: 1, volume: 0.5, muted: false, fit: 'contain', zoom: 1,
};

export function isPlayerPreferences(value: unknown): value is PlayerPreferences {
  if (!value || typeof value !== 'object') return false;
  const { rate, volume, muted, fit, zoom } = value as Record<string, unknown>;
  return typeof rate === 'number' && PLAYBACK_RATES.includes(rate)
    && typeof volume === 'number' && Number.isFinite(volume) && volume >= 0 && volume <= 1
    && typeof muted === 'boolean' && (fit === 'contain' || fit === 'cover' || fit === 'fill')
    && (zoom === 1 || zoom === 2);
}

export function stepFrame(currentTime: number, direction: -1 | 1, duration: number, frameSeconds = DEFAULT_FRAME_SECONDS): number {
  const safeDuration = Number.isFinite(duration) && duration >= 0 ? duration : Number.POSITIVE_INFINITY;
  const safeCurrent = Number.isFinite(currentTime) ? currentTime : 0;
  const safeFrame = Number.isFinite(frameSeconds) && frameSeconds > 0 ? frameSeconds : DEFAULT_FRAME_SECONDS;
  return Math.min(safeDuration, Math.max(0, safeCurrent + direction * safeFrame));
}

export interface PanOffset {
  x: number;
  y: number;
}

export const ZERO_PAN: Readonly<PanOffset> = { x: 0, y: 0 };

/** Clamp pan offsets expressed as percentage of the element's unscaled box. */
export function clampPan(pan: PanOffset, zoom: 1 | 2): PanOffset {
  if (zoom <= 1) return ZERO_PAN;
  const limit = ((zoom - 1) / (2 * zoom)) * 100;
  return {
    x: Math.min(limit, Math.max(-limit, Number.isFinite(pan.x) ? pan.x : 0)),
    y: Math.min(limit, Math.max(-limit, Number.isFinite(pan.y) ? pan.y : 0)),
  };
}
