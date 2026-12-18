import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider, resolveBrowserLocale, useI18n } from './I18nProvider';
import en from './locales/en.json';
import itDict from './locales/it.json';

function flattenKeys(obj: Record<string, unknown>, prefix = ''): Map<string, string> {
  const result = new Map<string, string>();
  for (const [key, value] of Object.entries(obj)) {
    const nextPath = prefix ? `${prefix}.${key}` : key;
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      for (const [nestedKey, nestedVal] of flattenKeys(value as Record<string, unknown>, nextPath)) {
        result.set(nestedKey, nestedVal);
      }
    } else if (typeof value === 'string') {
      result.set(nextPath, value);
    }
  }
  return result;
}

function Probe() {
  const { locale, setLocale, t } = useI18n();
  return (
    <div>
      <span data-testid="current-locale">{locale}</span>
      <span data-testid="tagline">{t('app.tagline')}</span>
      <span data-testid="interpolated">{t('search.noResultsDescription', { query: 'test' })}</span>
      <button type="button" onClick={() => setLocale('en')}>
        EN
      </button>
    </div>
  );
}

describe('NF-32 Internazionalizzazione IT/EN', () => {
  it('NF_32_everyKeyExistsInBothItalianAndEnglishWithNonEmptyValue', () => {
    const itMap = flattenKeys(itDict);
    const enMap = flattenKeys(en);

    expect([...itMap.keys()].sort()).toEqual([...enMap.keys()].sort());

    for (const [key, value] of itMap) {
      expect(value.trim().length, `Chiave IT vuota: ${key}`).toBeGreaterThan(0);
    }
    for (const [key, value] of enMap) {
      expect(value.trim().length, `Chiave EN vuota: ${key}`).toBeGreaterThan(0);
    }
  });

  it('NF_32_switchesLocaleUpdatesHtmlLangAndInterpolatesParameters', async () => {
    const user = userEvent.setup();
    render(
      <I18nProvider initialLocale="it">
        <Probe />
      </I18nProvider>
    );

    expect(document.documentElement.lang).toBe('it');
    expect(screen.getByTestId('tagline')).toHaveTextContent('Leggi, sottolinea, ricorda.');
    expect(screen.getByTestId('interpolated')).toHaveTextContent('«test»');

    await user.click(screen.getByRole('button', { name: 'EN' }));

    expect(document.documentElement.lang).toBe('en');
    await waitFor(() => {
      expect(screen.getByTestId('tagline')).toHaveTextContent('Read, highlight, remember.');
    });
    expect(window.localStorage.getItem('ancora.locale')).toBe('en');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('NF_32_resolvesBrowserLocaleWithItalianMatchAndEnglishInternationalFallback', async () => {
    expect(resolveBrowserLocale('it-IT', ['it-IT', 'en-US'])).toBe('it');
    expect(resolveBrowserLocale('it-CH', ['it-CH', 'de-CH'])).toBe('it');
    expect(resolveBrowserLocale('en-US', ['en-US', 'it-IT'])).toBe('en');
    expect(resolveBrowserLocale('de-DE', ['de-DE'])).toBe('en');
    expect(resolveBrowserLocale('fr-FR', ['fr-FR', 'es-ES'])).toBe('en');
    expect(resolveBrowserLocale('fr-FR', ['fr-FR', 'it-IT'])).toBe('it');
    expect(resolveBrowserLocale(undefined, [])).toBe('it');

    vi.spyOn(window.navigator, 'language', 'get').mockReturnValue('de-DE');
    vi.spyOn(window.navigator, 'languages', 'get').mockReturnValue(['de-DE']);
    window.localStorage.removeItem('ancora.locale');

    const { unmount } = render(
      <I18nProvider>
        <Probe />
      </I18nProvider>
    );
    expect(screen.getByTestId('current-locale')).toHaveTextContent('en');
    await waitFor(() => {
      expect(screen.getByTestId('tagline')).toHaveTextContent('Read, highlight, remember.');
    });
    unmount();

    // Una preferenza manuale salvata in localStorage prevale sempre sulla lingua del browser
    window.localStorage.setItem('ancora.locale', 'it');
    render(
      <I18nProvider>
        <Probe />
      </I18nProvider>
    );
    expect(screen.getByTestId('current-locale')).toHaveTextContent('it');
    expect(screen.getByTestId('tagline')).toHaveTextContent('Leggi, sottolinea, ricorda.');
  });
});
