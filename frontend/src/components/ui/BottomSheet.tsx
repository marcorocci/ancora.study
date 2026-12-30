import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from './Button';

interface BottomSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  closeLabel: string;
  'data-testid'?: string;
  ariaDescribedBy?: string;
  children: ReactNode;
}

export function BottomSheet({
  open,
  onOpenChange,
  title,
  closeLabel,
  'data-testid': testId,
  ariaDescribedBy,
  children,
}: BottomSheetProps) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-overlay z-40" />
        <Dialog.Content
          data-testid={testId}
          aria-describedby={ariaDescribedBy}
          className="fixed z-50 left-0 right-0 bottom-0 max-h-[88dvh] overflow-y-auto sidebar:left-1/2 sidebar:right-auto sidebar:bottom-auto sidebar:top-1/2 sidebar:w-full sidebar:max-w-[460px] sidebar:-translate-x-1/2 sidebar:-translate-y-1/2 bg-paper text-text rounded-t-sheet sidebar:rounded-xl p-5 pb-7 shadow-sheet flex flex-col gap-4 [&>*]:shrink-0 focus:outline-none"
        >
          <span
            aria-hidden="true"
            className="self-center w-10 h-1 rounded-pill bg-border-strong sidebar:hidden"
          />
          <div className="flex items-center gap-2">
            <Dialog.Title className="m-0 flex-grow text-2xl font-bold">{title}</Dialog.Title>
            <Dialog.Close asChild>
              <Button variant="ghost" iconOnly aria-label={closeLabel}>
                <X size={20} strokeWidth={2} aria-hidden="true" />
              </Button>
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
