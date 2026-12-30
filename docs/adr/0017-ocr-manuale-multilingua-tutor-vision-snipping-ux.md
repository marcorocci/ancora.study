# ADR 0017 — OCR su Richiesta Multilingua, Modelli OpenRouter Vision e UX Ritaglio Persistente nel Composer

- **Stato:** Approvato
- **Data:** 2026-12-29
- **Requisiti correlati:** `F-42`, `F-44`, `F-47`, `F-49`, `F-67`, `F-108`, `F-114`, `F-120`, `F-121`, `F-122`, `F-190`, `NF-03`, `NF-04`, `NF-07`, `NF-08`, `NF-11`, `NF-12`, `NF-20`, `NF-21`, `NF-30`–`NF-34`, `NF-45`
- **Aggiorna:** [`ADR 0004`](0004-ocr-pdf-scansionati-e-export-anki.md), [`ADR 0005`](0005-piano-pro-paddle-e-portafoglio-ai.md), [`ADR 0010`](0010-crediti-ai-di-prova.md)

## Contesto

Dall'uso reale su PDF scansionati in lingue non coperte dai primi 5 pacchetti Tesseract (es. montenegrino, 33 pagine) sono emersi tre attriti strutturali:

1. **OCR automatico con lingua errata e opaco:** con `OCR_AUTO_ENQUEUE=true`, l'upload accodava subito `ocrmypdf` con una lingua indovinata da pochi caratteri (`deu+eng`), senza avanzamento pagina per pagina né pulsante di annullamento; se il worker si riavviava durante un OCR lungo, il job rimaneva `running` senza recovery.
2. **Modelli OpenRouter dismessi (404) e Tutor cieco sui PDF non-OCR:** `google/gemini-2.0-flash-001`, `anthropic/claude-3.5-haiku` e `anthropic/claude-3.5-sonnet` sono stati ritirati da OpenRouter (HTTP `404`). Inoltre, su una pagina PDF priva di testo OCR, il Tutor ripiegava su `chapterTitle` (`"Pagina 4 di 34"`), mentre lo snipping inviava un ritaglio a bassa risoluzione del `<canvas>` visibile senza `"detail": "high"` e con prompt poco contestualizzato didatticamente (causando falsi positivi di rifiuto su traduzioni).
3. **Ritaglio non modificabile e separato dal composer:** rilasciando il puntatore lo Snipping Tool chiudeva subito il rettangolo senza consentire di regolarne i bordi, e l'anteprima rimaneva in cima alla chat anziché allegata al campo messaggio in basso.

## Decisioni

### 1. OCR sempre su richiesta, multilingua, osservabile e annullabile (`V21__ocr_progress_and_cancel.sql`)

- **Default manuale ovunque:** `OCR_AUTO_ENQUEUE` passa a `false` di default (`LibraryProperties` in entrambi i costruttori, `application.yml`, `infra/.env.example`, `infra/docker-compose.yml`, `infra/docker-compose.local.yml`). Il rilevamento automatico (`F-120`) continua a impostare `ocr_status = 'recommended'` e `ocr_language = NULL` senza mai creare righe `OCR_DOCUMENT` in `jobs` all'upload.
- **Pacchetti Tesseract verificati su Ubuntu 24.04 Noble (`backend/Dockerfile`):** aggiunti `tesseract-ocr-hrv` (`4,0 MB`), `tesseract-ocr-srp-latn` (`3,2 MB`), `tesseract-ocr-script-latn` (`35,5 MB` deb, `Latin.traineddata` `89,4 MB` → `-l Latin`) e `tesseract-ocr-script-cyrl` (`10,8 MB` deb, `Cyrillic.traineddata` `29,3 MB` → `-l Cyrillic`). `OcrPdfProcessor` mantiene una `Map<String, String>` immutabile API-code → argomento Tesseract (`NF-08`) e forza `--jobs 1` sui modelli `script-*` per rispettare `mem_limit: 2g` (`NF-45`).
- **Avanzamento reale, riesecuzione lossless e heartbeat:** `ocrmypdf` gira con `--verbose 1` (verificato su `ocrmypdf 15.2.0`: emette `N Grafting` e `N skipping all processing on this page`); su *Riesegui OCR* (`force=true`) usa **`--redo-ocr`** (ricostruzione lossless: rimuove il solo layer di testo OCR invisibile precedente e rilancia Tesseract senza rasterizzare né ricomprimere le immagini originali) con fallback automatico a `--force-ocr` solo se `ocrmypdf` rifiuta il file prima della pagina 1 (es. moduli compilabili AcroForm, mai su timeout/annullamento). `OcrPipelineService` deduplica le pagine completate in un `Set<Integer>`, aggiorna `documents.ocr_pages_done` e rinnova `jobs.locked_at = NOW()` con throttling (`>= 2s` o fine pagina).
- **Annullamento cross-processo atomico (`DELETE /api/v1/documents/{id}/ocr` → `200 OK` + `DocumentResponse`):**
  - Tutte le transizioni di stato (`requestOcr`, `cancelOcr`, `markOcrProcessing`, `saveOcrReadyResult`, `markOcrCancelled`, `markOcrFailed`) girano in transazioni esplicite (`TransactionTemplate` + `SELECT ... FOR UPDATE` su `documents`, `PESSIMISTIC_WRITE`).
  - Se `OCR_DOCUMENT` è `queued`, l'annullamento è immediato (`jobs.status = 'cancelled'`, slot utente liberato); se è `running`, imposta `ocr_cancel_requested = true` mantenendo `ocr_status = 'processing'` (un nuovo `POST /ocr` risponde `409 ocr-cancelling` finché il worker non conclude il cleanup).
  - `ExternalCommandRunner.runStreamingWithCancel` legge lo stream su un thread dedicato, controlla `cancelSupplier` ogni `500 ms` e, in caso di stop/timeout, cattura `process.toHandle().descendants().toList()` **prima** di inviare `destroy()` (300 ms) e `destroyForcibly()` a figli e padre.
  - `DocumentJobWorker` intercetta `OcrCancelledException` marcando `jobs.status = 'cancelled'` (zero retry, nessun inquinamento delle viste errori `/admin`) e ripristinando `ready` (su riesecuzione annullata) oppure `recommended`/`none` senza toccare `render.pdf` su S3.
  - **Recovery job `running` orfani:** sweep `@Scheduled` con soglie differenziate per tipo (`OCR_DOCUMENT` con heartbeat `locked_at` `>= 50m`, `TRANSCRIBE_MEDIA` `>= 50m` per non toccare trascrizioni con TTL `45m`, altri job `>= 15m`), rispettando `ocr_cancel_requested`.
- **Sicurezza e UI (`F-67`, `NF-07`, `F-122`):** `POST /ocr` è coperto da `AuthRateLimitFilter` (`checkUpload`); `DELETE /ocr` usa `GuestGuard` (`403 guest-action-not-allowed`), ownership `user_id` e CSRF. Il selettore lingua raggruppato (`Principali` / `Altre lingue e alfabeti`), la stima durata, la barra progresso `pagina X di Y` e `Annulla` sono disponibili sia in `ReaderPage` sia in `DocumentDetailPage`, ricordando l'ultima lingua in `localStorage['ancora.ocrLanguage']`.

### 2. Catalogo OpenRouter live, qualità Vision e fallback automatico su PDF non-OCR

- **Modelli verificati dal vivo su `/api/v1/models` (2026-12-29):** sostituiti i modelli `404` con una whitelist curata interamente multimodale (`vision: true`):
  - **Predefinito Pro & Free Trial (e `OPENROUTER_SMALL_MODEL`):** `google/gemini-2.5-flash-lite` (`$0,10 / $0,40` per 1M token; Vision ~258 token/immagine, ~200× più economico di `gpt-4o-mini` in `detail: "high"`).
  - **Whitelist Pro:** `google/gemini-2.5-flash-lite`, `google/gemini-3.1-flash-lite` (`$0,25 / $1,50`), `anthropic/claude-haiku-5.5` (`$0,10 / $0,50`), `openai/gpt-4o-mini` (`$0,15 / $0,60`), `openai/gpt-4o` (`$2,50 / $10,00`).
  - **Whitelist Free Trial:** `google/gemini-2.5-flash-lite`, `openai/gpt-4o-mini`.
  - **Fallback BYOK OpenRouter:** `google/gemini-2.5-flash-lite`, `openai/gpt-4o-mini`, `anthropic/claude-sonnet-5.6` (`$2,00 / $10,00`).
- **Flag `vision` nullable (`AiModelOption.vision`) e fail-fast pre-prenotazione:** `true`/`false` certi per i modelli curati Pro/Trial e per OpenRouter (letti da `architecture.input_modalities`), `null` per modelli BYOK senza metadati così nessun modello personale viene bloccato falsamente. Se `vision == false`, client e server rifiutano con `400 model-vision-unsupported` prima di prenotare crediti.
- **Qualità Vision reale e stima token calibrata:**
  - `OpenAiCompatibleSupport` invia `"detail": "high"` dentro `image_url`.
  - `AiActionStreamService.estimateImageTokensForModel` stima pre-volo `28.000` token per `gpt-4o-mini`, `500` per `gemini` e `1.500` per gli altri modelli, evitando sotto-prenotazioni sul budget Pro/Trial.
  - Prompt Vision in `buildSelectionPrompt` aggiornato con chiaro contesto di studio personale su materiale caricato dallo studente (testo, traduzioni, formule LaTeX, tabelle e grafici).
- **Render offscreen PDF.js ad alta risoluzione e fallback pagina scansionata:**
  - `PdfReaderView` espone `captureSnipArea` (`<= 1600 px`, scala fino a `3.0×`, ~216 DPI) e `captureCurrentPageImage` (`<= 1536 px`, scala fino a `2.2×`) su `<canvas>` offscreen con sfondo `#FFFFFF`, rispetto di `page.rotate`, codifica WebP (`0.88`) con ripiego JPEG (Safari) e guardia dimensione `<= 1,8 MB`, azzerando il canvas in `finally`.
  - `getActiveText()` legge esclusivamente `[data-testid="pdf-text-layer-${currentPage}"]` senza pescare pagine adiacenti in `scrolled`.
  - `AiPanel` elimina il fallback `|| chapterTitle`: quando la pagina PDF corrente ha `0` parole (estrazione completata), mostra un avviso discreto con scorciatoia `Avvia OCR` e, all'invio, cattura automaticamente l'immagine della pagina per il Tutor Vision.

### 3. Ritaglio persistente regolabile & Composer multimodale unificato (`F-108`, `NF-30`, `NF-31`)

- **Flusso Snipping in 2 tempi (`PdfSnippingOverlay`):** **Disegna → Regola** (rettangolo minimo `48×48 px`, trascinamento interno, maniglie `<button>` con area hit `44×44 px` spostate verso l'esterno e 4 maniglie laterali nascoste sotto `132 px` per zero sovrapposizioni, tastiera `Frecce`/`Shift+Frecce`/`Invio`/`Esc`, barra azioni `flex-wrap`: `Usa nel Tutor`, `Ridisegna`, `Annulla`) **→ Conferma**.
- **Contorno persistente ancorato alla pagina (`PdfPageSurface`):** finché un ritaglio manuale è allegato al Tutor, il rettangolo tratteggiato ambra vive dentro `PdfPageSurface` in coordinate normalizzate `[0..1]`, seguendo scroll, zoom, resize e rotazione, e può essere riaperto in modifica (`Modifica`) in 1 clic.
- **Composer unificato in basso (`AiPanel`):** l'allegato ritaglio (`data-testid="tutor-snip-preview"`, miniatura `56×56 px` cliccabile per lightbox zoom `z-[80]`, `p. X ↗`, `Modifica`, `×`) e la citazione (`data-testid="ai-passage-used"`, in `compactStudioMode` solo `selectedQuote`) vivono dentro il composer sopra la `<textarea>`, affiancati dal pulsante compatto `✂️` e dal 4° chip rapido `Traduci`.
- **Auto-consumo selettivo e riuso:** all'invio si stacca **solo** `activeSnip` (mai `selectedQuote`, preservando `Salva come nota` ancorata alla selezione), la miniatura compare subito nella bolla in streaming e nella cronologia (con cap base64 agli ultimi 4 turni) con azione `Riusa immagine`.

## Conseguenze

- **Positivi:** nessun OCR indesiderato in lingue sbagliate all'upload; supporto completo per montenegrino/croato/serbo, tutte le lingue latine e cirilliche; progresso visibile e stop pulito in `< 3 s`; Tutor funzionante subito anche su PDF scansionati prima dell'OCR; modello predefinito attivo su OpenRouter e ~200× più economico su Vision; ritaglio ergonomico e accessibile.
- **Operativi (deploy VPS):** l'immagine `ancora-backend` cresce di `~126 MB` per i nuovi pacchetti Tesseract (`hrv`, `srp-latn`, `script-latn`, `script-cyrl`), già documentato in `docs/MANUALE-VPS.md`; sulle VPS esistenti occorre aggiornare `/opt/ancora/infra/.env` impostando `OCR_AUTO_ENQUEUE=false`, `PRO_AI_DEFAULT_MODEL=google/gemini-2.5-flash-lite` e `FREE_TRIAL_AI_DEFAULT_MODEL=google/gemini-2.5-flash-lite` prima del riavvio.
