import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

/**
 * Crea in memoria un PDF valido a 2 pagine con indice capitoli (Outlines) per testare
 * il lettore a 3 colonne, il selettore del range AI e il salto da citazioni `[p. 2]`.
 */
function createTwoPageAlgorithmsPdfBuffer(): Buffer {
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

test.describe('Fase 9 — Workspace di lettura a 3 colonne e Studio AI (F-100..F-107, NF-30, NF-31, NF-46)', () => {
  test('F_100_to_F_107_NF_46_threeColumnWorkspaceRangeGuardrailsCitationsDeckQuizAndInlineNotebook', async ({
    page,
  }) => {
    const pdfBuf = createTwoPageAlgorithmsPdfBuffer();
    const pdfServer = createServer((req: IncomingMessage, res: ServerResponse) => {
      setCorsHeaders(res);
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Type', 'application/pdf');
      const rangeHeader = req.headers.range;
      if (rangeHeader) {
        const m = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
        if (m?.[1]) {
          const start = Number.parseInt(m[1], 10);
          const end = m[2]
            ? Math.min(pdfBuf.byteLength - 1, Number.parseInt(m[2], 10))
            : pdfBuf.byteLength - 1;
          const slice = pdfBuf.subarray(start, end + 1);
          res.statusCode = 206;
          res.setHeader('Content-Range', `bytes ${start}-${end}/${pdfBuf.byteLength}`);
          res.setHeader('Content-Length', String(slice.byteLength));
          res.end(slice);
          return;
        }
      }
      res.statusCode = 200;
      res.setHeader('Content-Length', String(pdfBuf.byteLength));
      res.end(pdfBuf);
    });

    await new Promise<void>((resolve) => pdfServer.listen(0, '127.0.0.1', () => resolve()));
    const port = (pdfServer.address() as AddressInfo).port;
    const pdfUrl = `http://127.0.0.1:${port}/clrs.pdf`;

    const savedArtifacts: Array<Record<string, unknown>> = [];
    const syncedCards: Array<Record<string, unknown>> = [];
    const notesStore: Array<{
      id: string;
      documentId: string;
      body: string;
      createdAt: string;
      updatedAt: string;
      deletedAt: null;
    }> = [
      {
        id: '00000000-0000-4000-8000-000000000901',
        documentId: 'doc-clrs-f9',
        body: 'Nota iniziale su Insertion Sort',
        createdAt: '2026-11-20T08:00:00Z',
        updatedAt: '2026-11-20T08:00:00Z',
        deletedAt: null,
      },
    ];
    const generatePayloads: Array<{
      kind: string;
      rangeLabel: string;
      rangeText: string;
      options?: Record<string, unknown>;
    }> = [];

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
            headers: { 'Set-Cookie': 'XSRF-TOKEN=e2e-f9; Path=/' },
            body: JSON.stringify({ token: 'e2e-f9' }),
          });
          return;
        }
        if (path === '/api/v1/me') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id: '00000000-0000-4000-8000-000000000099',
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
              createdAt: '2026-11-20T08:00:00Z',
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
                theme: 'light',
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
                  verifiedAt: '2026-11-20T08:00:00Z',
                  updatedAt: '2026-11-20T08:00:00Z',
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
        if (path === '/api/v1/documents/doc-clrs-f9') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id: 'doc-clrs-f9',
              title: 'Introduction to Algorithms',
              author: 'Cormen, Leiserson, Rivest, Stein',
              language: 'en',
              originalFormat: 'pdf',
              renderKind: 'pdf',
              sizeBytes: pdfBuf.byteLength,
              pageCount: 60,
              status: 'ready',
              progress: 0,
              tags: [],
              createdAt: '2026-11-20T08:00:00Z',
            }),
          });
          return;
        }
        if (path === '/api/v1/documents/doc-clrs-f9/content-url') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              url: pdfUrl,
              expiresInSeconds: 300,
              renderKind: 'pdf',
              sizeBytes: pdfBuf.byteLength,
            }),
          });
          return;
        }
        if (path === '/api/v1/documents/doc-clrs-f9/position') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              documentId: 'doc-clrs-f9',
              locator: { kind: 'pdf', page: 1 },
              progress: 0.02,
              updatedAt: '2026-11-20T08:00:00Z',
            }),
          });
          return;
        }
        if (path === '/api/v1/documents/doc-clrs-f9/highlights') {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
          return;
        }
        if (path === '/api/v1/documents/doc-clrs-f9/notes') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(notesStore),
          });
          return;
        }
        if (path === '/api/v1/cards' && method === 'GET') {
          const mappedCards = syncedCards.map((c, idx) => ({
            id: String(c.id ?? `synced-card-${idx + 1}`),
            documentId: 'doc-clrs-f9',
            documentTitle: 'Introduction to Algorithms',
            type: c.type ?? 'qa',
            front: c.front ?? '',
            back: c.back ?? '',
            originQuote: c.originQuote ?? null,
            locator: c.locator ?? { kind: 'pdf', page: 2, quote: { prefix: '', exact: '', suffix: '' }, rects: [] },
            locationLabel: 'Pag. 2',
            due: '2026-11-21T08:00:00Z',
            elapsedDays: 0,
            scheduledDays: 1,
            reps: 0,
            lapses: 0,
            state: 'new',
            createdAt: '2026-11-20T09:00:00Z',
            updatedAt: '2026-11-20T09:00:00Z',
          }));
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(mappedCards),
          });
          return;
        }
        if (path === '/api/v1/sync' && method === 'POST') {
          const payload = JSON.parse(req.postData() ?? '{"operations":[]}') as {
            operations: Array<{
              opId?: string;
              entity: string;
              action: string;
              entityId: string;
              payload?: Record<string, unknown>;
            }>;
          };
          for (const op of payload.operations) {
            if (op.entity === 'card' && op.action === 'upsert' && op.payload) {
              const idx = syncedCards.findIndex((c) => c.id === op.entityId);
              const nextCard = { id: op.entityId, ...op.payload };
              if (idx >= 0) {
                syncedCards[idx] = nextCard;
              } else {
                syncedCards.push(nextCard);
              }
            }
            if (op.entity === 'note' && op.action === 'upsert' && op.payload) {
              const existing = notesStore.find((n) => n.id === op.entityId);
              if (existing) {
                existing.body = String(op.payload.body ?? '');
              } else {
                notesStore.unshift({
                  id: op.entityId,
                  documentId: 'doc-clrs-f9',
                  body: String(op.payload.body ?? ''),
                  createdAt: '2026-11-20T09:05:00Z',
                  updatedAt: '2026-11-20T09:05:00Z',
                  deletedAt: null,
                });
              }
            }
          }
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              appliedOpIds: payload.operations.map((o) => o.opId).filter(Boolean),
              highlights: [],
              notes: notesStore,
              positions: [],
              cards: [],
              serverTime: new Date().toISOString(),
            }),
          });
          return;
        }
        if (path === '/api/v1/sync' && method === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              highlights: [],
              notes: notesStore,
              cards: [],
              serverTime: new Date().toISOString(),
            }),
          });
          return;
        }
        if (path === '/api/v1/documents/doc-clrs-f9/studio/artifacts' && method === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(savedArtifacts),
          });
          return;
        }
        if (path === '/api/v1/documents/doc-clrs-f9/studio/generate' && method === 'POST') {
          await new Promise((r) => setTimeout(r, 120));
          const reqJson = JSON.parse(req.postData() ?? '{}') as {
            kind: string;
            rangeLabel: string;
            rangeText: string;
          };
          generatePayloads.push(reqJson);

          if (reqJson.kind === 'flashcards') {
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({
                kind: 'flashcards',
                artifact: null,
                proposedCards: [
                  {
                    type: 'qa',
                    front: 'Qual è il costo di Merge Sort nel caso peggiore?',
                    back: 'O(n log n)',
                    citation: '[p. 2]',
                  },
                ],
                provider: 'openrouter',
                model: 'openai/gpt-4o-mini',
                responseLanguage: 'it',
                wordCount: 18,
                inputTokens: 90,
                outputTokens: 45,
              }),
            });
            return;
          }

          const artifact =
            reqJson.kind === 'summary'
              ? {
                  id: 'art-e2e-sum',
                  documentId: 'doc-clrs-f9',
                  kind: 'summary',
                  title: 'Sintesi Divide et Impera',
                  rangeMode: 'range',
                  rangeLabel: reqJson.rangeLabel,
                  rangeStart: 1,
                  rangeEnd: 2,
                  payload: {
                    title: 'Sintesi Divide et Impera',
                    overview: 'Dal confronto tra Insertion Sort [p. 1] e Merge Sort [p. 2].',
                    keyPoints: [
                      {
                        heading: 'Merge Sort ricorsivo',
                        detail: 'Raggiunge complessità O(n log n)',
                        citation: '[p. 2]',
                      },
                    ],
                    keyTerms: [],
                  },
                  provider: 'openrouter',
                  model: 'openai/gpt-4o-mini',
                  wordCount: 18,
                  inputTokens: 100,
                  outputTokens: 60,
                  createdAt: '2026-11-20T09:00:00Z',
                }
              : reqJson.kind === 'mindmap'
                ? {
                    id: 'art-e2e-map',
                    documentId: 'doc-clrs-f9',
                    kind: 'mindmap',
                    title: 'Mappa Algoritmi di Ordinamento',
                    rangeMode: 'range',
                    rangeLabel: reqJson.rangeLabel,
                    rangeStart: 1,
                    rangeEnd: 2,
                    payload: {
                      rootLabel: 'Algoritmi di Ordinamento',
                      branches: [
                        {
                          id: 'b1',
                          label: 'Divide et Impera',
                          summary: 'Partizione ricorsiva',
                          citation: '[p. 2]',
                          children: [
                            {
                              id: 'b1-1',
                              label: 'Merge',
                              detail: 'Unione ordinata lineare',
                              citation: '[p. 2]',
                            },
                          ],
                        },
                      ],
                    },
                    provider: 'openrouter',
                    model: 'openai/gpt-4o-mini',
                    wordCount: 18,
                    inputTokens: 110,
                    outputTokens: 70,
                    createdAt: '2026-11-20T09:01:00Z',
                  }
                : {
                    id: 'art-e2e-quiz',
                    documentId: 'doc-clrs-f9',
                    kind: 'quiz',
                    title: 'Quiz su Insertion e Merge Sort',
                    rangeMode: 'range',
                    rangeLabel: reqJson.rangeLabel,
                    rangeStart: 1,
                    rangeEnd: 2,
                    payload: {
                      title: 'Quiz su Insertion e Merge Sort',
                      questions: [
                        {
                          id: 'q1',
                          question: 'Quale algoritmo usa Divide et Impera?',
                          options: ['Bubble Sort', 'Merge Sort', 'Selection Sort', 'Linear Search'],
                          correctIndex: 1,
                          explanation: 'Merge Sort divide a metà e combina in tempo lineare.',
                          citation: '[p. 2]',
                        },
                      ],
                    },
                    provider: 'openrouter',
                    model: 'openai/gpt-4o-mini',
                    wordCount: 18,
                    inputTokens: 105,
                    outputTokens: 65,
                    createdAt: '2026-11-20T09:02:00Z',
                  };

          savedArtifacts.unshift(artifact);
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              kind: reqJson.kind,
              artifact,
              proposedCards: [],
              provider: 'openrouter',
              model: 'openai/gpt-4o-mini',
              responseLanguage: 'it',
              wordCount: 18,
              inputTokens: 100,
              outputTokens: 60,
            }),
          });
          return;
        }

        if (path === '/api/v1/ai/actions' && method === 'POST') {
          const reqBody = JSON.parse(req.postData() ?? '{}') as {
            imageDataUrl?: string;
            question?: string;
          };
          const sse = [
            'event:meta\ndata:{"requestId":"e2e-snip-1","action":"ask","provider":"openrouter","providerLabel":"OpenRouter","model":"openai/gpt-4o-mini","responseLanguage":"it","passageUsed":"[Ritaglio visivo [p. 2]]","chunkCount":1}\n\n',
            `event:delta\ndata:${JSON.stringify({
              delta: reqBody.imageDataUrl
                ? 'Formula decifrata passo-passo con coda **$Q[1 : n]$** e attributo **$Q.\\text{size}$**:\n\n$$T(n) = 2T(n/2) + \\Theta(n)$$\n\ncon complessità $O(n \\log n)$.'
                : 'Risposta contestuale del Tutor.',
            })}\n\n`,
            'event:done\ndata:{"requestId":"e2e-snip-1","inputTokens":800,"outputTokens":45,"status":"succeeded"}\n\n',
          ].join('');
          await route.fulfill({
            status: 200,
            contentType: 'text/event-stream',
            body: sse,
          });
          return;
        }

        await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
      });

      await page.goto('/read/doc-clrs-f9');
      await expect(page.getByTestId('pdf-reader-viewport')).toHaveAttribute(
        'data-first-page-ready',
        'true',
        { timeout: 10_000 }
      );

      const isDesktop = (page.viewportSize()?.width ?? 1280) >= 1024;

      if (isDesktop) {
        // F-100: su desktop le 3 colonne sono visibili subito senza alcun dialog modale
        await expect(page.getByTestId('reader-left-column')).toBeVisible();
        await expect(page.getByTestId('ai-desktop-sidebar')).toBeVisible();
        await expect(page.locator('[role="dialog"]')).toHaveCount(0);

        // Iterazione 9.3: niente specchietto ambito ridondante nel tab Studio; Pagina corrente sblocca i 4 generatori
        await expect(page.getByTestId('studio-range-selector')).toHaveCount(0);
        await expect(page.getByTestId('studio-gen-summary')).toBeEnabled();

        // Il pulsante Indice e il pulsante AI in alto funzionano entrambi come veri toggle apri/chiudi
        await page.getByRole('button', { name: 'Indice', exact: true }).click();
        await expect(page.getByTestId('reader-left-column')).toHaveCount(0);
        await page.getByRole('button', { name: 'Indice', exact: true }).click();
        await expect(page.getByTestId('reader-left-column')).toBeVisible();

        await page.getByTestId('reader-ai-button').click();
        await expect(page.getByTestId('ai-desktop-sidebar')).toHaveCount(0);
        await page.getByTestId('reader-ai-button').click();
        await expect(page.getByTestId('ai-desktop-sidebar')).toBeVisible();

        // Popup centrato ⚙️ Impostazioni Studio AI (modello, provider e lingua risposta)
        await expect(page.getByTestId('studio-ai-settings-modal')).toHaveCount(0);
        await page.getByTestId('studio-ai-settings-toggle').click();
        await expect(page.getByTestId('studio-ai-settings-modal')).toBeVisible();
        await assertTouchTargetsAndAxe(page);
        await page.getByRole('button', { name: 'Fatto' }).click();
        await expect(page.getByTestId('studio-ai-settings-modal')).toHaveCount(0);

        // Popover Aa leggero ancorato senza velo modale
        await page.getByRole('button', { name: 'Impostazioni del testo' }).click();
        await expect(page.getByTestId('reader-aa-popover')).toBeVisible();
        await expect(page.locator('[role="dialog"]')).toHaveCount(0);
        await assertTouchTargetsAndAxe(page);
        await page.getByRole('button', { name: 'Chiudi' }).click();
        await expect(page.getByTestId('reader-aa-popover')).toHaveCount(0);

        // Pre-imposta il range dallo Studio cliccando la scintilla sul Capitolo 1 dell'indice
        const activeTocPage1 = page.locator(
          '[data-testid="reader-left-column"] [data-toc-active="true"]'
        );
        await expect(activeTocPage1).toHaveCount(1);
        await expect(activeTocPage1).toHaveAttribute('aria-current', 'location');
        await expect(activeTocPage1).toContainText('1. Insertion Sort');
        await expect(page.getByTestId('toc-use-range-0')).toBeVisible();
        await page.getByTestId('toc-use-range-0').click();
        await expect(page.getByTestId('studio-active-scope-chip')).toContainText(
          '1. Insertion Sort'
        );
      } else {
        // Su smartphone (< 1024 px) apre il foglio dal basso Studio AI
        await assertTouchTargetsAndAxe(page);
        await page.getByTestId('reader-ai-button').click();
        await expect(page.getByTestId('studio-range-selector')).toHaveCount(0);
      }

      // F-101, NF-46 & F-102: apre Modale Configurazione Riassunto, verifica guardrail > 25 pagine e avvia in background!
      await page.getByTestId('studio-gen-summary').click();
      await expect(page.getByTestId('studio-tool-config-modal')).toBeVisible();
      await page.getByRole('button', { name: 'Intervallo' }).click();
      await page.getByTestId('studio-modal-range-to').fill('40');
      await expect(page.getByTestId('studio-range-guardrail')).toBeVisible();
      await expect(page.getByTestId('studio-tool-confirm-generate')).toBeDisabled();

      // Imposta intervallo valido Pag. 1–2, sceglie taglio Formule + Focus e avvia generazione stile NotebookLM
      await page.getByTestId('studio-modal-range-from').fill('1');
      await page.getByTestId('studio-modal-range-to').fill('2');
      await expect(page.getByTestId('studio-tool-confirm-generate')).toBeEnabled();
      await page.getByTestId('studio-opt-summary-formulas').click();
      await page
        .getByTestId('studio-tool-focus-input')
        .fill('Concentrati su Merge Sort e caso peggiore');
      await assertTouchTargetsAndAxe(page);
      await page.getByTestId('studio-tool-confirm-generate').click();

      // Stile NotebookLM: il modale si chiude subito, l'elemento lavora in Materiali generati e NON apre il viewer da solo!
      await expect(page.getByTestId('studio-tool-config-modal')).toHaveCount(0);
      await expect(page.getByTestId('studio-generating-item')).toBeVisible();
      await expect(page.getByTestId('studio-viewer-modal')).toHaveCount(0);

      // Quando termina diventa cliccabile in Materiali generati (ancora chiuso finché non si clicca!)
      await expect(page.getByTestId('studio-artifact-card')).toBeVisible();
      await expect(page.getByTestId('studio-generating-item')).toHaveCount(0);
      await expect(page.getByTestId('studio-viewer-modal')).toHaveCount(0);
      await assertTouchTargetsAndAxe(page);

      await page.getByTestId('studio-open-artifact-modal').first().click();
      await expect(page.getByTestId('studio-viewer-modal')).toBeVisible();
      await expect(page.getByTestId('studio-summary-view')).toContainText('Merge Sort ricorsivo');
      await assertTouchTargetsAndAxe(page);
      expect(generatePayloads[0]?.rangeText).toContain('[p. 1]');
      expect(generatePayloads[0]?.rangeText).toContain('[p. 2]');
      expect(generatePayloads[0]?.options?.summaryStyle).toBe('formulas');
      expect(generatePayloads[0]?.options?.focusPrompt).toBe(
        'Concentrati su Merge Sort e caso peggiore'
      );

      await page.getByTestId('studio-citation-jump').first().click();
      await expect(page.getByTestId('studio-viewer-modal')).toHaveCount(0);
      await expect(page.getByTestId('pdf-reader-viewport')).toHaveAttribute(
        'aria-label',
        /Pagina 2 di 2/
      );

      if (!isDesktop) {
        await page.getByTestId('reader-ai-button').click();
      }

      // F-103: clicca Mappa -> genera in background, poi clicca l'elemento pronto per aprirlo nella modale ampia
      await page.getByTestId('studio-gen-mindmap').click();
      await expect(page.getByTestId('studio-tool-config-modal')).toBeVisible();
      await page.getByTestId('studio-tool-confirm-generate').click();
      await expect(page.getByTestId('studio-tool-config-modal')).toHaveCount(0);
      await expect(page.getByTestId('studio-open-artifact-modal')).toHaveCount(2);
      await expect(page.getByTestId('studio-viewer-modal')).toHaveCount(0);

      await page.getByTestId('studio-open-artifact-modal').first().click();
      await expect(page.getByTestId('studio-viewer-modal')).toBeVisible();
      await expect(page.getByTestId('studio-mindmap-view')).toContainText(
        'Algoritmi di Ordinamento'
      );
      await assertTouchTargetsAndAxe(page);
      await page.getByRole('button', { name: 'Chiudi vista Studio' }).click();
      await expect(page.getByTestId('studio-viewer-modal')).toHaveCount(0);

      // F-104: clicca Mazzo Carte -> genera in background in Materiali generati, clicca per aprire e salva tutte!
      await page.getByTestId('studio-gen-flashcards').click();
      await expect(page.getByTestId('studio-tool-config-modal')).toBeVisible();
      await page.getByTestId('studio-opt-cards-count-12').click();
      await page.getByTestId('studio-opt-cards-format-qa').click();
      await page.getByTestId('studio-tool-confirm-generate').click();
      await expect(page.getByTestId('studio-tool-config-modal')).toHaveCount(0);
      await expect(page.getByTestId('studio-deck-summary-row')).toBeVisible();
      await expect(page.getByTestId('studio-viewer-modal')).toHaveCount(0);

      await page.getByTestId('studio-open-deck-modal').click();
      await expect(page.getByTestId('studio-proposed-deck')).toBeVisible();
      await page.getByTestId('studio-save-all-cards').click();
      await expect(page.getByTestId('studio-viewer-modal')).toHaveCount(0);
      await expect.poll(() => syncedCards.length).toBe(1);
      // 1A: zero duplicazioni -> in Studio NON c'è più studio-saved-cards-row, le carte salvate vivono in Quaderno
      await expect(page.getByTestId('studio-saved-cards-row')).toHaveCount(0);

      // F-105: clicca Mini-Quiz -> genera in background, clicca per aprirlo, sbaglia risposta e trasforma in flashcard
      await page.getByTestId('studio-gen-quiz').click();
      await expect(page.getByTestId('studio-tool-config-modal')).toBeVisible();
      await page.getByTestId('studio-opt-quiz-diff-exam').click();
      await page.getByTestId('studio-tool-confirm-generate').click();
      await expect(page.getByTestId('studio-tool-config-modal')).toHaveCount(0);
      await expect(page.getByTestId('studio-open-artifact-modal')).toHaveCount(3);
      await page.getByTestId('studio-open-artifact-modal').first().click();

      await expect(page.getByTestId('studio-quiz-view')).toBeVisible();
      await page.getByTestId('quiz-option-0-0').click();
      await page.getByTestId('studio-quiz-mistakes-to-cards').click();
      await expect(page.getByTestId('studio-proposed-deck')).toBeVisible();
      await expect(page.getByLabel('Fronte 1')).toHaveValue(
        'Quale algoritmo usa Divide et Impera?'
      );
      await page.getByRole('button', { name: 'Chiudi vista Studio' }).click();
      await expect(page.getByTestId('studio-deck-summary-row')).toBeVisible();

      // Verifica che l'altezza del footer resti identica al pixel passando da Studio a Tutor e a Quaderno!
      const footerBefore = await page
        .getByTestId('reader-footer')
        .evaluate((el) => Math.round(el.getBoundingClientRect().height));

      // F-108 / ADR 0017: Snipping Tool persistente in 2 tempi (Disegna -> Regola maniglie 44px -> Conferma)
      // -> allegato dentro il composer in basso + chip Traduci/Formula + auto-consumo + Riusa immagine + KaTeX!
      if (!isDesktop) {
        await page.getByRole('button', { name: 'Chiudi il pannello AI' }).click();
      }
      await page.getByTestId('reader-snip-button').click();
      await expect(page.getByTestId('pdf-snipping-overlay')).toBeVisible();
      const overlayBox = await page.getByTestId('pdf-snipping-overlay').boundingBox();
      expect(overlayBox).not.toBeNull();
      if (overlayBox) {
        const sx = Math.round(overlayBox.x + overlayBox.width * 0.25);
        const sy = Math.round(overlayBox.y + overlayBox.height * 0.22);
        await page.mouse.move(sx, sy);
        await page.mouse.down();
        await page.mouse.move(sx + 150, sy + 90, { steps: 4 });
        await page.mouse.up();
      }
      // Il riquadro resta a schermo con maniglie 44x44 px e barra azioni prima di confermare
      await expect(page.getByTestId('pdf-snip-selection-box')).toBeVisible();
      await expect(page.getByTestId('pdf-snip-handle-se')).toBeVisible();
      await expect(page.getByTestId('pdf-snip-confirm')).toBeVisible();
      await assertTouchTargetsAndAxe(page);

      await page.getByTestId('pdf-snip-confirm').click();
      await expect(page.getByTestId('tutor-snip-preview')).toBeVisible();
      await expect(page.getByTestId('tutor-snip-action-translate')).toBeVisible();

      // Pillola Contesto interattiva nel Tutor (stile NotebookLM) + ponte diretto dall'Indice su desktop
      await expect(page.getByTestId('tutor-start-snip-button')).toHaveCount(0);
      await expect(page.getByTestId('tutor-composer-snip')).toBeVisible();
      await expect(page.getByTestId('tutor-context-pill')).toBeVisible();
      await page.getByTestId('tutor-context-pill').click();
      await expect(page.getByTestId('tutor-context-drawer')).toBeVisible();
      await assertTouchTargetsAndAxe(page);
      await page.getByTestId('tutor-mode-range').click();
      await page.getByTestId('tutor-range-from').fill('1');
      await page.getByTestId('tutor-range-to').fill('2');
      await expect(page.getByTestId('tutor-context-pill')).toContainText('Pag. 1–2');
      await page.getByTestId('tutor-context-pill').click();
      await expect(page.getByTestId('tutor-context-drawer')).toHaveCount(0);

      if (isDesktop) {
        // Verifica evidenziazione voce corrente nell'Indice (F-20, NF-31) dopo il salto a pagina 2
        const activeTocPage2 = page.locator(
          '[data-testid="reader-left-column"] [data-toc-active="true"]'
        );
        await expect(activeTocPage2).toHaveCount(1);
        await expect(activeTocPage2).toHaveAttribute('aria-current', 'location');
        await expect(activeTocPage2).toContainText('2. Divide et Impera');

        // Cliccando ✨ sull'Indice mentre si è già in Tutor aggiorna direttamente il Contesto Tutor senza uscire dalla tab!
        await page.getByTestId('toc-use-range-1').click();
        await expect(page.getByTestId('studio-tab-tutor')).toHaveAttribute('aria-selected', 'true');
        await expect(page.getByTestId('tutor-context-pill')).toContainText('2. Divide et Impera');
      }

      const mathActionBtn = page.getByTestId('tutor-snip-action-math');
      await expect(mathActionBtn).toBeVisible();
      await expect(mathActionBtn).toHaveAttribute('aria-pressed', 'false');
      await expect(page.getByTestId('ai-send-question')).toBeDisabled();
      await assertTouchTargetsAndAxe(page);

      // Cliccare il chip compila la textarea del composer senza inviare subito la richiesta
      await mathActionBtn.click();
      await expect(mathActionBtn).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByTestId('ai-send-question')).toBeEnabled();
      await expect(page.getByTestId('rendered-math-block')).toHaveCount(0);

      // L'invio auto-consuma il ritaglio dal composer, lo mostra nella bolla e renderizza KaTeX!
      await page.getByTestId('ai-send-question').click();
      await expect(page.getByTestId('tutor-snip-preview')).toHaveCount(0);
      await expect(page.getByTestId('tutor-active-bubble-snip')).toBeVisible();
      await expect(page.getByTestId('rendered-math-block')).toBeVisible();
      await expect(page.getByTestId('rendered-math-inline')).toHaveCount(3);
      await expect(page.getByTestId('ai-stream-output')).not.toContainText('$Q[1 : n]$');
      await expect(page.getByTestId('ai-stream-output')).not.toContainText('$Q.\\text{size}$');
      await expect(page.getByTestId('tutor-reuse-snip-button')).toBeVisible();
      await assertTouchTargetsAndAxe(page);

      // F-107: nel Quaderno vede la flashcard salvata, crea una nota contestuale a Pagina 2, modifica inline e footer invariato
      await page.getByTestId('studio-tab-notebook').click();
      await expect(page.getByTestId('studio-notebook-view')).toBeVisible();
      const footerOnNotebook = await page
        .getByTestId('reader-footer')
        .evaluate((el) => Math.round(el.getBoundingClientRect().height));
      expect(footerOnNotebook).toBe(footerBefore);
      await expect(page.getByTestId('notebook-card-item')).toBeVisible();

      await page.getByTestId('notebook-edit-note-button').click();
      await page
        .getByTestId('notebook-edit-note-textarea')
        .fill('Nota aggiornata inline su Divide et Impera');
      await page.getByTestId('notebook-save-note-edit').click();
      await expect(page.getByTestId('studio-notebook-view')).toContainText(
        'Nota aggiornata inline su Divide et Impera'
      );

      await page.getByTestId('notebook-free-note-input').fill('Appunto legato a pagina 2');
      await page.getByRole('button', { name: 'Aggiungi nota' }).click();
      await expect(page.getByTestId('notebook-note-page-badge')).toContainText('p. 2');

      await assertTouchTargetsAndAxe(page);
    } finally {
      await new Promise<void>((resolve) => pdfServer.close(() => resolve()));
    }
  });
});
