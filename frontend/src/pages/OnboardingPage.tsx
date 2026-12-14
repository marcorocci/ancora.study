import { MailWarning, Play } from 'lucide-react';
import { type ChangeEvent, useState } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { useI18n } from '../i18n/I18nProvider';
import { completeOnboardingApi } from '../lib/adminAndFeedbackApi';
import { ApiError, apiFetch } from '../lib/api';
import { setPendingUploadFiles } from '../lib/pendingUploadHandoff';
import { FILE_ACCEPT } from '../lib/uploadFormats';

/**
 * Primo avvio guidato nel percorso reale (F-62, F-64, ADR 0013):
 * - Passo 1 operativo con vero selettore file (<input type="file" multiple> dentro <label>, compatibile iOS PWA)
 * - Se l'email non è ancora verificata (F-01), spiega il motivo e offre «Rinvia email»
 * - Link secondario «Prima mostrami come funziona» verso le 2 slide su sottolineature e flashcard
 */
export default function OnboardingPage() {
  const { t } = useI18n();
  const { user, refreshUser } = useAuth();
  const navigate = useNavigate();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [finishing, setFinishing] = useState(false);
  const [resendState, setResendState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [resendError, setResendError] = useState<string | null>(null);

  const isEmailVerified = user?.emailVerified ?? true;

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

  const handleFileChosen = (e: ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0 || !isEmailVerified || finishing) {
      return;
    }
    setPendingUploadFiles(Array.from(fileList));
    e.target.value = '';
    void finishOnboarding('/library');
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

  const title =
    step === 1
      ? t('onboarding.step1.title')
      : step === 2
        ? t('onboarding.step2.title')
        : t('onboarding.step3.title');

  const description =
    step === 1
      ? t('onboarding.step1.text')
      : step === 2
        ? t('onboarding.step2.text')
        : t('onboarding.step3.text');

  return (
    <div
      data-testid="onboarding-root"
      className="min-h-screen bg-paper text-text flex flex-col justify-between max-w-[440px] mx-auto px-6 pt-4 pb-8 box-border"
    >
      {/* Intestazione superiore: Passo X di 3 + Salta */}
      <header className="flex flex-col gap-1">
        <div className="min-h-touch flex items-center justify-between">
          <span
            data-testid="onboarding-step-indicator"
            className="text-sm text-text-muted font-medium"
          >
            {t('onboarding.stepOfThree', { step: String(step) })}
          </span>
          <button
            type="button"
            data-testid="onboarding-skip-button"
            disabled={finishing}
            onClick={() => void finishOnboarding('/library')}
            className="min-h-touch min-w-touch px-2 bg-transparent border-0 text-base-sm font-semibold text-ink cursor-pointer"
          >
            {t('onboarding.skip')}
          </button>
        </div>

        <div className="flex gap-1.5" aria-hidden="true">
          <span className="h-1 flex-grow rounded-xs bg-ink-solid" />
          <span
            className={`h-1 flex-grow rounded-xs ${step >= 2 ? 'bg-ink-solid' : 'bg-border'}`}
          />
          <span
            className={`h-1 flex-grow rounded-xs ${step >= 3 ? 'bg-ink-solid' : 'bg-border'}`}
          />
        </div>
      </header>

      {/* Illustrazione centrale specifica per ciascun passo */}
      <main className="flex-grow flex flex-col justify-center gap-7 py-6">
        <div className="flex items-center justify-center min-h-[200px]">
          {step === 1 && (
            <div aria-hidden="true" className="relative w-[220px] h-[220px]">
              <span
                className="absolute left-[20px] top-[30px] w-[110px] h-[160px] rounded-md block"
                style={{ backgroundColor: '#E7DCC8', transform: 'rotate(-8deg)' }}
              />
              <span
                className="absolute left-[90px] top-[20px] w-[110px] h-[160px] rounded-md flex items-center justify-center"
                style={{ backgroundColor: '#121417', transform: 'rotate(7deg)' }}
              >
                <Play size={34} fill="#FFFFFF" color="#FFFFFF" />
              </span>
              <span
                className="absolute left-[55px] top-[45px] w-[110px] h-[160px] rounded-md bg-ink-solid p-3 box-border flex items-end font-reading text-base-sm"
                style={{ color: '#F2B544' }}
              >
                {t('onboarding.step1.coverLabel')}
              </span>
            </div>
          )}

          {step === 2 && (
            <div
              aria-hidden="true"
              className="w-full max-w-[290px] p-5 bg-surface border border-border rounded-xl font-reading text-xl leading-relaxed text-text"
            >
              {t('onboarding.step2.quotePrefix')}{' '}
              <span
                className="rounded-xs px-1"
                style={{ backgroundColor: 'rgba(242,181,68,0.45)' }}
              >
                {t('onboarding.step2.quoteHighlight')}
              </span>{' '}
              {t('onboarding.step2.quoteSuffix')}
            </div>
          )}

          {step === 3 && (
            <div
              aria-hidden="true"
              className="w-full max-w-[270px] p-5 bg-surface border border-border rounded-xl shadow-card flex flex-col gap-3.5"
            >
              <span className="text-xs text-text-muted">{t('onboarding.step3.cardBadge')}</span>
              <span className="font-reading text-xl font-semibold leading-snug text-text">
                {t('onboarding.step3.cardQuestion')}
              </span>
              <span className="pt-3 border-t border-dashed border-border-strong text-base font-semibold text-ink">
                {t('onboarding.step3.cardAnswer')}
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-2.5">
          <h1 className="m-0 text-3xl font-bold leading-tight tracking-tight text-text">{title}</h1>
          <p className="m-0 text-lg leading-relaxed text-text-muted">{description}</p>
        </div>

        {step === 1 && !isEmailVerified && (
          <div
            role="alert"
            data-testid="onboarding-unverified-alert"
            className="flex flex-col gap-2.5 p-3.5 rounded-xl bg-amber-tint text-amber-text border border-border text-base-sm"
          >
            <div className="flex items-start gap-2.5 font-medium">
              <MailWarning size={18} strokeWidth={2} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span>{t('onboarding.step1.unverifiedNotice')}</span>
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
      </main>

      {/* Pulsanti inferiori >= 52px */}
      <footer className="flex flex-col gap-2.5">
        {step === 1 && (
          <>
            {isEmailVerified ? (
              <label
                data-testid="onboarding-choose-file-button"
                className={`min-h-[52px] w-full rounded-lg bg-ink-solid text-on-ink border-0 text-lg font-semibold inline-flex items-center justify-center cursor-pointer text-center ${
                  finishing ? 'opacity-60 pointer-events-none' : ''
                }`}
              >
                <input
                  type="file"
                  multiple
                  accept={FILE_ACCEPT}
                  disabled={finishing}
                  onChange={handleFileChosen}
                  data-testid="onboarding-file-input"
                  className="sr-only"
                />
                <span>{t('onboarding.step1.primary')}</span>
              </label>
            ) : (
              <button
                type="button"
                data-testid="onboarding-choose-file-button"
                disabled
                className="min-h-[52px] w-full rounded-lg bg-ink-solid text-on-ink border-0 text-lg font-semibold opacity-50 cursor-not-allowed"
              >
                {t('onboarding.step1.primary')}
              </button>
            )}

            <button
              type="button"
              data-testid="onboarding-youtube-button"
              disabled={finishing}
              onClick={() => void finishOnboarding('/library?openAdd=1')}
              className="min-h-[52px] w-full rounded-lg bg-surface text-text border border-border-strong text-base font-semibold cursor-pointer"
            >
              {t('onboarding.step1.secondaryYoutube')}
            </button>

            <button
              type="button"
              data-testid="onboarding-tour-button"
              disabled={finishing}
              onClick={() => setStep(2)}
              className="min-h-touch w-full rounded-lg bg-transparent text-ink border-0 text-base-sm font-semibold cursor-pointer hover:underline"
            >
              {t('onboarding.step1.showHowItWorks')}
            </button>
          </>
        )}

        {step === 2 && (
          <button
            type="button"
            data-testid="onboarding-next-button"
            onClick={() => setStep(3)}
            className="min-h-[52px] w-full rounded-lg bg-ink-solid text-on-ink border-0 text-lg font-semibold cursor-pointer"
          >
            {t('onboarding.step2.primary')}
          </button>
        )}

        {step === 3 && (
          <button
            type="button"
            data-testid="onboarding-finish-button"
            disabled={finishing}
            onClick={() => void finishOnboarding('/library')}
            className="min-h-[52px] w-full rounded-lg border-0 text-lg font-semibold cursor-pointer"
            style={{ backgroundColor: '#F2B544', color: '#1E2228' }}
          >
            {t('onboarding.step3.finish')}
          </button>
        )}
      </footer>
    </div>
  );
}
