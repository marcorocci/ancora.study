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

        <main className="bg-surface border border-border rounded-xl p-6 sidebar:p-8 flex flex-col gap-6">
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

/**
 * Informativa privacy completa conforme a GDPR e SPEC.md sez. "Aspetti legali e conservazione dei dati"
 * (NF-10, NF-11, NF-12, NF-13, NF-14, NF-40, NF-44).
 */
export function PrivacyPage() {
  const { t } = useI18n();
  const sections = [
    { title: t('legal.privacy.dataHostedTitle'), body: t('legal.privacy.dataHostedBody') },
    {
      title: t('legal.privacy.audioTranscriptionTitle'),
      body: t('legal.privacy.audioTranscriptionBody'),
    },
    {
      title: t('legal.privacy.offlineStorageTitle'),
      body: t('legal.privacy.offlineStorageBody'),
    },
    { title: t('legal.privacy.cookiesTitle'), body: t('legal.privacy.cookiesBody') },
    { title: t('legal.privacy.rightsTitle'), body: t('legal.privacy.rightsBody') },
  ];

  const providers = [
    {
      name: t('legal.privacy.providers.vps.name'),
      data: t('legal.privacy.providers.vps.data'),
      where: t('legal.privacy.providers.vps.where'),
    },
    {
      name: t('legal.privacy.providers.backup.name'),
      data: t('legal.privacy.providers.backup.data'),
      where: t('legal.privacy.providers.backup.where'),
    },
    {
      name: t('legal.privacy.providers.mailgun.name'),
      data: t('legal.privacy.providers.mailgun.data'),
      where: t('legal.privacy.providers.mailgun.where'),
    },
    {
      name: t('legal.privacy.providers.google.name'),
      data: t('legal.privacy.providers.google.data'),
      where: t('legal.privacy.providers.google.where'),
    },
    {
      name: t('legal.privacy.providers.github.name'),
      data: t('legal.privacy.providers.github.data'),
      where: t('legal.privacy.providers.github.where'),
    },
    {
      name: t('legal.privacy.providers.ai.name'),
      data: t('legal.privacy.providers.ai.data'),
      where: t('legal.privacy.providers.ai.where'),
    },
    {
      name: t('legal.privacy.providers.proAi.name'),
      data: t('legal.privacy.providers.proAi.data'),
      where: t('legal.privacy.providers.proAi.where'),
    },
    {
      name: t('legal.privacy.providers.paddle.name'),
      data: t('legal.privacy.providers.paddle.data'),
      where: t('legal.privacy.providers.paddle.where'),
    },
  ];

  const retentions = [
    {
      item: t('legal.privacy.retentionTable.active.item'),
      duration: t('legal.privacy.retentionTable.active.duration'),
    },
    {
      item: t('legal.privacy.retentionTable.deletedAccount.item'),
      duration: t('legal.privacy.retentionTable.deletedAccount.duration'),
    },
    {
      item: t('legal.privacy.retentionTable.deletedItems.item'),
      duration: t('legal.privacy.retentionTable.deletedItems.duration'),
    },
    {
      item: t('legal.privacy.retentionTable.inactiveFree.item'),
      duration: t('legal.privacy.retentionTable.inactiveFree.duration'),
    },
    {
      item: t('legal.privacy.retentionTable.logs.item'),
      duration: t('legal.privacy.retentionTable.logs.duration'),
    },
    {
      item: t('legal.privacy.retentionTable.aiUsage.item'),
      duration: t('legal.privacy.retentionTable.aiUsage.duration'),
    },
    {
      item: t('legal.privacy.retentionTable.reports.item'),
      duration: t('legal.privacy.retentionTable.reports.duration'),
    },
    {
      item: t('legal.privacy.retentionTable.tokens.item'),
      duration: t('legal.privacy.retentionTable.tokens.duration'),
    },
    {
      item: t('legal.privacy.retentionTable.trialHmac.item'),
      duration: t('legal.privacy.retentionTable.trialHmac.duration'),
    },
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

      <section className="flex flex-col gap-2.5">
        <h2 className="m-0 text-lg font-semibold text-text">
          {t('legal.privacy.providersTitle')}
        </h2>
        <div className="border border-border rounded-lg overflow-hidden">
          <table className="w-full table-fixed border-collapse text-sm break-words">
            <thead>
              <tr className="border-b border-divider bg-surface-muted text-xs uppercase text-text-muted">
                <th className="w-[30%] p-2.5 text-left">{t('legal.privacy.providersCols.provider')}</th>
                <th className="w-[42%] p-2.5 text-left">{t('legal.privacy.providersCols.data')}</th>
                <th className="w-[28%] p-2.5 text-left">{t('legal.privacy.providersCols.location')}</th>
              </tr>
            </thead>
            <tbody>
              {providers.map((p) => (
                <tr key={p.name} className="border-b border-divider last:border-b-0">
                  <td className="p-2.5 font-medium text-text">{p.name}</td>
                  <td className="p-2.5 text-text-muted">{p.data}</td>
                  <td className="p-2.5 text-text-muted">{p.where}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="flex flex-col gap-2.5">
        <h2 className="m-0 text-lg font-semibold text-text">{t('legal.privacy.retentionTitle')}</h2>
        <p className="m-0 text-base text-text-muted leading-[1.6]">
          {t('legal.privacy.retentionBody')}
        </p>
        <p
          data-testid="privacy-guest-demo-note"
          className="m-0 p-3 rounded-lg bg-surface-muted border border-border text-sm text-text leading-[1.6]"
        >
          {t('demo.privacyNote')}
        </p>
        <div className="border border-border rounded-lg overflow-hidden">
          <table className="w-full table-fixed border-collapse text-sm break-words">
            <thead>
              <tr className="border-b border-divider bg-surface-muted text-xs uppercase text-text-muted">
                <th className="w-[38%] p-2.5 text-left">{t('legal.privacy.retentionCols.data')}</th>
                <th className="w-[62%] p-2.5 text-left">{t('legal.privacy.retentionCols.period')}</th>
              </tr>
            </thead>
            <tbody>
              {retentions.map((r) => (
                <tr key={r.item} className="border-b border-divider last:border-b-0">
                  <td className="p-2.5 font-medium text-text">{r.item}</td>
                  <td className="p-2.5 text-text-muted">{r.duration}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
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
    { title: t('legal.terms.proTitle'), body: t('legal.terms.proBody') },
    {
      title: t('legal.terms.refundTitle'),
      body: t('legal.terms.refundBody'),
      refundLink: true,
    },
    { title: t('legal.terms.supportTitle'), body: t('legal.terms.supportBody') },
  ];

  return (
    <LegalContainer title={t('legal.terms.title')}>
      <p className="m-0 text-lg text-text leading-[1.6]">{t('legal.terms.intro')}</p>
      {sections.map((section) => (
        <section key={section.title} className="flex flex-col gap-2">
          <h2 className="m-0 text-lg font-semibold text-text">{section.title}</h2>
          <p className="m-0 text-base text-text-muted leading-[1.6]">{section.body}</p>
          {section.refundLink && (
            <div className="pt-1">
              <Link
                to="/refund"
                data-testid="terms-refund-link"
                className="min-h-touch px-3.5 py-2 rounded-lg border border-border-strong bg-paper hover:bg-surface-muted text-sm font-semibold text-ink no-underline inline-flex items-center"
              >
                {t('legal.terms.refundLinkLabel')}
              </Link>
            </div>
          )}
        </section>
      ))}
    </LegalContainer>
  );
}

export function RefundPage() {
  const { t } = useI18n();
  const sections = [
    { title: t('legal.refund.guaranteeTitle'), body: t('legal.refund.guaranteeBody') },
    { title: t('legal.refund.howToTitle'), body: t('legal.refund.howToBody') },
    { title: t('legal.refund.cancelTitle'), body: t('legal.refund.cancelBody') },
    { title: t('legal.refund.noLockInTitle'), body: t('legal.refund.noLockInBody') },
    { title: t('legal.refund.contactTitle'), body: t('legal.refund.contactBody') },
  ];

  return (
    <LegalContainer title={t('legal.refund.title')}>
      <p className="m-0 text-lg text-text leading-[1.6]">{t('legal.refund.intro')}</p>

      {sections.map((section) => (
        <section key={section.title} className="flex flex-col gap-2">
          <h2 className="m-0 text-lg font-semibold text-text">{section.title}</h2>
          <p className="m-0 text-base text-text-muted leading-[1.6]">{section.body}</p>
        </section>
      ))}

      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-divider">
        <a
          href="https://paddle.net"
          target="_blank"
          rel="noopener noreferrer"
          data-testid="refund-paddle-support-link"
          className="min-h-touch px-3.5 py-2 rounded-lg border border-border-strong bg-paper hover:bg-surface-muted text-sm font-semibold text-ink no-underline inline-flex items-center gap-1.5"
        >
          {t('legal.refund.paddleSupportBtn')}
          <span aria-hidden="true">↗</span>
        </a>
        <a
          href="mailto:info@ancora.study"
          data-testid="refund-email-support-link"
          className="min-h-touch px-3.5 py-2 rounded-lg border border-border-strong bg-paper hover:bg-surface-muted text-sm font-semibold text-ink no-underline inline-flex items-center"
        >
          {t('legal.refund.emailSupportBtn')}
        </a>
        <Link
          to="/terms"
          className="min-h-touch px-3.5 py-2 rounded-lg border border-border-strong bg-paper hover:bg-surface-muted text-sm font-semibold text-ink no-underline inline-flex items-center"
        >
          {t('legal.refund.termsLinkBtn')}
        </Link>
        <Link
          to="/privacy"
          className="min-h-touch px-3.5 py-2 rounded-lg border border-border-strong bg-paper hover:bg-surface-muted text-sm font-semibold text-ink no-underline inline-flex items-center"
        >
          {t('legal.refund.privacyLinkBtn')}
        </Link>
      </div>
    </LegalContainer>
  );
}
