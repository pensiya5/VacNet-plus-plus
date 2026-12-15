import { useEffect, useState } from 'preact/hooks';
import type { Locale } from './messages';

export function resolveSystemLocale(languages: readonly string[]): Locale {
  for (const raw of languages) {
    const lower = raw.toLowerCase();
    const base = lower.split('-')[0];
    if (base === 'en' || base === 'ru' || base === 'es' || base === 'de') return base;
    if (base === 'pt') return 'pt-BR';
    if (base === 'zh') return 'zh-CN';
  }
  return 'en';
}

export function useSystemLocale(): Locale {
  const fromBrowser = () => resolveSystemLocale(navigator.languages.length ? navigator.languages : [navigator.language]);
  const [locale, setLocale] = useState(fromBrowser);

  useEffect(() => {
    const refresh = () => setLocale(fromBrowser());
    window.addEventListener('languagechange', refresh);
    return () => window.removeEventListener('languagechange', refresh);
  }, []);

  return locale;
}
