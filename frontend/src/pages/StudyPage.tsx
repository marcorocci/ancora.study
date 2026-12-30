import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Bell, Download, GraduationCap } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { Button } from '../components/ui/Button';
import { ErrorState } from '../components/ui/ScreenStates';
import { useI18n } from '../i18n/I18nProvider';
import { apiFetch } from '../lib/api';
import { fetchTags, TAGS_QUERY_KEY } from '../lib/libraryApi';
import { isOfflineNow } from '../lib/offlineSession';
import { fetchProjectsApi, PROJECTS_QUERY_KEY } from '../lib/projectsApi';
import {
  buildAnkiExportUrl,
  fetchReviewStatsApi,
  type ReviewStatsDto,
  STUDY_STATS_QUERY_KEY,
} from '../lib/studyApi';

interface ReminderSettingsSummary {
  reminderTime?: string;
  reminderPush?: boolean;
  reminderEmail?: boolean;
}

function formatShortReminderTime(rawTime?: string): string {
  if (!rawTime) {
    return '20:30';
  }
  return rawTime.slice(0, 5);
}

function formatStartDateLabel(isoDate: string | undefined, locale: 'it' | 'en'): string {
  if (!isoDate) {
    return locale === 'it' ? '30 giorni fa' : '30 days ago';
  }
  const parsed = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) {
    return isoDate;
  }
  return new Intl.DateTimeFormat(locale === 'it' ? 'it-IT' : 'en-US', {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(parsed);
}

/**
 * Schermata Studio (Studio.dc.html, F-52, F-53, F-55, F-56):
 * carte in scadenza oggi, filtri per tag, riepilogo per libro, grafico ultimi 30 giorni e promemoria.
 */
export function StudyPage() {
  const { t, locale } = useI18n();
  const { user, isOfflineSession } = useAuth();
  const [selectedTagId, setSelectedTagId] = useState<string | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [networkOffline, setNetworkOffline] = useState<boolean>(() => isOfflineNow());
  const isOffline = networkOffline || isOfflineSession;
  const [offlineStats, setOfflineStats] = useState<ReviewStatsDto | null>(null);

  useEffect(() => {
    const onOnline = () => setNetworkOffline(false);
    const onOffline = () => setNetworkOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const statsQuery = useQuery({
    queryKey: [
      ...STUDY_STATS_QUERY_KEY,
      selectedTagId ?? 'all-tags',
      selectedProjectId ?? 'all-projects',
    ],
    queryFn: () => fetchReviewStatsApi(selectedTagId, selectedProjectId),
    enabled: !isOffline,
  });

  const tagsQuery = useQuery({
    queryKey: TAGS_QUERY_KEY,
    queryFn: fetchTags,
    enabled: !isOffline,
  });

  const projectsQuery = useQuery({
    queryKey: PROJECTS_QUERY_KEY,
    queryFn: fetchProjectsApi,
    enabled: !isOffline,
  });

  const settingsQuery = useQuery({
    queryKey: ['study-reminder-settings'],
    queryFn: () => apiFetch<ReminderSettingsSummary>('/api/v1/settings'),
    enabled: !isOffline,
  });

  // Fallback offline su carte memorizzate in IndexedDB (F-142, caricamento lazy di Dexie per NF-20)
  useEffect(() => {
    if (!user?.id || (!isOffline && !statsQuery.isError)) {
      return;
    }
    let cancelled = false;
    void import('../lib/offlineSync')
      .then((mod) => mod.buildOfflineReviewStats(user.id))
      .then((localStats) => {
        if (!cancelled) {
          setOfflineStats(localStats);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isOffline, statsQuery.isError, user?.id]);

  const usingOfflineStats = isOffline || (statsQuery.isError && offlineStats !== null);

  if (statsQuery.isError && !usingOfflineStats) {
    return (
      <main className="px-5 pt-5 pb-6 sidebar:px-10 sidebar:py-8 flex flex-col gap-5 max-w-[760px]">
        <header>
          <h1 className="m-0 text-5xl sidebar:text-6xl font-bold tracking-tight">
            {t('study.title')}
          </h1>
        </header>
        <ErrorState onRetry={() => void statsQuery.refetch()} />
      </main>
    );
  }

  const stats = (usingOfflineStats ? offlineStats : statsQuery.data) ?? {
    dueTodayCount: 0,
    totalCardsCount: 0,
    estimatedMinutes: 0,
    dueDocumentCount: 0,
    reviewedLast30Days: 0,
    byDocument: [],
    last30Days: [],
  };

  const tags = tagsQuery.data ?? [];
  const projects = projectsQuery.data ?? [];
  const dueCount = stats.dueTodayCount;
  const totalCards = stats.totalCardsCount;
  const reviewParams = new URLSearchParams();
  if (selectedTagId) {
    reviewParams.set('tag', selectedTagId);
  }
  if (selectedProjectId) {
    reviewParams.set('project', selectedProjectId);
  }
  const reviewHref = reviewParams.toString() ? `/review?${reviewParams.toString()}` : '/review';

  const bars =
    stats.last30Days.length === 30
      ? stats.last30Days
      : Array.from({ length: 30 }, (_, idx) => ({
          date: '',
          count: 0,
          key: idx,
        }));
  const maxDailyCount = Math.max(1, ...bars.map((b) => b.count));
  const startDateLabel = formatStartDateLabel(bars[0]?.date, locale);

  const reminderSettings = settingsQuery.data;
  const hasActiveReminder = Boolean(
    reminderSettings?.reminderPush || reminderSettings?.reminderEmail
  );
  const formattedTime = formatShortReminderTime(reminderSettings?.reminderTime);

  const activeProject = selectedProjectId
    ? projects.find((p) => p.id === selectedProjectId) ?? null
    : null;
  const activeTag = selectedTagId ? tags.find((tg) => tg.id === selectedTagId) ?? null : null;
  const ankiScopeDescription = activeProject
    ? t('ankiExport.scopeProject', { count: String(totalCards), title: activeProject.title })
    : activeTag
      ? t('ankiExport.scopeTag', { count: String(totalCards), name: activeTag.name })
      : t('ankiExport.scopeAll', { count: String(totalCards) });
  const ankiApkgUrl = buildAnkiExportUrl({
    format: 'apkg',
    tagId: selectedTagId,
    projectId: selectedProjectId,
  });
  const ankiTsvUrl = buildAnkiExportUrl({
    format: 'tsv',
    tagId: selectedTagId,
    projectId: selectedProjectId,
  });

  return (
    <main className="px-5 pt-5 pb-6 sidebar:px-10 sidebar:py-8 flex flex-col gap-5 max-w-[760px]">
      <header>
        <h1 className="m-0 text-5xl sidebar:text-6xl font-bold tracking-tight">
          {t('study.title')}
        </h1>
      </header>

      {usingOfflineStats && (
        <div
          role="status"
          data-testid="study-offline-banner"
          className="px-3.5 py-2.5 rounded-lg bg-surface-muted border border-border text-sm text-text"
        >
          {t('offline.studyOfflineBanner')}
        </div>
      )}

      {/* Hero Ripasso di oggi (Studio.dc.html righe 27-35) */}
      <section
        aria-label={t('study.todayLabel')}
        data-testid="study-today-hero"
        className="p-5 bg-ink-solid text-on-ink rounded-xl flex flex-col gap-3.5"
      >
        {dueCount > 0 ? (
          <>
            <div className="flex flex-col gap-1">
              <span className="text-base-sm text-on-ink-muted">{t('study.todayLabel')}</span>
              <h2 className="m-0 font-reading text-4xl sidebar:text-6xl font-semibold leading-tight text-on-ink">
                {dueCount === 1
                  ? t('study.dueHeroOne')
                  : t('study.dueHeroMany', { count: String(dueCount) })}
              </h2>
              <p className="m-0 text-base-sm text-on-ink-muted">
                {t('study.dueHeroSubtitle', {
                  minutes: String(stats.estimatedMinutes),
                  docs: String(stats.dueDocumentCount),
                })}
              </p>
            </div>

            <Button
              variant="accent"
              asChild
              className="w-full sidebar:w-auto sidebar:self-start"
            >
              <Link to={reviewHref} data-testid="study-start-review" className="no-underline">
                <span>{t('study.startReview')}</span>
                <ArrowRight size={18} strokeWidth={2} aria-hidden="true" />
              </Link>
            </Button>
          </>
        ) : totalCards > 0 ? (
          <div className="flex flex-col gap-1">
            <span className="text-base-sm text-on-ink-muted">{t('study.todayLabel')}</span>
            <h2 className="m-0 font-reading text-4xl sidebar:text-5xl font-semibold text-on-ink">
              {t('study.allCaughtUpTitle')}
            </h2>
            <p className="m-0 text-base text-on-ink-muted">
              {t('study.allCaughtUpDescription', { total: String(totalCards) })}
            </p>
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-1">
              <span className="text-base-sm text-on-ink-muted">{t('study.todayLabel')}</span>
              <h2 className="m-0 font-reading text-4xl sidebar:text-6xl font-semibold text-on-ink">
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
          </>
        )}
      </section>

      {/* Filtri per Progetto (F-116, NF-30 >= 44px) */}
      {projects.length > 0 && (
        <div
          role="group"
          aria-label={t('projects.studyFilterHeading')}
          className="flex items-center gap-2 overflow-x-auto pb-1"
        >
          <button
            type="button"
            data-testid="study-project-all"
            aria-pressed={selectedProjectId === null}
            onClick={() => setSelectedProjectId(null)}
            className={`min-h-touch px-4 rounded-pill text-sm whitespace-nowrap cursor-pointer transition-colors ${
              selectedProjectId === null
                ? 'bg-ink-solid text-on-ink border-0 font-semibold'
                : 'bg-surface text-text border border-border font-medium hover:bg-surface-muted'
            }`}
          >
            {t('projects.allProjectsFilter')}
          </button>

          {projects.map((proj) => {
            const active = selectedProjectId === proj.id;
            return (
              <button
                key={proj.id}
                type="button"
                data-testid={`study-project-${proj.id}`}
                aria-pressed={active}
                onClick={() => {
                  setSelectedProjectId(active ? null : proj.id);
                  if (!active) {
                    setSelectedTagId(null);
                  }
                }}
                className={`min-h-touch px-4 rounded-pill text-sm whitespace-nowrap cursor-pointer transition-colors ${
                  active
                    ? 'bg-ink-solid text-on-ink border-0 font-semibold'
                    : 'bg-surface text-text border border-border font-medium hover:bg-surface-muted'
                }`}
              >
                {proj.title}
              </button>
            );
          })}
        </div>
      )}

      {/* Ponte contestuale verso la Modalità Esame solo quando è selezionato un Progetto (zero import examApi, NF-20) */}
      {activeProject && !isOffline && !user?.isGuest && (
        <Link
          to={`/projects/${encodeURIComponent(activeProject.id)}/exam`}
          data-testid="study-project-exam-link"
          className="min-h-touch px-4 py-3 rounded-xl bg-surface border border-border hover:bg-surface-muted no-underline text-text flex items-center justify-between gap-3 transition-colors"
        >
          <span className="flex items-center gap-3 min-w-0">
            <span
              aria-hidden="true"
              className="w-9 h-9 rounded-lg bg-ink-tint text-ink inline-flex items-center justify-center shrink-0"
            >
              <GraduationCap size={18} strokeWidth={2} />
            </span>
            <span className="flex flex-col min-w-0">
              <span className="text-sm font-semibold text-text truncate">
                {t('study.projectExamTitle', { title: activeProject.title })}
              </span>
              <span className="text-xs text-text-muted leading-snug">
                {t('study.projectExamSubtitle')}
              </span>
            </span>
          </span>
          <ArrowRight size={17} strokeWidth={2} className="text-ink shrink-0" aria-hidden="true" />
        </Link>
      )}

      {/* Filtri per tag (Studio.dc.html righe 37-41, F-53, NF-30 >= 44px) */}
      {tags.length > 0 && (
        <div
          role="group"
          aria-label={t('study.tagFilterAria')}
          className="flex items-center gap-2 overflow-x-auto pb-1"
        >
          <button
            type="button"
            data-testid="study-tag-all"
            aria-pressed={selectedTagId === null}
            onClick={() => setSelectedTagId(null)}
            className={`min-h-touch px-4 rounded-pill text-sm whitespace-nowrap cursor-pointer transition-colors ${
              selectedTagId === null
                ? 'bg-ink-solid text-on-ink border-0 font-semibold'
                : 'bg-surface text-text border border-border font-medium hover:bg-surface-muted'
            }`}
          >
            {t('study.allTags')}
          </button>

          {tags.map((tg) => {
            const active = selectedTagId === tg.id;
            return (
              <button
                key={tg.id}
                type="button"
                data-testid={`study-tag-${tg.id}`}
                aria-pressed={active}
                onClick={() => {
                  setSelectedTagId(active ? null : tg.id);
                  if (!active) {
                    setSelectedProjectId(null);
                  }
                }}
                className={`min-h-touch px-4 rounded-pill text-sm whitespace-nowrap cursor-pointer transition-colors ${
                  active
                    ? 'bg-ink-solid text-on-ink border-0 font-semibold'
                    : 'bg-surface text-text border border-border font-medium hover:bg-surface-muted'
                }`}
              >
                # {tg.name}
              </button>
            );
          })}
        </div>
      )}

      {/* Carte per contenuto (Studio.dc.html righe 43-59, F-53) */}
      {stats.byDocument.length > 0 && (
        <section
          aria-label={t('study.cardsByDocumentAria')}
          data-testid="study-by-document"
          className="flex flex-col bg-surface border border-border rounded-lg overflow-hidden"
        >
          {stats.byDocument.map((item, idx) => {
            const hasBottom = idx < stats.byDocument.length - 1;
            const targetUrl =
              item.dueCards > 0
                ? `/review?document=${encodeURIComponent(item.documentId)}`
                : `/documents/${encodeURIComponent(item.documentId)}?tab=cards`;
            return (
              <Link
                key={item.documentId}
                to={targetUrl}
                data-testid={`study-doc-row-${item.documentId}`}
                className={`min-h-touch flex items-center gap-3 px-3.5 py-3 no-underline text-text hover:bg-surface-muted transition-colors ${
                  hasBottom ? 'border-b border-divider' : ''
                }`}
              >
                <span
                  aria-hidden="true"
                  className="w-8 h-[46px] shrink-0 rounded-xs overflow-hidden bg-ink-solid flex items-center justify-center"
                >
                  {item.hasCover && (
                    <img
                      src={`/api/v1/documents/${encodeURIComponent(item.documentId)}/cover`}
                      alt=""
                      className="w-full h-full object-cover"
                    />
                  )}
                </span>

                <span className="flex-grow min-w-0 flex flex-col gap-0.5">
                  <span className="text-base font-semibold truncate">{item.title}</span>
                  <span className="text-xs text-text-muted">
                    {t('study.totalCardsForDoc', { count: String(item.totalCards) })}
                  </span>
                </span>

                <span
                  className="min-w-[32px] px-2.5 py-1 rounded-pill text-sm font-semibold text-center"
                  style={
                    item.dueCards > 0
                      ? { backgroundColor: '#FBEFD4', color: '#6B4A08' }
                      : undefined
                  }
                >
                  {item.dueCards}
                </span>
              </Link>
            );
          })}
        </section>
      )}

      {/* Esportazione verso Anki (.apkg / .tsv) per libreria, #tag o Progetto (Fase 12) */}
      {totalCards > 0 && (
        <section
          aria-label={t('ankiExport.heading')}
          data-testid="study-anki-export"
          className="p-4 bg-surface border border-border rounded-lg flex flex-col sidebar:flex-row sidebar:items-center justify-between gap-3"
        >
          <div className="flex flex-col gap-0.5 min-w-0">
            <h2 className="m-0 text-base font-semibold text-text">{t('ankiExport.heading')}</h2>
            <p className="m-0 text-sm text-text-muted">{ankiScopeDescription}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <a
              href={ankiApkgUrl}
              download
              data-testid="study-export-anki-apkg"
              className="min-h-touch px-3.5 rounded-lg bg-ink-solid text-on-ink no-underline text-sm font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-ink-hover transition-colors"
            >
              <Download size={16} strokeWidth={2} aria-hidden="true" />
              <span>{t('ankiExport.downloadApkg')}</span>
            </a>
            <a
              href={ankiTsvUrl}
              download
              data-testid="study-export-anki-tsv"
              className="min-h-touch px-3.5 rounded-lg bg-surface text-text border border-border-strong no-underline text-sm font-medium inline-flex items-center justify-center gap-1.5 hover:bg-surface-muted transition-colors"
            >
              <Download size={16} strokeWidth={2} aria-hidden="true" />
              <span>{t('ankiExport.downloadTsv')}</span>
            </a>
          </div>
        </section>
      )}

      {/* Riepilogo ultimi 30 giorni (Studio.dc.html righe 61-72, F-55) */}
      <section aria-label={t('study.last30DaysTitle')} className="flex flex-col gap-2.5">
        <div className="flex items-baseline justify-between">
          <h2 className="m-0 text-md font-semibold">{t('study.last30DaysTitle')}</h2>
          <span data-testid="study-reviewed-30d-count" className="text-sm text-text-muted">
            {stats.reviewedLast30Days === 0
              ? t('study.last30DaysZero')
              : t('study.last30DaysCount', { count: String(stats.reviewedLast30Days) })}
          </span>
        </div>

        <div
          role="img"
          aria-label={t('study.chartAriaLabel')}
          className="h-16 flex items-end gap-[3px]"
        >
          {bars.map((bar, index) => {
            const isToday = index === bars.length - 1;
            const heightPx =
              bar.count === 0 ? 3 : Math.max(4, Math.round((bar.count / maxDailyCount) * 64));
            const color = isToday ? '#F2B544' : bar.count === 0 ? '#E4DED3' : '#1F3A5F';
            return (
              <span
                key={bar.date || index}
                className="flex-grow rounded-t-xs block"
                style={{ height: `${heightPx}px`, backgroundColor: color }}
                aria-hidden="true"
              />
            );
          })}
        </div>

        <div className="flex justify-between text-xs text-text-muted">
          <span>{startDateLabel}</span>
          <span>{t('study.today')}</span>
        </div>
      </section>

      {/* Promemoria giornaliero (Studio.dc.html righe 74-78, F-56, F-57) */}
      {!user?.isGuest && (
        <Link
          to="/profile"
          className="min-h-touch flex items-center gap-2.5 px-3.5 py-3 bg-surface-muted border border-border rounded-lg no-underline text-text text-base-sm"
        >
          <Bell size={18} strokeWidth={2} className="text-ink shrink-0" aria-hidden="true" />
          <span className="flex-grow">
            {hasActiveReminder
              ? t('study.reminderConfigured', { time: formattedTime })
              : t('study.reminderLink')}
          </span>
          <span className="text-ink font-semibold">{t('study.edit')}</span>
        </Link>
      )}
    </main>
  );
}
