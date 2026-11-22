import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

async function assertLandingAccessibilityAndTouchTargets(page: Page) {
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(axe.violations).toEqual([]);

  const undersized = await page.evaluate(() => {
    const candidates = Array.from(
      document.querySelectorAll<HTMLElement>('a, button, summary, input[type="text"]')
    );
    const bad: string[] = [];
    for (const el of candidates) {
      if (el.dataset.inlineLink === 'true') continue;
      const style = window.getComputedStyle(el);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        el.classList.contains('sr-only') ||
        el.closest('[hidden]')
      ) {
        continue;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (rect.height < 43.5 || rect.width < 43.5) {
        bad.push(
          `${el.tagName}#${el.getAttribute('data-testid') ?? el.textContent?.trim().slice(0, 24)} (${Math.round(rect.width)}x${Math.round(rect.height)})`
        );
      }
    }
    return bad;
  });
  expect(undersized).toEqual([]);
}

test.describe('Ancora Landing Page — IT/EN, Mockup Interattivo e Conformità Garante Privacy', () => {
  test('landing_it_en_cookieConsentEqualProminence_interactiveWorkspaceAndLegalPages', async ({
    page,
  }) => {
    // 1. Home Italiana + Banner Cookie visibile con pari evidenza grafica tra Rifiuta e Accetta tutti
    await page.goto('/');
    const banner = page.getByTestId('cookie-banner');
    await expect(banner).toBeVisible();

    const rejectBtn = page.getByTestId('cookie-reject-btn');
    const acceptBtn = page.getByTestId('cookie-accept-btn');
    const rejectBox = await rejectBtn.boundingBox();
    const acceptBox = await acceptBtn.boundingBox();
    expect(rejectBox).not.toBeNull();
    expect(acceptBox).not.toBeNull();
    expect(Math.abs(rejectBox!.height - acceptBox!.height)).toBeLessThanOrEqual(1.5);

    await assertLandingAccessibilityAndTouchTargets(page);

    // 2. Rifiuto cookie opzionali: salva analytics=false e chiude il banner
    await rejectBtn.click();
    await expect(banner).toBeHidden();
    const storedAfterReject = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('ancora_cookie_consent_v1') ?? '{}')
    );
    expect(storedAfterReject.analytics).toBe(false);

    // 3. Riapertura da «Preferenze cookie» nel footer + consenso granulare
    await page.getByTestId('footer-cookie-preferences').click();
    await expect(banner).toBeVisible();
    await expect(page.getByTestId('cookie-customize-panel')).toBeVisible();
    await page.getByTestId('cookie-analytics-checkbox').check();
    await page.getByTestId('cookie-save-prefs-btn').click();
    await expect(banner).toBeHidden();
    const storedAfterCustom = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('ancora_cookie_consent_v1') ?? '{}')
    );
    expect(storedAfterCustom.analytics).toBe(true);

    // 4. Verifica CTA dev (:4174 -> :5173/register) e Mockup interattivo a 4 tab
    await expect(page.getByTestId('hero-register-cta')).toHaveAttribute(
      'href',
      'http://127.0.0.1:5173/register'
    );

    // Salto incrociato nel Tab 1
    await page.getByTestId('demo-cite-slides').click();
    await expect(page.locator('#demo-doc-slides')).toBeVisible();

    // Tab 2 (Ritaglio Formule ✂️)
    await page.getByTestId('demo-tab-snip').click();
    await expect(page.locator('#demo-panel-snip')).toBeVisible();

    // Tab 3 (Mappe & Quiz AI interattivo)
    await page.getByTestId('demo-tab-studio').click();
    await page.getByTestId('demo-quiz-correct').click();
    await expect(page.locator('#demo-quiz-feedback')).toContainText('Esatto!');

    // Tab 4 (Ripasso FSRS interattivo)
    await page.getByTestId('demo-tab-fsrs').click();
    await page.getByTestId('demo-fsrs-toggle').click();
    await expect(page.locator('#demo-fsrs-answer')).toBeVisible();

    // 5. Verifica WCAG 2.1 AA anche in Tema Scuro
    await page.getByTestId('theme-toggle').click();
    await assertLandingAccessibilityAndTouchTargets(page);

    // 6. Switch in Inglese (/en/) + verifica accessibilità
    await page.getByTestId('locale-switch').click();
    await expect(page).toHaveURL(/\/en\/$/);
    await expect(page.locator('h1')).toContainText('Your book stays at the center.');
    await assertLandingAccessibilityAndTouchTargets(page);

    // 7. Pagine legali: Privacy, Cookie Policy (con pulsante preferenze) e Termini
    await page.goto('/privacy');
    await expect(page.locator('h1')).toContainText('Informativa sulla Privacy');
    await assertLandingAccessibilityAndTouchTargets(page);

    await page.goto('/cookie-policy');
    await expect(page.locator('h1')).toContainText('Cookie Policy');
    await assertLandingAccessibilityAndTouchTargets(page);
    await page.getByTestId('cookie-page-open-prefs').click();
    await expect(page.getByTestId('cookie-banner')).toBeVisible();

    await page.goto('/terms');
    await expect(page.locator('h1')).toContainText('Termini');
    await assertLandingAccessibilityAndTouchTargets(page);
  });
});
