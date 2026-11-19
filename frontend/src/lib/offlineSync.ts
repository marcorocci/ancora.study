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
import {
  type CardItem,
  type CardType,
  fetchCardsApi,
  submitReviewApi,
} from './studyApi';

/**
 * Coda di scrittura offline e cache locale in IndexedDB con Dexie (NF-24, NF-25):
 * sottolineature, note, flashcard e ripassi fatti senza rete vengono salvati subito
 * in IndexedDB e inviati in blocco a `/api/v1/sync` appena torna la connessione.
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
}

class AncoraOfflineDb extends Dexie {
  highlights!: Table<StoredHighlight, string>;
  notes!: Table<StoredNote, string>;
  cards!: Table<StoredCard, string>;
  outbox!: Table<StoredOutboxItem, number>;
  syncMeta!: Table<StoredSyncMeta, string>;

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
  }
}

let dbInstance: AncoraOfflineDb | null = null;
const memoryFallbackHighlights = new Map<string, StoredHighlight>();
const memoryFallbackNotes = new Map<string, StoredNote>();
const memoryFallbackCards = new Map<string, StoredCard>();
const memoryFallbackOutbox: StoredOutboxItem[] = [];
const memoryFallbackMeta = new Map<string, string>();

const hasIndexedDb = (): boolean =>
  typeof indexedDB !== 'undefined' && indexedDB !== null;

function getDb(): AncoraOfflineDb | null {
  if (!hasIndexedDb()) {
    return null;
  }
  if (!dbInstance) {
    dbInstance = new AncoraOfflineDb();
  }
  return dbInstance;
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

async function putLocalHighlight(item: StoredHighlight): Promise<void> {
  const db = getDb();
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

async function putLocalNote(item: StoredNote): Promise<void> {
  const db = getDb();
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

async function putLocalCard(item: StoredCard): Promise<void> {
  const db = getDb();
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

async function enqueueOutbox(op: StoredOutboxItem): Promise<void> {
  const db = getDb();
  if (db) {
    await db.outbox.add(op);
  } else {
    memoryFallbackOutbox.push({ ...op, seq: Date.now() + Math.random() });
  }
}

export async function getPendingOutboxCount(userId: string): Promise<number> {
  const db = getDb();
  if (db) {
    return db.outbox.where('userId').equals(userId).count();
  }
  return memoryFallbackOutbox.filter((o) => o.userId === userId).length;
}

let activeFlushPromise: Promise<boolean> | null = null;

/**
 * Invia la coda offline (`POST /api/v1/sync`) e scarica le novità incrementali (`GET /api/v1/sync?since=`).
 */
export async function syncNow(userId: string): Promise<boolean> {
  if (!userId) {
    return false;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  if (activeFlushPromise) {
    return activeFlushPromise;
  }

  activeFlushPromise = (async () => {
    try {
      const db = getDb();
      const pendingOps = db
        ? await db.outbox.where('userId').equals(userId).sortBy('seq')
        : memoryFallbackOutbox.filter((o) => o.userId === userId);

      let hasChanges = false;

      if (pendingOps.length > 0) {
        hasChanges = true;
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

        for (const hl of pushRes.highlights) {
          await putLocalHighlight({ ...hl, userId });
        }
        for (const n of pushRes.notes) {
          await putLocalNote({ ...n, userId });
        }
        for (const c of pushRes.cards ?? []) {
          await putLocalCard({ ...c, userId });
        }
      }

      // Sincronizzazione incrementale leggera (< 1 KB se non ci sono novità, NF-24)
      const since = db
        ? (await db.syncMeta.get(userId))?.lastServerTime
        : memoryFallbackMeta.get(userId);
      const delta = await pullSyncDeltaApi(since);

      const deltaCards = delta.cards ?? [];
      if (delta.highlights.length > 0 || delta.notes.length > 0 || deltaCards.length > 0) {
        hasChanges = true;
      }
      for (const hl of delta.highlights) {
        await putLocalHighlight({ ...hl, userId });
      }
      for (const n of delta.notes) {
        await putLocalNote({ ...n, userId });
      }
      for (const c of deltaCards) {
        await putLocalCard({ ...c, userId });
      }

      if (db) {
        await db.syncMeta.put({ userId, lastServerTime: delta.serverTime });
      } else {
        memoryFallbackMeta.set(userId, delta.serverTime);
      }

      if (hasChanges) {
        notifySyncListeners();
      }
      return true;
    } catch {
      return false;
    } finally {
      activeFlushPromise = null;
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
      const pending = await getPendingOutboxCount(userId);
      if (pending > 0) {
        await syncNow(userId);
      }
      const remote = await fetchDocumentHighlightsApi(documentId, color);
      if (!color) {
        for (const hl of remote) {
          await putLocalHighlight({ ...hl, userId });
        }
      }
      return remote;
    } catch {
      // Rete assente o caduta: restituisce la copia locale da IndexedDB
    }
  }

  const db = getDb();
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
      const pending = await getPendingOutboxCount(userId);
      if (pending > 0) {
        await syncNow(userId);
      }
      const remote = await fetchDocumentNotesApi(documentId);
      for (const n of remote) {
        await putLocalNote({ ...n, userId });
      }
      return remote;
    } catch {
      // Fallback locale IndexedDB
    }
  }

  const db = getDb();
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
  const db = getDb();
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
  const db = getDb();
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
      const pending = await getPendingOutboxCount(userId);
      if (pending > 0) {
        await syncNow(userId);
      }
      const remote = await fetchCardsApi({ documentId });
      for (const c of remote) {
        await putLocalCard({ ...c, userId });
      }
      return remote;
    } catch {
      // Fallback locale IndexedDB
    }
  }

  const db = getDb();
  const local = db
    ? await db.cards.where('[userId+documentId]').equals([userId, documentId]).toArray()
    : Array.from(memoryFallbackCards.values()).filter(
        (c) => c.userId === userId && c.documentId === documentId && !c.deletedAt
      );

  return local.sort((a, b) => a.due.localeCompare(b.due));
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
  const db = getDb();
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

export async function clearAllOfflineCachesForTest(): Promise<void> {
  memoryFallbackHighlights.clear();
  memoryFallbackNotes.clear();
  memoryFallbackCards.clear();
  memoryFallbackOutbox.length = 0;
  memoryFallbackMeta.clear();
  const db = getDb();
  if (db) {
    await Promise.all([
      db.highlights.clear(),
      db.notes.clear(),
      db.cards.clear(),
      db.outbox.clear(),
      db.syncMeta.clear(),
    ]);
  }
}
