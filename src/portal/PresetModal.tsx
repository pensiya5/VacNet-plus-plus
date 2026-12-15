import { useRef, useState } from 'preact/hooks';
import { REVIEW_VERDICT_GROUPS, type TaskFormat } from '../domain/task';
import {
  PRESET_COLORS, matchesVerdictGroups, sameVerdictPreset, type PresetColor, type VerdictAnswer, type VerdictPreset,
} from '../domain/verdict';
import { liveCopy } from '../i18n/liveCopy';
import { messages, type Locale } from '../i18n/messages';
import { LiveIcon } from './LiveIcon';
import { chooseAnswer, VerdictFields } from './VerdictFields';
import { useModalFocus } from './useModalFocus';
import styles from './portal.module.css';
import live from './live.module.css';

const SLOT_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

export function PresetModal({
  locale,
  taskFormat,
  presets,
  editing,
  onSave,
  onDelete,
  onClose,
}: {
  locale: Locale;
  taskFormat?: TaskFormat;
  presets: VerdictPreset[];
  editing?: VerdictPreset;
  onSave(preset: VerdictPreset, expected?: VerdictPreset): Promise<boolean>;
  onDelete(expected: VerdictPreset): Promise<boolean>;
  onClose(): void;
}) {
  const t = messages[locale];
  const copy = liveCopy[locale];
  const firstFreeSlot = SLOT_NUMBERS.find((slot) => !presets.some((item) => item.slot === slot)) ?? 1;
  const [slot, setSlot] = useState(editing?.slot ?? firstFreeSlot);
  const [name, setName] = useState(editing?.name ?? '');
  const [format, setFormat] = useState<TaskFormat>(editing?.format ?? taskFormat ?? 'modern');
  const [color, setColor] = useState<PresetColor>(editing?.color ?? 'blue');
  const [instantSubmit, setInstantSubmit] = useState(editing?.instantSubmit ?? false);
  const [answers, setAnswers] = useState<VerdictAnswer[]>(
    editing?.answers ?? [{ groupId: (editing?.format ?? taskFormat ?? 'modern') === 'modern' ? 'verdict' : 'aim', verdictId: 'unclear' }],
  );
  const [busy, setBusy] = useState(false);
  const [writeFailed, setWriteFailed] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  const modalRef = useModalFocus(nameRef);

  const slotAvailable = !presets.some((item) => item.slot === slot && item.slot !== editing?.slot);
  const stale = editing !== undefined && !sameVerdictPreset(editing, presets.find((item) => item.slot === editing.slot));
  const canSave = !busy && !stale && slotAvailable && name.trim().length > 0 && matchesVerdictGroups(answers, REVIEW_VERDICT_GROUPS[format]);
  const error = stale ? copy.presetChanged : !slotAvailable ? copy.presetSlotOccupied : writeFailed ? t.storageError : undefined;

  async function submit() {
    if (!canSave) return;
    setBusy(true);
    setWriteFailed(false);
    const ok = await onSave({
      slot,
      name: name.trim(),
      format,
      answers,
      instantSubmit,
      color,
    }, editing);
    setBusy(false);
    if (ok) onClose();
    else setWriteFailed(true);
  }

  async function remove() {
    if (!editing || busy || stale) return;
    setBusy(true);
    setWriteFailed(false);
    const ok = await onDelete(editing);
    setBusy(false);
    if (ok) onClose();
    else setWriteFailed(true);
  }

  return (
    <div className={live.modalBackdrop} onClick={(event) => {
      if (event.target === event.currentTarget && !busy) onClose();
    }}>
      <section ref={modalRef} className={styles.portal + ' ' + live.presetModal} role="dialog" aria-modal="true" tabIndex={-1}
        aria-label={editing ? copy.editPreset : copy.createPreset}>
        <header className={live.modalHeader}>
          <h2>{editing ? copy.editPreset : copy.createPreset}</h2>
          <button type="button" className={live.iconButton + ' ' + live.headerActionButton}
            aria-label={copy.close} title={copy.close} disabled={busy} onClick={onClose}>
            <LiveIcon name="close" />
          </button>
        </header>
        <form className={live.modalBody} onSubmit={(event) => { event.preventDefault(); void submit(); }}>
          <label className={styles.field}>
            {t.presetName}
            <input ref={nameRef} value={name} maxLength={60} disabled={busy}
              onInput={(event) => setName(event.currentTarget.value)} />
          </label>
          <div className={styles.fieldGrid}>
            <label className={styles.field}>
              {t.slot}
              <select value={slot} disabled={busy} onChange={(event) => {
                setSlot(Number(event.currentTarget.value));
                setWriteFailed(false);
              }}>
                {SLOT_NUMBERS.map((num) => {
                  const used = presets.find((item) => item.slot === num);
                  const disabled = used !== undefined && num !== editing?.slot;
                  return <option key={num} value={num} disabled={disabled}>
                    {num}{used ? ` · ${used.name}` : ''}
                  </option>;
                })}
              </select>
            </label>
            <label className={styles.field}>
              {t.format}
              <select value={format} disabled={busy} onChange={(event) => {
                const nextFormat = event.currentTarget.value === 'legacy' ? 'legacy' : 'modern';
                setFormat(nextFormat);
                setAnswers(nextFormat === 'modern' ? [{ groupId: 'verdict', verdictId: 'unclear' }] : []);
              }}>
                <option value="modern">{t.modern}</option>
                <option value="legacy">{t.legacy}</option>
              </select>
            </label>
          </div>
          <div className={styles.field}>
            <span>{copy.accentColor}</span>
            <div className={live.colorSwatches} role="group" aria-label={copy.accentColor}>
              {PRESET_COLORS.map((swatch) => (
                <button key={swatch} type="button" className={live.colorSwatch} data-color={swatch}
                  aria-label={copy.presetColors[swatch]} title={copy.presetColors[swatch]}
                  aria-pressed={color === swatch} disabled={busy}
                  onClick={() => setColor(swatch)} />
              ))}
            </div>
          </div>
          <div className={live.modalVerdict}>
            <VerdictFields locale={locale} format={format} groups={REVIEW_VERDICT_GROUPS[format]}
              disabled={busy} answers={answers}
              onChange={(group, id) => setAnswers((previous) => chooseAnswer(previous, group, id))} />
          </div>
          <label className={styles.checkbox + ' ' + live.instantToggle}>
            <input type="checkbox" checked={instantSubmit} disabled={busy}
              onChange={(event) => setInstantSubmit(event.currentTarget.checked)} />
            <span className={live.instantCopy}>
              <strong>{t.instantSubmit}</strong>
              <small className={styles.muted}>{t.instantHint}</small>
            </span>
          </label>
          {error && <p className={styles.error} role="alert">{error}</p>}
          <footer className={live.modalFooter}>
            {editing && <button type="button" className={live.dangerButton} disabled={busy || stale} onClick={() => void remove()}>
              {copy.deletePreset}
            </button>}
            <div className={live.modalFooterEnd}>
              <button type="button" className={styles.quiet + ' ' + live.outlineButton} disabled={busy} onClick={onClose}>
                {t.cancel}
              </button>
              <button type="submit" className={styles.primary + ' ' + live.saveButton} disabled={!canSave}>
                {t.savePreset}
              </button>
            </div>
          </footer>
        </form>
      </section>
    </div>
  );
}
