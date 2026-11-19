import { ApiError, apiFetch } from './api';
import type { DocumentItem } from './libraryApi';

export interface CompletedPartInfo {
  partNumber: number;
  etag: string;
}

export interface PresignedPartUrl {
  partNumber: number;
  url: string;
}

export interface InitiateUploadResponse {
  uploadId: string;
  partSizeBytes: number;
  totalParts: number;
  resumed: boolean;
  completedParts: CompletedPartInfo[];
  remainingParts: PresignedPartUrl[];
  expiresAt: string;
}

export interface UploadProgressInfo {
  percent: number;
  uploadedParts: number;
  totalParts: number;
  resumed: boolean;
}

export interface MultipartUploadOptions {
  onProgress?: (info: UploadProgressInfo) => void;
  signal?: AbortSignal;
  durationSeconds?: number | null;
  subtitleFilename?: string | null;
  subtitleContent?: string | null;
}

export function buildFileFingerprint(file: File): string {
  const raw = `${file.name}:${file.size}:${file.lastModified}`;
  if (raw.length <= 120) {
    return raw;
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < file.name.length; i++) {
    const ch = file.name.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x811c9dc5) >>> 0;
  }
  const hashHex = `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
  return `${file.name.slice(0, 64)}#${hashHex}:${file.size}:${file.lastModified}`;
}

export async function uploadFileMultipart(
  file: File,
  options: MultipartUploadOptions = {}
): Promise<DocumentItem> {
  const clientFingerprint = buildFileFingerprint(file);
  const safeName = file.name.length > 500 ? file.name.slice(-500) : file.name;
  const safeType = file.type ? file.type.slice(0, 128) : undefined;

  const session = await apiFetch<InitiateUploadResponse>('/api/v1/uploads', {
    method: 'POST',
    signal: options.signal,
    json: {
      filename: safeName,
      sizeBytes: file.size,
      contentType: safeType,
      clientFingerprint,
      durationSeconds: options.durationSeconds ?? undefined,
    },
  });

  const allParts = new Map<number, string>();
  for (const existing of session.completedParts) {
    allParts.set(existing.partNumber, existing.etag);
  }

  const reportProgress = () => {
    const done = allParts.size;
    const pct = Math.min(99, Math.round((done / Math.max(1, session.totalParts)) * 100));
    options.onProgress?.({
      percent: pct,
      uploadedParts: done,
      totalParts: session.totalParts,
      resumed: session.resumed,
    });
  };

  reportProgress();

  for (const part of session.remainingParts) {
    const start = (part.partNumber - 1) * session.partSizeBytes;
    const end = Math.min(file.size, start + session.partSizeBytes);
    const chunk = file.slice(start, end);

    const putResponse = await fetch(part.url, {
      method: 'PUT',
      body: chunk,
      signal: options.signal,
    });

    if (!putResponse.ok) {
      throw new ApiError(putResponse.status, {
        code: 'part-upload-failed',
        title: 'Trasferimento interrotto',
        detail: `Errore di rete durante l'invio del blocco ${part.partNumber} di ${session.totalParts}. Premi Riprova per riprendere da dove si era fermato.`,
      });
    }

    const etag = putResponse.headers.get('ETag') ?? putResponse.headers.get('etag');
    if (!etag) {
      throw new ApiError(502, {
        code: 'missing-etag',
        title: 'Risposta storage incompleta',
        detail: 'Header ETag mancante dallo storage oggetti.',
      });
    }

    allParts.set(part.partNumber, etag);
    reportProgress();
  }

  const orderedParts: CompletedPartInfo[] = Array.from(allParts.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([partNumber, etag]) => ({ partNumber, etag }));

  const createdDoc = await apiFetch<DocumentItem>(
    `/api/v1/uploads/${encodeURIComponent(session.uploadId)}/complete`,
    {
      method: 'POST',
      signal: options.signal,
      json: {
        parts: orderedParts,
        subtitleFilename: options.subtitleFilename ?? undefined,
        subtitleContent: options.subtitleContent ?? undefined,
      },
    }
  );

  options.onProgress?.({
    percent: 100,
    uploadedParts: session.totalParts,
    totalParts: session.totalParts,
    resumed: session.resumed,
  });

  return createdDoc;
}
