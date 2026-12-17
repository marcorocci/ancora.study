import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

function buildMinimalValidPdf(): Buffer {
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] >>\nendobj\n',
  ];
  const header = '%PDF-1.4\n';
  const offsets: number[] = [];
  let body = header;
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, 'utf8'));
    body += obj;
  }
  const xrefOffset = Buffer.byteLength(body, 'utf8');
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    xref += `${String(off).padStart(10, '0')} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(body + xref + trailer, 'utf8');
}

async function assertTouchTargetsAndAxe(page: import('@playwright/test').Page) {
  const interactive = page.locator('a:visible, button:visible, input:visible:not(.sr-only)');
  const count = await interactive.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    const el = interactive.nth(i);
    const box = await el.boundingBox();
    if (box && box.width > 0 && box.height > 0) {
      expect(box.height).toBeGreaterThanOrEqual(43.5);
      expect(box.width).toBeGreaterThanOrEqual(43.5);
    }
  }
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(axe.violations).toEqual([]);
}

test.describe('P0 Beta chiusa — OAuth Google+GitHub, Onboarding file handoff, Copertina->Lettore e Funnel Admin', () => {
  test('F_09_F_64_F_65_F_95_NF_30_NF_31_endToEndFirstUserAndAdminFunnel', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (
        msg.type() === 'error' &&
        !msg.text().startsWith('Failed to load resource: the server responded with a status of 40')
      ) {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    let signedIn = false;
    let role: 'user' | 'admin' = 'user';
    let onboardingCompleted = false;
    let uploadStarted = false;

    const currentProfile = () => ({
      id: '00000000-0000-0000-0000-000000000777',
      email: 'elena.github@esempio.it',
      displayName: 'Elena Bianchi',
      emailVerified: true,
      locale: 'it',
      role,
      plan: 'free',
      storageUsedBytes: 0,
      storageQuotaBytes: 2 * 1024 * 1024 * 1024,
      videoUsedBytes: 0,
      videoQuotaBytes: 5 * 1024 * 1024 * 1024,
      onboardingCompleted,
      googleLinked: false,
      githubLinked: true,
      createdAt: '2026-12-13T09:00:00Z',
    });

    await page.route('**/api/v1/**', async (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname;
      const method = route.request().method();

      if (path === '/api/v1/system/status') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            application: 'ancora',
            version: '0.1.0',
            environment: 'test',
            profiles: ['api'],
            supportedLocales: ['it', 'en'],
            googleOAuthEnabled: true,
            githubOAuthEnabled: true,
            serverTime: '2026-12-13T10:00:00Z',
          }),
        });
        return;
      }

      if (path === '/api/v1/auth/csrf') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ headerName: 'X-XSRF-TOKEN' }),
        });
        return;
      }

      if (path === '/api/v1/auth/github/pending') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            pending: true,
            email: 'elena.github@esempio.it',
            displayName: 'Elena Bianchi',
          }),
        });
        return;
      }

      if (path === '/api/v1/auth/github/complete' && method === 'POST') {
        signedIn = true;
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify(currentProfile()),
        });
        return;
      }

      if (path === '/api/v1/me' && method === 'GET') {
        if (!signedIn) {
          await route.fulfill({ status: 401, contentType: 'application/problem+json', body: '{}' });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(currentProfile()),
        });
        return;
      }

      if (path === '/api/v1/me/onboarding' && method === 'PUT') {
        onboardingCompleted = true;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(currentProfile()),
        });
        return;
      }

      if (path === '/api/v1/uploads' && method === 'POST') {
        uploadStarted = true;
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            uploadId: 'up-p0',
            partSizeBytes: 5 * 1024 * 1024,
            totalParts: 1,
            resumed: false,
            completedParts: [],
            remainingParts: [{ partNumber: 1, url: `${url.origin}/fake-s3-part-1` }],
            expiresAt: '2026-12-13T11:00:00Z',
          }),
        });
        return;
      }

      if (path === '/api/v1/uploads/up-p0/complete' && method === 'POST') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: 'doc-p0-ready',
            title: 'Manuale Primo Utente',
            author: 'Autore',
            language: 'it',
            originalFormat: 'pdf',
            renderKind: 'pdf',
            sizeBytes: 2048,
            pageCount: 12,
            status: 'ready',
            error: null,
            hasCover: false,
            progress: 0,
            tags: [],
            lastOpenedAt: null,
            createdAt: '2026-12-13T10:00:00Z',
          }),
        });
        return;
      }

      if (path === '/api/v1/documents' && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: uploadStarted
              ? [
                  {
                    id: 'doc-p0-ready',
                    title: 'Manuale Primo Utente',
                    author: 'Autore',
                    language: 'it',
                    originalFormat: 'pdf',
                    renderKind: 'pdf',
                    sizeBytes: 2048,
                    pageCount: 12,
                    status: 'ready',
                    error: null,
                    hasCover: false,
                    progress: 0,
                    tags: [],
                    lastOpenedAt: null,
                    createdAt: '2026-12-13T10:00:00Z',
                  },
                ]
              : [],
            nextCursor: null,
          }),
        });
        return;
      }

      if (path === '/api/v1/documents/doc-p0-ready' && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: 'doc-p0-ready',
            title: 'Manuale Primo Utente',
            author: 'Autore',
            language: 'it',
            originalFormat: 'pdf',
            renderKind: 'pdf',
            sizeBytes: 2048,
            pageCount: 12,
            status: 'ready',
            error: null,
            hasCover: false,
            progress: 0,
            tags: [],
            lastOpenedAt: null,
            createdAt: '2026-12-13T10:00:00Z',
          }),
        });
        return;
      }

      if (path === '/api/v1/admin/metrics' && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            totalUsers: 20,
            activeUsersLast7Days: 12,
            retention7dPercent: 55.0,
            dailyReviewsPerActiveUser: 14.0,
            documentsWithHighlightPercent: 70.0,
            onboardingCompletedPercent: 85.0,
            failedProcessingPercent: 0.0,
            openBlockingFeedbackCount: 0,
            openFeedbackCount: 0,
            failedJobsCount: 0,
            openTakedownsCount: 0,
            activationFunnel: {
              windowDays: 30,
              registeredCount: 18,
              emailVerifiedCount: 16,
              firstDocumentCount: 12,
              firstHighlightCount: 9,
              firstCardCount: 7,
              firstReviewCount: 5,
              mature48hCohortCount: 15,
              activatedWithin48hCount: 9,
              activation48hPercent: 60.0,
              mature7dCohortCount: 10,
              retainedDay7Count: 6,
              retentionDay7Percent: 60.0,
              sampleDocumentCount: 8,
              sampleEngagedCount: 5,
              sampleToOwnDocumentCount: 3,
            },
          }),
        });
        return;
      }

      if (path === '/api/v1/review/stats') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ dueTodayCount: 0, reviewedLast30Days: 0 }),
        });
        return;
      }

      if (
        path === '/api/v1/tags' ||
        path === '/api/v1/projects' ||
        path === '/api/v1/cards' ||
        path.endsWith('/highlights') ||
        path.endsWith('/notes')
      ) {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
        return;
      }

      if (path === '/api/v1/ai/keys') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ keys: [], defaultProvider: null, defaultModel: null }),
        });
        return;
      }

      if (path === '/api/v1/settings') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [] }),
      });
    });

    await page.route('**/fake-s3-part-1', async (route) => {
      await route.fulfill({ status: 200, headers: { ETag: '"etag-p0-1"' } });
    });

    // 1. Login & Register: pulsanti Google + GitHub in cima sopra il modulo + errore OAuth tradotto
    await page.goto('/login?oauthError=github-email-unverified&provider=github');
    await expect(page.getByRole('alert')).toContainText(/users\.noreply\.github\.com/i);
    await expect(page.getByTestId('oauth-google-btn')).toBeVisible();
    await expect(page.getByTestId('oauth-github-btn')).toBeVisible();
    const ghBox = await page.getByTestId('oauth-github-btn').boundingBox();
    const emailBox = await page.getByLabel('Email').boundingBox();
    expect(ghBox && emailBox && ghBox.y < emailBox.y).toBe(true);
    await assertTouchTargetsAndAxe(page);

    await page.goto('/register');
    await expect(page.getByTestId('oauth-google-btn')).toBeVisible();
    await expect(page.getByTestId('oauth-github-btn')).toBeVisible();
    await assertTouchTargetsAndAxe(page);

    // 2. Completamento consenso GitHub -> /welcome -> scelta file -> upload in Libreria (F-09, F-64)
    await page.goto('/register/complete-github');
    await expect(page.getByText(/elena\.github@esempio\.it/)).toBeVisible();
    await page.getByRole('checkbox', { name: /almeno 14 anni/i }).click();
    await page.getByRole('checkbox', { name: /termini d'uso/i }).click();
    await page.getByRole('button', { name: 'Completa e inizia' }).click();

    await expect(page).toHaveURL(/\/welcome$/);
    await expect(page.getByTestId('onboarding-root')).toBeVisible();
    await expect(page.getByTestId('onboarding-welcome-heading')).toHaveText(
      'Benvenuto su Ancora, Elena'
    );
    await expect(page.getByTestId('onboarding-sample-button')).toBeVisible();
    await assertTouchTargetsAndAxe(page);

    await page.getByTestId('onboarding-file-input').setInputFiles({
      name: 'manuale-primo-utente.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF'),
    });

    await expect(page).toHaveURL(/\/library$/);
    const readyCardLink = page.getByTestId('library-card-open-doc-p0-ready');
    await expect(readyCardLink).toBeVisible();
    await expect(readyCardLink).toContainText('Manuale Primo Utente');
    await assertTouchTargetsAndAxe(page);

    // 3. F-65: copertina punta al lettore (/read/...), «Dettagli» apre /documents/...
    await expect(readyCardLink).toHaveAttribute('href', '/read/doc-p0-ready');
    await page.getByTestId('library-details-link-doc-p0-ready').click();
    await expect(page).toHaveURL(/\/documents\/doc-p0-ready$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Manuale Primo Utente' })
    ).toBeVisible();
    await page.waitForLoadState('networkidle');

    // 4. F-95: Funnel di attivazione in /admin + percorso separato guida di esempio (ADR 0014)
    role = 'admin';
    await page.goto('/admin');
    await expect(page.getByTestId('admin-activation-funnel')).toBeVisible();
    await expect(page.getByTestId('admin-funnel-activation-48h')).toHaveText('60%');
    await expect(page.getByTestId('admin-funnel-retention-7d')).toHaveText('60%');
    await expect(page.getByTestId('admin-funnel-sample-opened')).toHaveText('8');
    await expect(page.getByTestId('admin-funnel-sample-engaged')).toHaveText('5');
    await expect(page.getByTestId('admin-funnel-sample-converted')).toHaveText('3');
    await expect(page.getByTestId('admin-funnel-sample-stopped')).toContainText(
      '5 fermati solo alla guida (38% passati a un file proprio)'
    );
    await assertTouchTargetsAndAxe(page);

    expect(consoleErrors).toEqual([]);
  });

  test('F_66_editorialWelcomeSampleGuideFlow_libraryBadge_andEmptyLibrarySampleButton', async ({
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
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    let onboardingCompleted = false;
    let sampleCreated = false;

    const profile = () => ({
      id: '00000000-0000-0000-0000-000000000888',
      email: 'marco.beta@esempio.it',
      displayName: 'Marco Rossi',
      emailVerified: true,
      locale: 'it',
      role: 'user',
      plan: 'free',
      storageUsedBytes: sampleCreated ? 18_432 : 0,
      storageQuotaBytes: 2 * 1024 * 1024 * 1024,
      videoUsedBytes: 0,
      videoQuotaBytes: 5 * 1024 * 1024 * 1024,
      onboardingCompleted,
      googleLinked: true,
      githubLinked: false,
      createdAt: '2026-12-14T09:00:00Z',
    });

    const samplePdfBytes = buildMinimalValidPdf();
    const sampleDoc = {
      id: 'doc-sample-e2e',
      title: 'Guida rapida ad Ancora',
      author: 'Ancora Study',
      language: 'it',
      originalFormat: 'pdf',
      renderKind: 'pdf',
      category: 'document',
      sizeBytes: samplePdfBytes.byteLength,
      pageCount: 1,
      status: 'ready',
      error: null,
      hasCover: false,
      progress: 0,
      isSample: true,
      tags: [],
      lastOpenedAt: null,
      createdAt: '2026-12-14T09:05:00Z',
    };

    await page.route('**/api/v1/**', async (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname;
      const method = route.request().method();

      if (path === '/api/v1/me' && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(profile()),
        });
        return;
      }

      if (path === '/api/v1/billing/status' && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            effectivePro: false,
            plan: 'free',
            trialBudget: { enabled: true, status: 'available' },
          }),
        });
        return;
      }

      if (path === '/api/v1/documents/sample' && method === 'POST') {
        sampleCreated = true;
        onboardingCompleted = true;
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify(sampleDoc),
        });
        return;
      }

      if (path === '/api/v1/documents' && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: sampleCreated ? [sampleDoc] : [],
            nextCursor: null,
            totalCount: sampleCreated ? 1 : 0,
          }),
        });
        return;
      }

      if (path === '/api/v1/documents/doc-sample-e2e' && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(sampleDoc),
        });
        return;
      }

      if (path === '/api/v1/documents/doc-sample-e2e/content-url') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            url: `${url.origin}/fake-sample.pdf`,
            renderKind: 'pdf',
            originalFormat: 'pdf',
            sizeBytes: samplePdfBytes.byteLength,
            expiresAt: '2026-12-14T11:00:00Z',
          }),
        });
        return;
      }

      if (
        path === '/api/v1/tags' ||
        path === '/api/v1/projects' ||
        path === '/api/v1/cards' ||
        path.endsWith('/highlights') ||
        path.endsWith('/notes')
      ) {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
        return;
      }

      if (path === '/api/v1/ai/keys') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            keys: [],
            defaultProvider: null,
            defaultModel: null,
            trialAiAvailable: true,
            trialBudget: { enabled: true, status: 'available' },
          }),
        });
        return;
      }

      if (path === '/api/v1/documents/doc-sample-e2e/position') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ locator: { page: 1 }, progress: 0 }),
        });
        return;
      }

      if (path === '/api/v1/review/stats') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ dueTodayCount: 0, reviewedLast30Days: 0 }),
        });
        return;
      }

      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });

    await page.route('**/fake-sample.pdf', async (route) => {
      const req = route.request();
      if (req.method() === 'HEAD') {
        await route.fulfill({
          status: 200,
          headers: {
            'Content-Type': 'application/pdf',
            'Accept-Ranges': 'bytes',
            'Content-Length': String(samplePdfBytes.byteLength),
          },
        });
        return;
      }
      const rangeHeader = req.headers()['range'];
      if (rangeHeader) {
        const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader);
        if (match) {
          const start = Number(match[1]);
          const end = match[2]
            ? Math.min(Number(match[2]), samplePdfBytes.byteLength - 1)
            : samplePdfBytes.byteLength - 1;
          const slice = samplePdfBytes.subarray(start, end + 1);
          await route.fulfill({
            status: 206,
            headers: {
              'Content-Type': 'application/pdf',
              'Accept-Ranges': 'bytes',
              'Content-Range': `bytes ${start}-${end}/${samplePdfBytes.byteLength}`,
              'Content-Length': String(slice.byteLength),
            },
            body: slice,
          });
          return;
        }
      }
      await route.fulfill({
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Accept-Ranges': 'bytes',
          'Content-Length': String(samplePdfBytes.byteLength),
        },
        body: samplePdfBytes,
      });
    });

    // 1. /welcome editoriale: saluto con nome, badge trial AI, 3 momenti e WCAG 2.1 AA
    await page.goto('/welcome');
    await expect(page.getByTestId('onboarding-welcome-heading')).toHaveText(
      'Benvenuto su Ancora, Marco'
    );
    await expect(page.getByTestId('onboarding-trial-badge')).toBeVisible();
    await assertTouchTargetsAndAxe(page);

    // 2. Clic «Prova la guida di esempio (2 min)» -> apre direttamente /read/doc-sample-e2e
    await page.getByTestId('onboarding-sample-button').click();
    await expect(page).toHaveURL(/\/read\/doc-sample-e2e$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Guida rapida ad Ancora' })
    ).toBeVisible();
    await expect(page.locator('canvas').first()).toBeVisible();
    await page.waitForLoadState('networkidle');

    // 3. In Libreria compare la card con badge «Esempio» e clic -> lettore
    await page.getByRole('link', { name: 'Torna alla libreria' }).click();
    await expect(page).toHaveURL(/\/library$/);
    await expect(page.getByTestId('doc-sample-badge-doc-sample-e2e')).toHaveText('Esempio');
    await expect(page.getByTestId('library-card-open-doc-sample-e2e')).toHaveAttribute(
      'href',
      '/read/doc-sample-e2e'
    );
    await assertTouchTargetsAndAxe(page);
    await page.waitForLoadState('networkidle');

    // 4. Se l'utente svuota la Libreria, lo stato vuoto offre «Apri la guida di esempio»
    sampleCreated = false;
    await page.reload();
    await expect(page.getByTestId('library-empty-sample-btn')).toBeVisible();
    await assertTouchTargetsAndAxe(page);

    expect(consoleErrors).toEqual([]);
  });
});
