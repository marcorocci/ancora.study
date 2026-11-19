import { useQuery } from '@tanstack/react-query';
import { BookOpen, Search, X } from 'lucide-react';
import { type ReactNode, useEffect, useId, useState } from 'react';
import { Link } from 'react-router';
import { Button } from '../components/ui/Button';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/ScreenStates';
import { useI18n } from '../i18n/I18nProvider';
import {
  describeHighlightLocation,
  fetchGlobalSearch,
  HIGHLIGHT_SWATCHES,
} from '../lib/annotationsApi';

function highlightMatches(text: string, rawQuery: string): ReactNode {
  const tokens = rawQuery
    .trim()
    .split(/\s+/)
    .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .filter((s) => s.length >= 2);

  if (tokens.length === 0 || !text) {
    return text;
  }

  const regex = new RegExp(`(${tokens.join('|')})`, 'gi');
  const parts = text.split(regex);

  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark
        key={idx}
        className="rounded-[2px] px-0.5 text-inherit"
        style={{ backgroundColor: 'rgba(242, 181, 68, 0.45)' }}
      >
        {part}
      </mark>
    ) : (
      part
    )
  );
}

/**
 * Ricerca globale in tutta la libreria (Cerca.dc.html, F-35, NF-34):
 * raggruppa risultati per sottolineature, contenuti, note e trascrizioni;
 * un tocco su una sottolineatura porta direttamente al punto esatto nel lettore.
 */
export function SearchPage() {
  const { t } = useI18n();
  const inputId = useId();
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(query.trim());
    }, 180);
    return () => clearTimeout(timer);
  }, [query]);

  const trimmed = debouncedQuery;

  const searchQuery = useQuery({
    queryKey: ['global-search', trimmed],
    queryFn: () => fetchGlobalSearch(trimmed),
    enabled: trimmed.length >= 2,
  });

  const data = searchQuery.data;

  return (
    <main className="px-5 pt-5 pb-8 sidebar:px-10 sidebar:py-8 flex flex-col gap-5 max-w-[760px]">
      <header className="flex flex-col gap-3">
        <h1 className="m-0 text-5xl sidebar:text-6xl font-bold tracking-tight">
          {t('search.title')}
        </h1>

        <div className="flex items-center gap-2 min-h-touch px-3 bg-surface border border-ink rounded-lg">
          <Search
            size={18}
            strokeWidth={2}
            className="text-text-muted shrink-0"
            aria-hidden="true"
          />
          <label htmlFor={inputId} className="sr-only">
            {t('search.inputLabel')}
          </label>
          <input
            id={inputId}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('search.inputPlaceholder')}
            className="flex-grow min-w-0 min-h-touch py-2 border-0 bg-transparent text-lg text-text outline-none placeholder:text-text-muted"
          />
          {query.length > 0 && (
            <Button
              variant="ghost"
              iconOnly
              onClick={() => {
                setQuery('');
                setDebouncedQuery('');
              }}
              aria-label={t('search.clearAriaLabel')}
            >
              <X size={16} strokeWidth={2.5} aria-hidden="true" />
            </Button>
          )}
        </div>

        {trimmed.length >= 2 && data && (
          <span className="text-sm text-text-muted">
            {t('search.resultsCount', { count: data.totalCount })}
          </span>
        )}
      </header>

      {trimmed.length < 2 ? (
        <EmptyState
          icon={<Search size={22} strokeWidth={2} aria-hidden="true" />}
          title={t('search.emptyTitle')}
          description={t('search.emptyDescription')}
        />
      ) : searchQuery.isLoading ? (
        <LoadingState />
      ) : searchQuery.isError ? (
        <ErrorState onRetry={() => void searchQuery.refetch()} />
      ) : !data || data.totalCount === 0 ? (
        <EmptyState
          icon={<Search size={22} strokeWidth={2} aria-hidden="true" />}
          title={t('search.noResultsTitle')}
          description={t('search.noResultsDescription', { query: trimmed })}
        />
      ) : (
        <div className="flex flex-col gap-5" data-testid="global-search-results">
          {/* Gruppo 1: Sottolineature (Cerca.dc.html righe 37-43) */}
          {data.highlights.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className="m-0 text-xs font-semibold uppercase tracking-[0.08em] text-text-muted">
                {t('search.groups.highlights', { count: data.highlights.length })}
              </h2>
              {data.highlights.map((hit) => {
                const swatch =
                  HIGHLIGHT_SWATCHES[hit.color]?.solid ?? HIGHLIGHT_SWATCHES.yellow.solid;
                const locText = describeHighlightLocation(hit.locator, (p) =>
                  t('reader.searchPageResult', { page: p })
                );
                const hlHref =
                  hit.locator.kind === 'media'
                    ? `/read/${encodeURIComponent(hit.documentId)}?highlight=${encodeURIComponent(hit.id)}&t=${encodeURIComponent(String(hit.locator.start_ms))}`
                    : `/read/${encodeURIComponent(hit.documentId)}?highlight=${encodeURIComponent(hit.id)}`;
                return (
                  <Link
                    key={hit.id}
                    to={hlHref}
                    data-testid={`search-highlight-hit-${hit.id}`}
                    className="min-h-touch flex gap-3 p-3.5 bg-surface border border-border rounded-lg no-underline text-text hover:bg-surface-muted transition-colors"
                  >
                    <span
                      aria-hidden="true"
                      className="w-1 shrink-0 rounded-xs"
                      style={{ backgroundColor: swatch }}
                    />
                    <span className="flex flex-col gap-1.5 min-w-0">
                      <span className="font-serif text-base-sm leading-snug">
                        «{highlightMatches(hit.quote, trimmed)}»
                      </span>
                      {hit.note && (
                        <span className="text-sm text-text-muted line-clamp-2">
                          {highlightMatches(hit.note, trimmed)}
                        </span>
                      )}
                      <span className="text-xs text-text-muted">
                        {[hit.documentTitle, locText].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                  </Link>
                );
              })}
            </section>
          )}

          {/* Gruppo 2: Contenuti / Titoli */}
          {data.documents.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className="m-0 text-xs font-semibold uppercase tracking-[0.08em] text-text-muted">
                {t('search.groups.documents', { count: data.documents.length })}
              </h2>
              {data.documents.map((doc) => (
                <Link
                  key={doc.id}
                  to={`/documents/${encodeURIComponent(doc.id)}`}
                  data-testid={`search-document-hit-${doc.id}`}
                  className="min-h-touch flex items-center gap-3 p-3.5 bg-surface border border-border rounded-lg no-underline text-text hover:bg-surface-muted transition-colors"
                >
                  <BookOpen
                    size={18}
                    strokeWidth={2}
                    className="text-ink shrink-0"
                    aria-hidden="true"
                  />
                  <span className="flex flex-col gap-0.5 min-w-0">
                    <span className="font-serif text-base font-semibold truncate">
                      {highlightMatches(doc.title, trimmed)}
                    </span>
                    <span className="text-xs text-text-muted truncate">
                      {[doc.author, doc.originalFormat.toUpperCase()].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                </Link>
              ))}
            </section>
          )}

          {/* Gruppo 3: Note libere (Cerca.dc.html righe 57-63) */}
          {data.notes.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className="m-0 text-xs font-semibold uppercase tracking-[0.08em] text-text-muted">
                {t('search.groups.notes', { count: data.notes.length })}
              </h2>
              {data.notes.map((note) => (
                <Link
                  key={note.id}
                  to={`/documents/${encodeURIComponent(note.documentId)}?tab=notes`}
                  className="min-h-touch flex flex-col gap-1.5 p-3.5 bg-surface border border-border rounded-lg no-underline text-text hover:bg-surface-muted transition-colors"
                >
                  <span className="text-base-sm leading-snug">
                    {highlightMatches(note.body, trimmed)}
                  </span>
                  <span className="text-xs text-text-muted">
                    {t('search.notePrefix')} · {note.documentTitle}
                  </span>
                </Link>
              ))}
            </section>
          )}

          {/* Gruppo 4: Trascrizioni (pronto per Fase 7, Cerca.dc.html righe 45-55) */}
          {data.transcripts.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className="m-0 text-xs font-semibold uppercase tracking-[0.08em] text-text-muted">
                {t('search.groups.transcripts', { count: data.transcripts.length })}
              </h2>
              {data.transcripts.map((seg) => {
                const sec = Math.floor(seg.startMs / 1000);
                const ts = `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
                return (
                  <Link
                    key={seg.id}
                    to={`/read/${encodeURIComponent(seg.documentId)}?t=${encodeURIComponent(String(seg.startMs))}`}
                    data-testid={`search-transcript-hit-${seg.id}`}
                    className="min-h-touch flex gap-3 p-3.5 bg-surface border border-border rounded-lg no-underline text-text hover:bg-surface-muted transition-colors"
                  >
                    <span className="text-xs font-semibold text-ink tabular-nums pt-0.5">
                      {ts}
                    </span>
                    <span className="flex flex-col gap-1 min-w-0">
                      <span className="text-base-sm leading-snug">
                        {highlightMatches(seg.text, trimmed)}
                      </span>
                      <span className="text-xs text-text-muted">{seg.documentTitle}</span>
                    </span>
                  </Link>
                );
              })}
            </section>
          )}
        </div>
      )}
    </main>
  );
}
