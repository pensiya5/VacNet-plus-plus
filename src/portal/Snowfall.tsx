import { createPortal, memo } from 'preact/compat';
import { useMemo } from 'preact/hooks';
import { LiveIcon } from './LiveIcon';

function makeFlake() {
  const depth = Math.random();
  const crystal = depth > 0.9;
  const duration = 34 - depth * 20;
  return {
    crystal,
    style: {
      left: Math.random() * 100 + '%',
      width: (crystal ? 10 + Math.random() * 5 : 2 + depth * 3) + 'px',
      opacity: crystal ? 0.5 : 0.25 + depth * 0.6,
      animationDuration: duration + 's, ' + (3 + Math.random() * 4) + 's',
      // Start partway down the viewport, including when motion is paused.
      animationDelay: -Math.random() * duration + 's',
      '--drift': (Math.random() - 0.5) * 90 + 'px',
    },
  };
}

export const Snowfall = memo(function Snowfall({ light }: { light: boolean }) {
  const flakes = useMemo(() => Array.from({ length: 112 }, makeFlake), []);
  // Keep the snow outside the toolbar and footer stacking contexts, behind the page.
  return createPortal(
    <div data-vacnet-snow={light ? 'light' : 'dark'} aria-hidden="true">
      {flakes.map(({ crystal, style }, index) => (
        <span key={index} style={style}>{crystal && <LiveIcon name="snow" />}</span>
      ))}
    </div>,
    document.body,
  );
});
