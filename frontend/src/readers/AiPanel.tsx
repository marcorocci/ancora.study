import { ArrowRight, Check, Layers, Pencil, Square, X } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Button } from '../components/ui/Button';
import { Chip } from '../components/ui/Chip';
import { useI18n } from '../i18n/I18nProvider';
import {
  type AiActionType,
  type AiChapterEstimateDto,
  type AiKeysListDto,
  type AiModelOption,
  type AiProviderId,
  estimateChapterAi,
  fetchAiModels,
  type ProposedCardDto,
  streamAiAction,
  suggestFlashcards,
} from '../lib/aiApi';
import { ApiError } from '../lib/api';
import type { CardType } from '../lib/studyApi';

interface AiPanelProps {
  documentId: string;
  documentLanguage: string | null;
  chapterTitle: string;
  selectedQuote: string | null;
  initialAction?: 'explain' | 'suggest_cards' | 'chapter_summary' | null;
  aiKeys: AiKeysListDto | null;
  defaultResponseLanguage: string;
  getActiveSectionText: () => string;
  onSaveAsNote: (noteBody: string, attachToSelection: boolean) => Promise<void>;
  onConfirmCard?: (type: CardType, front: string, back: string) => Promise<void>;
  onClose: () => void;
  hideHeader?: boolean;
  compactStudioMode?: boolean;
  settingsOpen?: boolean;
  onModelChange?: (modelId: string) => void;
  onReplyLanguageChange?: (langMode: string) => void;
}

const PROVIDER_NAMES: Record<AiProviderId, string> = {
  openrouter: 'OpenRouter',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
};

/**
 * Pannello AI (Desktop.dc.html, F-42..F-49, NF-11):
 * colonna laterale destra su desktop, contenuto dentro foglio dal basso su telefono.
 */
export function AiPanelContent({
  documentId,
  documentLanguage,
  chapterTitle,
  selectedQuote,
  initialAction,
  aiKeys,
  defaultResponseLanguage,
  getActiveSectionText,
  onSaveAsNote,
  onConfirmCard,
  onClose,
  hideHeader = false,
  compactStudioMode = false,
  settingsOpen = false,
  onModelChange,
  onReplyLanguageChange,
}: AiPanelProps) {
  const { t, locale } = useI18n();
  const questionInputId = useId();
  const modelSelectId = useId();

  const abortRef = useRef<AbortController | null>(null);
  const autoRanRef = useRef<string | null>(null);

  const keyList = Array.isArray(aiKeys?.keys) ? aiKeys.keys : [];
  const hasAnyKey = keyList.length > 0;
  const activeProvider: AiProviderId | null =
    aiKeys?.defaultProvider ?? keyList[0]?.provider ?? null;

  const [models, setModels] = useState<AiModelOption[]>([]);
  const [selectedModel, setSelectedModel] = useState<string>(aiKeys?.defaultModel ?? '');
  const [replyLangMode, setReplyLangMode] = useState<string>(defaultResponseLanguage || 'ui');

  const [passageUsed, setPassageUsed] = useState<string>(selectedQuote ?? '');
  const [promptBubble, setPromptBubble] = useState<string | null>(null);
  const [responseText, setResponseText] = useState<string>('');
  const [streaming, setStreaming] = useState(false);
  const [wasStopped, setWasStopped] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [noteSavedFeedback, setNoteSavedFeedback] = useState(false);
  const [questionDraft, setQuestionDraft] = useState('');

  const [pendingChapterRun, setPendingChapterRun] = useState<{
    action: 'chapter_summary' | 'chapter_questions';
    estimate: AiChapterEstimateDto;
    chapterText: string;
  } | null>(null);

  const [suggestingCards, setSuggestingCards] = useState(false);
  const [proposedCards, setProposedCards] = useState<ProposedCardDto[]>([]);

  useEffect(() => {
    if (selectedQuote) {
      setPassageUsed(selectedQuote);
    }
  }, [selectedQuote]);

  useEffect(() => {
    setReplyLangMode(defaultResponseLanguage || 'ui');
  }, [defaultResponseLanguage]);

  useEffect(() => {
    if (!hasAnyKey || !activeProvider) {
      setModels([]);
      return;
    }
    let cancelled = false;
    fetchAiModels(activeProvider)
      .then((res) => {
        if (cancelled) {
          return;
        }
        setModels(res.models);
        const firstModel = res.models[0];
        if (!selectedModel && firstModel) {
          const next = aiKeys?.defaultModel ?? firstModel.id;
          setSelectedModel(next);
          onModelChange?.(next);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeProvider, aiKeys?.defaultModel, hasAnyKey, onModelChange, selectedModel]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const executeStreaming = useCallback(
    async (
      action: AiActionType,
      bubbleLabel: string,
      opts: { question?: string; chapterText?: string; selectionOverride?: string } = {}
    ) => {
      if (!hasAnyKey || !activeProvider) {
        return;
      }
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setErrorText(null);
      setNoteSavedFeedback(false);
      setWasStopped(false);
      setResponseText('');
      setPromptBubble(bubbleLabel);
      setStreaming(true);

      const sectionText = opts.chapterText ?? getActiveSectionText();
      const isChapter = action === 'chapter_summary' || action === 'chapter_questions';
      const effectiveSelection = opts.selectionOverride ?? selectedQuote ?? undefined;

      try {
        await streamAiAction(
          {
            documentId,
            action,
            selection: isChapter ? undefined : effectiveSelection,
            context: isChapter ? undefined : sectionText,
            chapterText: isChapter ? sectionText : undefined,
            chapterTitle: chapterTitle || undefined,
            question: opts.question,
            responseLanguage: replyLangMode,
            provider: activeProvider,
            model: selectedModel || undefined,
          },
          {
            onMeta: (meta) => {
              if (meta.passageUsed) {
                setPassageUsed(meta.passageUsed);
              }
            },
            onDelta: (delta) => {
              setResponseText((prev) => prev + delta);
            },
            onDone: (done) => {
              if (done.status === 'stopped') {
                setWasStopped(true);
              }
            },
            onError: (_code, msg) => {
              setErrorText(msg);
            },
          },
          controller.signal
        );
      } catch (err) {
        if (controller.signal.aborted) {
          setWasStopped(true);
        } else if (err instanceof ApiError) {
          setErrorText(err.message);
        } else {
          setErrorText(t('states.errorDefault'));
        }
      } finally {
        if (abortRef.current === controller) {
          setStreaming(false);
        }
      }
    },
    [
      activeProvider,
      chapterTitle,
      documentId,
      getActiveSectionText,
      hasAnyKey,
      replyLangMode,
      selectedModel,
      selectedQuote,
      t,
    ]
  );

  const handleStop = () => {
    abortRef.current?.abort();
    setStreaming(false);
    setWasStopped(true);
  };

  const handleChapterActionClick = async (action: 'chapter_summary' | 'chapter_questions') => {
    if (!hasAnyKey || !activeProvider) {
      return;
    }
    setErrorText(null);
    const chapterText = getActiveSectionText();
    try {
      const estimate = await estimateChapterAi({
        documentId,
        action,
        chapterText: chapterText || undefined,
        provider: activeProvider,
        model: selectedModel || undefined,
      });
      if (estimate.chunked) {
        setPendingChapterRun({ action, estimate, chapterText });
        return;
      }
    } catch {
      // Se la stima fallisce avvia direttamente l'azione
    }
    await executeStreaming(action, t(`ai.actions.${action}`), { chapterText });
  };

  const handleSuggestCards = useCallback(async () => {
    if (!hasAnyKey || !activeProvider || !selectedQuote) {
      return;
    }
    setErrorText(null);
    setSuggestingCards(true);
    try {
      const res = await suggestFlashcards({
        documentId,
        quote: selectedQuote,
        context: getActiveSectionText(),
        responseLanguage: replyLangMode,
        provider: activeProvider,
        model: selectedModel || undefined,
      });
      setProposedCards(res.cards);
    } catch (err) {
      setErrorText(err instanceof ApiError ? err.message : t('states.errorDefault'));
    } finally {
      setSuggestingCards(false);
    }
  }, [
    activeProvider,
    documentId,
    getActiveSectionText,
    hasAnyKey,
    replyLangMode,
    selectedModel,
    selectedQuote,
    t,
  ]);

  useEffect(() => {
    if (!hasAnyKey || !initialAction) {
      return;
    }
    if (initialAction === 'chapter_summary') {
      const chTok = `chapter_summary:${chapterTitle}`;
      if (autoRanRef.current === chTok) {
        return;
      }
      autoRanRef.current = chTok;
      void handleChapterActionClick('chapter_summary');
      return;
    }
    if (!selectedQuote) {
      return;
    }
    const token = `${initialAction}:${selectedQuote}`;
    if (autoRanRef.current === token) {
      return;
    }
    autoRanRef.current = token;
    if (initialAction === 'suggest_cards') {
      void handleSuggestCards();
    } else if (initialAction === 'explain') {
      void executeStreaming('explain', t('ai.actions.explain'));
    }
  }, [chapterTitle, executeStreaming, handleSuggestCards, hasAnyKey, initialAction, selectedQuote, t]);

  const handleAskSubmit = (e: FormEvent) => {
    e.preventDefault();
    const q = questionDraft.trim();
    if (!q || !hasAnyKey) {
      return;
    }
    const fallbackRangeExcerpt = getActiveSectionText().slice(0, 12_000).trim();
    if (!selectedQuote && !fallbackRangeExcerpt) {
      return;
    }
    setQuestionDraft('');
    void executeStreaming('ask', q, {
      question: q,
      selectionOverride: selectedQuote ?? fallbackRangeExcerpt,
    });
  };

  const handleSaveReplyAsNote = async () => {
    if (!responseText.trim()) {
      return;
    }
    await onSaveAsNote(responseText.trim(), Boolean(selectedQuote));
    setNoteSavedFeedback(true);
  };

  const activeLangDisplay =
    replyLangMode === 'ui'
      ? locale === 'it'
        ? t('ai.langIt')
        : t('ai.langEn')
      : replyLangMode === 'content'
        ? documentLanguage || locale
        : replyLangMode === 'it'
          ? t('ai.langIt')
          : t('ai.langEn');

  return (
    <div className="flex flex-col gap-4 h-full text-text">
      {/* Intestazione Pannello AI (Desktop.dc.html righe 58-64) */}
      {!hideHeader && (
        <div className="flex items-center gap-2">
          <h2 className="m-0 text-lg font-semibold flex-grow">{t('ai.panelTitle')}</h2>
          <span
            data-testid="ai-provider-badge"
            className="text-xs text-text-muted px-2.5 py-1 border border-border rounded-pill"
          >
            {activeProvider
              ? t('ai.providerBadge', { provider: PROVIDER_NAMES[activeProvider] })
              : t('ai.noKeyBadge')}
          </span>
          <button
            type="button"
            aria-label={t('ai.closePanelAria')}
            onClick={onClose}
            className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 text-text cursor-pointer"
          >
            <X size={18} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Opzioni modello e lingua risposta: sempre visibili in modalità classica, oppure raccolte nel cassetto ⚙️ in compactStudioMode */}
      {(!compactStudioMode || settingsOpen) && (
        <div
          data-testid={compactStudioMode ? 'studio-ai-settings-drawer' : undefined}
          className={
            compactStudioMode
              ? 'p-3 rounded-xl bg-surface-muted border border-border flex flex-col gap-2.5'
              : 'flex flex-col gap-2.5'
          }
        >
          {compactStudioMode && (
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-text">{t('studio.aiOptionsAria')}</span>
              <span
                data-testid="ai-provider-badge"
                className="text-[11px] text-text-muted px-2 py-0.5 border border-border rounded-pill bg-surface"
              >
                {activeProvider
                  ? t('ai.providerBadge', { provider: PROVIDER_NAMES[activeProvider] })
                  : t('ai.noKeyBadge')}
              </span>
            </div>
          )}

          {hasAnyKey && models.length > 0 && (
            <div className="flex items-center gap-2">
              <label htmlFor={modelSelectId} className="text-xs font-medium text-text-muted shrink-0">
                {t('profile.defaultModelLabel')}
              </label>
              <select
                id={modelSelectId}
                data-testid="ai-panel-model-select"
                value={selectedModel}
                onChange={(e) => {
                  setSelectedModel(e.target.value);
                  onModelChange?.(e.target.value);
                }}
                className="min-h-touch flex-grow min-w-0 px-2.5 rounded-md border border-border-strong bg-surface text-xs text-text"
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {compactStudioMode && (
            <>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-text-muted mr-1">{t('ai.responseLanguageLabel')}:</span>
                {(
                  [
                    { value: 'ui', label: t('ai.langUi') },
                    { value: 'content', label: t('ai.langContent') },
                    { value: 'it', label: t('ai.langIt') },
                    { value: 'en', label: t('ai.langEn') },
                  ] as const
                ).map((opt) => (
                  <Chip
                    key={opt.value}
                    active={replyLangMode === opt.value}
                    onClick={() => {
                      setReplyLangMode(opt.value);
                      onReplyLanguageChange?.(opt.value);
                    }}
                  >
                    {opt.label}
                  </Chip>
                ))}
              </div>
              <span className="text-[11px] text-text-muted leading-snug">
                {t('ai.privacyFooter', { lang: activeLangDisplay })}
              </span>
            </>
          )}
        </div>
      )}

      {/* Stato senza chiave: azioni visibili ma disattivate + invito chiaro (F-48) */}
      {!hasAnyKey && (
        <div
          data-testid="ai-no-key-banner"
          className="p-3.5 rounded-lg bg-surface-muted border border-border flex flex-col gap-2.5"
        >
          <strong className="text-sm font-semibold text-text">{t('ai.noKeyTitle')}</strong>
          <p className="m-0 text-xs leading-relaxed text-text-muted">{t('ai.noKeyDescription')}</p>
          <Button variant="primary" asChild className="self-start text-sm">
            <Link to="/profile" className="no-underline">
              {t('ai.noKeyAction')}
            </Link>
          </Button>
        </div>
      )}

      {/* Passaggio inviato visibile all'utente (NF-11) */}
      {passageUsed ? (
        <div
          data-testid="ai-passage-used"
          className="flex flex-col gap-1.5 px-3.5 py-3 rounded-md bg-surface-muted"
        >
          <span className="text-xs font-semibold text-text-muted">{t('ai.basedOnPassage')}</span>
          <span className="font-reading text-sm leading-relaxed italic text-text line-clamp-4">
            «{passageUsed}»
          </span>
        </div>
      ) : (
        !compactStudioMode && (
          <p className="m-0 text-xs text-text-muted leading-relaxed">{t('ai.noSelectionHint')}</p>
        )
      )}

      {/* Avviso costo stimato per capitolo lungo (F-43) */}
      {pendingChapterRun && (
        <div
          role="alert"
          data-testid="ai-chapter-cost-warning"
          className="p-3.5 rounded-lg border border-border-strong bg-surface flex flex-col gap-2"
        >
          <span className="text-sm font-semibold">
            {t('ai.chunkWarningTitle', {
              words: String(pendingChapterRun.estimate.wordCount),
              chunks: String(pendingChapterRun.estimate.chunkCount),
            })}
          </span>
          <p className="m-0 text-xs text-text-muted leading-relaxed">
            {t('ai.chunkWarningBody', {
              chunks: String(pendingChapterRun.estimate.chunkCount),
              model: pendingChapterRun.estimate.model,
              cost: String(pendingChapterRun.estimate.estimatedCostUsd),
            })}
          </p>
          <div className="flex gap-2 justify-end">
            <Button
              variant="secondary"
              onClick={() => setPendingChapterRun(null)}
              className="text-xs"
            >
              {t('ai.cancelChunkedRun')}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                const run = pendingChapterRun;
                setPendingChapterRun(null);
                void executeStreaming(run.action, t(`ai.actions.${run.action}`), {
                  chapterText: run.chapterText,
                });
              }}
              className="text-xs"
            >
              {t('ai.confirmChunkedRun')}
            </Button>
          </div>
        </div>
      )}

      {/* Conversazione / risposta in streaming + tasto Stop (F-44, Desktop.dc.html righe 71-83) */}
      {promptBubble && (
        <div className="self-end max-w-[88%] px-3.5 py-2.5 rounded-lg bg-ink-solid text-on-ink text-sm leading-snug">
          {promptBubble}
        </div>
      )}

      {(streaming || responseText || errorText) && (
        <div className="flex flex-col gap-2.5">
          {errorText && (
            <div
              role="alert"
              className="p-3 rounded-md border border-danger-border bg-surface text-danger text-xs"
            >
              {errorText}
            </div>
          )}

          {responseText ? (
            <div
              data-testid="ai-stream-output"
              className="text-base-sm leading-relaxed whitespace-pre-wrap text-text"
            >
              {responseText}
            </div>
          ) : (
            streaming && <span className="text-xs text-text-muted">{t('ai.generating')}</span>
          )}

          {wasStopped && (
            <span className="text-xs font-medium text-text-muted">{t('ai.stoppedBadge')}</span>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {streaming && (
              <button
                type="button"
                data-testid="ai-stop-button"
                onClick={handleStop}
                className="min-h-touch px-3.5 inline-flex items-center gap-1.5 rounded-md border border-danger text-danger bg-surface text-sm font-semibold cursor-pointer"
              >
                <Square size={14} strokeWidth={2} aria-hidden="true" />
                <span>{t('ai.stopButton')}</span>
              </button>
            )}

            {!streaming && responseText && (
              <>
                <button
                  type="button"
                  data-testid="ai-save-as-note-button"
                  onClick={() => void handleSaveReplyAsNote()}
                  className="min-h-touch px-3.5 inline-flex items-center gap-1.5 rounded-md border border-ink bg-surface text-ink text-sm font-medium cursor-pointer"
                >
                  {noteSavedFeedback ? (
                    <>
                      <Check size={16} strokeWidth={2} aria-hidden="true" />
                      <span>{t('ai.savedAsNoteFeedback')}</span>
                    </>
                  ) : (
                    <>
                      <Pencil size={16} strokeWidth={2} aria-hidden="true" />
                      <span>{t('ai.saveAsNoteButton')}</span>
                    </>
                  )}
                </button>

                {selectedQuote && (
                  <button
                    type="button"
                    data-testid="ai-suggest-cards-button"
                    disabled={suggestingCards}
                    onClick={() => void handleSuggestCards()}
                    className="min-h-touch px-3.5 inline-flex items-center gap-1.5 rounded-md border-0 text-sm font-semibold cursor-pointer"
                    style={{ backgroundColor: '#F2B544', color: '#1E2228' }}
                  >
                    <Layers size={16} strokeWidth={2} aria-hidden="true" />
                    <span>
                      {suggestingCards ? t('ai.suggestingCards') : t('ai.suggestCardsButton')}
                    </span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Proposte di flashcard modificabili/scartabili senza salvataggio automatico (F-46) */}
      {proposedCards.length > 0 && (
        <div
          data-testid="ai-proposed-cards"
          className="flex flex-col gap-2.5 p-3 rounded-lg bg-surface-muted border border-border"
        >
          <span className="text-xs font-semibold text-text-muted">
            {t('ai.proposedCardsTitle')}
          </span>
          {proposedCards.map((card, index) => (
            <div
              key={`${card.type}-${index}`}
              className="p-2.5 rounded-md bg-surface border border-border flex flex-col gap-2"
            >
              <input
                type="text"
                aria-label={`${t('ai.cardFrontLabel')} ${index + 1}`}
                value={card.front}
                onChange={(e) => {
                  const val = e.target.value;
                  setProposedCards((prev) =>
                    prev.map((c, idx) => (idx === index ? { ...c, front: val } : c))
                  );
                }}
                className="min-h-touch px-2.5 rounded-md border border-border-strong bg-paper text-xs font-medium text-text"
              />
              <textarea
                rows={2}
                aria-label={`${t('ai.cardBackLabel')} ${index + 1}`}
                value={card.back}
                onChange={(e) => {
                  const val = e.target.value;
                  setProposedCards((prev) =>
                    prev.map((c, idx) => (idx === index ? { ...c, back: val } : c))
                  );
                }}
                className="p-2 rounded-md border border-border-strong bg-paper text-xs text-text resize-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setProposedCards((prev) => prev.filter((_, idx) => idx !== index))
                  }
                  className="min-h-touch px-3 rounded-md border border-border bg-surface text-xs text-text-muted cursor-pointer"
                >
                  {t('ai.discardCard')}
                </button>
                <button
                  type="button"
                  data-testid="ai-confirm-card-button"
                  onClick={() => {
                    const normalizedType: CardType = card.type === 'cloze' ? 'cloze' : 'qa';
                    if (onConfirmCard) {
                      void onConfirmCard(normalizedType, card.front, card.back);
                    } else {
                      void onSaveAsNote(`Q: ${card.front}\nA: ${card.back}`, Boolean(selectedQuote));
                    }
                    setProposedCards((prev) => prev.filter((_, idx) => idx !== index));
                  }}
                  className="min-h-touch px-3 rounded-md border-0 text-xs font-semibold cursor-pointer"
                  style={{ backgroundColor: '#F2B544', color: '#1E2228' }}
                >
                  {onConfirmCard ? t('ai.saveCardButton') : t('ai.saveCardAsNote')}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Azioni rapide + campo domanda libera + lingua risposta (Desktop.dc.html righe 85-99) */}
      <div className="mt-auto pt-2 flex flex-col gap-2.5">
        <div className="flex flex-wrap gap-1.5">
          {(['explain', 'summarize', 'translate'] as const).map((act) => (
            <button
              key={act}
              type="button"
              data-testid={`ai-action-${act}`}
              disabled={!hasAnyKey || !selectedQuote || streaming}
              onClick={() => void executeStreaming(act, t(`ai.actions.${act}`))}
              className="min-h-touch px-3 rounded-pill border border-border bg-surface-muted text-xs font-medium text-text cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {t(`ai.actions.${act}`)}
            </button>
          ))}
          {!compactStudioMode &&
            (['chapter_summary', 'chapter_questions'] as const).map((act) => (
              <button
                key={act}
                type="button"
                data-testid={`ai-action-${act}`}
                disabled={!hasAnyKey || streaming}
                onClick={() => void handleChapterActionClick(act)}
                className="min-h-touch px-3 rounded-pill border border-border bg-surface-muted text-xs font-medium text-text cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {t(`ai.actions.${act}`)}
              </button>
            ))}
        </div>

        <form onSubmit={handleAskSubmit} className="flex items-center gap-2">
          <label htmlFor={questionInputId} className="sr-only">
            {t('ai.askLabel')}
          </label>
          <input
            id={questionInputId}
            data-testid="ai-question-input"
            type="text"
            disabled={!hasAnyKey || (!selectedQuote && !compactStudioMode) || streaming}
            value={questionDraft}
            onChange={(e) => setQuestionDraft(e.target.value)}
            placeholder={t('ai.askPlaceholder')}
            className="flex-grow min-w-0 min-h-touch h-11 px-3.5 rounded-md border border-border-strong bg-paper text-sm text-text disabled:opacity-50"
          />
          <button
            type="submit"
            data-testid="ai-send-question"
            aria-label={t('ai.sendQuestionAria')}
            disabled={
              !hasAnyKey ||
              (!selectedQuote && !compactStudioMode) ||
              streaming ||
              !questionDraft.trim()
            }
            className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-ink-solid text-on-ink border-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <ArrowRight size={18} strokeWidth={2} aria-hidden="true" />
          </button>
        </form>

        {/* Selettore lingua e privacy footer visibili qui solo in modalità classica (in Studio sono dentro ⚙️) */}
        {!compactStudioMode && (
          <>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-text-muted mr-1">{t('ai.responseLanguageLabel')}:</span>
              {(
                [
                  { value: 'ui', label: t('ai.langUi') },
                  { value: 'content', label: t('ai.langContent') },
                  { value: 'it', label: t('ai.langIt') },
                  { value: 'en', label: t('ai.langEn') },
                ] as const
              ).map((opt) => (
                <Chip
                  key={opt.value}
                  active={replyLangMode === opt.value}
                  onClick={() => setReplyLangMode(opt.value)}
                >
                  {opt.label}
                </Chip>
              ))}
            </div>

            <span className="text-xs text-text-muted leading-snug">
              {t('ai.privacyFooter', { lang: activeLangDisplay })}
            </span>
          </>
        )}
      </div>
    </div>
  );
}
