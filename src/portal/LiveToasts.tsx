import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { Locale } from '../i18n/messages';
import { LiveIcon } from './LiveIcon';
import type { resolveTheme } from './themes';
import live from './live.module.css';
import styles from './portal.module.css';

export interface ToastItem {
  id: number;
  message: string;
}

const MAX_TOASTS = 3;
const TOAST_DURATION_MS = 3500;

export function useToasts(enabled: boolean) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, number>());

  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timers.current.delete(id);
    }
    setToasts((current) => current.filter((item) => item.id !== id));
  }, []);

  const clear = useCallback(() => {
    for (const timer of timers.current.values()) {
      window.clearTimeout(timer);
    }
    timers.current.clear();
    setToasts([]);
  }, []);

  const push = useCallback((message: string, bypassEnabled = false) => {
    if (!enabled && !bypassEnabled) return;
    const id = nextId.current++;
    setToasts((current) => {
      const next = [...current, { id, message }];
      if (next.length > MAX_TOASTS) {
        const overflow = next.slice(0, next.length - MAX_TOASTS);
        for (const item of overflow) {
          const timer = timers.current.get(item.id);
          if (timer !== undefined) {
            window.clearTimeout(timer);
            timers.current.delete(item.id);
          }
        }
        return next.slice(-MAX_TOASTS);
      }
      return next;
    });
    const timer = window.setTimeout(() => {
      timers.current.delete(id);
      setToasts((current) => current.filter((item) => item.id !== id));
    }, TOAST_DURATION_MS);
    timers.current.set(id, timer);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) clear();
  }, [enabled, clear]);

  useEffect(() => () => {
    for (const timer of timers.current.values()) {
      window.clearTimeout(timer);
    }
    timers.current.clear();
  }, []);

  return { toasts, push, dismiss };
}

export function LiveToasts({
  toasts,
  locale,
  theme,
  dismissLabel,
  onDismiss,
}: {
  toasts: readonly ToastItem[];
  locale: Locale;
  theme: ReturnType<typeof resolveTheme>;
  dismissLabel: string;
  onDismiss: (id: number) => void;
}) {
  if (toasts.length === 0) return null;

  return (
    <div
      className={styles.portal + ' ' + live.toastRegion}
      lang={locale}
      {...theme.attributes}
      aria-live="polite"
    >
      {toasts.map((toast) => (
        <div key={toast.id} className={live.toastCard} role="status">
          <span>{toast.message}</span>
          <button
            type="button"
            className={live.iconButton + ' ' + live.toastClose}
            aria-label={dismissLabel}
            title={dismissLabel}
            onClick={() => onDismiss(toast.id)}
          >
            <LiveIcon name="close" />
          </button>
        </div>
      ))}
    </div>
  );
}
