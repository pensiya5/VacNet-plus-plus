import { watchAsset } from './toolAssets';

export type NumericSetting = (key: string, fallback: number, min: number, max: number) => number;
export type SoundSlot = 'play' | 'pause' | 'submit';

const SLOT_FREQ: Record<SoundSlot, number> = { play: 540, pause: 380, submit: 780 };

export function soundPack(
  number: NumericSetting, video: HTMLVideoElement, signal: AbortSignal,
  enabled: (slot: SoundSlot) => boolean = () => true,
) {
  const elements: Partial<Record<SoundSlot, HTMLAudioElement>> = {};
  let context: AudioContext | undefined;
  let tone: OscillatorNode | undefined;
  let envelope: GainNode | undefined;
  let current: SoundSlot | undefined;
  let previewing = false;
  let lastSubmit = -Infinity;
  const volume = () => number('volume', 20, 0, 100) / 100;

  function stop() {
    if (current) elements[current]?.pause();
    if (tone) {
      tone.onended = null;
      tone.stop();
      tone.disconnect();
      envelope?.disconnect();
      tone = envelope = undefined;
    }
    current = undefined;
  }

  const unsubscribers = (['play', 'pause', 'submit'] as const).map(slot =>
    watchAsset('sound-pack', value => {
      if (current === slot) stop();
      if (value) elements[slot] = new Audio(value);
      else delete elements[slot];
    }, slot, 'audio'),
  );

  function play(slot: SoundSlot, preview = false) {
    if (signal.aborted || (!preview && !enabled(slot))) return;
    if (!preview && slot === 'pause' && performance.now() - lastSubmit < 250) return;
    stop();
    const level = volume();
    if (!level) return;
    current = slot;
    previewing = preview;
    if (!preview && slot === 'submit') lastSubmit = performance.now();
    const audio = elements[slot];
    if (audio) {
      audio.volume = level;
      audio.currentTime = 0;
      void audio.play().catch(() => {});
      return;
    }
    context ??= new AudioContext();
    if (context.state === 'suspended') void context.resume().catch(() => {});
    tone = context.createOscillator();
    envelope = context.createGain();
    const start = context.currentTime;
    tone.frequency.value = SLOT_FREQ[slot];
    envelope.gain.setValueAtTime(0, start);
    envelope.gain.linearRampToValueAtTime(level * 0.3, start + 0.008);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + 0.16);
    tone.connect(envelope).connect(context.destination);
    tone.onended = stop;
    tone.start(start);
    tone.stop(start + 0.17);
  }

  video.addEventListener('play', () => play('play'), { signal });
  video.addEventListener('pause', () => {
    const atEnd = video.ended || (Number.isFinite(video.duration) && video.duration > 0 && video.currentTime >= video.duration - 0.05);
    if (!atEnd) play('pause');
  }, { signal });
  signal.addEventListener('abort', () => {
    stop();
    for (const unsubscribe of unsubscribers) unsubscribe();
    void context?.close();
  });

  return {
    chime: () => play('submit'),
    preview: (slot?: string) => play(slot === 'play' || slot === 'pause' ? slot : 'submit', true),
    update() {
      if (!current) return;
      const audio = elements[current];
      if ((!previewing && !enabled(current)) || !volume() || !audio) stop();
      else audio.volume = volume();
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
    if (!warned && !signal.aborted) unavailable();
    warned = true;
  }

  function isCorsReadable() {
    if (video.crossOrigin !== null) return true;
    try {
      return new URL(video.currentSrc, location.href).origin === location.origin;
    } catch {
      return false;
    }
  }

  function connect() {
    if (release || video.paused || video.readyState < 2 || !video.currentSrc) return;
    if (isCorsReadable()) {
      try {
        let graph = elementGraphs.get(video);
        if (!graph) {
          const ctx = new AudioContext();
          const bass = ctx.createBiquadFilter();
          const treble = ctx.createBiquadFilter();
          const gain = ctx.createGain();
          const compressor = ctx.createDynamicsCompressor();
          compressor.threshold.value = -1;
          compressor.knee.value = 1;
          compressor.ratio.value = 12;
          let source: MediaElementAudioSourceNode;
          try { source = ctx.createMediaElementSource(video); }
          catch (error) { void ctx.close(); throw error; }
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
      const media = video as HTMLVideoElement & { captureStream?: () => MediaStream; mozCaptureStream?: () => MediaStream };
      const stream = (media.captureStream ?? media.mozCaptureStream)?.call(media);
      if (!stream) return warn();
      for (const track of stream.getVideoTracks()) track.stop();
      const audio = stream.getAudioTracks();
      if (!audio.length || audio.every(track => track.muted || track.readyState === 'ended')) {
        for (const track of audio) track.stop();
        return warn();
      }
      let ctx: AudioContext;
      try { ctx = new AudioContext(); }
      catch (error) { for (const track of audio) track.stop(); throw error; }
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
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -1;
      compressor.knee.value = 1;
      ctx.createMediaStreamSource(new MediaStream(audio)).connect(bass).connect(treble).connect(gain)
        .connect(compressor).connect(ctx.destination);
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

  video.addEventListener('playing', () => {
    connect();
    const ctx = elementGraphs.get(video)?.ctx;
    if (ctx?.state === 'suspended') void ctx.resume().catch(warn);
  }, { signal });
  video.addEventListener('volumechange', () => adjust?.(), { signal });
  video.addEventListener('emptied', () => {
    warned = false;
    release?.();
  }, { signal });
  signal.addEventListener('abort', () => release?.());
  connect();
  return () => adjust?.();
}
