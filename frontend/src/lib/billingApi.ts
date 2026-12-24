import { apiFetch } from './api';

/**
 * Client del Piano Pro (docs/pro.md §5.1): stato piano, checkout Paddle o simulato, portale cliente
 * e caricamento on-demand di Paddle.js (nessun SDK npm: zero impatto sul bundle iniziale, NF-20).
 */

export type PlanTier = 'free' | 'pro_monthly' | 'pro_annual' | 'session_pass_90d' | 'admin_comp';
export type PurchasableTier = 'pro_monthly' | 'pro_annual' | 'session_pass_90d';
export type AiBillingMode = 'auto' | 'pro_included' | 'byok';

export interface PlanOfferDto {
  planTier: PurchasableTier;
  displayPriceEur: number;
  billingInterval: 'month' | 'year' | 'once';
  renewsAutomatically: boolean;
  durationDays: number;
  available: boolean;
}

export interface ProAiBudgetDto {
  active: boolean;
  textCreditsConfigured: boolean;
  transcriptionCreditsConfigured: boolean;
  budgetMicros: number;
  spentMicros: number;
  reservedMicros: number;
  remainingMicros: number;
  usedPercent: number;
  transcribeMinutesLimit: number;
  transcribeMinutesUsed: number;
  transcribeMinutesRemaining: number;
  periodStart: string | null;
  periodEnd: string | null;
  exhausted: boolean;
}

export type TrialAiStatus =
  | 'available'
  | 'email_unverified'
  | 'exhausted'
  | 'daily_limit_reached'
  | 'global_cap_reached'
  | 'already_claimed'
  | 'disabled'
  | 'not_applicable';

export interface TrialAiBudgetDto {
  enabled: boolean;
  status: TrialAiStatus;
  budgetMicros: number;
  spentMicros: number;
  reservedMicros: number;
  remainingMicros: number;
  usedPercent: number;
  actionsUsed: number;
  dailyActionsLimit: number;
  dailyActionsUsed: number;
  exhausted: boolean;
}

export interface BillingStatusDto {
  effectivePro: boolean;
  plan: 'free' | 'pro';
  planTier: PlanTier;
  planExpiresAt: string | null;
  subscriptionStatus: string | null;
  cancelAtPeriodEnd: boolean;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  renewsAutomatically: boolean;
  billingProvider: 'paddle' | 'mock' | 'disabled';
  checkoutEnabled: boolean;
  paddleEnvironment: 'sandbox' | 'production' | null;
  paddleClientToken: string | null;
  canOpenPortal: boolean;
  plans: PlanOfferDto[];
  aiBudget: ProAiBudgetDto;
  storageDocsQuotaBytes: number;
  storageVideoQuotaBytes: number;
  trialBudget?: TrialAiBudgetDto | null;
}

export interface CheckoutSessionDto {
  provider: 'paddle' | 'mock';
  mode: 'paddle_overlay' | 'redirect' | 'mock';
  transactionId: string;
  checkoutUrl: string;
  paddleEnvironment: 'sandbox' | 'production' | null;
  paddleClientToken: string | null;
  planTier: PurchasableTier;
}

export interface PublicBillingConfigDto {
  billingProvider: 'paddle' | 'mock' | 'disabled';
  checkoutEnabled: boolean;
  paddleEnvironment: 'sandbox' | 'production' | null;
  paddleClientToken: string | null;
}

export function fetchPublicBillingConfigApi(): Promise<PublicBillingConfigDto> {
  return apiFetch<PublicBillingConfigDto>('/api/v1/billing/public-config');
}

export function fetchBillingStatusApi(): Promise<BillingStatusDto> {
  return apiFetch<BillingStatusDto>('/api/v1/billing/status');
}

export function createCheckoutApi(planTier: PurchasableTier): Promise<CheckoutSessionDto> {
  return apiFetch<CheckoutSessionDto>('/api/v1/billing/checkout', {
    method: 'POST',
    json: { planTier },
  });
}

export async function openBillingPortalApi(): Promise<string> {
  const res = await apiFetch<{ portalUrl: string }>('/api/v1/billing/portal', { method: 'POST' });
  return res.portalUrl;
}

export function completeMockCheckoutApi(payload: {
  transactionId: string;
  planTier: PurchasableTier;
  outcome: 'paid' | 'canceled';
}): Promise<BillingStatusDto> {
  return apiFetch<BillingStatusDto>('/api/v1/billing/mock/complete', {
    method: 'POST',
    json: payload,
  });
}

export function updateAiBillingSettingsApi(payload: {
  aiBillingMode?: AiBillingMode;
  proDefaultModel?: string;
}): Promise<unknown> {
  return apiFetch('/api/v1/settings', { method: 'PUT', json: payload });
}

export function isPurchasableTier(value: string | null | undefined): value is PurchasableTier {
  return value === 'pro_monthly' || value === 'pro_annual' || value === 'session_pass_90d';
}

/** Importo in micro-USD formattato come dollari con 2 decimali. */
export function formatMicrosUsd(micros: number): string {
  return `$${(Math.max(0, micros) / 1_000_000).toFixed(2)}`;
}

// ---------------------------------------------------------------------------
// Paddle.js on-demand (solo sulla rotta lazy /billing/checkout)
// ---------------------------------------------------------------------------

export const PADDLE_JS_URL = 'https://cdn.paddle.com/paddle/v2/paddle.js';

export interface PaddleCheckoutEvent {
  name?: string;
}

export interface PaddleGlobal {
  Environment: { set: (env: 'sandbox' | 'production') => void };
  Initialize: (options: {
    token: string;
    eventCallback?: (event: PaddleCheckoutEvent) => void;
  }) => void;
  Checkout: {
    open: (options: {
      transactionId: string;
      customer?: { email: string };
      settings?: {
        displayMode?: 'overlay' | 'inline';
        theme?: 'light' | 'dark';
        variant?: 'one-page' | 'multi-page';
        locale?: string;
        successUrl?: string;
      };
    }) => void;
    close?: () => void;
  };
}

declare global {
  interface Window {
    Paddle?: PaddleGlobal;
  }
}

let paddleLoader: Promise<PaddleGlobal> | null = null;
let paddleEventHandler: ((event: PaddleCheckoutEvent) => void) | undefined;

/**
 * Inietta Paddle.js una sola volta, solo quando serve, e lo inizializza con il token client pubblico.
 * In sandbox Paddle usa lo stesso script con Paddle.Environment.set('sandbox').
 */
export function loadPaddleJs(
  environment: 'sandbox' | 'production',
  clientToken: string,
  onEvent?: (event: PaddleCheckoutEvent) => void
): Promise<PaddleGlobal> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('Paddle.js richiede un browser'));
  }
  paddleEventHandler = onEvent;
  if (!paddleLoader) {
    paddleLoader = new Promise<PaddleGlobal>((resolve, reject) => {
      const ready = () => {
        if (window.Paddle) {
          resolve(window.Paddle);
        } else {
          reject(new Error('Paddle.js non disponibile'));
        }
      };
      if (window.Paddle) {
        ready();
        return;
      }
      const script = document.createElement('script');
      script.src = PADDLE_JS_URL;
      script.async = true;
      script.onload = ready;
      script.onerror = () => {
        paddleLoader = null;
        reject(new Error('Impossibile caricare Paddle.js'));
      };
      document.head.appendChild(script);
    }).then((paddle) => {
      if (environment === 'sandbox') {
        paddle.Environment.set('sandbox');
      }
      paddle.Initialize({ token: clientToken, eventCallback: (event) => paddleEventHandler?.(event) });
      return paddle;
    });
  }
  return paddleLoader;
}

/** Solo per i test: azzera il loader memorizzato. */
export function resetPaddleLoaderForTests(): void {
  paddleLoader = null;
  paddleEventHandler = undefined;
}
