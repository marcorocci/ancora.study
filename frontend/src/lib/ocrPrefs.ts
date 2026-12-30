import { OCR_LANGUAGE_CODES, type OcrLanguageCode } from './libraryApi';

export const OCR_LANGUAGE_STORAGE_KEY = 'ancora.ocrLanguage';

export const OCR_MAIN_LANGUAGE_CODES: readonly OcrLanguageCode[] = [
  'ita+eng',
  'ita',
  'eng',
  'fra+eng',
  'deu+eng',
  'spa+eng',
] as const;

export const OCR_OTHER_LANGUAGE_CODES: readonly OcrLanguageCode[] = [
  'hrv+srp_latn',
  'script-latn',
  'script-cyrl',
] as const;

export function isValidOcrLanguageCode(value: string | null | undefined): value is OcrLanguageCode {
  return Boolean(value && (OCR_LANGUAGE_CODES as readonly string[]).includes(value));
}

export function readLastOcrLanguage(locale: string): OcrLanguageCode {
  if (typeof window !== 'undefined') {
    try {
      const saved = window.localStorage.getItem(OCR_LANGUAGE_STORAGE_KEY);
      if (isValidOcrLanguageCode(saved)) {
        return saved;
      }
    } catch {
      // Storage non disponibile in modalità privata restrittiva
    }
  }
  return locale === 'en' ? 'eng' : 'ita+eng';
}

export function saveLastOcrLanguage(code: OcrLanguageCode): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(OCR_LANGUAGE_STORAGE_KEY, code);
  } catch {
    // Ignora quota o storage bloccato
  }
}

export function formatOcrEstimate(pages: number | null | undefined, lang: OcrLanguageCode): string {
  const count = Math.max(1, pages ?? 1);
  const isScriptModel = lang === 'script-latn' || lang === 'script-cyrl';
  const secLow = isScriptModel ? 3.5 : 1.8;
  const secHigh = isScriptModel ? 6.5 : 3.5;
  const minMins = Math.max(1, Math.floor((count * secLow) / 60));
  const maxMins = Math.max(minMins, Math.ceil((count * secHigh) / 60));
  return minMins === maxMins ? `~${minMins} min` : `~${minMins}–${maxMins} min`;
}
