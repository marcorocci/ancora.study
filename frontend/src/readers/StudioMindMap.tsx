import { Check, ChevronDown, ChevronRight, GitBranch, Pencil } from 'lucide-react';
import { useState } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import {
  formatMindMapAsMarkdown,
  type MindMapPayload,
  type ParsedStudioCitation,
  parseStudioCitation,
} from '../lib/studioApi';

interface StudioMindMapProps {
  payload: MindMapPayload;
  rangeLabel: string;
  citationSources?: ReadonlyArray<{ documentId: string; title: string }>;
  onJumpCitation: (target: ParsedStudioCitation) => void;
  onSaveAsMarkdownNote: (markdown: string) => Promise<void>;
}

/**
 * Mappa concettuale interattiva nativa (< 3 KB, zero librerie esterne pesanti per NF-20):
 * - Nodo radice in blu inchiostro (#1F3A5F) + rami espandibili con connettori ambra (#F2B544)
 * - Citazioni cliccabili [p. X] / [§ X] / [mm:ss] con area di tocco >= 44 px (NF-30, NF-31)
 * - Salvataggio diretto come nota Markdown nel Quaderno (F-103)
 */
export function StudioMindMap({
  payload,
  rangeLabel,
  citationSources,
  onJumpCitation,
  onSaveAsMarkdownNote,
}: StudioMindMapProps) {
  const { t } = useI18n();
  const branches = Array.isArray(payload.branches) ? payload.branches : [];
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});
  const [savedFeedback, setSavedFeedback] = useState(false);

  const toggleBranch = (branchId: string) => {
    setCollapsedIds((prev) => ({ ...prev, [branchId]: !prev[branchId] }));
  };

  const handleSaveMarkdown = async () => {
    const md = formatMindMapAsMarkdown(payload, rangeLabel);
    await onSaveAsMarkdownNote(md);
    setSavedFeedback(true);
  };

  return (
    <div data-testid="studio-mindmap-view" className="flex flex-col gap-3">
      {/* Nodo radice centrale */}
      <div className="p-3.5 rounded-xl bg-ink-solid text-on-ink flex items-center gap-2.5 shadow-raised">
        <GitBranch size={18} strokeWidth={2} aria-hidden="true" className="shrink-0" />
        <div className="flex flex-col min-w-0">
          <span className="text-[11px] uppercase tracking-wider opacity-85">
            {t('studio.mindmapRootBadge')} · {rangeLabel}
          </span>
          <strong className="text-sm font-semibold leading-snug">{payload.rootLabel}</strong>
        </div>
      </div>

      {/* Albero dei rami concettuali */}
      <div className="flex flex-col gap-2.5 pl-2 border-l-2 border-amber">
        {branches.map((branch) => {
          const isCollapsed = Boolean(collapsedIds[branch.id]);
          const children = Array.isArray(branch.children) ? branch.children : [];
          const branchTarget = parseStudioCitation(branch.citation, citationSources);

          return (
            <div
              key={branch.id}
              data-testid={`mindmap-branch-${branch.id}`}
              className="rounded-xl bg-surface border border-border p-2.5 flex flex-col gap-2"
            >
              <div className="flex items-start gap-1.5">
                {children.length > 0 && (
                  <button
                    type="button"
                    aria-expanded={!isCollapsed}
                    aria-label={`${branch.label} (${children.length})`}
                    onClick={() => toggleBranch(branch.id)}
                    className="min-w-touch min-h-touch inline-flex items-center justify-center rounded-md bg-surface-muted border border-border text-text cursor-pointer shrink-0"
                  >
                    {isCollapsed ? (
                      <ChevronRight size={16} strokeWidth={2} aria-hidden="true" />
                    ) : (
                      <ChevronDown size={16} strokeWidth={2} aria-hidden="true" />
                    )}
                  </button>
                )}

                <div className="flex-grow min-w-0 py-1">
                  <div className="text-sm font-semibold text-text leading-snug">{branch.label}</div>
                  {branch.summary && (
                    <p className="m-0 mt-0.5 text-xs text-text-muted leading-relaxed">
                      {branch.summary}
                    </p>
                  )}
                </div>

                {branchTarget && (
                  <button
                    type="button"
                    data-testid="studio-citation-jump"
                    onClick={() => onJumpCitation(branchTarget)}
                    className="min-h-touch min-w-touch px-2.5 inline-flex items-center justify-center rounded-md border border-border-strong bg-paper text-xs font-semibold text-ink cursor-pointer shrink-0"
                  >
                    {branchTarget.label}
                  </button>
                )}
              </div>

              {!isCollapsed && children.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pl-3 ml-3 border-l border-border-strong">
                  {children.map((child) => {
                    const childTarget = parseStudioCitation(child.citation, citationSources);
                    return (
                      <div
                        key={child.id}
                        className="p-2 rounded-lg bg-surface-muted flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0 flex flex-col">
                          <span className="text-xs font-semibold text-text leading-snug">
                            {child.label}
                          </span>
                          {child.detail && (
                            <span className="text-xs text-text-muted leading-relaxed">
                              {child.detail}
                            </span>
                          )}
                        </div>
                        {childTarget && (
                          <button
                            type="button"
                            data-testid="studio-citation-jump"
                            onClick={() => onJumpCitation(childTarget)}
                            className="min-h-touch min-w-touch px-2 inline-flex items-center justify-center rounded-md border border-border bg-surface text-xs font-semibold text-ink cursor-pointer shrink-0"
                          >
                            {childTarget.label}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          data-testid="mindmap-save-note-button"
          onClick={() => void handleSaveMarkdown()}
          className="min-h-touch px-3.5 inline-flex items-center gap-1.5 rounded-md border border-ink bg-surface text-ink text-xs font-semibold cursor-pointer"
        >
          {savedFeedback ? (
            <>
              <Check size={15} strokeWidth={2} aria-hidden="true" />
              <span>{t('ai.savedAsNoteFeedback')}</span>
            </>
          ) : (
            <>
              <Pencil size={15} strokeWidth={2} aria-hidden="true" />
              <span>{t('studio.saveMapAsNote')}</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
}
