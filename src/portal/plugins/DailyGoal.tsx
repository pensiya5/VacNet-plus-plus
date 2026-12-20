import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { dailyProgress, DEFAULT_GOAL, GOAL_PROGRESS_KEY, isGoal, type GoalStreak } from '../../domain/dailyGoal';
import { localDay } from '../../domain/history';
import { storeCopy } from '../../i18n/storeCopy';
import type { Locale } from '../../i18n/messages';
import type { StorageState } from '../../storage/schema';
import { listenStorageChanges } from '../browserReview';
import live from '../live.module.css';
import styles from '../portal.module.css';

interface GoalData { streak?: GoalStreak; prevStreak?: GoalStreak; day?: string; stage?: number; notifiedTarget?: number }

export function useGoal(state: StorageState | undefined, locale: Locale, push: (text: string) => void, target?: number) {
  const [day, setDay] = useState('');
  const [data, setData] = useState<GoalData>();
  const lastNotifiedRef = useRef('');
  const enabled = target !== undefined;
  useEffect(() => {
    if (!enabled) return;
    let pending = true;
    const stop = listenStorageChanges((changes, area) => {
      if (area !== 'local' || !changes[GOAL_PROGRESS_KEY]) return;
      pending = false;
      setData(changes[GOAL_PROGRESS_KEY].newValue ?? {});
    });
    void browser.storage.local.get(GOAL_PROGRESS_KEY).then(values => {
      if (pending) setData((values[GOAL_PROGRESS_KEY] as GoalData) ?? {});
    }).catch(() => {});
    setDay(localDay(new Date()));
    const timer = window.setInterval(() => setDay(localDay(new Date())), 30000);
    return () => {
      pending = false;
      window.clearInterval(timer);
      stop();
      setData(undefined);
    };
  }, [enabled]);

  const progress = useMemo(() => {
    if (!state || !data || target === undefined) return;
    const streak = state.history.length ? data.streak : undefined;
    const prevStreak = state.history.length ? data.prevStreak : undefined;
    return dailyProgress(state.history, target, streak, new Date(), prevStreak);
  }, [state, day, target, data]);

  useEffect(() => {
    if (!progress || !data) return;
    const { count, target, today, done, days } = progress;
    const stage = done ? 2 : count >= Math.ceil(target / 2) ? 1 : 0;
    if (data.day === today && stage < (data.stage ?? 0)) {
      const next: GoalData = {
        day: today,
        stage,
        notifiedTarget: target,
        streak: data.prevStreak,
        prevStreak: data.prevStreak,
      };
      setData(next);
      lastNotifiedRef.current = `${today}:${stage}:${target}`;
      void browser.storage.local.set({ [GOAL_PROGRESS_KEY]: next }).catch(() => {});
      return;
    }
    if (!stage || (data.day === today && (data.stage ?? 0) >= stage)) return;
    const notifyKey = `${today}:${stage}:${target}`;
    if (lastNotifiedRef.current === notifyKey) return;
    lastNotifiedRef.current = notifyKey;
    const prevStreak = data.streak?.day === today ? data.prevStreak : data.streak;
    const streak = done ? { day: today, days } : prevStreak;
    const next: GoalData = { day: today, stage, streak, prevStreak, notifiedTarget: target };
    setData(next);
    const t = storeCopy(locale);
    push(done ? '🔥 ' + t.done + ' · ' + t.streak + ' ' + days : t.half + ' · ' + count + '/' + target);
    void browser.storage.local.set({ [GOAL_PROGRESS_KEY]: next }).catch(() => {});
  }, [progress, data, locale, push]);
  return progress;
}

export function DailyGoal({ progress, locale, onSave }: {
  progress: ReturnType<typeof dailyProgress>; locale: Locale; onSave: (value: number) => void;
}) {
  const { done, days, count, target } = progress;
  const [value, setValue] = useState(String(target));
  useEffect(() => setValue(String(target)), [target]);
  const t = storeCopy(locale);
  const number = Number(value);
  return <section className={live.goal} data-done={done}>
    <div className={live.goalLine}>
      <span className={live.goalFire} aria-hidden="true">🔥</span>
      <div><h3>{done ? t.done : t.goal}</h3><span>{t.streak} · {days}</span></div>
      <strong>{count} / {target}</strong>
    </div>
    <progress aria-label={t.goal} max={target} value={Math.min(count, target)} />
    <form onSubmit={event => { event.preventDefault(); if (isGoal(number)) onSave(number); }}>
      <label>{t.clips}<input type="number" min="1" max="500" step="1" required placeholder={String(DEFAULT_GOAL)}
        value={value} onInput={event => setValue(event.currentTarget.value)} /></label>
      <button className={styles.primary} disabled={!isGoal(number) || number === target}>{t.apply}</button>
    </form>
    <p className={styles.muted + ' ' + live.sectionHint}>{t.dailyInfo}</p>
  </section>;
}
