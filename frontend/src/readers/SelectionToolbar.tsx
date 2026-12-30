import { Languages, Layers, MessageSquare, Pencil, Sparkles, Trash2, X } from 'lucide-react';
import {
  type CSSProperties,
  type FormEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useI18n } from '../i18n/I18nProvider';
import { ApiError } from '../lib/api';
import type { TranslateSelectionResponse } from '../lib/aiApi';
import { HIGHLIGHT_SWATCHES, type HighlightColor } from '../lib/annotationsApi';
import { autoBuildClozeFromQuote, type CardType } from '../lib/studyApi';

export interface SelectionAnchorRect {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
}

interface SelectionToolbarProps {
  activeColor: HighlightColor | null;
  existingNote: string | null;
  isExistingHighlight: boolean;
  selectedQuote?: string;
  anchorRect?: SelectionAnchorRect | null;
  containerRect?: SelectionAnchorRect | null;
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
 * - Su desktop (>= 1024 px) si ancora direttamente sopra/sotto la selezione (stile Readwise),
 *   clampato dentro la colonna centrale del lettore così non deborda mai sulle barre laterali.
 * - Su mobile (< 1024 px) resta un dock stabile in basso sopra la safe-area, lontano dalle maniglie OS.
 * - Supporta scorciatoie rapide stile Readwise: 1-4 colore evidenziazione, N nota, C flashcard, Esc chiudi.
 */
export function SelectionToolbar({
  activeColor,
  existingNote,
  isExistingHighlight,
  selectedQuote = '',
  anchorRect = null,
  containerRect = null,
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
  const toolbarRef = useRef<HTMLElement | null>(null);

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
  const [floatingPos, setFloatingPos] = useState<{
    left: number;
    top: number;
    width: number;
  } | null>(null);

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

  // Calcolo posizione ancorata su desktop (>= 1024 px) clampata nella colonna centrale di lettura
  useLayoutEffect(() => {
    if (typeof window === 'undefined' || window.innerWidth < 1024 || !anchorRect) {
      setFloatingPos(null);
      return;
    }
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const bounds = containerRect ?? {
      left: 12,
      right: vw - 12,
      top: 64,
      bottom: vh - 76,
      width: vw - 24,
      height: vh - 140,
    };

    const margin = 12;
    const availW = Math.max(280, bounds.width - margin * 2);
    const desiredW = Math.min(420, availW);
    const measuredH =
      toolbarRef.current?.getBoundingClientRect().height ||
      (editingCard ? 280 : editingNote ? 210 : translationResult ? 250 : 128);

    const anchorCenterX = anchorRect.left + anchorRect.width / 2;
    const rawLeft = anchorCenterX - desiredW / 2;
    const clampedLeft = Math.max(
      bounds.left + margin,
      Math.min(bounds.right - desiredW - margin, rawLeft)
    );

    const gap = 12;
    const aboveTop = anchorRect.top - measuredH - gap;
    const belowTop = anchorRect.bottom + gap;
    let nextTop: number;
    if (aboveTop >= bounds.top + margin) {
      nextTop = aboveTop;
    } else if (belowTop + measuredH <= bounds.bottom - margin) {
      nextTop = belowTop;
    } else {
      nextTop = Math.max(
        bounds.top + margin,
        Math.min(bounds.bottom - measuredH - margin, aboveTop)
      );
    }

    setFloatingPos({
      left: Math.round(clampedLeft),
      top: Math.round(nextTop),
      width: Math.round(desiredW),
    });
  }, [anchorRect, containerRect, editingCard, editingNote, infoBanner, translationResult, translating]);

  // Scorciatoie rapide da tastiera stile Readwise (1-4 evidenzia, N nota, C flashcard)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setEditingNote(false);
          setEditingCard(false);
        }
        return;
      }

      if (e.key === '1' || e.key === '2' || e.key === '3' || e.key === '4') {
        const idx = Number.parseInt(e.key, 10) - 1;
        const color = COLORS[idx];
        if (color) {
          e.preventDefault();
          e.stopPropagation();
          setInfoBanner(null);
          onSelectColor(color);
        }
        return;
      }
      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        e.stopPropagation();
        setInfoBanner(null);
        setEditingCard(false);
        setEditingNote(true);
        return;
      }
      if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        e.stopPropagation();
        handleOpenQuickCard();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onSelectColor, onSaveQuickCard, onSuggestCards, selectedQuote]);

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
    } catch (err) {
      if (err instanceof ApiError && err.code === 'translation-language-unsupported') {
        setInfoBanner(t('annotations.translationLanguageUnsupported'));
      } else {
        setInfoBanner(t('annotations.translationError'));
      }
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

  const desktopCenteredFallback: CSSProperties =
    !floatingPos && containerRect && typeof window !== 'undefined' && window.innerWidth >= 1024
      ? {
          left: `${Math.round(containerRect.left + containerRect.width / 2)}px`,
          transform: 'translateX(-50%)',
          bottom: '76px',
          width: `${Math.min(420, Math.max(280, Math.round(containerRect.width - 24)))}px`,
        }
      : {};

  const sectionStyle: CSSProperties = floatingPos
    ? {
        backgroundColor: '#1F3A5F',
        color: '#FFFFFF',
        left: `${floatingPos.left}px`,
        top: `${floatingPos.top}px`,
        width: `${floatingPos.width}px`,
        right: 'auto',
        bottom: 'auto',
      }
    : {
        backgroundColor: '#1F3A5F',
        color: '#FFFFFF',
        ...desktopCenteredFallback,
      };

  const sectionClassName = floatingPos
    ? 'fixed z-40 rounded-xl p-3 flex flex-col gap-2.5 shadow-floating'
    : 'fixed left-3 right-3 bottom-[76px] sidebar:left-1/2 sidebar:right-auto sidebar:-translate-x-1/2 sidebar:w-[420px] z-40 rounded-xl p-3 flex flex-col gap-2.5 shadow-floating';

  return (
    <section
      ref={toolbarRef}
      aria-label={t('annotations.menuAriaLabel')}
      data-testid="selection-toolbar"
      data-positioned={floatingPos ? 'anchored' : 'docked'}
      onPointerDown={(e) => {
        e.stopPropagation();
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
          e.preventDefault();
        }
      }}
      className={sectionClassName}
      style={sectionStyle}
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

        {COLORS.map((color, idx) => {
          const isSelected = activeColor === color;
          return (
            <button
              key={color}
              type="button"
              data-testid={`highlight-color-${color}`}
              aria-label={t(`annotations.colorButtonAria.${color}`)}
              title={`${t(`annotations.colorButtonAria.${color}`)} (${idx + 1})`}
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
            className="min-h-touch px-2.5 rounded-md border text-base sidebar:text-sm"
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
            className="w-full p-2.5 rounded-md border text-base sidebar:text-sm resize-none"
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
            autoFocus
            value={noteDraft}
            onChange={(e) => setNoteDraft(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                onSaveNote(noteDraft, activeColor ?? 'yellow');
                setEditingNote(false);
              }
            }}
            placeholder={t('annotations.notePlaceholder')}
            className="w-full p-2.5 rounded-md border text-base sidebar:text-sm resize-none"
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
