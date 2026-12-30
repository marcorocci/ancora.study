import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { AuthProvider, type MeProfile } from '../auth/AuthProvider';
import { I18nProvider } from '../i18n/I18nProvider';
import { type AiKeysListDto, resolveAiRequestProvider } from '../lib/aiApi';
import {
  type BillingStatusDto,
  loadPaddleJs,
  PADDLE_JS_URL,
  type ProAiBudgetDto,
  resetPaddleLoaderForTests,
} from '../lib/billingApi';
import { AiPanelContent } from '../readers/AiPanel';
import { StudioWorkspacePanel } from '../readers/StudioWorkspacePanel';
import { ThemeProvider } from '../theme/ThemeProvider';

const GIB = 1024 * 1024 * 1024;

const FREE_USER: MeProfile = {
  id: '00000000-0000-0000-0000-000000001501',
  email: 'giulia-f15@esempio.it',
  displayName: 'Giulia',
  emailVerified: true,
  locale: 'it',
  role: 'user',
  plan: 'free',
  storageUsedBytes: 1024,
  storageQuotaBytes: 2 * GIB,
  videoUsedBytes: 0,
  videoQuotaBytes: 5 * GIB,
  onboardingCompleted: true,
  googleLinked: false,
  createdAt: '2026-11-20T00:00:00Z',
  planTier: 'free',
  planExpiresAt: null,
  proAiAvailable: false,
};

const PRO_USER: MeProfile = {
  ...FREE_USER,
  plan: 'pro',
  planTier: 'pro_monthly',
  storageQuotaBytes: 30 * GIB,
  videoQuotaBytes: 50 * GIB,
  proAiAvailable: true,
};

const ACTIVE_BUDGET: ProAiBudgetDto = {
  active: true,
  textCreditsConfigured: true,
  transcriptionCreditsConfigured: true,
  budgetMicros: 2_500_000,
  spentMicros: 1_000_000,
  reservedMicros: 0,
  remainingMicros: 1_500_000,
  usedPercent: 40,
  transcribeMinutesLimit: 180,
  transcribeMinutesUsed: 30,
  transcribeMinutesRemaining: 150,
  periodStart: '2026-11-20T00:00:00Z',
  periodEnd: '2026-12-20T00:00:00Z',
  exhausted: false,
};

const INACTIVE_BUDGET: ProAiBudgetDto = {
  ...ACTIVE_BUDGET,
  active: false,
  spentMicros: 0,
  remainingMicros: 0,
  usedPercent: 0,
  transcribeMinutesUsed: 0,
  transcribeMinutesRemaining: 0,
  periodStart: null,
  periodEnd: null,
};

const PLANS: BillingStatusDto['plans'] = [
  { planTier: 'pro_monthly', displayPriceEur: 7.9, billingInterval: 'month', renewsAutomatically: true, durationDays: 0, available: true },
  { planTier: 'pro_annual', displayPriceEur: 59, billingInterval: 'year', renewsAutomatically: true, durationDays: 0, available: true },
  { planTier: 'session_pass_90d', displayPriceEur: 19, billingInterval: 'once', renewsAutomatically: false, durationDays: 90, available: true },
];

function billingStatus(overrides: Partial<BillingStatusDto>): BillingStatusDto {
  return {
    effectivePro: false,
    plan: 'free',
    planTier: 'free',
    planExpiresAt: null,
    subscriptionStatus: null,
    cancelAtPeriodEnd: false,
    currentPeriodStart: null,
    currentPeriodEnd: null,
    renewsAutomatically: false,
    billingProvider: 'mock',
    checkoutEnabled: true,
    paddleEnvironment: null,
    paddleClientToken: null,
    canOpenPortal: false,
    plans: PLANS,
    aiBudget: INACTIVE_BUDGET,
    storageDocsQuotaBytes: 2 * GIB,
    storageVideoQuotaBytes: 5 * GIB,
    ...overrides,
  };
}

const PRO_KEYS: AiKeysListDto = {
  keys: [],
  defaultProvider: null,
  defaultModel: null,
  proIncludedAvailable: true,
  proTranscriptionAvailable: true,
  aiBillingMode: 'auto',
  proDefaultModel: 'openai/gpt-4o-mini',
  proModels: [
    { id: 'openai/gpt-4o-mini', name: 'GPT-4o mini', provider: 'openrouter', inputCostPerMillionUsd: 0.15, outputCostPerMillionUsd: 0.6 },
    { id: 'google/gemini-2.5-flash-lite', name: 'Gemini 2.5 Flash Lite', provider: 'openrouter', inputCostPerMillionUsd: 0.1, outputCostPerMillionUsd: 0.4, vision: true },
  ],
  proBudget: ACTIVE_BUDGET,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function urlOf(input: RequestInfo | URL): string {
  return typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
}

/** Risposta di ripiego realistica: le impostazioni utente complete evitano switch non controllati nel Profilo. */
function fallbackResponse(url: string): Response {
  if (url.endsWith('/api/v1/settings')) {
    return jsonResponse({
      locale: 'it',
      readerPrefs: {},
      defaultProvider: null,
      defaultModel: null,
      desiredRetention: 0.9,
      aiResponseLanguage: 'ui',
      translateTo: 'it',
      timezone: 'Europe/Rome',
      reminderTime: '20:30:00',
      reminderPush: false,
      reminderEmail: false,
      aiBillingMode: 'auto',
      proDefaultModel: null,
    });
  }
  return jsonResponse({});
}

function renderApp(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ThemeProvider>
        <I18nProvider>
          <AuthProvider>
            <MemoryRouter initialEntries={[path]}>
              <AppRoutes />
            </MemoryRouter>
          </AuthProvider>
        </I18nProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

describe('Fase 15 — Piano Pro, checkout e Portafoglio AI incluso', () => {
  beforeEach(() => {
    document.cookie = 'XSRF-TOKEN=f15-csrf';
    window.localStorage.setItem('ancora.locale', 'it');
    resetPaddleLoaderForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.head.querySelectorAll(`script[src="${PADDLE_JS_URL}"]`).forEach((s) => s.remove());
    delete window.Paddle;
  });

  it('F15_resolvesAiProviderForFreeProAndByokModes', () => {
    expect(resolveAiRequestProvider(null)).toBeNull();
    expect(resolveAiRequestProvider({ keys: [], defaultProvider: null, defaultModel: null })).toBeNull();
    expect(resolveAiRequestProvider(PRO_KEYS)).toBe('pro');
    expect(
      resolveAiRequestProvider({
        ...PRO_KEYS,
        aiBillingMode: 'byok',
        keys: [{ provider: 'openai', last4: '9z8x', verifiedAt: '', updatedAt: '' }],
      })
    ).toBe('openai');
    expect(resolveAiRequestProvider({ ...PRO_KEYS, aiBillingMode: 'byok' })).toBeNull();
  });

  it('F15_freeProfileShowsUpgradeCtaAndPlanSelectionRunsMockCheckoutUntilActivation', async () => {
    const user = userEvent.setup();
    let activated = false;
    const calls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = urlOf(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      calls.push(`${method} ${url}`);
      if (url.endsWith('/api/v1/me')) {
        return jsonResponse(activated ? PRO_USER : FREE_USER);
      }
      if (url.endsWith('/api/v1/billing/status')) {
        return jsonResponse(
          activated
            ? billingStatus({ effectivePro: true, plan: 'pro', planTier: 'pro_monthly', aiBudget: ACTIVE_BUDGET, renewsAutomatically: true })
            : billingStatus({})
        );
      }
      if (url.endsWith('/api/v1/billing/checkout') && method === 'POST') {
        expect(JSON.parse(String(init?.body))).toEqual({ planTier: 'pro_annual' });
        return jsonResponse({
          provider: 'mock',
          mode: 'mock',
          transactionId: 'txn_mock_abc123',
          checkoutUrl: 'http://localhost/billing/checkout?mockTxn=txn_mock_abc123&plan=pro_annual',
          paddleEnvironment: null,
          paddleClientToken: null,
          planTier: 'pro_annual',
        });
      }
      if (url.endsWith('/api/v1/billing/mock/complete') && method === 'POST') {
        expect(JSON.parse(String(init?.body))).toEqual({
          transactionId: 'txn_mock_abc123',
          planTier: 'pro_annual',
          outcome: 'paid',
        });
        activated = true;
        return jsonResponse(billingStatus({ effectivePro: true, plan: 'pro', planTier: 'pro_annual', aiBudget: ACTIVE_BUDGET }));
      }
      if (url.includes('/api/v1/ai/keys')) {
        return jsonResponse(activated ? PRO_KEYS : { keys: [], defaultProvider: null, defaultModel: null });
      }
      if (url.includes('/api/v1/ai/usage')) {
        return jsonResponse({ totalRequests: 0, totalInputTokens: 0, totalOutputTokens: 0, byModel: [], recent: [] });
      }
      return fallbackResponse(url);
    });

    renderApp('/profile');

    const section = await screen.findByTestId('profile-plan-section');
    // Per i Free il piano è indicato solo nell'intestazione (nessun badge duplicato nella sezione)
    expect(within(section).queryByTestId('profile-plan-badge')).toBeNull();
    expect(screen.getByTestId('profile-refund-link')).toHaveAttribute('href', '/refund');
    const cta = within(section).getByTestId('profile-upgrade-cta');
    expect(cta).toHaveAttribute('href', '/billing');

    await user.click(cta);
    expect(await screen.findByTestId('billing-plan-pro_annual')).toHaveTextContent('59');
    expect(screen.getByTestId('billing-plan-session_pass_90d')).toHaveTextContent(/nessun rinnovo/i);
    expect(screen.getByTestId('billing-plan-pro_monthly')).toHaveTextContent('7,90');
    expect(screen.getByTestId('billing-refund-guarantee')).toHaveTextContent(/30 giorni/i);
    expect(screen.getByTestId('billing-refund-link')).toHaveAttribute('href', '/refund');

    await user.click(screen.getByTestId('billing-choose-pro_annual'));
    expect(await screen.findByTestId('billing-mock-checkout')).toHaveTextContent('Pro Annuale');

    await user.click(screen.getByTestId('billing-mock-pay'));
    const thankYou = await screen.findByTestId('billing-thank-you');
    expect(thankYou).toHaveTextContent('Benvenuto in Ancora Pro');
    expect(within(thankYou).getByTestId('billing-thank-you-library')).toHaveAttribute('href', '/library');
    await user.click(within(thankYou).getByTestId('billing-thank-you-profile'));

    expect(await screen.findByTestId('billing-activated-banner')).toBeInTheDocument();
    expect(await screen.findByTestId('profile-ai-credits')).toHaveTextContent('$1.50');
    expect(screen.getByTestId('profile-transcribe-minutes')).toHaveTextContent('30 / 180 min');
    expect(calls.some((c) => c.includes('paddle'))).toBe(false);
  });

  it('F15_proProfileShowsBudgetBarsChangesAiModeAndOpensPortal', async () => {
    const user = userEvent.setup();
    const settingsPayloads: unknown[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = urlOf(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.endsWith('/api/v1/me')) {
        return jsonResponse(PRO_USER);
      }
      if (url.endsWith('/api/v1/billing/status')) {
        return jsonResponse(
          billingStatus({
            effectivePro: true,
            plan: 'pro',
            planTier: 'pro_monthly',
            subscriptionStatus: 'active',
            renewsAutomatically: true,
            canOpenPortal: true,
            billingProvider: 'paddle',
            aiBudget: ACTIVE_BUDGET,
          })
        );
      }
      if (url.endsWith('/api/v1/settings') && method === 'PUT') {
        settingsPayloads.push(JSON.parse(String(init?.body)));
        return jsonResponse({});
      }
      if (url.includes('/api/v1/ai/keys')) {
        return jsonResponse(PRO_KEYS);
      }
      if (url.includes('/api/v1/ai/usage')) {
        return jsonResponse({ totalRequests: 0, totalInputTokens: 0, totalOutputTokens: 0, byModel: [], recent: [] });
      }
      return fallbackResponse(url);
    });

    renderApp('/profile');

    const section = await screen.findByTestId('profile-plan-section');
    expect(within(section).getByTestId('profile-plan-badge')).toHaveTextContent('Pro Mensile');
    expect(await screen.findByTestId('profile-byok-optional-note')).toBeInTheDocument();
    expect(within(section).getByTestId('profile-open-portal')).toBeEnabled();

    const modeSelect = await screen.findByTestId('profile-ai-mode-select');
    expect(modeSelect).toHaveValue('auto');
    await user.selectOptions(modeSelect, 'byok');
    await waitFor(() => expect(settingsPayloads).toContainEqual({ aiBillingMode: 'byok' }));

    const modelSelect = await screen.findByTestId('profile-pro-model-select');
    await user.selectOptions(modelSelect, 'google/gemini-2.5-flash-lite');
    await waitFor(() =>
      expect(settingsPayloads).toContainEqual({ proDefaultModel: 'google/gemini-2.5-flash-lite' })
    );
  });

  it('F15_portalButtonUnlocksAfterBrowserBackBfcacheRestore', async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = urlOf(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.endsWith('/api/v1/me')) {
        return jsonResponse(PRO_USER);
      }
      if (url.endsWith('/api/v1/billing/status')) {
        return jsonResponse(
          billingStatus({
            effectivePro: true,
            plan: 'pro',
            planTier: 'session_pass_90d',
            billingProvider: 'paddle',
            canOpenPortal: true,
            aiBudget: ACTIVE_BUDGET,
          })
        );
      }
      if (url.endsWith('/api/v1/billing/portal') && method === 'POST') {
        return jsonResponse({ portalUrl: 'https://sandbox-customer-portal.paddle.com/cpl_test' });
      }
      if (url.includes('/api/v1/ai/keys')) {
        return jsonResponse(PRO_KEYS);
      }
      return fallbackResponse(url);
    });

    // Evita navigazione reale in jsdom e verifica il ciclo busy -> pageshow -> riabilitato
    const assignSpy = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, assign: assignSpy },
    });
    try {
      renderApp('/profile');
      const portalBtn = await screen.findByTestId('profile-open-portal');
      expect(portalBtn).toBeEnabled();

      await user.click(portalBtn);
      await waitFor(() => expect(assignSpy).toHaveBeenCalledWith('https://sandbox-customer-portal.paddle.com/cpl_test'));
      expect(portalBtn).toBeDisabled();

      act(() => {
        window.dispatchEvent(new Event('pageshow'));
      });
      expect(portalBtn).toBeEnabled();
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
    }
  });

  it('F15_sessionPassAndPastDueStatesAreClearlyShown', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = urlOf(input);
      if (url.endsWith('/api/v1/me')) {
        return jsonResponse({ ...PRO_USER, planTier: 'session_pass_90d', planExpiresAt: '2027-02-24T10:00:00Z' });
      }
      if (url.endsWith('/api/v1/billing/status')) {
        return jsonResponse(
          billingStatus({
            effectivePro: true,
            plan: 'pro',
            planTier: 'session_pass_90d',
            planExpiresAt: '2027-02-24T10:00:00Z',
            subscriptionStatus: 'past_due',
            canOpenPortal: true,
            aiBudget: ACTIVE_BUDGET,
          })
        );
      }
      if (url.includes('/api/v1/ai/keys')) {
        return jsonResponse(PRO_KEYS);
      }
      return fallbackResponse(url);
    });

    renderApp('/profile');
    const badge = await screen.findByTestId('profile-plan-badge');
    expect(badge).toHaveTextContent(/Pass Sessione · scade il 24 febbraio 2027/);
    expect(screen.getByTestId('profile-extend-pass')).toHaveAttribute('href', '/billing');
    expect(screen.getByTestId('profile-open-portal')).toHaveTextContent('Vedi ricevute e fatture');
    expect(screen.getByTestId('billing-past-due-banner')).toHaveTextContent('Pagamento da aggiornare');
  });

  it('F15_aiPanelUnlocksWithProCreditsWithoutByokKeysAndShowsBudgetExceededNotice', async () => {
    const user = userEvent.setup();
    const streamBodies: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = urlOf(input);
      if (url.includes('/api/v1/ai/models')) {
        expect(url).toContain('provider=pro');
        return jsonResponse({ provider: 'pro', models: PRO_KEYS.proModels });
      }
      if (url.endsWith('/api/v1/ai/actions')) {
        streamBodies.push(JSON.parse(String(init?.body)));
        return jsonResponse(
          {
            code: 'pro-ai-budget-exceeded',
            title: 'Crediti AI del mese esauriti',
            detail: 'Crediti esauriti',
            periodEnd: '2026-12-20T00:00:00Z',
          },
          402
        );
      }
      return fallbackResponse(url);
    });

    render(
      <MemoryRouter>
        <I18nProvider>
          <AiPanelContent
            documentId="doc-pro-1"
            documentLanguage="it"
            chapterTitle="Capitolo 1"
            selectedQuote="limite di una funzione"
            aiKeys={PRO_KEYS}
            defaultResponseLanguage="ui"
            getActiveSectionText={() => 'Contesto del capitolo'}
            onSaveAsNote={async () => {}}
            onClose={() => {}}
          />
        </I18nProvider>
      </MemoryRouter>
    );

    expect(screen.queryByTestId('ai-no-key-banner')).toBeNull();
    expect(screen.getByTestId('ai-provider-badge')).toHaveTextContent('AI Pro');
    const explain = screen.getByTestId('ai-action-explain');
    expect(explain).toBeEnabled();

    // Il chip precompila la richiesta; l'invio avvia la chiamata con i crediti Pro
    await user.click(explain);
    await user.click(screen.getByTestId('ai-send-question'));
    const banner = await screen.findByTestId('ai-error-banner');
    expect(banner).toHaveTextContent(/si rinnovano il 20 dicembre/);
    expect(within(banner).getByRole('link')).toHaveAttribute('href', '/profile');
    expect(streamBodies[0]).toMatchObject({ provider: 'pro', model: 'openai/gpt-4o-mini' });
  });

  it('F15_studioWorkspaceGridIsEnabledForProUserWithoutKeys', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = urlOf(input);
      if (url.includes('/api/v1/ai/models')) {
        return jsonResponse({ provider: 'pro', models: PRO_KEYS.proModels });
      }
      if (url.includes('/studio/artifacts')) {
        return jsonResponse([]);
      }
      return fallbackResponse(url);
    });

    render(
      <MemoryRouter>
        <I18nProvider>
          <StudioWorkspacePanel
            documentId="doc-pro-studio"
            documentLanguage="it"
            renderKind="pdf"
            currentUnit={3}
            totalUnits={120}
            readerReadyTick={1}
            chapterTitle="Cap. 1"
            activeTab="ai"
            onChangeTab={() => {}}
            externalRangePreset={null}
            activeChapterRange={null}
            selectedQuote={null}
            activeSnip={null}
            onClearSnip={() => {}}
            onStartSnip={() => {}}
            initialAction={null}
            aiKeys={PRO_KEYS}
            defaultResponseLanguage="ui"
            highlights={[]}
            notes={[]}
            colorFilter="all"
            onChangeColorFilter={() => {}}
            extractUnitRangeText={async () => '[p. 3] Il limite di una funzione.'}
            getActiveSectionText={() => '[p. 3] Il limite'}
            onJumpCitation={() => {}}
            onJumpToHighlight={() => {}}
            onSaveAsNote={async () => {}}
            onConfirmCard={async () => {}}
            onSaveStudioCard={async () => {}}
            onAddFreeNote={async () => {}}
            onUpdateFreeNote={async () => {}}
            onDeleteFreeNote={() => {}}
            onUpdateHighlightNote={async () => {}}
            onDeleteHighlight={() => {}}
            onClose={() => {}}
          />
        </I18nProvider>
      </MemoryRouter>
    );

    expect(screen.queryByTestId('ai-no-key-banner')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('studio-gen-summary')).toBeEnabled());
  });

  it('hidesNoKeyBannerWhileAiKeysAreStillLoadingInAiPanelAndStudio', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = urlOf(input);
      if (url.includes('/studio/artifacts')) {
        return jsonResponse([]);
      }
      return fallbackResponse(url);
    });

    const { rerender, unmount } = render(
      <MemoryRouter>
        <I18nProvider>
          <AiPanelContent
            documentId="doc-loading-keys"
            documentLanguage="it"
            chapterTitle="Capitolo 1"
            selectedQuote="limite di una funzione"
            aiKeys={null}
            defaultResponseLanguage="ui"
            getActiveSectionText={() => 'Contesto'}
            onSaveAsNote={async () => {}}
            onClose={() => {}}
          />
        </I18nProvider>
      </MemoryRouter>
    );

    expect(screen.queryByTestId('ai-no-key-banner')).toBeNull();
    expect(screen.getByTestId('ai-provider-badge')).toHaveTextContent('…');
    expect(screen.getByTestId('ai-action-explain')).toBeDisabled();

    rerender(
      <MemoryRouter>
        <I18nProvider>
          <AiPanelContent
            documentId="doc-loading-keys"
            documentLanguage="it"
            chapterTitle="Capitolo 1"
            selectedQuote="limite di una funzione"
            aiKeys={{ keys: [], defaultProvider: null, defaultModel: null }}
            defaultResponseLanguage="ui"
            getActiveSectionText={() => 'Contesto'}
            onSaveAsNote={async () => {}}
            onClose={() => {}}
          />
        </I18nProvider>
      </MemoryRouter>
    );

    expect(screen.getByTestId('ai-no-key-banner')).toBeInTheDocument();
    unmount();

    render(
      <MemoryRouter>
        <I18nProvider>
          <StudioWorkspacePanel
            documentId="doc-loading-studio"
            documentLanguage="it"
            renderKind="pdf"
            currentUnit={1}
            totalUnits={10}
            readerReadyTick={1}
            chapterTitle="Cap. 1"
            activeTab="ai"
            onChangeTab={() => {}}
            externalRangePreset={null}
            activeChapterRange={null}
            selectedQuote={null}
            activeSnip={null}
            onClearSnip={() => {}}
            onStartSnip={() => {}}
            initialAction={null}
            aiKeys={null}
            defaultResponseLanguage="ui"
            highlights={[]}
            notes={[]}
            colorFilter="all"
            onChangeColorFilter={() => {}}
            extractUnitRangeText={async () => '[p. 1] Testo'}
            getActiveSectionText={() => '[p. 1] Testo'}
            onJumpCitation={() => {}}
            onJumpToHighlight={() => {}}
            onSaveAsNote={async () => {}}
            onConfirmCard={async () => {}}
            onSaveStudioCard={async () => {}}
            onAddFreeNote={async () => {}}
            onUpdateFreeNote={async () => {}}
            onDeleteFreeNote={() => {}}
            onUpdateHighlightNote={async () => {}}
            onDeleteHighlight={() => {}}
            onClose={() => {}}
          />
        </I18nProvider>
      </MemoryRouter>
    );

    expect(screen.queryByTestId('ai-no-key-banner')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('studio-gen-summary')).toBeDisabled());
  });

  it('F15_adminGrantsAndRevokesProWithOptionalExpiry', async () => {
    const user = userEvent.setup();
    const planCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    let betaPlan: 'free' | 'pro' = 'free';
    const admin: MeProfile = { ...FREE_USER, id: 'admin-1', email: 'admin@esempio.it', role: 'admin' };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = urlOf(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.endsWith('/api/v1/me')) {
        return jsonResponse(admin);
      }
      if (url.includes('/api/v1/admin/metrics')) {
        return jsonResponse({
          totalUsers: 2,
          activeUsersLast7Days: 2,
          retention7dPercent: 50,
          dailyReviewsPerActiveUser: 12,
          documentsWithHighlightPercent: 60,
          onboardingCompletedPercent: 90,
          failedProcessingPercent: 0,
          openBlockingFeedbackCount: 0,
          openFeedbackCount: 0,
          failedJobsCount: 0,
          openTakedownsCount: 0,
          proUsersCount: 3,
          sessionPassUsersCount: 1,
          monthlyProAiSpendUsd: 4.2,
        });
      }
      if (url.includes('/api/v1/admin/users/beta-1/plan') && method === 'PATCH') {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        planCalls.push({ url, body });
        betaPlan = body.plan === 'pro' ? 'pro' : 'free';
        return jsonResponse({});
      }
      if (url.includes('/api/v1/admin/users')) {
        return jsonResponse({
          items: [
            {
              id: 'beta-1',
              email: 'beta@esempio.it',
              displayName: 'Beta',
              role: 'user',
              status: 'active',
              plan: betaPlan,
              planTier: betaPlan === 'pro' ? 'admin_comp' : 'free',
              planExpiresAt: null,
              storageUsedBytes: 0,
              videoUsedBytes: 0,
              onboardingCompleted: true,
              lastActiveAt: '2026-11-25T10:00:00Z',
              createdAt: '2026-11-01T10:00:00Z',
            },
          ],
          totalCount: 1,
        });
      }
      if (url.includes('/api/v1/admin/')) {
        return jsonResponse({ items: [] });
      }
      return fallbackResponse(url);
    });

    renderApp('/admin');

    const metrics = await screen.findByTestId('admin-pro-metrics');
    expect(metrics).toHaveTextContent('3');
    expect(metrics).toHaveTextContent('$4.20');

    await user.click(screen.getByRole('button', { name: /Utenti/i }));
    await user.selectOptions(await screen.findByTestId('admin-grant-duration'), '30');
    const grantBtn = await screen.findByTestId('admin-toggle-plan-beta-1');
    expect(grantBtn).toHaveTextContent('Concedi Pro');
    await user.click(grantBtn);

    await waitFor(() => expect(planCalls).toHaveLength(1));
    const grantCall = planCalls.at(0);
    expect(grantCall?.body.plan).toBe('pro');
    expect(typeof grantCall?.body.expiresAt).toBe('string');
    expect(await screen.findByTestId('admin-user-plan-beta-1')).toHaveTextContent('admin_comp');

    await user.click(await screen.findByTestId('admin-toggle-plan-beta-1'));
    await waitFor(() => expect(planCalls).toHaveLength(2));
    expect(planCalls.at(1)?.body).toMatchObject({ plan: 'free', expiresAt: null });
  });

  it('F15_NF20_paddleJsIsInjectedOnlyOnDemandAndOnlyOnce', async () => {
    expect(document.head.querySelector(`script[src="${PADDLE_JS_URL}"]`)).toBeNull();
    const environmentSet = vi.fn();
    const initialize = vi.fn();

    const first = loadPaddleJs('sandbox', 'test_token');
    const second = loadPaddleJs('sandbox', 'test_token');
    const scripts = document.head.querySelectorAll(`script[src="${PADDLE_JS_URL}"]`);
    expect(scripts).toHaveLength(1);

    window.Paddle = {
      Environment: { set: environmentSet },
      Initialize: initialize,
      Checkout: { open: vi.fn() },
    };
    (scripts[0] as HTMLScriptElement).onload?.(new Event('load'));

    await expect(first).resolves.toBe(window.Paddle);
    await expect(second).resolves.toBe(window.Paddle);
    expect(environmentSet).toHaveBeenCalledWith('sandbox');
    expect(initialize).toHaveBeenCalledTimes(1);
    expect(initialize.mock.calls.at(0)?.at(0)).toMatchObject({ token: 'test_token' });
  });

  it('F15_paddleOverlayClosesAutomaticallyOnCheckoutCompletedAndShowsThankYouScreen', async () => {
    const user = userEvent.setup();
    let eventCb: ((event: { name?: string }) => void) | undefined;
    let proActive = false;
    const openSpy = vi.fn();
    const closeSpy = vi.fn(() => {
      // Simula Paddle.js che emette checkout.closed sincronamente quando chiudiamo l'overlay
      eventCb?.({ name: 'checkout.closed' });
    });
    window.Paddle = {
      Environment: { set: vi.fn() },
      Initialize: vi.fn((opts) => {
        eventCb = opts.eventCallback;
      }),
      Checkout: { open: openSpy, close: closeSpy },
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = urlOf(input);
      if (url.endsWith('/api/v1/me')) {
        return jsonResponse(proActive ? PRO_USER : FREE_USER);
      }
      if (url.endsWith('/api/v1/billing/public-config')) {
        return jsonResponse({
          billingProvider: 'paddle',
          checkoutEnabled: true,
          paddleEnvironment: 'sandbox',
          paddleClientToken: 'test_client_tok',
        });
      }
      if (url.endsWith('/api/v1/billing/status')) {
        return jsonResponse(
          proActive
            ? billingStatus({
                effectivePro: true,
                plan: 'pro',
                planTier: 'session_pass_90d',
                planExpiresAt: '2027-03-23T10:00:00Z',
                billingProvider: 'paddle',
                aiBudget: ACTIVE_BUDGET,
              })
            : billingStatus({ billingProvider: 'paddle' })
        );
      }
      if (url.includes('/api/v1/ai/keys')) {
        return jsonResponse(PRO_KEYS);
      }
      if (url.includes('/api/v1/ai/usage')) {
        return jsonResponse({ totalRequests: 0, totalInputTokens: 0, totalOutputTokens: 0, byModel: [], recent: [] });
      }
      return fallbackResponse(url);
    });

    renderApp('/billing/checkout?_ptxn=txn_01paddle&plan=session_pass_90d');

    await waitFor(() =>
      expect(openSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          transactionId: 'txn_01paddle',
          customer: { email: FREE_USER.email },
          settings: expect.objectContaining({
            displayMode: 'overlay',
            variant: 'one-page',
            theme: 'light',
            locale: 'it',
          }),
        })
      )
    );

    // Chiusura prima del pagamento -> card calma con azione "Riapri pagamento"
    act(() => {
      eventCb?.({ name: 'checkout.closed' });
    });
    expect(await screen.findByTestId('billing-checkout-closed')).toHaveTextContent('Nessun addebito effettuato');
    await user.click(screen.getByTestId('billing-reopen-checkout'));
    await waitFor(() => expect(openSpy).toHaveBeenCalledTimes(2));

    // Completamento pagamento -> chiusura overlay automatica + schermata di ringraziamento Pass Sessione
    proActive = true;
    act(() => {
      eventCb?.({ name: 'checkout.completed' });
    });

    await waitFor(() => expect(closeSpy).toHaveBeenCalled());
    const thankYou = await screen.findByTestId('billing-thank-you');
    expect(thankYou).toHaveTextContent('Il tuo Pass Sessione è attivo');
    expect(thankYou).toHaveTextContent(/23 marzo 2027/);
    expect(within(thankYou).getByTestId('billing-thank-you-library')).toHaveAttribute('href', '/library');
    expect(within(thankYou).getByTestId('billing-thank-you-profile')).toHaveAttribute(
      'href',
      '/profile?billing=activated'
    );
  });

  it('F15_publicBillingCheckoutWithoutTxnShowsPlansPricingAndLegalLinksWithoutLoadingPaddle', async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = urlOf(input);
      if (url.endsWith('/api/v1/me')) {
        return new Response(null, { status: 401 });
      }
      return fallbackResponse(url);
    });

    renderApp('/billing/checkout');

    const overview = await screen.findByTestId('billing-public-overview');
    expect(overview).toHaveTextContent('Ancora Pro — Piani e prezzi');
    expect(screen.getByTestId('billing-public-plan-pro_monthly')).toHaveTextContent('7,90');
    expect(screen.getByTestId('billing-public-plan-pro_annual')).toHaveTextContent('59');
    expect(screen.getByTestId('billing-public-plan-session_pass_90d')).toHaveTextContent('19');
    expect(screen.getByTestId('billing-public-signin-cta')).toHaveAttribute('href', '/login');
    expect(screen.getByTestId('billing-public-demo-cta')).toHaveAttribute('href', '/demo');
    expect(screen.getByTestId('billing-public-website-cta')).toHaveAttribute('href', 'https://ancora.study/');
    expect(within(overview).getByRole('link', { name: "Termini d'uso" })).toHaveAttribute('href', '/terms');
    expect(within(overview).getByRole('link', { name: 'Informativa privacy' })).toHaveAttribute('href', '/privacy');
    expect(within(overview).getByRole('link', { name: 'Politica di rimborso' })).toHaveAttribute('href', '/refund');
    // NF-20: senza _ptxn Paddle.js non viene caricato
    expect(document.head.querySelector(`script[src="${PADDLE_JS_URL}"]`)).toBeNull();

    // Cambio lingua EN aggiorna testi e link verso ancora.study/en/
    await user.click(within(overview).getByRole('button', { name: 'EN' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Ancora Pro — Plans & Pricing' })).toBeInTheDocument();
    expect(screen.getByTestId('billing-public-website-cta')).toHaveAttribute('href', 'https://ancora.study/en/');
  });

  it('F15_rootRouteShowsPublicHomeWithoutLoginWallForGuestsAndRedirectsAuthenticatedUsers', async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = urlOf(input);
      if (url.endsWith('/api/v1/me')) {
        return new Response(null, { status: 401 });
      }
      return fallbackResponse(url);
    });

    const firstRender = renderApp('/');
    const main = await screen.findByTestId('public-home-main');
    expect(main).toHaveTextContent('Leggi, sottolinea e studia');
    expect(screen.getByTestId('public-home-plan-free')).toHaveTextContent('0');
    expect(screen.getByTestId('public-home-plan-pro_monthly')).toHaveTextContent('7,90');
    expect(screen.getByTestId('public-home-plan-pro_annual')).toHaveTextContent('59');
    expect(screen.getByTestId('public-home-plan-session_pass_90d')).toHaveTextContent('19');
    expect(screen.getByTestId('public-home-demo-cta')).toHaveAttribute('href', '/demo');
    expect(screen.getByTestId('public-home-website-link')).toHaveAttribute('href', 'https://ancora.study/');
    expect(document.head.querySelector(`script[src="${PADDLE_JS_URL}"]`)).toBeNull();

    // Switch a EN (come vede un visitatore/crawler internazionale)
    await user.click(screen.getByTestId('public-home-locale-toggle'));
    expect(
      await screen.findByRole('heading', { level: 1, name: /Read, highlight, and study/i })
    ).toBeInTheDocument();
    expect(screen.getByTestId('public-home-website-link')).toHaveAttribute('href', 'https://ancora.study/en/');
    firstRender.unmount();

    // Utente autenticato su / continua a entrare direttamente in /library senza passare dalla home pubblica
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = urlOf(input);
      if (url.endsWith('/api/v1/me')) {
        return jsonResponse(FREE_USER);
      }
      if (url.endsWith('/api/v1/review/stats')) {
        return jsonResponse({ dueTodayCount: 0 });
      }
      if (url.includes('/api/v1/documents')) {
        return jsonResponse({ items: [], nextCursor: null, totalCount: 0 });
      }
      if (url.includes('/api/v1/projects')) {
        return jsonResponse({ items: [] });
      }
      if (url.includes('/api/v1/tags')) {
        return jsonResponse({ items: [] });
      }
      return fallbackResponse(url);
    });
    window.localStorage.setItem('ancora.locale', 'it');
    renderApp('/');
    expect(await screen.findByRole('navigation', { name: 'Navigazione principale' })).toBeInTheDocument();
    expect(screen.queryByTestId('public-home-main')).toBeNull();
  });
});
