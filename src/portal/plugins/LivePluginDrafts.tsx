import { useMemo, useEffect, useRef, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { pluginCopy } from '../../i18n/pluginCopy';
import { legacyGoalDescriptions, storeCopy } from '../../i18n/storeCopy';
import { PluginStore } from './PluginStore';
import { ToolAsset } from './toolAssets';
import { pluginLibrary } from './pluginLibrary';
import { permissions } from './pluginPermissions';
import type { PluginLog } from './pluginHost';
import { liveCopy } from '../../i18n/liveCopy';
import { messages, type Locale } from '../../i18n/messages';
import { isExtensionContextValid, listenStorageChanges, sendRuntimeMessage } from '../browserReview';
import {
  exportPackage, parsePackage, PLUGIN_SETTINGS_PREFIX, MAX_PLUGINS, isPluginDraft, isStoredPluginDraft, MAX_PLUGIN_DRAFT_BYTES, PLUGIN_DRAFT_CHANNEL, PLUGIN_DRAFT_PREFIX,
  type PluginDraft, type PluginDraftRequest, type StoredPluginDraft,
} from './pluginDrafts';
import type { PluginRuntimeStatus, PluginSettingField, PluginSettingValue } from './pluginTypes';
import styles from '../portal.module.css';
import live from '../live.module.css';

const blank: PluginDraft = { id: '', name: '', version: '1.0.0', source: '', enabled: true, apiVersion: 2, permissions: ['clip.read', 'ui.cards'] };
const utf8 = new TextEncoder();
const BUILTIN_HOTKEYS = new Set(['K', 'J', 'L', 'R', 'Z', 'E', 'M', 'F']);
const LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];

function RangeSettingField({
  field,
  value,
  onCommit,
}: {
  field: Extract<PluginSettingField, { type: 'range' }>;
  value: number;
  onCommit: (next: number) => void;
}) {
  const [draftValue, setDraftValue] = useState(value);
  useEffect(() => { setDraftValue(value); }, [value]);
  return <label className={styles.field}>
    {field.label}
    <div className={live.pluginRangeRow}>
      <input
        type="range"
        min={field.min}
        max={field.max}
        step={field.step ?? 'any'}
        value={draftValue}
        onInput={(event) => setDraftValue(event.currentTarget.valueAsNumber)}
        onChange={(event) => {
          const next = event.currentTarget.valueAsNumber;
          if (!Number.isFinite(next)) return;
          const clamped = Math.max(field.min, Math.min(field.max, next));
          setDraftValue(clamped);
          onCommit(clamped);
        }}
      />
      <output>{draftValue}{field.unit ?? ''}</output>
    </div>
  </label>;
}

function HotkeySettingField({
  field,
  value,
  locale,
  onCommit,
}: {
  field: Extract<PluginSettingField, { type: 'hotkey' }>;
  value: string;
  locale: Locale;
  onCommit: (next: string) => Promise<boolean>;
}) {
  const ui = pluginCopy(locale);
  const [capturing, setCapturing] = useState(false);
  const selectRef = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    if (!capturing) return;
    const onKey = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') {
        setCapturing(false);
        return;
      }
      const match = /^Key([A-Z])$/.exec(event.code);
      const letter = match ? match[1]! : (/^[a-zA-Z]$/.test(event.key) ? event.key.toUpperCase() : '');
      if (!letter) return;
      setCapturing(false);
      void onCommit(letter).then((ok) => {
        if (!ok && selectRef.current) selectRef.current.value = value;
      });
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [capturing, onCommit, value]);

  return <label className={styles.field}>
    {field.label}
    <div className={live.pluginHotkeyRow}>
      <select
        ref={selectRef}
        value={value}
        onChange={(event) => {
          const select = event.currentTarget;
          const next = select.value;
          void onCommit(next).then((ok) => {
            if (!ok) select.value = value;
          });
        }}
      >
        {LETTERS.map((letter) => <option key={letter} value={letter}>{letter}</option>)}
      </select>
      <button type="button" className={styles.quiet + ' ' + live.outlineButton + ' ' + live.pluginItemButton}
        aria-pressed={capturing} onClick={() => setCapturing((prev) => !prev)}>
        {capturing ? ui.pressKey : value}
      </button>
    </div>
    {BUILTIN_HOTKEYS.has(value) && <small className={live.pluginHotkeyHint}>{ui.hotkeyConflict} ({value})</small>}
  </label>;
}

function BufferedTextSettingField({
  field,
  value,
  onCommit,
}: {
  field: Extract<PluginSettingField, { type: 'text' | 'textarea' }>;
  value: string;
  onCommit: (next: string) => void;
}) {
  const [draftValue, setDraftValue] = useState(value);
  useEffect(() => { setDraftValue(value); }, [value]);
  const maxLength = field.maxLength ?? (field.type === 'textarea' ? 1000 : 200);
  const commit = (next: string) => {
    if (next !== value) onCommit(next);
  };
  return <label className={styles.field}>
    {field.label}
    {field.type === 'textarea' ? (
      <textarea
        rows={3}
        maxLength={maxLength}
        value={draftValue}
        onInput={(event) => setDraftValue(event.currentTarget.value)}
        onBlur={(event) => commit(event.currentTarget.value)}
      />
    ) : (
      <input
        type="text"
        maxLength={maxLength}
        value={draftValue}
        onInput={(event) => setDraftValue(event.currentTarget.value)}
        onBlur={(event) => commit(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit(event.currentTarget.value);
          }
        }}
      />
    )}
  </label>;
}

type LocalStorageWithGetKeys = typeof browser.storage.local & { getKeys?: () => Promise<string[]> };

async function readPluginDraftStorage() {
  if (!isExtensionContextValid()) return {};
  const local = browser.storage.local as LocalStorageWithGetKeys;
  if (typeof local.getKeys !== 'function') return local.get(null);
  const keys = (await local.getKeys()).filter((key: string) => key.startsWith(PLUGIN_DRAFT_PREFIX));
  return keys.length ? local.get(keys) : {};
}

function downloadPlugin(item: StoredPluginDraft, settings?: unknown) {
  const blob = new Blob([exportPackage(item, settings)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = item.id + '.vacplugin';
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export function LivePluginDrafts({
  locale,
  logs, onRestart, onClearLogs, onPreviewSound,
  statuses = {},
  settingSchemas = {},
  settingValues = {},
  onUpdateSetting,
}: {
  locale: Locale;
  onPreviewSound: (slot?: string) => void;
  logs: readonly PluginLog[];
  onRestart: (id: string) => void;
  onClearLogs: () => void;
  statuses?: Record<string, PluginRuntimeStatus>;
  settingSchemas?: Record<string, readonly PluginSettingField[]>;
  settingValues?: Record<string, Record<string, PluginSettingValue>>;
  onUpdateSetting?: (pluginId: string, key: string, value: PluginSettingValue) => Promise<boolean>;
}) {
  const ui = pluginCopy(locale);
  const library = useMemo(() => pluginLibrary(locale), [locale]);
  const [tab, setTab] = useState<'installed' | 'store' | 'logs'>('installed');
  const [query, setQuery] = useState('');
  const [onlyErrors, setOnlyErrors] = useState(false);
  const [manage, setManage] = useState<string>();
  const [reset, setReset] = useState<string>();
  const [withSettings, setWithSettings] = useState(false);
  const [importedSettings, setImportedSettings] = useState<Record<string, PluginSettingValue>>();
  const [consentSubmit, setConsentSubmit] = useState(false);
  const [consentFrame, setConsentFrame] = useState(false);
  const [inspect, setInspect] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const [installing, setInstalling] = useState(false);
  const [storeInstall, setStoreInstall] = useState<{ store: string; item: PluginDraft }>();
  const t = messages[locale];
  const copy = liveCopy[locale];
  const store = storeCopy(locale);
  const choiceLabels: Record<string, string> = {
    seek: store.seek, speed: store.speed, stepFrame: store.stepFrame, off: store.off,
    play: store.play, event: store.event, zoom: store.zoom, cover: store.cover, contain: store.contain,
    metrics: copy.metrics, review: copy.verdict, statistics: t.statistics,
  };
  const [drafts, setDrafts] = useState<StoredPluginDraft[]>([]);
  const [draft, setDraft] = useState<PluginDraft>();
  const [editing, setEditing] = useState<StoredPluginDraft>();
  const [confirmDeleteId, setConfirmDeleteId] = useState<string>();
  const [error, setError] = useState<'file' | 'package' | 'storage' | 'conflict' | 'duplicate' | 'limit'>();
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    let revision = 0;
    function refresh() {
      const read = ++revision;
      void readPluginDraftStorage().then((values) => {
        if (!active || read !== revision) return;
        setDrafts(Object.entries(values).flatMap(([key, value]) => key.startsWith(PLUGIN_DRAFT_PREFIX)
          && isStoredPluginDraft(value) && key === PLUGIN_DRAFT_PREFIX + value.id ? [value] : [])
          .sort((a, b) => a.name.localeCompare(b.name)));
      }).catch(() => { if (active && read === revision) setError('storage'); });
    }
    const stopListening = listenStorageChanges((changes, area) => {
      if (area === 'local' && Object.keys(changes).some((key) => key.startsWith(PLUGIN_DRAFT_PREFIX))) refresh();
    });
    refresh();
    return () => { active = false; stopListening(); };
  }, []);

  function open(next?: PluginDraft, expected?: StoredPluginDraft) {
    setDraft(next ? { ...next, apiVersion: next.apiVersion ?? 1, permissions: next.permissions ?? [] } : undefined);
    setConsentSubmit(false);
    setConsentFrame(false);
    setImportedSettings(undefined);
    setWithSettings(false);
    setInstalling(false);
    setStoreInstall(undefined);
    setInspect(false);
    setReset(undefined);
    setManage(undefined);
    setEditing(expected);
    setConfirmDeleteId(undefined);
    setError(undefined);
  }

  async function importDraft(file: File) {
    setError(undefined);
    const packaged = /\.vacplugin$/i.test(file.name);
    if (file.size > (packaged ? 2 * 1024 * 1024 : MAX_PLUGIN_DRAFT_BYTES) || (!packaged && !/\.js$/i.test(file.name))) {
      setError('file');
      return;
    }
    setBusy(true);
    try {
      if (packaged) {
        try {
          const parsed = parsePackage(await file.text());
          if (!parsed) throw new Error();
          open(parsed.draft);
          setImportedSettings(parsed.settings);
          setInstalling(true);
        } catch { setError('package'); }
        return;
      }
      const name = file.name.replace(/\.js$/i, '').slice(0, 60);
      const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 36).replace(/^-|-$/g, '');
      open({ ...blank, id, name, apiVersion: 1, permissions: [], source: await file.text() });
    } catch {
      setError('file');
    } finally {
      setBusy(false);
    }
  }

  async function saveDraft() {
    if (!draft || busy) return;
    if (draft.permissions?.includes('review.submit') && !consentSubmit) return;
    if (draft.permissions?.includes('media.frame') && !consentFrame) return;
    const next: PluginDraft = {
      ...draft,
      id: draft.id.trim(),
      name: draft.name.trim(),
      version: draft.version.trim(),
      enabled: draft.enabled ?? true,
    };
    if (!isPluginDraft(next)) {
      setError('file');
      return;
    }
    await writeDraft({ channel: PLUGIN_DRAFT_CHANNEL, type: 'save-draft', draft: next, expected: editing,
      ...(storeInstall && exportPackage(storeInstall.item) === exportPackage(next) ? { store: storeInstall.store } : {}),
      ...(withSettings && importedSettings ? { settings: importedSettings } : {}) });
  }

  async function toggleEnabled(item: StoredPluginDraft) {
    if (busy) return;
    if (!item.permissions) { open({ ...item, enabled: true }, item); return; }
    const enabled = item.enabled === false;
    await writeDraft({
      channel: PLUGIN_DRAFT_CHANNEL,
      type: 'save-draft',
      draft: { ...item, enabled },
      expected: item,
    });
  }

  async function writeDraft(request: PluginDraftRequest) {
    setBusy(true);
    setError(undefined);
    try {
      const result = await sendRuntimeMessage<{ ok?: boolean; error?: string }>(request);
      if (result?.ok === true) {
        open();
        if (draft) { setTab('installed'); setQuery(''); }
      }
      else if (result?.error === 'conflict') setError(request.expected ? 'conflict' : 'duplicate');
      else if (result?.error === 'limit') setError('limit');
      else setError('storage');
    } finally {
      setBusy(false);
    }
  }

  async function removeDraft(expected: StoredPluginDraft) {
    if (busy) return;
    await writeDraft({ channel: PLUGIN_DRAFT_CHANNEL, type: 'delete-draft', expected });
  }

  useEffect(() => {
    const scroller = root.current?.parentElement;
    if (scroller) scroller.scrollTop = 0;
  }, [tab, Boolean(draft)]);

  const matches = (item: PluginDraft) =>
    [item.id, item.name, item.author, item.description].join(' ').toLowerCase().includes(query.trim().toLowerCase());
  const filtered = drafts.filter(matches);
  const entries = logs.filter(entry => (!onlyErrors || entry.error)
    && (entry.id + ' ' + entry.text).toLowerCase().includes(query.trim().toLowerCase()));
  const action = styles.quiet + ' ' + live.outlineButton + ' ' + live.pluginItemButton;
  const needsConsent = Boolean(
    (draft?.permissions?.includes('review.submit') && !consentSubmit)
    || (draft?.permissions?.includes('media.frame') && !consentFrame),
  );
  const sourceBytes = draft ? utf8.encode(draft.source).byteLength : 0;

  return <div ref={root} className={styles.toolPanel}>
    {!draft && <>
      <div className={live.pluginTabs}>
        {(['installed', 'store', 'logs'] as const).map(key =>
          <button type="button" className={action} key={key} aria-pressed={tab === key}
            onClick={() => { setTab(key); setQuery(''); setError(undefined); setConfirmDeleteId(undefined); setReset(undefined); }}>
            {ui[key]}
          </button>)}
      </div>
      <label className={styles.field}>
        <input type="search" aria-label={ui.search} placeholder={ui.search} value={query}
          onInput={event => setQuery(event.currentTarget.value)} />
      </label>
    </>}
    {draft ? <form className={live.pluginEditor} onSubmit={(event) => { event.preventDefault(); void saveDraft(); }}>
      <p className={styles.muted}>{copy.pluginHelp}</p>
      {installing && !inspect ? <div className={live.pluginPreview}>
        <strong>{draft.name} · v{draft.version}</strong>
        <small>{draft.author && draft.author + ' · '}{draft.id} · API {draft.apiVersion}</small>
        <span>{draft.description}</span>
        {storeInstall && <small>{ui.autoUpdates}</small>}
        <strong>{ui.rights}</strong>
        <ul>{draft.permissions?.map(key => <li key={key}>{ui[key]}</li>)}</ul>
        <button type="button" className={action} onClick={() => setInspect(true)}>{copy.edit} · {copy.pluginSource}</button>
      </div> : <>
      <div className={live.pluginFields}>
        <label className={styles.field}>{copy.pluginId}<input required maxLength={36} pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
          value={draft.id} disabled={busy || editing !== undefined} aria-describedby="vacnet-plugin-id-hint"
          title={copy.pluginIdHint} onInput={(event) => {
            const id = event.currentTarget.value;
            setDraft({ ...draft, id, permissions: draft.permissions?.filter(key => !key.startsWith('tool.') || key === 'tool.' + id) });
          }} /></label>
        <label className={styles.field}>{copy.pluginName}<input required maxLength={60} value={draft.name} disabled={busy}
          onInput={(event) => setDraft({ ...draft, name: event.currentTarget.value })} /></label>
        <label className={styles.field}>{copy.pluginVersion}<input required maxLength={20} value={draft.version} disabled={busy}
          onInput={(event) => setDraft({ ...draft, version: event.currentTarget.value })} /></label>
      </div>
      <small id="vacnet-plugin-id-hint" className={styles.muted}>{copy.pluginIdHint}</small>
      <label className={styles.field}>{ui.author}<input maxLength={60} value={draft.author ?? ''} disabled={busy}
        onInput={event => setDraft({ ...draft, author: event.currentTarget.value })} /></label>
      <label className={styles.field}>{ui.description}<input maxLength={300} value={draft.description ?? ''} disabled={busy}
        onInput={event => setDraft({ ...draft, description: event.currentTarget.value })} /></label>
      <label className={styles.field}>{ui.apiVersion}
        <select value={String(draft.apiVersion ?? 1)} disabled={busy}
          onChange={event => setDraft({ ...draft, apiVersion: event.currentTarget.value === '2' ? 2 : 1 })}>
          <option value="1">API 1</option>
          <option value="2">API 2</option>
        </select>
      </label>
      <fieldset className={live.pluginGrants} disabled={busy}>
        <legend>{ui.rights} · API {draft.apiVersion}</legend>
        {permissions.filter(key => !key.startsWith('tool.') || key === 'tool.' + draft.id).map(key => <label key={key} title={key} className={styles.checkbox}>
          <input type="checkbox" checked={draft.permissions?.includes(key)} onChange={event => {
            const next = new Set(draft.permissions);
            if (event.currentTarget.checked) next.add(key);
            else next.delete(key);
            if (key === 'review.submit') setConsentSubmit(false);
            if (key === 'media.frame') setConsentFrame(false);
            setDraft({ ...draft, permissions: [...next] });
          }} />
          <span>{ui[key]}</span>
        </label>)}
      </fieldset>
      <label className={styles.field}>{copy.pluginSource}<textarea value={draft.source} maxLength={MAX_PLUGIN_DRAFT_BYTES} spellcheck={false} disabled={busy}
        onInput={(event) => { setConsentSubmit(false); setConsentFrame(false); setDraft({ ...draft, source: event.currentTarget.value }); }} /></label>
      <small className={sourceBytes > MAX_PLUGIN_DRAFT_BYTES ? styles.error : styles.muted}>
        {copy.pluginBytes(sourceBytes, MAX_PLUGIN_DRAFT_BYTES)}
      </small>
      </>}
      {importedSettings && <label className={styles.checkbox}><input type="checkbox" checked={withSettings}
        onChange={event => setWithSettings(event.currentTarget.checked)} />{ui.withSettings}</label>}
      {draft.permissions?.includes('review.submit') && <label className={styles.checkbox}>
        <input type="checkbox" checked={consentSubmit} onChange={event => setConsentSubmit(event.currentTarget.checked)} />
        <strong className={styles.error}>{ui.allowSubmit}</strong>
      </label>}
      {draft.permissions?.includes('media.frame') && <label className={styles.checkbox}>
        <input type="checkbox" checked={consentFrame} onChange={event => setConsentFrame(event.currentTarget.checked)} />
        <strong className={styles.error}>{ui.allowFrame}</strong>
      </label>}
      <div className={styles.actions}>
        <button type="button" className={styles.quiet + ' ' + live.outlineButton} disabled={busy} onClick={() => open()}>{t.cancel}</button>
        {error === 'conflict' && editing && <button type="button" className={styles.quiet + ' ' + live.outlineButton} disabled={busy}
          onClick={() => { setEditing(undefined); setError(undefined); }}>{copy.saveDraftCopy}</button>}
        <button type="submit" className={styles.primary} disabled={busy || needsConsent}>
          {installing ? (editing ? ui.update : ui.install) : copy.saveDraft}
        </button>
      </div>
    </form> : tab === 'logs' ? <>
      <div className={live.pluginActions}>
        <label className={styles.checkbox}><input type="checkbox" checked={onlyErrors}
          onChange={event => setOnlyErrors(event.currentTarget.checked)} />{ui.errors}</label>
        <button type="button" className={action} onClick={onClearLogs}>{ui.clear}</button>
      </div>
      {!entries.length && <p className={styles.muted}>{ui.empty}</p>}
      <ol className={live.pluginList}>{entries.map((entry, index) =>
        <li key={index}><small>{new Date(entry.time).toLocaleTimeString(locale)} · {entry.id}</small>
          <code className={entry.error ? styles.error : styles.muted}>{entry.text}</code></li>)}</ol>
    </> : tab === 'store' ? <PluginStore locale={locale} installed={drafts} matches={matches}
      manage={id => { setManage(id); setWithSettings(false); setTab('installed'); setQuery(id); }}
      install={(item, existing, store) => {
        open({ ...item, enabled: existing?.enabled ?? true }, existing);
        setStoreInstall({ store, item });
        setInstalling(true);
      }} /> : <>
      <small className={styles.muted}>{ui.installed} · {drafts.length} / {MAX_PLUGINS}</small>
      <div className={live.pluginActions}>
        <button type="button" className={styles.primary + ' ' + live.pluginActionPrimary} disabled={busy}
          onClick={() => open({ ...blank })}>{copy.newPlugin}</button>
        <button type="button" className={styles.quiet + ' ' + live.outlineButton + ' ' + live.pluginActionSecondary} disabled={busy}
          onClick={() => open(library[0])}>{copy.example}</button>
        <button type="button" className={styles.quiet + ' ' + live.outlineButton + ' ' + live.pluginActionSecondary} disabled={busy}
          title={copy.importPluginHint} onClick={() => fileInput.current?.click()}>{copy.importPlugin}</button>
        <input type="file" hidden accept=".js,.vacplugin" ref={fileInput} onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void importDraft(file);
        }} />
      </div>
      {filtered.length === 0 ? <p className={styles.muted}>{drafts.length ? ui.empty : copy.noPlugins}</p> : <ul className={live.pluginList}>
        {filtered.map((item) => {
          const enabled = Boolean(item.permissions) && item.enabled !== false;
          const status = !enabled
            ? { state: 'disabled' as const, ...(statuses[item.id]?.error ? { error: statuses[item.id]!.error } : {}) }
            : statuses[item.id];
          const schema = settingSchemas[item.id];
          const values = settingValues[item.id] ?? {};
          return <li key={item.id}>
            <div className={live.pluginRowHeader}>
              <button type="button" role="switch" aria-checked={enabled} className={live.pluginSwitch}
                aria-label={`${copy.pluginEnabled}: ${item.name}`} disabled={busy}
                onClick={() => void toggleEnabled(item)} />
              <div className={live.pluginMeta}>
                <strong>{item.name} <span className={styles.muted}>v{item.version}</span></strong>
                <code>{item.id}</code>
                {item.author && <small>{item.author} · API {item.apiVersion}</small>}
                <span className={live.pluginStatus} data-state={status?.state ?? 'loading'}>
                  {!item.permissions ? ui.review : status?.state === 'error'
                    ? `${copy.pluginErrorPrefix}: ${status.error ?? ''}`
                    : status?.state === 'disabled'
                      ? (status.error ? `${copy.pluginDisabled}: ${status.error}` : copy.pluginDisabled)
                      : status?.state === 'running'
                        ? copy.pluginRunning
                        : t.loading}
                </span>
              </div>
              <button type="button" className={styles.quiet + ' ' + live.outlineButton + ' ' + live.pluginItemButton} disabled={busy}
                onClick={() => open({ ...item }, item)}>{copy.edit}</button>
              <button type="button" className={action} aria-expanded={manage === item.id}
                onClick={() => { setManage(manage === item.id ? undefined : item.id); setConfirmDeleteId(undefined); setReset(undefined); setWithSettings(false); }}>
                {ui.more}
              </button>
            </div>
            {item.description && <span className={styles.muted}>
              {item.id === 'daily-goal' && legacyGoalDescriptions.includes(item.description)
                ? ui['tool.daily-goal'] : item.description}
            </span>}
            {manage === item.id && <div className={live.pluginSettings}>
              <strong>{ui.rights}</strong>
              <small>{item.permissions?.map(key => ui[key]).join(' · ') || '—'}</small>
              <div className={live.pluginActions}>
              {confirmDeleteId === item.id
                ? <button type="button" className={live.dangerButton + ' ' + live.pluginItemButton} disabled={busy}
                  onClick={() => void removeDraft(item)}>{copy.confirmDelete}</button>
                : <button type="button" className={live.dangerButton + ' ' + live.pluginItemButton} disabled={busy}
                  onClick={() => setConfirmDeleteId(item.id)}>{t.remove}</button>}
              </div>
              <label className={styles.checkbox}>
                <input type="checkbox" checked={withSettings} onChange={event => setWithSettings(event.currentTarget.checked)} />
                {ui.withSettings}
              </label>
              <div className={live.pluginActions}>
                <button type="button" className={action} disabled={busy} onClick={async () => {
                  try {
                    const key = PLUGIN_SETTINGS_PREFIX + item.id;
                    downloadPlugin(item, withSettings ? (await browser.storage.local.get(key))[key] : undefined);
                  } catch { setError('storage'); }
                }}>{ui.export}</button>
                {enabled && <button type="button" className={action} onClick={() => onRestart(item.id)}>{ui.restart}</button>}
                <button type="button" className={reset === item.id ? live.dangerButton : action} disabled={busy}
                  onClick={() => {
                    if (reset !== item.id) setReset(item.id);
                    else void writeDraft({ channel: PLUGIN_DRAFT_CHANNEL, type: 'reset-draft', expected: item });
                  }}>{reset === item.id ? ui.confirmReset : ui.reset}</button>
              </div>
            </div>}
            {enabled && schema && schema.length > 0 && (
              <div className={live.pluginSettings}>
                <h4>{copy.pluginSettingsTitle}</h4>
                {schema.map((field) => {
                  if (field.type === 'asset') {
                    return <ToolAsset key={field.key} id={item.id} assetKey={field.key}
                      accept={field.accept} label={field.label} locale={locale} preview={onPreviewSound} values={values} />;
                  }
                  const val = values[field.key] ?? field.default;
                  if (field.type === 'toggle') {
                    return <label key={field.key} className={styles.checkbox}>
                      <input type="checkbox" checked={Boolean(val)}
                        onChange={(event) => void onUpdateSetting?.(item.id, field.key, event.currentTarget.checked)} />
                      <span>{field.label}</span>
                    </label>;
                  }
                  if (field.type === 'choice') {
                    return <label key={field.key} className={styles.field}>{field.label}
                      <select value={String(val)} onChange={(event) => void onUpdateSetting?.(item.id, field.key, event.currentTarget.value)}>
                        {field.options.map((opt) => <option key={opt} value={opt}>
                          {['mouse-control', 'custom-background', 'session-insights'].includes(item.id)
                            && Object.hasOwn(choiceLabels, opt) ? choiceLabels[opt] : opt}
                        </option>)}
                      </select>
                    </label>;
                  }
                  if (field.type === 'range') {
                    return <RangeSettingField key={field.key} field={field} value={Number(val)}
                      onCommit={(next) => void onUpdateSetting?.(item.id, field.key, next)} />;
                  }
                  if (field.type === 'hotkey') {
                    return <HotkeySettingField key={field.key} field={field} value={String(val)} locale={locale}
                      onCommit={(next) => onUpdateSetting?.(item.id, field.key, next) ?? Promise.resolve(false)} />;
                  }
                  if (field.type === 'number') {
                    return <label key={field.key} className={styles.field}>{field.label}
                      <input type="number" step={item.id === 'daily-goal' ? 1 : 'any'} min={field.min} max={field.max} value={Number(val)}
                        onChange={(event) => {
                          const raw = event.currentTarget.value.trim();
                          if (!raw) return;
                          const parsed = Number(raw);
                          if (!Number.isFinite(parsed)) return;
                          let clamped = parsed;
                          if (field.min !== undefined) clamped = Math.max(field.min, clamped);
                          if (field.max !== undefined) clamped = Math.min(field.max, clamped);
                          if (item.id === 'daily-goal') clamped = Math.round(clamped);
                          if (clamped !== parsed) event.currentTarget.value = String(clamped);
                          void onUpdateSetting?.(item.id, field.key, clamped);
                        }} />
                    </label>;
                  }
                  return <BufferedTextSettingField key={field.key} field={field} value={String(val)}
                    onCommit={(next) => void onUpdateSetting?.(item.id, field.key, next)} />;
                })}
              </div>
            )}
          </li>;
        })}
      </ul>}
    </>}
    {error && <p className={styles.error} role="alert">{
      error === 'package' ? ui.incompatible
        : error === 'duplicate' ? ui.duplicateId
          : error === 'file' ? copy.invalidPlugin
            : error === 'conflict' ? copy.pluginDraftConflict
              : error === 'limit' ? copy.pluginLimitReached
                : t.storageError
    }</p>}
  </div>;
}
