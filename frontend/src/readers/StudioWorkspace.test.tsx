import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18nProvider';
import {
  assertValidStudioGenerateResponse,
  countStudioWords,
  estimateStudioCostUsd,
  extractNoteContextCitation,
  formatFeynmanAsMarkdown,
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
        // Simula latenza asincrona per verificare lo stato "in preparazione" stile NotebookLM
        await new Promise((r) => setTimeout(r, 60));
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

    // 1. Verifica assenza dello specchietto ridondante in Studio + zero riestrazioni cambiando tra le 3 tab
    expect(screen.queryByTestId('studio-range-selector')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId('studio-gen-summary')).toBeEnabled();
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

    // 2. Clicca Riassunto -> apre Modale Configurazione (unico punto per ambito + opzioni), verifica guardrail > 25 pag. (NF-46)
    await user.click(screen.getByTestId('studio-gen-summary'));
    expect(await screen.findByTestId('studio-tool-config-modal')).toBeVisible();
    await waitFor(() => {
      expect(screen.getByTestId('studio-modal-range-preview')).toHaveTextContent(/parole/);
    });

    await user.click(screen.getByRole('button', { name: 'Intervallo' }));
    const toInput = screen.getByTestId('studio-modal-range-to');
    await user.clear(toInput);
    await user.type(toInput, '45');

    expect(await screen.findByTestId('studio-range-guardrail')).toBeVisible();
    expect(screen.getByTestId('studio-tool-confirm-generate')).toBeDisabled();

    // Riporta entro il limite valido (Pag. 2–4), sceglie Formule + Focus e avvia generazione asincrona stile NotebookLM (F-102)
    await user.clear(toInput);
    await user.type(toInput, '4');
    await waitFor(() => {
      expect(screen.queryByTestId('studio-range-guardrail')).not.toBeInTheDocument();
      expect(screen.getByTestId('studio-tool-confirm-generate')).toBeEnabled();
    });

    await user.click(screen.getByTestId('studio-opt-summary-formulas'));
    await user.type(
      screen.getByTestId('studio-tool-focus-input'),
      'Concentrati sulla complessità O(n log n)'
    );
    await user.click(screen.getByTestId('studio-tool-confirm-generate'));

    // Stile NotebookLM: il modale si chiude subito, compare l'elemento "in preparazione" e NON si apre da solo il viewer!
    expect(screen.queryByTestId('studio-tool-config-modal')).not.toBeInTheDocument();
    expect(screen.getByTestId('studio-generating-item')).toBeVisible();
    expect(screen.queryByTestId('studio-viewer-modal')).not.toBeInTheDocument();

    // Al termine diventa una card cliccabile in Materiali generati (ancora chiusa finché l'utente non clicca!)
    expect(await screen.findByTestId('studio-artifact-card')).toBeVisible();
    expect(screen.queryByTestId('studio-generating-item')).not.toBeInTheDocument();
    expect(screen.queryByTestId('studio-viewer-modal')).not.toBeInTheDocument();
    expect(screen.getByTestId('studio-unread-dot')).toBeInTheDocument();

    await user.click(screen.getByTestId('studio-open-artifact-modal'));
    expect(await screen.findByTestId('studio-viewer-modal')).toBeVisible();
    expect(await screen.findByTestId('studio-summary-view')).toHaveTextContent(
      'Complessità ottima'
    );
    await user.click(screen.getAllByTestId('studio-citation-jump')[0]!);
    expect(jumpedTargets[0]).toEqual({ kind: 'page', page: 4, label: 'p. 4' });
    await waitFor(() => {
      expect(screen.queryByTestId('studio-viewer-modal')).not.toBeInTheDocument();
    });

    // 3. Clicca Mappa -> genera in background, poi clicca l'elemento pronto per aprirlo (F-103)
    await user.click(screen.getByTestId('studio-gen-mindmap'));
    expect(await screen.findByTestId('studio-tool-config-modal')).toBeVisible();
    await user.click(screen.getByTestId('studio-opt-mindmap-overview'));
    await user.click(screen.getByTestId('studio-tool-confirm-generate'));
    expect(screen.queryByTestId('studio-tool-config-modal')).not.toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getAllByTestId('studio-open-artifact-modal')).toHaveLength(2);
    });
    expect(screen.queryByTestId('studio-viewer-modal')).not.toBeInTheDocument();

    await user.click(screen.getAllByTestId('studio-open-artifact-modal')[0]!);
    expect(await screen.findByTestId('studio-mindmap-view')).toHaveTextContent(
      'Albero Divide et Impera'
    );
    await user.click(screen.getByTestId('mindmap-save-note-button'));
    expect(savedNotes.some((n) => n.includes('Albero Divide et Impera'))).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Chiudi vista Studio' }));
    await waitFor(() => {
      expect(screen.queryByTestId('studio-viewer-modal')).not.toBeInTheDocument();
    });

    // 4. Clicca Mazzo Carte -> genera in background in Materiali generati, poi apre e usa Salva tutte (F-104, F-46)
    await user.click(screen.getByTestId('studio-gen-flashcards'));
    expect(await screen.findByTestId('studio-tool-config-modal')).toBeVisible();
    await user.click(screen.getByTestId('studio-opt-cards-count-12'));
    await user.click(screen.getByTestId('studio-opt-cards-format-qa'));
    await user.click(screen.getByTestId('studio-tool-confirm-generate'));
    expect(screen.queryByTestId('studio-tool-config-modal')).not.toBeInTheDocument();

    expect(await screen.findByTestId('studio-deck-summary-row')).toBeVisible();
    expect(screen.queryByTestId('studio-viewer-modal')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('studio-open-deck-modal'));

    expect(await screen.findByTestId('studio-proposed-deck')).toBeVisible();
    await user.click(screen.getByTestId('studio-save-all-cards'));
    await waitFor(() => {
      expect(savedStudioCards).toHaveLength(2);
      expect(screen.queryByTestId('studio-viewer-modal')).not.toBeInTheDocument();
    });

    // 5. Clicca Quiz -> genera in background, clicca per aprirlo, sbaglia risposta e trasforma in flashcard (F-105)
    await user.click(screen.getByTestId('studio-gen-quiz'));
    expect(await screen.findByTestId('studio-tool-config-modal')).toBeVisible();
    await user.click(screen.getByTestId('studio-opt-quiz-diff-exam'));
    await user.click(screen.getByTestId('studio-tool-confirm-generate'));
    expect(screen.queryByTestId('studio-tool-config-modal')).not.toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getAllByTestId('studio-open-artifact-modal')).toHaveLength(3);
    });
    await user.click(screen.getAllByTestId('studio-open-artifact-modal')[0]!);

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
    expect(screen.getByTestId('notebook-note-saved-toast')).toBeVisible();

    // Scorciatoia Ctrl+Invio salva una seconda nota direttamente dal composer sticky
    const noteInput = screen.getByTestId('notebook-free-note-input');
    await user.type(noteInput, 'Nota rapida con tastiera');
    fireEvent.keyDown(noteInput, { key: 'Enter', ctrlKey: true });
    await waitFor(() => {
      expect(addedFreeNotes).toContain('[p. 2] Nota rapida con tastiera');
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
  }, 45_000);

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
    const user = userEvent.setup({ delay: null });
    await waitFor(
      () => {
        expect(screen.getByTestId('studio-gen-summary')).toBeEnabled();
        expect(screen.getByTestId('studio-gen-mindmap')).toBeEnabled();
        expect(screen.getByTestId('studio-gen-flashcards')).toBeEnabled();
        expect(screen.getByTestId('studio-gen-quiz')).toBeEnabled();
      },
      { timeout: 2000 }
    );
    await user.click(screen.getByTestId('studio-gen-summary'));
    expect(await screen.findByTestId('studio-modal-range-preview')).toHaveTextContent('Pagina 12');
    expect(screen.getByTestId('studio-modal-range-preview')).toHaveTextContent(/11 parole/);
  });

  it('F_108_tutorDisplaysSnipPreviewPrefillsComposerWithoutAutoSendSwitchesSendStopAndRendersNestedLatexWithKatex', async () => {
    const user = userEvent.setup({ delay: null });
    const capturedBodies: Array<Record<string, unknown>> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/v1/ai/models')) {
        return new Response(
          JSON.stringify({
            provider: 'openrouter',
            models: [
              {
                id: 'google/gemini-2.5-flash-lite',
                name: 'Gemini 2.5 Flash Lite',
                provider: 'openrouter',
                inputCostPerMillionUsd: 0.1,
                outputCostPerMillionUsd: 0.4,
                vision: true,
              },
            ],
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
        await new Promise((r) => setTimeout(r, 60));
        const sse = [
          'event:meta\ndata:{"requestId":"r-snip-1","action":"ask","provider":"openrouter","providerLabel":"OpenRouter","model":"google/gemini-2.5-flash-lite","responseLanguage":"it","passageUsed":"[Ritaglio visivo [p. 15]]","chunkCount":1}\n\n',
          'event:delta\ndata:{"delta":"La coda usa il sottoarray **$Q[1 : n]$** e l\'attributo **$Q.\\\\text{size}$** (oppure `$Q.\\\\text{max_size}$`):\\n\\n$$T(n) = 2T(n/2) + \\\\Theta(n)$$\\n\\nha complessità $O(n \\\\log n)$."}\n\n',
          'event:done\ndata:{"requestId":"r-snip-1","inputTokens":820,"outputTokens":46,"status":"succeeded"}\n\n',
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

    const onClearSnip = vi.fn();
    const onRestoreSnip = vi.fn();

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
            activeChapterRange={{
              title: '4.5 Master method',
              start: 12,
              end: 15,
            }}
            selectedQuote={null}
            activeSnip={{
              id: 'snip-15-1',
              imageDataUrl: sampleSnipPng,
              pageNumber: 15,
              citation: '[p. 15]',
              pageContextText: '[p. 15] Master method for recurrences.',
              rect: [0.1, 0.2, 0.5, 0.3],
            }}
            onClearSnip={onClearSnip}
            onRestoreSnip={onRestoreSnip}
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
              defaultModel: 'google/gemini-2.5-flash-lite',
            }}
            defaultResponseLanguage="ui"
            highlights={[]}
            notes={[]}
            colorFilter="all"
            onChangeColorFilter={() => {}}
            extractUnitRangeText={async (from, to) =>
              `[p. ${from}..${to}] Definizioni preliminari della coda Q[1:n] e Master method`
            }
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

    // Pillola Contesto Tutor stile NotebookLM: chiusa di default su Pagina 15, apribile per scegliere Capitolo o Intervallo!
    const ctxPill = screen.getByTestId('tutor-context-pill');
    expect(ctxPill).toHaveTextContent('Pagina 15');
    expect(ctxPill).toHaveAttribute('aria-expanded', 'false');
    await user.click(ctxPill);
    expect(screen.getByTestId('tutor-context-drawer')).toBeVisible();

    // Verifica guardrail NF-46 nel contesto del Tutor (> 25 pagine)
    await user.click(screen.getByTestId('tutor-mode-range'));
    const tutorTo = screen.getByTestId('tutor-range-to');
    await user.clear(tutorTo);
    await user.type(tutorTo, '50');
    expect(await screen.findByTestId('tutor-context-guardrail')).toBeVisible();

    // Seleziona con 1 clic «Capitolo attuale» (p. 12–15): sblocca e arricchisce anche lo Snip con le definizioni precedenti!
    await user.click(screen.getByTestId('tutor-mode-chapter'));
    await waitFor(() => {
      expect(screen.queryByTestId('tutor-context-guardrail')).not.toBeInTheDocument();
      expect(ctxPill).toHaveTextContent('4.5 Master method (Pag. 12–15)');
    });
    await user.click(ctxPill); // richiude il selettore compatto

    // Nessun chip preselezionato di default (aria-pressed="false" su tutti e 4, incluso Traduci)
    expect(screen.getByTestId('tutor-snip-preview')).toBeVisible();
    const translateChip = screen.getByTestId('tutor-snip-action-translate');
    const mathChip = screen.getByTestId('tutor-snip-action-math');
    const figChip = screen.getByTestId('tutor-snip-action-figure');
    const codeChip = screen.getByTestId('tutor-snip-action-code');
    expect(translateChip).toHaveAttribute('aria-pressed', 'false');
    expect(mathChip).toHaveAttribute('aria-pressed', 'false');
    expect(figChip).toHaveAttribute('aria-pressed', 'false');
    expect(codeChip).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('ai-send-question')).toBeDisabled();
    expect(capturedBodies).toHaveLength(0);

    // Miniatura nel composer cliccabile per ingrandimento in lightbox z-[80]
    await user.click(screen.getByTestId('tutor-snip-zoom-btn'));
    expect(await screen.findByTestId('tutor-snip-lightbox')).toBeVisible();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByTestId('tutor-snip-lightbox')).not.toBeInTheDocument();
    });

    // Cliccando «Decifra formula passo-passo» popola il composer ma NON invia subito la richiesta!
    await user.click(mathChip);
    expect(mathChip).toHaveAttribute('aria-pressed', 'true');
    expect(
      (screen.getByTestId('ai-question-input') as HTMLTextAreaElement).value.length
    ).toBeGreaterThan(20);
    expect(screen.getByTestId('ai-send-question')).toBeEnabled();
    expect(capturedBodies).toHaveLength(0);

    // L'invio parte solo premendo la freccetta (che durante lo stream cambia stato in Stop!) e auto-consuma il ritaglio
    await user.click(screen.getByTestId('ai-send-question'));
    expect(onClearSnip).toHaveBeenCalledTimes(1);
    expect(await screen.findByTestId('ai-stop-button')).toBeVisible();
    expect(screen.getByTestId('tutor-active-bubble-snip')).toBeVisible();

    expect(await screen.findByTestId('rendered-math-block')).toBeInTheDocument();
    await waitFor(() => {
      // 4 espressioni inline: **$Q[1 : n]$**, **$Q.\text{size}$**, `$Q.\text{max_size}$`, $O(n \log n)$
      expect(screen.getAllByTestId('rendered-math-inline')).toHaveLength(4);
    });
    expect(screen.getByTestId('ai-stream-output').textContent).not.toContain('$Q[1 : n]$');
    expect(screen.getByTestId('ai-stream-output').textContent).not.toContain('$Q.\\text{size}$');
    expect(capturedBodies[0]?.imageDataUrl).toBe(sampleSnipPng);
    expect(String(capturedBodies[0]?.context ?? '')).toContain('[p. 12..15]');

    // Decisione 1A: il pulsante «Espandi» apre la conversazione Tutor nella modale ampia centrata
    await user.click(screen.getByTestId('tutor-expand-modal-button'));
    expect(await screen.findByTestId('tutor-expanded-modal')).toBeVisible();
    expect(screen.getByTestId('ai-stream-output-modal')).toBeVisible();
  });

  it('ADR_0017_tutorAutoCapturesScannedPdfPageForVisionAndBlocksNonVisionModelFailFast', async () => {
    const user = userEvent.setup({ delay: null });
    const capturedBodies: Array<Record<string, unknown>> = [];
    const autoPagePng =
      'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
    const onCaptureCurrentPage = vi.fn(async () => ({
      id: 'page-vision-4-1',
      imageDataUrl: autoPagePng,
      pageNumber: 4,
      citation: '[p. 4]',
      pageContextText: '[p. 4]',
      rect: [0, 0, 1, 1] as [number, number, number, number],
      isFullPageAutoVision: true,
    }));

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/v1/ai/models')) {
        return new Response(
          JSON.stringify({
            provider: 'pro',
            models: [
              {
                id: 'google/gemini-2.5-flash-lite',
                name: 'Gemini 2.5 Flash Lite',
                provider: 'pro',
                inputCostPerMillionUsd: 0.1,
                outputCostPerMillionUsd: 0.4,
                vision: true,
              },
              {
                id: 'text/no-vision',
                name: 'Text Only',
                provider: 'pro',
                inputCostPerMillionUsd: 0.1,
                outputCostPerMillionUsd: 0.4,
                vision: false,
              },
            ],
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
          'event:meta\ndata:{"requestId":"r-auto-1","action":"ask","provider":"pro","providerLabel":"AI Pro","model":"google/gemini-2.5-flash-lite","responseLanguage":"it","passageUsed":"[Ritaglio visivo [p. 4]]","chunkCount":1}\n\n',
          'event:delta\ndata:{"delta":"Traduzione della pagina scansionata."}\n\n',
          'event:done\ndata:{"requestId":"r-auto-1","inputTokens":600,"outputTokens":20,"status":"succeeded"}\n\n',
        ].join('');
        return new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const extractEmptyRange = async () => '';
    const getEmptyActiveText = () => '';
    const emptyHighlights: never[] = [];
    const emptyNotes: never[] = [];
    const noop = () => {};
    const noopAsync = async () => {};

    const { rerender } = render(
      <MemoryRouter>
        <I18nProvider>
          <StudioWorkspacePanel
            documentId="doc-montenegrino"
            documentLanguage={null}
            renderKind="pdf"
            currentUnit={4}
            totalUnits={34}
            readerReadyTick={1}
            chapterTitle="Pagina 4 di 34"
            activeTab="tutor"
            onChangeTab={noop}
            externalRangePreset={null}
            selectedQuote={null}
            activeSnip={null}
            onCaptureCurrentPage={onCaptureCurrentPage}
            ocrStatus="recommended"
            aiKeys={{
              keys: [],
              defaultProvider: null,
              defaultModel: null,
              proIncludedAvailable: true,
              aiBillingMode: 'auto',
              proDefaultModel: 'google/gemini-2.5-flash-lite',
              proModels: [
                {
                  id: 'google/gemini-2.5-flash-lite',
                  name: 'Gemini 2.5 Flash Lite',
                  provider: 'pro',
                  inputCostPerMillionUsd: 0.1,
                  outputCostPerMillionUsd: 0.4,
                  vision: true,
                },
              ],
            }}
            defaultResponseLanguage="ui"
            highlights={emptyHighlights}
            notes={emptyNotes}
            colorFilter="all"
            onChangeColorFilter={noop}
            extractUnitRangeText={extractEmptyRange}
            getActiveSectionText={getEmptyActiveText}
            onJumpCitation={noop}
            onJumpToHighlight={noop}
            onSaveAsNote={noopAsync}
            onConfirmCard={noopAsync}
            onSaveStudioCard={noopAsync}
            onAddFreeNote={noopAsync}
            onUpdateFreeNote={noopAsync}
            onDeleteFreeNote={noop}
            onUpdateHighlightNote={noopAsync}
            onDeleteHighlight={noop}
            onClose={noop}
          />
        </I18nProvider>
      </MemoryRouter>
    );

    expect(await screen.findByTestId('tutor-scanned-vision-notice')).toBeVisible();
    await user.type(screen.getByTestId('ai-question-input'), 'Traduci questa pagina');
    await user.click(screen.getByTestId('ai-send-question'));

    expect(await screen.findByTestId('ai-stream-output')).toHaveTextContent(
      'Traduzione della pagina scansionata.'
    );
    await waitFor(() => {
      expect(screen.getByTestId('ai-send-question')).toBeInTheDocument();
    });
    expect(onCaptureCurrentPage).toHaveBeenCalledTimes(1);
    expect(capturedBodies).toHaveLength(1);
    expect(capturedBodies[0]?.imageDataUrl).toBe(autoPagePng);
    expect(capturedBodies[0]?.selection).not.toBe('Pagina 4 di 34');

    // Con modello vision: false -> blocco fail-fast client prima di chiamare /api/v1/ai/actions
    rerender(
      <MemoryRouter>
        <I18nProvider>
          <StudioWorkspacePanel
            documentId="doc-montenegrino"
            documentLanguage={null}
            renderKind="pdf"
            currentUnit={4}
            totalUnits={34}
            readerReadyTick={1}
            chapterTitle="Pagina 4 di 34"
            activeTab="tutor"
            onChangeTab={noop}
            externalRangePreset={null}
            selectedQuote={null}
            activeSnip={null}
            onCaptureCurrentPage={onCaptureCurrentPage}
            aiKeys={{
              keys: [],
              defaultProvider: null,
              defaultModel: null,
              proIncludedAvailable: true,
              aiBillingMode: 'auto',
              proDefaultModel: 'text/no-vision',
              proModels: [
                {
                  id: 'text/no-vision',
                  name: 'Text Only',
                  provider: 'pro',
                  inputCostPerMillionUsd: 0.1,
                  outputCostPerMillionUsd: 0.4,
                  vision: false,
                },
              ],
            }}
            defaultResponseLanguage="ui"
            highlights={emptyHighlights}
            notes={emptyNotes}
            colorFilter="all"
            onChangeColorFilter={noop}
            extractUnitRangeText={extractEmptyRange}
            getActiveSectionText={getEmptyActiveText}
            onJumpCitation={noop}
            onJumpToHighlight={noop}
            onSaveAsNote={noopAsync}
            onConfirmCard={noopAsync}
            onSaveStudioCard={noopAsync}
            onAddFreeNote={noopAsync}
            onUpdateFreeNote={noopAsync}
            onDeleteFreeNote={noop}
            onUpdateHighlightNote={noopAsync}
            onDeleteHighlight={noop}
            onClose={noop}
          />
        </I18nProvider>
      </MemoryRouter>
    );

    expect(await screen.findByTestId('tutor-scanned-vision-notice')).toBeVisible();
    await user.type(screen.getByTestId('ai-question-input'), 'Traduci di nuovo');
    await user.click(screen.getByTestId('ai-send-question'));
    expect(await screen.findByTestId('ai-error-banner')).toHaveTextContent(/non supporta le immagini/i);
    expect(capturedBodies).toHaveLength(1);
  });

  it('F_113_F_114_F_115_supportsMultiSourceProjectCitationsScopeUnifiedNotebookAndCrossSourceJump', async () => {
    const projectSources = [
      { documentId: 'doc-cormen', title: 'Introduction to Algorithms' },
      { documentId: 'doc-slides', title: 'Slide Corso ASD' },
      { documentId: 'doc-video', title: 'Videolezione Grafi' },
    ];

    expect(
      parseStudioCitation('[S2 · Slide Corso ASD, p. 4]', projectSources)
    ).toEqual({
      kind: 'page',
      page: 4,
      label: 'Slide Corso ASD · p. 4',
      sourceIndex: 2,
      sourceDocumentId: 'doc-slides',
      sourceTitle: 'Slide Corso ASD',
    });

    expect(
      parseStudioCitation('[S1 · Introduction to Algorithms, § 3]', projectSources)
    ).toEqual({
      kind: 'section',
      sectionIndex: 2,
      label: 'Introduction to Algorithms · § 3',
      sourceIndex: 1,
      sourceDocumentId: 'doc-cormen',
      sourceTitle: 'Introduction to Algorithms',
    });

    expect(
      parseStudioCitation('[S3 · Videolezione Grafi, 08:15]', projectSources)
    ).toEqual({
      kind: 'media',
      seconds: 495,
      label: 'Videolezione Grafi · 08:15',
      sourceIndex: 3,
      sourceDocumentId: 'doc-video',
      sourceTitle: 'Videolezione Grafi',
    });

    const user = userEvent.setup({ delay: null });
    const jumpedCitations: ParsedStudioCitation[] = [];
    const jumpedProjectHighlights: string[] = [];
    const addedProjectNotes: string[] = [];
    const savedCards: Array<{ front: string; sourceDocumentId?: string | null }> = [];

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

      if (url.endsWith('/api/v1/projects/proj-algo/studio/artifacts') && method === 'GET') {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.endsWith('/api/v1/projects/proj-algo/studio/generate') && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          kind: string;
          scopeMode: string;
        };
        expect(body.scopeMode).toBe('project_sources');
        return new Response(
          JSON.stringify({
            kind: 'flashcards',
            artifact: null,
            proposedCards: [
              {
                type: 'qa',
                front: 'Qual è la complessità di Dijkstra con heap binario?',
                back: 'O((V + E) log V)',
                citation: '[S2 · Slide Corso ASD, p. 4]',
                sourceDocumentId: 'doc-slides',
              },
            ],
            provider: 'openrouter',
            model: 'openai/gpt-4o-mini',
            responseLanguage: 'it',
            wordCount: 320,
            inputTokens: 210,
            outputTokens: 95,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response('{}', { status: 200 });
    });

    function ProjectHarness() {
      const [tab, setTab] = React.useState<WorkspaceRightTab>('ai');
      return (
        <MemoryRouter>
          <I18nProvider>
            <StudioWorkspacePanel
              documentId="doc-cormen"
              projectContext={{
                projectId: 'proj-algo',
                projectTitle: 'Esame Algoritmi',
                sources: [
                  {
                    documentId: 'doc-cormen',
                    title: 'Introduction to Algorithms',
                    author: 'Cormen',
                    language: 'en',
                    originalFormat: 'pdf',
                    renderKind: 'pdf',
                    status: 'ready',
                    pageCount: 120,
                    durationMs: null,
                    hasCover: false,
                    position: 0,
                    aiEnabled: true,
                    readingProgress: 0.25,
                    addedAt: '2026-11-21T10:00:00Z',
                  },
                  {
                    documentId: 'doc-slides',
                    title: 'Slide Corso ASD',
                    author: 'Prof. Rossi',
                    language: 'it',
                    originalFormat: 'pdf',
                    renderKind: 'pdf',
                    status: 'ready',
                    pageCount: 30,
                    durationMs: null,
                    hasCover: false,
                    position: 1,
                    aiEnabled: true,
                    readingProgress: 0.5,
                    addedAt: '2026-11-21T10:01:00Z',
                  },
                ],
                notebook: {
                  projectId: 'proj-algo',
                  highlights: [
                    {
                      id: 'hl-slide-1',
                      documentId: 'doc-slides',
                      documentTitle: 'Slide Corso ASD',
                      renderKind: 'pdf',
                      color: 'yellow',
                      locator: {
                        kind: 'pdf',
                        page: 4,
                        quote: { prefix: '', exact: 'Rilassamento archi', suffix: '' },
                      },
                      quote: 'Rilassamento archi',
                      note: null,
                      createdAt: '2026-11-21T10:05:00Z',
                      updatedAt: '2026-11-21T10:05:00Z',
                    },
                  ],
                  cards: [],
                  notes: [
                    {
                      id: 'note-proj-1',
                      documentId: null,
                      documentTitle: null,
                      projectId: 'proj-algo',
                      body: 'Confrontare dimostrazione Cormen con le slide',
                      createdAt: '2026-11-21T10:06:00Z',
                      updatedAt: '2026-11-21T10:06:00Z',
                    },
                  ],
                },
                onAddProjectNote: async (body) => {
                  addedProjectNotes.push(body);
                },
                onJumpToProjectHighlight: (hl) => {
                  jumpedProjectHighlights.push(`${hl.documentId}:${hl.id}`);
                },
              }}
              documentLanguage="en"
              renderKind="pdf"
              currentUnit={1}
              totalUnits={120}
              readerReadyTick={1}
              chapterTitle="Cap. 1"
              activeTab={tab}
              onChangeTab={setTab}
              externalRangePreset={null}
              selectedQuote={null}
              aiKeys={{
                keys: [
                  {
                    provider: 'openrouter',
                    last4: '1234',
                    verifiedAt: '2026-11-21T08:00:00Z',
                    updatedAt: '2026-11-21T08:00:00Z',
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
              extractUnitRangeText={async () => '[p. 1] Intro'}
              getActiveSectionText={() => '[p. 1] Intro'}
              onJumpCitation={(target) => jumpedCitations.push(target)}
              onJumpToHighlight={() => {}}
              onSaveAsNote={async () => {}}
              onConfirmCard={async () => {}}
              onSaveStudioCard={async (p) => {
                savedCards.push({ front: p.front, sourceDocumentId: p.sourceDocumentId });
              }}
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

    const React = await import('react');
    render(<ProjectHarness />);

    // 1. Generazione Mazzo Carte sull'ambito multi-sorgente «Sorgenti [✓] (2)»
    await user.click(screen.getByTestId('studio-gen-flashcards'));
    expect(await screen.findByTestId('studio-mode-project-sources')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await user.click(screen.getByTestId('studio-tool-confirm-generate'));

    const openDeckBtn = await screen.findByTestId('studio-open-deck-modal');
    await user.click(openDeckBtn);

    // Cliccando la citazione [Slide Corso ASD · p. 4] emette anche sourceDocumentId='doc-slides'
    const citJumpBtn = await screen.findByTestId('studio-citation-jump');
    expect(citJumpBtn).toHaveTextContent('Slide Corso ASD · p. 4');
    await user.click(citJumpBtn);
    expect(jumpedCitations).toHaveLength(1);
    expect(jumpedCitations[0]).toMatchObject({
      kind: 'page',
      page: 4,
      sourceDocumentId: 'doc-slides',
    });

    // Riapre e salva la carta proposta: conserva sourceDocumentId='doc-slides'
    await user.click(screen.getByTestId('studio-open-deck-modal'));
    await user.click(await screen.findByTestId('studio-save-single-card'));
    expect(savedCards).toEqual([
      {
        front: 'Qual è la complessità di Dijkstra con heap binario?',
        sourceDocumentId: 'doc-slides',
      },
    ]);

    // 2. Quaderno unificato di progetto: filtri fonte, salto sottolineatura cross-libro, nota di progetto ed export .md (dal menu Esporta)
    await user.click(screen.getByTestId('studio-tab-notebook'));
    await user.click(screen.getByTestId('notebook-export-menu-button'));
    expect(screen.getByTestId('export-project-markdown-link')).toHaveAttribute(
      'href',
      '/api/v1/projects/proj-algo/export.md'
    );
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('notebook-export-menu')).toBeNull();
    expect(screen.getByText(/Rilassamento archi/)).toBeVisible();
    await user.click(screen.getByText(/Rilassamento archi/));
    expect(jumpedProjectHighlights).toEqual(['doc-slides:hl-slide-1']);

    // Filtro «Solo fonte aperta» nasconde la sottolineatura di doc-slides quando è aperto doc-cormen
    await user.click(screen.getByTestId('notebook-source-active'));
    expect(screen.queryByText(/Rilassamento archi/)).not.toBeInTheDocument();
    await user.click(screen.getByTestId('notebook-source-all'));
    expect(screen.getByText(/Rilassamento archi/)).toBeVisible();

    // Aggiunta di una nota generale del progetto (default scollegato dalla singola pagina in modalità Progetto)
    await user.type(
      screen.getByTestId('notebook-free-note-input'),
      'Ripassare teorema fondamentale prima dello scritto'
    );
    await user.click(screen.getByRole('button', { name: /Aggiungi nota/i }));
    expect(addedProjectNotes).toEqual(['Ripassare teorema fondamentale prima dello scritto']);
  });

  it('F_171_F_172_F_173_parsesRangeCitationsFormatsFeynmanMarkdownWithinLimitAndValidatesCaptivePortal', () => {
    expect(parseStudioCitation('[p. 12–14]')).toEqual({
      kind: 'page',
      page: 12,
      label: 'p. 12–14',
    });
    expect(parseStudioCitation('[pp. 12-14 ↗]')).toEqual({
      kind: 'page',
      page: 12,
      label: 'p. 12–14',
    });
    expect(parseStudioCitation('[§ 2-3]')).toEqual({
      kind: 'section',
      sectionIndex: 1,
      label: '§ 2–3',
    });
    expect(parseStudioCitation('[02:10-03:00]')).toEqual({
      kind: 'media',
      seconds: 130,
      label: '02:10–03:00',
    });
    expect(
      parseStudioCitation('[S1 · Manuale, p. 12–14 ↗]', [
        { documentId: 'doc-1', title: 'Manuale' },
      ])
    ).toEqual({
      kind: 'page',
      page: 12,
      label: 'Manuale · p. 12–14',
      sourceIndex: 1,
      sourceTitle: 'Manuale',
      sourceDocumentId: 'doc-1',
    });

    const hugeMd = formatFeynmanAsMarkdown(
      {
        title: 'Verifica Feynman · Analisi',
        studentExplanation: 'a'.repeat(6000),
        overview: 'b'.repeat(5000),
        accuratePoints: [{ concept: 'C1', detail: 'c'.repeat(5000), citation: '[p. 1]' }],
        imprecisions: [{ studentClaim: 'd'.repeat(3000), correction: 'e'.repeat(3000), citation: '[p. 2]' }],
        omissions: [{ concept: 'O1', detail: 'f'.repeat(4000), citation: '[p. 3]' }],
        gapCards: [],
      },
      'Pag. 1–3'
    );
    expect(hugeMd.length).toBeLessThanOrEqual(19_500);
    expect(hugeMd.endsWith('…')).toBe(true);

    expect(() => assertValidStudioGenerateResponse(undefined, 'feynman')).toThrow();
    expect(() =>
      assertValidStudioGenerateResponse(
        {
          kind: 'feynman',
          artifact: null,
          proposedCards: [],
          provider: 'openrouter',
          model: 'm',
          responseLanguage: 'it',
          wordCount: 10,
          inputTokens: 1,
          outputTokens: 1,
        },
        'feynman'
      )
    ).toThrow();
  });

  it('F_170_to_F_173_feynmanComposerControlsVeilPreservesDraftOnErrorResolvesArtifactSourceOrderAndDeduplicatesGapCards', async () => {
    const user = userEvent.setup({ delay: null });
    const veilCalls: boolean[] = [];
    const jumped: ParsedStudioCitation[] = [];
    let attempt = 0;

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
      if (url.endsWith('/projects/proj-f17/studio/generate') && method === 'POST') {
        attempt++;
        if (attempt === 1) {
          return new Response(JSON.stringify({ code: 'ai-provider-error', detail: 'Provider occupato' }), {
            status: 502,
            headers: { 'Content-Type': 'application/problem+json' },
          });
        }
        return new Response(
          JSON.stringify({
            kind: 'feynman',
            artifact: {
              id: 'art-feynman-1',
              documentId: null,
              projectId: 'proj-f17',
              // Ordine originale al momento della generazione: S1 = doc-b (anche se poi deselezionata!), S2 = doc-a
              sourceDocumentIds: ['doc-b', 'doc-a'],
              kind: 'feynman',
              title: 'Verifica Feynman · Divide et Impera',
              rangeMode: 'project_sources',
              rangeLabel: '2 sorgenti del progetto',
              rangeStart: null,
              rangeEnd: null,
              payload: {
                title: 'Verifica Feynman · Divide et Impera',
                studentExplanation: 'Merge sort divide a metà e ricombina in tempo lineare.',
                overview: 'Buona sintesi generale.',
                accuratePoints: [
                  { concept: 'Suddivisione', detail: 'Corretta.', citation: '[S1 · Slide B, p. 4–5]' },
                ],
                imprecisions: [
                  { studentClaim: 'fusione generica', correction: 'Fusione lineare Θ(n).', citation: '[S2 · Manuale A, p. 12]' },
                ],
                omissions: [
                  { concept: 'Caso base', detail: 'Array di 1 elemento.', citation: '[S1 · Slide B, p. 6]' },
                ],
                gapCards: [
                  {
                    type: 'qa',
                    front: 'Quanto costa la fase Merge?',
                    back: 'Θ(n)',
                    citation: '[S2 · Manuale A, p. 12]',
                    sourceDocumentId: 'doc-a',
                  },
                ],
              },
              provider: 'openrouter',
              model: 'openai/gpt-4o-mini',
              wordCount: 500,
              inputTokens: 200,
              outputTokens: 120,
              createdAt: '2026-11-29T20:00:00Z',
            },
            proposedCards: [],
            provider: 'openrouter',
            model: 'openai/gpt-4o-mini',
            responseLanguage: 'it',
            wordCount: 500,
            inputTokens: 200,
            outputTokens: 120,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    function FeynmanHarness() {
      const [veil, setVeil] = React.useState(false);
      return (
        <MemoryRouter>
          <I18nProvider initialLocale="it">
            <StudioWorkspacePanel
              documentId="doc-a"
              projectContext={{
                projectId: 'proj-f17',
                projectTitle: 'Corso ASD',
                sources: [
                  // Nota: ora doc-a è spuntata (aiEnabled: true) e doc-b è deselezionata (aiEnabled: false)
                  {
                    documentId: 'doc-a',
                    title: 'Manuale A',
                    author: 'Cormen',
                    language: 'it',
                    originalFormat: 'pdf',
                    renderKind: 'pdf',
                    status: 'ready',
                    pageCount: 100,
                    durationMs: null,
                    hasCover: false,
                    position: 0,
                    aiEnabled: true,
                    readingProgress: 0.2,
                    addedAt: '2026-11-29T10:00:00Z',
                  },
                  {
                    documentId: 'doc-b',
                    title: 'Slide B',
                    author: 'Docente',
                    language: 'it',
                    originalFormat: 'pdf',
                    renderKind: 'pdf',
                    status: 'ready',
                    pageCount: 30,
                    durationMs: null,
                    hasCover: false,
                    position: 1,
                    aiEnabled: false,
                    readingProgress: 0.5,
                    addedAt: '2026-11-29T10:01:00Z',
                  },
                ],
                notebook: { projectId: 'proj-f17', highlights: [], cards: [], notes: [] },
                onAddProjectNote: async () => {},
                onJumpToProjectHighlight: () => {},
              }}
              documentLanguage="it"
              renderKind="pdf"
              currentUnit={2}
              totalUnits={100}
              readerReadyTick={1}
              chapterTitle="Cap. 2"
              activeTab="ai"
              onChangeTab={() => {}}
              externalRangePreset={null}
              selectedQuote={null}
              aiKeys={{
                keys: [
                  {
                    provider: 'openrouter',
                    last4: '1234',
                    verifiedAt: '2026-11-29T08:00:00Z',
                    updatedAt: '2026-11-29T08:00:00Z',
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
              extractUnitRangeText={async () => '[p. 2] Merge Sort divide e fonde.'}
              getActiveSectionText={() => '[p. 2] Merge Sort divide e fonde.'}
              onJumpCitation={(target) => jumped.push(target)}
              onJumpToHighlight={() => {}}
              onSaveAsNote={async () => {
                throw new Error('offline');
              }}
              onConfirmCard={async () => {}}
              onSaveStudioCard={async () => {}}
              onAddFreeNote={async () => {}}
              onUpdateFreeNote={async () => {}}
              onDeleteFreeNote={() => {}}
              onUpdateHighlightNote={async () => {}}
              onDeleteHighlight={() => {}}
              onClose={() => {}}
              feynmanVeilActive={veil}
              onRequestFeynmanVeil={(next) => {
                veilCalls.push(next);
                setVeil(next);
              }}
            />
          </I18nProvider>
        </MemoryRouter>
      );
    }

    const React = await import('react');
    render(<FeynmanHarness />);

    // 1. Apre Verifica Feynman -> richiede velo anti-sbirciata
    await user.click(screen.getByTestId('studio-gen-feynman'));
    expect(screen.getByTestId('studio-feynman-composer')).toBeVisible();
    expect(veilCalls[veilCalls.length - 1]).toBe(true);

    // Toggle velo interno (Mostra / Copri testo)
    await user.click(screen.getByTestId('studio-feynman-veil-toggle'));
    expect(veilCalls[veilCalls.length - 1]).toBe(false);
    await user.click(screen.getByTestId('studio-feynman-veil-toggle'));
    expect(veilCalls[veilCalls.length - 1]).toBe(true);

    // Sotto 10 caratteri il pulsante resta disabilitato
    const input = screen.getByTestId('studio-feynman-input');
    await user.type(input, 'corto');
    expect(screen.getByTestId('studio-feynman-submit')).toBeDisabled();

    // 2. Errore 502 preserva la bozza scritta (Invariante 6, I1)
    await user.clear(input);
    const fullText = 'Merge sort divide a metà e ricombina in tempo lineare.';
    await user.type(input, fullText);
    await user.click(screen.getByTestId('studio-feynman-submit'));
    expect(await screen.findByText(/Provider occupato/i)).toBeVisible();
    expect(screen.getByTestId('studio-feynman-input')).toHaveValue(fullText);

    // 3. Reinvio riuscito apre direttamente studio-feynman-view con le 3 sezioni semaforo
    await user.click(screen.getByTestId('studio-feynman-submit'));
    expect(await screen.findByTestId('studio-feynman-view')).toBeVisible();
    expect(screen.getByTestId('feynman-section-accurate')).toBeVisible();
    expect(screen.getByTestId('feynman-section-imprecisions')).toBeVisible();
    expect(screen.getByTestId('feynman-section-omissions')).toBeVisible();

    // Salva come nota gestisce l'errore in try/catch senza rejection non catturata (I4.2)
    await user.click(screen.getByTestId('studio-feynman-save-note'));

    // 4. Clic su [S1 · Slide B, p. 4–5] risolve doc-b usando artifact.sourceDocumentIds (I2.2)
    const jumpBtns = screen.getAllByTestId('studio-citation-jump');
    await user.click(jumpBtns[0]!);
    expect(jumped[0]).toMatchObject({ kind: 'page', page: 4, sourceDocumentId: 'doc-b' });

    // 5. Riapre artefatto Feynman e clicca due volte "Genera flashcard sulle lacune": zero duplicati (I4.3)
    await user.click(screen.getByTestId('studio-open-artifact-modal'));
    await user.click(await screen.findByTestId('studio-feynman-gaps-to-cards'));
    expect(await screen.findByTestId('studio-proposed-deck')).toBeVisible();
    expect(screen.getAllByTestId('studio-save-single-card')).toHaveLength(1);

    await user.keyboard('{Escape}');
    await user.click(screen.getByTestId('studio-open-artifact-modal'));
    await user.click(await screen.findByTestId('studio-feynman-gaps-to-cards'));
    expect(screen.getAllByTestId('studio-save-single-card')).toHaveLength(1);
  });

  it('ADR 0012: riassunto video in Progetto isola dal multi-sorgente, salva nota ancorata al video, filtri Quaderno e Studio', async () => {
    const user = userEvent.setup();
    const capturedStreamBodies: Array<Record<string, unknown>> = [];
    let deletedUrl = '';
    const jsonRes = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });
    const sseResponse = (chunks: string[]) =>
      new Response(chunks.join(''), {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
      });

    // 1. Parser citazioni note supporta intervalli e multi-sorgente
    const parsedRange = extractNoteContextCitation('[00:00–08:30] Sintesi tango');
    expect(parsedRange.citation).toMatchObject({ kind: 'media', seconds: 0, label: '00:00–08:30' });
    const parsedMulti = extractNoteContextCitation('[S2 · Lezione 2, 04:15] Nota incrociata', [
      { documentId: 'vid-1', title: 'Lezione 1' },
      { documentId: 'vid-2', title: 'Lezione 2' },
    ]);
    expect(parsedMulti.citation).toMatchObject({
      kind: 'media',
      seconds: 255,
      sourceDocumentId: 'vid-2',
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = init?.method ?? 'GET';
      if (url.includes('/api/v1/ai/models')) {
        return jsonRes({ provider: 'openrouter', models: [{ id: 'openai/gpt-4o-mini', label: 'GPT-4o mini' }] });
      }
      if (url.endsWith('/api/v1/projects/proj-vid/studio/artifacts') && method === 'GET') {
        return jsonRes([
          {
            id: 'art-single-1',
            documentId: 'vid-1',
            projectId: null,
            sourceDocumentIds: null,
            kind: 'summary',
            title: 'Riassunto Lezione 1',
            rangeMode: 'range',
            rangeLabel: 'Intero video (12:00)',
            rangeStart: 0,
            rangeEnd: 720,
            payload: {
              title: 'Riassunto Lezione 1',
              overview: 'Sintesi video 1 [00:15].',
              keyPoints: [],
              keyTerms: [],
            },
            provider: 'openrouter',
            model: 'openai/gpt-4o-mini',
            wordCount: 300,
            inputTokens: 100,
            outputTokens: 60,
            createdAt: '2026-12-09T10:00:00Z',
          },
          {
            id: 'art-proj-1',
            documentId: null,
            projectId: 'proj-vid',
            sourceDocumentIds: ['vid-1', 'vid-2'],
            kind: 'summary',
            title: 'Sintesi trasversale progetto',
            rangeMode: 'project_sources',
            rangeLabel: '2 sorgenti del progetto',
            rangeStart: null,
            rangeEnd: null,
            payload: {
              title: 'Sintesi trasversale progetto',
              overview: 'Confronto tra lezioni.',
              keyPoints: [],
              keyTerms: [],
            },
            provider: 'openrouter',
            model: 'openai/gpt-4o-mini',
            wordCount: 600,
            inputTokens: 200,
            outputTokens: 90,
            createdAt: '2026-12-09T09:00:00Z',
          },
        ]);
      }
      if (url.includes('/studio/artifacts/art-single-1') && method === 'DELETE') {
        deletedUrl = url;
        return new Response(null, { status: 204 });
      }
      if (url.endsWith('/api/v1/ai/estimate') && method === 'POST') {
        return jsonRes({
          wordCount: 420,
          chunkCount: 1,
          chunked: false,
          estimatedInputTokens: 600,
          estimatedOutputTokens: 350,
          estimatedCostUsd: 0.0003,
          provider: 'openrouter',
          model: 'openai/gpt-4o-mini',
        });
      }
      if (url.endsWith('/api/v1/ai/actions') && method === 'POST') {
        capturedStreamBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return sseResponse([
          'event:meta\ndata:{"requestId":"r-vid-1","action":"chapter_summary","provider":"openrouter","providerLabel":"OpenRouter","model":"openai/gpt-4o-mini","responseLanguage":"it","passageUsed":"Lezione 1 — Introduzione tango…","chunkCount":1}\n\n',
          'event:delta\ndata:{"delta":"- Postura e asse [00:15]"}\n\n',
          'event:done\ndata:{"requestId":"r-vid-1","inputTokens":120,"outputTokens":40,"status":"succeeded"}\n\n',
        ]);
      }
      return jsonRes({});
    });

    const savedNotes: Array<{ body: string; attach: boolean; options?: unknown }> = [];
    const openedSources: string[] = [];

    function Harness() {
      const [tab, setTab] = React.useState<'ai' | 'tutor' | 'notebook'>('ai');
      return (
        <MemoryRouter>
          <I18nProvider initialLocale="it">
            <StudioWorkspacePanel
              documentId="vid-1"
              projectContext={{
                projectId: 'proj-vid',
                projectTitle: 'Playlist Tango',
                sources: [
                  {
                    documentId: 'vid-1',
                    title: 'Lezione 1',
                    author: null,
                    language: 'it',
                    originalFormat: 'youtube',
                    renderKind: 'media',
                    status: 'ready',
                    pageCount: null,
                    durationMs: 720_000,
                    hasCover: false,
                    position: 0,
                    aiEnabled: true,
                    readingProgress: 0.1,
                    addedAt: '2026-12-09T09:00:00Z',
                    transcriptStatus: 'ready',
                  },
                  {
                    documentId: 'vid-2',
                    title: 'Lezione 2',
                    author: null,
                    language: 'it',
                    originalFormat: 'youtube',
                    renderKind: 'media',
                    status: 'ready',
                    pageCount: null,
                    durationMs: 600_000,
                    hasCover: false,
                    position: 1,
                    aiEnabled: true,
                    readingProgress: 0,
                    addedAt: '2026-12-09T09:01:00Z',
                    transcriptStatus: 'ready',
                  },
                ],
                notebook: {
                  projectId: 'proj-vid',
                  highlights: [],
                  cards: [],
                  notes: [
                    {
                      id: 'n-doc-1',
                      documentId: 'vid-1',
                      documentTitle: 'Lezione 1',
                      projectId: null,
                      body: 'Appunto sulla camminata senza minutaggio',
                      createdAt: '2026-12-09T09:10:00Z',
                      updatedAt: '2026-12-09T09:10:00Z',
                    },
                    {
                      id: 'n-proj-1',
                      documentId: null,
                      documentTitle: null,
                      projectId: 'proj-vid',
                      body: 'Sintesi trasversale generale',
                      createdAt: '2026-12-09T09:12:00Z',
                      updatedAt: '2026-12-09T09:12:00Z',
                    },
                  ],
                },
                onAddProjectNote: async () => {},
                onJumpToProjectHighlight: () => {},
                onOpenProjectSource: (docId) => openedSources.push(docId),
              }}
              documentLanguage="it"
              renderKind="media"
              currentUnit={90}
              totalUnits={720}
              chapterTitle="Lezione 1"
              activeTab={tab}
              onChangeTab={setTab}
              externalRangePreset={null}
              activeChapterRange={null}
              selectedQuote={null}
              initialAction="chapter_summary"
              actionTriggerId={1}
              aiKeys={{
                keys: [
                  {
                    provider: 'openrouter',
                    last4: '9999',
                    verifiedAt: '2026-12-09T08:00:00Z',
                    updatedAt: '2026-12-09T08:00:00Z',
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
              extractUnitRangeText={async () => '[00:00] Finestra 5 min'}
              getActiveSectionText={() => '[00:15] Trascrizione completa del video'}
              getChapterSummaryText={() => '[00:15] Trascrizione completa del video'}
              onJumpCitation={() => {}}
              onJumpToHighlight={() => {}}
              onSaveAsNote={async (body, attach, options) => {
                savedNotes.push({ body, attach, options });
              }}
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

    const React = await import('react');
    render(<Harness />);

    // 2. Studio: filtro Tutti / Fonte aperta sui Materiali generati + DELETE single-source usa /documents/
    expect(await screen.findByText('Riassunto Lezione 1')).toBeVisible();
    expect(screen.getByText('Sintesi trasversale progetto')).toBeVisible();
    await user.click(screen.getByTestId('studio-artifacts-filter-active'));
    expect(screen.getByText('Riassunto Lezione 1')).toBeVisible();
    expect(screen.queryByText('Sintesi trasversale progetto')).toBeNull();
    await user.click(screen.getByTestId('studio-open-artifact-modal'));
    await user.click(await screen.findByTestId('studio-summary-save-note'));
    expect(savedNotes[0]).toMatchObject({
      attach: false,
      options: { scope: 'document', documentId: 'vid-1' },
    });
    await user.keyboard('{Escape}');
    await user.click(screen.getByTestId('studio-delete-artifact'));
    await waitFor(() => {
      expect(deletedUrl).toContain('/api/v1/documents/vid-1/studio/artifacts/art-single-1');
    });

    // 3. Modale Studio mostra il chip «Questo video» (full_media)
    await user.click(screen.getByTestId('studio-gen-summary'));
    expect(await screen.findByTestId('studio-mode-full-media')).toBeVisible();
    await user.keyboard('{Escape}');

    // 4. Tutor: chapter_summary NON invia projectId/projectScopeMode, mostra «Basato su questo video» e salva su vid-1 con [00:15]
    await user.click(screen.getByTestId('studio-tab-tutor'));
    expect(await screen.findByTestId('ai-stream-output')).toHaveTextContent('Postura e asse');
    const capturedStreamBody = capturedStreamBodies[0];
    expect(capturedStreamBody).toBeDefined();
    expect(capturedStreamBody?.projectId).toBeUndefined();
    expect(capturedStreamBody?.projectScopeMode).toBeUndefined();
    expect(capturedStreamBody?.chapterText).toContain('Trascrizione completa del video');
    expect(screen.getByTestId('ai-passage-used')).toHaveTextContent('Basato su questo video');
    await user.click(screen.getByTestId('ai-save-as-note-button'));
    expect(savedNotes[1]).toMatchObject({
      attach: false,
      options: { scope: 'document', documentId: 'vid-1', unitCitation: '[00:15]' },
    });
    expect(savedNotes[1]?.body).toMatch(/^\[00:15\]/);

    // 5. Quaderno: 0 sottolineature -> niente chip colore; filtro posizione media «Intorno a»; ricerca; Note progetto; export fonte aperta; link fonte cliccabile
    await user.click(screen.getByTestId('studio-tab-notebook'));
    expect(screen.queryByRole('button', { name: 'Giallo' })).toBeNull();
    expect(screen.getByTestId('notebook-filter-current-page')).toHaveTextContent('Intorno a 01:30 (±2m)');
    await user.click(screen.getByTestId('notebook-note-source-jump'));
    expect(openedSources).toEqual(['vid-1']);

    await user.click(screen.getByTestId('notebook-source-project-notes'));
    expect(screen.getByText('Sintesi trasversale generale')).toBeVisible();
    expect(screen.queryByText('Appunto sulla camminata senza minutaggio')).toBeNull();

    await user.click(screen.getByTestId('notebook-source-active'));
    await user.click(screen.getByTestId('notebook-export-menu-button'));
    expect(screen.getByTestId('export-doc-markdown-link')).toHaveAttribute(
      'href',
      '/api/v1/documents/vid-1/export.md'
    );
    await user.keyboard('{Escape}');

    await user.type(screen.getByTestId('notebook-search-input'), 'camminata');
    expect(screen.getByText('Appunto sulla camminata senza minutaggio')).toBeVisible();
  });

  it('ADR_0015_collapsesLongNotesExpandsOnSearchAndCreationShowsFixedExportPopoverDirectFsrsReviewLinkAndPanelExpandToggle', async () => {
    const user = userEvent.setup({ delay: null });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/studio/artifacts')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const longBody =
      '[00:15] Prima riga del riassunto strutturato sul metodo scientifico.\n' +
      '- Seconda riga con dettaglio sperimentale importante e verifica.\n' +
      '- Terza riga sui controlli incrociati e bias di conferma.\n' +
      '- Quarta riga con PAROLA_CHIAVE_NASCOSTA per testare auto-espansione in ricerca.\n' +
      'Conclusione estesa con ulteriori note di approfondimento oltre 240 caratteri.';
    const shortBody = '[01:00] Nota breve senza collapse.';
    const nowPastIso = '2026-12-01T10:00:00Z';
    const farFutureIso = '2099-01-01T10:00:00Z';

    const longHighlightQuote =
      'Un esperimento controllato richiede la separazione rigorosa tra gruppo sperimentale e gruppo di controllo, riducendo sistematicamente le variabili confondenti esterne.';
    const longHighlightNote =
      'Spiegazione AI approfondita sul controllo sperimentale.\n' +
      '- Prima condizione: randomizzazione cieca dei campioni.\n' +
      '- Seconda condizione: replicabilità indipendente.\n' +
      '- Terza condizione: verifica statistica con CHIAVE_HL_LUNGA.';
    const longCardBack =
      'Tendenza cognitiva sistematica a cercare, interpretare e ricordare solo le prove che confermano le proprie convinzioni preesistenti, ignorando i controesempi sperimentali e le ipotesi alternative (CHIAVE_CARD_LUNGA).';
    const projHighlights = [
      {
        id: 'hl-long-1',
        documentId: 'vid-1',
        documentTitle: 'Lezione 1',
        renderKind: 'media' as const,
        color: 'yellow' as const,
        locator: { kind: 'media' as const, start_ms: 15_000, quote: longHighlightQuote },
        quote: longHighlightQuote,
        note: longHighlightNote,
        createdAt: '2026-12-10T09:00:00Z',
        updatedAt: '2026-12-10T09:00:00Z',
      },
    ];

    const toggleExpandSpy = vi.fn();

    const makeProps = (opts: {
      dueIso: string;
      isOffline?: boolean;
      panelExpanded?: boolean;
      extraNotes?: Array<{
        id: string;
        documentId: string | null;
        documentTitle: string | null;
        projectId: string | null;
        body: string;
        createdAt: string;
        updatedAt: string;
      }>;
    }) => {
      const projNotes = [
        ...(opts.extraNotes ?? []),
        {
          id: 'note-long-1',
          documentId: 'vid-1',
          documentTitle: 'Lezione 1',
          projectId: null,
          body: longBody,
          createdAt: '2026-12-10T09:00:00Z',
          updatedAt: '2026-12-10T09:00:00Z',
        },
        {
          id: 'note-short-1',
          documentId: 'vid-1',
          documentTitle: 'Lezione 1',
          projectId: null,
          body: shortBody,
          createdAt: '2026-12-10T08:00:00Z',
          updatedAt: '2026-12-10T08:00:00Z',
        },
      ];
      const projCards = [
        {
          id: 'card-1',
          documentId: 'vid-1',
          documentTitle: 'Lezione 1',
          highlightId: null,
          type: 'qa' as const,
          front: 'Cos è il bias di conferma?',
          back: longCardBack,
          originQuote: null,
          locator: { kind: 'media' as const, start_ms: 15_000 },
          locationLabel: '00:15',
          due: opts.dueIso,
          stability: null,
          difficulty: null,
          step: 0,
          elapsedDays: 0,
          scheduledDays: 0,
          reps: 0,
          lapses: 0,
          state: 'new' as const,
          lastReview: null,
          createdAt: '2026-12-10T09:00:00Z',
          updatedAt: '2026-12-10T09:00:00Z',
        },
      ];
      return {
        documentId: 'vid-1',
        projectContext: {
          projectId: 'proj-ux',
          projectTitle: 'Corso Metodo',
          sources: [
            {
              documentId: 'vid-1',
              title: 'Lezione 1',
              author: 'Prof',
              language: 'it',
              originalFormat: 'youtube',
              renderKind: 'media' as const,
              status: 'ready' as const,
              pageCount: null,
              durationMs: 600_000,
              hasCover: false,
              position: 0,
              aiEnabled: true,
              readingProgress: 0.2,
              addedAt: '2026-12-10T08:00:00Z',
            },
          ],
          notebook: {
            projectId: 'proj-ux',
            highlights: projHighlights,
            cards: projCards,
            notes: projNotes,
          },
          onAddProjectNote: vi.fn().mockResolvedValue(undefined),
          onJumpToProjectHighlight: vi.fn(),
          onOpenProjectSource: vi.fn(),
        },
        documentLanguage: 'it',
        renderKind: 'media' as const,
        currentUnit: 90,
        totalUnits: 600,
        chapterTitle: 'Lezione 1',
        activeTab: 'notebook' as WorkspaceRightTab,
        onChangeTab: vi.fn(),
        externalRangePreset: null,
        selectedQuote: null,
        onClearSelection: vi.fn(),
        aiKeys: { keys: [], defaultProvider: null, defaultModel: null },
        onRefreshAiKeys: vi.fn(),
        defaultResponseLanguage: 'ui',
        highlights: [],
        notes: [],
        cards: projCards,
        colorFilter: 'all' as const,
        onChangeColorFilter: vi.fn(),
        extractUnitRangeText: vi.fn().mockResolvedValue(''),
        getActiveSectionText: vi.fn().mockReturnValue(''),
        onJumpCitation: vi.fn(),
        onJumpToHighlight: vi.fn(),
        onJumpToCard: vi.fn(),
        onSaveAsNote: vi.fn().mockResolvedValue(undefined),
        onConfirmCard: vi.fn().mockResolvedValue(undefined),
        onSaveStudioCard: vi.fn().mockResolvedValue(undefined),
        onUpdateCard: vi.fn().mockResolvedValue(undefined),
        onDeleteCard: vi.fn(),
        onAddFreeNote: vi.fn().mockResolvedValue(undefined),
        onUpdateFreeNote: vi.fn().mockResolvedValue(undefined),
        onDeleteFreeNote: vi.fn(),
        onUpdateHighlightNote: vi.fn().mockResolvedValue(undefined),
        onDeleteHighlight: vi.fn(),
        onClose: vi.fn(),
        panelExpanded: opts.panelExpanded ?? false,
        onTogglePanelExpanded: toggleExpandSpy,
        isOffline: opts.isOffline ?? false,
      };
    };

    const { rerender } = render(
      <MemoryRouter>
        <I18nProvider initialLocale="it">
          <StudioWorkspacePanel {...makeProps({ dueIso: nowPastIso })} />
        </I18nProvider>
      </MemoryRouter>
    );

    // 1. Bottone espansione pannello desktop
    const expandBtn = screen.getByTestId('studio-panel-expand-toggle');
    expect(expandBtn).toHaveAttribute('aria-pressed', 'false');
    await user.click(expandBtn);
    expect(toggleExpandSpy).toHaveBeenCalledTimes(1);

    // 2. Nota lunga collassata di default, nota corta espansa senza toggle
    expect(screen.getAllByTestId('notebook-note-toggle-expand')).toHaveLength(1);
    const toggleNoteBtn = screen.getByTestId('notebook-note-toggle-expand');
    expect(toggleNoteBtn).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId('notebook-note-collapsed-preview')).toBeVisible();

    await user.click(toggleNoteBtn);
    expect(toggleNoteBtn).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByTestId('notebook-note-collapsed-preview')).toBeNull();
    expect(screen.getByText(/PAROLA_CHIAVE_NASCOSTA/)).toBeVisible();

    await user.click(toggleNoteBtn);
    expect(toggleNoteBtn).toHaveAttribute('aria-expanded', 'false');

    // 2b. Sottolineatura lunga e Flashcard con retro lungo collassate di default e apribili inline
    const toggleHlBtn = screen.getByTestId('notebook-highlight-toggle-expand');
    expect(toggleHlBtn).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId('notebook-highlight-collapsed-preview')).toBeVisible();
    await user.click(toggleHlBtn);
    expect(toggleHlBtn).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByTestId('notebook-highlight-collapsed-preview')).toBeNull();
    await user.click(toggleHlBtn);
    expect(toggleHlBtn).toHaveAttribute('aria-expanded', 'false');

    const toggleCardBtn = screen.getByTestId('notebook-card-toggle-expand');
    expect(toggleCardBtn).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId('notebook-card-collapsed-back')).toBeVisible();
    await user.click(toggleCardBtn);
    expect(toggleCardBtn).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByTestId('notebook-card-collapsed-back')).toBeNull();
    await user.click(toggleCardBtn);
    expect(toggleCardBtn).toHaveAttribute('aria-expanded', 'false');

    // 2c. Sezioni intere chiudibili/apribili ad accordion (Carte chiuse mantengono Ripassa visibile!)
    const cardsSectionToggle = screen.getByTestId('notebook-section-toggle-cards');
    expect(cardsSectionToggle).toHaveAttribute('aria-expanded', 'true');
    await user.click(cardsSectionToggle);
    expect(cardsSectionToggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('notebook-card-item')).toBeNull();
    expect(screen.getByTestId('notebook-start-review-link')).toBeVisible();

    const hlSectionToggle = screen.getByTestId('notebook-section-toggle-highlights');
    await user.click(hlSectionToggle);
    expect(hlSectionToggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('notebook-highlight-card')).toBeNull();

    const notesSectionToggle = screen.getByTestId('notebook-section-toggle-notes');
    await user.click(notesSectionToggle);
    expect(notesSectionToggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('notebook-note-card')).toBeNull();

    // 3. Ricerca nel Quaderno riapre le sezioni e auto-espande la nota lunga nascondendo il toggle collassa
    await user.type(screen.getByTestId('notebook-search-input'), 'PAROLA_CHIAVE_NASCOSTA');
    expect(screen.queryByTestId('notebook-note-collapsed-preview')).toBeNull();
    expect(screen.queryByTestId('notebook-note-toggle-expand')).toBeNull();
    expect(screen.getByText(/PAROLA_CHIAVE_NASCOSTA/)).toBeVisible();
    await user.click(screen.getByTestId('notebook-search-clear'));
    // Riapre le 3 sezioni tramite toggle / chip per il resto del test
    await user.click(screen.getByTestId('notebook-section-toggle-highlights'));
    await user.click(screen.getByTestId('notebook-section-toggle-cards'));
    await user.click(screen.getByTestId('notebook-section-toggle-notes'));

    // 4. Link diretto Ripassa (1) allineato all'ambito Progetto -> Fonte aperta
    const reviewLink = screen.getByTestId('notebook-start-review-link');
    expect(reviewLink).toHaveTextContent('Ripassa (1)');
    expect(reviewLink).toHaveAttribute('href', '/review?project=proj-ux');

    await user.click(screen.getByTestId('notebook-source-active'));
    expect(screen.getByTestId('notebook-start-review-link')).toHaveAttribute(
      'href',
      '/review?document=vid-1'
    );

    // 5. Menu Esporta fisso con Markdown + Anki e cambio ambito
    await user.click(screen.getByTestId('notebook-export-menu-button'));
    expect(screen.getByTestId('export-doc-markdown-link')).toHaveAttribute(
      'href',
      '/api/v1/documents/vid-1/export.md'
    );
    expect(screen.getByTestId('export-doc-anki-link')).toHaveAttribute(
      'href',
      '/api/v1/cards/export?format=apkg&document=vid-1'
    );
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('notebook-export-menu')).toBeNull();

    // Torna su Tutto il progetto e verifica link export progetto
    await user.click(screen.getByTestId('notebook-source-all'));
    await user.click(screen.getByTestId('notebook-export-menu-button'));
    expect(screen.getByTestId('export-project-markdown-link')).toHaveAttribute(
      'href',
      '/api/v1/projects/proj-ux/export.md'
    );
    expect(screen.getByTestId('export-project-anki-link')).toHaveAttribute(
      'href',
      '/api/v1/cards/export?format=apkg&project=proj-ux'
    );
    await user.keyboard('{Escape}');

    // 6. Offline in ambito progetto: link Ripassa nascosto; in ambito fonte aperta: link Ripassa visibile
    rerender(
      <MemoryRouter>
        <I18nProvider initialLocale="it">
          <StudioWorkspacePanel {...makeProps({ dueIso: nowPastIso, isOffline: true })} />
        </I18nProvider>
      </MemoryRouter>
    );
    expect(screen.queryByTestId('notebook-start-review-link')).toBeNull();
    await user.click(screen.getByTestId('notebook-source-active'));
    expect(screen.getByTestId('notebook-start-review-link')).toHaveAttribute(
      'href',
      '/review?document=vid-1'
    );

    // 7. Carte tutte nel futuro -> nessun link Ripassa
    rerender(
      <MemoryRouter>
        <I18nProvider initialLocale="it">
          <StudioWorkspacePanel {...makeProps({ dueIso: farFutureIso, isOffline: false })} />
        </I18nProvider>
      </MemoryRouter>
    );
    expect(screen.queryByTestId('notebook-start-review-link')).toBeNull();
  });

  it('F_108_removesDuplicateTutorSnipButtonAndAllowsExpandingLongAttachedQuoteInInlineAndModalComposer', async () => {
    const user = userEvent.setup();
    const longQuote =
      'Il teorema fondamentale del calcolo integrale stabilisce la connessione profonda tra derivazione e integrazione di una funzione continua su un intervallo chiuso e limitato [a, b], consentendo di valutare integrali definiti tramite una primitiva.';
    const shortQuote = 'Breve citazione.';

    const makeTutorProps = (quote: string) => ({
      documentId: 'doc-quote-1',
      documentLanguage: 'it',
      renderKind: 'pdf' as const,
      currentUnit: 3,
      totalUnits: 12,
      chapterTitle: 'Pagina 3 di 12',
      activeTab: 'tutor' as WorkspaceRightTab,
      onChangeTab: vi.fn(),
      externalRangePreset: null,
      selectedQuote: quote,
      onClearSelection: vi.fn(),
      activeSnip: null,
      onClearSnip: vi.fn(),
      onStartSnip: vi.fn(),
      aiKeys: {
        keys: [
          {
            id: 'k1',
            provider: 'openrouter' as const,
            last4: '1234',
            verifiedAt: '2026-12-01T00:00:00Z',
            updatedAt: '2026-12-01T00:00:00Z',
          },
        ],
        defaultProvider: 'openrouter' as const,
        defaultModel: 'google/gemini-2.5-flash-lite',
      },
      onRefreshAiKeys: vi.fn(),
      defaultResponseLanguage: 'ui',
      highlights: [],
      notes: [],
      cards: [],
      colorFilter: 'all' as const,
      onChangeColorFilter: vi.fn(),
      extractUnitRangeText: vi.fn().mockResolvedValue('[p. 3] Contesto'),
      getActiveSectionText: vi.fn().mockReturnValue('Contesto'),
      onJumpCitation: vi.fn(),
      onJumpToHighlight: vi.fn(),
      onJumpToCard: vi.fn(),
      onSaveAsNote: vi.fn().mockResolvedValue(undefined),
      onConfirmCard: vi.fn().mockResolvedValue(undefined),
      onSaveStudioCard: vi.fn().mockResolvedValue(undefined),
      onUpdateCard: vi.fn().mockResolvedValue(undefined),
      onDeleteCard: vi.fn(),
      onAddFreeNote: vi.fn().mockResolvedValue(undefined),
      onUpdateFreeNote: vi.fn().mockResolvedValue(undefined),
      onDeleteFreeNote: vi.fn(),
      onUpdateHighlightNote: vi.fn().mockResolvedValue(undefined),
      onDeleteHighlight: vi.fn(),
      onClose: vi.fn(),
    });

    const { rerender } = render(
      <MemoryRouter>
        <I18nProvider initialLocale="it">
          <StudioWorkspacePanel {...makeTutorProps(longQuote)} />
        </I18nProvider>
      </MemoryRouter>
    );

    // 1. Nessuna pillola duplicata in alto nel Tutor; resta solo il pulsante compatto nel composer
    expect(screen.queryByTestId('tutor-start-snip-button')).toBeNull();
    expect(screen.getByTestId('tutor-composer-snip')).toBeInTheDocument();

    // 2. Citazione lunga nel composer: troncata di default, espandibile integralmente al clic
    const toggleBtn = screen.getByTestId('ai-passage-expand-toggle');
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
    expect(toggleBtn).toHaveTextContent('Mostra tutto');
    const quoteBox = document.getElementById(toggleBtn.getAttribute('aria-controls')!);
    expect(quoteBox?.className).toContain('line-clamp-2');

    await user.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
    expect(toggleBtn).toHaveTextContent('Riduci');
    expect(quoteBox?.className).not.toContain('line-clamp-2');
    expect(quoteBox?.className).toContain('overflow-y-auto');
    expect(quoteBox).toHaveTextContent('tramite una primitiva.');

    // 3. Anche nella modale Tutor espansa ha un testid distinto e funziona in autonomia
    await user.click(screen.getByTestId('tutor-expand-modal-button'));
    const modalToggle = await screen.findByTestId('ai-passage-expand-toggle-modal');
    expect(modalToggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(modalToggle);
    expect(modalToggle).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('{Escape}');

    // 4. Al cambio selezione verso una citazione breve scompare il toggle e si azzera lo stato
    rerender(
      <MemoryRouter>
        <I18nProvider initialLocale="it">
          <StudioWorkspacePanel {...makeTutorProps(shortQuote)} />
        </I18nProvider>
      </MemoryRouter>
    );
    expect(screen.queryByTestId('ai-passage-expand-toggle')).toBeNull();
  });
});
