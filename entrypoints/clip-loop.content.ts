import { LIVE_REVIEW_URL } from '../src/portal/liveScope';

// The portal keeps both timer handles private. Wrap just the matching
// callback at registration and immediately restore the browser function.
function guardClipTimer(
  name: 'setInterval' | 'setTimeout',
  delay: number,
  identify: (source: string) => Element | null,
) {
  const timers: Window = window;
  const original = timers[name];
  const restore = () => {
    if (timers[name] === intercept) timers[name] = original;
  };
  const intercept = new Proxy(original, {
    apply(target, receiver, args) {
      const [callback, ms] = args;
      if (ms === delay && typeof callback === 'function') {
        const source = Function.prototype.toString.call(callback);
        const video = /\bplayer\.currentTime\(\s*startTime\s*\)/.test(source) && identify(source);
        if (video) {
          restore();
          args[0] = function (this: Window, ...params: unknown[]) {
            if (!video.hasAttribute('data-vacnet-manual-seek')) return Reflect.apply(callback, this, params);
          };
        }
      }
      return Reflect.apply(target, receiver, args);
    },
  });
  timers[name] = intercept;
  return restore;
}

export default defineContentScript({
  matches: [`${LIVE_REVIEW_URL}*`],
  runAt: 'document_start',
  world: 'MAIN',
  main() {
    if (location.origin + location.pathname !== LIVE_REVIEW_URL) return;
    const restore = guardClipTimer('setInterval', 100, source => {
      if (!document.currentScript?.matches('script:not([src])')
        || !/\bcurTime\s*>=\s*endTime\b/.test(source)
        || !/\bcurTime\s*<\s*\(?\s*startTime\b/.test(source)) return null;
      const video = document.querySelector('.review-layout .videocontainer video');
      if (!video) return null;
      // The first loadeddata handler also schedules a delayed jump. Limit
      // interception to this event so a quick seek wins over that jump.
      video.addEventListener('loadeddata', () => {
        const restoreStartup = guardClipTimer('setTimeout', 500, () => video);
        window.setTimeout(restoreStartup, 0);
      }, { capture: true, once: true });
      return video;
    });
    document.addEventListener('DOMContentLoaded', restore, { once: true });
  },
});
