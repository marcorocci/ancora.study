import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from './App';
import { AuthProvider, type MeProfile } from './auth/AuthProvider';
import { ErrorState, LoadingState } from './components/ui/ScreenStates';
import { I18nProvider } from './i18n/I18nProvider';
import { initTelemetry } from './lib/telemetry';
import { ThemeProvider } from './theme/ThemeProvider';

const MOCK_USER: MeProfile = {
  id: '00000000-0000-0000-0000-000000000001',
  email: 'marco@esempio.it',
  displayName: 'Marco',
  emailVerified: true,
  locale: 'it',
  role: 'user',
  plan: 'free',
  storageUsedBytes: 0,
  storageQuotaBytes: 2 * 1024 * 1024 * 1024,
  videoUsedBytes: 0,
  videoQuotaBytes: 5 * 1024 * 1024 * 1024,
  onboardingCompleted: false,
  googleLinked: false,
  createdAt: '2026-11-18T00:00:00Z',
};

function renderAuthenticatedAt(route = '/library', user: MeProfile | null = MOCK_USER) {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider initialPreference="light">
        <I18nProvider initialLocale="it">
          <AuthProvider initialUser={user}>
            <MemoryRouter initialEntries={[route]}>
              <AppRoutes />
            </MemoryRouter>
          </AuthProvider>
        </I18nProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

describe('Fase 0 — Navigazione principale, stati schermata e telemetria', () => {
  beforeEach(() => {
    document.cookie = 'XSRF-TOKEN=test-csrf-token';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ reminderPush: false, reminderEmail: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('NF_30_NF_32_navigatesAcrossLibraryStudySearchAndProfileAndOpensAddSheet', async () => {
    const user = userEvent.setup();
    renderAuthenticatedAt('/library');

    expect(screen.getByRole('heading', { level: 1, name: 'Libreria' })).toBeInTheDocument();
    expect(await screen.findByText('La tua libreria è vuota')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Aggiungi il primo contenuto' }));
    expect(screen.getByRole('dialog', { name: 'Aggiungi alla libreria' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Chiudi' }));

    await user.click(screen.getByRole('link', { name: 'Studio' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Studio' })).toBeInTheDocument();
    expect(screen.getByText('Nessuna carta in scadenza')).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Cerca' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Cerca' })).toBeInTheDocument();
    const searchInput = screen.getByLabelText('Cerca in libri, note e trascrizioni');
    await user.type(searchInput, 'Manzoni');
    expect(await screen.findByText(/«Manzoni»/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancella la ricerca' }));
    expect(searchInput).toHaveValue('');

    await user.click(screen.getByRole('link', { name: 'Profilo' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Marco' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'English' }));
    expect(await screen.findByText('Free Plan')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Dark' }));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('NF_25_showsAndHidesOfflineBannerWhenNetworkChanges', () => {
    renderAuthenticatedAt('/library');
    expect(screen.queryByText(/Sei senza rete/)).not.toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(screen.getByText(/Sei senza rete/)).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(screen.queryByText(/Sei senza rete/)).not.toBeInTheDocument();
  });

  it('NF_30_rendersLoadingAndErrorStatesWithRetryCallback', async () => {
    const onRetry = vi.fn();
    const user = userEvent.setup();

    render(
      <I18nProvider initialLocale="it">
        <LoadingState />
        <ErrorState onRetry={onRetry} />
      </I18nProvider>
    );

    expect(screen.getByRole('status', { name: 'Caricamento in corso…' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Riprova' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('NF_43_NF_44_initTelemetryIsNoOpWhenEnvVarsAreUnset', async () => {
    await expect(initTelemetry()).resolves.toBeUndefined();
    expect(document.querySelector('script[data-ancora-umami="true"]')).toBeNull();
  });
});
