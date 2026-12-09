import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

function createTwoPagePdfBuffer(page1Text: string, page2Text: string): Buffer {
  const stream1 = `BT /F1 18 Tf 50 760 Td (${page1Text}) Tj ET`;
  const stream2 = `BT /F1 18 Tf 50 760 Td (${page2Text}) Tj ET`;

  const objects: Record<number, string> = {
    1: '<< /Type /Catalog /Pages 2 0 R /Outlines 8 0 R >>',
    2: '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>',
    4: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>',
    5: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    6: `<< /Length ${Buffer.byteLength(stream1, 'ascii')} >>\nstream\n${stream1}\nendstream`,
    7: `<< /Length ${Buffer.byteLength(stream2, 'ascii')} >>\nstream\n${stream2}\nendstream`,
    8: '<< /Type /Outlines /First 9 0 R /Last 10 0 R /Count 2 >>',
    9: '<< /Title (1. Capitolo Uno) /Parent 8 0 R /Next 10 0 R /Dest [3 0 R /XYZ 0 842 null] >>',
    10: '<< /Title (2. Capitolo Due) /Parent 8 0 R /Prev 9 0 R /Dest [4 0 R /XYZ 0 842 null] >>',
  };

  let pdf = '%PDF-1.7\n';
  const offsets: number[] = [0];
  for (let i = 1; i <= 10; i++) {
    offsets[i] = Buffer.byteLength(pdf, 'ascii');
    pdf += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'ascii');
  pdf += 'xref\n0 11\n0000000000 65535 f \n';
  for (let i = 1; i <= 10; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size 11 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}

function setCorsHeaders(res: ServerResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
  res.setHeader('Access-Control-Expose-Headers', 'Accept-Ranges, Content-Length, Content-Range');
}

async function assertTouchTargetsAndAxe(page: Page) {
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(axe.violations).toEqual([]);

  const smallTargets = await page.evaluate(() => {
    const els = Array.from(
      document.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([type="hidden"]), select'
      )
    );
    const bad: Array<{ tag: string; label: string; w: number; h: number }> = [];
    for (const el of els) {
      if (el.dataset.inlineTarget === 'true') {
        continue;
      }
      const rect = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      if (rect.width === 0 || rect.height === 0 || style.visibility === 'hidden') {
        continue;
      }
      if (rect.width < 43.5 || rect.height < 43.5) {
        bad.push({
          tag: el.tagName,
          label: el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 30) || '',
          w: Math.round(rect.width),
          h: Math.round(rect.height),
        });
      }
    }
    return bad;
  });
  expect(smallTargets).toEqual([]);
}

test.describe('Fase 16 — Modalità Esame (F-160..F-165, NF-30..NF-33)', () => {
  test('F_160_F_164_proExamSetupOverviewThermometerAndExamReviewLightAndDark', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    const pdfBytes = createTwoPagePdfBuffer(
      'Capitolo Uno Algoritmi e Ordinamento',
      'Capitolo Due Grafi e Cammini Minimi'
    );

    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      setCorsHeaders(res);
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }
      const range = req.headers.range;
      if (range) {
        const match = /bytes=(\d+)-(\d*)/.exec(range);
        const start = match ? Number(match[1]) : 0;
        const end = match && match[2] ? Math.min(Number(match[2]), pdfBytes.length - 1) : pdfBytes.length - 1;
        const slice = pdfBytes.subarray(start, end + 1);
        res.writeHead(206, {
          'Content-Type': 'application/pdf',
          'Accept-Ranges': 'bytes',
          'Content-Range': `bytes ${start}-${end}/${pdfBytes.length}`,
          'Content-Length': String(slice.length),
        });
        res.end(slice);
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Accept-Ranges': 'bytes',
        'Content-Length': String(pdfBytes.length),
      });
      res.end(pdfBytes);
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const pdfUrl = `http://127.0.0.1:${port}/manuale.pdf`;

    const projectId = 'proj-exam-f16';
    const docId = 'doc-pdf-f16';
    let tocSavedCount = 0;
    let savedExam: Record<string, unknown> | null = null;

    const projectPayload = {
      id: projectId,
      title: 'Esame Algoritmi',
      description: 'Preparazione appello invernale',
      color: 'ink',
      lastActiveDocumentId: docId,
      sourceCount: 1,
      aiEnabledCount: 1,
      sources: [
        {
          documentId: docId,
          title: 'Manuale Algoritmi',
          author: 'T. Cormen',
          language: 'it',
          originalFormat: 'pdf',
          renderKind: 'pdf',
          status: 'ready',
          pageCount: 2,
          durationMs: null,
          hasCover: false,
          position: 0,
          aiEnabled: true,
          readingProgress: 0.5,
          addedAt: '2026-11-28T09:00:00Z',
        },
      ],
      createdAt: '2026-11-28T09:00:00Z',
      updatedAt: '2026-11-28T09:00:00Z',
    };

    try {
      await page.route('**/api/v1/**', async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        const path = url.pathname;
        const method = req.method();

        if (path === '/api/v1/auth/csrf') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            headers: { 'Set-Cookie': 'XSRF-TOKEN=e2e-f16; Path=/' },
            body: JSON.stringify({ token: 'e2e-f16' }),
          });
          return;
        }
        if (path === '/api/v1/me') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id: '00000000-0000-4000-8000-000000000160',
              email: 'marco-pro@ancora.study',
              displayName: 'Marco Pro',
              locale: 'it',
              role: 'user',
              plan: 'pro',
              planTier: 'session_pass_90d',
              planExpiresAt: '2027-02-28T10:00:00Z',
              storageUsedBytes: pdfBytes.length,
              storageQuotaBytes: 32212254720,
              videoUsedBytes: 0,
              videoQuotaBytes: 53687091200,
              onboardingCompleted: true,
              emailVerified: true,
              googleLinked: false,
              createdAt: '2026-11-01T08:00:00Z',
            }),
          });
          return;
        }
        if (path === '/api/v1/projects' && method === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify([projectPayload]),
          });
          return;
        }
        if (path === `/api/v1/projects/${projectId}` && method === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(projectPayload),
          });
          return;
        }
        if (path === `/api/v1/projects/${projectId}/notebook`) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ projectId, highlights: [], cards: [], notes: [] }),
          });
          return;
        }
        if (path === `/api/v1/projects/${projectId}/studio/artifacts`) {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
          return;
        }
        if (path === `/api/v1/documents/${docId}` && method === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id: docId,
              title: 'Manuale Algoritmi',
              author: 'T. Cormen',
              language: 'it',
              originalFormat: 'pdf',
              renderKind: 'pdf',
              category: 'book',
              sizeBytes: pdfBytes.length,
              status: 'ready',
              pageCount: 2,
              hasCover: false,
              tags: [],
              createdAt: '2026-11-28T09:00:00Z',
              updatedAt: '2026-11-28T09:00:00Z',
            }),
          });
          return;
        }
        if (path === `/api/v1/documents/${docId}/content-url`) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              url: pdfUrl,
              renderKind: 'pdf',
              originalFormat: 'pdf',
              sizeBytes: pdfBytes.length,
              expiresAt: '2026-12-01T12:00:00Z',
            }),
          });
          return;
        }
        if (path === `/api/v1/documents/${docId}/position`) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ locator: { kind: 'pdf', page: 1 }, progress: 0.5, updatedAt: null }),
          });
          return;
        }
        if (path === `/api/v1/documents/${docId}/toc` && method === 'PUT') {
          tocSavedCount += 1;
          await route.fulfill({ status: 204 });
          return;
        }
        if (path === '/api/v1/exams' && method === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(savedExam ? [savedExam] : []),
          });
          return;
        }
        if (path === `/api/v1/projects/${projectId}/exam` && method === 'PUT') {
          const payload = req.postDataJSON() as {
            title?: string | null;
            examDate: string;
            reviewOnlyDays: number;
          };
          savedExam = {
            id: 'exam-e2e-1',
            projectId,
            projectTitle: 'Esame Algoritmi',
            title: payload.title || null,
            examDate: payload.examDate,
            reviewOnlyDays: payload.reviewOnlyDays ?? 3,
            daysLeft: 10,
            phase: 'READING',
            createdAt: '2026-11-29T10:00:00Z',
            updatedAt: '2026-11-29T10:00:00Z',
          };
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(savedExam),
          });
          return;
        }
        if (path === `/api/v1/projects/${projectId}/exam/overview` && method === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              exam: savedExam,
              todayLocal: '2026-11-29',
              readingDaysLeft: 7,
              dueCardsCount: 0,
              examExtraTotal: 1,
              examExtraAtRiskTotal: 1,
              examExtraRemainingToday: 20,
              examExtraCapDaily: 20,
              overallMastery: {
                avgRetrievability: 0.78,
                level: 'FADING',
                totalCards: 2,
                studiedCount: 2,
                solidCount: 1,
                fadingCount: 0,
                weakCount: 1,
                unstudiedCount: 0,
              },
              sources: [
                {
                  documentId: docId,
                  title: 'Manuale Algoritmi',
                  renderKind: 'pdf',
                  status: 'ready',
                  planUnit: 'pages',
                  remainingUnits: 1,
                  dailyTargetUnits: 1,
                  readingProgress: 0.5,
                  tocAvailable: true,
                  mastery: {
                    avgRetrievability: 0.78,
                    level: 'FADING',
                    totalCards: 2,
                    studiedCount: 2,
                    solidCount: 1,
                    fadingCount: 0,
                    weakCount: 1,
                    unstudiedCount: 0,
                  },
                  chapters: [
                    {
                      key: 'p:1',
                      label: '1. Capitolo Uno',
                      pageNumber: 1,
                      sectionIndex: null,
                      startMs: null,
                      avgRetrievability: 0.94,
                      level: 'SOLID',
                      totalCards: 1,
                      studiedCount: 1,
                      solidCount: 1,
                      fadingCount: 0,
                      weakCount: 0,
                      unstudiedCount: 0,
                    },
                    {
                      key: 'p:2',
                      label: '2. Capitolo Due',
                      pageNumber: 2,
                      sectionIndex: null,
                      startMs: null,
                      avgRetrievability: 0.62,
                      level: 'WEAK',
                      totalCards: 1,
                      studiedCount: 1,
                      solidCount: 0,
                      fadingCount: 0,
                      weakCount: 1,
                      unstudiedCount: 0,
                    },
                  ],
                },
              ],
            }),
          });
          return;
        }
        if (path === `/api/v1/projects/${projectId}/exam/queue` && method === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              dueTotal: 0,
              examExtraTotal: 1,
              examExtraAtRiskTotal: 1,
              examExtraRemainingToday: 20,
              examExtraCapDaily: 20,
              phase: 'READING',
              estimatedMinutes: 1,
              documentCount: 1,
              items: [
                {
                  card: {
                    id: 'card-e2e-1',
                    documentId: docId,
                    documentTitle: 'Manuale Algoritmi',
                    highlightId: null,
                    type: 'qa',
                    front: 'Qual è la complessità di Dijkstra con heap binario?',
                    back: 'O((V + E) log V)',
                    originQuote: null,
                    locator: { kind: 'pdf', page: 2 },
                    locationLabel: 'Pagina 2',
                    due: '2026-12-03T10:00:00Z',
                    stability: 2.0,
                    difficulty: 5.0,
                    step: null,
                    elapsedDays: 1,
                    scheduledDays: 4,
                    reps: 2,
                    lapses: 0,
                    state: 'review',
                    lastReview: '2026-11-28T10:00:00Z',
                    createdAt: '2026-11-20T10:00:00Z',
                    updatedAt: '2026-11-28T10:00:00Z',
                  },
                  intervals: {
                    againSeconds: 60,
                    hardSeconds: 360,
                    goodSeconds: 86400,
                    easySeconds: 345600,
                  },
                  examExtra: true,
                  projectedRetrievability: 0.62,
                },
              ],
            }),
          });
          return;
        }
        if (path === '/api/v1/review/card-e2e-1' && method === 'POST') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              card: { id: 'card-e2e-1', documentId: docId, state: 'review' },
              reviewLogId: 'log-e2e-1',
              reviewedAt: '2026-11-29T10:05:00Z',
              intervals: { againSeconds: 60, hardSeconds: 360, goodSeconds: 86400, easySeconds: 345600 },
            }),
          });
          return;
        }
        if (path === '/api/v1/sync') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              serverTime: '2026-11-29T10:00:00Z',
              hasMore: false,
              appliedOpIds: [],
              highlights: [],
              notes: [],
              positions: [],
              cards: [],
            }),
          });
          return;
        }
        if (path.endsWith('/highlights') || path.endsWith('/notes') || path === '/api/v1/cards') {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
          return;
        }
        await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
      });

      const viewportWidth = page.viewportSize()?.width ?? 1280;
      const isDesktop = viewportWidth >= 1024;

      // 1. Apri il workspace progetto -> ingresso unico Esame nell'header (stato ghost, nessun doppione in Sorgenti) e invio automatico TOC
      await page.goto(`/projects/${projectId}`);
      await expect(page.getByTestId('project-header-exam-link')).toBeVisible();
      await expect(page.getByTestId('project-header-exam-link')).toHaveAttribute(
        'data-exam-active',
        'false'
      );
      await expect(page.getByTestId('project-sources-exam-link')).toHaveCount(0);
      await expect.poll(() => tocSavedCount).toBeGreaterThanOrEqual(1);
      await assertTouchTargetsAndAxe(page);

      // 2. Naviga alla Modalità Esame dall'header (testato sia su 1280px sia su 390px!)
      await page.getByTestId('project-header-exam-link').click();
      await expect(page).toHaveURL(new RegExp(`/projects/${projectId}/exam$`));
      await expect(page.getByTestId('exam-empty-state')).toBeVisible();

      // 3. Configura l'esame
      await page.getByTestId('exam-configure-btn').click();
      await expect(page.getByTestId('exam-settings-form')).toBeVisible();
      await page.getByTestId('exam-title-input').fill('Appello Invernale');
      await page.getByTestId('exam-save-btn').click();

      // 4. Verifica panoramica in tema chiaro (axe + touch >= 44px)
      await expect(page.getByTestId('exam-overview-page')).toBeVisible();
      await expect(page.getByTestId('exam-overall-studied-ratio')).toContainText('2/2');
      await assertTouchTargetsAndAxe(page);

      // 4b. Verifica anche in tema scuro tramite ThemeProvider reale (NF-33, contrasto bg-success text-on-ink)
      await page.emulateMedia({ colorScheme: 'dark' });
      await expect(page.locator('html')).toHaveClass(/\bdark\b/);
      await assertTouchTargetsAndAxe(page);
      await page.emulateMedia({ colorScheme: 'light' });
      await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);

      // 5. Clic su Capitolo Due -> torna al progetto su ?doc=...&page=2 e verifica stato attivo pillola Esame + termometro sull'Indice
      await page.getByTestId(`exam-chapter-${docId}-p:2`).click();
      await expect(page).toHaveURL(new RegExp(`/projects/${projectId}`));
      await expect(page.getByTestId('project-header-exam-link')).toHaveAttribute(
        'data-exam-active',
        'true'
      );
      await expect(page.getByTestId('project-sources-exam-link')).toHaveCount(0);
      await assertTouchTargetsAndAxe(page);

      if (isDesktop) {
        await page.getByTestId('project-left-tab-toc').click();
        await expect(page.getByTestId('toc-mastery-badge-0')).toContainText('Solida 94%');
        await expect(page.getByTestId('toc-mastery-badge-1')).toContainText('Debole 62%');
      } else {
        await page.getByRole('button', { name: /Indice/i }).click();
        await page.getByRole('button', { name: /Indice/i }).last().click();
        await expect(page.getByTestId('mobile-toc-mastery-badge-0')).toContainText('Solida 94%');
        await expect(page.getByTestId('mobile-toc-mastery-badge-1')).toContainText('Debole 62%');
        await page.getByRole('button', { name: 'Chiudi' }).click();
      }

      // 6. Torna alla panoramica esame e avvia il ripasso d'esame dal CTA reale (navigazione SPA pulita)
      await page.getByTestId('project-header-exam-link').click();
      await expect(page).toHaveURL(new RegExp(`/projects/${projectId}/exam$`));
      await page.getByTestId('exam-start-review-btn').click();
      await expect(page).toHaveURL(new RegExp(`/review\\?project=${projectId}&exam=1$`));
      await expect(page.getByTestId('review-exam-extra-badge')).toContainText('62%');
      await assertTouchTargetsAndAxe(page);

      await page.getByTestId('review-active-card').click();
      await page.getByRole('button', { name: /Bene/i }).click();
      await expect(page.getByTestId('review-completed-back-link')).toBeVisible();
      await page.getByTestId('review-completed-back-link').click();
      await expect(page).toHaveURL(new RegExp(`/projects/${projectId}/exam$`));

      expect(consoleErrors).toEqual([]);
    } finally {
      server.close();
    }
  });

  test('F_165_freeUserSeesLockedPreviewWithBillingCtaAndZeroConsoleErrors', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    await page.route('**/api/v1/**', async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/v1/me') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: '00000000-0000-4000-8000-000000000165',
            email: 'sara-free@ancora.study',
            displayName: 'Sara Free',
            locale: 'it',
            role: 'user',
            plan: 'free',
            planTier: 'free',
            storageUsedBytes: 0,
            storageQuotaBytes: 2147483648,
            videoUsedBytes: 0,
            videoQuotaBytes: 5368709120,
            onboardingCompleted: true,
            emailVerified: true,
            googleLinked: false,
            createdAt: '2026-11-01T08:00:00Z',
          }),
        });
        return;
      }
      if (url.pathname === '/api/v1/projects/proj-free-f16') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: 'proj-free-f16',
            title: 'Esame Diritto',
            color: 'amber',
            sources: [],
            sourceCount: 0,
            aiEnabledCount: 0,
            createdAt: '2026-11-28T09:00:00Z',
            updatedAt: '2026-11-28T09:00:00Z',
          }),
        });
        return;
      }
      if (url.pathname === '/api/v1/exams' || url.pathname === '/api/v1/projects') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
        return;
      }
      if (url.pathname === '/api/v1/sync') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            serverTime: '2026-11-29T10:00:00Z',
            hasMore: false,
            appliedOpIds: [],
            highlights: [],
            notes: [],
            positions: [],
            cards: [],
          }),
        });
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });

    await page.goto('/projects/proj-free-f16/exam');
    await expect(page.getByTestId('exam-free-preview')).toBeVisible();
    await expect(page.getByTestId('exam-upgrade-cta')).toHaveAttribute('href', '/billing');
    await assertTouchTargetsAndAxe(page);

    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    await assertTouchTargetsAndAxe(page);
    await page.emulateMedia({ colorScheme: 'light' });

    expect(consoleErrors).toEqual([]);
  });
});
