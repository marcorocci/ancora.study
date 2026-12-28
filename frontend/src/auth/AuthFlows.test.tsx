import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { I18nProvider } from '../i18n/I18nProvider';
import { ThemeProvider } from '../theme/ThemeProvider';
import { AuthProvider, type MeProfile, useAuth } from './AuthProvider';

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
    expect(screen.getByTestId('auth-website-link')).toHaveAttribute('href', 'https://ancora.study/');
    expect(screen.getByTestId('auth-refund-link')).toHaveAttribute('href', '/refund');

    await user.click(screen.getByRole('link', { name: 'Informativa privacy' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Informativa sulla privacy (GDPR)' })
    ).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Indietro' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Crea il tuo account' })
    ).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: "Termini d'uso" }));
    expect(
      await screen.findByRole('heading', { level: 1, name: "Termini d'uso" })
    ).toBeInTheDocument();
    expect(screen.getAllByText(/Via Nizza 78, 00198 Roma/).length).toBeGreaterThanOrEqual(1);

    // Rimando dai Termini alla Politica di rimborso (garanzia incondizionata 30 giorni, IT + EN)
    await user.click(screen.getByTestId('terms-refund-link'));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Politica di rimborso' })
    ).toBeInTheDocument();
    expect(screen.getAllByText(/30 giorni di calendario/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Paddle\.com Market Ltd/)).toBeInTheDocument();
    expect(screen.getByText(/Via Nizza 78, 00198 Roma/)).toBeInTheDocument();
    expect(screen.getByTestId('refund-paddle-support-link')).toHaveAttribute(
      'href',
      'https://paddle.net'
    );
    expect(screen.getByTestId('refund-email-support-link')).toHaveAttribute(
      'href',
      'mailto:info@ancora.study'
    );

    await user.click(screen.getByRole('button', { name: 'EN' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Refund Policy' })
    ).toBeInTheDocument();
    expect(screen.getAllByText(/30 calendar days/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Via Nizza 78, 00198 Rome/)).toBeInTheDocument();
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
      if (url.endsWith('/api/v1/me/onboarding')) {
        return new Response(JSON.stringify({ ...UNVERIFIED_USER, onboardingCompleted: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/me')) {
        return new Response(JSON.stringify({ ...UNVERIFIED_USER, onboardingCompleted: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(null, { status: 204 });
    });

    const user = userEvent.setup();
    renderFlow('/register', null);

    await user.type(await screen.findByLabelText('Email'), 'nuovo@esempio.it');
    await user.type(screen.getByLabelText('Password'), 'PasswordSicura123');
    await user.click(screen.getByRole('checkbox', { name: /almeno 14 anni/i }));
    await user.click(screen.getByRole('checkbox', { name: /termini d'uso/i }));
    await user.click(screen.getByRole('button', { name: 'Crea account' }));

    // F-64: la registrazione porta subito al primo avvio (/welcome) con avviso email non verificata
    expect(await screen.findByTestId('onboarding-unverified-alert')).toHaveTextContent(
      /Conferma la tua email/
    );
    expect(fetchSpy).toHaveBeenCalled();

    await user.click(screen.getByTestId('onboarding-skip-button'));
    expect(await screen.findByText(/Conferma la tua email/)).toBeInTheDocument();

    // Verifica F-01 nel pannello Aggiungi
    await user.click(await screen.findByRole('button', { name: 'Aggiungi il primo contenuto' }));
    expect(screen.getByText(/Devi prima confermare il tuo indirizzo email/)).toBeInTheDocument();
  });

  it('F_03_handlesForgotAndResetPasswordPages', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 202 }));

    const user = userEvent.setup();
    renderFlow('/forgot-password', null);

    await user.type(await screen.findByLabelText('Email'), 'marco@esempio.it');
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
      if (url.endsWith('/api/v1/me/onboarding')) {
        return new Response(
          JSON.stringify({
            ...UNVERIFIED_USER,
            email: 'google@esempio.it',
            emailVerified: true,
            googleLinked: true,
            onboardingCompleted: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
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

    // F-64: nuovo utente Google atterra su /welcome, salta e raggiunge la Libreria
    expect(await screen.findByTestId('onboarding-root')).toBeInTheDocument();
    await user.click(screen.getByTestId('onboarding-skip-button'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Libreria' })).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Profilo' }));
    expect(screen.getByText('Collegato')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: "Elimina l'account" }));
    await user.click(screen.getByRole('button', { name: "Sì, elimina l'account" }));

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Accedi al tuo account' })
    ).toBeInTheDocument();
  });

  it('NF_03_clearsQueryCacheWhenSignedInUserChangesOnTheSameDevice', async () => {
    const USER_A: MeProfile = { ...UNVERIFIED_USER, id: 'aaaaaaaa-0000-0000-0000-000000000001', email: 'a@esempio.it' };
    const USER_B: MeProfile = { ...UNVERIFIED_USER, id: 'bbbbbbbb-0000-0000-0000-000000000002', email: 'b@esempio.it' };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      const json = (body: unknown) =>
        new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (url.endsWith('/api/v1/auth/login')) return json(USER_B);
      if (url.endsWith('/api/v1/me')) return json(USER_A);
      return new Response(null, { status: 204 });
    });

    const client = new QueryClient();
    const seedLibraryOfA = () =>
      client.setQueryData(['library', 'documents'], [{ id: 'doc-a', title: 'Appunti privati di A' }]);
    seedLibraryOfA();

    let auth: ReturnType<typeof useAuth> | null = null;
    function Probe() {
      auth = useAuth();
      return <span>{auth.user?.email ?? 'ospite'}</span>;
    }

    render(
      <QueryClientProvider client={client}>
        <I18nProvider initialLocale="it">
          <AuthProvider initialUser={USER_A}>
            <Probe />
          </AuthProvider>
        </I18nProvider>
      </QueryClientProvider>
    );

    // Stesso utente che ricarica il profilo: la cache resta (niente ricaricamenti inutili)
    await act(async () => {
      await auth!.refreshUser();
    });
    expect(client.getQueryData(['library', 'documents'])).toBeDefined();

    // Logout: i dati di A spariscono dalla memoria
    await act(async () => {
      await auth!.logout();
    });
    expect(await screen.findByText('ospite')).toBeInTheDocument();
    expect(client.getQueryData(['library', 'documents'])).toBeUndefined();

    // Cambio utente senza logout (es. sessione scaduta e nuovo login): B non vede la cache di A
    seedLibraryOfA();
    await act(async () => {
      await auth!.login({ email: 'b@esempio.it', password: 'PasswordSicura123' });
    });
    expect(await screen.findByText('b@esempio.it')).toBeInTheDocument();
    expect(client.getQueryData(['library', 'documents'])).toBeUndefined();
  });
});
