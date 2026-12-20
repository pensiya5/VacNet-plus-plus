import { DEFAULT_GOAL, isGoal } from '../../domain/dailyGoal';
import type { LiveMediaAction } from '../../player/playerState';
import { isCurrentNativeReview, siteDialogIsOpen, type NativeReview, type PluginPlayerCommand } from '../nativeReview';
import { shortcutTarget } from '../shortcuts';
import { soundBooster, soundPack, type NumericSetting } from './toolAudio';
import { watchAsset } from './toolAssets';
import type { ToolId } from './pluginPermissions';
import type { PluginSettingValue } from './pluginTypes';

interface ToolOptions {
  review: NativeReview;
  blocked: () => boolean;
  command: (command: PluginPlayerCommand) => boolean;
  hotkeys: (map?: Record<string, LiveMediaAction>) => void;
  stream: (enabled: boolean) => void;
  settings: () => Record<string, PluginSettingValue>;
  silent: () => void;
}

export function startTool(id: ToolId, options: ToolOptions) {
  const { review, settings, command } = options;
  const { video, frame } = review;
  const controller = new AbortController();
  const { signal } = controller;
  const active = () => !options.blocked() && !siteDialogIsOpen(review) && isCurrentNativeReview(review);
  const number: NumericSetting = (key, fallback, min, max) => {
    const value = settings()[key];
    return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
  };
  let update = () => {};
  let goalTarget: (() => number) | undefined;
  let chime: (() => void) | undefined;
  let preview: ((slot?: string) => void) | undefined;
  switch (id) {
    case 'daily-goal':
      goalTarget = () => {
        const { target } = settings();
        return isGoal(target) ? target : DEFAULT_GOAL;
      };
      break;
    case 'magnifier': {
      const lens = document.createElement('canvas');
      lens.dataset.vacnetLens = '';
      lens.setAttribute('aria-hidden', 'true');
      lens.style.cssText = 'position:absolute;z-index:18;border:2px solid #fff9;border-radius:50%;box-shadow:0 6px 26px #0009;pointer-events:none;background:black';
      const ctx = lens.getContext('2d')!;
      let zoom = number('zoom', 3, 2, 8);
      let x = 0, y = 0, raf = 0;
      const stop = () => { cancelAnimationFrame(raf); lens.remove(); };
      function render() {
        if (!active() || !lens.isConnected) return stop();
        if (video.readyState < 2 || !video.videoWidth) {
          raf = requestAnimationFrame(render);
          return;
        }
        const rect = video.getBoundingClientRect();
        const box = frame.getBoundingClientRect();
        const size = Math.min(number('size', 180, 90, 360), box.height, box.width);
        const scaleX = rect.width / video.videoWidth;
        const scaleY = rect.height / video.videoHeight;
        const fit = getComputedStyle(video).objectFit;
        const scale = fit === 'cover' ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);
        const w = fit === 'fill' ? rect.width : video.videoWidth * scale;
        const h = fit === 'fill' ? rect.height : video.videoHeight * scale;
        lens.style.left = x - box.left - size / 2 + 'px';
        lens.style.top = y - box.top - size / 2 + 'px';
        lens.style.width = lens.style.height = size + 'px';
        const pixels = Math.round(size * Math.min(devicePixelRatio, 2));
        if (lens.width !== pixels) lens.width = lens.height = pixels;
        ctx.setTransform(pixels / size, 0, 0, pixels / size, 0, 0);
        ctx.clearRect(0, 0, size, size);
        ctx.drawImage(video, size / 2 - (x - rect.left - (rect.width - w) / 2) * zoom,
          size / 2 - (y - rect.top - (rect.height - h) / 2) * zoom, w * zoom, h * zoom);
        raf = requestAnimationFrame(render);
      }
      frame.addEventListener('pointerdown', event => {
        if (!active() || event.button !== 2 || !shortcutTarget(event)) return;
        event.preventDefault();
        stop();
        x = event.clientX;
        y = event.clientY;
        frame.append(lens);
        render();
      }, { signal });
      frame.addEventListener('contextmenu', event => { if (active() && shortcutTarget(event)) event.preventDefault(); }, { signal });
      frame.addEventListener('pointermove', event => { x = event.clientX; y = event.clientY; }, { signal });
      frame.addEventListener('wheel', event => {
        if (!lens.isConnected) return;
        event.preventDefault();
        zoom = Math.max(2, Math.min(8, zoom - Math.sign(event.deltaY)));
      }, { signal, passive: false, capture: true });
      window.addEventListener('pointerup', stop, { signal });
      window.addEventListener('blur', stop, { signal });
      frame.addEventListener('pointerleave', stop, { signal });
      frame.addEventListener('pointercancel', stop, { signal });
      signal.addEventListener('abort', stop);
      update = () => { zoom = number('zoom', 3, 2, 8); };
      break;
    }
    case 'hold-slow-motion': {
      let previous: number | undefined;
      let temporary = 0;
      function restore() {
        if (previous !== undefined && video.playbackRate === temporary) video.playbackRate = previous;
        previous = undefined;
      }
      window.addEventListener('keydown', event => {
        if (event.key !== 'Shift') {
          if (previous !== undefined) restore();
          return;
        }
        if (event.repeat || event.ctrlKey || event.altKey || event.metaKey || !active() || !shortcutTarget(event) || previous !== undefined) return;
        previous = video.playbackRate;
        temporary = Math.min(previous, number('rate', 0.25, 0.1, 0.9));
        video.playbackRate = temporary;
      }, { signal, capture: true });
      window.addEventListener('keyup', event => { if (event.key === 'Shift') restore(); }, { signal, capture: true });
      window.addEventListener('blur', restore, { signal });
      document.addEventListener('visibilitychange', restore, { signal });
      frame.addEventListener('wheel', event => { if (event.shiftKey && !event.defaultPrevented) restore(); }, { signal, capture: true });
      signal.addEventListener('abort', restore);
      break;
    }
    case 'mouse-control': {
      frame.addEventListener('wheel', event => {
        if (!active() || event.defaultPrevented || !event.deltaY || event.ctrlKey || event.metaKey || !shortcutTarget(event)) return;
        event.preventDefault();
        const direction = event.deltaY < 0 ? 1 : -1;
        if (event.shiftKey) {
          queueMicrotask(() => { if (!signal.aborted) command({ type: 'change-speed', direction }); });
        } else command({ type: 'seek', seconds: video.currentTime + direction * number('step', 2, 0.1, 30) });
      }, { signal, passive: false });
      frame.addEventListener('mousedown', event => {
        if (event.button !== 1 || !active() || !shortcutTarget(event)) return;
        event.preventDefault();
        command({ type: 'toggle-zoom' });
      }, { signal });
      break;
    }
    case 'custom-hotkeys': {
      const actions: Record<string, LiveMediaAction> = { play: 'toggle-playback', back: 'seek-backward',
        forward: 'seek-forward', event: 'next-marker', zoom: 'zoom' };
      update = () => {
        const map: Record<string, LiveMediaAction> = {};
        for (const [key, action] of Object.entries(actions)) {
          const value = settings()[key];
          if (typeof value === 'string' && /^[A-Z]$/.test(value)) map['Key' + value] = action;
        }
        options.hotkeys(map);
      };
      update();
      signal.addEventListener('abort', () => options.hotkeys());
      break;
    }
    case 'streamer-mode': {
      review.layout.setAttribute('data-vacnet-streaming', '');
      options.stream(true);
      signal.addEventListener('abort', () => {
        review.layout.removeAttribute('data-vacnet-streaming');
        options.stream(false);
      });
      break;
    }
    case 'custom-background': {
      const layer = document.createElement('div');
      layer.dataset.vacnetBackground = '';
      layer.setAttribute('aria-hidden', 'true');
      layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:-1';
      const background = document.createElement('div');
      background.style.cssText = 'width:100%;height:100%';
      layer.attachShadow({ mode: 'closed' }).append(background);
      let image = '';
      update = () => {
        const shade = number('dim', 45, 0, 95) / 100;
        background.style.background = image ? 'linear-gradient(rgb(0 0 0 / ' + shade + '),rgb(0 0 0 / ' + shade + ')),url("' + image + '") center/cover' : '';
        if (image && !layer.isConnected) document.body.append(layer);
        if (!image) layer.remove();
      };
      const stop = watchAsset(id, value => { image = value; update(); });
      signal.addEventListener('abort', () => { stop(); layer.remove(); });
      break;
    }
    case 'sound-pack': {
      const pack = soundPack(number, video, signal);
      chime = pack.chime;
      preview = pack.preview;
      break;
    }
    case 'sound-booster': update = soundBooster(number, video, signal, options.silent); break;
  }
  return { goalTarget, update, chime, preview, stop: () => controller.abort() };
}
