import { useId, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { AuthLayout } from '../components/layout/AuthLayout';
import { Button } from '../components/ui/Button';
import { CheckboxField } from '../components/ui/CheckboxField';
import { useI18n } from '../i18n/I18nProvider';
import { ApiError } from '../lib/api';

export function RegisterPage() {
  const { t, locale } = useI18n();
  const { register } = useAuth();
  const navigate = useNavigate();

  const emailId = useId();
  const passwordId = useId();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setErrorMessage(null);
    setSubmitting(true);
    try {
      await register({
        email,
        password,
        ageConfirmed,
        termsAccepted,
        locale,
      });
      navigate('/library', { replace: true });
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

  const googleHref = `/api/v1/auth/google?ageConfirmed=${String(ageConfirmed)}&termsAccepted=${String(termsAccepted)}&locale=${locale}`;

  return (
    <AuthLayout>
      <form onSubmit={handleSubmit} className="flex flex-col gap-3.5" noValidate>
        <h1 className="m-0 text-2xl font-bold text-text">{t('auth.register.title')}</h1>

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

        <div className="flex flex-col gap-1.5">
          <label htmlFor={passwordId} className="text-base-sm font-semibold text-text">
            {t('auth.passwordLabel')}
          </label>
          <input
            id={passwordId}
            type="password"
            autoComplete="new-password"
            required
            minLength={10}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={t('auth.passwordPlaceholder')}
            className="min-h-touch h-12 px-3.5 border border-border-strong rounded-lg bg-surface text-lg text-text box-border outline-none focus:border-ink placeholder:text-text-muted"
          />
        </div>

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
          {submitting ? t('auth.submitting') : t('auth.register.submit')}
        </Button>
      </form>

      <div className="flex items-center gap-3 text-text-muted text-base-sm">
        <span className="flex-grow h-px bg-border" />
        <span>{t('auth.orDivider')}</span>
        <span className="flex-grow h-px bg-border" />
      </div>

      <Button variant="secondary" asChild className="min-h-[52px] text-md">
        <a href={googleHref} className="no-underline">
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="M12 12h6M3 12h3" />
          </svg>
          <span>{t('auth.continueWithGoogle')}</span>
        </a>
      </Button>

      <div className="mt-auto text-center text-base text-text-muted flex flex-wrap items-center justify-center gap-1">
        <span>{t('auth.register.alreadyHaveAccount')}</span>
        <Link
          to="/login"
          className="min-h-touch min-w-touch px-2 inline-flex items-center justify-center font-semibold text-ink no-underline hover:underline"
        >
          {t('auth.register.signInLink')}
        </Link>
      </div>
    </AuthLayout>
  );
}
