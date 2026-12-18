import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  BookOpen,
  Clock,
  Layers,
  Loader2,
  Lock,
  Sparkles,
  UserPlus,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { Button } from '../components/ui/Button';
import { Logo } from '../components/ui/Logo';
import { LoadingState } from '../components/ui/ScreenStates';
import { type Locale, useI18n } from '../i18n/I18nProvider';
import { ApiError } from '../lib/api';
import { createSampleDocumentApi, LIBRARY_QUERY_KEY } from '../lib/libraryApi';
import { useOAuthProviders } from '../lib/oauthProviders';
import { STUDY_STATS_QUERY_KEY } from '../lib/studyApi';

/**
 * Rotta pubblica /demo (Modello C, Scelta 3A — F-67, ADR 0016):
 * - Supporta ?lang=en | ?lang=it anche nelle navigazioni SPA
 * - Nessuna creazione automatica su GET: solo 1 clic esplicito POST (anti-prefetch e anti-bot)
 * - Gestisce i 4 stati reali: demo disattivata, già ospite, già utente reale, anonimo.
 */
export default function DemoPage() {
  const { t, locale, setLocale } = useI18n();
  const { user, isLoading, enterGuestDemo, logout, refreshUser } = useAuth();
  const providers = useOAuthProviders();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const urlLang = searchParams.get('lang')?.trim().toLowerCase();
  useEffect(() => {
    if ((urlLang === 'it' || urlLang === 'en') && urlLang !== locale) {
      setLocale(urlLang);
    }
  }, [urlLang, locale, setLocale]);

  const handleToggleLocale = (next: Locale) => {
    setLocale(next);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('lang', next);
    setSearchParams(nextParams, { replace: true });
  };

  const handleLaunchDemo = async () => {
    if (submitting) {
      return;
    }
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const result = await enterGuestDemo(locale);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: STUDY_STATS_QUERY_KEY }),
      ]);
      navigate(`/read/${encodeURIComponent(result.sampleDocumentId)}`, { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage(t('states.errorDefault'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenSampleInAccount = async () => {
    if (submitting) {
      return;
    }
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const sampleDoc = await createSampleDocumentApi({
        locale,
        completeOnboarding: false,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: STUDY_STATS_QUERY_KEY }),
        refreshUser(),
      ]);
      navigate(`/read/${encodeURIComponent(sampleDoc.id)}`, { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage(t('onboarding.sampleErrorFallback'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleGuestToRegister = async () => {
    if (submitting) {
      return;
    }
    setSubmitting(true);
    try {
      await logout({ redirectTo: '/register' });
      navigate('/register', { replace: true, state: null });
    } finally {
      setSubmitting(false);
    }
  };

  if (isLoading) {
    return (
      <main className="min-h-dvh bg-paper text-text flex items-center justify-center p-6">
        <div className="w-full max-w-[460px]">
          <LoadingState />
        </div>
      </main>
    );
  }

  return (
    <div
      data-testid="demo-page-root"
      className="min-h-dvh bg-paper text-text flex flex-col max-w-[780px] mx-auto px-5 sm:px-8 pt-5 pb-10 box-border gap-6"
    >
      <header className="min-h-touch flex items-center justify-between gap-3">
        <Logo size={30} showWordmark />
        <div
          role="group"
          aria-label={t('profile.uiLanguageLabel')}
          className="inline-flex items-center gap-1 p-1 rounded-lg bg-surface-muted border border-border"
        >
          {(['it', 'en'] as const).map((code) => (
            <button
              key={code}
              type="button"
              data-testid={`demo-lang-${code}`}
              aria-pressed={locale === code}
              onClick={() => handleToggleLocale(code)}
              className={`min-h-touch min-w-touch px-2.5 rounded-md border-0 text-xs font-semibold uppercase cursor-pointer transition-colors ${
                locale === code
                  ? 'bg-surface text-ink shadow-raised'
                  : 'bg-transparent text-text-muted hover:text-text'
              }`}
            >
              {code}
            </button>
          ))}
        </div>
      </header>

      <main className="flex-grow flex flex-col justify-center gap-6">
        {user && !user.isGuest ? (
          <section
            data-testid="demo-already-signed-in"
            className="bg-surface border border-border rounded-2xl p-6 sm:p-8 shadow-card flex flex-col gap-4"
          >
            <h1 className="m-0 font-reading text-2xl sm:text-3xl font-bold text-text">
              {t('demo.alreadySignedInTitle', {
                name: user.displayName || user.email,
              })}
            </h1>
            <p className="m-0 text-base text-text-muted leading-relaxed">
              {t('demo.alreadySignedInDesc')}
            </p>
            {errorMessage && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-paper border border-danger-border text-danger text-base-sm"
              >
                {errorMessage}
              </div>
            )}
            <div className="flex flex-wrap gap-3 pt-1">
              <Button variant="primary" asChild className="min-h-[48px]">
                <Link to="/library" className="no-underline">
                  <span>{t('demo.goToLibraryButton')}</span>
                </Link>
              </Button>
              <Button
                type="button"
                variant="secondary"
                data-testid="demo-open-sample-in-account"
                disabled={submitting}
                onClick={() => void handleOpenSampleInAccount()}
                className="min-h-[48px]"
              >
                {submitting ? (
                  <Loader2 size={17} strokeWidth={2} className="animate-spin" aria-hidden="true" />
                ) : (
                  <BookOpen size={17} strokeWidth={2} aria-hidden="true" />
                )}
                <span>{t('demo.openSampleInAccountButton')}</span>
              </Button>
            </div>
          </section>
        ) : user?.isGuest ? (
          <section
            data-testid="demo-already-guest"
            className="bg-surface border border-border rounded-2xl p-6 sm:p-8 shadow-card flex flex-col gap-4"
          >
            <span className="self-start inline-flex items-center gap-1.5 px-3 py-1 rounded-pill bg-amber-tint text-amber-text text-xs font-semibold">
              <Sparkles size={13} strokeWidth={2.2} aria-hidden="true" />
              <span>{t('demo.pageEyebrow')}</span>
            </span>
            <h1 className="m-0 font-reading text-2xl sm:text-3xl font-bold text-text">
              {t('demo.alreadyGuestTitle')}
            </h1>
            <p className="m-0 text-base text-text-muted leading-relaxed">
              {t('demo.alreadyGuestDesc')}
            </p>
            {errorMessage && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-paper border border-danger-border text-danger text-base-sm"
              >
                {errorMessage}
              </div>
            )}
            <div className="flex flex-wrap gap-3 pt-1">
              <button
                type="button"
                data-testid="demo-resume-btn"
                disabled={submitting}
                onClick={() => void handleOpenSampleInAccount()}
                className="min-h-[48px] px-5 rounded-lg border-0 text-base font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition-opacity disabled:opacity-65"
                style={{ backgroundColor: '#F2B544', color: '#1E2228' }}
              >
                {submitting ? (
                  <Loader2 size={18} strokeWidth={2.2} className="animate-spin" aria-hidden="true" />
                ) : (
                  <ArrowRight size={18} strokeWidth={2.2} aria-hidden="true" />
                )}
                <span>{t('demo.resumeDemoButton')}</span>
              </button>
              <Button
                type="button"
                variant="secondary"
                data-testid="demo-guest-register-btn"
                disabled={submitting}
                onClick={() => void handleGuestToRegister()}
                className="min-h-[48px]"
              >
                <UserPlus size={17} strokeWidth={2} aria-hidden="true" />
                <span>{t('demo.createFreeAccountButton')}</span>
              </Button>
            </div>
          </section>
        ) : !providers.guestDemoEnabled ? (
          <section
            data-testid="demo-disabled-state"
            className="bg-surface border border-border rounded-2xl p-6 sm:p-8 shadow-card flex flex-col gap-4"
          >
            <h1 className="m-0 font-reading text-2xl sm:text-3xl font-bold text-text">
              {t('demo.disabledTitle')}
            </h1>
            <p className="m-0 text-base text-text-muted leading-relaxed">
              {t('demo.disabledDesc')}
            </p>
            <div className="flex flex-wrap gap-3 pt-1">
              <Button variant="primary" asChild className="min-h-[48px]">
                <Link to="/register" className="no-underline">
                  <span>{t('demo.createFreeAccountButton')}</span>
                </Link>
              </Button>
              <Button variant="secondary" asChild className="min-h-[48px]">
                <Link to="/login" className="no-underline">
                  <span>{t('demo.signInLink')}</span>
                </Link>
              </Button>
            </div>
          </section>
        ) : (
          <section
            data-testid="demo-launch-card"
            className="bg-surface border border-border rounded-2xl p-6 sm:p-8 shadow-card flex flex-col gap-5"
          >
            <div className="flex flex-col gap-2">
              <span className="self-start inline-flex items-center gap-1.5 px-3 py-1 rounded-pill bg-ink-tint text-ink text-xs font-semibold">
                <Sparkles size={13} strokeWidth={2.2} aria-hidden="true" />
                <span>{t('demo.pageEyebrow')}</span>
              </span>
              <h1 className="m-0 font-reading text-3xl sm:text-4xl font-bold leading-tight tracking-tight text-text">
                {t('demo.pageTitle')}
              </h1>
              <p className="m-0 text-base sm:text-lg leading-relaxed text-text-muted">
                {t('demo.pageSubtitle')}
              </p>
            </div>

            {errorMessage && (
              <div
                role="alert"
                data-testid="demo-launch-error"
                className="p-3.5 rounded-xl bg-paper border border-danger-border text-danger text-base-sm"
              >
                {errorMessage}
              </div>
            )}

            <ul className="m-0 p-0 list-none flex flex-col gap-3">
              <li className="p-3.5 rounded-xl bg-paper border border-border flex items-start gap-3">
                <Clock size={18} strokeWidth={2} className="text-ink shrink-0 mt-0.5" aria-hidden="true" />
                <div className="flex flex-col gap-0.5">
                  <strong className="text-base-sm font-semibold text-text">
                    {t('demo.bulletPrivateTitle')}
                  </strong>
                  <span className="text-sm text-text-muted leading-snug">
                    {t('demo.bulletPrivateDesc')}
                  </span>
                </div>
              </li>

              <li className="p-3.5 rounded-xl bg-paper border border-border flex items-start gap-3">
                <Layers size={18} strokeWidth={2} className="text-ink shrink-0 mt-0.5" aria-hidden="true" />
                <div className="flex flex-col gap-0.5">
                  <strong className="text-base-sm font-semibold text-text">
                    {t('demo.bulletInteractiveTitle')}
                  </strong>
                  <span className="text-sm text-text-muted leading-snug">
                    {t('demo.bulletInteractiveDesc')}
                  </span>
                </div>
              </li>

              <li className="p-3.5 rounded-xl bg-paper border border-border flex items-start gap-3">
                <Lock size={18} strokeWidth={2} className="text-ink shrink-0 mt-0.5" aria-hidden="true" />
                <div className="flex flex-col gap-0.5">
                  <strong className="text-base-sm font-semibold text-text">
                    {t('demo.bulletLimitsTitle')}
                  </strong>
                  <span className="text-sm text-text-muted leading-snug">
                    {t('demo.bulletLimitsDesc')}
                  </span>
                </div>
              </li>
            </ul>

            <button
              type="button"
              data-testid="demo-launch-btn"
              disabled={submitting}
              onClick={() => void handleLaunchDemo()}
              className="min-h-[52px] w-full px-5 rounded-lg border-0 text-lg font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition-opacity disabled:opacity-65"
              style={{ backgroundColor: '#F2B544', color: '#1E2228' }}
            >
              {submitting ? (
                <Loader2 size={20} strokeWidth={2.2} className="animate-spin" aria-hidden="true" />
              ) : (
                <ArrowRight size={20} strokeWidth={2.2} aria-hidden="true" />
              )}
              <span>{submitting ? t('demo.launchingButton') : t('demo.launchButton')}</span>
            </button>

            <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-base-sm text-text-muted">
              <Link
                to="/login"
                className="min-h-touch px-2 inline-flex items-center font-medium text-ink no-underline hover:underline"
              >
                {t('demo.signInLink')}
              </Link>
              <span aria-hidden="true">·</span>
              <Link
                to="/register"
                className="min-h-touch px-2 inline-flex items-center font-semibold text-ink no-underline hover:underline"
              >
                {t('demo.createAccountLink')}
              </Link>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
