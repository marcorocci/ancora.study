import Dexie, { type Table } from 'dexie';
import {
  describeHighlightLocation,
  fetchDocumentHighlightsApi,
  fetchDocumentNotesApi,
  type HighlightColor,
  type HighlightItem,
  type HighlightLocator,
  type NoteItem,
  pullSyncDeltaApi,
  pushSyncOperationsApi,
  type SyncOperationPayload,
} from './annotationsApi';
import type { DocumentItem } from './libraryApi';
import type { MediaChapterDto, TranscriptSegmentDto } from './mediaApi';
import {
  DEFAULT_READER_PREFS,
  fetchReaderPrefs,
  fetchReadingPosition,
  normalizeReaderPrefs,
  type ReaderPrefs,
  type ReadingLocator,
  type ReadingPositionPayload,
  saveReaderPrefs,
  saveReadingPosition,
} from './readerApi';
import {
  type CardItem,
  type CardType,
  fetchCardsApi,
  type ReviewQueueDto,
  type ReviewQueueItem,
  type ReviewStatsDto,
  submitReviewApi,
} from './studyApi';

/**
 * Coda di scrittura offline e cache locale in IndexedDB con Dexie (NF-24, NF-25, F-140..F-144):
 * sottolineature, note, posizioni di lettura, flashcard, ripassi e contenuti scaricati
 * sono sempre separati per `userId` (NF-03) e sincronizzati con `/api/v1/sync`.
 */

export interface StoredHighlight extends HighlightItem {
  userId: string;
}

export interface StoredNote extends NoteItem {
  userId: string;
}

export interface StoredCard extends CardItem {
  userId: string;
}

export interface StoredOutboxItem extends SyncOperationPayload {
  seq?: number;
  userId: string;
}

export interface StoredSyncMeta {
  userId: string;
  lastServerTime: string;
  pendingCursor?: string | null;
  pendingServerTime?: string | null;
}

export interface StoredReaderPrefs {
  userId: string;
  prefs: ReaderPrefs;
  updatedAt: string;
}

export interface StoredReadingPosition {
  userId: string;
  documentId: string;
  locator: ReadingLocator | null;
  progress: number;
  updatedAt: string;
}

export type OfflineDocumentStatus = 'downloading' | 'ready' | 'evicted';
export type OfflineStorageBackend = 'opfs' | 'idb';
export type OfflineMediaVariant = 'audio' | 'low';

export interface StoredOfflineDocument {
  userId: string;
  documentId: string;
  document: DocumentItem;
  storageBackend: OfflineStorageBackend;
  fileKey: string;
  coverKey: string | null;
  mimeType: string;
  sizeBytes: number;
  etag: string | null;
  renderVersion: number;
  mediaVariant: OfflineMediaVariant | null;
  transcriptStatus: string;
  transcriptUpdatedAt: string | null;
  downloadedAt: string;
  status: OfflineDocumentStatus;
}

export interface StoredOfflineBlobChunk {
  fileKey: string;
  index: number;
  userId: string;
  documentId: string;
  // ArrayBuffer evita l'errore WebKit/Safari IDB ("Error preparing Blob/File data to be stored in object store");
  // resta compatibile in lettura con eventuali record Blob salvati in precedenza.
  blob: ArrayBuffer | Blob;
}

export interface StoredOfflineTranscript {
  userId: string;
  documentId: string;
  transcriptStatus: string;
  transcriptSource: string | null;
  durationMs: number | null;
  segments: TranscriptSegmentDto[];
  chapters: MediaChapterDto[];
  updatedAt: string;
}

export class AncoraOfflineDb extends Dexie {
  highlights!: Table<StoredHighlight, string>;
  notes!: Table<StoredNote, string>;
  cards!: Table<StoredCard, string>;
  outbox!: Table<StoredOutboxItem, number>;
  syncMeta!: Table<StoredSyncMeta, string>;
  readerPrefs!: Table<StoredReaderPrefs, string>;
  readingPositions!: Table<StoredReadingPosition, [string, string]>;
  offlineDocuments!: Table<StoredOfflineDocument, [string, string]>;
  offlineBlobChunks!: Table<StoredOfflineBlobChunk, [string, number]>;
  offlineTranscripts!: Table<StoredOfflineTranscript, [string, string]>;

  constructor() {
    super('ancora_offline_v1');
    this.version(1).stores({
      highlights: 'id, [userId+documentId], userId, updatedAt',
      notes: 'id, [userId+documentId], userId, updatedAt',
      outbox: '++seq, opId, userId',
      syncMeta: 'userId',
    });
    this.version(2).stores({
      highlights: 'id, [userId+documentId], userId, updatedAt',
      notes: 'id, [userId+documentId], userId, updatedAt',
      cards: 'id, [userId+documentId], userId, due, updatedAt',
      outbox: '++seq, opId, userId',
      syncMeta: 'userId',
    });
    // Migrazione additiva v2 -> v3 (Fase 14A): conserva intatti i 5 store esistenti
    this.version(3).stores({
      highlights: 'id, [userId+documentId], userId, updatedAt',
      notes: 'id, [userId+documentId], userId, updatedAt',
      cards: 'id, [userId+documentId], userId, due, updatedAt',
      outbox: '++seq, opId, userId, [userId+entity+documentId]',
      syncMeta: 'userId',
      readerPrefs: 'userId',
      readingPositions: '[userId+documentId], userId, updatedAt',
      offlineDocuments: '[userId+documentId], userId, status, downloadedAt',
      offlineBlobChunks: '[fileKey+index], fileKey, userId, [userId+documentId]',
      offlineTranscripts: '[userId+documentId], userId, updatedAt',
    });
  }
}

let dbInstance: AncoraOfflineDb | null = null;
const memoryFallbackHighlights = new Map<string, StoredHighlight>();
const memoryFallbackNotes = new Map<string, StoredNote>();
const memoryFallbackCards = new Map<string, StoredCard>();
const memoryFallbackOutbox: StoredOutboxItem[] = [];
const memoryFallbackMeta = new Map<string, StoredSyncMeta>();
const memoryFallbackReaderPrefs = new Map<string, StoredReaderPrefs>();
const memoryFallbackPositions = new Map<string, StoredReadingPosition>();

const MAX_SYNC_PULL_PAGES = 100;

const hasIndexedDb = (): boolean =>
  typeof indexedDB !== 'undefined' && indexedDB !== null;

export function getOfflineDb(): AncoraOfflineDb | null {
  if (!hasIndexedDb()) {
    return null;
  }
  if (!dbInstance) {
    dbInstance = new AncoraOfflineDb();
  }
  return dbInstance;
}

function posMapKey(userId: string, documentId: string): string {
  return `${userId}:${documentId}`;
}

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

type SyncListener = () => void;
const syncListeners = new Set<SyncListener>();

export function subscribeToAnnotationSync(listener: SyncListener): () => void {
  syncListeners.add(listener);
  return () => {
    syncListeners.delete(listener);
  };
}

function notifySyncListeners(): void {
  for (const fn of syncListeners) {
    try {
      fn();
    } catch {
      // Ignora errori dei singoli listener UI
    }
  }
}

export async function putLocalHighlight(item: StoredHighlight): Promise<void> {
  const db = getOfflineDb();
  if (db) {
    if (item.deletedAt) {
      await db.highlights.delete(item.id);
    } else {
      await db.highlights.put(item);
    }
  } else if (item.deletedAt) {
    memoryFallbackHighlights.delete(item.id);
  } else {
    memoryFallbackHighlights.set(item.id, item);
  }
}

export async function putLocalNote(item: StoredNote): Promise<void> {
  const db = getOfflineDb();
  if (db) {
    if (item.deletedAt) {
      await db.notes.delete(item.id);
    } else {
      await db.notes.put(item);
    }
  } else if (item.deletedAt) {
    memoryFallbackNotes.delete(item.id);
  } else {
    memoryFallbackNotes.set(item.id, item);
  }
}

export async function putLocalCard(item: StoredCard): Promise<void> {
  const db = getOfflineDb();
  if (db) {
    if (item.deletedAt) {
      await db.cards.delete(item.id);
    } else {
      await db.cards.put(item);
    }
  } else if (item.deletedAt) {
    memoryFallbackCards.delete(item.id);
  } else {
    memoryFallbackCards.set(item.id, item);
  }
}

export async function cacheCardsLocally(userId: string, cards: CardItem[]): Promise<void> {
  for (const card of cards) {
    await putLocalCard({ ...card, userId });
  }
}

/**
 * Aggiorna la posizione di lettura locale con regola last-write-wins (F-22, F-142).
 * Se esiste già una posizione locale più recente, non viene sovrascritta da una più vecchia.
 */
export async function putLocalReadingPosition(
  userId: string,
  pos: ReadingPositionPayload
): Promise<StoredReadingPosition> {
  const incomingUpdatedAt = pos.updatedAt ?? new Date().toISOString();
  const next: StoredReadingPosition = {
    userId,
    documentId: pos.documentId,
    locator: pos.locator,
    progress: Math.min(1, Math.max(0, Number(pos.progress) || 0)),
    updatedAt: incomingUpdatedAt,
  };

  const db = getOfflineDb();
  if (db) {
    const existing = await db.readingPositions.get([userId, pos.documentId]);
    if (existing && existing.updatedAt > next.updatedAt) {
      return existing;
    }
    await db.readingPositions.put(next);
    // Aggiorna anche la copia snapshot del documento offline se presente
    const offlineDoc = await db.offlineDocuments.get([userId, pos.documentId]);
    if (offlineDoc) {
      await db.offlineDocuments.put({
        ...offlineDoc,
        document: {
          ...offlineDoc.document,
          progress: next.progress,
          readingLocator: next.locator ?? offlineDoc.document.readingLocator,
        },
      });
    }
    return next;
  }

  const key = posMapKey(userId, pos.documentId);
  const existing = memoryFallbackPositions.get(key);
  if (existing && existing.updatedAt > next.updatedAt) {
    return existing;
  }
  memoryFallbackPositions.set(key, next);
  return next;
}

export async function loadLocalReadingPosition(
  userId: string,
  documentId: string
): Promise<ReadingPositionPayload | null> {
  const db = getOfflineDb();
  const stored = db
    ? await db.readingPositions.get([userId, documentId])
    : memoryFallbackPositions.get(posMapKey(userId, documentId));
  if (!stored) {
    return null;
  }
  return {
    documentId: stored.documentId,
    locator: stored.locator,
    progress: stored.progress,
    updatedAt: stored.updatedAt,
  };
}

export async function loadReadingPositionOfflineFirst(
  userId: string,
  documentId: string
): Promise<ReadingPositionPayload> {
  const local = await loadLocalReadingPosition(userId, documentId);
  const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
  if (isOnline) {
    try {
      const pending = await getPendingOutboxCount(userId);
      if (pending > 0) {
        await syncNow(userId);
      }
      const remote = await fetchReadingPosition(documentId);
      if (remote.locator && remote.updatedAt) {
        const merged = await putLocalReadingPosition(userId, remote);
        return {
          documentId: merged.documentId,
          locator: merged.locator,
          progress: merged.progress,
          updatedAt: merged.updatedAt,
        };
      }
      if (local) {
        return local;
      }
      return remote;
    } catch {
      // Fallback locale
    }
  }
  return (
    local ?? {
      documentId,
      locator: null,
      progress: 0,
      updatedAt: null,
    }
  );
}

/**
 * Salva la posizione di lettura offline-first (F-22, F-142):
 * - Aggiorna subito `readingPositions` in locale.
 * - Online invia direttamente `PUT /api/v1/documents/:id/position` (evitando un intero ciclo `/sync`
 *   a ogni cambio pagina e preservando il contratto F-22).
 * - Offline (o se la richiesta fallisce) deduplica l'outbox mantenendo al massimo 1 operazione
 *   `position` per `(userId, documentId)` da inviare a `/api/v1/sync` al ritorno online.
 */
export async function saveReadingPositionOfflineFirst(params: {
  userId: string;
  documentId: string;
  locator: ReadingLocator;
  progress: number;
}): Promise<ReadingPositionPayload> {
  const nowIso = new Date().toISOString();
  const clamped = Math.min(1, Math.max(0, Number(params.progress.toFixed(4))));

  const saved = await putLocalReadingPosition(params.userId, {
    documentId: params.documentId,
    locator: params.locator,
    progress: clamped,
    updatedAt: nowIso,
  });

  // Rimuove eventuali vecchie operazioni `position` per (userId, documentId) (Invariante 7)
  const db = getOfflineDb();
  const clearExistingPositionOutbox = async () => {
    if (db) {
      const existingOps = await db.outbox
        .where('[userId+entity+documentId]')
        .equals([params.userId, 'position', params.documentId])
        .toArray();
      const seqs = existingOps
        .map((o) => o.seq)
        .filter((s): s is number => typeof s === 'number');
      if (seqs.length > 0) {
        await db.outbox.bulkDelete(seqs);
      }
    } else {
      for (let i = memoryFallbackOutbox.length - 1; i >= 0; i--) {
        const o = memoryFallbackOutbox[i];
        if (
          o &&
          o.userId === params.userId &&
          o.entity === 'position' &&
          o.documentId === params.documentId
        ) {
          memoryFallbackOutbox.splice(i, 1);
        }
      }
    }
  };

  const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
  if (isOnline) {
    try {
      const remote = await saveReadingPosition(params.documentId, params.locator, clamped, nowIso);
      await clearExistingPositionOutbox();
      const merged = await putLocalReadingPosition(params.userId, remote);
      return {
        documentId: merged.documentId,
        locator: merged.locator,
        progress: merged.progress,
        updatedAt: merged.updatedAt,
      };
    } catch {
      // Rete caduta durante il salvataggio: ripiega in coda offline deduplicata
    }
  }

  await clearExistingPositionOutbox();
  await enqueueOutbox({
    opId: generateUuid(),
    userId: params.userId,
    entity: 'position',
    action: 'upsert',
    documentId: params.documentId,
    clientUpdatedAt: nowIso,
    payload: {
      locator: params.locator,
      progress: clamped,
    },
  });

  notifySyncListeners();
  return {
    documentId: saved.documentId,
    locator: saved.locator,
    progress: saved.progress,
    updatedAt: saved.updatedAt,
  };
}

export async function putLocalReaderPrefs(userId: string, prefs: ReaderPrefs): Promise<ReaderPrefs> {
  const normalized = normalizeReaderPrefs(prefs);
  const record: StoredReaderPrefs = {
    userId,
    prefs: normalized,
    updatedAt: new Date().toISOString(),
  };
  const db = getOfflineDb();
  if (db) {
    await db.readerPrefs.put(record);
  } else {
    memoryFallbackReaderPrefs.set(userId, record);
  }
  return normalized;
}

export async function loadLocalReaderPrefs(userId: string): Promise<ReaderPrefs | null> {
  const db = getOfflineDb();
  const stored = db
    ? await db.readerPrefs.get(userId)
    : memoryFallbackReaderPrefs.get(userId);
  return stored ? normalizeReaderPrefs(stored.prefs) : null;
}

export async function loadReaderPrefsOfflineFirst(userId: string): Promise<ReaderPrefs> {
  const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
  if (isOnline) {
    try {
      const remote = await fetchReaderPrefs();
      return await putLocalReaderPrefs(userId, remote);
    } catch {
      // Fallback locale
    }
  }
  return (await loadLocalReaderPrefs(userId)) ?? { ...DEFAULT_READER_PREFS };
}

export async function saveReaderPrefsOfflineFirst(
  userId: string,
  prefs: ReaderPrefs
): Promise<ReaderPrefs> {
  const savedLocal = await putLocalReaderPrefs(userId, prefs);
  const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
  if (isOnline) {
    try {
      const remote = await saveReaderPrefs(savedLocal);
      return await putLocalReaderPrefs(userId, remote);
    } catch {
      // Mantiene preferenze locali anche se offline
    }
  }
  return savedLocal;
}

async function enqueueOutbox(op: StoredOutboxItem): Promise<void> {
  const db = getOfflineDb();
  if (db) {
    await db.outbox.add(op);
  } else {
    memoryFallbackOutbox.push({ ...op, seq: Date.now() + Math.random() });
  }
}

export async function getPendingOutboxCount(userId: string): Promise<number> {
  const db = getOfflineDb();
  if (db) {
    return db.outbox.where('userId').equals(userId).count();
  }
  return memoryFallbackOutbox.filter((o) => o.userId === userId).length;
}

const MAX_OUTBOX_FLUSH_ROUNDS = 10;

let activeFlushPromise: Promise<boolean> | null = null;
let activeFlushUserId: string | null = null;

async function drainPendingOutbox(userId: string): Promise<boolean> {
  const db = getOfflineDb();
  let pushedAny = false;

  for (let round = 0; round < MAX_OUTBOX_FLUSH_ROUNDS; round++) {
    const pendingOps = db
      ? await db.outbox.where('userId').equals(userId).sortBy('seq')
      : memoryFallbackOutbox.filter((o) => o.userId === userId);
    if (pendingOps.length === 0) {
      break;
    }

    pushedAny = true;
    const pushRes = await pushSyncOperationsApi(
      pendingOps.map((op) => ({
        opId: op.opId,
        entity: op.entity,
        action: op.action,
        entityId: op.entityId,
        documentId: op.documentId,
        payload: op.payload,
        clientUpdatedAt: op.clientUpdatedAt,
      }))
    );

    const appliedSet = new Set(pushRes.appliedOpIds);
    if (db) {
      const seqsToRemove = pendingOps
        .filter((o) => appliedSet.has(o.opId) && typeof o.seq === 'number')
        .map((o) => o.seq as number);
      if (seqsToRemove.length > 0) {
        await db.outbox.bulkDelete(seqsToRemove);
      }
    } else {
      for (let i = memoryFallbackOutbox.length - 1; i >= 0; i--) {
        const item = memoryFallbackOutbox[i];
        if (item && item.userId === userId && appliedSet.has(item.opId)) {
          memoryFallbackOutbox.splice(i, 1);
        }
      }
    }

    for (const hl of pushRes.highlights ?? []) {
      await putLocalHighlight({ ...hl, userId });
    }
    for (const n of pushRes.notes ?? []) {
      await putLocalNote({ ...n, userId });
    }
    for (const p of pushRes.positions ?? []) {
      await putLocalReadingPosition(userId, p);
    }
    for (const c of pushRes.cards ?? []) {
      await putLocalCard({ ...c, userId });
    }

    if (appliedSet.size === 0) {
      break;
    }
  }

  return pushedAny;
}

/**
 * Svuota la coda offline dell'utente se sono presenti mutazioni pendenti; restituisce `true`
 * solo quando non restano operazioni locali non ancora inviate al server.
 */
export async function ensureOutboxFlushed(userId: string): Promise<boolean> {
  if (!userId) {
    return true;
  }
  const pending = await getPendingOutboxCount(userId);
  if (pending === 0) {
    return true;
  }
  const synced = await syncNow(userId);
  if (!synced) {
    return false;
  }
  return (await getPendingOutboxCount(userId)) === 0;
}

/**
 * Invia la coda offline (`POST /api/v1/sync`) e scarica TUTTE le pagine di novità
 * incrementali (`GET /api/v1/sync?since=&cursor=`) finché `hasMore` è falso (NF-24, NF-25, F-142).
 * Applica sottolineature, note, posizioni di lettura e flashcard.
 */
export async function syncNow(userId: string): Promise<boolean> {
  if (!userId) {
    return false;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  if (activeFlushPromise) {
    const sameUser = activeFlushUserId === userId;
    const prevOk = await activeFlushPromise;
    if (sameUser && (!prevOk || (await getPendingOutboxCount(userId)) === 0)) {
      return prevOk;
    }
    return syncNow(userId);
  }

  activeFlushUserId = userId;
  activeFlushPromise = (async () => {
    try {
      const db = getOfflineDb();
      let hasChanges = await drainPendingOutbox(userId);

      // Pull paginato con cursore composito (F-142): continua finché hasMore === false
      const existingMeta = db
        ? await db.syncMeta.get(userId)
        : memoryFallbackMeta.get(userId);
      const since = existingMeta?.lastServerTime || undefined;
      let cursor = existingMeta?.pendingCursor || undefined;
      let finalServerTime: string | null = null;

      for (let page = 0; page < MAX_SYNC_PULL_PAGES; page++) {
        const delta = await pullSyncDeltaApi(since, cursor);

        const deltaCards = delta.cards ?? [];
        const deltaPositions = delta.positions ?? [];
        if (
          delta.highlights.length > 0 ||
          delta.notes.length > 0 ||
          deltaPositions.length > 0 ||
          deltaCards.length > 0
        ) {
          hasChanges = true;
        }
        for (const hl of delta.highlights) {
          await putLocalHighlight({ ...hl, userId });
        }
        for (const n of delta.notes) {
          await putLocalNote({ ...n, userId });
        }
        for (const p of deltaPositions) {
          await putLocalReadingPosition(userId, p);
        }
        for (const c of deltaCards) {
          await putLocalCard({ ...c, userId });
        }

        if (delta.hasMore && delta.nextCursor) {
          cursor = delta.nextCursor;
          const partialMeta: StoredSyncMeta = {
            userId,
            lastServerTime: existingMeta?.lastServerTime ?? '',
            pendingCursor: cursor,
            pendingServerTime: delta.serverTime,
          };
          if (db) {
            await db.syncMeta.put(partialMeta);
          } else {
            memoryFallbackMeta.set(userId, partialMeta);
          }
        } else {
          finalServerTime = delta.serverTime;
          break;
        }
      }

      if (finalServerTime) {
        const completeMeta: StoredSyncMeta = {
          userId,
          lastServerTime: finalServerTime,
          pendingCursor: null,
          pendingServerTime: null,
        };
        if (db) {
          await db.syncMeta.put(completeMeta);
        } else {
          memoryFallbackMeta.set(userId, completeMeta);
        }
      }

      // Svuota eventuali nuove mutazioni accodate durante il pull delta prima di notificare la UI
      if (await drainPendingOutbox(userId)) {
        hasChanges = true;
      }

      if (hasChanges) {
        notifySyncListeners();
      }
      return true;
    } catch {
      return false;
    } finally {
      activeFlushPromise = null;
      activeFlushUserId = null;
    }
  })();

  return activeFlushPromise;
}

export async function loadHighlightsOfflineFirst(
  userId: string,
  documentId: string,
  color?: HighlightColor
): Promise<HighlightItem[]> {
  const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
  if (isOnline) {
    try {
      const flushed = await ensureOutboxFlushed(userId);
      if (flushed) {
        const remote = await fetchDocumentHighlightsApi(documentId, color);
        if (!color) {
          for (const hl of remote) {
            await putLocalHighlight({ ...hl, userId });
          }
        }
        return remote;
      }
    } catch {
      // Rete assente o caduta: restituisce la copia locale da IndexedDB
    }
  }

  const db = getOfflineDb();
  const local = db
    ? await db.highlights.where('[userId+documentId]').equals([userId, documentId]).toArray()
    : Array.from(memoryFallbackHighlights.values()).filter(
        (h) => h.userId === userId && h.documentId === documentId && !h.deletedAt
      );

  const filtered = color ? local.filter((h) => h.color === color) : local;
  return filtered.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function loadNotesOfflineFirst(
  userId: string,
  documentId: string
): Promise<NoteItem[]> {
  const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
  if (isOnline) {
    try {
      const flushed = await ensureOutboxFlushed(userId);
      if (flushed) {
        const remote = await fetchDocumentNotesApi(documentId);
        for (const n of remote) {
          await putLocalNote({ ...n, userId });
        }
        return remote;
      }
    } catch {
      // Fallback locale IndexedDB
    }
  }

  const db = getOfflineDb();
  const local = db
    ? await db.notes.where('[userId+documentId]').equals([userId, documentId]).toArray()
    : Array.from(memoryFallbackNotes.values()).filter(
        (n) => n.userId === userId && n.documentId === documentId && !n.deletedAt
      );

  return local.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function saveHighlightOfflineFirst(params: {
  userId: string;
  id?: string;
  documentId: string;
  color: HighlightColor;
  locator: HighlightLocator;
  quote: string;
  note?: string | null;
  createdAt?: string;
}): Promise<HighlightItem> {
  const nowIso = new Date().toISOString();
  const entityId = params.id ?? generateUuid();

  const optimistic: StoredHighlight = {
    id: entityId,
    userId: params.userId,
    documentId: params.documentId,
    color: params.color,
    locator: params.locator,
    quote: params.quote.trim(),
    note: params.note && params.note.trim() ? params.note.trim() : null,
    createdAt: params.createdAt ?? nowIso,
    updatedAt: nowIso,
    deletedAt: null,
  };

  await putLocalHighlight(optimistic);
  await enqueueOutbox({
    opId: generateUuid(),
    userId: params.userId,
    entity: 'highlight',
    action: 'upsert',
    entityId,
    documentId: params.documentId,
    clientUpdatedAt: nowIso,
    payload: {
      color: optimistic.color,
      locator: optimistic.locator,
      quote: optimistic.quote,
      note: optimistic.note,
    },
  });

  notifySyncListeners();
  void syncNow(params.userId);
  return optimistic;
}

export async function deleteHighlightOfflineFirst(
  userId: string,
  highlightId: string
): Promise<void> {
  const nowIso = new Date().toISOString();
  const db = getOfflineDb();
  if (db) {
    await db.highlights.delete(highlightId);
  } else {
    memoryFallbackHighlights.delete(highlightId);
  }

  await enqueueOutbox({
    opId: generateUuid(),
    userId,
    entity: 'highlight',
    action: 'delete',
    entityId: highlightId,
    clientUpdatedAt: nowIso,
  });

  notifySyncListeners();
  void syncNow(userId);
}

export async function saveNoteOfflineFirst(params: {
  userId: string;
  id?: string;
  documentId: string;
  body: string;
  createdAt?: string;
}): Promise<NoteItem> {
  const nowIso = new Date().toISOString();
  const entityId = params.id ?? generateUuid();

  const optimistic: StoredNote = {
    id: entityId,
    userId: params.userId,
    documentId: params.documentId,
    body: params.body.trim(),
    createdAt: params.createdAt ?? nowIso,
    updatedAt: nowIso,
    deletedAt: null,
  };

  await putLocalNote(optimistic);
  await enqueueOutbox({
    opId: generateUuid(),
    userId: params.userId,
    entity: 'note',
    action: 'upsert',
    entityId,
    documentId: params.documentId,
    clientUpdatedAt: nowIso,
    payload: { body: optimistic.body },
  });

  notifySyncListeners();
  void syncNow(params.userId);
  return optimistic;
}

export async function deleteNoteOfflineFirst(userId: string, noteId: string): Promise<void> {
  const nowIso = new Date().toISOString();
  const db = getOfflineDb();
  if (db) {
    await db.notes.delete(noteId);
  } else {
    memoryFallbackNotes.delete(noteId);
  }

  await enqueueOutbox({
    opId: generateUuid(),
    userId,
    entity: 'note',
    action: 'delete',
    entityId: noteId,
    clientUpdatedAt: nowIso,
  });

  notifySyncListeners();
  void syncNow(userId);
}

export async function loadCardsOfflineFirst(
  userId: string,
  documentId: string
): Promise<CardItem[]> {
  const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
  if (isOnline) {
    try {
      const flushed = await ensureOutboxFlushed(userId);
      if (flushed) {
        const remote = await fetchCardsApi({ documentId });
        for (const c of remote) {
          await putLocalCard({ ...c, userId });
        }
        return remote;
      }
    } catch {
      // Fallback locale IndexedDB
    }
  }

  const db = getOfflineDb();
  const local = db
    ? await db.cards.where('[userId+documentId]').equals([userId, documentId]).toArray()
    : Array.from(memoryFallbackCards.values()).filter(
        (c) => c.userId === userId && c.documentId === documentId && !c.deletedAt
      );

  return local.sort((a, b) => a.due.localeCompare(b.due));
}

export async function loadLocalCardsForUser(
  userId: string,
  documentId?: string
): Promise<CardItem[]> {
  const db = getOfflineDb();
  const rows = db
    ? documentId
      ? await db.cards.where('[userId+documentId]').equals([userId, documentId]).toArray()
      : await db.cards.where('userId').equals(userId).toArray()
    : Array.from(memoryFallbackCards.values()).filter(
        (c) =>
          c.userId === userId &&
          !c.deletedAt &&
          (!documentId || c.documentId === documentId)
      );
  return rows.filter((c) => !c.deletedAt).sort((a, b) => a.due.localeCompare(b.due));
}

/**
 * Legge solo dalla cache locale (IndexedDB o fallback RAM) carte, note e sottolineature attive
 * di un documento, senza effettuare alcuna richiesta HTTP (usato durante l'apertura del lettore).
 */
export async function peekLocalBookStudyItems(
  userId: string,
  documentId: string
): Promise<{
  cards: CardItem[];
  notes: NoteItem[];
  highlights: HighlightItem[];
}> {
  if (!userId || !documentId) {
    return { cards: [], notes: [], highlights: [] };
  }
  try {
    const db = getOfflineDb();
    if (db) {
      const [rawCards, rawNotes, rawHighlights] = await Promise.all([
        db.cards.where('[userId+documentId]').equals([userId, documentId]).toArray(),
        db.notes.where('[userId+documentId]').equals([userId, documentId]).toArray(),
        db.highlights.where('[userId+documentId]').equals([userId, documentId]).toArray(),
      ]);
      return {
        cards: rawCards.filter((c) => !c.deletedAt),
        notes: rawNotes.filter((n) => !n.deletedAt),
        highlights: rawHighlights.filter((h) => !h.deletedAt),
      };
    }
    return {
      cards: Array.from(memoryFallbackCards.values()).filter(
        (c) => c.userId === userId && c.documentId === documentId && !c.deletedAt
      ),
      notes: Array.from(memoryFallbackNotes.values()).filter(
        (n) => n.userId === userId && n.documentId === documentId && !n.deletedAt
      ),
      highlights: Array.from(memoryFallbackHighlights.values()).filter(
        (h) => h.userId === userId && h.documentId === documentId && !h.deletedAt
      ),
    };
  } catch {
    return { cards: [], notes: [], highlights: [] };
  }
}

/**
 * Calcola le statistiche di ripasso offline dalle carte in IndexedDB (F-142).
 */
export async function buildOfflineReviewStats(
  userId: string,
  nowMs = Date.now()
): Promise<ReviewStatsDto> {
  const allCards = await loadLocalCardsForUser(userId);
  const db = getOfflineDb();
  const offlineDocs = db
    ? await db.offlineDocuments.where('userId').equals(userId).toArray()
    : [];
  const docMetaMap = new Map(offlineDocs.map((d) => [d.documentId, d.document]));

  const nowIso = new Date(nowMs).toISOString();
  const byDocMap = new Map<
    string,
    {
      documentId: string;
      title: string;
      hasCover: boolean;
      renderKind: string;
      dueCards: number;
      totalCards: number;
    }
  >();
  let dueTodayCount = 0;

  for (const card of allCards) {
    const isDue = !card.due || card.due <= nowIso;
    if (isDue) {
      dueTodayCount++;
    }
    const existing = byDocMap.get(card.documentId);
    if (existing) {
      existing.totalCards += 1;
      if (isDue) {
        existing.dueCards += 1;
      }
    } else {
      const meta = docMetaMap.get(card.documentId);
      const inferredKind =
        meta?.renderKind ??
        (card.locator?.kind === 'media'
          ? 'media'
          : card.locator?.kind === 'ebook'
            ? 'ebook'
            : 'pdf');
      byDocMap.set(card.documentId, {
        documentId: card.documentId,
        title: card.documentTitle || meta?.title || 'Documento',
        hasCover: Boolean(meta?.hasCover),
        renderKind: inferredKind,
        dueCards: isDue ? 1 : 0,
        totalCards: 1,
      });
    }
  }

  const byDocument = Array.from(byDocMap.values()).sort((a, b) => b.dueCards - a.dueCards);
  const dueDocumentCount = byDocument.filter((d) => d.dueCards > 0).length;

  return {
    dueTodayCount,
    totalCardsCount: allCards.length,
    estimatedMinutes: dueTodayCount === 0 ? 0 : Math.max(1, Math.ceil(dueTodayCount * 0.4)),
    dueDocumentCount,
    reviewedLast30Days: 0,
    byDocument,
    last30Days: [],
  };
}

/**
 * Costruisce la coda di ripasso FSRS offline alternando le carte tra documenti (F-53, F-142).
 * Gli intervalli mostrati offline sono provvisori; al ritorno online il server ricalcola FSRS
 * con il timestamp reale del ripasso (`ReviewService.applySyncReview`).
 */
export async function buildOfflineReviewQueue(
  userId: string,
  documentId?: string,
  limit = 100,
  nowMs = Date.now()
): Promise<ReviewQueueDto> {
  const cards = await loadLocalCardsForUser(userId, documentId);
  const nowIso = new Date(nowMs).toISOString();
  const dueCards = cards.filter((c) => !c.due || c.due <= nowIso);

  // Interleaving per documento come sul backend
  const buckets = new Map<string, CardItem[]>();
  for (const c of dueCards) {
    const arr = buckets.get(c.documentId) ?? [];
    arr.push(c);
    buckets.set(c.documentId, arr);
  }
  const interleaved: CardItem[] = [];
  const queues = Array.from(buckets.values());
  let idx = 0;
  while (interleaved.length < limit) {
    let added = false;
    for (const q of queues) {
      if (idx < q.length && interleaved.length < limit) {
        interleaved.push(q[idx]!);
        added = true;
      }
    }
    if (!added) {
      break;
    }
    idx++;
  }

  const items: ReviewQueueItem[] = interleaved.map((card) => ({
    card,
    intervals: {
      againSeconds: 60,
      hardSeconds: 360,
      goodSeconds: card.reps > 0 ? Math.max(86400, Math.round((card.scheduledDays || 1) * 86400 * 1.5)) : 86400,
      easySeconds: card.reps > 0 ? Math.max(345600, Math.round((card.scheduledDays || 1) * 86400 * 2.5)) : 345600,
    },
  }));

  return {
    dueTotal: dueCards.length,
    estimatedMinutes: dueCards.length === 0 ? 0 : Math.max(1, Math.ceil(dueCards.length * 0.4)),
    documentCount: buckets.size,
    items,
  };
}

export async function saveCardOfflineFirst(params: {
  userId: string;
  id?: string;
  documentId: string;
  documentTitle?: string;
  highlightId?: string | null;
  type: CardType;
  front: string;
  back: string;
  originQuote?: string | null;
  locator: HighlightLocator;
}): Promise<CardItem> {
  const nowIso = new Date().toISOString();
  const entityId = params.id ?? generateUuid();

  const optimistic: StoredCard = {
    id: entityId,
    userId: params.userId,
    documentId: params.documentId,
    documentTitle: params.documentTitle ?? '',
    highlightId: params.highlightId ?? null,
    type: params.type,
    front: params.front.trim(),
    back: params.back.trim(),
    originQuote: params.originQuote && params.originQuote.trim() ? params.originQuote.trim() : null,
    locator: params.locator,
    locationLabel: describeHighlightLocation(params.locator),
    due: nowIso,
    stability: null,
    difficulty: null,
    step: 0,
    elapsedDays: 0,
    scheduledDays: 0,
    reps: 0,
    lapses: 0,
    state: 'new',
    lastReview: null,
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
  };

  await putLocalCard(optimistic);
  await enqueueOutbox({
    opId: generateUuid(),
    userId: params.userId,
    entity: 'card',
    action: 'upsert',
    entityId,
    documentId: params.documentId,
    clientUpdatedAt: nowIso,
    payload: {
      highlightId: optimistic.highlightId,
      type: optimistic.type,
      front: optimistic.front,
      back: optimistic.back,
      originQuote: optimistic.originQuote,
      locator: optimistic.locator,
    },
  });

  notifySyncListeners();
  void syncNow(params.userId);
  return optimistic;
}

export async function deleteCardOfflineFirst(userId: string, cardId: string): Promise<void> {
  const nowIso = new Date().toISOString();
  const db = getOfflineDb();
  if (db) {
    await db.cards.delete(cardId);
  } else {
    memoryFallbackCards.delete(cardId);
  }

  await enqueueOutbox({
    opId: generateUuid(),
    userId,
    entity: 'card',
    action: 'delete',
    entityId: cardId,
    clientUpdatedAt: nowIso,
  });

  notifySyncListeners();
  void syncNow(userId);
}

/**
 * Invia una risposta FSRS (1..4): online usa direttamente java-fsrs sul backend;
 * senza rete accoda la risposta in IndexedDB per inviarla a `/api/v1/sync` al ritorno online (NF-25).
 */
export async function submitReviewOfflineFirst(params: {
  userId: string;
  card: CardItem;
  rating: 1 | 2 | 3 | 4;
  durationMs: number;
  fallbackIntervalSeconds?: number;
}): Promise<CardItem> {
  const reviewLogId = generateUuid();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;

  if (isOnline) {
    try {
      const res = await submitReviewApi(params.card.id, {
        id: reviewLogId,
        rating: params.rating,
        durationMs: Math.max(0, Math.round(params.durationMs)),
        reviewedAt: nowIso,
      });
      await putLocalCard({ ...res.card, userId: params.userId });
      notifySyncListeners();
      return res.card;
    } catch {
      // Se la connessione cade durante la sessione, salva nella coda offline IndexedDB
    }
  }

  const fallbackSec =
    params.fallbackIntervalSeconds ??
    (params.rating === 1 ? 60 : params.rating === 2 ? 360 : params.rating === 3 ? 86400 : 345600);
  const optimisticDue = new Date(nowMs + fallbackSec * 1000).toISOString();
  const optimisticCard: StoredCard = {
    ...params.card,
    userId: params.userId,
    due: optimisticDue,
    reps: params.card.reps + 1,
    lastReview: nowIso,
    updatedAt: nowIso,
  };

  await putLocalCard(optimisticCard);
  await enqueueOutbox({
    opId: generateUuid(),
    userId: params.userId,
    entity: 'review',
    action: 'submit',
    entityId: params.card.id,
    clientUpdatedAt: nowIso,
    payload: {
      reviewLogId,
      rating: params.rating,
      durationMs: Math.max(0, Math.round(params.durationMs)),
    },
  });

  notifySyncListeners();
  return optimisticCard;
}

let boundAutoSyncUserId: string | null = null;
let cleanupOnlineListener: (() => void) | null = null;

/**
 * Avvia l'ascolto automatico del ritorno della connessione (`online` e ritorno in primo piano)
 * per svuotare la coda offline su IndexedDB (NF-25).
 */
export function startOfflineAutoSync(userId: string | null): () => void {
  if (cleanupOnlineListener) {
    cleanupOnlineListener();
    cleanupOnlineListener = null;
  }
  boundAutoSyncUserId = userId;
  if (!userId || typeof window === 'undefined') {
    return () => {};
  }

  const triggerSync = () => {
    if (boundAutoSyncUserId) {
      void syncNow(boundAutoSyncUserId);
    }
  };

  const onVisibility = () => {
    if (document.visibilityState === 'visible') {
      triggerSync();
    }
  };

  window.addEventListener('online', triggerSync);
  document.addEventListener('visibilitychange', onVisibility);
  triggerSync();

  cleanupOnlineListener = () => {
    window.removeEventListener('online', triggerSync);
    document.removeEventListener('visibilitychange', onVisibility);
  };
  return cleanupOnlineListener;
}

/**
 * Cancella tutti i dati di sincronizzazione per uno specifico utente (usato solo su F-04 Elimina account).
 */
export async function purgeUserSyncData(userId: string): Promise<void> {
  for (const [k, v] of memoryFallbackHighlights.entries()) {
    if (v.userId === userId) memoryFallbackHighlights.delete(k);
  }
  for (const [k, v] of memoryFallbackNotes.entries()) {
    if (v.userId === userId) memoryFallbackNotes.delete(k);
  }
  for (const [k, v] of memoryFallbackCards.entries()) {
    if (v.userId === userId) memoryFallbackCards.delete(k);
  }
  for (let i = memoryFallbackOutbox.length - 1; i >= 0; i--) {
    if (memoryFallbackOutbox[i]?.userId === userId) memoryFallbackOutbox.splice(i, 1);
  }
  memoryFallbackMeta.delete(userId);
  memoryFallbackReaderPrefs.delete(userId);
  for (const [k, v] of memoryFallbackPositions.entries()) {
    if (v.userId === userId) memoryFallbackPositions.delete(k);
  }

  const db = getOfflineDb();
  if (db) {
    await Promise.all([
      db.highlights.where('userId').equals(userId).delete(),
      db.notes.where('userId').equals(userId).delete(),
      db.cards.where('userId').equals(userId).delete(),
      db.outbox.where('userId').equals(userId).delete(),
      db.syncMeta.delete(userId),
      db.readerPrefs.delete(userId),
      db.readingPositions.where('userId').equals(userId).delete(),
    ]);
  }
  notifySyncListeners();
}

export async function clearAllOfflineCachesForTest(): Promise<void> {
  memoryFallbackHighlights.clear();
  memoryFallbackNotes.clear();
  memoryFallbackCards.clear();
  memoryFallbackOutbox.length = 0;
  memoryFallbackMeta.clear();
  memoryFallbackReaderPrefs.clear();
  memoryFallbackPositions.clear();
  const db = getOfflineDb();
  if (db) {
    await Promise.all([
      db.highlights.clear(),
      db.notes.clear(),
      db.cards.clear(),
      db.outbox.clear(),
      db.syncMeta.clear(),
      db.readerPrefs.clear(),
      db.readingPositions.clear(),
      db.offlineDocuments.clear(),
      db.offlineBlobChunks.clear(),
      db.offlineTranscripts.clear(),
    ]);
  }
}
