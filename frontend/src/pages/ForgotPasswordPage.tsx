import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { AuthLayout } from '../components/layout/AuthLayout';
import { Button } from '../components/ui/Button';
import { useI18n } from '../i18n/I18nProvider';
import { ApiError, apiFetch } from '../lib/api';

export function ForgotPasswordPage() {
  const { t } = useI18n();
  const emailId = useId();

  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setErrorMessage(null);
    setSubmitting(true);
    try {
      await apiFetch<void>('/api/v1/auth/password/forgot', {
        method: 'POST',
        json: { email },
      });
      setSent(true);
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

  if (sent) {
    return (
      <AuthLayout>
        <section className="bg-surface border border-border rounded-xl p-6 flex flex-col gap-3.5">
          <h1 className="m-0 text-2xl font-bold">{t('auth.forgot.sentTitle')}</h1>
          <p className="m-0 text-base text-text-muted">
            {t('auth.forgot.sentDescription', { email })}
          </p>
          <Button variant="primary" asChild>
            <Link to="/login" className="no-underline">
              {t('auth.forgot.backToLogin')}
            </Link>
          </Button>
        </section>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <form onSubmit={handleSubmit} className="flex flex-col gap-3.5" noValidate>
        <h1 className="m-0 text-2xl font-bold">{t('auth.forgot.title')}</h1>
        <p className="m-0 text-base text-text-muted">{t('auth.forgot.description')}</p>

        {errorMessage && (
          <div
            role="alert"
            className="p-3 rounded-lg bg-surface border border-danger-border text-danger text-base-sm"
          >
            {errorMessage}
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <label htmlFor={emailId} className="text-base-sm font-semibold text-text">
            {t('auth.emailLabel')}
          </label>
          <input
            id={emailId}
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={t('auth.emailPlaceholder')}
            className="min-h-touch h-12 px-3.5 border border-border-strong rounded-lg bg-surface text-lg text-text box-border outline-none focus:border-ink placeholder:text-text-muted"
          />
        </div>

        <Button type="submit" variant="primary" disabled={submitting} className="min-h-[52px] text-lg">
          {submitting ? t('auth.submitting') : t('auth.forgot.submit')}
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
