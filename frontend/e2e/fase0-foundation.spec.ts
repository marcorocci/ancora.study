import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test.describe('Fase 0 — Fondamenta E2E & Accessibilità', () => {
  test('NF_30_NF_31_NF_32_NF_33_navigationTouchTargetsThemesLocalesAndWcagAA', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      consoleErrors.push(err.message);
    });

    await page.goto('/library');
    await expect(page.getByRole('heading', { level: 1, name: 'Libreria' })).toBeVisible();

    // NF-30: tutte le aree interattive visibili devono misurare almeno 44x44 px
    const checkTouchTargets = async () => {
      const interactive = page.locator('a:visible, button:visible, input:visible');
      const count = await interactive.count();
      expect(count).toBeGreaterThan(0);

      for (let i = 0; i < count; i++) {
        const el = interactive.nth(i);
        const box = await el.boundingBox();
        expect(box).not.toBeNull();
        if (box) {
          expect(box.height, ` Altezza < 44px per elemento #${i}`).toBeGreaterThanOrEqual(43.5);
          expect(box.width, `Larghezza < 44px per elemento #${i}`).toBeGreaterThanOrEqual(43.5);
        }
      }
    };

    const checkAccessibility = async () => {
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    };

    // Libreria (tema chiaro)
    await checkTouchTargets();
    await checkAccessibility();

    // Studio
    await page.getByRole('link', { name: 'Studio' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Studio' })).toBeVisible();
    await checkTouchTargets();
    await checkAccessibility();

    // Cerca
    await page.getByRole('link', { name: 'Cerca' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Cerca' })).toBeVisible();
    await checkTouchTargets();
    await checkAccessibility();

    // Profilo — cambio tema scuro (NF-33) e lingua inglese (NF-32)
    await page.getByRole('link', { name: 'Profilo' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Il tuo studio' })).toBeVisible();
    await checkTouchTargets();
    await checkAccessibility();

    await page.getByRole('button', { name: 'Scuro' }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await checkAccessibility();

    await page.getByRole('button', { name: 'English' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Your study space' })).toBeVisible();
    await checkAccessibility();

    // Verifica tema scuro + inglese anche su Library
    await page.getByRole('link', { name: 'Library' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible();
    await checkAccessibility();

    expect(consoleErrors).toEqual([]);
  });
});
