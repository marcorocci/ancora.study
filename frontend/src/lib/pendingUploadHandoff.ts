/**
 * Passaggio in memoria dei file scelti durante il primo avvio (/welcome) verso la Libreria (/library),
 * consumato una sola volta senza mai salvare nulla in storage persistente (F-64, ADR 0013).
 */
let pendingUploadFiles: File[] | null = null;

export function setPendingUploadFiles(files: File[]): void {
  pendingUploadFiles = files.length > 0 ? [...files] : null;
}

export function consumePendingUploadFiles(): File[] | null {
  const current = pendingUploadFiles;
  pendingUploadFiles = null;
  return current;
}
