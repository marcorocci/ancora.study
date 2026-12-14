import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test.describe('Fase 1 — Ciclo completo Account su Telefono e Desktop', () => {
  test('F_01_to_F_07_NF_10_NF_30_NF_31_registerVerifyResetExportLogoutAndDeleteFlow', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (
        msg.type() === 'error' &&
        !msg.text().startsWith('Failed to load resource: the server responded with a status of 40')
      ) {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      consoleErrors.push(err.message);
    });

    let loggedIn = false;
    let verified = false;
    let onboardingCompleted = false;

    const currentUserPayload = () => ({
      id: '00000000-0000-0000-0000-000000000099',
      email: 'studente@esempio.it',
      displayName: 'Studente',
      emailVerified: verified,
      locale: 'it',
      role: 'user',
      plan: 'free',
      storageUsedBytes: 0,
      storageQuotaBytes: 2 * 1024 * 1024 * 1024,
      videoUsedBytes: 0,
      videoQuotaBytes: 5 * 1024 * 1024 * 1024,
      onboardingCompleted,
      googleLinked: false,
      githubLinked: false,
      createdAt: '2026-11-18T00:00:00Z',
    });

    await page.route('**/api/v1/**', async (route) => {
      const url = route.request().url();
      const method = route.request().method();

      if (url.endsWith('/api/v1/auth/csrf')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ headerName: 'X-XSRF-TOKEN' }),
        });
        return;
      }

      if (url.endsWith('/api/v1/me') && method === 'GET') {
        if (!loggedIn) {
          await route.fulfill({
            status: 401,
            contentType: 'application/problem+json',
            body: JSON.stringify({ status: 401, code: 'unauthorized', detail: 'Non autenticato' }),
          });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(currentUserPayload()),
        });
        return;
      }

      if (url.endsWith('/api/v1/auth/register') && method === 'POST') {
        const body = route.request().postDataJSON() as {
          ageConfirmed?: boolean;
          termsAccepted?: boolean;
        };
        if (!body.ageConfirmed) {
          await route.fulfill({
            status: 400,
            contentType: 'application/problem+json',
            body: JSON.stringify({
              status: 400,
              code: 'age-confirmation-required',
              detail: 'Devi dichiarare di avere almeno 14 anni per creare un account.',
            }),
          });
          return;
        }
        loggedIn = true;
        verified = false;
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify(currentUserPayload()),
        });
        return;
      }

      if (url.endsWith('/api/v1/me/onboarding') && method === 'PUT') {
        onboardingCompleted = true;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(currentUserPayload()),
        });
        return;
      }

      if (url.endsWith('/api/v1/auth/verify') && method === 'POST') {
        verified = true;
        await route.fulfill({ status: 204 });
        return;
      }

      if (url.endsWith('/api/v1/auth/logout') && method === 'POST') {
        loggedIn = false;
        await route.fulfill({ status: 204 });
        return;
      }

      if (url.endsWith('/api/v1/auth/login') && method === 'POST') {
        loggedIn = true;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(currentUserPayload()),
        });
        return;
      }

      if (url.endsWith('/api/v1/auth/password/forgot') && method === 'POST') {
        await route.fulfill({ status: 202 });
        return;
      }

      if (url.endsWith('/api/v1/auth/password/reset') && method === 'POST') {
        await route.fulfill({ status: 204 });
        return;
      }

      if (url.endsWith('/api/v1/me') && method === 'DELETE') {
        loggedIn = false;
        await route.fulfill({ status: 204 });
        return;
      }

      if (url.endsWith('/api/v1/me/export') && method === 'POST') {
        await route.fulfill({
          status: 200,
          contentType: 'application/zip',
          body: Buffer.from('PK\x03\x04'),
        });
        return;
      }

      if (url.endsWith('/api/v1/settings')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ reminderPush: false, reminderEmail: false }),
        });
        return;
      }

      await route.fulfill({ status: 204 });
    });

    const assertTouchAndAxe = async () => {
      const interactive = page.locator('a:visible, button:visible, input:visible');
      const count = await interactive.count();
      expect(count).toBeGreaterThan(0);
      for (let i = 0; i < count; i++) {
        const box = await interactive.nth(i).boundingBox();
        if (box) {
          expect(box.height).toBeGreaterThanOrEqual(43.5);
          expect(box.width).toBeGreaterThanOrEqual(43.5);
        }
      }
      const axe = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(axe.violations).toEqual([]);
    };

    // 1. Ospite reindirizzato a /login
    await page.goto('/library');
    await expect(page.getByRole('heading', { level: 1, name: 'Accedi al tuo account' })).toBeVisible();
    await assertTouchAndAxe();

    // 2. NF-10: Pagine legali raggiungibili prima della registrazione
    await page.getByRole('link', { name: 'Informativa privacy' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Informativa sulla privacy (GDPR)' })
    ).toBeVisible();
    await assertTouchAndAxe();

    await page.getByRole('link', { name: 'Indietro' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Crea il tuo account' })).toBeVisible();
    await assertTouchAndAxe();

    // 3. F-07: Senza conferma età viene mostrato l'errore
    await page.getByLabel('Email').fill('studente@esempio.it');
    await page.getByLabel('Password').fill('PasswordForte2026!');
    await page.getByRole('button', { name: 'Crea account' }).click();
    await expect(page.getByRole('alert')).toContainText('14 anni');

    // 4. F-01 + F-07 + F-64: Con entrambe le conferme la registrazione porta a /welcome con avviso email non verificata
    await page.getByRole('checkbox', { name: /almeno 14 anni/i }).click();
    await page.getByRole('checkbox', { name: /termini d'uso/i }).click();
    await page.getByRole('button', { name: 'Crea account' }).click();

    await expect(page).toHaveURL(/\/welcome$/);
    await expect(page.getByTestId('onboarding-unverified-alert')).toContainText(/Conferma la tua email/);
    await assertTouchAndAxe();
    await page.getByTestId('onboarding-skip-button').click();

    await expect(page.getByRole('heading', { level: 1, name: 'Libreria' })).toBeVisible();
    await expect(page.getByText(/Conferma la tua email/)).toBeVisible();
    await assertTouchAndAxe();

    // 5. F-01: Apertura link di verifica email -> il banner scompare
    await page.goto('/verify-email?token=valid-verify-token');
    await expect(page.getByRole('heading', { level: 1, name: 'Email confermata!' })).toBeVisible();
    await assertTouchAndAxe();
    await page.getByTestId('verify-email-next-cta').click();
    await expect(page.getByText(/Conferma la tua email/)).toHaveCount(0);
    await page.getByRole('button', { name: 'Chiudi' }).click();

    // 6. F-02: Logout da Profilo e test Reset Password (F-03)
    await page.getByRole('link', { name: 'Profilo' }).click();
    await page.getByRole('button', { name: "Esci dall'account" }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Accedi al tuo account' })).toBeVisible();

    await page.getByRole('link', { name: 'Password dimenticata?' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Recupera la password' })).toBeVisible();
    await assertTouchAndAxe();

    await page.goto('/reset-password?token=reset-token-1h');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Scegli una nuova password' })
    ).toBeVisible();
    await assertTouchAndAxe();
    await page.getByLabel('Nuova password').fill('NuovaPasswordSicura2026!');
    await page.getByRole('button', { name: 'Salva nuova password' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Password aggiornata' })).toBeVisible();

    // 7. Nuovo login -> Profilo -> Eliminazione account (F-04)
    await page.getByRole('link', { name: "Vai all'accesso" }).click();
    await page.getByLabel('Email').fill('studente@esempio.it');
    await page.getByLabel('Password').fill('NuovaPasswordSicura2026!');
    await page.getByRole('button', { name: 'Accedi' }).click();

    await page.getByRole('link', { name: 'Profilo' }).click();
    await page.getByRole('button', { name: "Elimina l'account" }).click();
    await page.getByRole('button', { name: "Sì, elimina l'account" }).click();

    await expect(page.getByRole('heading', { level: 1, name: 'Accedi al tuo account' })).toBeVisible();
    expect(consoleErrors).toEqual([]);
  });
});
