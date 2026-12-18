import { LogOut, Sparkles, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { useOptionalAuth } from '../../auth/AuthProvider';
import { useI18n } from '../../i18n/I18nProvider';

/**
 * Fascia discreta visibile solo nella sandbox ospite 24h (F-67, ADR 0016).
 * Montata in AppShell, ReaderPage (primo figlio shrink-0 di .ancora-reader-shell)
 * e ReviewSessionPage; zero dipendenze pesanti per preservare il budget iniziale NF-20.
 */
export function GuestBanner({ compact = false }: { compact?: boolean }) {
  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const logout = auth?.logout;
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);

  if (!user?.isGuest) {
    return null;
  }

  const handleCreateAccount = () => {
    if (busy) {
      return;
    }
    setBusy(true);
    void (logout?.({ redirectTo: '/register' }) ?? Promise.resolve()).finally(() => setBusy(false));
  };

  const handleExitDemo = () => {
    if (busy) {
      return;
    }
    setBusy(true);
    void (logout?.({ redirectTo: '/demo' }) ?? Promise.resolve()).finally(() => setBusy(false));
  };

  return (
    <div
      role="status"
      data-testid="guest-demo-banner"
      className="shrink-0 bg-amber-tint text-amber-text border-b border-border px-3 sm:px-5 py-1.5 flex flex-wrap items-center justify-between gap-2 text-sm"
    >
      <div className="flex items-center gap-2 min-w-0">
        <Sparkles size={16} strokeWidth={2} className="shrink-0" aria-hidden="true" />
        <span className={compact ? 'font-medium truncate' : 'hidden sm:inline font-medium'}>
          {compact ? t('demo.bannerTextShort') : t('demo.bannerText')}
        </span>
        {!compact && (
          <span className="sm:hidden font-medium truncate">{t('demo.bannerTextShort')}</span>
        )}
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          data-testid="guest-banner-register-btn"
          disabled={busy}
          onClick={handleCreateAccount}
          className="min-h-touch px-3 rounded-lg bg-ink-solid text-on-ink border-0 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-ink-hover disabled:opacity-60"
        >
          <UserPlus size={15} strokeWidth={2} aria-hidden="true" />
          <span>{t('demo.bannerCreateAccount')}</span>
        </button>

        <button
          type="button"
          data-testid="guest-banner-exit-btn"
          disabled={busy}
          onClick={handleExitDemo}
          className="min-h-touch px-2.5 rounded-lg bg-surface text-text border border-border-strong text-xs sm:text-sm font-semibold inline-flex items-center gap-1 cursor-pointer hover:bg-surface-muted disabled:opacity-60"
        >
          <LogOut size={14} strokeWidth={2} aria-hidden="true" />
          <span>{t('demo.bannerExit')}</span>
        </button>
      </div>
    </div>
  );
}
