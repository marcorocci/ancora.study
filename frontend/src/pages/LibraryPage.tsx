import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  Download,
  FolderKanban,
  Info,
  LayoutGrid,
  Link2,
  List,
  ListVideo,
  Loader2,
  MailWarning,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
  lazy,
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { BottomSheet } from '../components/ui/BottomSheet';
import { Button } from '../components/ui/Button';
import { Chip } from '../components/ui/Chip';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/ScreenStates';
import { useI18n } from '../i18n/I18nProvider';
import { ApiError } from '../lib/api';
import {
  createSampleDocumentApi,
  createTag,
  type DocumentItem,
  deleteTag,
  fetchDocuments,
  fetchTags,
  formatBytesGb,
  LIBRARY_QUERY_KEY,
  type LibraryCategoryFilter,
  type LibrarySort,
  renameTag,
  TAGS_QUERY_KEY,
} from '../lib/libraryApi';
import {
  addYouTubeVideoApi,
  classifyYouTubeUrl,
  importDirectMediaUrlApi,
  isMediaFilename,
  isSubtitleFilename,
  MAX_MEDIA_DURATION_SECONDS,
  MAX_MEDIA_FILE_BYTES,
  probeClientMediaDurationSeconds,
} from '../lib/mediaApi';
import { consumePendingUploadFiles } from '../lib/pendingUploadHandoff';
import { FILE_ACCEPT } from '../lib/uploadFormats';
import { type UploadProgressInfo, uploadFileMultipart } from '../lib/multipartUpload';
import { isOfflineNow } from '../lib/offlineSession';
import {
  deleteProjectApi,
  fetchProjectsApi,
  type ProjectColor,
  type ProjectItem,
  PROJECTS_QUERY_KEY,
} from '../lib/projectsApi';
import { STUDY_STATS_QUERY_KEY } from '../lib/studyApi';

const LazyProjectSourcesModal = lazy(
  () => import('../components/projects/ProjectSourcesModal')
);
const LazyYouTubePlaylistImportModal = lazy(
  () => import('../components/projects/YouTubePlaylistImportModal')
);
const LazyDeleteProjectConfirmDialog = lazy(
  () => import('../components/projects/DeleteProjectConfirmDialog')
);
const LazyProjectQuickEpisodesSheet = lazy(
  () => import('../components/projects/ProjectQuickEpisodesSheet')
);

const PROJECT_COLOR_HEX: Record<ProjectColor, string> = {
  ink: '#1F3A5F',
  amber: '#F2B544',
  green: '#2E7D5B',
  blue: '#3B76B8',
  pink: '#C2547A',
};

type ViewMode = 'grid' | 'list';

const SUPPORTED_FORMATS = [
  'pdf',
  'epub',
  'mobi',
  'azw3',
  'fb2',
  'cbz',
  'docx',
  'odt',
  'rtf',
  'txt',
  'md',
  'html',
  'mp4',
  'webm',
  'mov',
  'mp3',
  'm4a',
  'wav',
  'ogg',
  'youtube',
] as const;

export function LibraryPage() {
  const { t, locale } = useI18n();
  const { user, isOfflineSession, refreshUser, logout } = useAuth();
  const isGuest = Boolean(user?.isGuest);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [networkOffline, setNetworkOffline] = useState<boolean>(() => isOfflineNow());
  const isOffline = networkOffline || isOfflineSession;
  const [offlineOnly, setOfflineOnly] = useState<boolean>(false);
  const [offlineReadyDocs, setOfflineReadyDocs] = useState<DocumentItem[]>([]);
  const [offlineCoverUrls, setOfflineCoverUrls] = useState<Record<string, string>>({});
  const [activeDownloads, setActiveDownloads] = useState<Record<string, number>>({});
  const [offlineErrorBanner, setOfflineErrorBanner] = useState<string | null>(null);
  const [sampleLoading, setSampleLoading] = useState(false);
  const [sampleError, setSampleError] = useState<string | null>(null);

  const handleOpenSampleGuide = async () => {
    if (sampleLoading || isOffline) {
      return;
    }
    setSampleLoading(true);
    setSampleError(null);
    try {
      const sampleDoc = await createSampleDocumentApi({
        locale,
        completeOnboarding: false,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: [...STUDY_STATS_QUERY_KEY] }),
        refreshUser(),
      ]);
      navigate(`/read/${encodeURIComponent(sampleDoc.id)}`);
    } catch (err) {
      setSampleError(err instanceof ApiError ? err.message : t('onboarding.sampleErrorFallback'));
    } finally {
      setSampleLoading(false);
    }
  };

  useEffect(() => {
    const onOnline = () => setNetworkOffline(false);
    const onOffline = () => setNetworkOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // F-140, F-141: carica dinamicamente l'indice locale dei contenuti offline (zero Dexie nel bundle iniziale, NF-20)
  useEffect(() => {
    const uid = user?.id;
    if (!uid || isGuest) {
      setOfflineReadyDocs([]);
      setActiveDownloads({});
      return;
    }
    let cancelled = false;
    let unsub: (() => void) | undefined;
    let createdUrls: string[] = [];
    let lastCoverSig = '';

    const loadOfflineIndex = async () => {
      try {
        const mod = await import('../lib/offlineContentStore');
        if (cancelled) {
          return;
        }
        const activeList = mod.listActiveDownloadsForUser(uid);
        const nextActive: Record<string, number> = {};
        for (const p of activeList) {
          nextActive[p.documentId] = p.percent;
        }
        setActiveDownloads(nextActive);

        const list = await mod.listOfflineDocuments(uid);
        const ready = list.filter((r) => r.status === 'ready');
        if (cancelled) {
          return;
        }
        setOfflineReadyDocs(ready.map((r) => r.document));

        const coverSig = ready
          .filter((r) => Boolean(r.coverKey))
          .map((r) => `${r.documentId}:${r.coverKey}`)
          .sort()
          .join('|');

        if (coverSig !== lastCoverSig) {
          const prevUrls = createdUrls;
          const nextUrls: string[] = [];
          const nextCovers: Record<string, string> = {};
          if (typeof URL.createObjectURL === 'function') {
            await Promise.all(
              ready
                .filter((r) => Boolean(r.coverKey))
                .map(async (r) => {
                  const blob = await mod.loadOfflineCoverBlob(uid, r.documentId);
                  if (blob && !cancelled) {
                    const u = URL.createObjectURL(blob);
                    nextUrls.push(u);
                    nextCovers[r.documentId] = u;
                  }
                })
            );
          }
          if (!cancelled) {
            createdUrls = nextUrls;
            lastCoverSig = coverSig;
            setOfflineCoverUrls(nextCovers);
            for (const u of prevUrls) {
              URL.revokeObjectURL(u);
            }
          } else {
            for (const u of nextUrls) {
              URL.revokeObjectURL(u);
            }
          }
        }

        if (!unsub) {
          unsub = mod.subscribeToOfflineStore(() => {
            void loadOfflineIndex();
          });
        }
      } catch {
        // Ignora errori storage locale
      }
    };

    void loadOfflineIndex();
    return () => {
      cancelled = true;
      unsub?.();
      for (const u of createdUrls) {
        URL.revokeObjectURL(u);
      }
    };
  }, [isGuest, user?.id]);

  const handleQuickOfflineToggle = async (doc: DocumentItem) => {
    const uid = user?.id;
    if (!uid || isOffline) {
      return;
    }
    const isYouTube =
      doc.mediaSource === 'youtube' || doc.originalFormat?.toLowerCase() === 'youtube';
    if (doc.status !== 'ready' || isYouTube) {
      return;
    }
    setOfflineErrorBanner(null);
    try {
      const mod = await import('../lib/offlineContentStore');
      if (mod.getActiveDownloadProgress(uid, doc.id)) {
        mod.cancelOfflineDownload(uid, doc.id);
        return;
      }
      const existing = await mod.getOfflineDocument(uid, doc.id);
      if (existing?.status === 'ready') {
        await mod.removeOfflineDocument(uid, doc.id);
        return;
      }
      await mod.downloadDocumentOffline(uid, doc, {
        mediaVariant: doc.renderKind === 'media' ? 'audio' : undefined,
      });
    } catch (err) {
      const mod = await import('../lib/offlineContentStore');
      if (err instanceof mod.OfflineStoreError) {
        if (err.code === 'aborted') {
          return;
        }
        if (err.code === 'quota-exceeded') {
          setOfflineErrorBanner(t('offline.errorQuota'));
          return;
        }
        if (err.code === 'file-changed') {
          setOfflineErrorBanner(t('offline.errorFileChanged'));
          return;
        }
      }
      setOfflineErrorBanner(t('offline.errorGeneric'));
    }
  };

  const desktopSearchId = useId();
  const mobileSearchId = useId();
  const sortSelectId = useId();
  const formatSelectId = useId();
  const mobileSortId = useId();
  const mobileFormatId = useId();
  const newTagInputId = useId();
  const linkInputId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [category, setCategory] = useState<LibraryCategoryFilter>('all');
  const [projectsViewActive, setProjectsViewActive] = useState(
    () => !isGuest && searchParams.get('section') === 'projects'
  );
  const [projectModalOpen, setProjectModalOpen] = useState(
    () => !isGuest && searchParams.get('newProject') === '1'
  );
  const [editingProject, setEditingProject] = useState<ProjectItem | null>(null);
  const [includeGrouped, setIncludeGrouped] = useState<boolean>(false);
  const [playlistModalState, setPlaylistModalState] = useState<{
    url: string;
    hasSingleVideoOption: boolean;
  } | null>(null);
  const [deletingProject, setDeletingProject] = useState<ProjectItem | null>(null);
  const [quickEpisodesProject, setQuickEpisodesProject] = useState<ProjectItem | null>(null);

  useEffect(() => {
    const incomingNewProject = searchParams.get('newProject') === '1';
    const incomingPlaylist = searchParams.get('playlistUrl');
    if (!incomingNewProject && !incomingPlaylist) {
      return;
    }
    const next = new URLSearchParams(searchParams);
    if (incomingNewProject) {
      if (isGuest) {
        setAddSheetOpen(true);
      } else {
        setEditingProject(null);
        setProjectModalOpen(true);
      }
      next.delete('newProject');
    }
    if (incomingPlaylist) {
      if (isGuest) {
        setAddSheetOpen(true);
      } else {
        const ytKind = classifyYouTubeUrl(incomingPlaylist);
        if (ytKind.kind === 'playlist_only' || ytKind.kind === 'video_and_playlist') {
          setPlaylistModalState({
            url: incomingPlaylist,
            hasSingleVideoOption: ytKind.kind === 'video_and_playlist',
          });
        }
      }
      next.delete('playlistUrl');
    }
    setSearchParams(next, { replace: true });
  }, [isGuest, searchParams, setSearchParams]);

  const projectsQuery = useQuery({
    queryKey: PROJECTS_QUERY_KEY,
    queryFn: fetchProjectsApi,
    enabled: !isOffline,
  });

  const deleteProjectMut = useMutation({
    mutationFn: (vars: { id: string; deleteGroupedVideosWithoutStudyData: boolean }) =>
      deleteProjectApi(vars.id, {
        deleteGroupedVideosWithoutStudyData: vars.deleteGroupedVideosWithoutStudyData,
      }),
    onSuccess: async () => {
      setDeletingProject(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: TAGS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: [...STUDY_STATS_QUERY_KEY] }),
        queryClient.invalidateQueries({ queryKey: ['study-exams'] }),
      ]);
    },
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedFormat, setSelectedFormat] = useState<string>('all');
  const [sortBy, setSortBy] = useState<LibrarySort>('last_read');
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    if (typeof window !== 'undefined') {
      return window.localStorage.getItem('ancora.library.view') === 'list' ? 'list' : 'grid';
    }
    return 'grid';
  });

  const [addSheetOpen, setAddSheetOpen] = useState(() => searchParams.get('openAdd') === '1');
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [tagsSheetOpen, setTagsSheetOpen] = useState(false);

  // Stato upload multipart e link YouTube / URL diretto (F-10, F-70, F-72, F-73)
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgressInfo | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [retryableFile, setRetryableFile] = useState<File | null>(null);
  const [retryableSubtitle, setRetryableSubtitle] = useState<File | null>(null);
  const handoffConsumedRef = useRef(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [addingLink, setAddingLink] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);

  // Stato gestione tag (F-14)
  const [newTagName, setNewTagName] = useState('');
  const [editingTagId, setEditingTagId] = useState<string | null>(null);
  const [editingTagValue, setEditingTagValue] = useState('');
  const [tagError, setTagError] = useState<string | null>(null);

  const selectedTagIds = searchParams.getAll('tag');
  const isEmailVerified = user?.emailVerified ?? false;

  const tagsQuery = useQuery({
    queryKey: TAGS_QUERY_KEY,
    queryFn: fetchTags,
    enabled: !isOffline,
  });

  const docsQuery = useInfiniteQuery({
    queryKey: [
      ...LIBRARY_QUERY_KEY,
      {
        q: searchQuery.trim(),
        tagIds: selectedTagIds,
        format: selectedFormat,
        category,
        sort: sortBy,
        includeGrouped,
      },
    ],
    initialPageParam: undefined as string | undefined,
    enabled: !isOffline,
    queryFn: ({ pageParam }) =>
      fetchDocuments({
        q: searchQuery,
        tagIds: selectedTagIds,
        format: selectedFormat,
        category,
        sort: sortBy,
        includeGrouped,
        cursor: pageParam,
        limit: 30,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    refetchInterval: (query) => {
      const items = query.state.data?.pages.flatMap((p) => p.items) ?? [];
      const hasPending = items.some(
        (d) => d.status === 'uploaded' || d.status === 'processing'
      );
      return hasPending ? 2000 : false;
    },
  });

  const createTagMut = useMutation({
    mutationFn: (name: string) => createTag(name),
    onSuccess: () => {
      setNewTagName('');
      setTagError(null);
      void queryClient.invalidateQueries({ queryKey: TAGS_QUERY_KEY });
    },
    onError: (err) => {
      setTagError(err instanceof ApiError ? err.message : t('states.errorDefault'));
    },
  });

  const renameTagMut = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => renameTag(id, name),
    onSuccess: () => {
      setEditingTagId(null);
      setEditingTagValue('');
      setTagError(null);
      void queryClient.invalidateQueries({ queryKey: TAGS_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY });
    },
    onError: (err) => {
      setTagError(err instanceof ApiError ? err.message : t('states.errorDefault'));
    },
  });

  const deleteTagMut = useMutation({
    mutationFn: (id: string) => deleteTag(id),
    onSuccess: (_res, deletedId) => {
      setTagError(null);
      if (selectedTagIds.includes(deletedId)) {
        const next = new URLSearchParams(searchParams);
        next.delete('tag');
        for (const tid of selectedTagIds.filter((x) => x !== deletedId)) {
          next.append('tag', tid);
        }
        setSearchParams(next);
      }
      void queryClient.invalidateQueries({ queryKey: TAGS_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY });
    },
  });

  const handleChangeView = (nextView: ViewMode) => {
    setViewMode(nextView);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('ancora.library.view', nextView);
    }
  };

  const toggleTagFilter = (tagId: string) => {
    const next = new URLSearchParams(searchParams);
    next.delete('tag');
    const exists = selectedTagIds.includes(tagId);
    const updated = exists
      ? selectedTagIds.filter((id) => id !== tagId)
      : [...selectedTagIds, tagId];
    for (const id of updated) {
      next.append('tag', id);
    }
    setSearchParams(next);
  };

  const resetAllFilters = () => {
    setCategory('all');
    setSearchQuery('');
    setSelectedFormat('all');
    if (selectedTagIds.length > 0) {
      const next = new URLSearchParams(searchParams);
      next.delete('tag');
      setSearchParams(next);
    }
  };

  const startFileUpload = async (file: File, companionSubtitle?: File | null) => {
    if (!isEmailVerified || uploading) {
      return;
    }
    setUploadError(null);

    let durationSeconds: number | null = null;
    if (isMediaFilename(file.name)) {
      if (file.size > MAX_MEDIA_FILE_BYTES) {
        setRetryableFile(null);
        setUploadError(t('library.addSheet.errorMediaTooLarge'));
        return;
      }
      const usedVideo = user?.videoUsedBytes ?? 0;
      const quotaVideo = user?.videoQuotaBytes ?? 5 * 1024 * 1024 * 1024;
      if (usedVideo + file.size > quotaVideo) {
        setRetryableFile(null);
        setUploadError(t('library.addSheet.errorMediaQuotaExceeded'));
        return;
      }
      durationSeconds = await probeClientMediaDurationSeconds(file);
      if (durationSeconds !== null && durationSeconds > MAX_MEDIA_DURATION_SECONDS) {
        setRetryableFile(null);
        setUploadError(t('library.addSheet.errorMediaTooLong'));
        return;
      }
    }

    setUploading(true);
    setRetryableFile(file);
    setRetryableSubtitle(companionSubtitle ?? null);
    setUploadProgress({ percent: 0, uploadedParts: 0, totalParts: 1, resumed: false });

    try {
      const subtitleContent = companionSubtitle ? await companionSubtitle.text() : null;
      await uploadFileMultipart(file, {
        onProgress: (info) => setUploadProgress(info),
        durationSeconds,
        subtitleFilename: companionSubtitle?.name ?? null,
        subtitleContent,
      });
      setRetryableFile(null);
      setRetryableSubtitle(null);
      setUploadProgress(null);
      setAddSheetOpen(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: [...STUDY_STATS_QUERY_KEY] }),
        refreshUser(),
      ]);
    } catch (err) {
      setUploadProgress(null);
      const isNonRetryableClientError =
        err instanceof ApiError &&
        err.code !== 'part-upload-failed' &&
        err.status >= 400 &&
        err.status < 500 &&
        err.status !== 408 &&
        err.status !== 429;
      if (isNonRetryableClientError) {
        setRetryableFile(null);
        setRetryableSubtitle(null);
      }
      setUploadError(err instanceof ApiError ? err.message : t('states.errorDefault'));
    } finally {
      setUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleSelectedFiles = (files: File[]) => {
    if (files.length === 0) {
      return;
    }
    const subtitle = files.find((f) => isSubtitleFilename(f.name)) ?? null;
    const primary = files.find((f) => !isSubtitleFilename(f.name)) ?? files[0];
    if (!primary || isSubtitleFilename(primary.name)) {
      setUploadError(t('library.addSheet.errorSubtitleNeedsMedia'));
      return;
    }
    void startFileUpload(primary, subtitle);
  };

  const handleSelectedFileList = (fileList: FileList | null | undefined) => {
    if (!fileList || fileList.length === 0) {
      return;
    }
    handleSelectedFiles(Array.from(fileList));
  };

  // F-64: consuma una sola volta i file scelti nel primo avvio (/welcome), aprendo il pannello upload
  useEffect(() => {
    if (handoffConsumedRef.current) {
      return;
    }
    const handedOff = consumePendingUploadFiles();
    if (!handedOff || handedOff.length === 0) {
      return;
    }
    handoffConsumedRef.current = true;
    setAddSheetOpen(true);
    if (!isEmailVerified) {
      setUploadError(t('library.addSheet.unverifiedWarning'));
      return;
    }
    if (uploading) {
      setUploadError(t('library.addSheet.uploadAlreadyInProgress'));
      return;
    }
    handleSelectedFiles(handedOff);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    handleSelectedFileList(e.target.files);
  };

  const handleDropFile = (e: DragEvent<HTMLButtonElement>) => {
    e.preventDefault();
    handleSelectedFileList(e.dataTransfer.files);
  };

  const handleAddLinkSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = linkUrl.trim();
    if (!trimmed || !isEmailVerified || addingLink) {
      return;
    }
    const ytKind = classifyYouTubeUrl(trimmed);
    if (ytKind.kind === 'unsupported_special_playlist') {
      setLinkError(t('playlist.errorSpecialList'));
      return;
    }
    if (ytKind.kind === 'playlist_only' || ytKind.kind === 'video_and_playlist') {
      setLinkError(null);
      setAddSheetOpen(false);
      setPlaylistModalState({
        url: trimmed,
        hasSingleVideoOption: ytKind.kind === 'video_and_playlist',
      });
      return;
    }
    setAddingLink(true);
    setLinkError(null);
    try {
      if (ytKind.kind === 'single_video') {
        await addYouTubeVideoApi(trimmed);
      } else {
        await importDirectMediaUrlApi({ url: trimmed });
      }
      setLinkUrl('');
      setAddSheetOpen(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: [...STUDY_STATS_QUERY_KEY] }),
        refreshUser(),
      ]);
    } catch (err) {
      setLinkError(err instanceof ApiError ? err.message : t('states.errorDefault'));
    } finally {
      setAddingLink(false);
    }
  };

  const handleCreateTagSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!newTagName.trim()) {
      return;
    }
    createTagMut.mutate(newTagName.trim());
  };

  const categories: Array<{ id: LibraryCategoryFilter; label: string }> = [
    { id: 'all', label: t('library.filters.all') },
    { id: 'book', label: t('library.filters.books') },
    { id: 'document', label: t('library.filters.documents') },
    { id: 'media', label: t('library.filters.media') },
  ];

  const offlineReadyIdSet = new Set(offlineReadyDocs.map((d) => d.id));
  const useOfflineList = isOffline || offlineOnly || (docsQuery.isError && offlineReadyDocs.length > 0);
  const filteredOfflineDocs = offlineReadyDocs.filter((doc) => {
    if (category !== 'all' && doc.category !== category) {
      return false;
    }
    if (selectedFormat !== 'all' && doc.originalFormat.toLowerCase() !== selectedFormat) {
      return false;
    }
    if (selectedTagIds.length > 0 && !doc.tags.some((tg) => selectedTagIds.includes(tg.id))) {
      return false;
    }
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      const hay = `${doc.title} ${doc.author ?? ''}`.toLowerCase();
      if (!hay.includes(q)) {
        return false;
      }
    }
    return true;
  });

  const allItems = useOfflineList
    ? filteredOfflineDocs
    : (docsQuery.data?.pages.flatMap((p) => p.items) ?? []);
  const totalCount = useOfflineList
    ? filteredOfflineDocs.length
    : (docsQuery.data?.pages[0]?.totalCount ?? 0);
  const hasActiveFilters =
    category !== 'all' ||
    offlineOnly ||
    searchQuery.trim().length > 0 ||
    selectedFormat !== 'all' ||
    selectedTagIds.length > 0;

  const docsUsedGb = formatBytesGb(user?.storageUsedBytes ?? 0);
  const docsQuotaGb = formatBytesGb(user?.storageQuotaBytes ?? 2 * 1024 * 1024 * 1024);
  const mediaUsedGb = formatBytesGb(user?.videoUsedBytes ?? 0);
  const mediaQuotaGb = formatBytesGb(user?.videoQuotaBytes ?? 5 * 1024 * 1024 * 1024);
  const projectsList = projectsQuery.data ?? [];

  const renderHomeProjectsSection = () => {
    if (isGuest || hasActiveFilters || isOffline) {
      return null;
    }
    return (
      <section
        data-testid="home-projects-section"
        aria-label={t('projects.sidebarHeading')}
        className="flex flex-col gap-3"
      >
        {projectsList.length === 0 ? (
          <div className="p-4 rounded-xl bg-surface border border-border shadow-raised flex flex-col sidebar:flex-row sidebar:items-center justify-between gap-3.5">
            <div className="flex items-start gap-3 min-w-0">
              <span
                aria-hidden="true"
                className="w-touch h-touch shrink-0 rounded-lg bg-ink-tint text-ink inline-flex items-center justify-center"
              >
                <FolderKanban size={20} strokeWidth={2} />
              </span>
              <div className="min-w-0 flex flex-col gap-0.5">
                <h2 className="m-0 text-base font-semibold text-text">
                  {t('projects.homeSectionEmptyTitle')}
                </h2>
                <p className="m-0 text-base-sm text-text-muted leading-snug">
                  {t('projects.homeSectionEmptyDesc')}
                </p>
              </div>
            </div>
            <Button
              variant="secondary"
              data-testid="library-new-project"
              onClick={() => {
                setEditingProject(null);
                setProjectModalOpen(true);
              }}
              className="shrink-0 self-start sidebar:self-center"
            >
              <Plus size={17} strokeWidth={2.2} aria-hidden="true" />
              <span>{t('projects.newProjectButton')}</span>
            </Button>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="m-0 text-base-sm font-semibold uppercase tracking-[0.08em] text-text-muted">
                {t('projects.homeSectionTitle', {
                  count: String(projectsList.length),
                })}
              </h2>
              <div className="flex items-center gap-2">
                {projectsList.length > 3 && (
                  <Button
                    variant="ghost"
                    onClick={() => setProjectsViewActive(true)}
                    className="text-base-sm px-3"
                  >
                    {t('projects.homeSeeAll')}
                  </Button>
                )}
                <Button
                  variant="secondary"
                  data-testid="library-new-project"
                  onClick={() => {
                    setEditingProject(null);
                    setProjectModalOpen(true);
                  }}
                  className="text-base-sm px-3.5"
                >
                  <Plus size={16} strokeWidth={2.2} aria-hidden="true" />
                  <span>{t('projects.newProjectButton')}</span>
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-1 sidebar:grid-cols-3 gap-3">
              {projectsList.slice(0, 3).map((proj) => (
                <article
                  key={proj.id}
                  className="min-h-touch rounded-xl bg-surface border border-border hover:border-border-strong shadow-raised flex items-center justify-between gap-1 transition-colors overflow-hidden"
                >
                  <Link
                    to={`/projects/${encodeURIComponent(proj.id)}`}
                    data-testid={`home-project-card-${proj.id}`}
                    className="min-h-touch flex-1 min-w-0 p-3.5 no-underline text-text flex items-center gap-2.5"
                  >
                    <span
                      aria-hidden="true"
                      className="w-3 h-3 rounded-full shrink-0"
                      style={{
                        borderRadius: '9999px',
                        backgroundColor: PROJECT_COLOR_HEX[proj.color] ?? '#1F3A5F',
                      }}
                    />
                    <span className="min-w-0 flex flex-col">
                      <span className="text-base font-semibold truncate">{proj.title}</span>
                      <span className="text-xs text-text-muted truncate">
                        {t('projects.sourcesCountBadge', {
                          count: String(proj.sourceCount),
                        })}
                      </span>
                    </span>
                  </Link>
                  {proj.sourceCount > 0 ? (
                    <button
                      type="button"
                      data-testid={`project-episodes-btn-${proj.id}`}
                      aria-label={t('playlist.quickEpisodesAria', { title: proj.title })}
                      onClick={() => setQuickEpisodesProject(proj)}
                      className="min-w-touch min-h-touch px-2.5 mr-1 rounded-lg bg-transparent hover:bg-surface-muted border-0 text-text-muted hover:text-ink inline-flex items-center justify-center cursor-pointer shrink-0"
                    >
                      <ListVideo size={17} strokeWidth={2} aria-hidden="true" />
                    </button>
                  ) : (
                    <span className="pr-3.5 text-text-muted shrink-0" aria-hidden="true">
                      <FolderKanban size={17} strokeWidth={2} />
                    </span>
                  )}
                </article>
              ))}
            </div>
          </>
        )}
      </section>
    );
  };

  return (
    <main className="px-5 pt-5 pb-6 sidebar:px-10 sidebar:py-8 flex flex-col gap-5 max-w-[1200px]">
      <header className="flex flex-wrap items-center gap-2 sidebar:gap-3">
        <h1 className="m-0 flex-grow text-5xl sidebar:text-6xl font-bold tracking-tight">
          {t('library.title')}
        </h1>

        <div className="hidden sidebar:flex items-center gap-2 min-h-touch w-[300px] max-w-full px-3 bg-surface border border-border-strong rounded-lg">
          <Search size={18} strokeWidth={2} className="text-text-muted shrink-0" aria-hidden="true" />
          <label htmlFor={desktopSearchId} className="sr-only">
            {t('library.searchLabel')}
          </label>
          <input
            id={desktopSearchId}
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('library.searchPlaceholder')}
            className="flex-grow min-w-0 min-h-touch border-0 bg-transparent text-base text-text outline-none placeholder:text-text-muted"
          />
        </div>

        <div className="flex items-center rounded-lg border border-border bg-surface p-0.5">
          <button
            type="button"
            aria-label={t('library.viewGridAriaLabel')}
            aria-pressed={viewMode === 'grid'}
            onClick={() => handleChangeView('grid')}
            className={`min-w-touch min-h-touch inline-flex items-center justify-center rounded-md transition-colors cursor-pointer ${
              viewMode === 'grid' ? 'bg-ink-solid text-on-ink' : 'text-text-muted hover:text-text'
            }`}
          >
            <LayoutGrid size={18} strokeWidth={2} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={t('library.viewListAriaLabel')}
            aria-pressed={viewMode === 'list'}
            onClick={() => handleChangeView('list')}
            className={`min-w-touch min-h-touch inline-flex items-center justify-center rounded-md transition-colors cursor-pointer ${
              viewMode === 'list' ? 'bg-ink-solid text-on-ink' : 'text-text-muted hover:text-text'
            }`}
          >
            <List size={18} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>

        <Button
          variant="ghost"
          iconOnly
          className="sidebar:hidden"
          onClick={() => setFilterSheetOpen(true)}
          aria-label={t('library.sortAndFilterAriaLabel')}
        >
          <SlidersHorizontal size={20} strokeWidth={2} aria-hidden="true" />
        </Button>

        {!isGuest && (
          <Button
            variant="secondary"
            data-testid="library-header-new-project"
            disabled={isOffline}
            onClick={() => {
              setEditingProject(null);
              setProjectModalOpen(true);
            }}
            className="hidden sidebar:inline-flex px-3.5"
          >
            <FolderKanban size={18} strokeWidth={2} aria-hidden="true" />
            <span>{t('projects.newProjectButton')}</span>
          </Button>
        )}

        <Button
          variant="primary"
          disabled={isOffline}
          title={isOffline ? t('offline.addUnavailableOffline') : undefined}
          onClick={() => {
            setUploadError(null);
            setAddSheetOpen(true);
          }}
          aria-label={t('library.addAriaLabel')}
          className="px-3 sidebar:px-4"
        >
          <Plus size={20} strokeWidth={2.2} aria-hidden="true" />
          <span className="hidden sidebar:inline">{t('library.addContent')}</span>
        </Button>
      </header>

      {/* Barra ricerca compatta su mobile */}
      <div className="flex sidebar:hidden items-center gap-2 min-h-touch px-3 bg-surface border border-border-strong rounded-lg">
        <Search size={18} strokeWidth={2} className="text-text-muted shrink-0" aria-hidden="true" />
        <label htmlFor={mobileSearchId} className="sr-only">
          {t('library.searchLabel')}
        </label>
        <input
          id={mobileSearchId}
          type="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={t('library.searchPlaceholder')}
          className="flex-grow min-w-0 min-h-touch border-0 bg-transparent text-base text-text outline-none placeholder:text-text-muted"
        />
      </div>

      {/* Riga filtri categoria, progetti, tag e ordinamento */}
      <div className="flex flex-wrap items-center gap-2">
        {categories.map((cat) => (
          <Chip
            key={cat.id}
            active={!projectsViewActive && !offlineOnly && category === cat.id && selectedTagIds.length === 0}
            onClick={() => {
              setProjectsViewActive(false);
              setOfflineOnly(false);
              setCategory(cat.id);
              if (cat.id === 'all' && selectedTagIds.length > 0) {
                const next = new URLSearchParams(searchParams);
                next.delete('tag');
                setSearchParams(next);
              }
            }}
          >
            {cat.label}
          </Chip>
        ))}

        {(offlineReadyDocs.length > 0 || isOffline) && (
          <Chip
            data-testid="library-filter-offline"
            active={!projectsViewActive && (offlineOnly || isOffline)}
            onClick={() => {
              setProjectsViewActive(false);
              if (!isOffline) {
                setOfflineOnly((prev) => !prev);
              }
            }}
          >
            {t('offline.filterChip', { count: String(offlineReadyDocs.length) })}
          </Chip>
        )}

        {!isOffline && !isGuest && (
          <Chip
            data-testid="library-filter-projects"
            active={projectsViewActive}
            onClick={() => setProjectsViewActive((prev) => !prev)}
          >
            {t('projects.categoryFilter', {
              count: String(projectsList.length),
            })}
          </Chip>
        )}

        {!isOffline && !isGuest && !projectsViewActive && (
          <Chip
            data-testid="library-toggle-grouped"
            active={includeGrouped}
            onClick={() => setIncludeGrouped((prev) => !prev)}
          >
            {t('playlist.showGroupedToggle')}
          </Chip>
        )}

        {(tagsQuery.data ?? []).map((tag) => (
          <Chip
            key={tag.id}
            active={selectedTagIds.includes(tag.id)}
            onClick={() => toggleTagFilter(tag.id)}
          >
            # {tag.name}
          </Chip>
        ))}

        <Button
          variant="secondary"
          onClick={() => {
            setTagError(null);
            setTagsSheetOpen(true);
          }}
          className="rounded-pill px-3.5 text-base-sm"
        >
          <Tag size={15} strokeWidth={2} aria-hidden="true" />
          <span>{t('library.manageTagsButton')}</span>
        </Button>

        <span className="hidden sidebar:block flex-grow" />

        <div className="hidden sidebar:flex items-center gap-2">
          <label htmlFor={formatSelectId} className="sr-only">
            {t('library.formatFilter.label')}
          </label>
          <select
            id={formatSelectId}
            value={selectedFormat}
            onChange={(e) => setSelectedFormat(e.target.value)}
            className="min-h-touch px-3 rounded-lg bg-surface border border-border text-base-sm text-text cursor-pointer"
          >
            <option value="all">{t('library.formatFilter.all')}</option>
            {SUPPORTED_FORMATS.map((fmt) => (
              <option key={fmt} value={fmt}>
                {fmt.toUpperCase()}
              </option>
            ))}
          </select>

          <label htmlFor={sortSelectId} className="sr-only">
            {t('library.sort.label')}
          </label>
          <select
            id={sortSelectId}
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as LibrarySort)}
            className="min-h-touch px-3 rounded-lg bg-surface border border-border text-base-sm text-text cursor-pointer"
          >
            <option value="last_read">{t('library.sort.lastRead')}</option>
            <option value="created_at">{t('library.sort.createdAt')}</option>
            <option value="title">{t('library.sort.title')}</option>
          </select>
        </div>
      </div>

      {/* Contenuto libreria o vista Progetti */}
      {projectsViewActive ? (
        projectsQuery.isLoading ? (
          <LoadingState />
        ) : (projectsQuery.data ?? []).length === 0 ? (
          <EmptyState
            icon={<FolderKanban size={22} strokeWidth={2} aria-hidden="true" />}
            title={t('projects.emptyProjectsTitle')}
            description={t('projects.emptyProjectsDescription')}
            action={
              <Button
                variant="primary"
                onClick={() => {
                  setEditingProject(null);
                  setProjectModalOpen(true);
                }}
              >
                <Plus size={18} strokeWidth={2.2} aria-hidden="true" />
                <span>{t('projects.newProjectButton')}</span>
              </Button>
            }
          />
        ) : (
          <section
            data-testid="library-projects-section"
            className="grid grid-cols-1 sidebar:grid-cols-2 gap-4"
          >
            {(projectsQuery.data ?? []).map((proj) => (
              <article
                key={proj.id}
                data-testid={`project-card-${proj.id}`}
                className="p-4 rounded-xl bg-surface border border-border shadow-raised flex flex-col gap-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex items-start gap-2.5">
                    <span
                      aria-hidden="true"
                      className="w-3.5 h-3.5 rounded-full shrink-0 mt-1.5"
                      style={{ backgroundColor: PROJECT_COLOR_HEX[proj.color] ?? '#1F3A5F' }}
                    />
                    <div className="min-w-0">
                      <h2 className="m-0 text-lg font-semibold text-text truncate">{proj.title}</h2>
                      {proj.description && (
                        <p className="m-0 mt-0.5 text-sm text-text-muted line-clamp-2">
                          {proj.description}
                        </p>
                      )}
                    </div>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-pill bg-surface-muted border border-border text-xs font-medium text-text-muted shrink-0">
                    {t('projects.sourcesCountBadge', { count: String(proj.sourceCount) })}
                  </span>
                </div>

                {proj.sources.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {proj.sources.slice(0, 5).map((src) => (
                      <span
                        key={src.documentId}
                        className="px-2.5 py-1 rounded-pill bg-paper border border-border text-xs text-text truncate max-w-[220px]"
                      >
                        {src.title}
                      </span>
                    ))}
                    {proj.sources.length > 5 && (
                      <span className="px-2 py-1 rounded-pill bg-paper border border-border text-xs text-text-muted">
                        +{proj.sources.length - 5}
                      </span>
                    )}
                  </div>
                )}

                <div className="mt-auto pt-2 border-t border-divider flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1 flex-wrap">
                    <Button
                      variant="secondary"
                      data-testid={`project-edit-${proj.id}`}
                      onClick={() => {
                        setEditingProject(proj);
                        setProjectModalOpen(true);
                      }}
                      className="text-sm px-3"
                    >
                      <Pencil size={15} strokeWidth={2} aria-hidden="true" />
                      <span>{t('projects.manageSourcesButton')}</span>
                    </Button>
                    {proj.sourceCount > 0 && (
                      <Button
                        variant="secondary"
                        data-testid={`project-episodes-btn-${proj.id}`}
                        aria-label={t('playlist.quickEpisodesAria', { title: proj.title })}
                        onClick={() => setQuickEpisodesProject(proj)}
                        className="text-sm px-3"
                      >
                        <ListVideo size={15} strokeWidth={2} aria-hidden="true" />
                        <span>
                          {t('playlist.quickEpisodesButton', { count: String(proj.sourceCount) })}
                        </span>
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      iconOnly
                      data-testid={`project-delete-${proj.id}`}
                      aria-label={`${t('projects.deleteProjectButton')} ${proj.title}`}
                      onClick={() => setDeletingProject(proj)}
                    >
                      <Trash2 size={17} strokeWidth={2} className="text-danger" aria-hidden="true" />
                    </Button>
                  </div>

                  <Button variant="primary" asChild className="text-sm px-4">
                    <Link
                      to={`/projects/${encodeURIComponent(proj.id)}`}
                      data-testid={`project-open-${proj.id}`}
                      className="no-underline"
                    >
                      <span>{t('projects.openProjectButton')}</span>
                    </Link>
                  </Button>
                </div>
              </article>
            ))}
          </section>
        )
      ) : !useOfflineList && docsQuery.isLoading ? (
        <LoadingState />
      ) : !useOfflineList && docsQuery.isError ? (
        <ErrorState onRetry={() => void docsQuery.refetch()} />
      ) : allItems.length === 0 ? (
        isOffline ? (
          <EmptyState
            icon={<BookOpen size={22} strokeWidth={2} aria-hidden="true" />}
            title={t('offline.libraryOfflineEmptyTitle')}
            description={t('offline.libraryOfflineEmptyDescription')}
          />
        ) : hasActiveFilters ? (
          <EmptyState
            icon={<Search size={22} strokeWidth={2} aria-hidden="true" />}
            title={t('library.noMatchesTitle')}
            description={t('library.noMatchesDescription')}
            action={
              <Button
                variant="secondary"
                onClick={() => {
                  setOfflineOnly(false);
                  resetAllFilters();
                }}
              >
                {t('library.resetFilters')}
              </Button>
            }
          />
        ) : projectsList.length > 0 && !includeGrouped ? (
          <div className="flex flex-col gap-6">
            {renderHomeProjectsSection()}
            <div data-testid="library-only-grouped-state">
              <EmptyState
                icon={<FolderKanban size={22} strokeWidth={2} aria-hidden="true" />}
                title={t('playlist.onlyGroupedTitle')}
                description={t('playlist.onlyGroupedDescription')}
                action={
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <Button
                      variant="secondary"
                      data-testid="library-show-grouped-empty-cta"
                      onClick={() => setIncludeGrouped(true)}
                    >
                      <ListVideo size={17} strokeWidth={2} aria-hidden="true" />
                      <span>{t('playlist.showGroupedToggle')}</span>
                    </Button>
                    <Button variant="primary" onClick={() => setAddSheetOpen(true)}>
                      <Plus size={18} strokeWidth={2.2} aria-hidden="true" />
                      <span>{t('library.emptyAction')}</span>
                    </Button>
                  </div>
                }
              />
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {sampleError && (
              <div
                role="alert"
                data-testid="library-empty-sample-error"
                className="p-3 rounded-lg bg-surface border border-danger-border text-danger text-base-sm"
              >
                {sampleError}
              </div>
            )}
            <EmptyState
              icon={<BookOpen size={22} strokeWidth={2} aria-hidden="true" />}
              title={t('library.emptyTitle')}
              description={t('library.emptyDescription')}
              action={
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <Button variant="primary" onClick={() => setAddSheetOpen(true)}>
                    <Plus size={18} strokeWidth={2.2} aria-hidden="true" />
                    <span>{t('library.emptyAction')}</span>
                  </Button>
                  <Button
                    variant="secondary"
                    data-testid="library-empty-sample-btn"
                    disabled={sampleLoading}
                    onClick={() => void handleOpenSampleGuide()}
                  >
                    {sampleLoading ? (
                      <Loader2 size={17} strokeWidth={2} className="animate-spin" aria-hidden="true" />
                    ) : (
                      <BookOpen size={17} strokeWidth={2} aria-hidden="true" />
                    )}
                    <span>
                      {sampleLoading
                        ? t('library.emptySampleLoading')
                        : t('library.emptySampleAction')}
                    </span>
                  </Button>
                </div>
              }
            />
          </div>
        )
      ) : (
        <div className="flex flex-col gap-6">
          {/* Card "Continua a leggere" (Libreria.dc.html / LibreriaDesktop.dc.html, F-22, F-23) */}
          {(() => {
            const recentDoc = !hasActiveFilters
              ? allItems.find((d) => d.status === 'ready' && d.progress > 0)
              : undefined;
            if (!recentDoc) {
              return null;
            }
            const pct = Math.min(100, Math.max(1, Math.round(recentDoc.progress * 100)));
            return (
              <Link
                to={`/read/${encodeURIComponent(recentDoc.id)}`}
                data-testid="continue-reading-card"
                className="min-h-touch flex items-center gap-3.5 p-3.5 rounded-lg bg-surface border border-border no-underline text-text hover:border-border-strong transition-colors"
              >
                <div
                  aria-hidden="true"
                  className="w-14 h-20 shrink-0 rounded overflow-hidden bg-ink-solid text-on-ink flex items-end p-1.5"
                >
                  {recentDoc.hasCover ? (
                    <img
                      src={`/api/v1/documents/${encodeURIComponent(recentDoc.id)}/cover`}
                      alt=""
                      className="w-full h-full object-cover -m-1.5 max-w-none"
                      style={{ width: '56px', height: '80px' }}
                    />
                  ) : (
                    <span className="font-serif text-[10px] leading-tight line-clamp-3">
                      {recentDoc.title}
                    </span>
                  )}
                </div>

                <span className="flex-grow min-w-0 flex flex-col gap-1">
                  <span className="text-xs font-semibold uppercase tracking-[0.06em] text-text-muted">
                    {t('library.continueSectionTitle')}
                  </span>
                  <span className="text-base font-semibold truncate">{recentDoc.title}</span>
                  <span className="text-sm text-text-muted">
                    {[recentDoc.author, `${pct}%`].filter(Boolean).join(' · ')}
                  </span>
                  <span className="h-1 rounded-pill bg-border overflow-hidden block mt-0.5">
                    <span
                      className="block h-1 bg-[#F2B544]"
                      style={{ width: `${pct}%` }}
                    />
                  </span>
                </span>

                <span className="min-h-touch px-3.5 rounded-lg bg-[#F2B544] text-[#1E2228] text-base-sm font-semibold inline-flex items-center shrink-0">
                  {t('library.resumeButton')}
                </span>
              </Link>
            );
          })()}

          {/* Sezione dedicata Progetti di studio direttamente nella Home (scopribilità Web + Mobile) */}
          {renderHomeProjectsSection()}

          <section aria-label={t('library.title')} className="flex flex-col gap-4">
          <h2 className="m-0 text-base-sm font-semibold uppercase tracking-[0.08em] text-text-muted">
            {t('library.allItemsHeading', { count: totalCount })}
          </h2>

          {isOffline && (
            <div
              role="status"
              data-testid="library-offline-banner"
              className="px-3.5 py-2.5 rounded-lg bg-surface-muted border border-border text-sm text-text"
            >
              {t('offline.libraryOfflineBanner')}
            </div>
          )}

          {offlineErrorBanner && (
            <div
              role="alert"
              data-testid="library-offline-error"
              className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-danger/10 border border-danger text-sm text-danger"
            >
              <span>{offlineErrorBanner}</span>
              <button
                type="button"
                aria-label={t('reader.close')}
                onClick={() => setOfflineErrorBanner(null)}
                className="w-touch h-touch shrink-0 inline-flex items-center justify-center rounded-md bg-transparent border-0 text-danger cursor-pointer"
              >
                <X size={16} strokeWidth={2} aria-hidden="true" />
              </button>
            </div>
          )}

          {viewMode === 'grid' ? (
            <div className="grid grid-cols-3 sidebar:grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-3 gap-y-5 sidebar:gap-x-5 sidebar:gap-y-6">
              {allItems.map((doc) => (
                <GridDocumentCard
                  key={doc.id}
                  doc={doc}
                  isOfflineAvailable={offlineReadyIdSet.has(doc.id)}
                  downloadPercent={activeDownloads[doc.id]}
                  localCoverUrl={offlineCoverUrls[doc.id]}
                  isOffline={isOffline}
                  onToggleOffline={isGuest ? undefined : (d) => void handleQuickOfflineToggle(d)}
                />
              ))}
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {allItems.map((doc) => (
                <ListDocumentRow
                  key={doc.id}
                  doc={doc}
                  isOfflineAvailable={offlineReadyIdSet.has(doc.id)}
                  downloadPercent={activeDownloads[doc.id]}
                  localCoverUrl={offlineCoverUrls[doc.id]}
                  isOffline={isOffline}
                  onToggleOffline={isGuest ? undefined : (d) => void handleQuickOfflineToggle(d)}
                />
              ))}
            </div>
          )}

          {!useOfflineList && docsQuery.hasNextPage && (
            <div className="flex justify-center pt-2">
              <Button
                variant="secondary"
                onClick={() => void docsQuery.fetchNextPage()}
                disabled={docsQuery.isFetchingNextPage}
              >
                {docsQuery.isFetchingNextPage ? t('states.loading') : t('library.loadMore')}
              </Button>
            </div>
          )}
          </section>
        </div>
      )}

      {/* Foglio Aggiungi contenuto (Aggiungi.dc.html + F-10 / F-67 sandbox) */}
      <BottomSheet
        open={addSheetOpen}
        onOpenChange={(open) => {
          setAddSheetOpen(open);
          if (!open && !uploading) {
            setUploadProgress(null);
            if (!retryableFile) {
              setUploadError(null);
            }
            setLinkError(null);
          }
        }}
        title={t('library.addSheet.title')}
        closeLabel={t('library.addSheet.close')}
      >
        {isGuest ? (
          <div
            data-testid="library-guest-upload-notice"
            className="p-4 rounded-xl bg-surface-muted border border-border flex flex-col gap-3"
          >
            <strong className="text-base font-semibold text-text">
              {t('demo.uploadDisabledTitle')}
            </strong>
            <p className="m-0 text-sm text-text-muted leading-relaxed">
              {t('demo.uploadDisabledDesc')}
            </p>
            <Button
              type="button"
              variant="primary"
              data-testid="library-guest-register-cta"
              className="self-start"
              onClick={() => {
                setAddSheetOpen(false);
                void logout({ redirectTo: '/register' });
              }}
            >
              {t('demo.createFreeAccountButton')}
            </Button>
          </div>
        ) : (
          <>
        {!isEmailVerified && (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-3 bg-amber-tint text-amber-text rounded-lg text-base-sm font-medium"
          >
            <MailWarning size={18} strokeWidth={2} className="shrink-0 mt-0.5" aria-hidden="true" />
            <span>{t('library.addSheet.unverifiedWarning')}</span>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={FILE_ACCEPT}
          aria-label={t('library.addSheet.uploadTitle')}
          onChange={handleFileInputChange}
          disabled={!isEmailVerified || uploading}
          data-testid="library-file-input"
          className="sr-only"
        />

        <button
          type="button"
          disabled={!isEmailVerified || uploading}
          onClick={() => fileInputRef.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={handleDropFile}
          className={`min-h-touch shrink-0 w-full flex items-center gap-3.5 p-4 bg-surface border border-dashed border-ink rounded-lg text-left transition-colors ${
            !isEmailVerified || uploading
              ? 'opacity-60 cursor-not-allowed'
              : 'cursor-pointer hover:bg-surface-muted'
          }`}
        >
          <span className="w-touch h-touch shrink-0 rounded-lg bg-ink-tint text-ink flex items-center justify-center">
            {uploading ? (
              <Loader2 size={22} strokeWidth={2} className="animate-spin" aria-hidden="true" />
            ) : (
              <Upload size={22} strokeWidth={2} aria-hidden="true" />
            )}
          </span>
          <span className="flex flex-col gap-1 min-w-0">
            <span className="text-lg font-semibold text-text">
              {t('library.addSheet.uploadTitle')}
            </span>
            <span className="text-base-sm text-text-muted">
              {t('library.addSheet.uploadFormats')}
            </span>
          </span>
        </button>

        {uploading && uploadProgress && (
          <div className="shrink-0 flex flex-col gap-1.5 p-3 rounded-lg bg-surface border border-border">
            <div className="flex items-center justify-between text-base-sm font-medium text-text">
              <span>
                {t('library.addSheet.uploadingStatus', { percent: uploadProgress.percent })}
              </span>
              <span>{uploadProgress.percent}%</span>
            </div>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={uploadProgress.percent}
              className="h-2 rounded-pill bg-surface-muted overflow-hidden"
            >
              <div
                className="h-full bg-ink-solid transition-all"
                style={{ width: `${uploadProgress.percent}%` }}
              />
            </div>
            {uploadProgress.resumed && (
              <span className="text-sm text-text-muted">{t('library.addSheet.resumedNote')}</span>
            )}
          </div>
        )}

        {uploadError && (
          <div
            role="alert"
            className="flex flex-col gap-2 p-3 rounded-lg bg-danger/10 border border-danger text-danger text-base-sm"
          >
            <span>{uploadError}</span>
            {retryableFile && (
              <div>
                <Button
                  variant="secondary"
                  onClick={() => void startFileUpload(retryableFile, retryableSubtitle)}
                  disabled={uploading}
                >
                  {t('library.addSheet.retryUpload')}
                </Button>
              </div>
            )}
          </div>
        )}

        <form
          onSubmit={(e) => void handleAddLinkSubmit(e)}
          aria-disabled={!isEmailVerified}
          className={`flex flex-col gap-2 p-4 bg-surface border border-border rounded-lg ${
            !isEmailVerified ? 'opacity-60' : ''
          }`}
        >
          <label
            htmlFor={linkInputId}
            className="flex items-center gap-2 text-lg font-semibold text-text"
          >
            <Link2 size={20} strokeWidth={2} className="text-ink" aria-hidden="true" />
            <span>{t('library.addSheet.linkTitle')}</span>
          </label>
          <span className="text-base-sm text-text-muted">
            {t('library.addSheet.linkSubtitle')}
          </span>
          <div className="flex items-center gap-2 mt-0.5">
            <input
              id={linkInputId}
              data-testid="library-link-input"
              type="url"
              disabled={!isEmailVerified || addingLink}
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder="https://www.youtube.com/watch?v=…"
              className="flex-grow min-w-0 min-h-touch px-3 rounded-md bg-paper border border-border-strong text-base-sm text-text"
            />
            <Button
              type="submit"
              variant="primary"
              data-testid="library-link-submit"
              disabled={!isEmailVerified || addingLink || !linkUrl.trim()}
            >
              {addingLink ? t('states.loading') : t('library.addSheet.addLinkButton')}
            </Button>
          </div>
          {linkError && (
            <p role="alert" className="m-0 text-sm text-danger">
              {linkError}
            </p>
          )}
          <div className="flex items-start gap-2 p-2.5 bg-surface-muted rounded-md text-xs text-text leading-relaxed mt-1">
            <Info size={16} strokeWidth={2} className="text-ink shrink-0 mt-0.5" aria-hidden="true" />
            <span>{t('library.addSheet.youtubeHelperNote')}</span>
          </div>
        </form>

        <button
          type="button"
          data-testid="add-sheet-new-project"
          onClick={() => {
            setAddSheetOpen(false);
            setEditingProject(null);
            setProjectModalOpen(true);
          }}
          className="min-h-touch w-full flex items-center gap-3.5 p-4 bg-surface border border-border hover:border-border-strong hover:bg-surface-muted rounded-lg text-left transition-colors cursor-pointer"
        >
          <span className="w-touch h-touch shrink-0 rounded-lg bg-ink-tint text-ink flex items-center justify-center">
            <FolderKanban size={20} strokeWidth={2} aria-hidden="true" />
          </span>
          <span className="flex flex-col gap-0.5 min-w-0">
            <span className="text-base font-semibold text-text">
              {t('projects.addSheetProjectTitle')}
            </span>
            <span className="text-base-sm text-text-muted">
              {t('projects.addSheetProjectSubtitle')}
            </span>
          </span>
        </button>

        <div className="flex flex-col gap-1 text-sm text-text-muted">
          <span>
            {t('library.addSheet.quotaDocsDynamic', { used: docsUsedGb, quota: docsQuotaGb })}
          </span>
          <span>
            {t('library.addSheet.quotaMediaDynamic', { used: mediaUsedGb, quota: mediaQuotaGb })}
          </span>
        </div>
          </>
        )}
      </BottomSheet>

      {/* Foglio Ordina e filtra (mobile) */}
      <BottomSheet
        open={filterSheetOpen}
        onOpenChange={setFilterSheetOpen}
        title={t('library.sortAndFilterAriaLabel')}
        closeLabel={t('library.addSheet.close')}
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={mobileSortId} className="text-base-sm font-semibold text-text">
              {t('library.sort.label')}
            </label>
            <select
              id={mobileSortId}
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as LibrarySort)}
              className="min-h-touch px-3 rounded-lg bg-surface border border-border-strong text-base text-text"
            >
              <option value="last_read">{t('library.sort.lastRead')}</option>
              <option value="created_at">{t('library.sort.createdAt')}</option>
              <option value="title">{t('library.sort.title')}</option>
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={mobileFormatId} className="text-base-sm font-semibold text-text">
              {t('library.formatFilter.label')}
            </label>
            <select
              id={mobileFormatId}
              value={selectedFormat}
              onChange={(e) => setSelectedFormat(e.target.value)}
              className="min-h-touch px-3 rounded-lg bg-surface border border-border-strong text-base text-text"
            >
              <option value="all">{t('library.formatFilter.all')}</option>
              {SUPPORTED_FORMATS.map((fmt) => (
                <option key={fmt} value={fmt}>
                  {fmt.toUpperCase()}
                </option>
              ))}
            </select>
          </div>

          {!isOffline && (
            <button
              type="button"
              role="switch"
              aria-checked={includeGrouped}
              data-testid="mobile-filter-toggle-grouped"
              onClick={() => setIncludeGrouped((prev) => !prev)}
              className="min-h-touch w-full px-3.5 py-2.5 rounded-lg bg-surface border border-border-strong flex items-center justify-between gap-3 text-left cursor-pointer"
            >
              <span className="text-base-sm font-semibold text-text">
                {t('playlist.showGroupedToggle')}
              </span>
              <span
                aria-hidden="true"
                className={`w-10 h-6 rounded-pill p-0.5 transition-colors flex items-center shrink-0 ${
                  includeGrouped ? 'bg-ink-solid justify-end' : 'bg-border-strong justify-start'
                }`}
              >
                <span className="w-5 h-5 rounded-full bg-surface shadow-sm" />
              </span>
            </button>
          )}
        </div>
      </BottomSheet>

      {/* Foglio Gestione Tag (F-14) */}
      <BottomSheet
        open={tagsSheetOpen}
        onOpenChange={setTagsSheetOpen}
        title={t('library.tagsSheet.title')}
        closeLabel={t('library.addSheet.close')}
      >
        <form onSubmit={handleCreateTagSubmit} className="flex items-center gap-2">
          <label htmlFor={newTagInputId} className="sr-only">
            {t('library.tagsSheet.newPlaceholder')}
          </label>
          <input
            id={newTagInputId}
            type="text"
            maxLength={80}
            value={newTagName}
            onChange={(e) => setNewTagName(e.target.value)}
            placeholder={t('library.tagsSheet.newPlaceholder')}
            className="flex-grow min-w-0 min-h-touch px-3 rounded-lg bg-surface border border-border-strong text-base text-text"
          />
          <Button type="submit" variant="primary" disabled={createTagMut.isPending}>
            {t('library.tagsSheet.create')}
          </Button>
        </form>

        {tagError && (
          <p role="alert" className="m-0 text-base-sm text-danger">
            {tagError}
          </p>
        )}

        <div className="flex flex-col gap-2 max-h-[300px] overflow-y-auto">
          {(tagsQuery.data ?? []).length === 0 ? (
            <p className="m-0 text-base-sm text-text-muted py-2">{t('library.tagsSheet.empty')}</p>
          ) : (
            (tagsQuery.data ?? []).map((tag) => (
              <div
                key={tag.id}
                className="flex items-center gap-2 p-2 rounded-lg bg-surface border border-border"
              >
                {editingTagId === tag.id ? (
                  <>
                    <input
                      type="text"
                      maxLength={80}
                      value={editingTagValue}
                      onChange={(e) => setEditingTagValue(e.target.value)}
                      aria-label={t('library.tagsSheet.renameAria', { name: tag.name })}
                      className="flex-grow min-w-0 min-h-touch px-2.5 rounded-md bg-paper border border-border-strong text-base text-text"
                    />
                    <Button
                      variant="primary"
                      iconOnly
                      aria-label={t('library.tagsSheet.save')}
                      onClick={() =>
                        renameTagMut.mutate({ id: tag.id, name: editingTagValue.trim() })
                      }
                    >
                      <Check size={18} strokeWidth={2} aria-hidden="true" />
                    </Button>
                    <Button
                      variant="ghost"
                      iconOnly
                      aria-label={t('library.tagsSheet.cancel')}
                      onClick={() => setEditingTagId(null)}
                    >
                      <X size={18} strokeWidth={2} aria-hidden="true" />
                    </Button>
                  </>
                ) : (
                  <>
                    <span className="flex-grow min-w-0 truncate text-base font-medium text-text px-2">
                      # {tag.name}{' '}
                      <span className="text-sm text-text-muted">({tag.documentCount})</span>
                    </span>
                    <Button
                      variant="ghost"
                      iconOnly
                      aria-label={t('library.tagsSheet.renameAria', { name: tag.name })}
                      onClick={() => {
                        setEditingTagId(tag.id);
                        setEditingTagValue(tag.name);
                      }}
                    >
                      <Pencil size={17} strokeWidth={2} aria-hidden="true" />
                    </Button>
                    <Button
                      variant="ghost"
                      iconOnly
                      aria-label={t('library.tagsSheet.deleteAria', { name: tag.name })}
                      onClick={() => deleteTagMut.mutate(tag.id)}
                    >
                      <Trash2 size={17} strokeWidth={2} className="text-danger" aria-hidden="true" />
                    </Button>
                  </>
                )}
              </div>
            ))
          )}
        </div>
      </BottomSheet>

      {projectModalOpen && (
        <Suspense fallback={null}>
          <LazyProjectSourcesModal
            open={projectModalOpen}
            onOpenChange={setProjectModalOpen}
            initialProject={editingProject}
            onSaved={(saved, isNew) => {
              if (isNew) {
                navigate(`/projects/${encodeURIComponent(saved.id)}`);
              }
            }}
          />
        </Suspense>
      )}

      {playlistModalState && (
        <Suspense fallback={null}>
          <LazyYouTubePlaylistImportModal
            open={Boolean(playlistModalState)}
            onOpenChange={(open) => {
              if (!open) {
                setPlaylistModalState(null);
              }
            }}
            url={playlistModalState.url}
            hasSingleVideoOption={playlistModalState.hasSingleVideoOption}
            onImportedPlaylist={(res) => {
              setLinkUrl('');
              void Promise.all([
                queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY }),
                queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY }),
                queryClient.invalidateQueries({ queryKey: TAGS_QUERY_KEY }),
                refreshUser(),
              ]);
              if (res.project) {
                navigate(`/projects/${encodeURIComponent(res.project.id)}`);
              }
            }}
            onImportedSingleVideo={() => {
              setLinkUrl('');
              void Promise.all([
                queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY }),
                refreshUser(),
              ]);
            }}
          />
        </Suspense>
      )}

      {deletingProject && (
        <Suspense fallback={null}>
          <LazyDeleteProjectConfirmDialog
            project={deletingProject}
            deleting={deleteProjectMut.isPending}
            onOpenChange={(open) => {
              if (!open && !deleteProjectMut.isPending) {
                setDeletingProject(null);
              }
            }}
            onConfirm={(projectId, cleanupGrouped) => {
              deleteProjectMut.mutate({
                id: projectId,
                deleteGroupedVideosWithoutStudyData: cleanupGrouped,
              });
            }}
          />
        </Suspense>
      )}

      {quickEpisodesProject && (
        <Suspense fallback={null}>
          <LazyProjectQuickEpisodesSheet
            project={quickEpisodesProject}
            onOpenChange={(open) => {
              if (!open) {
                setQuickEpisodesProject(null);
              }
            }}
          />
        </Suspense>
      )}
    </main>
  );
}

function GridDocumentCard({
  doc,
  isOfflineAvailable = false,
  downloadPercent,
  localCoverUrl,
  isOffline = false,
  onToggleOffline,
}: {
  doc: DocumentItem;
  isOfflineAvailable?: boolean;
  downloadPercent?: number;
  localCoverUrl?: string;
  isOffline?: boolean;
  onToggleOffline?: (doc: DocumentItem) => void;
}) {
  const { t } = useI18n();
  const isProcessing = doc.status === 'uploaded' || doc.status === 'processing';
  const isFailed = doc.status === 'failed';
  const isYouTube =
    doc.mediaSource === 'youtube' || doc.originalFormat?.toLowerCase() === 'youtube';
  const isReadyToOpen = doc.status === 'ready' && (!isOffline || isOfflineAvailable);
  const primaryHref = isReadyToOpen
    ? `/read/${encodeURIComponent(doc.id)}`
    : `/documents/${encodeURIComponent(doc.id)}`;
  const titleId = `library-grid-title-${doc.id}`;
  const isDownloading = typeof downloadPercent === 'number';
  const canQuickOffline =
    !isProcessing && !isFailed && !isYouTube && !isOffline && Boolean(onToggleOffline);
  const coverSrc =
    localCoverUrl ??
    (!isOffline && doc.hasCover ? `/api/v1/documents/${encodeURIComponent(doc.id)}/cover` : null);

  const pct = Math.round(doc.progress * 100);
  const subtitle = isProcessing
    ? `${doc.originalFormat.toUpperCase()} · ${t('library.processingBadge')}`
    : isFailed
      ? `${doc.originalFormat.toUpperCase()} · ${t('library.failedBadge')}`
      : [
          doc.author ?? doc.originalFormat.toUpperCase(),
          pct > 0 ? `${pct}%` : null,
          doc.language?.toUpperCase(),
        ]
          .filter(Boolean)
          .join(' · ');

  const quickOfflineLabel = isDownloading
    ? t('offline.quickCancelAria', { title: doc.title, percent: String(downloadPercent) })
    : isOfflineAvailable
      ? t('offline.quickRemoveAria', { title: doc.title })
      : t('offline.quickDownloadAria', { title: doc.title });

  return (
    <div className="relative flex flex-col gap-1.5 group">
      <Link
        to={primaryHref}
        data-testid={`library-card-open-${doc.id}`}
        className="min-h-touch flex flex-col gap-1.5 no-underline text-text"
      >
        <div className="aspect-[2/3] w-full rounded-md overflow-hidden relative bg-surface border border-border">
          {doc.isSample && !isProcessing && !isFailed && (
            <span
              data-testid={`doc-sample-badge-${doc.id}`}
              className="absolute top-1.5 left-1.5 z-10 inline-flex items-center px-2 py-0.5 rounded-pill text-[11px] font-semibold shadow-raised"
              style={{ backgroundColor: '#F2B544', color: '#1E2228' }}
            >
              {t('library.sampleBadge')}
            </span>
          )}
          {!canQuickOffline && isOfflineAvailable && !isProcessing && !isFailed && (
            <span
              data-testid={`doc-offline-badge-${doc.id}`}
              className="absolute top-1.5 right-1.5 z-10 inline-flex items-center gap-1 px-2 py-0.5 rounded-pill bg-surface/95 border border-border text-[11px] font-semibold text-ink shadow-raised"
            >
              <CheckCircle2 size={12} strokeWidth={2.2} className="text-success" aria-hidden="true" />
              <span>{t('offline.badge')}</span>
            </span>
          )}
          {isProcessing ? (
            <div className="w-full h-full bg-surface-muted border border-dashed border-border-strong flex flex-col items-center justify-center gap-2 p-2 text-center">
              <Loader2 size={22} strokeWidth={2} className="text-ink animate-spin" aria-hidden="true" />
              <span className="text-xs text-text-muted">{t('library.processingBadge')}</span>
            </div>
          ) : isFailed ? (
            <div className="w-full h-full bg-danger/10 flex flex-col items-center justify-center gap-2 p-2.5 text-center">
              <AlertTriangle size={22} strokeWidth={2} className="text-danger" aria-hidden="true" />
              <span className="text-xs font-medium text-danger line-clamp-3">
                {doc.error ?? t('library.failedBadge')}
              </span>
            </div>
          ) : coverSrc ? (
            <img
              src={coverSrc}
              alt=""
              loading="lazy"
              className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform"
            />
          ) : (
            <div
              aria-hidden="true"
              className="w-full h-full bg-ink-solid text-on-ink p-2.5 flex flex-col justify-between"
            >
              <span className="self-start text-[10px] font-bold px-1.5 py-0.5 rounded bg-white/15">
                {doc.originalFormat.toUpperCase()}
              </span>
              <span className="font-serif text-sm leading-snug line-clamp-3">{doc.title}</span>
            </div>
          )}
        </div>
        <span
          id={titleId}
          className="text-base-sm font-semibold leading-snug line-clamp-2 group-hover:text-ink"
        >
          {doc.title}
        </span>
        <span className="text-sm text-text-muted truncate">{subtitle}</span>
        {pct > 0 && !isProcessing && !isFailed && (
          <span className="h-1 rounded-pill bg-border overflow-hidden block">
            <span className="block h-1 bg-[#F2B544]" style={{ width: `${pct}%` }} />
          </span>
        )}
      </Link>

      <Link
        to={`/documents/${encodeURIComponent(doc.id)}`}
        data-testid={`library-details-link-${doc.id}`}
        aria-describedby={titleId}
        className="min-h-touch min-w-touch px-2.5 inline-flex items-center justify-center gap-1.5 rounded-lg border border-border bg-surface text-xs font-semibold text-ink no-underline hover:bg-surface-muted transition-colors"
      >
        <Info size={14} strokeWidth={2} aria-hidden="true" />
        <span>{t('library.detailsButton')}</span>
      </Link>

      {canQuickOffline && (
        <button
          type="button"
          data-testid={`library-offline-toggle-${doc.id}`}
          aria-label={quickOfflineLabel}
          title={quickOfflineLabel}
          onClick={() => onToggleOffline?.(doc)}
          className="absolute top-0.5 right-0.5 z-10 w-touch h-touch min-w-touch min-h-touch inline-flex items-center justify-center rounded-full bg-transparent border-0 cursor-pointer"
        >
          <span
            data-testid={isOfflineAvailable ? `doc-offline-badge-${doc.id}` : undefined}
            className={`w-8 h-8 rounded-full inline-flex items-center justify-center border shadow-raised transition-colors ${
              isDownloading
                ? 'bg-surface/95 border-ink text-ink'
                : isOfflineAvailable
                  ? 'bg-surface/95 border-border text-success hover:bg-surface'
                  : 'bg-surface/95 border-border text-text hover:bg-surface hover:text-ink'
            }`}
          >
            {isDownloading ? (
              <Loader2 size={15} strokeWidth={2.2} className="animate-spin" aria-hidden="true" />
            ) : isOfflineAvailable ? (
              <CheckCircle2 size={16} strokeWidth={2.2} aria-hidden="true" />
            ) : (
              <Download size={15} strokeWidth={2.2} aria-hidden="true" />
            )}
          </span>
        </button>
      )}
    </div>
  );
}

function ListDocumentRow({
  doc,
  isOfflineAvailable = false,
  downloadPercent,
  localCoverUrl,
  isOffline = false,
  onToggleOffline,
}: {
  doc: DocumentItem;
  isOfflineAvailable?: boolean;
  downloadPercent?: number;
  localCoverUrl?: string;
  isOffline?: boolean;
  onToggleOffline?: (doc: DocumentItem) => void;
}) {
  const { t } = useI18n();
  const isProcessing = doc.status === 'uploaded' || doc.status === 'processing';
  const isFailed = doc.status === 'failed';
  const isYouTube =
    doc.mediaSource === 'youtube' || doc.originalFormat?.toLowerCase() === 'youtube';
  const isReadyToOpen = doc.status === 'ready' && (!isOffline || isOfflineAvailable);
  const primaryHref = isReadyToOpen
    ? `/read/${encodeURIComponent(doc.id)}`
    : `/documents/${encodeURIComponent(doc.id)}`;
  const titleId = `library-list-title-${doc.id}`;
  const isDownloading = typeof downloadPercent === 'number';
  const canQuickOffline =
    !isProcessing && !isFailed && !isYouTube && !isOffline && Boolean(onToggleOffline);
  const coverSrc =
    localCoverUrl ??
    (!isOffline && doc.hasCover ? `/api/v1/documents/${encodeURIComponent(doc.id)}/cover` : null);

  const quickOfflineLabel = isDownloading
    ? t('offline.quickCancelAria', { title: doc.title, percent: String(downloadPercent) })
    : isOfflineAvailable
      ? t('offline.quickRemoveAria', { title: doc.title })
      : t('offline.quickDownloadAria', { title: doc.title });

  return (
    <div className="min-h-touch flex items-center gap-2 p-2.5 rounded-lg bg-surface border border-border hover:border-border-strong transition-colors">
      <Link
        to={primaryHref}
        data-testid={`library-card-open-${doc.id}`}
        className="min-h-touch flex-grow min-w-0 flex items-center gap-3.5 no-underline text-text"
      >
        <div className="w-12 h-16 shrink-0 rounded overflow-hidden bg-surface-muted border border-border flex items-center justify-center">
          {isProcessing ? (
            <Loader2 size={18} strokeWidth={2} className="text-ink animate-spin" aria-hidden="true" />
          ) : isFailed ? (
            <AlertTriangle size={18} strokeWidth={2} className="text-danger" aria-hidden="true" />
          ) : coverSrc ? (
            <img
              src={coverSrc}
              alt=""
              loading="lazy"
              className="w-full h-full object-cover"
            />
          ) : (
            <span className="text-[10px] font-bold text-ink">
              {doc.originalFormat.toUpperCase()}
            </span>
          )}
        </div>

        <div className="flex-grow min-w-0 flex flex-col gap-0.5">
          <span className="flex items-center gap-2 min-w-0">
            <span id={titleId} className="text-base font-semibold truncate">{doc.title}</span>
            {doc.isSample && !isProcessing && !isFailed && (
              <span
                data-testid={`doc-sample-badge-${doc.id}`}
                className="shrink-0 inline-flex items-center px-2 py-0.5 rounded-pill text-[11px] font-semibold"
                style={{ backgroundColor: '#F2B544', color: '#1E2228' }}
              >
                {t('library.sampleBadge')}
              </span>
            )}
            {isOfflineAvailable && !isProcessing && !isFailed && (
              <span
                data-testid={`doc-offline-badge-${doc.id}`}
                className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-pill bg-surface-muted border border-border text-[11px] font-semibold text-ink"
              >
                <CheckCircle2 size={11} strokeWidth={2.2} className="text-success" aria-hidden="true" />
                <span>{t('offline.badge')}</span>
              </span>
            )}
          </span>
          <span className="text-sm text-text-muted truncate">
            {isFailed
              ? (doc.error ?? t('library.failedBadge'))
              : isProcessing
                ? t('library.processingBadge')
                : [doc.author, doc.originalFormat.toUpperCase(), doc.language?.toUpperCase()]
                    .filter(Boolean)
                    .join(' · ')}
          </span>
          {doc.tags.length > 0 && (
            <div className="flex flex-wrap gap-1 mt-1">
              {doc.tags.map((tag) => (
                <span
                  key={tag.id}
                  className="px-2 py-0.5 rounded-pill bg-ink-tint text-ink text-xs font-medium"
                >
                  # {tag.name}
                </span>
              ))}
            </div>
          )}
        </div>
      </Link>

      <Link
        to={`/documents/${encodeURIComponent(doc.id)}`}
        data-testid={`library-details-link-${doc.id}`}
        aria-describedby={titleId}
        className="shrink-0 min-h-touch min-w-touch px-3 inline-flex items-center justify-center gap-1.5 rounded-lg border border-border bg-surface text-xs font-semibold text-ink no-underline hover:bg-surface-muted transition-colors"
      >
        <Info size={14} strokeWidth={2} aria-hidden="true" />
        <span>{t('library.detailsButton')}</span>
      </Link>

      {canQuickOffline && (
        <button
          type="button"
          data-testid={`library-offline-toggle-${doc.id}`}
          aria-label={quickOfflineLabel}
          title={quickOfflineLabel}
          onClick={() => onToggleOffline?.(doc)}
          className={`shrink-0 w-touch h-touch min-w-touch min-h-touch inline-flex items-center justify-center rounded-lg border transition-colors cursor-pointer ${
            isDownloading
              ? 'bg-surface-muted border-ink text-ink'
              : isOfflineAvailable
                ? 'bg-surface-muted border-border text-success hover:bg-surface'
                : 'bg-transparent border-transparent text-text-muted hover:bg-surface-muted hover:text-ink'
          }`}
        >
          {isDownloading ? (
            <Loader2 size={18} strokeWidth={2} className="animate-spin" aria-hidden="true" />
          ) : isOfflineAvailable ? (
            <CheckCircle2 size={18} strokeWidth={2} aria-hidden="true" />
          ) : (
            <Download size={18} strokeWidth={2} aria-hidden="true" />
          )}
        </button>
      )}
    </div>
  );
}
