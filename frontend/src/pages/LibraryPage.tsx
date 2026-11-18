import { BookOpen, Info, Link2, MailWarning, Plus, Search, SlidersHorizontal, Upload } from 'lucide-react';
import { useId, useState } from 'react';
import { useAuth } from '../auth/AuthProvider';
import { BottomSheet } from '../components/ui/BottomSheet';
import { Button } from '../components/ui/Button';
import { Chip } from '../components/ui/Chip';
import { EmptyState } from '../components/ui/ScreenStates';
import { useI18n } from '../i18n/I18nProvider';

type LibraryFilter = 'all' | 'books' | 'documents' | 'media';

export function LibraryPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const searchInputId = useId();
  const [activeFilter, setActiveFilter] = useState<LibraryFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [addSheetOpen, setAddSheetOpen] = useState(false);

  const filters: Array<{ id: LibraryFilter; label: string }> = [
    { id: 'all', label: t('library.filters.all') },
    { id: 'books', label: t('library.filters.books') },
    { id: 'documents', label: t('library.filters.documents') },
    { id: 'media', label: t('library.filters.media') },
  ];

  const isEmailVerified = user?.emailVerified ?? false;

  return (
    <main className="px-5 pt-5 pb-6 sidebar:px-10 sidebar:py-8 flex flex-col gap-5 max-w-[1200px]">
      <header className="flex flex-wrap items-center gap-2 sidebar:gap-3">
        <h1 className="m-0 flex-grow text-5xl sidebar:text-6xl font-bold tracking-tight">
          {t('library.title')}
        </h1>

        <div className="hidden sidebar:flex items-center gap-2 min-h-touch w-[320px] max-w-full px-3 bg-surface border border-border-strong rounded-lg">
          <Search size={18} strokeWidth={2} className="text-text-muted shrink-0" aria-hidden="true" />
          <label htmlFor={searchInputId} className="sr-only">
            {t('library.searchLabel')}
          </label>
          <input
            id={searchInputId}
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('library.searchPlaceholder')}
            className="flex-grow min-w-0 min-h-touch border-0 bg-transparent text-base text-text outline-none placeholder:text-text-muted"
          />
        </div>

        <Button
          variant="ghost"
          iconOnly
          className="sidebar:hidden"
          aria-label={t('library.sortAndFilterAriaLabel')}
        >
          <SlidersHorizontal size={20} strokeWidth={2} aria-hidden="true" />
        </Button>

        <Button
          variant="primary"
          onClick={() => setAddSheetOpen(true)}
          aria-label={t('library.addAriaLabel')}
          className="px-3 sidebar:px-4"
        >
          <Plus size={20} strokeWidth={2.2} aria-hidden="true" />
          <span className="hidden sidebar:inline">{t('library.addContent')}</span>
        </Button>
      </header>

      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {filters.map((filter) => (
          <Chip
            key={filter.id}
            active={activeFilter === filter.id}
            onClick={() => setActiveFilter(filter.id)}
          >
            {filter.label}
          </Chip>
        ))}
      </div>

      <EmptyState
        icon={<BookOpen size={22} strokeWidth={2} aria-hidden="true" />}
        title={t('library.emptyTitle')}
        description={t('library.emptyDescription')}
        action={
          <Button variant="primary" onClick={() => setAddSheetOpen(true)}>
            <Plus size={18} strokeWidth={2.2} aria-hidden="true" />
            <span>{t('library.emptyAction')}</span>
          </Button>
        }
      />

      <BottomSheet
        open={addSheetOpen}
        onOpenChange={setAddSheetOpen}
        title={t('library.addSheet.title')}
        closeLabel={t('library.addSheet.close')}
      >
        {!isEmailVerified && (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-3 bg-amber-tint text-amber-text rounded-lg text-base-sm font-medium"
          >
            <MailWarning size={18} strokeWidth={2} className="shrink-0 mt-0.5" aria-hidden="true" />
            <span>{t('library.addSheet.unverifiedWarning')}</span>
          </div>
        )}

        <div
          aria-disabled={!isEmailVerified}
          className={`flex items-center gap-3.5 p-4 bg-surface border border-dashed border-ink rounded-lg ${
            !isEmailVerified ? 'opacity-60' : ''
          }`}
        >
          <span className="w-touch h-touch shrink-0 rounded-lg bg-ink-tint text-ink flex items-center justify-center">
            <Upload size={22} strokeWidth={2} aria-hidden="true" />
          </span>
          <div className="flex flex-col gap-1">
            <span className="text-lg font-semibold text-text">
              {t('library.addSheet.uploadTitle')}
            </span>
            <span className="text-base-sm text-text-muted">
              {t('library.addSheet.uploadFormats')}
            </span>
          </div>
        </div>

        <div
          aria-disabled={!isEmailVerified}
          className={`flex flex-col gap-2 p-4 bg-surface border border-border rounded-lg ${
            !isEmailVerified ? 'opacity-60' : ''
          }`}
        >
          <div className="flex items-center gap-2 text-lg font-semibold text-text">
            <Link2 size={20} strokeWidth={2} className="text-ink" aria-hidden="true" />
            <span>{t('library.addSheet.linkTitle')}</span>
          </div>
          <span className="text-base-sm text-text-muted">
            {t('library.addSheet.linkSubtitle')}
          </span>
          <div className="flex items-start gap-2 p-2.5 bg-surface-muted rounded-md text-sm text-text mt-1">
            <Info size={16} strokeWidth={2} className="text-ink shrink-0 mt-0.5" aria-hidden="true" />
            <span>{t('library.addSheet.comingSoonNote')}</span>
          </div>
        </div>

        <div className="flex flex-col gap-1 text-sm text-text-muted">
          <span>{t('library.addSheet.quotaDocs')}</span>
          <span>{t('library.addSheet.quotaMedia')}</span>
        </div>
      </BottomSheet>
    </main>
  );
}
