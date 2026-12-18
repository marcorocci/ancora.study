import { useEffect, useState } from 'react';

export interface OAuthProvidersStatus {
  google: boolean;
  github: boolean;
  guestDemoEnabled: boolean;
}

const SYSTEM_STATUS_TIMEOUT_MS = 4000;

/**
 * Legge i provider OAuth configurati e lo stato della sandbox demo da GET /api/v1/system/status (F-06, F-09, F-67).
 * Ripiego sicuro su rete assente, timeout o risposte non valide (es. mock 204/{}):
 * mostra Google e la sandbox demo, nasconde GitHub.
 */
export async function fetchOAuthProvidersStatus(): Promise<OAuthProvidersStatus> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), SYSTEM_STATUS_TIMEOUT_MS);
  try {
    const res = await fetch('/api/v1/system/status', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok || res.status === 204) {
      return { google: true, github: false, guestDemoEnabled: true };
    }
    const ct = res.headers.get('content-type') ?? '';
    if (!ct.includes('json')) {
      return { google: true, github: false, guestDemoEnabled: true };
    }
    const body = (await res.json()) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return { google: true, github: false, guestDemoEnabled: true };
    }
    return {
      google: typeof body.googleOAuthEnabled === 'boolean' ? body.googleOAuthEnabled : true,
      github: typeof body.githubOAuthEnabled === 'boolean' ? body.githubOAuthEnabled : false,
      guestDemoEnabled:
        typeof body.guestDemoEnabled === 'boolean' ? body.guestDemoEnabled : true,
    };
  } catch {
    return { google: true, github: false, guestDemoEnabled: true };
  } finally {
    window.clearTimeout(timer);
  }
}

export function useOAuthProviders(enabled = true): OAuthProvidersStatus {
  const [providers, setProviders] = useState<OAuthProvidersStatus>({
    google: true,
    github: false,
    guestDemoEnabled: true,
  });

  useEffect(() => {
    if (!enabled) {
      return;
    }
    let active = true;
    void fetchOAuthProvidersStatus().then((status) => {
      if (active) {
        setProviders(status);
      }
    });
    return () => {
      active = false;
    };
  }, [enabled]);

  return providers;
}

export function resolveOAuthErrorMessage(
  code: string | null,
  provider: string | null,
  t: (key: string, params?: Record<string, string | number>) => string
): string | null {
  if (!code) {
    return null;
  }
  const providerLabel = provider === 'github' ? 'GitHub' : 'Google';
  switch (code) {
    case 'cancelled':
      return t('auth.oauthErrors.cancelled', { provider: providerLabel });
    case 'github-email-unverified':
      return t('auth.oauthErrors.githubEmailUnverified');
    case 'google-email-unverified':
      return t('auth.oauthErrors.googleEmailUnverified');
    case 'account-suspended':
      return t('auth.oauthErrors.accountSuspended');
    case 'invalid-oauth-state':
      return t('auth.oauthErrors.invalidState');
    case 'retry':
      return t('auth.oauthErrors.retry');
    default:
      return t('auth.oauthErrors.unavailable', { provider: providerLabel });
  }
}
