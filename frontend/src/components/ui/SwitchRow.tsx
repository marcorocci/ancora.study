import * as SwitchPrimitive from '@radix-ui/react-switch';
import { useId } from 'react';

interface SwitchRowProps {
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  hasBottomDivider?: boolean;
}

export function SwitchRow({
  label,
  checked,
  onCheckedChange,
  hasBottomDivider = false,
}: SwitchRowProps) {
  const id = useId();

  return (
    <div
      className={`min-h-touch flex items-center justify-between gap-2 px-3.5 py-1 text-base ${
        hasBottomDivider ? 'border-b border-divider' : ''
      }`.trim()}
    >
      <label htmlFor={id} className="flex-grow cursor-pointer py-2">
        {label}
      </label>
      <SwitchPrimitive.Root
        id={id}
        aria-label={label}
        checked={checked}
        onCheckedChange={onCheckedChange}
        className={`min-h-touch min-w-touch inline-flex items-center justify-center bg-transparent border-0 p-0 cursor-pointer`}
      >
        <span
          className={`w-[46px] h-7 p-0.5 rounded-pill flex items-center transition-colors ${
            checked ? 'bg-ink-solid justify-end' : 'bg-border-strong justify-start'
          }`}
        >
          <SwitchPrimitive.Thumb className="block w-6 h-6 rounded-pill bg-on-ink transition-transform" />
        </span>
      </SwitchPrimitive.Root>
    </div>
  );
}
