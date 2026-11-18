import { ChevronRight, Download, LogOut, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { BottomSheet } from '../components/ui/BottomSheet';
import { Button } from '../components/ui/Button';
import { Chip } from '../components/ui/Chip';
import { SwitchRow } from '../components/ui/SwitchRow';
import { useI18n, type Locale } from '../i18n/I18nProvider';
import { apiFetch } from '../lib/api';
import { useTheme, type ThemePreference } from '../theme/ThemeProvider';

interface UserSettingsDto {
  reminderPush: boolean;
  reminderEmail: boolean;
}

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
  const { user, logout, deleteAccount, exportData } = useAuth();
  const navigate = useNavigate();

  const [pushReminder, setPushReminder] = useState(false);
  const [emailReminder, setEmailReminder] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!user) {
      return;
    }
    void apiFetch<UserSettingsDto>('/api/v1/settings')
      .then((s) => {
        setPushReminder(s.reminderPush);
        setEmailReminder(s.reminderEmail);
      })
      .catch(() => {
        // Mantiene i valori locali se offline
      });
  }, [user]);

  const handleLocaleChange = (nextLocale: Locale) => {
    setLocale(nextLocale);
    if (user) {
      void apiFetch('/api/v1/settings', {
        method: 'PUT',
        json: { locale: nextLocale },
      }).catch(() => {});
    }
  };

  const handleReminderChange = (field: 'reminderPush' | 'reminderEmail', checked: boolean) => {
    if (field === 'reminderPush') {
      setPushReminder(checked);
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

  const handleExport = async () => {
    setExporting(true);
    try {
      await exportData();
    } finally {
      setExporting(false);
    }
  };

  const handleLogout = async () => {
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

  const displayName = user?.displayName ?? t('profile.guestName');
  const subtitle = user?.email ?? t('profile.guestSubtitle');
  const avatarLetter = displayName.charAt(0).toUpperCase() || 'A';

  const docsUsed = user?.storageUsedBytes ?? 0;
  const docsQuota = user?.storageQuotaBytes ?? 2 * 1024 * 1024 * 1024;
  const docsPct = Math.min(100, Math.round((docsUsed / docsQuota) * 100));

  const mediaUsed = user?.videoUsedBytes ?? 0;
  const mediaQuota = user?.videoQuotaBytes ?? 5 * 1024 * 1024 * 1024;
  const mediaPct = Math.min(100, Math.round((mediaUsed / mediaQuota) * 100));

  const localeOptions: Array<{ value: Locale; label: string }> = [
    { value: 'it', label: t('profile.languageIt') },
    { value: 'en', label: t('profile.languageEn') },
  ];

  const themeOptions: Array<{ value: ThemePreference; label: string }> = [
    { value: 'system', label: t('profile.themeSystem') },
    { value: 'light', label: t('profile.themeLight') },
    { value: 'dark', label: t('profile.themeDark') },
  ];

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
          {user?.plan === 'pro' ? t('profile.proPlanBadge') : t('profile.freePlanBadge')}
        </span>
      </header>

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

      <section aria-labelledby="group-ai" className="flex flex-col gap-1.5">
        <h2
          id="group-ai"
          className="m-0 text-sm font-semibold uppercase tracking-[0.08em] text-text-muted"
        >
          {t('profile.aiConnectionsGroup')}
        </h2>
        <div className="bg-surface border border-border rounded-lg">
          <div className="min-h-touch flex items-center justify-between px-3.5 text-base border-b border-divider">
            <span>{t('profile.googleAccount')}</span>
            <span className="text-base-sm text-text-muted">
              {user?.googleLinked ? t('profile.connected') : t('profile.notConfigured')}
            </span>
          </div>
          <div className="min-h-touch flex items-center justify-between px-3.5 text-base border-b border-divider">
            <span>{t('profile.openRouter')}</span>
            <span className="text-base-sm text-text-muted">{t('profile.notConfigured')}</span>
          </div>
          <div className="min-h-touch flex items-center justify-between px-3.5 text-base border-b border-divider">
            <span>
              {t('profile.openAi')}{' '}
              <span className="text-sm text-text-muted">{t('profile.openAiHint')}</span>
            </span>
            <span className="text-base-sm text-text-muted">{t('profile.notConfigured')}</span>
          </div>
          <div className="min-h-touch flex items-center justify-between px-3.5 text-base">
            <span>{t('profile.youtubeChannel')}</span>
            <span className="text-base-sm text-text-muted">{t('profile.notConfigured')}</span>
          </div>
        </div>
      </section>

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
          />
        </div>
      </section>

      <section aria-labelledby="group-account" className="flex flex-col gap-1.5">
        <h2
          id="group-account"
          className="m-0 text-sm font-semibold uppercase tracking-[0.08em] text-text-muted"
        >
          {t('profile.accountGroup')}
        </h2>
        <div className="bg-surface border border-border rounded-lg flex flex-col">
          {user && (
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

          {user && (
            <>
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="min-h-touch w-full flex items-center justify-between gap-2 px-3.5 bg-transparent border-0 border-b border-divider text-left text-base text-text cursor-pointer hover:bg-surface-muted"
              >
                <span className="flex items-center gap-2.5">
                  <LogOut size={18} strokeWidth={2} className="text-ink" aria-hidden="true" />
                  <span>{t('profile.signOut')}</span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => setDeleteConfirmOpen(true)}
                className="min-h-touch w-full flex items-center gap-2.5 px-3.5 bg-transparent border-0 text-left text-base font-medium text-danger cursor-pointer hover:bg-surface-muted rounded-b-lg"
              >
                <Trash2 size={18} strokeWidth={2} aria-hidden="true" />
                <span>{t('profile.deleteAccount')}</span>
              </button>
            </>
          )}
        </div>
      </section>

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
