import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { I18nProvider, useI18n } from './I18nProvider';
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
});
