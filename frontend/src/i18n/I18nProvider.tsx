import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import it from './locales/it.json';

export type Locale = 'it' | 'en';

const STORAGE_KEY = 'ancora.locale';
let cachedEnDictionary: Record<string, unknown> | null = null;
let enLoadPromise: Promise<Record<string, unknown>> | null = null;

/**
 * Caricamento lazy del dizionario inglese (NF-20, ADR 0013):
 * mantiene il dizionario italiano nel bundle iniziale come fallback immediato
 * e carica en.json in un chunk dedicato (pre-riscaldato anche per l'offline in F-141).
 */
export function preloadEnglishDictionary(): Promise<Record<string, unknown>> {
  if (cachedEnDictionary) {
    return Promise.resolve(cachedEnDictionary);
  }
  if (!enLoadPromise) {
    enLoadPromise = import('./locales/en.json').then((mod) => {
      cachedEnDictionary = mod.default as Record<string, unknown>;
      return cachedEnDictionary;
    });
  }
  return enLoadPromise;
}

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
  const urlLang = new URLSearchParams(window.location.search).get('lang')?.trim().toLowerCase();
  if (urlLang === 'it' || urlLang === 'en') {
    try {
      window.localStorage.setItem(STORAGE_KEY, urlLang);
    } catch {
      // Ignora errori storage in modalità privata restrittiva
    }
    return urlLang;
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
  const [enDict, setEnDict] = useState<Record<string, unknown> | null>(() => cachedEnDictionary);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    if (locale !== 'en' || enDict) {
      return;
    }
    let active = true;
    void preloadEnglishDictionary()
      .then((loaded) => {
        if (active) {
          setEnDict(loaded);
        }
      })
      .catch(() => {
        // Offline senza chunk inglese in cache: resta leggibile il fallback italiano
      });
    return () => {
      active = false;
    };
  }, [locale, enDict]);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(STORAGE_KEY, next);
    }
  }, []);

  const t = useCallback(
    (key: string, params?: Record<string, string | number>) => {
      const activeDict = locale === 'en' ? enDict : (it as Record<string, unknown>);
      const template =
        (activeDict ? resolvePath(activeDict, key) : undefined) ??
        resolvePath(it as Record<string, unknown>, key) ??
        key;
      if (!params) {
        return template;
      }
      return Object.entries(params).reduce(
        (acc, [paramKey, value]) => acc.replaceAll(`{${paramKey}}`, String(value)),
        template
      );
    },
    [locale, enDict]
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
