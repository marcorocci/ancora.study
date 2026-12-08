import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanAndBillingSection } from '../components/billing/PlanAndBillingSection';
import { I18nProvider } from '../i18n/I18nProvider';
import {
  type AiKeysListDto,
  describeAiError,
  resolveAiRequestProvider,
  TRIAL_BUDGET_EXCEEDED_CODE,
} from '../lib/aiApi';
import { ApiError } from '../lib/api';
import type { BillingStatusDto, TrialAiBudgetDto } from '../lib/billingApi';
import { AiPanelContent } from '../readers/AiPanel';
import { StudioWorkspacePanel } from '../readers/StudioWorkspacePanel';

const GIB = 1024 * 1024 * 1024;

function trialBudget(overrides: Partial<TrialAiBudgetDto> = {}): TrialAiBudgetDto {
  return {
    enabled: true,
    status: 'available',
    budgetMicros: 150_000,
    spentMicros: 30_000,
    reservedMicros: 0,
    remainingMicros: 120_000,
    usedPercent: 20,
    actionsUsed: 4,
    dailyActionsLimit: 20,
    dailyActionsUsed: 4,
    exhausted: false,
    ...overrides,
  };
}

function trialKeys(overrides: Partial<AiKeysListDto> = {}): AiKeysListDto {
  return {
    keys: [],
    defaultProvider: null,
    defaultModel: null,
    proIncludedAvailable: false,
    proTranscriptionAvailable: false,
    aiBillingMode: 'auto',
    trialAiAvailable: true,
    trialDefaultModel: 'openai/gpt-4o-mini',
    trialModels: [
      {
        id: 'openai/gpt-4o-mini',
        name: 'GPT-4o mini',
        provider: 'openrouter',
        inputCostPerMillionUsd: 0.15,
        outputCostPerMillionUsd: 0.6,
      },
    ],
    trialBudget: trialBudget(),
    proCheckoutEnabled: true,
    ...overrides,
  };
}

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Fase 19 — Crediti AI di prova (F-190..F-193)', () => {
  beforeEach(() => {
    window.localStorage.setItem('ancora.locale', 'it');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('resolveAiRequestProvider applica precedenza pro > byok > trial > null', () => {
    expect(resolveAiRequestProvider(trialKeys())).toBe('trial');
    expect(
      resolveAiRequestProvider(
        trialKeys({
          keys: [{ provider: 'openai', last4: '1234', verifiedAt: '2026-12-08T00:00:00Z', updatedAt: '2026-12-08T00:00:00Z' }],
          defaultProvider: 'openai',
          trialAiAvailable: false,
        })
      )
    ).toBe('openai');
    expect(
      resolveAiRequestProvider(
        trialKeys({
          proIncludedAvailable: true,
          aiBillingMode: 'auto',
          trialAiAvailable: false,
        })
      )
    ).toBe('pro');
    expect(resolveAiRequestProvider(trialKeys({ trialAiAvailable: false }))).toBeNull();
  });

  it('describeAiError traduce tutti i codici di errore del trial', () => {
    const t = (k: string) => k;
    expect(describeAiError(new ApiError(402, { code: TRIAL_BUDGET_EXCEEDED_CODE }), t, 'it')).toBe(
      'ai.trialExhaustedDesc'
    );
    expect(describeAiError(new ApiError(429, { code: 'trial-ai-daily-limit' }), t, 'it')).toBe(
      'ai.trialDailyLimitDesc'
    );
    expect(describeAiError(new ApiError(429, { code: 'trial-ai-concurrency-limit' }), t, 'it')).toBe(
      'ai.trialConcurrencyLimit'
    );
    expect(describeAiError(new ApiError(503, { code: 'trial-ai-paused' }), t, 'it')).toBe(
      'ai.trialPausedDesc'
    );
    expect(describeAiError(new ApiError(400, { code: 'trial-model-not-allowed' }), t, 'it')).toBe(
      'ai.trialModelNotAllowed'
    );
  });

  it('StudioWorkspacePanel sblocca i pulsanti in prova, mostra barra residuo e aggiorna aiKeys dopo generazione', async () => {
    const onRefreshAiKeys = vi.fn();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/studio/artifacts')) {
        return jsonRes({ artifacts: [] });
      }
      if (url.includes('/ai/models')) {
        return jsonRes({
          provider: 'trial',
          models: [
            {
              id: 'openai/gpt-4o-mini',
              name: 'GPT-4o mini',
              provider: 'openrouter',
              inputCostPerMillionUsd: 0.15,
              outputCostPerMillionUsd: 0.6,
            },
          ],
        });
      }
      if (url.includes('/studio/generate')) {
        return jsonRes({
          artifact: {
            id: 'art-trial-1',
            kind: 'summary',
            title: 'Sintesi Ohm',
            rangeLabel: 'p. 1',
            createdAt: '2026-12-08T10:00:00Z',
            payload: { title: 'Sintesi Ohm', overview: 'Panoramica', keyPoints: ['I=V/R'], sections: [] },
          },
        });
      }
      return jsonRes({});
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <I18nProvider>
          <StudioWorkspacePanel
            documentId="doc-trial-1"
            documentLanguage="it"
            renderKind="pdf"
            currentUnit={1}
            totalUnits={10}
            chapterTitle="Legge di Ohm"
            activeTab="ai"
            onChangeTab={() => {}}
            externalRangePreset={null}
            selectedQuote={null}
            onClearSelection={() => {}}
            aiKeys={trialKeys()}
            onRefreshAiKeys={onRefreshAiKeys}
            defaultResponseLanguage="ui"
            highlights={[]}
            notes={[]}
            cards={[]}
            colorFilter="all"
            onChangeColorFilter={() => {}}
            extractUnitRangeText={async () => 'La legge di Ohm stabilisce che I = V / R.'}
            getActiveSectionText={() => 'La legge di Ohm stabilisce che I = V / R.'}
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

    expect(screen.getByTestId('studio-trial-bar')).toHaveTextContent('80%');
    expect(screen.queryByTestId('ai-no-key-banner')).not.toBeInTheDocument();
    const summaryBtn = screen.getByTestId('studio-gen-summary');
    await waitFor(() => {
      expect(summaryBtn).toBeEnabled();
    });

    await user.click(summaryBtn);
    await user.click(await screen.findByTestId('studio-tool-confirm-generate'));

    await waitFor(() => {
      expect(onRefreshAiKeys).toHaveBeenCalled();
    });
  });

  it('AiPanel mostra stati email_unverified, exhausted (con e senza checkout Pro) e global_cap_reached', () => {
    const baseProps = {
      documentId: 'doc-1',
      documentLanguage: 'it',
      chapterTitle: 'Cap. 1',
      selectedQuote: null,
      onClearSelection: () => {},
      defaultResponseLanguage: 'ui',
      getActiveSectionText: () => 'Testo',
      onSaveAsNote: async () => {},
      onClose: () => {},
    };

    const { rerender } = render(
      <MemoryRouter>
        <I18nProvider>
          <AiPanelContent
            {...baseProps}
            aiKeys={trialKeys({
              trialAiAvailable: false,
              trialBudget: trialBudget({ status: 'email_unverified' }),
            })}
          />
        </I18nProvider>
      </MemoryRouter>
    );
    expect(screen.getByTestId('ai-no-key-banner')).toHaveTextContent(/Conferma la tua email/i);
    expect(screen.queryByRole('link', { name: 'Passa a Pro' })).not.toBeInTheDocument();

    // Esaurito con checkout attivo -> propone sia Passa a Pro (/billing) sia Profilo
    rerender(
      <MemoryRouter>
        <I18nProvider>
          <AiPanelContent
            {...baseProps}
            aiKeys={trialKeys({
              trialAiAvailable: false,
              proCheckoutEnabled: true,
              trialBudget: trialBudget({ status: 'exhausted', remainingMicros: 0, usedPercent: 100, exhausted: true }),
            })}
          />
        </I18nProvider>
      </MemoryRouter>
    );
    expect(screen.getByTestId('ai-no-key-banner')).toHaveTextContent(/Prova AI gratuita completata/i);
    expect(screen.getByRole('link', { name: 'Passa a Pro' })).toHaveAttribute('href', '/billing');
    expect(screen.getByRole('link', { name: /Aggiungi una chiave in Profilo/i })).toHaveAttribute('href', '/profile');

    // Esaurito con checkout spento -> niente link morto a /billing
    rerender(
      <MemoryRouter>
        <I18nProvider>
          <AiPanelContent
            {...baseProps}
            aiKeys={trialKeys({
              trialAiAvailable: false,
              proCheckoutEnabled: false,
              trialBudget: trialBudget({ status: 'already_claimed', remainingMicros: 0, usedPercent: 100, exhausted: true }),
            })}
          />
        </I18nProvider>
      </MemoryRouter>
    );
    expect(screen.queryByRole('link', { name: 'Passa a Pro' })).not.toBeInTheDocument();

    // Pausa globale -> messaggio dedicato
    rerender(
      <MemoryRouter>
        <I18nProvider>
          <AiPanelContent
            {...baseProps}
            aiKeys={trialKeys({
              trialAiAvailable: false,
              proCheckoutEnabled: false,
              trialBudget: trialBudget({ status: 'global_cap_reached' }),
            })}
          />
        </I18nProvider>
      </MemoryRouter>
    );
    expect(screen.getByTestId('ai-no-key-banner')).toHaveTextContent(/Prova AI in pausa per oggi/i);
  });

  it('PlanAndBillingSection mostra la barra dei crediti AI di prova nel Profilo per utente Free', async () => {
    const status: BillingStatusDto = {
      effectivePro: false,
      plan: 'free',
      planTier: 'free',
      planExpiresAt: null,
      subscriptionStatus: null,
      cancelAtPeriodEnd: false,
      currentPeriodStart: null,
      currentPeriodEnd: null,
      renewsAutomatically: false,
      billingProvider: 'disabled',
      checkoutEnabled: false,
      paddleEnvironment: null,
      paddleClientToken: null,
      canOpenPortal: false,
      plans: [],
      aiBudget: {
        active: false,
        textCreditsConfigured: true,
        transcriptionCreditsConfigured: false,
        budgetMicros: 0,
        spentMicros: 0,
        reservedMicros: 0,
        remainingMicros: 0,
        usedPercent: 0,
        transcribeMinutesLimit: 0,
        transcribeMinutesUsed: 0,
        transcribeMinutesRemaining: 0,
        periodStart: null,
        periodEnd: null,
        exhausted: false,
      },
      storageDocsQuotaBytes: 2 * GIB,
      storageVideoQuotaBytes: 5 * GIB,
      trialBudget: trialBudget({ usedPercent: 35 }),
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/api/v1/billing/status')) {
        return jsonRes(status);
      }
      return jsonRes({});
    });

    render(
      <MemoryRouter>
        <I18nProvider>
          <PlanAndBillingSection
            aiBillingMode="auto"
            proDefaultModel={null}
            proModels={[]}
            onAiSettingsChanged={() => {}}
          />
        </I18nProvider>
      </MemoryRouter>
    );

    expect(await screen.findByTestId('profile-trial-ai-credits')).toHaveTextContent('65%');
  });
});
