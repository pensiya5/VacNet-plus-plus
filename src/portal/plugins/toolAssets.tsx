import { useEffect, useRef, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { storeCopy } from '../../i18n/storeCopy';
import type { Locale } from '../../i18n/messages';
import { listenStorageChanges, sendRuntimeMessage } from '../browserReview';
import { pluginAssetStorageKey } from './pluginDrafts';
import {
  ALLOWED_AUDIO_ASSET_TYPES, ALLOWED_IMAGE_ASSET_TYPES, isValidAssetDataUrl, PLUGIN_RUNTIME_CHANNEL,
} from './pluginRuntimeProtocol';
import type { PluginSettingValue } from './pluginTypes';
import live from '../live.module.css';
import styles from '../portal.module.css';

export { pluginAssetStorageKey };

const maxSize = 2 * 1024 * 1024;

export function backgroundStyle(image: string, values: Record<string, PluginSettingValue>) {
  if (!image) return '';
  const shade = typeof values.dim === 'number' ? Math.min(95, Math.max(0, values.dim)) / 100 : 0.45;
  const y = typeof values.position === 'number' ? Math.min(100, Math.max(0, values.position)) : 50;
  const fit = values.fit === 'contain' ? 'contain' : 'cover';
  return `linear-gradient(rgb(0 0 0 / ${shade}),rgb(0 0 0 / ${shade})),url("${image}") center ${y}% / ${fit} no-repeat`;
}

export function watchAsset(
  id: string,
  update: (value: string) => void,
  assetKey?: string,
  accept: 'image' | 'audio' = 'image',
) {
  const key = pluginAssetStorageKey(id, assetKey);
  const types = accept === 'audio' ? ALLOWED_AUDIO_ASSET_TYPES : ALLOWED_IMAGE_ASSET_TYPES;
  let stopped = false;
  let changed = false;
  const stop = listenStorageChanges((changes, area) => {
    if (area !== 'local' || !changes[key]) return;
    changed = true;
    const next = changes[key].newValue;
    if (!stopped) update(isValidAssetDataUrl(next, types) ? next : '');
  });
  void browser.storage.local.get(key).then(data => {
    if (stopped || changed) return;
    update(isValidAssetDataUrl(data[key], types) ? data[key] : '');
  }).catch(() => {});
  return () => { stopped = true; stop(); };
}

export function ToolAsset({
  id,
  assetKey,
  accept = 'image',
  label,
  locale,
  values,
}: {
  id: string;
  assetKey?: string;
  accept?: 'image' | 'audio';
  label?: string;
  locale: Locale;
  values: Record<string, PluginSettingValue>;
}) {
  const ui = storeCopy(locale);
  const input = useRef<HTMLInputElement>(null);
  const [asset, setAsset] = useState('');
  const [error, setError] = useState(false);
  useEffect(() => watchAsset(id, setAsset, assetKey, accept), [id, assetKey, accept]);
  const audio = accept === 'audio';
  const types: readonly string[] = audio ? ALLOWED_AUDIO_ASSET_TYPES : ALLOWED_IMAGE_ASSET_TYPES;
  async function save(file: File) {
    setError(false);
    try {
      if (!file.size || file.size > maxSize || !types.includes(file.type)) throw Error();
      const value = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      if (audio) {
        const context = new OfflineAudioContext(1, 1, 44100);
        const decoded = await context.decodeAudioData(await file.arrayBuffer());
        if (decoded.duration > 10) throw Error();
      } else {
        const image = new Image();
        image.src = value;
        await image.decode();
      }
      const res = await sendRuntimeMessage<{ ok?: boolean }>({
        channel: PLUGIN_RUNTIME_CHANNEL,
        type: 'plugin-asset-set',
        pluginId: id,
        ...(assetKey ? { assetKey } : {}),
        value,
      });
      if (!res?.ok) throw Error();
    } catch { setError(true); }
  }
  return <div className={styles.field}>
    {label && <span>{label}</span>}
    {asset && !audio && <div role="img" aria-label={label || ui.background} style={{
      width: '100%', aspectRatio: '16 / 9', maxHeight: '160px', borderRadius: '8px',
      border: '1px solid var(--vacnet-border)',
      background: backgroundStyle(asset, values),
    }} />}
    <div className={live.pluginActions}>
      <input type="file" ref={input} hidden accept={types.join(',')} onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void save(file);
      }} />
      <button className={styles.quiet + ' ' + live.outlineButton + ' ' + live.pluginItemButton} type="button" onClick={() => input.current?.click()}>{ui.file}</button>
      {asset && <button className={live.dangerButton + ' ' + live.pluginItemButton} type="button" onClick={() => {
        setError(false);
        void sendRuntimeMessage<{ ok?: boolean }>({
          channel: PLUGIN_RUNTIME_CHANNEL,
          type: 'plugin-asset-remove',
          pluginId: id,
          ...(assetKey ? { assetKey } : {}),
        }).then(res => { if (!res?.ok) setError(true); }).catch(() => setError(true));
      }}>{ui.remove}</button>}
      {error && <span role="alert" className={styles.error}>{ui.invalid}</span>}
    </div>
  </div>;
}
