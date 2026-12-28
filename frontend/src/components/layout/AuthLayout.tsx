import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useI18n } from '../../i18n/I18nProvider';
import { Logo } from '../ui/Logo';

export function AuthLayout({ children }: { children: ReactNode }) {
  const { locale, setLocale, t } = useI18n();

  return (
    <div className="min-h-screen bg-paper text-text flex flex-col">
      <div className="w-full max-w-[400px] mx-auto flex-grow px-6 pt-10 pb-6 flex flex-col gap-6 box-border">
        <header className="flex flex-col items-center gap-2 text-center">
          <Logo size={56} showWordmark={false} />
          <span className="font-reading text-6xl font-semibold text-ink tracking-tight">
            {t('app.name')}
          </span>
          <span className="text-md text-text-muted">{t('app.tagline')}</span>
        </header>

        <main className="flex flex-col gap-5 flex-grow">{children}</main>

        <footer className="pt-2 border-t border-divider flex flex-wrap items-center justify-center gap-2 text-base-sm text-text-muted">
          <a
            href={locale === 'en' ? 'https://ancora.study/en/' : 'https://ancora.study/'}
            data-testid="auth-website-link"
            className="min-h-touch min-w-touch px-2 inline-flex items-center justify-center text-ink font-medium no-underline hover:underline"
          >
            {t('auth.websiteLink')}
          </a>
          <span aria-hidden="true">·</span>
          <Link
            to="/privacy"
            className="min-h-touch min-w-touch px-2 inline-flex items-center justify-center text-ink font-medium no-underline hover:underline"
          >
            {t('auth.privacyLink')}
          </Link>
          <span aria-hidden="true">·</span>
          <Link
            to="/terms"
            className="min-h-touch min-w-touch px-2 inline-flex items-center justify-center text-ink font-medium no-underline hover:underline"
          >
            {t('auth.termsLink')}
          </Link>
          <span aria-hidden="true">·</span>
          <Link
            to="/refund"
            data-testid="auth-refund-link"
            className="min-h-touch min-w-touch px-2 inline-flex items-center justify-center text-ink font-medium no-underline hover:underline"
          >
            {t('auth.refundLink')}
          </Link>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => setLocale(locale === 'it' ? 'en' : 'it')}
            className="min-h-touch min-w-touch px-2 inline-flex items-center justify-center bg-transparent border-0 text-ink font-semibold cursor-pointer hover:underline"
          >
            {locale === 'it' ? 'EN' : 'IT'}
          </button>
        </footer>
      </div>
    </div>
  );
}
