import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TextReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentItem } from './libraryApi';
import {
  cancelOfflineDownload,
  canDownloadDocumentOffline,
  detectOpfsWritableSupport,
  downloadDocumentOffline,
  formatOfflineBytes,
  getOfflineDocument,
  getOfflineStorageSummary,
  listOfflineDocuments,
  loadOfflineTranscript,
  needsOfflineUpdate,
  OFFLINE_CHUNK_BYTES,
  OfflineStoreError,
  purgeAllOfflineDataForUser,
  removeAllOfflineDocuments,
  removeOfflineDocument,
  resetOfflineStoreMemoryForTest,
  resolveOfflineBinary,
} from './offlineContentStore';
import * as offlineSyncModule from './offlineSync';
import {
  buildOfflineReviewQueue,
  buildOfflineReviewStats,
  clearAllOfflineCachesForTest,
  getPendingOutboxCount,
  loadLocalCardsForUser,
  loadLocalReadingPosition,
  putLocalCard,
  saveReadingPositionOfflineFirst,
  syncNow,
} from './offlineSync';
import { openLocalEbook } from '../readers/foliate/rangeEbookLoader';

const USER_A = 'user-offline-a';
const USER_B = 'user-offline-b';

function makeDoc(overrides: Partial<DocumentItem> = {}): DocumentItem {
  return {
    id: 'doc-pdf-1',
    title: 'Fisica Quantistica',
    author: 'Dirac',
    language: 'it',
    originalFormat: 'pdf',
    renderKind: 'pdf',
    category: 'document',
    hasCover: false,
    sizeBytes: 1024,
    pageCount: 10,
    progress: 0.2,
    status: 'ready',
    error: null,
    renderVersion: 1,
    tags: [],
    lastOpenedAt: '2026-11-28T08:00:00Z',
    createdAt: '2026-11-28T07:00:00Z',
    ...overrides,
  };
}

/**
 * Simulatore OPFS fedele in memoria per testare `createWritable`, `getFile`, `removeEntry`
 * e la verifica di eviction (F-140, F-141, F-143).
 */
function createMockOpfs(options: { supportWritable: boolean } = { supportWritable: true }) {
  const dirs = new Map<string, Set<string>>();
  const files = new Map<string, Uint8Array>();

  function makeDirHandle(dirPath: string): FileSystemDirectoryHandle {
    if (!dirs.has(dirPath)) {
      dirs.set(dirPath, new Set());
    }
    return {
      kind: 'directory',
      name: dirPath.split('/').pop() || '',
      async getDirectoryHandle(name: string, opts?: { create?: boolean }) {
        const childPath = dirPath ? `${dirPath}/${name}` : name;
        if (!dirs.has(childPath)) {
          if (!opts?.create) {
            throw new DOMException('NotFoundError', 'NotFoundError');
          }
          dirs.set(childPath, new Set());
          dirs.get(dirPath)?.add(name);
        }
        return makeDirHandle(childPath);
      },
      async getFileHandle(name: string, opts?: { create?: boolean }) {
        const filePath = dirPath ? `${dirPath}/${name}` : name;
        if (!files.has(filePath)) {
          if (!opts?.create) {
            throw new DOMException('NotFoundError', 'NotFoundError');
          }
          files.set(filePath, new Uint8Array(0));
          dirs.get(dirPath)?.add(name);
        }
        const handle: Record<string, unknown> = {
          kind: 'file',
          name,
          async getFile() {
            const data = files.get(filePath);
            if (!data) {
              throw new DOMException('NotFoundError', 'NotFoundError');
            }
            const copy = new Uint8Array(data.byteLength);
            copy.set(data);
            return new File([copy], name);
          },
        };
        if (options.supportWritable) {
          handle.createWritable = async () => {
            const chunks: Uint8Array[] = [];
            return {
              async write(chunk: Uint8Array | ArrayBuffer | Blob) {
                if (chunk instanceof Uint8Array) {
                  chunks.push(new Uint8Array(chunk));
                } else if (chunk instanceof ArrayBuffer) {
                  chunks.push(new Uint8Array(chunk));
                } else {
                  chunks.push(new Uint8Array(await chunk.arrayBuffer()));
                }
              },
              async close() {
                const total = chunks.reduce((s, c) => s + c.byteLength, 0);
                const merged = new Uint8Array(total);
                let pos = 0;
                for (const c of chunks) {
                  merged.set(c, pos);
                  pos += c.byteLength;
                }
                files.set(filePath, merged);
              },
              async abort() {
                chunks.length = 0;
              },
            };
          };
        }
        return handle as unknown as FileSystemFileHandle;
      },
      async removeEntry(name: string, opts?: { recursive?: boolean }) {
        const target = dirPath ? `${dirPath}/${name}` : name;
        if (files.has(target)) {
          files.delete(target);
          dirs.get(dirPath)?.delete(name);
          return;
        }
        if (dirs.has(target)) {
          if (opts?.recursive) {
            for (const key of Array.from(files.keys())) {
              if (key.startsWith(`${target}/`)) {
                files.delete(key);
              }
            }
            for (const key of Array.from(dirs.keys())) {
              if (key === target || key.startsWith(`${target}/`)) {
                dirs.delete(key);
              }
            }
            dirs.get(dirPath)?.delete(name);
            return;
          }
          dirs.delete(target);
          dirs.get(dirPath)?.delete(name);
          return;
        }
        throw new DOMException('NotFoundError', 'NotFoundError');
      },
    } as unknown as FileSystemDirectoryHandle;
  }

  return {
    root: makeDirHandle(''),
    files,
    dirs,
  };
}

function makePatternBytes(length: number, seed = 7): Uint8Array {
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++) {
    out[i] = (i * 31 + seed) & 0xff;
  }
  return out;
}

function sliceBytes(buf: Uint8Array, start: number, endInclusive: number): ArrayBuffer {
  const view = buf.subarray(start, endInclusive + 1);
  const copy = new Uint8Array(view.byteLength);
  copy.set(view);
  return copy.buffer;
}

async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer());
  }
  const buf = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error('FileReader error'));
    reader.readAsArrayBuffer(blob);
  });
  return new Uint8Array(buf);
}

function getHeaderValue(headersInit: HeadersInit | undefined, name: string): string {
  if (!headersInit) {
    return '';
  }
  if (typeof (headersInit as { get?: unknown }).get === 'function') {
    return (headersInit as Headers).get(name) ?? '';
  }
  const target = name.toLowerCase();
  if (Array.isArray(headersInit)) {
    const pair = headersInit.find(([k]) => k.toLowerCase() === target);
    return pair ? pair[1] : '';
  }
  for (const [k, v] of Object.entries(headersInit as Record<string, string>)) {
    if (k.toLowerCase() === target) {
      return v;
    }
  }
  return '';
}

function makeByteResponse(
  buf: Uint8Array,
  start: number,
  endInclusive: number,
  init: ResponseInit
): Response {
  const bytes = new Uint8Array(sliceBytes(buf, start, endInclusive));
  return new Response(bytes, init);
}

describe('Fase 14A — Motore Offline Content Store, Sync Paginato, Lettori Locali & Guard Bundle', () => {
  const originalStorageDescriptor = Object.getOwnPropertyDescriptor(navigator, 'storage');

  beforeEach(async () => {
    resetOfflineStoreMemoryForTest();
    await clearAllOfflineCachesForTest();
    document.cookie = 'XSRF-TOKEN=unit-14a';
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      get: () => true,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetOfflineStoreMemoryForTest();
    if (originalStorageDescriptor) {
      Object.defineProperty(navigator, 'storage', originalStorageDescriptor);
    } else {
      Object.defineProperty(navigator, 'storage', {
        configurable: true,
        value: undefined,
      });
    }
  });

  it('F_140_F_141_opfsAdapterStreamsChunksVerifiesBytesAndDetectsEviction', async () => {
    const mockOpfs = createMockOpfs({ supportWritable: true });
    const persistSpy = vi.fn().mockResolvedValue(true);
    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: {
        getDirectory: async () => mockOpfs.root,
        estimate: async () => ({ usage: 10_000_000, quota: 2_000_000_000 }),
        persisted: async () => false,
        persist: persistSpy,
      },
    });

    const payload = makePatternBytes(64 * 1024, 13);
    const doc = makeDoc({ id: 'doc-opfs-1', sizeBytes: payload.byteLength });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/content-url')) {
        expect(url).toContain('intent=offline');
        return new Response(
          JSON.stringify({
            url: 'https://s3.ancora.test/render.pdf',
            renderKind: 'pdf',
            originalFormat: 'pdf',
            sizeBytes: payload.byteLength,
            etag: '"etag-opfs-1"',
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === 'https://s3.ancora.test/render.pdf') {
        return new Response(sliceBytes(payload, 0, payload.byteLength - 1), {
          status: 200,
          headers: {
            'Content-Length': String(payload.byteLength),
            ETag: '"etag-opfs-1"',
          },
        });
      }
      return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    expect(await detectOpfsWritableSupport()).toBe(true);
    const stored = await downloadDocumentOffline(USER_A, doc);

    expect(persistSpy).toHaveBeenCalledOnce();
    expect(stored.storageBackend).toBe('opfs');
    expect(stored.status).toBe('ready');
    expect(stored.sizeBytes).toBe(payload.byteLength);
    expect(stored.etag).toBe('"etag-opfs-1"');

    const resolved = await resolveOfflineBinary(USER_A, doc.id);
    expect(resolved.status).toBe('ready');
    if (resolved.status === 'ready') {
      const readBytes = await readBlobBytes(resolved.blob);
      expect(readBytes.byteLength).toBe(payload.byteLength);
      expect(readBytes[0]).toBe(payload[0]);
      expect(readBytes[payload.byteLength - 1]).toBe(payload[payload.byteLength - 1]);
    }

    // Simula eviction da parte del sistema operativo: rimuove il file da OPFS
    mockOpfs.files.delete(`ancora-offline/${USER_A}/${stored.fileKey}`);
    const afterEvict = await resolveOfflineBinary(USER_A, doc.id);
    expect(afterEvict.status).toBe('evicted');
    const updatedRecord = await getOfflineDocument(USER_A, doc.id);
    expect(updatedRecord?.status).toBe('evicted');
  });

  it('F_140_safariIdbChunkFallbackRangeDownloadAndSignedUrlRenewalBeforeExpiry', async () => {
    // Simula Safari < 26 (OPFS presente ma senza createWritable)
    const mockOpfsNoWritable = createMockOpfs({ supportWritable: false });
    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: {
        getDirectory: async () => mockOpfsNoWritable.root,
        estimate: async () => ({ usage: 5_000_000, quota: 2_000_000_000 }),
        persisted: async () => true,
      },
    });

    // 4.5 MB -> 3 blocchi Range da 2 MB ciascuno
    const totalBytes = OFFLINE_CHUNK_BYTES * 2 + 512 * 1024;
    const payload = makePatternBytes(totalBytes, 42);
    const doc = makeDoc({ id: 'doc-range-idb', sizeBytes: totalBytes });

    let signedUrlCalls = 0;
    const seenRanges: string[] = [];
    const seenIfMatch: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/content-url')) {
        signedUrlCalls++;
        // Primo URL scade tra 20s (< 45s di margine) -> forza il rinnovo prima del blocco successivo
        const ttlMs = signedUrlCalls === 1 ? 20_000 : 300_000;
        return new Response(
          JSON.stringify({
            url: `https://s3.ancora.test/big.pdf?sig=${signedUrlCalls}`,
            renderKind: 'pdf',
            originalFormat: 'pdf',
            sizeBytes: totalBytes,
            etag: '"etag-range-v1"',
            expiresAt: new Date(Date.now() + ttlMs).toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.startsWith('https://s3.ancora.test/big.pdf')) {
        const range = getHeaderValue(init?.headers, 'Range');
        seenRanges.push(range);
        seenIfMatch.push(getHeaderValue(init?.headers, 'If-Match'));
        const m = /^bytes=(\d+)-(\d+)$/.exec(range);
        expect(m).not.toBeNull();
        const start = Number(m![1]);
        const end = Math.min(totalBytes - 1, Number(m![2]));
        return makeByteResponse(payload, start, end, {
          status: 206,
          headers: {
            'Content-Range': `bytes ${start}-${end}/${totalBytes}`,
            'Content-Length': String(end - start + 1),
            ETag: '"etag-range-v1"',
          },
        });
      }
      return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    expect(await detectOpfsWritableSupport()).toBe(false);
    const stored = await downloadDocumentOffline(USER_A, doc);

    expect(stored.storageBackend).toBe('idb');
    expect(stored.sizeBytes).toBe(totalBytes);
    expect(signedUrlCalls).toBe(2);
    expect(seenRanges).toEqual([
      `bytes=0-${OFFLINE_CHUNK_BYTES - 1}`,
      `bytes=${OFFLINE_CHUNK_BYTES}-${OFFLINE_CHUNK_BYTES * 2 - 1}`,
      `bytes=${OFFLINE_CHUNK_BYTES * 2}-${totalBytes - 1}`,
    ]);
    expect(seenIfMatch).toEqual(['"etag-range-v1"', '"etag-range-v1"', '"etag-range-v1"']);

    const resolved = await resolveOfflineBinary(USER_A, doc.id);
    expect(resolved.status).toBe('ready');
    if (resolved.status === 'ready') {
      expect(resolved.blob.size).toBe(totalBytes);
    }
  });

  it('F_140_restartsOnceOnGarageEtagChangeAndPreservesPreviousCopyOnSecondChangeOrQuota', async () => {
    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: {
        estimate: async () => ({ usage: 1_000_000, quota: 2_000_000_000 }),
        persisted: async () => true,
      },
    });

    const totalBytes = OFFLINE_CHUNK_BYTES + 1024;
    const v1Bytes = makePatternBytes(totalBytes, 1);
    const v2Bytes = makePatternBytes(totalBytes, 9);
    const doc = makeDoc({ id: 'doc-etag-swap', sizeBytes: totalBytes, renderVersion: 1 });

    // 1. Primo download con cambio ETag a metà (stile Garage v1.0.1: 206 con nuovo ETag!)
    let rangeAttempt = 0;
    let contentUrlCall = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/content-url')) {
        contentUrlCall++;
        const etag = contentUrlCall === 1 ? '"etag-v1"' : '"etag-v2"';
        return new Response(
          JSON.stringify({
            url: `https://s3.ancora.test/ocr.pdf?pass=${contentUrlCall}`,
            renderKind: 'pdf',
            originalFormat: 'pdf',
            sizeBytes: totalBytes,
            etag,
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.startsWith('https://s3.ancora.test/ocr.pdf')) {
        rangeAttempt++;
        const m = /^bytes=(\d+)-(\d+)$/.exec(getHeaderValue(init?.headers, 'Range'))!;
        const start = Number(m[1]);
        const end = Number(m[2]);
        // Al 2° blocco del 1° tentativo, Garage restituisce 206 con ETag nuovo (OCR terminato!)
        if (rangeAttempt === 2) {
          return makeByteResponse(v2Bytes, start, end, {
            status: 206,
            headers: {
              'Content-Range': `bytes ${start}-${end}/${totalBytes}`,
              ETag: '"etag-v2"',
            },
          });
        }
        const activeBuf = contentUrlCall === 1 ? v1Bytes : v2Bytes;
        const activeEtag = contentUrlCall === 1 ? '"etag-v1"' : '"etag-v2"';
        return makeByteResponse(activeBuf, start, end, {
          status: 206,
          headers: {
            'Content-Range': `bytes ${start}-${end}/${totalBytes}`,
            ETag: activeEtag,
          },
        });
      }
      return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const firstReady = await downloadDocumentOffline(USER_A, doc);
    expect(firstReady.etag).toBe('"etag-v2"');
    expect(contentUrlCall).toBe(2);

    // 2. Aggiornamento successivo che fallisce con 412 ripetuto -> errore 'file-changed' e copia precedente INTATTA!
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/content-url')) {
        return new Response(
          JSON.stringify({
            url: 'https://s3.ancora.test/ocr-broken.pdf',
            renderKind: 'pdf',
            originalFormat: 'pdf',
            sizeBytes: totalBytes,
            etag: '"etag-v3"',
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.startsWith('https://s3.ancora.test/ocr-broken.pdf')) {
        return new Response(null, { status: 412 });
      }
      return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    await expect(
      downloadDocumentOffline(USER_A, { ...doc, renderVersion: 2 }, { force: true })
    ).rejects.toMatchObject({ name: 'OfflineStoreError', code: 'file-changed' });

    const preserved = await resolveOfflineBinary(USER_A, doc.id);
    expect(preserved.status).toBe('ready');
    expect(preserved.record?.fileKey).toBe(firstReady.fileKey);
    expect(preserved.record?.etag).toBe('"etag-v2"');

    // 3. Controllo spazio libero insufficiente (margine 50 MB / 15%) -> errore 'quota-exceeded', copia precedente intatta
    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: {
        estimate: async () => ({ usage: 980_000_000, quota: 1_000_000_000 }),
        persisted: async () => true,
      },
    });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/content-url')) {
        return new Response(
          JSON.stringify({
            url: 'https://s3.ancora.test/big.pdf',
            renderKind: 'pdf',
            originalFormat: 'pdf',
            sizeBytes: 10_000_000,
            etag: '"etag-v4"',
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    await expect(
      downloadDocumentOffline(USER_A, { ...doc, renderVersion: 3 }, { force: true })
    ).rejects.toMatchObject({ name: 'OfflineStoreError', code: 'quota-exceeded' });

    const stillPreserved = await resolveOfflineBinary(USER_A, doc.id);
    expect(stillPreserved.status).toBe('ready');
    expect(stillPreserved.record?.fileKey).toBe(firstReady.fileKey);
  });

  it('F_140_rejectsTruncatedBytesDeduplicatesConcurrentDownloadsAndSupportsCancel', async () => {
    const doc = makeDoc({ id: 'doc-integrity', sizeBytes: 4096 });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/content-url')) {
        return new Response(
          JSON.stringify({
            url: 'https://s3.ancora.test/truncated.pdf',
            renderKind: 'pdf',
            originalFormat: 'pdf',
            sizeBytes: 4096,
            etag: '"etag-trunc"',
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === 'https://s3.ancora.test/truncated.pdf') {
        // Restituisce solo 512 byte pur dichiarando Content-Length 4096
        return new Response(new Uint8Array(512), {
          status: 200,
          headers: { 'Content-Length': '4096', ETag: '"etag-trunc"' },
        });
      }
      return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    await expect(downloadDocumentOffline(USER_A, doc)).rejects.toMatchObject({
      code: 'integrity-mismatch',
    });
    expect(await getOfflineDocument(USER_A, doc.id)).toBeNull();

    // Deduplica 2 download paralleli per lo stesso documento
    let contentUrlCount = 0;
    let releaseDownload!: () => void;
    const gate = new Promise<void>((r) => {
      releaseDownload = r;
    });

    const docConcurrent = makeDoc({ id: 'doc-concurrent', sizeBytes: 256 });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/content-url')) {
        contentUrlCount++;
        return new Response(
          JSON.stringify({
            url: 'https://s3.ancora.test/ok.pdf',
            renderKind: 'pdf',
            originalFormat: 'pdf',
            sizeBytes: 256,
            etag: '"etag-ok"',
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === 'https://s3.ancora.test/ok.pdf') {
        await gate;
        if (init?.signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        return new Response(new Uint8Array(256), {
          status: 200,
          headers: { 'Content-Length': '256', ETag: '"etag-ok"' },
        });
      }
      return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const p1 = downloadDocumentOffline(USER_A, docConcurrent);
    const p2 = downloadDocumentOffline(USER_A, docConcurrent);
    expect(p1).toBe(p2);
    releaseDownload();
    const res = await p1;
    expect(res.status).toBe('ready');
    expect(contentUrlCount).toBe(1);

    // Annullamento pulito durante il download
    const docCancel = makeDoc({ id: 'doc-cancel', sizeBytes: 128 });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/content-url')) {
        return new Response(
          JSON.stringify({
            url: 'https://s3.ancora.test/slow.pdf',
            renderKind: 'pdf',
            originalFormat: 'pdf',
            sizeBytes: 128,
            etag: '"etag-slow"',
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === 'https://s3.ancora.test/slow.pdf') {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      }
      return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const cancelPromise = downloadDocumentOffline(USER_A, docCancel);
    setTimeout(() => cancelOfflineDownload(USER_A, docCancel.id), 10);
    await expect(cancelPromise).rejects.toMatchObject({ code: 'aborted' });
    expect(await getOfflineDocument(USER_A, docCancel.id)).toBeNull();
  });

  it('F_70_F_143_NF_03_F_04_isolatesUsersRejectsYouTubeChecksUpdateAndPurgesOnDelete', async () => {
    const ytDoc = makeDoc({
      id: 'yt-1',
      renderKind: 'media',
      originalFormat: 'youtube',
      mediaSource: 'youtube',
      youtubeVideoId: 'dQw4w9WgXcQ',
    });
    expect(canDownloadDocumentOffline(ytDoc)).toBe(false);
    await expect(downloadDocumentOffline(USER_A, ytDoc)).rejects.toBeInstanceOf(OfflineStoreError);
    await expect(downloadDocumentOffline(USER_A, ytDoc)).rejects.toMatchObject({
      code: 'youtube-not-supported',
    });

    const mediaDoc = makeDoc({
      id: 'media-1',
      title: 'Lezione Analisi 1',
      renderKind: 'media',
      originalFormat: 'mp4',
      mediaSource: 'upload',
      hasLowVideo: true,
      hasAudioTrack: true,
      transcriptStatus: 'ready',
      transcriptUpdatedAt: '2026-11-28T10:00:00Z',
      sizeBytes: 2048,
    });

    const audioPayload = makePatternBytes(2048, 5);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/media/') && url.includes('/content')) {
        expect(url).toContain('intent=offline');
        return new Response(
          JSON.stringify({
            url: 'https://s3.ancora.test/audio.ogg',
            requestedVariant: 'audio',
            resolvedVariant: 'audio',
            contentType: 'audio/ogg',
            durationMs: 60_000,
            sizeBytes: audioPayload.byteLength,
            etag: '"etag-audio"',
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === 'https://s3.ancora.test/audio.ogg') {
        return makeByteResponse(audioPayload, 0, audioPayload.byteLength - 1, {
          status: 200,
          headers: { 'Content-Length': String(audioPayload.byteLength), ETag: '"etag-audio"' },
        });
      }
      if (url.includes('/transcript')) {
        return new Response(
          JSON.stringify({
            documentId: mediaDoc.id,
            transcriptStatus: 'ready',
            transcriptSource: 'openai',
            durationMs: 60_000,
            segments: [
              { id: 'seg-1', idx: 0, startMs: 0, endMs: 5000, text: 'Benvenuti alla lezione.' },
            ],
            nextFromMs: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/chapters')) {
        return new Response(
          JSON.stringify({
            documentId: mediaDoc.id,
            chapters: [
              {
                id: 'ch-1',
                idx: 0,
                startMs: 0,
                endMs: 60_000,
                title: 'Introduzione',
                summary: null,
                source: 'ai',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const recA = await downloadDocumentOffline(USER_A, mediaDoc, { mediaVariant: 'audio' });
    expect(recA.mediaVariant).toBe('audio');
    const trA = await loadOfflineTranscript(USER_A, mediaDoc.id);
    expect(trA?.segments).toHaveLength(1);
    expect(trA?.chapters).toHaveLength(1);

    // Isolamento NF-03: utente B non vede nulla di A
    expect(await listOfflineDocuments(USER_B)).toEqual([]);
    expect(await getOfflineDocument(USER_B, mediaDoc.id)).toBeNull();

    // Rilevamento aggiornamento disponibile (OCR renderVersion o nuova trascrizione)
    expect(needsOfflineUpdate(recA, mediaDoc)).toBe(false);
    expect(needsOfflineUpdate(recA, { ...mediaDoc, renderVersion: 2 })).toBe(true);
    expect(
      needsOfflineUpdate(recA, { ...mediaDoc, transcriptUpdatedAt: '2026-11-28T11:30:00Z' })
    ).toBe(true);

    // Riepilogo storage e rimozione singola / totale / purge account (F-04, F-15, F-143)
    const summary = await getOfflineStorageSummary(USER_A);
    expect(summary.documents).toHaveLength(1);
    expect(summary.totalBytes).toBe(2048);
    expect(formatOfflineBytes(summary.totalBytes)).toBe('2 KB');

    await removeOfflineDocument(USER_A, mediaDoc.id);
    expect(await getOfflineDocument(USER_A, mediaDoc.id)).toBeNull();
    expect(await loadOfflineTranscript(USER_A, mediaDoc.id)).toBeNull();

    // Ripopola per testare purgeAllOfflineDataForUser (F-04) e removeAllOfflineDocuments
    await downloadDocumentOffline(USER_A, mediaDoc, { mediaVariant: 'audio' });
    await removeAllOfflineDocuments(USER_A);
    expect(await listOfflineDocuments(USER_A)).toEqual([]);

    await downloadDocumentOffline(USER_A, mediaDoc, { mediaVariant: 'audio' });
    await purgeAllOfflineDataForUser(USER_A);
    expect(await listOfflineDocuments(USER_A)).toEqual([]);
    expect(await getPendingOutboxCount(USER_A)).toBe(0);
  });

  it('F_142_syncPaginatesWithCompositeCursorDeduplicatesPositionsAndBuildsOfflineReviewQueue', async () => {
    // 1. Offline: salva 10 posizioni di lettura -> al massimo 1 operazione `position` in outbox (Invariante 7)
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      get: () => false,
    });
    for (let page = 1; page <= 10; page++) {
      await saveReadingPositionOfflineFirst({
        userId: USER_A,
        documentId: 'doc-pos-1',
        locator: { kind: 'pdf', page },
        progress: page / 10,
      });
    }
    expect(await getPendingOutboxCount(USER_A)).toBe(1);
    const localPos = await loadLocalReadingPosition(USER_A, 'doc-pos-1');
    expect(localPos?.locator).toEqual({ kind: 'pdf', page: 10 });

    // 2. Torna online: syncNow invia l'outbox e scarica 3 pagine consecutive con cursore composito!
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      get: () => true,
    });
    const seenCursors: Array<string | null> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.endsWith('/api/v1/sync') && method === 'POST') {
        const body = JSON.parse(String(init?.body)) as { operations: Array<{ opId: string }> };
        return new Response(
          JSON.stringify({
            serverTime: '2026-11-28T12:00:00Z',
            appliedOpIds: body.operations.map((o) => o.opId),
            highlights: [],
            notes: [],
            positions: [],
            cards: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/sync')) {
        const parsedUrl = new URL(url, 'http://localhost');
        const cursor = parsedUrl.searchParams.get('cursor');
        seenCursors.push(cursor);
        if (!cursor) {
          return new Response(
            JSON.stringify({
              serverTime: '2026-11-28T12:00:01Z',
              hasMore: true,
              nextCursor: 'cursor-page-2',
              highlights: [],
              notes: [],
              positions: [
                {
                  documentId: 'doc-remote-1',
                  locator: { kind: 'pdf', page: 42 },
                  progress: 0.42,
                  updatedAt: '2026-11-28T11:55:00Z',
                },
              ],
              cards: [
                {
                  id: 'card-1',
                  documentId: 'doc-a',
                  documentTitle: 'Libro A',
                  type: 'qa',
                  front: 'Domanda 1',
                  back: 'Risposta 1',
                  locator: { kind: 'pdf', page: 1 },
                  locationLabel: 'Pagina 1',
                  due: '2026-11-20T00:00:00Z',
                  elapsedDays: 0,
                  scheduledDays: 0,
                  reps: 0,
                  lapses: 0,
                  state: 'new',
                  createdAt: '2026-11-20T00:00:00Z',
                  updatedAt: '2026-11-20T00:00:00Z',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (cursor === 'cursor-page-2') {
          return new Response(
            JSON.stringify({
              serverTime: '2026-11-28T12:00:02Z',
              hasMore: true,
              nextCursor: 'cursor-page-3',
              highlights: [],
              notes: [],
              positions: [],
              cards: [
                {
                  id: 'card-2',
                  documentId: 'doc-b',
                  documentTitle: 'Libro B',
                  type: 'qa',
                  front: 'Domanda 2',
                  back: 'Risposta 2',
                  locator: { kind: 'ebook', cfi: 'epubcfi(/6/2!/4/2)' },
                  locationLabel: 'Cap 1',
                  due: '2026-11-21T00:00:00Z',
                  elapsedDays: 0,
                  scheduledDays: 0,
                  reps: 1,
                  lapses: 0,
                  state: 'review',
                  createdAt: '2026-11-21T00:00:00Z',
                  updatedAt: '2026-11-21T00:00:00Z',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            serverTime: '2026-11-28T12:00:03Z',
            hasMore: false,
            nextCursor: null,
            highlights: [],
            notes: [],
            positions: [],
            cards: [
              {
                id: 'card-future',
                documentId: 'doc-b',
                documentTitle: 'Libro B',
                type: 'qa',
                front: 'Futura',
                back: 'Risposta futura',
                locator: { kind: 'ebook', cfi: 'epubcfi(/6/2!/4/4)' },
                locationLabel: 'Cap 2',
                due: '2099-01-01T00:00:00Z',
                elapsedDays: 0,
                scheduledDays: 10,
                reps: 2,
                lapses: 0,
                state: 'review',
                createdAt: '2026-11-21T00:00:00Z',
                updatedAt: '2026-11-21T00:00:00Z',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    expect(await syncNow(USER_A)).toBe(true);
    expect(seenCursors).toEqual([null, 'cursor-page-2', 'cursor-page-3']);
    expect(await getPendingOutboxCount(USER_A)).toBe(0);

    // Posizione sincronizzata dal pull applicata in locale
    const remotePos = await loadLocalReadingPosition(USER_A, 'doc-remote-1');
    expect(remotePos?.locator).toEqual({ kind: 'pdf', page: 42 });

    // Tutte e 3 le carte salvate localmente, ma solo 2 in scadenza oggi
    expect(await loadLocalCardsForUser(USER_A)).toHaveLength(3);
    const stats = await buildOfflineReviewStats(USER_A, Date.parse('2026-11-28T12:00:00Z'));
    expect(stats.dueTodayCount).toBe(2);
    expect(stats.totalCardsCount).toBe(3);
    expect(stats.dueDocumentCount).toBe(2);

    // Aggiunge una seconda carta in scadenza su doc-a per verificare l'interleaving
    await putLocalCard({
      id: 'card-3',
      userId: USER_A,
      documentId: 'doc-a',
      documentTitle: 'Libro A',
      type: 'qa',
      front: 'Domanda 3',
      back: 'Risposta 3',
      locator: { kind: 'pdf', page: 2, quote: { prefix: '', exact: 'Domanda 3', suffix: '' } },
      locationLabel: 'Pagina 2',
      due: '2026-11-22T00:00:00Z',
      elapsedDays: 0,
      scheduledDays: 0,
      reps: 0,
      lapses: 0,
      state: 'new',
      createdAt: '2026-11-22T00:00:00Z',
      updatedAt: '2026-11-22T00:00:00Z',
    });
    const queue = await buildOfflineReviewQueue(USER_A, undefined, 100, Date.parse('2026-11-28T12:00:00Z'));
    expect(queue.dueTotal).toBe(3);
    expect(queue.documentCount).toBe(2);
    expect(queue.items.map((i) => i.card.documentId)).toEqual(['doc-a', 'doc-b', 'doc-a']);
  });

  it('F_141_NF_06_openLocalEbookLoadsEpubCbzFb2AndMobiWithXssSanitization', async () => {
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    const createUrlSpy = vi.fn(() => 'blob:mock-local');
    const revokeUrlSpy = vi.fn();
    URL.createObjectURL = createUrlSpy;
    URL.revokeObjectURL = revokeUrlSpy;
    try {

    // 1. EPUB con payload XSS
    const epubWriter = new ZipWriter(new Uint8ArrayWriter());
    await epubWriter.add('mimetype', new TextReader('application/epub+zip'), {
      level: 0,
      useWebWorkers: false,
    });
    await epubWriter.add(
      'META-INF/container.xml',
      new TextReader(
        '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'
      ),
      { useWebWorkers: false }
    );
    await epubWriter.add(
      'OEBPS/content.opf',
      new TextReader(
        '<package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Test EPUB</dc:title></metadata><manifest><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>'
      ),
      { useWebWorkers: false }
    );
    await epubWriter.add(
      'OEBPS/ch1.xhtml',
      new TextReader(
        '<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Cap 1</h1><script>alert("xss")</script><p onclick="evil()">Testo sicuro EPUB</p></body></html>'
      ),
      { useWebWorkers: false }
    );
    const epubBytes = await epubWriter.close();
    const epubBook = await openLocalEbook(
      new Blob([sliceBytes(epubBytes, 0, epubBytes.byteLength - 1)], {
        type: 'application/epub+zip',
      }),
      'epub'
    );
    const epubSec = await epubBook.loadSection(0);
    expect(epubSec.bodyHtml).toContain('Testo sicuro EPUB');
    expect(epubSec.bodyHtml).not.toContain('<script');
    expect(epubSec.bodyHtml).not.toContain('onclick');
    await epubBook.dispose();

    // 2. CBZ con 2 tavole
    const cbzWriter = new ZipWriter(new Uint8ArrayWriter());
    await cbzWriter.add('01.png', new TextReader('PNG1'), { useWebWorkers: false });
    await cbzWriter.add('02.jpg', new TextReader('JPG2'), { useWebWorkers: false });
    const cbzBytes = await cbzWriter.close();
    const cbzBook = await openLocalEbook(
      new Blob([sliceBytes(cbzBytes, 0, cbzBytes.byteLength - 1)], {
        type: 'application/vnd.comicbook+zip',
      }),
      'cbz'
    );
    expect(cbzBook.sectionCount).toBe(2);
    const cbzPage = await cbzBook.loadSection(1);
    expect(cbzPage.bodyHtml).toContain('blob:mock-local');
    await cbzBook.dispose();

    // 3. FB2 con payload XSS
    const fb2Xml =
      '<?xml version="1.0" encoding="UTF-8"?><FictionBook><description><title-info><book-title>Romanzo FB2</book-title></title-info></description><body><section><title><p>Uno</p></title><p>Paragrafo FB2 sicuro</p><script>alert(1)</script></section></body></FictionBook>';
    const fb2Book = await openLocalEbook(new Blob([fb2Xml], { type: 'application/xml' }), 'fb2');
    expect(fb2Book.title).toBe('Romanzo FB2');
    const fb2Sec = await fb2Book.loadSection(0);
    expect(fb2Sec.bodyHtml).toContain('Paragrafo FB2 sicuro');
    expect(fb2Sec.bodyHtml).not.toContain('<script');
    await fb2Book.dispose();

    // 4. MOBI/AZW3 PalmDOC con HTML + script malevolo
    const mobiHtml = new TextEncoder().encode('<p>Capitolo MOBI sicuro</p><script>boom()</script>');
    const rec1Offset = 128;
    const mobiBuf = new ArrayBuffer(rec1Offset + mobiHtml.byteLength);
    const mobiBytes = new Uint8Array(mobiBuf);
    const mobiView = new DataView(mobiBuf);
    mobiBytes.set(new TextEncoder().encode('Libro_Mobi_Test'), 0);
    mobiView.setUint16(76, 2, false); // numRecords = 2
    mobiView.setUint32(78, 96, false); // rec0 offset
    mobiView.setUint32(78 + 8, rec1Offset, false); // rec1 offset
    mobiBytes.set(mobiHtml, rec1Offset);

    const mobiBook = await openLocalEbook(new Blob([mobiBuf]), 'mobi');
    expect(mobiBook.title).toBe('Libro Mobi Test');
    const mobiSec = await mobiBook.loadSection(0);
    expect(mobiSec.bodyHtml).toContain('Capitolo MOBI sicuro');
    expect(mobiSec.bodyHtml).not.toContain('<script');
    await mobiBook.dispose();

    expect(createUrlSpy).toHaveBeenCalled();
    expect(revokeUrlSpy).toHaveBeenCalled();
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it('F_140_downloadDoesNotDeadlockWhenStoragePersistPromptNeverResolves', async () => {
    const opfs = createMockOpfs({ supportWritable: true });
    const bytes = makePatternBytes(4096, 13);
    const persistSpy = vi.fn(() => new Promise<boolean>(() => {}));

    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: {
        getDirectory: async () => opfs.root,
        estimate: async () => ({ usage: 0, quota: 2 * 1024 * 1024 * 1024 }),
        persisted: async () => false,
        persist: persistSpy,
      },
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/content-url')) {
          return new Response(
            JSON.stringify({
              url: 'https://storage.ancora.test/persist-hang.pdf',
              renderKind: 'pdf',
              originalFormat: 'pdf',
              sizeBytes: bytes.byteLength,
              etag: '"etag-persist-1"',
              expiresAt: '2099-01-01T00:00:00Z',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url === 'https://storage.ancora.test/persist-hang.pdf') {
          return makeByteResponse(bytes, 0, bytes.byteLength - 1, {
            status: 200,
            headers: {
              'Content-Type': 'application/pdf',
              'Content-Length': String(bytes.byteLength),
              ETag: '"etag-persist-1"',
            },
          });
        }
        if (url.endsWith('/highlights') || url.endsWith('/notes') || url.includes('/cards')) {
          return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
      });

    const record = await downloadDocumentOffline(USER_A, makeDoc({ id: 'doc-ff-persist', sizeBytes: bytes.byteLength }));
    expect(record.status).toBe('ready');
    expect(record.sizeBytes).toBe(bytes.byteLength);
    expect(persistSpy).toHaveBeenCalledTimes(1);
  });

  it('F_140_idbFallbackStoresArrayBufferChunksInsteadOfBlobForWebKitCompatibility', async () => {
    const mockOpfsNoWritable = createMockOpfs({ supportWritable: false });
    const bytes = makePatternBytes(2048, 29);
    const storedChunks: offlineSyncModule.StoredOfflineBlobChunk[] = [];
    const storedDocs = new Map<string, offlineSyncModule.StoredOfflineDocument>();

    const fakeDb = {
      offlineBlobChunks: {
        put: vi.fn(async (row: offlineSyncModule.StoredOfflineBlobChunk) => {
          storedChunks.push(row);
        }),
        where: vi.fn(() => ({
          equals: vi.fn((fileKey: string) => ({
            sortBy: vi.fn(async () =>
              storedChunks.filter((c) => c.fileKey === fileKey).sort((a, b) => a.index - b.index)
            ),
            delete: vi.fn(async () => 0),
          })),
        })),
      },
      offlineDocuments: {
        get: vi.fn(async ([uid, docId]: [string, string]) => storedDocs.get(`${uid}:${docId}`)),
        put: vi.fn(async (docRow: offlineSyncModule.StoredOfflineDocument) => {
          storedDocs.set(`${docRow.userId}:${docRow.documentId}`, docRow);
        }),
      },
    } as unknown as offlineSyncModule.AncoraOfflineDb;

    vi.spyOn(offlineSyncModule, 'getOfflineDb').mockReturnValue(fakeDb);

    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: {
        getDirectory: async () => mockOpfsNoWritable.root,
        estimate: async () => ({ usage: 0, quota: 2 * 1024 * 1024 * 1024 }),
        persisted: async () => true,
      },
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/content-url')) {
          return new Response(
            JSON.stringify({
              url: 'https://storage.ancora.test/webkit-idb.pdf',
              renderKind: 'pdf',
              originalFormat: 'pdf',
              sizeBytes: bytes.byteLength,
              etag: '"etag-wk-1"',
              expiresAt: '2099-01-01T00:00:00Z',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url === 'https://storage.ancora.test/webkit-idb.pdf') {
          return makeByteResponse(bytes, 0, bytes.byteLength - 1, {
            status: 200,
            headers: {
              'Content-Type': 'application/pdf',
              'Content-Length': String(bytes.byteLength),
              ETag: '"etag-wk-1"',
            },
          });
        }
        if (url.endsWith('/highlights') || url.endsWith('/notes') || url.includes('/cards')) {
          return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
      });

    const record = await downloadDocumentOffline(
      USER_A,
      makeDoc({ id: 'doc-wk-idb', sizeBytes: bytes.byteLength })
    );
    expect(record.storageBackend).toBe('idb');
    expect(storedChunks.length).toBe(1);
    expect(storedChunks[0]?.blob).toBeInstanceOf(ArrayBuffer);
    expect(storedChunks[0]?.blob).not.toBeInstanceOf(Blob);

    const resolved = await resolveOfflineBinary(USER_A, 'doc-wk-idb');
    expect(resolved.status).toBe('ready');
    if (resolved.status === 'ready') {
      const readBack = await readBlobBytes(resolved.blob);
      expect(readBack).toEqual(bytes);
    }
  });

  it('NF_20_initialBundleFilesNeverStaticallyImportDexieOrOfflineContentStore', () => {
    const guardedFiles = [
      'src/App.tsx',
      'src/auth/AuthProvider.tsx',
      'src/pages/LibraryPage.tsx',
      'src/pages/DocumentDetailPage.tsx',
      'src/pages/ProfilePage.tsx',
      'src/pages/StudyPage.tsx',
    ];
    const forbiddenStaticImport =
      /^\s*import\s+(?!type\b)[^;]*from\s+['"](?:dexie|[^'"]*offlineSync|[^'"]*offlineContentStore|[^'"]*examApi)['"]/m;

    for (const relPath of guardedFiles) {
      const fullPath = resolve(process.cwd(), relPath);
      const source = readFileSync(fullPath, 'utf-8');
      expect(
        forbiddenStaticImport.test(source),
        `Import statico vietato (NF-20) trovato in ${relPath}`
      ).toBe(false);
    }
  });
});
