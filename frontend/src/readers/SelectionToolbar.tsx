import { Layers, MessageSquare, Pencil, Sparkles, Trash2, X } from 'lucide-react';
import { type FormEvent, useEffect, useId, useState } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import { HIGHLIGHT_SWATCHES, type HighlightColor } from '../lib/annotationsApi';

interface SelectionToolbarProps {
  activeColor: HighlightColor | null;
  existingNote: string | null;
  isExistingHighlight: boolean;
  onSelectColor: (color: HighlightColor) => void;
  onSaveNote: (noteText: string, fallbackColor: HighlightColor) => void;
  onDeleteHighlight?: () => void;
  onDismiss: () => void;
}

const COLORS: HighlightColor[] = ['yellow', 'green', 'blue', 'pink'];

/**
 * Menu flottante sulla selezione del testo (Main.dc.html, tokens.md, F-30, NF-30, NF-31):
 * sempre su sfondo `ink` (#1F3A5F) con testo bianco in chiaro, seppia e scuro;
 * 4 colori (giallo, verde, blu, rosa), Nota, Flashcard e Chiedi all'AI.
 */
export function SelectionToolbar({
  activeColor,
  existingNote,
  isExistingHighlight,
  onSelectColor,
  onSaveNote,
  onDeleteHighlight,
  onDismiss,
}: SelectionToolbarProps) {
  const { t } = useI18n();
  const noteInputId = useId();
  const [editingNote, setEditingNote] = useState(false);
  const [noteDraft, setNoteDraft] = useState(existingNote ?? '');
  const [infoBanner, setInfoBanner] = useState<string | null>(null);

  useEffect(() => {
    setNoteDraft(existingNote ?? '');
  }, [existingNote]);

  const handleNoteSubmit = (e: FormEvent) => {
    e.preventDefault();
    onSaveNote(noteDraft, activeColor ?? 'yellow');
    setEditingNote(false);
  };

  return (
    <section
      aria-label={t('annotations.menuAriaLabel')}
      data-testid="selection-toolbar"
      className="fixed left-3 right-3 bottom-[76px] sidebar:left-1/2 sidebar:right-auto sidebar:-translate-x-1/2 sidebar:w-[420px] z-40 rounded-xl p-3 flex flex-col gap-2.5 shadow-floating"
      style={{ backgroundColor: '#1F3A5F', color: '#FFFFFF' }}
    >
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
              className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-transparent border-0 cursor-pointer"
            >
              <span
                className="w-6 h-6 rounded-full block transition-transform"
                style={{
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

      {/* Editor nota ancorata (F-30) */}
      {editingNote ? (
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
        /* Riga 2: Nota, Flashcard, Chiedi (Main.dc.html righe 51-58, F-30) */
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => {
              setInfoBanner(null);
              setEditingNote(true);
            }}
            className="min-h-[48px] px-2 rounded-[10px] border-0 inline-flex items-center justify-center gap-1.5 text-sm font-medium cursor-pointer"
            style={{ backgroundColor: 'rgba(255,255,255,0.12)', color: '#FFFFFF' }}
          >
            <Pencil size={17} strokeWidth={2} aria-hidden="true" />
            <span>{t('annotations.noteButton')}</span>
          </button>

          <button
            type="button"
            onClick={() => setInfoBanner(t('annotations.flashcardPreviewHint'))}
            className="min-h-[48px] px-2 rounded-[10px] border-0 inline-flex items-center justify-center gap-1.5 text-sm font-medium cursor-pointer"
            style={{ backgroundColor: 'rgba(255,255,255,0.12)', color: '#FFFFFF' }}
          >
            <Layers size={17} strokeWidth={2} aria-hidden="true" />
            <span>{t('annotations.flashcardButton')}</span>
          </button>

          <button
            type="button"
            onClick={() => setInfoBanner(t('annotations.aiUnavailableHint'))}
            className="min-h-[48px] px-2 rounded-[10px] border-0 inline-flex items-center justify-center gap-1.5 text-sm font-semibold cursor-pointer"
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
