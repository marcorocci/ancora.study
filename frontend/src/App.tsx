import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { AuthProvider, RedirectIfAuthenticated, RequireAuth } from './auth/AuthProvider';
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

// NF-20: Il lettore e la sessione di ripasso a schermo intero sono scaricati con code-splitting
const LazyReaderPage = lazy(() => import('./pages/ReaderPage'));
const LazyReviewSessionPage = lazy(() => import('./pages/ReviewSessionPage'));

/**
 * SPEC.md sez. 7: Studio è la schermata di partenza se ci sono carte da ripassare;
 * altrimenti si apre direttamente la Libreria.
 */
function HomeEntryRedirect() {
  const [target, setTarget] = useState<'/study' | '/library' | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchReviewStatsApi()
      .then((stats) => {
        if (!cancelled) {
          setTarget(stats.dueTodayCount > 0 ? '/study' : '/library');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setTarget('/library');
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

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

      {/* Rotte ospite (reindirizzano a /library se già autenticato) */}
      <Route element={<RedirectIfAuthenticated />}>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
      </Route>

      {/* Rotte autenticate */}
      <Route element={<RequireAuth />}>
        {/* Il lettore e la sessione di ripasso occupano tutto lo schermo (SPEC.md sez. 7) */}
        <Route
          path="/read/:id"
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

        <Route element={<AppShell />}>
          <Route index element={<HomeEntryRedirect />} />
          <Route path="/library" element={<LibraryPage />} />
          <Route path="/documents/:id" element={<DocumentDetailPage />} />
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
