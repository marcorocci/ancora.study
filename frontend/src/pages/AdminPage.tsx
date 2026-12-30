import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ExternalLink, RefreshCw, ShieldAlert, Trash2 } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { Link, Navigate } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { BottomSheet } from '../components/ui/BottomSheet';
import { Button } from '../components/ui/Button';
import { Chip } from '../components/ui/Chip';
import { ErrorState, LoadingState } from '../components/ui/ScreenStates';
import { useI18n } from '../i18n/I18nProvider';
import {
  createAdminTakedownApi,
  deleteAdminUserApi,
  fetchAdminAuditLogApi,
  fetchAdminFeedbackApi,
  fetchAdminJobsApi,
  fetchAdminTakedownsApi,
  fetchAdminUsersApi,
  fetchBetaMetricsApi,
  patchAdminFeedbackApi,
  patchAdminTakedownApi,
  patchAdminUserPlanApi,
  patchAdminUserStatusApi,
  retryAdminJobApi,
  type AdminUserItem,
  type FeedbackStatus,
} from '../lib/adminAndFeedbackApi';
import { ApiError } from '../lib/api';

type AdminTab = 'overview' | 'users' | 'feedback' | 'jobs' | 'takedowns';

function formatGbShort(bytes: number): string {
  const gb = bytes / (1024 * 1024 * 1024);
  return gb >= 0.1 ? `${gb.toFixed(1)} GB` : `${Math.round(bytes / (1024 * 1024))} MB`;
}

function formatShortDate(iso: string | null | undefined, locale: string): string {
  if (!iso) {
    return '—';
  }
  try {
    return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'it-IT', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

/**
 * Pannello di amministrazione riservato al ruolo admin (F-90..F-94, Admin.dc.html).
 * Mostra esclusivamente metriche aggregate e metadati operativi, mai contenuti privati degli utenti.
 */
export default function AdminPage() {
  const { t, locale } = useI18n();
  const { user, isLoading: authLoading } = useAuth();
  const queryClient = useQueryClient();

  const userSearchId = useId();
  const grantDaysId = useId();
  const deleteConfirmInputId = useId();
  const deleteDialogDescId = useId();
  const tdDocInputId = useId();
  const tdEmailInputId = useId();
  const tdReasonInputId = useId();

  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [userSearch, setUserSearch] = useState('');
  const [grantDays, setGrantDays] = useState('0');
  const [deleteTarget, setDeleteTarget] = useState<AdminUserItem | null>(null);
  const [deleteConfirmEmail, setDeleteConfirmEmail] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteNotice, setDeleteNotice] = useState<string | null>(null);
  const [feedbackFilter, setFeedbackFilter] = useState<'all' | FeedbackStatus>('all');
  const [tdDocId, setTdDocId] = useState('');
  const [tdReporterEmail, setTdReporterEmail] = useState('');
  const [tdReason, setTdReason] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  const isAdmin = user?.role === 'admin';

  const metricsQuery = useQuery({
    queryKey: ['admin', 'metrics'],
    queryFn: fetchBetaMetricsApi,
    enabled: Boolean(isAdmin),
  });

  const usersQuery = useQuery({
    queryKey: ['admin', 'users', userSearch],
    queryFn: () => fetchAdminUsersApi(userSearch),
    enabled: Boolean(isAdmin && activeTab === 'users'),
  });

  const feedbackQuery = useQuery({
    queryKey: ['admin', 'feedback', feedbackFilter],
    queryFn: () => fetchAdminFeedbackApi(feedbackFilter),
    enabled: Boolean(isAdmin && (activeTab === 'overview' || activeTab === 'feedback')),
  });

  const jobsQuery = useQuery({
    queryKey: ['admin', 'jobs'],
    queryFn: () => fetchAdminJobsApi('failed'),
    enabled: Boolean(isAdmin && (activeTab === 'overview' || activeTab === 'jobs')),
  });

  const takedownsQuery = useQuery({
    queryKey: ['admin', 'takedowns'],
    queryFn: fetchAdminTakedownsApi,
    enabled: Boolean(isAdmin && activeTab === 'takedowns'),
  });

  const auditQuery = useQuery({
    queryKey: ['admin', 'audit'],
    queryFn: fetchAdminAuditLogApi,
    enabled: Boolean(isAdmin && (activeTab === 'users' || activeTab === 'takedowns')),
  });

  const invalidateAllAdmin = async () => {
    await queryClient.invalidateQueries({ queryKey: ['admin'] });
  };

  const userStatusMut = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'active' | 'suspended' }) =>
      patchAdminUserStatusApi(id, status),
    onSuccess: () => {
      setActionError(null);
      setDeleteNotice(null);
      void invalidateAllAdmin();
    },
    onError: (err) => setActionError(err instanceof ApiError ? err.message : t('states.errorDefault')),
  });

  const userPlanMut = useMutation({
    mutationFn: ({ id, plan }: { id: string; plan: 'pro' | 'free' }) => {
      const days = Number.parseInt(grantDays, 10);
      const expiresAt =
        plan === 'pro' && Number.isFinite(days) && days > 0
          ? new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString()
          : null;
      return patchAdminUserPlanApi(id, plan, expiresAt, plan === 'pro' ? 'Grant manuale da pannello Admin' : undefined);
    },
    onSuccess: () => {
      setActionError(null);
      setDeleteNotice(null);
      void invalidateAllAdmin();
    },
    onError: (err) => setActionError(err instanceof ApiError ? err.message : t('states.errorDefault')),
  });

  const deleteUserMut = useMutation({
    mutationFn: (id: string) => deleteAdminUserApi(id),
    onSuccess: () => {
      setDeleteTarget(null);
      setDeleteConfirmEmail('');
      setDeleteError(null);
      setActionError(null);
      setDeleteNotice(t('admin.deleteUserDialog.deletedNotice'));
      void invalidateAllAdmin();
    },
    onError: (err) =>
      setDeleteError(err instanceof ApiError ? err.message : t('states.errorDefault')),
  });

  const feedbackStatusMut = useMutation({
    mutationFn: ({ id, status }: { id: string; status: FeedbackStatus }) =>
      patchAdminFeedbackApi(id, status),
    onSuccess: () => {
      setActionError(null);
      void invalidateAllAdmin();
    },
    onError: (err) => setActionError(err instanceof ApiError ? err.message : t('states.errorDefault')),
  });

  const retryJobMut = useMutation({
    mutationFn: (jobId: string) => retryAdminJobApi(jobId),
    onSuccess: () => {
      setActionError(null);
      void invalidateAllAdmin();
    },
    onError: (err) => setActionError(err instanceof ApiError ? err.message : t('states.errorDefault')),
  });

  const createTakedownMut = useMutation({
    mutationFn: createAdminTakedownApi,
    onSuccess: () => {
      setActionError(null);
      setTdDocId('');
      setTdReporterEmail('');
      setTdReason('');
      void invalidateAllAdmin();
    },
    onError: (err) => setActionError(err instanceof ApiError ? err.message : t('states.errorDefault')),
  });

  const patchTakedownMut = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: { notifyUser?: boolean; decision?: 'remove' | 'restore'; decisionNote?: string };
    }) => patchAdminTakedownApi(id, payload),
    onSuccess: () => {
      setActionError(null);
      void invalidateAllAdmin();
    },
    onError: (err) => setActionError(err instanceof ApiError ? err.message : t('states.errorDefault')),
  });

  if (authLoading) {
    return <LoadingState />;
  }

  if (!user || !isAdmin) {
    return <Navigate to="/library" replace />;
  }

  const openDeleteDialog = (target: AdminUserItem) => {
    setDeleteTarget(target);
    setDeleteConfirmEmail('');
    setDeleteError(null);
    setDeleteNotice(null);
  };

  const closeDeleteDialog = () => {
    if (deleteUserMut.isPending) {
      return;
    }
    setDeleteTarget(null);
    setDeleteConfirmEmail('');
    setDeleteError(null);
  };

  const deleteEmailMatches = Boolean(
    deleteTarget &&
      deleteConfirmEmail.trim().toLowerCase() === deleteTarget.email.trim().toLowerCase()
  );

  const handleConfirmDeleteUser = (e: FormEvent) => {
    e.preventDefault();
    if (!deleteTarget || !deleteEmailMatches || deleteUserMut.isPending) {
      return;
    }
    setDeleteError(null);
    deleteUserMut.mutate(deleteTarget.id);
  };

  const handleCreateTakedown = (e: FormEvent) => {
    e.preventDefault();
    if (!tdDocId.trim() || !tdReporterEmail.trim() || !tdReason.trim()) {
      return;
    }
    createTakedownMut.mutate({
      documentId: tdDocId.trim(),
      reporterEmail: tdReporterEmail.trim(),
      reason: tdReason.trim(),
      notifyUser: true,
    });
  };

  const metrics = metricsQuery.data;

  const navItems: Array<{ id: AdminTab; label: string; badge?: number; amberBadge?: boolean }> = [
    { id: 'overview', label: t('admin.nav.overview') },
    { id: 'users', label: t('admin.nav.users') },
    {
      id: 'feedback',
      label: t('admin.nav.feedback'),
      badge: metrics?.openFeedbackCount,
      amberBadge: true,
    },
    { id: 'jobs', label: t('admin.nav.jobs'), badge: metrics?.failedJobsCount },
    { id: 'takedowns', label: t('admin.nav.takedowns'), badge: metrics?.openTakedownsCount },
  ];

  return (
    <div
      data-testid="admin-console-root"
      className="min-h-screen bg-paper text-text flex flex-col sidebar:flex-row"
    >
      {/* Barra di navigazione laterale blu inchiostro (Admin.dc.html righe 23-34) */}
      <nav
        aria-label={t('admin.navAria')}
        className="w-full sidebar:w-[250px] shrink-0 bg-ink-solid text-on-ink p-4 sidebar:py-6 sidebar:px-4 flex flex-col gap-1"
      >
        <div className="flex items-center justify-between sidebar:justify-start gap-2.5 px-2 pb-3 sidebar:pb-5">
          <div className="flex items-center gap-2.5">
            <span className="font-reading text-2xl font-semibold text-on-ink">ancora</span>
            <span
              className="text-[11px] font-semibold px-2 py-0.5 rounded-pill"
              style={{ backgroundColor: '#F2B544', color: '#1E2228' }}
            >
              admin
            </span>
          </div>

          <Link
            to="/library"
            className="sidebar:hidden min-h-touch px-3 rounded-md inline-flex items-center gap-1.5 text-xs text-on-ink no-underline"
            style={{ backgroundColor: 'rgba(255,255,255,0.14)' }}
          >
            <ArrowLeft size={15} strokeWidth={2} aria-hidden="true" />
            <span>{t('admin.backToApp')}</span>
          </Link>
        </div>

        <div className="flex sidebar:flex-col gap-1 overflow-x-auto">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`admin-tab-${item.id}`}
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  setActiveTab(item.id);
                  setDeleteNotice(null);
                }}
                className="min-h-touch px-3 rounded-lg border-0 flex items-center gap-2 text-sm cursor-pointer whitespace-nowrap text-left"
                style={{
                  backgroundColor: active ? 'rgba(255,255,255,0.16)' : 'transparent',
                  color: active ? '#FFFFFF' : '#DCE4EF',
                  fontWeight: active ? 600 : 400,
                }}
              >
                <span className="flex-grow">{item.label}</span>
                {typeof item.badge === 'number' && item.badge > 0 && (
                  <span
                    className="text-xs font-semibold px-2 py-0.5 rounded-pill"
                    style={
                      item.amberBadge
                        ? { backgroundColor: '#F2B544', color: '#1E2228' }
                        : { backgroundColor: 'rgba(255,255,255,0.22)', color: '#FFFFFF' }
                    }
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <Link
          to="/library"
          className="hidden sidebar:inline-flex mt-6 min-h-touch px-3 rounded-lg items-center gap-1.5 text-xs no-underline"
          style={{ color: '#DCE4EF' }}
        >
          <ArrowLeft size={15} strokeWidth={2} aria-hidden="true" />
          <span>{t('admin.backToApp')}</span>
        </Link>
      </nav>

      {/* Area principale (Admin.dc.html righe 36-85) */}
      <main className="flex-grow min-w-0 p-5 sidebar:p-8 flex flex-col gap-6 max-w-[1180px]">
        {actionError && (
          <div
            role="alert"
            className="p-3 rounded-lg bg-surface border border-danger-border text-danger text-sm"
          >
            {actionError}
          </div>
        )}

        {activeTab === 'overview' && (
          <>
            <header className="flex flex-wrap items-center gap-3">
              <h1 className="m-0 flex-grow text-3xl font-bold text-text">
                {t('admin.overviewTitle')}
              </h1>
              {metrics && (
                <span className="text-xs font-medium px-3 py-1.5 bg-surface border border-border rounded-pill text-text">
                  {t('admin.betaSummaryBadge', { count: String(metrics.totalUsers) })}
                </span>
              )}
            </header>

            {metricsQuery.isLoading ? (
              <LoadingState />
            ) : metricsQuery.isError || !metrics ? (
              <ErrorState
                message={t('states.errorDefault')}
                onRetry={() => void metricsQuery.refetch()}
              />
            ) : (
              <>
                <section
                  aria-label={t('admin.metricsAria')}
                  className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5"
                >
                  <MetricCard
                    label={t('admin.metrics.retention7d')}
                    value={`${metrics.retention7dPercent}%`}
                    ok={metrics.retention7dPercent >= 40}
                    target={t('admin.metrics.retention7dTarget')}
                    okLabel={t('admin.metrics.onTrack')}
                    warnLabel={t('admin.metrics.needsAttention')}
                  />
                  <MetricCard
                    label={t('admin.metrics.dailyCards')}
                    value={String(metrics.dailyReviewsPerActiveUser)}
                    ok={metrics.dailyReviewsPerActiveUser >= 10}
                    target={t('admin.metrics.dailyCardsTarget')}
                    okLabel={t('admin.metrics.onTrack')}
                    warnLabel={t('admin.metrics.needsAttention')}
                  />
                  <MetricCard
                    label={t('admin.metrics.docsHighlighted')}
                    value={`${metrics.documentsWithHighlightPercent}%`}
                    ok={metrics.documentsWithHighlightPercent >= 50}
                    target={t('admin.metrics.docsHighlightedTarget')}
                    okLabel={t('admin.metrics.onTrack')}
                    warnLabel={t('admin.metrics.needsAttention')}
                  />
                  <MetricCard
                    label={t('admin.metrics.onboardingDone')}
                    value={`${metrics.onboardingCompletedPercent}%`}
                    ok={metrics.onboardingCompletedPercent >= 70}
                    target={t('admin.metrics.onboardingDoneTarget')}
                    okLabel={t('admin.metrics.onTrack')}
                    warnLabel={t('admin.metrics.needsAttention')}
                  />
                  <MetricCard
                    label={t('admin.metrics.failedFiles')}
                    value={`${metrics.failedProcessingPercent}%`}
                    ok={metrics.failedProcessingPercent < 2}
                    target={t('admin.metrics.failedFilesTarget')}
                    okLabel={t('admin.metrics.onTrack')}
                    warnLabel={t('admin.metrics.needsAttention')}
                  />
                  <MetricCard
                    label={t('admin.metrics.blockingReports')}
                    value={String(metrics.openBlockingFeedbackCount)}
                    ok={metrics.openBlockingFeedbackCount === 0}
                    dangerBorder={metrics.openBlockingFeedbackCount > 0}
                    target={t('admin.metrics.blockingReportsTarget')}
                    okLabel={t('admin.metrics.onTrack')}
                    warnLabel={t('admin.metrics.needsAttention')}
                  />
                </section>

                <section
                  aria-label={t('admin.proMetrics.aria')}
                  data-testid="admin-pro-metrics"
                  className="grid grid-cols-1 sm:grid-cols-3 gap-3"
                >
                  <div className="bg-surface border border-border rounded-lg p-3.5 flex flex-col gap-1">
                    <span className="text-xs text-text-muted">{t('admin.proMetrics.proUsers')}</span>
                    <strong className="text-xl text-text tabular-nums">{metrics.proUsersCount ?? 0}</strong>
                  </div>
                  <div className="bg-surface border border-border rounded-lg p-3.5 flex flex-col gap-1">
                    <span className="text-xs text-text-muted">{t('admin.proMetrics.sessionPassUsers')}</span>
                    <strong className="text-xl text-text tabular-nums">{metrics.sessionPassUsersCount ?? 0}</strong>
                  </div>
                  <div className="bg-surface border border-border rounded-lg p-3.5 flex flex-col gap-1">
                    <span className="text-xs text-text-muted">{t('admin.proMetrics.aiSpend')}</span>
                    <strong className="text-xl text-text tabular-nums">
                      ${(metrics.monthlyProAiSpendUsd ?? 0).toFixed(2)}
                    </strong>
                  </div>
                  <div className="bg-surface border border-border rounded-lg p-3.5 flex flex-col gap-1">
                    <span className="text-xs text-text-muted">{t('admin.proMetrics.trialUsers')}</span>
                    <strong className="text-xl text-text tabular-nums" data-testid="admin-trial-users">
                      {metrics.trialUsersCount ?? 0}
                    </strong>
                  </div>
                  <div className="bg-surface border border-border rounded-lg p-3.5 flex flex-col gap-1">
                    <span className="text-xs text-text-muted">{t('admin.proMetrics.trialSpendToday')}</span>
                    <strong className="text-xl text-text tabular-nums" data-testid="admin-trial-spend-today">
                      ${(metrics.todayTrialAiSpendUsd ?? 0).toFixed(2)}
                    </strong>
                  </div>
                  <div className="bg-surface border border-border rounded-lg p-3.5 flex flex-col gap-1">
                    <span className="text-xs text-text-muted">{t('admin.proMetrics.trialSpendMonth')}</span>
                    <strong className="text-xl text-text tabular-nums" data-testid="admin-trial-spend-month">
                      ${(metrics.monthlyTrialAiSpendUsd ?? 0).toFixed(2)}
                    </strong>
                  </div>
                </section>

                {metrics.activationFunnel && (
                  <section
                    aria-labelledby="admin-funnel-heading"
                    data-testid="admin-activation-funnel"
                    className="bg-surface border border-border rounded-lg p-4 flex flex-col gap-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 id="admin-funnel-heading" className="m-0 text-base font-semibold text-text">
                        {t('admin.funnel.title', { days: String(metrics.activationFunnel.windowDays) })}
                      </h2>
                      <span className="text-xs text-text-muted">{t('admin.funnel.subtitle')}</span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="p-3 rounded-lg bg-paper border border-border flex flex-col gap-1">
                        <span className="text-xs text-text-muted">{t('admin.funnel.activation48h')}</span>
                        <strong
                          data-testid="admin-funnel-activation-48h"
                          className="text-xl text-text tabular-nums"
                        >
                          {metrics.activationFunnel.activation48hPercent}%
                        </strong>
                        <span className="text-xs text-text-muted">
                          {t('admin.funnel.cohortDetail', {
                            done: String(metrics.activationFunnel.activatedWithin48hCount),
                            total: String(metrics.activationFunnel.mature48hCohortCount),
                          })}
                        </span>
                      </div>

                      <div className="p-3 rounded-lg bg-paper border border-border flex flex-col gap-1">
                        <span className="text-xs text-text-muted">{t('admin.funnel.retention7d')}</span>
                        <strong
                          data-testid="admin-funnel-retention-7d"
                          className="text-xl text-text tabular-nums"
                        >
                          {metrics.activationFunnel.retentionDay7Percent}%
                        </strong>
                        <span className="text-xs text-text-muted">
                          {t('admin.funnel.cohortDetail', {
                            done: String(metrics.activationFunnel.retainedDay7Count),
                            total: String(metrics.activationFunnel.mature7dCohortCount),
                          })}
                        </span>
                      </div>
                    </div>

                    <ol className="m-0 p-0 list-none flex flex-col gap-2">
                      {[
                        { key: 'registered', label: t('admin.funnel.stepRegistered'), count: metrics.activationFunnel.registeredCount },
                        { key: 'verified', label: t('admin.funnel.stepVerified'), count: metrics.activationFunnel.emailVerifiedCount },
                        { key: 'document', label: t('admin.funnel.stepDocument'), count: metrics.activationFunnel.firstDocumentCount },
                        { key: 'highlight', label: t('admin.funnel.stepHighlight'), count: metrics.activationFunnel.firstHighlightCount },
                        { key: 'card', label: t('admin.funnel.stepCard'), count: metrics.activationFunnel.firstCardCount },
                        { key: 'review', label: t('admin.funnel.stepReview'), count: metrics.activationFunnel.firstReviewCount },
                      ].map((step) => {
                        const base = metrics.activationFunnel!.registeredCount;
                        const pct = base > 0 ? Math.round((step.count * 100) / base) : 0;
                        return (
                          <li key={step.key} className="flex flex-col gap-1">
                            <div className="flex items-center justify-between text-xs text-text">
                              <span>{step.label}</span>
                              <span className="font-semibold tabular-nums">
                                {step.count} ({pct}%)
                              </span>
                            </div>
                            <div className="h-1.5 rounded-pill bg-surface-muted overflow-hidden" aria-hidden="true">
                              <div className="h-full bg-ink-solid" style={{ width: `${pct}%` }} />
                            </div>
                          </li>
                        );
                      })}
                    </ol>

                    {/* Percorso separato «Guida di esempio» (ADR 0014): visibilità su chi prova il demo e chi converte */}
                    {(() => {
                      const opened = metrics.activationFunnel.sampleDocumentCount ?? 0;
                      const engaged = metrics.activationFunnel.sampleEngagedCount ?? 0;
                      const converted = metrics.activationFunnel.sampleToOwnDocumentCount ?? 0;
                      const stopped = Math.max(0, opened - converted);
                      const convPct = opened > 0 ? Math.round((converted * 100) / opened) : 0;
                      return (
                        <div
                          data-testid="admin-funnel-sample-section"
                          className="pt-3 border-t border-divider flex flex-col gap-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="m-0 text-sm font-semibold text-text">
                              {t('admin.funnel.sampleSectionTitle', {
                                days: String(metrics.activationFunnel.windowDays),
                              })}
                            </h3>
                            <span
                              data-testid="admin-funnel-sample-stopped"
                              className="text-xs text-text-muted"
                            >
                              {t('admin.funnel.sampleStoppedHere', {
                                stopped: String(stopped),
                                pct: String(convPct),
                              })}
                            </span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                            <div className="p-2.5 rounded-lg bg-paper border border-border flex flex-col gap-0.5">
                              <span className="text-xs text-text-muted">
                                {t('admin.funnel.sampleOpened')}
                              </span>
                              <strong
                                data-testid="admin-funnel-sample-opened"
                                className="text-lg text-text tabular-nums"
                              >
                                {opened}
                              </strong>
                            </div>
                            <div className="p-2.5 rounded-lg bg-paper border border-border flex flex-col gap-0.5">
                              <span className="text-xs text-text-muted">
                                {t('admin.funnel.sampleEngaged')}
                              </span>
                              <strong
                                data-testid="admin-funnel-sample-engaged"
                                className="text-lg text-text tabular-nums"
                              >
                                {engaged}
                              </strong>
                            </div>
                            <div className="p-2.5 rounded-lg bg-paper border border-border flex flex-col gap-0.5">
                              <span className="text-xs text-text-muted">
                                {t('admin.funnel.sampleConverted')}
                              </span>
                              <strong
                                data-testid="admin-funnel-sample-converted"
                                className="text-lg text-text tabular-nums"
                              >
                                {converted}
                              </strong>
                            </div>
                          </div>
                        </div>
                      );
                    })()}

                    <div
                      data-testid="admin-guest-demo-section"
                      className="pt-3 border-t border-divider flex flex-col gap-2.5"
                    >
                      <h3 className="m-0 text-sm font-semibold text-text">
                        {t('demo.adminSectionTitle')}
                      </h3>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div className="p-2.5 rounded-lg bg-paper border border-border flex flex-col gap-0.5">
                          <span className="text-xs text-text-muted">
                            {t('demo.adminActiveNow')}
                          </span>
                          <strong
                            data-testid="admin-guest-demo-active"
                            className="text-lg text-text tabular-nums"
                          >
                            {metrics.guestDemoActiveCount ?? 0}
                          </strong>
                        </div>
                        <div className="p-2.5 rounded-lg bg-paper border border-border flex flex-col gap-0.5">
                          <span className="text-xs text-text-muted">
                            {t('demo.adminLaunches30d')}
                          </span>
                          <strong
                            data-testid="admin-guest-demo-launches"
                            className="text-lg text-text tabular-nums"
                          >
                            {metrics.guestDemoLaunchesLast30d ?? 0}
                          </strong>
                        </div>
                        <div className="p-2.5 rounded-lg bg-paper border border-border flex flex-col gap-0.5">
                          <span className="text-xs text-text-muted">
                            {t('demo.adminEngaged30d')}
                          </span>
                          <strong
                            data-testid="admin-guest-demo-engaged"
                            className="text-lg text-text tabular-nums"
                          >
                            {metrics.guestDemoEngagedLast30d ?? 0}
                          </strong>
                        </div>
                      </div>
                    </div>
                  </section>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-5 gap-5 items-start">
                  <section
                    aria-labelledby="overview-jobs-heading"
                    className="lg:col-span-3 bg-surface border border-border rounded-lg p-4 flex flex-col gap-3"
                  >
                    <h2 id="overview-jobs-heading" className="m-0 text-base font-semibold text-text">
                      {t('admin.nav.jobs')}
                    </h2>
                    <JobsTable
                      jobs={jobsQuery.data ?? []}
                      locale={locale}
                      retrying={retryJobMut.isPending}
                      onRetry={(id) => retryJobMut.mutate(id)}
                    />
                  </section>

                  <section
                    aria-labelledby="overview-feedback-heading"
                    className="lg:col-span-2 bg-surface border border-border rounded-lg p-4 flex flex-col gap-2.5"
                  >
                    <h2
                      id="overview-feedback-heading"
                      className="m-0 text-base font-semibold text-text"
                    >
                      {t('admin.recentFeedbackTitle')}
                    </h2>
                    {(feedbackQuery.data ?? []).length === 0 ? (
                      <p className="m-0 text-sm text-text-muted py-2">{t('admin.noFeedback')}</p>
                    ) : (
                      (feedbackQuery.data ?? []).slice(0, 4).map((fb) => (
                        <div
                          key={fb.id}
                          className="py-2.5 border-b border-divider last:border-b-0 flex flex-col gap-1"
                        >
                          <span className="text-sm text-text leading-snug">{fb.body}</span>
                          <span className="text-xs text-text-muted flex flex-wrap gap-1.5">
                            {fb.category === 'blocking' && (
                              <strong className="text-danger">{t('admin.category.blocking')}</strong>
                            )}
                            <span>
                              · {t(`admin.feedbackStatus.${fb.status}`)}
                              {fb.platform ? ` · ${fb.platform}` : ''} ·{' '}
                              {formatShortDate(fb.createdAt, locale)}
                            </span>
                          </span>
                        </div>
                      ))
                    )}
                  </section>
                </div>
              </>
            )}

            <p className="m-0 text-xs text-text-muted">{t('admin.privacyAuditNotice')}</p>
          </>
        )}

        {activeTab === 'users' && (
          <section className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 className="m-0 text-2xl font-bold text-text">{t('admin.nav.users')}</h1>
              <div className="flex items-center gap-2">
                <label htmlFor={userSearchId} className="sr-only">
                  {t('admin.userSearchPlaceholder')}
                </label>
                <input
                  id={userSearchId}
                  type="search"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder={t('admin.userSearchPlaceholder')}
                  className="min-h-touch px-3 rounded-lg bg-surface border border-border-strong text-sm text-text"
                />
                <label htmlFor={grantDaysId} className="sr-only">
                  {t('admin.grantDurationLabel')}
                </label>
                <select
                  id={grantDaysId}
                  data-testid="admin-grant-duration"
                  value={grantDays}
                  onChange={(e) => setGrantDays(e.target.value)}
                  className="min-h-touch px-3 rounded-lg bg-surface border border-border-strong text-sm text-text"
                >
                  <option value="0">{t('admin.grantDurationUnlimited')}</option>
                  <option value="30">{t('admin.grantDurationDays', { days: 30 })}</option>
                  <option value="90">{t('admin.grantDurationDays', { days: 90 })}</option>
                  <option value="365">{t('admin.grantDurationDays', { days: 365 })}</option>
                </select>
              </div>
            </div>

            {deleteNotice && (
              <div
                role="status"
                data-testid="admin-delete-user-notice"
                className="p-3 rounded-lg bg-surface border border-border text-text text-sm"
              >
                {deleteNotice}
              </div>
            )}

            {usersQuery.data &&
              typeof usersQuery.data.totalCount === 'number' &&
              usersQuery.data.totalCount > usersQuery.data.items.length && (
                <p className="m-0 text-xs text-text-muted">
                  {t('admin.usersPaginationHint', {
                    shown: String(usersQuery.data.items.length),
                    total: String(usersQuery.data.totalCount),
                  })}
                </p>
              )}

            {usersQuery.isLoading ? (
              <LoadingState />
            ) : (
              <div className="bg-surface border border-border rounded-lg overflow-x-auto">
                <table className="w-full border-collapse min-w-[640px] text-sm">
                  <thead>
                    <tr className="border-b border-divider text-xs uppercase text-text-muted">
                      <th className="p-3 text-left">{t('admin.usersTable.email')}</th>
                      <th className="p-3 text-left">{t('admin.usersTable.plan')}</th>
                      <th className="p-3 text-left">{t('admin.usersTable.storage')}</th>
                      <th className="p-3 text-left">{t('admin.usersTable.lastActive')}</th>
                      <th className="p-3 text-left">{t('admin.usersTable.status')}</th>
                      <th className="p-3 text-right">{t('admin.usersTable.action')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(usersQuery.data?.items ?? []).map((u) => {
                      const suspended = u.status === 'suspended';
                      const isSelf = u.id === user.id;
                      return (
                        <tr key={u.id} className="border-b border-divider last:border-b-0">
                          <td className="p-3 font-medium text-text">
                            <span>{u.email}</span>
                            {u.role === 'admin' && (
                              <span className="ml-2 text-xs font-semibold text-ink">(admin)</span>
                            )}
                            {u.emailVerified === false && (
                              <span className="ml-2 text-xs font-medium text-text-muted">
                                ({t('admin.userEmailUnverified')})
                              </span>
                            )}
                          </td>
                          <td className="p-3 text-xs font-semibold text-text-muted">
                            <span data-testid={`admin-user-plan-${u.id}`}>
                              {u.planTier && u.planTier !== 'free' ? u.planTier : u.plan}
                            </span>
                          </td>
                          <td className="p-3 text-text-muted tabular-nums">
                            {formatGbShort(u.storageUsedBytes)} / {formatGbShort(u.videoUsedBytes)}
                          </td>
                          <td className="p-3 text-text-muted whitespace-nowrap">
                            {formatShortDate(u.lastActiveAt, locale)}
                          </td>
                          <td className="p-3">
                            <span
                              className={`text-xs font-semibold ${
                                suspended ? 'text-danger' : 'text-success'
                              }`}
                            >
                              {suspended ? t('admin.userStatus.suspended') : t('admin.userStatus.active')}
                            </span>
                          </td>
                          <td className="p-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-2">
                              {(u.plan !== 'pro' || u.planTier === 'admin_comp') && (
                                <Button
                                  type="button"
                                  variant="secondary"
                                  data-testid={`admin-toggle-plan-${u.id}`}
                                  disabled={userPlanMut.isPending}
                                  onClick={() =>
                                    userPlanMut.mutate({ id: u.id, plan: u.plan === 'pro' ? 'free' : 'pro' })
                                  }
                                >
                                  {u.plan === 'pro' ? t('admin.revokePro') : t('admin.grantPro')}
                                </Button>
                              )}
                              {!isSelf && (
                                <Button
                                  type="button"
                                  variant="secondary"
                                  data-testid={`admin-toggle-user-${u.id}`}
                                  disabled={userStatusMut.isPending}
                                  onClick={() =>
                                    userStatusMut.mutate({
                                      id: u.id,
                                      status: suspended ? 'active' : 'suspended',
                                    })
                                  }
                                >
                                  {suspended ? t('admin.reactivateUser') : t('admin.suspendUser')}
                                </Button>
                              )}
                              {!isSelf && u.role !== 'admin' && (
                                <Button
                                  type="button"
                                  variant="danger"
                                  data-testid={`admin-delete-user-${u.id}`}
                                  disabled={deleteUserMut.isPending}
                                  onClick={() => openDeleteDialog(u)}
                                >
                                  <Trash2 size={15} strokeWidth={2} aria-hidden="true" />
                                  <span>{t('admin.deleteUser')}</span>
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <section className="bg-surface border border-border rounded-lg p-4 flex flex-col gap-2">
              <h2 className="m-0 text-base font-semibold text-text">{t('admin.auditLogTitle')}</h2>
              {(auditQuery.data ?? []).length === 0 ? (
                <p className="m-0 text-sm text-text-muted">{t('admin.noAuditEntries')}</p>
              ) : (
                <div className="flex flex-col gap-1.5 max-h-[260px] overflow-y-auto text-xs">
                  {(auditQuery.data ?? []).map((entry) => (
                    <div
                      key={entry.id}
                      data-testid="admin-audit-row"
                      className="py-1.5 border-b border-divider last:border-b-0 flex flex-wrap justify-between gap-2"
                    >
                      <span>
                        <strong className="text-ink">{entry.action}</strong> · {entry.targetType}:
                        {entry.targetId.slice(0, 8)}
                      </span>
                      <span className="text-text-muted">
                        {entry.adminEmail ?? 'admin'} · {formatShortDate(entry.createdAt, locale)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </section>
        )}

        {activeTab === 'feedback' && (
          <section className="flex flex-col gap-4">
            <h1 className="m-0 text-2xl font-bold text-text">{t('admin.nav.feedback')}</h1>

            <div className="flex flex-wrap gap-2">
              {(['all', 'new', 'in_progress', 'closed'] as const).map((st) => (
                <Chip
                  key={st}
                  active={feedbackFilter === st}
                  onClick={() => setFeedbackFilter(st)}
                >
                  {st === 'all' ? t('admin.filterAll') : t(`admin.feedbackStatus.${st}`)}
                </Chip>
              ))}
            </div>

            {feedbackQuery.isLoading ? (
              <LoadingState />
            ) : (feedbackQuery.data ?? []).length === 0 ? (
              <p className="m-0 text-sm text-text-muted">{t('admin.noFeedback')}</p>
            ) : (
              <div className="flex flex-col gap-3">
                {(feedbackQuery.data ?? []).map((fb) => (
                  <article
                    key={fb.id}
                    data-testid={`admin-feedback-card-${fb.id}`}
                    className="bg-surface border border-border rounded-lg p-4 flex flex-col gap-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-muted">
                      <span>
                        <strong
                          className={fb.category === 'blocking' ? 'text-danger' : 'text-ink'}
                        >
                          {t(`admin.category.${fb.category}`)}
                        </strong>{' '}
                        · {fb.reporterEmail ?? '—'}
                        {fb.platform ? ` · ${fb.platform}` : ''}
                        {fb.page ? ` · ${fb.page}` : ''}
                      </span>
                      <span>{formatShortDate(fb.createdAt, locale)}</span>
                    </div>

                    <p className="m-0 text-base text-text leading-relaxed">{fb.body}</p>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {fb.hasScreenshot ? (
                        <a
                          href={`/api/v1/admin/feedback/${encodeURIComponent(fb.id)}/screenshot`}
                          target="_blank"
                          rel="noreferrer"
                          className="min-h-touch inline-flex items-center gap-1.5 text-sm font-semibold text-ink no-underline hover:underline"
                        >
                          <ExternalLink size={15} strokeWidth={2} aria-hidden="true" />
                          <span>{t('admin.openScreenshot')}</span>
                        </a>
                      ) : (
                        <span />
                      )}

                      <div className="flex flex-wrap gap-1.5">
                        {(['new', 'in_progress', 'closed'] as const).map((st) => (
                          <Chip
                            key={st}
                            data-testid={`admin-feedback-${fb.id}-status-${st}`}
                            active={fb.status === st}
                            disabled={feedbackStatusMut.isPending}
                            onClick={() => feedbackStatusMut.mutate({ id: fb.id, status: st })}
                          >
                            {t(`admin.feedbackStatus.${st}`)}
                          </Chip>
                        ))}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        {activeTab === 'jobs' && (
          <section className="flex flex-col gap-4">
            <h1 className="m-0 text-2xl font-bold text-text">{t('admin.nav.jobs')}</h1>
            <div className="bg-surface border border-border rounded-lg p-4">
              <JobsTable
                jobs={jobsQuery.data ?? []}
                locale={locale}
                retrying={retryJobMut.isPending}
                onRetry={(id) => retryJobMut.mutate(id)}
              />
            </div>
          </section>
        )}

        {activeTab === 'takedowns' && (
          <section className="flex flex-col gap-5">
            <h1 className="m-0 text-2xl font-bold text-text">{t('admin.nav.takedowns')}</h1>

            <form
              onSubmit={handleCreateTakedown}
              className="bg-surface border border-border rounded-lg p-4 flex flex-col gap-3"
            >
              <div className="flex items-center gap-2 text-base font-semibold text-text">
                <ShieldAlert size={18} strokeWidth={2} className="text-ink" aria-hidden="true" />
                <span>{t('admin.takedownForm.title')}</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <label htmlFor={tdDocInputId} className="text-xs font-semibold text-text">
                    {t('admin.takedownForm.documentIdLabel')}
                  </label>
                  <input
                    id={tdDocInputId}
                    data-testid="admin-takedown-doc-id"
                    type="text"
                    required
                    value={tdDocId}
                    onChange={(e) => setTdDocId(e.target.value)}
                    placeholder="00000000-0000-0000-0000-000000000000"
                    className="min-h-touch px-3 rounded-lg bg-paper border border-border-strong text-sm text-text"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor={tdEmailInputId} className="text-xs font-semibold text-text">
                    {t('admin.takedownForm.reporterEmailLabel')}
                  </label>
                  <input
                    id={tdEmailInputId}
                    data-testid="admin-takedown-email"
                    type="email"
                    required
                    value={tdReporterEmail}
                    onChange={(e) => setTdReporterEmail(e.target.value)}
                    placeholder="legal@editore.it"
                    className="min-h-touch px-3 rounded-lg bg-paper border border-border-strong text-sm text-text"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor={tdReasonInputId} className="text-xs font-semibold text-text">
                  {t('admin.takedownForm.reasonLabel')}
                </label>
                <textarea
                  id={tdReasonInputId}
                  data-testid="admin-takedown-reason"
                  rows={2}
                  required
                  value={tdReason}
                  onChange={(e) => setTdReason(e.target.value)}
                  className="p-3 rounded-lg bg-paper border border-border-strong text-sm text-text"
                />
              </div>

              <div className="flex justify-end">
                <Button
                  type="submit"
                  variant="primary"
                  data-testid="admin-takedown-submit"
                  disabled={createTakedownMut.isPending}
                >
                  {t('admin.takedownForm.submit')}
                </Button>
              </div>
            </form>

            {takedownsQuery.isLoading ? (
              <LoadingState />
            ) : (takedownsQuery.data ?? []).length === 0 ? (
              <p className="m-0 text-sm text-text-muted">{t('admin.noTakedowns')}</p>
            ) : (
              <div className="flex flex-col gap-3">
                {(takedownsQuery.data ?? []).map((td) => (
                  <article
                    key={td.id}
                    data-testid={`admin-takedown-card-${td.id}`}
                    className="bg-surface border border-border rounded-lg p-4 flex flex-col gap-3"
                  >
                    <div className="flex flex-wrap justify-between gap-2 text-xs text-text-muted">
                      <span>
                        <strong className="text-ink uppercase">{td.status}</strong> ·{' '}
                        {td.reporterEmail}
                        {td.documentId ? ` · doc ${td.documentId.slice(0, 8)}` : ''}
                      </span>
                      <span>{formatShortDate(td.createdAt, locale)}</span>
                    </div>

                    <p className="m-0 text-sm text-text">{td.reason}</p>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs text-text-muted bg-surface-muted p-2.5 rounded-md">
                      <span>
                        {t('admin.takedownSteps.registered')}:{' '}
                        <strong className="text-text">{formatShortDate(td.createdAt, locale)}</strong>
                      </span>
                      <span>
                        {t('admin.takedownSteps.hidden')}:{' '}
                        <strong className="text-text">
                          {formatShortDate(td.contentHiddenAt, locale)}
                        </strong>
                      </span>
                      <span>
                        {t('admin.takedownSteps.notified')}:{' '}
                        <strong className="text-text">
                          {formatShortDate(td.userNotifiedAt, locale)}
                        </strong>
                      </span>
                      <span>
                        {t('admin.takedownSteps.closed')}:{' '}
                        <strong className="text-text">{formatShortDate(td.closedAt, locale)}</strong>
                      </span>
                    </div>

                    {!td.closedAt && (
                      <div className="flex flex-wrap justify-end gap-2">
                        {!td.userNotifiedAt && (
                          <Button
                            type="button"
                            variant="secondary"
                            disabled={patchTakedownMut.isPending}
                            onClick={() =>
                              patchTakedownMut.mutate({ id: td.id, payload: { notifyUser: true } })
                            }
                          >
                            {t('admin.takedownActions.notifyUser')}
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="secondary"
                          data-testid={`admin-takedown-restore-${td.id}`}
                          disabled={patchTakedownMut.isPending}
                          onClick={() =>
                            patchTakedownMut.mutate({
                              id: td.id,
                              payload: { decision: 'restore' },
                            })
                          }
                        >
                          {t('admin.takedownActions.restore')}
                        </Button>
                        <Button
                          type="button"
                          variant="danger"
                          data-testid={`admin-takedown-remove-${td.id}`}
                          disabled={patchTakedownMut.isPending}
                          onClick={() =>
                            patchTakedownMut.mutate({
                              id: td.id,
                              payload: { decision: 'remove' },
                            })
                          }
                        >
                          {t('admin.takedownActions.remove')}
                        </Button>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>
        )}
        <BottomSheet
          open={Boolean(deleteTarget)}
          onOpenChange={(open) => {
            if (!open) {
              closeDeleteDialog();
            }
          }}
          title={t('admin.deleteUserDialog.title')}
          closeLabel={t('reader.close')}
          data-testid="admin-delete-user-dialog"
          ariaDescribedBy={deleteDialogDescId}
        >
          {deleteTarget && (
            <form onSubmit={handleConfirmDeleteUser} className="flex flex-col gap-3.5">
              <p id={deleteDialogDescId} className="m-0 text-sm text-text-muted leading-relaxed">
                {t('admin.deleteUserDialog.description')}
              </p>

              <div className="p-3 rounded-lg bg-surface border border-border flex flex-col gap-1 text-xs text-text-muted">
                <strong className="text-sm text-text break-all">{deleteTarget.email}</strong>
                <span>
                  {t('admin.usersTable.plan')}:{' '}
                  <strong className="text-text">
                    {deleteTarget.planTier && deleteTarget.planTier !== 'free'
                      ? deleteTarget.planTier
                      : deleteTarget.plan}
                  </strong>{' '}
                  · {t('admin.usersTable.storage')}:{' '}
                  <strong className="text-text tabular-nums">
                    {formatGbShort(deleteTarget.storageUsedBytes)} /{' '}
                    {formatGbShort(deleteTarget.videoUsedBytes)}
                  </strong>
                </span>
              </div>

              {deleteTarget.plan === 'pro' && deleteTarget.planTier !== 'admin_comp' && (
                <div
                  data-testid="admin-delete-user-paid-warning"
                  className="p-3 rounded-lg bg-surface border border-danger-border text-danger text-xs leading-relaxed"
                >
                  {deleteTarget.planTier === 'session_pass_90d'
                    ? t('admin.deleteUserDialog.paidSessionPassWarning')
                    : t('admin.deleteUserDialog.paidSubscriptionWarning')}
                </div>
              )}

              {deleteError && (
                <div
                  role="alert"
                  data-testid="admin-delete-user-error"
                  className="p-3 rounded-lg bg-surface border border-danger-border text-danger text-sm"
                >
                  {deleteError}
                </div>
              )}

              <div className="flex flex-col gap-1.5">
                <label htmlFor={deleteConfirmInputId} className="text-xs font-semibold text-text">
                  {t('admin.deleteUserDialog.confirmLabel', { email: deleteTarget.email })}
                </label>
                <input
                  id={deleteConfirmInputId}
                  data-testid="admin-delete-user-confirm-input"
                  type="email"
                  value={deleteConfirmEmail}
                  onChange={(e) => setDeleteConfirmEmail(e.target.value)}
                  disabled={deleteUserMut.isPending}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder={deleteTarget.email}
                  className="min-h-touch px-3 rounded-lg bg-surface border border-border-strong text-base text-text w-full"
                />
              </div>

              <div className="flex flex-col sidebar:flex-row gap-2.5 justify-end pt-1">
                <Button
                  type="button"
                  variant="secondary"
                  data-testid="admin-delete-user-cancel"
                  disabled={deleteUserMut.isPending}
                  onClick={closeDeleteDialog}
                >
                  {t('admin.deleteUserDialog.cancel')}
                </Button>
                <Button
                  type="submit"
                  variant="danger"
                  data-testid="admin-delete-user-confirm-submit"
                  disabled={!deleteEmailMatches || deleteUserMut.isPending}
                >
                  {deleteUserMut.isPending
                    ? t('states.loading')
                    : t('admin.deleteUserDialog.confirm')}
                </Button>
              </div>
            </form>
          )}
        </BottomSheet>
      </main>
    </div>
  );
}

function MetricCard({
  label,
  value,
  ok,
  target,
  okLabel,
  warnLabel,
  dangerBorder = false,
}: {
  label: string;
  value: string;
  ok: boolean;
  target: string;
  okLabel: string;
  warnLabel: string;
  dangerBorder?: boolean;
}) {
  return (
    <div
      className={`p-4 bg-surface rounded-lg border flex flex-col gap-1.5 ${
        dangerBorder ? 'border-danger-border' : 'border-border'
      }`}
    >
      <span className="text-xs text-text-muted">{label}</span>
      <span className="text-3xl font-bold text-text tabular-nums">{value}</span>
      <span className={`text-xs font-semibold ${ok ? 'text-success' : 'text-danger'}`}>
        {ok ? okLabel : warnLabel} · {target}
      </span>
    </div>
  );
}

function JobsTable({
  jobs,
  locale,
  retrying,
  onRetry,
}: {
  jobs: Array<{
    id: string;
    type: string;
    documentId: string | null;
    documentFormat: string | null;
    error: string | null;
    updatedAt: string;
  }>;
  locale: string;
  retrying: boolean;
  onRetry: (id: string) => void;
}) {
  const { t } = useI18n();
  if (jobs.length === 0) {
    return <p className="m-0 text-sm text-text-muted py-2">{t('admin.noFailedJobs')}</p>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse min-w-[500px] text-sm">
        <thead>
          <tr className="border-b border-divider text-xs uppercase text-text-muted">
            <th className="py-2 px-3 text-left">{t('admin.jobsTable.type')}</th>
            <th className="py-2 px-3 text-left">{t('admin.jobsTable.format')}</th>
            <th className="py-2 px-3 text-left">{t('admin.jobsTable.error')}</th>
            <th className="py-2 px-3 text-left">{t('admin.jobsTable.when')}</th>
            <th className="py-2 px-3 text-right">
              <span className="sr-only">{t('admin.retryButton')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {jobs.map((job) => (
            <tr key={job.id} className="border-b border-divider last:border-b-0">
              <td className="py-2.5 px-3 font-medium text-text">{job.type}</td>
              <td className="py-2.5 px-3 text-text-muted uppercase">
                {job.documentFormat ?? '—'}
                {job.documentId ? ` · #${job.documentId.slice(0, 6)}` : ''}
              </td>
              <td className="py-2.5 px-3 text-text">{job.error ?? '—'}</td>
              <td className="py-2.5 px-3 text-text-muted whitespace-nowrap">
                {formatShortDate(job.updatedAt, locale)}
              </td>
              <td className="py-2.5 px-3 text-right">
                <button
                  type="button"
                  data-testid={`admin-retry-job-${job.id}`}
                  disabled={retrying}
                  onClick={() => onRetry(job.id)}
                  className="min-h-touch px-3 rounded-md bg-ink-solid text-on-ink border-0 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw size={14} strokeWidth={2} aria-hidden="true" />
                  <span>{t('admin.retryButton')}</span>
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
