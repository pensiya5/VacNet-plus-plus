import { useEffect, useRef, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { liveCopy } from '../../i18n/liveCopy';
import { messages, type Locale } from '../../i18n/messages';
import { isExtensionContextValid, listenStorageChanges, sendRuntimeMessage } from '../browserReview';
import {
  isPluginDraft, isStoredPluginDraft, MAX_PLUGIN_DRAFT_BYTES, PLUGIN_DRAFT_CHANNEL, PLUGIN_DRAFT_PREFIX,
  type PluginDraft, type PluginDraftRequest, type StoredPluginDraft,
} from './pluginDrafts';
import type { PluginRuntimeStatus, PluginSettingField, PluginSettingValue } from './pluginTypes';
import styles from '../portal.module.css';
import live from '../live.module.css';

const blank: PluginDraft = { id: '', name: '', version: '1.0.0', source: '', enabled: true };
const utf8 = new TextEncoder();

type LocalStorageWithGetKeys = typeof browser.storage.local & { getKeys?: () => Promise<string[]> };

async function readPluginDraftStorage() {
  if (!isExtensionContextValid()) return {};
  const local = browser.storage.local as LocalStorageWithGetKeys;
  if (typeof local.getKeys !== 'function') return local.get(null);
  const keys = (await local.getKeys()).filter((key: string) => key.startsWith(PLUGIN_DRAFT_PREFIX));
  return keys.length ? local.get(keys) : {};
}

function buildReviewTimerSource(locale: Locale) {
  const copy = liveCopy[locale];
  const t = messages[locale];
  const labels = JSON.stringify({
    title: copy.timer,
    current: copy.pluginTimerCurrent,
    average: copy.pluginTimerAverage,
    completed: copy.pluginTimerCompleted,
    sec: t.seconds,
  });
  return `const labels = ${labels};
let stats = { count: 0, totalSeconds: 0 };
let clipStartedAt = Date.now();
let currentTask = null;

function formatDuration(seconds) {
  return seconds.toFixed(1) + ' ' + labels.sec;
}

function renderCard() {
  const currentSec = Math.max(0, (Date.now() - clipStartedAt) / 1000);
  const avgSec = stats.count > 0 ? stats.totalSeconds / stats.count : 0;
  vacnet.ui.setCard({
    slot: 'metrics',
    title: labels.title,
    text: [
      labels.current + ': ' + formatDuration(currentSec),
      labels.average + ': ' + (stats.count > 0 ? formatDuration(avgSec) : '–'),
      labels.completed + ': ' + stats.count,
    ].join('\\n'),
  });
}

void vacnet.storage.get().then((stored) => {
  if (typeof stored.count === 'number' && typeof stored.totalSeconds === 'number') {
    stats = { count: stored.count, totalSeconds: stored.totalSeconds };
  }
  renderCard();
});

vacnet.on('clip-loaded', (event) => {
  const nextTask = event?.clip?.taskId ?? null;
  if (nextTask !== currentTask) {
    currentTask = nextTask;
    clipStartedAt = Date.now();
  }
  renderCard();
});

vacnet.on('verdict-submitted', () => {
  const elapsed = Math.max(0, (Date.now() - clipStartedAt) / 1000);
  stats = { count: stats.count + 1, totalSeconds: stats.totalSeconds + elapsed };
  void vacnet.storage.set('count', stats.count);
  void vacnet.storage.set('totalSeconds', stats.totalSeconds);
  renderCard();
});

const intervalId = setInterval(renderCard, 500);
renderCard();
return () => clearInterval(intervalId);
`;
}

export function LivePluginDrafts({
  locale,
  statuses = {},
  settingSchemas = {},
  settingValues = {},
  onUpdateSetting,
}: {
  locale: Locale;
  statuses?: Record<string, PluginRuntimeStatus>;
  settingSchemas?: Record<string, readonly PluginSettingField[]>;
  settingValues?: Record<string, Record<string, PluginSettingValue>>;
  onUpdateSetting?: (pluginId: string, key: string, value: PluginSettingValue) => void;
}) {
  const t = messages[locale];
  const copy = liveCopy[locale];
  const [drafts, setDrafts] = useState<StoredPluginDraft[]>([]);
  const [draft, setDraft] = useState<PluginDraft>();
  const [editing, setEditing] = useState<StoredPluginDraft>();
  const [confirmDeleteId, setConfirmDeleteId] = useState<string>();
  const [error, setError] = useState<'file' | 'storage' | 'conflict' | 'limit'>();
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (import.meta.env.FIREFOX) return;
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
    setDraft(next);
    setEditing(expected);
    setConfirmDeleteId(undefined);
    setError(undefined);
  }

  async function importDraft(file: File) {
    setError(undefined);
    if (file.size > MAX_PLUGIN_DRAFT_BYTES || !/\.js$/i.test(file.name)) {
      setError('file');
      return;
    }
    setBusy(true);
    try {
      const name = file.name.replace(/\.js$/i, '').slice(0, 60);
      const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 36).replace(/^-|-$/g, '');
      open({ ...blank, id, name, source: await file.text() });
    } catch {
      setError('file');
    } finally {
      setBusy(false);
    }
  }

  async function saveDraft() {
    if (!draft || busy) return;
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
    await writeDraft({ channel: PLUGIN_DRAFT_CHANNEL, type: 'save-draft', draft: next, expected: editing });
  }

  async function toggleEnabled(item: StoredPluginDraft) {
    if (busy) return;
    const enabled = item.enabled === false;
    await writeDraft({
      channel: PLUGIN_DRAFT_CHANNEL,
      type: 'save-draft',
      draft: { id: item.id, name: item.name, version: item.version, source: item.source, enabled },
      expected: item,
    });
  }

  async function writeDraft(request: PluginDraftRequest) {
    setBusy(true);
    setError(undefined);
    try {
      const result = await sendRuntimeMessage<{ ok?: boolean; error?: string }>(request);
      if (result?.ok === true) open();
      else if (result?.error === 'conflict') setError(request.expected ? 'conflict' : 'file');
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

  if (import.meta.env.FIREFOX) return <p className={styles.muted}>{copy.pluginFirefox}</p>;

  const sourceBytes = draft ? utf8.encode(draft.source).byteLength : 0;

  return <div className={styles.toolPanel}>
    <p className={styles.muted}>{copy.pluginHelp}</p>
    {draft ? <form className={live.pluginEditor} onSubmit={(event) => { event.preventDefault(); void saveDraft(); }}>
      <div className={live.pluginFields}>
        <label className={styles.field}>{copy.pluginId}<input required maxLength={36} pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
          value={draft.id} disabled={busy || editing !== undefined} aria-describedby="vacnet-plugin-id-hint"
          title={copy.pluginIdHint} onInput={(event) => setDraft({ ...draft, id: event.currentTarget.value })} /></label>
        <label className={styles.field}>{copy.pluginName}<input required maxLength={60} value={draft.name} disabled={busy}
          onInput={(event) => setDraft({ ...draft, name: event.currentTarget.value })} /></label>
        <label className={styles.field}>{copy.pluginVersion}<input required maxLength={20} value={draft.version} disabled={busy}
          onInput={(event) => setDraft({ ...draft, version: event.currentTarget.value })} /></label>
      </div>
      <small id="vacnet-plugin-id-hint" className={styles.muted}>{copy.pluginIdHint}</small>
      <label className={styles.field}>{copy.pluginSource}<textarea value={draft.source} maxLength={MAX_PLUGIN_DRAFT_BYTES} spellcheck={false} disabled={busy}
        onInput={(event) => setDraft({ ...draft, source: event.currentTarget.value })} /></label>
      <small className={sourceBytes > MAX_PLUGIN_DRAFT_BYTES ? styles.error : styles.muted}>
        {copy.pluginBytes(sourceBytes, MAX_PLUGIN_DRAFT_BYTES)}
      </small>
      <div className={styles.actions}>
        <button type="button" className={styles.quiet + ' ' + live.outlineButton} disabled={busy} onClick={() => open()}>{t.cancel}</button>
        {error === 'conflict' && editing && <button type="button" className={styles.quiet + ' ' + live.outlineButton} disabled={busy}
          onClick={() => { setEditing(undefined); setError(undefined); }}>{copy.saveDraftCopy}</button>}
        <button type="submit" className={styles.primary} disabled={busy}>{copy.saveDraft}</button>
      </div>
    </form> : <>
      <div className={live.pluginActions}>
        <button type="button" className={styles.primary + ' ' + live.pluginActionPrimary} disabled={busy}
          onClick={() => open({ ...blank })}>{copy.newPlugin}</button>
        <button type="button" className={styles.quiet + ' ' + live.outlineButton + ' ' + live.pluginActionSecondary} disabled={busy}
          onClick={() => open({
            ...blank, id: 'review-timer', name: copy.timer, version: '1.1.0', enabled: true,
            source: buildReviewTimerSource(locale),
          })}>{copy.example}</button>
        <button type="button" className={styles.quiet + ' ' + live.outlineButton + ' ' + live.pluginActionSecondary} disabled={busy}
          title={copy.importPluginHint} onClick={() => fileInput.current?.click()}>{copy.importPlugin}</button>
        <input type="file" hidden accept=".js" ref={fileInput} onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void importDraft(file);
        }} />
      </div>
      {drafts.length === 0 ? <p className={styles.muted}>{copy.noPlugins}</p> : <ul className={live.pluginList}>
        {drafts.map((item) => {
          const enabled = item.enabled !== false;
          const status = !enabled ? { state: 'disabled' as const } : statuses[item.id];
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
                <span className={live.pluginStatus} data-state={status?.state ?? 'loading'}>
                  {status?.state === 'error'
                    ? `${copy.pluginErrorPrefix}: ${status.error ?? ''}`
                    : status?.state === 'disabled'
                      ? copy.pluginDisabled
                      : status?.state === 'running'
                        ? copy.pluginRunning
                        : t.loading}
                </span>
              </div>
              <button type="button" className={styles.quiet + ' ' + live.outlineButton + ' ' + live.pluginItemButton} disabled={busy}
                onClick={() => open({ ...item }, item)}>{copy.edit}</button>
              {confirmDeleteId === item.id
                ? <button type="button" className={live.dangerButton + ' ' + live.pluginItemButton} disabled={busy}
                  onClick={() => void removeDraft(item)}>{copy.confirmDelete}</button>
                : <button type="button" className={live.dangerButton + ' ' + live.pluginItemButton} disabled={busy}
                  onClick={() => setConfirmDeleteId(item.id)}>{t.remove}</button>}
            </div>
            {enabled && schema && schema.length > 0 && (
              <div className={live.pluginSettings}>
                <h4>{copy.pluginSettingsTitle}</h4>
                {schema.map((field) => {
                  const val = values[field.key] ?? field.default;
                  if (field.type === 'toggle') {
                    return <label key={field.key} className={styles.checkbox}>
                      <input type="checkbox" checked={Boolean(val)}
                        onChange={(event) => onUpdateSetting?.(item.id, field.key, event.currentTarget.checked)} />
                      <span>{field.label}</span>
                    </label>;
                  }
                  if (field.type === 'choice') {
                    return <label key={field.key} className={styles.field}>{field.label}
                      <select value={String(val)} onChange={(event) => onUpdateSetting?.(item.id, field.key, event.currentTarget.value)}>
                        {field.options.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
                      </select>
                    </label>;
                  }
                  if (field.type === 'number') {
                    return <label key={field.key} className={styles.field}>{field.label}
                      <input type="number" step="any" min={field.min} max={field.max} value={Number(val)}
                        onChange={(event) => {
                          const raw = event.currentTarget.value.trim();
                          if (!raw) return;
                          const parsed = Number(raw);
                          if (!Number.isFinite(parsed)) return;
                          let clamped = parsed;
                          if (field.min !== undefined) clamped = Math.max(field.min, clamped);
                          if (field.max !== undefined) clamped = Math.min(field.max, clamped);
                          if (clamped !== parsed) event.currentTarget.value = String(clamped);
                          onUpdateSetting?.(item.id, field.key, clamped);
                        }} />
                    </label>;
                  }
                  return <label key={field.key} className={styles.field}>{field.label}
                    <input type="text" maxLength={200} value={String(val)}
                      onInput={(event) => onUpdateSetting?.(item.id, field.key, event.currentTarget.value)} />
                  </label>;
                })}
              </div>
            )}
          </li>;
        })}
      </ul>}
    </>}
    {error && <p className={styles.error} role="alert">{
      error === 'file' ? copy.invalidPlugin
        : error === 'conflict' ? copy.pluginDraftConflict
          : error === 'limit' ? copy.pluginLimitReached
            : t.storageError
    }</p>}
  </div>;
}
