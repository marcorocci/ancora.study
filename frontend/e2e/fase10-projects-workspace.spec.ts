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
      // I controlli inline impilati su due righe nell'header desktop (es. titolo progetto sopra sottotitolo libro)
      // usano il minimo WCAG 2.2 AA (24×24 px) così il loro hitbox non deborda mai sul sottotitolo sottostante;
      // tutti i pulsanti di barra e mobile rispettano rigorosamente >= 44×44 px (NF-30).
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
}

test.describe('Fase 10 — Progetti di Studio Multi-Sorgente (F-110..F-116, NF-30, NF-31, NF-46)', () => {
  test('F_110_to_F_116_createProjectSwitchSourcesWithoutUnmountingRightPanelCrossSourceCitationJumpUnifiedNotebookAndStudyFilter', async ({
    page,
  }, testInfo) => {
    const cormenPdf = createTwoPagePdfBuffer(
      'Cormen Pagina 1 Alberi Rosso-Neri',
      'Cormen Pagina 2 Cammini Minimi Dijkstra'
    );
    const slidesPdf = createTwoPagePdfBuffer(
      'Slide Pagina 1 Grafi Orientati',
      'Slide Pagina 2 Coda di Priorita Heap Binario'
    );

    const pdfServer = createServer((req: IncomingMessage, res: ServerResponse) => {
      setCorsHeaders(res);
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }
      const buf = req.url?.includes('slides') ? slidesPdf : cormenPdf;
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Type', 'application/pdf');
      const rangeHeader = req.headers.range;
      if (rangeHeader) {
        const m = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
        if (m?.[1]) {
          const start = Number.parseInt(m[1], 10);
          const end = m[2]
            ? Math.min(buf.byteLength - 1, Number.parseInt(m[2], 10))
            : buf.byteLength - 1;
          const slice = buf.subarray(start, end + 1);
          res.statusCode = 206;
          res.setHeader('Content-Range', `bytes ${start}-${end}/${buf.byteLength}`);
          res.setHeader('Content-Length', String(slice.byteLength));
          res.end(slice);
          return;
        }
      }
      res.statusCode = 200;
      res.setHeader('Content-Length', String(buf.byteLength));
      res.end(buf);
    });

    await new Promise<void>((resolve) => pdfServer.listen(0, '127.0.0.1', () => resolve()));
    const port = (pdfServer.address() as AddressInfo).port;
    const cormenUrl = `http://127.0.0.1:${port}/cormen.pdf`;
    const slidesUrl = `http://127.0.0.1:${port}/slides.pdf`;

    const docs = [
      {
        id: 'doc-cormen-f10',
        title: 'Introduction to Algorithms',
        author: 'Cormen et al.',
        language: 'en',
        originalFormat: 'pdf',
        renderKind: 'pdf',
        status: 'ready',
        sizeBytes: cormenPdf.byteLength,
        pageCount: 2,
        hasCover: false,
        readingProgress: 0.5,
        tags: [{ id: 'tag-algo', name: 'algoritmi' }],
        createdAt: '2026-11-21T08:00:00Z',
        updatedAt: '2026-11-21T08:00:00Z',
      },
      {
        id: 'doc-slides-f10',
        title: 'Slide Corso Algoritmi',
        author: 'Prof. Rossi',
        language: 'it',
        originalFormat: 'pdf',
        renderKind: 'pdf',
        status: 'ready',
        sizeBytes: slidesPdf.byteLength,
        pageCount: 2,
        hasCover: false,
        readingProgress: 0.5,
        tags: [{ id: 'tag-algo', name: 'algoritmi' }],
        createdAt: '2026-11-21T08:05:00Z',
        updatedAt: '2026-11-21T08:05:00Z',
      },
    ];

    interface MockSource {
      documentId: string;
      title: string;
      author: string | null;
      language: string | null;
      originalFormat: string;
      renderKind: 'pdf';
      status: 'ready';
      pageCount: number;
      durationMs: null;
      hasCover: boolean;
      position: number;
      aiEnabled: boolean;
      readingProgress: number;
      addedAt: string;
    }

    interface MockProject {
      id: string;
      title: string;
      description: string | null;
      color: 'ink' | 'amber' | 'green' | 'blue' | 'pink';
      lastActiveDocumentId: string | null;
      sourceCount: number;
      aiEnabledCount: number;
      sources: MockSource[];
      createdAt: string;
      updatedAt: string;
    }

    const projectsStore: MockProject[] = [];
    const projectArtifacts: Array<Record<string, unknown>> = [];
    const projectNotes: Array<Record<string, unknown>> = [];
    const aiActionBodies: Array<Record<string, unknown>> = [];

    const projectCards = [
      {
        id: 'card-slide-f10',
        documentId: 'doc-slides-f10',
        documentTitle: 'Slide Corso Algoritmi',
        highlightId: null,
        type: 'qa',
        front: 'Complessità estrazione minimo in heap binario',
        back: 'O(log n)',
        originQuote: 'Heap binario [p. 2]',
        locator: {
          kind: 'pdf',
          page: 2,
          quote: { prefix: '', exact: 'Heap binario', suffix: '' },
          rects: [],
        },
        locationLabel: 'Pagina 2',
        dueAt: '2026-11-21T07:00:00Z',
        stability: 1.5,
        difficulty: 5.0,
        reps: 1,
        lapses: 0,
        state: 'review',
        lastReviewedAt: '2026-11-20T07:00:00Z',
        createdAt: '2026-11-20T07:00:00Z',
        updatedAt: '2026-11-20T07:00:00Z',
        deletedAt: null,
      },
    ];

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
            headers: { 'Set-Cookie': 'XSRF-TOKEN=e2e-f10; Path=/' },
            body: JSON.stringify({ token: 'e2e-f10' }),
          });
          return;
        }

        if (path === '/api/v1/me' || path === '/api/v1/auth/me') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id: '00000000-0000-4000-8000-000000000110',
              email: 'marco@ancora.study',
              displayName: 'Marco',
              locale: 'it',
              role: 'user',
              plan: 'free',
              storageUsedBytes: cormenPdf.byteLength + slidesPdf.byteLength,
              storageQuotaBytes: 2147483648,
              videoUsedBytes: 0,
              videoQuotaBytes: 5368709120,
              onboardingCompleted: true,
              emailVerified: true,
              googleLinked: false,
              createdAt: '2026-11-21T08:00:00Z',
            }),
          });
          return;
        }

        if (path === '/api/v1/settings') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              translateTo: 'it',
              aiResponseLanguage: 'ui',
              onboardingCompleted: true,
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
                  last4: '7788',
                  verifiedAt: '2026-11-21T08:00:00Z',
                  updatedAt: '2026-11-21T08:00:00Z',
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

        if (path === '/api/v1/tags') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify([{ id: 'tag-algo', name: 'algoritmi', documentCount: 2 }]),
          });
          return;
        }

        if (path === '/api/v1/documents' && method === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ items: docs, totalCount: docs.length }),
          });
          return;
        }

        if (path === '/api/v1/projects' && method === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(projectsStore),
          });
          return;
        }

        if (path === '/api/v1/projects' && method === 'POST') {
          const payload = req.postDataJSON() as {
            title: string;
            description?: string;
            color?: MockProject['color'];
            documentIds?: string[];
          };
          const selectedDocs = (payload.documentIds ?? [])
            .map((did) => docs.find((d) => d.id === did))
            .filter(Boolean) as typeof docs;
          const sources: MockSource[] = selectedDocs.map((d, idx) => ({
            documentId: d.id,
            title: d.title,
            author: d.author,
            language: d.language,
            originalFormat: 'pdf',
            renderKind: 'pdf',
            status: 'ready',
            pageCount: d.pageCount,
            durationMs: null,
            hasCover: false,
            position: idx,
            aiEnabled: true,
            readingProgress: d.readingProgress,
            addedAt: '2026-11-21T09:00:00Z',
          }));
          const created: MockProject = {
            id: 'proj-algo-f10',
            title: payload.title,
            description: payload.description ?? null,
            color: payload.color ?? 'ink',
            lastActiveDocumentId: sources[0]?.documentId ?? null,
            sourceCount: sources.length,
            aiEnabledCount: sources.length,
            sources,
            createdAt: '2026-11-21T09:00:00Z',
            updatedAt: '2026-11-21T09:00:00Z',
          };
          projectsStore.splice(0, projectsStore.length, created);
          await route.fulfill({
            status: 201,
            contentType: 'application/json',
            body: JSON.stringify(created),
          });
          return;
        }

        if (path === '/api/v1/projects/proj-algo-f10' && method === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(projectsStore[0]),
          });
          return;
        }

        if (path === '/api/v1/projects/proj-algo-f10' && method === 'PATCH') {
          const patch = req.postDataJSON() as {
            title?: string;
            description?: string;
            clearDescription?: boolean;
            color?: MockProject['color'];
          };
          const proj = projectsStore[0]!;
          if (patch.title) {
            proj.title = patch.title;
          }
          if (patch.clearDescription) {
            proj.description = null;
          } else if (typeof patch.description === 'string') {
            proj.description = patch.description;
          }
          if (patch.color) {
            proj.color = patch.color;
          }
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(proj),
          });
          return;
        }

        const sourcePatchMatch = /^\/api\/v1\/projects\/proj-algo-f10\/sources\/([^/]+)$/.exec(
          path
        );
        if (sourcePatchMatch?.[1] && method === 'PATCH') {
          const targetDocId = decodeURIComponent(sourcePatchMatch[1]);
          const body = req.postDataJSON() as { aiEnabled?: boolean; markActive?: boolean };
          const proj = projectsStore[0]!;
          if (typeof body.aiEnabled === 'boolean') {
            proj.sources = proj.sources.map((s) =>
              s.documentId === targetDocId ? { ...s, aiEnabled: body.aiEnabled! } : s
            );
            proj.aiEnabledCount = proj.sources.filter((s) => s.aiEnabled).length;
          }
          if (body.markActive) {
            proj.lastActiveDocumentId = targetDocId;
          }
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(proj),
          });
          return;
        }

        if (path === '/api/v1/projects/proj-algo-f10/notebook' && method === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              projectId: 'proj-algo-f10',
              highlights: [
                {
                  id: 'hl-slide-p2',
                  documentId: 'doc-slides-f10',
                  documentTitle: 'Slide Corso Algoritmi',
                  renderKind: 'pdf',
                  color: 'yellow',
                  locator: {
                    kind: 'pdf',
                    page: 2,
                    quote: { prefix: '', exact: 'Heap Binario', suffix: '' },
                  },
                  quote: 'Coda di Priorità con Heap Binario',
                  note: null,
                  createdAt: '2026-11-21T09:05:00Z',
                  updatedAt: '2026-11-21T09:05:00Z',
                },
              ],
              cards: projectCards,
              notes: projectNotes,
            }),
          });
          return;
        }

        if (path === '/api/v1/projects/proj-algo-f10/notes' && method === 'POST') {
          const body = req.postDataJSON() as { body: string };
          const createdNote = {
            id: `pnote-${projectNotes.length + 1}`,
            documentId: null,
            documentTitle: null,
            projectId: 'proj-algo-f10',
            body: body.body,
            createdAt: '2026-11-21T09:10:00Z',
            updatedAt: '2026-11-21T09:10:00Z',
          };
          projectNotes.unshift(createdNote);
          await route.fulfill({
            status: 201,
            contentType: 'application/json',
            body: JSON.stringify(createdNote),
          });
          return;
        }

        if (path === '/api/v1/projects/proj-algo-f10/studio/artifacts' && method === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(projectArtifacts),
          });
          return;
        }

        if (path === '/api/v1/projects/proj-algo-f10/studio/generate' && method === 'POST') {
          const body = req.postDataJSON() as { kind: string; rangeLabel?: string };
          const art = {
            id: 'art-proj-sum-1',
            documentId: null,
            projectId: 'proj-algo-f10',
            kind: 'summary',
            title: 'Confronto Dijkstra: Manuale vs Slide',
            rangeMode: 'project_sources',
            rangeLabel: body.rangeLabel ?? 'Sorgenti [✓] (2)',
            rangeStart: null,
            rangeEnd: null,
            payload: {
              title: 'Confronto Dijkstra: Manuale vs Slide',
              overview:
                'Il manuale introduce il rilassamento [S1 · Introduction to Algorithms, p. 2], mentre le slide approfondiscono lo heap binario [S2 · Slide Corso Algoritmi, p. 2].',
              keyPoints: [
                {
                  heading: 'Implementazione coda di priorità',
                  detail: 'Estrazione del minimo in O(log V)',
                  citation: '[S2 · Slide Corso Algoritmi, p. 2]',
                },
              ],
              keyTerms: [],
            },
            provider: 'openrouter',
            model: 'openai/gpt-4o-mini',
            wordCount: 180,
            inputTokens: 200,
            outputTokens: 100,
            createdAt: '2026-11-21T09:12:00Z',
          };
          projectArtifacts.unshift(art);
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              kind: body.kind,
              artifact: art,
              proposedCards: [],
              provider: 'openrouter',
              model: 'openai/gpt-4o-mini',
              responseLanguage: 'it',
              wordCount: 180,
              inputTokens: 200,
              outputTokens: 100,
            }),
          });
          return;
        }

        if (path === '/api/v1/ai/actions' && method === 'POST') {
          const payload = req.postDataJSON() as Record<string, unknown>;
          aiActionBodies.push(payload);
          const sse = [
            'event: meta\ndata: {"provider":"openrouter","model":"openai/gpt-4o-mini","responseLanguage":"it"}\n\n',
            'event: delta\ndata: {"delta":"Secondo il manuale [S1 · Introduction to Algorithms, p. 2] e le slide [S2 · Slide Corso Algoritmi, p. 2], Dijkstra usa una coda di priorità."}\n\n',
            'event: done\ndata: {"status":"succeeded","inputTokens":150,"outputTokens":45}\n\n',
          ].join('');
          await route.fulfill({
            status: 200,
            headers: { 'Content-Type': 'text/event-stream' },
            body: sse,
          });
          return;
        }

        if (path === '/api/v1/reader/preferences') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              theme: 'light',
              fontFamily: 'Literata',
              fontSize: 18,
              lineHeight: 1.65,
              margin: 'medium',
              layout: 'paginated',
              pdfLayout: 'paginated',
            }),
          });
          return;
        }

        const docMatch = /^\/api\/v1\/documents\/([^/]+)$/.exec(path);
        if (docMatch?.[1] && method === 'GET') {
          const found = docs.find((d) => d.id === docMatch[1]) ?? docs[0];
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(found),
          });
          return;
        }

        const posMatch = /^\/api\/v1\/documents\/([^/]+)\/position$/.exec(path);
        if (posMatch?.[1]) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              documentId: posMatch[1],
              locator: { kind: 'pdf', page: 1 },
              progress: 0.5,
              updatedAt: '2026-11-21T08:00:00Z',
            }),
          });
          return;
        }

        const urlMatch = /^\/api\/v1\/documents\/([^/]+)\/content-url$/.exec(path);
        if (urlMatch?.[1]) {
          const isSlides = urlMatch[1] === 'doc-slides-f10';
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              url: isSlides ? slidesUrl : cormenUrl,
              sizeBytes: isSlides ? slidesPdf.byteLength : cormenPdf.byteLength,
              expiresInSeconds: 300,
            }),
          });
          return;
        }

        if (path.endsWith('/highlights') || path.endsWith('/notes')) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify([]),
          });
          return;
        }

        if (path === '/api/v1/sync') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              serverTime: '2026-11-21T09:15:00Z',
              hasMore: false,
              appliedOpIds: [],
              highlights: [],
              notes: [],
              positions: [],
              cards: projectCards,
            }),
          });
          return;
        }

        if (path === '/api/v1/review/stats') {
          const projFilter = url.searchParams.get('project');
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              dueNow: projFilter === 'proj-algo-f10' ? 1 : 1,
              dueDocumentCount: 1,
              estimatedMinutes: 1,
              totalCards: projFilter === 'proj-algo-f10' ? 1 : 1,
              reviewedToday: 0,
              currentStreakDays: 3,
              dailyReviews: [],
              documents: [
                {
                  documentId: 'doc-slides-f10',
                  documentTitle: 'Slide Corso Algoritmi',
                  dueCount: 1,
                  totalCount: 1,
                },
              ],
            }),
          });
          return;
        }

        if (path === '/api/v1/cards') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(projectCards),
          });
          return;
        }

        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({}),
        });
      });

      // 1. DESKTOP (1280x860): Creazione Progetto dalla Libreria scegliendo 2 sorgenti col filtro #tag
      await page.setViewportSize({ width: 1280, height: 860 });
      await page.goto('/library');

      await page.getByTestId('library-new-project').click();
      await expect(page.getByTestId('project-sources-modal')).toBeVisible();
      await assertTouchTargetsAndAxe(page);

      await page.getByTestId('project-title-input').fill('Esame Algoritmi e Strutture Dati');
      await page.getByTestId('project-source-option-doc-cormen-f10').click();
      await page.getByTestId('project-source-option-doc-slides-f10').click();
      await page.getByTestId('project-save-submit').click();

      // Naviga automaticamente in /projects/proj-algo-f10 col workspace a 3 colonne (senza tab ridondanti al centro!)
      await expect(page).toHaveURL(/\/projects\/proj-algo-f10/);
      await expect(page.getByTestId('reader-left-column')).toBeVisible();
      await expect(page.getByTestId('project-center-tabs')).toHaveCount(0);
      await expect(page.getByTestId('ai-desktop-sidebar')).toBeVisible();

      // Verifica touch target >= 44px e 0 violazioni axe-core WCAG 2.1 AA sul workspace Progetto!
      await assertTouchTargetsAndAxe(page);

      // 1b. Verifica geometrica e hover nell'header: zero overlap tra bottone titolo e sottotitolo libro
      const titleBtn = page.getByTestId('project-header-title-btn');
      const subtitleEl = page.getByTestId('project-header-subtitle');
      await expect(subtitleEl).toContainText('Introduction to Algorithms');

      const titleBox = await titleBtn.boundingBox();
      const subtitleBox = await subtitleEl.boundingBox();
      expect(titleBox).not.toBeNull();
      expect(subtitleBox).not.toBeNull();
      // Il bottone del titolo finisce rigorosamente sopra l'inizio del sottotitolo del libro (zero sovrapposizione!)
      expect(titleBox!.y + titleBox!.height).toBeLessThanOrEqual(subtitleBox!.y);

      // Portando il mouse SOTTO il titolo (sul nome del libro), il titolo progetto NON va in hover né apre l'input
      await page.mouse.move(subtitleBox!.x + 24, subtitleBox!.y + subtitleBox!.height / 2);
      expect(await titleBtn.evaluate((el) => el.matches(':hover'))).toBe(false);
      expect(
        await titleBtn.evaluate((el) => window.getComputedStyle(el).borderTopColor)
      ).toBe('rgba(0, 0, 0, 0)');
      await page.mouse.click(subtitleBox!.x + 24, subtitleBox!.y + subtitleBox!.height / 2);
      await expect(page.getByTestId('project-header-title-input')).toHaveCount(0);

      // Portando il mouse SUL titolo del progetto (su desktop con puntatore mouse), l'hover compare nitido solo attorno al titolo
      if (!testInfo.project.name.includes('phone')) {
        await page.mouse.move(titleBox!.x + 24, titleBox!.y + titleBox!.height / 2);
        expect(await titleBtn.evaluate((el) => el.matches(':hover'))).toBe(true);
        await expect(titleBtn).not.toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
      }

      // Rinomina inline stile Google Docs / Word: il sottotitolo resta visibile e senza overlap anche durante l'editing
      await titleBtn.click();
      const titleInput = page.getByTestId('project-header-title-input');
      await expect(titleInput).toBeVisible();
      await expect(subtitleEl).toBeVisible();
      const inputBox = await titleInput.boundingBox();
      const subtitleBoxEditing = await subtitleEl.boundingBox();
      expect(inputBox!.y + inputBox!.height).toBeLessThanOrEqual(subtitleBoxEditing!.y);

      await titleInput.fill('Esame Algoritmi — Sessione Estiva');
      await titleInput.press('Enter');
      await expect(titleBtn).toContainText('Esame Algoritmi — Sessione Estiva');

      await page.getByTestId('project-header-meta-btn').click();
      await expect(page.getByTestId('project-header-popover')).toBeVisible();
      await assertTouchTargetsAndAxe(page);
      await page.getByTestId('project-popover-color-green').click();
      await page.getByTestId('project-popover-desc-input').fill('Cormen + Slide + Esercizi');
      await page.getByTestId('project-popover-save-desc').click();
      await expect(page.getByTestId('project-header-popover')).toHaveCount(0);

      // 1c. Scorrimento verticale PDF dal selettore Opzione 4 nel footer (e presenza controlli in ⚙️)
      await page.getByTestId('footer-layout-scrolled').click();
      await expect(page.getByTestId('footer-layout-scrolled')).toHaveAttribute(
        'aria-pressed',
        'true'
      );
      await expect(page.locator('[data-pdf-page="2"]')).toBeVisible();
      await page.getByTestId('footer-layout-paginated').click();
      await expect(page.getByTestId('footer-layout-paginated')).toHaveAttribute(
        'aria-pressed',
        'true'
      );

      // 2. Generazione Studio sul progetto e persistenza della colonna destra cambiando libro al centro
      await page.getByTestId('studio-gen-summary').click();
      await expect(page.getByTestId('studio-mode-project-sources')).toBeVisible();
      await page.getByTestId('studio-tool-confirm-generate').click();
      await expect(page.getByTestId('studio-artifact-card')).toContainText(
        'Confronto Dijkstra: Manuale vs Slide'
      );

      // Cambia sorgente al centro cliccando Slide Corso Algoritmi nella colonna sinistra -> l'artefatto a destra NON sparisce!
      await page.getByTestId('project-source-open-doc-slides-f10').click();
      await expect(
        page.getByTestId('project-source-open-doc-slides-f10')
      ).toHaveAttribute('aria-current', 'true');
      await expect(page.getByTestId('studio-artifact-card')).toContainText(
        'Confronto Dijkstra: Manuale vs Slide'
      );

      // Torna su Cormen (pagina 1) per verificare il salto cross-libro dalle citazioni del Tutor!
      await page.getByTestId('project-source-open-doc-cormen-f10').click();
      await expect(
        page.getByTestId('project-source-open-doc-cormen-f10')
      ).toHaveAttribute('aria-current', 'true');

      // 3. Toggle [✓] sorgenti + Tutor Multi-Sorgente con salto cross-libro automatico!
      const toggleSlidesAi = page.getByTestId('project-source-ai-toggle-doc-slides-f10');
      await toggleSlidesAi.click();
      await expect(toggleSlidesAi).toHaveAttribute('aria-pressed', 'false');
      await toggleSlidesAi.click();
      await expect(toggleSlidesAi).toHaveAttribute('aria-pressed', 'true');

      await page.getByTestId('studio-tab-tutor').click();
      await expect(page.getByTestId('tutor-context-pill')).toContainText('Sorgenti [✓] (2)');

      await page.getByTestId('ai-question-input').fill('Come viene implementata la coda in Dijkstra?');
      await page.getByTestId('ai-send-question').click();

      await expect(page.getByTestId('ai-stream-output')).toContainText('Dijkstra usa una coda');
      expect(aiActionBodies[0]?.projectId).toBe('proj-algo-f10');
      expect(aiActionBodies[0]?.projectScopeMode).toBe('project_sources');

      // Clicca la citazione inline [Slide Corso Algoritmi · p. 2 ↗] mentre al centro è aperto Cormen:
      // il centro passa automaticamente a Slide Corso Algoritmi e salta a pagina 2!
      const crossBookCitation = page
        .getByTestId('inline-citation-jump')
        .filter({ hasText: 'Slide Corso Algoritmi' });
      await expect(crossBookCitation).toBeVisible();
      await crossBookCitation.click();

      await expect(
        page.getByTestId('project-source-open-doc-slides-f10')
      ).toHaveAttribute('aria-current', 'true');
      await expect(page.getByTestId('reader-footer').locator('input[type="number"]')).toHaveValue(
        '2'
      );

      // 4. Quaderno unificato di progetto + Nota di progetto + menu Esporta (.md)
      await page.getByTestId('studio-tab-notebook').click();
      await page.getByTestId('notebook-export-menu-button').click();
      await expect(page.getByTestId('export-project-markdown-link')).toHaveAttribute(
        'href',
        '/api/v1/projects/proj-algo-f10/export.md'
      );
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('notebook-export-menu')).toHaveCount(0);
      await expect(page.getByTestId('studio-notebook-view')).toContainText(
        'Coda di Priorità con Heap Binario'
      );

      await page.getByTestId('notebook-free-note-input').fill('Ripassare heap binario prima dell’orale');
      await page.getByRole('button', { name: 'Aggiungi nota' }).click();
      await expect(page.getByTestId('studio-notebook-view')).toContainText(
        'Ripassare heap binario prima dell’orale'
      );

      // 4b. Regressione Progetto + PDF: selezione testo -> Nota -> popup resta aperto > 150ms e compare subito nel Quaderno
      const projectPdfLayer = page.getByTestId('pdf-text-layer-2');
      await expect(projectPdfLayer).toBeVisible();
      const selBox = await projectPdfLayer.evaluate((layer) => {
        const sp = Array.from(layer.querySelectorAll('span')).find(
          (s) => (s.textContent ?? '').trim().length >= 4
        );
        if (!sp) return null;
        const r = sp.getBoundingClientRect();
        return { left: r.left, right: r.right, midY: (r.top + r.bottom) / 2 };
      });
      expect(selBox).not.toBeNull();
      await page.mouse.move(selBox!.left + 1, selBox!.midY);
      await page.mouse.down();
      await page.mouse.move(selBox!.right + 4, selBox!.midY, { steps: 6 });
      await page.mouse.up();

      await expect(page.getByTestId('selection-toolbar')).toBeVisible();
      await page.getByTestId('selection-note-button').click();
      await page.waitForTimeout(350);
      await expect(page.getByTestId('selection-note-textarea')).toBeVisible();
      await expect(page.getByTestId('selection-note-textarea')).toBeFocused();
      await page.getByTestId('selection-note-textarea').fill('Nota ancorata su PDF di progetto');
      await page.getByTestId('save-note-button').click();
      await expect(page.getByTestId('studio-notebook-view')).toContainText(
        'Nota ancorata su PDF di progetto'
      );

      // 5. Filtro Progetto nello Studio FSRS (/study, F-116) + ponte contestuale Modalità Esame + verifica mobile 390px
      await page.goto('/study');
      const projectChip = page.getByTestId('study-project-proj-algo-f10');
      await expect(projectChip).toBeVisible();
      await expect(page.getByTestId('study-project-exam-link')).toHaveCount(0);
      await projectChip.click();
      await expect(page.getByTestId('study-project-exam-link')).toBeVisible();
      await expect(page.getByTestId('study-project-exam-link')).toHaveAttribute(
        'href',
        '/projects/proj-algo-f10/exam'
      );
      await assertTouchTargetsAndAxe(page);

      // 6. Verifica Mobile (390x844) sul workspace Progetto: touch target >= 44px e 0 violazioni axe-core
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto('/projects/proj-algo-f10');
      await expect(page.getByTestId('reader-footer')).toBeVisible();
      await expect(page.getByTestId('project-center-tabs')).toHaveCount(0);
      await assertTouchTargetsAndAxe(page);
    } finally {
      await new Promise<void>((resolve) => pdfServer.close(() => resolve()));
    }
  });
});
