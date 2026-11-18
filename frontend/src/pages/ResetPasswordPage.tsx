import { CheckCircle2 } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { AuthLayout } from '../components/layout/AuthLayout';
import { Button } from '../components/ui/Button';
import { useI18n } from '../i18n/I18nProvider';
import { ApiError, apiFetch } from '../lib/api';

export function ResetPasswordPage() {
  const { t } = useI18n();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const passwordId = useId();

  const [newPassword, setNewPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(() =>
    token ? null : t('auth.reset.missingToken')
  );

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!token) {
      setErrorMessage(t('auth.reset.missingToken'));
      return;
    }
    setErrorMessage(null);
    setSubmitting(true);
    try {
      await apiFetch<void>('/api/v1/auth/password/reset', {
        method: 'POST',
        json: { token, newPassword },
      });
      setDone(true);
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

  if (done) {
    return (
      <AuthLayout>
        <section className="bg-surface border border-border rounded-xl p-6 flex flex-col items-center text-center gap-3.5">
          <span className="w-touch h-touch rounded-lg bg-ink-tint text-success flex items-center justify-center">
            <CheckCircle2 size={24} strokeWidth={2} aria-hidden="true" />
          </span>
          <h1 className="m-0 text-2xl font-bold">{t('auth.reset.successTitle')}</h1>
          <p className="m-0 text-base text-text-muted">{t('auth.reset.successDescription')}</p>
          <Button variant="primary" asChild className="w-full">
            <Link to="/login" className="no-underline">
              {t('auth.reset.goToLogin')}
            </Link>
          </Button>
        </section>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <form onSubmit={handleSubmit} className="flex flex-col gap-3.5" noValidate>
        <h1 className="m-0 text-2xl font-bold">{t('auth.reset.title')}</h1>

        {errorMessage && (
          <div
            role="alert"
            className="p-3 rounded-lg bg-surface border border-danger-border text-danger text-base-sm"
          >
            {errorMessage}
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <label htmlFor={passwordId} className="text-base-sm font-semibold text-text">
            {t('auth.newPasswordLabel')}
          </label>
          <input
            id={passwordId}
            type="password"
            autoComplete="new-password"
            required
            minLength={10}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder={t('auth.passwordPlaceholder')}
            className="min-h-touch h-12 px-3.5 border border-border-strong rounded-lg bg-surface text-lg text-text box-border outline-none focus:border-ink placeholder:text-text-muted"
          />
        </div>

        <Button
          type="submit"
          variant="primary"
          disabled={submitting || !token}
          className="min-h-[52px] text-lg"
        >
          {submitting ? t('auth.submitting') : t('auth.reset.submit')}
        </Button>

        <Link
          to="/login"
          className="min-h-touch inline-flex items-center justify-center text-base font-semibold text-ink no-underline hover:underline"
        >
          {t('auth.forgot.backToLogin')}
        </Link>
      </form>
    </AuthLayout>
  );
}
