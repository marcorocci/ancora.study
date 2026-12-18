import { ArrowLeft, BadgeCheck, CalendarClock, ShieldCheck, Sparkles } from 'lucide-react';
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

const POLL_INTERVAL_MS = 2_000;
const POLL_TIMEOUT_MS = 90_000;

function formatEur(value: number, locale: string): string {
  return new Intl.NumberFormat(locale === 'en' ? 'en-IE' : 'it-IT', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: value % 1 === 0 ? 0 : 2,
  }).format(value);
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

function CheckoutRunner() {
  const { t, locale } = useI18n();
  const { user, isLoading: authLoading, refreshUser } = useAuth();
  const navigate = useNavigate();
  const userRef = useRef(user);
  userRef.current = user;
  const [params] = useSearchParams();
  const paddleTxn = params.get('_ptxn');
  const mockTxn = params.get('mockTxn');
  const planParam = params.get('plan');
  const [phase, setPhase] = useState<'idle' | 'opening' | 'waiting' | 'closed' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openedRef = useRef(false);

  const finishActivated = useCallback(async () => {
    await refreshUser();
    navigate('/profile?billing=activated', { replace: true });
  }, [navigate, refreshUser]);

  const startPolling = useCallback(() => {
    setPhase('waiting');
    const startedAt = Date.now();
    const tick = async () => {
      try {
        const status = await fetchBillingStatusApi();
        if (status.effectivePro) {
          await finishActivated();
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
    };
  }, []);

  // Default Payment Link Paddle: Paddle.js viene scaricato solo qui, mai nel bundle iniziale (NF-20)
  useEffect(() => {
    if (!paddleTxn || openedRef.current || authLoading) {
      return;
    }
    openedRef.current = true;
    setPhase('opening');
    void (async () => {
      try {
        const config = await fetchPublicBillingConfigApi();
        if (!config.paddleClientToken || !config.paddleEnvironment) {
          throw new Error(t('billing.checkoutDisabled'));
        }
        const paddle = await loadPaddleJs(config.paddleEnvironment, config.paddleClientToken, (event) => {
          if (event.name === 'checkout.completed') {
            if (userRef.current) {
              startPolling();
            } else {
              navigate('/login', { replace: true });
            }
          } else if (event.name === 'checkout.closed') {
            setPhase((prev) => (prev === 'waiting' ? prev : 'closed'));
          }
        });
        const email = userRef.current?.email;
        paddle.Checkout.open({
          transactionId: paddleTxn,
          customer: email ? { email } : undefined,
          settings: { displayMode: 'overlay', locale: locale === 'en' ? 'en' : 'it' },
        });
      } catch (err) {
        setPhase('error');
        setError(err instanceof Error ? err.message : t('states.errorDefault'));
      }
    })();
  }, [authLoading, locale, navigate, paddleTxn, startPolling, t]);

  const handleMockOutcome = async (outcome: 'paid' | 'canceled') => {
    if (!mockTxn || !isPurchasableTier(planParam)) {
      return;
    }
    setPhase('opening');
    setError(null);
    try {
      const status = await completeMockCheckoutApi({ transactionId: mockTxn, planTier: planParam, outcome });
      if (outcome === 'paid' && status.effectivePro) {
        await finishActivated();
      } else {
        navigate('/billing', { replace: true });
      }
    } catch (err) {
      setPhase('error');
      setError(err instanceof ApiError ? err.message : t('states.errorDefault'));
    }
  };

  if (!paddleTxn && !mockTxn) {
    return (
      <main className="px-5 pt-5 pb-8 max-w-[560px] mx-auto flex flex-col gap-3 text-text">
        <ErrorState message={t('billing.checkoutMissingTxn')} />
        <Button variant="secondary" asChild className="self-center">
          <Link to="/billing">{t('billing.backToPlans')}</Link>
        </Button>
      </main>
    );
  }

  return (
    <main className="px-4 sm:px-5 pt-6 pb-10 max-w-[560px] mx-auto flex flex-col gap-4 text-text">
      <h1 className="m-0 font-reading text-2xl font-semibold flex items-center gap-2">
        <Sparkles size={22} strokeWidth={2} className="text-ink" aria-hidden="true" />
        {t('billing.checkoutTitle')}
      </h1>

      {mockTxn ? (
        <section
          data-testid="billing-mock-checkout"
          className="p-4 rounded-xl bg-surface border border-border flex flex-col gap-3"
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
      ) : (
        <section role="status" aria-live="polite" className="p-4 rounded-xl bg-surface border border-border text-sm">
          {phase === 'waiting'
            ? t('billing.waitingConfirmation')
            : phase === 'closed'
              ? t('billing.checkoutClosed')
              : t('billing.openingCheckout')}
        </section>
      )}

      {error && (
        <div role="alert" className="p-3 rounded-md border border-danger-border bg-surface text-danger text-sm">
          {error}
        </div>
      )}

      {(phase === 'closed' || phase === 'error') && (
        <Button variant="secondary" asChild className="self-start">
          <Link to={user ? '/billing' : '/login'}>{t('billing.backToPlans')}</Link>
        </Button>
      )}
    </main>
  );
}
