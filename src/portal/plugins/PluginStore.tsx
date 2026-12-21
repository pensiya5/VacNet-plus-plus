import { useMemo, useState } from 'preact/hooks';
import type { Locale } from '../../i18n/messages';
import { messages } from '../../i18n/messages';
import { pluginCopy } from '../../i18n/pluginCopy';
import { storeCopy } from '../../i18n/storeCopy';
import { sendRuntimeMessage } from '../browserReview';
import { LiveIcon, type LiveIconName } from '../LiveIcon';
import { isNewerPackageVersion } from '../updateChecker';
import { updateStorePlugins } from './pluginUpdates';
import {
  storePackages, verifiedCatalog, verifiedPackage, type CatalogCategory, type CatalogEntry,
} from './storePackages';
import type { PluginDraft, StoredPluginDraft } from './pluginDrafts';
import { GITHUB_CATALOG, STORE_CHANNEL, STORE_REPO, storeSource } from './storeProtocol';
import styles from '../portal.module.css';
import live from '../live.module.css';

const STORE_CATEGORIES: Record<string, CatalogCategory> = {
  magnifier: 'player',
  'hold-slow-motion': 'player',
  'mouse-control': 'player',
  'custom-hotkeys': 'player',
  'auto-slow-mo': 'player',
  'review-timer': 'stats',
  'custom-background': 'look',
  'streamer-mode': 'look',
  'video-filters': 'look',
  'daily-goal': 'stats',
  'session-insights': 'stats',
};

const STORE_ICON_NAMES: Record<string, LiveIconName> = {
  magnifier: 'search',
  'hold-slow-motion': 'slowMo',
  'mouse-control': 'mouse',
  'custom-hotkeys': 'keyboard',
  'auto-slow-mo': 'film',
  'streamer-mode': 'identityHidden',
  'custom-background': 'image',
  'video-filters': 'sliders',
  'daily-goal': 'target',
  'review-timer': 'timer',
  'session-insights': 'chart',
};

export function pluginIconName(id: string): LiveIconName {
  return STORE_ICON_NAMES[id] ?? 'plugin';
}

// Remember the chosen source while switching between the store and plugin settings on this page.
let catalog: { url: string; entries: CatalogEntry[] } | undefined;

export function PluginStore({ locale, installed, matches, install, manage }: {
  locale: Locale;
  installed: StoredPluginDraft[];
  matches: (item: PluginDraft) => boolean;
  install: (item: PluginDraft, existing: StoredPluginDraft | undefined, store: string) => void;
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
      external: false,
    })),
    [items],
  );
  const [filter, setFilter] = useState('all');
  const [url, setUrl] = useState(catalog?.url ?? GITHUB_CATALOG);
  const [remote, setRemote] = useState<typeof catalog>(catalog);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const list = (remote ? remote.entries : builtInEntries)
    .filter((entry) => {
      const local = items.find((p) => p.id === entry.id && p.version === entry.version);
      const searchable: PluginDraft = local ?? {
        id: entry.id, name: entry.name, version: entry.version,
        author: entry.author, description: entry.description, source: '',
      };
      const cat = local ? STORE_CATEGORIES[entry.id] : entry.category;
      return matches(searchable) && (filter === 'all' || cat === filter);
    });

  async function load(entry?: CatalogEntry, existing?: StoredPluginDraft) {
    if (busy) return;
    if (entry && !remote) {
      const local = items.find((p) => p.id === entry.id);
      if (local) return install(local, existing, 'builtin');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const address = entry ? remote!.url : url.trim();
      if (!storeSource(address)) return setError(t.invalidStoreUrl);
      const text = await sendRuntimeMessage<string | null>({ channel: STORE_CHANNEL, url: address, ...(entry ? { id: entry.id } : {}) });
      if (text === undefined) return setError(t.storeDisconnected);
      if (text === null) return setError(entry ? t.packageUnavailable : t.catalogUnavailable);
      if (entry) {
        const pkg = await verifiedPackage(text, entry.id, entry.sha256, locale);
        if (pkg.version !== entry.version) throw Error();
        install(pkg, existing, address);
      } else {
        catalog = { url: address, entries: verifiedCatalog(text, items) };
        setRemote(catalog);
        setFilter('all');
        void updateStorePlugins(installed.filter(item => item.store === address), locale, async (url, id) =>
          id ? sendRuntimeMessage<string>({ channel: STORE_CHANNEL, url, id }) : text);
      }
    } catch { setError(entry ? t.invalidPackage : t.invalidCatalog); }
    finally { setBusy(false); }
  }

  return <>
    <details className={live.storeSource} data-connected={remote ? 'true' : 'false'}>
      <summary>
        <span className={live.storeSourceDot} aria-hidden="true" />
        <span className={live.storeSourceLabel}>{remote ? t.connected : t.offline} · {t.link}</span>
        <span className={live.disclosureChevron} aria-hidden="true"><LiveIcon name="chevronDown" /></span>
      </summary>
      <div className={live.storeSourceBody}>
        <p className={styles.muted}>
          {t.private}{' '}
          <a className={live.storeRepoLink} href={STORE_REPO} target="_blank" rel="noopener noreferrer">
            <span>GitHub</span>
            <LiveIcon name="external" />
          </a>
        </p>
        <label className={styles.field}>{t.link}<input value={url} type="url" disabled={busy}
          onInput={e => { setUrl(e.currentTarget.value); setError(''); }} /></label>
        <div className={live.pluginActions}>
          <button type="button" className={styles.quiet + ' ' + live.outlineButton + ' ' + live.pluginItemButton}
            disabled={busy} onClick={() => void load()}>{t.connect}</button>
          {remote && <button type="button" className={styles.quiet + ' ' + live.outlineButton + ' ' + live.pluginItemButton}
            disabled={busy} onClick={() => { catalog = undefined; setRemote(undefined); setError(''); }}>{t.offline}</button>}
        </div>
      </div>
    </details>
    {error && <span role="alert" className={styles.error}>{error}</span>}
    <div className={live.storeFilters}>
      {(['all','player','look','stats'] as const).map(key =>
        <button type="button" key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>{t[key]}</button>)}
    </div>
    {!list.length && <p className={live.emptyCard}>{t.empty}</p>}
    <ul className={live.storeList} aria-busy={busy}>
      {list.map((entry) => {
        const localized = !entry.external ? items.find((p) => p.id === entry.id && p.version === entry.version) : undefined;
        const display = localized ?? entry;
        const existing = installed.find((p) => p.id === entry.id);
        const canUpdate = Boolean(existing && isNewerPackageVersion(existing.version, entry.version));
        const buttonClass = canUpdate
          ? styles.primary + ' ' + live.storeActionBtn
          : existing
            ? styles.quiet + ' ' + live.outlineButton + ' ' + live.storeActionBtn
            : live.storeInstallBtn + ' ' + live.storeActionBtn;
        return <li key={entry.id}>
          <div className={live.storeIcon} aria-hidden="true"><LiveIcon name={pluginIconName(entry.id)} /></div>
          <div className={live.storeCardMeta}>
            <strong>{display.name}</strong>
            <small>{display.author} · v{entry.version}</small>
          </div>
          <button
            type="button"
            className={buttonClass}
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
