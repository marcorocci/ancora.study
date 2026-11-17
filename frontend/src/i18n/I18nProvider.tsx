import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import en from './locales/en.json';
import it from './locales/it.json';

export type Locale = 'it' | 'en';

const STORAGE_KEY = 'ancora.locale';
const DICTIONARIES: Record<Locale, Record<string, unknown>> = { it, en };

function resolvePath(obj: Record<string, unknown>, path: string): string | undefined {
  let current: unknown = obj;
  for (const segment of path.split('.')) {
    if (current === null || typeof current !== 'object') {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return typeof current === 'string' ? current : undefined;
}

function detectInitialLocale(): Locale {
  if (typeof window === 'undefined') {
    return 'it';
  }
  const saved = window.localStorage.getItem(STORAGE_KEY);
  if (saved === 'it' || saved === 'en') {
    return saved;
  }
  const browserLang = window.navigator.language.toLowerCase();
  return browserLang.startsWith('en') ? 'en' : 'it';
}

interface I18nContextValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (key: string, params?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({
  children,
  initialLocale,
}: {
  children: ReactNode;
  initialLocale?: Locale;
}) {
  const [locale, setLocaleState] = useState<Locale>(() => initialLocale ?? detectInitialLocale());

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(STORAGE_KEY, next);
    }
  }, []);

  const t = useCallback(
    (key: string, params?: Record<string, string | number>) => {
      const template =
        resolvePath(DICTIONARIES[locale], key) ?? resolvePath(DICTIONARIES.it, key) ?? key;
      if (!params) {
        return template;
      }
      return Object.entries(params).reduce(
        (acc, [paramKey, value]) => acc.replaceAll(`{${paramKey}}`, String(value)),
        template
      );
    },
    [locale]
  );

  const value = useMemo(() => ({ locale, setLocale, t }), [locale, setLocale, t]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used inside I18nProvider');
  }
  return ctx;
}
