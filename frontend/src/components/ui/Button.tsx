import { Slot } from '@radix-ui/react-slot';
import { forwardRef, type ButtonHTMLAttributes } from 'react';

export type ButtonVariant = 'primary' | 'accent' | 'secondary' | 'ghost' | 'danger';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  asChild?: boolean;
  iconOnly?: boolean;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: 'bg-ink-solid text-on-ink hover:bg-ink-hover',
  accent: 'bg-amber text-text-dark hover:opacity-95',
  secondary: 'bg-surface text-text border border-border-strong hover:bg-surface-muted',
  ghost: 'bg-transparent text-text hover:bg-surface-muted',
  danger: 'bg-surface text-danger border border-danger-border hover:bg-surface-muted',
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    { variant = 'primary', asChild = false, iconOnly = false, className = '', type = 'button', ...props },
    ref
  ) => {
    const Comp = asChild ? Slot : 'button';
    const sizeClasses = iconOnly ? 'min-h-touch min-w-touch p-0' : 'min-h-touch px-4 py-2';
    return (
      <Comp
        ref={ref}
        type={asChild ? undefined : type}
        className={`inline-flex items-center justify-center gap-2 rounded-lg text-base font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${sizeClasses} ${VARIANT_CLASSES[variant]} ${className}`.trim()}
        {...props}
      />
    );
  }
);

Button.displayName = 'Button';
