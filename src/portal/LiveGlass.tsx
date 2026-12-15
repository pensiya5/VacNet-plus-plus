import LiquidGlass from 'liquid-glass-react';
import { memo } from 'preact/compat';
import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import live from './live.module.css';

const atRest = { x: 0, y: 0 };
const fill = { position: 'absolute', width: '100%', height: '100%' } as const;

function displacementMap(width: number, height: number, radius: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return undefined;
  const pixels = context.createImageData(width, height);
  const channels = pixels.data;
  channels.fill(128);
  for (let alpha = 3; alpha < channels.length; alpha += 4) channels[alpha] = 255;
  const centerX = width / 2;
  const centerY = height / 2;
  const corner = Math.min(radius, centerX, centerY);
  const bevel = Math.min(17, centerY);
  const edgeBand = Math.ceil(Math.max(corner, bevel));
  const centerWidth = Math.max(0, width - 2 * edgeBand);
  for (let y = 0; y < height; y++) {
    const dy = y + .5 - centerY;
    const qy = Math.abs(dy) - centerY + corner;
    const roundY = Math.max(0, qy);
    const flatCenterWidth = y >= edgeBand && y < height - edgeBand ? centerWidth : 0;
    for (let x = 0; x < width; x++) {
      // The prefilled center is flat, so only the four edges need the bevel calculation.
      if (x === edgeBand) x += flatCenterWidth;
      const dx = x + .5 - centerX;
      const qx = Math.abs(dx) - centerX + corner;
      const roundX = Math.max(0, qx);
      const outside = Math.hypot(roundX, roundY);
      const depth = corner - outside - Math.min(Math.max(qx, qy), 0);
      const t = Math.max(0, Math.min(1, depth / bevel));
      const strength = 111 * Math.sin(Math.PI * t) * (1 - .55 * t);
      // Red and green encode the inward normal of the bevel. The flat center is neutral.
      const normalX = outside ? roundX / outside : Number(qx > qy);
      const normalY = outside ? roundY / outside : Number(qy >= qx);
      const index = (y * width + x) * 4;
      channels[index] = 128 - Math.sign(dx) * normalX * strength;
      channels[index + 1] = 128 - Math.sign(dy) * normalY * strength;
    }
  }
  context.putImageData(pixels, 0, 0);
  return { width, height, url: canvas.toDataURL() };
}

export const LiveGlass = memo(function LiveGlass({ rail = false, radius = 12 }: { rail?: boolean; radius?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const id = 'vacnet-lens-' + useId();
  const [map, setMap] = useState<ReturnType<typeof displacementMap>>();

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !navigator.userAgent.includes('Chrom')) return;
    const reducedTransparency = window.matchMedia('(prefers-reduced-transparency: reduce)');
    const forcedColors = window.matchMedia('(forced-colors: active)');
    let currentMap: ReturnType<typeof displacementMap>;
    let frame = 0;
    let pendingSize: { width: number; height: number } | undefined;

    const scheduleMap = (width: number, height: number) => {
      if (reducedTransparency.matches || forcedColors.matches) return;
      if (width <= 0 || height <= 0 || (currentMap?.width === width && currentMap.height === height)) return;
      pendingSize = { width, height };
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const size = pendingSize;
        pendingSize = undefined;
        if (!size || reducedTransparency.matches || forcedColors.matches) return;
        if (currentMap?.width === size.width && currentMap.height === size.height) return;
        currentMap = displacementMap(size.width, size.height, radius);
        setMap(currentMap);
      });
    };

    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { contentRect } = entry;
      scheduleMap(Math.round(contentRect.width), Math.round(contentRect.height));
    });
    observer.observe(element);
    const onMediaChange = () => {
      const rect = element.getBoundingClientRect();
      scheduleMap(Math.round(rect.width), Math.round(rect.height));
    };
    reducedTransparency.addEventListener('change', onMediaChange);
    forcedColors.addEventListener('change', onMediaChange);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      observer.disconnect();
      reducedTransparency.removeEventListener('change', onMediaChange);
      forcedColors.removeEventListener('change', onMediaChange);
    };
  }, [radius]);

  return <div ref={ref} className={live.glassDecoration} style={{ borderRadius: radius }} data-vacnet-glass="" aria-hidden="true">
    {map && <svg className={live.lensDefinition}>
      <filter id={id} x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
        <feImage href={map.url} width={map.width} height={map.height} preserveAspectRatio="none" result="bevel" />
        <feDisplacementMap in="SourceGraphic" in2="bevel" scale={rail ? 28 : 22} xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </svg>}
    <span className={live.lens} style={map && { backdropFilter: `blur(1.5px) url(#${id})` }} />
    <div className={live.glassShine}>
      <LiquidGlass className={live.refraction} style={fill} padding="0" cornerRadius={radius}
        displacementScale={18} blurAmount={0} saturation={100} aberrationIntensity={0}
        elasticity={0} globalMousePos={atRest} mouseOffset={atRest}>
        {null}
      </LiquidGlass>
    </div>
  </div>;
});
