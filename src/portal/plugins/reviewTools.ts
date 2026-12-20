import { DEFAULT_GOAL, isGoal } from '../../domain/dailyGoal';
import type { LiveMediaAction } from '../../player/playerState';
import { isCurrentNativeReview, siteDialogIsOpen, type NativeReview, type PluginPlayerCommand } from '../nativeReview';
import { shortcutTarget } from '../shortcuts';
import { soundBooster, soundPack, type NumericSetting } from './toolAudio';
import { backgroundStyle, watchAsset } from './toolAssets';
import type { ToolId } from './pluginPermissions';
import type { PluginSettingValue } from './pluginTypes';

interface ToolOptions {
  review: NativeReview;
  blocked: () => boolean;
  command: (command: PluginPlayerCommand) => boolean;
  hotkeys: (map?: Record<string, LiveMediaAction>) => void;
  stream: (enabled: boolean) => void;
  temporarySpeed: (rate: number | null) => boolean;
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
      lens.style.cssText = 'position:absolute;left:0;top:0;z-index:18;box-sizing:border-box;border:2px solid #fffd;border-radius:50%;box-shadow:0 0 0 1px #0007,0 6px 24px #0008;pointer-events:none;background:black';
      const ctx = lens.getContext('2d');
      if (!ctx) break;
      let zoom = number('zoom', 3, 2, 8);
      let x = 0, y = 0, raf = 0;
      const stop = () => { cancelAnimationFrame(raf); raf = 0; lens.remove(); };
      function schedule() {
        if (!raf && lens.isConnected) raf = requestAnimationFrame(render);
      }
      function render() {
        raf = 0;
        if (!active() || !lens.isConnected) return stop();
        if (!ctx || video.readyState < 2 || !video.videoWidth) return;
        const rect = video.getBoundingClientRect();
        const box = frame.getBoundingClientRect();
        const size = Math.min(number('size', 180, 90, 360), box.height, box.width);
        if (!size || !rect.width || !rect.height) return stop();
        const scaleX = rect.width / video.videoWidth;
        const scaleY = rect.height / video.videoHeight;
        const fit = getComputedStyle(video).objectFit;
        const scale = fit === 'cover' ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);
        const w = fit === 'fill' ? rect.width : video.videoWidth * scale;
        const h = fit === 'fill' ? rect.height : video.videoHeight * scale;
        const clamp = (n: number, max: number) => Math.max(0, Math.min(n, max));
        const left = clamp(x - box.left - size / 2, box.width - size);
        const top = clamp(y - box.top - size / 2, box.height - size);
        lens.style.transform = 'translate3d(' + left + 'px,' + top + 'px,0)';
        lens.style.width = lens.style.height = size + 'px';
        const pixels = Math.round(size * Math.min(devicePixelRatio, 2));
        if (lens.width !== pixels || lens.height !== pixels) lens.width = lens.height = pixels;
        ctx.setTransform(pixels / size, 0, 0, pixels / size, 0, 0);
        ctx.clearRect(0, 0, size, size);
        const px = clamp(x - rect.left - (rect.width - w) / 2, w) * zoom;
        const py = clamp(y - rect.top - (rect.height - h) / 2, h) * zoom;
        // Keep even the outermost source pixel within the circular crop at a corner.
        const inset = size * 0.18;
        const sx = clamp(px - size / 2 + inset, w * zoom - size + 2 * inset) - inset;
        const sy = clamp(py - size / 2 + inset, h * zoom - size + 2 * inset) - inset;
        ctx.drawImage(video, -sx, -sy, w * zoom, h * zoom);
        ctx.beginPath();
        ctx.arc(px - sx, py - sy, 5, 0, Math.PI * 2);
        ctx.strokeStyle = '#0009';
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.strokeStyle = '#fffd';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.font = '600 12px system-ui';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#000a';
        const badgeTop = py - sy > size * 0.65 ? 8 : size - 26;
        ctx.fillRect(size / 2 - 16, badgeTop, 32, 18);
        ctx.fillStyle = 'white';
        ctx.fillText(zoom + '×', size / 2, badgeTop + 13);
        if (!video.paused && !video.ended) schedule();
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
      frame.addEventListener('pointermove', event => { x = event.clientX; y = event.clientY; schedule(); }, { signal });
      for (const event of ['playing', 'loadeddata', 'seeked', 'pause', 'resize']) {
        video.addEventListener(event, schedule, { signal });
      }
      window.addEventListener('resize', schedule, { signal });
      frame.addEventListener('wheel', event => {
        if (!lens.isConnected) return;
        event.preventDefault();
        zoom = Math.max(2, Math.min(8, zoom - Math.sign(event.deltaY)));
        schedule();
      }, { signal, passive: false, capture: true });
      window.addEventListener('pointerup', stop, { signal });
      window.addEventListener('blur', stop, { signal });
      frame.addEventListener('pointerleave', stop, { signal });
      frame.addEventListener('pointercancel', stop, { signal });
      signal.addEventListener('abort', stop);
      update = () => { zoom = number('zoom', 3, 2, 8); schedule(); };
      break;
    }
    case 'hold-slow-motion': {
      let held = false;
      function restore() {
        if (held) options.temporarySpeed(null);
        held = false;
      }
      window.addEventListener('keydown', event => {
        if (event.key !== 'Shift') {
          restore();
          return;
        }
        if (event.repeat || event.ctrlKey || event.altKey || event.metaKey || !active() || !shortcutTarget(event) || held) return;
        held = options.temporarySpeed(number('rate', 0.25, 0.1, 0.9));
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
        if (!active() || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || !shortcutTarget(event)) return;
        const delta = event.deltaY || (event.shiftKey ? event.deltaX : 0);
        const prefs = settings();
        const action = event.shiftKey ? prefs['shift-wheel'] ?? 'speed' : prefs.wheel ?? 'seek';
        if (!delta || action === 'off') return;
        event.preventDefault();
        const direction = (delta < 0) !== (prefs.invert === true) ? 1 : -1;
        if (action === 'speed') command({ type: 'change-speed', direction });
        else if (action === 'stepFrame') command({ type: 'step', direction });
        else command({ type: 'seek', seconds: video.currentTime + direction * number('step', 2, 0.1, 30) });
      }, { signal, passive: false });
      frame.addEventListener('mousedown', event => {
        const middle = settings().middle;
        if (middle === 'off' || event.button !== 1 || event.defaultPrevented || !active() || !shortcutTarget(event)) return;
        event.preventDefault();
        command({ type: middle === 'play' ? 'toggle-playback' : middle === 'event' ? 'jump-to-event' : 'toggle-zoom' });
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
      options.stream(true);
      signal.addEventListener('abort', () => options.stream(false));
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
        background.style.background = backgroundStyle(image, settings());
        if (image && !layer.isConnected) document.body.append(layer);
        if (!image) layer.remove();
      };
      const stop = watchAsset(id, value => { image = value; update(); });
      signal.addEventListener('abort', () => { stop(); layer.remove(); });
      break;
    }
    case 'sound-pack': {
      const pack = soundPack(number, video, signal, slot => settings()[slot + '-on'] !== false);
      update = pack.update;
      chime = pack.chime;
      preview = pack.preview;
      break;
    }
    case 'sound-booster': update = soundBooster(number, video, signal, options.silent); break;
  }
  return { goalTarget, update, chime, preview, stop: () => controller.abort() };
}
