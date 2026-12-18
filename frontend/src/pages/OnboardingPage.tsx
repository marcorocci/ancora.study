import { useQueryClient } from '@tanstack/react-query';
import {
  BookOpen,
  Download,
  Layers,
  Link2,
  Loader2,
  MailWarning,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import { type ChangeEvent, type DragEvent, useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { Logo } from '../components/ui/Logo';
import { useI18n } from '../i18n/I18nProvider';
import { completeOnboardingApi } from '../lib/adminAndFeedbackApi';
import { ApiError, apiFetch } from '../lib/api';
import { fetchBillingStatusApi } from '../lib/billingApi';
import { createSampleDocumentApi, LIBRARY_QUERY_KEY } from '../lib/libraryApi';
import { setPendingUploadFiles } from '../lib/pendingUploadHandoff';
import { STUDY_STATS_QUERY_KEY } from '../lib/studyApi';
import { FILE_ACCEPT } from '../lib/uploadFormats';

function extractGreetingName(displayName: string | null | undefined): string | null {
  if (!displayName) {
    return null;
  }
  const trimmed = displayName.trim();
  if (!trimmed) {
    return null;
  }
  const firstToken = trimmed.split(/\s+/)[0] ?? '';
  if (!firstToken) {
    return null;
  }
  return firstToken.length > 28 ? `${firstToken.slice(0, 27)}…` : firstToken;
}

/**
 * Benvenuto editoriale a schermata unica nel percorso reale (F-62, F-64, F-66, ADR 0014):
 * - Testata con marchio Ancora, saluto personale e promessa in 1 riga
 * - Azioni immediate: drag & drop / selettore file reale (iOS PWA safe), link YouTube e
 *   guida PDF di esempio interattiva pronta in 1 clic (/read/:id, apribile anche prima della verifica email)
 * - Anteprima viva dei 3 momenti del metodo Ancora + 3 rassicurazioni (incluso stato crediti AI di prova)
 */
export default function OnboardingPage() {
  const { t, locale } = useI18n();
  const { user, refreshUser } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [finishing, setFinishing] = useState(false);
  const [sampleLoading, setSampleLoading] = useState(false);
  const [sampleError, setSampleError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [trialAiReady, setTrialAiReady] = useState(false);
  const [resendState, setResendState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [resendError, setResendError] = useState<string | null>(null);

  const isEmailVerified = user?.emailVerified ?? true;
  const busy = finishing || sampleLoading;
  const greetingName = extractGreetingName(user?.displayName);

  useEffect(() => {
    if (!isEmailVerified) {
      setTrialAiReady(false);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5_000);
    let cancelled = false;

    fetchBillingStatusApi()
      .then((status) => {
        if (cancelled) {
          return;
        }
        const ready =
          status?.trialBudget?.enabled === true && status?.trialBudget?.status === 'available';
        setTrialAiReady(ready);
      })
      .catch(() => {
        // Non bloccante: se offline, lento o mockato in test mostra il testo generico
      })
      .finally(() => {
        window.clearTimeout(timer);
      });

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [isEmailVerified]);

  const finishOnboarding = async (targetHref = '/library') => {
    setFinishing(true);
    try {
      await completeOnboardingApi();
      await refreshUser();
    } catch {
      // Mantiene navigazione fluida anche se la rete cade
    } finally {
      setFinishing(false);
      navigate(targetHref, { replace: true });
    }
  };

  const handoffFilesToLibrary = (files: File[]) => {
    if (files.length === 0 || !isEmailVerified || busy) {
      return;
    }
    setPendingUploadFiles(files);
    void finishOnboarding('/library');
  };

  const handleFileChosen = (e: ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) {
      return;
    }
    const chosen = Array.from(fileList);
    e.target.value = '';
    handoffFilesToLibrary(chosen);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!isEmailVerified || busy) {
      return;
    }
    if (!dragActive) {
      setDragActive(true);
    }
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) {
      return;
    }
    setDragActive(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    if (!isEmailVerified || busy) {
      return;
    }
    const dropped = Array.from(e.dataTransfer?.files ?? []);
    handoffFilesToLibrary(dropped);
  };

  const handleOpenSampleGuide = async () => {
    if (busy) {
      return;
    }
    setSampleLoading(true);
    setSampleError(null);
    try {
      const sampleDoc = await createSampleDocumentApi({
        locale,
        completeOnboarding: true,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: STUDY_STATS_QUERY_KEY }),
        refreshUser(),
      ]);
      navigate(`/read/${encodeURIComponent(sampleDoc.id)}`, { replace: true });
    } catch (err) {
      setSampleError(err instanceof ApiError ? err.message : t('onboarding.sampleErrorFallback'));
    } finally {
      setSampleLoading(false);
    }
  };

  const handleResendVerification = async () => {
    if (resendState === 'sending' || resendState === 'sent') {
      return;
    }
    setResendState('sending');
    setResendError(null);
    try {
      await apiFetch<void>('/api/v1/auth/verify/resend', { method: 'POST' });
      setResendState('sent');
    } catch (err) {
      setResendState('error');
      setResendError(err instanceof ApiError ? err.message : t('states.errorDefault'));
    }
  };

  if (user?.isGuest) {
    return <Navigate to="/library" replace />;
  }

  return (
    <div
      data-testid="onboarding-root"
      className="min-h-screen bg-paper text-text flex flex-col max-w-[920px] mx-auto px-5 sm:px-8 pt-5 pb-10 box-border gap-6"
    >
      {/* Testata di marca + uscita sobria verso la Libreria */}
      <header className="min-h-touch flex flex-wrap items-center justify-between gap-3">
        <Logo size={30} showWordmark />
        <button
          type="button"
          data-testid="onboarding-skip-button"
          disabled={busy}
          onClick={() => void finishOnboarding('/library')}
          className="min-h-touch min-w-touch px-3 rounded-lg bg-transparent border-0 text-base-sm font-semibold text-ink cursor-pointer hover:underline disabled:opacity-60"
        >
          {t('onboarding.skip')}
        </button>
      </header>

      {/* Benvenuto personale + promessa di prodotto */}
      <section className="flex flex-col gap-2 max-w-[680px]">
        <h1
          data-testid="onboarding-welcome-heading"
          className="m-0 font-reading text-3xl sm:text-4xl font-bold leading-tight tracking-tight text-text"
        >
          {greetingName
            ? t('onboarding.welcomeNamed', { name: greetingName })
            : t('onboarding.welcomeGeneric')}
        </h1>
        <p className="m-0 text-base sm:text-lg leading-relaxed text-text-muted">
          {t('onboarding.promise')}
        </p>
      </section>

      {/* Corpo editoriale: 2 colonne su desktop (>= 1024px), 1 colonna compatta su mobile */}
      <main className="grid grid-cols-1 sidebar:grid-cols-12 gap-6 items-start flex-grow">
        {/* Colonna sinistra: azioni immediate */}
        <section
          aria-labelledby="onboarding-actions-heading"
          className="sidebar:col-span-7 bg-surface border border-border rounded-2xl p-5 sm:p-6 shadow-card flex flex-col gap-4"
        >
          <h2 id="onboarding-actions-heading" className="m-0 text-lg font-semibold text-text">
            {t('onboarding.actionCardTitle')}
          </h2>

          {!isEmailVerified && (
            <div
              role="alert"
              data-testid="onboarding-unverified-alert"
              className="flex flex-col gap-2.5 p-3.5 rounded-xl bg-amber-tint text-amber-text border border-border text-base-sm"
            >
              <div className="flex items-start gap-2.5 font-medium">
                <MailWarning
                  size={18}
                  strokeWidth={2}
                  className="shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>{t('onboarding.unverifiedNotice')}</span>
              </div>
              {resendError && <span className="text-danger">{resendError}</span>}
              <button
                type="button"
                data-testid="onboarding-resend-email-btn"
                disabled={resendState === 'sending' || resendState === 'sent'}
                onClick={() => void handleResendVerification()}
                className="min-h-touch px-3.5 self-start rounded-lg bg-surface text-ink border border-border-strong text-base-sm font-semibold cursor-pointer disabled:opacity-60"
              >
                {resendState === 'sent' ? t('states.resendEmailSent') : t('states.resendEmail')}
              </button>
            </div>
          )}

          {sampleError && (
            <div
              role="alert"
              data-testid="onboarding-sample-error"
              className="p-3 rounded-lg bg-surface border border-danger-border text-danger text-base-sm"
            >
              {sampleError}
            </div>
          )}

          {/* Area drag & drop + selettore file reale (iOS PWA safe) */}
          <div
            data-testid="onboarding-dropzone"
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className={`rounded-xl border-2 border-dashed p-4 sm:p-5 flex flex-col gap-3.5 transition-colors ${
              dragActive
                ? 'border-ink bg-ink-tint'
                : 'border-border-strong bg-paper'
            }`}
          >
            <div className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className="w-10 h-10 rounded-xl bg-ink-tint text-ink inline-flex items-center justify-center shrink-0"
              >
                <Upload size={19} strokeWidth={2} />
              </span>
              <div className="flex flex-col gap-1 min-w-0">
                <p className="m-0 text-base font-semibold text-text">
                  {dragActive ? t('onboarding.dropzoneActive') : t('onboarding.dropzoneTitle')}
                </p>
                <p className="m-0 text-sm text-text-muted">{t('onboarding.formatsHint')}</p>
              </div>
            </div>

            {isEmailVerified ? (
              <label
                data-testid="onboarding-choose-file-button"
                className={`min-h-[48px] w-full px-4 rounded-lg bg-ink-solid text-on-ink border-0 text-base font-semibold inline-flex items-center justify-center gap-2 cursor-pointer text-center ${
                  busy ? 'opacity-60 pointer-events-none' : ''
                }`}
              >
                <input
                  type="file"
                  multiple
                  accept={FILE_ACCEPT}
                  disabled={busy}
                  onChange={handleFileChosen}
                  data-testid="onboarding-file-input"
                  className="sr-only"
                />
                <Upload size={17} strokeWidth={2.2} aria-hidden="true" />
                <span>{t('onboarding.chooseFile')}</span>
              </label>
            ) : (
              <button
                type="button"
                data-testid="onboarding-choose-file-button"
                disabled
                className="min-h-[48px] w-full px-4 rounded-lg bg-ink-solid text-on-ink border-0 text-base font-semibold inline-flex items-center justify-center gap-2 opacity-50 cursor-not-allowed"
              >
                <Upload size={17} strokeWidth={2.2} aria-hidden="true" />
                <span>{t('onboarding.chooseFile')}</span>
              </button>
            )}
          </div>

          <button
            type="button"
            data-testid="onboarding-youtube-button"
            disabled={busy}
            onClick={() => void finishOnboarding('/library?openAdd=1')}
            className="min-h-[48px] w-full px-4 rounded-lg bg-surface text-text border border-border-strong text-base font-semibold inline-flex items-center justify-center gap-2 cursor-pointer hover:bg-surface-muted transition-colors disabled:opacity-60"
          >
            <Link2 size={17} strokeWidth={2} aria-hidden="true" />
            <span>{t('onboarding.pasteYoutube')}</span>
          </button>

          {/* Guida di esempio interattiva in 1 clic (F-66) */}
          <div className="pt-3 border-t border-divider flex flex-col gap-2.5">
            <div className="flex flex-col gap-0.5">
              <span className="text-base-sm font-semibold text-text">
                {t('onboarding.orSampleLabel')}
              </span>
              <span className="text-sm text-text-muted leading-snug">
                {t('onboarding.trySampleHint')}
              </span>
            </div>
            <button
              type="button"
              data-testid="onboarding-sample-button"
              disabled={busy}
              onClick={() => void handleOpenSampleGuide()}
              className="min-h-[48px] w-full px-4 rounded-lg border-0 text-base font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition-opacity disabled:opacity-65"
              style={{ backgroundColor: '#F2B544', color: '#1E2228' }}
            >
              {sampleLoading ? (
                <Loader2 size={18} strokeWidth={2.2} className="animate-spin" aria-hidden="true" />
              ) : (
                <BookOpen size={18} strokeWidth={2.2} aria-hidden="true" />
              )}
              <span>
                {sampleLoading ? t('onboarding.trySampleLoading') : t('onboarding.trySampleButton')}
              </span>
            </button>
          </div>
        </section>

        {/* Colonna destra: anteprima viva del metodo Ancora + segnali di fiducia */}
        <aside
          aria-labelledby="onboarding-method-heading"
          className="sidebar:col-span-5 bg-surface border border-border rounded-2xl p-5 flex flex-col gap-4"
        >
          <h2
            id="onboarding-method-heading"
            className="m-0 text-xs font-semibold uppercase tracking-wide text-ink"
          >
            {t('onboarding.methodEyebrow')}
          </h2>

          <ol className="m-0 p-0 list-none flex flex-col gap-3.5">
            <li className="p-3.5 rounded-xl bg-paper border border-border flex flex-col gap-2">
              <span className="text-base-sm font-semibold text-text">
                {t('onboarding.methodStep1Title')}
              </span>
              <p className="m-0 text-sm text-text-muted leading-snug">
                {t('onboarding.methodStep1Desc')}
              </p>
              <p className="m-0 p-2.5 rounded-lg bg-surface border border-border font-reading text-sm leading-relaxed text-text">
                {t('onboarding.methodStep1QuotePrefix')}{' '}
                <mark className="bg-amber-tint text-amber-text px-1 rounded-xs font-medium">
                  {t('onboarding.methodStep1QuoteHighlight')}
                </mark>{' '}
                {t('onboarding.methodStep1QuoteSuffix')}
              </p>
            </li>

            <li className="p-3.5 rounded-xl bg-paper border border-border flex flex-col gap-2">
              <span className="text-base-sm font-semibold text-text">
                {t('onboarding.methodStep2Title')}
              </span>
              <p className="m-0 text-sm text-text-muted leading-snug">
                {t('onboarding.methodStep2Desc')}
              </p>
              <span className="self-start inline-flex items-center gap-1.5 px-2.5 py-1 rounded-pill bg-ink-tint text-ink text-xs font-semibold">
                <Sparkles size={13} strokeWidth={2.2} aria-hidden="true" />
                <span>{t('onboarding.methodStep2Badge')}</span>
              </span>
            </li>

            <li className="p-3.5 rounded-xl bg-paper border border-border flex flex-col gap-2">
              <span className="text-base-sm font-semibold text-text">
                {t('onboarding.methodStep3Title')}
              </span>
              <p className="m-0 text-sm text-text-muted leading-snug">
                {t('onboarding.methodStep3Desc')}
              </p>
              <span className="self-start inline-flex items-center gap-1.5 px-2.5 py-1 rounded-pill bg-surface border border-border text-text-muted text-xs font-medium">
                <Layers size={13} strokeWidth={2} aria-hidden="true" />
                <span>{t('onboarding.methodStep3CardLabel')}</span>
              </span>
            </li>
          </ol>

          <ul className="m-0 pt-3 border-t border-divider p-0 list-none flex flex-col gap-2.5 text-sm text-text-muted">
            <li className="flex items-center gap-2">
              <ShieldCheck size={16} strokeWidth={2} className="text-ink shrink-0" aria-hidden="true" />
              <span>{t('onboarding.trustPrivate')}</span>
            </li>
            <li className="flex items-center gap-2">
              <Download size={16} strokeWidth={2} className="text-ink shrink-0" aria-hidden="true" />
              <span>{t('onboarding.trustExport')}</span>
            </li>
            <li
              data-testid={trialAiReady ? 'onboarding-trial-badge' : 'onboarding-ai-note'}
              className={`flex items-center gap-2 ${trialAiReady ? 'text-ink font-semibold' : ''}`}
            >
              <Sparkles size={16} strokeWidth={2} className="text-ink shrink-0" aria-hidden="true" />
              <span>
                {trialAiReady ? t('onboarding.trustTrialReady') : t('onboarding.trustAiFlexible')}
              </span>
            </li>
          </ul>
        </aside>
      </main>
    </div>
  );
}
