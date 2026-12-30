import * as Dialog from '@radix-ui/react-dialog';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, FolderKanban, Link2, Loader2, Search, Subtitles, Upload, X } from 'lucide-react';
import {
  type ChangeEvent,
  type FormEvent,
  lazy,
  Suspense,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useAuth } from '../../auth/AuthProvider';
import { useI18n } from '../../i18n/I18nProvider';
import { ApiError } from '../../lib/api';
import {
  type DocumentItem,
  fetchDocument,
  fetchDocuments,
  fetchTags,
  LIBRARY_QUERY_KEY,
  TAGS_QUERY_KEY,
} from '../../lib/libraryApi';
import {
  addYouTubeVideoApi,
  classifyYouTubeUrl,
  importDirectMediaUrlApi,
  isMediaFilename,
  isSubtitleFilename,
  MAX_MEDIA_DURATION_SECONDS,
  MAX_MEDIA_FILE_BYTES,
  probeClientMediaDurationSeconds,
} from '../../lib/mediaApi';
import { type UploadProgressInfo, uploadFileMultipart } from '../../lib/multipartUpload';
import {
  createProjectApi,
  fetchProjectApi,
  type ProjectColor,
  type ProjectItem,
  PROJECTS_QUERY_KEY,
  patchProjectApi,
  replaceProjectSourcesApi,
} from '../../lib/projectsApi';
import { STUDY_STATS_QUERY_KEY } from '../../lib/studyApi';
import { Button } from '../ui/Button';

const LazyYouTubePlaylistImportModal = lazy(() => import('./YouTubePlaylistImportModal'));
const LazyProjectBatchSubtitlesModal = lazy(() => import('./ProjectBatchSubtitlesModal'));

const FILE_ACCEPT =
  '.pdf,.epub,.mobi,.azw3,.fb2,.cbz,.docx,.odt,.rtf,.txt,.md,.markdown,.html,.htm,.mp4,.webm,.mov,.mp3,.m4a,.wav,.ogg,.opus,.srt,.vtt';

export const PROJECT_COLOR_DOTS: Record<ProjectColor, { hex: string; labelIt: string; labelEn: string }> = {
  ink: { hex: '#1F3A5F', labelIt: 'Blu inchiostro', labelEn: 'Ink blue' },
  amber: { hex: '#F2B544', labelIt: 'Ambra', labelEn: 'Amber' },
  green: { hex: '#2E7D5B', labelIt: 'Verde', labelEn: 'Green' },
  blue: { hex: '#3B76B8', labelIt: 'Azzurro', labelEn: 'Blue' },
  pink: { hex: '#C2547A', labelIt: 'Rosa', labelEn: 'Rose' },
};

const COLOR_ORDER: ProjectColor[] = ['ink', 'amber', 'green', 'blue', 'pink'];

export interface ProjectSourcesModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialProject?: ProjectItem | null;
  onSaved: (project: ProjectItem, isNew: boolean) => void;
}

export function ProjectSourcesModal({
  open,
  onOpenChange,
  initialProject = null,
  onSaved,
}: ProjectSourcesModalProps) {
  const { t, locale } = useI18n();
  const { user, refreshUser } = useAuth();
  const queryClient = useQueryClient();
  const titleId = useId();
  const descId = useId();
  const searchId = useId();
  const linkInputId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState<ProjectColor>('ink');
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [selectionFilter, setSelectionFilter] = useState<'all' | 'selected' | 'unselected'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [activeTagId, setActiveTagId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgressInfo | null>(null);
  const [showLinkInput, setShowLinkInput] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [addingLink, setAddingLink] = useState(false);
  const [uploadedDocsInSession, setUploadedDocsInSession] = useState<DocumentItem[]>([]);
  const [playlistModalState, setPlaylistModalState] = useState<{
    url: string;
    hasSingleVideoOption: boolean;
  } | null>(null);
  const [batchSubtitlesOpen, setBatchSubtitlesOpen] = useState(false);

  const isEmailVerified = user ? user.emailVerified : true;

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 200);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    if (!open) {
      return;
    }
    setErrorMsg(null);
    setSelectionFilter('all');
    setSearchQuery('');
    setDebouncedSearch('');
    setActiveTagId(null);
    setUploadProgress(null);
    setShowLinkInput(false);
    setLinkUrl('');
    setUploadedDocsInSession([]);
    setPlaylistModalState(null);
    setBatchSubtitlesOpen(false);
    if (initialProject) {
      setTitle(initialProject.title);
      setDescription(initialProject.description ?? '');
      setColor(initialProject.color ?? 'ink');
      setSelectedDocIds(initialProject.sources.map((s) => s.documentId));
    } else {
      setTitle('');
      setDescription('');
      setColor('ink');
      setSelectedDocIds([]);
    }
  }, [initialProject, open]);

  const docsQuery = useInfiniteQuery({
    queryKey: ['project-picker-documents', activeTagId ?? 'all', debouncedSearch],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      fetchDocuments({
        q: debouncedSearch || undefined,
        tagIds: activeTagId ? [activeTagId] : undefined,
        includeGrouped: true,
        cursor: pageParam,
        limit: 100,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: open,
    refetchInterval: (query) => {
      const remoteItems = query.state.data?.pages.flatMap((p) => p.items) ?? [];
      const remotePending = remoteItems.some(
        (d) => d.status === 'uploaded' || d.status === 'processing'
      );
      const localPending = uploadedDocsInSession.some(
        (d) => d.status === 'uploaded' || d.status === 'processing'
      );
      return remotePending || localPending ? 2000 : false;
    },
  });

  const tagsQuery = useQuery({
    queryKey: TAGS_QUERY_KEY,
    queryFn: fetchTags,
    enabled: open,
  });

  const visibleDocs = useMemo<DocumentItem[]>(() => {
    const remoteItems = docsQuery.data?.pages.flatMap((p) => p.items) ?? [];
    const remoteById = new Map(remoteItems.map((d) => [d.id, d]));
    const merged: DocumentItem[] = [];
    const seen = new Set<string>();

    for (const localDoc of uploadedDocsInSession) {
      const fresher = remoteById.get(localDoc.id) ?? localDoc;
      merged.push(fresher);
      seen.add(fresher.id);
    }
    for (const remoteDoc of remoteItems) {
      if (!seen.has(remoteDoc.id)) {
        merged.push(remoteDoc);
        seen.add(remoteDoc.id);
      }
    }
    if (initialProject && !activeTagId) {
      for (const src of initialProject.sources) {
        if (!seen.has(src.documentId)) {
          merged.push({
            id: src.documentId,
            title: src.title,
            author: src.author,
            language: null,
            originalFormat: src.originalFormat,
            renderKind: src.renderKind,
            category: src.renderKind === 'media' ? 'media' : 'document',
            status: src.status,
            error: null,
            hasCover: src.hasCover,
            pageCount: src.pageCount,
            sizeBytes: 0,
            progress: 0,
            lastOpenedAt: null,
            createdAt: src.addedAt,
            tags: [],
            mediaSource: src.mediaSource ?? null,
            youtubeVideoId: src.youtubeVideoId ?? null,
            transcriptStatus: src.transcriptStatus ?? undefined,
            transcriptSource: src.transcriptSource ?? null,
          });
          seen.add(src.documentId);
        }
      }
    }

    const items = merged.filter(
      (d) =>
        d.status === 'ready' ||
        d.status === 'uploaded' ||
        d.status === 'processing' ||
        selectedDocIds.includes(d.id)
    );
    const q = searchQuery.trim().toLowerCase();
    const byQuery = !q
      ? items
      : items.filter(
          (d) =>
            d.title.toLowerCase().includes(q) ||
            (d.author ?? '').toLowerCase().includes(q)
        );
    if (selectionFilter === 'selected') {
      const selSet = new Set(selectedDocIds);
      return byQuery.filter((d) => selSet.has(d.id));
    }
    if (selectionFilter === 'unselected') {
      const selSet = new Set(selectedDocIds);
      return byQuery.filter((d) => !selSet.has(d.id));
    }
    return byQuery;
  }, [
    activeTagId,
    docsQuery.data?.pages,
    initialProject,
    searchQuery,
    selectedDocIds,
    selectionFilter,
    uploadedDocsInSession,
  ]);

  const registerNewSourceInModal = async (createdDoc: DocumentItem) => {
    setUploadedDocsInSession((prev) => [
      createdDoc,
      ...prev.filter((d) => d.id !== createdDoc.id),
    ]);
    setSelectedDocIds((prev) =>
      prev.includes(createdDoc.id) ? prev : [createdDoc.id, ...prev]
    );
    if (!title.trim() && !initialProject) {
      setTitle(createdDoc.title.slice(0, 200));
    }
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY }),
      queryClient.invalidateQueries({ queryKey: ['project-picker-documents'] }),
      refreshUser(),
    ]);
  };

  const startFileUpload = async (file: File, companionSubtitle?: File | null) => {
    if (!isEmailVerified || uploading) {
      return;
    }
    setErrorMsg(null);

    let durationSeconds: number | null = null;
    if (isMediaFilename(file.name)) {
      if (file.size > MAX_MEDIA_FILE_BYTES) {
        setErrorMsg(t('library.addSheet.errorMediaTooLarge'));
        return;
      }
      const usedVideo = user?.videoUsedBytes ?? 0;
      const quotaVideo = user?.videoQuotaBytes ?? 5 * 1024 * 1024 * 1024;
      if (usedVideo + file.size > quotaVideo) {
        setErrorMsg(t('library.addSheet.errorMediaQuotaExceeded'));
        return;
      }
      durationSeconds = await probeClientMediaDurationSeconds(file);
      if (durationSeconds !== null && durationSeconds > MAX_MEDIA_DURATION_SECONDS) {
        setErrorMsg(t('library.addSheet.errorMediaTooLong'));
        return;
      }
    }

    setUploading(true);
    setUploadProgress({ percent: 0, uploadedParts: 0, totalParts: 1, resumed: false });
    try {
      const subtitleContent = companionSubtitle ? await companionSubtitle.text() : null;
      const createdDoc = await uploadFileMultipart(file, {
        onProgress: (info) => setUploadProgress(info),
        durationSeconds,
        subtitleFilename: companionSubtitle?.name ?? null,
        subtitleContent,
      });
      setUploadProgress(null);
      await registerNewSourceInModal(createdDoc);
    } catch (err) {
      setUploadProgress(null);
      setErrorMsg(err instanceof ApiError ? err.message : t('states.errorDefault'));
    } finally {
      setUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) {
      return;
    }
    const files = Array.from(fileList);
    const subtitle = files.find((f) => isSubtitleFilename(f.name)) ?? null;
    const primary = files.find((f) => !isSubtitleFilename(f.name)) ?? files[0];
    if (!primary || isSubtitleFilename(primary.name)) {
      setErrorMsg(t('library.addSheet.errorSubtitleNeedsMedia'));
      return;
    }
    void startFileUpload(primary, subtitle);
  };

  const handleAddLink = async () => {
    const trimmed = linkUrl.trim();
    if (!trimmed || !isEmailVerified || addingLink) {
      return;
    }
    const ytKind = classifyYouTubeUrl(trimmed);
    if (ytKind.kind === 'unsupported_special_playlist') {
      setErrorMsg(t('playlist.errorSpecialList'));
      return;
    }
    if (ytKind.kind === 'playlist_only' || ytKind.kind === 'video_and_playlist') {
      setErrorMsg(null);
      setPlaylistModalState({
        url: trimmed,
        hasSingleVideoOption: ytKind.kind === 'video_and_playlist',
      });
      return;
    }
    setAddingLink(true);
    setErrorMsg(null);
    try {
      const createdDoc =
        ytKind.kind === 'single_video'
          ? await addYouTubeVideoApi(trimmed)
          : await importDirectMediaUrlApi({ url: trimmed });
      setLinkUrl('');
      setShowLinkInput(false);
      await registerNewSourceInModal(createdDoc);
    } catch (err) {
      setUploadProgress(null);
      setErrorMsg(err instanceof ApiError ? err.message : t('states.errorDefault'));
    } finally {
      setAddingLink(false);
    }
  };

  const toggleDoc = (docId: string) => {
    setSelectedDocIds((prev) => {
      if (prev.includes(docId)) {
        return prev.filter((id) => id !== docId);
      }
      if (prev.length >= 200) {
        setErrorMsg(t('projects.maxSourcesReachedHint'));
        return prev;
      }
      return [...prev, docId];
    });
  };

  const handleSelectAllVisible = () => {
    setSelectedDocIds((prev) => {
      const merged = new Set(prev);
      let truncated = false;
      for (const doc of visibleDocs) {
        if (!merged.has(doc.id)) {
          if (merged.size >= 200) {
            truncated = true;
            break;
          }
          merged.add(doc.id);
        }
      }
      if (truncated) {
        setErrorMsg(t('projects.maxSourcesReachedHint'));
      }
      return Array.from(merged);
    });
  };

  const handleDeselectAllVisible = () => {
    const visibleIds = new Set(visibleDocs.map((d) => d.id));
    setSelectedDocIds((prev) => prev.filter((id) => !visibleIds.has(id)));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle || saving) {
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      let saved: ProjectItem;
      const isNew = !initialProject;
      if (!initialProject) {
        saved = await createProjectApi({
          title: cleanTitle,
          description: description.trim() || undefined,
          color,
          documentIds: selectedDocIds,
        });
      } else {
        await patchProjectApi(initialProject.id, {
          title: cleanTitle,
          description: description.trim() || undefined,
          clearDescription: description.trim().length === 0,
          color,
        });
        saved = await replaceProjectSourcesApi(initialProject.id, selectedDocIds);
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: [...STUDY_STATS_QUERY_KEY] }),
      ]);
      onOpenChange(false);
      onSaved(saved, isNew);
    } catch (err) {
      setUploadProgress(null);
      setErrorMsg(err instanceof ApiError ? err.message : t('states.errorDefault'));
    } finally {
      setSaving(false);
    }
  };

  const tags = tagsQuery.data ?? [];

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px]" />
        <Dialog.Content
          data-testid="project-sources-modal"
          style={{ pointerEvents: 'auto' }}
          className="fixed left-1/2 top-1/2 z-50 w-[calc(100vw-24px)] max-w-[640px] max-h-[88dvh] -translate-x-1/2 -translate-y-1/2 rounded-xl bg-surface border border-border shadow-floating flex flex-col overflow-hidden focus:outline-none pointer-events-auto"
        >
          <div className="px-5 py-4 border-b border-divider flex items-start justify-between gap-3">
            <div className="min-w-0">
              <Dialog.Title className="m-0 text-xl font-semibold text-text flex items-center gap-2">
                <FolderKanban size={20} strokeWidth={2} className="text-ink shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {initialProject
                    ? t('projects.modalEditTitle', { title: initialProject.title })
                    : t('projects.modalCreateTitle')}
                </span>
              </Dialog.Title>
              <Dialog.Description className="m-0 mt-1 text-sm text-text-muted">
                {t('projects.modalSubtitle')}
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

          <form onSubmit={(e) => void handleSubmit(e)} className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 flex flex-col gap-4">
              {errorMsg && (
                <div role="alert" className="px-3.5 py-2.5 rounded-lg bg-danger-tint text-danger text-sm">
                  {errorMsg}
                </div>
              )}

              <div className="flex flex-col gap-1.5">
                <label htmlFor={titleId} className="text-sm font-semibold text-text">
                  {t('projects.titleLabel')}
                </label>
                <input
                  id={titleId}
                  data-testid="project-title-input"
                  type="text"
                  required
                  maxLength={200}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={t('projects.titlePlaceholder')}
                  className="min-h-touch px-3.5 rounded-lg border border-border-strong bg-paper text-base text-text outline-none focus:border-ink"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor={descId} className="text-sm font-semibold text-text">
                  {t('projects.descriptionLabel')}
                </label>
                <input
                  id={descId}
                  data-testid="project-description-input"
                  type="text"
                  maxLength={600}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={t('projects.descriptionPlaceholder')}
                  className="min-h-touch px-3.5 rounded-lg border border-border bg-paper text-sm text-text outline-none focus:border-ink"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <span className="text-sm font-semibold text-text">{t('projects.colorLabel')}</span>
                <div role="group" aria-label={t('projects.colorLabel')} className="flex items-center gap-2">
                  {COLOR_ORDER.map((c) => {
                    const meta = PROJECT_COLOR_DOTS[c];
                    const selected = color === c;
                    return (
                      <button
                        key={c}
                        type="button"
                        data-testid={`project-color-${c}`}
                        aria-label={locale === 'it' ? meta.labelIt : meta.labelEn}
                        aria-pressed={selected}
                        onClick={() => setColor(c)}
                        className={`min-w-touch min-h-touch inline-flex items-center justify-center rounded-full cursor-pointer border transition-colors ${
                          selected
                            ? 'border-ink bg-surface-muted'
                            : 'border-transparent bg-transparent hover:bg-surface-muted'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className="w-6 h-6 rounded-full inline-flex items-center justify-center"
                          style={{ backgroundColor: meta.hex }}
                        >
                          {selected && <Check size={14} strokeWidth={2.6} className="text-white" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-col gap-2.5 pt-1 border-t border-divider">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-sm font-semibold text-text">
                    {t('projects.sourcesPickerHeading', { selected: String(selectedDocIds.length) })}
                  </span>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      accept={FILE_ACCEPT}
                      aria-label={t('projects.uploadFileInModal')}
                      onChange={handleFileInputChange}
                      disabled={!isEmailVerified || uploading}
                      data-testid="project-upload-file-input"
                      className="sr-only"
                    />
                    <button
                      type="button"
                      data-testid="project-upload-file-btn"
                      disabled={!isEmailVerified || uploading}
                      onClick={() => fileInputRef.current?.click()}
                      className="min-h-touch min-w-touch px-3 rounded-pill text-xs font-semibold text-ink bg-surface-muted border border-border hover:bg-paper inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      {uploading ? (
                        <Loader2 size={14} className="animate-spin shrink-0" aria-hidden="true" />
                      ) : (
                        <Upload size={14} strokeWidth={2} className="shrink-0" aria-hidden="true" />
                      )}
                      <span>{t('projects.uploadFileInModal')}</span>
                    </button>

                    <button
                      type="button"
                      data-testid="project-toggle-link-btn"
                      aria-expanded={showLinkInput}
                      disabled={!isEmailVerified || addingLink}
                      onClick={() => setShowLinkInput((v) => !v)}
                      className={`min-h-touch min-w-touch px-3 rounded-pill text-xs font-semibold border inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 ${
                        showLinkInput
                          ? 'bg-ink-solid text-on-ink border-transparent'
                          : 'text-ink bg-surface-muted border-border hover:bg-paper'
                      }`}
                    >
                      <Link2 size={14} strokeWidth={2} className="shrink-0" aria-hidden="true" />
                      <span>{t('projects.pasteLinkInModal')}</span>
                    </button>

                    {initialProject &&
                      initialProject.sources.some((s) => s.renderKind === 'media') && (
                        <button
                          type="button"
                          data-testid="project-modal-batch-subtitles-btn"
                          onClick={() => setBatchSubtitlesOpen(true)}
                          className="min-h-touch min-w-touch px-3 rounded-pill text-xs font-semibold text-ink bg-surface-muted border border-border hover:bg-paper inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Subtitles size={14} strokeWidth={2} className="shrink-0" aria-hidden="true" />
                          <span>{t('playlist.batchSubtitlesButton')}</span>
                        </button>
                      )}

                    {visibleDocs.length > 0 && (
                      <>
                        <button
                          type="button"
                          data-testid="project-select-tag-docs"
                          onClick={handleSelectAllVisible}
                          className="min-h-touch px-3 rounded-pill text-xs font-semibold text-ink bg-surface-muted border border-border hover:bg-paper cursor-pointer"
                        >
                          {activeTagId
                            ? t('projects.selectVisibleTagButton')
                            : t('projects.selectVisibleSourcesButton')}
                        </button>
                        {visibleDocs.some((d) => selectedDocIds.includes(d.id)) && (
                          <button
                            type="button"
                            data-testid="project-deselect-visible-docs"
                            onClick={handleDeselectAllVisible}
                            className="min-h-touch px-3 rounded-pill text-xs font-semibold text-text-muted bg-surface-muted border border-border hover:bg-paper cursor-pointer"
                          >
                            {t('projects.deselectVisibleSourcesButton')}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {uploading && uploadProgress && (
                  <div className="flex flex-col gap-1 p-2.5 rounded-lg bg-surface-muted border border-border">
                    <div className="flex items-center justify-between text-xs font-medium text-text">
                      <span>
                        {t('library.addSheet.uploadingStatus', { percent: uploadProgress.percent })}
                      </span>
                      <span>{uploadProgress.percent}%</span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label={t('library.addSheet.uploadingStatus', {
                        percent: uploadProgress.percent,
                      })}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={uploadProgress.percent}
                      className="h-1.5 rounded-pill bg-paper overflow-hidden"
                    >
                      <div
                        className="h-full bg-ink-solid transition-all"
                        style={{ width: `${uploadProgress.percent}%` }}
                      />
                    </div>
                  </div>
                )}

                {showLinkInput && (
                  <div className="flex items-center gap-2 p-2 rounded-lg bg-surface-muted border border-border">
                    <label htmlFor={linkInputId} className="sr-only">
                      {t('projects.pasteLinkInModal')}
                    </label>
                    <input
                      id={linkInputId}
                      data-testid="project-link-url-input"
                      type="url"
                      disabled={!isEmailVerified || addingLink}
                      value={linkUrl}
                      onChange={(e) => setLinkUrl(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleAddLink();
                        }
                      }}
                      placeholder={t('projects.linkPlaceholderInModal')}
                      className="flex-1 min-w-0 min-h-touch px-3 rounded-md bg-paper border border-border-strong text-sm text-text outline-none focus:border-ink"
                    />
                    <Button
                      type="button"
                      variant="primary"
                      data-testid="project-add-link-submit"
                      disabled={!isEmailVerified || addingLink || !linkUrl.trim()}
                      onClick={() => void handleAddLink()}
                    >
                      {addingLink ? (
                        <Loader2 size={15} className="animate-spin" aria-hidden="true" />
                      ) : (
                        <span>{t('library.addSheet.addLinkButton')}</span>
                      )}
                    </Button>
                  </div>
                )}

                <div className="flex items-center gap-2 min-h-touch px-3 rounded-lg border border-border bg-paper">
                  <Search size={16} strokeWidth={2} className="text-text-muted shrink-0" aria-hidden="true" />
                  <label htmlFor={searchId} className="sr-only">
                    {t('projects.searchLibraryPlaceholder')}
                  </label>
                  <input
                    id={searchId}
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={t('projects.searchLibraryPlaceholder')}
                    className="flex-1 min-w-0 min-h-touch border-0 bg-transparent text-sm text-text outline-none placeholder:text-text-muted"
                  />
                </div>

                {(initialProject || selectedDocIds.length > 0) && (
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                    <button
                      type="button"
                      data-testid="project-picker-filter-all"
                      aria-pressed={selectionFilter === 'all'}
                      onClick={() => setSelectionFilter('all')}
                      className={`min-h-touch px-3 rounded-pill text-xs whitespace-nowrap cursor-pointer border ${
                        selectionFilter === 'all'
                          ? 'bg-ink-solid text-on-ink border-transparent font-semibold'
                          : 'bg-paper text-text border-border font-medium'
                      }`}
                    >
                      {t('projects.pickerFilterAll')}
                    </button>
                    <button
                      type="button"
                      data-testid="project-picker-filter-selected"
                      aria-pressed={selectionFilter === 'selected'}
                      onClick={() => setSelectionFilter('selected')}
                      className={`min-h-touch px-3 rounded-pill text-xs whitespace-nowrap cursor-pointer border ${
                        selectionFilter === 'selected'
                          ? 'bg-ink-solid text-on-ink border-transparent font-semibold'
                          : 'bg-paper text-text border-border font-medium'
                      }`}
                    >
                      {t('projects.pickerFilterSelected', { count: String(selectedDocIds.length) })}
                    </button>
                    <button
                      type="button"
                      data-testid="project-picker-filter-unselected"
                      aria-pressed={selectionFilter === 'unselected'}
                      onClick={() => setSelectionFilter('unselected')}
                      className={`min-h-touch px-3 rounded-pill text-xs whitespace-nowrap cursor-pointer border ${
                        selectionFilter === 'unselected'
                          ? 'bg-ink-solid text-on-ink border-transparent font-semibold'
                          : 'bg-paper text-text border-border font-medium'
                      }`}
                    >
                      {t('projects.pickerFilterUnselected')}
                    </button>
                  </div>
                )}

                {tags.length > 0 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                    <button
                      type="button"
                      aria-pressed={activeTagId === null}
                      onClick={() => setActiveTagId(null)}
                      className={`min-h-touch px-3 rounded-pill text-xs whitespace-nowrap cursor-pointer border ${
                        activeTagId === null
                          ? 'bg-ink-solid text-on-ink border-transparent font-semibold'
                          : 'bg-paper text-text border-border font-medium'
                      }`}
                    >
                      {t('projects.filterAllTags')}
                    </button>
                    {tags.map((tg) => {
                      const active = activeTagId === tg.id;
                      return (
                        <button
                          key={tg.id}
                          type="button"
                          data-testid={`project-picker-tag-${tg.id}`}
                          aria-pressed={active}
                          onClick={() => setActiveTagId(active ? null : tg.id)}
                          className={`min-h-touch px-3 rounded-pill text-xs whitespace-nowrap cursor-pointer border ${
                            active
                              ? 'bg-ink-solid text-on-ink border-transparent font-semibold'
                              : 'bg-paper text-text border-border font-medium'
                          }`}
                        >
                          # {tg.name}
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="flex flex-col border border-border rounded-lg overflow-hidden bg-paper max-h-[240px] overflow-y-auto">
                  {docsQuery.isLoading ? (
                    <div className="p-5 flex items-center justify-center text-text-muted text-sm gap-2">
                      <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                      <span>{t('states.loading')}</span>
                    </div>
                  ) : visibleDocs.length === 0 ? (
                    <p className="m-0 p-4 text-sm text-text-muted text-center">
                      {t('projects.noLibraryDocsYet')}
                    </p>
                  ) : (
                    visibleDocs.map((doc, idx) => {
                      const checked = selectedDocIds.includes(doc.id);
                      return (
                        <button
                          key={doc.id}
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          data-testid={`project-source-option-${doc.id}`}
                          onClick={() => toggleDoc(doc.id)}
                          className={`min-h-touch w-full px-3.5 py-2.5 flex items-center gap-3 text-left cursor-pointer border-0 transition-colors ${
                            idx > 0 ? 'border-t border-divider' : ''
                          } ${checked ? 'bg-amber-tint/45' : 'bg-transparent hover:bg-surface-muted'}`}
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
                          <span className="min-w-0 flex-1 flex flex-col">
                            <span className="text-sm font-medium text-text truncate">{doc.title}</span>
                            {doc.author && (
                              <span className="text-xs text-text-muted truncate">{doc.author}</span>
                            )}
                          </span>
                          {doc.status !== 'ready' && (
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-pill bg-amber-tint text-amber-text shrink-0">
                              {t('projects.sourceProcessingBadge')}
                            </span>
                          )}
                          <span className="text-[11px] font-semibold uppercase px-2 py-0.5 rounded-pill bg-surface border border-border text-text-muted shrink-0">
                            {doc.originalFormat}
                          </span>
                        </button>
                      );
                    })
                  )}
                  {docsQuery.hasNextPage && (
                    <div className="p-2 border-t border-divider bg-surface flex justify-center">
                      <Button
                        type="button"
                        variant="ghost"
                        data-testid="project-picker-load-more"
                        disabled={docsQuery.isFetchingNextPage}
                        onClick={() => void docsQuery.fetchNextPage()}
                        className="text-xs"
                      >
                        {docsQuery.isFetchingNextPage
                          ? t('states.loading')
                          : t('playlist.loadMoreDocsButton')}
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-divider bg-surface-muted flex items-center justify-end gap-2.5">
              <Dialog.Close asChild>
                <Button type="button" variant="secondary">
                  {t('studio.cancelInlineEdit')}
                </Button>
              </Dialog.Close>
              <Button
                type="submit"
                variant="primary"
                data-testid="project-save-submit"
                disabled={saving || uploading || addingLink || !title.trim()}
              >
                {saving && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                <span>
                  {initialProject ? t('projects.saveUpdateButton') : t('projects.saveCreateButton')}
                </span>
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>

      {playlistModalState && (
        <Suspense fallback={null}>
          <LazyYouTubePlaylistImportModal
            open={Boolean(playlistModalState)}
            onOpenChange={(nextOpen) => {
              if (!nextOpen) {
                setPlaylistModalState(null);
              }
            }}
            url={playlistModalState.url}
            hasSingleVideoOption={playlistModalState.hasSingleVideoOption}
            targetProject={initialProject}
            defaultCreateProject={!initialProject}
            onImportedPlaylist={(res) => {
              setLinkUrl('');
              setShowLinkInput(false);
              const importedDocIds = res.documents.map((d) => d.id);
              void (async () => {
                await Promise.all([
                  queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY }),
                  queryClient.invalidateQueries({ queryKey: ['project-picker-documents'] }),
                  queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY }),
                  queryClient.invalidateQueries({ queryKey: TAGS_QUERY_KEY }),
                  refreshUser(),
                ]);
                if (initialProject) {
                  setSelectedDocIds((prev) => Array.from(new Set([...prev, ...importedDocIds])));
                  if (res.project) {
                    onSaved(res.project, false);
                  } else {
                    try {
                      const updated = await fetchProjectApi(initialProject.id);
                      onSaved(updated, false);
                    } catch {
                      // ignore refresh error
                    }
                  }
                } else if (res.project) {
                  onOpenChange(false);
                  onSaved(res.project, true);
                } else {
                  setSelectedDocIds((prev) => Array.from(new Set([...prev, ...importedDocIds])));
                  if (!title.trim() && res.appliedTag?.name) {
                    setTitle(res.appliedTag.name.slice(0, 200));
                  }
                }
              })();
            }}
            onImportedSingleVideo={(docId) => {
              setLinkUrl('');
              setShowLinkInput(false);
              void fetchDocument(docId)
                .then((freshDoc) => registerNewSourceInModal(freshDoc))
                .catch(() => {});
            }}
          />
        </Suspense>
      )}

      {initialProject && batchSubtitlesOpen && (
        <Suspense fallback={null}>
          <LazyProjectBatchSubtitlesModal
            open={batchSubtitlesOpen}
            onOpenChange={setBatchSubtitlesOpen}
            sources={initialProject.sources}
            onCompleted={() => {
              void Promise.all([
                queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY }),
                queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY }),
              ]);
              void fetchProjectApi(initialProject.id)
                .then((updated) => onSaved(updated, false))
                .catch(() => {});
            }}
          />
        </Suspense>
      )}
    </Dialog.Root>
  );
}

export default ProjectSourcesModal;
