import { playbackFeature, playbackRateFeature, timeFeature, type PlayerMediaTarget } from '@videojs/core';
import { volumeFeature } from '@videojs/core/dom';
import { combine, createStore } from '@videojs/store';

const features = combine(playbackFeature, timeFeature, playbackRateFeature, volumeFeature);

export function createLiveVideoStore() {
  return createStore<PlayerMediaTarget>()(features);
}

export type LiveVideoStore = ReturnType<typeof createLiveVideoStore>;
