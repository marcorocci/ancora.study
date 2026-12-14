import { CheckCircle2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { AuthLayout } from '../components/layout/AuthLayout';
import { Button } from '../components/ui/Button';
import { useI18n } from '../i18n/I18nProvider';
import { ApiError, apiFetch } from '../lib/api';

export function VerifyEmailPage() {
  const { t } = useI18n();
  const { user, refreshUser } = useAuth();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';

  const [status, setStatus] = useState<'loading' | 'success' | 'error'>(() =>
    token ? 'loading' : 'error'
  );
  const [errorDetail, setErrorDetail] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      return;
    }
    let active = true;
    void apiFetch<void>('/api/v1/auth/verify', {
      method: 'POST',
      json: { token },
    })
      .then(async () => {
        await refreshUser();
        if (active) {
          setStatus('success');
        }
      })
      .catch((err) => {
        if (active) {
          setStatus('error');
          setErrorDetail(err instanceof ApiError ? err.message : null);
        }
      });

    return () => {
      active = false;
    };
  }, [token, refreshUser]);

  return (
    <AuthLayout>
      <section className="bg-surface border border-border rounded-xl p-6 flex flex-col items-center text-center gap-3.5">
        {status === 'loading' && (
          <>
            <h1 className="m-0 text-2xl font-bold">{t('auth.verify.title')}</h1>
            <p className="m-0 text-base text-text-muted">{t('auth.verify.verifying')}</p>
          </>
        )}

        {status === 'success' && (
          <>
            <span className="w-touch h-touch rounded-lg bg-ink-tint text-success flex items-center justify-center">
              <CheckCircle2 size={24} strokeWidth={2} aria-hidden="true" />
            </span>
            <h1 className="m-0 text-2xl font-bold">{t('auth.verify.successTitle')}</h1>
            <p className="m-0 text-base text-text-muted">{t('auth.verify.successDescription')}</p>
            <Button variant="primary" asChild className="w-full">
              <Link
                to={user && !user.onboardingCompleted ? '/welcome' : '/library?openAdd=1'}
                data-testid="verify-email-next-cta"
                className="no-underline"
              >
                {user && !user.onboardingCompleted
                  ? t('auth.verify.startOnboarding')
                  : t('auth.verify.uploadFirst')}
              </Link>
            </Button>
          </>
        )}

        {status === 'error' && (
          <>
            <h1 className="m-0 text-2xl font-bold text-danger">{t('auth.verify.errorTitle')}</h1>
            <p className="m-0 text-base text-text-muted">
              {errorDetail ?? t('states.errorDefault')}
            </p>
            <Button variant="primary" asChild className="w-full">
              <Link to="/library" className="no-underline">
                {t('auth.verify.goToApp')}
              </Link>
            </Button>
          </>
        )}
      </section>
    </AuthLayout>
  );
}
