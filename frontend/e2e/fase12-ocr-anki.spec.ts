import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

function createSimplePdfBuffer(pageText: string): Buffer {
  const stream = `BT /F1 16 Tf 50 760 Td (${pageText}) Tj ET`;
  const objects: Record<number, string> = {
    1: '<< /Type /Catalog /Pages 2 0 R >>',
    2: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    4: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    5: `<< /Length ${Buffer.byteLength(stream, 'ascii')} >>\nstream\n${stream}\nendstream`,
  };
  let pdf = '%PDF-1.7\n';
  const offsets: number[] = [0];
  for (let i = 1; i <= 5; i++) {
    offsets[i] = Buffer.byteLength(pdf, 'ascii');
    pdf += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'ascii');
  pdf += 'xref\n0 6\n0000000000 65535 f \n';
  for (let i = 1; i <= 5; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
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
      const minSize = el.dataset.inlineTarget === 'true' ? 24 : 43.5;
      if (rect.height < minSize || rect.width < minSize) {
        bad.push(
          `${el.tagName}#${el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 24)} (${Math.round(rect.width)}x${Math.round(rect.height)})`
        );
      }
    }
    return bad;
  });
  expect(undersized).toEqual([]);

  const horizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(horizontalOverflow).toBeLessThanOrEqual(2);
}

test.describe('Fase 12 — OCR PDF Scansionati & Export Anki (Mobile 390px & Desktop 1280px)', () => {
  test('F_120_to_F_124_scannedPdfOcrFlowInDetailAndReaderPlusAnkiExportsWithZeroAxeViolations', async ({
    page,
  }) => {
    const pdfV1 = createSimplePdfBuffer('Dispensa Scansionata Pagina 1');
    const pdfV2 = createSimplePdfBuffer('Testo OCR Estratto Termodinamica');

    const pdfServer = createServer((req: IncomingMessage, res: ServerResponse) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
      res.setHeader('Access-Control-Expose-Headers', 'Accept-Ranges, Content-Length, Content-Range');
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }
      const buf = req.url?.includes('v=2') ? pdfV2 : pdfV1;
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Accept-Ranges', 'bytes');
      const rangeHeader = req.headers.range;
      if (rangeHeader) {
        const m = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
        if (m) {
          const start = Number(m[1]);
          const end = m[2] ? Math.min(Number(m[2]), buf.length - 1) : buf.length - 1;
          res.statusCode = 206;
          res.setHeader('Content-Range', `bytes ${start}-${end}/${buf.length}`);
          res.setHeader('Content-Length', String(end - start + 1));
          res.end(buf.subarray(start, end + 1));
          return;
        }
      }
      res.statusCode = 200;
      res.setHeader('Content-Length', String(buf.length));
      res.end(buf);
    });

    await new Promise<void>((resolve) => pdfServer.listen(0, '127.0.0.1', () => resolve()));
    const serverPort = (pdfServer.address() as AddressInfo).port;
    const docId = 'doc-ocr-f12';
    const tagId = 'tag-fisica-f12';
    const projectId = 'proj-fisica-f12';

    const docState = {
      id: docId,
      title: 'Dispensa Scansionata di Fisica',
      author: 'Prof. Rossi',
      language: 'it',
      originalFormat: 'pdf',
      renderKind: 'pdf',
      category: 'document',
      hasCover: false,
      sizeBytes: pdfV1.length,
      pageCount: 1,
      progress: 0.0,
      status: 'ready',
      error: null,
      ocrStatus: 'recommended' as 'recommended' | 'queued' | 'processing' | 'ready' | 'failed',
      ocrLanguage: null as string | null,
      ocrPagesMissingText: 5,
      ocrPagesDone: 0,
      ocrCancelRequested: false,
      ocrError: null as string | null,
      ocrCompletedAt: null as string | null,
      renderVersion: 1,
      tags: [{ id: tagId, name: 'Fisica' }],
      lastOpenedAt: '2026-11-26T09:00:00Z',
      createdAt: '2026-11-26T09:00:00Z',
    };

    const sampleCard = {
      id: 'card-ocr-f12-1',
      documentId: docId,
      documentTitle: docState.title,
      type: 'qa',
      front: 'Enunciato del secondo principio',
      back: 'L’entropia di un sistema isolato non diminuisce.',
      originQuote: 'Secondo principio della termodinamica',
      locator: { kind: 'pdf', page: 1 },
      locationLabel: 'Pagina 1',
      due: '2026-11-26T00:00:00Z',
      elapsedDays: 0,
      scheduledDays: 0,
      reps: 0,
      lapses: 0,
      state: 'new',
      createdAt: '2026-11-26T09:00:00Z',
      updatedAt: '2026-11-26T09:00:00Z',
    };

    const ocrRequests: Array<Record<string, unknown>> = [];
    let detailPollAfterOcr = 0;

    try {
      await page.route('**/api/v1/**', async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        const path = url.pathname;
        const method = req.method();

        if (path === '/api/v1/me' || path === '/api/v1/auth/me') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id: 'user-f12',
              email: 'fase12@ancora.study',
              displayName: 'Studente Fase 12',
              emailVerified: true,
              locale: 'it',
              role: 'user',
              plan: 'free',
              storageUsedBytes: 1024,
              storageQuotaBytes: 2 * 1024 * 1024 * 1024,
              videoUsedBytes: 0,
              videoQuotaBytes: 5 * 1024 * 1024 * 1024,
              onboardingCompleted: true,
              googleLinked: false,
              createdAt: '2026-11-26T00:00:00Z',
            }),
          });
          return;
        }

        if (path === '/api/v1/settings') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              readerPrefs: { theme: 'light', pdfLayout: 'scrolled' },
              aiResponseLanguage: 'ui',
              translateTo: 'it',
              reminderTime: '20:30',
              reminderPush: false,
              reminderEmail: false,
            }),
          });
          return;
        }

        if (path === `/api/v1/documents/${docId}` && method === 'GET') {
          if (docState.ocrStatus === 'queued') {
            detailPollAfterOcr++;
            if (detailPollAfterOcr === 1) {
              docState.ocrStatus = 'processing';
              docState.ocrPagesDone = 2;
            } else if (detailPollAfterOcr >= 2) {
              docState.ocrStatus = 'ready';
              docState.ocrPagesMissingText = 0;
              docState.ocrPagesDone = 5;
              docState.ocrCompletedAt = '2026-11-26T09:05:00Z';
              docState.renderVersion = 2;
            }
          } else if (docState.ocrStatus === 'processing') {
            detailPollAfterOcr++;
            if (detailPollAfterOcr >= 2) {
              docState.ocrStatus = 'ready';
              docState.ocrPagesMissingText = 0;
              docState.ocrPagesDone = 5;
              docState.ocrCompletedAt = '2026-11-26T09:05:00Z';
              docState.renderVersion = 2;
            }
          }
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(docState),
          });
          return;
        }

        if (path === `/api/v1/documents/${docId}/ocr` && method === 'POST') {
          const body = JSON.parse(req.postData() || '{}') as Record<string, unknown>;
          ocrRequests.push(body);
          docState.ocrStatus = 'queued';
          docState.ocrPagesDone = 0;
          docState.ocrCancelRequested = false;
          docState.ocrLanguage = String(body.language ?? 'ita+eng');
          await route.fulfill({
            status: 202,
            contentType: 'application/json',
            body: JSON.stringify(docState),
          });
          return;
        }

        if (path === `/api/v1/documents/${docId}/ocr` && method === 'DELETE') {
          docState.ocrStatus = 'recommended';
          docState.ocrPagesDone = 0;
          docState.ocrCancelRequested = false;
          detailPollAfterOcr = 0;
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(docState),
          });
          return;
        }

        if (path === `/api/v1/documents/${docId}/content-url`) {
          const v = docState.renderVersion;
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              url: `http://127.0.0.1:${serverPort}/doc.pdf?v=${v}`,
              renderKind: 'pdf',
              originalFormat: 'pdf',
              sizeBytes: v === 2 ? pdfV2.length : pdfV1.length,
              expiresAt: '2099-01-01T00:00:00Z',
            }),
          });
          return;
        }

        if (path === `/api/v1/documents/${docId}/position`) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              documentId: docId,
              locator: { kind: 'pdf', page: 1 },
              progress: 0,
              updatedAt: '2026-11-26T09:00:00Z',
            }),
          });
          return;
        }

        if (path === `/api/v1/documents/${docId}/highlights` || path === `/api/v1/documents/${docId}/notes`) {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
          return;
        }

        if (path === '/api/v1/tags') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify([{ id: tagId, name: 'Fisica', documentCount: 1 }]),
          });
          return;
        }

        if (path === '/api/v1/projects') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify([
              {
                id: projectId,
                title: 'Esame Fisica 1',
                description: null,
                color: 'ink',
                lastActiveDocumentId: docId,
                sources: [],
                createdAt: '2026-11-26T09:00:00Z',
                updatedAt: '2026-11-26T09:00:00Z',
              },
            ]),
          });
          return;
        }

        if (path === '/api/v1/cards') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify([sampleCard]),
          });
          return;
        }

        if (path === '/api/v1/review/stats') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              dueTodayCount: 1,
              totalCardsCount: 1,
              estimatedMinutes: 1,
              dueDocumentCount: 1,
              reviewedLast30Days: 4,
              byDocument: [
                {
                  documentId: docId,
                  title: docState.title,
                  hasCover: false,
                  renderKind: 'pdf',
                  totalCards: 1,
                  dueCards: 1,
                },
              ],
              last30Days: [],
            }),
          });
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

        if (path.endsWith('/studio/artifacts')) {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
          return;
        }

        if (path === '/api/v1/sync/pull') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              serverTime: '2026-11-26T09:00:00Z',
              highlights: [],
              notes: [],
              cards: [sampleCard],
              hasMore: false,
            }),
          });
          return;
        }

        await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
      });

      // 1. Scheda documento scansionato: banner OCR visibile + scelta lingua + avvio OCR + transizione a ready
      await page.goto(`/documents/${docId}`);
      await expect(page.getByTestId('doc-ocr-recommended-banner')).toBeVisible();
      await assertTouchTargetsAndAxe(page);

      await page.getByTestId('doc-ocr-language-select').selectOption('ita+eng');
      await page.getByTestId('doc-ocr-start-btn').click();
      await expect(page.getByTestId('doc-ocr-running-banner')).toBeVisible();
      expect(ocrRequests).toHaveLength(1);
      expect(ocrRequests[0]).toEqual({ language: 'ita+eng', force: false });

      // Il polling porta automaticamente il documento a OCR completato
      await expect(page.getByTestId('doc-ocr-ready-banner')).toBeVisible({ timeout: 8000 });

      // 2. Tab Carte nella scheda libro: link di esportazione Anki (.apkg e .tsv) + axe
      await page.getByRole('tab', { name: /Carte/i }).click();
      await expect(page.getByTestId('doc-export-anki-apkg')).toHaveAttribute(
        'href',
        `/api/v1/cards/export?format=apkg&document=${docId}`
      );
      await expect(page.getByTestId('doc-export-anki-tsv')).toHaveAttribute(
        'href',
        `/api/v1/cards/export?format=tsv&document=${docId}`
      );
      await assertTouchTargetsAndAxe(page);

      // 3. Schermata Studio: export Anki per libreria intera, Progetto e #tag + axe
      await page.goto('/study');
      await expect(page.getByTestId('study-anki-export')).toBeVisible();
      await expect(page.getByTestId('study-export-anki-apkg')).toHaveAttribute(
        'href',
        '/api/v1/cards/export?format=apkg'
      );
      await assertTouchTargetsAndAxe(page);

      await page.getByTestId(`study-project-${projectId}`).click();
      await expect(page.getByTestId('study-export-anki-apkg')).toHaveAttribute(
        'href',
        `/api/v1/cards/export?format=apkg&project=${projectId}`
      );

      await page.getByTestId(`study-tag-${tagId}`).click();
      await expect(page.getByTestId('study-export-anki-tsv')).toHaveAttribute(
        'href',
        `/api/v1/cards/export?format=tsv&tag=${tagId}`
      );

      // 4. Lettore PDF con documento scansionato: selettore lingua balcanico/latino + annulla + riavvio + refresh PDF
      docState.ocrStatus = 'recommended';
      docState.ocrPagesMissingText = 5;
      docState.ocrPagesDone = 0;
      docState.ocrCancelRequested = false;
      docState.renderVersion = 1;
      detailPollAfterOcr = 0;

      await page.goto(`/read/${docId}`);
      await expect(page.getByTestId('reader-ocr-recommended-banner')).toBeVisible({ timeout: 10000 });
      await assertTouchTargetsAndAxe(page);
      await page.getByTestId('reader-ocr-language-select').selectOption('hrv+srp_latn');
      await page.getByTestId('reader-ocr-start-btn').click();
      await expect(page.getByTestId('reader-ocr-running-banner')).toBeVisible();
      await assertTouchTargetsAndAxe(page);

      // Annulla l'OCR dal lettore -> torna al banner recommended senza falso banner refresh
      await page.getByTestId('reader-ocr-cancel-btn').click();
      await expect(page.getByTestId('reader-ocr-recommended-banner')).toBeVisible();
      await expect(page.getByTestId('reader-ocr-ready-banner')).toHaveCount(0);

      // Riavvia con alfabeto latino universale e verifica completamento + refresh PDF
      await page.getByTestId('reader-ocr-language-select').selectOption('script-latn');
      await page.getByTestId('reader-ocr-start-btn').click();
      await expect(page.getByTestId('reader-ocr-running-banner')).toBeVisible();
      await expect(page.getByTestId('reader-ocr-ready-banner')).toBeVisible({ timeout: 12000 });
      await page.getByTestId('reader-ocr-refresh-btn').click();
      await expect(page.getByTestId('reader-ocr-ready-banner')).toHaveCount(0);
    } finally {
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      pdfServer.closeAllConnections();
      await new Promise<void>((resolve) => pdfServer.close(() => resolve()));
    }
  });
});
