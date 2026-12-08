import * as Dialog from '@radix-ui/react-dialog';
import { CheckCircle2, FileText, Loader2, Subtitles, Upload, X } from 'lucide-react';
import { type ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useOptionalAuth } from '../../auth/AuthProvider';
import { useI18n } from '../../i18n/I18nProvider';
import { ApiError } from '../../lib/api';
import { saveManualTranscriptApi, syncYouTubeCaptionsApi } from '../../lib/mediaApi';
import type { ProjectSourceItem } from '../../lib/projectsApi';
import {
  matchSubtitleFilesToSources,
  readFileAsTextSafe,
  type SubtitleMatchResult,
} from '../../lib/youtubePlaylistApi';
import { Button } from '../ui/Button';

const MAX_YOUTUBE_BATCH_SYNC = 15;

interface PendingSubtitleRow {
  id: string;
  file: File;
  extension: 'srt' | 'vtt' | null;
  targetDocumentId: string;
  matchReason: SubtitleMatchResult['matchReason'];
  validationError: SubtitleMatchResult['validationError'];
  status: 'idle' | 'uploading' | 'done' | 'error';
  errorMessage: string | null;
}

interface YouTubeSyncRow {
  documentId: string;
  title: string;
  status: 'idle' | 'syncing' | 'done' | 'not_owned' | 'no_captions' | 'stopped' | 'error';
  errorMessage: string | null;
}

export interface ProjectBatchSubtitlesModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sources: ProjectSourceItem[];
  onCompleted: (uploadedCount: number) => void;
}

export function ProjectBatchSubtitlesModal({
  open,
  onOpenChange,
  sources,
  onCompleted,
}: ProjectBatchSubtitlesModalProps) {
  const { t } = useI18n();
  const auth = useOptionalAuth();
  const youtubeLinked = Boolean(auth?.user?.youtubeLinked);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cancelRequestedRef = useRef(false);
  const ytAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  const [rows, setRows] = useState<PendingSubtitleRow[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [progressDone, setProgressDone] = useState(0);
  const [progressTotal, setProgressTotal] = useState(0);
  const [summarySavedCount, setSummarySavedCount] = useState(0);

  // Stato download sequenziale sottotitoli YouTube (canale proprio, max 15/passata, ADR 0011)
  const [ytSyncRows, setYtSyncRows] = useState<YouTubeSyncRow[]>([]);
  const [youtubeSyncing, setYoutubeSyncing] = useState(false);
  const [ytProgressDone, setYtProgressDone] = useState(0);
  const [ytProgressTotal, setYtProgressTotal] = useState(0);
  const [ytSummaryCount, setYtSummaryCount] = useState(0);
  const [ytGlobalAlert, setYtGlobalAlert] = useState<string | null>(null);
  const [ytGlobalAlertCode, setYtGlobalAlertCode] = useState<string | null>(null);

  const mediaSources = useMemo(
    () => sources.filter((s) => s.renderKind === 'media'),
    [sources]
  );

  const youtubeMissingSources = useMemo(
    () =>
      sources.filter(
        (s) =>
          s.renderKind === 'media' &&
          (s.mediaSource === 'youtube' || Boolean(s.youtubeVideoId)) &&
          s.transcriptStatus !== 'ready'
      ),
    [sources]
  );

  const busy = submitting || youtubeSyncing;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelRequestedRef.current = true;
      ytAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!open) {
      cancelRequestedRef.current = true;
      ytAbortRef.current?.abort();
      return;
    }
    cancelRequestedRef.current = false;
    setRows([]);
    setSubmitting(false);
    setProgressDone(0);
    setProgressTotal(0);
    setSummarySavedCount(0);
    setYtSyncRows([]);
    setYoutubeSyncing(false);
    setYtProgressDone(0);
    setYtProgressTotal(0);
    setYtSummaryCount(0);
    setYtGlobalAlert(null);
    setYtGlobalAlertCode(null);
  }, [open]);

  const handleFilesSelected = (e: ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) {
      return;
    }
    const picked = Array.from(fileList);
    const matched = matchSubtitleFilesToSources(
      picked.map((f) => ({ name: f.name, size: f.size })),
      mediaSources
    );
    const nextRows: PendingSubtitleRow[] = picked.map((file, idx) => {
      const m = matched[idx]!;
      return {
        id: `${idx}-${file.name}-${file.size}`,
        file,
        extension: m.extension,
        targetDocumentId: m.matchedDocumentId ?? '',
        matchReason: m.matchReason,
        validationError: m.validationError,
        status: 'idle',
        errorMessage: null,
      };
    });
    setRows(nextRows);
    setSummarySavedCount(0);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const actionableRows = useMemo(
    () =>
      rows.filter(
        (r) =>
          !r.validationError &&
          r.extension !== null &&
          r.targetDocumentId.length > 0 &&
          r.status !== 'done'
      ),
    [rows]
  );

  const handleSaveAll = async () => {
    if (busy || actionableRows.length === 0) {
      return;
    }
    cancelRequestedRef.current = false;
    setSubmitting(true);
    setProgressDone(0);
    setProgressTotal(actionableRows.length);

    let savedNow = 0;
    let processed = 0;

    for (const row of actionableRows) {
      if (cancelRequestedRef.current || !mountedRef.current) {
        break;
      }
      setRows((prev) =>
        prev.map((r) =>
          r.id === row.id ? { ...r, status: 'uploading', errorMessage: null } : r
        )
      );
      try {
        const text = await readFileAsTextSafe(row.file);
        if (cancelRequestedRef.current || !mountedRef.current) {
          if (mountedRef.current) {
            setRows((prev) =>
              prev.map((r) => (r.id === row.id ? { ...r, status: 'idle' } : r))
            );
          }
          break;
        }
        await saveManualTranscriptApi(
          row.targetDocumentId,
          row.extension ?? 'auto',
          text
        );
        savedNow++;
        if (mountedRef.current) {
          setRows((prev) =>
            prev.map((r) =>
              r.id === row.id ? { ...r, status: 'done', errorMessage: null } : r
            )
          );
        }
      } catch (err) {
        if (mountedRef.current) {
          const msg = err instanceof ApiError ? err.message : t('states.errorDefault');
          setRows((prev) =>
            prev.map((r) =>
              r.id === row.id ? { ...r, status: 'error', errorMessage: msg } : r
            )
          );
        }
      }
      processed++;
      if (mountedRef.current) {
        setProgressDone(processed);
      }
    }

    if (mountedRef.current) {
      setSubmitting(false);
    }
    if (savedNow > 0) {
      if (mountedRef.current) {
        setSummarySavedCount((prev) => prev + savedNow);
      }
      onCompleted(savedNow);
    }
  };

  const handleBatchSyncYouTube = async () => {
    if (busy || !youtubeLinked || youtubeMissingSources.length === 0) {
      return;
    }
    const batchTargets = youtubeMissingSources.slice(0, MAX_YOUTUBE_BATCH_SYNC);
    const initialSnapshot: YouTubeSyncRow[] = batchTargets.map((src) => ({
      documentId: src.documentId,
      title: src.title,
      status: 'idle',
      errorMessage: null,
    }));

    cancelRequestedRef.current = false;
    setYoutubeSyncing(true);
    setYtSyncRows(initialSnapshot);
    setYtProgressDone(0);
    setYtProgressTotal(initialSnapshot.length);
    setYtSummaryCount(0);
    setYtGlobalAlert(null);
    setYtGlobalAlertCode(null);

    let savedNow = 0;
    let processed = 0;

    for (let i = 0; i < initialSnapshot.length; i++) {
      const target = initialSnapshot[i]!;
      if (cancelRequestedRef.current || !mountedRef.current) {
        if (mountedRef.current) {
          setYtSyncRows((prev) =>
            prev.map((r, idx) => (idx >= i && r.status === 'idle' ? { ...r, status: 'stopped' } : r))
          );
        }
        break;
      }

      if (mountedRef.current) {
        setYtSyncRows((prev) =>
          prev.map((r) =>
            r.documentId === target.documentId ? { ...r, status: 'syncing', errorMessage: null } : r
          )
        );
      }

      const ctrl = new AbortController();
      ytAbortRef.current = ctrl;
      try {
        await syncYouTubeCaptionsApi(target.documentId, ctrl.signal);
        savedNow++;
        if (mountedRef.current) {
          setYtSyncRows((prev) =>
            prev.map((r) =>
              r.documentId === target.documentId ? { ...r, status: 'done', errorMessage: null } : r
            )
          );
        }
      } catch (err) {
        if (cancelRequestedRef.current || !mountedRef.current) {
          if (mountedRef.current) {
            setYtSyncRows((prev) =>
              prev.map((r, idx) =>
                idx >= i && (r.status === 'idle' || r.status === 'syncing')
                  ? { ...r, status: 'stopped' }
                  : r
              )
            );
          }
          break;
        }
        if (err instanceof ApiError) {
          const code = err.code;
          if (
            err.status === 429 ||
            code === 'youtube-quota-exceeded' ||
            code === 'youtube-reconnect-required' ||
            code === 'youtube-not-connected'
          ) {
            const alertText =
              err.status === 429 ? t('playlist.youtubeSyncRateLimitNote') : err.message;
            setYtGlobalAlert(alertText);
            setYtGlobalAlertCode(err.status === 429 ? 'rate-limit-exceeded' : code);
            setYtSyncRows((prev) =>
              prev.map((r, idx) =>
                idx === i
                  ? { ...r, status: 'error', errorMessage: alertText }
                  : idx > i && r.status === 'idle'
                    ? { ...r, status: 'stopped' }
                    : r
              )
            );
            processed++;
            setYtProgressDone(processed);
            break;
          }
          if (code === 'youtube-video-not-owned') {
            setYtSyncRows((prev) =>
              prev.map((r) =>
                r.documentId === target.documentId
                  ? { ...r, status: 'not_owned', errorMessage: err.message }
                  : r
              )
            );
          } else if (code === 'youtube-captions-not-found') {
            setYtSyncRows((prev) =>
              prev.map((r) =>
                r.documentId === target.documentId
                  ? { ...r, status: 'no_captions', errorMessage: err.message }
                  : r
              )
            );
          } else {
            setYtSyncRows((prev) =>
              prev.map((r) =>
                r.documentId === target.documentId
                  ? { ...r, status: 'error', errorMessage: err.message }
                  : r
              )
            );
          }
        } else {
          setYtSyncRows((prev) =>
            prev.map((r) =>
              r.documentId === target.documentId
                ? { ...r, status: 'error', errorMessage: t('states.errorDefault') }
                : r
            )
          );
        }
      } finally {
        if (ytAbortRef.current === ctrl) {
          ytAbortRef.current = null;
        }
      }

      processed++;
      if (mountedRef.current) {
        setYtProgressDone(processed);
      }
    }

    if (mountedRef.current) {
      setYoutubeSyncing(false);
    }
    if (savedNow > 0) {
      if (mountedRef.current) {
        setYtSummaryCount(savedNow);
      }
      onCompleted(savedNow);
    }
  };

  const describeValidationError = (err: SubtitleMatchResult['validationError']): string => {
    if (err === 'unsupported_ext') {
      return t('playlist.subtitlesErrorExt');
    }
    if (err === 'empty_file') {
      return t('playlist.subtitlesErrorEmpty');
    }
    if (err === 'file_too_large') {
      return t('playlist.subtitlesErrorTooLarge');
    }
    return '';
  };

  const batchCapCount = Math.min(youtubeMissingSources.length, MAX_YOUTUBE_BATCH_SYNC);

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && busy) {
          cancelRequestedRef.current = true;
          ytAbortRef.current?.abort();
          return;
        }
        onOpenChange(nextOpen);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px]" />
        <Dialog.Content
          data-testid="project-batch-subtitles-modal"
          style={{ pointerEvents: 'auto' }}
          className="fixed left-1/2 top-1/2 z-50 w-[calc(100vw-24px)] max-w-[660px] max-h-[88dvh] -translate-x-1/2 -translate-y-1/2 rounded-xl bg-surface border border-border shadow-floating flex flex-col overflow-hidden focus:outline-none pointer-events-auto"
        >
          <div className="px-5 py-4 border-b border-divider flex items-start justify-between gap-3">
            <div className="min-w-0">
              <Dialog.Title className="m-0 text-xl font-semibold text-text flex items-center gap-2">
                <Subtitles size={20} strokeWidth={2} className="text-ink shrink-0" aria-hidden="true" />
                <span className="truncate">{t('playlist.subtitlesModalTitle')}</span>
              </Dialog.Title>
              <Dialog.Description className="m-0 mt-1 text-sm text-text-muted">
                {t('playlist.subtitlesModalSubtitle')}
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                disabled={busy}
                aria-label={t('reader.close')}
                className="min-w-touch min-h-touch -mr-2 -mt-1 inline-flex items-center justify-center rounded-full text-text-muted hover:text-text hover:bg-surface-muted cursor-pointer border-0 bg-transparent disabled:opacity-50"
              >
                <X size={20} strokeWidth={2} aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 flex flex-col gap-4">
            {/* Sezione download sottotitoli dal proprio canale YouTube (F-71, F-181, ADR 0011) */}
            {(youtubeMissingSources.length > 0 || ytSyncRows.length > 0) && (
              <section
                data-testid="batch-youtube-sync-section"
                className="p-3.5 rounded-xl bg-paper border border-border flex flex-col gap-3"
              >
                <div className="flex flex-col gap-1">
                  <h3 className="m-0 text-sm font-semibold text-text">
                    {t('playlist.youtubeSyncSectionTitle')}
                  </h3>
                  <p className="m-0 text-xs text-text-muted leading-relaxed">
                    {youtubeLinked
                      ? t('playlist.youtubeSyncSectionHint')
                      : t('playlist.youtubeSyncConnectHint')}
                  </p>
                </div>

                {youtubeLinked ? (
                  <>
                    {youtubeMissingSources.length > MAX_YOUTUBE_BATCH_SYNC && (
                      <p className="m-0 text-xs text-text-muted">
                        {t('playlist.youtubeSyncCappedNote', {
                          cap: String(MAX_YOUTUBE_BATCH_SYNC),
                          total: String(youtubeMissingSources.length),
                        })}
                      </p>
                    )}

                    {youtubeMissingSources.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          variant="primary"
                          data-testid="batch-youtube-sync-btn"
                          disabled={busy}
                          onClick={() => void handleBatchSyncYouTube()}
                        >
                          {youtubeSyncing ? (
                            <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                          ) : (
                            <Subtitles size={16} strokeWidth={2} aria-hidden="true" />
                          )}
                          <span>
                            {t('playlist.youtubeSyncButton', { count: String(batchCapCount) })}
                          </span>
                        </Button>
                      </div>
                    )}

                    {youtubeSyncing && ytProgressTotal > 0 && (
                      <div className="p-3 rounded-lg bg-surface-muted border border-border flex flex-col gap-1.5">
                        <div className="flex items-center justify-between text-xs font-medium text-text">
                          <span>
                            {t('playlist.youtubeSyncProgress', {
                              done: String(ytProgressDone),
                              total: String(ytProgressTotal),
                            })}
                          </span>
                          <button
                            type="button"
                            data-testid="batch-youtube-sync-stop-btn"
                            onClick={() => {
                              cancelRequestedRef.current = true;
                              ytAbortRef.current?.abort();
                            }}
                            className="min-h-touch min-w-touch px-3 rounded-md bg-paper border border-border text-xs font-semibold text-danger cursor-pointer"
                          >
                            {t('ai.stop')}
                          </button>
                        </div>
                        <div
                          role="progressbar"
                          aria-label={t('playlist.youtubeSyncProgress', {
                            done: String(ytProgressDone),
                            total: String(ytProgressTotal),
                          })}
                          aria-valuemin={0}
                          aria-valuemax={ytProgressTotal}
                          aria-valuenow={ytProgressDone}
                          className="h-1.5 rounded-pill bg-paper overflow-hidden"
                        >
                          <div
                            className="h-full bg-ink-solid transition-all"
                            style={{
                              width: `${Math.round((ytProgressDone / Math.max(1, ytProgressTotal)) * 100)}%`,
                            }}
                          />
                        </div>
                      </div>
                    )}

                    {ytGlobalAlert && (
                      <div
                        role="alert"
                        data-testid="batch-youtube-sync-alert"
                        className="p-3 rounded-lg bg-danger/10 border border-danger text-danger text-xs flex flex-col gap-2"
                      >
                        <span>{ytGlobalAlert}</span>
                        {(ytGlobalAlertCode === 'youtube-reconnect-required' ||
                          ytGlobalAlertCode === 'youtube-not-connected') && (
                          <Link
                            to="/profile"
                            onClick={() => onOpenChange(false)}
                            className="min-h-touch min-w-touch self-start px-3.5 rounded-lg bg-surface border border-danger text-danger font-semibold text-sm inline-flex items-center no-underline"
                          >
                            {t('media.openProfileForYoutube')}
                          </Link>
                        )}
                      </div>
                    )}

                    {ytSummaryCount > 0 && !youtubeSyncing && (
                      <div
                        role="status"
                        data-testid="batch-youtube-sync-summary"
                        className="px-3 py-2 rounded-lg bg-surface-muted border border-border text-xs font-medium text-text flex items-center gap-2"
                      >
                        <CheckCircle2 size={15} strokeWidth={2} className="text-ink shrink-0" aria-hidden="true" />
                        <span>
                          {t('playlist.youtubeSyncSummary', { count: String(ytSummaryCount) })}
                        </span>
                      </div>
                    )}

                    {ytSyncRows.length > 0 && (
                      <div className="flex flex-col gap-1.5 max-h-[180px] overflow-y-auto">
                        {ytSyncRows.map((row) => (
                          <div
                            key={row.documentId}
                            data-testid={`batch-youtube-row-${row.documentId}`}
                            className="px-2.5 py-2 rounded-lg bg-surface border border-border flex items-center justify-between gap-2 text-xs"
                          >
                            <span className="text-text font-medium truncate">{row.title}</span>
                            {row.status === 'syncing' && (
                              <Loader2 size={14} className="animate-spin text-ink shrink-0" aria-hidden="true" />
                            )}
                            {row.status === 'done' && (
                              <span className="px-2 py-0.5 rounded-pill bg-ink-tint text-ink font-semibold shrink-0">
                                {t('playlist.youtubeSyncStatusOk')}
                              </span>
                            )}
                            {row.status === 'not_owned' && (
                              <span className="px-2 py-0.5 rounded-pill bg-surface-muted text-text-muted font-medium shrink-0">
                                {t('playlist.youtubeSyncStatusNotOwned')}
                              </span>
                            )}
                            {row.status === 'no_captions' && (
                              <span className="px-2 py-0.5 rounded-pill bg-surface-muted text-text-muted font-medium shrink-0">
                                {t('playlist.youtubeSyncStatusNoCaptions')}
                              </span>
                            )}
                            {row.status === 'stopped' && (
                              <span className="px-2 py-0.5 rounded-pill bg-surface-muted text-text-muted font-medium shrink-0">
                                {t('playlist.youtubeSyncStatusStopped')}
                              </span>
                            )}
                            {row.status === 'error' && (
                              <span className="px-2 py-0.5 rounded-pill bg-danger/10 text-danger font-medium shrink-0">
                                {t('states.errorTitle')}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <Link
                    to="/profile"
                    data-testid="batch-youtube-connect-profile-link"
                    onClick={() => onOpenChange(false)}
                    className="min-h-touch min-w-touch self-start px-3.5 rounded-lg bg-surface border border-border-strong text-ink font-semibold text-sm inline-flex items-center justify-center no-underline"
                  >
                    {t('media.openProfileForYoutube')}
                  </Link>
                )}
              </section>
            )}

            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".srt,.vtt,text/vtt,application/x-subrip,text/plain"
              aria-label={t('playlist.subtitlesPickButton')}
              data-testid="batch-subtitles-file-input"
              onChange={handleFilesSelected}
              disabled={busy}
              className="sr-only"
            />

            <button
              type="button"
              data-testid="batch-subtitles-pick-btn"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
              className="min-h-touch w-full p-4 rounded-xl bg-paper border border-dashed border-ink hover:bg-surface-muted flex items-center gap-3 text-left cursor-pointer disabled:opacity-60"
            >
              <span className="w-touch h-touch shrink-0 rounded-lg bg-ink-tint text-ink inline-flex items-center justify-center">
                <Upload size={20} strokeWidth={2} aria-hidden="true" />
              </span>
              <span className="min-w-0 flex flex-col gap-0.5">
                <span className="text-sm font-semibold text-text">
                  {t('playlist.subtitlesPickButton')}
                </span>
                <span className="text-xs text-text-muted">
                  {t('playlist.subtitlesPickHint')}
                </span>
              </span>
            </button>

            {summarySavedCount > 0 && !submitting && (
              <div
                role="status"
                className="px-3.5 py-2.5 rounded-lg bg-surface-muted border border-border text-sm text-text flex items-center gap-2"
              >
                <CheckCircle2 size={16} strokeWidth={2} className="text-ink shrink-0" aria-hidden="true" />
                <span>
                  {t('playlist.subtitlesSavedSummary', { count: String(summarySavedCount) })}
                </span>
              </div>
            )}

            {submitting && progressTotal > 0 && (
              <div className="p-3 rounded-lg bg-surface-muted border border-border flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-xs font-medium text-text">
                  <span>
                    {t('playlist.subtitlesProgress', {
                      done: String(progressDone),
                      total: String(progressTotal),
                    })}
                  </span>
                  <button
                    type="button"
                    data-testid="batch-subtitles-stop-btn"
                    onClick={() => {
                      cancelRequestedRef.current = true;
                    }}
                    className="min-h-touch min-w-touch px-3 rounded-md bg-paper border border-border text-xs font-semibold text-danger cursor-pointer"
                  >
                    {t('ai.stop')}
                  </button>
                </div>
                <div
                  role="progressbar"
                  aria-label={t('playlist.subtitlesProgress', {
                    done: String(progressDone),
                    total: String(progressTotal),
                  })}
                  aria-valuemin={0}
                  aria-valuemax={progressTotal}
                  aria-valuenow={progressDone}
                  className="h-1.5 rounded-pill bg-paper overflow-hidden"
                >
                  <div
                    className="h-full bg-ink-solid transition-all"
                    style={{
                      width: `${Math.round((progressDone / Math.max(1, progressTotal)) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {rows.length > 0 && (
              <div className="flex flex-col gap-2">
                {rows.map((row) => (
                  <div
                    key={row.id}
                    data-testid={`batch-subtitle-row-${row.file.name}`}
                    className="p-3 rounded-xl bg-paper border border-border flex flex-col gap-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0 flex items-center gap-2">
                        <FileText size={15} strokeWidth={2} className="text-text-muted shrink-0" aria-hidden="true" />
                        <span className="text-sm font-medium text-text truncate">
                          {row.file.name}
                        </span>
                      </span>
                      {row.status === 'uploading' && (
                        <Loader2 size={15} className="animate-spin text-ink shrink-0" aria-hidden="true" />
                      )}
                      {row.status === 'done' && (
                        <span className="text-xs font-semibold px-2 py-0.5 rounded-pill bg-ink-tint text-ink shrink-0">
                          {t('playlist.subtitlesRowDone')}
                        </span>
                      )}
                    </div>

                    {row.validationError ? (
                      <p role="alert" className="m-0 text-xs text-danger">
                        {describeValidationError(row.validationError)}
                      </p>
                    ) : (
                      <div className="flex flex-col gap-1">
                        <label className="sr-only" htmlFor={`sub-sel-${row.id}`}>
                          {t('playlist.subtitlesSelectTargetAria', { file: row.file.name })}
                        </label>
                        <select
                          id={`sub-sel-${row.id}`}
                          disabled={busy || row.status === 'done'}
                          value={row.targetDocumentId}
                          onChange={(e) => {
                            const val = e.target.value;
                            setRows((prev) =>
                              prev.map((r) =>
                                r.id === row.id
                                  ? { ...r, targetDocumentId: val, status: 'idle', errorMessage: null }
                                  : r
                              )
                            );
                          }}
                          className="min-h-touch w-full px-3 rounded-lg border border-border-strong bg-surface text-sm text-text cursor-pointer disabled:opacity-60"
                        >
                          <option value="">{t('playlist.subtitlesSkipOption')}</option>
                          {mediaSources.map((src, idx) => (
                            <option key={src.documentId} value={src.documentId}>
                              {`${idx + 1}. ${src.title}${
                                src.transcriptStatus === 'ready'
                                  ? ` (${t('playlist.transcriptReadyShort')})`
                                  : ''
                              }`}
                            </option>
                          ))}
                        </select>
                        {row.errorMessage && (
                          <p role="alert" className="m-0 text-xs text-danger">
                            {row.errorMessage}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="px-5 py-3.5 border-t border-divider bg-surface-muted flex items-center justify-end gap-2.5">
            <Dialog.Close asChild>
              <Button type="button" variant="secondary" disabled={busy}>
                {t('reader.close')}
              </Button>
            </Dialog.Close>
            <Button
              type="button"
              variant="primary"
              data-testid="batch-subtitles-submit"
              disabled={busy || actionableRows.length === 0}
              onClick={() => void handleSaveAll()}
            >
              {submitting && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
              <span>
                {t('playlist.subtitlesSaveButton', { count: String(actionableRows.length) })}
              </span>
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export default ProjectBatchSubtitlesModal;
