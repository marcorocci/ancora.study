import { BookOpen, Layers, Search, User } from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router';
import { useI18n } from '../../i18n/I18nProvider';
import { Logo } from '../ui/Logo';
import { OfflineBanner } from '../ui/ScreenStates';

export function AppShell() {
  const { t } = useI18n();
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );

  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const navItems = [
    { to: '/library', label: t('nav.library'), Icon: BookOpen },
    { to: '/study', label: t('nav.study'), Icon: Layers },
    { to: '/search', label: t('nav.search'), Icon: Search },
    { to: '/profile', label: t('nav.profile'), Icon: User },
  ];

  return (
    <div className="min-h-screen bg-paper text-text flex flex-col sidebar:flex-row">
      <nav
        aria-label={t('nav.ariaLabel')}
        className="fixed left-0 right-0 bottom-0 z-30 h-tabbar grid grid-cols-4 bg-surface-muted border-t border-border pb-2.5 box-border sidebar:static sidebar:z-auto sidebar:h-auto sidebar:min-h-screen sidebar:w-full sidebar:max-w-sidebar sidebar:shrink-0 sidebar:flex sidebar:flex-col sidebar:gap-1 sidebar:border-t-0 sidebar:border-r sidebar:px-4 sidebar:py-6"
      >
        <div className="hidden sidebar:flex items-center px-2 pb-5">
          <Logo size={28} showWordmark />
        </div>

        {navItems.map(({ to, label, Icon }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              `min-h-touch min-w-touch flex flex-col items-center justify-center gap-1 no-underline text-sm transition-colors sidebar:flex-row sidebar:justify-start sidebar:gap-2.5 sidebar:px-3 sidebar:rounded-md sidebar:text-base ${
                isActive
                  ? 'text-ink font-semibold sidebar:bg-surface sidebar:shadow-raised'
                  : 'text-text-muted font-medium sidebar:text-text sidebar:font-normal hover:text-ink'
              }`
            }
          >
            <Icon size={20} strokeWidth={2} aria-hidden="true" />
            <span>{label}</span>
          </NavLink>
        ))}

        <div className="hidden sidebar:flex flex-col gap-1.5 mt-5 px-3">
          <span className="text-sm font-semibold uppercase tracking-[0.08em] text-text-muted">
            {t('nav.tagsHeading')}
          </span>
          <span className="text-base-sm text-text-muted py-1">{t('nav.noTagsYet')}</span>
        </div>
      </nav>

      <div className="flex-grow min-w-0 flex flex-col pb-tabbar sidebar:pb-0">
        {isOffline && <OfflineBanner />}
        <div className="flex-grow min-w-0">
          <Outlet />
        </div>
      </div>
    </div>
  );
}
