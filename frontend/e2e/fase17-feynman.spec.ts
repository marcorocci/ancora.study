import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

function createTwoPagePdfBuffer(): Buffer {
  const stream1 =
    'BT /F1 18 Tf 50 760 Td (Capitolo 1 Introduzione agli algoritmi e Insertion Sort) Tj ET';
  const stream2 =
    'BT /F1 18 Tf 50 760 Td (Capitolo 2 Paradigma Divide et Impera e Merge Sort O n log n) Tj ET';

  const objects: Record<number, string> = {
    1: '<< /Type /Catalog /Pages 2 0 R /Outlines 8 0 R >>',
    2: '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>',
    4: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>',
    5: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    6: `<< /Length ${Buffer.byteLength(stream1, 'ascii')} >>\nstream\n${stream1}\nendstream`,
    7: `<< /Length ${Buffer.byteLength(stream2, 'ascii')} >>\nstream\n${stream2}\nendstream`,
    8: '<< /Type /Outlines /First 9 0 R /Last 10 0 R /Count 2 >>',
    9: '<< /Title (1. Insertion Sort) /Parent 8 0 R /Next 10 0 R /Dest [3 0 R /XYZ 0 842 null] >>',
    10: '<< /Title (2. Divide et Impera) /Parent 8 0 R /Prev 9 0 R /Dest [4 0 R /XYZ 0 842 null] >>',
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

  const undersized = await page.evaluate(() => {
    const candidates = Array.from(
      document.querySelectorAll<HTMLElement>('a, button, input, select, textarea')
    );
    const bad: string[] = [];
    for (const el of candidates) {
      const style = window.getComputedStyle(el);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        el.classList.contains('sr-only')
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

test.describe('Fase 17 — Metodo Feynman Inverso (F-170..F-174, NF-30..NF-33)', () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`F_170_to_F_173_NF_30_NF_31_NF_33_feynmanVeilEvaluationCitationSpotlightAndGapCards_${theme}`, async ({
      page,
    }) => {
      const consoleErrors: string[] = [];
      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          consoleErrors.push(msg.text());
        }
      });
      page.on('pageerror', (err) => consoleErrors.push(err.message));

      const pdfBuf = createTwoPagePdfBuffer();
      const pdfServer = createServer((req: IncomingMessage, res: ServerResponse) => {
        setCorsHeaders(res);
        if (req.method === 'OPTIONS') {
          res.statusCode = 204;
          res.end();
          return;
        }
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Length', String(pdfBuf.byteLength));
        res.statusCode = 200;
        res.end(pdfBuf);
      });

      await new Promise<void>((resolve) => pdfServer.listen(0, '127.0.0.1', () => resolve()));
      const port = (pdfServer.address() as AddressInfo).port;
      const pdfUrl = `http://127.0.0.1:${port}/clrs.pdf`;

      const savedArtifacts: Array<Record<string, unknown>> = [];

      try {
        await page.addInitScript((tMode) => {
          window.localStorage.setItem('ancora.locale', 'it');
          window.localStorage.setItem('ancora.theme', tMode);
        }, theme);

        await page.route('**/api/v1/**', async (route) => {
          const req = route.request();
          const url = new URL(req.url());
          const path = url.pathname;
          const method = req.method();

          if (path === '/api/v1/auth/csrf') {
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              headers: { 'Set-Cookie': 'XSRF-TOKEN=e2e-f17; Path=/' },
              body: JSON.stringify({ token: 'e2e-f17' }),
            });
            return;
          }
          if (path === '/api/v1/me') {
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({
                id: '00000000-0000-4000-8000-000000000117',
                email: 'marco@ancora.study',
                displayName: 'Marco',
                emailVerified: true,
                locale: 'it',
                role: 'user',
                plan: 'free',
                storageUsedBytes: pdfBuf.byteLength,
                storageQuotaBytes: 2147483648,
                videoUsedBytes: 0,
                videoQuotaBytes: 5368709120,
                onboardingCompleted: true,
                googleLinked: false,
                createdAt: '2026-11-29T08:00:00Z',
              }),
            });
            return;
          }
          if (path === '/api/v1/settings') {
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({
                locale: 'it',
                readerPrefs: {
                  theme,
                  fontFamily: 'Literata',
                  fontSize: 18,
                  lineHeight: 1.65,
                  margin: 'medium',
                  layout: 'paginated',
                  pdfLayout: 'paginated',
                },
                defaultProvider: 'openrouter',
                defaultModel: 'openai/gpt-4o-mini',
                desiredRetention: 0.9,
                aiResponseLanguage: 'ui',
                translateTo: 'it',
              }),
            });
            return;
          }
          if (path === '/api/v1/ai/keys') {
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({
                keys: [
                  {
                    provider: 'openrouter',
                    last4: '9a1b',
                    verifiedAt: '2026-11-29T08:00:00Z',
                    updatedAt: '2026-11-29T08:00:00Z',
                  },
                ],
                defaultProvider: 'openrouter',
                defaultModel: 'openai/gpt-4o-mini',
              }),
            });
            return;
          }
          if (path === '/api/v1/ai/models') {
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({
                provider: 'openrouter',
                models: [{ id: 'openai/gpt-4o-mini', name: 'GPT-4o Mini', provider: 'openrouter' }],
              }),
            });
            return;
          }
          if (path === '/api/v1/documents/doc-clrs-f17') {
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({
                id: 'doc-clrs-f17',
                title: 'Introduction to Algorithms',
                author: 'Cormen et al.',
                language: 'it',
                originalFormat: 'pdf',
                renderKind: 'pdf',
                status: 'ready',
                pageCount: 2,
                sizeBytes: pdfBuf.byteLength,
                hasCover: false,
                tags: [],
                createdAt: '2026-11-29T08:00:00Z',
              }),
            });
            return;
          }
          if (path === '/api/v1/documents/doc-clrs-f17/content-url') {
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({
                url: pdfUrl,
                mimeType: 'application/pdf',
                sizeBytes: pdfBuf.byteLength,
                expiresInSeconds: 300,
              }),
            });
            return;
          }
          if (path === '/api/v1/documents/doc-clrs-f17/position') {
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({
                documentId: 'doc-clrs-f17',
                locator: { kind: 'pdf', page: 1 },
                progress: 0.5,
                updatedAt: '2026-11-29T08:00:00Z',
              }),
            });
            return;
          }
          if (path === '/api/v1/documents/doc-clrs-f17/toc' && method === 'PUT') {
            await route.fulfill({ status: 204, body: '' });
            return;
          }
          if (
            path === '/api/v1/documents/doc-clrs-f17/highlights' ||
            path === '/api/v1/documents/doc-clrs-f17/notes' ||
            path === '/api/v1/cards' ||
            path === '/api/v1/exams'
          ) {
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify([]),
            });
            return;
          }
          if (path === '/api/v1/documents/doc-clrs-f17/studio/artifacts' && method === 'GET') {
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify(savedArtifacts),
            });
            return;
          }
          if (path === '/api/v1/documents/doc-clrs-f17/studio/generate' && method === 'POST') {
            const body = req.postDataJSON() as {
              kind: string;
              rangeLabel: string;
              options?: { studentExplanation?: string };
            };
            const artifact = {
              id: 'art-feynman-e2e-1',
              documentId: 'doc-clrs-f17',
              kind: 'feynman',
              title: 'Verifica Feynman · Divide et Impera',
              rangeMode: 'page',
              rangeLabel: body.rangeLabel || 'Pag. 1',
              rangeStart: 1,
              rangeEnd: 1,
              payload: {
                title: 'Verifica Feynman · Divide et Impera',
                studentExplanation: body.options?.studentExplanation ?? '',
                overview: 'Hai colto la logica di base, rivedi il costo asintotico del Merge Sort.',
                accuratePoints: [
                  {
                    concept: 'Ordinamento incrementale',
                    detail: 'Corretta la descrizione di Insertion Sort.',
                    citation: '[p. 1]',
                  },
                ],
                imprecisions: [
                  {
                    studentClaim: 'complessità quadratica anche per Merge Sort',
                    correction: 'Merge Sort lavora in O(n log n) grazie al paradigma Divide et Impera.',
                    citation: '[p. 2]',
                  },
                ],
                omissions: [
                  {
                    concept: 'Paradigma Divide et Impera',
                    detail: 'Divisione in due sottoproblemi e fusione lineare.',
                    citation: '[p. 2]',
                  },
                ],
                gapCards: [
                  {
                    type: 'qa',
                    front: 'Qual è la complessità asintotica di Merge Sort?',
                    back: 'O(n log n) mediante paradigma Divide et Impera.',
                    citation: '[p. 2]',
                  },
                ],
              },
              provider: 'openrouter',
              model: 'openai/gpt-4o-mini',
              wordCount: 25,
              inputTokens: 120,
              outputTokens: 90,
              createdAt: '2026-11-29T21:00:00Z',
            };
            savedArtifacts.unshift(artifact);
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({
                kind: 'feynman',
                artifact,
                proposedCards: [],
                provider: 'openrouter',
                model: 'openai/gpt-4o-mini',
                responseLanguage: 'it',
                wordCount: 25,
                inputTokens: 120,
                outputTokens: 90,
              }),
            });
            return;
          }

          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({}),
          });
        });

        await page.goto('/read/doc-clrs-f17');
        await expect(page.getByTestId('pdf-reader-viewport')).toHaveAttribute(
          'data-first-page-ready',
          'true',
          { timeout: 15_000 }
        );

        const viewportWidth = page.viewportSize()?.width ?? 1280;
        const isDesktop = viewportWidth >= 1024;

        if (!isDesktop) {
          // Su mobile apre il BottomSheet Studio AI
          const studioBtn = page.getByTestId('reader-ai-button');
          await expect(studioBtn).toBeVisible({ timeout: 15_000 });
          await studioBtn.click();
        }

        const feynmanBtn = page.getByTestId('studio-gen-feynman');
        await expect(feynmanBtn).toBeEnabled({ timeout: 15_000 });
        await feynmanBtn.click();

        await expect(page.getByTestId('studio-feynman-composer')).toBeVisible();
        const veil = page.getByTestId('reader-feynman-veil');
        await expect(veil).toBeVisible();

        // Verifica B1: bg-paper solido (non transparent!)
        const veilBg = await veil.evaluate((el) => window.getComputedStyle(el).backgroundColor);
        expect(veilBg).not.toBe('rgba(0, 0, 0, 0)');
        expect(veilBg).not.toBe('transparent');

        // Controllo axe WCAG 2.1 AA e touch target >= 44px con velo + compositore aperti
        await assertTouchTargetsAndAxe(page);

        // Toggle mostra/copri testo dal compositore (funziona sia su desktop sia dentro BottomSheet mobile, B3)
        await page.getByTestId('studio-feynman-veil-toggle').click();
        await expect(veil).toBeHidden();
        await page.getByTestId('studio-feynman-veil-toggle').click();
        await expect(veil).toBeVisible();

        if (isDesktop) {
          // Su desktop è cliccabile anche il bottone sul velo stesso
          await page.getByTestId('reader-feynman-reveal-btn').click();
          await expect(veil).toBeHidden();
          await page.getByTestId('studio-feynman-veil-toggle').click();
          await expect(veil).toBeVisible();
        }

        // Compila e invia la spiegazione Feynman
        await page
          .getByTestId('studio-feynman-input')
          .fill('Insertion Sort ordina un elemento alla volta, mentre Merge Sort ha complessità quadratica.');
        await page.getByTestId('studio-feynman-submit').click();

        // Si apre la vista riscontro a semaforo e il velo sparisce
        await expect(page.getByTestId('studio-feynman-view')).toBeVisible({ timeout: 10_000 });
        await expect(veil).toBeHidden();
        await expect(page.getByTestId('feynman-section-accurate')).toBeVisible();
        await expect(page.getByTestId('feynman-section-imprecisions')).toBeVisible();
        await expect(page.getByTestId('feynman-section-omissions')).toBeVisible();

        // Controllo axe WCAG 2.1 AA e touch target >= 44px sulla modale riscontro Feynman
        await assertTouchTargetsAndAxe(page);

        // Genera flashcard sulle lacune -> apre il mazzo proposto
        await page.getByTestId('studio-feynman-gaps-to-cards').click();
        await expect(page.getByTestId('studio-proposed-deck')).toBeVisible();
        await expect(page.getByTestId('studio-save-single-card')).toHaveCount(1);

        // Clicca la citazione [p. 2] -> chiude la modale e mostra lo spotlight (F-172)
        await page.getByTestId('studio-citation-jump').first().click();
        await expect(page.getByTestId('reader-citation-spotlight')).toBeVisible();
        await expect(page.getByTestId('reader-citation-spotlight')).toContainText('p. 2');

        expect(consoleErrors).toEqual([]);
      } finally {
        await new Promise<void>((resolve) => pdfServer.close(() => resolve()));
      }
    });
  }
});
