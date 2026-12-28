import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  CalendarClock,
  Check,
  CheckCircle2,
  Loader2,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { Button } from '../components/ui/Button';
import { ErrorState, LoadingState } from '../components/ui/ScreenStates';
import { useI18n } from '../i18n/I18nProvider';
import { ApiError } from '../lib/api';
import {
  type BillingStatusDto,
  completeMockCheckoutApi,
  createCheckoutApi,
  fetchBillingStatusApi,
  fetchPublicBillingConfigApi,
  isPurchasableTier,
  loadPaddleJs,
  type PlanOfferDto,
  type PurchasableTier,
} from '../lib/billingApi';
import { useTheme } from '../theme/ThemeProvider';

const POLL_INTERVAL_MS = 2_000;
const POLL_TIMEOUT_MS = 90_000;

function formatEur(value: number, locale: string): string {
  return new Intl.NumberFormat(locale === 'en' ? 'en-IE' : 'it-IT', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: value % 1 === 0 ? 0 : 2,
  }).format(value);
}

function formatDate(iso: string | null | undefined, locale: string): string {
  if (!iso) {
    return '';
  }
  return new Date(iso).toLocaleDateString(locale === 'en' ? 'en-GB' : 'it-IT', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

/**
 * Piano Pro (docs/pro.md §5.1.2), rotta lazy-loaded:
 * - /billing: confronto Free vs Pro Mensile, Pro Annuale e Pass Sessione 90 giorni
 * - /billing/checkout?_ptxn=txn_...: Default Payment Link Paddle (Paddle.js caricato solo qui)
 * - /billing/checkout?mockTxn=...&plan=...: checkout simulato locale (BILLING_PROVIDER=mock)
 */
export default function BillingCheckoutPage() {
  const location = useLocation();
  const { user, logout } = useAuth();
  const { t } = useI18n();
  if (user?.isGuest) {
    return (
      <main
        data-testid="billing-guest-blocked"
        className="px-5 pt-8 pb-10 max-w-[560px] mx-auto flex flex-col gap-4 text-text"
      >
        <section className="p-5 rounded-xl bg-surface border border-border flex flex-col gap-3">
          <h1 className="m-0 font-reading text-2xl font-semibold text-text">
            {t('demo.billingBlockedTitle')}
          </h1>
          <p className="m-0 text-base text-text-muted leading-relaxed">
            {t('demo.billingBlockedDesc')}
          </p>
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <Button
              type="button"
              variant="primary"
              data-testid="billing-guest-register-cta"
              onClick={() => void logout({ redirectTo: '/register' })}
            >
              {t('demo.createFreeAccountButton')}
            </Button>
            <Button variant="secondary" asChild>
              <Link to="/library" className="no-underline">
                {t('demo.goToLibraryButton')}
              </Link>
            </Button>
          </div>
        </section>
      </main>
    );
  }
  const isCheckoutRoute = location.pathname.startsWith('/billing/checkout');
  return isCheckoutRoute ? <CheckoutRunner /> : <PlanSelection />;
}

function PlanSelection() {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const [status, setStatus] = useState<BillingStatusDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyTier, setBusyTier] = useState<PurchasableTier | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setStatus(await fetchBillingStatusApi());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('states.errorDefault'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleChoose = async (tier: PurchasableTier) => {
    setBusyTier(tier);
    setError(null);
    try {
      const session = await createCheckoutApi(tier);
      const target =
        session.mode === 'mock'
          ? `/billing/checkout?mockTxn=${encodeURIComponent(session.transactionId)}&plan=${tier}`
          : `/billing/checkout?_ptxn=${encodeURIComponent(session.transactionId)}&plan=${tier}`;
      navigate(target);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('states.errorDefault'));
      setBusyTier(null);
    }
  };

  if (loading) {
    return (
      <main className="px-5 pt-5 pb-8 max-w-[880px] mx-auto">
        <LoadingState />
      </main>
    );
  }
  if (!status) {
    return (
      <main className="px-5 pt-5 pb-8 max-w-[880px] mx-auto">
        <ErrorState message={error ?? undefined} onRetry={() => void load()} />
      </main>
    );
  }

  const offerLabel = (offer: PlanOfferDto) => {
    const price = formatEur(offer.displayPriceEur, locale);
    if (offer.billingInterval === 'month') {
      return t('billing.pricePerMonth', { price });
    }
    if (offer.billingInterval === 'year') {
      return t('billing.pricePerYear', { price });
    }
    return t('billing.priceOnce', { price });
  };

  return (
    <main className="px-4 sm:px-5 pt-5 pb-10 max-w-[880px] mx-auto flex flex-col gap-5 text-text">
      <header className="flex items-center gap-2">
        <Button variant="ghost" iconOnly asChild aria-label={t('billing.backToProfile')}>
          <Link to="/profile">
            <ArrowLeft size={20} strokeWidth={2} aria-hidden="true" />
          </Link>
        </Button>
        <h1 className="m-0 font-reading text-2xl sm:text-3xl font-semibold">{t('billing.title')}</h1>
      </header>
      <p className="m-0 text-base text-text-muted">{t('billing.subtitle')}</p>

      {status.effectivePro && (
        <div
          role="status"
          data-testid="billing-already-pro"
          className="p-3.5 rounded-lg bg-surface border border-success text-sm flex items-center gap-2"
        >
          <BadgeCheck size={18} strokeWidth={2} className="text-success shrink-0" aria-hidden="true" />
          <span>{t('billing.alreadyPro')}</span>
        </div>
      )}

      {!status.checkoutEnabled && (
        <div
          role="status"
          data-testid="billing-checkout-disabled"
          className="p-3.5 rounded-lg bg-surface-muted border border-border text-sm"
        >
          {t('billing.checkoutDisabled')}
        </div>
      )}

      {error && (
        <div role="alert" className="p-3 rounded-md border border-danger-border bg-surface text-danger text-sm">
          {error}
        </div>
      )}

      <section aria-label={t('billing.plansAria')} className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {status.plans.map((offer) => {
          const isAnnual = offer.planTier === 'pro_annual';
          const isPass = offer.planTier === 'session_pass_90d';
          return (
            <article
              key={offer.planTier}
              data-testid={`billing-plan-${offer.planTier}`}
              className={`p-4 rounded-xl bg-surface border flex flex-col gap-3 ${isAnnual ? 'border-ink' : 'border-border'}`}
            >
              <div className="flex items-start justify-between gap-2">
                <h2 className="m-0 text-lg font-semibold">{t(`billing.tier.${offer.planTier}`)}</h2>
                {isAnnual && (
                  <span className="px-2 py-0.5 rounded-pill bg-amber text-text-dark text-xs font-semibold">
                    {t('billing.saveBadge')}
                  </span>
                )}
              </div>
              <p className="m-0 text-2xl font-bold text-ink">{offerLabel(offer)}</p>
              <ul className="m-0 pl-5 text-sm text-text-muted flex flex-col gap-1">
                <li>{t('billing.featureStorage')}</li>
                <li>{t('billing.featureAi')}</li>
                <li>{t('billing.featureTranscription')}</li>
                <li>{isPass ? t('billing.featureNoRenewal') : t('billing.featureCancelAnytime')}</li>
              </ul>
              <Button
                variant={isAnnual ? 'primary' : 'secondary'}
                className="mt-auto"
                data-testid={`billing-choose-${offer.planTier}`}
                disabled={!offer.available || busyTier !== null}
                onClick={() => void handleChoose(offer.planTier)}
              >
                {busyTier === offer.planTier
                  ? t('states.loading')
                  : isPass
                    ? t('billing.choosePass')
                    : t('billing.choosePlan')}
              </Button>
            </article>
          );
        })}
      </section>

      <section className="p-4 rounded-xl bg-surface-muted border border-border flex gap-3 text-sm">
        <ShieldCheck size={22} strokeWidth={2} className="text-ink shrink-0" aria-hidden="true" />
        <div className="flex flex-col gap-1">
          <strong className="text-text">{t('billing.noLockInTitle')}</strong>
          <span className="text-text-muted">{t('billing.noLockInBody')}</span>
        </div>
      </section>

      <section
        data-testid="billing-refund-guarantee"
        className="p-4 rounded-xl bg-surface border border-border flex gap-3 text-sm"
      >
        <BadgeCheck size={22} strokeWidth={2} className="text-success shrink-0" aria-hidden="true" />
        <div className="flex flex-col gap-1">
          <strong className="text-text">{t('billing.refundGuaranteeTitle')}</strong>
          <span className="text-text-muted">{t('billing.refundGuaranteeBody')}</span>
          <Link
            to="/refund"
            data-testid="billing-refund-link"
            className="min-h-touch self-start inline-flex items-center font-semibold text-ink no-underline hover:underline"
          >
            {t('billing.refundPolicyLink')}
          </Link>
        </div>
      </section>

      <p className="m-0 text-xs text-text-muted flex items-center gap-1.5">
        <CalendarClock size={14} strokeWidth={2} aria-hidden="true" />
        {t('billing.merchantOfRecordNote')}
      </p>
    </main>
  );
}

const PUBLIC_OFFERS: readonly Pick<PlanOfferDto, 'planTier' | 'displayPriceEur' | 'billingInterval'>[] = [
  { planTier: 'pro_monthly', displayPriceEur: 7.9, billingInterval: 'month' },
  { planTier: 'pro_annual', displayPriceEur: 59, billingInterval: 'year' },
  { planTier: 'session_pass_90d', displayPriceEur: 19, billingInterval: 'once' },
];

function formatOfferPrice(
  offer: Pick<PlanOfferDto, 'displayPriceEur' | 'billingInterval'>,
  locale: string,
  t: (key: string, params?: Record<string, string | number>) => string
): string {
  const price = formatEur(offer.displayPriceEur, locale);
  if (offer.billingInterval === 'month') {
    return t('billing.pricePerMonth', { price });
  }
  if (offer.billingInterval === 'year') {
    return t('billing.pricePerYear', { price });
  }
  return t('billing.priceOnce', { price });
}

function PublicCheckoutOverview({ isAuthenticated }: { isAuthenticated: boolean }) {
  const { t, locale, setLocale } = useI18n();
  const websiteHref = locale === 'en' ? 'https://ancora.study/en/' : 'https://ancora.study/';

  return (
    <main
      data-testid="billing-public-overview"
      className="px-4 sm:px-5 pt-6 pb-12 max-w-[880px] mx-auto flex flex-col gap-5 text-text"
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <a
          href={websiteHref}
          className="min-h-touch inline-flex items-center gap-2.5 no-underline"
        >
          <img src="/logo.svg" alt="" width={28} height={28} aria-hidden="true" className="shrink-0" />
          <span className="font-reading text-xl font-semibold lowercase text-ink tracking-tight">ancora</span>
        </a>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs text-text-muted">
            <ShieldCheck size={15} strokeWidth={2} className="text-ink shrink-0" aria-hidden="true" />
            {t('billing.secureCheckoutBadge')}
          </span>
          <button
            type="button"
            onClick={() => setLocale(locale === 'it' ? 'en' : 'it')}
            className="min-h-touch min-w-touch px-3 rounded-lg bg-surface border border-border text-sm font-semibold text-ink cursor-pointer"
          >
            {locale === 'it' ? 'EN' : 'IT'}
          </button>
        </div>
      </header>

      <section className="flex flex-col gap-2">
        <h1 className="m-0 font-reading text-2xl sm:text-3xl font-semibold text-text">
          {t('billing.publicOverviewTitle')}
        </h1>
        <p className="m-0 text-base text-text-muted leading-relaxed">
          {t('billing.publicOverviewSubtitle')}
        </p>
      </section>

      <section aria-label={t('billing.plansAria')} className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {PUBLIC_OFFERS.map((offer) => {
          const isAnnual = offer.planTier === 'pro_annual';
          const isPass = offer.planTier === 'session_pass_90d';
          return (
            <article
              key={offer.planTier}
              data-testid={`billing-public-plan-${offer.planTier}`}
              className={`p-4 rounded-xl bg-surface border flex flex-col gap-3 ${isAnnual ? 'border-ink' : 'border-border'}`}
            >
              <div className="flex items-start justify-between gap-2">
                <h2 className="m-0 text-lg font-semibold">{t(`billing.tier.${offer.planTier}`)}</h2>
                {isAnnual && (
                  <span className="px-2 py-0.5 rounded-pill bg-amber text-text-dark text-xs font-semibold">
                    {t('billing.saveBadge')}
                  </span>
                )}
              </div>
              <p className="m-0 text-2xl font-bold text-ink">{formatOfferPrice(offer, locale, t)}</p>
              <ul className="m-0 pl-5 text-sm text-text-muted flex flex-col gap-1">
                <li>{t('billing.featureStorage')}</li>
                <li>{t('billing.featureAi')}</li>
                <li>{t('billing.featureTranscription')}</li>
                <li>{isPass ? t('billing.featureNoRenewal') : t('billing.featureCancelAnytime')}</li>
              </ul>
            </article>
          );
        })}
      </section>

      <div className="flex flex-wrap items-center gap-2.5">
        {isAuthenticated ? (
          <Button variant="primary" asChild data-testid="billing-public-choose-cta">
            <Link to="/billing" className="no-underline">
              {t('billing.publicOverviewChooseCta')}
              <ArrowRight size={17} strokeWidth={2} aria-hidden="true" />
            </Link>
          </Button>
        ) : (
          <>
            <Button variant="primary" asChild data-testid="billing-public-signin-cta">
              <Link to="/login" state={{ from: '/billing' }} className="no-underline">
                {t('billing.publicOverviewSignInCta')}
                <ArrowRight size={17} strokeWidth={2} aria-hidden="true" />
              </Link>
            </Button>
            <Button variant="secondary" asChild data-testid="billing-public-demo-cta">
              <Link to="/demo" className="no-underline">
                {t('billing.publicOverviewDemoCta')}
              </Link>
            </Button>
          </>
        )}
        <Button variant="ghost" asChild data-testid="billing-public-website-cta">
          <a href={websiteHref} className="no-underline">
            {t('billing.publicOverviewWebsiteCta')}
          </a>
        </Button>
      </div>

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

      <footer className="pt-3 border-t border-divider flex flex-col gap-2 text-xs text-text-muted">
        <p className="m-0 flex items-center gap-1.5">
          <CalendarClock size={14} strokeWidth={2} aria-hidden="true" />
          {t('billing.merchantOfRecordNote')}
        </p>
        <p className="m-0">{t('billing.publicOverviewSupportNote')}</p>
        <nav aria-label={t('nav.ariaLabel')} className="flex flex-wrap items-center gap-2 text-sm">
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
    </main>
  );
}

function CheckoutRunner() {
  const { t, locale } = useI18n();
  const { resolvedTheme } = useTheme();
  const { user, isLoading: authLoading, refreshUser } = useAuth();
  const navigate = useNavigate();
  const userRef = useRef(user);
  userRef.current = user;
  const [params] = useSearchParams();
  const paddleTxn = params.get('_ptxn');
  const mockTxn = params.get('mockTxn');
  const planParam = params.get('plan');
  const [phase, setPhase] = useState<'idle' | 'opening' | 'waiting' | 'activated' | 'closed' | 'error'>('idle');
  const [activatedStatus, setActivatedStatus] = useState<BillingStatusDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openedRef = useRef(false);
  const completedRef = useRef(false);

  const closePaddleOverlay = useCallback(() => {
    try {
      window.Paddle?.Checkout.close?.();
    } catch {
      // Ignora errori se l'overlay Paddle è già stato chiuso
    }
  }, []);

  const finishActivated = useCallback(
    async (status?: BillingStatusDto) => {
      closePaddleOverlay();
      await refreshUser();
      setActivatedStatus(status ?? null);
      setPhase('activated');
    },
    [closePaddleOverlay, refreshUser]
  );

  const startPolling = useCallback(() => {
    setPhase('waiting');
    const startedAt = Date.now();
    const tick = async () => {
      try {
        const status = await fetchBillingStatusApi();
        if (status.effectivePro) {
          await finishActivated(status);
          return;
        }
      } catch {
        // Riprova al giro successivo (rete instabile o webhook non ancora arrivato)
      }
      if (Date.now() - startedAt < POLL_TIMEOUT_MS) {
        pollTimerRef.current = setTimeout(() => void tick(), POLL_INTERVAL_MS);
      } else {
        setPhase('error');
        setError(t('billing.pollTimeout'));
      }
    };
    void tick();
  }, [finishActivated, t]);

  useEffect(() => {
    return () => {
      if (pollTimerRef.current) {
        clearTimeout(pollTimerRef.current);
      }
      closePaddleOverlay();
    };
  }, [closePaddleOverlay]);

  const openPaddleCheckout = useCallback(async () => {
    if (!paddleTxn) {
      return;
    }
    completedRef.current = false;
    setError(null);
    setPhase('opening');
    try {
      const config = await fetchPublicBillingConfigApi();
      if (!config.paddleClientToken || !config.paddleEnvironment) {
        throw new Error(t('billing.checkoutDisabled'));
      }
      const paddle = await loadPaddleJs(config.paddleEnvironment, config.paddleClientToken, (event) => {
        if (event.name === 'checkout.completed') {
          completedRef.current = true;
          closePaddleOverlay();
          if (userRef.current) {
            startPolling();
          } else {
            navigate('/login', { replace: true });
          }
        } else if (event.name === 'checkout.closed') {
          if (!completedRef.current) {
            setPhase((prev) => (prev === 'waiting' || prev === 'activated' ? prev : 'closed'));
          }
        }
      });
      const email = userRef.current?.email;
      paddle.Checkout.open({
        transactionId: paddleTxn,
        customer: email ? { email } : undefined,
        settings: {
          displayMode: 'overlay',
          variant: 'one-page',
          theme: resolvedTheme,
          locale: locale === 'en' ? 'en' : 'it',
        },
      });
    } catch (err) {
      setPhase('error');
      setError(err instanceof Error ? err.message : t('states.errorDefault'));
    }
  }, [closePaddleOverlay, locale, navigate, paddleTxn, resolvedTheme, startPolling, t]);

  // Default Payment Link Paddle: Paddle.js viene scaricato solo qui, mai nel bundle iniziale (NF-20)
  useEffect(() => {
    if (!paddleTxn || openedRef.current || authLoading) {
      return;
    }
    openedRef.current = true;
    void openPaddleCheckout();
  }, [authLoading, openPaddleCheckout, paddleTxn]);

  const handleMockOutcome = async (outcome: 'paid' | 'canceled') => {
    if (!mockTxn || !isPurchasableTier(planParam)) {
      return;
    }
    setPhase('opening');
    setError(null);
    try {
      const status = await completeMockCheckoutApi({ transactionId: mockTxn, planTier: planParam, outcome });
      if (outcome === 'paid' && status.effectivePro) {
        await finishActivated(status);
      } else {
        navigate('/billing', { replace: true });
      }
    } catch (err) {
      setPhase('error');
      setError(err instanceof ApiError ? err.message : t('states.errorDefault'));
    }
  };

  if (!paddleTxn && !mockTxn) {
    return <PublicCheckoutOverview isAuthenticated={Boolean(user)} />;
  }

  const effectiveTier =
    activatedStatus?.planTier && activatedStatus.planTier !== 'free'
      ? activatedStatus.planTier
      : isPurchasableTier(planParam)
        ? planParam
        : null;
  const isPassTier = effectiveTier === 'session_pass_90d';
  const tierLabel = effectiveTier ? t(`billing.tier.${effectiveTier}`) : null;
  const expiryFormatted = formatDate(activatedStatus?.planExpiresAt ?? activatedStatus?.currentPeriodEnd, locale);

  return (
    <main className="px-4 sm:px-5 pt-8 pb-12 max-w-[580px] mx-auto flex flex-col gap-5 text-text">
      {/* Intestazione editoriale coerente con l'identità Ancora */}
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <img src="/logo.svg" alt="" width={28} height={28} aria-hidden="true" className="shrink-0" />
          <span className="font-reading text-xl font-semibold lowercase text-ink tracking-tight">ancora</span>
        </div>
        <span className="inline-flex items-center gap-1.5 text-xs text-text-muted">
          <ShieldCheck size={15} strokeWidth={2} className="text-ink shrink-0" aria-hidden="true" />
          {t('billing.secureCheckoutBadge')}
        </span>
      </header>

      {phase === 'activated' ? (
        <section
          data-testid="billing-thank-you"
          aria-live="polite"
          className="p-6 rounded-xl bg-surface border border-success flex flex-col gap-5"
        >
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-3">
              <span
                className="w-11 h-11 rounded-full bg-ink-tint text-success inline-flex items-center justify-center shrink-0"
                aria-hidden="true"
              >
                <BadgeCheck size={24} strokeWidth={2} />
              </span>
              <span className="px-2.5 py-1 rounded-pill bg-ink-tint text-ink text-xs font-semibold">
                {isPassTier ? t('billing.thankYouBadgePass') : t('billing.thankYouBadgePro')}
              </span>
            </div>

            <h1 className="m-0 font-reading text-2xl sm:text-3xl font-semibold text-text">
              {isPassTier ? t('billing.thankYouTitlePass') : t('billing.thankYouTitlePro')}
            </h1>

            <p className="m-0 text-base text-text-muted leading-relaxed">
              {isPassTier
                ? expiryFormatted
                  ? t('billing.thankYouSubtitlePassWithDate', { date: expiryFormatted })
                  : t('billing.thankYouSubtitlePass')
                : t('billing.thankYouSubtitlePro', { tier: tierLabel ?? t('billing.title') })}
            </p>
          </div>

          <div className="border-t border-divider pt-4 flex flex-col gap-2.5">
            <h2 className="m-0 text-sm font-semibold uppercase tracking-[0.08em] text-text-muted">
              {t('billing.thankYouUnlockedTitle')}
            </h2>
            <ul className="m-0 pl-0 list-none flex flex-col gap-2 text-sm text-text">
              <li className="flex items-start gap-2.5">
                <Check size={17} strokeWidth={2.2} className="text-success shrink-0 mt-0.5" aria-hidden="true" />
                <span>{t('billing.thankYouUnlockedStorage')}</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check size={17} strokeWidth={2.2} className="text-success shrink-0 mt-0.5" aria-hidden="true" />
                <span>{t('billing.thankYouUnlockedAi')}</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check size={17} strokeWidth={2.2} className="text-success shrink-0 mt-0.5" aria-hidden="true" />
                <span>{t('billing.thankYouUnlockedAudioExam')}</span>
              </li>
              {isPassTier && (
                <li className="flex items-start gap-2.5">
                  <Check size={17} strokeWidth={2.2} className="text-success shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{t('billing.featureNoRenewal')}</span>
                </li>
              )}
            </ul>
          </div>

          <div className="border-t border-divider pt-4 flex flex-col sm:flex-row flex-wrap gap-2.5">
            <Button variant="primary" asChild data-testid="billing-thank-you-library" className="sm:flex-1">
              <Link to="/library" className="no-underline">
                {t('billing.thankYouPrimaryCta')}
                <ArrowRight size={17} strokeWidth={2} aria-hidden="true" />
              </Link>
            </Button>
            <Button variant="secondary" asChild data-testid="billing-thank-you-profile">
              <Link to="/profile?billing=activated" className="no-underline">
                {t('billing.thankYouProfileCta')}
              </Link>
            </Button>
          </div>

          <p className="m-0 text-xs text-text-muted flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>{t('billing.refundGuaranteeTitle')}.</span>
            <Link to="/refund" className="min-h-touch inline-flex items-center font-semibold text-ink no-underline hover:underline">
              {t('billing.refundPolicyLink')}
            </Link>
          </p>
        </section>
      ) : mockTxn ? (
        <>
          <h1 className="m-0 font-reading text-2xl font-semibold flex items-center gap-2">
            <Sparkles size={22} strokeWidth={2} className="text-ink" aria-hidden="true" />
            {t('billing.checkoutTitle')}
          </h1>
          <section
            data-testid="billing-mock-checkout"
            className="p-5 rounded-xl bg-surface border border-border flex flex-col gap-3"
          >
            <p className="m-0 text-sm text-text-muted">{t('billing.mockCheckoutNotice')}</p>
            <p className="m-0 text-base font-semibold">
              {isPurchasableTier(planParam) ? t(`billing.tier.${planParam}`) : planParam}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                data-testid="billing-mock-pay"
                disabled={phase === 'opening'}
                onClick={() => void handleMockOutcome('paid')}
              >
                {phase === 'opening' ? t('states.loading') : t('billing.mockPay')}
              </Button>
              <Button
                variant="secondary"
                disabled={phase === 'opening'}
                onClick={() => void handleMockOutcome('canceled')}
              >
                {t('billing.mockCancel')}
              </Button>
            </div>
          </section>
        </>
      ) : phase === 'closed' ? (
        <section
          data-testid="billing-checkout-closed"
          role="status"
          aria-live="polite"
          className="p-6 rounded-xl bg-surface border border-border flex flex-col gap-4"
        >
          <div className="flex flex-col gap-1.5">
            {tierLabel && (
              <span className="self-start px-2.5 py-0.5 rounded-pill bg-ink-tint text-ink text-xs font-semibold">
                {tierLabel}
              </span>
            )}
            <h1 className="m-0 font-reading text-2xl font-semibold text-text">
              {t('billing.checkoutClosedTitle')}
            </h1>
            <p className="m-0 text-sm text-text-muted leading-relaxed">{t('billing.checkoutClosed')}</p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <Button
              type="button"
              variant="primary"
              data-testid="billing-reopen-checkout"
              onClick={() => void openPaddleCheckout()}
            >
              {t('billing.reopenCheckout')}
            </Button>
            <Button variant="secondary" asChild>
              <Link to={user ? '/billing' : '/login'} className="no-underline">
                {t('billing.backToPlans')}
              </Link>
            </Button>
          </div>
        </section>
      ) : (
        <section
          data-testid="billing-checkout-processing"
          role="status"
          aria-live="polite"
          className="p-6 rounded-xl bg-surface border border-border flex flex-col gap-5"
        >
          <div className="flex flex-col gap-2">
            {tierLabel && (
              <span className="self-start px-2.5 py-0.5 rounded-pill bg-ink-tint text-ink text-xs font-semibold">
                {tierLabel}
              </span>
            )}
            <h1 className="m-0 font-reading text-2xl font-semibold text-text flex items-center gap-2.5">
              <Loader2 size={22} strokeWidth={2} className="text-ink animate-spin shrink-0" aria-hidden="true" />
              <span>{phase === 'waiting' ? t('billing.waitingConfirmation') : t('billing.openingCheckout')}</span>
            </h1>
            <p className="m-0 text-sm text-text-muted leading-relaxed">
              {phase === 'waiting' ? t('billing.waitingConfirmationHint') : t('billing.openingCheckoutHint')}
            </p>
          </div>

          {/* Avanzamento sobrio a 2 step */}
          <ol className="m-0 pl-0 list-none border-t border-divider pt-4 flex flex-col gap-3 text-sm">
            <li className="flex items-center gap-2.5">
              {phase === 'waiting' ? (
                <CheckCircle2 size={18} strokeWidth={2} className="text-success shrink-0" aria-hidden="true" />
              ) : (
                <Loader2 size={18} strokeWidth={2} className="text-ink animate-spin shrink-0" aria-hidden="true" />
              )}
              <span className={phase === 'waiting' ? 'text-text-muted' : 'font-medium text-text'}>
                {t('billing.checkoutStepPay')}
              </span>
            </li>
            <li className="flex items-center gap-2.5">
              {phase === 'waiting' ? (
                <Loader2 size={18} strokeWidth={2} className="text-ink animate-spin shrink-0" aria-hidden="true" />
              ) : (
                <span
                  className="w-[18px] h-[18px] rounded-full border-2 border-border-strong shrink-0 inline-block"
                  aria-hidden="true"
                />
              )}
              <span className={phase === 'waiting' ? 'font-medium text-text' : 'text-text-muted'}>
                {t('billing.checkoutStepActivate')}
              </span>
            </li>
          </ol>

          <p className="m-0 border-t border-divider pt-3 text-xs text-text-muted">
            {t('billing.refundGuaranteeTitle')} · {t('billing.merchantOfRecordNote')}
          </p>
        </section>
      )}

      {error && (
        <div role="alert" className="p-3 rounded-md border border-danger-border bg-surface text-danger text-sm">
          {error}
        </div>
      )}

      {phase === 'error' && (
        <Button variant="secondary" asChild className="self-start">
          <Link to={user ? '/billing' : '/login'} className="no-underline">
            {t('billing.backToPlans')}
          </Link>
        </Button>
      )}
    </main>
  );
}
