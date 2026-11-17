import { useI18n } from '../../i18n/I18nProvider';

export function Logo({ size = 28, showWordmark = true }: { size?: number; showWordmark?: boolean }) {
  const { t } = useI18n();

  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <svg
        width={size}
        height={size}
        viewBox="0 0 56 56"
        fill="none"
        aria-hidden={showWordmark ? 'true' : undefined}
        role={showWordmark ? undefined : 'img'}
        aria-label={showWordmark ? undefined : t('app.name')}
      >
        <circle cx="28" cy="10" r="5" stroke="var(--color-ink)" strokeWidth="3.5" />
        <path d="M28 15v26" stroke="var(--color-ink)" strokeWidth="3.5" strokeLinecap="round" />
        <path d="M19 22h18" stroke="var(--color-ink)" strokeWidth="3.5" strokeLinecap="round" />
        <path
          d="M12 31c1 8 8 12 16 12s15-4 16-12"
          stroke="var(--color-ink)"
          strokeWidth="3.5"
          strokeLinecap="round"
        />
        <path d="M8 50h40" stroke="var(--color-amber)" strokeWidth="6" strokeLinecap="round" />
      </svg>
      {showWordmark && (
        <span className="font-reading text-3xl font-semibold text-ink tracking-tight">
          {t('app.name')}
        </span>
      )}
    </span>
  );
}
