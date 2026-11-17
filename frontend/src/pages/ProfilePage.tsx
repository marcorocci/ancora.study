import { useState } from 'react';
import { Chip } from '../components/ui/Chip';
import { SwitchRow } from '../components/ui/SwitchRow';
import { useI18n, type Locale } from '../i18n/I18nProvider';
import { useTheme, type ThemePreference } from '../theme/ThemeProvider';

export function ProfilePage() {
  const { locale, setLocale, t } = useI18n();
  const { preference, setPreference } = useTheme();
  const [pushReminder, setPushReminder] = useState(false);
  const [emailReminder, setEmailReminder] = useState(false);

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
          A
        </span>
        <div className="flex-grow min-w-0 flex flex-col gap-0.5">
          <h1 className="m-0 text-xl font-bold text-text">{t('profile.guestName')}</h1>
          <span className="text-base-sm text-text-muted">{t('profile.guestSubtitle')}</span>
        </div>
        <span className="px-2.5 py-1 bg-ink-tint text-ink rounded-pill text-sm font-semibold">
          {t('profile.freePlanBadge')}
        </span>
      </header>

      <section
        aria-label={t('profile.storageAriaLabel')}
        className="p-3.5 bg-surface border border-border rounded-lg flex flex-col gap-2.5"
      >
        <div className="flex flex-col gap-1.5">
          <div className="flex justify-between text-base-sm">
            <span>{t('profile.storageDocs')}</span>
            <span className="text-text-muted">{t('profile.storageDocsValue')}</span>
          </div>
          <div className="h-1.5 rounded-pill bg-divider overflow-hidden">
            <div className="w-0 h-1.5 rounded-pill bg-ink-solid" />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex justify-between text-base-sm">
            <span>{t('profile.storageMedia')}</span>
            <span className="text-text-muted">{t('profile.storageMediaValue')}</span>
          </div>
          <div className="h-1.5 rounded-pill bg-divider overflow-hidden">
            <div className="w-0 h-1.5 rounded-pill bg-ink-solid" />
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
                  onClick={() => setLocale(option.value)}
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
            onCheckedChange={setPushReminder}
            hasBottomDivider
          />
          <SwitchRow
            label={t('profile.emailReminderLabel')}
            checked={emailReminder}
            onCheckedChange={setEmailReminder}
          />
        </div>
      </section>
    </main>
  );
}
