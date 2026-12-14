import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAuth, type MeProfile } from '../auth/AuthProvider';
import { AuthLayout } from '../components/layout/AuthLayout';
import { Button } from '../components/ui/Button';
import { CheckboxField } from '../components/ui/CheckboxField';
import { useI18n } from '../i18n/I18nProvider';
import { ApiError, apiFetch } from '../lib/api';

interface PendingGoogleDto {
  pending: boolean;
  email: string | null;
  displayName: string | null;
}

export type SocialProvider = 'google' | 'github';

export function CompleteSocialPage({ provider = 'google' }: { provider?: SocialProvider }) {
  const { t, locale } = useI18n();
  const { refreshUser } = useAuth();
  const navigate = useNavigate();

  const [pendingInfo, setPendingInfo] = useState<PendingGoogleDto | null>(null);
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const providerLabel = provider === 'github' ? 'GitHub' : 'Google';

  useEffect(() => {
    void apiFetch<PendingGoogleDto>(`/api/v1/auth/${provider}/pending`)
      .then((res) => setPendingInfo(res))
      .catch(() => setPendingInfo({ pending: false, email: null, displayName: null }));
  }, [provider]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setErrorMessage(null);
    setSubmitting(true);
    try {
      await apiFetch<MeProfile>(`/api/v1/auth/${provider}/complete`, {
        method: 'POST',
        json: { ageConfirmed, termsAccepted, locale },
      });
      await refreshUser();
      navigate('/', { replace: true });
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

  if (pendingInfo && !pendingInfo.pending) {
    return (
      <AuthLayout>
        <div className="bg-surface border border-border rounded-xl p-5 flex flex-col gap-4">
          <h1 className="m-0 text-2xl font-bold">{t('auth.completeGoogle.title')}</h1>
          <p className="m-0 text-base text-text-muted">
            {t('auth.completeGoogle.expiredProvider', { provider: providerLabel })}
          </p>
          <Button variant="primary" asChild>
            <Link to="/login" className="no-underline">
              {t('auth.forgot.backToLogin')}
            </Link>
          </Button>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <h1 className="m-0 text-2xl font-bold">{t('auth.completeGoogle.title')}</h1>
        <p className="m-0 text-base text-text-muted">
          {t('auth.completeGoogle.description', { email: pendingInfo?.email ?? '' })}
        </p>

        {errorMessage && (
          <div
            role="alert"
            className="p-3 rounded-lg bg-surface border border-danger-border text-danger text-base-sm"
          >
            {errorMessage}
          </div>
        )}

        <div className="flex flex-col gap-1">
          <CheckboxField
            checked={ageConfirmed}
            onCheckedChange={setAgeConfirmed}
            label={t('auth.ageConsent')}
          />
          <CheckboxField
            checked={termsAccepted}
            onCheckedChange={setTermsAccepted}
            label={t('auth.termsConsent')}
          />
        </div>

        <Button type="submit" variant="primary" disabled={submitting} className="min-h-[52px] text-lg">
          {submitting ? t('auth.submitting') : t('auth.completeGoogle.submit')}
        </Button>
      </form>
    </AuthLayout>
  );
}

export function CompleteGooglePage() {
  return <CompleteSocialPage provider="google" />;
}
