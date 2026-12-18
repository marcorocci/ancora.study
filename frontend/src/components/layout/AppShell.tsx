import { useQuery } from '@tanstack/react-query';
import { BookOpen, Layers, MailWarning, Plus, Search, User } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useSearchParams } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { useI18n } from '../../i18n/I18nProvider';
import { apiFetch } from '../../lib/api';
import { fetchTags, TAGS_QUERY_KEY } from '../../lib/libraryApi';
import { fetchProjectsApi, type ProjectColor, PROJECTS_QUERY_KEY } from '../../lib/projectsApi';
import { GuestBanner } from '../auth/GuestBanner';
import { Button } from '../ui/Button';
import { Logo } from '../ui/Logo';
import { OfflineBanner } from '../ui/ScreenStates';

const SIDEBAR_COLOR_HEX: Record<ProjectColor, string> = {
  ink: '#1F3A5F',
  amber: '#F2B544',
  green: '#2E7D5B',
  blue: '#3B76B8',
  pink: '#C2547A',
};

export function AppShell() {
  const { t } = useI18n();
  const { user, isOfflineSession } = useAuth();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const [networkOffline, setNetworkOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const isOffline = networkOffline || isOfflineSession;
  const [resendSent, setResendSent] = useState(false);

  const tagsQuery = useQuery({
    queryKey: TAGS_QUERY_KEY,
    queryFn: fetchTags,
    enabled: Boolean(user) && !isOffline,
  });

  const projectsQuery = useQuery({
    queryKey: PROJECTS_QUERY_KEY,
    queryFn: fetchProjectsApi,
    enabled: Boolean(user) && !isOffline,
  });

  useEffect(() => {
    const handleOnline = () => setNetworkOffline(false);
    const handleOffline = () => setNetworkOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const handleResendVerification = async () => {
    try {
      await apiFetch<void>('/api/v1/auth/verify/resend', { method: 'POST' });
      setResendSent(true);
    } catch {
      setResendSent(false);
    }
  };

  const navItems = [
    { to: '/library', label: t('nav.library'), Icon: BookOpen },
    { to: '/study', label: t('nav.study'), Icon: Layers },
    { to: '/search', label: t('nav.search'), Icon: Search },
    { to: '/profile', label: t('nav.profile'), Icon: User },
  ];

  const activeTagsInUrl = location.pathname === '/library' ? searchParams.getAll('tag') : [];
  const sidebarTags = tagsQuery.data ?? [];
  const sidebarProjects = projectsQuery.data ?? [];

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

        {!user?.isGuest && (
          <div className="hidden sidebar:flex flex-col gap-1 mt-5 px-3">
            <div className="flex items-center justify-between gap-1">
              <span className="text-sm font-semibold uppercase tracking-[0.08em] text-text-muted">
                {t('projects.sidebarHeading')}
              </span>
              <Link
                to="/library?newProject=1"
                data-testid="sidebar-new-project"
                aria-label={t('projects.sidebarNewProjectAria')}
                title={t('projects.newProjectButton')}
                className="min-w-touch min-h-touch -mr-2 inline-flex items-center justify-center rounded-md text-text-muted hover:text-ink hover:bg-surface transition-colors no-underline"
              >
                <Plus size={18} strokeWidth={2.2} aria-hidden="true" />
              </Link>
            </div>
            {sidebarProjects.length === 0 ? (
              <Link
                to="/library?newProject=1"
                data-testid="sidebar-create-first-project"
                className="min-h-touch px-2.5 rounded-lg border border-dashed border-border-strong bg-surface/60 hover:bg-surface text-base-sm font-medium text-ink no-underline flex items-center gap-2 transition-colors"
              >
                <Plus size={15} strokeWidth={2.2} aria-hidden="true" className="shrink-0" />
                <span className="truncate">{t('projects.sidebarCreateFirst')}</span>
              </Link>
            ) : (
              sidebarProjects.map((proj) => (
                <Link
                  key={proj.id}
                  to={`/projects/${encodeURIComponent(proj.id)}`}
                  data-testid={`sidebar-project-${proj.id}`}
                  className="min-h-touch flex items-center justify-between gap-2 px-2 rounded-md no-underline text-base text-text hover:text-ink transition-colors"
                >
                  <span className="min-w-0 flex items-center gap-2">
                    <span
                      aria-hidden="true"
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: SIDEBAR_COLOR_HEX[proj.color] ?? '#1F3A5F' }}
                    />
                    <span className="truncate">{proj.title}</span>
                  </span>
                  <span className="text-sm text-text-muted shrink-0">{proj.sourceCount}</span>
                </Link>
              ))
            )}
          </div>
        )}

        <div className="hidden sidebar:flex flex-col gap-1 mt-4 px-3">
          <span className="text-sm font-semibold uppercase tracking-[0.08em] text-text-muted">
            {t('nav.tagsHeading')}
          </span>
          {sidebarTags.length === 0 ? (
            <span className="text-base-sm text-text-muted py-1">{t('nav.noTagsYet')}</span>
          ) : (
            sidebarTags.map((tag) => {
              const isSelected = activeTagsInUrl.includes(tag.id);
              return (
                <Link
                  key={tag.id}
                  to={isSelected ? '/library' : `/library?tag=${encodeURIComponent(tag.id)}`}
                  className={`min-h-touch flex items-center justify-between gap-2 px-2 rounded-md no-underline text-base transition-colors ${
                    isSelected
                      ? 'bg-surface text-ink font-semibold shadow-raised'
                      : 'text-text hover:text-ink'
                  }`}
                >
                  <span className="truncate"># {tag.name}</span>
                  <span className="text-sm text-text-muted">{tag.documentCount}</span>
                </Link>
              );
            })
          )}
        </div>
      </nav>

      <div className="flex-grow min-w-0 flex flex-col pb-tabbar sidebar:pb-0">
        <GuestBanner />
        {isOffline && <OfflineBanner />}
        {user && !user.emailVerified && !user.isGuest && (
          <div
            role="status"
            className="bg-amber-tint text-amber-text px-5 py-2.5 text-base-sm flex flex-wrap items-center justify-between gap-2 border-b border-border"
          >
            <div className="flex items-center gap-2">
              <MailWarning size={18} strokeWidth={2} className="shrink-0" aria-hidden="true" />
              <span>{t('states.verifyEmailBanner')}</span>
            </div>
            <Button
              variant="secondary"
              onClick={() => void handleResendVerification()}
              disabled={resendSent}
              className="text-base-sm"
            >
              {resendSent ? t('states.resendEmailSent') : t('states.resendEmail')}
            </Button>
          </div>
        )}
        <div className="flex-grow min-w-0">
          <Outlet />
        </div>
      </div>
    </div>
  );
}
