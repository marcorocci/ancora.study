import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Logo } from '../components/ui/Logo';
import { useI18n } from '../i18n/I18nProvider';

function LegalContainer({ title, children }: { title: string; children: ReactNode }) {
  const { t, locale, setLocale } = useI18n();

  return (
    <div className="min-h-screen bg-paper text-text">
      <div className="max-w-reading mx-auto px-5 py-6 sidebar:py-10 flex flex-col gap-6">
        <header className="flex items-center justify-between gap-3">
          <Link
            to="/register"
            className="min-h-touch min-w-touch px-3 rounded-lg inline-flex items-center gap-2 text-base font-semibold text-ink no-underline hover:bg-surface-muted"
          >
            <ArrowLeft size={18} strokeWidth={2} aria-hidden="true" />
            <span>{t('legal.backToApp')}</span>
          </Link>

          <Logo size={26} showWordmark />

          <button
            type="button"
            onClick={() => setLocale(locale === 'it' ? 'en' : 'it')}
            className="min-h-touch min-w-touch px-3 rounded-lg bg-surface border border-border text-base-sm font-semibold text-ink cursor-pointer"
          >
            {locale === 'it' ? 'EN' : 'IT'}
          </button>
        </header>

        <main className="bg-surface border border-border rounded-xl p-6 sidebar:p-8 flex flex-col gap-5">
          <div className="flex flex-col gap-1">
            <h1 className="m-0 font-reading text-4xl font-semibold text-text">{title}</h1>
            <span className="text-sm text-text-muted">{t('legal.lastUpdated')}</span>
          </div>
          {children}
        </main>
      </div>
    </div>
  );
}

export function PrivacyPage() {
  const { t } = useI18n();
  const sections = [
    { title: t('legal.privacy.dataHostedTitle'), body: t('legal.privacy.dataHostedBody') },
    {
      title: t('legal.privacy.audioTranscriptionTitle'),
      body: t('legal.privacy.audioTranscriptionBody'),
    },
    { title: t('legal.privacy.cookiesTitle'), body: t('legal.privacy.cookiesBody') },
    { title: t('legal.privacy.retentionTitle'), body: t('legal.privacy.retentionBody') },
    { title: t('legal.privacy.rightsTitle'), body: t('legal.privacy.rightsBody') },
  ];

  return (
    <LegalContainer title={t('legal.privacy.title')}>
      <p className="m-0 text-lg text-text leading-[1.6]">{t('legal.privacy.intro')}</p>
      {sections.map((section) => (
        <section key={section.title} className="flex flex-col gap-2">
          <h2 className="m-0 text-lg font-semibold text-text">{section.title}</h2>
          <p className="m-0 text-base text-text-muted leading-[1.6]">{section.body}</p>
        </section>
      ))}
    </LegalContainer>
  );
}

export function TermsPage() {
  const { t } = useI18n();
  const sections = [
    { title: t('legal.terms.ageTitle'), body: t('legal.terms.ageBody') },
    { title: t('legal.terms.contentTitle'), body: t('legal.terms.contentBody') },
    { title: t('legal.terms.byokTitle'), body: t('legal.terms.byokBody') },
    { title: t('legal.terms.takedownTitle'), body: t('legal.terms.takedownBody') },
  ];

  return (
    <LegalContainer title={t('legal.terms.title')}>
      <p className="m-0 text-lg text-text leading-[1.6]">{t('legal.terms.intro')}</p>
      {sections.map((section) => (
        <section key={section.title} className="flex flex-col gap-2">
          <h2 className="m-0 text-lg font-semibold text-text">{section.title}</h2>
          <p className="m-0 text-base text-text-muted leading-[1.6]">{section.body}</p>
        </section>
      ))}
    </LegalContainer>
  );
}
