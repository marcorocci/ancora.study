import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18nProvider';
import {
  countStudioWords,
  estimateStudioCostUsd,
  formatMindMapAsMarkdown,
  formatSummaryAsMarkdown,
  type ParsedStudioCitation,
  parseStudioCitation,
} from '../lib/studioApi';
import { StudioWorkspacePanel, type WorkspaceRightTab } from './StudioWorkspacePanel';

describe('Fase 9 — Workspace Studio AI delimitato per range, Mappa interattiva e Quaderno inline', () => {
  beforeEach(() => {
    document.cookie = 'XSRF-TOKEN=f9-csrf';
    window.localStorage.setItem('ancora.locale', 'it');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('F_101_F_102_F_103_parsesStudioCitationsEstimatesCostAndFormatsMarkdown', () => {
    expect(parseStudioCitation('[p. 14]')).toEqual({
      kind: 'page',
      page: 14,
      label: 'p. 14',
    });
    expect(parseStudioCitation('[§ 3]')).toEqual({
      kind: 'section',
      sectionIndex: 2,
      label: '§ 3',
    });
    expect(parseStudioCitation('[13:14]')).toEqual({
      kind: 'media',
      seconds: 794,
      label: '13:14',
    });
    expect(parseStudioCitation('[01:02:05]')).toEqual({
      kind: 'media',
      seconds: 3725,
      label: '01:02:05',
    });
    expect(parseStudioCitation('')).toBeNull();

    expect(countStudioWords('  Merge   sort divide et impera  ')).toBe(5);
    expect(estimateStudioCostUsd(400, 'openrouter', 'openai/gpt-4o-mini')).toBe('<0.001');
    expect(estimateStudioCostUsd(2500, 'anthropic', 'claude-3-5-sonnet')).not.toBe('0.000');

    const mapMd = formatMindMapAsMarkdown(
      {
        rootLabel: 'Divide et Impera',
        branches: [
          {
            id: 'b1',
            label: 'Merge Sort',
            summary: 'Ordinamento ricorsivo',
            citation: '[p. 12]',
            children: [
              { id: 'b1-1', label: 'Combine', detail: 'Fusione lineare', citation: '[p. 14]' },
            ],
          },
        ],
      },
      'Pag. 12–16'
    );
    expect(mapMd).toContain('# Divide et Impera (Pag. 12–16)');
    expect(mapMd).toContain('**Merge Sort**');
    expect(mapMd).toContain('Combine: Fusione lineare [p. 14]');

    const sumMd = formatSummaryAsMarkdown(
      {
        title: 'Sintesi Cap. 2',
        overview: 'Panoramica algoritmica.',
        keyPoints: [{ heading: 'Ricorrenza', detail: 'T(n) = 2T(n/2) + cn', citation: '[p. 14]' }],
        keyTerms: [{ term: 'Invariante', definition: 'Proprietà vera a ogni passo', citation: '[p. 12]' }],
      },
      'Pag. 12–16'
    );
    expect(sumMd).toContain('## Punti chiave');
    expect(sumMd).toContain('**Invariante**');
  });

  it('F_101_NF_46_F_102_F_103_F_104_F_105_F_107_enforcesRangeGuardrailGeneratesToolsJumpsCitationsAndEditsNotesInline', async () => {
    const user = userEvent.setup({ delay: null });
    const jumpedTargets: ParsedStudioCitation[] = [];
    const savedStudioCards: Array<{ type: string; front: string; back: string; citation: string }> = [];
    const savedNotes: string[] = [];
    const updatedNotes: Array<{ id: string; body: string }> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = init?.method ?? 'GET';

      if (url.endsWith('/api/v1/ai/models?provider=openrouter')) {
        return new Response(
          JSON.stringify({
            provider: 'openrouter',
            models: [{ id: 'openai/gpt-4o-mini', name: 'GPT-4o Mini', provider: 'openrouter' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.endsWith('/studio/artifacts') && method === 'GET') {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.endsWith('/studio/generate') && method === 'POST') {
        const reqHeaders = new Headers(init?.headers);
        expect(reqHeaders.get('content-type')).toContain('application/json');
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          kind: string;
          rangeLabel: string;
          rangeText: string;
        };

        if (body.kind === 'summary') {
          return new Response(
            JSON.stringify({
              kind: 'summary',
              artifact: {
                id: 'art-sum-1',
                documentId: 'doc-clrs',
                kind: 'summary',
                title: 'Merge Sort in sintesi',
                rangeMode: 'range',
                rangeLabel: body.rangeLabel,
                rangeStart: 2,
                rangeEnd: 4,
                payload: {
                  title: 'Merge Sort in sintesi',
                  overview: 'Suddivisione ricorsiva e combinazione ordinata.',
                  keyPoints: [
                    {
                      heading: 'Complessità ottima',
                      detail: 'Tempo O(n log n) anche nel caso peggiore',
                      citation: '[p. 4]',
                    },
                  ],
                  keyTerms: [
                    {
                      term: 'Sentinella',
                      definition: 'Valore limite per semplificare il ciclo Merge',
                      citation: '[p. 3]',
                    },
                  ],
                },
                provider: 'openrouter',
                model: 'openai/gpt-4o-mini',
                wordCount: 42,
                inputTokens: 120,
                outputTokens: 80,
                createdAt: '2026-11-20T09:00:00Z',
              },
              proposedCards: [],
              provider: 'openrouter',
              model: 'openai/gpt-4o-mini',
              responseLanguage: 'it',
              wordCount: 42,
              inputTokens: 120,
              outputTokens: 80,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        if (body.kind === 'mindmap') {
          return new Response(
            JSON.stringify({
              kind: 'mindmap',
              artifact: {
                id: 'art-map-1',
                documentId: 'doc-clrs',
                kind: 'mindmap',
                title: 'Albero Divide et Impera',
                rangeMode: 'range',
                rangeLabel: body.rangeLabel,
                rangeStart: 2,
                rangeEnd: 4,
                payload: {
                  rootLabel: 'Albero Divide et Impera',
                  branches: [
                    {
                      id: 'b1',
                      label: 'Fase Combine',
                      summary: 'Unione ordinata lineare',
                      citation: '[p. 4]',
                      children: [
                        {
                          id: 'b1-1',
                          label: 'Confronto in testa',
                          detail: 'Scelta del minimo tra L e R',
                          citation: '[p. 4]',
                        },
                      ],
                    },
                  ],
                },
                provider: 'openrouter',
                model: 'openai/gpt-4o-mini',
                wordCount: 42,
                inputTokens: 130,
                outputTokens: 90,
                createdAt: '2026-11-20T09:01:00Z',
              },
              proposedCards: [],
              provider: 'openrouter',
              model: 'openai/gpt-4o-mini',
              responseLanguage: 'it',
              wordCount: 42,
              inputTokens: 130,
              outputTokens: 90,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        if (body.kind === 'flashcards') {
          return new Response(
            JSON.stringify({
              kind: 'flashcards',
              artifact: null,
              proposedCards: [
                {
                  type: 'qa',
                  front: 'Quanto costa Merge su n elementi?',
                  back: 'Theta(n)',
                  citation: '[p. 4]',
                },
                {
                  type: 'cloze',
                  front: 'L’altezza dell’albero di ricorsione è {{c1::log2 n}}.',
                  back: 'log2 n',
                  citation: '[p. 4]',
                },
              ],
              provider: 'openrouter',
              model: 'openai/gpt-4o-mini',
              responseLanguage: 'it',
              wordCount: 42,
              inputTokens: 110,
              outputTokens: 70,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        return new Response(
          JSON.stringify({
            kind: 'quiz',
            artifact: {
              id: 'art-quiz-1',
              documentId: 'doc-clrs',
              kind: 'quiz',
              title: 'Quiz su Merge Sort',
              rangeMode: 'range',
              rangeLabel: body.rangeLabel,
              rangeStart: 2,
              rangeEnd: 4,
              payload: {
                title: 'Quiz su Merge Sort',
                questions: [
                  {
                    id: 'q1',
                    question: 'Qual è la complessità spaziale ausiliaria di Merge Sort standard?',
                    options: ['O(1)', 'O(n)', 'O(n^2)', 'O(2^n)'],
                    correctIndex: 1,
                    explanation: 'Richiede array temporanei L e R di dimensione complessiva n.',
                    citation: '[p. 3]',
                  },
                ],
              },
              provider: 'openrouter',
              model: 'openai/gpt-4o-mini',
              wordCount: 42,
              inputTokens: 120,
              outputTokens: 85,
              createdAt: '2026-11-20T09:02:00Z',
            },
            proposedCards: [],
            provider: 'openrouter',
            model: 'openai/gpt-4o-mini',
            responseLanguage: 'it',
            wordCount: 42,
            inputTokens: 120,
            outputTokens: 85,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(null, { status: 204 });
    });

    const addedFreeNotes: string[] = [];
    const updatedBookCards: Array<{ id: string; front: string; back: string }> = [];
    let extractCalls = 0;

    function Wrapper() {
      const [tab, setTab] = React.useState<WorkspaceRightTab>('ai');
      return (
        <MemoryRouter>
          <I18nProvider>
            <StudioWorkspacePanel
              documentId="doc-clrs"
              documentLanguage="en"
              renderKind="pdf"
              currentUnit={2}
              totalUnits={120}
              chapterTitle="Cap. 2"
              activeTab={tab}
              onChangeTab={setTab}
              externalRangePreset={null}
              selectedQuote={null}
              initialAction={null}
              aiKeys={{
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
              }}
              defaultResponseLanguage="ui"
              highlights={[
                {
                  id: 'hl-1',
                  documentId: 'doc-clrs',
                  color: 'yellow',
                  locator: {
                    kind: 'pdf',
                    page: 2,
                    quote: { prefix: '', exact: 'Divide the problem', suffix: '' },
                    rects: [],
                  },
                  quote: 'Divide the problem',
                  note: 'Nota iniziale',
                  createdAt: '2026-11-20T08:00:00Z',
                  updatedAt: '2026-11-20T08:00:00Z',
                  deletedAt: null,
                },
              ]}
              notes={[
                {
                  id: 'note-1',
                  documentId: 'doc-clrs',
                  body: 'Appunto su Insertion Sort',
                  createdAt: '2026-11-20T08:05:00Z',
                  updatedAt: '2026-11-20T08:05:00Z',
                  deletedAt: null,
                },
              ]}
              cards={[
                {
                  id: 'card-saved-1',
                  documentId: 'doc-clrs',
                  documentTitle: 'Introduction to Algorithms',
                  type: 'qa',
                  front: 'Invariante di ciclo in Insertion Sort?',
                  back: 'Il sottoarray A[1..j-1] è già ordinato.',
                  locator: {
                    kind: 'pdf',
                    page: 2,
                    quote: { prefix: '', exact: 'Insertion Sort', suffix: '' },
                    rects: [],
                  },
                  locationLabel: 'Pag. 2',
                  due: '2026-11-21T08:00:00Z',
                  elapsedDays: 0,
                  scheduledDays: 1,
                  reps: 0,
                  lapses: 0,
                  state: 'new',
                  createdAt: '2026-11-20T08:10:00Z',
                  updatedAt: '2026-11-20T08:10:00Z',
                },
              ]}
              colorFilter="all"
              onChangeColorFilter={() => {}}
              extractUnitRangeText={async (from, to) => {
                extractCalls += 1;
                return `[p. ${from}] Testo estratto dalle pagine ${from} fino a ${to} con formule algoritmiche.`;
              }}
              getActiveSectionText={() => '[p. 2] Pagina attiva'}
              onJumpCitation={(t) => jumpedTargets.push(t)}
              onJumpToHighlight={() => {}}
              onSaveAsNote={async (md) => {
                savedNotes.push(md);
              }}
              onConfirmCard={async () => {}}
              onSaveStudioCard={async (c) => {
                savedStudioCards.push(c);
              }}
              onUpdateCard={async (c, front, back) => {
                updatedBookCards.push({ id: c.id, front, back });
              }}
              onAddFreeNote={async (body) => {
                addedFreeNotes.push(body);
              }}
              onUpdateFreeNote={async (n, body) => {
                updatedNotes.push({ id: n.id, body });
              }}
              onDeleteFreeNote={() => {}}
              onUpdateHighlightNote={async () => {}}
              onDeleteHighlight={() => {}}
              onClose={() => {}}
            />
          </I18nProvider>
        </MemoryRouter>
      );
    }

    const React = await import('react');
    render(<Wrapper />);

    // 0. Verifica popup centrato ⚙️ Impostazioni Studio AI (Modello + Lingua risposta)
    expect(screen.queryByTestId('studio-ai-settings-modal')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('studio-ai-settings-toggle'));
    expect(await screen.findByTestId('studio-ai-settings-modal')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Fatto' }));
    await waitFor(() => {
      expect(screen.queryByTestId('studio-ai-settings-modal')).not.toBeInTheDocument();
    });

    // 1. Verifica assenza di glitch/riestrazione cambiando tra le 3 tab Studio -> Tutor -> Quaderno -> Studio
    await waitFor(() => {
      expect(screen.getByTestId('studio-range-preview')).toHaveTextContent(/parole/);
    });
    const callsBeforeTabSwitch = extractCalls;
    await user.click(screen.getByTestId('studio-tab-tutor'));
    await user.click(screen.getByTestId('studio-tab-notebook'));
    await user.click(screen.getByTestId('studio-tab-ai'));
    await new Promise((r) => setTimeout(r, 120));
    expect(extractCalls).toBe(callsBeforeTabSwitch);

    // Zero duplicazioni (1A): in Studio NON compaiono le carte già salvate, che vivono solo in Quaderno!
    expect(screen.queryByTestId('studio-saved-cards-row')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('studio-tab-notebook'));
    expect(screen.getByTestId('notebook-open-saved-cards-modal')).toBeVisible();
    await user.click(screen.getByTestId('notebook-open-saved-cards-modal'));
    expect(await screen.findByTestId('studio-saved-cards-modal-view')).toHaveTextContent(
      'Invariante di ciclo in Insertion Sort?'
    );
    await user.click(screen.getByTestId('studio-toggle-card-backs'));
    expect(screen.getByText('Tocca per scoprire la risposta')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Chiudi vista Studio' }));
    await user.click(screen.getByTestId('studio-tab-ai'));

    // 1b. Verifica Range Pill compatta su 1 riga, apertura cassetto e guardrail > 25 pagine (NF-46)
    await waitFor(() => {
      expect(screen.getByTestId('studio-range-preview')).toHaveTextContent(/parole/);
    });

    await user.click(screen.getByTestId('studio-range-pill'));
    await user.click(screen.getByRole('button', { name: 'Intervallo' }));
    const toInput = screen.getByTestId('studio-range-to');
    await user.clear(toInput);
    await user.type(toInput, '45');

    expect(await screen.findByTestId('studio-range-guardrail')).toBeVisible();
    expect(screen.getByTestId('studio-gen-summary')).toBeDisabled();

    // Riporta entro il limite valido (Pag. 2–4) e richiude la pillola ambito
    await user.clear(toInput);
    await user.type(toInput, '4');
    await waitFor(() => {
      expect(screen.queryByTestId('studio-range-guardrail')).not.toBeInTheDocument();
      expect(screen.getByTestId('studio-gen-summary')).toBeEnabled();
    });
    await user.click(screen.getByTestId('studio-range-pill'));

    // 2. Clicca Riassunto -> si apre la Modale di Configurazione dedicata (Opzione B), sceglie Formule + Focus e genera (F-102)
    await user.click(screen.getByTestId('studio-gen-summary'));
    expect(await screen.findByTestId('studio-tool-config-modal')).toBeVisible();
    await user.click(screen.getByTestId('studio-opt-summary-formulas'));
    await user.type(
      screen.getByTestId('studio-tool-focus-input'),
      'Concentrati sulla complessità O(n log n)'
    );
    await user.click(screen.getByTestId('studio-tool-confirm-generate'));

    expect(await screen.findByTestId('studio-viewer-modal')).toBeVisible();
    expect(await screen.findByTestId('studio-summary-view')).toHaveTextContent(
      'Complessità ottima'
    );
    await user.click(screen.getAllByTestId('studio-citation-jump')[0]!);
    expect(jumpedTargets[0]).toEqual({ kind: 'page', page: 4, label: 'p. 4' });
    await waitFor(() => {
      expect(screen.queryByTestId('studio-viewer-modal')).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('studio-artifact-card')).toBeVisible();

    // 3. Clicca Mappa -> apre Modale Configurazione Mappa, sceglie Panoramica e genera (F-103)
    await user.click(screen.getByTestId('studio-gen-mindmap'));
    expect(await screen.findByTestId('studio-tool-config-modal')).toBeVisible();
    await user.click(screen.getByTestId('studio-opt-mindmap-overview'));
    await user.click(screen.getByTestId('studio-tool-confirm-generate'));

    expect(await screen.findByTestId('studio-mindmap-view')).toHaveTextContent(
      'Albero Divide et Impera'
    );
    await user.click(screen.getByTestId('mindmap-save-note-button'));
    expect(savedNotes.some((n) => n.includes('Albero Divide et Impera'))).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Chiudi vista Studio' }));
    await waitFor(() => {
      expect(screen.queryByTestId('studio-viewer-modal')).not.toBeInTheDocument();
    });

    // 4. Clicca Mazzo Carte -> apre Modale Configurazione Carte (12 carte · Solo D/R), genera e usa Salva tutte (F-104, F-46)
    await user.click(screen.getByTestId('studio-gen-flashcards'));
    expect(await screen.findByTestId('studio-tool-config-modal')).toBeVisible();
    await user.click(screen.getByTestId('studio-opt-cards-count-12'));
    await user.click(screen.getByTestId('studio-opt-cards-format-qa'));
    await user.click(screen.getByTestId('studio-tool-confirm-generate'));

    expect(await screen.findByTestId('studio-proposed-deck')).toBeVisible();
    await user.click(screen.getByTestId('studio-save-all-cards'));
    await waitFor(() => {
      expect(savedStudioCards).toHaveLength(2);
      expect(screen.queryByTestId('studio-viewer-modal')).not.toBeInTheDocument();
    });

    // 5. Clicca Quiz -> apre Modale Configurazione Quiz (Esame), genera, sbaglia risposta e trasforma in flashcard (F-105)
    await user.click(screen.getByTestId('studio-gen-quiz'));
    expect(await screen.findByTestId('studio-tool-config-modal')).toBeVisible();
    await user.click(screen.getByTestId('studio-opt-quiz-diff-exam'));
    await user.click(screen.getByTestId('studio-tool-confirm-generate'));

    expect(await screen.findByTestId('studio-quiz-view')).toBeVisible();
    await user.click(screen.getByTestId('quiz-option-0-0')); // O(1) è errata (corretta = 1 -> O(n))
    const turnMistakesBtn = await screen.findByTestId('studio-quiz-mistakes-to-cards');
    await user.click(turnMistakesBtn);
    await screen.findByTestId('studio-proposed-deck');
    expect(screen.getByLabelText('Fronte 1')).toHaveValue(
      'Qual è la complessità spaziale ausiliaria di Merge Sort standard?'
    );
    await user.click(screen.getByRole('button', { name: 'Chiudi vista Studio' }));
    expect(await screen.findByTestId('studio-deck-summary-row')).toBeVisible();

    // 6. Passa a Quaderno: verifica carte salvate, nota contestuale [p. 2] e modifica inline nota (F-107)
    await user.click(screen.getByTestId('studio-tab-notebook'));
    expect(await screen.findByTestId('studio-notebook-view')).toBeVisible();
    expect(screen.getByTestId('notebook-card-item')).toHaveTextContent(
      'Invariante di ciclo in Insertion Sort?'
    );
    await user.click(screen.getByTestId('notebook-edit-card-button'));
    const cardFrontInput = screen.getByTestId('notebook-edit-card-front');
    await user.clear(cardFrontInput);
    await user.type(cardFrontInput, 'Invariante aggiornato Insertion Sort?');
    await user.click(screen.getByTestId('notebook-save-card-edit'));
    expect(updatedBookCards[0]?.front).toBe('Invariante aggiornato Insertion Sort?');

    // Nota libera legata alla pagina corrente [p. 2]
    expect(screen.getByTestId('notebook-note-context-toggle')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await user.type(
      screen.getByTestId('notebook-free-note-input'),
      'Dimostrazione per induzione'
    );
    await user.click(screen.getByRole('button', { name: 'Aggiungi nota' }));
    await waitFor(() => {
      expect(addedFreeNotes).toEqual(['[p. 2] Dimostrazione per induzione']);
    });

    await user.click(screen.getByTestId('notebook-edit-note-button'));
    const editArea = screen.getByTestId('notebook-edit-note-textarea');
    await user.clear(editArea);
    await user.type(editArea, 'Appunto aggiornato inline su Merge Sort');
    await user.click(screen.getByTestId('notebook-save-note-edit'));
    await waitFor(() => {
      expect(updatedNotes).toEqual([
        { id: 'note-1', body: 'Appunto aggiornato inline su Merge Sort' },
      ]);
    });
  }, 30_000);

  it('F_101_unlocksCurrentPageButtonsAutomaticallyWhenPdfFinishesBootingOnFirstLoadOrRefresh', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/v1/ai/models?provider=openrouter')) {
        return new Response(
          JSON.stringify({
            provider: 'openrouter',
            models: [{ id: 'openai/gpt-4o-mini', name: 'GPT-4o Mini', provider: 'openrouter' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/studio/artifacts')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(null, { status: 204 });
    });

    const React = await import('react');
    let pdfLoaded = false;

    function BootRaceHarness() {
      const [readyTick, setReadyTick] = React.useState(0);
      const [totalPages, setTotalPages] = React.useState(0);

      React.useEffect(() => {
        // Simula PDF.js che termina l'apertura del PDF 220ms dopo il mount iniziale (currentUnit resta 12!)
        const timer = setTimeout(() => {
          pdfLoaded = true;
          setTotalPages(1312);
          setReadyTick(1);
        }, 220);
        return () => clearTimeout(timer);
      }, []);

      return (
        <MemoryRouter>
          <I18nProvider>
            <StudioWorkspacePanel
              documentId="doc-clrs-boot"
              documentLanguage="en"
              renderKind="pdf"
              currentUnit={12}
              totalUnits={totalPages}
              readerReadyTick={readyTick}
              chapterTitle=""
              activeTab="ai"
              onChangeTab={() => {}}
              externalRangePreset={null}
              selectedQuote={null}
              initialAction={null}
              aiKeys={{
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
              }}
              defaultResponseLanguage="ui"
              highlights={[]}
              notes={[]}
              colorFilter="all"
              onChangeColorFilter={() => {}}
              extractUnitRangeText={async (from) =>
                pdfLoaded ? `[p. ${from}] Merge sort divides the input array into two halves.` : ''
              }
              getActiveSectionText={() => ''}
              onJumpCitation={() => {}}
              onJumpToHighlight={() => {}}
              onSaveAsNote={async () => {}}
              onConfirmCard={async () => {}}
              onSaveStudioCard={async () => {}}
              onAddFreeNote={async () => {}}
              onUpdateFreeNote={async () => {}}
              onDeleteFreeNote={() => {}}
              onUpdateHighlightNote={async () => {}}
              onDeleteHighlight={() => {}}
              onClose={() => {}}
            />
          </I18nProvider>
        </MemoryRouter>
      );
    }

    render(<BootRaceHarness />);

    // All'istante 0 il PDF non è ancora pronto -> pulsanti disattivati
    expect(screen.getByTestId('studio-gen-summary')).toBeDisabled();

    // Appena PDF.js notifica onContentReady (senza cliccare Intervallo!), Pagina corrente si sblocca da sola!
    await waitFor(
      () => {
        expect(screen.getByTestId('studio-gen-summary')).toBeEnabled();
        expect(screen.getByTestId('studio-gen-mindmap')).toBeEnabled();
        expect(screen.getByTestId('studio-gen-flashcards')).toBeEnabled();
        expect(screen.getByTestId('studio-gen-quiz')).toBeEnabled();
      },
      { timeout: 2000 }
    );
    expect(screen.getByTestId('studio-range-preview')).toHaveTextContent('Pagina 12');
    expect(screen.getByTestId('studio-range-preview')).toHaveTextContent(/11 parole/);
  });

  it('F_108_tutorDisplaysSnipPreviewFocusesInputStreamsVisionMathWithKatexAndOpensExpandedModal', async () => {
    const user = userEvent.setup({ delay: null });
    const capturedBodies: Array<Record<string, unknown>> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/v1/ai/models')) {
        return new Response(
          JSON.stringify({
            provider: 'openrouter',
            models: [{ id: 'google/gemini-2.0-flash-001', name: 'Gemini Flash', provider: 'openrouter' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/studio/artifacts')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/ai/actions')) {
        capturedBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        const sse = [
          'event:meta\ndata:{"requestId":"r-snip-1","action":"ask","provider":"openrouter","providerLabel":"OpenRouter","model":"google/gemini-2.0-flash-001","responseLanguage":"it","passageUsed":"[Ritaglio visivo [p. 15]]","chunkCount":1}\n\n',
          'event:delta\ndata:{"delta":"La relazione di ricorrenza\\n\\n$$T(n) = 2T(n/2) + \\\\Theta(n)$$\\n\\nha complessità asintotica $O(n \\\\log n)$."}\n\n',
          'event:done\ndata:{"requestId":"r-snip-1","inputTokens":820,"outputTokens":38,"status":"succeeded"}\n\n',
        ].join('');
        return new Response(sse, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const sampleSnipPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';

    render(
      <MemoryRouter>
        <I18nProvider>
          <StudioWorkspacePanel
            documentId="doc-clrs-snip"
            documentLanguage="en"
            renderKind="pdf"
            currentUnit={15}
            totalUnits={1312}
            readerReadyTick={1}
            chapterTitle="Cap. 4 · Divide-and-Conquer"
            activeTab="tutor"
            onChangeTab={() => {}}
            externalRangePreset={null}
            selectedQuote={null}
            activeSnip={{
              id: 'snip-15-1',
              imageDataUrl: sampleSnipPng,
              pageNumber: 15,
              citation: '[p. 15]',
              pageContextText: '[p. 15] Master method for recurrences.',
            }}
            onClearSnip={() => {}}
            onStartSnip={() => {}}
            initialAction={null}
            aiKeys={{
              keys: [
                {
                  provider: 'openrouter',
                  last4: '9a1b',
                  verifiedAt: '2026-11-20T08:00:00Z',
                  updatedAt: '2026-11-20T08:00:00Z',
                },
              ],
              defaultProvider: 'openrouter',
              defaultModel: 'google/gemini-2.0-flash-001',
            }}
            defaultResponseLanguage="ui"
            highlights={[]}
            notes={[]}
            colorFilter="all"
            onChangeColorFilter={() => {}}
            extractUnitRangeText={async () => '[p. 15] Master method'}
            getActiveSectionText={() => '[p. 15] Master method'}
            onJumpCitation={() => {}}
            onJumpToHighlight={() => {}}
            onSaveAsNote={async () => {}}
            onConfirmCard={async () => {}}
            onSaveStudioCard={async () => {}}
            onAddFreeNote={async () => {}}
            onUpdateFreeNote={async () => {}}
            onDeleteFreeNote={() => {}}
            onUpdateHighlightNote={async () => {}}
            onDeleteHighlight={() => {}}
            onClose={() => {}}
          />
        </I18nProvider>
      </MemoryRouter>
    );

    // Decisione 2A: non parte da solo, mostra miniatura + i 3 bottoni rapidi per matematica/figura/pseudocodice
    expect(screen.getByTestId('tutor-snip-preview')).toBeVisible();
    expect(screen.getByTestId('tutor-snip-action-math')).toBeEnabled();
    expect(screen.getByTestId('tutor-snip-action-figure')).toBeEnabled();
    expect(screen.getByTestId('tutor-snip-action-code')).toBeEnabled();
    expect(capturedBodies).toHaveLength(0);

    // Clicca «Decifra formula passo-passo» -> invia imageDataUrl e renderizza KaTeX!
    await user.click(screen.getByTestId('tutor-snip-action-math'));

    expect(await screen.findByTestId('rendered-math-block')).toBeInTheDocument();
    expect(await screen.findByTestId('rendered-math-inline')).toBeInTheDocument();
    expect(capturedBodies[0]?.imageDataUrl).toBe(sampleSnipPng);

    // Decisione 1A: il pulsante «Espandi» apre la conversazione Tutor nella modale ampia centrata
    await user.click(screen.getByTestId('tutor-expand-modal-button'));
    expect(await screen.findByTestId('tutor-expanded-modal')).toBeVisible();
    expect(screen.getByTestId('ai-stream-output-modal')).toBeVisible();
  });
});
