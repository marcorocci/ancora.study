import { AlertTriangle, BadgeCheck, CreditCard, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useId, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useI18n } from '../../i18n/I18nProvider';
import type { AiModelOption } from '../../lib/aiApi';
import { ApiError } from '../../lib/api';
import {
  type AiBillingMode,
  type BillingStatusDto,
  fetchBillingStatusApi,
  formatMicrosUsd,
  openBillingPortalApi,
  updateAiBillingSettingsApi,
} from '../../lib/billingApi';
import { Button } from '../ui/Button';

interface PlanAndBillingSectionProps {
  aiBillingMode: AiBillingMode;
  proDefaultModel: string | null;
  proModels: AiModelOption[];
  onAiSettingsChanged?: () => void;
}

function formatDate(iso: string | null, locale: string): string {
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
 * Sezione «Piano e Abbonamento» del Profilo (docs/pro.md §5.1.3): badge piano, avviso pagamento,
 * barre crediti AI e minuti di trascrizione, modalità AI (auto / solo Pro / solo BYOK), modello Pro
 * predefinito e accesso al portale cliente. Nessun SDK di pagamento viene caricato qui.
 */
export function PlanAndBillingSection({
  aiBillingMode,
  proDefaultModel,
  proModels,
  onAiSettingsChanged,
}: PlanAndBillingSectionProps) {
  const { t, locale } = useI18n();
  const [params] = useSearchParams();
  const modeSelectId = useId();
  const modelSelectId = useId();
  const [status, setStatus] = useState<BillingStatusDto | null>(null);
  const [mode, setMode] = useState<AiBillingMode>(aiBillingMode);
  const [model, setModel] = useState<string>(proDefaultModel ?? '');
  const [portalBusy, setPortalBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const justActivated = params.get('billing') === 'activated';

  const load = useCallback(async () => {
    try {
      const res = await fetchBillingStatusApi();
      // Mostra la sezione solo con una risposta completa (offline, mock parziali o backend non aggiornato → nascosta)
      const valid =
        res !== null &&
        typeof res === 'object' &&
        typeof res.effectivePro === 'boolean' &&
        Array.isArray(res.plans) &&
        res.aiBudget !== null &&
        typeof res.aiBudget === 'object';
      setStatus(valid ? res : null);
    } catch {
      setStatus(null);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setMode(aiBillingMode);
  }, [aiBillingMode]);

  useEffect(() => {
    setModel(proDefaultModel ?? '');
  }, [proDefaultModel]);

  // Ripristino da bfcache (tasto Indietro del browser dopo il Customer Portal Paddle):
  // sblocca subito il pulsante invece di lasciarlo disabilitato.
  useEffect(() => {
    const resetBusy = () => setPortalBusy(false);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        setPortalBusy(false);
      }
    };
    window.addEventListener('pageshow', resetBusy);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pageshow', resetBusy);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  const handleModeChange = async (next: AiBillingMode) => {
    setMode(next);
    setError(null);
    try {
      await updateAiBillingSettingsApi({ aiBillingMode: next });
      onAiSettingsChanged?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('states.errorDefault'));
    }
  };

  const handleModelChange = async (next: string) => {
    setModel(next);
    setError(null);
    try {
      await updateAiBillingSettingsApi({ proDefaultModel: next });
      onAiSettingsChanged?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('states.errorDefault'));
    }
  };

  const handleOpenPortal = async () => {
    setPortalBusy(true);
    setError(null);
    try {
      const url = await openBillingPortalApi();
      window.location.assign(url);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('states.errorDefault'));
      setPortalBusy(false);
    }
  };

  if (!status) {
    return null;
  }

  const isPro = status.effectivePro;
  const isPass = status.planTier === 'session_pass_90d';
  const pastDue = status.subscriptionStatus === 'past_due';
  const budget = status.aiBudget;
  const aiPct = Math.min(100, Math.max(0, budget.usedPercent));
  const minutesPct =
    budget.transcribeMinutesLimit > 0
      ? Math.min(100, Math.round((budget.transcribeMinutesUsed / budget.transcribeMinutesLimit) * 100))
      : 0;

  const tierBadge = isPass
    ? t('billing.badgePass', { date: formatDate(status.planExpiresAt, locale) })
    : t(`billing.tier.${status.planTier}`);

  return (
    <section aria-labelledby="group-plan" className="flex flex-col gap-1.5" data-testid="profile-plan-section">
      <h2 id="group-plan" className="m-0 text-sm font-semibold uppercase tracking-[0.08em] text-text-muted">
        {t('billing.profileGroup')}
      </h2>
      <div className="bg-surface border border-border rounded-lg p-3.5 flex flex-col gap-3">
        {justActivated && isPro && (
          <div
            role="status"
            data-testid="billing-activated-banner"
            className="p-2.5 rounded-md border border-success text-sm flex items-center gap-2"
          >
            <BadgeCheck size={18} strokeWidth={2} className="text-success shrink-0" aria-hidden="true" />
            <span>{t('billing.activatedNotice')}</span>
          </div>
        )}

        {/* Per gli utenti Free il piano è già indicato nell'intestazione del Profilo: qui solo il dettaglio Pro */}
        {isPro && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-base font-medium">{t('billing.currentPlan')}</span>
            <span
              data-testid="profile-plan-badge"
              className="px-2.5 py-1 bg-ink-tint text-ink rounded-pill text-sm font-semibold"
            >
              {tierBadge}
            </span>
          </div>
        )}

        {isPro && status.cancelAtPeriodEnd && status.planExpiresAt && (
          <p className="m-0 text-sm text-text-muted">
            {t('billing.endsOn', { date: formatDate(status.planExpiresAt, locale) })}
          </p>
        )}

        {pastDue && (
          <div
            role="alert"
            data-testid="billing-past-due-banner"
            className="p-2.5 rounded-md border border-danger-border text-sm flex flex-col gap-2"
          >
            <span className="flex items-center gap-2 text-danger font-semibold">
              <AlertTriangle size={16} strokeWidth={2} aria-hidden="true" />
              {t('billing.pastDueTitle')}
            </span>
            <span className="text-text-muted">{t('billing.pastDueBody')}</span>
            {status.canOpenPortal && (
              <Button
                variant="danger"
                className="self-start"
                disabled={portalBusy}
                onClick={() => void handleOpenPortal()}
              >
                {t('billing.updatePayment')}
              </Button>
            )}
          </div>
        )}

        {!isPro && (
          <div className="flex flex-col gap-2">
            <p className="m-0 text-sm text-text-muted">{t('billing.freePitch')}</p>
            {status.trialBudget?.enabled && status.trialBudget.status !== 'not_applicable' && (
              <div
                className="flex flex-col gap-1.5 border-t border-divider pt-2.5"
                data-testid="profile-trial-ai-credits"
              >
                <div className="flex justify-between text-base-sm gap-2">
                  <span>{t('billing.trialCreditsLabel')}</span>
                  <span className="text-text-muted">
                    {status.trialBudget.status === 'email_unverified'
                      ? t('billing.trialCreditsVerify')
                      : status.trialBudget.exhausted
                        ? t('billing.trialCreditsExhausted')
                        : `${Math.max(0, 100 - status.trialBudget.usedPercent)}%`}
                  </span>
                </div>
                {status.trialBudget.status !== 'email_unverified' &&
                  status.trialBudget.status !== 'already_claimed' && (
                    <div
                      className="h-1.5 rounded-pill bg-divider overflow-hidden"
                      role="progressbar"
                      aria-label={t('billing.trialCreditsLabel')}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.min(100, Math.max(0, status.trialBudget.usedPercent))}
                    >
                      <div
                        className="h-1.5 rounded-pill bg-ink-solid"
                        style={{ width: `${Math.min(100, Math.max(0, status.trialBudget.usedPercent))}%` }}
                      />
                    </div>
                  )}
              </div>
            )}
            {status.checkoutEnabled ? (
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" asChild className="self-start" data-testid="profile-upgrade-cta">
                  <Link to="/billing" className="no-underline">
                    <Sparkles size={16} strokeWidth={2} aria-hidden="true" />
                    {t('billing.upgradeCta')}
                  </Link>
                </Button>
                {status.canOpenPortal && (
                  <Button
                    variant="secondary"
                    data-testid="profile-open-portal"
                    disabled={portalBusy}
                    onClick={() => void handleOpenPortal()}
                  >
                    <CreditCard size={16} strokeWidth={2} aria-hidden="true" />
                    {t('billing.viewInvoices')}
                  </Button>
                )}
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                <p className="m-0 text-xs text-text-muted" data-testid="profile-checkout-disabled">
                  {t('billing.checkoutDisabled')}
                </p>
                {status.canOpenPortal && (
                  <Button
                    variant="secondary"
                    className="self-start"
                    data-testid="profile-open-portal"
                    disabled={portalBusy}
                    onClick={() => void handleOpenPortal()}
                  >
                    <CreditCard size={16} strokeWidth={2} aria-hidden="true" />
                    {t('billing.viewInvoices')}
                  </Button>
                )}
              </div>
            )}
          </div>
        )}

        {isPro && budget.active && (
          <>
            {budget.textCreditsConfigured && (
              <div className="flex flex-col gap-1.5 border-t border-divider pt-3" data-testid="profile-ai-credits">
                <div className="flex justify-between text-base-sm gap-2">
                  <span>{t('billing.aiCreditsLabel')}</span>
                  <span className="text-text-muted">
                    {t('billing.aiCreditsValue', {
                      remaining: formatMicrosUsd(budget.remainingMicros),
                      total: formatMicrosUsd(budget.budgetMicros),
                    })}
                  </span>
                </div>
                <div
                  className="h-1.5 rounded-pill bg-divider overflow-hidden"
                  role="progressbar"
                  aria-label={t('billing.aiCreditsLabel')}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={aiPct}
                >
                  <div className="h-1.5 rounded-pill bg-ink-solid" style={{ width: `${aiPct}%` }} />
                </div>
                {budget.periodEnd && (
                  <span className="text-xs text-text-muted">
                    {t('billing.renewsOn', { date: formatDate(budget.periodEnd, locale) })}
                  </span>
                )}
              </div>
            )}

            {budget.transcriptionCreditsConfigured && (
              <div className="flex flex-col gap-1.5" data-testid="profile-transcribe-minutes">
                <div className="flex justify-between text-base-sm gap-2">
                  <span>{t('billing.transcribeMinutesLabel')}</span>
                  <span className="text-text-muted">
                    {t('billing.transcribeMinutesValue', {
                      used: budget.transcribeMinutesUsed,
                      limit: budget.transcribeMinutesLimit,
                    })}
                  </span>
                </div>
                <div
                  className="h-1.5 rounded-pill bg-divider overflow-hidden"
                  role="progressbar"
                  aria-label={t('billing.transcribeMinutesLabel')}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={minutesPct}
                >
                  <div className="h-1.5 rounded-pill bg-ink-solid" style={{ width: `${minutesPct}%` }} />
                </div>
              </div>
            )}

            <div className="border-t border-divider pt-3 flex flex-wrap items-center justify-between gap-2">
              <label htmlFor={modeSelectId} className="text-base font-medium text-text">
                {t('billing.aiModeLabel')}
              </label>
              <select
                id={modeSelectId}
                data-testid="profile-ai-mode-select"
                value={mode}
                onChange={(e) => void handleModeChange(e.target.value as AiBillingMode)}
                className="min-h-touch min-w-[180px] px-3 rounded-md border border-border-strong bg-paper text-sm text-text"
              >
                <option value="auto">{t('billing.aiModeAuto')}</option>
                <option value="pro_included">{t('billing.aiModePro')}</option>
                <option value="byok">{t('billing.aiModeByok')}</option>
              </select>
            </div>

            {proModels.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor={modelSelectId} className="text-base font-medium text-text">
                  {t('billing.proModelLabel')}
                </label>
                <select
                  id={modelSelectId}
                  data-testid="profile-pro-model-select"
                  value={model || proModels[0]?.id}
                  onChange={(e) => void handleModelChange(e.target.value)}
                  className="min-h-touch min-w-[180px] px-3 rounded-md border border-border-strong bg-paper text-sm text-text"
                >
                  {proModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </>
        )}

        {isPro && (isPass || status.canOpenPortal) && (
          <div className="border-t border-divider pt-3 flex flex-wrap gap-2">
            {isPass && (
              <Button variant="secondary" asChild data-testid="profile-extend-pass">
                <Link to="/billing" className="no-underline">
                  {t('billing.extendPass')}
                </Link>
              </Button>
            )}
            {status.canOpenPortal && (
              <Button
                variant="secondary"
                data-testid="profile-open-portal"
                disabled={portalBusy}
                onClick={() => void handleOpenPortal()}
              >
                <CreditCard size={16} strokeWidth={2} aria-hidden="true" />
                {isPass ? t('billing.viewInvoices') : t('billing.managePortal')}
              </Button>
            )}
          </div>
        )}

        {error && (
          <div role="alert" className="p-2.5 rounded-md border border-danger-border text-danger text-sm">
            {error}
          </div>
        )}
      </div>
    </section>
  );
}
