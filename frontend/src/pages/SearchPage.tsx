import { Search, X } from 'lucide-react';
import { useId, useState } from 'react';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/ScreenStates';
import { useI18n } from '../i18n/I18nProvider';

export function SearchPage() {
  const { t } = useI18n();
  const inputId = useId();
  const [query, setQuery] = useState('');

  const trimmed = query.trim();

  return (
    <main className="px-5 pt-5 pb-6 sidebar:px-10 sidebar:py-8 flex flex-col gap-5 max-w-[760px]">
      <header className="flex flex-col gap-3">
        <h1 className="m-0 text-5xl sidebar:text-6xl font-bold tracking-tight">
          {t('search.title')}
        </h1>

        <div className="flex items-center gap-2 min-h-touch px-3 bg-surface border border-ink rounded-lg">
          <Search size={18} strokeWidth={2} className="text-text-muted shrink-0" aria-hidden="true" />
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
              onClick={() => setQuery('')}
              aria-label={t('search.clearAriaLabel')}
            >
              <X size={16} strokeWidth={2.5} aria-hidden="true" />
            </Button>
          )}
        </div>
      </header>

      {trimmed.length === 0 ? (
        <EmptyState
          icon={<Search size={22} strokeWidth={2} aria-hidden="true" />}
          title={t('search.emptyTitle')}
          description={t('search.emptyDescription')}
        />
      ) : (
        <EmptyState
          icon={<Search size={22} strokeWidth={2} aria-hidden="true" />}
          title={t('search.noResultsTitle')}
          description={t('search.noResultsDescription', { query: trimmed })}
        />
      )}
    </main>
  );
}
