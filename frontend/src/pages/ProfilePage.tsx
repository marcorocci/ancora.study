import { ChevronRight, Download, LogOut, MessageSquareWarning, Shield, Trash2 } from 'lucide-react';
import {
  type ChangeEvent,
  type FormEvent,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useState,
} from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { PlanAndBillingSection } from '../components/billing/PlanAndBillingSection';

// NF-20: sezione gestione spazio offline caricata on-demand per mantenere Dexie fuori dal bundle iniziale
const LazyProfileOfflineSection = lazy(
  () => import('../components/offline/ProfileOfflineSection')
);
import { BottomSheet } from '../components/ui/BottomSheet';
import { Button } from '../components/ui/Button';
import { Chip } from '../components/ui/Chip';
import { SwitchRow } from '../components/ui/SwitchRow';
import { useI18n, type Locale } from '../i18n/I18nProvider';
import { type FeedbackCategory, submitFeedbackApi } from '../lib/adminAndFeedbackApi';
import {
  type AiModelOption,
  type AiProviderId,
  type AiUsageFullDto,
  type ApiKeyInfo,
  clearClientTranslationCache,
  deleteAiKey,
  fetchAiKeys,
  fetchAiModels,
  fetchAiUsage,
  saveAiKey,
} from '../lib/aiApi';
import { ApiError, apiFetch } from '../lib/api';
import type { AiBillingMode } from '../lib/billingApi';
import { disconnectYouTubeApi, startYouTubeConnectApi } from '../lib/mediaApi';
import {
  fetchVapidPublicKeyApi,
  registerPushSubscriptionApi,
  urlBase64ToUint8Array,
} from '../lib/studyApi';
import { useTheme, type ThemePreference } from '../theme/ThemeProvider';

interface UserSettingsDto {
  reminderPush: boolean;
  reminderEmail: boolean;
  reminderTime?: string;
  timezone?: string;
  desiredRetention?: number;
  defaultProvider: AiProviderId | null;
  defaultModel: string | null;
  aiResponseLanguage: string;
  translateTo: string;
}

const TIMEZONE_OPTIONS = [
  'Europe/Rome',
  'Europe/London',
  'Europe/Berlin',
  'America/New_York',
  'UTC',
];

const RETENTION_OPTIONS = [
  { value: '0.80', label: '0,80 (80%)' },
  { value: '0.85', label: '0,85 (85%)' },
  { value: '0.90', label: '0,90 (90%)' },
  { value: '0.95', label: '0,95 (95%)' },
];

const PROVIDERS: Array<{ id: AiProviderId; labelKey: string; hintKey?: string }> = [
  { id: 'openrouter', labelKey: 'profile.openRouter' },
  { id: 'openai', labelKey: 'profile.openAi', hintKey: 'profile.openAiHint' },
  { id: 'anthropic', labelKey: 'profile.anthropic' },
];

function formatGb(bytes: number): string {
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb === 0) {
    return '0';
  }
  return gb.toFixed(1).replace(/\.0$/, '');
}

export function ProfilePage() {
  const { locale, setLocale, t } = useI18n();
  const { preference, setPreference } = useTheme();
  const { user, refreshUser, logout, deleteAccount, exportData } = useAuth();
  const isGuest = Boolean(user?.isGuest);
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const keyInputId = useId();
  const defaultModelSelectId = useId();
  const aiLangSelectId = useId();
  const translateToSelectId = useId();
  const reminderTimeInputId = useId();
  const timezoneSelectId = useId();
  const retentionSelectId = useId();
  const feedbackBodyId = useId();
  const feedbackScreenshotId = useId();

  const [pushReminder, setPushReminder] = useState(false);
  const [emailReminder, setEmailReminder] = useState(false);
  const [reminderTime, setReminderTime] = useState('20:30');
  const [timezone, setTimezone] = useState('Europe/Rome');
  const [desiredRetention, setDesiredRetention] = useState('0.90');
  const [aiResponseLang, setAiResponseLang] = useState('ui');
  const [translateTo, setTranslateTo] = useState<string>(locale);
  const [defaultProvider, setDefaultProvider] = useState<AiProviderId | null>(null);
  const [defaultModel, setDefaultModel] = useState<string>('');

  const [keysByProvider, setKeysByProvider] = useState<Partial<Record<AiProviderId, ApiKeyInfo>>>({});
  const [availableModels, setAvailableModels] = useState<AiModelOption[]>([]);
  const [aiUsage, setAiUsage] = useState<AiUsageFullDto | null>(null);
  const [aiBillingMode, setAiBillingMode] = useState<AiBillingMode>('auto');
  const [proDefaultModel, setProDefaultModel] = useState<string | null>(null);
  const [proModels, setProModels] = useState<AiModelOption[]>([]);

  const [activeKeyProvider, setActiveKeyProvider] = useState<AiProviderId | null>(null);
  const [keyDraft, setKeyDraft] = useState('');
  const [savingKey, setSavingKey] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);

  const [exporting, setExporting] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [youtubeBusy, setYoutubeBusy] = useState(false);
  const [youtubeError, setYoutubeError] = useState<string | null>(null);
  const [youtubeNotice, setYoutubeNotice] = useState<string | null>(null);

  // Gestisce il rientro dal callback OAuth YouTube (/profile?youtube=connected|cancelled|error)
  // rimuovendo SOLO youtube e reason per preservare altri parametri (es. ?billing=activated)
  useEffect(() => {
    const ytParam = searchParams.get('youtube');
    if (!ytParam) {
      return;
    }
    if (ytParam === 'connected') {
      setYoutubeError(null);
      setYoutubeNotice(t('profile.youtubeConnectedNotice'));
      void refreshUser();
    } else if (ytParam === 'cancelled') {
      setYoutubeError(null);
      setYoutubeNotice(t('profile.youtubeCancelledNotice'));
    } else if (ytParam === 'error') {
      setYoutubeNotice(null);
      setYoutubeError(t('profile.youtubeErrorNotice'));
    }
    const next = new URLSearchParams(searchParams);
    next.delete('youtube');
    next.delete('reason');
    setSearchParams(next, { replace: true });
  }, [refreshUser, searchParams, setSearchParams, t]);

  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackCategory, setFeedbackCategory] = useState<FeedbackCategory>('bug');
  const [feedbackBody, setFeedbackBody] = useState('');
  const [feedbackScreenshot, setFeedbackScreenshot] = useState<File | null>(null);
  const [feedbackSending, setFeedbackSending] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackSentNotice, setFeedbackSentNotice] = useState(false);

  const handleFeedbackFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    setFeedbackScreenshot(file);
  };

  const handleFeedbackSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!feedbackBody.trim()) {
      return;
    }
    setFeedbackSending(true);
    setFeedbackError(null);
    try {
      await submitFeedbackApi({
        category: feedbackCategory,
        body: feedbackBody.trim(),
        page: '/profile',
        screenshotFile: feedbackScreenshot,
      });
      setFeedbackOpen(false);
      setFeedbackBody('');
      setFeedbackScreenshot(null);
      setFeedbackCategory('bug');
      setFeedbackSentNotice(true);
    } catch (err) {
      setFeedbackError(err instanceof ApiError ? err.message : t('states.errorDefault'));
    } finally {
      setFeedbackSending(false);
    }
  };

  const refreshAiState = useCallback(async () => {
    if (!user || user.isGuest) {
      return;
    }
    try {
      const [keysRes, usageRes] = await Promise.all([fetchAiKeys(), fetchAiUsage()]);
      const safeKeys = Array.isArray(keysRes?.keys) ? keysRes.keys : [];
      const map: Partial<Record<AiProviderId, ApiKeyInfo>> = {};
      for (const k of safeKeys) {
        map[k.provider] = k;
      }
      setKeysByProvider(map);
      setDefaultProvider(keysRes?.defaultProvider ?? null);
      setDefaultModel(keysRes?.defaultModel ?? '');
      setAiBillingMode(keysRes?.aiBillingMode ?? 'auto');
      setProDefaultModel(keysRes?.proDefaultModel ?? null);
      setProModels(Array.isArray(keysRes?.proModels) ? keysRes.proModels : []);
      setAiUsage(usageRes && Array.isArray(usageRes.byModel) ? usageRes : null);

      if (safeKeys.length > 0) {
        const lists = await Promise.all(
          safeKeys.map((k) =>
            fetchAiModels(k.provider)
              .then((r) => r.models.map((m) => ({ ...m, provider: k.provider })))
              .catch(() => [] as AiModelOption[])
          )
        );
        const deduped = new Map<string, AiModelOption>();
        for (const m of lists.flat()) {
          deduped.set(`${m.provider}::${m.id}`, m);
        }
        setAvailableModels(Array.from(deduped.values()));
      } else {
        setAvailableModels([]);
      }
    } catch {
      // Mantiene lo stato locale se offline o in test isolati
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      return;
    }
    void apiFetch<UserSettingsDto>('/api/v1/settings')
      .then((s) => {
        setPushReminder(s.reminderPush);
        setEmailReminder(s.reminderEmail);
        if (s.reminderTime) {
          setReminderTime(s.reminderTime.slice(0, 5));
        }
        if (s.timezone) {
          setTimezone(s.timezone);
        }
        if (typeof s.desiredRetention === 'number') {
          setDesiredRetention(s.desiredRetention.toFixed(2));
        }
        if (s.aiResponseLanguage) {
          setAiResponseLang(s.aiResponseLanguage);
        }
        if (s.translateTo) {
          setTranslateTo(s.translateTo);
        }
        if (s.defaultProvider) {
          setDefaultProvider(s.defaultProvider);
        }
        if (s.defaultModel) {
          setDefaultModel(s.defaultModel);
        }
      })
      .catch(() => {});

    void refreshAiState();
  }, [user, refreshAiState]);

  const handleLocaleChange = (nextLocale: Locale) => {
    setLocale(nextLocale);
    if (user) {
      void apiFetch('/api/v1/settings', {
        method: 'PUT',
        json: { locale: nextLocale },
      }).catch(() => {});
    }
  };

  const handleAiResponseLangChange = (nextVal: string) => {
    setAiResponseLang(nextVal);
    if (user) {
      void apiFetch('/api/v1/settings', {
        method: 'PUT',
        json: { aiResponseLanguage: nextVal },
      }).catch(() => {});
    }
  };

  const handleTranslateToChange = (nextVal: string) => {
    setTranslateTo(nextVal);
    clearClientTranslationCache();
    if (user) {
      void apiFetch('/api/v1/settings', {
        method: 'PUT',
        json: { translateTo: nextVal },
      }).catch(() => {});
    }
  };

  const handleDefaultModelSelect = (combinedValue: string) => {
    const sep = combinedValue.indexOf('::');
    if (sep < 0) {
      return;
    }
    const prov = combinedValue.slice(0, sep) as AiProviderId;
    const mod = combinedValue.slice(sep + 2);
    setDefaultProvider(prov);
    setDefaultModel(mod);
    if (user) {
      void apiFetch('/api/v1/settings', {
        method: 'PUT',
        json: { defaultProvider: prov, defaultModel: mod },
      }).catch(() => {});
    }
  };

  const subscribeBrowserWebPushIfSupported = async () => {
    if (
      typeof window === 'undefined' ||
      !('serviceWorker' in navigator) ||
      !('PushManager' in window)
    ) {
      return;
    }
    try {
      const reg = await navigator.serviceWorker.register('/push-sw.js');
      const vapidKey = await fetchVapidPublicKeyApi();
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidKey) as BufferSource,
      });
      const json = sub.toJSON();
      if (json.endpoint && json.keys?.p256dh && json.keys?.auth) {
        await registerPushSubscriptionApi({
          endpoint: json.endpoint,
          p256dh: json.keys.p256dh,
          auth: json.keys.auth,
          userAgent: navigator.userAgent,
        });
      }
    } catch {
      // Mantiene l'impostazione salvata anche se il browser di test non supporta PushManager
    }
  };

  const handleReminderChange = (field: 'reminderPush' | 'reminderEmail', checked: boolean) => {
    if (field === 'reminderPush') {
      setPushReminder(checked);
      if (checked && user) {
        void subscribeBrowserWebPushIfSupported();
      }
    } else {
      setEmailReminder(checked);
    }
    if (user) {
      void apiFetch('/api/v1/settings', {
        method: 'PUT',
        json: { [field]: checked },
      }).catch(() => {});
    }
  };

  const handleReminderTimeChange = (nextTime: string) => {
    setReminderTime(nextTime);
    if (user && /^\d{2}:\d{2}$/.test(nextTime)) {
      void apiFetch('/api/v1/settings', {
        method: 'PUT',
        json: { reminderTime: `${nextTime}:00` },
      }).catch(() => {});
    }
  };

  const handleTimezoneChange = (nextZone: string) => {
    setTimezone(nextZone);
    if (user) {
      void apiFetch('/api/v1/settings', {
        method: 'PUT',
        json: { timezone: nextZone },
      }).catch(() => {});
    }
  };

  const handleRetentionChange = (nextVal: string) => {
    setDesiredRetention(nextVal);
    const num = Number.parseFloat(nextVal);
    if (user && Number.isFinite(num)) {
      void apiFetch('/api/v1/settings', {
        method: 'PUT',
        json: { desiredRetention: num },
      }).catch(() => {});
    }
  };

  const openKeySheet = (provider: AiProviderId) => {
    setActiveKeyProvider(provider);
    setKeyDraft('');
    setKeyError(null);
  };

  const handleSaveKeySubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeKeyProvider || !keyDraft.trim()) {
      return;
    }
    setSavingKey(true);
    setKeyError(null);
    try {
      await saveAiKey(activeKeyProvider, keyDraft.trim());
      setKeyDraft('');
      setActiveKeyProvider(null);
      clearClientTranslationCache();
      await refreshAiState();
    } catch (err) {
      setKeyError(err instanceof ApiError ? err.message : t('states.errorDefault'));
    } finally {
      setSavingKey(false);
    }
  };

  const handleRemoveKey = async () => {
    if (!activeKeyProvider) {
      return;
    }
    setSavingKey(true);
    setKeyError(null);
    try {
      await deleteAiKey(activeKeyProvider);
      setActiveKeyProvider(null);
      clearClientTranslationCache();
      await refreshAiState();
    } catch (err) {
      setKeyError(err instanceof ApiError ? err.message : t('states.errorDefault'));
    } finally {
      setSavingKey(false);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      await exportData();
    } finally {
      setExporting(false);
    }
  };

  const handleConnectYouTube = async () => {
    setYoutubeBusy(true);
    setYoutubeError(null);
    try {
      const authUrl = await startYouTubeConnectApi();
      window.location.assign(authUrl);
    } catch (err) {
      setYoutubeError(err instanceof ApiError ? err.message : t('states.errorDefault'));
      setYoutubeBusy(false);
    }
  };

  const handleDisconnectYouTube = async () => {
    setYoutubeBusy(true);
    setYoutubeError(null);
    try {
      await disconnectYouTubeApi();
      await refreshUser();
    } catch (err) {
      setYoutubeError(err instanceof ApiError ? err.message : t('states.errorDefault'));
    } finally {
      setYoutubeBusy(false);
    }
  };

  const handleLogout = async () => {
    if (isGuest) {
      await logout({ redirectTo: '/demo' });
      return;
    }
    await logout();
    navigate('/login', { replace: true });
  };

  const handleDeleteAccount = async () => {
    setDeleting(true);
    try {
      await deleteAccount();
      setDeleteConfirmOpen(false);
      navigate('/login', { replace: true });
    } finally {
      setDeleting(false);
    }
  };

  const guestHoursLeft =
    isGuest && user?.guestExpiresAt
      ? Math.max(1, Math.ceil((new Date(user.guestExpiresAt).getTime() - Date.now()) / 3_600_000))
      : null;
  const displayName = isGuest
    ? t('demo.guestDisplayName')
    : (user?.displayName ?? t('profile.guestName'));
  const subtitle = isGuest
    ? guestHoursLeft !== null
      ? t('demo.guestSubtitle', { hours: String(guestHoursLeft) })
      : t('demo.guestSubtitleShort')
    : (user?.email ?? t('profile.guestSubtitle'));
  const avatarLetter = displayName.charAt(0).toUpperCase() || 'A';

  const docsUsed = user?.storageUsedBytes ?? 0;
  const docsQuota = user?.storageQuotaBytes ?? 2 * 1024 * 1024 * 1024;
  const docsPct = docsQuota > 0 ? Math.min(100, Math.round((docsUsed / docsQuota) * 100)) : 0;

  const mediaUsed = user?.videoUsedBytes ?? 0;
  const mediaQuota = user?.videoQuotaBytes ?? 5 * 1024 * 1024 * 1024;
  const mediaPct = mediaQuota > 0 ? Math.min(100, Math.round((mediaUsed / mediaQuota) * 100)) : 0;

  const localeOptions: Array<{ value: Locale; label: string }> = [
    { value: 'it', label: t('profile.languageIt') },
    { value: 'en', label: t('profile.languageEn') },
  ];

  const themeOptions: Array<{ value: ThemePreference; label: string }> = [
    { value: 'system', label: t('profile.themeSystem') },
    { value: 'light', label: t('profile.themeLight') },
    { value: 'dark', label: t('profile.themeDark') },
  ];

  const aiLangOptions = [
    { value: 'ui', label: t('profile.aiResponseLangUi') },
    { value: 'content', label: t('profile.aiResponseLangContent') },
    { value: 'it', label: t('profile.languageIt') },
    { value: 'en', label: t('profile.languageEn') },
  ];

  const selectedCombinedModel =
    defaultProvider && defaultModel
      ? `${defaultProvider}::${defaultModel}`
      : availableModels[0]
        ? `${availableModels[0].provider}::${availableModels[0].id}`
        : '';

  const activeProviderTitle = activeKeyProvider
    ? t(PROVIDERS.find((p) => p.id === activeKeyProvider)?.labelKey ?? 'profile.openRouter')
    : '';

  return (
    <main className="px-5 pt-5 pb-6 sidebar:px-10 sidebar:py-8 flex flex-col gap-4 max-w-[680px]">
      <header className="flex items-center gap-3 min-h-header">
        <span
          aria-hidden="true"
          className="w-[52px] h-[52px] shrink-0 rounded-pill bg-ink-solid text-amber flex items-center justify-center font-reading text-3xl font-semibold"
        >
          {avatarLetter}
        </span>
        <div className="flex-grow min-w-0 flex flex-col gap-0.5">
          <h1 className="m-0 text-xl font-bold text-text truncate">{displayName}</h1>
          <span className="text-base-sm text-text-muted truncate">{subtitle}</span>
        </div>
        <span className="px-2.5 py-1 bg-ink-tint text-ink rounded-pill text-sm font-semibold shrink-0">
          {isGuest
            ? t('demo.guestBadge')
            : user?.plan === 'pro'
              ? t('profile.proPlanBadge')
              : t('profile.freePlanBadge')}
        </span>
      </header>

      {isGuest ? (
        <section
          data-testid="profile-guest-cta-card"
          aria-label={t('demo.profileCardTitle')}
          className="p-4 bg-surface border border-border rounded-xl flex flex-col gap-3"
        >
          <strong className="text-base font-semibold text-text">
            {t('demo.profileCardTitle')}
          </strong>
          <p className="m-0 text-sm text-text-muted leading-relaxed">
            {t('demo.profileCardDesc')}
          </p>
          <Button
            type="button"
            variant="primary"
            data-testid="profile-guest-register-cta"
            className="self-start"
            onClick={() => void logout({ redirectTo: '/register' })}
          >
            {t('demo.createFreeAccountButton')}
          </Button>
        </section>
      ) : (
        <>
      <section
        aria-label={t('profile.storageAriaLabel')}
        className="p-3.5 bg-surface border border-border rounded-lg flex flex-col gap-2.5"
      >
        <div className="flex flex-col gap-1.5">
          <div className="flex justify-between text-base-sm">
            <span>{t('profile.storageDocs')}</span>
            <span className="text-text-muted">
              {t('profile.storageDocsValue', {
                used: formatGb(docsUsed),
                quota: formatGb(docsQuota),
              })}
            </span>
          </div>
          <div className="h-1.5 rounded-pill bg-divider overflow-hidden">
            <div className="h-1.5 rounded-pill bg-ink-solid" style={{ width: `${docsPct}%` }} />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex justify-between text-base-sm">
            <span>{t('profile.storageMedia')}</span>
            <span className="text-text-muted">
              {t('profile.storageMediaValue', {
                used: formatGb(mediaUsed),
                quota: formatGb(mediaQuota),
              })}
            </span>
          </div>
          <div className="h-1.5 rounded-pill bg-divider overflow-hidden">
            <div className="h-1.5 rounded-pill bg-ink-solid" style={{ width: `${mediaPct}%` }} />
          </div>
        </div>
      </section>

      {user && (
        <Suspense fallback={null}>
          <LazyProfileOfflineSection userId={user.id} />
        </Suspense>
      )}

      {user && (
        <PlanAndBillingSection
          aiBillingMode={aiBillingMode}
          proDefaultModel={proDefaultModel}
          proModels={proModels}
          onAiSettingsChanged={() => void refreshAiState()}
        />
      )}
        </>
      )}

      <section aria-labelledby="group-reading-lang" className="flex flex-col gap-1.5">
        <h2
          id="group-reading-lang"
          className="m-0 text-sm font-semibold uppercase tracking-[0.08em] text-text-muted"
        >
          {t('profile.readingAndLanguageGroup')}
        </h2>
        <div className="bg-surface border border-border rounded-lg p-3.5 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-base font-medium">{t('profile.uiLanguageLabel')}</span>
            <div className="flex items-center gap-2" role="group" aria-label={t('profile.uiLanguageLabel')}>
              {localeOptions.map((option) => (
                <Chip
                  key={option.value}
                  active={locale === option.value}
                  onClick={() => handleLocaleChange(option.value)}
                >
                  {option.label}
                </Chip>
              ))}
            </div>
          </div>

          {!isGuest && (
            <>
              <div className="border-t border-divider pt-3 flex flex-wrap items-center justify-between gap-2">
                <label htmlFor={aiLangSelectId} className="text-base font-medium text-text">
                  {t('profile.aiResponseLanguageLabel')}
                </label>
                <select
                  id={aiLangSelectId}
                  data-testid="profile-ai-response-lang-select"
                  value={aiResponseLang}
                  onChange={(e) => handleAiResponseLangChange(e.target.value)}
                  className="min-h-touch min-w-[150px] px-3 rounded-md border border-border-strong bg-paper text-sm text-text"
                >
                  {aiLangOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="border-t border-divider pt-3 flex flex-wrap items-center justify-between gap-2">
                <label htmlFor={translateToSelectId} className="text-base font-medium text-text">
                  {t('profile.translateToLabel')}
                </label>
                <select
                  id={translateToSelectId}
                  data-testid="profile-translate-to-select"
                  value={translateTo}
                  onChange={(e) => handleTranslateToChange(e.target.value)}
                  className="min-h-touch min-w-[150px] px-3 rounded-md border border-border-strong bg-paper text-sm text-text"
                >
                  {localeOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          <div className="border-t border-divider pt-3 flex flex-wrap items-center justify-between gap-2">
            <span className="text-base font-medium">{t('profile.themeLabel')}</span>
            <div className="flex items-center gap-2" role="group" aria-label={t('profile.themeLabel')}>
              {themeOptions.map((option) => (
                <Chip
                  key={option.value}
                  active={preference === option.value}
                  onClick={() => setPreference(option.value)}
                >
                  {option.label}
                </Chip>
              ))}
            </div>
          </div>
        </div>
      </section>

      {!isGuest && (
        <section aria-labelledby="group-ai" className="flex flex-col gap-1.5">
        <h2
          id="group-ai"
          className="m-0 text-sm font-semibold uppercase tracking-[0.08em] text-text-muted"
        >
          {t('profile.aiConnectionsGroup')}
        </h2>
        {user?.plan === 'pro' && (
          <p className="m-0 text-sm text-text-muted" data-testid="profile-byok-optional-note">
            {t('billing.byokOptionalForPro')}
          </p>
        )}
        <div className="bg-surface border border-border rounded-lg flex flex-col">
          <div className="min-h-touch flex items-center justify-between px-3.5 text-base border-b border-divider">
            <span>{t('profile.googleAccount')}</span>
            <span className="text-base-sm text-text-muted">
              {user?.googleLinked ? t('profile.connected') : t('profile.notConfigured')}
            </span>
          </div>

          <div
            data-testid="profile-github-account"
            className="min-h-touch flex items-center justify-between px-3.5 text-base border-b border-divider"
          >
            <span>{t('profile.githubAccount')}</span>
            <span className="text-base-sm text-text-muted">
              {user?.githubLinked ? t('profile.connected') : t('profile.notConfigured')}
            </span>
          </div>

          {PROVIDERS.map((prov) => {
            const connectedKey = keysByProvider[prov.id];
            return (
              <button
                key={prov.id}
                type="button"
                data-testid={`profile-ai-key-${prov.id}`}
                onClick={() => openKeySheet(prov.id)}
                className="min-h-touch w-full flex items-center justify-between gap-2 px-3.5 bg-transparent border-0 border-b border-divider text-left text-base text-text cursor-pointer hover:bg-surface-muted"
              >
                <span>
                  {t(prov.labelKey)}
                  {prov.hintKey ? (
                    <span className="text-sm text-text-muted"> {t(prov.hintKey)}</span>
                  ) : null}
                </span>
                <span className="flex items-center gap-2">
                  {connectedKey ? (
                    <span className="flex items-center gap-1.5 text-sm text-text font-medium">
                      <span
                        aria-hidden="true"
                        className="w-2 h-2 rounded-full bg-success inline-block"
                      />
                      <span>{t('profile.connectedLast4', { last4: connectedKey.last4 })}</span>
                    </span>
                  ) : (
                    <span className="text-sm font-semibold text-ink">
                      {t('profile.addKeyAction')}
                    </span>
                  )}
                  <ChevronRight size={16} strokeWidth={2} className="text-text-muted" aria-hidden="true" />
                </span>
              </button>
            );
          })}

          {availableModels.length > 0 && (
            <div className="min-h-touch flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 border-b border-divider">
              <label htmlFor={defaultModelSelectId} className="text-base font-medium text-text">
                {t('profile.defaultModelLabel')}
              </label>
              <select
                id={defaultModelSelectId}
                data-testid="profile-default-model-select"
                value={selectedCombinedModel}
                onChange={(e) => handleDefaultModelSelect(e.target.value)}
                className="min-h-touch px-3 rounded-md border border-border-strong bg-paper text-sm text-text max-w-full"
              >
                {availableModels.map((m) => (
                  <option key={`${m.provider}::${m.id}`} value={`${m.provider}::${m.id}`}>
                    {m.name} ({m.provider})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="min-h-touch flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-base">
            <div className="flex flex-col gap-0.5 flex-1 min-w-[200px]">
              <span>{t('profile.youtubeChannel')}</span>
              {user?.youtubeLinked && user.youtubeChannelTitle && (
                <span className="text-xs font-medium text-text">{user.youtubeChannelTitle}</span>
              )}
              <span className="text-xs text-text-muted leading-snug">
                {t('profile.youtubeChannelHint')}
              </span>
              {youtubeNotice && (
                <span role="status" data-testid="profile-youtube-notice" className="text-xs text-ink font-medium">
                  {youtubeNotice}
                </span>
              )}
              {youtubeError && (
                <span role="alert" data-testid="profile-youtube-error" className="text-xs text-danger">
                  {youtubeError}
                </span>
              )}
            </div>

            {user?.youtubeLinked ? (
              <div className="flex items-center gap-2">
                <span className="flex items-center gap-1.5 text-sm text-text font-medium">
                  <span aria-hidden="true" className="w-2 h-2 rounded-full bg-success inline-block" />
                  <span>{t('profile.connected')}</span>
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  data-testid="profile-disconnect-youtube-btn"
                  disabled={youtubeBusy}
                  onClick={() => void handleDisconnectYouTube()}
                >
                  {t('profile.disconnectYoutube')}
                </Button>
              </div>
            ) : (
              <button
                type="button"
                data-testid="profile-connect-youtube-btn"
                disabled={!user || youtubeBusy}
                onClick={() => void handleConnectYouTube()}
                className="min-h-touch px-3 rounded-lg bg-transparent border-0 text-sm font-semibold text-ink cursor-pointer hover:bg-surface-muted disabled:opacity-50 inline-flex items-center gap-1"
              >
                <span>{t('profile.connectYoutube')}</span>
                <ChevronRight size={16} strokeWidth={2} className="text-text-muted" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
        </section>
      )}

      {/* Registro d'uso AI (F-47, NF-12) */}
      {user && !isGuest && (
        <section aria-labelledby="group-ai-usage" className="flex flex-col gap-1.5">
          <h2
            id="group-ai-usage"
            className="m-0 text-sm font-semibold uppercase tracking-[0.08em] text-text-muted"
          >
            {t('profile.aiUsageGroup')}
          </h2>
          <div
            data-testid="profile-ai-usage-card"
            className="p-3.5 bg-surface border border-border rounded-lg flex flex-col gap-2"
          >
            {aiUsage && aiUsage.totalRequests > 0 ? (
              <>
                <span className="text-sm font-medium text-text">
                  {t('profile.aiUsageSummary', {
                    requests: String(aiUsage.totalRequests),
                    inputTokens: String(aiUsage.totalInputTokens),
                    outputTokens: String(aiUsage.totalOutputTokens),
                  })}
                </span>
                <div className="flex flex-col gap-1">
                  {aiUsage.byModel.map((item) => (
                    <div
                      key={`${item.provider}-${item.model}`}
                      className="flex justify-between text-xs text-text-muted"
                    >
                      <span>
                        {item.model} ({item.provider})
                      </span>
                      <span>
                        {item.requestCount} · {item.inputTokens + item.outputTokens} tok
                      </span>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <span className="text-sm text-text-muted">{t('profile.aiUsageEmpty')}</span>
            )}
          </div>
        </section>
      )}

      {!isGuest && (
        <section aria-labelledby="group-reminders" className="flex flex-col gap-1.5">
        <h2
          id="group-reminders"
          className="m-0 text-sm font-semibold uppercase tracking-[0.08em] text-text-muted"
        >
          {t('profile.remindersGroup')}
        </h2>
        <div className="bg-surface border border-border rounded-lg">
          <SwitchRow
            label={t('profile.pushReminderLabel')}
            checked={pushReminder}
            onCheckedChange={(checked) => handleReminderChange('reminderPush', checked)}
            hasBottomDivider
          />
          <SwitchRow
            label={t('profile.emailReminderLabel')}
            checked={emailReminder}
            onCheckedChange={(checked) => handleReminderChange('reminderEmail', checked)}
            hasBottomDivider
          />

          <div className="min-h-touch flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 border-b border-divider">
            <label htmlFor={reminderTimeInputId} className="text-base font-medium text-text">
              {t('profile.reminderTimeLabel')}
            </label>
            <input
              id={reminderTimeInputId}
              data-testid="profile-reminder-time-input"
              type="time"
              value={reminderTime}
              onChange={(e) => handleReminderTimeChange(e.target.value)}
              className="min-h-touch min-w-[140px] px-3 rounded-md border border-border-strong bg-paper text-sm text-text"
            />
          </div>

          <div className="min-h-touch flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 border-b border-divider">
            <label htmlFor={timezoneSelectId} className="text-base font-medium text-text">
              {t('profile.timezoneLabel')}
            </label>
            <select
              id={timezoneSelectId}
              data-testid="profile-timezone-select"
              value={timezone}
              onChange={(e) => handleTimezoneChange(e.target.value)}
              className="min-h-touch min-w-[150px] px-3 rounded-md border border-border-strong bg-paper text-sm text-text"
            >
              {(TIMEZONE_OPTIONS.includes(timezone)
                ? TIMEZONE_OPTIONS
                : [timezone, ...TIMEZONE_OPTIONS]
              ).map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </div>

          <div className="min-h-touch flex flex-wrap items-center justify-between gap-2 px-3.5 py-2">
            <label htmlFor={retentionSelectId} className="text-base font-medium text-text">
              {t('profile.desiredRetentionLabel')}
            </label>
            <select
              id={retentionSelectId}
              data-testid="profile-desired-retention-select"
              value={desiredRetention}
              onChange={(e) => handleRetentionChange(e.target.value)}
              className="min-h-touch min-w-[150px] px-3 rounded-md border border-border-strong bg-paper text-sm text-text"
            >
              {RETENTION_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>
        </section>
      )}

      <section aria-labelledby="group-account" className="flex flex-col gap-1.5">
        <h2
          id="group-account"
          className="m-0 text-sm font-semibold uppercase tracking-[0.08em] text-text-muted"
        >
          {t('profile.accountGroup')}
        </h2>
        <div className="bg-surface border border-border rounded-lg flex flex-col">
          {user?.role === 'admin' && (
            <Link
              to="/admin"
              data-testid="profile-admin-link"
              className="min-h-touch flex items-center justify-between gap-2 px-3.5 border-b border-divider no-underline text-base font-semibold text-ink hover:bg-surface-muted"
            >
              <span className="flex items-center gap-2.5">
                <Shield size={18} strokeWidth={2} className="text-ink" aria-hidden="true" />
                <span>{t('profile.adminLink')}</span>
              </span>
              <ChevronRight size={16} strokeWidth={2} className="text-text-muted" aria-hidden="true" />
            </Link>
          )}

          {user && !isGuest && (
            <>
              <button
                type="button"
                onClick={() => void handleExport()}
                disabled={exporting}
                className="min-h-touch w-full flex items-center justify-between gap-2 px-3.5 bg-transparent border-0 border-b border-divider text-left text-base text-text cursor-pointer hover:bg-surface-muted"
              >
                <span className="flex items-center gap-2.5">
                  <Download size={18} strokeWidth={2} className="text-ink" aria-hidden="true" />
                  <span>{exporting ? t('profile.exportingData') : t('profile.exportData')}</span>
                </span>
                <ChevronRight size={16} strokeWidth={2} className="text-text-muted" aria-hidden="true" />
              </button>

              <button
                type="button"
                data-testid="profile-report-problem-button"
                onClick={() => {
                  setFeedbackError(null);
                  setFeedbackSentNotice(false);
                  setFeedbackOpen(true);
                }}
                className="min-h-touch w-full flex items-center justify-between gap-2 px-3.5 bg-transparent border-0 border-b border-divider text-left text-base text-text cursor-pointer hover:bg-surface-muted"
              >
                <span className="flex items-center gap-2.5">
                  <MessageSquareWarning size={18} strokeWidth={2} className="text-ink" aria-hidden="true" />
                  <span>{t('profile.reportProblem')}</span>
                </span>
                <ChevronRight size={16} strokeWidth={2} className="text-text-muted" aria-hidden="true" />
              </button>
            </>
          )}

          <Link
            to="/privacy"
            className="min-h-touch flex items-center justify-between gap-2 px-3.5 border-b border-divider no-underline text-base text-text hover:bg-surface-muted"
          >
            <span>{t('auth.privacyLink')}</span>
            <ChevronRight size={16} strokeWidth={2} className="text-text-muted" aria-hidden="true" />
          </Link>

          <Link
            to="/terms"
            className="min-h-touch flex items-center justify-between gap-2 px-3.5 border-b border-divider no-underline text-base text-text hover:bg-surface-muted"
          >
            <span>{t('auth.termsLink')}</span>
            <ChevronRight size={16} strokeWidth={2} className="text-text-muted" aria-hidden="true" />
          </Link>

          <Link
            to="/refund"
            data-testid="profile-refund-link"
            className={`min-h-touch flex items-center justify-between gap-2 px-3.5 no-underline text-base text-text hover:bg-surface-muted ${user ? 'border-b border-divider' : 'rounded-b-lg'}`}
          >
            <span>{t('auth.refundLink')}</span>
            <ChevronRight size={16} strokeWidth={2} className="text-text-muted" aria-hidden="true" />
          </Link>

          {user && (
            <>
              <button
                type="button"
                onClick={() => void handleLogout()}
                className={`min-h-touch w-full flex items-center justify-between gap-2 px-3.5 bg-transparent border-0 ${
                  isGuest ? 'rounded-b-lg' : 'border-b border-divider'
                } text-left text-base text-text cursor-pointer hover:bg-surface-muted`}
              >
                <span className="flex items-center gap-2.5">
                  <LogOut size={18} strokeWidth={2} className="text-ink" aria-hidden="true" />
                  <span>{isGuest ? t('demo.exitDemoButton') : t('profile.signOut')}</span>
                </span>
              </button>

              {!isGuest && (
                <button
                  type="button"
                  onClick={() => setDeleteConfirmOpen(true)}
                  className="min-h-touch w-full flex items-center gap-2.5 px-3.5 bg-transparent border-0 text-left text-base font-medium text-danger cursor-pointer hover:bg-surface-muted rounded-b-lg"
                >
                  <Trash2 size={18} strokeWidth={2} aria-hidden="true" />
                  <span>{t('profile.deleteAccount')}</span>
                </button>
              )}
            </>
          )}
        </div>
        {feedbackSentNotice && (
          <p
            role="status"
            data-testid="profile-feedback-sent-banner"
            className="m-0 p-3 rounded-lg bg-surface border border-border text-sm font-medium text-success"
          >
            {t('profile.feedbackSheet.sentSuccess')}
          </p>
        )}
      </section>

      {/* Foglio gestione chiave BYOK (F-40, NF-04) */}
      <BottomSheet
        open={activeKeyProvider !== null}
        onOpenChange={(open) => {
          if (!open) {
            setActiveKeyProvider(null);
            setKeyError(null);
          }
        }}
        title={t('profile.keySheetTitle', { provider: activeProviderTitle })}
        closeLabel={t('profile.deleteDialog.cancel')}
      >
        <form onSubmit={handleSaveKeySubmit} className="flex flex-col gap-3">
          <p className="m-0 text-xs text-text-muted leading-relaxed">
            {t('profile.keySheetDescription')}
          </p>

          {keyError && (
            <div
              role="alert"
              className="p-3 rounded-md border border-danger-border bg-surface text-danger text-sm"
            >
              {keyError}
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <label htmlFor={keyInputId} className="text-sm font-semibold text-text">
              {t('profile.keyInputLabel')}
            </label>
            <input
              id={keyInputId}
              data-testid="profile-api-key-input"
              type="password"
              autoComplete="off"
              required
              value={keyDraft}
              onChange={(e) => setKeyDraft(e.target.value)}
              placeholder={t('profile.keyInputPlaceholder')}
              className="min-h-touch h-12 px-3.5 rounded-lg border border-border-strong bg-paper text-base text-text"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {activeKeyProvider && keysByProvider[activeKeyProvider] ? (
              <Button
                type="button"
                variant="danger"
                disabled={savingKey}
                onClick={() => void handleRemoveKey()}
              >
                {t('profile.removeKey')}
              </Button>
            ) : (
              <span />
            )}

            <div className="flex gap-2 ml-auto">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setActiveKeyProvider(null)}
              >
                {t('profile.deleteDialog.cancel')}
              </Button>
              <Button
                type="submit"
                variant="primary"
                data-testid="profile-save-key-button"
                disabled={savingKey || !keyDraft.trim()}
              >
                {savingKey ? t('profile.verifyingKey') : t('profile.verifyAndSaveKey')}
              </Button>
            </div>
          </div>
        </form>
      </BottomSheet>

      <BottomSheet
        open={feedbackOpen}
        onOpenChange={setFeedbackOpen}
        title={t('profile.feedbackSheet.title')}
        closeLabel={t('profile.deleteDialog.cancel')}
      >
        <form onSubmit={(e) => void handleFeedbackSubmit(e)} className="flex flex-col gap-3.5">
          <p className="m-0 text-xs text-text-muted leading-relaxed">
            {t('profile.feedbackSheet.description')}
          </p>

          {feedbackError && (
            <div
              role="alert"
              className="p-3 rounded-md border border-danger-border bg-surface text-danger text-sm"
            >
              {feedbackError}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {(['bug', 'blocking', 'suggestion'] as const).map((cat) => (
              <Chip
                key={cat}
                data-testid={`feedback-category-${cat}`}
                active={feedbackCategory === cat}
                onClick={() => setFeedbackCategory(cat)}
              >
                {t(`profile.feedbackSheet.categories.${cat}`)}
              </Chip>
            ))}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={feedbackBodyId} className="text-sm font-semibold text-text">
              {t('profile.feedbackSheet.bodyLabel')}
            </label>
            <textarea
              id={feedbackBodyId}
              data-testid="feedback-body-input"
              rows={4}
              required
              maxLength={4000}
              value={feedbackBody}
              onChange={(e) => setFeedbackBody(e.target.value)}
              placeholder={t('profile.feedbackSheet.bodyPlaceholder')}
              className="p-3 rounded-lg border border-border-strong bg-paper text-sm text-text"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={feedbackScreenshotId} className="text-sm font-semibold text-text">
              {t('profile.feedbackSheet.screenshotLabel')}
            </label>
            <input
              id={feedbackScreenshotId}
              data-testid="feedback-screenshot-input"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleFeedbackFileChange}
              className="min-h-touch px-2.5 py-2 rounded-lg border border-border bg-paper text-xs text-text"
            />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" onClick={() => setFeedbackOpen(false)}>
              {t('profile.deleteDialog.cancel')}
            </Button>
            <Button
              type="submit"
              variant="primary"
              data-testid="feedback-submit-button"
              disabled={feedbackSending || !feedbackBody.trim()}
            >
              {feedbackSending
                ? t('states.loading')
                : t('profile.feedbackSheet.submitButton')}
            </Button>
          </div>
        </form>
      </BottomSheet>

      <BottomSheet
        open={deleteConfirmOpen}
        onOpenChange={setDeleteConfirmOpen}
        title={t('profile.deleteDialog.title')}
        closeLabel={t('profile.deleteDialog.cancel')}
      >
        <p className="m-0 text-base text-text-muted">{t('profile.deleteDialog.description')}</p>
        <div className="flex flex-col sidebar:flex-row gap-2.5 justify-end mt-2">
          <Button variant="secondary" onClick={() => setDeleteConfirmOpen(false)}>
            {t('profile.deleteDialog.cancel')}
          </Button>
          <Button
            variant="danger"
            disabled={deleting}
            onClick={() => void handleDeleteAccount()}
          >
            {t('profile.deleteDialog.confirm')}
          </Button>
        </div>
      </BottomSheet>
    </main>
  );
}
