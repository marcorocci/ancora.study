import type { ButtonHTMLAttributes } from 'react';

export interface ChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
}

export function Chip({ active = false, className = '', type = 'button', ...props }: ChipProps) {
  const stateClasses = active
    ? 'bg-ink-solid text-on-ink font-semibold border border-transparent'
    : 'bg-surface text-text font-normal border border-border hover:bg-surface-muted';

  return (
    <button
      type={type}
      aria-pressed={active}
      className={`min-h-touch px-3.5 rounded-pill text-base-sm whitespace-nowrap inline-flex items-center justify-center transition-colors cursor-pointer ${stateClasses} ${className}`.trim()}
      {...props}
    />
  );
}
