import { describe, expect, it } from 'vitest';
import { clampPan, DEFAULT_PLAYER_PREFERENCES, isPlayerPreferences, stepFrame, ZERO_PAN } from '../../../src/player/playerState';

describe('playback helpers', () => {
  it('accepts supported speeds and rejects invalid playback preferences', () => {
    const accepts = (rate: number) => isPlayerPreferences({ ...DEFAULT_PLAYER_PREFERENCES, rate });
    for (const rate of [0.1, 0.5, 1, 2, 4]) expect(accepts(rate)).toBe(true);
    for (const rate of [0.25, 0.75, 1.25, 1.5, 1.75, 3, 1.37, 8, NaN]) expect(accepts(rate)).toBe(false);
  });

  it('never steps outside the media duration', () => {
    expect(stepFrame(0, -1, 30)).toBe(0);
    expect(stepFrame(30, 1, 30)).toBe(30);
  });

  it('clamps pan offsets to the visible zoomed frame', () => {
    expect(clampPan({ x: 15, y: -10 }, 1)).toEqual(ZERO_PAN);
    expect(clampPan({ x: 60, y: -60 }, 2)).toEqual({ x: 25, y: -25 });
    expect(clampPan({ x: Number.NaN, y: 12 }, 2)).toEqual({ x: 0, y: 12 });
  });
});
