import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, FileUp, Loader2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { Button } from '../components/ui/Button';
import { useI18n } from '../i18n/I18nProvider';
import { ApiError } from '../lib/api';
import { LIBRARY_QUERY_KEY } from '../lib/libraryApi';
import {
  addYouTubeVideoApi,
  classifyYouTubeUrl,
  importDirectMediaUrlApi,
} from '../lib/mediaApi';
import { uploadFileMultipart } from '../lib/multipartUpload';

interface StoredShareItem {
  fileRecord?: {
    name: string;
    type: string;
    lastModified?: number;
    bytes: ArrayBuffer;
  } | null;
  title?: string;
  text?: string;
  url?: string;
  receivedAt?: number;
}

const SHARE_DB_NAME = 'ancora-share-target';
const SHARE_STORE_NAME = 'shared_items';

function readAndClearLatestSharedItem(): Promise<StoredShareItem | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const openReq = indexedDB.open(SHARE_DB_NAME, 1);
    openReq.onupgradeneeded = () => {
      const db = openReq.result;
      if (!db.objectStoreNames.contains(SHARE_STORE_NAME)) {
        db.createObjectStore(SHARE_STORE_NAME);
      }
    };
    openReq.onerror = () => resolve(null);
    openReq.onsuccess = () => {
      const db = openReq.result;
      if (!db.objectStoreNames.contains(SHARE_STORE_NAME)) {
        db.close();
        resolve(null);
        return;
      }
      const tx = db.transaction(SHARE_STORE_NAME, 'readwrite');
      const store = tx.objectStore(SHARE_STORE_NAME);
      const getReq = store.get('latest');
      getReq.onsuccess = () => {
        const val = (getReq.result as StoredShareItem | undefined) ?? null;
        store.delete('latest');
        tx.oncomplete = () => {
          db.close();
          resolve(val);
        };
      };
      getReq.onerror = () => {
        db.close();
        resolve(null);
      };
    };
  });
}

function extractFirstHttpUrl(raw: string): string | null {
  const match = raw.match(/https?:\/\/\S+/i);
  return match ? match[0] : null;
}

/**
 * Pagina di atterraggio del Web Share Target Android (F-61):
 * preleva il file condiviso salvato in IndexedDB dal Service Worker /sw.js
 * e lo carica direttamente in Libreria tramite upload multipart S3.
 */
export default function ShareTargetPage() {
  const { t } = useI18n();
  const { user, logout } = useAuth();
  const isGuest = Boolean(user?.isGuest);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();

  const startedRef = useRef(false);
  const [percent, setPercent] = useState(0);
  const [sharedFilename, setSharedFilename] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [completedDocId, setCompletedDocId] = useState<string | null>(null);

  useEffect(() => {
    if (isGuest || startedRef.current) {
      return;
    }
    startedRef.current = true;

    const run = async () => {
      try {
        const stored = await readAndClearLatestSharedItem();

        if (stored?.fileRecord && stored.fileRecord.bytes.byteLength > 0) {
          const file = new File([stored.fileRecord.bytes], stored.fileRecord.name, {
            type: stored.fileRecord.type || 'application/pdf',
            lastModified: stored.fileRecord.lastModified ?? Date.now(),
          });
          setSharedFilename(file.name);
          const doc = await uploadFileMultipart(file, {
            onProgress: (p) => setPercent(p.percent),
          });
          await queryClient.invalidateQueries({ queryKey: [LIBRARY_QUERY_KEY] });
          setCompletedDocId(doc.id);
          navigate(`/documents/${encodeURIComponent(doc.id)}`, { replace: true });
          return;
        }

        const candidateUrl =
          stored?.url ||
          searchParams.get('url') ||
          extractFirstHttpUrl(stored?.text || searchParams.get('text') || '');

        if (candidateUrl) {
          setSharedFilename(candidateUrl);
          const ytKind = classifyYouTubeUrl(candidateUrl);
          if (ytKind.kind === 'playlist_only' || ytKind.kind === 'video_and_playlist') {
            navigate(`/library?playlistUrl=${encodeURIComponent(candidateUrl)}`, { replace: true });
            return;
          }
          if (ytKind.kind === 'unsupported_special_playlist') {
            setErrorMessage(t('playlist.errorSpecialList'));
            return;
          }
          const doc =
            ytKind.kind === 'single_video'
              ? await addYouTubeVideoApi(candidateUrl)
              : await importDirectMediaUrlApi({
                  url: candidateUrl,
                  title: stored?.title || searchParams.get('title') || undefined,
                });
          await queryClient.invalidateQueries({ queryKey: [LIBRARY_QUERY_KEY] });
          setCompletedDocId(doc.id);
          navigate(`/documents/${encodeURIComponent(doc.id)}`, { replace: true });
          return;
        }

        navigate('/library', { replace: true });
      } catch (err) {
        setErrorMessage(err instanceof ApiError ? err.message : t('states.errorDefault'));
      }
    };

    void run();
  }, [isGuest, navigate, queryClient, searchParams, t]);

  if (isGuest) {
    return (
      <main
        data-testid="share-guest-blocked"
        className="min-h-screen bg-paper text-text flex items-center justify-center p-6"
      >
        <section className="w-full max-w-[460px] p-6 rounded-xl bg-surface border border-border flex flex-col gap-3">
          <h1 className="m-0 font-reading text-2xl font-semibold text-text">
            {t('demo.shareBlockedTitle')}
          </h1>
          <p className="m-0 text-base text-text-muted leading-relaxed">
            {t('demo.shareBlockedDesc')}
          </p>
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <Button
              type="button"
              variant="primary"
              data-testid="share-guest-register-cta"
              onClick={() => void logout({ redirectTo: '/register' })}
            >
              {t('demo.createFreeAccountButton')}
            </Button>
            <Button variant="secondary" asChild>
              <Link to="/library" className="no-underline">
                {t('demo.goToLibraryButton')}
              </Link>
            </Button>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main
      data-testid="share-target-page"
      className="min-h-screen bg-paper text-text flex items-center justify-center p-6"
    >
      <section className="w-full max-w-[420px] bg-surface border border-border rounded-xl p-6 shadow-card flex flex-col items-center text-center gap-4">
        {errorMessage ? (
          <>
            <FileUp size={28} strokeWidth={2} className="text-danger" aria-hidden="true" />
            <h1 className="m-0 text-xl font-bold text-text">{t('shareTarget.errorTitle')}</h1>
            <p role="alert" className="m-0 text-sm text-danger leading-relaxed">
              {errorMessage}
            </p>
            <Button asChild variant="primary">
              <Link to="/library" className="no-underline">
                {t('shareTarget.backToLibrary')}
              </Link>
            </Button>
          </>
        ) : completedDocId ? (
          <>
            <CheckCircle2 size={28} strokeWidth={2} className="text-success" aria-hidden="true" />
            <h1 className="m-0 text-xl font-bold text-text">{t('shareTarget.doneTitle')}</h1>
          </>
        ) : (
          <>
            <Loader2 size={28} strokeWidth={2} className="text-ink animate-spin" aria-hidden="true" />
            <h1 className="m-0 text-xl font-bold text-text">{t('shareTarget.uploadingTitle')}</h1>
            {sharedFilename && (
              <p className="m-0 text-sm text-text-muted break-all">{sharedFilename}</p>
            )}
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              aria-label={t('shareTarget.uploadingTitle')}
              className="w-full h-2 rounded-pill bg-surface-muted overflow-hidden"
            >
              <div className="h-full bg-ink-solid" style={{ width: `${percent}%` }} />
            </div>
          </>
        )}
      </section>
    </main>
  );
}
