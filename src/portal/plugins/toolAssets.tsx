import { useEffect, useRef, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { storeCopy } from '../../i18n/storeCopy';
import type { Locale } from '../../i18n/messages';
import { listenStorageChanges } from '../browserReview';
import { PLUGIN_ASSET_PREFIX } from './pluginDrafts';
import type { PluginSettingValue } from './pluginTypes';
import live from '../live.module.css';
import styles from '../portal.module.css';

const images = ['image/png', 'image/jpeg', 'image/webp'];
const sounds = ['audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/ogg'];
const maxSize = 2 * 1024 * 1024;

export function backgroundStyle(image: string, values: Record<string, PluginSettingValue>) {
  if (!image) return '';
  const shade = typeof values.dim === 'number' ? Math.min(95, Math.max(0, values.dim)) / 100 : 0.45;
  const y = typeof values.position === 'number' ? Math.min(100, Math.max(0, values.position)) : 50;
  const fit = values.fit === 'contain' ? 'contain' : 'cover';
  return `linear-gradient(rgb(0 0 0 / ${shade}),rgb(0 0 0 / ${shade})),url("${image}") center ${y}% / ${fit} no-repeat`;
}

export function pluginAssetStorageKey(id: string, assetKey?: string) {
  return assetKey && assetKey !== 'asset' ? PLUGIN_ASSET_PREFIX + id + '.' + assetKey : PLUGIN_ASSET_PREFIX + id;
}

function sanitizeDataUrl(value: unknown, types: readonly string[]) {
  return typeof value === 'string' && value.length < 3e6 && types.some(type => value.startsWith('data:' + type + ';base64,'))
    && /^[a-zA-Z0-9+/=]+$/.test(value.slice(value.indexOf(',') + 1)) ? value : '';
}

export function watchAsset(
  id: string,
  update: (value: string) => void,
  assetKey?: string,
  accept: 'image' | 'audio' = id === 'sound-pack' ? 'audio' : 'image',
) {
  const key = pluginAssetStorageKey(id, assetKey);
  const legacyKey = id === 'sound-pack' && assetKey && assetKey !== 'asset' ? PLUGIN_ASSET_PREFIX + id : undefined;
  const types = accept === 'audio' ? sounds : images;
  let stopped = false;
  let primaryChanged = false;
  let fallbackChanged = false;
  let primary: string | undefined;
  let fallback = '';
  const emit = () => {
    if (!stopped) update(primary ?? fallback);
  };
  const stop = listenStorageChanges((changes, area) => {
    if (area !== 'local') return;
    let touched = false;
    if (changes[key]) {
      primaryChanged = true;
      primary = changes[key].newValue === undefined ? undefined : sanitizeDataUrl(changes[key].newValue, types);
      touched = true;
    }
    if (legacyKey && changes[legacyKey]) {
      fallbackChanged = true;
      fallback = sanitizeDataUrl(changes[legacyKey].newValue, types);
      touched = true;
    }
    if (touched) emit();
  });
  const requestKeys = legacyKey ? [key, legacyKey] : [key];
  void browser.storage.local.get(requestKeys).then(data => {
    if (stopped) return;
    if (!primaryChanged && data[key] !== undefined) primary = sanitizeDataUrl(data[key], types);
    if (legacyKey && !fallbackChanged) fallback = sanitizeDataUrl(data[legacyKey], types);
    emit();
  }).catch(() => {});
  return () => { stopped = true; stop(); };
}

export function ToolAsset({
  id,
  assetKey,
  accept,
  label,
  locale,
  preview,
  values,
}: {
  id: string;
  assetKey?: string;
  accept?: 'image' | 'audio';
  label?: string;
  locale: Locale;
  preview: (slot?: string) => void;
  values: Record<string, PluginSettingValue>;
}) {
  const ui = storeCopy(locale);
  const input = useRef<HTMLInputElement>(null);
  const resolvedAccept: 'image' | 'audio' = accept ?? (id === 'sound-pack' ? 'audio' : 'image');
  const [asset, setAsset] = useState('');
  const [error, setError] = useState(false);
  useEffect(() => watchAsset(id, setAsset, assetKey, resolvedAccept), [id, assetKey, resolvedAccept]);
  const key = pluginAssetStorageKey(id, assetKey);
  const audio = resolvedAccept === 'audio';
  const types = audio ? sounds : images;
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
      await browser.storage.local.set({ [key]: value });
    } catch { setError(true); }
  }
  return <div className={styles.field}>
    {label && !(audio && assetKey && assetKey + '-on' in values) && <span>{label}</span>}
    {asset && !audio && <div role="img" aria-label={label || ui.background} style={{
      width: '100%', aspectRatio: '16 / 9', maxHeight: '160px', borderRadius: '8px',
      background: backgroundStyle(asset, values),
    }} />}
    <div className={live.pluginActions}>
      <input type="file" ref={input} hidden accept={types.join(',')} onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void save(file);
      }} />
      <button className={styles.quiet} type="button" onClick={() => input.current?.click()}>{ui.file}</button>
      {audio && <button className={styles.quiet} type="button" onClick={() => preview(assetKey)}>{ui.preview}</button>}
      {asset && <button className={styles.quiet} type="button" onClick={() => {
        setError(false);
        // An empty slot overrides an older shared sound without changing the other two slots.
        const remove = id === 'sound-pack' && assetKey && assetKey !== 'asset'
          ? browser.storage.local.set({ [key]: '' }) : browser.storage.local.remove(key);
        void remove.catch(() => setError(true));
      }}>{ui.remove}</button>}
      {error && <span role="alert" className={styles.error}>{ui.invalid}</span>}
    </div>
  </div>;
}
