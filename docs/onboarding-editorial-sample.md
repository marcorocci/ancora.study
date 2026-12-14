# Piano di implementazione — Benvenuto editoriale (`/welcome`) e Documento di esempio interattivo (Opzione C)

- **Branch di lavoro:** `feat/onboarding-editorial-sample` (da `master` @ `7353b50`)
- **ADR previsto:** `docs/adr/0014-onboarding-editoriale-documento-esempio.md`
- **Data:** 14 dicembre 2026 (rivisto dopo revisione critica indipendente)

---

## 1. Obiettivo e requisiti

Trasformare `/welcome` da una schermata minimale a colonna stretta (`max-w-[440px]`) in un **benvenuto editoriale completo** («Carta e inchiostro») che accoglie l'utente per nome, comunica in 4 secondi la promessa di Ancora e gli permette di provare subito il lettore **anche se non ha un PDF sottomano** (tipico di chi arriva da telefono/LinkedIn), aprendo in 1 clic una **guida interattiva di esempio di 3 pagine** pronta subito (`/read/:id`) con testo selezionabile, indice capitoli, sottolineature, note, flashcard FSRS e — con email verificata o chiave BYOK — Studio AI e Tutor funzionanti.

### Requisiti coinvolti (da `docs/SPEC.md`)
- **`F-01`** (`docs/SPEC.md:85`): Registrazione email/password e verifica email — *senza email verificata non si può caricare nessun file*.
- **`F-04`, `F-05`** (`docs/SPEC.md:88-89`): Eliminazione definitiva account e esportazione ZIP GDPR (note/flashcard/TOC/dati account).
- **`F-08`** (`docs/SPEC.md:92`): Gestione inattività account Free (file S3 purgati dopo 13 mesi, note e flashcard preservate).
- **`F-12`, `F-13`, `F-15`** (`docs/SPEC.md:101,102,104`): Copertina WebP `<= 400 px`, ricerca full-text IT/EN (`tsv`), eliminazione contenuto con liberazione quota storage.
- **`F-20`, `F-22`** (`docs/SPEC.md:110,112`): Lettore PDF via HTTP Range e posizione sincronizzata.
- **`F-62`, `F-64`** (`docs/SPEC.md:209,211`): Primo avvio guidato nel percorso reale, saltabile e non riproposto dopo il completamento, con selettore file reale (`multiple`, `FILE_ACCEPT`) e gestione email non verificata (`Rinvia email`).
- **`F-65`** (`docs/SPEC.md:212`): In Libreria, clic su copertina pronta → `/read/:id`, pulsante «Dettagli» → `/documents/:id`.
- **`F-94`, `F-95`** (`docs/SPEC.md:222-223`): Metriche beta e funnel di attivazione aggregato in `/admin` (30 giorni, coorti mature 48h e 7g, zero PII).
- **`F-150`** (`docs/SPEC.md:247`): Quote storage per piano (Free 2 GB / Pro 25 GB).
- **`F-190`, `F-191`** (`docs/SPEC.md:307-308`): Crediti AI di prova una tantum per account Free verificati.
- **`NF-03`, `NF-05`, `NF-07`, `NF-20`, `NF-23`, `NF-24`, `NF-30`–`NF-34`** (`docs/SPEC.md:322,324,326,337,340,341,347-351`): Sessioni/CSRF, isolamento multiutente e URL firmati 5 min, rate limit, bundle iniziale `<= 200 KB` gzip, copertina `<= 400 px`, ricerca `< 300 ms`, touch target `>= 44×44 px`, WCAG 2.1 AA, parità IT/EN, 3 temi, ricerca per lingua.
- **Aggiornamento `SPEC.md` previsto nello stesso commit:**
  - Nuovo requisito **`F-66`**: Documento di esempio interattivo (`POST /api/v1/documents/sample`) attivabile da `/welcome` e dallo stato vuoto di `/library`.
  - Aggiornamento di **`F-64`**, della tabella **Schermate** (`docs/SPEC.md:381`) e della tabella **API REST** (`docs/SPEC.md:524-591`) con `POST /documents/sample` e relativa annotazione OpenAPI `@Operation` in `DocumentController`.

### Decisioni già prese con Marco
- Scelta **Opzione C** (14 dicembre 2026): Benvenuto editoriale a 2 colonne su desktop / compatto su mobile (**Opzione A**) **+** documento di esempio interattivo (`2 min`) pronto subito nel lettore.

### Decisioni ancora aperte (chiuse in §14 prima di scrivere codice)
1. **Email non verificata + documento di esempio (`F-01`):** consentire l'apertura della guida di esempio anche prima della verifica email (PDF server-side ~25 KB idempotente, bloccando OCR su sample e mantenendo bloccati upload file propri e crediti AI), oppure richiedere email verificata anche per la guida?
2. **Metriche `/admin` (`F-94`, `F-95`):** escludere i documenti di esempio (`sample_key IS NOT NULL`) da `documentsWithHighlightPercent`, `failedProcessingPercent`, `firstDocumentCount` e dal funnel (mantenendo il funnel monotonico tramite JOIN `d.sample_key IS NULL` anche su `highlights`/`cards`), oppure includerli?
3. **Sostituzione del vecchio stepper «Passo 1 di 3» su `/welcome`:** rimuovere i 3 passi separati mostrando tutti e 3 i momenti del metodo Ancora subito nella vista editoriale (aggiornando `F-64` + i test `F-62` di Fase 8 Vitest ed E2E), oppure tenere anche un link secondario «Sfoglia i 3 passi»?

---

## 2. Regole che devono restare sempre vere (invarianti)

1. **Idempotenza del documento di esempio (max 1 copia per account):** per ogni `(user_id, sample_key)` con `sample_key IS NOT NULL` esiste al massimo **una** riga in `documents`, garantita da indice parziale unico PostgreSQL (`uq_documents_user_sample_key`). Doppi clic, retry o richieste parallele da due tab restituiscono sempre lo stesso `DocumentResponse` senza duplicare righe né lasciare oggetti S3 orfani.
2. **Ripristino trasparente dopo purge per inattività (`F-08`):** poiché `InactiveAccountService.runDailyMaintenance` (`InactiveAccountService.java:94-97`) **non** elimina la riga in `documents` ma azzera `original_key/render_key/cover_key = NULL` e `size_bytes = 0`, se un utente torna dopo 13 mesi e richiama `POST /api/v1/documents/sample` sulla riga esistente con `render_key IS NULL`, `SampleDocumentService` ricarica `render.pdf` e `cover.webp` su S3 e aggiorna atomicamente chiavi e `storage_used_bytes` preservando eventuali note e flashcard (`F-08`).
3. **Coerenza atomica di `storage_used_bytes` e `onboarding_done_at`:** `users.storage_used_bytes` resta sempre coerente con la somma di `documents.size_bytes` dei contenuti non-media dell'utente. L'incremento quota e l'eventuale impostazione di `onboarding_done_at` avvengono con un unico `UPDATE users` JDBC atomico (senza mai mescolare `userRepository.save()` / `AccountService.completeOnboarding()` nella stessa transazione, evitando sovrascritture stale di Hibernate). Se la quota documenti è esaurita risponde `400 storage-quota-exceeded` (coerente con `UploadService.java:313-320`). Alla cancellazione (`DELETE /api/v1/documents/{id}`), `LibraryService.purgeDocumentStorageAndRow` deduplica le chiavi S3 (`originalKey == renderKey`) e libera esattamente `size_bytes`.
4. **Nessun file orfano su S3 e nessuna transazione abortita su race concorrente:** il metodo orchestratore di `SampleDocumentService` **non** è annotato `@Transactional`; l'upload S3 dei 2 oggetti avviene prima della `TransactionTemplate`, l'`INSERT INTO documents` avviene prima di `document_chunks` e `document_tocs`, e l'eventuale `DataIntegrityViolationException` viene catturata **fuori** dalla `TransactionTemplate` (cleanup best-effort dei 2 oggetti S3 del `docId` perdente e lettura pulita del documento vincente).
5. **Pronto subito senza dipendere dal worker e protetto da abuso OCR/Takedown:** `POST /api/v1/documents/sample` crea un documento già `status = 'ready'` con `render_key`, `original_key` (`= render_key`), `cover_key` (WebP `<= 400 px`), `page_count = 3`, `extracted_text` (trigger `tsv` popolato), `document_chunks` per pagina 1–3 e `document_tocs` con le 3 voci di primo livello. Inoltre:
   - `OcrPipelineService.requestOcr` rifiuta con `400 sample-ocr-not-needed` i documenti con `sample_key != null` (PDF digitale nativo, evitando sia DoS Tesseract da account non verificati sia sovrascrittura `originalKey == renderKey`) e richiede `emailVerified`.
   - `AdminService.createTakedown` rifiuta con `400 sample-takedown-not-allowed` i documenti built-in con `sample_key != null`; comunque `SampleDocumentService` cerca `(user_id, sample_key)` **senza** filtro `hidden_at` e, se una riga risultasse nascosta (`hidden_at != null`), risponde `409 sample-hidden-by-moderation` invece di `500`.
6. **Isolamento multiutente (`NF-05`) e GDPR (`F-04`, `F-05`):** ogni utente riceve la propria copia isolata sotto `users/{userId}/documents/{docId}/`. L'eliminazione account (`AccountService.deleteAccount`, `AccountService.java:347-365`) rimuove tutto il prefisso S3 e le righe DB; eventuali note/carte/TOC creati sulla guida compaiono normalmente nell'export GDPR ZIP (`F-05`).
7. **Validità del PDF generato (IT ed EN):** entrambe le varianti (`it` e `en`) sono PDF validi leggibili da PDFBox 3.0.4 e `pdf.js`, con testo selezionabile/estraibile non vuoto su tutte e 3 le pagine (inclusi `à è é ì ò ù « » —`), `ocrPagesMissingText = 0`, `PDDocumentOutline` con 3 voci ancorate via `dest.setPage(pdPage)` (mai `setPageNumber`) con etichette identiche a quelle persistite in `document_tocs` (hash SHA-256 coincidente con `PUT /toc` di `ReaderPage`), e titoli brevi (`<= 3` righe in `CoverWebpGenerator.wrapLines`).
8. **Accessibilità, mobile e budget bundle (`NF-20`, `NF-30`–`NF-33`):** su `/welcome` e sullo stato vuoto di `/library`, tutti gli elementi interattivi hanno area `>= 44×44 px`, `0` violazioni `axe-core` WCAG 2.1 AA nei 3 temi e in IT/EN, parità chiavi `it.json`/`en.json` 100%, e bundle JS iniziale `<= 200.0 KB` gzip.

---

## 3. Dati esistenti e migrazione

- **Dati esistenti in produzione:** tutte le righe esistenti in `documents` sono documenti caricati/importati dagli utenti (`sample_key = NULL`).
- **Migrazione Flyway `V19__sample_documents.sql`:**
  ```sql
  ALTER TABLE documents
      ADD COLUMN IF NOT EXISTS sample_key VARCHAR(32);

  CREATE UNIQUE INDEX IF NOT EXISTS uq_documents_user_sample_key
      ON documents (user_id, sample_key)
      WHERE sample_key IS NOT NULL;

  UPDATE system_info
  SET value = 'fase-21-onboarding-sample', updated_at = NOW()
  WHERE key = 'schema_phase';
  ```
- **Conformità invarianti e idempotenza:**
  - Colonna nullable senza default costoso → `ADD COLUMN` istantaneo su PostgreSQL 17, zero impatto sulle righe esistenti.
  - `schema_phase` inizia con `fase-` (`FoundationIntegrationTest.java:59`) e avanza la numerazione dopo `fase-20-p0-beta-chiusa` (`V18:24`).
  - **Rollback:** `DROP INDEX IF EXISTS uq_documents_user_sample_key; ALTER TABLE documents DROP COLUMN IF EXISTS sample_key;` (zero perdita dati utente).
- **Dati nel browser:** nessuna modifica a IndexedDB o `localStorage`; lo schema della cache offline `offlineSession.ts` resta invariato.

---

## 4. Codice riusato (letto per intero)

| Componente / File | Prove (`file:riga`) | Limiti, paginazione ed effetti nascosti verificati |
| --- | --- | --- |
| `LibraryService` | `backend/.../library/LibraryService.java:105-322, 498-555, 563-685` | `listDocuments` legge colonne esplicite JDBC (`selectSql`, 224-238): aggiungere `d.sample_key` nella `SELECT` e nel mapper `RowWithPosition`. In `purgeDocumentStorageAndRow` (509-555), deduplicare le chiavi in `s3Objects` (con `LinkedHashSet`) perché per il sample `originalKey == renderKey` (necessario per far funzionare `presignContentUrl(..., original=true)` a riga 575-577). |
| `LibraryDtos.DocumentResponse` | `backend/.../library/LibraryDtos.java:36-161` | Record con 35 campi + 5 overload statici `fromEntity`. Aggiungere `@JsonProperty("isSample") boolean isSample` (esplicito per evitare che Jackson 2.x serializzi `"sample"` al posto di `"isSample"`). |
| `DocumentController` | `backend/.../library/DocumentController.java:61-161` | Aggiungere `@PostMapping("/sample")` con `@Operation`. Verificato: nessun conflitto con `/{id}` (`PathPatternParser` dà precedenza al segmento statico e non esiste `POST /{id}`). |
| `CoverWebpGenerator` | `backend/.../library/pipeline/CoverWebpGenerator.java:28-140` | `toWebpCover(null, title, author, "PDF")` genera WebP `360×540` (`<= 400 px`, `NF-23`). Attenzione a `wrapLines` (127-129): titoli devono restare `<= 3` righe su `304 px` (es. *«Guida rapida ad Ancora»* / *«Quick Guide to Ancora»*) per evitare troncamenti. |
| `DocumentChunkService` | `backend/.../library/pipeline/DocumentChunkService.java:88-104, 238-266, 403-449` | Esporre un metodo `public void indexSampleChunks(UUID userId, UUID documentId, String searchConfig, List<ChunkSeed> seeds)` che delega a `replaceDocumentChunks` (403-449), senza file temporanei su disco; da chiamare **dopo** `INSERT`/flush di `documents` per rispettare la FK `document_chunks.document_id`. |
| `DocumentTocService` | `backend/.../exam/DocumentTocService.java:58-133` | `saveToc(userId, documentId, request)` valida `1 <= pageNumber <= pageCount` ed è idempotente via SHA-256. Le etichette passate devono coincidere esattamente con quelle dell'outline PDF così `ReaderPage.tsx:547-558` (`PUT /toc`) è no-op. |
| `OcrPipelineService` | `backend/.../library/pipeline/OcrPipelineService.java:160-240, 251-253, 296-307` | `requestOcr` attualmente non controlla `requireVerifiedEmail` né `sample_key`: aggiungere entrambi i controlli (`400 sample-ocr-not-needed` per sample, `requireVerifiedEmail` per utenti non verificati) così si elimina qualsiasi rischio DoS Tesseract e di sovrascrittura `originalKey == renderKey`. |
| `InactiveAccountService` | `backend/.../account/InactiveAccountService.java:90-103` | Purga S3 e imposta `original_key = NULL, render_key = NULL, cover_key = NULL, size_bytes = 0` senza eliminare la riga: gestito esplicitamente in `SampleDocumentService` (vedi Invariante 2). |
| `AccountService` | `backend/.../account/AccountService.java:160-169, 263-424` | `requireActiveUser` (407-424) controlla `status = 'active'`; **non** chiamare `completeOnboarding()` dentro `TransactionTemplate` di `SampleDocumentService` per evitare conflitto JPA/JDBC su `storage_used_bytes`. |
| `BillingEntitlementService` & `UploadService` | `backend/.../library/UploadService.java:234-241, 302-321` | `docsQuotaBytes(user)` per la quota; codice HTTP standard su quota esaurita è `400 BAD_REQUEST` + `"storage-quota-exceeded"`. |
| `AdminService` | `backend/.../admin/AdminService.java:615-618, 733-743, 812-835, 894-1013` | Bloccare `createTakedown` su `sample_key != null`; se confermata Decisione #2A (§14), filtrare `sample_key IS NULL` sia in `getBetaMetrics` (`812-835`) sia in `computeActivationFunnel` (`908-973`). |
| `AuthRateLimitFilter` & `SecurityConfig` | `AuthRateLimitFilter.java:77-97`, `SecurityConfig.java:70-108` | Aggiungere `"/api/v1/documents/sample"` a `checkUpload`; autenticazione e CSRF SPA sono già attivi su `/api/v1/documents/**`. |
| `billingApi.ts` & `BillingService` | `frontend/src/lib/billingApi.ts:105-107`, `backend/.../billing/BillingService.java:64-97`, `TrialAiBudgetService.java:152-211` | `fetchBillingStatusApi` è già nel bundle iniziale via `ProfilePage.tsx:14 → PlanAndBillingSection.tsx:10` (`0 KB` extra in `OnboardingPage`); `GET /api/v1/billing/status` è puro `@Transactional(readOnly = true)` senza scritture DB. Chiamare con `timeoutMs: 5_000`, `AbortController` su unmount e catch silenzioso senza `console.error`. |
| `api.ts` | `frontend/src/lib/api.ts:61, 82-94, 129-133` | `apiFetch` non ha timeout di default e su HTTP `200 text/html` restituisce `undefined`: `createSampleDocumentApi` deve passare `timeoutMs: 15_000` e validare `res && typeof res.id === 'string'`, lanciando `ApiError(502, ...)` in caso contrario (`CLAUDE.md:46`). |
| `OnboardingPage.tsx` & `AuthProvider.tsx` | `OnboardingPage.tsx:1-283`, `App.tsx:66, 82-86`, `Logo.tsx:3-35` | Chunk lazy (`6.9 KB` raw). Dopo `POST /api/v1/documents/sample` (`completeOnboarding: true`), chiamare `await refreshUser()` e `queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY })` prima di `navigate('/read/' + doc.id, { replace: true })` così `user.onboardingCompleted` e `storageUsedBytes` sono subito coerenti. |
| `LibraryPage.tsx` | `LibraryPage.tsx:1241-1253, 1891-1985, 2050-2075` | Stato vuoto: aggiungere pulsante secondario `library-empty-sample-btn` + `role="alert"` locale in caso di errore + `refreshUser()` al successo. Sulle card (`GridDocumentCard` e `ListDocumentRow`): badge `Esempio`/`Sample` a **`top-1.5 left-1.5`** in griglia (l'angolo `top-1.5 right-1.5` è già occupato da `doc-offline-badge`/`library-offline-toggle`) e inline in lista, con contrasto WCAG 2.1 AA nei 3 temi. |
| `PdfReaderView.tsx` | `frontend/src/readers/pdf/PdfReaderView.tsx:1004-1026, 1043-1073` | PDF `<= 128 KB` viene caricato direttamente senza `S3PdfRangeTransport` (non serve `qpdf --linearize`). `getOutline()` chiama `pdfDoc.getPageIndex(node.dest[0])`, che richiede obbligatoriamente `PDPageFitDestination.setPage(pdPage)`. |

---

## 5. Sistemi esterni: stati reali

- **Garage S3 (AWS SDK v2 `S3Client`):**
  - `putObject` con `RequestBody.fromBytes(bytes)` per `render.pdf` (~20–28 KB) e `cover.webp` (~6 KB) = **~30 KB per utente** (~30 MB ogni 1.000 utenti).
  - `backend-api` riceve già tutte le variabili `S3_*` in `infra/docker-compose.yml` e `infra/docker-compose.local.yml`, e `backend/Dockerfile:29` avvia già la JVM con `-Djava.awt.headless=true`.
- **Apache PDFBox 3.0.4 (`backend/pom.xml:165`):**
  - Generazione in memoria con `PDDocument`, `PDPage(PDRectangle.A4)`, `PDPageContentStream`, `PDType1Font(Standard14Fonts.FontName.HELVETICA / HELVETICA_BOLD / TIMES_ROMAN / TIMES_ITALIC)`, `PDDocumentOutline` e `PDOutlineItem` con **`PDPageFitDestination.setPage(pdPage)`** (mai `setPageNumber`) e le stesse 3 etichette persistite in `DocumentTocService`.
  - **[Assunzione verificata al passo 1 da `SamplePdfGeneratorUnitTest`]:** tutti i caratteri usati nei testi IT/EN (`à è é ì ò ù À È É Ì Ò Ù « » — – ’`) sono codificati in WinAnsi senza eccezioni e vengono estratti fedelmente da `PDFTextStripper` con `countScannedPages == 0` (evitando simboli fuori WinAnsi come `↗` o `≤`).
- **Browser APIs (drag & drop su `/welcome`):**
  - `onDragOver` / `onDragLeave` / `onDrop` (`DataTransfer.files`) su desktop; su mobile/iOS PWA resta invariato `<label><input type="file" multiple accept={FILE_ACCEPT}>` (gesto utente diretto).

---

## 6. Casi di errore

| Passaggio | Se fallisce a metà | Se viene ripetuto | Se arriva fuori ordine | Se arriva due volte in parallelo |
| --- | --- | --- | --- | --- |
| `POST /api/v1/documents/sample` — lettura utente + validazione stato/quota (prima di S3) | Utente sospeso → `403 account-suspended`; email non verificata (se Opzione 1B) → `403 email-not-verified`; quota esaurita → `400 storage-quota-exceeded`. Zero scritture S3 o DB. | Identico. | N/A | Controllo definitivo atomico nel `WHERE storage_used_bytes + ? <= ?` della transazione DB. |
| `POST /api/v1/documents/sample` — riga già esistente `(user_id, 'welcome-guide')` | Se `hidden_at != null` → `409 sample-hidden-by-moderation`. Se `render_key == null` (purged da `InactiveAccountService`, `F-08`) → ricarica S3 e ripristina atomicamente la riga esistente + quota. | Restituisce `200 OK` con il documento esistente (e, se `completeOnboarding == true`, imposta `onboarding_done_at = COALESCE(onboarding_done_at, now)` via JDBC). Zero duplicati S3/DB. | Se l'utente ha cancellato la guida (`DELETE`), la riga non esiste più → ne crea una nuova (`201 Created`). | Nessuna seconda scrittura S3 se già presente e sana. |
| `POST /api/v1/documents/sample` — scrittura S3 `render.pdf` e `cover.webp` (fuori transazione) | Se fallisce la seconda `putObject`, elimina in best-effort la prima chiave e risponde `503 sample-storage-unavailable`; DB e quota invariati. | Riprova pulita. | N/A | Due richieste parallele caricano sotto due `docId` distinti. |
| `POST /api/v1/documents/sample` — `TransactionTemplate` (`UPDATE users` quota+onboarding + `INSERT documents` + `document_chunks` + `document_tocs`) | Rollback completo DB (inclusa quota) + cleanup best-effort dei 2 oggetti S3 del `docId` fallito; errore `400` se quota esaurita in race o `500` su guasto DB. | Idempotente. | N/A | La seconda transazione colpisce `uq_documents_user_sample_key` (`DataIntegrityViolationException`), gestita **fuori** dalla `TransactionTemplate`: rollback automatico della seconda transazione (zero doppio addebito quota!), cleanup best-effort dei 2 oggetti S3 del `docId` perdente, rilettura e ritorno `200 OK` della riga vincente (aggiornando `onboarding_done_at` se richiesto). |
| `OnboardingPage` / `LibraryPage` — chiamata `createSampleDocumentApi` (`timeoutMs: 15_000`) | Mostra `role="alert"` leggibile (anche su `502/503/504`, timeout o HTML non-JSON di proxy/captive portal), sblocca i pulsanti, **non** fa logout né naviga a `/read/undefined`. | Riprova pulita. | Su successo esegue `await refreshUser()` + invalidazione `LIBRARY_QUERY_KEY` e poi `navigate('/read/' + doc.id)`. | Stato `sampleLoading` disabilita il pulsante durante il volo. |
| `OnboardingPage` — chiamata opzionale `fetchBillingStatusApi` (`timeoutMs: 5_000` + `AbortController`) | Errore/timeout/mock `{}`/`204` ignorato silenziosamente senza `console.error`: mostra la rassicurazione generica (BYOK / Pro) invece del badge trial. | Innocuo. | Abortito su unmount. | Singola richiesta per mount. |

---

## 7. Tempo e versioni

- **Immutabilità e cache offline:** il documento demo è un normale PDF in S3 (`render_version = 1`) con ETag valido, compatibile con `PdfReaderView` e download offline (`F-140`).
- **Cambio lingua dopo la creazione:** la guida già in libreria resta nella lingua in cui è stata creata (ormai documento dell'utente, potenzialmente annotato); se eliminata e riaperta dopo il cambio lingua, viene creata nella nuova lingua.
- **Rete lenta o server irraggiungibile (`CLAUDE.md:46`):**
  - `createSampleDocumentApi`: `timeoutMs: 15_000` + controllo runtime `typeof res?.id === 'string'`; `502/503/504` e risposte non-JSON mostrano un alert di errore temporaneo senza mandare al login.
  - `fetchBillingStatusApi` su `/welcome`: `timeoutMs: 5_000` + `AbortController` su unmount, mai bloccante.
- **Aggiornamenti app:** `OnboardingPage` è lazy (`App.tsx:66`) e online-only; nessun impatto su Service Worker cache.

---

## 8. Limiti del dispositivo e budget misurati

- **Bundle JS iniziale (`NF-20`, limite `200.0 KB` gzip):**
  - **Misura attuale (`pnpm --dir frontend run check:bundle`, 14 dic 2026):** `595.6 KB` raw, **`178.1 KB` gzip** (`assets/index-*.js`: `160.1 KB` gzip + `assets/vendor-*.js`: `18.0 KB` gzip). Margine: **`21.9 KB` gzip**.
  - **Stima dopo la modifica:** `OnboardingPage.tsx` è lazy (`6.9 KB` raw oggi, `App.tsx:66`) e `billingApi.ts` è già nel bundle iniziale (`ProfilePage.tsx:14`) → **`0 KB`** sul bundle iniziale dal redesign di `/welcome`! Solo ~25 chiavi in `it.json` (`~0.5 KB` gzip), `createSampleDocumentApi` in `libraryApi.ts` (`~0.2 KB` gzip) e pulsante/badge in `LibraryPage.tsx` (`~0.35 KB` gzip) → **stima finale ~`179.2 KB` gzip** (`~20.8 KB` di margine sotto `200.0 KB`).
- **RAM backend (`SamplePdfGenerator`):** cache `ConcurrentHashMap<String, GeneratedSamplePdf>` di 2 PDF (`it` e `en`) + 2 copertine WebP = ~60 KB totali in RAM.
- **Spazio S3:** ~30 KB per utente.
- **Viewport (`NF-30`):**
  - Smartphone `360×800` e `390×844`: 1 colonna, testata con logo + saluto, azioni (carica file, YouTube, guida di esempio) subito accessibili, scheda anteprima del metodo sotto; zero overflow orizzontale, tutti i target `>= 44×44 px`.
  - Desktop `1280×800`: `max-w-[920px]` centrato a 2 colonne bilanciate (azioni a sinistra, anteprima viva del metodo Ancora + micro-rassicurazioni a destra).

---

## 9. Risorse condivise e interazioni tra funzioni

- **Quota storage (`users.storage_used_bytes`):** incremento atomico JDBC dentro `TransactionTemplate`; nessuna race con `UploadService`, `LibraryService.deleteDocument` o `AccountService.completeOnboarding`.
- **Rate limit (`AuthRateLimitFilter`, `NF-07`):** `POST /api/v1/documents/sample` entra nel bucket `checkUpload`.
- **OCR (`OcrPipelineService`):** bloccato sui documenti sample (`400 sample-ocr-not-needed`) + `requireVerifiedEmail` aggiunto a `requestOcr` per impedire abuso CPU worker da account non verificati.
- **Traduzione (`POST /api/v1/translate`):** già protetta da `checkAi` (`AuthRateLimitFilter.java:91`) e appoggiata a LibreTranslate self-hosted (non tocca mai i crediti AI di prova).
- **Crediti AI di prova (`F-190`, `F-191`):** su `/welcome` solo lettura read-only via `GET /api/v1/billing/status`; in `/read/:id`, se l'utente non ha ancora verificato l'email, lettura/indice/sottolineature/note/flashcard funzionano subito mentre Studio AI mostra il banner `ai.trialVerifyTitle` (se trial attivo) o `ai.noKeyTitle` (`F-48`), e la UI di `/welcome` lo comunica onestamente quando `!isEmailVerified`.
- **Metriche `/admin` (`F-94`, `F-95`):** interazione gestita secondo Decisione #2 (§14).

---

## 10. Punti di ingresso dell'utente

1. **Nuovo utente da `/register` (email) o OAuth Google/GitHub:** `/` → `/welcome`. Saluto col nome (`user.displayName`), caricamento file (drag & drop + clic), link YouTube, guida di esempio in 1 clic → `/read/:id`, oppure «Esplora prima la libreria» → `/library`.
2. **Libreria vuota (`/library`):** se online e `allItems.length === 0 && !hasActiveFilters`, accanto a «Carica il tuo primo libro» appare il pulsante secondario **«Apri la guida di esempio»** (`library-empty-sample-btn`, rispettando la Decisione #1 su `!isEmailVerified`).
3. **Utente non autenticato / sessione scaduta:** `RequireAuth` → `/login`; `POST /api/v1/documents/sample` → `401`.
4. **Utente offline:** `/library` offline mostra solo lo stato vuoto offline (niente pulsante sample); `/welcome` offline mostra errore chiaro al clic senza crash.
5. **Rientro da `/verify-email`:** se `!onboardingCompleted` → `/welcome` (ora verificato, upload sbloccato e badge trial AI visibile se attivo).
6. **PWA / iOS Safari:** `<label><input type="file" multiple accept={FILE_ACCEPT}>` mantenuto come gesto diretto.

---

## 11. Processi e configurazione

- **Processi coinvolti:**
  - `backend-api` (`@Profile("!worker")`): `POST /api/v1/documents/sample`, `SampleDocumentService`, `SamplePdfGenerator`, `DocumentChunkService.indexSampleChunks`, `OcrPipelineService` guard, `AdminService` guard/metriche.
  - `backend-worker`: nessun job creato per il sample; nessuna nuova dipendenza.
  - `frontend`: `OnboardingPage.tsx`, `LibraryPage.tsx`, `libraryApi.ts`, `it.json`, `en.json`.
  - `landing`: nessuna modifica richiesta.
- **Variabili d'ambiente:** **nessuna nuova variabile** (`infra/.env.example`, `docker-compose.yml`, `docker-compose.local.yml` invariati).
- **Sicurezza HTTP:** sessione autenticata (`SecurityConfig.java:107`), CSRF SPA (`X-XSRF-TOKEN`), rate limit `checkUpload` (`AuthRateLimitFilter.java`).

---

## 12. Sicurezza e privacy

- **Segreti:** nessuno coinvolto (`LogSanitizer` invariato).
- **Dati personali:**
  - Il testo della guida di esempio è contenuto didattico proprio di Ancora (AGPL-3.0), privo di dati di terzi.
  - Il nome nel saluto usa React JSX escaping (zero `dangerouslySetInnerHTML`, zero XSS).
  - Eliminazione account (`F-04`) ed export GDPR (`F-05`) coperti automaticamente.
  - Nessun fornitore esterno nuovo né modifica all'informativa privacy.

---

## 13. Verifica

### Backend (`mvn -B -f backend/pom.xml clean verify`, JaCoCo `>= 80%`)
- **Unit test (`SamplePdfGeneratorUnitTest`):**
  - PDF `it` e `en`: `pageCount == 3`, testo selezionabile su tutte e 3 le pagine (inclusi caratteri accentati `à è é ì ò ù « » —`), `countScannedPages == 0`, `PDDocumentOutline` con 3 voci ancorate via `PDPage` indiretto e titoli identici al TOC persistito, copertina WebP `<= 400 px` e titolo non troncato in `CoverWebpGenerator`.
- **Integration test (Testcontainers PostgreSQL 17 + Garage S3 reali — `SampleDocumentIntegrationTest`):**
  - `POST /api/v1/documents/sample` (`it` e `en`, `completeOnboarding = true`): `201 Created`, `status = ready`, `jsonPath("$.isSample").value(true)`, `hasCover = true`, `pageCount = 3`, `GET /{id}/cover` WebP `<= 400 px`, `GET /{id}/content-url` scaricabile da S3, `document_chunks` e `document_tocs` popolati, ricerca full-text `GET /documents?q=...`, `onboardingCompleted = true` su `GET /me`.
  - **Idempotenza e stress concorrenza:** 2 chiamate sequenziali → stesso `id` (`200 OK`), `storage_used_bytes` invariato, `onboarding_done_at` impostato se `completeOnboarding = true`; 2 chiamate parallele (`CountDownLatch` + `ExecutorService`) → esattamente **1 riga** in `documents`, `storage_used_bytes` sommato 1 sola volta, zero `500`, zero oggetti S3 orfani del `docId` perdente.
  - **Ripristino post-inattività (`F-08`):** simulazione purge `InactiveAccountService` (`render_key = NULL`, `size_bytes = 0`) → chiamata successiva a `POST /documents/sample` rigenera i file S3 sulla stessa riga preservando eventuali note/carte.
  - **Eliminazione + ricreazione:** `DELETE /documents/{id}` rimuove S3 senza errori su chiavi duplicate e azzera `storage_used_bytes`; nuova chiamata ricrea la guida.
  - **Quota esaurita:** utente al 100% della quota → `400 storage-quota-exceeded` e zero oggetti S3 orfani.
  - **Guardie OCR & Takedown:** `POST /documents/{sampleId}/ocr` → `400 sample-ocr-not-needed`; `POST /admin/takedowns` su sample → `400 sample-takedown-not-allowed`.
  - **Email non verificata** (secondo Decisione #1) e **Metriche/Funnel `/admin`** (secondo Decisione #2).
  - **Rate limit (`NF-07`):** oltre soglia `checkUpload` → `429`.
  - **Isolamento multiutente (`NF-05`):** utente B non accede alla guida dell'utente A (`404`).

### Frontend (`typecheck`, `test:coverage >= 70%`, `build`, `check:bundle <= 200 KB`, `test:e2e`)
- **Preservazione `data-testid` esistenti:** mantenere `onboarding-root`, `onboarding-unverified-alert`, `onboarding-skip-button`, `onboarding-choose-file-button`, `onboarding-file-input`, `onboarding-youtube-button`, `onboarding-resend-email-btn` (usati da `fase1-account.spec.ts`, `p0-beta-chiusa.spec.ts`, `AuthFlows.test.tsx`, `P0BetaChiusaFlows.test.tsx`).
- **Vitest:**
  - Benvenuto editoriale con nome utente / fallback senza nome, drag & drop file, badge «Crediti AI di prova pronti» su `billing/status` (`available`) e silenzio su `{}`/`204`/errore senza `console.error`, clic guida di esempio → `POST /api/v1/documents/sample` + `refreshUser()` + navigazione `/read/:id`, gestione errore/HTML non-JSON/timeout con `role="alert"`, pulsante secondario in `LibraryPage` vuota + badge `Esempio` (`top-1.5 left-1.5`) sulla card.
  - Aggiornamento `PwaOnboardingFeedbackAndAdmin.test.tsx` (`F-62`) secondo Decisione #3 e parità IT/EN (`NF_32_translations.test.tsx`).
- **Playwright E2E (`390×844` + `1280×800`, `0` violazioni `axe-core` WCAG 2.1 AA, target `>= 44×44 px`):**
  - Aggiornamento `frontend/e2e/fase8-pwa-onboarding-admin.spec.ts:210-222` secondo Decisione #3.
  - Nuovo test E2E in `frontend/e2e/p0-beta-chiusa.spec.ts` (o spec dedicato) sul percorso completo: `/welcome` editoriale (2 colonne desktop / 1 colonna mobile, 3 temi) → clic «Prova la guida di esempio» → `/read/:id` → ritorno in `/library` con badge `Esempio` + stato vuoto Libreria con pulsante guida di esempio.
  - Riesecuzione completa della suite Playwright.

### Verifica manuale (desktop `1280 px` + smartphone `390 px`, temi Chiaro/Seppia/Scuro)
- Su `http://127.0.0.1:3000/welcome` con un nuovo utente locale: controllo visivo e tipografico, drag & drop PDF, clic «Prova la guida di esempio» → apertura immediata `/read/:id`, selezione testo a pag. 1 con sottolineatura ambra, indice capitoli funzionante, creazione flashcard e cancellazione pulita dalla Libreria.

---

## 14. Decisioni chiuse con Marco (14 dicembre 2026)

1. **Email non verificata + Guida di esempio (`F-01`, `F-66`) — Approvata Opzione 1A:**
   - La guida di esempio (PDF server-side ~25 KB, max 1 copia/account, OCR disabilitato sul sample, zero upload utente) è apribile **anche prima della verifica email**; upload di file propri, OCR e crediti AI di prova restano bloccati finché l'utente non conferma l'email (comunicato esplicitamente su `/welcome`).
2. **Metriche `/admin` (`F-94`, `F-95`) — Approvata variante trasparente con origine separata:**
   - Il funnel principale a 6 passi (`firstDocumentCount`, `firstHighlightCount`, `firstCardCount`, `firstReviewCount`, `activatedWithin48hCount`) e le metriche beta (`documentsWithHighlightPercent`, `failedProcessingPercent`) misurano i **contenuti propri dell'utente** (`sample_key IS NULL`, garantendo monotonia e zero diluizione degli errori pipeline).
   - Nella stessa card `/admin` compare il blocco separato **«Percorso guida di esempio (ultimi 30 giorni)»** con `sampleDocumentCount` (utenti che hanno aperto la guida), `sampleEngagedCount` (che hanno creato almeno una sottolineatura o carta sulla guida) e `sampleToOwnDocumentCount` (che hanno poi caricato anche un contenuto proprio, con quota di passaggio % e conteggio di chi si è fermato alla guida).
3. **Stepper «Passo 1 di 3» su `/welcome` (`F-62`, `F-64`) — Approvata Opzione 3A:**
   - Rimossi la barra e i 3 passi separati: la schermata editoriale mostra subito in 1 vista tutti e 3 i momenti del metodo Ancora più la guida interattiva reale in `/read/:id`, aggiornando `docs/SPEC.md` e i test `F-62` di Fase 8 (`PwaOnboardingFeedbackAndAdmin.test.tsx`, `fase8-pwa-onboarding-admin.spec.ts`).

---

## 15. Revisione critica (agente indipendente)

Revisione eseguita il 14 dicembre 2026 da un agente `research` separato (`Independent Critical Plan Reviewer`) leggendo il codice reale del repository. Trovati **6 problemi ALTA**, **6 MEDIA** e **4 BASSA**, tutti integrati nel piano prima della consegna a Marco:

1. **(ALTA) `InactiveAccountService.java:94-97` non elimina le righe di `documents`:** azzera le chiavi S3 (`render_key = NULL`) lasciando la riga con `sample_key`. **Corretto (§2 Invariante 2, §4, §6, §13):** `SampleDocumentService` rigenera i file S3 e ripristina atomicamente la riga esistente se `render_key IS NULL`, preservando note/carte (`F-08`).
2. **(ALTA) Conflitto `hidden_at IS NOT NULL` (Takedown) vs `uq_documents_user_sample_key`:** avrebbe causato `500` in caso di takedown su sample. **Corretto (§2 Invariante 5, §4, §6, §13):** `AdminService.createTakedown` blocca i documenti `sample_key != null` (`400`), e `SampleDocumentService` legge senza filtro `hidden_at` restituendo `409` pulito se mai risultasse nascosto.
3. **(ALTA) Corruzione `storage_used_bytes` mescolando `JdbcTemplate` e JPA (`completeOnboarding`) nella stessa transazione:** Hibernate avrebbe sovrascritto la quota col valore stale. **Corretto (§2 Invariante 3, §4, §6):** lettura utente prima della `TransactionTemplate` + singolo `UPDATE users` JDBC atomico per quota e `onboarding_done_at` (e aggiornamento `onboarding_done_at` via JDBC anche sul percorso idempotente `200 OK`).
4. **(ALTA) `@Transactional` esterno + FK `documents` prima di `document_chunks`/`document_tocs`:** in PostgreSQL una `DataIntegrityViolationException` abortisce la transazione corrente, e un `save()` senza flush avrebbe violato la FK `23503`. **Corretto (§2 Invariante 4, §4, §6):** orchestratore non `@Transactional`, upload S3 prima di `TransactionTemplate`, `INSERT`/flush di `documents` prima di chunk/TOC, `catch (DataIntegrityViolationException)` fuori da `TransactionTemplate` con cleanup S3 del `docId` perdente.
5. **(ALTA) Superficie OCR DoS con Opzione 1A + sovrascrittura `originalKey == renderKey`:** `OcrPipelineService.requestOcr` non verificava `emailVerified` né `sample_key`. **Corretto (§2 Invariante 5, §4, §9, §13):** rifiuto `400 sample-ocr-not-needed` sui documenti sample + `requireVerifiedEmail` in `requestOcr`.
6. **(ALTA) Regressioni frontend/test mancanti (`fase8-pwa-onboarding-admin.spec.ts:210-222`, `refreshUser()` mancante, `timeoutMs` + validazione JSON `CLAUDE.md:46`):** **Corretto (§4, §6, §7, §13):** censito l'aggiornamento di `fase8-pwa-onboarding-admin.spec.ts`, preservati tutti i `data-testid` esistenti, aggiunto `await refreshUser()` post-creazione e `timeoutMs: 15_000` + validazione `typeof res?.id === 'string'` in `createSampleDocumentApi`.
7. **(MEDIA) Serializzazione Jackson di `boolean isSample` nei Java `record`:** **Corretto (§4, §13):** annotazione esplicita `@JsonProperty("isSample") boolean isSample` verificata da `jsonPath("$.isSample")`.
8. **(MEDIA) Metriche `/admin` `F-94` + monotonia funnel `F-95`:** **Corretto (§4, §14 Decisione #2A):** incluse `documentsWithHighlightPercent` e `failedProcessingPercent` (`AdminService.java:812-835`) e proposta di escludere `d.sample_key IS NOT NULL` anche da `highlights`/`cards` per mantenere il funnel monotonico.
9. **(MEDIA) Verifica `billingApi.ts` righe 81–232:** **Corretto (§4, §6, §8):** funzione verificata `fetchBillingStatusApi` (`billingApi.ts:105-107`, già nel bundle iniziale via `ProfilePage.tsx:14`), backend `readOnly` zero scritture DB, chiamata non bloccante con `timeoutMs: 5_000`, `AbortController` e catch silenzioso senza `console.error`.
10. **(MEDIA) Codice HTTP quota storage (`400 storage-quota-exceeded` vs `413`):** **Corretto (§2, §4, §6, §13):** uniformato a `UploadService.java:313-320` (`400 storage-quota-exceeded`) con test di integrazione dedicato.
11. **(MEDIA) PDFBox `PDOutlineItem` + `pdf.js` `getOutline()`:** **Corretto (§2, §4, §5, §13):** uso obbligatorio di `PDPageFitDestination.setPage(pdPage)` (mai `setPageNumber`) ed etichette identiche a `DocumentTocService.saveToc` (SHA-256 coincidente con `PUT /toc`).
12. **(MEDIA) UX Studio AI non verificati e collisione badge `Esempio` in `LibraryPage`:** **Corretto (§1, §4, §9):** chiarimento esplicito nella UI su Studio AI per email non verificata, e badge `Esempio`/`Sample` posizionato a `top-1.5 left-1.5` (evitando l'angolo destro già usato dal badge offline).
13. **(BASSA) Righe `docs/SPEC.md`, titoli brevi per `CoverWebpGenerator.wrapLines`, `fase-21-onboarding-sample` e verifica routing `DocumentController`:** tutti corretti e verificati in §1, §3, §4.
