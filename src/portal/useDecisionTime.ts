import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { liveCopy } from '../i18n/liveCopy';
import type { Locale } from '../i18n/messages';
import { formatDecisionTime, readNativeSubmissionTick, selectedNativeVerdict, type NativeReview } from './nativeReview';

export function useDecisionTime(review: NativeReview, locale: Locale) {
  const copy = liveCopy[locale];
  const [decisionSeconds, setDecisionSeconds] = useState<number>();
  const decisionSecondsRef = useRef<number | undefined>(undefined);
  decisionSecondsRef.current = decisionSeconds;

  useLayoutEffect(() => {
    const { form, verdictColumn } = review;
    if (review.viewOnly || !form) return;
    const indicator = verdictColumn.ownerDocument.createElement('output');
    indicator.className = 'vacnet-submission-tick';
    indicator.lang = locale;
    indicator.setAttribute('aria-live', 'off');
    const actions = verdictColumn.querySelector('.submitbuttons');
    if (actions) actions.after(indicator);
    else verdictColumn.append(indicator);

    let recordedDecision = decisionSecondsRef.current;

    function refreshTick() {
      const selection = selectedNativeVerdict(verdictColumn);
      const isModernPositive = selection?.format === 'modern' && selection.answers[0]?.verdictId === 'positive';
      if (!isModernPositive) {
        recordedDecision = undefined;
        decisionSecondsRef.current = undefined;
        setDecisionSeconds(undefined);
      } else if (recordedDecision === undefined) {
        recordedDecision = Number.isFinite(review.video.currentTime) ? review.video.currentTime : 0;
        decisionSecondsRef.current = recordedDecision;
        setDecisionSeconds(recordedDecision);
      }
      const value = readNativeSubmissionTick(review);
      indicator.hidden = recordedDecision === undefined && value === undefined;
      const parts: string[] = [];
      if (recordedDecision !== undefined) parts.push(copy.decisionTime + ' · ' + formatDecisionTime(recordedDecision));
      if (value !== undefined) parts.push(copy.submissionTick + ' · ' + value);
      const text = parts.join(' · ');
      if (indicator.textContent !== text) indicator.textContent = text;
    }

    const observer = new MutationObserver(refreshTick);
    observer.observe(form, { childList: true, subtree: true, attributes: true, attributeFilter: ['value', 'disabled'] });
    verdictColumn.addEventListener('change', refreshTick);
    refreshTick();
    return () => {
      observer.disconnect();
      verdictColumn.removeEventListener('change', refreshTick);
      indicator.remove();
    };
  }, [review, locale, copy.submissionTick, copy.decisionTime]);

  return decisionSeconds;
}
