import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

const SEED_QUOTE_P1 = 'Active recall keeps the book at the center of your study session.';
const SEED_QUOTE_P2 = 'Reverse Feynman tests what you can explain without peeking at the page.';

function createThreePageSamplePdfBuffer(): Buffer {
  const s1 = `BT /F1 14 Tf 50 760 Td (Chapter 1 Active Reading) Tj 0 -28 Td (${SEED_QUOTE_P1}) Tj ET`;
  const s2 = `BT /F1 14 Tf 50 760 Td (Chapter 2 Reverse Feynman) Tj 0 -28 Td (${SEED_QUOTE_P2}) Tj ET`;
  const s3 =
    'BT /F1 14 Tf 50 760 Td (Chapter 3 FSRS Spaced Repetition and Open Export to Markdown and Anki) Tj ET';

  const objects: Record<number, string> = {
    1: '<< /Type /Catalog /Pages 2 0 R /Outlines 10 0 R >>',
    2: '<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>',
    3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 6 0 R >> >> /Contents 7 0 R >>',
    4: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 6 0 R >> >> /Contents 8 0 R >>',
    5: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 6 0 R >> >> /Contents 9 0 R >>',
    6: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    7: `<< /Length ${Buffer.byteLength(s1, 'ascii')} >>\nstream\n${s1}\nendstream`,
    8: `<< /Length ${Buffer.byteLength(s2, 'ascii')} >>\nstream\n${s2}\nendstream`,
    9: `<< /Length ${Buffer.byteLength(s3, 'ascii')} >>\nstream\n${s3}\nendstream`,
    10: '<< /Type /Outlines /First 11 0 R /Last 13 0 R /Count 3 >>',
    11: '<< /Title (1. Active Reading) /Parent 10 0 R /Next 12 0 R /Dest [3 0 R /XYZ 0 842 null] >>',
    12: '<< /Title (2. Reverse Feynman) /Parent 10 0 R /Prev 11 0 R /Next 13 0 R /Dest [4 0 R /XYZ 0 842 null] >>',
    13: '<< /Title (3. FSRS and Export) /Parent 10 0 R /Prev 12 0 R /Dest [5 0 R /XYZ 0 842 null] >>',
  };

  let pdf = '%PDF-1.7\n';
  const offsets: number[] = [0];
  for (let i = 1; i <= 13; i++) {
    offsets[i] = Buffer.byteLength(pdf, 'ascii');
    pdf += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'ascii');
  pdf += 'xref\n0 14\n0000000000 65535 f \n';
  for (let i = 1; i <= 13; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size 14 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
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

  const undersized = await page.evaluate(() => {
    const candidates = Array.from(
      document.querySelectorAll<HTMLElement>('a, button, input, select, textarea')
    );
    const bad: string[] = [];
    for (const el of candidates) {
      if (el.dataset.inlineTarget === 'true' || el.closest('[data-highlight-group]')) {
        continue;
      }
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
      if (rect.width === 0 || rect.height === 0) {
        continue;
      }
      if (rect.height < 43.5 || rect.width < 43.5) {
        bad.push(
          `${el.tagName}#${el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 24)} (${Math.round(rect.width)}x${Math.round(rect.height)})`
        );
      }
    }
    return bad;
  });
  expect(undersized).toEqual([]);
}

test.describe('F-67 Sandbox Demo Ospite 1-Clic — DemoPage, Lettore PDF, Studio/Feynman, FSRS e Handoff', () => {
  test('F_67_NF_30_NF_31_NF_33_guestDemoEndToEnd_lightAndDark_desktopAndMobile', async ({
    page,
  }) => {
    const pdfBuffer = createThreePageSamplePdfBuffer();
    const rangeServer = createServer((req, res) => {
      setCorsHeaders(res);
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }
      if (req.method === 'HEAD') {
        res.statusCode = 200;
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Length', String(pdfBuffer.byteLength));
        res.end();
        return;
      }
      const rangeHeader = req.headers.range;
      if (rangeHeader) {
        const match = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
        if (match) {
          const start = Number.parseInt(match[1] ?? '0', 10);
          const rawEnd = match[2] ? Number.parseInt(match[2], 10) : pdfBuffer.byteLength - 1;
          const end = Math.min(pdfBuffer.byteLength - 1, rawEnd);
          const slice = pdfBuffer.subarray(start, end + 1);
          res.statusCode = 206;
          res.setHeader('Accept-Ranges', 'bytes');
          res.setHeader('Content-Type', 'application/pdf');
          res.setHeader('Content-Range', `bytes ${start}-${end}/${pdfBuffer.byteLength}`);
          res.setHeader('Content-Length', String(slice.byteLength));
          res.end(slice);
          return;
        }
      }
      res.statusCode = 200;
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Length', String(pdfBuffer.byteLength));
      res.end(pdfBuffer);
    });

    await new Promise<void>((resolve) => rangeServer.listen(0, '127.0.0.1', resolve));
    const port = (rangeServer.address() as AddressInfo).port;
    const pdfUrl = `http://127.0.0.1:${port}/sample-guide.pdf`;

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

    const DOC_ID = '00000000-0000-0000-0000-000000006701';
    let guestActive = false;

    const guestProfile = {
      id: '00000000-0000-0000-0000-000000006700',
      email: 'guest-e2e@guest.ancora.invalid',
      displayName: 'Guest demo',
      emailVerified: false,
      locale: 'en',
      role: 'user',
      plan: 'free',
      storageUsedBytes: 0,
      storageQuotaBytes: 0,
      videoUsedBytes: 0,
      videoQuotaBytes: 0,
      onboardingCompleted: true,
      googleLinked: false,
      githubLinked: false,
      isGuest: true,
      guestExpiresAt: new Date(Date.now() + 23 * 3_600_000).toISOString(),
      createdAt: '2026-12-18T10:00:00Z',
    };

    const sampleDoc = {
      id: DOC_ID,
      title: 'Quick Guide to Ancora',
      author: 'Ancora Study',
      language: 'en',
      originalFormat: 'pdf',
      renderKind: 'pdf',
      sizeBytes: pdfBuffer.byteLength,
      pageCount: 3,
      status: 'ready',
      error: null,
      hasCover: false,
      isSample: true,
      progress: 0,
      tags: [],
      lastOpenedAt: null,
      createdAt: '2026-12-18T10:00:00Z',
    };

    const seedHighlights = [
      {
        id: 'hl-seed-1',
        documentId: DOC_ID,
        color: 'yellow',
        locator: {
          kind: 'pdf',
          page: 1,
          quote: { prefix: '', exact: SEED_QUOTE_P1, suffix: '' },
        },
        quote: SEED_QUOTE_P1,
        note: 'Core workflow insight',
        createdAt: '2026-12-18T10:00:00Z',
        updatedAt: '2026-12-18T10:00:00Z',
      },
      {
        id: 'hl-seed-2',
        documentId: DOC_ID,
        color: 'blue',
        locator: {
          kind: 'pdf',
          page: 2,
          quote: { prefix: '', exact: SEED_QUOTE_P2, suffix: '' },
        },
        quote: SEED_QUOTE_P2,
        note: null,
        createdAt: '2026-12-18T10:00:01Z',
        updatedAt: '2026-12-18T10:00:01Z',
      },
    ];

    const seedNotes = [
      {
        id: 'note-seed-1',
        documentId: DOC_ID,
        body: '[p. 2] Explain each concept in your own words before checking the page.',
        createdAt: '2026-12-18T10:00:02Z',
        updatedAt: '2026-12-18T10:00:02Z',
      },
    ];

    const seedArtifacts = [
      {
        id: 'art-summary-1',
        documentId: DOC_ID,
        kind: 'summary',
        title: 'Summary · Quick Guide to Ancora',
        rangeMode: 'pages',
        rangeLabel: 'Pages 1–3',
        rangeStart: 1,
        rangeEnd: 3,
        provider: 'sample',
        model: 'ancora-guide',
        wordCount: 420,
        inputTokens: 0,
        outputTokens: 0,
        payload: {
          title: 'Active Study Workflow',
          overview:
            'Keep the source open in the center while linking highlights, Feynman checks, and FSRS cards.',
          keyPoints: [
            {
              heading: 'Page-anchored reading',
              detail: 'Highlights stay anchored verbatim to your PDF text.',
              citation: '[p. 1]',
            },
            {
              heading: 'Reverse Feynman active recall',
              detail: 'Hide the text behind the veil to verify genuine understanding.',
              citation: '[p. 2]',
            },
          ],
          keyTerms: [
            {
              term: 'FSRS',
              definition: 'Free Spaced Repetition Scheduler with open Anki & Markdown export.',
              citation: '[p. 3]',
            },
          ],
        },
        createdAt: '2026-12-18T10:00:03Z',
      },
      {
        id: 'art-feynman-1',
        documentId: DOC_ID,
        kind: 'feynman',
        title: 'Reverse Feynman · Example Check',
        rangeMode: 'pages',
        rangeLabel: 'Pages 1–3',
        rangeStart: 1,
        rangeEnd: 3,
        provider: 'sample',
        model: 'ancora-guide',
        wordCount: 420,
        inputTokens: 0,
        outputTokens: 0,
        payload: {
          title: 'Reverse Feynman Check',
          studentExplanation: 'Ancora lets me read PDFs, highlight, and generate flashcards.',
          overview: 'Strong grasp of active reading; refine how Reverse Feynman hides the page.',
          accuratePoints: [
            {
              concept: 'Book-centered annotations',
              detail: 'Accurately captures anchored highlights on page 1.',
              citation: '[p. 1]',
            },
          ],
          imprecisions: [],
          omissions: [
            {
              concept: 'Anti-peek veil in Reverse Feynman',
              detail: 'Verify recall before re-reading the passage.',
              citation: '[p. 2]',
            },
          ],
          gapCards: [
            {
              type: 'qa',
              front: 'Why does Reverse Feynman obscure the page while you write?',
              back: 'To prevent passive recognition and test genuine active recall.',
              citation: '[p. 2]',
            },
          ],
        },
        createdAt: '2026-12-18T10:00:04Z',
      },
    ];

    const seedCards = [
      {
        id: 'card-seed-1',
        documentId: DOC_ID,
        documentTitle: 'Quick Guide to Ancora',
        highlightId: 'hl-seed-1',
        type: 'qa',
        front: 'What stays at the center of Ancora during study?',
        back: 'The real book or lecture page, with anchored citations.',
        locator: { kind: 'pdf', page: 1, quote: { prefix: '', exact: SEED_QUOTE_P1, suffix: '' } },
        locationLabel: 'p. 1',
        state: 'new',
        due: '2026-12-18T09:59:59Z',
        stability: 0,
        difficulty: 0,
        elapsedDays: 0,
        scheduledDays: 0,
        reps: 0,
        lapses: 0,
        createdAt: '2026-12-18T10:00:05Z',
        updatedAt: '2026-12-18T10:00:05Z',
      },
    ];

    let reviewedCount = 0;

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
            guestDemoEnabled: true,
            serverTime: '2026-12-18T10:00:00Z',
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

      if (path === '/api/v1/auth/guest' && method === 'POST') {
        guestActive = true;
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            profile: guestProfile,
            sampleDocumentId: DOC_ID,
            reused: false,
          }),
        });
        return;
      }

      if (path === '/api/v1/auth/logout' && method === 'POST') {
        guestActive = false;
        await route.fulfill({ status: 204, body: '' });
        return;
      }

      if (path === '/api/v1/me' && method === 'GET') {
        if (!guestActive) {
          await route.fulfill({ status: 401, contentType: 'application/problem+json', body: '{}' });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(guestProfile),
        });
        return;
      }

      if (path === `/api/v1/documents/${DOC_ID}` && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(sampleDoc),
        });
        return;
      }

      if (path === `/api/v1/documents/${DOC_ID}/content-url`) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            url: pdfUrl,
            mimeType: 'application/pdf',
            sizeBytes: pdfBuffer.byteLength,
          }),
        });
        return;
      }

      if (path === `/api/v1/documents/${DOC_ID}/position`) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ locator: null, progress: 0 }),
        });
        return;
      }

      if (path === `/api/v1/documents/${DOC_ID}/toc` && method === 'PUT') {
        await route.fulfill({ status: 204, body: '' });
        return;
      }

      if (path === `/api/v1/documents/${DOC_ID}/highlights`) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(seedHighlights),
        });
        return;
      }

      if (path === `/api/v1/documents/${DOC_ID}/notes`) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(seedNotes),
        });
        return;
      }

      if (path === `/api/v1/documents/${DOC_ID}/studio/artifacts`) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(seedArtifacts),
        });
        return;
      }

      if (path === '/api/v1/cards' && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(seedCards),
        });
        return;
      }

      if (path === '/api/v1/cards' && method === 'POST') {
        const body = route.request().postDataJSON() as { front: string; back: string; type?: string };
        const created = {
          ...seedCards[0],
          id: `card-created-${seedCards.length + 1}`,
          type: body.type ?? 'qa',
          front: body.front,
          back: body.back,
        };
        seedCards.push(created);
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify(created),
        });
        return;
      }

      if (path === '/api/v1/documents' && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ items: [sampleDoc], nextCursor: null }),
        });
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
            aiBillingMode: 'auto',
            proActive: false,
            proCheckoutEnabled: false,
            trialBudget: { status: 'not_applicable', usedPercent: 0, limitUsd: 0, remainingUsd: 0 },
          }),
        });
        return;
      }

      if (path === '/api/v1/review/stats') {
        const dueTodayCount = Math.max(0, seedCards.length - reviewedCount);
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            dueTodayCount,
            totalCardsCount: seedCards.length,
            estimatedMinutes: dueTodayCount > 0 ? 1 : 0,
            dueDocumentCount: dueTodayCount > 0 ? 1 : 0,
            reviewedLast30Days: reviewedCount,
            byDocument: [
              {
                documentId: DOC_ID,
                title: sampleDoc.title,
                hasCover: false,
                renderKind: 'pdf',
                totalCards: seedCards.length,
                dueCards: dueTodayCount,
              },
            ],
            last30Days: [],
          }),
        });
        return;
      }

      if (path === '/api/v1/review/queue') {
        const remaining = reviewedCount > 0 ? [] : seedCards;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            dueTotal: remaining.length,
            estimatedMinutes: remaining.length > 0 ? 1 : 0,
            documentCount: remaining.length > 0 ? 1 : 0,
            items: remaining.map((card) => ({
              card,
              intervals: {
                againSeconds: 600,
                hardSeconds: 43200,
                goodSeconds: 86400,
                easySeconds: 345600,
              },
            })),
          }),
        });
        return;
      }

      if (path.startsWith('/api/v1/review/') && method === 'POST') {
        reviewedCount += 1;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            card: seedCards[0],
            reviewLogId: 'rl-e2e-1',
            reviewedAt: '2026-12-18T10:10:00Z',
            intervals: {
              againSeconds: 600,
              hardSeconds: 43200,
              goodSeconds: 86400,
              easySeconds: 345600,
            },
          }),
        });
        return;
      }

      if (path === '/api/v1/reader/prefs' || path === '/api/v1/settings') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            theme: 'paper',
            fontFamily: 'literata',
            fontSize: 18,
            lineHeight: 1.6,
            marginSize: 'medium',
            layout: 'scroll',
            reminderPush: false,
            reminderEmail: false,
            aiResponseLanguage: 'ui',
            translateTo: 'en',
          }),
        });
        return;
      }

      if (path === '/api/v1/tags' || path === '/api/v1/projects' || path === '/api/v1/exams') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([]),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: '{}',
      });
    });

    try {
      const viewportWidth = page.viewportSize()?.width ?? 1280;
      const isDesktop = viewportWidth >= 1024;

      // 1. /login mostra il callout demo discreto sotto <h1> e porta a /demo
      await page.goto('/login');
      await expect(page.getByTestId('auth-demo-callout')).toBeVisible();
      await assertTouchTargetsAndAxe(page);

      // 2. /demo?lang=en in Inglese: card trasparente a 3 punti, 1-clic avvia sandbox -> /read/:id
      await page.goto('/demo?lang=en');
      await expect(page.getByTestId('demo-page-root')).toBeVisible();
      await expect(page.locator('h1')).toContainText('Try Ancora right now');
      await assertTouchTargetsAndAxe(page);

      await page.getByTestId('demo-launch-btn').click();
      await expect(page).toHaveURL(new RegExp(`/read/${DOC_ID}$`));
      await expect(page.getByTestId('guest-demo-banner')).toBeVisible();

      // 3. Verifica PDF vero con sottolineatura pre-popolata renderizzata sul canvas/text-layer (hl-seed-1)
      await expect(page.locator('[data-highlight-id="hl-seed-1"]').first()).toBeVisible({
        timeout: 15_000,
      });
      // Ospite: pulsante ritaglio area nascosto coerentemente sia su desktop sia su mobile 390 px (F-100, F-108)
      await expect(page.getByTestId('reader-snip-button')).toHaveCount(0);

      // 4. Desktop: verifica che popover Aa e pillola Esci da Focus non si sovrappongano al GuestBanner
      if (isDesktop) {
        const bannerBox = await page.getByTestId('guest-demo-banner').boundingBox();
        expect(bannerBox).not.toBeNull();

        await page.locator('header').getByRole('button', { name: /Text settings|Impostazioni testo|Aa/i }).click();
        const aaBox = await page.getByTestId('reader-aa-popover').boundingBox();
        expect(aaBox).not.toBeNull();
        expect(aaBox!.y).toBeGreaterThanOrEqual(bannerBox!.y + bannerBox!.height - 1);
        await page.keyboard.press('Escape');

        await page.getByTestId('reader-focus-mode-btn').click();
        const focusBtnBox = await page.getByTestId('reader-exit-focus-btn').boundingBox();
        expect(focusBtnBox).not.toBeNull();
        expect(focusBtnBox!.y).toBeGreaterThanOrEqual(bannerBox!.y + bannerBox!.height - 1);
        await page.getByTestId('reader-exit-focus-btn').click();
      } else {
        // Su mobile apre il pannello Studio
        await page.getByTestId('reader-ai-button').click();
      }

      // 5. Studio mostra avviso sandbox AI, i 2 artefatti pronti (Summary + Feynman) e NESSUN bottone elimina artefatto
      await expect(page.getByTestId('studio-guest-ai-notice')).toBeVisible();
      await expect(page.getByTestId('studio-delete-artifact')).toHaveCount(0);
      const artifactButtons = page.getByTestId('studio-open-artifact-modal');
      await expect(artifactButtons).toHaveCount(2);

      // Apre l'artefatto Summary e clicca la citazione [p. 2 ↗] -> salta a pagina 2
      await artifactButtons.first().click();
      await expect(page.getByTestId('studio-viewer-modal')).toBeVisible();
      await page.getByTestId('studio-viewer-modal').getByRole('button', { name: /p\. 2/i }).first().click();
      await expect(page.getByTestId('studio-viewer-modal')).toBeHidden();

      // Verifica che Tutor mostri l'avviso guest dedicato
      if (!isDesktop) {
        await page.getByTestId('reader-ai-button').click();
      }
      await page.getByTestId('studio-tab-tutor').click();
      await expect(page.getByTestId('tutor-guest-ai-notice')).toBeVisible();

      // Verifica Quaderno: evidenziazioni, nota con badge [p. 2] e flashcard pronte
      await page.getByTestId('studio-tab-notebook').click();
      await expect(page.getByTestId('notebook-note-page-badge')).toBeVisible();
      if (!isDesktop) {
        await page.keyboard.press('Escape');
      }
      await assertTouchTargetsAndAxe(page);

      // 6. Sessione FSRS da /review con GuestBanner visibile
      await page.goto('/review');
      await expect(page.getByTestId('guest-demo-banner')).toBeVisible();
      await page.getByTestId('review-show-answer').click();
      await page.getByTestId('review-rate-3').click();
      await assertTouchTargetsAndAxe(page);

      // 7. Profilo ospite (tema scuro + luce): niente NaN%, niente email sintetica, WCAG AA 0 violazioni
      await page.goto('/profile');
      await expect(page.getByTestId('profile-guest-cta-card')).toBeVisible();
      await expect(page.locator('main')).not.toContainText('@guest.ancora.invalid');
      await expect(page.locator('main')).not.toContainText('NaN');
      await assertTouchTargetsAndAxe(page);

      // Attiva tema Scuro dal Profilo e verifica WCAG AA 0 violazioni anche in Dark Mode
      await page.getByRole('button', { name: /^Dark$|^Scuro$/i }).click();
      await assertTouchTargetsAndAxe(page);

      // 8. Clic su "Create account" nel GuestBanner -> logout + atterraggio pulito su /register
      await page.getByTestId('guest-banner-register-btn').click();
      await expect(page).toHaveURL(/\/register$/);
      await expect(page.getByTestId('guest-demo-banner')).toHaveCount(0);
      await assertTouchTargetsAndAxe(page);

      expect(consoleErrors).toEqual([]);
    } finally {
      rangeServer.close();
    }
  });
});
