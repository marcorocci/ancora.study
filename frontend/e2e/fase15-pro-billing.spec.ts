import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

const GIB = 1024 * 1024 * 1024;

const BASE_USER = {
  id: '00000000-0000-0000-0000-000000001515',
  email: 'pro-e2e@ancora.study',
  displayName: 'Studente Pro',
  emailVerified: true,
  locale: 'it',
  role: 'user',
  videoUsedBytes: 0,
  storageUsedBytes: 512 * 1024 * 1024,
  onboardingCompleted: true,
  googleLinked: false,
  createdAt: '2026-11-20T08:00:00Z',
};

const PLANS = [
  { planTier: 'pro_monthly', displayPriceEur: 7.9, billingInterval: 'month', renewsAutomatically: true, durationDays: 0, available: true },
  { planTier: 'pro_annual', displayPriceEur: 59, billingInterval: 'year', renewsAutomatically: true, durationDays: 0, available: true },
  { planTier: 'session_pass_90d', displayPriceEur: 19, billingInterval: 'once', renewsAutomatically: false, durationDays: 90, available: true },
];

const ACTIVE_BUDGET = {
  active: true,
  textCreditsConfigured: true,
  transcriptionCreditsConfigured: true,
  budgetMicros: 2_500_000,
  spentMicros: 0,
  reservedMicros: 0,
  remainingMicros: 2_500_000,
  usedPercent: 0,
  transcribeMinutesLimit: 180,
  transcribeMinutesUsed: 0,
  transcribeMinutesRemaining: 180,
  periodStart: '2026-11-26T10:00:00Z',
  periodEnd: '2026-12-26T10:00:00Z',
  exhausted: false,
};

/** Verifica target touch >= 44 px (NF-30) e 0 violazioni axe WCAG 2.1 AA (NF-31) limitate all'area indicata. */
async function assertAccessible(page: Page, scopeSelector: string): Promise<void> {
  const boxes = await page.evaluate((selector) => {
    const scope = document.querySelector(selector);
    if (!scope) {
      return [];
    }
    return Array.from(scope.querySelectorAll('a, button, select, input'))
      .filter((el) => {
        const style = window.getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
      })
      .map((el) => {
        const r = el.getBoundingClientRect();
        return {
          tag: el.tagName.toLowerCase(),
          label: (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 32),
          width: r.width,
          height: r.height,
        };
      });
  }, scopeSelector);

  expect(boxes.length).toBeGreaterThan(0);
  for (const b of boxes) {
    expect(b.height, `Altezza < 44px per <${b.tag}> "${b.label}"`).toBeGreaterThanOrEqual(43.5);
    expect(b.width, `Larghezza < 44px per <${b.tag}> "${b.label}"`).toBeGreaterThanOrEqual(43.5);
  }

  const axe = await new AxeBuilder({ page })
    .include(scopeSelector)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(axe.violations).toEqual([]);
}

test.describe('Fase 15 — Piano Pro: checkout simulato, crediti AI inclusi e modalità AI', () => {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`F15_NF20_NF30_NF31_NF33_freeToProMockCheckoutActivatesQuotasAndAiWallet_${colorScheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await page.context().addCookies([
        { name: 'XSRF-TOKEN', value: 'e2e-csrf-f15', domain: '127.0.0.1', path: '/' },
      ]);

      let pro = false;
      let aiMode: 'auto' | 'pro_included' | 'byok' = 'auto';
      const paddleRequests: string[] = [];
      page.on('request', (req) => {
        if (req.url().includes('paddle.com')) {
          paddleRequests.push(req.url());
        }
      });

      await page.route('**/api/v1/**', async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        const method = req.method();
        const json = (body: unknown, status = 200) =>
          route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

        if (url.pathname === '/api/v1/me' && method === 'GET') {
          return json({
            ...BASE_USER,
            plan: pro ? 'pro' : 'free',
            planTier: pro ? 'pro_annual' : 'free',
            planExpiresAt: null,
            proAiAvailable: pro,
            storageQuotaBytes: (pro ? 30 : 2) * GIB,
            videoQuotaBytes: (pro ? 50 : 5) * GIB,
          });
        }
        if (url.pathname === '/api/v1/billing/status') {
          return json({
            effectivePro: pro,
            plan: pro ? 'pro' : 'free',
            planTier: pro ? 'pro_annual' : 'free',
            planExpiresAt: null,
            subscriptionStatus: pro ? 'active' : null,
            cancelAtPeriodEnd: false,
            currentPeriodStart: pro ? '2026-11-26T10:00:00Z' : null,
            currentPeriodEnd: pro ? '2027-11-26T10:00:00Z' : null,
            renewsAutomatically: pro,
            billingProvider: 'mock',
            checkoutEnabled: true,
            paddleEnvironment: null,
            paddleClientToken: null,
            canOpenPortal: pro,
            plans: PLANS,
            aiBudget: pro ? ACTIVE_BUDGET : { ...ACTIVE_BUDGET, active: false, remainingMicros: 0 },
            storageDocsQuotaBytes: (pro ? 30 : 2) * GIB,
            storageVideoQuotaBytes: (pro ? 50 : 5) * GIB,
          });
        }
        if (url.pathname === '/api/v1/billing/checkout' && method === 'POST') {
          return json({
            provider: 'mock',
            mode: 'mock',
            transactionId: 'txn_mock_e2e15',
            checkoutUrl: 'http://127.0.0.1:4173/billing/checkout?mockTxn=txn_mock_e2e15&plan=pro_annual',
            paddleEnvironment: null,
            paddleClientToken: null,
            planTier: 'pro_annual',
          });
        }
        if (url.pathname === '/api/v1/billing/mock/complete' && method === 'POST') {
          const body = req.postDataJSON() as { outcome: string };
          if (body.outcome === 'paid') {
            pro = true;
          }
          return json({ effectivePro: pro, plans: PLANS, aiBudget: ACTIVE_BUDGET });
        }
        if (url.pathname === '/api/v1/settings') {
          if (method === 'PUT') {
            const body = req.postDataJSON() as { aiBillingMode?: typeof aiMode };
            if (body.aiBillingMode) {
              aiMode = body.aiBillingMode;
            }
            return json({});
          }
          return json({
            locale: 'it',
            readerPrefs: {},
            defaultProvider: null,
            defaultModel: null,
            desiredRetention: 0.9,
            aiResponseLanguage: 'ui',
            translateTo: 'it',
            timezone: 'Europe/Rome',
            reminderTime: '20:30:00',
            reminderPush: false,
            reminderEmail: false,
            aiBillingMode: aiMode,
            proDefaultModel: null,
          });
        }
        if (url.pathname === '/api/v1/ai/keys') {
          return json({
            keys: [],
            defaultProvider: null,
            defaultModel: null,
            proIncludedAvailable: pro,
            proTranscriptionAvailable: pro,
            aiBillingMode: aiMode,
            proDefaultModel: 'openai/gpt-4o-mini',
            proModels: pro
              ? [
                  { id: 'openai/gpt-4o-mini', name: 'GPT-4o mini', provider: 'pro', inputCostPerMillionUsd: 0.15, outputCostPerMillionUsd: 0.6 },
                  { id: 'google/gemini-2.5-flash-lite', name: 'Gemini 2.5 Flash Lite', provider: 'pro', inputCostPerMillionUsd: 0.1, outputCostPerMillionUsd: 0.4, vision: true },
                ]
              : [],
            proBudget: pro ? ACTIVE_BUDGET : null,
          });
        }
        if (url.pathname === '/api/v1/ai/usage') {
          return json({ totalRequests: 0, totalInputTokens: 0, totalOutputTokens: 0, byModel: [], recent: [] });
        }
        if (url.pathname === '/api/v1/review/stats') {
          return json({ dueTodayCount: 0 });
        }
        return json({});
      });

      // 1. Profilo Free: quote 2/5 GB e invito al Pro
      await page.goto('/profile');
      const section = page.getByTestId('profile-plan-section');
      await expect(page.locator('header').getByText('Piano Free')).toBeVisible();
      await expect(section).toBeVisible();
      await expect(section.getByTestId('profile-upgrade-cta')).toBeVisible();
      await expect(section.getByTestId('profile-plan-badge')).toHaveCount(0);
      await expect(page.getByText('2 GB', { exact: false }).first()).toBeVisible();
      await assertAccessible(page, '[data-testid="profile-plan-section"]');

      // 2. Scelta del piano su /billing (rotta lazy, nessun Paddle.js)
      await section.getByTestId('profile-upgrade-cta').click();
      await expect(page).toHaveURL(/\/billing$/);
      await expect(page.getByTestId('billing-plan-session_pass_90d')).toContainText(/nessun rinnovo/i);
      await assertAccessible(page, 'main');

      // 3. Checkout simulato, schermata di ringraziamento e passaggio al Profilo
      await page.getByTestId('billing-choose-pro_annual').click();
      await expect(page.getByTestId('billing-mock-checkout')).toContainText('Pro Annuale');
      await page.getByTestId('billing-mock-pay').click();

      const thankYou = page.getByTestId('billing-thank-you');
      await expect(thankYou).toBeVisible();
      await expect(thankYou).toContainText('Benvenuto in Ancora Pro');
      await assertAccessible(page, 'main');

      await thankYou.getByTestId('billing-thank-you-profile').click();
      await expect(page).toHaveURL(/\/profile\?billing=activated/);
      await expect(page.getByTestId('billing-activated-banner')).toBeVisible();
      await expect(page.getByTestId('profile-plan-badge')).toHaveText('Pro Annuale');
      await expect(page.getByTestId('profile-ai-credits')).toContainText('$2.50');
      await expect(page.getByTestId('profile-transcribe-minutes')).toContainText('0 / 180 min');
      await expect(page.getByTestId('profile-byok-optional-note')).toBeVisible();

      // 4. Cambio modalità AI (Auto → Solo chiave personale)
      await page.getByTestId('profile-ai-mode-select').selectOption('byok');
      await expect.poll(() => aiMode).toBe('byok');
      await assertAccessible(page, '[data-testid="profile-plan-section"]');

      // NF-20: nel flusso simulato Paddle.js non viene mai scaricato
      expect(paddleRequests).toEqual([]);
    });

    test(`F15_NF30_NF31_publicBillingCheckoutOverviewWithoutTxnIsAccessible_${colorScheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      const paddleRequests: string[] = [];
      page.on('request', (req) => {
        if (req.url().includes('paddle.com')) {
          paddleRequests.push(req.url());
        }
      });

      await page.route('**/api/v1/me', (route) => route.fulfill({ status: 401, body: '' }));

      await page.goto('/billing/checkout');
      const overview = page.getByTestId('billing-public-overview');
      await expect(overview).toBeVisible();
      await expect(overview.getByTestId('billing-public-plan-pro_monthly')).toBeVisible();
      await expect(overview.getByTestId('billing-public-plan-pro_annual')).toBeVisible();
      await expect(overview.getByTestId('billing-public-plan-session_pass_90d')).toBeVisible();
      await expect(overview.getByTestId('billing-public-signin-cta')).toBeVisible();
      await assertAccessible(page, 'main');
      expect(paddleRequests).toEqual([]);
    });

    test(`F15_NF30_NF31_publicRootHomeWithoutLoginWallIsAccessible_${colorScheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      const paddleRequests: string[] = [];
      page.on('request', (req) => {
        if (req.url().includes('paddle.com')) {
          paddleRequests.push(req.url());
        }
      });

      await page.route('**/api/v1/me', (route) => route.fulfill({ status: 401, body: '' }));

      await page.goto('/');
      await expect(page).toHaveURL(/\/$/);
      const main = page.getByTestId('public-home-main');
      await expect(main).toBeVisible();
      await expect(page.getByTestId('public-home-plan-free')).toBeVisible();
      await expect(page.getByTestId('public-home-plan-pro_monthly')).toBeVisible();
      await expect(page.getByTestId('public-home-plan-pro_annual')).toBeVisible();
      await expect(page.getByTestId('public-home-plan-session_pass_90d')).toBeVisible();
      await expect(page.getByTestId('public-home-demo-cta')).toBeVisible();
      await assertAccessible(page, '#root');
      expect(paddleRequests).toEqual([]);
    });
  }
});
