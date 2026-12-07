import * as Dialog from '@radix-ui/react-dialog';
import {
  AlertTriangle,
  Check,
  FolderKanban,
  ListVideo,
  Loader2,
  PlaySquare,
  X,
} from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useI18n } from '../../i18n/I18nProvider';
import { ApiError } from '../../lib/api';
import { addYouTubeVideoApi } from '../../lib/mediaApi';
import type { ProjectColor, ProjectItem } from '../../lib/projectsApi';
import {
  formatPlaylistDuration,
  importYouTubePlaylistApi,
  previewYouTubePlaylistApi,
  type YouTubePlaylistImportResultDto,
  type YouTubePlaylistPreviewDto,
} from '../../lib/youtubePlaylistApi';
import { Button } from '../ui/Button';

const COLOR_OPTIONS: Array<{ id: ProjectColor; hex: string; labelIt: string; labelEn: string }> = [
  { id: 'ink', hex: '#1F3A5F', labelIt: 'Blu inchiostro', labelEn: 'Ink blue' },
  { id: 'amber', hex: '#F2B544', labelIt: 'Ambra', labelEn: 'Amber' },
  { id: 'green', hex: '#2E7D5B', labelIt: 'Verde', labelEn: 'Green' },
  { id: 'blue', hex: '#3B76B8', labelIt: 'Azzurro', labelEn: 'Blue' },
  { id: 'pink', hex: '#C2547A', labelIt: 'Rosa', labelEn: 'Rose' },
];

export interface YouTubePlaylistImportModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  url: string;
  hasSingleVideoOption?: boolean;
  targetProject?: ProjectItem | null;
  defaultCreateProject?: boolean;
  onImportedPlaylist: (result: YouTubePlaylistImportResultDto) => void;
  onImportedSingleVideo?: (documentId: string, title: string) => void;
}

export function YouTubePlaylistImportModal({
  open,
  onOpenChange,
  url,
  hasSingleVideoOption = false,
  targetProject = null,
  defaultCreateProject = true,
  onImportedPlaylist,
  onImportedSingleVideo,
}: YouTubePlaylistImportModalProps) {
  const { t, locale } = useI18n();
  const titleInputId = useId();
  const rangeFromId = useId();
  const rangeToId = useId();
  const abortRef = useRef<AbortController | null>(null);

  const [step, setStep] = useState<'choose' | 'preview'>(
    hasSingleVideoOption ? 'choose' : 'preview'
  );
  const [importingSingle, setImportingSingle] = useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [preview, setPreview] = useState<YouTubePlaylistPreviewDto | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [selectedVideoIds, setSelectedVideoIds] = useState<string[]>([]);
  const [confirmLargeImport, setConfirmLargeImport] = useState(false);
  const [createProject, setCreateProject] = useState(defaultCreateProject);
  const [projectTitle, setProjectTitle] = useState('');
  const [projectColor, setProjectColor] = useState<ProjectColor>('ink');
  const [rangeFrom, setRangeFrom] = useState('1');
  const [rangeTo, setRangeTo] = useState('15');
  const [submitting, setSubmitting] = useState(false);

  const loadPreview = async (targetUrl: string) => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoadingPreview(true);
    setErrorMsg(null);
    setPreview(null);
    try {
      const data = await previewYouTubePlaylistApi(targetUrl, ctrl.signal);
      if (ctrl.signal.aborted) {
        return;
      }
      setPreview(data);
      const initialSelected = data.items
        .slice(0, data.maxImportItems)
        .map((item) => item.videoId);
      setSelectedVideoIds(initialSelected);
      setConfirmLargeImport(false);
      setProjectTitle(data.title.slice(0, 200));
      setRangeFrom('1');
      setRangeTo(String(Math.min(data.items.length, data.confirmThreshold)));
    } catch (err) {
      if (!ctrl.signal.aborted) {
        setErrorMsg(err instanceof ApiError ? err.message : t('states.errorDefault'));
      }
    } finally {
      if (!ctrl.signal.aborted) {
        setLoadingPreview(false);
      }
    }
  };

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      return;
    }
    setErrorMsg(null);
    setPreview(null);
    setSelectedVideoIds([]);
    setConfirmLargeImport(false);
    setCreateProject(defaultCreateProject);
    setProjectColor('ink');
    setImportingSingle(false);
    setSubmitting(false);

    if (hasSingleVideoOption) {
      setStep('choose');
    } else {
      setStep('preview');
      void loadPreview(url);
    }

    return () => {
      abortRef.current?.abort();
    };
  }, [defaultCreateProject, hasSingleVideoOption, open, url]);

  const selectedSet = useMemo(() => new Set(selectedVideoIds), [selectedVideoIds]);
  const maxImportItems = preview?.maxImportItems ?? 100;
  const confirmThreshold = preview?.confirmThreshold ?? 15;
  const needsLargeConfirmation = selectedVideoIds.length > confirmThreshold;

  const toggleVideo = (videoId: string) => {
    setSelectedVideoIds((prev) => {
      if (prev.includes(videoId)) {
        const next = prev.filter((id) => id !== videoId);
        if (next.length <= confirmThreshold) {
          setConfirmLargeImport(false);
        }
        return next;
      }
      if (prev.length >= maxImportItems) {
        return prev;
      }
      return [...prev, videoId];
    });
  };

  const handleSelectAll = () => {
    if (!preview) {
      return;
    }
    setSelectedVideoIds(preview.items.slice(0, maxImportItems).map((it) => it.videoId));
    setConfirmLargeImport(false);
  };

  const handleSelectNone = () => {
    setSelectedVideoIds([]);
    setConfirmLargeImport(false);
  };

  const handleApplyRange = () => {
    if (!preview) {
      return;
    }
    const parsedFrom = Math.max(1, Number.parseInt(rangeFrom, 10) || 1);
    const parsedTo = Math.min(
      preview.items.length,
      Math.max(parsedFrom, Number.parseInt(rangeTo, 10) || parsedFrom)
    );
    const sliced = preview.items
      .slice(parsedFrom - 1, Math.min(parsedTo, parsedFrom - 1 + maxImportItems))
      .map((it) => it.videoId);
    setSelectedVideoIds(sliced);
    if (sliced.length <= confirmThreshold) {
      setConfirmLargeImport(false);
    }
  };

  const handleImportSingleVideo = async () => {
    if (importingSingle) {
      return;
    }
    setImportingSingle(true);
    setErrorMsg(null);
    try {
      const created = await addYouTubeVideoApi(url);
      onOpenChange(false);
      onImportedSingleVideo?.(created.id, created.title);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : t('states.errorDefault'));
    } finally {
      setImportingSingle(false);
    }
  };

  const handleSubmitImport = async () => {
    if (!preview || submitting || selectedVideoIds.length === 0) {
      return;
    }
    if (needsLargeConfirmation && !confirmLargeImport) {
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const orderedSelected = preview.items
        .filter((it) => selectedSet.has(it.videoId))
        .map((it) => it.videoId);
      const shouldCreateProj = !targetProject && createProject;
      const result = await importYouTubePlaylistApi({
        url,
        selectedVideoIds: orderedSelected,
        confirmLargeImport: needsLargeConfirmation ? confirmLargeImport : true,
        createProject: targetProject ? undefined : shouldCreateProj,
        targetProjectId: targetProject?.id,
        projectTitle: shouldCreateProj ? projectTitle.trim() || preview.title : undefined,
        projectColor: shouldCreateProj ? projectColor : undefined,
        groupInProject: Boolean(targetProject || shouldCreateProj),
      });
      onOpenChange(false);
      onImportedPlaylist(result);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : t('states.errorDefault'));
    } finally {
      setSubmitting(false);
    }
  };

  const totalDurationLabel = formatPlaylistDuration(preview?.totalDurationMs);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px]" />
        <Dialog.Content
          data-testid="youtube-playlist-modal"
          style={{ pointerEvents: 'auto' }}
          className="fixed left-1/2 top-1/2 z-50 w-[calc(100vw-24px)] max-w-[640px] max-h-[88dvh] -translate-x-1/2 -translate-y-1/2 rounded-xl bg-surface border border-border shadow-floating flex flex-col overflow-hidden focus:outline-none pointer-events-auto"
        >
          <div className="px-5 py-4 border-b border-divider flex items-start justify-between gap-3">
            <div className="min-w-0">
              <Dialog.Title className="m-0 text-xl font-semibold text-text flex items-center gap-2">
                <ListVideo size={20} strokeWidth={2} className="text-ink shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {step === 'choose' ? t('playlist.chooseTitle') : t('playlist.modalTitle')}
                </span>
              </Dialog.Title>
              <Dialog.Description className="m-0 mt-1 text-sm text-text-muted">
                {step === 'choose'
                  ? t('playlist.chooseSubtitle')
                  : targetProject
                    ? t('playlist.attachSubtitle', { title: targetProject.title })
                    : t('playlist.modalSubtitle')}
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

          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 flex flex-col gap-4">
            {errorMsg && (
              <div role="alert" className="px-3.5 py-2.5 rounded-lg bg-danger-tint text-danger text-sm">
                {errorMsg}
              </div>
            )}

            {step === 'choose' ? (
              <div className="flex flex-col gap-3">
                <button
                  type="button"
                  data-testid="playlist-choose-single"
                  disabled={importingSingle}
                  onClick={() => void handleImportSingleVideo()}
                  className="min-h-touch w-full p-4 rounded-xl bg-paper border border-border hover:border-border-strong text-left flex items-center gap-3 cursor-pointer disabled:opacity-60"
                >
                  <span className="w-touch h-touch shrink-0 rounded-lg bg-surface-muted text-ink inline-flex items-center justify-center">
                    {importingSingle ? (
                      <Loader2 size={20} className="animate-spin" aria-hidden="true" />
                    ) : (
                      <PlaySquare size={20} strokeWidth={2} aria-hidden="true" />
                    )}
                  </span>
                  <span className="min-w-0 flex flex-col gap-0.5">
                    <span className="text-base font-semibold text-text">
                      {t('playlist.chooseSingleTitle')}
                    </span>
                    <span className="text-sm text-text-muted">
                      {t('playlist.chooseSingleDesc')}
                    </span>
                  </span>
                </button>

                <button
                  type="button"
                  data-testid="playlist-choose-full"
                  disabled={importingSingle}
                  onClick={() => {
                    setStep('preview');
                    void loadPreview(url);
                  }}
                  className="min-h-touch w-full p-4 rounded-xl bg-paper border border-ink hover:bg-surface-muted text-left flex items-center gap-3 cursor-pointer disabled:opacity-60"
                >
                  <span className="w-touch h-touch shrink-0 rounded-lg bg-ink-tint text-ink inline-flex items-center justify-center">
                    <ListVideo size={20} strokeWidth={2} aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex flex-col gap-0.5">
                    <span className="text-base font-semibold text-text">
                      {t('playlist.chooseFullTitle')}
                    </span>
                    <span className="text-sm text-text-muted">
                      {t('playlist.chooseFullDesc')}
                    </span>
                  </span>
                </button>
              </div>
            ) : loadingPreview ? (
              <div className="py-10 flex flex-col items-center justify-center gap-2.5 text-text-muted">
                <Loader2 size={24} className="animate-spin text-ink" aria-hidden="true" />
                <span className="text-sm">{t('playlist.loadingPreview')}</span>
              </div>
            ) : preview ? (
              <>
                <div className="p-3.5 rounded-xl bg-surface-muted border border-border flex flex-col gap-1.5">
                  <div className="flex items-start justify-between gap-2 flex-wrap">
                    <div className="min-w-0">
                      <h3 className="m-0 text-base font-semibold text-text break-words">
                        {preview.title}
                      </h3>
                      <p className="m-0 text-xs text-text-muted">
                        {[
                          preview.channelTitle,
                          t('playlist.availableCountLabel', { count: String(preview.availableCount) }),
                          totalDurationLabel,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                    <span className="px-2.5 py-0.5 rounded-pill bg-paper border border-border text-xs font-medium text-text-muted shrink-0">
                      {preview.privacyStatus === 'unlisted'
                        ? t('playlist.privacyUnlisted')
                        : t('playlist.privacyPublic')}
                    </span>
                  </div>

                  {(preview.skippedUnavailableCount > 0 ||
                    preview.alreadyInLibraryCount > 0 ||
                    preview.truncated) && (
                    <div className="flex flex-col gap-1 pt-1 text-xs text-text-muted">
                      {preview.alreadyInLibraryCount > 0 && (
                        <span>
                          {t('playlist.alreadyInLibraryNote', {
                            count: String(preview.alreadyInLibraryCount),
                          })}
                        </span>
                      )}
                      {preview.skippedUnavailableCount > 0 && (
                        <span>
                          {t('playlist.skippedUnavailableNote', {
                            count: String(preview.skippedUnavailableCount),
                          })}
                        </span>
                      )}
                      {preview.truncated && (
                        <span>
                          {t('playlist.truncatedNote', {
                            shown: String(preview.items.length),
                            total: String(preview.totalReportedItems),
                          })}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {!targetProject && (
                  <div className="p-3.5 rounded-xl bg-paper border border-border flex flex-col gap-3">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={createProject}
                      data-testid="playlist-create-project-switch"
                      onClick={() => setCreateProject((prev) => !prev)}
                      className="min-h-touch w-full flex items-center justify-between gap-3 bg-transparent border-0 p-0 text-left cursor-pointer"
                    >
                      <span className="min-w-0 flex items-center gap-2.5">
                        <FolderKanban
                          size={18}
                          strokeWidth={2}
                          className="text-ink shrink-0"
                          aria-hidden="true"
                        />
                        <span className="min-w-0 flex flex-col">
                          <span className="text-sm font-semibold text-text">
                            {t('playlist.createProjectToggle')}
                          </span>
                          <span className="text-xs text-text-muted">
                            {createProject
                              ? t('playlist.createProjectToggleOnHint')
                              : t('playlist.createProjectToggleOffHint')}
                          </span>
                        </span>
                      </span>
                      <span
                        aria-hidden="true"
                        className={`w-11 h-6 rounded-pill p-0.5 transition-colors shrink-0 flex items-center ${
                          createProject ? 'bg-ink-solid justify-end' : 'bg-border-strong justify-start'
                        }`}
                      >
                        <span className="w-5 h-5 rounded-full bg-paper shadow-sm block" />
                      </span>
                    </button>

                    {createProject && (
                      <div className="flex flex-col gap-2.5 pt-2 border-t border-divider">
                        <div className="flex flex-col gap-1">
                          <label htmlFor={titleInputId} className="text-xs font-semibold text-text">
                            {t('projects.titleLabel')}
                          </label>
                          <input
                            id={titleInputId}
                            data-testid="playlist-project-title-input"
                            type="text"
                            maxLength={200}
                            value={projectTitle}
                            onChange={(e) => setProjectTitle(e.target.value)}
                            className="min-h-touch px-3 rounded-lg border border-border-strong bg-surface text-sm text-text outline-none focus:border-ink"
                          />
                        </div>

                        <div className="flex items-center gap-1.5 flex-wrap">
                          {COLOR_OPTIONS.map((c) => {
                            const active = projectColor === c.id;
                            return (
                              <button
                                key={c.id}
                                type="button"
                                aria-label={locale === 'it' ? c.labelIt : c.labelEn}
                                aria-pressed={active}
                                onClick={() => setProjectColor(c.id)}
                                className={`min-w-touch min-h-touch inline-flex items-center justify-center rounded-full cursor-pointer border ${
                                  active
                                    ? 'border-ink bg-surface-muted'
                                    : 'border-transparent bg-transparent hover:bg-surface-muted'
                                }`}
                              >
                                <span
                                  aria-hidden="true"
                                  className="w-5 h-5 rounded-full inline-flex items-center justify-center"
                                  style={{ backgroundColor: c.hex }}
                                >
                                  {active && <Check size={12} strokeWidth={2.8} className="text-white" />}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-text">
                      {t('playlist.selectionCount', {
                        selected: String(selectedVideoIds.length),
                        total: String(preview.items.length),
                      })}
                    </span>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        data-testid="playlist-select-all"
                        onClick={handleSelectAll}
                        className="min-w-touch min-h-touch px-3 rounded-pill text-xs font-semibold text-ink bg-surface-muted border border-border hover:bg-paper cursor-pointer"
                      >
                        {t('playlist.selectAll')}
                      </button>
                      <button
                        type="button"
                        data-testid="playlist-select-none"
                        onClick={handleSelectNone}
                        className="min-w-touch min-h-touch px-3 rounded-pill text-xs font-semibold text-text-muted bg-surface-muted border border-border hover:bg-paper cursor-pointer"
                      >
                        {t('playlist.selectNone')}
                      </button>
                    </div>
                  </div>

                  {preview.items.length > confirmThreshold && (
                    <div className="flex items-center gap-2 flex-wrap p-2.5 rounded-lg bg-surface-muted border border-border">
                      <span className="text-xs font-medium text-text-muted">
                        {t('playlist.rangeLabel')}
                      </span>
                      <label htmlFor={rangeFromId} className="sr-only">
                        {t('playlist.rangeFromAria')}
                      </label>
                      <input
                        id={rangeFromId}
                        data-testid="playlist-range-from"
                        type="number"
                        min={1}
                        max={preview.items.length}
                        value={rangeFrom}
                        onChange={(e) => setRangeFrom(e.target.value)}
                        className="w-16 min-w-touch min-h-touch px-2 rounded-md border border-border-strong bg-paper text-sm text-text text-center"
                      />
                      <span className="text-xs text-text-muted">–</span>
                      <label htmlFor={rangeToId} className="sr-only">
                        {t('playlist.rangeToAria')}
                      </label>
                      <input
                        id={rangeToId}
                        data-testid="playlist-range-to"
                        type="number"
                        min={1}
                        max={preview.items.length}
                        value={rangeTo}
                        onChange={(e) => setRangeTo(e.target.value)}
                        className="w-16 min-w-touch min-h-touch px-2 rounded-md border border-border-strong bg-paper text-sm text-text text-center"
                      />
                      <Button
                        type="button"
                        variant="secondary"
                        data-testid="playlist-apply-range"
                        onClick={handleApplyRange}
                        className="text-xs px-3"
                      >
                        {t('playlist.applyRange')}
                      </Button>
                    </div>
                  )}

                  <div className="flex flex-col border border-border rounded-lg overflow-hidden bg-paper max-h-[240px] overflow-y-auto">
                    {preview.items.map((item, idx) => {
                      const checked = selectedSet.has(item.videoId);
                      const disabledAdd = !checked && selectedVideoIds.length >= maxImportItems;
                      const dur = formatPlaylistDuration(item.durationMs);
                      return (
                        <button
                          key={item.videoId}
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          disabled={disabledAdd}
                          data-testid={`playlist-item-${item.videoId}`}
                          onClick={() => toggleVideo(item.videoId)}
                          className={`min-h-touch w-full px-3 py-2 flex items-center gap-2.5 text-left cursor-pointer border-0 transition-colors disabled:opacity-50 ${
                            idx > 0 ? 'border-t border-divider' : ''
                          } ${checked ? 'bg-amber-tint/35' : 'bg-transparent hover:bg-surface-muted'}`}
                        >
                          <span
                            aria-hidden="true"
                            className={`w-5 h-5 rounded-full shrink-0 inline-flex items-center justify-center border ${
                              checked
                                ? 'bg-ink-solid border-ink text-on-ink'
                                : 'bg-surface border-border-strong'
                            }`}
                          >
                            {checked && <Check size={12} strokeWidth={2.8} />}
                          </span>
                          <span className="text-xs font-mono text-text-muted w-6 shrink-0">
                            {item.position}.
                          </span>
                          <span className="min-w-0 flex-1 flex flex-col">
                            <span className="text-sm font-medium text-text truncate">
                              {item.title}
                            </span>
                            <span className="text-xs text-text-muted truncate">
                              {[item.channelTitle, dur].filter(Boolean).join(' · ')}
                            </span>
                          </span>
                          {item.alreadyInLibrary && (
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-pill bg-surface border border-border text-text-muted shrink-0">
                              {t('playlist.alreadyInLibraryBadge')}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {needsLargeConfirmation && (
                  <div className="p-3 rounded-xl bg-amber-tint/70 border border-border-strong flex flex-col gap-2">
                    <div className="flex items-start gap-2 text-xs font-medium text-amber-text">
                      <AlertTriangle size={16} strokeWidth={2} className="shrink-0 mt-0.5" aria-hidden="true" />
                      <span>
                        {t('playlist.largeConfirmWarning', {
                          count: String(selectedVideoIds.length),
                        })}
                      </span>
                    </div>
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={confirmLargeImport}
                      data-testid="playlist-confirm-large-checkbox"
                      onClick={() => setConfirmLargeImport((v) => !v)}
                      className="min-h-touch w-full px-2.5 py-1.5 rounded-lg bg-paper border border-border text-left flex items-center gap-2.5 cursor-pointer"
                    >
                      <span
                        aria-hidden="true"
                        className={`w-5 h-5 rounded shrink-0 inline-flex items-center justify-center border ${
                          confirmLargeImport
                            ? 'bg-ink-solid border-ink text-on-ink'
                            : 'bg-surface border-border-strong'
                        }`}
                      >
                        {confirmLargeImport && <Check size={12} strokeWidth={2.8} />}
                      </span>
                      <span className="text-sm font-semibold text-text">
                        {t('playlist.largeConfirmCheck', {
                          count: String(selectedVideoIds.length),
                        })}
                      </span>
                    </button>
                  </div>
                )}
              </>
            ) : (
              <div className="py-4 flex justify-center">
                <Button variant="secondary" onClick={() => void loadPreview(url)}>
                  {t('states.retry')}
                </Button>
              </div>
            )}
          </div>

          {step === 'preview' && (
            <div className="px-5 py-3.5 border-t border-divider bg-surface-muted flex items-center justify-end gap-2.5">
              <Dialog.Close asChild>
                <Button type="button" variant="secondary" disabled={submitting}>
                  {t('studio.cancelInlineEdit')}
                </Button>
              </Dialog.Close>
              <Button
                type="button"
                variant="primary"
                data-testid="playlist-import-submit"
                disabled={
                  loadingPreview ||
                  submitting ||
                  !preview ||
                  selectedVideoIds.length === 0 ||
                  (needsLargeConfirmation && !confirmLargeImport)
                }
                onClick={() => void handleSubmitImport()}
              >
                {submitting && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                <span>
                  {t('playlist.importButton', { count: String(selectedVideoIds.length) })}
                </span>
              </Button>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export default YouTubePlaylistImportModal;
