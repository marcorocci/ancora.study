import { Check } from 'lucide-react';

interface CheckboxFieldProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label: string;
}

/**
 * Checkbox accessibile con area di tocco >= 44x44 px (NF-30, NF-31)
 * e indicatore visivo 20x20 px conforme ad Accesso.dc.html.
 */
export function CheckboxField({ checked, onCheckedChange, label }: CheckboxFieldProps) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={() => onCheckedChange(!checked)}
      className="min-h-touch w-full flex items-center gap-2.5 text-left bg-transparent border-0 p-1 rounded-md cursor-pointer text-base-sm text-text"
    >
      <span
        aria-hidden="true"
        className={`w-5 h-5 shrink-0 rounded-sm flex items-center justify-center border ${
          checked
            ? 'bg-ink-solid border-ink-solid text-on-ink'
            : 'bg-surface border-border-strong'
        }`}
      >
        {checked && <Check size={14} strokeWidth={3} />}
      </span>
      <span className="leading-[1.45]">{label}</span>
    </button>
  );
}
