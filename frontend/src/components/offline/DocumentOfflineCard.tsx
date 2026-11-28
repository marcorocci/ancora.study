import {
  AlertTriangle,
  CheckCircle2,
  CloudOff,
  Download,
  Film,
  Headphones,
  Loader2,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useI18n } from '../../i18n/I18nProvider';
import type { DocumentItem } from '../../lib/libraryApi';
import {
  cancelOfflineDownload,
  canDownloadDocumentOffline,
  downloadDocumentOffline,
  formatOfflineBytes,
  getActiveDownloadProgress,
  getOfflineDocument,
  needsOfflineUpdate,
  type OfflineDownloadProgress,
  OfflineStoreError,
  removeOfflineDocument,
  subscribeToOfflineStore,
} from '../../lib/offlineContentStore';
import type { OfflineMediaVariant, StoredOfflineDocument } from '../../lib/offlineSync';
import { Button } from '../ui/Button';

export interface DocumentOfflineCardProps {
  userId: string;
  doc: DocumentItem;
  isOffline: boolean;
}

/**
 * Scheda «Disponibilità offline» sul dettaglio documento (F-140, F-143).
 * Caricata con React.lazy da DocumentDetailPage così Dexie e offlineContentStore
 * non entrano mai nel bundle iniziale (NF-20).
 */
export function DocumentOfflineCard({ userId, doc, isOffline }: DocumentOfflineCardProps) {
  const { t } = useI18n();
  const [record, setRecord] = useState<StoredOfflineDocument | null>(null);
  const [progress, setProgress] = useState<OfflineDownloadProgress | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);

  const isYouTube =
    doc.mediaSource === 'youtube' || doc.originalFormat?.toLowerCase() === 'youtube';
  const isMediaVideo =
    doc.renderKind === 'media' &&
    !isYouTube &&
    !['mp3', 'm4a', 'wav', 'ogg', 'opus'].includes(doc.originalFormat.toLowerCase());

  const refreshState = useCallback(async () => {
    if (!userId || !doc.id) {
      return;
    }
    const [stored, active] = await Promise.all([
      getOfflineDocument(userId, doc.id),
      Promise.resolve(getActiveDownloadProgress(userId, doc.id)),
    ]);
    setRecord(stored);
    setProgress(active);
  }, [doc.id, userId]);

  useEffect(() => {
    void refreshState();
    return subscribeToOfflineStore(() => {
      void refreshState();
    });
  }, [refreshState]);

  if (doc.status !== 'ready') {
    return null;
  }

  if (isYouTube) {
    return (
      <div
        role="note"
        data-testid="doc-offline-youtube-note"
        aria-label={t('offline.cardTitle')}
        className="w-full basis-full flex items-center gap-2 px-3 py-2.5 rounded-lg bg-surface-muted border border-border text-sm text-text-muted"
      >
        <CloudOff size={16} strokeWidth={2} className="shrink-0" aria-hidden="true" />
        <span>{t('offline.youtubeNote')}</span>
      </div>
    );
  }

  if (!canDownloadDocumentOffline(doc)) {
    return null;
  }

  const startDownload = async (mediaVariant?: OfflineMediaVariant, force = false) => {
    setErrorMsg(null);
    try {
      await downloadDocumentOffline(userId, doc, { mediaVariant, force });
      await refreshState();
    } catch (err) {
      if (err instanceof OfflineStoreError) {
        if (err.code === 'aborted') {
          return;
        }
        if (err.code === 'quota-exceeded') {
          setErrorMsg(t('offline.errorQuota'));
          return;
        }
        if (err.code === 'file-changed') {
          setErrorMsg(t('offline.errorFileChanged'));
          return;
        }
      }
      setErrorMsg(t('offline.errorGeneric'));
    }
  };

  const handleRemove = async () => {
    setRemoving(true);
    setErrorMsg(null);
    try {
      await removeOfflineDocument(userId, doc.id);
      await refreshState();
    } finally {
      setRemoving(false);
    }
  };

  const isReady = record?.status === 'ready';
  const isEvicted = record?.status === 'evicted';
  const updateNeeded = isReady && !isOffline && needsOfflineUpdate(record, doc);

  // Stato idle (non ancora scaricato): nessun pannello/riquadro pesante, solo pulsante pulito nella barra azioni
  if (!isReady && !isEvicted && !progress && !errorMsg) {
    if (isOffline) {
      return null;
    }
    return (
      <>
        <Button
          type="button"
          variant="secondary"
          data-testid="doc-offline-download-btn"
          onClick={() => void startDownload(doc.renderKind === 'media' ? 'audio' : undefined)}
        >
          {isMediaVideo ? (
            <Headphones size={18} strokeWidth={2} aria-hidden="true" />
          ) : (
            <Download size={18} strokeWidth={2} aria-hidden="true" />
          )}
          <span>
            {isMediaVideo ? t('offline.downloadAudioButton') : t('offline.downloadButton')}
          </span>
        </Button>

        {isMediaVideo && doc.hasLowVideo && (
          <Button
            type="button"
            variant="ghost"
            data-testid="doc-offline-download-480p-btn"
            onClick={() => void startDownload('low')}
            className="border border-border-strong"
          >
            <Film size={18} strokeWidth={2} aria-hidden="true" />
            <span>{t('offline.downloadVideo480Button')}</span>
          </Button>
        )}
      </>
    );
  }

  return (
    <section
      data-testid="doc-offline-card"
      aria-label={t('offline.cardTitle')}
      className="w-full basis-full flex flex-col gap-2.5 p-3 rounded-lg bg-surface-muted border border-border"
    >
      {progress ? (
        <div data-testid="doc-offline-progress" className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-text">
            <span className="inline-flex items-center gap-1.5">
              <Loader2 size={15} strokeWidth={2} className="animate-spin text-ink" aria-hidden="true" />
              <span>
                {t('offline.downloadingProgress', {
                  percent: String(progress.percent),
                  loaded: formatOfflineBytes(progress.loadedBytes),
                  total: formatOfflineBytes(progress.totalBytes || progress.loadedBytes),
                })}
              </span>
            </span>
            <Button
              type="button"
              variant="ghost"
              data-testid="doc-offline-cancel-btn"
              onClick={() => cancelOfflineDownload(userId, doc.id)}
              className="text-sm px-2.5"
            >
              <X size={15} strokeWidth={2} aria-hidden="true" />
              <span>{t('offline.cancelDownload')}</span>
            </Button>
          </div>
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress.percent}
            className="h-2 rounded-pill bg-surface overflow-hidden"
          >
            <div
              className="h-full bg-ink-solid transition-all"
              style={{ width: `${progress.percent}%` }}
            />
          </div>
        </div>
      ) : (
        (isReady || isEvicted) && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                {isReady ? (
                  <CheckCircle2
                    size={17}
                    strokeWidth={2}
                    className="text-success shrink-0"
                    aria-hidden="true"
                  />
                ) : (
                  <AlertTriangle
                    size={17}
                    strokeWidth={2}
                    className="text-amber-text shrink-0"
                    aria-hidden="true"
                  />
                )}
                <span className="text-sm font-medium text-text">
                  {isReady
                    ? record.mediaVariant === 'low'
                      ? t('offline.readyVideo480Status', { size: formatOfflineBytes(record.sizeBytes) })
                      : record.mediaVariant === 'audio'
                        ? t('offline.readyAudioOnlyStatus', { size: formatOfflineBytes(record.sizeBytes) })
                        : t('offline.readyStatus', { size: formatOfflineBytes(record.sizeBytes) })
                    : t('offline.evictedTitle')}
                </span>

                {updateNeeded && (
                  <span
                    data-testid="doc-offline-update-badge"
                    className="px-2.5 py-0.5 rounded-pill bg-amber-tint text-amber-text text-xs font-semibold"
                  >
                    {t('offline.updateAvailableBadge')}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {isEvicted && !isOffline && (
                  <>
                    <Button
                      type="button"
                      variant="secondary"
                      data-testid="doc-offline-download-btn"
                      onClick={() =>
                        void startDownload(doc.renderKind === 'media' ? 'audio' : undefined)
                      }
                    >
                      {isMediaVideo ? (
                        <Headphones size={16} strokeWidth={2} aria-hidden="true" />
                      ) : (
                        <Download size={16} strokeWidth={2} aria-hidden="true" />
                      )}
                      <span>
                        {isMediaVideo
                          ? t('offline.downloadAudioButton')
                          : t('offline.downloadButton')}
                      </span>
                    </Button>

                    {isMediaVideo && doc.hasLowVideo && (
                      <Button
                        type="button"
                        variant="ghost"
                        data-testid="doc-offline-download-480p-btn"
                        onClick={() => void startDownload('low')}
                        className="border border-border bg-surface"
                      >
                        <Film size={16} strokeWidth={2} aria-hidden="true" />
                        <span>{t('offline.downloadVideo480Button')}</span>
                      </Button>
                    )}
                  </>
                )}

                {isReady && updateNeeded && (
                  <Button
                    type="button"
                    variant="primary"
                    data-testid="doc-offline-update-btn"
                    onClick={() => void startDownload(record.mediaVariant ?? undefined, true)}
                  >
                    <RefreshCw size={16} strokeWidth={2} aria-hidden="true" />
                    <span>{t('offline.updateButton')}</span>
                  </Button>
                )}

                {isReady &&
                  !isOffline &&
                  isMediaVideo &&
                  doc.hasLowVideo &&
                  record.mediaVariant === 'audio' && (
                    <Button
                      type="button"
                      variant="ghost"
                      data-testid="doc-offline-switch-480p-btn"
                      onClick={() => void startDownload('low', true)}
                      className="border border-border bg-surface"
                    >
                      <Film size={16} strokeWidth={2} aria-hidden="true" />
                      <span>{t('offline.switchToVideo480Button')}</span>
                    </Button>
                  )}

                {isReady && !isOffline && isMediaVideo && record.mediaVariant === 'low' && (
                  <Button
                    type="button"
                    variant="ghost"
                    data-testid="doc-offline-switch-audio-btn"
                    onClick={() => void startDownload('audio', true)}
                    className="border border-border bg-surface"
                  >
                    <Headphones size={16} strokeWidth={2} aria-hidden="true" />
                    <span>{t('offline.switchToAudioOnlyButton')}</span>
                  </Button>
                )}

                <Button
                  type="button"
                  variant="ghost"
                  data-testid="doc-offline-remove-btn"
                  disabled={removing}
                  onClick={() => void handleRemove()}
                  className="text-danger border border-border bg-surface"
                >
                  <Trash2 size={16} strokeWidth={2} aria-hidden="true" />
                  <span>{t('offline.removeButton')}</span>
                </Button>
              </div>
            </div>

            {isEvicted && (
              <p className="m-0 text-sm text-text-muted leading-snug">{t('offline.evictedHint')}</p>
            )}
          </>
        )
      )}

      {errorMsg && (
        <div
          role="alert"
          data-testid="doc-offline-error"
          className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-md bg-danger/10 text-danger text-sm"
        >
          <span>{errorMsg}</span>
          {!isOffline && (
            <Button
              type="button"
              variant="secondary"
              onClick={() =>
                void startDownload(
                  doc.renderKind === 'media' ? (record?.mediaVariant ?? 'audio') : undefined,
                  true
                )
              }
              className="text-xs"
            >
              {t('offline.retryButton')}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

export default DocumentOfflineCard;
