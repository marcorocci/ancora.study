import type { MeProfile } from '../auth/AuthProvider';
import { apiFetch } from './api';

export type FeedbackCategory = 'bug' | 'blocking' | 'suggestion';
export type FeedbackStatus = 'new' | 'in_progress' | 'closed';

export interface FeedbackItem {
  id: string;
  reporterEmail: string | null;
  category: FeedbackCategory;
  body: string;
  hasScreenshot: boolean;
  page: string | null;
  platform: string | null;
  status: FeedbackStatus;
  createdAt: string;
  updatedAt: string;
}

export interface AdminUserItem {
  id: string;
  email: string;
  displayName: string | null;
  role: string;
  status: 'active' | 'suspended';
  plan: string;
  storageUsedBytes: number;
  videoUsedBytes: number;
  emailVerified?: boolean;
  onboardingCompleted: boolean;
  lastActiveAt: string | null;
  createdAt: string;
  planTier?: 'free' | 'pro_monthly' | 'pro_annual' | 'session_pass_90d' | 'admin_comp';
  planExpiresAt?: string | null;
}

export interface AdminUsersListResponse {
  items: AdminUserItem[];
  totalCount: number;
}

export interface AdminJobItem {
  id: string;
  type: string;
  documentId: string | null;
  documentFormat: string | null;
  status: string;
  attempts: number;
  maxAttempts: number;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TakedownItem {
  id: string;
  documentId: string | null;
  targetUserId: string | null;
  reporterEmail: string;
  reason: string;
  status: 'open' | 'notified' | 'removed' | 'restored';
  decision: 'remove' | 'restore' | null;
  decisionNote: string | null;
  contentHiddenAt: string;
  userNotifiedAt: string | null;
  createdAt: string;
  closedAt: string | null;
}

export interface ActivationFunnel {
  windowDays: number;
  registeredCount: number;
  emailVerifiedCount: number;
  firstDocumentCount: number;
  firstHighlightCount: number;
  firstCardCount: number;
  firstReviewCount: number;
  mature48hCohortCount: number;
  activatedWithin48hCount: number;
  activation48hPercent: number;
  mature7dCohortCount: number;
  retainedDay7Count: number;
  retentionDay7Percent: number;
  sampleDocumentCount?: number;
  sampleEngagedCount?: number;
  sampleToOwnDocumentCount?: number;
}

export interface BetaMetrics {
  totalUsers: number;
  activeUsersLast7Days: number;
  retention7dPercent: number;
  dailyReviewsPerActiveUser: number;
  documentsWithHighlightPercent: number;
  onboardingCompletedPercent: number;
  failedProcessingPercent: number;
  openBlockingFeedbackCount: number;
  openFeedbackCount: number;
  failedJobsCount: number;
  openTakedownsCount: number;
  proUsersCount?: number;
  sessionPassUsersCount?: number;
  monthlyProAiSpendUsd?: number;
  trialUsersCount?: number;
  todayTrialAiSpendUsd?: number;
  monthlyTrialAiSpendUsd?: number;
  activationFunnel?: ActivationFunnel;
  guestDemoActiveCount?: number;
  guestDemoLaunchesLast30d?: number;
  guestDemoEngagedLast30d?: number;
}

export interface AuditLogItem {
  id: string;
  adminId: string | null;
  adminEmail: string | null;
  action: string;
  targetType: string;
  targetId: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export async function completeOnboardingApi(): Promise<MeProfile> {
  return apiFetch<MeProfile>('/api/v1/me/onboarding', { method: 'PUT' });
}

export async function submitFeedbackApi(input: {
  category: FeedbackCategory;
  body: string;
  page?: string;
  screenshotFile?: File | null;
}): Promise<FeedbackItem> {
  if (input.screenshotFile) {
    const formData = new FormData();
    formData.append('category', input.category);
    formData.append('body', input.body);
    if (input.page) {
      formData.append('page', input.page);
    }
    formData.append('screenshot', input.screenshotFile);
    return apiFetch<FeedbackItem>('/api/v1/feedback', {
      method: 'POST',
      body: formData,
    });
  }

  return apiFetch<FeedbackItem>('/api/v1/feedback', {
    method: 'POST',
    json: {
      category: input.category,
      body: input.body,
      page: input.page ?? (typeof window !== 'undefined' ? window.location.pathname : '/'),
    },
  });
}

export async function fetchBetaMetricsApi(): Promise<BetaMetrics> {
  return apiFetch<BetaMetrics>('/api/v1/admin/metrics');
}

export async function fetchAdminUsersApi(q?: string): Promise<AdminUsersListResponse> {
  const qs = q && q.trim() ? `?q=${encodeURIComponent(q.trim())}` : '';
  return apiFetch<AdminUsersListResponse>(`/api/v1/admin/users${qs}`);
}

export async function patchAdminUserStatusApi(
  userId: string,
  status: 'active' | 'suspended'
): Promise<AdminUserItem> {
  return apiFetch<AdminUserItem>(`/api/v1/admin/users/${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    json: { status },
  });
}

/** Concede (plan=pro, scadenza opzionale) o revoca (plan=free) il grant manuale admin_comp (F-90). */
export async function patchAdminUserPlanApi(
  userId: string,
  plan: 'pro' | 'free',
  expiresAt?: string | null,
  note?: string
): Promise<AdminUserItem> {
  return apiFetch<AdminUserItem>(`/api/v1/admin/users/${encodeURIComponent(userId)}/plan`, {
    method: 'PATCH',
    json: { plan, expiresAt: expiresAt ?? null, note: note ?? null },
  });
}

/** Elimina definitivamente un account non amministratore, i suoi file S3 e le sue sessioni (F-90, F-04). */
export async function deleteAdminUserApi(userId: string): Promise<void> {
  await apiFetch<void>(`/api/v1/admin/users/${encodeURIComponent(userId)}`, {
    method: 'DELETE',
  });
}

export async function fetchAdminFeedbackApi(status?: string): Promise<FeedbackItem[]> {
  const qs = status && status !== 'all' ? `?status=${encodeURIComponent(status)}` : '';
  const res = await apiFetch<FeedbackItem[] | { items?: FeedbackItem[] }>(
    `/api/v1/admin/feedback${qs}`
  );
  return Array.isArray(res) ? res : (res.items ?? []);
}

export async function patchAdminFeedbackApi(
  feedbackId: string,
  status: FeedbackStatus
): Promise<FeedbackItem> {
  return apiFetch<FeedbackItem>(`/api/v1/admin/feedback/${encodeURIComponent(feedbackId)}`, {
    method: 'PATCH',
    json: { status },
  });
}

export async function fetchAdminJobsApi(status = 'failed'): Promise<AdminJobItem[]> {
  const res = await apiFetch<{ items: AdminJobItem[] }>(
    `/api/v1/admin/jobs?status=${encodeURIComponent(status)}`
  );
  return res.items ?? [];
}

export async function retryAdminJobApi(jobId: string): Promise<AdminJobItem> {
  return apiFetch<AdminJobItem>(`/api/v1/admin/jobs/${encodeURIComponent(jobId)}/retry`, {
    method: 'POST',
    json: {},
  });
}

export async function fetchAdminTakedownsApi(): Promise<TakedownItem[]> {
  const res = await apiFetch<{ items: TakedownItem[] }>('/api/v1/admin/takedowns');
  return res.items ?? [];
}

export async function createAdminTakedownApi(payload: {
  documentId: string;
  reporterEmail: string;
  reason: string;
  notifyUser: boolean;
}): Promise<TakedownItem> {
  return apiFetch<TakedownItem>('/api/v1/admin/takedowns', {
    method: 'POST',
    json: payload,
  });
}

export async function patchAdminTakedownApi(
  takedownId: string,
  payload: {
    notifyUser?: boolean;
    decision?: 'remove' | 'restore';
    decisionNote?: string;
  }
): Promise<TakedownItem> {
  return apiFetch<TakedownItem>(`/api/v1/admin/takedowns/${encodeURIComponent(takedownId)}`, {
    method: 'PATCH',
    json: payload,
  });
}

export async function fetchAdminAuditLogApi(): Promise<AuditLogItem[]> {
  const res = await apiFetch<{ items: AuditLogItem[] }>('/api/v1/admin/audit');
  return res.items ?? [];
}
