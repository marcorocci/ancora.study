import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { AuthProvider, type MeProfile } from '../auth/AuthProvider';
import { I18nProvider } from '../i18n/I18nProvider';
import {
  clearClientTranslationCache,
  isLanguageDifferent,
  translateSelectionText,
} from '../lib/aiApi';
import { ApiError } from '../lib/api';
import { ThemeProvider } from '../theme/ThemeProvider';
import { AiPanelContent } from './AiPanel';
import { SelectionToolbar } from './SelectionToolbar';

const TEST_USER: MeProfile = {
  id: '00000000-0000-0000-0000-000000000505',
  email: 'marco-f5@esempio.it',
  displayName: 'Marco',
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
  createdAt: '2026-11-19T00:00:00Z',
};

function createSseStreamResponse(chunks: string[], keepOpen = false): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) {
        controller.enqueue(encoder.encode(c));
      }
      if (!keepOpen) {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

describe('Fase 5 — Chiavi BYOK, Traduzione Selezione con Cache e Pannello AI Streaming', () => {
  beforeEach(() => {
    document.cookie = 'XSRF-TOKEN=f5-csrf';
    window.localStorage.setItem('ancora.locale', 'it');
    clearClientTranslationCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('F_36_selectionToolbarShowsTranslateOnlyOnForeignBooksCachesHitsAndSavesAsNote', async () => {
    const user = userEvent.setup();
    expect(isLanguageDifferent('it', 'it')).toBe(false);
    expect(isLanguageDifferent('en-GB', 'it')).toBe(true);

    let networkCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/api/v1/translate')) {
        networkCalls += 1;
        return new Response(
          JSON.stringify({
            translation: 'serendipità',
            definition: 'scoperta felice e inattesa',
            sourceLanguage: 'en',
            targetLanguage: 'it',
            engine: 'libretranslate',
            engineLabel: 'LibreTranslate',
            cached: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 200 });
    });

    const onSaveNote = vi.fn();

    // Libro nella stessa lingua dell'utente -> nessun pulsante Traduci
    const { rerender } = render(
      <I18nProvider>
        <SelectionToolbar
          activeColor={null}
          existingNote={null}
          isExistingHighlight={false}
          showTranslateButton={false}
          onSelectColor={() => {}}
          onSaveNote={onSaveNote}
          onDismiss={() => {}}
        />
      </I18nProvider>
    );
    expect(screen.queryByTestId('selection-translate-button')).toBeNull();

    // Libro in inglese -> pulsante Traduci presente, traduce solo al tocco e usa la cache al secondo tocco
    rerender(
      <I18nProvider>
        <SelectionToolbar
          activeColor={null}
          existingNote={null}
          isExistingHighlight={false}
          showTranslateButton={true}
          onSelectColor={() => {}}
          onSaveNote={onSaveNote}
          onTranslate={() =>
            translateSelectionText({
              documentId: 'doc-en-1',
              text: 'serendipity',
              from: 'en',
              to: 'it',
            })
          }
          onDismiss={() => {}}
        />
      </I18nProvider>
    );

    expect(networkCalls).toBe(0);
    await user.click(screen.getByTestId('selection-translate-button'));

    expect(await screen.findByText('serendipità')).toBeInTheDocument();
    expect(screen.getByTestId('translation-engine-badge')).toHaveTextContent('LibreTranslate');
    expect(screen.getByTestId('translation-definition')).toHaveTextContent(
      'scoperta felice e inattesa'
    );
    expect(networkCalls).toBe(1);

    // Salva come nota direttamente dal riquadro traduzione
    await user.click(screen.getByTestId('save-translation-as-note'));
    expect(onSaveNote).toHaveBeenCalledWith(
      'serendipità — scoperta felice e inattesa',
      'yellow'
    );

    // Riselezionando la stessa parola usa la cache senza nuova chiamata HTTP
    const cachedSecond = await translateSelectionText({
      documentId: 'doc-en-1',
      text: 'serendipity',
      from: 'en',
      to: 'it',
    });
    expect(cachedSecond.cached).toBe(true);
    expect(networkCalls).toBe(1);

    // Errore 422 lingua non supportata da LibreTranslate -> messaggio localizzato IT/EN dedicato
    rerender(
      <I18nProvider initialLocale="it">
        <SelectionToolbar
          activeColor={null}
          existingNote={null}
          isExistingHighlight={false}
          showTranslateButton={true}
          onSelectColor={() => {}}
          onSaveNote={onSaveNote}
          onTranslate={async () => {
            throw new ApiError(422, {
              code: 'translation-language-unsupported',
              title: 'Lingua non supportata da LibreTranslate',
            });
          }}
          onDismiss={() => {}}
        />
      </I18nProvider>
    );
    await user.click(screen.getByTestId('selection-translate-button'));
    expect(
      await screen.findByText(/Questa lingua non è coperta dalla traduzione integrata/)
    ).toBeInTheDocument();
  });

  it('F_48_aiPanelWithoutKeyKeepsActionsVisibleDisabledAndExplainsHowToAddKey', () => {
    render(
      <MemoryRouter>
        <I18nProvider>
          <AiPanelContent
            documentId="doc-1"
            documentLanguage="it"
            chapterTitle="Capitolo 1"
            selectedQuote="figura di fiume"
            aiKeys={{ keys: [], defaultProvider: null, defaultModel: null }}
            defaultResponseLanguage="ui"
            getActiveSectionText={() => 'Contesto del capitolo'}
            onSaveAsNote={async () => {}}
            onClose={() => {}}
          />
        </I18nProvider>
      </MemoryRouter>
    );

    expect(screen.getByTestId('ai-no-key-banner')).toBeInTheDocument();
    expect(screen.getByTestId('ai-action-explain')).toBeDisabled();
    expect(screen.getByTestId('ai-action-chapter_summary')).toBeDisabled();
    expect(screen.getByRole('link', { name: /Profilo/i })).toHaveAttribute('href', '/profile');
  });

  it('F_42_F_43_F_44_F_45_F_46_F_49_NF_11_aiPanelStreamsExplainStopsWarnsLongChapterAndSavesNote', async () => {
    const user = userEvent.setup();
    const onSaveAsNote = vi.fn().mockResolvedValue(undefined);
    let streamCount = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/api/v1/ai/models')) {
        return new Response(
          JSON.stringify({
            provider: 'openrouter',
            models: [
              {
                id: 'openai/gpt-4o-mini',
                name: 'GPT-4o mini',
                provider: 'openrouter',
                inputCostPerMillionUsd: 0.15,
                outputCostPerMillionUsd: 0.6,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/api/v1/ai/estimate')) {
        return new Response(
          JSON.stringify({
            wordCount: 7400,
            chunkCount: 3,
            chunked: true,
            estimatedInputTokens: 9800,
            estimatedOutputTokens: 1460,
            estimatedCostUsd: 0.00235,
            provider: 'openrouter',
            model: 'openai/gpt-4o-mini',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/api/v1/ai/cards/suggest')) {
        return new Response(
          JSON.stringify({
            provider: 'openrouter',
            model: 'openai/gpt-4o-mini',
            responseLanguage: 'it',
            cards: [
              {
                type: 'qa',
                front: 'Quale fiume nasce dal lago a Lecco?',
                back: "L'Adda.",
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/api/v1/ai/actions')) {
        streamCount += 1;
        if (streamCount === 2) {
          // Stream tenuto aperto per verificare il tasto Stop (F-44)
          return createSseStreamResponse(
            [
              'event:meta\ndata:{"requestId":"r2","action":"ask","provider":"openrouter","providerLabel":"OpenRouter","model":"openai/gpt-4o-mini","responseLanguage":"en","passageUsed":"figura di fiume","chunkCount":1}\n\n',
              'event:delta\ndata:{"delta":"Partial streaming answer..."}\n\n',
            ],
            true
          );
        }
        return createSseStreamResponse([
          'event:meta\ndata:{"requestId":"r1","action":"explain","provider":"openrouter","providerLabel":"OpenRouter","model":"openai/gpt-4o-mini","responseLanguage":"it","passageUsed":"figura di fiume","chunkCount":1}\n\n',
          'event:delta\ndata:{"delta":"Il lago si restringe "}\n\n',
          'event:delta\ndata:{"delta":"diventando il fiume Adda."}\n\n',
          'event:done\ndata:{"requestId":"r1","inputTokens":80,"outputTokens":14,"status":"succeeded"}\n\n',
        ]);
      }
      return new Response('{}', { status: 200 });
    });

    render(
      <MemoryRouter>
        <I18nProvider>
          <AiPanelContent
            documentId="doc-manzoni"
            documentLanguage="it"
            chapterTitle="Capitolo I"
            selectedQuote="figura di fiume"
            initialAction="explain"
            aiKeys={{
              keys: [
                {
                  provider: 'openrouter',
                  last4: '4f2a',
                  verifiedAt: '2026-11-19T00:00:00Z',
                  updatedAt: '2026-11-19T00:00:00Z',
                },
              ],
              defaultProvider: 'openrouter',
              defaultModel: 'openai/gpt-4o-mini',
            }}
            defaultResponseLanguage="ui"
            getActiveSectionText={() => 'Quel ramo del lago di Como prende figura di fiume.'}
            onSaveAsNote={onSaveAsNote}
            onClose={() => {}}
          />
        </I18nProvider>
      </MemoryRouter>
    );

    expect(await screen.findByTestId('ai-stream-output')).toHaveTextContent(
      'Il lago si restringe diventando il fiume Adda.'
    );
    expect(screen.getByTestId('ai-passage-used')).toHaveTextContent('figura di fiume');

    // Salva la risposta come nota ancorata (F-45)
    await user.click(screen.getByTestId('ai-save-as-note-button'));
    expect(onSaveAsNote).toHaveBeenCalledWith(
      'Il lago si restringe diventando il fiume Adda.',
      true
    );

    // Proposta di flashcard modificabile/scartabile (F-46)
    await user.click(screen.getByTestId('ai-suggest-cards-button'));
    expect(await screen.findByTestId('ai-proposed-cards')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Quale fiume nasce dal lago a Lecco?')).toBeInTheDocument();

    // Avviso costo stimato su capitolo lungo (F-43)
    await user.click(screen.getByTestId('ai-action-chapter_summary'));
    expect(await screen.findByTestId('ai-chapter-cost-warning')).toHaveTextContent('0.00235');
    await user.click(screen.getByRole('button', { name: 'Annulla' }));

    // Domanda libera + tasto Stop su stream attivo (F-44)
    await user.type(screen.getByTestId('ai-question-input'), 'Quale città si trova lì?');
    await user.click(screen.getByTestId('ai-send-question'));
    const stopBtn = await screen.findByTestId('ai-stop-button');
    await user.click(stopBtn);
    await waitFor(() => {
      expect(screen.queryByTestId('ai-stop-button')).toBeNull();
    });
  });

  it('F_40_F_41_F_47_profilePageSavesVerifiedKeySelectsModelAndShowsAiUsage', async () => {
    const user = userEvent.setup();
    let storedKeys = [
      {
        provider: 'openrouter',
        last4: '4f2a',
        verifiedAt: '2026-11-19T00:00:00Z',
        updatedAt: '2026-11-19T00:00:00Z',
      },
    ];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.endsWith('/api/v1/me')) {
        return new Response(JSON.stringify(TEST_USER), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/settings')) {
        return new Response(
          JSON.stringify({
            locale: 'it',
            readerPrefs: {},
            defaultProvider: 'openrouter',
            defaultModel: 'openai/gpt-4o-mini',
            desiredRetention: 0.9,
            aiResponseLanguage: 'ui',
            translateTo: 'it',
            timezone: 'Europe/Rome',
            reminderTime: '20:30:00',
            reminderPush: false,
            reminderEmail: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/sync')) {
        return new Response(JSON.stringify({ serverTime: '2026-11-19T00:00:00Z', highlights: [], notes: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/ai/keys')) {
        return new Response(
          JSON.stringify({
            keys: storedKeys,
            defaultProvider: 'openrouter',
            defaultModel: 'openai/gpt-4o-mini',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/api/v1/ai/keys/openai') && method === 'PUT') {
        storedKeys = [
          ...storedKeys,
          {
            provider: 'openai',
            last4: '9z8x',
            verifiedAt: '2026-11-19T00:00:00Z',
            updatedAt: '2026-11-19T00:00:00Z',
          },
        ];
        return new Response(JSON.stringify(storedKeys[1]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/ai/models')) {
        return new Response(
          JSON.stringify({
            provider: 'openrouter',
            models: [
              {
                id: 'openai/gpt-4o-mini',
                name: 'GPT-4o mini',
                provider: 'openrouter',
                inputCostPerMillionUsd: 0.15,
                outputCostPerMillionUsd: 0.6,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/api/v1/ai/usage')) {
        return new Response(
          JSON.stringify({
            totalRequests: 4,
            totalInputTokens: 520,
            totalOutputTokens: 190,
            byModel: [
              {
                provider: 'openrouter',
                model: 'openai/gpt-4o-mini',
                requestCount: 4,
                inputTokens: 520,
                outputTokens: 190,
              },
            ],
            recent: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ThemeProvider>
          <I18nProvider>
            <AuthProvider>
              <MemoryRouter initialEntries={['/profile']}>
                <AppRoutes />
              </MemoryRouter>
            </AuthProvider>
          </I18nProvider>
        </ThemeProvider>
      </QueryClientProvider>
    );

    expect(await screen.findByText(/4f2a/)).toBeInTheDocument();
    expect(await screen.findByTestId('profile-ai-usage-card')).toHaveTextContent('4 richieste');

    await user.click(screen.getByTestId('profile-ai-key-openai'));
    await user.type(screen.getByTestId('profile-api-key-input'), 'sk-proj-testkey9z8x');
    await user.click(screen.getByTestId('profile-save-key-button'));

    expect(await screen.findByText(/9z8x/)).toBeInTheDocument();
  });

  it('F_46_tutorSuggestCardsFromVideoSummarySavesWithoutSelectionAndPassesOriginMeta', async () => {
    const user = userEvent.setup();
    const suggestPayloads: Array<{ documentId: string; quote: string }> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

      if (url.endsWith('/api/v1/ai/estimate')) {
        return new Response(
          JSON.stringify({
            wordCount: 320,
            chunkCount: 1,
            chunked: false,
            estimatedInputTokens: 420,
            estimatedOutputTokens: 250,
            estimatedCostUsd: 0.0002,
            provider: 'openrouter',
            model: 'openai/gpt-4o-mini',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.endsWith('/api/v1/ai/actions')) {
        return createSseStreamResponse([
          'event: meta\ndata: {"requestId":"req-vid-1","action":"chapter_summary","provider":"openrouter","providerLabel":"OpenRouter","model":"openai/gpt-4o-mini","responseLanguage":"it","passageUsed":"Lezione 1 · Sicurezza AI","chunkCount":1}\n\n',
          'event: delta\ndata: {"delta":"- Isolamento del contesto contro prompt injection [00:15]\\n- Verifica delle fonti RAG [31:00]"}\n\n',
          'event: done\ndata: {"requestId":"req-vid-1","inputTokens":120,"outputTokens":40,"status":"succeeded"}\n\n',
        ]);
      }

      if (url.endsWith('/api/v1/ai/cards/suggest')) {
        suggestPayloads.push(JSON.parse(String(init?.body)) as { documentId: string; quote: string });
        return new Response(
          JSON.stringify({
            provider: 'openrouter',
            model: 'openai/gpt-4o-mini',
            responseLanguage: 'it',
            cards: [
              {
                type: 'qa',
                front: 'Cosa protegge dalla prompt injection? [00:15]',
                back: 'Separare istruzioni di sistema e dati utente.',
              },
              {
                type: 'cloze',
                front: 'Nei sistemi RAG si verifica sempre la {{c1::provenienza}} delle fonti.',
                back: 'provenienza',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const onConfirmCard = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('save-failed'))
      .mockResolvedValueOnce(undefined);

    render(
      <MemoryRouter>
        <I18nProvider initialLocale="it">
          <AiPanelContent
            documentId="vid-1"
            documentLanguage="it"
            chapterTitle="Lezione 1 · Sicurezza AI"
            currentUnitTag="[00:00]"
            tutorScope={{
              renderKind: 'media',
              mode: 'full_media',
              label: 'Intero video (40:00)',
              wordCount: 320,
              extracting: false,
              guardrailError: null,
              rangeFrom: 0,
              rangeTo: 40,
              totalUnits: 2400,
              highlightsCount: 0,
              activeChapterRange: null,
              projectId: 'proj-video-1',
              projectAiEnabledCount: 2,
              onSelectMode: () => {},
              onChangeRange: () => {},
            }}
            selectedQuote={null}
            initialAction="chapter_summary"
            actionTriggerId={1}
            aiKeys={{
              keys: [
                {
                  provider: 'openrouter',
                  last4: '4f2a',
                  verifiedAt: '2026-12-14T00:00:00Z',
                  updatedAt: '2026-12-14T00:00:00Z',
                },
              ],
              defaultProvider: 'openrouter',
              defaultModel: 'openai/gpt-4o-mini',
            }}
            defaultResponseLanguage="ui"
            getActiveSectionText={() =>
              '[00:00] Introduzione alla sicurezza dei modelli linguistici.\n[00:15] Difesa da prompt injection.'
            }
            onSaveAsNote={vi.fn().mockResolvedValue(undefined)}
            onConfirmCard={onConfirmCard}
            onClose={() => {}}
            compactStudioMode
          />
        </I18nProvider>
      </MemoryRouter>
    );

    expect(await screen.findByTestId('ai-stream-output')).toHaveTextContent('prompt injection');

    // Genera flashcard dal riassunto del video senza alcuna selezione testuale
    await user.click(screen.getByTestId('ai-suggest-cards-button'));
    expect(await screen.findByTestId('ai-proposed-cards')).toBeInTheDocument();
    expect(suggestPayloads).toHaveLength(1);
    expect(suggestPayloads[0]?.documentId).toBe('vid-1');
    expect(suggestPayloads[0]?.quote).toContain('prompt injection');

    // Salva carta 1 (con citazione inline [00:15]) -> rimossa solo dopo resolve
    const confirmBtnsBefore = screen.getAllByTestId('ai-confirm-card-button');
    expect(confirmBtnsBefore).toHaveLength(2);
    await user.click(confirmBtnsBefore[0]!);

    await waitFor(() => {
      expect(screen.getAllByTestId('ai-confirm-card-button')).toHaveLength(1);
    });
    expect(onConfirmCard).toHaveBeenNthCalledWith(
      1,
      'qa',
      'Cosa protegge dalla prompt injection? [00:15]',
      'Separare istruzioni di sistema e dati utente.',
      expect.objectContaining({
        attachedToSelection: false,
        scope: 'document',
        documentId: 'vid-1',
        citation: '[00:15]',
      })
    );

    // Carta 2: se onConfirmCard fallisce, la carta resta visibile e compare l'errore
    await user.click(screen.getByTestId('ai-confirm-card-button'));
    expect(await screen.findByTestId('ai-error-banner')).toBeInTheDocument();
    expect(screen.getAllByTestId('ai-confirm-card-button')).toHaveLength(1);

    // Riprova carta 2 (eredita [00:00] dal riassunto video) -> salvata e rimossa
    await user.click(screen.getByTestId('ai-confirm-card-button'));
    await waitFor(() => {
      expect(screen.queryByTestId('ai-proposed-cards')).toBeNull();
    });
    expect(onConfirmCard).toHaveBeenNthCalledWith(
      3,
      'cloze',
      'Nei sistemi RAG si verifica sempre la {{c1::provenienza}} delle fonti.',
      'provenienza',
      expect.objectContaining({
        attachedToSelection: false,
        scope: 'document',
        documentId: 'vid-1',
        citation: '[00:00]',
      })
    );
  });

  it('SelectionToolbar resetta traduzione al cambio testo, mostra anteprima nota, copia, auto-focus flashcard e scorciatoia A', async () => {
    const user = userEvent.setup();
    const onAskAi = vi.fn();
    const onSelectColor = vi.fn();
    const onSaveNote = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const { rerender } = render(
      <I18nProvider initialLocale="it">
        <SelectionToolbar
          activeColor={null}
          existingNote={null}
          isExistingHighlight={false}
          selectedQuote="serendipity"
          showTranslateButton={true}
          onSelectColor={onSelectColor}
          onSaveNote={onSaveNote}
          onSaveQuickCard={async () => {}}
          onAskAi={onAskAi}
          onTranslate={async () => ({
            translation: 'serendipità',
            definition: null,
            sourceLanguage: 'en',
            targetLanguage: 'it',
            engine: 'libretranslate',
            engineLabel: 'LibreTranslate',
            cached: false,
          })}
          onDismiss={() => {}}
        />
      </I18nProvider>
    );

    // 1. Copia testo
    await user.click(screen.getByTestId('selection-copy-button'));
    expect(writeText).toHaveBeenCalledWith('serendipity');

    // 1b. In edit nota su nuova selezione: giallo pre-selezionato, cambio colore in verde prima di salvare
    await user.click(screen.getByTestId('selection-note-button'));
    expect(screen.getByTestId('highlight-color-yellow')).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByTestId('highlight-color-green'));
    expect(onSelectColor).not.toHaveBeenCalled();
    expect(screen.getByTestId('highlight-color-green')).toHaveAttribute('aria-pressed', 'true');
    await user.type(screen.getByTestId('selection-note-textarea'), 'Commento verde');
    await user.click(screen.getByTestId('save-note-button'));
    expect(onSaveNote).toHaveBeenCalledWith('Commento verde', 'green');

    // 2. Traduce parola A -> poi cambia selezione a parola B -> la traduzione di A sparisce
    await user.click(screen.getByTestId('selection-translate-button'));
    expect(await screen.findByTestId('selection-translation-box')).toHaveTextContent('serendipità');

    rerender(
      <I18nProvider initialLocale="it">
        <SelectionToolbar
          activeColor="yellow"
          existingNote="Appunto già salvato sul capitolo 2"
          isExistingHighlight={true}
          highlightId="hl-1"
          selectedQuote="different passage"
          showTranslateButton={true}
          onSelectColor={() => {}}
          onSaveNote={() => {}}
          onSaveQuickCard={async () => {}}
          onAskAi={onAskAi}
          onDismiss={() => {}}
        />
      </I18nProvider>
    );

    expect(screen.queryByTestId('selection-translation-box')).toBeNull();
    // 3. Highlight esistente con nota -> mostra anteprima cliccabile e tooltip «Modifica nota (N)»
    expect(screen.getByTestId('selection-existing-note-preview')).toHaveTextContent(
      'Appunto già salvato sul capitolo 2'
    );
    expect(screen.getByTestId('selection-note-button')).toHaveAttribute('title', 'Modifica nota (N)');

    // 4. Scorciatoia da tastiera A -> invoca onAskAi
    await user.keyboard('a');
    expect(onAskAi).toHaveBeenCalledTimes(1);

    // 5. Apertura Flashcard -> auto-focus immediato sull'input Fronte
    await user.click(screen.getByTestId('selection-flashcard-button'));
    expect(screen.getByTestId('quick-card-front')).toHaveFocus();
  });

  it('Tutor AI allega citazione con focus senza auto-inviare, consuma all invio, mostra bolla+Riusa e ancora Salva come nota', async () => {
    const user = userEvent.setup();
    const onSaveAsNote = vi.fn().mockResolvedValue(undefined);
    const onClearSelection = vi.fn();
    const onRestoreQuote = vi.fn();
    const onJumpToQuote = vi.fn();
    let streamCalls = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/api/v1/ai/actions')) {
        streamCalls += 1;
        return createSseStreamResponse([
          'event:meta\ndata:{"requestId":"r-q1","action":"ask","provider":"openrouter","providerLabel":"OpenRouter","model":"openai/gpt-4o-mini","responseLanguage":"it","passageUsed":"teorema di Bayes","chunkCount":1}\n\n',
          'event:delta\ndata:{"delta":"Aggiorna la probabilità a posteriori."}\n\n',
          'event:done\ndata:{"requestId":"r-q1","inputTokens":60,"outputTokens":10,"status":"succeeded"}\n\n',
        ]);
      }
      return new Response('{}', { status: 200 });
    });

    const quoteAttachment = {
      id: 'q-att-1',
      quote: 'teorema di Bayes',
      locator: {
        kind: 'pdf' as const,
        page: 6,
        quote: { prefix: '', exact: 'teorema di Bayes', suffix: '' },
        rects: [],
      },
      documentId: 'doc-pdf-1',
      locationLabel: 'p. 6',
    };

    const { rerender } = render(
      <MemoryRouter>
        <I18nProvider initialLocale="it">
          <AiPanelContent
            documentId="doc-pdf-1"
            documentLanguage="it"
            chapterTitle="Probabilità"
            selectedQuote={quoteAttachment.quote}
            attachedQuote={quoteAttachment}
            onClearSelection={onClearSelection}
            onRestoreQuote={onRestoreQuote}
            onJumpToQuote={onJumpToQuote}
            initialAction={null}
            aiKeys={{
              keys: [
                {
                  provider: 'openrouter',
                  last4: '4f2a',
                  verifiedAt: '2026-12-30T00:00:00Z',
                  updatedAt: '2026-12-30T00:00:00Z',
                },
              ],
              defaultProvider: 'openrouter',
              defaultModel: 'openai/gpt-4o-mini',
            }}
            defaultResponseLanguage="ui"
            getActiveSectionText={() => 'Testo pagina 6 sul teorema di Bayes.'}
            onSaveAsNote={onSaveAsNote}
            onClose={() => {}}
            hideHeader
            compactStudioMode
            isTabActive
          />
        </I18nProvider>
      </MemoryRouter>
    );

    // Allegato visibile con posizione cliccabile, focus sul composer, ZERO chiamate AI automatiche
    expect(screen.getByTestId('ai-passage-used')).toHaveTextContent('teorema di Bayes');
    expect(screen.getByTestId('ai-passage-jump-location')).toHaveTextContent('p. 6');
    await waitFor(() => {
      expect(screen.getByTestId('ai-question-input')).toHaveFocus();
    });
    expect(streamCalls).toBe(0);

    await user.click(screen.getByTestId('ai-passage-jump-location'));
    expect(onJumpToQuote).toHaveBeenCalledWith(quoteAttachment);

    // Chip Spiega compila la casella senza inviare
    await user.click(screen.getByTestId('ai-action-explain'));
    expect(screen.getByTestId('ai-question-input')).not.toHaveValue('');
    expect(streamCalls).toBe(0);

    // Invio: consuma allegato dal composer, mostra citazione nella bolla e risponde in streaming
    await user.click(screen.getByTestId('ai-send-question'));
    expect(onClearSelection).toHaveBeenCalledTimes(1);
    expect(await screen.findByTestId('ai-stream-output')).toHaveTextContent(
      'Aggiorna la probabilità a posteriori.'
    );
    expect(streamCalls).toBe(1);
    expect(screen.getByTestId('tutor-active-bubble-quote')).toHaveTextContent('teorema di Bayes');

    // Simula il genitore che ha pulito l'allegato dopo onClearSelection
    rerender(
      <MemoryRouter>
        <I18nProvider initialLocale="it">
          <AiPanelContent
            documentId="doc-pdf-1"
            documentLanguage="it"
            chapterTitle="Probabilità"
            selectedQuote={null}
            attachedQuote={null}
            onClearSelection={onClearSelection}
            onRestoreQuote={onRestoreQuote}
            onJumpToQuote={onJumpToQuote}
            initialAction={null}
            aiKeys={{
              keys: [
                {
                  provider: 'openrouter',
                  last4: '4f2a',
                  verifiedAt: '2026-12-30T00:00:00Z',
                  updatedAt: '2026-12-30T00:00:00Z',
                },
              ],
              defaultProvider: 'openrouter',
              defaultModel: 'openai/gpt-4o-mini',
            }}
            defaultResponseLanguage="ui"
            getActiveSectionText={() => 'Testo pagina 6 sul teorema di Bayes.'}
            onSaveAsNote={onSaveAsNote}
            onClose={() => {}}
            hideHeader
            compactStudioMode
            isTabActive
          />
        </I18nProvider>
      </MemoryRouter>
    );

    expect(screen.queryByTestId('ai-passage-used')).toBeNull();

    // «Salva come nota» ancora la nota al passaggio originale anche dopo l'auto-consumo
    await user.click(screen.getByTestId('ai-save-as-note-button'));
    expect(onSaveAsNote).toHaveBeenCalledWith(
      'Aggiorna la probabilità a posteriori.',
      true,
      expect.objectContaining({
        scope: 'document',
        documentId: 'doc-pdf-1',
        quoteAttachment,
      })
    );

    // «Riusa citazione» ripristina il passaggio nel composer
    await user.click(screen.getByTestId('tutor-reuse-quote-button'));
    expect(onRestoreQuote).toHaveBeenCalledWith(quoteAttachment);
  });
});
