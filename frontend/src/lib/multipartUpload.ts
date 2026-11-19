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
  return `${file.name}:${file.size}:${file.lastModified}`;
}

export async function uploadFileMultipart(
  file: File,
  options: MultipartUploadOptions = {}
): Promise<DocumentItem> {
  const clientFingerprint = buildFileFingerprint(file);

  const session = await apiFetch<InitiateUploadResponse>('/api/v1/uploads', {
    method: 'POST',
    signal: options.signal,
    json: {
      filename: file.name,
      sizeBytes: file.size,
      contentType: file.type || undefined,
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
