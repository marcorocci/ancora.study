import { ArrowRight, Bell } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '../components/ui/Button';
import { useI18n } from '../i18n/I18nProvider';

const EMPTY_BARS = Array.from({ length: 30 }, (_, index) => index);

export function StudyPage() {
  const { t } = useI18n();

  return (
    <main className="px-5 pt-5 pb-6 sidebar:px-10 sidebar:py-8 flex flex-col gap-5 max-w-[760px]">
      <header>
        <h1 className="m-0 text-5xl sidebar:text-6xl font-bold tracking-tight">
          {t('study.title')}
        </h1>
      </header>

      <section
        aria-label={t('study.todayLabel')}
        className="p-5 bg-ink-solid text-on-ink rounded-xl flex flex-col gap-3.5"
      >
        <div className="flex flex-col gap-1">
          <span className="text-base-sm text-on-ink-muted">{t('study.todayLabel')}</span>
          <h2 className="m-0 font-reading text-4xl sidebar:text-6xl font-semibold">
            {t('study.emptyHeroTitle')}
          </h2>
          <p className="m-0 text-base text-on-ink-muted">{t('study.emptyHeroDescription')}</p>
        </div>

        <Button variant="accent" asChild className="w-full sidebar:w-auto sidebar:self-start">
          <Link to="/library" className="no-underline">
            <span>{t('study.goToLibrary')}</span>
            <ArrowRight size={18} strokeWidth={2} aria-hidden="true" />
          </Link>
        </Button>
      </section>

      <section aria-label={t('study.last30DaysTitle')} className="flex flex-col gap-2.5">
        <div className="flex items-baseline justify-between">
          <h2 className="m-0 text-md font-semibold">{t('study.last30DaysTitle')}</h2>
          <span className="text-sm text-text-muted">{t('study.last30DaysZero')}</span>
        </div>

        <div
          role="img"
          aria-label={t('study.chartAriaLabel')}
          className="h-16 flex items-end gap-1"
        >
          {EMPTY_BARS.map((bar) => (
            <span
              key={bar}
              className="flex-grow h-1 bg-border rounded-t-sm block"
              aria-hidden="true"
            />
          ))}
        </div>

        <div className="flex justify-between text-xs text-text-muted">
          <span>{t('study.thirtyDaysAgo')}</span>
          <span>{t('study.today')}</span>
        </div>
      </section>

      <Link
        to="/profile"
        className="min-h-touch flex items-center gap-2.5 px-3.5 py-3 bg-surface-muted border border-border rounded-lg no-underline text-text text-base-sm"
      >
        <Bell size={18} strokeWidth={2} className="text-ink shrink-0" aria-hidden="true" />
        <span className="flex-grow">{t('study.reminderLink')}</span>
        <span className="text-ink font-semibold">{t('study.edit')}</span>
      </Link>
    </main>
  );
}
