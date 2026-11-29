import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { AuthProvider, RedirectIfAuthenticated, RequireAuth, useAuth } from './auth/AuthProvider';
import { AppShell } from './components/layout/AppShell';
import { LoadingState } from './components/ui/ScreenStates';
import { I18nProvider } from './i18n/I18nProvider';
import { fetchReviewStatsApi } from './lib/studyApi';
import { CompleteGooglePage } from './pages/CompleteGooglePage';
import { DocumentDetailPage } from './pages/DocumentDetailPage';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { PrivacyPage, TermsPage } from './pages/LegalPages';
import { LibraryPage } from './pages/LibraryPage';
import { LoginPage } from './pages/LoginPage';
import { ProfilePage } from './pages/ProfilePage';
import { RegisterPage } from './pages/RegisterPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { SearchPage } from './pages/SearchPage';
import { StudyPage } from './pages/StudyPage';
import { UnsubscribeRemindersPage } from './pages/UnsubscribeRemindersPage';
import { VerifyEmailPage } from './pages/VerifyEmailPage';
import { ThemeProvider } from './theme/ThemeProvider';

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
      {/* Pagine legali pubbliche raggiungibili prima della registrazione (NF-10) */}
      <Route path="/privacy" element={<PrivacyPage />} />
      <Route path="/terms" element={<TermsPage />} />
      <Route path="/verify-email" element={<VerifyEmailPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/register/complete-google" element={<CompleteGooglePage />} />
      <Route path="/unsubscribe-reminders" element={<UnsubscribeRemindersPage />} />
      {/* Default Payment Link Paddle: raggiungibile anche dalle email di Paddle senza sessione attiva */}
      <Route
        path="/billing/checkout"
        element={
          <Suspense fallback={<LoadingState />}>
            <LazyBillingCheckoutPage />
          </Suspense>
        }
      />

      {/* Rotte ospite (reindirizzano a /library se già autenticato) */}
      <Route element={<RedirectIfAuthenticated />}>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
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
          <Route index element={<HomeEntryRedirect />} />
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
          <Route path="/search" element={<SearchPage />} />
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
