import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { browser } from 'wxt/browser';
import { isMatchUrl, selectHistory, type HistoryFilters, type HistoryRecord } from '../domain/history';
import { formatClipTimestamp } from '../domain/webmMetadata';
import { VERDICT_IDS, type VerdictId } from '../domain/verdict';
import { liveCopy } from '../i18n/liveCopy';
import { messages, verdictGroupLabel, verdictLabel, type Locale } from '../i18n/messages';
import type { StorageState } from '../storage/schema';
import { exportHistory } from '../storage/historyV4';
import { exportStorageState, MAX_IMPORT_BYTES, parseImport, type BackupPluginEntry } from '../storage/transfer';
import { isStoredPluginDraft, PLUGIN_DRAFT_PREFIX, PLUGIN_SETTINGS_PREFIX, validSettings } from './plugins/pluginDrafts';
import { loadLiveState } from './useLiveState';
import type { ReviewCommand } from './reviewProtocol';
import { LiveIcon } from './LiveIcon';
import styles from './portal.module.css';
import live from './live.module.css';

type Mutate = (command: Exclude<ReviewCommand, { type: 'load-state' }>) => Promise<boolean>;

function displayVerdict(locale: Locale, record: HistoryRecord): string {
  if (record.verdict.id === 'legacy') return messages[locale].legacy;
  if (record.verdict.id === 'bad-clip') return liveCopy[locale].badClip;
  return VERDICT_IDS.includes(record.verdict.id as VerdictId)
    ? verdictLabel(locale, record.taskFormat, record.verdict.id as VerdictId)
    : record.verdict.label;
}

function HistoryEntry({ record, locale, dateFormat, durationFormat }: {
  record: HistoryRecord;
  locale: Locale;
  dateFormat: Intl.DateTimeFormat;
  durationFormat: Intl.NumberFormat;
}) {
  const [open, setOpen] = useState(false);
  const t = messages[locale];
  const copy = liveCopy[locale];
  const primary = record.publishedTaskId ?? record.publishedVideoId ?? record.taskId ?? record.videoId ?? record.recordId;
  const clipDate = formatClipTimestamp(record.clip?.matchTimestamp);
  const duration = (seconds: number) => durationFormat.format(seconds) + ' ' + t.seconds;
  return (
    <li className={styles.historyRow}>
      <details className={styles.historyDetails} onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary>
          <strong>{primary}</strong>
          <span>{displayVerdict(locale, record)}{record.isRepeat ? ` · ${t.repeat}` : ''}</span>
          <time dateTime={record.completedAt} className={styles.muted}>
            {dateFormat.format(new Date(record.completedAt))} · {duration(record.activeWatchSeconds)}
          </time>
        </summary>
        {open && <>
          <dl className={styles.stats}>
            {record.verdict.id !== 'bad-clip' && record.answers?.length
              ? record.answers.map(({ groupId, verdictId }) => (
                <div key={groupId}>
                  <dt>{verdictGroupLabel(locale, groupId)}</dt>
                  <dd>{verdictLabel(locale, record.taskFormat, verdictId)}</dd>
                </div>
              ))
              : <div><dt>{copy.verdict}</dt><dd>{displayVerdict(locale, record)}</dd></div>}
            {clipDate && <div><dt>{copy.clipDate}</dt><dd>{clipDate}</dd></div>}
            {record.clip?.eventTime !== undefined && record.clip.eventTime >= 0 && (
              <div><dt>{copy.eventTime}</dt><dd>{record.clip.eventTime.toFixed(3) + ' ' + t.seconds}</dd></div>
            )}
            {record.matchId && <div><dt>{copy.matchId}</dt><dd>{record.matchId}</dd></div>}
            {record.publishedTaskId && <div><dt>{t.taskId}</dt><dd>{record.publishedTaskId}</dd></div>}
            {(record.publishedVideoId ?? record.videoId) && <div><dt>{t.videoId}</dt><dd>{record.publishedVideoId ?? record.videoId}</dd></div>}
            <div><dt>{t.activeWatch}</dt><dd>{duration(record.activeWatchSeconds)}</dd></div>
            {record.taskSeconds !== undefined && <div><dt>{copy.taskTime}</dt><dd>{duration(record.taskSeconds)}</dd></div>}
          </dl>
          {isMatchUrl(record.matchUrl)
            ? <a href={record.matchUrl} target="_blank" rel="noopener noreferrer">{copy.openMatch} ↗</a>
            : <span className={styles.muted}>{copy.noMatchLink}</span>}
        </>}
      </details>
    </li>
  );
}

export function HistoryPanel({
  locale,
  state,
  onMutate,
  header,
  totalReviewed,
}: {
  locale: Locale;
  state?: StorageState;
  onMutate: Mutate;
  header?: HTMLElement | null;
  totalReviewed?: string;
}) {
  const t = messages[locale];
  const copy = liveCopy[locale];
  const [filters, setFilters] = useState<HistoryFilters>({});
  const [invalidSize, setInvalidSize] = useState(false);
  const [exportError, setExportError] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [pendingImportText, setPendingImportText] = useState<string>();
  const [busy, setBusy] = useState(false);

  const [historyOnly, setHistoryOnly] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const importBox = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!pendingImportText || busy) return;
    importBox.current?.querySelector('button')?.focus({ preventScroll: true });
    importBox.current?.scrollIntoView({ block: 'nearest' });
  }, [pendingImportText, replacing, busy]);

  async function readPluginsForBackup(): Promise<BackupPluginEntry[] | undefined> {
    try {
      const local = browser.storage.local as typeof browser.storage.local & { getKeys?: () => Promise<string[]> };
      const keys = typeof local.getKeys === 'function'
        ? (await local.getKeys()).filter((key) => key.startsWith(PLUGIN_DRAFT_PREFIX) || key.startsWith(PLUGIN_SETTINGS_PREFIX))
        : undefined;
      if (keys && keys.length === 0) return [];
      const values = keys ? await local.get(keys) : await local.get(null);
      return Object.entries(values).flatMap(([key, raw]) => {
        if (!key.startsWith(PLUGIN_DRAFT_PREFIX) || !isStoredPluginDraft(raw) || key !== PLUGIN_DRAFT_PREFIX + raw.id) return [];
        const { revision: _revision, store: _store, ...draft } = raw;
        const storedSettings = values[PLUGIN_SETTINGS_PREFIX + raw.id];
        return [{
          draft,
          ...(validSettings(storedSettings) ? { settings: storedSettings } : {}),
        }];
      });
    } catch {
      return undefined;
    }
  }

  async function exportBackup(full = false) {
    setExportError(false);
    const current = await loadLiveState();
    if (!current.ok) {
      setExportError(true);
      return;
    }
    const plugins = full ? await readPluginsForBackup() : undefined;
    const data = full ? exportStorageState(current.value, plugins) : exportHistory(current.value.history, current.value.historyRepeats);
    const file = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = `vacnet-${full ? 'backup' : 'history'}-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }

  async function importFile(file: File) {
    setConfirmClear(false);
    setInvalidSize(false);
    setPendingImportText(undefined);
    if (file.size > MAX_IMPORT_BYTES) {
      setInvalidSize(true);
      return;
    }
    setBusy(true);
    try {
      const text = await file.text();
      const parsed = parseImport(text);
      if (!parsed.ok) {
        setInvalidSize(true);
        return;
      }
      setHistoryOnly(!!parsed.value.historyOnly);
      setReplacing(!state);
      setPendingImportText(text);
    } catch {
      setInvalidSize(true);
    } finally {
      setBusy(false);
    }
  }

  async function confirmImport(type: 'merge-history' | 'import-backup') {
    if (!pendingImportText || busy) return;
    setBusy(true);
    if (await onMutate({ type, text: pendingImportText })) setPendingImportText(undefined);
    setBusy(false);
  }

  async function clearHistory() {
    setBusy(true);
    await onMutate({ type: 'clear-history' });
    setBusy(false);
    setConfirmClear(false);
  }

  const importInput = <input type="file" className={styles.srOnly} aria-label={copy.import} accept="application/json,.json"
    disabled={busy} onChange={(event) => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = '';
      if (file) void importFile(file);
    }} />;
  const importError = invalidSize && <p className={styles.error} role="alert">{t.invalidBackup}</p>;
  const importConfirmBox = pendingImportText !== undefined && (
    <div ref={importBox} className={live.confirmBox + (replacing ? '' : ' ' + live.importChoice)}
      role="alertdialog" aria-label={copy.import} aria-describedby="import-description">
      <h4>{copy.import}</h4>
      <p id="import-description">{replacing ? (historyOnly ? copy.historyConfirm : t.importConfirm) : copy.mergeHint}</p>
      {!replacing && <button type="button" className={styles.primary + ' ' + live.mergeButton} disabled={busy}
        onClick={() => void confirmImport('merge-history')}>{copy.mergeHistory}</button>}
      <div className={live.confirmActions}>
        <button type="button" className={styles.quiet + ' ' + live.outlineButton} disabled={busy}
          onClick={() => replacing && state ? setReplacing(false) : setPendingImportText(undefined)}>{t.cancel}</button>
        {replacing
          ? <button type="button" className={live.dangerButton} disabled={busy}
            onClick={() => void confirmImport('import-backup')}>{copy.replaceBackup}</button>
          : <button type="button" className={styles.quiet} disabled={busy}
            onClick={() => setReplacing(true)}>{copy.replaceBackup}…</button>}
      </div>
    </div>
  );
  if (!state) return <div className={styles.toolPanel}>
    {importConfirmBox}
    <label className={styles.quiet + ' ' + live.outlineButton}>{copy.import}{importInput}</label>
    {importError}
  </div>;

  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' });
  const durationFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const selected = selectHistory(state.history, filters);

  const renderRecord = (record: HistoryRecord) => (
    <HistoryEntry key={record.recordId} record={record} locale={locale}
      dateFormat={dateFormat} durationFormat={durationFormat} />
  );

  return (
    <div className={styles.toolPanel}>
      {importConfirmBox}
      {confirmClear && (
        <div className={live.confirmBox} role="alertdialog" aria-label={copy.clear}>
          <h4>{copy.clear}</h4>
          <p>{t.clearConfirm}</p>
          <div className={live.confirmActions}>
            <button type="button" className={styles.quiet + ' ' + live.outlineButton} disabled={busy}
              onClick={() => setConfirmClear(false)}>{t.cancel}</button>
            <button type="button" className={live.dangerButton} disabled={busy}
              onClick={() => void clearHistory()}>{copy.clear}</button>
          </div>
        </div>
      )}
      <section className={live.historySummary}>
        <h3 className={live.sectionTitle}>{copy.journalStats}</h3>
        <p className={styles.muted}>{t.nativeHistory}</p>
        <dl className={styles.stats}>
          <div><dt>{t.reviews}</dt><dd>{totalReviewed ?? '–'}</dd></div>
          <div><dt>{copy.saved}</dt><dd>{state.history.length}</dd></div>
          <div><dt>{t.repeats}</dt><dd>{state.historyRepeats ?? state.history.filter(({ isRepeat }) => isRepeat).length}</dd></div>
        </dl>
      </section>
      <h3 className={live.sectionTitle + ' ' + live.sectionHeadingSpaced}>{copy.recent}</h3>
      <label className={styles.field}>{t.searchHistory}
        <input type="search" placeholder={copy.searchPlaceholder} value={filters.query ?? ''}
          onInput={(event) => setFilters({ ...filters, query: event.currentTarget.value })} />
      </label>
      <div className={styles.fieldGrid}>
        <label className={styles.field}>{t.outcome}
          <select value={filters.verdict ?? ''} onChange={(event) => setFilters({ ...filters, verdict: event.currentTarget.value || undefined })}>
            <option value="">{t.allOutcomes}</option>
            <option value="positive">{copy.positiveFilter}</option>
            <option value="negative">{copy.negativeFilter}</option>
            <option value="unclear">{copy.unclearFilter}</option>
            <option value="legacy">{t.legacy}</option>
            <option value="bad-clip">{copy.badClip}</option>
          </select>
        </label>
        <label className={styles.field}>{t.repeats}
          <select value={filters.repeats ?? ''} onChange={(event) => {
            const value = event.currentTarget.value;
            setFilters({ ...filters, repeats: value === 'only' || value === 'exclude' ? value : undefined });
          }}>
            <option value="">{t.includeRepeats}</option>
            <option value="only">{t.onlyRepeats}</option>
            <option value="exclude">{t.excludeRepeats}</option>
          </select>
        </label>
        <label className={styles.field}>{t.from}<input type="date" value={filters.from ?? ''}
          onInput={(event) => setFilters({ ...filters, from: event.currentTarget.value || undefined })} /></label>
        <label className={styles.field}>{t.to}<input type="date" value={filters.to ?? ''}
          onInput={(event) => setFilters({ ...filters, to: event.currentTarget.value || undefined })} /></label>
        <label className={styles.field}>{t.sort}
          <select value={filters.sort ?? 'newest'} onChange={(event) => {
            const value = event.currentTarget.value;
            setFilters({ ...filters, sort: value === 'oldest' ? 'oldest' : 'newest' });
          }}>
            <option value="newest">{t.newest}</option>
            <option value="oldest">{t.oldest}</option>
          </select>
        </label>
      </div>
      <div className={live.results}>
        <p className={styles.muted} role="status">{copy.results(selected.length, state.history.length)}</p>
        <button type="button" className={styles.quiet + ' ' + live.outlineButton} onClick={() => setFilters({})}>
          {copy.resetFilters}
        </button>
      </div>
      {selected.length === 0
        ? <p className={live.emptyCard}>{state.history.length === 0 ? copy.empty : t.noHistory}</p>
        : (
          <div className={styles.historyList + ' ' + live.fullHistory}>
            <ul>{selected.map(renderRecord)}</ul>
          </div>
        )}
      {importError}
      <button type="button" className={styles.quiet + ' ' + live.outlineButton} title={copy.exportHint}
        onClick={() => void exportBackup(true)}>{copy.export}</button>
      {exportError && <p className={styles.error} role="alert">{t.storageError}</p>}
      {header && createPortal(<>
        <label className={live.iconButton + ' ' + live.headerActionButton} title={copy.importHint}>
          <LiveIcon name="import" />
          {importInput}
        </label>
        <button type="button" className={live.iconButton + ' ' + live.headerActionButton}
          aria-label={copy.historyExport} title={copy.historyExport + ' (JSON v4)'} onClick={() => void exportBackup()}>
          <LiveIcon name="export" />
        </button>
        <button type="button" className={live.iconButton + ' ' + live.headerActionButton}
          aria-label={copy.clear} title={copy.clearHint}
          disabled={!state.history.length || busy} onClick={() => { setPendingImportText(undefined); setConfirmClear(true); }}>
          <LiveIcon name="delete" />
        </button>
      </>, header)}
    </div>
  );
}
