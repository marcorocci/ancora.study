import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { AuthProvider, RedirectIfAuthenticated, RequireAuth, useAuth } from './auth/AuthProvider';
import { AppShell } from './components/layout/AppShell';
import { ErrorState, LoadingState } from './components/ui/ScreenStates';
import { I18nProvider, useI18n } from './i18n/I18nProvider';
import { fetchReviewStatsApi } from './lib/studyApi';
import { DocumentDetailPage } from './pages/DocumentDetailPage';
import { LibraryPage } from './pages/LibraryPage';
import { LoginPage } from './pages/LoginPage';
import { ProfilePage } from './pages/ProfilePage';
import { StudyPage } from './pages/StudyPage';
import { ThemeProvider } from './theme/ThemeProvider';

function LazyChunkOfflineFallback() {
  const { t } = useI18n();
  return (
    <main className="p-6 max-w-lg mx-auto">
      <ErrorState
        message={t('states.offlineBanner')}
        onRetry={() => window.location.reload()}
      />
    </main>
  );
}

// NF-20: Pagine esclusivamente online in code-splitting con ripiego offline sicuro (ProfilePage resta nel bundle iniziale per F-143)
const LazyRegisterPage = lazy(() =>
  import('./pages/RegisterPage')
    .then((m) => ({ default: m.RegisterPage }))
    .catch(() => ({ default: LazyChunkOfflineFallback }))
);
const LazyDemoPage = lazy(() =>
  import('./pages/DemoPage').catch(() => ({ default: LazyChunkOfflineFallback }))
);
const LazyPublicHomePage = lazy(() =>
  import('./pages/PublicHomePage').catch(() => ({ default: LazyChunkOfflineFallback }))
);
const LazySearchPage = lazy(() =>
  import('./pages/SearchPage')
    .then((m) => ({ default: m.SearchPage }))
    .catch(() => ({ default: LazyChunkOfflineFallback }))
);
const LazyPrivacyPage = lazy(() =>
  import('./pages/LegalPages').then((m) => ({ default: m.PrivacyPage }))
);
const LazyTermsPage = lazy(() =>
  import('./pages/LegalPages').then((m) => ({ default: m.TermsPage }))
);
const LazyRefundPage = lazy(() =>
  import('./pages/LegalPages').then((m) => ({ default: m.RefundPage }))
);
const LazyVerifyEmailPage = lazy(() =>
  import('./pages/VerifyEmailPage').then((m) => ({ default: m.VerifyEmailPage }))
);
const LazyForgotPasswordPage = lazy(() =>
  import('./pages/ForgotPasswordPage').then((m) => ({ default: m.ForgotPasswordPage }))
);
const LazyResetPasswordPage = lazy(() =>
  import('./pages/ResetPasswordPage').then((m) => ({ default: m.ResetPasswordPage }))
);
const LazyCompleteSocialPage = lazy(() =>
  import('./pages/CompleteGooglePage').then((m) => ({ default: m.CompleteSocialPage }))
);
const LazyUnsubscribeRemindersPage = lazy(() =>
  import('./pages/UnsubscribeRemindersPage').then((m) => ({
    default: m.UnsubscribeRemindersPage,
  }))
);

// NF-20: Il lettore, il ripasso, il primo avvio, lo share target e il pannello admin sono in code-splitting
const LazyReaderPage = lazy(() => import('./pages/ReaderPage'));
const LazyReviewSessionPage = lazy(() => import('./pages/ReviewSessionPage'));
const LazyOnboardingPage = lazy(() => import('./pages/OnboardingPage'));
const LazyShareTargetPage = lazy(() => import('./pages/ShareTargetPage'));
const LazyAdminPage = lazy(() => import('./pages/AdminPage'));
// Fase 15: Piano Pro e checkout Paddle (Paddle.js caricato solo dentro questa rotta, NF-20)
const LazyBillingCheckoutPage = lazy(() => import('./pages/BillingCheckoutPage'));
// Fase 16: Modalità Esame (caricata in chunk lazy per preservare NF-20)
const LazyExamPage = lazy(() => import('./pages/ExamPage'));

/**
 * SPEC.md sez. 7 & F-62: se il primo avvio non è stato ancora visto si apre /welcome;
 * altrimenti Studio se ci sono carte da ripassare oggi, oppure Libreria.
 */
function HomeEntryRedirect() {
  const { user } = useAuth();
  const [target, setTarget] = useState<'/welcome' | '/study' | '/library' | null>(null);

  useEffect(() => {
    if (user && !user.onboardingCompleted) {
      setTarget('/welcome');
      return;
    }
    let cancelled = false;
    fetchReviewStatsApi()
      .then((stats) => {
        if (!cancelled) {
          setTarget(stats.dueTodayCount > 0 ? '/study' : '/library');
        }
      })
      .catch(async () => {
        if (cancelled) {
          return;
        }
        if (user?.id) {
          try {
            const syncMod = await import('./lib/offlineSync');
            const localStats = await syncMod.buildOfflineReviewStats(user.id);
            if (!cancelled) {
              setTarget(localStats.dueTodayCount > 0 ? '/study' : '/library');
              return;
            }
          } catch {
            // Fallback a /library
          }
        }
        if (!cancelled) {
          setTarget('/library');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  if (!target) {
    return <LoadingState />;
  }
  return <Navigate to={target} replace />;
}

/**
 * Ingresso radice (`/`):
 * - utente autenticato (online o sessione offline valida): entra subito nell'app (HomeEntryRedirect);
 * - visitatore non autenticato: vede la porta d'ingresso pubblica senza redirect a /login.
 */
function RootEntryPage() {
  const { user, isLoading } = useAuth();
  if (isLoading) {
    return <LoadingState />;
  }
  if (user) {
    return <HomeEntryRedirect />;
  }
  return (
    <Suspense fallback={<LoadingState />}>
      <LazyPublicHomePage />
    </Suspense>
  );
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
    },
  },
});

export function AppRoutes() {
  return (
    <Routes>
      {/* Pagine legali e flussi account esclusivamente online in code-splitting (NF-10, NF-20) */}
      <Route
        path="/privacy"
        element={
          <Suspense fallback={<LoadingState />}>
            <LazyPrivacyPage />
          </Suspense>
        }
      />
      <Route
        path="/terms"
        element={
          <Suspense fallback={<LoadingState />}>
            <LazyTermsPage />
          </Suspense>
        }
      />
      <Route
        path="/refund"
        element={
          <Suspense fallback={<LoadingState />}>
            <LazyRefundPage />
          </Suspense>
        }
      />
      <Route
        path="/verify-email"
        element={
          <Suspense fallback={<LoadingState />}>
            <LazyVerifyEmailPage />
          </Suspense>
        }
      />
      <Route
        path="/forgot-password"
        element={
          <Suspense fallback={<LoadingState />}>
            <LazyForgotPasswordPage />
          </Suspense>
        }
      />
      <Route
        path="/reset-password"
        element={
          <Suspense fallback={<LoadingState />}>
            <LazyResetPasswordPage />
          </Suspense>
        }
      />
      <Route
        path="/register/complete-google"
        element={
          <Suspense fallback={<LoadingState />}>
            <LazyCompleteSocialPage provider="google" />
          </Suspense>
        }
      />
      <Route
        path="/register/complete-github"
        element={
          <Suspense fallback={<LoadingState />}>
            <LazyCompleteSocialPage provider="github" />
          </Suspense>
        }
      />
      <Route
        path="/unsubscribe-reminders"
        element={
          <Suspense fallback={<LoadingState />}>
            <LazyUnsubscribeRemindersPage />
          </Suspense>
        }
      />
      {/* Default Payment Link Paddle: raggiungibile anche dalle email di Paddle senza sessione attiva */}
      <Route
        path="/billing/checkout"
        element={
          <Suspense fallback={<LoadingState />}>
            <LazyBillingCheckoutPage />
          </Suspense>
        }
      />

      {/* Porta d'ingresso radice: app diretta per autenticati, panoramica pubblica per visitatori anonimi */}
      <Route path="/" element={<RootEntryPage />} />

      {/* Sandbox ospite 1-clic (F-67, ADR 0016): rotta pubblica top-level per gestire anonimo, ospite e utente reale */}
      <Route
        path="/demo"
        element={
          <Suspense fallback={<LoadingState />}>
            <LazyDemoPage />
          </Suspense>
        }
      />

      {/* Rotte ospite (reindirizzano a /library se già autenticato) */}
      <Route element={<RedirectIfAuthenticated />}>
        <Route path="/login" element={<LoginPage />} />
        <Route
          path="/register"
          element={
            <Suspense fallback={<LoadingState />}>
              <LazyRegisterPage />
            </Suspense>
          }
        />
      </Route>

      {/* Rotte autenticate */}
      <Route element={<RequireAuth />}>
        <Route
          path="/welcome"
          element={
            <Suspense fallback={<LoadingState />}>
              <LazyOnboardingPage />
            </Suspense>
          }
        />
        <Route
          path="/share-target"
          element={
            <Suspense fallback={<LoadingState />}>
              <LazyShareTargetPage />
            </Suspense>
          }
        />
        <Route
          path="/admin"
          element={
            <Suspense fallback={<LoadingState />}>
              <LazyAdminPage />
            </Suspense>
          }
        />
        <Route
          path="/read/:id"
          element={
            <Suspense fallback={<LoadingState />}>
              <LazyReaderPage />
            </Suspense>
          }
        />
        <Route
          path="/projects/:projectId"
          element={
            <Suspense fallback={<LoadingState />}>
              <LazyReaderPage />
            </Suspense>
          }
        />
        <Route
          path="/review"
          element={
            <Suspense fallback={<LoadingState />}>
              <LazyReviewSessionPage />
            </Suspense>
          }
        />
        <Route
          path="/billing"
          element={
            <Suspense fallback={<LoadingState />}>
              <LazyBillingCheckoutPage />
            </Suspense>
          }
        />

        <Route element={<AppShell />}>
          <Route path="/library" element={<LibraryPage />} />
          <Route path="/documents/:id" element={<DocumentDetailPage />} />
          <Route
            path="/projects/:projectId/exam"
            element={
              <Suspense fallback={<LoadingState />}>
                <LazyExamPage />
              </Suspense>
            }
          />
          <Route path="/study" element={<StudyPage />} />
          <Route
            path="/search"
            element={
              <Suspense fallback={<LoadingState />}>
                <LazySearchPage />
              </Suspense>
            }
          />
          <Route path="/profile" element={<ProfilePage />} />
        </Route>
      </Route>

      <Route path="*" element={<Navigate to="/library" replace />} />
    </Routes>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <I18nProvider>
          <AuthProvider>
            <BrowserRouter>
              <AppRoutes />
            </BrowserRouter>
          </AuthProvider>
        </I18nProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
