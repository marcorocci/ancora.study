import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  FileText,
  GraduationCap,
  Lock,
  Sparkles,
  Trash2,
  Video,
} from 'lucide-react';
import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { BottomSheet } from '../components/ui/BottomSheet';
import { Button } from '../components/ui/Button';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/ScreenStates';
import { useI18n } from '../i18n/I18nProvider';
import { ApiError } from '../lib/api';
import {
  deleteProjectExamApi,
  EXAM_OVERVIEW_QUERY_PREFIX,
  EXAMS_QUERY_KEY,
  examOverviewQueryKey,
  fetchExamOverviewApi,
  fetchExamsApi,
  formatLocalIsoDate,
  masteryBadgeClasses,
  upsertProjectExamApi,
  type ChapterMasteryDto,
  type ExamConfigDto,
  type ExamPhase,
  type ExamSourceOverviewDto,
  type MasteryLevel,
} from '../lib/examApi';
import { isOfflineNow } from '../lib/offlineSession';
import { fetchProjectApi } from '../lib/projectsApi';

function formatLocalizedDate(isoDate: string, locale: 'it' | 'en'): string {
  const parts = isoDate.split('-').map((p) => Number.parseInt(p, 10));
  const [year, month, day] = parts;
  if (
    parts.length !== 3 ||
    year === undefined ||
    month === undefined ||
    day === undefined ||
    !Number.isFinite(year) ||
    !Number.isFinite(month) ||
    !Number.isFinite(day)
  ) {
    return isoDate;
  }
  const localDate = new Date(year, month - 1, day);
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'it-IT', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(localDate);
}

function buildChapterHref(
  projectId: string,
  source: ExamSourceOverviewDto,
  chapter: ChapterMasteryDto
): string {
  const base = `/projects/${encodeURIComponent(projectId)}`;
  const qs = new URLSearchParams({ doc: source.documentId });
  if (chapter.key === 'unassigned') {
    return `${base}?${qs.toString()}`;
  }
  if (source.renderKind === 'pdf' && typeof chapter.pageNumber === 'number') {
    qs.set('page', String(chapter.pageNumber));
  } else if (source.renderKind === 'ebook' && typeof chapter.sectionIndex === 'number') {
    qs.set('section', String(chapter.sectionIndex));
  } else if (source.renderKind === 'media' && typeof chapter.startMs === 'number') {
    qs.set('t', String(Math.max(0, Math.floor(chapter.startMs))));
  }
  return `${base}?${qs.toString()}`;
}

export function ExamPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { user, isOfflineSession, logout } = useAuth();
  const isGuest = Boolean(user?.isGuest);
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [formTitle, setFormTitle] = useState('');
  const [formDate, setFormDate] = useState('');
  const [formReviewDays, setFormReviewDays] = useState(3);
  const [formError, setFormError] = useState<string | null>(null);
  const [downgraded402, setDowngraded402] = useState(false);

  const dateInputId = useId();
  const titleInputId = useId();
  const reviewDaysSelectId = useId();

  const isOffline = isOfflineNow() || isOfflineSession;
  const isEffectivePro = user?.plan === 'pro' && !downgraded402;

  const { minDateIso, maxDateIso, defaultExamDateIso } = useMemo(() => {
    const today = new Date();
    const max = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 365);
    const def = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 14);
    return {
      minDateIso: formatLocalIsoDate(today),
      maxDateIso: formatLocalIsoDate(max),
      defaultExamDateIso: formatLocalIsoDate(def),
    };
  }, []);

  const projectQuery = useQuery({
    queryKey: ['study-project', projectId],
    queryFn: () => fetchProjectApi(projectId!),
    enabled: Boolean(projectId) && !isOffline && !isGuest,
    retry: false,
  });

  const examsQuery = useQuery({
    queryKey: EXAMS_QUERY_KEY,
    queryFn: fetchExamsApi,
    enabled: Boolean(projectId) && !isOffline && !isGuest,
    retry: false,
  });

  const projectExam: ExamConfigDto | null = useMemo(() => {
    if (!projectId || !examsQuery.data) {
      return null;
    }
    return examsQuery.data.find((e) => e.projectId === projectId) ?? null;
  }, [examsQuery.data, projectId]);

  const overviewQuery = useQuery({
    queryKey: examOverviewQueryKey(projectId ?? ''),
    queryFn: () => fetchExamOverviewApi(projectId!),
    enabled: Boolean(projectId) && !isOffline && !isGuest && isEffectivePro && projectExam !== null,
    retry: false,
  });

  useEffect(() => {
    if (overviewQuery.error instanceof ApiError && overviewQuery.error.status === 402) {
      setDowngraded402(true);
    }
  }, [overviewQuery.error]);

  const upsertMutation = useMutation({
    mutationFn: (payload: { title: string | null; examDate: string; reviewOnlyDays: number }) =>
      upsertProjectExamApi(projectId!, payload),
    onSuccess: async () => {
      setFormError(null);
      setDialogOpen(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: EXAMS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: EXAM_OVERVIEW_QUERY_PREFIX }),
      ]);
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 402) {
        setDowngraded402(true);
        setDialogOpen(false);
        return;
      }
      setFormError(err instanceof ApiError ? err.message : t('states.errorDefault'));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => deleteProjectExamApi(projectId!),
    onSuccess: async () => {
      setConfirmDeleteOpen(false);
      setDialogOpen(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: EXAMS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: EXAM_OVERVIEW_QUERY_PREFIX }),
      ]);
    },
  });

  const openExamDialog = (existing: ExamConfigDto | null) => {
    setFormError(null);
    setConfirmDeleteOpen(false);
    if (existing) {
      setFormTitle(existing.title ?? '');
      setFormDate(existing.examDate >= minDateIso ? existing.examDate : minDateIso);
      setFormReviewDays(existing.reviewOnlyDays);
    } else {
      setFormTitle('');
      setFormDate(defaultExamDateIso);
      setFormReviewDays(3);
    }
    setDialogOpen(true);
  };

  const handleSaveSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    upsertMutation.mutate({
      title: formTitle.trim() ? formTitle.trim() : null,
      examDate: formDate,
      reviewOnlyDays: formReviewDays,
    });
  };

  const formatCountdown = (daysLeft: number, phase: ExamPhase): string => {
    if (phase === 'PAST' || daysLeft < 0) {
      return t('exam.countdownPast');
    }
    if (phase === 'EXAM_DAY' || daysLeft === 0) {
      return t('exam.countdownToday');
    }
    if (daysLeft === 1) {
      return t('exam.countdownOneDay');
    }
    return t('exam.countdownDays', { days: String(daysLeft) });
  };

  const formatPhaseLabel = (phase: ExamPhase): string => {
    switch (phase) {
      case 'REVIEW_ONLY':
        return t('exam.phaseReviewOnly');
      case 'EXAM_DAY':
        return t('exam.phaseExamDay');
      case 'PAST':
        return t('exam.phasePast');
      default:
        return t('exam.phaseReading');
    }
  };

  const formatLevelLabel = (level: MasteryLevel): string => t(`exam.levels.${level}`);

  const formatChapterLabel = (ch: ChapterMasteryDto): string => {
    if (ch.key === 'intro') {
      return t('exam.chapterIntro');
    }
    if (ch.key === 'unassigned') {
      return t('exam.chapterUnassigned');
    }
    return ch.label;
  };

  const formatSourcePlanLine = (
    src: ExamSourceOverviewDto,
    phase: ExamPhase
  ): string | null => {
    if (src.status !== 'ready') {
      return t('exam.sourceNotReady');
    }
    if (src.planUnit === 'none' || src.remainingUnits === null || src.dailyTargetUnits === null) {
      return null;
    }
    if (src.remainingUnits <= 0) {
      return t('exam.unitCompleted');
    }
    if (phase === 'REVIEW_ONLY' || phase === 'EXAM_DAY') {
      if (src.planUnit === 'pages') {
        return t('exam.reviewOnlyRemainingPages', { remaining: String(src.remainingUnits) });
      }
      if (src.planUnit === 'percent') {
        return t('exam.reviewOnlyRemainingPercent', { remaining: String(src.remainingUnits) });
      }
      return t('exam.reviewOnlyRemainingMinutes', { remaining: String(src.remainingUnits) });
    }
    if (src.planUnit === 'pages') {
      return t('exam.unitPagesDaily', {
        daily: String(src.dailyTargetUnits),
        remaining: String(src.remainingUnits),
      });
    }
    if (src.planUnit === 'percent') {
      return t('exam.unitPercentDaily', {
        daily: String(src.dailyTargetUnits),
        remaining: String(src.remainingUnits),
      });
    }
    return t('exam.unitMinutesDaily', {
      daily: String(src.dailyTargetUnits),
      remaining: String(src.remainingUnits),
    });
  };

  const projectHref = projectId ? `/projects/${encodeURIComponent(projectId)}` : '/library';

  if (isGuest) {
    return (
      <div className="max-w-[580px] mx-auto px-4 py-8 flex flex-col gap-4" data-testid="exam-guest-blocked">
        <section className="p-5 rounded-xl bg-surface border border-border flex flex-col gap-3">
          <h1 className="m-0 font-reading text-2xl font-semibold text-text">
            {t('demo.projectsDisabledTitle')}
          </h1>
          <p className="m-0 text-base text-text-muted leading-relaxed">
            {t('demo.projectsDisabledDesc')}
          </p>
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <Button
              type="button"
              variant="primary"
              data-testid="exam-guest-register-cta"
              onClick={() => void logout({ redirectTo: '/register' })}
            >
              {t('demo.createFreeAccountButton')}
            </Button>
            <Button variant="secondary" asChild>
              <Link to="/library" className="no-underline">
                {t('demo.goToLibraryButton')}
              </Link>
            </Button>
          </div>
        </section>
      </div>
    );
  }

  if (isOffline) {
    return (
      <div className="max-w-[780px] mx-auto flex flex-col gap-4" data-testid="exam-offline-state">
        <Link
          to={projectHref}
          className="min-h-touch self-start px-2 inline-flex items-center gap-1.5 text-base-sm font-semibold text-ink no-underline hover:underline"
        >
          <ArrowLeft size={18} strokeWidth={2} aria-hidden="true" />
          <span>{t('exam.backToProject')}</span>
        </Link>
        <EmptyState
          icon={<CalendarClock size={36} strokeWidth={1.6} aria-hidden="true" />}
          title={t('exam.offlineTitle')}
          description={t('exam.offlineDescription')}
          action={
            <Button variant="primary" asChild>
              <Link to="/study" className="no-underline">
                {t('exam.offlineToStudy')}
              </Link>
            </Button>
          }
        />
      </div>
    );
  }

  if (
    projectQuery.isLoading ||
    examsQuery.isLoading ||
    (isEffectivePro && projectExam !== null && overviewQuery.isLoading)
  ) {
    return (
      <div className="max-w-[780px] mx-auto py-8">
        <LoadingState />
      </div>
    );
  }

  const hasNon402OverviewError =
    overviewQuery.isError &&
    !(overviewQuery.error instanceof ApiError && overviewQuery.error.status === 402);

  if (projectQuery.isError || examsQuery.isError || hasNon402OverviewError) {
    return (
      <div className="max-w-[780px] mx-auto py-8" data-testid="exam-error-state">
        <ErrorState
          onRetry={() => {
            void projectQuery.refetch();
            void examsQuery.refetch();
            if (isEffectivePro && projectExam) {
              void overviewQuery.refetch();
            }
          }}
        />
      </div>
    );
  }

  const project = projectQuery.data;

  // Utente Free: anteprima bloccata con CTA verso /billing (+ data/elimina se preesistente da downgrade, F-165)
  if (!isEffectivePro) {
    return (
      <div className="max-w-[780px] mx-auto flex flex-col gap-5" data-testid="exam-free-preview">
        <div className="flex items-center justify-between gap-2">
          <Link
            to={projectHref}
            className="min-h-touch px-2 inline-flex items-center gap-1.5 text-base-sm font-semibold text-ink no-underline hover:underline"
          >
            <ArrowLeft size={18} strokeWidth={2} aria-hidden="true" />
            <span>{project?.title ?? t('exam.backToProject')}</span>
          </Link>
        </div>

        <section className="p-6 rounded-xl bg-surface border border-border shadow-card flex flex-col gap-4">
          <span className="self-start px-3 py-1 rounded-pill bg-amber-tint text-amber-text text-xs font-semibold inline-flex items-center gap-1.5">
            <Lock size={14} strokeWidth={2} aria-hidden="true" />
            <span>{t('exam.proPreviewBadge')}</span>
          </span>

          <div className="flex flex-col gap-1.5">
            <h1 className="m-0 font-reading text-3xl font-semibold text-text">
              {t('exam.proPreviewTitle')}
            </h1>
            <p className="m-0 text-base text-text-muted leading-relaxed">
              {t('exam.proPreviewSubtitle')}
            </p>
          </div>

          <ul className="m-0 pl-5 flex flex-col gap-2 text-base-sm text-text leading-relaxed">
            <li>{t('exam.proPreviewFeaturePlan')}</li>
            <li>{t('exam.proPreviewFeatureMastery')}</li>
            <li>{t('exam.proPreviewFeatureQueue')}</li>
          </ul>

          <div className="pt-1 flex flex-wrap gap-3">
            <Button variant="primary" asChild data-testid="exam-upgrade-cta">
              <Link to="/billing" className="no-underline">
                <Sparkles size={17} strokeWidth={2} aria-hidden="true" />
                <span>{t('exam.proPreviewCta')}</span>
              </Link>
            </Button>
          </div>
        </section>

        {projectExam && (
          <section
            data-testid="exam-downgrade-saved-card"
            className="p-5 rounded-xl bg-surface-muted border border-border flex flex-col gap-3"
          >
            <div className="flex flex-col gap-1">
              <h2 className="m-0 text-base font-semibold text-text">
                {t('exam.downgradeSavedTitle')}
              </h2>
              <p className="m-0 text-base-sm text-text-muted">
                {projectExam.title ? `${projectExam.title} · ` : ''}
                {t('exam.examDateMeta', {
                  date: formatLocalizedDate(projectExam.examDate, locale),
                })}
              </p>
              <p className="m-0 text-xs text-text-muted leading-relaxed">
                {t('exam.downgradeSavedHint')}
              </p>
            </div>
            <div>
              <Button
                type="button"
                variant="secondary"
                data-testid="exam-downgrade-delete-btn"
                disabled={deleteMutation.isPending}
                onClick={() => deleteMutation.mutate()}
              >
                <Trash2 size={16} strokeWidth={2} aria-hidden="true" />
                <span>{t('exam.deleteButton')}</span>
              </Button>
            </div>
          </section>
        )}
      </div>
    );
  }

  const overview = overviewQuery.data;
  const reviewOnlyOptions = Array.from({ length: 15 }, (_, i) => i);

  const settingsDialog = (
    <BottomSheet
      open={dialogOpen}
      onOpenChange={setDialogOpen}
      title={projectExam ? t('exam.dialogTitleEdit') : t('exam.dialogTitleCreate')}
      closeLabel={t('reader.close')}
    >
      <form
        onSubmit={handleSaveSubmit}
        className="flex flex-col gap-4"
        data-testid="exam-settings-form"
      >
        {formError && (
          <div
            role="alert"
            className="p-3 rounded-lg bg-surface border border-danger-border text-danger text-base-sm"
          >
            {formError}
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <label htmlFor={dateInputId} className="text-base-sm font-semibold text-text">
            {t('exam.fieldDateLabel')}
          </label>
          <input
            id={dateInputId}
            data-testid="exam-date-input"
            type="date"
            required
            min={minDateIso}
            max={maxDateIso}
            value={formDate}
            onChange={(e) => setFormDate(e.target.value)}
            className="min-h-touch h-12 px-3 rounded-lg border border-border-strong bg-surface text-base text-text outline-none focus:border-ink"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={titleInputId} className="text-base-sm font-semibold text-text">
            {t('exam.fieldTitleLabel')}
          </label>
          <input
            id={titleInputId}
            data-testid="exam-title-input"
            type="text"
            maxLength={200}
            value={formTitle}
            onChange={(e) => setFormTitle(e.target.value)}
            placeholder={t('exam.fieldTitlePlaceholder')}
            className="min-h-touch h-12 px-3 rounded-lg border border-border-strong bg-surface text-base text-text outline-none focus:border-ink placeholder:text-text-muted"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={reviewDaysSelectId} className="text-base-sm font-semibold text-text">
            {t('exam.fieldReviewDaysLabel')}
          </label>
          <select
            id={reviewDaysSelectId}
            data-testid="exam-review-days-select"
            value={formReviewDays}
            onChange={(e) => setFormReviewDays(Number.parseInt(e.target.value, 10))}
            className="min-h-touch h-12 px-3 rounded-lg border border-border-strong bg-surface text-base text-text outline-none focus:border-ink"
          >
            {reviewOnlyOptions.map((n) => (
              <option key={n} value={n}>
                {n === 0
                  ? t('exam.fieldReviewDaysZero')
                  : n === 1
                    ? t('exam.fieldReviewDaysOne')
                    : t('exam.fieldReviewDaysOption', { count: String(n) })}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
          {projectExam ? (
            confirmDeleteOpen ? (
              <div className="w-full p-3 rounded-lg bg-surface border border-danger-border flex flex-col gap-2">
                <p className="m-0 text-xs text-danger">{t('exam.deleteConfirm')}</p>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    data-testid="exam-delete-confirm-btn"
                    disabled={deleteMutation.isPending}
                    onClick={() => deleteMutation.mutate()}
                  >
                    {t('exam.deleteButton')}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setConfirmDeleteOpen(false)}
                  >
                    {t('annotations.cancel')}
                  </Button>
                </div>
              </div>
            ) : (
              <Button
                type="button"
                variant="ghost"
                data-testid="exam-delete-btn"
                onClick={() => setConfirmDeleteOpen(true)}
              >
                <Trash2 size={16} strokeWidth={2} aria-hidden="true" />
                <span>{t('exam.deleteButton')}</span>
              </Button>
            )
          ) : (
            <span />
          )}

          <Button
            type="submit"
            variant="primary"
            data-testid="exam-save-btn"
            disabled={upsertMutation.isPending || !formDate}
          >
            {upsertMutation.isPending ? t('exam.savingButton') : t('exam.saveButton')}
          </Button>
        </div>
      </form>
    </BottomSheet>
  );

  // Utente Pro senza esame configurato su questo progetto
  if (!projectExam || !overview) {
    return (
      <div className="max-w-[780px] mx-auto flex flex-col gap-5" data-testid="exam-empty-state">
        <Link
          to={projectHref}
          className="min-h-touch self-start px-2 inline-flex items-center gap-1.5 text-base-sm font-semibold text-ink no-underline hover:underline"
        >
          <ArrowLeft size={18} strokeWidth={2} aria-hidden="true" />
          <span>{project?.title ?? t('exam.backToProject')}</span>
        </Link>

        <EmptyState
          icon={<GraduationCap size={36} strokeWidth={1.6} aria-hidden="true" />}
          title={t('exam.emptyTitle')}
          description={t('exam.emptyDescription')}
          action={
            <Button
              type="button"
              variant="primary"
              data-testid="exam-configure-btn"
              onClick={() => openExamDialog(null)}
            >
              <CalendarClock size={18} strokeWidth={2} aria-hidden="true" />
              <span>{t('exam.configureButton')}</span>
            </Button>
          }
        />

        {settingsDialog}
      </div>
    );
  }

  const totalTodayCards = overview.dueCardsCount + overview.examExtraTotal;
  const overall = overview.overallMastery;
  const totalMasteryCards = Math.max(0, overall.totalCards);
  const solidPct = totalMasteryCards > 0 ? (overall.solidCount / totalMasteryCards) * 100 : 0;
  const fadingPct = totalMasteryCards > 0 ? (overall.fadingCount / totalMasteryCards) * 100 : 0;
  const weakPct = totalMasteryCards > 0 ? (overall.weakCount / totalMasteryCards) * 100 : 0;
  const unstudiedPct =
    totalMasteryCards > 0 ? (overall.unstudiedCount / totalMasteryCards) * 100 : 0;
  const readySources = overview.sources.filter((s) => s.status === 'ready');
  const examReviewHref = `/review?project=${encodeURIComponent(projectId!)}&exam=1`;

  return (
    <div className="max-w-[860px] mx-auto flex flex-col gap-5" data-testid="exam-overview-page">
      {/* Header + Conto alla rovescia */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link
            to={projectHref}
            data-testid="exam-back-to-project"
            className="min-h-touch px-2 inline-flex items-center gap-1.5 text-base-sm font-semibold text-ink no-underline hover:underline"
          >
            <ArrowLeft size={18} strokeWidth={2} aria-hidden="true" />
            <span>{overview.exam.projectTitle}</span>
          </Link>

          <Button
            type="button"
            variant="secondary"
            data-testid="exam-edit-btn"
            onClick={() => openExamDialog(overview.exam)}
          >
            <CalendarClock size={16} strokeWidth={2} aria-hidden="true" />
            <span>{t('exam.editButton')}</span>
          </Button>
        </div>

        <section
          data-testid="exam-hero-card"
          className="p-5 rounded-xl bg-surface border border-border shadow-card flex flex-col gap-2"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span
              data-testid="exam-phase-chip"
              className="px-3 py-1 rounded-pill bg-amber-tint text-amber-text text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <GraduationCap size={14} strokeWidth={2} aria-hidden="true" />
              <span>{formatPhaseLabel(overview.exam.phase)}</span>
            </span>
            <span className="text-xs text-text-muted">
              {t('exam.examDateMeta', {
                date: formatLocalizedDate(overview.exam.examDate, locale),
              })}
            </span>
          </div>

          <h1 className="m-0 font-reading text-3xl font-semibold text-text">
            {overview.exam.title || overview.exam.projectTitle}
          </h1>

          <p
            data-testid="exam-countdown-text"
            className="m-0 text-lg font-semibold text-ink"
          >
            {formatCountdown(overview.exam.daysLeft, overview.exam.phase)}
          </p>

          {overview.exam.phase === 'PAST' && (
            <p
              data-testid="exam-past-banner"
              className="m-0 mt-1 p-3 rounded-lg bg-surface-muted border border-border text-base-sm text-text"
            >
              {t('exam.pastBanner')}
            </p>
          )}
        </section>
      </div>

      {/* Card Oggi: Lettura + Carte */}
      <section
        data-testid="exam-today-card"
        className="p-5 rounded-xl bg-surface border border-border shadow-card flex flex-col gap-4"
      >
        <h2 className="m-0 text-xl font-semibold text-text">{t('exam.todaySectionTitle')}</h2>

        {overview.sources.length === 0 ? (
          <div className="p-4 rounded-lg bg-surface-muted border border-border flex flex-col gap-2">
            <p className="m-0 text-base font-semibold text-text">{t('exam.noSourcesTitle')}</p>
            <p className="m-0 text-base-sm text-text-muted">{t('exam.noSourcesDescription')}</p>
            <div className="pt-1">
              <Button variant="secondary" asChild>
                <Link to={projectHref} className="no-underline">
                  {t('exam.openProjectSources')}
                </Link>
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <h3 className="m-0 text-sm font-semibold text-text-muted uppercase tracking-wide">
              {t('exam.todayReadingSubheading')}
            </h3>
            {readySources.length === 0 && (
              <p className="m-0 text-base-sm text-text-muted">
                {t('exam.allSourcesProcessingNote')}
              </p>
            )}
            <ul className="m-0 p-0 list-none flex flex-col gap-2">
              {overview.sources.map((src) => {
                const planLine = formatSourcePlanLine(src, overview.exam.phase);
                return (
                  <li
                    key={src.documentId}
                    data-testid={`exam-plan-source-${src.documentId}`}
                    className="p-3 rounded-lg bg-paper border border-border flex flex-wrap items-center justify-between gap-2"
                  >
                    <Link
                      to={`/projects/${encodeURIComponent(projectId!)}?doc=${encodeURIComponent(src.documentId)}`}
                      className="min-h-touch inline-flex items-center gap-2 text-base-sm font-semibold text-text no-underline hover:underline"
                    >
                      {src.renderKind === 'media' ? (
                        <Video size={16} strokeWidth={2} className="text-ink shrink-0" aria-hidden="true" />
                      ) : src.renderKind === 'pdf' ? (
                        <FileText size={16} strokeWidth={2} className="text-ink shrink-0" aria-hidden="true" />
                      ) : (
                        <BookOpen size={16} strokeWidth={2} className="text-ink shrink-0" aria-hidden="true" />
                      )}
                      <span>{src.title}</span>
                    </Link>
                    {planLine && (
                      <span className="text-sm font-medium text-ink tabular-nums">{planLine}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        <div className="pt-3 border-t border-divider flex flex-col gap-3">
          <h3 className="m-0 text-sm font-semibold text-text-muted uppercase tracking-wide">
            {t('exam.todayCardsSubheading')}
          </h3>

          {totalTodayCards === 0 ? (
            <p className="m-0 text-base-sm text-text-muted flex items-center gap-2">
              <CheckCircle2 size={17} strokeWidth={2} className="text-success shrink-0" aria-hidden="true" />
              <span>{t('exam.todayNoCards')}</span>
            </p>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2 text-base font-semibold text-text">
                  <span data-testid="exam-due-count">
                    {t('exam.todayDueCards', { count: String(overview.dueCardsCount) })}
                  </span>
                  {overview.examExtraTotal > 0 && (
                    <span
                      data-testid="exam-extra-count"
                      className="px-2.5 py-0.5 rounded-pill bg-amber-tint text-amber-text text-xs font-semibold"
                    >
                      {t('exam.todayExtraCards', { count: String(overview.examExtraTotal) })}
                    </span>
                  )}
                </div>
                {overview.exam.phase === 'READING' &&
                  overview.examExtraCapDaily !== null &&
                  overview.examExtraRemainingToday !== null && (
                    <span className="text-xs text-text-muted">
                      {t('exam.todayExtraCapHint', {
                        cap: String(overview.examExtraCapDaily),
                        remaining: String(overview.examExtraRemainingToday),
                      })}
                    </span>
                  )}
                {(overview.exam.phase === 'REVIEW_ONLY' || overview.exam.phase === 'EXAM_DAY') && (
                  <span className="text-xs text-text-muted">
                    {t('exam.todayExtraUnlimitedHint')}
                  </span>
                )}
              </div>

              <Button variant="primary" asChild data-testid="exam-start-review-btn">
                <Link to={examReviewHref} className="no-underline">
                  <span>{t('exam.startExamReview')}</span>
                </Link>
              </Button>
            </div>
          )}
        </div>
      </section>

      {/* Padronanza prevista complessiva */}
      <section
        data-testid="exam-mastery-card"
        className="p-5 rounded-xl bg-surface border border-border shadow-card flex flex-col gap-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="m-0 text-xl font-semibold text-text">
            {t('exam.masterySectionTitle')}
          </h2>
          <span
            data-testid="exam-overall-level-badge"
            className={`px-3 py-1 rounded-pill text-xs font-semibold ${masteryBadgeClasses(overall.level)}`}
          >
            {formatLevelLabel(overall.level)}
            {overall.avgRetrievability !== null
              ? ` · ${Math.round(overall.avgRetrievability * 100)}%`
              : ''}
          </span>
        </div>

        {totalMasteryCards === 0 ? (
          <p className="m-0 text-base-sm text-text-muted">{t('exam.masteryNoCards')}</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 text-base-sm text-text-muted">
              <span data-testid="exam-overall-studied-ratio">
                {t('exam.masteryStudiedRatio', {
                  studied: String(overall.studiedCount),
                  total: String(overall.totalCards),
                })}
              </span>
              {overall.avgRetrievability !== null && (
                <span>
                  {t('exam.masteryAvgLabel', {
                    percent: String(Math.round(overall.avgRetrievability * 100)),
                  })}
                </span>
              )}
            </div>

            <div
              className="h-2.5 w-full rounded-pill bg-divider overflow-hidden flex"
              role="img"
              aria-label={t('exam.masteryBarAria', {
                solid: String(overall.solidCount),
                fading: String(overall.fadingCount),
                weak: String(overall.weakCount),
                unstudied: String(overall.unstudiedCount),
              })}
            >
              {solidPct > 0 && (
                <div className="h-full bg-success" style={{ width: `${solidPct}%` }} aria-hidden="true" />
              )}
              {fadingPct > 0 && (
                <div className="h-full bg-amber" style={{ width: `${fadingPct}%` }} aria-hidden="true" />
              )}
              {weakPct > 0 && (
                <div className="h-full bg-danger" style={{ width: `${weakPct}%` }} aria-hidden="true" />
              )}
              {unstudiedPct > 0 && (
                <div className="h-full bg-divider" style={{ width: `${unstudiedPct}%` }} aria-hidden="true" />
              )}
            </div>

            <div className="flex flex-wrap gap-2 text-xs">
              <span className={`px-2.5 py-1 rounded-pill font-semibold ${masteryBadgeClasses('SOLID')}`}>
                {formatLevelLabel('SOLID')}: {overall.solidCount}
              </span>
              <span className={`px-2.5 py-1 rounded-pill font-semibold ${masteryBadgeClasses('FADING')}`}>
                {formatLevelLabel('FADING')}: {overall.fadingCount}
              </span>
              <span className={`px-2.5 py-1 rounded-pill font-semibold ${masteryBadgeClasses('WEAK')}`}>
                {formatLevelLabel('WEAK')}: {overall.weakCount}
              </span>
              <span className={`px-2.5 py-1 rounded-pill font-semibold ${masteryBadgeClasses('UNSTUDIED')}`}>
                {formatLevelLabel('UNSTUDIED')}: {overall.unstudiedCount}
              </span>
            </div>
          </>
        )}
      </section>

      {/* Padronanza per sorgente e capitolo */}
      {overview.sources.length > 0 && (
        <section
          data-testid="exam-sources-mastery"
          className="flex flex-col gap-3"
        >
          <h2 className="m-0 text-xl font-semibold text-text">
            {t('exam.sourcesSectionTitle')}
          </h2>

          {overview.sources.map((src) => (
            <article
              key={src.documentId}
              data-testid={`exam-source-card-${src.documentId}`}
              className="p-5 rounded-xl bg-surface border border-border shadow-card flex flex-col gap-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex flex-col gap-0.5">
                  <Link
                    to={`/projects/${encodeURIComponent(projectId!)}?doc=${encodeURIComponent(src.documentId)}`}
                    className="min-h-touch inline-flex items-center text-base font-semibold text-text no-underline hover:underline"
                  >
                    {src.title}
                  </Link>
                  <span className="text-xs text-text-muted">
                    {t('exam.masteryStudiedRatio', {
                      studied: String(src.mastery.studiedCount),
                      total: String(src.mastery.totalCards),
                    })}
                  </span>
                </div>

                <span
                  className={`px-3 py-1 rounded-pill text-xs font-semibold shrink-0 ${masteryBadgeClasses(src.mastery.level)}`}
                >
                  {formatLevelLabel(src.mastery.level)}
                  {src.mastery.avgRetrievability !== null
                    ? ` · ${Math.round(src.mastery.avgRetrievability * 100)}%`
                    : ''}
                </span>
              </div>

              {!src.tocAvailable || src.chapters.length === 0 ? (
                <p
                  data-testid={`exam-toc-unavailable-${src.documentId}`}
                  className="m-0 text-xs text-text-muted"
                >
                  {src.renderKind === 'media'
                    ? t('exam.mediaChaptersUnavailableHint')
                    : t('exam.tocUnavailableHint')}
                </p>
              ) : (
                <ul className="m-0 p-0 list-none flex flex-col gap-1.5">
                  {src.chapters.map((ch) => {
                    const chLabel = formatChapterLabel(ch);
                    return (
                      <li key={ch.key}>
                        <Link
                          to={buildChapterHref(projectId!, src, ch)}
                          data-testid={`exam-chapter-${src.documentId}-${ch.key}`}
                          title={t('exam.chapterOpenAria', { label: chLabel })}
                          className="min-h-touch px-3 py-2 rounded-lg bg-paper hover:bg-surface-muted border border-border flex items-center justify-between gap-2 no-underline text-text transition-colors"
                        >
                          <div className="min-w-0 flex flex-col gap-0.5">
                            <span className="text-base-sm font-medium truncate">{chLabel}</span>
                            <span className="text-xs text-text-muted">
                              {t('exam.masteryStudiedRatio', {
                                studied: String(ch.studiedCount),
                                total: String(ch.totalCards),
                              })}
                            </span>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={`px-2.5 py-0.5 rounded-pill text-xs font-semibold ${masteryBadgeClasses(ch.level)}`}
                            >
                              {formatLevelLabel(ch.level)}
                              {ch.avgRetrievability !== null
                                ? ` ${Math.round(ch.avgRetrievability * 100)}%`
                                : ''}
                            </span>
                            <ChevronRight
                              size={16}
                              strokeWidth={2}
                              className="text-text-muted"
                              aria-hidden="true"
                            />
                          </div>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </article>
          ))}
        </section>
      )}

      {settingsDialog}
    </div>
  );
}

export default ExamPage;
