import { Loader2 } from 'lucide-react';
import type { NoteItem } from '../lib/annotationsApi';
import type { ReaderTheme } from '../lib/readerApi';
import type { CardItem } from '../lib/studyApi';

export interface ReaderRecallSnippet {
  kind: 'card' | 'note' | 'highlight' | 'tip';
  badgeLabel: string;
  text: string;
  secondaryText?: string;
}

export interface ReaderRecallBadgeLabels {
  card: string;
  note: string;
  highlight: string;
  tip: string;
}

const DEFAULT_BADGE_LABELS: Record<'it' | 'en', ReaderRecallBadgeLabels> = {
  it: {
    card: 'Dalle tue carte',
    note: 'Dalle tue note',
    highlight: 'Dal tuo quaderno',
    tip: 'Consiglio rapido',
  },
  en: {
    card: 'From your cards',
    note: 'From your notes',
    highlight: 'From your highlights',
    tip: 'Quick tip',
  },
};

// Consigli brevi tenuti dentro il chunk lazy del lettore per aggiungere 0 B al bundle iniziale (NF-20)
const READER_QUICK_TIPS: ReadonlyArray<{ it: string; en: string }> = [
  {
    it: 'Tieni premuto Spazio e trascina per spostare un PDF zoomato.',
    en: 'Hold Space and drag to pan around a zoomed-in PDF page.',
  },
  {
    it: 'Seleziona un passaggio per creare subito una nota o una flashcard.',
    en: 'Select any passage to turn it straight into a note or flashcard.',
  },
  {
    it: 'Premi F per nascondere le barre ed entrare in lettura concentrata.',
    en: 'Press F to hide the toolbars and enter distraction-free reading.',
  },
  {
    it: 'Usa il ritaglio visivo sul PDF per far spiegare formule e grafici al Tutor.',
    en: 'Use visual snip on a PDF to ask the Tutor about formulas and charts.',
  },
  {
    it: 'Usa le frecce della tastiera o l’indice laterale per saltare tra i capitoli.',
    en: 'Use arrow keys or the table of contents to jump across chapters.',
  },
];

const SHEET_PALETTES: Record<
  ReaderTheme,
  {
    sheetBg: string;
    border: string;
    barBg: string;
    title: string;
    muted: string;
    cardBg: string;
    badgeBg: string;
    badgeText: string;
  }
> = {
  light: {
    sheetBg: '#FAF8F3',
    border: '#E4DED3',
    barBg: '#EBE6DC',
    title: '#1E2228',
    muted: '#4A525D',
    cardBg: '#F2EEE5',
    badgeBg: '#E6ECF5',
    badgeText: '#1F3A5F',
  },
  sepia: {
    sheetBg: '#FAF5E8',
    border: '#D5C8AD',
    barBg: '#E9DFC8',
    title: '#2B2118',
    muted: '#5A4A3A',
    cardBg: '#F2E9D4',
    badgeBg: '#E5DAC0',
    badgeText: '#1F3A5F',
  },
  dark: {
    sheetBg: '#181B1F',
    border: '#2C3137',
    barBg: '#252A31',
    title: '#E7E3DA',
    muted: '#A3ACB7',
    cardBg: '#1E2329',
    badgeBg: '#242E3B',
    badgeText: '#B8D0F0',
  },
};

function normalizeWhitespace(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

function stripClozeSyntax(raw: string): string {
  return normalizeWhitespace(raw.replace(/\{\{c\d+::([^}:]+)(?:::[^}]*)?\}\}/gi, '$1'));
}

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) {
    return text;
  }
  const sliced = text.slice(0, Math.max(1, maxLen - 1)).trimEnd();
  return `${sliced}…`;
}

function hashSeed(input: string, extraSeed: number): number {
  let h = Math.abs(Math.floor(extraSeed)) || 0;
  for (let i = 0; i < input.length; i++) {
    h = (h * 31 + input.charCodeAt(i)) >>> 0;
  }
  return h;
}

/**
 * Sceglie una «Ancora di memoria» passiva da mostrare durante l'apertura del libro:
 * 1) flashcard locale del documento (con cloze ripulito),
 * 2) nota locale (nota libera o nota su sottolineatura),
 * 3) sottolineatura locale,
 * 4) consiglio breve del lettore se il libro è nuovo.
 */
export function pickReaderOpeningRecall(params: {
  cards?: ReadonlyArray<Pick<CardItem, 'type' | 'front' | 'back' | 'deletedAt'>>;
  notes?: ReadonlyArray<Pick<NoteItem, 'body' | 'deletedAt'>>;
  highlights?: ReadonlyArray<{ quote: string; note?: string | null; deletedAt?: string | null }>;
  locale: 'it' | 'en';
  badgeLabels?: ReaderRecallBadgeLabels;
  seedKey?: string;
  seedOffset?: number;
}): ReaderRecallSnippet {
  const {
    cards = [],
    notes = [],
    highlights = [],
    locale,
    badgeLabels = DEFAULT_BADGE_LABELS[locale],
    seedKey = '',
    seedOffset = 0,
  } = params;
  const seed = hashSeed(seedKey, seedOffset);

  const activeCards = cards.filter(
    (c) => !c.deletedAt && Boolean(normalizeWhitespace(c.front || ''))
  );
  if (activeCards.length > 0) {
    const picked = activeCards[seed % activeCards.length]!;
    if (picked.type === 'cloze') {
      return {
        kind: 'card',
        badgeLabel: badgeLabels.card,
        text: truncateText(stripClozeSyntax(picked.front), 115),
      };
    }
    const front = truncateText(stripClozeSyntax(picked.front), 75);
    const back = normalizeWhitespace(picked.back || '');
    return {
      kind: 'card',
      badgeLabel: badgeLabels.card,
      text: front,
      secondaryText: back ? truncateText(back, 75) : undefined,
    };
  }

  const noteCandidates: string[] = [];
  for (const n of notes) {
    if (!n.deletedAt) {
      const clean = normalizeWhitespace(n.body || '');
      if (clean) {
        noteCandidates.push(clean);
      }
    }
  }
  for (const h of highlights) {
    if (!h.deletedAt && h.note) {
      const clean = normalizeWhitespace(h.note);
      if (clean) {
        noteCandidates.push(clean);
      }
    }
  }
  if (noteCandidates.length > 0) {
    const picked = noteCandidates[seed % noteCandidates.length]!;
    return {
      kind: 'note',
      badgeLabel: badgeLabels.note,
      text: truncateText(picked, 115),
    };
  }

  const activeHighlights = highlights.filter(
    (h) => !h.deletedAt && Boolean(normalizeWhitespace(h.quote || ''))
  );
  if (activeHighlights.length > 0) {
    const picked = activeHighlights[seed % activeHighlights.length]!;
    return {
      kind: 'highlight',
      badgeLabel: badgeLabels.highlight,
      text: `«${truncateText(normalizeWhitespace(picked.quote), 112)}»`,
    };
  }

  const tip = READER_QUICK_TIPS[seed % READER_QUICK_TIPS.length]!;
  return {
    kind: 'tip',
    badgeLabel: badgeLabels.tip,
    text: tip[locale],
  };
}

export function ReaderOpeningSheet({
  theme = 'light',
  title,
  openingLabel,
  recall = null,
  revealRecall = false,
}: {
  theme?: ReaderTheme;
  title?: string | null;
  openingLabel: string;
  recall?: ReaderRecallSnippet | null;
  revealRecall?: boolean;
}) {
  const palette = SHEET_PALETTES[theme];

  return (
    <section
      role="status"
      aria-live="polite"
      data-testid="reader-opening-sheet"
      className="w-full max-w-[540px] min-h-[360px] sm:min-h-[440px] rounded-lg shadow-card p-6 sm:p-8 flex flex-col justify-between gap-6"
      style={{
        backgroundColor: palette.sheetBg,
        border: `1px solid ${palette.border}`,
        color: palette.title,
      }}
    >
      {/* Righe scheletro morbide in testa al foglio */}
      <div className="flex flex-col gap-3" aria-hidden="true">
        <div
          className="h-4 w-2/5 rounded-sm animate-pulse"
          style={{ backgroundColor: palette.barBg }}
        />
        <div
          className="h-3 w-full rounded-sm animate-pulse mt-2"
          style={{ backgroundColor: palette.barBg }}
        />
        <div
          className="h-3 w-11/12 rounded-sm animate-pulse"
          style={{ backgroundColor: palette.barBg }}
        />
        <div
          className="h-3 w-4/5 rounded-sm animate-pulse"
          style={{ backgroundColor: palette.barBg }}
        />
      </div>

      {/* Stato centrale di apertura */}
      <div className="flex flex-col items-center text-center gap-2.5 my-2">
        <Loader2
          size={24}
          strokeWidth={2}
          className="animate-spin"
          style={{ color: palette.badgeText }}
          aria-hidden="true"
        />
        <p className="m-0 text-sm font-semibold" style={{ color: palette.title }}>
          {openingLabel}
        </p>
        {title && (
          <p
            className="m-0 text-xs max-w-[360px] truncate"
            style={{ color: palette.muted }}
          >
            {title}
          </p>
        )}
      </div>

      {/* Ancora di memoria passiva o consiglio breve (rivelata oltre 200 ms) */}
      <div className="min-h-[82px] flex items-end">
        {revealRecall && recall ? (
          <div
            data-testid="reader-opening-recall"
            data-recall-kind={recall.kind}
            className="w-full rounded-lg p-3.5 flex flex-col gap-1.5"
            style={{
              backgroundColor: palette.cardBg,
              border: `1px solid ${palette.border}`,
            }}
          >
            <span
              className="self-start text-[11px] font-semibold px-2 py-0.5 rounded-pill"
              style={{
                backgroundColor: palette.badgeBg,
                color: palette.badgeText,
              }}
            >
              {recall.badgeLabel}
            </span>
            <p
              className="m-0 text-xs sm:text-sm leading-snug font-medium"
              style={{ color: palette.title }}
            >
              {recall.text}
            </p>
            {recall.secondaryText && (
              <p
                className="m-0 text-xs leading-snug"
                style={{ color: palette.muted }}
              >
                → {recall.secondaryText}
              </p>
            )}
          </div>
        ) : (
          <div className="w-full flex flex-col gap-2.5" aria-hidden="true">
            <div
              className="h-3 w-5/6 rounded-sm animate-pulse"
              style={{ backgroundColor: palette.barBg }}
            />
            <div
              className="h-3 w-3/5 rounded-sm animate-pulse"
              style={{ backgroundColor: palette.barBg }}
            />
          </div>
        )}
      </div>
    </section>
  );
}

export function ReaderPageLoadingPill({
  theme = 'light',
  label,
}: {
  theme?: ReaderTheme;
  label: string;
}) {
  const isDark = theme === 'dark';
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="reader-page-loading-pill"
      className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-20 px-3.5 py-1.5 rounded-pill shadow-floating inline-flex items-center gap-2 text-xs font-semibold"
      style={
        isDark
          ? {
              backgroundColor: '#252A31',
              color: '#F3F1EC',
              border: '1px solid #3A414B',
            }
          : {
              backgroundColor: '#1E2228',
              color: '#FAF8F3',
              border: '1px solid #323842',
            }
      }
    >
      <Loader2 size={14} strokeWidth={2.2} className="animate-spin shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}
