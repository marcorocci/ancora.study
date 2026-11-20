import { Languages, Layers, MessageSquare, Pencil, Sparkles, Trash2, X } from 'lucide-react';
import { type FormEvent, useEffect, useId, useState } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import type { TranslateSelectionResponse } from '../lib/aiApi';
import { HIGHLIGHT_SWATCHES, type HighlightColor } from '../lib/annotationsApi';
import { autoBuildClozeFromQuote, type CardType } from '../lib/studyApi';

interface SelectionToolbarProps {
  activeColor: HighlightColor | null;
  existingNote: string | null;
  isExistingHighlight: boolean;
  selectedQuote?: string;
  showTranslateButton?: boolean;
  onSelectColor: (color: HighlightColor) => void;
  onSaveNote: (noteText: string, fallbackColor: HighlightColor) => void;
  onSaveQuickCard?: (type: CardType, front: string, back: string) => Promise<void> | void;
  onDeleteHighlight?: () => void;
  onTranslate?: () => Promise<TranslateSelectionResponse>;
  onAskAi?: () => void;
  onSuggestCards?: () => void;
  onDismiss: () => void;
}

const COLORS: HighlightColor[] = ['yellow', 'green', 'blue', 'pink'];

/**
 * Menu flottante sulla selezione del testo (Main.dc.html + Traduzione.dc.html, F-30, F-36, F-51, NF-30):
 * sempre su sfondo `ink` (#1F3A5F) con testo bianco; permette anche di salvare una flashcard
 * in al massimo 2 tocchi dalla selezione alla carta salvata (F-51).
 */
export function SelectionToolbar({
  activeColor,
  existingNote,
  isExistingHighlight,
  selectedQuote = '',
  showTranslateButton = false,
  onSelectColor,
  onSaveNote,
  onSaveQuickCard,
  onDeleteHighlight,
  onTranslate,
  onAskAi,
  onSuggestCards,
  onDismiss,
}: SelectionToolbarProps) {
  const { t } = useI18n();
  const noteInputId = useId();
  const cardFrontId = useId();
  const cardBackId = useId();

  const [editingNote, setEditingNote] = useState(false);
  const [noteDraft, setNoteDraft] = useState(existingNote ?? '');

  const [editingCard, setEditingCard] = useState(false);
  const [cardType, setCardType] = useState<CardType>('cloze');
  const [cardFront, setCardFront] = useState('');
  const [cardBack, setCardBack] = useState('');
  const [savingCard, setSavingCard] = useState(false);

  const [infoBanner, setInfoBanner] = useState<string | null>(null);
  const [translating, setTranslating] = useState(false);
  const [translationResult, setTranslationResult] = useState<TranslateSelectionResponse | null>(
    null
  );

  useEffect(() => {
    setNoteDraft(existingNote ?? '');
  }, [existingNote]);

  const handleOpenQuickCard = () => {
    if (!onSaveQuickCard) {
      if (onSuggestCards) {
        onSuggestCards();
      } else {
        setInfoBanner(t('annotations.flashcardPreviewHint'));
      }
      return;
    }
    setInfoBanner(null);
    setEditingNote(false);
    const built = autoBuildClozeFromQuote(selectedQuote);
    setCardType('cloze');
    setCardFront(built.front);
    setCardBack(built.back);
    setEditingCard(true);
  };

  const handleCardTypeSwitch = (nextType: CardType) => {
    setCardType(nextType);
    if (nextType === 'cloze') {
      const built = autoBuildClozeFromQuote(selectedQuote);
      setCardFront(built.front);
      setCardBack(built.back);
    } else {
      setCardFront('');
      setCardBack(selectedQuote.trim());
    }
  };

  const handleCardSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!onSaveQuickCard || !cardFront.trim() || !cardBack.trim() || savingCard) {
      return;
    }
    setSavingCard(true);
    try {
      await onSaveQuickCard(cardType, cardFront.trim(), cardBack.trim());
      setEditingCard(false);
    } finally {
      setSavingCard(false);
    }
  };

  const handleNoteSubmit = (e: FormEvent) => {
    e.preventDefault();
    onSaveNote(noteDraft, activeColor ?? 'yellow');
    setEditingNote(false);
  };

  const handleTranslateClick = async () => {
    if (!onTranslate || translating) {
      return;
    }
    setInfoBanner(null);
    setTranslating(true);
    try {
      const res = await onTranslate();
      setTranslationResult(res);
    } catch {
      setInfoBanner(t('annotations.translationError'));
    } finally {
      setTranslating(false);
    }
  };

  const handleSaveTranslationNote = () => {
    if (!translationResult) {
      return;
    }
    const formatted = translationResult.definition
      ? `${translationResult.translation} — ${translationResult.definition}`
      : translationResult.translation;
    const combined = existingNote?.trim() ? `${existingNote.trim()}\n${formatted}` : formatted;
    onSaveNote(combined, activeColor ?? 'yellow');
    setTranslationResult(null);
  };

  return (
    <section
      aria-label={t('annotations.menuAriaLabel')}
      data-testid="selection-toolbar"
      className="fixed left-3 right-3 bottom-[76px] sidebar:left-1/2 sidebar:right-auto sidebar:-translate-x-1/2 sidebar:w-[430px] z-40 rounded-xl p-3 flex flex-col gap-2.5 shadow-floating"
      style={{ backgroundColor: '#1F3A5F', color: '#FFFFFF' }}
    >
      {/* Riquadro traduzione in cima al menu solo dopo il tocco su Traduci (Traduzione.dc.html, F-36) */}
      {(translating || translationResult) && (
        <div
          data-testid="selection-translation-box"
          className="flex flex-col gap-1.5 px-3 py-2.5 rounded-[10px]"
          style={{ backgroundColor: 'rgba(255,255,255,0.09)' }}
        >
          {translating ? (
            <span className="text-xs" style={{ color: '#C9D5E6' }}>
              {t('annotations.translating')}
            </span>
          ) : (
            translationResult && (
              <>
                <div className="flex items-center gap-2">
                  <span className="text-xs flex-grow" style={{ color: '#C9D5E6' }}>
                    {t('annotations.translationHeader', {
                      from: translationResult.sourceLanguage,
                      to: translationResult.targetLanguage,
                    })}
                  </span>
                  <span
                    data-testid="translation-engine-badge"
                    className="text-[11px] px-2 py-0.5 rounded-pill border"
                    style={{
                      color: '#C9D5E6',
                      borderColor: 'rgba(255,255,255,0.28)',
                    }}
                  >
                    {translationResult.engineLabel}
                  </span>
                </div>

                <p className="m-0 font-reading text-base leading-snug text-on-ink">
                  {translationResult.translation}
                </p>

                {translationResult.definition && (
                  <p
                    data-testid="translation-definition"
                    className="m-0 text-xs leading-snug"
                    style={{ color: '#C9D5E6' }}
                  >
                    {translationResult.definition}
                  </p>
                )}

                <div className="flex items-center gap-1 -ml-2 mt-0.5">
                  <button
                    type="button"
                    data-testid="save-translation-as-note"
                    onClick={handleSaveTranslationNote}
                    className="min-h-touch px-2.5 inline-flex items-center gap-1.5 rounded-md bg-transparent border-0 text-xs font-medium text-on-ink cursor-pointer"
                  >
                    <Pencil size={15} strokeWidth={2} aria-hidden="true" />
                    <span>{t('annotations.saveTranslationAsNote')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTranslationResult(null)}
                    className="min-h-touch px-2.5 inline-flex items-center gap-1.5 rounded-md bg-transparent border-0 text-xs font-medium text-on-ink cursor-pointer"
                  >
                    <X size={15} strokeWidth={2} aria-hidden="true" />
                    <span>{t('annotations.closeTranslation')}</span>
                  </button>
                </div>
              </>
            )
          )}
        </div>
      )}

      {/* Riga 1: etichetta + 4 pallini colore (>= 44x44 px ciascuno, NF-30) + elimina/chiudi */}
      <div className="flex items-center gap-1">
        <span className="text-xs font-medium mr-auto pl-1" style={{ color: '#C9D5E6' }}>
          {t('annotations.highlightLabel')}
        </span>

        {COLORS.map((color) => {
          const isSelected = activeColor === color;
          return (
            <button
              key={color}
              type="button"
              data-testid={`highlight-color-${color}`}
              aria-label={t(`annotations.colorButtonAria.${color}`)}
              aria-pressed={isSelected}
              onClick={() => {
                setInfoBanner(null);
                onSelectColor(color);
              }}
              className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-full bg-transparent border-0 cursor-pointer"
            >
              <span
                className="w-6 h-6 rounded-full block transition-transform shrink-0"
                style={{
                  borderRadius: '9999px',
                  backgroundColor: HIGHLIGHT_SWATCHES[color].solid,
                  boxShadow: isSelected ? '0 0 0 2px #FFFFFF' : 'none',
                  transform: isSelected ? 'scale(1.08)' : 'scale(1)',
                }}
              />
            </button>
          );
        })}

        {isExistingHighlight && onDeleteHighlight && (
          <button
            type="button"
            aria-label={t('annotations.deleteHighlight')}
            onClick={onDeleteHighlight}
            className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 cursor-pointer"
            style={{ color: '#FFFFFF' }}
          >
            <Trash2 size={18} strokeWidth={2} aria-hidden="true" />
          </button>
        )}

        <button
          type="button"
          aria-label={t('annotations.closeSelection')}
          onClick={onDismiss}
          className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 cursor-pointer"
          style={{ color: '#C9D5E6' }}
        >
          <X size={18} strokeWidth={2} aria-hidden="true" />
        </button>
      </div>

      {/* Creazione rapida Flashcard in 2 tocchi (F-50, F-51) */}
      {editingCard ? (
        <form
          data-testid="quick-card-composer"
          onSubmit={(e) => void handleCardSubmit(e)}
          className="flex flex-col gap-2"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              aria-pressed={cardType === 'cloze'}
              onClick={() => handleCardTypeSwitch('cloze')}
              className="min-h-touch px-3 rounded-pill border-0 text-xs font-semibold cursor-pointer"
              style={{
                backgroundColor: cardType === 'cloze' ? '#F2B544' : 'rgba(255,255,255,0.14)',
                color: cardType === 'cloze' ? '#1E2228' : '#FFFFFF',
              }}
            >
              {t('annotations.cardTypeCloze')}
            </button>
            <button
              type="button"
              aria-pressed={cardType === 'qa'}
              onClick={() => handleCardTypeSwitch('qa')}
              className="min-h-touch px-3 rounded-pill border-0 text-xs font-semibold cursor-pointer"
              style={{
                backgroundColor: cardType === 'qa' ? '#F2B544' : 'rgba(255,255,255,0.14)',
                color: cardType === 'qa' ? '#1E2228' : '#FFFFFF',
              }}
            >
              {t('annotations.cardTypeQa')}
            </button>
            {onSuggestCards && (
              <button
                type="button"
                data-testid="selection-ai-suggest-cards"
                onClick={onSuggestCards}
                className="min-h-touch ml-auto px-3 rounded-pill border-0 inline-flex items-center gap-1 text-xs font-medium cursor-pointer"
                style={{ backgroundColor: 'rgba(255,255,255,0.14)', color: '#FFFFFF' }}
              >
                <Sparkles size={14} strokeWidth={2} aria-hidden="true" />
                <span>{t('annotations.proposeWithAi')}</span>
              </button>
            )}
          </div>

          <label htmlFor={cardFrontId} className="sr-only">
            {t('ai.cardFrontLabel')}
          </label>
          <input
            id={cardFrontId}
            data-testid="quick-card-front"
            type="text"
            required
            value={cardFront}
            onChange={(e) => setCardFront(e.target.value)}
            placeholder={
              cardType === 'cloze'
                ? t('annotations.cardClozeFrontPlaceholder')
                : t('annotations.cardQaFrontPlaceholder')
            }
            className="min-h-touch px-2.5 rounded-md border text-sm"
            style={{ backgroundColor: '#FAF8F3', color: '#1E2228', borderColor: '#CFC8BB' }}
          />

          <label htmlFor={cardBackId} className="sr-only">
            {t('ai.cardBackLabel')}
          </label>
          <textarea
            id={cardBackId}
            data-testid="quick-card-back"
            rows={2}
            required
            value={cardBack}
            onChange={(e) => setCardBack(e.target.value)}
            placeholder={t('annotations.cardBackPlaceholder')}
            className="w-full p-2.5 rounded-md border text-sm resize-none"
            style={{ backgroundColor: '#FAF8F3', color: '#1E2228', borderColor: '#CFC8BB' }}
          />

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditingCard(false)}
              className="min-w-touch min-h-touch px-3 rounded-md border-0 text-sm font-medium cursor-pointer"
              style={{ backgroundColor: 'rgba(255,255,255,0.14)', color: '#FFFFFF' }}
            >
              {t('annotations.cancel')}
            </button>
            <button
              type="submit"
              data-testid="save-flashcard-button"
              disabled={savingCard || !cardFront.trim() || !cardBack.trim()}
              className="min-w-touch min-h-touch px-4 rounded-md border-0 text-sm font-semibold cursor-pointer disabled:opacity-50"
              style={{ backgroundColor: '#F2B544', color: '#1E2228' }}
            >
              {t('annotations.saveCardButton')}
            </button>
          </div>
        </form>
      ) : editingNote ? (
        <form onSubmit={handleNoteSubmit} className="flex flex-col gap-2">
          <label htmlFor={noteInputId} className="sr-only">
            {t('annotations.notePlaceholder')}
          </label>
          <textarea
            id={noteInputId}
            rows={3}
            value={noteDraft}
            onChange={(e) => setNoteDraft(e.target.value)}
            placeholder={t('annotations.notePlaceholder')}
            className="w-full p-2.5 rounded-md border text-base resize-none"
            style={{
              backgroundColor: '#FAF8F3',
              color: '#1E2228',
              borderColor: '#CFC8BB',
            }}
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditingNote(false)}
              className="min-w-touch min-h-touch px-3 rounded-md border-0 text-sm font-medium cursor-pointer"
              style={{ backgroundColor: 'rgba(255,255,255,0.14)', color: '#FFFFFF' }}
            >
              {t('annotations.cancel')}
            </button>
            <button
              type="submit"
              className="min-w-touch min-h-touch px-4 rounded-md border-0 text-sm font-semibold cursor-pointer"
              style={{ backgroundColor: '#F2B544', color: '#1E2228' }}
            >
              {t('annotations.saveNote')}
            </button>
          </div>
        </form>
      ) : (
        <div className={`grid ${showTranslateButton ? 'grid-cols-4' : 'grid-cols-3'} gap-1.5`}>
          <button
            type="button"
            onClick={() => {
              setInfoBanner(null);
              setEditingNote(true);
            }}
            className="min-h-[52px] px-1.5 rounded-[10px] border-0 inline-flex flex-col items-center justify-center gap-1 text-xs font-medium cursor-pointer"
            style={{ backgroundColor: 'rgba(255,255,255,0.12)', color: '#FFFFFF' }}
          >
            <Pencil size={17} strokeWidth={2} aria-hidden="true" />
            <span>{t('annotations.noteButton')}</span>
          </button>

          <button
            type="button"
            data-testid="selection-flashcard-button"
            onClick={handleOpenQuickCard}
            className="min-h-[52px] px-1.5 rounded-[10px] border-0 inline-flex flex-col items-center justify-center gap-1 text-xs font-medium cursor-pointer"
            style={{ backgroundColor: 'rgba(255,255,255,0.12)', color: '#FFFFFF' }}
          >
            <Layers size={17} strokeWidth={2} aria-hidden="true" />
            <span>{t('annotations.flashcardButton')}</span>
          </button>

          {showTranslateButton && (
            <button
              type="button"
              data-testid="selection-translate-button"
              aria-pressed={Boolean(translationResult)}
              disabled={translating}
              onClick={() => void handleTranslateClick()}
              className="min-h-[52px] px-1.5 rounded-[10px] border-0 inline-flex flex-col items-center justify-center gap-1 text-xs font-medium cursor-pointer"
              style={{
                backgroundColor: translationResult
                  ? 'rgba(255,255,255,0.26)'
                  : 'rgba(255,255,255,0.12)',
                boxShadow: translationResult ? 'inset 0 0 0 2px #FFFFFF' : 'none',
                color: '#FFFFFF',
              }}
            >
              <Languages size={17} strokeWidth={2} aria-hidden="true" />
              <span>{t('annotations.translateButton')}</span>
            </button>
          )}

          <button
            type="button"
            data-testid="selection-ask-ai-button"
            onClick={() => {
              if (onAskAi) {
                onAskAi();
              } else {
                setInfoBanner(t('annotations.aiUnavailableHint'));
              }
            }}
            className="min-h-[52px] px-1.5 rounded-[10px] border-0 inline-flex flex-col items-center justify-center gap-1 text-xs font-semibold cursor-pointer"
            style={{ backgroundColor: '#F2B544', color: '#1E2228' }}
          >
            <Sparkles size={17} strokeWidth={2} aria-hidden="true" />
            <span>{t('annotations.askAiButton')}</span>
          </button>
        </div>
      )}

      {infoBanner && (
        <div
          role="status"
          className="flex items-start gap-2 px-3 py-2 rounded-md text-xs leading-snug"
          style={{ backgroundColor: 'rgba(255,255,255,0.12)', color: '#FFFFFF' }}
        >
          <MessageSquare size={15} strokeWidth={2} className="shrink-0 mt-0.5" aria-hidden="true" />
          <span>{infoBanner}</span>
        </div>
      )}
    </section>
  );
}
