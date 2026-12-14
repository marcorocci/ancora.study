import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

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
        el.classList.contains('sr-only') ||
        Boolean(el.closest('[aria-hidden="true"]'))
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
}

interface MockSource {
  documentId: string;
  title: string;
  author: string;
  language: string;
  originalFormat: string;
  renderKind: 'media';
  status: 'ready';
  pageCount: null;
  durationMs: number;
  hasCover: boolean;
  position: number;
  aiEnabled: boolean;
  readingProgress: number;
  addedAt: string;
  mediaSource: 'youtube';
  youtubeVideoId: string;
  transcriptStatus: 'ready' | 'none';
  transcriptSource: string | null;
}

test.describe('ADR 0012 — Ottimizzazione UX/UI del Lettore (Progetti 100+ video, Riassumi video, Quaderno 2 righe)', () => {
  test('ADR_0012_bulkAiToggleVideoSummaryIsolationAnchoredNoteAndUnifiedTwoRowNotebookDesktopAndMobile', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    await page.route('**/*youtube.com/**', (route) =>
      route.fulfill({
        status: 200,
        contentType: route.request().url().includes('iframe_api')
          ? 'application/javascript'
          : 'text/html',
        body: route.request().url().includes('iframe_api')
          ? '// stub'
          : '<!doctype html><html></html>',
      })
    );
    await page.route('**/*youtube-nocookie.com/**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><html></html>',
      })
    );
    await page.route('**/*ytimg.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.alloc(0) })
    );

    await page.addInitScript(() => {
      window.localStorage.setItem('ancora.locale', 'it');
      window.localStorage.setItem('ancora.theme', 'light');
    });

    let sources: MockSource[] = Array.from({ length: 6 }, (_, idx) => ({
      documentId: `vid-${idx + 1}`,
      title: `Lezione ${idx + 1} · Sicurezza AI`,
      author: 'Canale Sicurezza',
      language: 'it',
      originalFormat: 'youtube',
      renderKind: 'media',
      status: 'ready',
      pageCount: null,
      durationMs: 2_400_000,
      hasCover: false,
      position: idx,
      aiEnabled: true,
      readingProgress: idx === 0 ? 0.1 : 0,
      addedAt: '2026-12-09T09:00:00Z',
      mediaSource: 'youtube',
      youtubeVideoId: `vidAdr1200${idx + 1}`,
      transcriptStatus: idx < 4 ? 'ready' : 'none',
      transcriptSource: idx < 4 ? 'pasted' : null,
    }));

    const buildProject = () => ({
      id: 'proj-adr12',
      title: 'Playlist Sicurezza AI (100 video)',
      description: 'Corso completo',
      color: 'ink',
      lastActiveDocumentId: 'vid-1',
      sourceCount: sources.length,
      aiEnabledCount: sources.filter((s) => s.aiEnabled).length,
      sources,
      createdAt: '2026-12-09T09:00:00Z',
      updatedAt: '2026-12-09T09:05:00Z',
    });

    interface MockNote {
      id: string;
      documentId: string | null;
      documentTitle: string | null;
      projectId: string | null;
      body: string;
      createdAt: string;
      updatedAt: string;
    }

    const notesStore: MockNote[] = [
      {
        id: 'note-proj-general',
        documentId: null,
        documentTitle: null,
        projectId: 'proj-adr12',
        body: 'Sintesi trasversale generale del corso sicurezza.',
        createdAt: '2026-12-09T09:01:00Z',
        updatedAt: '2026-12-09T09:01:00Z',
      },
    ];

    const batchPayloads: Array<Record<string, unknown>> = [];
    const aiActionPayloads: Array<Record<string, unknown>> = [];
    const docNotesCreated: Array<{ docId: string; body: string }> = [];
    interface MockCard {
      id: string;
      documentId: string;
      documentTitle: string;
      highlightId: string | null;
      type: 'qa' | 'cloze';
      front: string;
      back: string;
      originQuote: string | null;
      locator: { kind: 'media'; start_ms: number; quote?: string };
      locationLabel: string;
      due: string;
      stability: null;
      difficulty: null;
      step: number;
      elapsedDays: number;
      scheduledDays: number;
      reps: number;
      lapses: number;
      state: 'new';
      lastReview: null;
      createdAt: string;
      updatedAt: string;
      deletedAt: null;
    }

    const cardsStore: MockCard[] = [];
    let cardSyncPushCount = 0;
    let projectNotesCreatedCount = 0;
    let transcriptSearchQuery = '';

    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname;
      const method = req.method();

      if (path === '/api/v1/auth/csrf') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: { 'Set-Cookie': 'XSRF-TOKEN=e2e-adr12; Path=/' },
          body: JSON.stringify({ token: 'e2e-adr12' }),
        });
        return;
      }

      if (path === '/api/v1/me' || path === '/api/v1/auth/me') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: '00000000-0000-4000-8000-000000000012',
            email: 'marco@ancora.study',
            displayName: 'Marco',
            emailVerified: true,
            locale: 'it',
            role: 'user',
            plan: 'free',
            storageUsedBytes: 0,
            storageQuotaBytes: 2147483648,
            videoUsedBytes: 0,
            videoQuotaBytes: 5368709120,
            onboardingCompleted: true,
            googleLinked: false,
            createdAt: '2026-12-09T08:00:00Z',
          }),
        });
        return;
      }

      if (path === '/api/v1/settings' || path === '/api/v1/reader/preferences') {
        const prefs = {
          theme: 'light',
          fontFamily: 'Literata',
          fontSize: 18,
          lineHeight: 1.65,
          margin: 'medium',
          layout: 'scrolled',
          pdfLayout: 'scrolled',
        };
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            path === '/api/v1/settings'
              ? {
                  locale: 'it',
                  readerPrefs: prefs,
                  defaultProvider: 'openrouter',
                  defaultModel: 'openai/gpt-4o-mini',
                  translateTo: 'it',
                  dailyReminderEnabled: false,
                  dailyReminderTime: '20:00',
                  dailyReminderTimezone: 'Europe/Rome',
                }
              : prefs
          ),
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
                last4: '4242',
                verifiedAt: '2026-12-09T08:00:00Z',
                updatedAt: '2026-12-09T08:00:00Z',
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
            models: [{ id: 'openai/gpt-4o-mini', label: 'GPT-4o mini' }],
          }),
        });
        return;
      }

      if (path === '/api/v1/exams' || path === '/api/v1/tags') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
        return;
      }

      if (path === '/api/v1/projects/proj-adr12' && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(buildProject()),
        });
        return;
      }

      if (path === '/api/v1/projects/proj-adr12/sources/ai-enabled' && method === 'PATCH') {
        const body = req.postDataJSON() as {
          aiEnabled: boolean;
          documentIds?: string[];
          exclusive?: boolean;
        };
        batchPayloads.push(body);
        const ids = body.documentIds ? new Set(body.documentIds) : null;
        sources = sources.map((s) => {
          if (body.exclusive && ids) {
            return { ...s, aiEnabled: ids.has(s.documentId) };
          }
          if (!ids || ids.has(s.documentId)) {
            return { ...s, aiEnabled: body.aiEnabled };
          }
          return s;
        });
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(buildProject()),
        });
        return;
      }

      if (path === '/api/v1/projects/proj-adr12/notebook' && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            projectId: 'proj-adr12',
            highlights: [],
            cards: cardsStore,
            notes: notesStore,
          }),
        });
        return;
      }

      if (path === '/api/v1/projects/proj-adr12/notes' && method === 'POST') {
        projectNotesCreatedCount += 1;
        const body = req.postDataJSON() as { body: string };
        const created: MockNote = {
          id: `note-proj-${projectNotesCreatedCount}`,
          documentId: null,
          documentTitle: null,
          projectId: 'proj-adr12',
          body: body.body,
          createdAt: '2026-12-09T10:00:00Z',
          updatedAt: '2026-12-09T10:00:00Z',
        };
        notesStore.unshift(created);
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify(created),
        });
        return;
      }

      if (path === '/api/v1/projects/proj-adr12/studio/artifacts' && method === 'GET') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
        return;
      }

      const docMatch = /^\/api\/v1\/documents\/(vid-\d+)$/.exec(path);
      if (docMatch?.[1] && method === 'GET') {
        const src = sources.find((s) => s.documentId === docMatch[1]) ?? sources[0];
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: src.documentId,
            title: src.title,
            author: src.author,
            language: src.language,
            originalFormat: 'youtube',
            renderKind: 'media',
            category: 'media',
            status: 'ready',
            hasCover: false,
            sizeBytes: 0,
            pageCount: null,
            progress: src.readingProgress,
            error: null,
            mediaSource: 'youtube',
            youtubeVideoId: src.youtubeVideoId,
            durationMs: src.durationMs,
            hasAudioTrack: false,
            hasLowVideo: false,
            transcriptStatus: src.transcriptStatus,
            transcriptSource: src.transcriptSource,
            tags: [],
            lastOpenedAt: null,
            createdAt: src.addedAt,
          }),
        });
        return;
      }

      const docNotesMatch = /^\/api\/v1\/documents\/(vid-\d+)\/notes$/.exec(path);
      if (docNotesMatch?.[1]) {
        if (method === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(notesStore.filter((n) => n.documentId === docNotesMatch[1])),
          });
          return;
        }
        if (method === 'POST') {
          const payload = req.postDataJSON() as { body: string };
          const docId = docNotesMatch[1];
          docNotesCreated.push({ docId, body: payload.body });
          const src = sources.find((s) => s.documentId === docId);
          const created: MockNote = {
            id: `note-doc-${docNotesCreated.length}`,
            documentId: docId,
            documentTitle: src?.title ?? docId,
            projectId: null,
            body: payload.body,
            createdAt: '2026-12-09T10:05:00Z',
            updatedAt: '2026-12-09T10:05:00Z',
          };
          notesStore.unshift(created);
          await route.fulfill({
            status: 201,
            contentType: 'application/json',
            body: JSON.stringify(created),
          });
          return;
        }
      }

      const notePatchMatch = /^\/api\/v1\/notes\/([^/]+)$/.exec(path);
      if (notePatchMatch?.[1] && method === 'PATCH') {
        const payload = req.postDataJSON() as { body: string };
        const found = notesStore.find((n) => n.id === notePatchMatch[1]);
        if (found) {
          found.body = payload.body;
          found.updatedAt = '2026-12-09T10:06:00Z';
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(found ?? { id: notePatchMatch[1], body: payload.body }),
        });
        return;
      }

      if (path.endsWith('/transcript/search') && method === 'GET') {
        transcriptSearchQuery = url.searchParams.get('q') ?? '';
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            documentId: 'vid-1',
            query: transcriptSearchQuery,
            hits: [
              {
                id: 'seg-2',
                idx: 1,
                startMs: 1_860_000,
                endMs: 1_875_000,
                text: 'Al minuto trentuno analizziamo prompt injection nei sistemi RAG.',
              },
            ],
          }),
        });
        return;
      }

      if (path.endsWith('/transcript') && method === 'GET') {
        const fromMs = Number.parseInt(url.searchParams.get('fromMs') ?? '0', 10);
        if (fromMs >= 1_800_000) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              documentId: 'vid-1',
              transcriptStatus: 'ready',
              transcriptSource: 'pasted',
              durationMs: 2_400_000,
              fromMs: 1_800_000,
              toMs: 3_600_000,
              nextFromMs: null,
              totalSegments: 2,
              segments: [
                {
                  id: 'seg-2',
                  idx: 1,
                  startMs: 1_860_000,
                  endMs: 1_875_000,
                  text: 'Al minuto trentuno analizziamo prompt injection nei sistemi RAG.',
                },
              ],
            }),
          });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            documentId: 'vid-1',
            transcriptStatus: 'ready',
            transcriptSource: 'pasted',
            durationMs: 2_400_000,
            fromMs: 0,
            toMs: 1_800_000,
            nextFromMs: 1_800_000,
            totalSegments: 2,
            segments: [
              {
                id: 'seg-1',
                idx: 0,
                startMs: 0,
                endMs: 15_000,
                text: 'Introduzione alla sicurezza dei modelli linguistici.',
              },
            ],
          }),
        });
        return;
      }

      if (path.endsWith('/chapters')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ chapters: [] }),
        });
        return;
      }

      if (path.endsWith('/position')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ locator: { kind: 'media', start_ms: 0 }, progress: 0.1 }),
        });
        return;
      }

      if (path.endsWith('/highlights')) {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
        return;
      }

      if (path === '/api/v1/cards' && method === 'GET') {
        const docIdFilter = url.searchParams.get('documentId');
        const list = docIdFilter
          ? cardsStore.filter((c) => c.documentId === docIdFilter)
          : cardsStore;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(list),
        });
        return;
      }

      if (path === '/api/v1/sync') {
        if (method === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              serverTime: '2026-12-09T10:10:00Z',
              hasMore: false,
              highlights: [],
              notes: notesStore.filter((n) => n.documentId !== null),
              positions: [],
              cards: cardsStore,
            }),
          });
          return;
        }
        if (method === 'POST') {
          const payload = req.postDataJSON() as {
            operations?: Array<{
              opId: string;
              entity: string;
              action: string;
              entityId?: string;
              documentId?: string;
              payload?: {
                body?: string;
                type?: 'qa' | 'cloze';
                front?: string;
                back?: string;
                originQuote?: string | null;
                locator?: { kind: 'media'; start_ms: number; quote?: string };
              };
            }>;
          };
          const ops = payload.operations ?? [];
          const hasCardOp = ops.some((o) => o.entity === 'card');
          if (hasCardOp) {
            cardSyncPushCount += 1;
            if (cardSyncPushCount === 1) {
              // Ritardo realistico sulla prima push per verificare lo svuotamento completo dell'outbox su clic rapidi
              await new Promise((r) => setTimeout(r, 80));
            }
          }
          const touchedCards: MockCard[] = [];
          for (const op of ops) {
            if (op.entity === 'note' && op.action === 'upsert' && op.documentId) {
              const bodyText = op.payload?.body ?? '';
              const existing = notesStore.find((n) => n.id === op.entityId);
              if (existing) {
                existing.body = bodyText;
                existing.updatedAt = '2026-12-09T10:06:00Z';
              } else {
                docNotesCreated.push({ docId: op.documentId, body: bodyText });
                const src = sources.find((s) => s.documentId === op.documentId);
                notesStore.unshift({
                  id: op.entityId ?? `note-doc-${docNotesCreated.length}`,
                  documentId: op.documentId,
                  documentTitle: src?.title ?? op.documentId,
                  projectId: null,
                  body: bodyText,
                  createdAt: '2026-12-09T10:05:00Z',
                  updatedAt: '2026-12-09T10:05:00Z',
                });
              }
            }
            if (op.entity === 'card' && op.action === 'upsert' && op.documentId && op.payload?.locator) {
              const src = sources.find((s) => s.documentId === op.documentId);
              const startSec = Math.max(0, Math.floor((op.payload.locator.start_ms ?? 0) / 1000));
              const mm = String(Math.floor(startSec / 60)).padStart(2, '0');
              const ss = String(startSec % 60).padStart(2, '0');
              const savedCard: MockCard = {
                id: op.entityId ?? `card-doc-${cardsStore.length + 1}`,
                documentId: op.documentId,
                documentTitle: src?.title ?? op.documentId,
                highlightId: null,
                type: op.payload.type === 'cloze' ? 'cloze' : 'qa',
                front: op.payload.front ?? '',
                back: op.payload.back ?? '',
                originQuote: op.payload.originQuote ?? null,
                locator: op.payload.locator,
                locationLabel: `${mm}:${ss}`,
                due: '2026-12-09T10:07:00Z',
                stability: null,
                difficulty: null,
                step: 0,
                elapsedDays: 0,
                scheduledDays: 0,
                reps: 0,
                lapses: 0,
                state: 'new',
                lastReview: null,
                createdAt: '2026-12-09T10:07:00Z',
                updatedAt: '2026-12-09T10:07:00Z',
                deletedAt: null,
              };
              const existingIdx = cardsStore.findIndex((c) => c.id === savedCard.id);
              if (existingIdx >= 0) {
                cardsStore[existingIdx] = savedCard;
              } else {
                cardsStore.unshift(savedCard);
              }
              touchedCards.push(savedCard);
            }
          }
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              serverTime: '2026-12-09T10:10:00Z',
              appliedOpIds: ops.map((o) => o.opId),
              highlights: [],
              notes: [],
              positions: [],
              cards: touchedCards,
            }),
          });
          return;
        }
      }

      if (path === '/api/v1/ai/cards/suggest' && method === 'POST') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            provider: 'openrouter',
            model: 'openai/gpt-4o-mini',
            responseLanguage: 'it',
            cards: [
              {
                type: 'qa',
                front: 'Come difendersi da prompt injection? [00:15]',
                back: 'Isolare il contesto di sistema dai dati esterni.',
              },
              {
                type: 'cloze',
                front: 'Nei sistemi RAG va verificata la {{c1::fonte}} recuperata.',
                back: 'fonte',
              },
            ],
          }),
        });
        return;
      }

      if (path === '/api/v1/ai/estimate' && method === 'POST') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            wordCount: 420,
            chunkCount: 1,
            chunked: false,
            estimatedInputTokens: 600,
            estimatedOutputTokens: 320,
            estimatedCostUsd: 0.0003,
            provider: 'openrouter',
            model: 'openai/gpt-4o-mini',
          }),
        });
        return;
      }

      if (path === '/api/v1/ai/actions' && method === 'POST') {
        aiActionPayloads.push(req.postDataJSON() as Record<string, unknown>);
        const sse = [
          'event: meta\ndata: {"requestId":"r-adr12","action":"chapter_summary","provider":"openrouter","providerLabel":"OpenRouter","model":"openai/gpt-4o-mini","responseLanguage":"it","passageUsed":"Lezione 1 · Sicurezza AI — Introduzione…","chunkCount":1}\n\n',
          'event: delta\ndata: {"delta":"- Difesa da prompt injection e isolamento contesto [00:15]\\n- Verifica delle fonti in sistemi RAG [31:00]"}\n\n',
          'event: done\ndata: {"requestId":"r-adr12","inputTokens":120,"outputTokens":45,"status":"succeeded"}\n\n',
        ].join('');
        await route.fulfill({
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
          body: sse,
        });
        return;
      }

      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });

    // 1. DESKTOP (1280x860): Progetto con 6 video -> gestione bulk sorgenti (Master Checkbox stile NotebookLM) + splitter video + ricerca trascrizione + Riassumi video isolato
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto('/projects/proj-adr12');

    await expect(page.getByTestId('project-sources-ai-counter')).toContainText('Contesto AI · 6/6');
    await expect(page.getByTestId('project-sources-toggle-all-ai')).toHaveAttribute(
      'aria-checked',
      'true'
    );
    await expect(page.getByText('Introduzione alla sicurezza dei modelli linguistici.')).toBeVisible();
    await assertTouchTargetsAndAxe(page);

    // Verifica allineamento verticale al pixel tra Master Checkbox e checkbox della prima sorgente
    const masterBox = await page.getByTestId('project-sources-master-checkbox-box').boundingBox();
    const firstRowCheckbox = await page
      .getByTestId('project-source-ai-toggle-vid-1')
      .locator('span')
      .first()
      .boundingBox();
    expect(masterBox).not.toBeNull();
    expect(firstRowCheckbox).not.toBeNull();
    expect(Math.abs(masterBox!.x - firstRowCheckbox!.x)).toBeLessThanOrEqual(3);

    // 1a. Deseleziona tutte -> Solo aperta (stato indeterminato mixed) -> filtro testo -> filtro CC Con trascrizione
    await page.getByTestId('project-sources-toggle-all-ai').click();
    await expect(page.getByTestId('project-sources-ai-counter')).toContainText('Contesto AI · 0/6');
    await expect(page.getByTestId('project-sources-toggle-all-ai')).toHaveAttribute(
      'aria-checked',
      'false'
    );
    expect(batchPayloads[0]).toEqual({ aiEnabled: false });

    await page.getByTestId('project-sources-only-active-ai').click();
    await expect(page.getByTestId('project-sources-ai-counter')).toContainText('Contesto AI · 1/6');
    await expect(page.getByTestId('project-sources-toggle-all-ai')).toHaveAttribute(
      'aria-checked',
      'mixed'
    );
    expect(batchPayloads[1]).toEqual({
      aiEnabled: true,
      documentIds: ['vid-1'],
      exclusive: true,
    });

    const sourceFilter = page.getByTestId('project-sources-filter-input');
    await sourceFilter.fill('Lezione 2');
    await expect(page.getByTestId('project-source-row-vid-2')).toBeVisible();
    await expect(page.getByTestId('project-source-row-vid-1')).toHaveCount(0);
    await sourceFilter.fill('');

    await page.getByTestId('project-sources-filter-transcript').click();
    await expect(page.getByTestId('project-source-row-vid-1')).toBeVisible();
    await expect(page.getByTestId('project-source-row-vid-5')).toHaveCount(0);
    await page.getByTestId('project-sources-filter-transcript').click();

    // 1a-ter. Ingresso unico canonico Esame nell'header (nessun doppione in Sorgenti o nel popover)
    await expect(page.getByTestId('project-header-exam-link')).toBeVisible();
    await expect(page.getByTestId('project-header-exam-link')).toHaveAttribute(
      'data-exam-active',
      'false'
    );
    await expect(page.getByTestId('project-sources-exam-link')).toHaveCount(0);
    await page.getByTestId('project-header-meta-btn').click();
    await expect(page.getByTestId('project-popover-manage-sources')).toBeVisible();
    await expect(page.getByTestId('project-popover-exam-link')).toHaveCount(0);
    await page.getByTestId('project-header-meta-btn').click();

    // 1a-bis. Player video: barra controlli YouTube su 1 sola riga (espansa e compatta), pill Play/Pausa interattivo e splitter desktop
    const assertControlBarSingleRow = async () => {
      const ids = [
        'media-chapters-button',
        'media-speed-button',
        'media-audio-only-button',
        'media-collapse-player-button',
        'media-open-youtube-btn',
        'media-youtube-troubleshoot-btn',
      ];
      for (const id of ids) {
        await expect(page.getByTestId(id)).toBeVisible();
      }
      const ys = await page.evaluate((testIds) =>
        testIds.map((id) => {
          const el = document.querySelector(`[data-testid="${id}"]`);
          return el ? el.getBoundingClientRect().top : null;
        }),
        ids
      );
      expect(ys.every((y) => typeof y === 'number')).toBe(true);
      const baseY = ys[0] as number;
      for (const y of ys.slice(1) as number[]) {
        expect(Math.abs(y - baseY)).toBeLessThanOrEqual(6);
      }
    };
    await assertControlBarSingleRow();

    await page.getByTestId('media-collapse-player-button').click();
    const collapsedPlayBtn = page.getByTestId('media-collapsed-play-toggle');
    await expect(collapsedPlayBtn).toBeVisible();
    await expect(collapsedPlayBtn).toHaveAttribute('aria-label', 'Riproduci');
    await assertControlBarSingleRow();
    await assertTouchTargetsAndAxe(page);
    await collapsedPlayBtn.click();
    await expect(collapsedPlayBtn).toHaveAttribute('aria-label', 'Pausa');
    await collapsedPlayBtn.click();
    await expect(collapsedPlayBtn).toHaveAttribute('aria-label', 'Riproduci');
    await page.getByTestId('media-collapse-player-button').click();

    const ytContainer = page.getByTestId('youtube-player-container');
    const handle = page.getByTestId('media-player-resize-handle');
    await expect(handle).toBeVisible();
    await expect
      .poll(async () => Math.round((await ytContainer.boundingBox())?.height ?? 0))
      .toBe(300);
    const beforeH = (await ytContainer.boundingBox())?.height ?? 0;
    const handleBox = await handle.boundingBox();
    expect(handleBox).not.toBeNull();
    await page.mouse.move(handleBox!.x + handleBox!.width / 2, handleBox!.y + handleBox!.height / 2);
    await page.mouse.down();
    await page.mouse.move(handleBox!.x + handleBox!.width / 2, handleBox!.y + handleBox!.height / 2 + 80, { steps: 5 });
    await page.mouse.up();
    await expect
      .poll(async () => (await ytContainer.boundingBox())?.height ?? 0)
      .toBeGreaterThanOrEqual(beforeH + 50);
    await handle.dblclick();
    await expect.poll(async () => Math.round((await ytContainer.boundingBox())?.height ?? 0)).toBe(300);
    await assertTouchTargetsAndAxe(page);

    // 1b. Ricerca server-side nella trascrizione paginata
    await page.getByTestId('media-transcript-search-input').fill('prompt');
    await expect(page.getByTestId('transcript-jump-1')).toContainText('31:00');
    expect(transcriptSearchQuery).toBe('prompt');
    await page.getByTestId('transcript-jump-1').click();
    await page.getByTestId('media-transcript-search-clear').click();

    // 1c. Nessun footer sotto il transcript: «Riassumi video» è allineato inline con la ricerca, isolato dal multi-sorgente e salva nota ancorata a vid-1 con [00:15]
    await expect(page.getByTestId('media-reader-root').locator('footer')).toHaveCount(0);
    const sumBtn = page.getByTestId('media-summarize-chapter-btn');
    await expect(sumBtn).toContainText('Riassumi video');
    const searchInputBox = await page.getByTestId('media-transcript-search-input').boundingBox();
    const sumBtnBox = await sumBtn.boundingBox();
    expect(searchInputBox && sumBtnBox).toBeTruthy();
    expect(Math.abs(searchInputBox!.y - sumBtnBox!.y)).toBeLessThanOrEqual(6);
    await sumBtn.click();

    await expect(page.getByTestId('ai-stream-output')).toContainText('prompt injection');
    expect(aiActionPayloads).toHaveLength(1);
    expect(aiActionPayloads[0]?.action).toBe('chapter_summary');
    expect(aiActionPayloads[0]?.documentId).toBe('vid-1');
    expect(aiActionPayloads[0]?.projectId).toBeUndefined();
    expect(aiActionPayloads[0]?.projectScopeMode).toBeUndefined();
    expect(String(aiActionPayloads[0]?.chapterText ?? '')).toContain('[00:00]');
    expect(String(aiActionPayloads[0]?.chapterText ?? '')).toContain('[31:00]');
    await expect(page.getByTestId('ai-passage-used')).toContainText('Basato su questo video');

    await page.getByTestId('ai-save-as-note-button').click();
    await expect.poll(() => docNotesCreated.length).toBe(1);
    expect(docNotesCreated[0]?.docId).toBe('vid-1');
    expect(docNotesCreated[0]?.body).toMatch(/^\[00:00\]/);
    expect(docNotesCreated[0]?.body).toContain('[00:15]');
    expect(projectNotesCreatedCount).toBe(0);

    // 1d. Crea flashcard dal riassunto del video (senza alcuna selezione testuale) e salvale tutte rapidamente -> devono comparire subito nel Quaderno del progetto!
    await page.getByTestId('ai-suggest-cards-button').click();
    await expect(page.getByTestId('ai-proposed-cards')).toBeVisible();
    await expect(page.getByTestId('ai-confirm-card-button')).toHaveCount(2);
    await page.getByTestId('ai-confirm-card-button').first().click();
    await expect(page.getByTestId('ai-confirm-card-button')).toHaveCount(1);
    await page.getByTestId('ai-confirm-card-button').first().click();
    await expect(page.getByTestId('ai-proposed-cards')).toHaveCount(0);

    await expect.poll(() => cardsStore.length).toBe(2);
    expect(cardsStore.every((c) => c.documentId === 'vid-1' && c.locator.kind === 'media')).toBe(
      true
    );
    expect(cardsStore.map((c) => c.locator.start_ms).sort((a, b) => a - b)).toEqual([0, 15_000]);

    // 2. QUADERNO: carte generate dal riassunto video + layout card unificato a 2 righe + modifica inline full-width + filtri e ricerca
    await page.getByTestId('studio-tab-notebook').click();
    await expect(page.getByTestId('notebook-filter-cards')).toContainText('Carte (2)');
    await expect(page.getByTestId('notebook-card-item')).toHaveCount(2);
    await expect(page.getByText('Come difendersi da prompt injection? [00:15]')).toBeVisible();
    await expect(
      page.getByText('Nei sistemi RAG va verificata la {{c1::fonte}} recuperata.')
    ).toBeVisible();
    await expect(page.getByTestId('export-project-anki-link')).toBeVisible();

    const firstNoteCard = page.getByTestId('notebook-note-card').first();
    await expect(firstNoteCard).toBeVisible();
    await expect(firstNoteCard.getByTestId('notebook-note-page-badge')).toContainText('00:00');

    // Verifica geometrica 2 righe: riga 2 (corpo Markdown) sotto riga 1 (badge + icone) e larga quanto la card
    const cardBox = await firstNoteCard.boundingBox();
    const row1Box = await firstNoteCard.locator('> div').nth(0).boundingBox();
    const row2Box = await firstNoteCard.locator('> div').nth(1).boundingBox();
    expect(cardBox).not.toBeNull();
    expect(row1Box).not.toBeNull();
    expect(row2Box).not.toBeNull();
    expect(row2Box!.y).toBeGreaterThanOrEqual(row1Box!.y + row1Box!.height - 2);
    expect(row2Box!.width).toBeGreaterThanOrEqual(cardBox!.width - 28);

    // Modifica inline: textarea full-width >= 135px, 0 violazioni axe-core e touch target >= 44px
    await firstNoteCard.getByTestId('notebook-edit-note-button').click();
    const editTextarea = page.getByTestId('notebook-edit-note-textarea');
    await expect(editTextarea).toBeVisible();
    const editBox = await editTextarea.boundingBox();
    expect(editBox).not.toBeNull();
    expect(editBox!.width).toBeGreaterThanOrEqual(cardBox!.width - 28);
    expect(editBox!.height).toBeGreaterThanOrEqual(135);
    await assertTouchTargetsAndAxe(page);

    await editTextarea.fill('[00:15] Nota video aggiornata su prompt injection e RAG.');
    await page.getByTestId('notebook-save-note-edit').click();
    await expect(page.getByText('Nota video aggiornata su prompt injection e RAG.')).toBeVisible();

    // Filtri Quaderno: Note progetto, Solo fonte aperta (allinea link export), Cerca nel Quaderno
    await page.getByTestId('notebook-source-project-notes').click();
    await expect(page.getByText('Sintesi trasversale generale del corso sicurezza.')).toBeVisible();
    await expect(page.getByText('Nota video aggiornata su prompt injection e RAG.')).toHaveCount(0);

    await page.getByTestId('notebook-source-active').click();
    await expect(page.getByTestId('notebook-card-item')).toHaveCount(2);
    await expect(page.getByTestId('export-doc-anki-link')).toHaveAttribute(
      'href',
      '/api/v1/cards/export?format=apkg&document=vid-1'
    );
    await expect(page.getByTestId('export-doc-markdown-link')).toHaveAttribute(
      'href',
      '/api/v1/documents/vid-1/export.md'
    );
    await page.getByTestId('notebook-search-input').fill('aggiornata');
    await expect(page.getByText('Nota video aggiornata su prompt injection e RAG.')).toBeVisible();

    // 3. MOBILE (390x844): workspace + zero footer transcript + Quaderno 2 righe + modifica inline full-width + axe-core WCAG 2.1 AA
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/projects/proj-adr12');
    await expect(page.getByText('Introduzione alla sicurezza dei modelli linguistici.')).toBeVisible();
    await expect(page.getByTestId('media-reader-root').locator('footer')).toHaveCount(0);
    await expect(page.getByTestId('project-header-exam-link')).toBeVisible();
    await expect(page.getByTestId('project-sources-exam-link')).toHaveCount(0);
    await assertTouchTargetsAndAxe(page);

    await page.getByTestId('reader-ai-button').click();
    await page.getByTestId('studio-tab-notebook').click();
    await expect(page.getByTestId('notebook-card-item')).toHaveCount(2);
    const mobileCard = page.getByTestId('notebook-note-card').first();
    await expect(mobileCard).toBeVisible();
    await mobileCard.getByTestId('notebook-edit-note-button').click();
    const mobileCardBox = await mobileCard.boundingBox();
    const mobileEditBox = await page.getByTestId('notebook-edit-note-textarea').boundingBox();
    expect(mobileCardBox).not.toBeNull();
    expect(mobileEditBox).not.toBeNull();
    expect(mobileEditBox!.width).toBeGreaterThanOrEqual(mobileCardBox!.width - 28);
    await assertTouchTargetsAndAxe(page);

    expect(consoleErrors).toEqual([]);
  });
});
