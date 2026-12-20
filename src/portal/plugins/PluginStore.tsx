import { useMemo, useState } from 'preact/hooks';
import type { Locale } from '../../i18n/messages';
import { messages } from '../../i18n/messages';
import { pluginCopy } from '../../i18n/pluginCopy';
import { storeCopy } from '../../i18n/storeCopy';
import { sendRuntimeMessage } from '../browserReview';
import {
  storePackages, verifiedCatalog, verifiedPackage, type CatalogCategory, type CatalogEntry,
} from './storePackages';
import type { PluginDraft, StoredPluginDraft } from './pluginDrafts';
import { LOCAL_CATALOG, STORE_CHANNEL, STORE_REPO, storeSource } from './storeProtocol';
import styles from '../portal.module.css';
import live from '../live.module.css';

const STORE_CATEGORIES: Record<string, CatalogCategory> = {
  magnifier: 'player',
  'hold-slow-motion': 'player',
  'mouse-control': 'player',
  'custom-hotkeys': 'player',
  'auto-slow-mo': 'player',
  'review-timer': 'player',
  'sound-booster': 'audio',
  'sound-pack': 'audio',
  'custom-background': 'look',
  'streamer-mode': 'look',
  'video-filters': 'look',
  'daily-goal': 'stats',
  'session-insights': 'stats',
};

const STORE_ICONS: Record<string, string> = {
  magnifier: '🔍',
  'hold-slow-motion': '🐢',
  'mouse-control': '🖱️',
  'sound-booster': '🔊',
  'custom-hotkeys': '🎹',
  'streamer-mode': '🎥',
  'custom-background': '🖼️',
  'sound-pack': '🎵',
  'daily-goal': '🔥',
  'review-timer': '⏱️',
  'video-filters': '🎨',
  'auto-slow-mo': '🎬',
  'session-insights': '📈',
};

// Remember the chosen source while switching between the store and plugin settings on this page.
let catalog: { url: string; entries: CatalogEntry[] } | undefined;

export function PluginStore({ locale, installed, matches, install, manage }: {
  locale: Locale;
  installed: StoredPluginDraft[];
  matches: (item: PluginDraft) => boolean;
  install: (item: PluginDraft, existing?: StoredPluginDraft) => void;
  manage: (id: string) => void;
}) {
  const t = { ...pluginCopy(locale), ...storeCopy(locale), stats: messages[locale].statistics };
  const items = useMemo(() => storePackages(locale), [locale]);
  const builtInEntries = useMemo<CatalogEntry[]>(
    () => items.map((item) => ({
      id: item.id,
      name: item.name,
      version: item.version,
      author: item.author,
      description: item.description,
      category: STORE_CATEGORIES[item.id],
      icon: STORE_ICONS[item.id] ?? '🧩',
      external: false,
    })),
    [items],
  );
  const [filter, setFilter] = useState('all');
  const [url, setUrl] = useState(catalog?.url ?? LOCAL_CATALOG);
  const [remote, setRemote] = useState<typeof catalog>(catalog);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  const list = (remote ? remote.entries : builtInEntries)
    .filter((entry) => {
      const local = items.find((p) => p.id === entry.id && p.version === entry.version);
      const searchable: PluginDraft = local ?? {
        id: entry.id, name: entry.name, version: entry.version,
        author: entry.author, description: entry.description, source: '',
      };
      const cat = entry.category ?? STORE_CATEGORIES[entry.id];
      return matches(searchable) && (filter === 'all' || cat === filter);
    });

  async function load(entry?: CatalogEntry, existing?: StoredPluginDraft) {
    if (busy) return;
    if (entry && !remote) {
      const local = items.find((p) => p.id === entry.id);
      if (local) return install(local, existing);
      return;
    }
    setBusy(true);
    setError(false);
    try {
      const address = entry ? remote!.url : url.trim();
      if (!storeSource(address)) throw Error();
      const text = await sendRuntimeMessage<string>({ channel: STORE_CHANNEL, url: address, ...(entry ? { id: entry.id } : {}) });
      if (!text) throw Error();
      if (entry) {
        const pkg = await verifiedPackage(text, entry.id, entry.sha256);
        const localized = !entry.external ? items.find((p) => p.id === entry.id && p.version === entry.version) : undefined;
        install(locale === 'en' || !localized ? pkg : localized, existing);
      } else {
        catalog = { url: address, entries: verifiedCatalog(text, items) };
        setRemote(catalog);
        setFilter('all');
      }
    } catch { setError(true); }
    finally { setBusy(false); }
  }

  return <>
    <details className={live.storeSource}>
      <summary>{remote ? t.connected : t.offline} · {t.link}</summary>
      <p className={styles.muted}>{t.private} <a href={STORE_REPO} target="_blank" rel="noopener noreferrer">GitHub ↗</a></p>
      <label className={styles.field}>{t.link}<input value={url} type="url" disabled={busy}
        onInput={e => setUrl(e.currentTarget.value)} /></label>
      <div className={live.pluginActions}>
        <button type="button" className={styles.quiet} disabled={busy} onClick={() => void load()}>{t.connect}</button>
        {remote && <button type="button" className={styles.quiet} disabled={busy}
          onClick={() => { catalog = undefined; setRemote(undefined); setError(false); }}>{t.offline}</button>}
      </div>
    </details>
    {error && <span role="alert" className={styles.error}>{t.failed}</span>}
    <div className={live.storeFilters}>
      {(['all','player','audio','look','stats'] as const).map(key =>
        <button type="button" key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>{t[key]}</button>)}
    </div>
    {!list.length && <span className={styles.muted}>{t.empty}</span>}
    <ul className={live.storeList} aria-busy={busy}>
      {list.map((entry) => {
        const localized = !entry.external ? items.find((p) => p.id === entry.id && p.version === entry.version) : undefined;
        const display = localized ?? entry;
        const existing = installed.find((p) => p.id === entry.id);
        const canUpdate = Boolean(existing && existing.version !== entry.version);
        const icon = entry.icon ?? STORE_ICONS[entry.id] ?? '🧩';
        return <li key={entry.id}>
          <div className={live.storeIcon} aria-hidden="true">{icon}</div>
          <div><strong>{display.name}</strong><small>{display.author} · v{entry.version}</small></div>
          <button
            type="button"
            className={existing && !canUpdate ? styles.quiet : styles.primary}
            disabled={busy}
            onClick={() => existing && !canUpdate ? manage(entry.id) : void load(entry, canUpdate ? existing : undefined)}
          >
            {canUpdate ? t.update : existing ? t.more : t.install}
          </button>
          <p>{display.description}</p>
        </li>;
      })}
    </ul>
  </>;
}
