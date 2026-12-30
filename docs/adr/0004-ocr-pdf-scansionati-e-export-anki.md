# ADR 0004 — OCR per PDF Scansionati nel Worker ed Esportazione Nativa Anki (Fase 12)

- **Stato:** Approvato (aggiornato da [`ADR 0017`](0017-ocr-manuale-multilingua-tutor-vision-snipping-ux.md): default manuale `OCR_AUTO_ENQUEUE=false`, pacchetti balcanici/alfabeti universali, progresso pagina per pagina e annullamento `DELETE /ocr`)
- **Data:** 2026-11-26
- **Requisiti correlati:** `F-05`, `F-12`, `F-13`, `F-33`, `F-34`, `F-50`–`F-53`, `F-112`, `F-116`, `F-120`–`F-124`, `NF-06`, `NF-08`, `NF-20`, `NF-21`, `NF-30`–`NF-34`, `NF-45`

## Contesto

In ambito universitario, medico, giuridico e concorsuale una quota elevata di dispense, manuali datati e fotocopie circola come **PDF scansionati** (immagini raster prive di livello testuale). Senza OCR lo studente non può selezionare testo, evidenziare, cercare full-text né inviare il testo del capitolo a Studio AI / Tutor / Progetti multi-sorgente.

Allo stesso tempo, molti studenti usano già **Anki Desktop / AnkiDroid / AnkiMobile** nel proprio flusso di ripasso e chiedono un'esportazione immediata e pulita delle flashcard create in Ancora (per singolo libro, `#tag`, Progetto o intera libreria) senza lock-in.

## Decisioni

1. **Rilevamento deterministico delle scansioni senza falsi positivi (`PdfProcessor`, `F-120`):**
   - Durante `PROCESS_DOCUMENT`, per ciascuna pagina del PDF (fino a `2.000` pagine), `PdfProcessor` conta i caratteri alfanumerici selezionabili tramite PDFBox e, solo se `< 20`, ispeziona `PDResources` (con ricorsione limitata `<= 3` su `PDFormXObject`) per accertare la presenza di un `PDImageXObject`. Le pagine bianche di separazione non generano mai falsi positivi.
   - Il PDF raggiunge comunque subito `status = 'ready'` in pochi secondi così l'utente può iniziare a leggerlo senza attendere l'OCR.

2. **Job asincrono dedicato `OCR_DOCUMENT` protetto per la VPS (`V12__ocr_metadata.sql`, `OcrPdfProcessor`, `OcrPipelineService`, `NF-45`):**
   - Lo stato OCR vive in colonne dedicate su `documents` (`ocr_status`, `ocr_language`, `ocr_pages_missing_text`, `ocr_force`, `ocr_error`, `ocr_completed_at`, `render_version`) completamente separate da `documents.status` e `documents.error`: un eventuale errore OCR non degrada mai la leggibilità del PDF.
   - **Automatico vs su richiesta:** se `scannedPagesCount <= OCR_AUTO_MAX_PAGES` (`80`), il binario `ocrmypdf` è disponibile e l'utente ha meno di `MAX_QUEUED_OCR_PER_USER` (`3`) lavori OCR attivi, il job `OCR_DOCUMENT` viene accodato automaticamente; oltre la soglia viene impostato `ocr_status = 'recommended'` per lasciare la scelta esplicita all'utente (`POST /api/v1/documents/{id}/ocr`, tetto massimo `OCR_MAX_PAGES = 600` pagine).
   - **Protezione CPU/RAM (`NF-45`):**
     - `WorkerSchedulingConfig` usa `ThreadPoolTaskScheduler(poolSize = 2)` con due poller separati in `DocumentJobWorker`: coda interattiva (`PROCESS_DOCUMENT`, `PROCESS_MEDIA`, `TRANSCRIBE_MEDIA`) e coda pesante in background (`OCR_DOCUMENT`, `TRANSCODE_VIDEO_LOW`), così un OCR lungo non blocca mai nuovi upload.
     - `OcrPdfProcessor` applica un `Semaphore` equo (`MAX_PARALLEL_OCR = 1`), `nice -n 15`, `OMP_THREAD_LIMIT=1`, `--jobs 1`, `--output-type pdf`, `--optimize 0`, `--fast-web-view 0`, whitelist stretta delle lingue (`ita+eng`, `ita`, `eng`, `fra+eng`, `deu+eng`, `spa+eng`) e ri-linearizzazione finale con `qpdf --linearize` (`NF-21`).
     - In `infra/docker-compose.yml`, `backend-worker` limita l'heap JVM con `JAVA_TOOL_OPTIONS=-XX:MaxRAMPercentage=45.0` lasciando oltre `1,1 GB` di margine RAM ai processi nativi `ocrmypdf`/`tesseract`/`ffmpeg` dentro il tetto `mem_limit: 2g`.
   - Al completamento, `OcrPipelineService` sovrascrive `render.pdf` su Garage S3 preservando `original_key`, aggiorna `extracted_text`/`language`/`search_config` (rigenerando `documents.tsv`), incrementa `render_version` e richiama `DocumentChunkService.indexRenderedFile(...)` per rigenerare atomicamente `document_chunks`.

3. **Esportazione nativa Anki `.apkg` + `.tsv` lato server (`AnkiExportService`, `F-123`, `F-124`, `NF-06`, `NF-20`):**
   - Endpoint unificato `GET /api/v1/cards/export?format=apkg|tsv&document=...&tag=...&project=...`.
   - Generazione interamente lato backend (`org.xerial:sqlite-jdbc` su file temporanei eliminati in `finally`, completamente isolato dal `DataSource` PostgreSQL) con **zero impatto** sulle dipendenze JS del frontend (`NF-20`).
   - Pacchetto `.apkg` standard (`collection.anki2` schema v11 + `media = {}` in ZIP) con due modelli editoriali compatibili luce/notte (`Ancora Basic` `type=0`, `Ancora Cloze` `type=1`), mazzi gerarchici `Ancora::...`, GUID deterministici derivati da `card.id` (zero duplicati al re-import), normalizzazione della sintassi cloze `{{parola}}` → `{{c1::parola}}` con generazione di tutti gli ordinali `cN`, escaping HTML anti-XSS (`NF-06`) e conversione dei delimitatori `$...$` / `$$...$$` in MathJax Anki `\(...\)` / `\[...\]`.
   - Esportazione `.tsv` alternativa con direttive native Anki 2.1.54+ (`#separator:tab`, `#html:true`, `#notetype column:1`, `#deck column:2`, `#tags column:6`).
