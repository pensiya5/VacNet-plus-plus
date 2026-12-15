import { localDay, selectHistory, summarizeHistory, type HistoryRecord } from '../domain/history';
import { REVIEW_VERDICT_GROUPS } from '../domain/task';
import { VERDICT_IDS } from '../domain/verdict';
import { liveCopy } from '../i18n/liveCopy';
import { messages, verdictGroupLabel, verdictLabel, type Locale } from '../i18n/messages';
import styles from './portal.module.css';
import live from './live.module.css';

export function LiveStatistics({ locale, history, sessionTime }: {
  locale: Locale; history: HistoryRecord[]; sessionTime: number;
}) {
  const t = messages[locale];
  const copy = liveCopy[locale];
  const today = localDay(new Date());
  const records = selectHistory(history, { from: today, to: today });
  const reviewRecords = records.filter(({ verdict }) => verdict.id !== 'bad-clip');
  const modernCount = reviewRecords.filter(({ taskFormat }) => taskFormat === 'modern').length;
  const stats = summarizeHistory(reviewRecords);
  const values = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });

  return <div className={live.sections}>
    <section>
      <h3>{copy.session}</h3>
      <dl className={styles.stats}><div><dt>{t.sessionWatch}</dt><dd>{values.format(sessionTime)} {t.seconds}</dd></div></dl>
      <p className={styles.muted + ' ' + live.sectionHint}>{copy.sessionHint}</p>
    </section>
    <section>
      <h3>{copy.dailyHistory}</h3>
      <dl className={styles.stats}>
        <div><dt>{copy.savedToday}</dt><dd>{records.length}</dd></div>
        <div><dt>{copy.singleQuestion}</dt><dd>{modernCount}</dd></div>
        <div><dt>{copy.categoryReviews}</dt><dd>{reviewRecords.length - modernCount}</dd></div>
        <div><dt>{copy.badClips}</dt><dd>{records.length - reviewRecords.length}</dd></div>
        <div><dt>{copy.exactRepeats}</dt><dd>{records.filter(({ isRepeat }) => isRepeat).length}</dd></div>
        <div><dt>{t.averageTask}</dt><dd>{stats.averageTaskSeconds !== null ? `${values.format(stats.averageTaskSeconds)} ${t.seconds}` : '–'}</dd></div>
      </dl>
      <p className={styles.muted + ' ' + live.sectionHint}>{t.nativeHistory}</p>
    </section>
    <section>
      <h3>{copy.singleAnswers}</h3>
      <dl className={styles.stats}>{VERDICT_IDS.map((id) =>
        <div key={id}><dt>{verdictLabel(locale, 'modern', id)}</dt><dd>{stats.verdicts.find((verdict) => verdict.id === id)?.count ?? 0}</dd></div>)}</dl>
    </section>
    <section>
      <h3>{copy.categoryAnswers}</h3>
      <table className={live.table}>
        <thead><tr><th scope="col">{copy.categoryColumn}</th>{VERDICT_IDS.map((id) => <th scope="col" key={id}>{verdictLabel(locale, 'legacy', id)}</th>)}</tr></thead>
        <tbody>{REVIEW_VERDICT_GROUPS.legacy.map((group) => {
          const counts = stats.legacyOutcomes.find(({ groupId }) => groupId === group)?.counts;
          return <tr key={group}><th scope="row">{verdictGroupLabel(locale, group)}</th>
            {VERDICT_IDS.map((id) => <td key={id}>{counts?.[id] ?? 0}</td>)}</tr>;
        })}</tbody>
      </table>
      <p className={styles.muted + ' ' + live.sectionHint}>{copy.badClipsExcluded}</p>
    </section>
  </div>;
}
