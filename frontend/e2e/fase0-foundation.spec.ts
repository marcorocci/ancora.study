import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const AUTH_USER = {
  id: '00000000-0000-0000-0000-000000000001',
  email: 'marco@esempio.it',
  displayName: 'Marco',
  emailVerified: true,
  locale: 'it',
  role: 'user',
  plan: 'free',
  storageUsedBytes: 0,
  storageQuotaBytes: 2 * 1024 * 1024 * 1024,
  videoUsedBytes: 0,
  videoQuotaBytes: 5 * 1024 * 1024 * 1024,
  onboardingCompleted: false,
  googleLinked: false,
  createdAt: '2026-11-18T00:00:00Z',
};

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

    await page.route('**/api/v1/auth/csrf', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ headerName: 'X-XSRF-TOKEN' }),
      });
    });

    await page.route('**/api/v1/me', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(AUTH_USER),
      });
    });

    await page.route('**/api/v1/settings', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ reminderPush: false, reminderEmail: false }),
      });
    });

    await page.route('**/api/v1/tags', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([]),
      });
    });

    await page.route('**/api/v1/projects**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([]),
      });
    });

    await page.route('**/api/v1/documents**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], nextCursor: null, totalCount: 0 }),
      });
    });

    await page.route('**/api/v1/sync**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          serverTime: '2026-11-18T10:00:00Z',
          hasMore: false,
          highlights: [],
          notes: [],
          positions: [],
        }),
      });
    });

    await page.route('**/api/v1/ai/keys**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ keys: [], defaultProvider: null, defaultModel: null }),
      });
    });

    await page.route('**/api/v1/ai/usage**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          totalRequests: 0,
          totalInputTokens: 0,
          totalOutputTokens: 0,
          byModel: [],
          recent: [],
        }),
      });
    });

    // Fase 15: sezione «Piano e abbonamento» del Profilo
    await page.route('**/api/v1/billing/status', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          effectivePro: false,
          plan: 'free',
          planTier: 'free',
          planExpiresAt: null,
          subscriptionStatus: null,
          cancelAtPeriodEnd: false,
          currentPeriodStart: null,
          currentPeriodEnd: null,
          renewsAutomatically: false,
          billingProvider: 'disabled',
          checkoutEnabled: false,
          paddleEnvironment: null,
          paddleClientToken: null,
          canOpenPortal: false,
          plans: [],
          aiBudget: { active: false, textCreditsConfigured: false, transcriptionCreditsConfigured: false },
          storageDocsQuotaBytes: 2 * 1024 * 1024 * 1024,
          storageVideoQuotaBytes: 5 * 1024 * 1024 * 1024,
        }),
      });
    });

    await page.route('**/api/v1/review/stats**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          dueTodayCount: 0,
          totalCardsCount: 0,
          estimatedMinutes: 0,
          dueDocumentCount: 0,
          reviewedLast30Days: 0,
          byDocument: [],
          last30Days: [],
        }),
      });
    });

    await page.goto('/library');
    await expect(page.getByRole('heading', { level: 1, name: 'Libreria' })).toBeVisible();

    const checkTouchTargets = async () => {
      const interactive = page.locator('a:visible, button:visible, input:visible');
      const count = await interactive.count();
      expect(count).toBeGreaterThan(0);

      for (let i = 0; i < count; i++) {
        const el = interactive.nth(i);
        const box = await el.boundingBox();
        expect(box).not.toBeNull();
        if (box) {
          expect(box.height, `Altezza < 44px per elemento #${i}`).toBeGreaterThanOrEqual(43.5);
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

    await checkTouchTargets();
    await checkAccessibility();

    await page.getByRole('link', { name: 'Studio' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Studio' })).toBeVisible();
    await checkTouchTargets();
    await checkAccessibility();

    await page.getByRole('link', { name: 'Cerca' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Cerca' })).toBeVisible();
    await checkTouchTargets();
    await checkAccessibility();

    await page.getByRole('link', { name: 'Profilo' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Marco' })).toBeVisible();
    await checkTouchTargets();
    await checkAccessibility();

    await page.getByRole('button', { name: 'Scuro' }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await checkAccessibility();

    await page.getByRole('button', { name: 'English' }).click();
    await expect(page.getByText('Free Plan')).toBeVisible();
    await checkAccessibility();

    await page.getByRole('link', { name: 'Library' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible();
    await checkAccessibility();

    expect(consoleErrors).toEqual([]);
  });
});
