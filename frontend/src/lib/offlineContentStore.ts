import { fetchDocumentHighlightsApi, fetchDocumentNotesApi } from './annotationsApi';
import type { DocumentItem } from './libraryApi';
import {
  fetchMediaChaptersApi,
  fetchSignedMediaVariantApi,
  fetchTranscriptWindowApi,
  type MediaChapterDto,
  type TranscriptSegmentDto,
} from './mediaApi';
import {
  getOfflineDb,
  type OfflineMediaVariant,
  type OfflineStorageBackend,
  purgeUserSyncData,
  putLocalCard,
  putLocalHighlight,
  putLocalNote,
  putLocalReaderPrefs,
  putLocalReadingPosition,
  type StoredOfflineBlobChunk,
  type StoredOfflineDocument,
  type StoredOfflineTranscript,
} from './offlineSync';
import { fetchReaderPrefs, fetchReadingPosition, fetchSignedContentUrl } from './readerApi';
import { fetchCardsApi } from './studyApi';

/**
 * Motore di download e archiviazione locale dei contenuti offline (F-140..F-144, NF-03, NF-05, NF-20).
 *
 * IMPORTANTE (NF-20): questo modulo (e Dexie) NON va mai importato staticamente dalle pagine
 * del bundle iniziale; va sempre caricato con `import('../lib/offlineContentStore')`.
 *
 * Architettura storage:
 * - Preferisce OPFS (`navigator.storage.getDirectory` + `createWritable`) isolato in
 *   `ancora-offline/{userId}/{fileKey}` per streaming su disco a zero picco RAM.
 * - Ripiega automaticamente su blocchi da 2 MB in IndexedDB (`offlineBlobChunks`) sui browser
 *   senza `createWritable` (es. Safari iOS < 26, Firefox privato, JSDOM).
 */

export const OFFLINE_CHUNK_BYTES = 2 * 1024 * 1024; // 2 MB per blocco Range e per chunk IDB
const MIN_FREE_MARGIN_BYTES = 50 * 1024 * 1024; // 50 MB liberi garantiti per outbox e App Shell
const FREE_MARGIN_RATIO = 1.15; // +15% margine di sicurezza
const URL_REFRESH_BUFFER_MS = 45_000; // rinnova l'URL firmato (5 min) 45 s prima della scadenza
const OPFS_ROOT_DIR = 'ancora-offline';
const BROADCAST_CHANNEL_NAME = 'ancora-offline-v1';

export type OfflineErrorCode =
  | 'youtube-not-supported'
  | 'document-not-ready'
  | 'quota-exceeded'
  | 'file-changed'
  | 'integrity-mismatch'
  | 'aborted'
  | 'transcript-failed'
  | 'network-error';

export class OfflineStoreError extends Error {
  readonly code: OfflineErrorCode;

  constructor(code: OfflineErrorCode, message: string) {
    super(message);
    this.name = 'OfflineStoreError';
    this.code = code;
  }
}

export interface OfflineDownloadProgress {
  userId: string;
  documentId: string;
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  mediaVariant: OfflineMediaVariant | null;
}

export interface OfflineStorageEstimate {
  usageBytes: number | null;
  quotaBytes: number | null;
  persisted: boolean | null;
}

export interface OfflineStorageSummary {
  documents: StoredOfflineDocument[];
  totalBytes: number;
  estimate: OfflineStorageEstimate;
}

interface ActiveDownloadEntry {
  userId: string;
  documentId: string;
  abortController: AbortController;
  progress: OfflineDownloadProgress;
  promise: Promise<StoredOfflineDocument>;
}

// Fallback in memoria per ambienti senza IndexedDB (test minimali)
const memoryOfflineDocs = new Map<string, StoredOfflineDocument>();
const memoryOfflineChunks = new Map<string, StoredOfflineBlobChunk[]>();
const memoryOfflineTranscripts = new Map<string, StoredOfflineTranscript>();

const activeDownloads = new Map<string, ActiveDownloadEntry>();
const storeListeners = new Set<() => void>();
const warmedKinds = new Set<string>();
let cachedOpfsWritableSupport: boolean | null = null;
let broadcastChannel: BroadcastChannel | null = null;

function docCompositeKey(userId: string, documentId: string): string {
  return `${userId}:${documentId}`;
}

function makeUniqueFileKey(documentId: string): string {
  const token =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 12)
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return `${documentId}-${token}`;
}

function getBroadcastChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') {
    return null;
  }
  if (!broadcastChannel) {
    try {
      broadcastChannel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      broadcastChannel.onmessage = () => {
        notifyListeners(false);
      };
    } catch {
      broadcastChannel = null;
    }
  }
  return broadcastChannel;
}

function notifyListeners(broadcast = true): void {
  for (const fn of storeListeners) {
    try {
      fn();
    } catch {
      // Ignora errori dei singoli listener UI
    }
  }
  if (broadcast) {
    try {
      getBroadcastChannel()?.postMessage({ type: 'changed', ts: Date.now() });
    } catch {
      // Ignora errori BroadcastChannel
    }
  }
}

export function subscribeToOfflineStore(listener: () => void): () => void {
  getBroadcastChannel();
  storeListeners.add(listener);
  return () => {
    storeListeners.delete(listener);
  };
}

export function getActiveDownloadProgress(
  userId: string,
  documentId: string
): OfflineDownloadProgress | null {
  return activeDownloads.get(docCompositeKey(userId, documentId))?.progress ?? null;
}

export function listActiveDownloadsForUser(userId: string): OfflineDownloadProgress[] {
  const result: OfflineDownloadProgress[] = [];
  for (const entry of activeDownloads.values()) {
    if (entry.userId === userId) {
      result.push(entry.progress);
    }
  }
  return result;
}

export function cancelOfflineDownload(userId: string, documentId: string): void {
  const entry = activeDownloads.get(docCompositeKey(userId, documentId));
  if (entry) {
    entry.abortController.abort();
  }
}

export function canDownloadDocumentOffline(doc: DocumentItem): boolean {
  if (doc.status !== 'ready') {
    return false;
  }
  // Invariante 4 (F-70): mai download di video YouTube
  if (doc.mediaSource === 'youtube' || doc.originalFormat?.toLowerCase() === 'youtube') {
    return false;
  }
  return true;
}

export function needsOfflineUpdate(
  record: StoredOfflineDocument | null | undefined,
  serverDoc: DocumentItem | null | undefined
): boolean {
  if (!record || !serverDoc || record.status !== 'ready') {
    return false;
  }
  const serverRenderVersion = serverDoc.renderVersion ?? 1;
  if (serverRenderVersion > (record.renderVersion ?? 1)) {
    return true;
  }
  if (serverDoc.renderKind === 'media' && serverDoc.transcriptStatus === 'ready') {
    if (record.transcriptStatus !== 'ready') {
      return true;
    }
    if (
      serverDoc.transcriptUpdatedAt &&
      serverDoc.transcriptUpdatedAt !== record.transcriptUpdatedAt
    ) {
      return true;
    }
  }
  return false;
}

export function formatOfflineBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 MB';
  }
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    const mb = bytes / (1024 * 1024);
    return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1).replace(/\.0$/, '')} MB`;
  }
  const gb = bytes / (1024 * 1024 * 1024);
  return `${gb.toFixed(2).replace(/\.?0+$/, '')} GB`;
}

// =============================================================================
// Adapter storage binario: OPFS (createWritable) + fallback blocchi 2 MB in IDB
// =============================================================================

async function getOpfsUserDirectory(
  userId: string,
  create: boolean
): Promise<FileSystemDirectoryHandle | null> {
  if (typeof navigator === 'undefined' || typeof navigator.storage?.getDirectory !== 'function') {
    return null;
  }
  try {
    const root = await navigator.storage.getDirectory();
    const appDir = await root.getDirectoryHandle(OPFS_ROOT_DIR, { create });
    return await appDir.getDirectoryHandle(userId, { create });
  } catch {
    return null;
  }
}

export async function detectOpfsWritableSupport(): Promise<boolean> {
  if (cachedOpfsWritableSupport !== null) {
    return cachedOpfsWritableSupport;
  }
  if (typeof navigator === 'undefined' || typeof navigator.storage?.getDirectory !== 'function') {
    cachedOpfsWritableSupport = false;
    return false;
  }
  try {
    const root = await navigator.storage.getDirectory();
    const probeName = '.ancora-opfs-probe';
    const handle = await root.getFileHandle(probeName, { create: true });
    const supported = typeof handle.createWritable === 'function';
    if (supported) {
      const writable = await handle.createWritable();
      await writable.close();
    }
    try {
      await root.removeEntry(probeName);
    } catch {
      // Ignora eventuale pulizia probe
    }
    cachedOpfsWritableSupport = supported;
    return supported;
  } catch {
    cachedOpfsWritableSupport = false;
    return false;
  }
}

interface BinaryChunkWriter {
  readonly backend: OfflineStorageBackend;
  append(bytes: Uint8Array): Promise<void>;
  commit(): Promise<void>;
  abort(): Promise<void>;
}

async function createBinaryChunkWriter(
  userId: string,
  documentId: string,
  fileKey: string
): Promise<BinaryChunkWriter> {
  const canUseOpfs = await detectOpfsWritableSupport();
  if (canUseOpfs) {
    const userDir = await getOpfsUserDirectory(userId, true);
    if (userDir) {
      try {
        const fileHandle = await userDir.getFileHandle(fileKey, { create: true });
        const writable = await fileHandle.createWritable();
        let closed = false;
        return {
          backend: 'opfs',
          async append(bytes: Uint8Array) {
            try {
              // Copia in ArrayBuffer standard per compatibilità strict TypeScript DOM
              const copy = new Uint8Array(bytes.byteLength);
              copy.set(bytes);
              await writable.write(copy);
            } catch (err) {
              if (isQuotaExceeded(err)) {
                throw new OfflineStoreError('quota-exceeded', 'Spazio esaurito sul dispositivo.');
              }
              throw err;
            }
          },
          async commit() {
            if (!closed) {
              closed = true;
              await writable.close();
            }
          },
          async abort() {
            if (!closed) {
              closed = true;
              try {
                await writable.abort();
              } catch {
                try {
                  await writable.close();
                } catch {
                  // Ignora
                }
              }
            }
            try {
              await userDir.removeEntry(fileKey);
            } catch {
              // Ignora
            }
          },
        };
      } catch {
        // Fallback trasparente su IndexedDB a blocchi se OPFS rifiuta la creazione
      }
    }
  }

  // Ripiego IndexedDB a blocchi da 2 MB (nessun singolo Blob gigante in RAM su Safari < 26;
  // usa ArrayBuffer per compatibilità con WebKit/Safari IDB che rifiuta Blob in contesti effimeri/privati)
  let chunkIndex = 0;
  return {
    backend: 'idb',
    async append(bytes: Uint8Array) {
      const db = getOfflineDb();
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const row: StoredOfflineBlobChunk = {
        fileKey,
        index: chunkIndex++,
        userId,
        documentId,
        blob: copy.buffer,
      };
      try {
        if (db) {
          await db.offlineBlobChunks.put(row);
        } else {
          const list = memoryOfflineChunks.get(fileKey) ?? [];
          list.push(row);
          memoryOfflineChunks.set(fileKey, list);
        }
      } catch (err) {
        if (isQuotaExceeded(err)) {
          throw new OfflineStoreError('quota-exceeded', 'Spazio esaurito sul dispositivo.');
        }
        throw err;
      }
    },
    async commit() {
      // I blocchi sono già persistenti su IndexedDB
    },
    async abort() {
      await deleteBinaryByKey(userId, fileKey, 'idb');
    },
  };
}

async function deleteBinaryByKey(
  userId: string,
  fileKey: string | null | undefined,
  backend: OfflineStorageBackend
): Promise<void> {
  if (!fileKey) {
    return;
  }
  if (backend === 'opfs') {
    const userDir = await getOpfsUserDirectory(userId, false);
    if (userDir) {
      try {
        await userDir.removeEntry(fileKey);
      } catch {
        // Già assente
      }
    }
    return;
  }
  const db = getOfflineDb();
  if (db) {
    await db.offlineBlobChunks.where('fileKey').equals(fileKey).delete();
  } else {
    memoryOfflineChunks.delete(fileKey);
  }
}

async function readBinaryBlobByKey(
  userId: string,
  fileKey: string,
  backend: OfflineStorageBackend,
  mimeType: string
): Promise<Blob | null> {
  if (backend === 'opfs') {
    const userDir = await getOpfsUserDirectory(userId, false);
    if (!userDir) {
      return null;
    }
    try {
      const handle = await userDir.getFileHandle(fileKey, { create: false });
      const file = await handle.getFile();
      return file.size > 0 ? file : null;
    } catch {
      return null;
    }
  }

  const db = getOfflineDb();
  const chunks = db
    ? await db.offlineBlobChunks.where('fileKey').equals(fileKey).sortBy('index')
    : (memoryOfflineChunks.get(fileKey) ?? []).slice().sort((a, b) => a.index - b.index);
  if (chunks.length === 0) {
    return null;
  }
  // `new Blob(chunkBlobs)` compone riferimenti ai blocchi IDB senza copiare tutto in un singolo ArrayBuffer RAM
  const assembled = new Blob(
    chunks.map((c) => c.blob),
    { type: mimeType }
  );
  return assembled.size > 0 ? assembled : null;
}

function isQuotaExceeded(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const e = err as { name?: string; code?: number };
  return (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 ||
    e.code === 1014
  );
}

// =============================================================================
// Stima quota e persistenza storage browser
// =============================================================================

export async function getStorageEstimate(): Promise<OfflineStorageEstimate> {
  if (typeof navigator === 'undefined' || !navigator.storage) {
    return { usageBytes: null, quotaBytes: null, persisted: null };
  }
  let usageBytes: number | null = null;
  let quotaBytes: number | null = null;
  let persisted: boolean | null = null;
  try {
    if (typeof navigator.storage.estimate === 'function') {
      const est = await navigator.storage.estimate();
      usageBytes = typeof est.usage === 'number' ? est.usage : null;
      quotaBytes = typeof est.quota === 'number' ? est.quota : null;
    }
  } catch {
    // Ignora
  }
  try {
    if (typeof navigator.storage.persisted === 'function') {
      persisted = await navigator.storage.persisted();
    }
  } catch {
    // Ignora
  }
  return { usageBytes, quotaBytes, persisted };
}

async function requestPersistenceBestEffort(): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.storage?.persist === 'function') {
      const already =
        typeof navigator.storage.persisted === 'function'
          ? await navigator.storage.persisted()
          : false;
      if (!already) {
        await navigator.storage.persist();
      }
    }
  } catch {
    // Best-effort (es. Firefox può rifiutare o non essere disponibile in test)
  }
}

async function assertEnoughFreeSpace(requiredBytes: number): Promise<void> {
  if (requiredBytes <= 0) {
    return;
  }
  const est = await getStorageEstimate();
  if (est.quotaBytes === null || est.usageBytes === null || est.quotaBytes <= 0) {
    return;
  }
  const available = Math.max(0, est.quotaBytes - est.usageBytes);
  const neededWithMargin = Math.max(
    Math.ceil(requiredBytes * FREE_MARGIN_RATIO),
    requiredBytes + MIN_FREE_MARGIN_BYTES
  );
  if (available < neededWithMargin) {
    throw new OfflineStoreError(
      'quota-exceeded',
      'Spazio libero insufficiente sul dispositivo per scaricare questo contenuto.'
    );
  }
}

// =============================================================================
// Pre-caching dei chunk JS e worker dei lettori (anche dopo nuovi rilasci, F-141)
// =============================================================================

async function warmPdfWorkerAsset(
  pdfReaderModPromise: Promise<typeof import('../readers/pdf/PdfReaderView')>
): Promise<void> {
  try {
    const workerMod = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
    const url = workerMod.default;
    if (typeof url === 'string' && url.length > 0 && typeof fetch === 'function') {
      const res = await fetch(url, { credentials: 'same-origin' });
      const contentType = res.headers?.get?.('content-type') ?? '';
      if (res.ok && contentType.includes('javascript') && typeof res.blob === 'function') {
        const [pdfMod, blob] = await Promise.all([pdfReaderModPromise, res.blob()]);
        if (typeof pdfMod.setOfflinePdfWorkerBlob === 'function') {
          pdfMod.setOfflinePdfWorkerBlob(blob);
        }
      }
    }
  } catch {
    // Best-effort in ambienti test senza asset statici
  }
}

export async function warmReaderChunksForKind(renderKind: string): Promise<boolean> {
  const key = renderKind || 'pdf';
  if (warmedKinds.has(key)) {
    return true;
  }
  const runOnce = async () => {
    const tasks: Array<Promise<unknown>> = [
      import('../pages/ReaderPage'),
      import('../readers/StudioWorkspacePanel'),
      import('../pages/ReviewSessionPage'),
      import('../pages/SearchPage').catch(() => undefined),
      import('../i18n/locales/en.json').catch(() => undefined),
    ];
    if (key === 'pdf') {
      const pdfReaderPromise = import('../readers/pdf/PdfReaderView');
      tasks.push(pdfReaderPromise, warmPdfWorkerAsset(pdfReaderPromise));
    } else if (key === 'ebook') {
      tasks.push(import('../readers/foliate/EbookReaderView'));
    } else if (key === 'media') {
      tasks.push(import('../readers/media/MediaReaderView'));
    }
    await Promise.all(tasks);
  };

  try {
    await runOnce();
    warmedKinds.add(key);
    return true;
  } catch {
    // Un solo retry come da piano Sezione 6
    try {
      await runOnce();
      warmedKinds.add(key);
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Richiamata ad ogni avvio online: se l'utente ha almeno un contenuto offline,
 * rimette in cache in background i chunk della versione attuale dell'app (F-141).
 */
export async function warmReaderChunksIfNeeded(userId: string): Promise<void> {
  const docs = await listOfflineDocuments(userId);
  const readyDocs = docs.filter((d) => d.status === 'ready');
  if (readyDocs.length === 0) {
    return;
  }
  const kinds = new Set(readyDocs.map((d) => d.document.renderKind || 'pdf'));
  await Promise.all(Array.from(kinds).map((k) => warmReaderChunksForKind(k)));
}

// =============================================================================
// Download a blocchi Range + ETag/If-Match + rinnovo URL firmato
// =============================================================================

interface SignedDownloadSource {
  url: string;
  sizeBytes: number;
  etag: string | null;
  expiresAtMs: number;
  mimeType: string;
  resolvedMediaVariant: OfflineMediaVariant | null;
}

async function resolveDownloadSource(
  doc: DocumentItem,
  requestedMediaVariant: OfflineMediaVariant | null
): Promise<SignedDownloadSource> {
  if (doc.renderKind === 'media') {
    const variant = requestedMediaVariant ?? 'audio';
    const res = await fetchSignedMediaVariantApi(doc.id, variant, 'offline');
    const resolvedVariant: OfflineMediaVariant = res.resolvedVariant === 'low' ? 'low' : 'audio';
    return {
      url: res.url,
      sizeBytes: typeof res.sizeBytes === 'number' && res.sizeBytes > 0 ? res.sizeBytes : 0,
      etag: res.etag?.trim() || null,
      expiresAtMs: Date.parse(res.expiresAt) || Date.now() + 240_000,
      mimeType: res.contentType || (resolvedVariant === 'low' ? 'video/mp4' : 'audio/ogg'),
      resolvedMediaVariant: resolvedVariant,
    };
  }

  const res = await fetchSignedContentUrl(doc.id, 'offline');
  const mimeType =
    doc.renderKind === 'pdf'
      ? 'application/pdf'
      : doc.originalFormat === 'cbz'
        ? 'application/vnd.comicbook+zip'
        : doc.originalFormat === 'fb2'
          ? 'application/x-fictionbook+xml'
          : 'application/epub+zip';
  return {
    url: res.url,
    sizeBytes: res.sizeBytes || doc.sizeBytes || 0,
    etag: res.etag?.trim() || null,
    expiresAtMs: Date.parse(res.expiresAt) || Date.now() + 240_000,
    mimeType,
    resolvedMediaVariant: null,
  };
}

function parseTotalSizeFromContentRange(header: string | null): number | null {
  if (!header) {
    return null;
  }
  const slash = header.lastIndexOf('/');
  if (slash < 0) {
    return null;
  }
  const total = Number.parseInt(header.slice(slash + 1).trim(), 10);
  return Number.isFinite(total) && total > 0 ? total : null;
}

async function writeResponseStreamInChunks(
  response: Response,
  writer: BinaryChunkWriter,
  signal: AbortSignal,
  onDeltaBytes: (delta: number) => void
): Promise<number> {
  let written = 0;
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    let bufferParts: Uint8Array[] = [];
    let bufferedBytes = 0;

    const flushBuffer = async () => {
      if (bufferedBytes === 0) {
        return;
      }
      const merged = new Uint8Array(bufferedBytes);
      let pos = 0;
      for (const p of bufferParts) {
        merged.set(p, pos);
        pos += p.byteLength;
      }
      bufferParts = [];
      bufferedBytes = 0;
      await writer.append(merged);
    };

    try {
      while (true) {
        if (signal.aborted) {
          throw new OfflineStoreError('aborted', 'Download annullato.');
        }
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        if (value && value.byteLength > 0) {
          bufferParts.push(value);
          bufferedBytes += value.byteLength;
          written += value.byteLength;
          onDeltaBytes(value.byteLength);
          if (bufferedBytes >= OFFLINE_CHUNK_BYTES) {
            await flushBuffer();
          }
        }
      }
      await flushBuffer();
      return written;
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // Ignora
      }
    }
  }

  const buf = new Uint8Array(await response.arrayBuffer());
  for (let off = 0; off < buf.byteLength; off += OFFLINE_CHUNK_BYTES) {
    if (signal.aborted) {
      throw new OfflineStoreError('aborted', 'Download annullato.');
    }
    const slice = buf.subarray(off, Math.min(buf.byteLength, off + OFFLINE_CHUNK_BYTES));
    await writer.append(slice);
    written += slice.byteLength;
    onDeltaBytes(slice.byteLength);
  }
  return written;
}

async function downloadAllTranscriptAndChapters(
  documentId: string
): Promise<{
  transcriptStatus: string;
  transcriptSource: string | null;
  durationMs: number | null;
  segments: TranscriptSegmentDto[];
  chapters: MediaChapterDto[];
}> {
  const attempt = async () => {
    const allSegments: TranscriptSegmentDto[] = [];
    let fromMs = 0;
    let transcriptStatus = 'none';
    let transcriptSource: string | null = null;
    let durationMs: number | null = null;

    for (let page = 0; page < 40; page++) {
      const win = await fetchTranscriptWindowApi(documentId, fromMs, fromMs + 1_800_000, 600);
      transcriptStatus = win.transcriptStatus;
      transcriptSource = win.transcriptSource;
      if (win.durationMs) {
        durationMs = win.durationMs;
      }
      allSegments.push(...win.segments);
      if (win.nextFromMs === null || win.nextFromMs <= fromMs) {
        break;
      }
      fromMs = win.nextFromMs;
    }

    const chapters = await fetchMediaChaptersApi(documentId).catch(() => [] as MediaChapterDto[]);
    return { transcriptStatus, transcriptSource, durationMs, segments: allSegments, chapters };
  };

  try {
    return await attempt();
  } catch {
    // 1 retry come da piano Sezione 6
    try {
      return await attempt();
    } catch {
      throw new OfflineStoreError(
        'transcript-failed',
        'Impossibile scaricare la trascrizione completa. Riprova.'
      );
    }
  }
}

async function downloadCoverBestEffort(
  userId: string,
  doc: DocumentItem,
  signal: AbortSignal
): Promise<string | null> {
  if (!doc.hasCover) {
    return null;
  }
  try {
    const res = await fetch(`/api/v1/documents/${encodeURIComponent(doc.id)}/cover`, {
      credentials: 'include',
      signal,
    });
    if (!res.ok) {
      return null;
    }
    const bytes = await res.arrayBuffer();
    if (bytes.byteLength <= 0) {
      return null;
    }
    const coverKey = `cover:${userId}:${doc.id}`;
    const db = getOfflineDb();
    const chunkRow: StoredOfflineBlobChunk = {
      fileKey: coverKey,
      index: 0,
      userId,
      documentId: doc.id,
      blob: bytes,
    };
    if (db) {
      await db.offlineBlobChunks.put(chunkRow);
    } else {
      memoryOfflineChunks.set(coverKey, [chunkRow]);
    }
    return coverKey;
  } catch {
    return null;
  }
}

async function prefetchDocumentStudyStateBestEffort(userId: string, doc: DocumentItem): Promise<void> {
  await Promise.allSettled([
    fetchDocumentHighlightsApi(doc.id).then(async (list) => {
      for (const hl of list) {
        await putLocalHighlight({ ...hl, userId });
      }
    }),
    fetchDocumentNotesApi(doc.id).then(async (list) => {
      for (const n of list) {
        await putLocalNote({ ...n, userId });
      }
    }),
    fetchCardsApi({ documentId: doc.id }).then(async (list) => {
      for (const c of list) {
        await putLocalCard({ ...c, userId });
      }
    }),
    fetchReadingPosition(doc.id).then(async (pos) => {
      if (pos.locator) {
        await putLocalReadingPosition(userId, pos);
      }
    }),
    fetchReaderPrefs().then(async (prefs) => {
      await putLocalReaderPrefs(userId, prefs);
    }),
  ]);
}

/**
 * Scarica (o aggiorna) un singolo contenuto sul dispositivo (F-140..F-143).
 * - Deduplica i download paralleli per `(userId, documentId)`.
 * - Verifica ETag / `If-Match` ad ogni blocco da 2 MB e i byte totali a fine download.
 * - Rinnova l'URL firmato 45 s prima della scadenza (5 min, NF-05).
 * - Sostituisce atomicamente solo a verifica completata: se fallisce, la copia precedente resta integra.
 */
export function downloadDocumentOffline(
  userId: string,
  doc: DocumentItem,
  options: { mediaVariant?: OfflineMediaVariant; force?: boolean } = {}
): Promise<StoredOfflineDocument> {
  if (!canDownloadDocumentOffline(doc)) {
    const code: OfflineErrorCode =
      doc.mediaSource === 'youtube' || doc.originalFormat?.toLowerCase() === 'youtube'
        ? 'youtube-not-supported'
        : 'document-not-ready';
    return Promise.reject(
      new OfflineStoreError(
        code,
        code === 'youtube-not-supported'
          ? 'I video YouTube non possono essere scaricati offline.'
          : 'Il contenuto non è ancora pronto per il download offline.'
      )
    );
  }

  const key = docCompositeKey(userId, doc.id);
  const existingActive = activeDownloads.get(key);
  if (existingActive) {
    return existingActive.promise;
  }

  const abortController = new AbortController();
  const requestedVariant: OfflineMediaVariant | null =
    doc.renderKind === 'media' ? (options.mediaVariant ?? 'audio') : null;

  const entry: ActiveDownloadEntry = {
    userId,
    documentId: doc.id,
    abortController,
    progress: {
      userId,
      documentId: doc.id,
      loadedBytes: 0,
      totalBytes: doc.sizeBytes || 0,
      percent: 0,
      mediaVariant: requestedVariant,
    },
    promise: Promise.resolve(null as unknown as StoredOfflineDocument),
  };

  const run = async (): Promise<StoredOfflineDocument> => {
    const previousRecord = await getOfflineDocument(userId, doc.id);

    // No-op se già pronto con stessa versione, stessa variante e senza forzatura
    if (
      !options.force &&
      previousRecord &&
      previousRecord.status === 'ready' &&
      !needsOfflineUpdate(previousRecord, doc) &&
      (doc.renderKind !== 'media' || previousRecord.mediaVariant === requestedVariant)
    ) {
      const stillPresent = await readBinaryBlobByKey(
        userId,
        previousRecord.fileKey,
        previousRecord.storageBackend,
        previousRecord.mimeType
      );
      if (stillPresent) {
        return previousRecord;
      }
    }

    // Chiamato su clic esplicito dell'utente (fire-and-forget: su Firefox `navigator.storage.persist()`
    // apre un prompt nella barra degli indirizzi la cui Promise non si risolve finché l'utente non risponde,
    // quindi `await` bloccherebbe l'avvio del download allo 0%).
    void requestPersistenceBestEffort();

    const executeBinaryPass = async (
      allowRestartOnFileChange: boolean
    ): Promise<{
      fileKey: string;
      backend: OfflineStorageBackend;
      bytesWritten: number;
      etag: string | null;
      mimeType: string;
      resolvedMediaVariant: OfflineMediaVariant | null;
    }> => {
      let source = await resolveDownloadSource(doc, requestedVariant);
      let expectedTotal = source.sizeBytes;
      let expectedEtag = source.etag;

      entry.progress = {
        ...entry.progress,
        loadedBytes: 0,
        totalBytes: expectedTotal,
        percent: 0,
        mediaVariant: source.resolvedMediaVariant,
      };
      notifyListeners(false);

      await assertEnoughFreeSpace(expectedTotal);

      const fileKey = makeUniqueFileKey(doc.id);
      const writer = await createBinaryChunkWriter(userId, doc.id, fileKey);

      let offset = 0;
      let refreshedAfter403 = false;

      try {
        while (true) {
          if (abortController.signal.aborted) {
            throw new OfflineStoreError('aborted', 'Download annullato.');
          }

          // Rinnovo silenzioso 45 s prima della scadenza dell'URL firmato (5 min, NF-05)
          if (Date.now() >= source.expiresAtMs - URL_REFRESH_BUFFER_MS) {
            const renewed = await resolveDownloadSource(doc, requestedVariant);
            if (expectedEtag && renewed.etag && renewed.etag !== expectedEtag) {
              throw new OfflineStoreError('file-changed', 'Il file è cambiato sul server.');
            }
            source = renewed;
            if (!expectedEtag && renewed.etag) {
              expectedEtag = renewed.etag;
            }
          }

          const useRange = expectedTotal > OFFLINE_CHUNK_BYTES;
          const headers: Record<string, string> = {};
          if (useRange) {
            const end = Math.min(expectedTotal - 1, offset + OFFLINE_CHUNK_BYTES - 1);
            headers.Range = `bytes=${offset}-${end}`;
          }
          if (expectedEtag) {
            headers['If-Match'] = expectedEtag;
          }

          let res: Response;
          try {
            res = await fetch(source.url, {
              method: 'GET',
              headers,
              signal: abortController.signal,
            });
          } catch (err) {
            if (abortController.signal.aborted) {
              throw new OfflineStoreError('aborted', 'Download annullato.');
            }
            throw new OfflineStoreError('network-error', 'Connessione interrotta durante il download.');
          }

          if (res.status === 412) {
            throw new OfflineStoreError('file-changed', 'Il file è cambiato sul server.');
          }

          if (res.status === 403 && !refreshedAfter403) {
            refreshedAfter403 = true;
            source = await resolveDownloadSource(doc, requestedVariant);
            continue;
          }

          if (!res.ok && res.status !== 206) {
            throw new OfflineStoreError(
              'network-error',
              `Errore di rete durante il download (HTTP ${res.status}).`
            );
          }

          refreshedAfter403 = false;
          const resEtag = res.headers.get('etag')?.trim() || null;
          if (expectedEtag && resEtag && resEtag !== expectedEtag) {
            throw new OfflineStoreError('file-changed', 'Il file è cambiato sul server.');
          }
          if (!expectedEtag && resEtag) {
            expectedEtag = resEtag;
          }

          const rangeTotal = parseTotalSizeFromContentRange(res.headers.get('content-range'));
          if (rangeTotal !== null) {
            if (expectedTotal > 0 && rangeTotal !== expectedTotal) {
              throw new OfflineStoreError('file-changed', 'Dimensione file cambiata sul server.');
            }
            expectedTotal = rangeTotal;
          } else if (res.status === 200) {
            const contentLen = Number.parseInt(res.headers.get('content-length') ?? '', 10);
            if (Number.isFinite(contentLen) && contentLen > 0) {
              expectedTotal = contentLen;
            }
          }

          const deltaWritten = await writeResponseStreamInChunks(
            res,
            writer,
            abortController.signal,
            (delta) => {
              offset += delta;
              const pct =
                expectedTotal > 0
                  ? Math.min(99, Math.round((offset / expectedTotal) * 100))
                  : 0;
              entry.progress = {
                ...entry.progress,
                loadedBytes: offset,
                totalBytes: expectedTotal || offset,
                percent: pct,
              };
              notifyListeners(false);
            }
          );

          if (res.status === 200 || !useRange) {
            break;
          }
          if (deltaWritten <= 0) {
            break;
          }
          if (expectedTotal > 0 && offset >= expectedTotal) {
            break;
          }
        }

        // Verifica finale dei byte scritti prima di marcare 'ready' (Invariante 1)
        if (offset <= 0 || (expectedTotal > 0 && offset !== expectedTotal)) {
          throw new OfflineStoreError(
            'integrity-mismatch',
            'Il file scaricato è incompleto. Riprova.'
          );
        }

        await writer.commit();
        return {
          fileKey,
          backend: writer.backend,
          bytesWritten: offset,
          etag: expectedEtag,
          mimeType: source.mimeType,
          resolvedMediaVariant: source.resolvedMediaVariant,
        };
      } catch (err) {
        await writer.abort();
        if (
          err instanceof OfflineStoreError &&
          err.code === 'file-changed' &&
          allowRestartOnFileChange &&
          !abortController.signal.aborted
        ) {
          // Riparte una sola volta da capo se il file è cambiato (es. OCR finito a metà download)
          return executeBinaryPass(false);
        }
        throw err;
      }
    };

    const binaryResult = await executeBinaryPass(true);

    try {
      // Scarica la trascrizione completa se il media ha transcriptStatus === 'ready' (obbligatoria)
      if (doc.renderKind === 'media' && doc.transcriptStatus === 'ready') {
        const transcript = await downloadAllTranscriptAndChapters(doc.id);
        const storedTr: StoredOfflineTranscript = {
          userId,
          documentId: doc.id,
          transcriptStatus: transcript.transcriptStatus,
          transcriptSource: transcript.transcriptSource,
          durationMs: transcript.durationMs ?? doc.durationMs ?? null,
          segments: transcript.segments,
          chapters: transcript.chapters,
          updatedAt: doc.transcriptUpdatedAt ?? new Date().toISOString(),
        };
        const db = getOfflineDb();
        if (db) {
          await db.offlineTranscripts.put(storedTr);
        } else {
          memoryOfflineTranscripts.set(key, storedTr);
        }
      }

      // Copertina, annotazioni, carte, posizione e chunk JS dei lettori in parallelo
      const [coverKey] = await Promise.all([
        downloadCoverBestEffort(userId, doc, abortController.signal),
        prefetchDocumentStudyStateBestEffort(userId, doc),
        warmReaderChunksForKind(doc.renderKind),
      ]);

      if (abortController.signal.aborted) {
        throw new OfflineStoreError('aborted', 'Download annullato.');
      }

      const nextRecord: StoredOfflineDocument = {
        userId,
        documentId: doc.id,
        document: { ...doc },
        storageBackend: binaryResult.backend,
        fileKey: binaryResult.fileKey,
        coverKey: coverKey ?? previousRecord?.coverKey ?? null,
        mimeType: binaryResult.mimeType,
        sizeBytes: binaryResult.bytesWritten,
        etag: binaryResult.etag,
        renderVersion: doc.renderVersion ?? 1,
        mediaVariant: binaryResult.resolvedMediaVariant,
        transcriptStatus: doc.transcriptStatus ?? 'none',
        transcriptUpdatedAt: doc.transcriptUpdatedAt ?? null,
        downloadedAt: new Date().toISOString(),
        status: 'ready',
      };

      const db = getOfflineDb();
      if (db) {
        await db.offlineDocuments.put(nextRecord);
      } else {
        memoryOfflineDocs.set(key, nextRecord);
      }

      // Solo dopo il commit riuscito rimuove l'eventuale file binario della versione precedente
      if (previousRecord && previousRecord.fileKey !== nextRecord.fileKey) {
        await deleteBinaryByKey(userId, previousRecord.fileKey, previousRecord.storageBackend);
      }

      entry.progress = {
        ...entry.progress,
        loadedBytes: binaryResult.bytesWritten,
        totalBytes: binaryResult.bytesWritten,
        percent: 100,
      };
      notifyListeners(true);
      return nextRecord;
    } catch (err) {
      // Se fallisce un passaggio dopo il file binario, pulisce il file nuovo lasciando intatto il vecchio
      await deleteBinaryByKey(userId, binaryResult.fileKey, binaryResult.backend);
      throw err;
    }
  };

  entry.promise = run().finally(() => {
    if (activeDownloads.get(key) === entry) {
      activeDownloads.delete(key);
    }
    notifyListeners(false);
  });

  activeDownloads.set(key, entry);
  notifyListeners(false);
  return entry.promise;
}

// =============================================================================
// Lettura, integrità (eviction), rimozione e pulizia
// =============================================================================

export async function getOfflineDocument(
  userId: string,
  documentId: string
): Promise<StoredOfflineDocument | null> {
  const db = getOfflineDb();
  if (db) {
    return (await db.offlineDocuments.get([userId, documentId])) ?? null;
  }
  return memoryOfflineDocs.get(docCompositeKey(userId, documentId)) ?? null;
}

export async function listOfflineDocuments(userId: string): Promise<StoredOfflineDocument[]> {
  const db = getOfflineDb();
  const rows = db
    ? await db.offlineDocuments.where('userId').equals(userId).toArray()
    : Array.from(memoryOfflineDocs.values()).filter((d) => d.userId === userId);
  return rows.sort((a, b) => b.downloadedAt.localeCompare(a.downloadedAt));
}

export async function getOfflineDocumentMap(
  userId: string
): Promise<Map<string, StoredOfflineDocument>> {
  const rows = await listOfflineDocuments(userId);
  const map = new Map<string, StoredOfflineDocument>();
  for (const r of rows) {
    map.set(r.documentId, r);
  }
  return map;
}

/**
 * Legge il file binario locale verificando che il sistema operativo non lo abbia rimosso (eviction).
 * Se mancante, aggiorna lo stato a `'evicted'` e restituisce `{ status: 'evicted', blob: null }`.
 */
export async function resolveOfflineBinary(
  userId: string,
  documentId: string
): Promise<
  | { status: 'missing'; record: null; blob: null }
  | { status: 'evicted'; record: StoredOfflineDocument; blob: null }
  | { status: 'ready'; record: StoredOfflineDocument; blob: Blob }
> {
  const record = await getOfflineDocument(userId, documentId);
  if (!record) {
    return { status: 'missing', record: null, blob: null };
  }
  if (record.status !== 'ready') {
    return { status: 'evicted', record, blob: null };
  }
  const blob = await readBinaryBlobByKey(
    userId,
    record.fileKey,
    record.storageBackend,
    record.mimeType
  );
  if (!blob) {
    const evicted: StoredOfflineDocument = { ...record, status: 'evicted' };
    const db = getOfflineDb();
    if (db) {
      await db.offlineDocuments.put(evicted);
    } else {
      memoryOfflineDocs.set(docCompositeKey(userId, documentId), evicted);
    }
    notifyListeners(true);
    return { status: 'evicted', record: evicted, blob: null };
  }
  return { status: 'ready', record, blob };
}

export async function loadOfflineCoverBlob(
  userId: string,
  documentId: string
): Promise<Blob | null> {
  const record = await getOfflineDocument(userId, documentId);
  if (!record?.coverKey) {
    return null;
  }
  return readBinaryBlobByKey(userId, record.coverKey, 'idb', 'image/webp');
}

export async function loadOfflineTranscript(
  userId: string,
  documentId: string
): Promise<StoredOfflineTranscript | null> {
  const db = getOfflineDb();
  if (db) {
    return (await db.offlineTranscripts.get([userId, documentId])) ?? null;
  }
  return memoryOfflineTranscripts.get(docCompositeKey(userId, documentId)) ?? null;
}

export async function removeOfflineDocument(userId: string, documentId: string): Promise<void> {
  cancelOfflineDownload(userId, documentId);
  const record = await getOfflineDocument(userId, documentId);
  const key = docCompositeKey(userId, documentId);

  if (record) {
    await deleteBinaryByKey(userId, record.fileKey, record.storageBackend);
    if (record.coverKey) {
      await deleteBinaryByKey(userId, record.coverKey, 'idb');
    }
  }

  const db = getOfflineDb();
  if (db) {
    await Promise.all([
      db.offlineDocuments.delete([userId, documentId]),
      db.offlineTranscripts.delete([userId, documentId]),
      db.offlineBlobChunks.where('[userId+documentId]').equals([userId, documentId]).delete(),
    ]);
  } else {
    memoryOfflineDocs.delete(key);
    memoryOfflineTranscripts.delete(key);
  }
  notifyListeners(true);
}

/**
 * Rimuove tutti i file scaricati offline dell'utente (conserva la coda sync outbox).
 */
export async function removeAllOfflineDocuments(userId: string): Promise<void> {
  const docs = await listOfflineDocuments(userId);
  for (const d of docs) {
    await removeOfflineDocument(userId, d.documentId);
  }
  // Rimuove eventuali residui nella directory OPFS dell'utente
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.storage?.getDirectory === 'function') {
      const root = await navigator.storage.getDirectory();
      const appDir = await root.getDirectoryHandle(OPFS_ROOT_DIR, { create: false });
      await appDir.removeEntry(userId, { recursive: true });
    }
  } catch {
    // Directory già assente
  }
  notifyListeners(true);
}

/**
 * Pulizia totale su eliminazione account (F-04): rimuove file scaricati, directory OPFS e dati sync.
 */
export async function purgeAllOfflineDataForUser(userId: string): Promise<void> {
  await removeAllOfflineDocuments(userId);
  await purgeUserSyncData(userId);
}

export async function getOfflineStorageSummary(userId: string): Promise<OfflineStorageSummary> {
  const [documents, estimate] = await Promise.all([
    listOfflineDocuments(userId),
    getStorageEstimate(),
  ]);
  const totalBytes = documents
    .filter((d) => d.status === 'ready')
    .reduce((acc, d) => acc + (d.sizeBytes || 0), 0);
  return { documents, totalBytes, estimate };
}

export function resetOfflineStoreMemoryForTest(): void {
  for (const entry of activeDownloads.values()) {
    entry.abortController.abort();
  }
  activeDownloads.clear();
  memoryOfflineDocs.clear();
  memoryOfflineChunks.clear();
  memoryOfflineTranscripts.clear();
  warmedKinds.clear();
  cachedOpfsWritableSupport = null;
}
