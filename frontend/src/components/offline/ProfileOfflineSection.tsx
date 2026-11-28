import { AlertTriangle, HardDrive, RefreshCw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useI18n } from '../../i18n/I18nProvider';
import {
  formatOfflineBytes,
  getOfflineStorageSummary,
  type OfflineStorageSummary,
  removeAllOfflineDocuments,
  removeOfflineDocument,
  subscribeToOfflineStore,
} from '../../lib/offlineContentStore';
import { isOfflineNow } from '../../lib/offlineSession';
import {
  getPendingOutboxCount,
  subscribeToAnnotationSync,
  syncNow,
} from '../../lib/offlineSync';
import { Button } from '../ui/Button';

export interface ProfileOfflineSectionProps {
  userId: string;
}

/**
 * Sezione «Spazio offline sul dispositivo» in /profile (F-143, F-144).
 * Caricata con React.lazy così Dexie resta fuori dal bundle iniziale (NF-20).
 */
export function ProfileOfflineSection({ userId }: ProfileOfflineSectionProps) {
  const { t } = useI18n();
  const [summary, setSummary] = useState<OfflineStorageSummary>({
    documents: [],
    totalBytes: 0,
    estimate: { usageBytes: null, quotaBytes: null, persisted: null },
  });
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [removingAll, setRemovingAll] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const reload = useCallback(async () => {
    if (!userId) {
      return;
    }
    const [nextSummary, outboxCount] = await Promise.all([
      getOfflineStorageSummary(userId),
      getPendingOutboxCount(userId),
    ]);
    setSummary(nextSummary);
    setPendingSyncCount(outboxCount);
  }, [userId]);

  useEffect(() => {
    void reload();
    const unsubStore = subscribeToOfflineStore(() => void reload());
    const unsubSync = subscribeToAnnotationSync(() => void reload());
    return () => {
      unsubStore();
      unsubSync();
    };
  }, [reload]);

  const handleRemoveOne = async (documentId: string) => {
    setBusyId(documentId);
    try {
      await removeOfflineDocument(userId, documentId);
      await reload();
    } finally {
      setBusyId(null);
    }
  };

  const handleRemoveAll = async () => {
    setRemovingAll(true);
    try {
      await removeAllOfflineDocuments(userId);
      setConfirmClearAll(false);
      await reload();
    } finally {
      setRemovingAll(false);
    }
  };

  const handleSyncNow = async () => {
    setSyncing(true);
    try {
      await syncNow(userId);
      await reload();
    } finally {
      setSyncing(false);
    }
  };

  const readyCount = summary.documents.filter((d) => d.status === 'ready').length;
  const offline = isOfflineNow();

  return (
    <section
      data-testid="profile-offline-section"
      aria-label={t('offline.profileSectionHeading')}
      className="p-4 bg-surface border border-border rounded-lg flex flex-col gap-3"
    >
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <HardDrive size={18} strokeWidth={2} className="text-ink shrink-0" aria-hidden="true" />
          <h2 className="m-0 text-base font-semibold text-text">
            {t('offline.profileSectionHeading')}
          </h2>
        </div>
        <span data-testid="profile-offline-total" className="text-sm text-text-muted">
          {t('offline.profileUsedSummary', {
            count: String(readyCount),
            size: formatOfflineBytes(summary.totalBytes),
          })}
        </span>
      </div>

      {summary.estimate.usageBytes !== null && summary.estimate.quotaBytes !== null && (
        <p className="m-0 text-xs text-text-muted">
          {t('offline.profileDeviceQuota', {
            used: formatOfflineBytes(summary.estimate.usageBytes),
            quota: formatOfflineBytes(summary.estimate.quotaBytes),
          })}
        </p>
      )}

      {summary.documents.length === 0 ? (
        <p className="m-0 text-sm text-text-muted">{t('offline.profileEmpty')}</p>
      ) : (
        <ul className="m-0 p-0 list-none flex flex-col divide-y divide-divider border border-border rounded-md">
          {summary.documents.map((item) => (
            <li
              key={item.documentId}
              data-testid={`profile-offline-item-${item.documentId}`}
              className="flex items-center justify-between gap-2.5 px-3 py-1.5"
            >
              <Link
                to={`/read/${encodeURIComponent(item.documentId)}`}
                className="min-h-touch flex-grow min-w-0 flex flex-col justify-center gap-0.5 py-1 text-text hover:text-ink no-underline"
              >
                <span className="text-base-sm font-medium truncate">{item.document.title}</span>
                <span className="text-xs text-text-muted flex items-center gap-1.5">
                  <span>{item.document.originalFormat.toUpperCase()}</span>
                  {item.mediaVariant === 'audio' && <span>· Audio Opus</span>}
                  {item.mediaVariant === 'low' && <span>· Video 480p</span>}
                  <span>· {formatOfflineBytes(item.sizeBytes)}</span>
                  {item.status === 'evicted' && (
                    <span className="inline-flex items-center gap-1 text-amber-text font-semibold">
                      <AlertTriangle size={12} aria-hidden="true" />
                      {t('offline.evictedTitle')}
                    </span>
                  )}
                </span>
              </Link>
              <Button
                type="button"
                variant="ghost"
                iconOnly
                data-testid={`profile-offline-remove-${item.documentId}`}
                aria-label={t('offline.profileRemoveOneAria', { title: item.document.title })}
                disabled={busyId === item.documentId}
                onClick={() => void handleRemoveOne(item.documentId)}
              >
                <Trash2 size={17} strokeWidth={2} className="text-danger" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}

      {summary.documents.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {confirmClearAll ? (
            <div className="w-full p-3 rounded-md bg-surface-muted border border-border flex flex-col gap-2">
              <p className="m-0 text-sm text-text">{t('offline.profileRemoveAllConfirm')}</p>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="danger"
                  data-testid="profile-offline-confirm-clear-all"
                  disabled={removingAll}
                  onClick={() => void handleRemoveAll()}
                  className="text-sm"
                >
                  {t('offline.profileRemoveAll')}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setConfirmClearAll(false)}
                  className="text-sm"
                >
                  {t('offline.cancelDownload')}
                </Button>
              </div>
            </div>
          ) : (
            <Button
              type="button"
              variant="secondary"
              data-testid="profile-offline-clear-all-btn"
              onClick={() => setConfirmClearAll(true)}
              className="text-sm"
            >
              <Trash2 size={15} strokeWidth={2} aria-hidden="true" />
              <span>{t('offline.profileRemoveAll')}</span>
            </Button>
          )}
        </div>
      )}

      <div className="pt-2 border-t border-divider flex flex-wrap items-center justify-between gap-2 text-sm">
        <span data-testid="profile-offline-sync-status" className="text-text-muted">
          {pendingSyncCount > 0
            ? t('offline.profilePendingSync', { count: String(pendingSyncCount) })
            : t('offline.profileSyncedClean')}
        </span>
        {pendingSyncCount > 0 && !offline && (
          <Button
            type="button"
            variant="secondary"
            data-testid="profile-offline-sync-now-btn"
            disabled={syncing}
            onClick={() => void handleSyncNow()}
            className="text-xs"
          >
            <RefreshCw
              size={14}
              strokeWidth={2}
              className={syncing ? 'animate-spin' : ''}
              aria-hidden="true"
            />
            <span>{t('offline.profileSyncNow')}</span>
          </Button>
        )}
      </div>

      {summary.estimate.persisted === false && readyCount > 0 && (
        <p className="m-0 text-xs text-amber-text bg-amber-tint px-3 py-2 rounded-md">
          {t('offline.profileIosTip')}
        </p>
      )}

      <p className="m-0 text-xs text-text-muted leading-snug">
        {t('offline.profilePrivacyNote')}
      </p>
    </section>
  );
}

export default ProfileOfflineSection;
