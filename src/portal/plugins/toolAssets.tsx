import { useEffect, useRef, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { storeCopy } from '../../i18n/storeCopy';
import type { Locale } from '../../i18n/messages';
import { listenStorageChanges } from '../browserReview';
import { PLUGIN_ASSET_PREFIX } from './pluginDrafts';
import live from '../live.module.css';
import styles from '../portal.module.css';

const images = ['image/png', 'image/jpeg', 'image/webp'];
const sounds = ['audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/ogg'];
const maxSize = 2 * 1024 * 1024;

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
  let loaded = false;
  let primary = '';
  let fallback = '';
  const emit = () => {
    if (!stopped) update(primary || fallback);
  };
  const stop = listenStorageChanges((changes, area) => {
    if (area !== 'local') return;
    let touched = false;
    if (changes[key]) {
      loaded = true;
      primary = sanitizeDataUrl(changes[key].newValue, types);
      touched = true;
    }
    if (legacyKey && changes[legacyKey]) {
      loaded = true;
      fallback = sanitizeDataUrl(changes[legacyKey].newValue, types);
      touched = true;
    }
    if (touched) emit();
  });
  const requestKeys = legacyKey ? [key, legacyKey] : [key];
  void browser.storage.local.get(requestKeys).then(data => {
    if (stopped || loaded) return;
    primary = sanitizeDataUrl(data[key], types);
    if (legacyKey) fallback = sanitizeDataUrl(data[legacyKey], types);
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
}: {
  id: string;
  assetKey?: string;
  accept?: 'image' | 'audio';
  label?: string;
  locale: Locale;
  preview: (slot?: string) => void;
}) {
  const ui = storeCopy(locale);
  const input = useRef<HTMLInputElement>(null);
  const resolvedAccept: 'image' | 'audio' = accept ?? (id === 'sound-pack' ? 'audio' : 'image');
  const [present, setPresent] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => watchAsset(id, value => setPresent(Boolean(value)), assetKey, resolvedAccept), [id, assetKey, resolvedAccept]);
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
    {label && <span>{label}</span>}
    <div className={live.pluginActions}>
      <input type="file" ref={input} hidden accept={types.join(',')} onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void save(file);
      }} />
      <button className={styles.quiet} type="button" onClick={() => input.current?.click()}>{ui.file}</button>
      {audio && <button className={styles.quiet} type="button" onClick={() => preview(assetKey)}>{ui.preview}</button>}
      {present && <button className={styles.quiet} type="button" onClick={() => {
        setError(false);
        void browser.storage.local.remove(key).catch(() => setError(true));
      }}>{ui.remove}</button>}
      {error && <span role="alert" className={styles.error}>{ui.invalid}</span>}
    </div>
  </div>;
}
