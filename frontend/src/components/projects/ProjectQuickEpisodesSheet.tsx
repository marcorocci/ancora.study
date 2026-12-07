import { BookOpen, ChevronRight, FileText, Video } from 'lucide-react';
import { Link } from 'react-router';
import { useI18n } from '../../i18n/I18nProvider';
import type { ProjectItem } from '../../lib/projectsApi';
import { BottomSheet } from '../ui/BottomSheet';

export interface ProjectQuickEpisodesSheetProps {
  project: ProjectItem | null;
  onOpenChange: (open: boolean) => void;
}

export function ProjectQuickEpisodesSheet({
  project,
  onOpenChange,
}: ProjectQuickEpisodesSheetProps) {
  const { t } = useI18n();

  return (
    <BottomSheet
      open={Boolean(project)}
      onOpenChange={onOpenChange}
      title={project ? project.title : ''}
      closeLabel={t('reader.close')}
    >
      {project && (
        <div
          data-testid="project-quick-episodes-sheet"
          className="flex flex-col gap-2 max-h-[62dvh] overflow-y-auto pr-0.5"
        >
          {project.sources.length === 0 ? (
            <p className="m-0 text-sm text-text-muted py-3 text-center">
              {t('projects.emptyProjectDeskDescription')}
            </p>
          ) : (
            project.sources.map((src, idx) => {
              const Icon =
                src.renderKind === 'media'
                  ? Video
                  : src.renderKind === 'pdf' || src.originalFormat === 'pdf'
                    ? FileText
                    : BookOpen;
              return (
                <Link
                  key={src.documentId}
                  to={`/projects/${encodeURIComponent(project.id)}?doc=${encodeURIComponent(src.documentId)}`}
                  data-testid={`quick-episode-link-${src.documentId}`}
                  onClick={() => onOpenChange(false)}
                  className="min-h-touch px-3 py-2 rounded-lg bg-surface border border-border hover:border-border-strong no-underline text-text flex items-center justify-between gap-2.5"
                >
                  <span className="min-w-0 flex items-center gap-2.5">
                    <span className="text-xs font-mono text-text-muted w-6 shrink-0">
                      {idx + 1}.
                    </span>
                    <Icon size={16} strokeWidth={2} className="text-ink shrink-0" aria-hidden="true" />
                    <span className="min-w-0 flex flex-col">
                      <span className="text-sm font-medium truncate">{src.title}</span>
                      {src.renderKind === 'media' && (
                        <span className="text-xs text-text-muted">
                          {src.transcriptStatus === 'ready'
                            ? t('playlist.transcriptReadyShort')
                            : t('playlist.transcriptMissingShort')}
                        </span>
                      )}
                    </span>
                  </span>
                  <ChevronRight size={16} strokeWidth={2} className="text-text-muted shrink-0" aria-hidden="true" />
                </Link>
              );
            })
          )}
        </div>
      )}
    </BottomSheet>
  );
}

export default ProjectQuickEpisodesSheet;
