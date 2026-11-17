import { AlertCircle, WifiOff } from 'lucide-react';
import type { ReactNode } from 'react';
import { useI18n } from '../../i18n/I18nProvider';
import { Button } from './Button';

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <section className="bg-surface border border-border rounded-xl p-6 sidebar:p-8 flex flex-col items-center text-center gap-3">
      <div className="w-touch h-touch rounded-lg bg-ink-tint text-ink flex items-center justify-center">
        {icon}
      </div>
      <h2 className="m-0 font-reading text-2xl font-semibold text-text">{title}</h2>
      <p className="m-0 max-w-[440px] text-base text-text-muted">{description}</p>
      {action && <div className="mt-2">{action}</div>}
    </section>
  );
}

export function LoadingState() {
  const { t } = useI18n();
  return (
    <section
      role="status"
      aria-live="polite"
      aria-label={t('states.loading')}
      className="flex flex-col gap-3"
    >
      <div className="h-24 rounded-lg bg-surface-muted border border-border animate-pulse" />
      <div className="grid grid-cols-3 gap-3">
        <div className="aspect-[2/3] rounded-sm bg-surface-muted border border-border animate-pulse" />
        <div className="aspect-[2/3] rounded-sm bg-surface-muted border border-border animate-pulse" />
        <div className="aspect-[2/3] rounded-sm bg-surface-muted border border-border animate-pulse" />
      </div>
    </section>
  );
}

export function ErrorState({ message, onRetry }: { message?: string; onRetry?: () => void }) {
  const { t } = useI18n();
  return (
    <section
      role="alert"
      className="bg-surface border border-danger-border rounded-xl p-6 flex flex-col items-center text-center gap-3"
    >
      <div className="w-touch h-touch rounded-lg bg-surface-muted text-danger flex items-center justify-center">
        <AlertCircle size={22} strokeWidth={2} aria-hidden="true" />
      </div>
      <h2 className="m-0 text-xl font-semibold text-text">{t('states.errorTitle')}</h2>
      <p className="m-0 max-w-[420px] text-base text-text-muted">
        {message ?? t('states.errorDefault')}
      </p>
      {onRetry && (
        <Button variant="primary" onClick={onRetry}>
          {t('states.retry')}
        </Button>
      )}
    </section>
  );
}

export function OfflineBanner() {
  const { t } = useI18n();
  return (
    <div
      role="status"
      aria-live="polite"
      className="bg-amber-tint text-amber-text px-5 py-2.5 text-base-sm font-medium flex items-center gap-2.5 border-b border-border"
    >
      <WifiOff size={18} strokeWidth={2} className="shrink-0" aria-hidden="true" />
      <span>{t('states.offlineBanner')}</span>
    </div>
  );
}
