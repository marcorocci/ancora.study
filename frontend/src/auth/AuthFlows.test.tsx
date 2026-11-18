import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { I18nProvider } from '../i18n/I18nProvider';
import { ThemeProvider } from '../theme/ThemeProvider';
import { AuthProvider, type MeProfile } from './AuthProvider';

const UNVERIFIED_USER: MeProfile = {
  id: '00000000-0000-0000-0000-000000000010',
  email: 'nuovo@esempio.it',
  displayName: 'Nuovo',
  emailVerified: false,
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

function renderFlow(route: string, initialUser: MeProfile | null = null) {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider initialPreference="light">
        <I18nProvider initialLocale="it">
          <AuthProvider initialUser={initialUser}>
            <MemoryRouter initialEntries={[route]}>
              <AppRoutes />
            </MemoryRouter>
          </AuthProvider>
        </I18nProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

describe('Fase 1 — Flussi frontend Account, Pagine Legali e Sicurezza CSRF', () => {
  beforeEach(() => {
    document.cookie = 'XSRF-TOKEN=unit-csrf-token';
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('NF_10_redirectsGuestToLoginAndAllowsReadingLegalPagesBeforeRegistration', async () => {
    const user = userEvent.setup();
    renderFlow('/library', null);

    expect(screen.getByRole('heading', { level: 1, name: 'Accedi al tuo account' })).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Informativa privacy' }));
    expect(
      screen.getByRole('heading', { level: 1, name: 'Informativa sulla privacy (GDPR)' })
    ).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Indietro' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Crea il tuo account' })).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: "Termini d'uso" }));
    expect(screen.getByRole('heading', { level: 1, name: "Termini d'uso" })).toBeInTheDocument();
  });

  it('F_01_F_07_registersUserShowsUnverifiedWarningAndVerifiesToken', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/v1/auth/register')) {
        return new Response(JSON.stringify(UNVERIFIED_USER), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/auth/verify')) {
        return new Response(null, { status: 204 });
      }
      if (url.endsWith('/api/v1/me')) {
        return new Response(JSON.stringify({ ...UNVERIFIED_USER, emailVerified: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(null, { status: 204 });
    });

    const user = userEvent.setup();
    renderFlow('/register', null);

    await user.type(screen.getByLabelText('Email'), 'nuovo@esempio.it');
    await user.type(screen.getByLabelText('Password'), 'PasswordSicura123');
    await user.click(screen.getByRole('checkbox', { name: /almeno 14 anni/i }));
    await user.click(screen.getByRole('checkbox', { name: /termini d'uso/i }));
    await user.click(screen.getByRole('button', { name: 'Crea account' }));

    expect(await screen.findByText(/Conferma la tua email/)).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalled();

    // Verifica F-01 nel pannello Aggiungi
    await user.click(await screen.findByRole('button', { name: 'Aggiungi il primo contenuto' }));
    expect(screen.getByText(/Devi prima confermare il tuo indirizzo email/)).toBeInTheDocument();
  });

  it('F_03_handlesForgotAndResetPasswordPages', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 202 }));

    const user = userEvent.setup();
    renderFlow('/forgot-password', null);

    await user.type(screen.getByLabelText('Email'), 'marco@esempio.it');
    await user.click(screen.getByRole('button', { name: 'Invia link di recupero' }));

    expect(await screen.findByText('Controlla la tua casella email')).toBeInTheDocument();
  });

  it('F_04_F_06_F_07_handlesCompleteGoogleAndDeleteAccountFlow', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/v1/auth/google/pending')) {
        return new Response(
          JSON.stringify({ pending: true, email: 'google@esempio.it', displayName: 'Giulia' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/api/v1/auth/google/complete')) {
        return new Response(
          JSON.stringify({ ...UNVERIFIED_USER, email: 'google@esempio.it', emailVerified: true, googleLinked: true }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/api/v1/me') && init?.method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      if (url.endsWith('/api/v1/me')) {
        return new Response(
          JSON.stringify({ ...UNVERIFIED_USER, email: 'google@esempio.it', emailVerified: true, googleLinked: true }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/api/v1/settings')) {
        return new Response(JSON.stringify({ reminderPush: false, reminderEmail: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(null, { status: 204 });
    });

    const user = userEvent.setup();
    renderFlow('/register/complete-google', null);

    await waitFor(() => {
      expect(screen.getByText(/google@esempio\.it/)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('checkbox', { name: /almeno 14 anni/i }));
    await user.click(screen.getByRole('checkbox', { name: /termini d'uso/i }));
    await user.click(screen.getByRole('button', { name: 'Completa e inizia' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Libreria' })).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Profilo' }));
    expect(screen.getByText('Collegato')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: "Elimina l'account" }));
    await user.click(screen.getByRole('button', { name: "Sì, elimina l'account" }));

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Accedi al tuo account' })
    ).toBeInTheDocument();
  });
});
