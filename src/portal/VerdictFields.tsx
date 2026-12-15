import type { TaskFormat } from '../domain/task';
import { VERDICT_IDS, type VerdictAnswer, type VerdictId } from '../domain/verdict';
import { verdictGroupLabel, verdictLabel, type Locale } from '../i18n/messages';
import styles from './portal.module.css';

interface VerdictFieldsProps {
  locale: Locale;
  format: TaskFormat;
  groups: readonly string[];
  answers: readonly VerdictAnswer[];
  onChange(groupId: string, verdictId: VerdictId): void;
  disabled?: boolean;
}

export function VerdictFields({ locale, format, groups, answers, onChange, disabled }: VerdictFieldsProps) {
  return groups.map((groupId) => (
    <fieldset key={groupId} className={styles.fieldset} disabled={disabled}>
      <legend className={format === 'modern' ? styles.srOnly : undefined}>{verdictGroupLabel(locale, groupId)}</legend>
      <div className={format === 'legacy' ? styles.legacyChoices : styles.choices}>
        {VERDICT_IDS.map((id) => (
          <label className={styles.choice} key={id}>
            <input type="radio" name={`verdict-${groupId}`} value={id}
              checked={answers.some((answer) => answer.groupId === groupId && answer.verdictId === id)}
              onChange={() => onChange(groupId, id)} />
            <span>{verdictLabel(locale, format, id)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  ));
}

export function chooseAnswer(answers: readonly VerdictAnswer[], groupId: string, verdictId: VerdictId): VerdictAnswer[] {
  return [...answers.filter((answer) => answer.groupId !== groupId), { groupId, verdictId }];
}
