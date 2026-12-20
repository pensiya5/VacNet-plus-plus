import { watchAsset } from './toolAssets';

export type NumericSetting = (key: string, fallback: number, min: number, max: number) => number;
export type SoundSlot = 'play' | 'pause' | 'submit';

const SLOT_FREQ: Record<SoundSlot, number> = { play: 540, pause: 380, submit: 780 };

export function soundPack(number: NumericSetting, video: HTMLVideoElement, signal: AbortSignal) {
  const assets: Record<SoundSlot, string> = { play: '', pause: '', submit: '' };
  const elements: Partial<Record<SoundSlot, HTMLAudioElement>> = {};
  let context: AudioContext | undefined;

  const unsubscribers = (['play', 'pause', 'submit'] as const).map((slot) =>
    watchAsset('sound-pack', (value) => {
      assets[slot] = value;
      if (!value) {
        elements[slot]?.pause();
        delete elements[slot];
      } else if (elements[slot]?.src !== value) {
        elements[slot]?.pause();
        elements[slot] = new Audio(value);
      }
    }, slot, 'audio'),
  );

  function play(slot: SoundSlot) {
    const volume = number('volume', 20, 0, 100) / 100;
    if (!volume || signal.aborted) return;
    if (assets[slot]) {
      const audio = elements[slot] ?? (elements[slot] = new Audio(assets[slot]));
      audio.volume = volume;
      audio.currentTime = 0;
      void audio.play().catch(() => {});
      return;
    }
    const frequency = SLOT_FREQ[slot];
    context ??= new AudioContext();
    if (context.state === 'suspended') void context.resume().catch(() => {});
    const tone = context.createOscillator();
    const gain = context.createGain();
    const start = context.currentTime;
    tone.frequency.value = frequency;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(volume * 0.3, start + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.16);
    tone.connect(gain).connect(context.destination);
    tone.start(start);
    tone.stop(start + 0.17);
  }

  video.addEventListener('play', () => play('play'), { signal });
  video.addEventListener('pause', () => {
    const atEnd = video.ended || (Number.isFinite(video.duration) && video.duration > 0 && video.currentTime >= video.duration - 0.05);
    if (!atEnd) play('pause');
  }, { signal });
  signal.addEventListener('abort', () => {
    for (const audio of Object.values(elements)) audio?.pause();
    for (const stop of unsubscribers) stop();
    void context?.close();
  });

  return {
    chime: () => play('submit'),
    preview: (slot?: string) => {
      const resolved: SoundSlot = slot === 'play' || slot === 'pause' || slot === 'submit' ? slot : 'submit';
      play(resolved);
    },
  };
}

interface BoostGraph {
  ctx: AudioContext;
  source: MediaElementAudioSourceNode;
  bass: BiquadFilterNode;
  treble: BiquadFilterNode;
  gain: GainNode;
  compressor: DynamicsCompressorNode;
}

const elementGraphs = new WeakMap<HTMLVideoElement, BoostGraph>();

// Use a single MediaElementAudioSourceNode graph when the media is CORS-accessible
// so gain=100% and bass/treble cuts work cleanly with zero phase echo.
// Fall back to captureStream() for cross-origin media without CORS attributes.
export function soundBooster(number: NumericSetting, video: HTMLVideoElement, signal: AbortSignal, unavailable: () => void) {
  let release: (() => void) | undefined;
  let adjust: (() => void) | undefined;
  let warned = false;

  function warn() {
    if (!warned) unavailable();
    warned = true;
  }

  function isCorsReadable() {
    if (video.crossOrigin) return true;
    try {
      return new URL(video.currentSrc, location.href).origin === location.origin;
    } catch {
      return false;
    }
  }

  function connect() {
    if (release || video.paused || video.readyState < 2 || !video.currentSrc) return;
    if (isCorsReadable() || elementGraphs.has(video)) {
      try {
        let graph = elementGraphs.get(video);
        if (!graph) {
          const ctx = new AudioContext();
          const source = ctx.createMediaElementSource(video);
          const bass = ctx.createBiquadFilter();
          const treble = ctx.createBiquadFilter();
          const gain = ctx.createGain();
          const compressor = ctx.createDynamicsCompressor();
          bass.type = 'lowshelf';
          bass.frequency.value = 250;
          treble.type = 'highshelf';
          treble.frequency.value = 4000;
          graph = { ctx, source, bass, treble, gain, compressor };
          elementGraphs.set(video, graph);
        }
        const active = graph;
        active.source.disconnect();
        active.bass.disconnect();
        active.treble.disconnect();
        active.gain.disconnect();
        active.compressor.disconnect();
        active.source
          .connect(active.bass)
          .connect(active.treble)
          .connect(active.gain)
          .connect(active.compressor)
          .connect(active.ctx.destination);
        adjust = () => {
          active.bass.gain.value = number('bass', 0, -12, 12);
          active.treble.gain.value = number('treble', 0, -12, 12);
          active.gain.gain.value = number('gain', 125, 100, 250) / 100;
        };
        release = () => {
          // Keep the shared AudioContext open in unity bypass mode so native audio stays audible.
          active.bass.gain.value = 0;
          active.treble.gain.value = 0;
          active.gain.gain.value = 1;
          active.source.disconnect();
          active.bass.disconnect();
          active.treble.disconnect();
          active.gain.disconnect();
          active.compressor.disconnect();
          active.source.connect(active.gain).connect(active.ctx.destination);
          release = undefined;
          adjust = undefined;
        };
        adjust();
        void active.ctx.resume().catch(warn);
        return;
      } catch {
        release?.();
        warn();
        return;
      }
    }

    // Cross-origin clip without CORS attribute: never call createMediaElementSource
    // (it would silence native audio). Try captureStream() as a best-effort fallback.
    try {
      const stream = (video as HTMLVideoElement & { captureStream?: () => MediaStream }).captureStream?.();
      if (!stream) return warn();
      for (const track of stream.getVideoTracks()) track.stop();
      const audio = stream.getAudioTracks();
      if (!audio.length) return warn();
      const ctx = new AudioContext();
      release = () => {
        for (const track of audio) track.stop();
        void ctx.close();
        release = undefined;
        adjust = undefined;
      };
      const gain = ctx.createGain();
      const bass = ctx.createBiquadFilter();
      const treble = ctx.createBiquadFilter();
      bass.type = 'lowshelf';
      treble.type = 'highshelf';
      bass.frequency.value = 250;
      treble.frequency.value = 4000;
      ctx.createMediaStreamSource(new MediaStream(audio)).connect(bass).connect(treble).connect(gain)
        .connect(ctx.createDynamicsCompressor()).connect(ctx.destination);
      adjust = () => {
        bass.gain.value = number('bass', 0, -12, 12);
        treble.gain.value = number('treble', 0, -12, 12);
        const boost = number('gain', 125, 100, 250) / 100 - 1;
        gain.gain.value = video.muted ? 0 : video.volume * boost;
      };
      adjust();
      void ctx.resume().catch(warn);
    } catch {
      release?.();
      warn();
    }
  }

  video.addEventListener('playing', connect, { signal });
  video.addEventListener('volumechange', () => adjust?.(), { signal });
  video.addEventListener('emptied', () => {
    warned = false;
    release?.();
  }, { signal });
  signal.addEventListener('abort', () => release?.());
  connect();
  return () => adjust?.();
}
