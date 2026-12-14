import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { AuthProvider, type MeProfile } from '../auth/AuthProvider';
import { I18nProvider } from '../i18n/I18nProvider';
import type { HighlightItem, NoteItem } from '../lib/annotationsApi';
import {
  clearAllOfflineCachesForTest,
  deleteHighlightOfflineFirst,
  deleteNoteOfflineFirst,
  getPendingOutboxCount,
  loadCardsOfflineFirst,
  loadHighlightsOfflineFirst,
  loadNotesOfflineFirst,
  saveCardOfflineFirst,
  saveHighlightOfflineFirst,
  saveNoteOfflineFirst,
  startOfflineAutoSync,
  syncNow,
} from '../lib/offlineSync';
import { ThemeProvider } from '../theme/ThemeProvider';
import {
  buildTextQuoteSelector,
  extractMergedRangeClientRects,
  mergeClientRectsByLine,
  resolveTextQuoteSelector,
} from './anchors/textQuoteAnchor';
import { computeRangeCfi, resolveRangeCfi } from './foliate/epubCfi';
import { SelectionToolbar } from './SelectionToolbar';

const TEST_USER: MeProfile = {
  id: '00000000-0000-0000-0000-000000000404',
  email: 'studio-f4@esempio.it',
  displayName: 'Studente',
  emailVerified: true,
  locale: 'it',
  role: 'user',
  plan: 'free',
  storageUsedBytes: 4096,
  storageQuotaBytes: 2 * 1024 * 1024 * 1024,
  videoUsedBytes: 0,
  videoQuotaBytes: 5 * 1024 * 1024 * 1024,
  onboardingCompleted: true,
  googleLinked: false,
  createdAt: '2026-11-18T00:00:00Z',
};

describe('Fase 4 — Ancore stabili, Menu Selezione, Coda Offline, Dettaglio e Ricerca Globale', () => {
  beforeEach(async () => {
    document.cookie = 'XSRF-TOKEN=f4-csrf';
    await clearAllOfflineCachesForTest();
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      get: () => true,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('F_31_textQuoteAnchorBuildsAndResolvesDisambiguatedAndWhitespaceNormalizedQuotes', () => {
    const pageText =
      'Nel primo paragrafo compare figura di fiume vicino a Como. ' +
      'Nel secondo paragrafo prende corso e figura di fiume tra un promontorio a destra. ' +
      'Nel terzo paragrafo ancora figura di fiume in pianura.';

    const targetStart = pageText.indexOf('figura di fiume tra') ;
    const targetEnd = targetStart + 'figura di fiume'.length;

    const selector = buildTextQuoteSelector(pageText, targetStart, targetEnd);
    expect(selector.exact).toBe('figura di fiume');
    expect(selector.prefix).toContain('prende corso e ');
    expect(selector.suffix).toContain(' tra un promontorio');

    // Disambigua l'esatta 2ª occorrenza grazie a prefix e suffix
    const resolved = resolveTextQuoteSelector(pageText, selector);
    expect(resolved).toEqual({ start: targetStart, end: targetEnd });

    // Ricostruisce l'ancora anche se a-capo o spazi cambiano dopo rigenerazione o cambio motore
    const reflowedText = pageText.replace('figura di fiume', 'figura\n   di   fiume');
    const resolvedReflowed = resolveTextQuoteSelector(reflowedText, selector);
    expect(resolvedReflowed).not.toBeNull();
    expect(
      reflowedText.slice(resolvedReflowed!.start, resolvedReflowed!.end).replace(/\s+/g, ' ')
    ).toBe('figura di fiume');

    expect(resolveTextQuoteSelector(pageText, { prefix: '', exact: 'inesistente', suffix: '' })).toBeNull();
  });

  it('F_31_epubRangeCfiComputesAndResolvesExactCharacterIntervalWithoutMutatingDom', () => {
    const parser = new DOMParser();
    const doc = parser.parseFromString(
      '<html><head><title>Cap I</title></head><body><main><p>Introduzione</p><p id="target">Quel ramo del <em>lago di Como</em> che volge a mezzogiorno.</p></main></body></html>',
      'text/html'
    );

    const pTarget = doc.getElementById('target')!;
    const firstTextNode = pTarget.firstChild!; // "Quel ramo del "
    const emTextNode = pTarget.querySelector('em')!.firstChild!; // "lago di Como"

    const range = doc.createRange();
    range.setStart(firstTextNode, 5); // "ramo del "
    range.setEnd(emTextNode, 12); // "lago di Como"
    expect(range.toString()).toBe('ramo del lago di Como');

    const cfi = computeRangeCfi(doc, range, 1);
    expect(cfi).toBe('epubcfi(/6/4!/4/2/4,/1:5,/2/1:12)');

    const resolved = resolveRangeCfi(doc, cfi);
    expect(resolved).not.toBeNull();
    expect(resolved?.spineIndex).toBe(1);
    expect(resolved?.range.toString()).toBe('ramo del lago di Como');

    // Anche con selectNodeContents su un Element (confini su Element anziché Text)
    const emEl = pTarget.querySelector('em')!;
    const elRange = doc.createRange();
    elRange.selectNodeContents(emEl);
    const elCfi = computeRangeCfi(doc, elRange, 0);
    const resolvedElCfi = resolveRangeCfi(doc, elCfi);
    expect(resolvedElCfi?.range.toString()).toBe('lago di Como');
  });

  it('NF_24_NF_25_offlineSyncQueuesMutationsWhileOfflineAndFlushesBatchWhenOnline', async () => {
    const pushedBatches: unknown[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.endsWith('/api/v1/sync') && method === 'POST') {
        const parsed = JSON.parse(String(init?.body)) as {
          operations: Array<{ opId: string }>;
        };
        pushedBatches.push(parsed.operations);
        return new Response(
          JSON.stringify({
            serverTime: '2026-11-18T11:30:00Z',
            appliedOpIds: parsed.operations.map((o) => o.opId),
            highlights: [],
            notes: [],
            positions: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/api/v1/sync')) {
        return new Response(
          JSON.stringify({
            serverTime: '2026-11-18T11:30:01Z',
            hasMore: false,
            highlights: [],
            notes: [],
            positions: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response('[]', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    // 1. Disattiva rete (modalità aereo su telefono)
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      get: () => false,
    });
    const stopAuto = startOfflineAutoSync(TEST_USER.id);

    const hl = await saveHighlightOfflineFirst({
      userId: TEST_USER.id,
      documentId: 'doc-off-1',
      color: 'yellow',
      locator: { kind: 'ebook', cfi: 'epubcfi(/6/2!/4/2/2,/1:0,/1:18)' },
      quote: 'Frase salvata offline',
      note: 'Appunto in treno',
    });

    const note = await saveNoteOfflineFirst({
      userId: TEST_USER.id,
      documentId: 'doc-off-1',
      body: 'Nota libera in modalità aereo',
    });

    expect(await getPendingOutboxCount(TEST_USER.id)).toBe(2);
    expect(pushedBatches).toHaveLength(0);

    // Lettura offline restituisce subito i dati salvati in locale
    const offlineHighlights = await loadHighlightsOfflineFirst(TEST_USER.id, 'doc-off-1');
    const offlineNotes = await loadNotesOfflineFirst(TEST_USER.id, 'doc-off-1');
    expect(offlineHighlights.map((h) => h.quote)).toContain('Frase salvata offline');
    expect(offlineNotes.map((n) => n.body)).toContain('Nota libera in modalità aereo');

    // 2. Torna la connessione -> l'evento 'online' svuota automaticamente la coda!
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      get: () => true,
    });
    window.dispatchEvent(new Event('online'));

    await waitFor(async () => {
      expect(await getPendingOutboxCount(TEST_USER.id)).toBe(0);
    });
    expect(pushedBatches.length).toBeGreaterThanOrEqual(1);

    await deleteHighlightOfflineFirst(TEST_USER.id, hl.id);
    await deleteNoteOfflineFirst(TEST_USER.id, note.id);
    stopAuto();
  });

  it('F_30_selectionToolbarSupportsFourColorsNoteEditorAiHintAndDeletion', async () => {
    const user = userEvent.setup();
    const onSelectColor = vi.fn();
    const onSaveNote = vi.fn();
    const onDelete = vi.fn();
    const onDismiss = vi.fn();

    render(
      <I18nProvider initialLocale="it">
        <SelectionToolbar
          activeColor="yellow"
          existingNote="Nota iniziale"
          isExistingHighlight
          onSelectColor={onSelectColor}
          onSaveNote={onSaveNote}
          onDeleteHighlight={onDelete}
          onDismiss={onDismiss}
        />
      </I18nProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Sottolinea in verde' }));
    expect(onSelectColor).toHaveBeenCalledWith('green');

    await user.click(screen.getByRole('button', { name: 'Chiedi' }));
    expect(await screen.findByText(/Configura una chiave API/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Nota' }));
    const textarea = screen.getByPlaceholderText('Scrivi una nota su questo passaggio…');
    await user.clear(textarea);
    await user.type(textarea, 'Nuova osservazione critica');
    await user.click(screen.getByRole('button', { name: 'Salva nota' }));
    expect(onSaveNote).toHaveBeenCalledWith('Nuova osservazione critica', 'yellow');

    await user.click(screen.getByRole('button', { name: 'Elimina sottolineatura' }));
    expect(onDelete).toHaveBeenCalledOnce();
  });

  it('F_32_F_33_F_34_F_35_searchAndDocumentDetailDisplayGroupedHitsNotesAndMarkdownExport', async () => {
    const sampleHighlight: HighlightItem = {
      id: 'hl-eq-1',
      documentId: 'doc-eq-1',
      color: 'yellow',
      locator: { kind: 'pdf', page: 14, quote: { prefix: '', exact: 'equilibrio dinamico', suffix: '' } },
      quote: "L'equilibrio dinamico si sposta al variare della temperatura.",
      note: 'Principio di Le Chatelier',
      createdAt: '2026-11-18T10:00:00Z',
      updatedAt: '2026-11-18T10:00:00Z',
    };

    const sampleNote: NoteItem = {
      id: 'note-eq-1',
      documentId: 'doc-eq-1',
      body: 'Equilibrio chimico da ripassare per lo scritto.',
      createdAt: '2026-11-18T10:05:00Z',
      updatedAt: '2026-11-18T10:05:00Z',
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url.includes('/api/v1/search')) {
        return new Response(
          JSON.stringify({
            query: 'equilibrio',
            totalCount: 3,
            documents: [
              {
                id: 'doc-eq-1',
                title: 'Chimica Generale ed Equilibrio',
                author: 'Linus Pauling',
                renderKind: 'pdf',
                originalFormat: 'pdf',
                snippet: 'Equilibrio chimico...',
              },
            ],
            highlights: [
              {
                id: sampleHighlight.id,
                documentId: 'doc-eq-1',
                documentTitle: 'Chimica Generale ed Equilibrio',
                color: 'yellow',
                quote: sampleHighlight.quote,
                note: sampleHighlight.note,
                locator: sampleHighlight.locator,
              },
            ],
            notes: [
              {
                id: sampleNote.id,
                documentId: 'doc-eq-1',
                documentTitle: 'Chimica Generale ed Equilibrio',
                body: sampleNote.body,
                createdAt: sampleNote.createdAt,
              },
            ],
            transcripts: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.endsWith('/api/v1/documents/doc-eq-1/highlights')) {
        return new Response(JSON.stringify([sampleHighlight]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/documents/doc-eq-1/notes')) {
        return new Response(JSON.stringify([sampleNote]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/documents/doc-eq-1')) {
        return new Response(
          JSON.stringify({
            id: 'doc-eq-1',
            title: 'Chimica Generale ed Equilibrio',
            author: 'Linus Pauling',
            language: 'it',
            originalFormat: 'pdf',
            renderKind: 'pdf',
            category: 'document',
            hasCover: false,
            sizeBytes: 8192,
            pageCount: 40,
            progress: 0.35,
            highlightCount: 1,
            noteCount: 1,
            status: 'ready',
            error: null,
            tags: [],
            lastOpenedAt: '2026-11-18T10:00:00Z',
            createdAt: '2026-11-18T09:00:00Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/sync')) {
        return new Response(
          JSON.stringify({
            serverTime: '2026-11-18T10:10:00Z',
            hasMore: false,
            highlights: [],
            notes: [],
            positions: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/api/v1/tags')) {
        return new Response('[]', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify(TEST_USER), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const user = userEvent.setup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ThemeProvider initialPreference="light">
          <I18nProvider initialLocale="it">
            <AuthProvider initialUser={TEST_USER}>
              <MemoryRouter initialEntries={['/search']}>
                <AppRoutes />
              </MemoryRouter>
            </AuthProvider>
          </I18nProvider>
        </ThemeProvider>
      </QueryClientProvider>
    );

    // 1. Ricerca globale raggruppata (F-35)
    await user.type(await screen.findByRole('searchbox'), 'equilibrio');
    expect(await screen.findByText('3 risultati in tutta la libreria')).toBeInTheDocument();
    expect(screen.getByText('Sottolineature · 1')).toBeInTheDocument();
    expect(screen.getByText('Contenuti · 1')).toBeInTheDocument();
    expect(screen.getByText('Note · 1')).toBeInTheDocument();

    const hlLink = screen.getByTestId('search-highlight-hit-hl-eq-1');
    expect(hlLink).toHaveAttribute('href', '/read/doc-eq-1?highlight=hl-eq-1');

    // 2. Scheda dettaglio libro con Esporta Markdown, Sottolineature 1 e Note 1 (F-32..F-34)
    await user.click(screen.getByTestId('search-document-hit-doc-eq-1'));
    expect(await screen.findByTestId('export-book-markdown')).toHaveAttribute(
      'href',
      '/api/v1/documents/doc-eq-1/export.md'
    );
    expect(await screen.findByRole('tab', { name: 'Sottolineature 1' })).toBeInTheDocument();
    expect(screen.getByTestId('detail-highlight-hl-eq-1')).toHaveAttribute(
      'href',
      '/read/doc-eq-1?highlight=hl-eq-1'
    );

    await user.click(screen.getByRole('tab', { name: 'Note 1' }));
    expect(await screen.findByText(/Equilibrio chimico da ripassare/)).toBeInTheDocument();
  });

  it('F_31_extractMergedRangeClientRectsDeduplicatesIntermediateSpansAndParagraphBlocksWithoutCrossingColumns', () => {
    // 1. Verifica mergeClientRectsByLine: elimina duplicati (span + Text), fonde parole contigue sulla stessa riga,
    // NON fonde colonne affiancate e tronca le micro-sovrapposizioni verticali tra righe consecutive.
    const pdfMerged = mergeClientRectsByLine(
      [
        // Riga 1 colonna sinistra (due span contigui + duplicato su span intermedio)
        { left: 20, top: 100, right: 110, bottom: 118, width: 90, height: 18 },
        { left: 114, top: 100, right: 240, bottom: 118, width: 126, height: 18 },
        { left: 114, top: 101, right: 240, bottom: 117, width: 126, height: 16 },
        // Riga 1 colonna destra (separata da gutter di 80 px: non deve fondersi con colonna sinistra!)
        { left: 320, top: 100, right: 500, bottom: 118, width: 180, height: 18 },
        // Riga 2 colonna sinistra con micro-sovrapposizione verticale di 2 px su riga 1
        { left: 20, top: 116, right: 230, bottom: 134, width: 210, height: 18 },
        // Duplicato identico sulla riga 2 (faux-bold / Element+Text)
        { left: 20, top: 116, right: 230, bottom: 134, width: 210, height: 18 },
      ],
      'pdf'
    );

    expect(pdfMerged).toHaveLength(3);
    const col1Line1 = pdfMerged.find((r) => r.left === 20 && r.top < 110)!;
    const col2Line1 = pdfMerged.find((r) => r.left === 320)!;
    const col1Line2 = pdfMerged.find((r) => r.left === 20 && r.top >= 115)!;
    expect(col1Line1.right).toBe(240);
    expect(col2Line1.left).toBe(320);
    expect(col2Line1.right).toBe(500);
    // Nessuna sovrapposizione verticale tra riga 1 e riga 2 della stessa colonna
    expect(col1Line1.bottom).toBeLessThanOrEqual(col1Line2.top);

    // 2. Verifica TreeWalker (solo nodi Text): un Range che attraversa <p> e <em> intermedi NON chiama mai
    // getClientRects sul Range multi-elemento (evitando il maxi-box blocco <p> e i duplicati <em>).
    const host = document.createElement('div');
    host.innerHTML =
      '<p id="p1">Inizio <em>corsivo</em> fine</p><p id="p2">Paragrafo intermedio intero</p><p id="p3">Chiusura</p>';
    document.body.appendChild(host);
    try {
      const p1 = host.querySelector('#p1')!;
      const p3 = host.querySelector('#p3')!;
      const range = document.createRange();
      range.setStart(p1.firstChild!, 0);
      range.setEnd(p3.firstChild!, 8);

      const visitedContainers: number[] = [];
      const proto = Range.prototype as unknown as {
        getClientRects?: () => DOMRectList;
      };
      const prevGetClientRects = proto.getClientRects;
      let yCursor = 10;
      proto.getClientRects = function mockGetClientRects(this: Range) {
        visitedContainers.push(this.startContainer.nodeType);
        const y = yCursor;
        yCursor += 22;
        const rect = {
          left: 10,
          top: y,
          right: 180,
          bottom: y + 18,
          width: 170,
          height: 18,
          x: 10,
          y,
          toJSON: () => ({}),
        };
        return [rect] as unknown as DOMRectList;
      };
      try {
        const epubRects = extractMergedRangeClientRects(range, { mode: 'ebook' });
        // Solo nodi Text visitati (5 Text node: "Inizio ", "corsivo", " fine", "Paragrafo intermedio intero", "Chiusura")
        expect(visitedContainers.length).toBe(5);
        expect(visitedContainers.every((t) => t === Node.TEXT_NODE)).toBe(true);
        expect(epubRects).toHaveLength(5);
      } finally {
        proto.getClientRects = prevGetClientRects;
      }
    } finally {
      host.remove();
    }
  });

  it('NF_25_saveCardOfflineFirstRapidBurstDrainsAllOutboxBatchesAndPreservesLocalCardsOnSyncFailure', async () => {
    const serverCards: Array<{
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
    }> = [];
    let pushCallCount = 0;
    let releaseFirstPush!: () => void;
    const firstPushStarted = new Promise<void>((resolve) => {
      releaseFirstPush = resolve;
    });
    let firstPushGate!: () => void;
    const holdFirstPush = new Promise<void>((resolve) => {
      firstPushGate = resolve;
    });
    let failSync = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.endsWith('/api/v1/sync') && method === 'POST') {
        if (failSync) {
          return new Response(JSON.stringify({ code: 'server-error' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        pushCallCount += 1;
        const callNum = pushCallCount;
        const parsed = JSON.parse(String(init?.body)) as {
          operations: Array<{
            opId: string;
            entity: string;
            action: string;
            entityId: string;
            documentId: string;
            payload: {
              type: 'qa' | 'cloze';
              front: string;
              back: string;
              originQuote?: string | null;
              locator: { kind: 'media'; start_ms: number; quote?: string };
            };
            clientUpdatedAt: string;
          }>;
        };
        if (callNum === 1) {
          releaseFirstPush();
          await holdFirstPush;
        }
        const touched = [];
        for (const op of parsed.operations) {
          if (op.entity === 'card' && op.action === 'upsert') {
            const card = {
              id: op.entityId,
              documentId: op.documentId,
              documentTitle: 'Lezione Video 1',
              highlightId: null,
              type: op.payload.type,
              front: op.payload.front,
              back: op.payload.back,
              originQuote: op.payload.originQuote ?? null,
              locator: op.payload.locator,
              locationLabel: '00:15',
              due: op.clientUpdatedAt,
              stability: null,
              difficulty: null,
              step: 0,
              elapsedDays: 0,
              scheduledDays: 0,
              reps: 0,
              lapses: 0,
              state: 'new' as const,
              lastReview: null,
              createdAt: op.clientUpdatedAt,
              updatedAt: op.clientUpdatedAt,
              deletedAt: null,
            };
            const existingIdx = serverCards.findIndex((c) => c.id === card.id);
            if (existingIdx >= 0) {
              serverCards[existingIdx] = card;
            } else {
              serverCards.push(card);
            }
            touched.push(card);
          }
        }
        return new Response(
          JSON.stringify({
            serverTime: '2026-12-14T18:00:00Z',
            appliedOpIds: parsed.operations.map((o) => o.opId),
            highlights: [],
            notes: [],
            positions: [],
            cards: touched,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/api/v1/sync') && method === 'GET') {
        return new Response(
          JSON.stringify({
            serverTime: '2026-12-14T18:00:01Z',
            hasMore: false,
            highlights: [],
            notes: [],
            positions: [],
            cards: serverCards,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/api/v1/cards') && method === 'GET') {
        return new Response(JSON.stringify(serverCards), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return new Response('[]', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    // Salva carta 1 -> avvia POST /api/v1/sync e resta in volo
    const card1 = await saveCardOfflineFirst({
      userId: TEST_USER.id,
      documentId: 'vid-burst-1',
      documentTitle: 'Lezione Video 1',
      type: 'qa',
      front: 'Domanda 1 dal video',
      back: 'Risposta 1',
      locator: { kind: 'media', start_ms: 15_000 },
    });
    await firstPushStarted;

    // Mentre il primo flush è in volo, salva rapidamente carte 2 e 3
    const card2 = await saveCardOfflineFirst({
      userId: TEST_USER.id,
      documentId: 'vid-burst-1',
      documentTitle: 'Lezione Video 1',
      type: 'qa',
      front: 'Domanda 2 dal video',
      back: 'Risposta 2',
      locator: { kind: 'media', start_ms: 30_000 },
    });
    const card3 = await saveCardOfflineFirst({
      userId: TEST_USER.id,
      documentId: 'vid-burst-1',
      documentTitle: 'Lezione Video 1',
      type: 'cloze',
      front: 'Isolamento {{c1::contesto}} nel prompt',
      back: 'contesto',
      locator: { kind: 'media', start_ms: 45_000 },
    });

    firstPushGate();

    await waitFor(async () => {
      expect(await getPendingOutboxCount(TEST_USER.id)).toBe(0);
    });
    expect(serverCards.map((c) => c.id)).toEqual(
      expect.arrayContaining([card1.id, card2.id, card3.id])
    );

    const loaded = await loadCardsOfflineFirst(TEST_USER.id, 'vid-burst-1');
    expect(loaded).toHaveLength(3);

    // Se un successivo POST /api/v1/sync fallisce, loadCardsOfflineFirst non deve mai cancellare la carta locale pendente
    failSync = true;
    const card4 = await saveCardOfflineFirst({
      userId: TEST_USER.id,
      documentId: 'vid-burst-1',
      documentTitle: 'Lezione Video 1',
      type: 'qa',
      front: 'Domanda 4 durante errore rete',
      back: 'Risposta 4',
      locator: { kind: 'media', start_ms: 60_000 },
    });
    await syncNow(TEST_USER.id);
    expect(await getPendingOutboxCount(TEST_USER.id)).toBe(1);

    const loadedWithPending = await loadCardsOfflineFirst(TEST_USER.id, 'vid-burst-1');
    expect(loadedWithPending.map((c) => c.id)).toContain(card4.id);
  });
});
