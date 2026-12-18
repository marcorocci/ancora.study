import { useId, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { SocialOAuthButtons } from '../components/auth/SocialOAuthButtons';
import { AuthLayout } from '../components/layout/AuthLayout';
import { Button } from '../components/ui/Button';
import { CheckboxField } from '../components/ui/CheckboxField';
import { useI18n } from '../i18n/I18nProvider';
import { ApiError } from '../lib/api';
import { useOAuthProviders } from '../lib/oauthProviders';

export function RegisterPage() {
  const { t, locale } = useI18n();
  const { register } = useAuth();
  const providers = useOAuthProviders();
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

  return (
    <AuthLayout>
      <h1 className="m-0 text-2xl font-bold text-text">{t('auth.register.title')}</h1>

      {providers.guestDemoEnabled && (
        <div
          data-testid="auth-demo-callout"
          className="px-3.5 py-2.5 rounded-lg bg-surface-muted border border-border flex flex-wrap items-center justify-between gap-2 text-base-sm"
        >
          <span className="text-text-muted">{t('demo.authCalloutPrefix')}</span>
          <Link
            to="/demo"
            data-testid="auth-demo-callout-link"
            className="min-h-touch px-2 -my-1 inline-flex items-center font-semibold text-ink no-underline hover:underline"
          >
            {t('demo.authCalloutLink')}
          </Link>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="p-3 rounded-lg bg-surface border border-danger-border text-danger text-base-sm"
        >
          {errorMessage}
        </div>
      )}

      <SocialOAuthButtons locale={locale} providers={providers} />

      <form onSubmit={handleSubmit} className="flex flex-col gap-3.5" noValidate>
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
