import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

function setCorsHeaders(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, PUT, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
  res.setHeader('Access-Control-Expose-Headers', 'Accept-Ranges, Content-Length, Content-Range, ETag');
}

async function assertTouchTargetsAndAxe(page: Page): Promise<void> {
  const boxes = await page.evaluate(() => {
    const els = Array.from(document.querySelectorAll('a, button, input, select, textarea'));
    return els
      .filter((el) => {
        const style = window.getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return (
          style.display !== 'none' &&
          style.visibility !== 'hidden' &&
          !el.classList.contains('sr-only') &&
          rect.width > 0 &&
          rect.height > 0
        );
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
  });

  expect(boxes.length).toBeGreaterThan(0);
  for (const b of boxes) {
    expect(b.height, `Altezza < 44px per <${b.tag}> "${b.label}"`).toBeGreaterThanOrEqual(43.5);
    expect(b.width, `Larghezza < 44px per <${b.tag}> "${b.label}"`).toBeGreaterThanOrEqual(43.5);
  }

  const axe = await new AxeBuilder({ page })
    .exclude('[data-testid="ebook-sandbox-iframe"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(axe.violations).toEqual([]);
}

test.describe('Fase 8 — PWA, Share Target Android, Primo Avvio, Segnala un Problema, Console Admin e Documenti Legali', () => {
  test('F_60_F_61_F_62_F_63_NF_10_NF_30_NF_31_pwaManifestServiceWorkerAndroidShareTargetOnboardingAndReportProblem', async ({
    page,
    request,
  }) => {
    // 1. Verifica manifest PWA e icone PNG reali (F-60, F-61)
    const manifestRes = await request.get('/manifest.webmanifest');
    expect(manifestRes.status()).toBe(200);
    const manifest = (await manifestRes.json()) as {
      display: string;
      start_url: string;
      icons: Array<{ src: string; sizes: string; type: string }>;
      share_target?: { action: string; method: string; enctype: string };
    };
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/');
    expect(manifest.icons.some((i) => i.sizes === '192x192')).toBe(true);
    expect(manifest.icons.some((i) => i.sizes === '512x512')).toBe(true);
    expect(manifest.share_target?.action).toBe('/share-target');
    expect(manifest.share_target?.method).toBe('POST');
    expect(manifest.share_target?.enctype).toBe('multipart/form-data');

      for (const iconPath of ['/icons/icon-192.png', '/icons/icon-512.png', '/apple-touch-icon.png']) {
        const iconRes = await request.get(iconPath);
        expect(iconRes.status()).toBe(200);
        expect(iconRes.headers()['content-type']).toContain('image/png');
      }

      let onboardingCompleted = false;
      let receivedFeedbackMultipart = false;

      await page.context().addCookies([
        {
          name: 'XSRF-TOKEN',
          value: 'e2e-csrf-f8',
          domain: '127.0.0.1',
          path: '/',
        },
      ]);

      await page.route('**/api/v1/**', async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        const method = req.method();

        if (url.pathname === '/api/v1/me' && method === 'GET') {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id: '00000000-0000-0000-0000-000000000801',
              email: 'studente-beta@ancora.study',
              displayName: 'Studente Beta',
              emailVerified: true,
              locale: 'it',
              role: 'user',
              plan: 'free',
              storageUsedBytes: 0,
              storageQuotaBytes: 2 * 1024 * 1024 * 1024,
              videoUsedBytes: 0,
              videoQuotaBytes: 5 * 1024 * 1024 * 1024,
              onboardingCompleted,
              googleLinked: false,
              createdAt: '2026-11-19T08:00:00Z',
            }),
          });
        }

        if (url.pathname === '/api/v1/me/onboarding' && method === 'PUT') {
          onboardingCompleted = true;
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ onboardingCompleted: true }),
          });
        }

        if (url.pathname === '/api/v1/tags' && method === 'GET') {
          return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
        }

        if (url.pathname === '/api/v1/projects' && method === 'GET') {
          return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
        }

        if (url.pathname === '/api/v1/documents' && method === 'GET') {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              items: [],
              totalCount: 0,
              hasMore: false,
            }),
          });
        }

        if (url.pathname === '/api/v1/cards' && method === 'GET') {
          return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
        }

        if (url.pathname === '/api/v1/settings' && method === 'GET') {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              reminderPush: false,
              reminderEmail: false,
              defaultProvider: null,
              defaultModel: null,
              aiResponseLanguage: 'ui',
              translateTo: 'it',
            }),
          });
        }

        if (url.pathname === '/api/v1/ai/keys' && method === 'GET') {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ keys: [], defaultProvider: null, defaultModel: null }),
          });
        }

        if (url.pathname === '/api/v1/ai/usage' && method === 'GET') {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              totalRequests: 0,
              totalInputTokens: 0,
              totalOutputTokens: 0,
              byModel: [],
            }),
          });
        }

        if (url.pathname === '/api/v1/feedback' && method === 'POST') {
          const ct = req.headers()['content-type'] ?? '';
          receivedFeedbackMultipart = ct.includes('multipart/form-data');
          return route.fulfill({
            status: 201,
            contentType: 'application/json',
            body: JSON.stringify({
              id: 'fb-e2e-1',
              category: 'blocking',
              status: 'new',
              hasScreenshot: true,
              createdAt: '2026-11-19T09:10:00Z',
            }),
          });
        }

        return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
      });

      // 2. Benvenuto editoriale a schermata unica + WCAG AA e touch target >= 44px (F-62, F-64, F-66)
      await page.goto('/');
      await expect(page).toHaveURL(/\/welcome$/);
      await expect(page.getByTestId('onboarding-welcome-heading')).toContainText('Benvenuto su Ancora');
      await expect(page.getByTestId('onboarding-sample-button')).toBeVisible();
      await assertTouchTargetsAndAxe(page);

      await page.getByTestId('onboarding-skip-button').click();
      await expect(page).toHaveURL(/\/library$/);

      // Riaprendo la start_url '/' non mostra più il primo avvio (F-62)
      await page.goto('/');
      await expect(page).toHaveURL(/\/library$/);

      // 3. Segnala un problema con schermata dal Profilo + controllo guardia non-admin (F-63, F-90)
      await page.goto('/profile');
      await expect(page.getByTestId('profile-admin-link')).toHaveCount(0);
      await page.getByTestId('profile-report-problem-button').click();
      await assertTouchTargetsAndAxe(page);

      await page.getByTestId('feedback-category-blocking').click();
      await page
        .getByTestId('feedback-body-input')
        .fill('Segnalazione di prova dalla beta chiusa');
      await page.getByTestId('feedback-screenshot-input').setInputFiles({
        name: 'beta-screen.png',
        mimeType: 'image/png',
        buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      });
      await page.getByTestId('feedback-submit-button').click();
      await expect(page.getByTestId('profile-feedback-sent-banner')).toBeVisible();
      expect(receivedFeedbackMultipart).toBe(true);

      // Utente normale bloccato su /admin
      await page.goto('/admin');
      await expect(page).toHaveURL(/\/library$/);

      // 4. Documenti legali completi e accessibili (NF-10, NF-30, NF-31)
      await page.goto('/privacy');
      await expect(
        page.getByRole('heading', { name: 'Fornitori e responsabili del trattamento' })
      ).toBeVisible();
      await assertTouchTargetsAndAxe(page);

      await page.goto('/terms');
      await expect(page.getByText(/abuse@ancora\.study/).first()).toBeVisible();
      await assertTouchTargetsAndAxe(page);

      await page.getByTestId('terms-refund-link').click();
      await expect(page).toHaveURL(/\/refund$/);
      await expect(page.getByTestId('refund-paddle-support-link')).toBeVisible();
      await assertTouchTargetsAndAxe(page);
  });

  test('F_90_to_F_94_NF_30_NF_31_adminConsoleOverviewUsersFeedbackFailedJobsAndTakedowns', async ({
    page,
  }) => {
    let targetUserStatus: 'active' | 'suspended' = 'active';
    let targetUserDeleted = false;
    let fbStatus: 'new' | 'in_progress' | 'closed' = 'new';
    let jobRetried = false;
    const takedowns: Array<{
      id: string;
      documentId: string;
      targetUserId: string;
      reporterEmail: string;
      reason: string;
      status: string;
      decision: string | null;
      decisionNote: string | null;
      contentHiddenAt: string | null;
      userNotifiedAt: string | null;
      createdAt: string;
      closedAt: string | null;
    }> = [];

    await page.context().addCookies([
      {
        name: 'XSRF-TOKEN',
        value: 'e2e-csrf-admin',
        domain: '127.0.0.1',
        path: '/',
      },
    ]);

    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const method = req.method();

      if (url.pathname === '/api/v1/me') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: '00000000-0000-0000-0000-000000000001',
            email: 'admin@ancora.study',
            displayName: 'Marco Admin',
            emailVerified: true,
            locale: 'it',
            role: 'admin',
            plan: 'pro',
            storageUsedBytes: 0,
            storageQuotaBytes: 25 * 1024 * 1024 * 1024,
            videoUsedBytes: 0,
            videoQuotaBytes: 30 * 1024 * 1024 * 1024,
            onboardingCompleted: true,
            googleLinked: false,
            createdAt: '2026-11-19T07:00:00Z',
          }),
        });
      }

      if (url.pathname === '/api/v1/settings') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            reminderPush: false,
            reminderEmail: false,
            defaultProvider: null,
            defaultModel: null,
            aiResponseLanguage: 'ui',
            translateTo: 'it',
          }),
        });
      }

      if (url.pathname === '/api/v1/ai/keys') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ keys: [], defaultProvider: null, defaultModel: null }),
        });
      }

      if (url.pathname === '/api/v1/ai/usage') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            totalRequests: 0,
            totalInputTokens: 0,
            totalOutputTokens: 0,
            byModel: [],
          }),
        });
      }

      if (url.pathname === '/api/v1/tags') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
      }

      if (url.pathname === '/api/v1/admin/metrics') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            totalUsers: 8,
            retention7dPercent: 50,
            dailyReviewsPerActiveUser: 12.5,
            documentsWithHighlightPercent: 60,
            onboardingCompletedPercent: 87.5,
            failedProcessingPercent: 1.2,
            openBlockingFeedbackCount: fbStatus === 'closed' ? 0 : 1,
            openFeedbackCount: fbStatus === 'closed' ? 0 : 1,
            failedJobsCount: jobRetried ? 0 : 1,
            openTakedownsCount: takedowns.filter((t) => !t.closedAt).length,
          }),
        });
      }

      if (url.pathname === '/api/v1/admin/users' && method === 'GET') {
        const items = [
          {
            id: '00000000-0000-0000-0000-000000000001',
            email: 'admin@ancora.study',
            role: 'admin',
            plan: 'pro',
            planTier: 'admin_comp',
            status: 'active',
            emailVerified: true,
            onboardingCompleted: true,
            storageUsedBytes: 0,
            videoUsedBytes: 0,
            createdAt: '2026-11-19T07:00:00Z',
            lastActiveAt: '2026-11-19T10:00:00Z',
          },
          ...(targetUserDeleted
            ? []
            : [
                {
                  id: '00000000-0000-0000-0000-000000000802',
                  email: 'tester2@ancora.study',
                  role: 'user',
                  plan: 'free',
                  planTier: 'free',
                  status: targetUserStatus,
                  emailVerified: false,
                  onboardingCompleted: true,
                  storageUsedBytes: 25 * 1024 * 1024,
                  videoUsedBytes: 120 * 1024 * 1024,
                  createdAt: '2026-11-19T08:00:00Z',
                  lastActiveAt: '2026-11-19T09:45:00Z',
                },
              ]),
        ];
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ items, totalCount: items.length }),
        });
      }

      if (url.pathname.startsWith('/api/v1/admin/users/') && method === 'DELETE') {
        targetUserDeleted = true;
        return route.fulfill({ status: 204, body: '' });
      }

      if (url.pathname.startsWith('/api/v1/admin/users/') && method === 'PATCH') {
        const body = req.postDataJSON() as { status: 'active' | 'suspended' };
        targetUserStatus = body.status;
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: '00000000-0000-0000-0000-000000000802',
            email: 'tester2@ancora.study',
            role: 'user',
            plan: 'free',
            status: targetUserStatus,
            emailVerified: true,
            onboardingCompleted: true,
            storageUsedBytes: 25 * 1024 * 1024,
            videoUsedBytes: 120 * 1024 * 1024,
            createdAt: '2026-11-19T08:00:00Z',
            lastActiveAt: '2026-11-19T09:45:00Z',
          }),
        });
      }

      if (url.pathname === '/api/v1/admin/feedback' && method === 'GET') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([
            {
              id: 'fb-beta-1',
              userId: '00000000-0000-0000-0000-000000000802',
              reporterEmail: 'tester2@ancora.study',
              category: 'blocking',
              body: 'La selezione salta su iPhone Safari',
              hasScreenshot: true,
              page: '/read/doc-1',
              platform: 'iOS',
              status: fbStatus,
              createdAt: '2026-11-19T09:30:00Z',
              updatedAt: '2026-11-19T09:30:00Z',
            },
          ]),
        });
      }

      if (url.pathname.startsWith('/api/v1/admin/feedback/') && method === 'PATCH') {
        const body = req.postDataJSON() as { status: typeof fbStatus };
        fbStatus = body.status;
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: 'fb-beta-1',
            category: 'blocking',
            body: 'La selezione salta su iPhone Safari',
            hasScreenshot: true,
            status: fbStatus,
            createdAt: '2026-11-19T09:30:00Z',
            updatedAt: '2026-11-19T09:40:00Z',
          }),
        });
      }

      if (url.pathname === '/api/v1/admin/jobs' && method === 'GET') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: jobRetried
              ? []
              : [
                  {
                    id: 'job-fail-1',
                    type: 'transcribe_media',
                    status: 'failed',
                    userId: '00000000-0000-0000-0000-000000000802',
                    documentId: '00000000-0000-0000-0000-000000000900',
                    documentFormat: 'mp3',
                    attempts: 3,
                    maxAttempts: 3,
                    error: 'OpenAI 401 invalid key',
                    createdAt: '2026-11-19T09:00:00Z',
                    updatedAt: '2026-11-19T09:05:00Z',
                  },
                ],
          }),
        });
      }

      if (url.pathname === '/api/v1/admin/jobs/job-fail-1/retry' && method === 'POST') {
        jobRetried = true;
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ id: 'job-fail-1', status: 'queued' }),
        });
      }

      if (url.pathname === '/api/v1/admin/takedowns' && method === 'GET') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ items: takedowns }),
        });
      }

      if (url.pathname === '/api/v1/admin/takedowns' && method === 'POST') {
        const body = req.postDataJSON() as {
          documentId: string;
          reporterEmail: string;
          reason: string;
        };
        const created = {
          id: 'td-e2e-1',
          documentId: body.documentId,
          targetUserId: '00000000-0000-0000-0000-000000000802',
          reporterEmail: body.reporterEmail,
          reason: body.reason,
          status: 'notified',
          decision: null,
          decisionNote: null,
          contentHiddenAt: '2026-11-19T10:00:00Z',
          userNotifiedAt: '2026-11-19T10:00:00Z',
          createdAt: '2026-11-19T10:00:00Z',
          closedAt: null,
        };
        takedowns.push(created);
        return route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify(created),
        });
      }

      if (url.pathname === '/api/v1/admin/takedowns/td-e2e-1' && method === 'PATCH') {
        const td0 = takedowns[0]!;
        td0.status = 'removed';
        td0.decision = 'remove';
        td0.closedAt = '2026-11-19T10:05:00Z';
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(td0),
        });
      }

      if (url.pathname === '/api/v1/admin/audit') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: [
              {
                id: 'aud-e2e-1',
                adminId: '00000000-0000-0000-0000-000000000001',
                adminEmail: 'admin@ancora.study',
                action: 'user.suspend',
                targetType: 'user',
                targetId: '00000000-0000-0000-0000-000000000802',
                details: { status: 'suspended' },
                createdAt: '2026-11-19T10:01:00Z',
              },
            ],
          }),
        });
      }

      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });

    await page.goto('/profile');
    await expect(page.getByTestId('profile-admin-link')).toBeVisible();
    await page.getByTestId('profile-admin-link').click();

    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByRole('heading', { name: 'Panoramica della beta' })).toBeVisible();
    await assertTouchTargetsAndAxe(page);

    // Tab Utenti + sospensione + eliminazione account con conferma email + audit (F-90, F-04)
    await page.getByTestId('admin-tab-users').click();
    await assertTouchTargetsAndAxe(page);
    await expect(
      page.getByTestId('admin-delete-user-00000000-0000-0000-0000-000000000001')
    ).toHaveCount(0);
    await page.getByTestId('admin-toggle-user-00000000-0000-0000-0000-000000000802').click();
    await expect(page.getByText('Sospeso')).toBeVisible();
    await expect(page.getByTestId('admin-audit-row')).toBeVisible();

    await page.getByTestId('admin-delete-user-00000000-0000-0000-0000-000000000802').click();
    await expect(page.getByTestId('admin-delete-user-dialog')).toBeVisible();
    await expect(page.getByTestId('admin-delete-user-confirm-submit')).toBeDisabled();
    await assertTouchTargetsAndAxe(page);

    await page.getByTestId('admin-delete-user-confirm-input').fill('tester2@ancora.study');
    await expect(page.getByTestId('admin-delete-user-confirm-submit')).toBeEnabled();
    await page.getByTestId('admin-delete-user-confirm-submit').click();

    await expect(page.getByTestId('admin-delete-user-dialog')).toHaveCount(0);
    await expect(page.getByTestId('admin-delete-user-notice')).toBeVisible();
    await expect(
      page.getByTestId('admin-delete-user-00000000-0000-0000-0000-000000000802')
    ).toHaveCount(0);

    // Tab Segnalazioni + chiusura in 1 tocco (F-91)
    await page.getByTestId('admin-tab-feedback').click();
    await assertTouchTargetsAndAxe(page);
    await page.getByTestId('admin-feedback-fb-beta-1-status-closed').click();
    await expect(page.getByTestId('admin-feedback-fb-beta-1-status-closed')).toHaveAttribute(
      'aria-pressed',
      'true'
    );

    // Tab Lavori falliti + riprova (F-92)
    await page.getByTestId('admin-tab-jobs').click();
    await assertTouchTargetsAndAxe(page);
    await page.getByTestId('admin-retry-job-job-fail-1').click();
    await expect(page.getByText('Nessun lavoro fallito in coda.')).toBeVisible();

    // Tab Richieste di rimozione + registrazione e decisione finale (F-93)
    await page.getByTestId('admin-tab-takedowns').click();
    await assertTouchTargetsAndAxe(page);
    await page
      .getByTestId('admin-takedown-doc-id')
      .fill('00000000-0000-0000-0000-000000000900');
    await page.getByTestId('admin-takedown-email').fill('ufficio-legale@editore.it');
    await page.getByTestId('admin-takedown-reason').fill('Segnalazione formale copyright');
    await page.getByTestId('admin-takedown-submit').click();

    await expect(page.getByTestId('admin-takedown-remove-td-e2e-1')).toBeVisible();
    await assertTouchTargetsAndAxe(page);
    await page.getByTestId('admin-takedown-remove-td-e2e-1').click();
    await expect(page.getByTestId('admin-takedown-remove-td-e2e-1')).toHaveCount(0);
  });
});

test.describe('Fase 8b — Service Worker PWA e Web Share Target Android (F-60, F-61)', () => {
  test.use({ serviceWorkers: 'allow' });

  test('F_60_F_61_serviceWorkerControlsPageAndHandlesAndroidShareTargetUpload', async ({
    page,
    browserName,
  }) => {
    let uploadedBytesCount = 0;
    const s3Server = createServer((req, res) => {
      setCorsHeaders(res);
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }
      if (req.method === 'PUT') {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          uploadedBytesCount += Buffer.concat(chunks).length;
          res.statusCode = 200;
          res.setHeader('ETag', '"shared-pdf-etag-1"');
          res.end();
        });
        return;
      }
      res.statusCode = 404;
      res.end();
    });
    await new Promise<void>((resolve) => s3Server.listen(0, '127.0.0.1', () => resolve()));
    const s3Port = (s3Server.address() as AddressInfo).port;

    try {
      const libraryDocs: Array<Record<string, unknown>> = [];

      await page.context().addCookies([
        {
          name: 'XSRF-TOKEN',
          value: 'e2e-csrf-f8-sw',
          domain: '127.0.0.1',
          path: '/',
        },
      ]);

      await page.route('**/api/v1/**', async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        const method = req.method();

        if (url.pathname === '/api/v1/me' && method === 'GET') {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id: '00000000-0000-0000-0000-000000000801',
              email: 'studente-beta@ancora.study',
              displayName: 'Studente Beta',
              emailVerified: true,
              locale: 'it',
              role: 'user',
              plan: 'free',
              storageUsedBytes: 0,
              storageQuotaBytes: 2 * 1024 * 1024 * 1024,
              videoUsedBytes: 0,
              videoQuotaBytes: 5 * 1024 * 1024 * 1024,
              onboardingCompleted: true,
              googleLinked: false,
              createdAt: '2026-11-19T08:00:00Z',
            }),
          });
        }
        if (url.pathname === '/api/v1/tags' && method === 'GET') {
          return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
        }
        if (url.pathname === '/api/v1/projects' && method === 'GET') {
          return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
        }
        if (url.pathname === '/api/v1/documents' && method === 'GET') {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ items: libraryDocs, totalCount: libraryDocs.length, hasMore: false }),
          });
        }
        if (url.pathname === '/api/v1/uploads' && method === 'POST') {
          return route.fulfill({
            status: 201,
            contentType: 'application/json',
            body: JSON.stringify({
              uploadId: 'sess-shared-android',
              partSizeBytes: 5 * 1024 * 1024,
              totalParts: 1,
              resumed: false,
              completedParts: [],
              remainingParts: [{ partNumber: 1, url: `http://127.0.0.1:${s3Port}/part-1` }],
              expiresAt: '2026-11-19T12:00:00Z',
            }),
          });
        }
        if (url.pathname === '/api/v1/uploads/sess-shared-android/complete' && method === 'POST') {
          const created = {
            id: 'doc-shared-android',
            title: 'dispensa-android',
            author: null,
            language: 'it',
            originalFormat: 'pdf',
            renderKind: 'pdf',
            category: 'document',
            sizeBytes: 1024,
            pageCount: 4,
            hasCover: false,
            status: 'ready',
            error: null,
            progress: 0,
            lastOpenedAt: null,
            createdAt: '2026-11-19T09:00:00Z',
            tags: [],
          };
          libraryDocs.push(created);
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(created),
          });
        }
        if (url.pathname === '/api/v1/documents/doc-shared-android' && method === 'GET') {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(libraryDocs[0]),
          });
        }
        if (url.pathname.startsWith('/api/v1/documents/doc-shared-android/') && method === 'GET') {
          return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
        }
        if (url.pathname === '/api/v1/cards' && method === 'GET') {
          return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
        }
        if (url.pathname === '/api/v1/settings' && method === 'GET') {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              reminderPush: false,
              reminderEmail: false,
              defaultProvider: null,
              defaultModel: null,
              aiResponseLanguage: 'ui',
              translateTo: 'it',
            }),
          });
        }
        return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
      });

      // Su WebKit apriamo una pagina pubblica per attivare /sw.js senza dipendere da page.route durante il controllo SW
      await page.goto(browserName === 'webkit' ? '/privacy' : '/library');

      await page.evaluate(async () => {
        const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
        await navigator.serviceWorker.ready;
        if (!navigator.serviceWorker.controller && reg.active) {
          await new Promise<void>((resolve) => {
            navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), {
              once: true,
            });
            setTimeout(resolve, 1500);
          });
        }
      });
      const hasController = await page.evaluate(() => Boolean(navigator.serviceWorker.controller));
      if (!hasController) {
        await page.reload();
      }
      await expect
        .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
        .toBe(true);

      if (browserName === 'webkit') {
        // Su Playwright WebKit le fetch API di una pagina controllata da SW bypassano page.route():
        // verifichiamo prima l'intercettazione POST /share-target + salvataggio IndexedDB da parte di /sw.js,
        // poi deregistrano il SW così ShareTargetPage completa l'upload multipart tramite i mock API.
        await page.evaluate(async () => {
          const fd = new FormData();
          fd.append(
            'file',
            new File(['%PDF-1.4\nDispensa condivisa da Android\n%%EOF'], 'dispensa-android.pdf', {
              type: 'application/pdf',
            })
          );
          await fetch('/share-target', { method: 'POST', body: fd, redirect: 'manual' });
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map((r) => r.unregister()));
        });
        await page.route('**/sw.js', (route) => route.abort());
        await page.goto('/share-target?shared=1');
      } else {
        await page.evaluate(() => {
          const form = document.createElement('form');
          form.method = 'POST';
          form.action = '/share-target';
          form.enctype = 'multipart/form-data';

          const fileInput = document.createElement('input');
          fileInput.type = 'file';
          fileInput.name = 'file';
          const dt = new DataTransfer();
          dt.items.add(
            new File(['%PDF-1.4\nDispensa condivisa da Android\n%%EOF'], 'dispensa-android.pdf', {
              type: 'application/pdf',
            })
          );
          fileInput.files = dt.files;
          form.appendChild(fileInput);

          document.body.appendChild(form);
          form.submit();
        });
      }

      await expect(page).toHaveURL(/\/documents\/doc-shared-android$/);
      await expect(page.getByRole('heading', { name: 'dispensa-android' })).toBeVisible();
      expect(uploadedBytesCount).toBeGreaterThan(10);
    } finally {
      s3Server.closeAllConnections();
      await new Promise<void>((resolve) => s3Server.close(() => resolve()));
    }
  });
});
