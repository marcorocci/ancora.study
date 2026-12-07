import * as Dialog from '@radix-ui/react-dialog';
import { Check, Loader2, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useI18n } from '../../i18n/I18nProvider';
import type { ProjectItem } from '../../lib/projectsApi';
import { Button } from '../ui/Button';

export interface DeleteProjectConfirmDialogProps {
  project: ProjectItem | null;
  deleting: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (projectId: string, deleteGroupedVideosWithoutStudyData: boolean) => void;
}

export function DeleteProjectConfirmDialog({
  project,
  deleting,
  onOpenChange,
  onConfirm,
}: DeleteProjectConfirmDialogProps) {
  const { t } = useI18n();
  const [cleanupGrouped, setCleanupGrouped] = useState(false);

  useEffect(() => {
    if (project) {
      setCleanupGrouped(false);
    }
  }, [project]);

  const groupedCount = project?.groupedSourceCount ?? 0;

  return (
    <Dialog.Root open={Boolean(project)} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px]" />
        <Dialog.Content
          data-testid="delete-project-confirm-dialog"
          style={{ pointerEvents: 'auto' }}
          className="fixed left-1/2 top-1/2 z-50 w-[calc(100vw-24px)] max-w-[480px] -translate-x-1/2 -translate-y-1/2 rounded-xl bg-surface border border-border shadow-floating flex flex-col overflow-hidden focus:outline-none pointer-events-auto"
        >
          <div className="px-5 py-4 border-b border-divider flex items-start justify-between gap-3">
            <div className="min-w-0">
              <Dialog.Title className="m-0 text-lg font-semibold text-text flex items-center gap-2">
                <Trash2 size={18} strokeWidth={2} className="text-danger shrink-0" aria-hidden="true" />
                <span className="truncate">{t('projects.deleteDialogTitle')}</span>
              </Dialog.Title>
              <Dialog.Description className="m-0 mt-1 text-sm text-text-muted">
                {project ? t('projects.deleteConfirm', { title: project.title }) : ''}
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label={t('reader.close')}
                className="min-w-touch min-h-touch -mr-2 -mt-1 inline-flex items-center justify-center rounded-full text-text-muted hover:text-text hover:bg-surface-muted cursor-pointer border-0 bg-transparent"
              >
                <X size={20} strokeWidth={2} aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>

          {groupedCount > 0 && (
            <div className="px-5 py-4 flex flex-col gap-2">
              <button
                type="button"
                role="checkbox"
                aria-checked={cleanupGrouped}
                data-testid="delete-project-cleanup-videos-checkbox"
                onClick={() => setCleanupGrouped((v) => !v)}
                className="min-h-touch w-full p-3 rounded-xl bg-paper border border-border hover:border-border-strong text-left flex items-start gap-2.5 cursor-pointer"
              >
                <span
                  aria-hidden="true"
                  className={`mt-0.5 w-5 h-5 rounded shrink-0 inline-flex items-center justify-center border ${
                    cleanupGrouped
                      ? 'bg-ink-solid border-ink text-on-ink'
                      : 'bg-surface border-border-strong'
                  }`}
                >
                  {cleanupGrouped && <Check size={12} strokeWidth={2.8} />}
                </span>
                <span className="min-w-0 flex flex-col gap-0.5">
                  <span className="text-sm font-semibold text-text">
                    {t('playlist.deleteCleanupOptionLabel', { count: String(groupedCount) })}
                  </span>
                  <span className="text-xs text-text-muted">
                    {t('playlist.deleteCleanupOptionHint')}
                  </span>
                </span>
              </button>
            </div>
          )}

          <div className="px-5 py-3.5 border-t border-divider bg-surface-muted flex items-center justify-end gap-2.5">
            <Dialog.Close asChild>
              <Button type="button" variant="secondary" disabled={deleting}>
                {t('studio.cancelInlineEdit')}
              </Button>
            </Dialog.Close>
            <Button
              type="button"
              variant="danger"
              data-testid="delete-project-confirm-submit"
              disabled={deleting || !project}
              onClick={() => {
                if (project) {
                  onConfirm(project.id, groupedCount > 0 && cleanupGrouped);
                }
              }}
            >
              {deleting && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
              <span>{t('projects.deleteProjectButton')}</span>
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export default DeleteProjectConfirmDialog;
