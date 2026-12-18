import { useI18n, type Locale } from '../../i18n/I18nProvider';
import { type OAuthProvidersStatus, useOAuthProviders } from '../../lib/oauthProviders';
import { Button } from '../ui/Button';

export function SocialOAuthButtons({
  locale,
  providers: provided,
}: {
  locale: Locale;
  providers?: OAuthProvidersStatus;
}) {
  const { t } = useI18n();
  const fetched = useOAuthProviders(provided === undefined);
  const providers = provided ?? fetched;

  if (!providers.google && !providers.github) {
    return null;
  }

  return (
    <>
      <div className="flex flex-col gap-2.5" data-testid="oauth-providers-group">
        {providers.google && (
          <Button variant="secondary" asChild className="min-h-[52px] text-md">
            <a
              href={`/api/v1/auth/google?locale=${locale}`}
              data-testid="oauth-google-btn"
              className="no-underline"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.7v3h3.9c2.3-2.1 3.5-5.2 3.5-8.9z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3a7.2 7.2 0 0 1-10.7-3.8H1.4v3.1A12 12 0 0 0 12 24z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.4 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.4a12 12 0 0 0 0 10.8l4-3.1z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.8c1.8 0 3.4.6 4.6 1.8l3.5-3.5A12 12 0 0 0 1.4 6.6l4 3.1A7.2 7.2 0 0 1 12 4.8z"
                />
              </svg>
              <span>{t('auth.continueWithGoogle')}</span>
            </a>
          </Button>
        )}

        {providers.github && (
          <Button variant="secondary" asChild className="min-h-[52px] text-md">
            <a
              href={`/api/v1/auth/github?locale=${locale}`}
              data-testid="oauth-github-btn"
              className="no-underline"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M12 .5a12 12 0 0 0-3.8 23.4c.6.1.8-.3.8-.6v-2c-3.3.7-4-1.6-4-1.6-.6-1.4-1.3-1.8-1.3-1.8-1.1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1.1 1.8 2.8 1.3 3.5 1 .1-.8.4-1.3.8-1.6-2.7-.3-5.5-1.3-5.5-5.9 0-1.3.5-2.4 1.2-3.2-.1-.3-.5-1.5.1-3.2 0 0 1-.3 3.3 1.2a11.5 11.5 0 0 1 6 0c2.3-1.5 3.3-1.2 3.3-1.2.6 1.7.2 2.9.1 3.2.8.8 1.2 1.9 1.2 3.2 0 4.6-2.8 5.6-5.5 5.9.4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6A12 12 0 0 0 12 .5z" />
              </svg>
              <span>{t('auth.continueWithGitHub')}</span>
            </a>
          </Button>
        )}
      </div>

      <div className="flex items-center gap-3 text-text-muted text-base-sm">
        <span className="flex-grow h-px bg-border" />
        <span>{t('auth.orDivider')}</span>
        <span className="flex-grow h-px bg-border" />
      </div>
    </>
  );
}
