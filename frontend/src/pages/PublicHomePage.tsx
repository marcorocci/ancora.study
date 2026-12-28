import {
  ArrowRight,
  BadgeCheck,
  BookOpen,
  CalendarClock,
  Layers,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '../components/ui/Button';
import { Logo } from '../components/ui/Logo';
import { useI18n } from '../i18n/I18nProvider';

function formatEur(value: number, locale: string): string {
  return new Intl.NumberFormat(locale === 'en' ? 'en-IE' : 'it-IT', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: value % 1 === 0 ? 0 : 2,
  }).format(value);
}

/**
 * Porta d'ingresso pubblica su https://app.ancora.study/ per i visitatori non autenticati:
 * - mostra subito valore, demo 1-clic, piani con prezzi, garanzia rimborso e link legali senza login wall;
 * - gli utenti già autenticati (es. PWA installata) continuano a essere indirizzati da HomeEntryRedirect.
 * Caricata in lazy chunk per preservare il budget del bundle iniziale (NF-20).
 */
export default function PublicHomePage() {
  const { t, locale, setLocale } = useI18n();
  const websiteHref = locale === 'en' ? 'https://ancora.study/en/' : 'https://ancora.study/';

  const highlights = [
    {
      icon: BookOpen,
      title: t('publicHome.featureReaderTitle'),
      body: t('publicHome.featureReaderBody'),
    },
    {
      icon: Layers,
      title: t('publicHome.featureFsrsTitle'),
      body: t('publicHome.featureFsrsBody'),
    },
    {
      icon: Sparkles,
      title: t('publicHome.featureAiTitle'),
      body: t('publicHome.featureAiBody'),
    },
  ];

  const plans = [
    {
      id: 'free',
      title: t('billing.tier.free'),
      price: t('billing.pricePerMonth', { price: formatEur(0, locale) }),
      highlight: false,
      badge: null as string | null,
      features: [
        t('publicHome.freeFeatureStorage'),
        t('publicHome.freeFeatureReader'),
        t('publicHome.freeFeatureAi'),
      ],
    },
    {
      id: 'pro_monthly',
      title: t('billing.tier.pro_monthly'),
      price: t('billing.pricePerMonth', { price: formatEur(7.9, locale) }),
      highlight: false,
      badge: null as string | null,
      features: [
        t('billing.featureStorage'),
        t('billing.featureAi'),
        t('billing.featureTranscription'),
        t('billing.featureCancelAnytime'),
      ],
    },
    {
      id: 'pro_annual',
      title: t('billing.tier.pro_annual'),
      price: t('billing.pricePerYear', { price: formatEur(59, locale) }),
      highlight: true,
      badge: t('billing.saveBadge'),
      features: [
        t('billing.featureStorage'),
        t('billing.featureAi'),
        t('billing.featureTranscription'),
        t('billing.featureCancelAnytime'),
      ],
    },
    {
      id: 'session_pass_90d',
      title: t('billing.tier.session_pass_90d'),
      price: t('billing.priceOnce', { price: formatEur(19, locale) }),
      highlight: false,
      badge: null as string | null,
      features: [
        t('billing.featureStorage'),
        t('billing.featureAi'),
        t('billing.featureTranscription'),
        t('billing.featureNoRenewal'),
      ],
    },
  ];

  return (
    <div className="min-h-screen bg-paper text-text flex flex-col">
      <div className="w-full max-w-[960px] mx-auto px-4 sm:px-6 py-5 sm:py-8 flex flex-col gap-8 flex-grow">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <a
            href={websiteHref}
            data-testid="public-home-brand-link"
            className="min-h-touch inline-flex items-center gap-2.5 no-underline"
          >
            <Logo size={30} showWordmark />
          </a>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="public-home-locale-toggle"
              onClick={() => setLocale(locale === 'it' ? 'en' : 'it')}
              className="min-h-touch min-w-touch px-3 rounded-lg bg-surface border border-border text-sm font-semibold text-ink cursor-pointer"
            >
              {locale === 'it' ? 'EN' : 'IT'}
            </button>
            <Button variant="secondary" asChild data-testid="public-home-signin-top">
              <Link to="/login" className="no-underline">
                {t('auth.login.submit')}
              </Link>
            </Button>
            <Button variant="primary" asChild data-testid="public-home-register-top">
              <Link to="/register" className="no-underline">
                {t('auth.register.submit')}
              </Link>
            </Button>
          </div>
        </header>

        <main data-testid="public-home-main" className="flex flex-col gap-8 flex-grow">
          {/* Hero */}
          <section className="p-6 sm:p-8 rounded-xl bg-surface border border-border flex flex-col gap-4">
            <span className="self-start px-3 py-1 rounded-pill bg-ink-tint text-ink text-xs font-semibold">
              {t('publicHome.eyebrow')}
            </span>
            <h1 className="m-0 font-reading text-3xl sm:text-4xl font-semibold text-text leading-tight">
              {t('publicHome.title')}
            </h1>
            <p className="m-0 text-base sm:text-lg text-text-muted leading-relaxed max-w-[66ch]">
              {t('publicHome.subtitle')}
            </p>
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <Button variant="primary" asChild data-testid="public-home-demo-cta">
                <Link to="/demo" className="no-underline">
                  {t('publicHome.demoCta')}
                  <ArrowRight size={17} strokeWidth={2} aria-hidden="true" />
                </Link>
              </Button>
              <Button variant="secondary" asChild data-testid="public-home-register-cta">
                <Link to="/register" className="no-underline">
                  {t('publicHome.registerCta')}
                </Link>
              </Button>
              <Button variant="ghost" asChild data-testid="public-home-signin-cta">
                <Link to="/login" className="no-underline">
                  {t('publicHome.signInCta')}
                </Link>
              </Button>
            </div>
          </section>

          {/* Come funziona in 3 pilastri */}
          <section aria-labelledby="public-home-features-heading" className="flex flex-col gap-3">
            <h2 id="public-home-features-heading" className="m-0 font-reading text-xl font-semibold text-text">
              {t('publicHome.featuresHeading')}
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {highlights.map((item) => {
                const Icon = item.icon;
                return (
                  <article
                    key={item.title}
                    className="p-4 rounded-xl bg-surface border border-border flex flex-col gap-2"
                  >
                    <Icon size={20} strokeWidth={2} className="text-ink shrink-0" aria-hidden="true" />
                    <h3 className="m-0 text-base font-semibold text-text">{item.title}</h3>
                    <p className="m-0 text-sm text-text-muted leading-relaxed">{item.body}</p>
                  </article>
                );
              })}
            </div>
          </section>

          {/* Piani e prezzi pubblici */}
          <section
            aria-labelledby="public-home-pricing-heading"
            data-testid="public-home-pricing"
            className="flex flex-col gap-3"
          >
            <div className="flex flex-col gap-1">
              <h2 id="public-home-pricing-heading" className="m-0 font-reading text-xl font-semibold text-text">
                {t('publicHome.pricingHeading')}
              </h2>
              <p className="m-0 text-sm text-text-muted">{t('publicHome.pricingSubtitle')}</p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {plans.map((plan) => (
                <article
                  key={plan.id}
                  data-testid={`public-home-plan-${plan.id}`}
                  className={`p-4 rounded-xl bg-surface border flex flex-col gap-3 ${plan.highlight ? 'border-ink' : 'border-border'}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="m-0 text-base font-semibold text-text">{plan.title}</h3>
                    {plan.badge && (
                      <span className="px-2 py-0.5 rounded-pill bg-amber text-text-dark text-xs font-semibold shrink-0">
                        {plan.badge}
                      </span>
                    )}
                  </div>
                  <p className="m-0 text-2xl font-bold text-ink">{plan.price}</p>
                  <ul className="m-0 pl-5 text-sm text-text-muted flex flex-col gap-1">
                    {plan.features.map((feat) => (
                      <li key={feat}>{feat}</li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          </section>

          {/* Garanzie trasparenti */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <section className="p-4 rounded-xl bg-surface-muted border border-border flex gap-3 text-sm">
              <ShieldCheck size={22} strokeWidth={2} className="text-ink shrink-0" aria-hidden="true" />
              <div className="flex flex-col gap-1">
                <strong className="text-text">{t('billing.noLockInTitle')}</strong>
                <span className="text-text-muted">{t('billing.noLockInBody')}</span>
              </div>
            </section>

            <section className="p-4 rounded-xl bg-surface border border-border flex gap-3 text-sm">
              <BadgeCheck size={22} strokeWidth={2} className="text-success shrink-0" aria-hidden="true" />
              <div className="flex flex-col gap-1">
                <strong className="text-text">{t('billing.refundGuaranteeTitle')}</strong>
                <span className="text-text-muted">{t('billing.refundGuaranteeBody')}</span>
                <Link
                  to="/refund"
                  className="min-h-touch self-start inline-flex items-center font-semibold text-ink no-underline hover:underline"
                >
                  {t('billing.refundPolicyLink')}
                </Link>
              </div>
            </section>
          </div>
        </main>

        <footer className="pt-4 border-t border-divider flex flex-col gap-2 text-xs text-text-muted">
          <p className="m-0 flex items-center gap-1.5">
            <CalendarClock size={14} strokeWidth={2} aria-hidden="true" />
            {t('billing.merchantOfRecordNote')}
          </p>
          <p className="m-0">{t('billing.publicOverviewSupportNote')}</p>
          <nav aria-label={t('nav.ariaLabel')} className="flex flex-wrap items-center gap-2 text-sm">
            <a
              href={websiteHref}
              data-testid="public-home-website-link"
              className="min-h-touch min-w-touch px-2 inline-flex items-center text-ink font-medium no-underline hover:underline"
            >
              {t('auth.websiteLink')}
            </a>
            <span aria-hidden="true">·</span>
            <Link
              to="/billing/checkout"
              className="min-h-touch min-w-touch px-2 inline-flex items-center text-ink font-medium no-underline hover:underline"
            >
              {t('billing.title')}
            </Link>
            <span aria-hidden="true">·</span>
            <Link
              to="/terms"
              className="min-h-touch min-w-touch px-2 inline-flex items-center text-ink font-medium no-underline hover:underline"
            >
              {t('auth.termsLink')}
            </Link>
            <span aria-hidden="true">·</span>
            <Link
              to="/privacy"
              className="min-h-touch min-w-touch px-2 inline-flex items-center text-ink font-medium no-underline hover:underline"
            >
              {t('auth.privacyLink')}
            </Link>
            <span aria-hidden="true">·</span>
            <Link
              to="/refund"
              className="min-h-touch min-w-touch px-2 inline-flex items-center text-ink font-medium no-underline hover:underline"
            >
              {t('auth.refundLink')}
            </Link>
          </nav>
        </footer>
      </div>
    </div>
  );
}
