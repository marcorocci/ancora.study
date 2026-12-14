# ADR 0014 — Benvenuto editoriale (`/welcome`) e Documento di esempio interattivo (`F-62`, `F-64`, `F-66`, `F-95`)

- **Stato:** Approvato (14 dicembre 2026)
- **Piano di riferimento:** [`docs/onboarding-editorial-sample.md`](../onboarding-editorial-sample.md)
- **Requisiti correlati:** `F-01`, `F-04`, `F-05`, `F-08`, `F-12`, `F-13`, `F-15`, `F-20`, `F-62`, `F-64`, `F-65`, `F-66`, `F-94`, `F-95`, `F-150`, `F-190`, `F-191`, `NF-03`, `NF-05`, `NF-07`, `NF-20`, `NF-23`, `NF-30`–`NF-34`

## Contesto

Dalla prova pratica su stack locale del nuovo percorso primo utente (ADR 0013) è emerso che `/welcome` era ancora troppo scarna:
1. Mancavano marchio Ancora, benvenuto personale (`displayName`), promessa di prodotto e segnali di fiducia (privacy/offline/export aperto/crediti AI di prova).
2. La barra «Passo 1 di 3» creava dissonanza cognitiva perché le azioni principali uscivano subito dall'onboarding, e su desktop la colonna stretta (`max-w-[440px]`) risultava spoglia.
3. Chi si registrava da telefono o LinkedIn senza un PDF pronto sul dispositivo aveva solo «Salta» verso una Libreria vuota, senza poter sperimentare subito lettore, sottolineature e flashcard.

## Decisioni approvate con Marco (14 dicembre 2026)

1. **Benvenuto editoriale in 1 schermata coerente (Opzione 3A):**
   - Rimossi la barra «Passo 1 di 3» e le slide separate: `/welcome` mostra testata con marchio `<Logo />`, saluto personale (`Benvenuto su Ancora, {nome}`), promessa in 1 riga e layout bilanciato (`max-w-[920px]` a 2 colonne su desktop, 1 colonna compatta su mobile):
     - **Azioni immediate:** dropzone drag & drop + `<label><input type="file" multiple accept={FILE_ACCEPT}>` (iOS PWA safe), pulsante YouTube/playlist e pulsante **«Prova la guida di esempio (2 min)»** che apre subito `/read/:id`.
     - **Anteprima viva del metodo Ancora:** i 3 momenti collegati (Leggi/evidenzia → Chiedi all'AI con citazione `[p. 2]` → Ripassa con FSRS) più 3 micro-rassicurazioni (privato/offline, export aperto, stato crediti AI di prova letto in modo non bloccante da `GET /api/v1/billing/status`).
2. **Documento di esempio interattivo server-side (`F-66`, `POST /api/v1/documents/sample`):**
   - Migrazione `V19__sample_documents.sql`: aggiunge `documents.sample_key VARCHAR(32) NULL` e l'indice parziale unico `uq_documents_user_sample_key ON documents (user_id, sample_key) WHERE sample_key IS NOT NULL`.
   - Un PDF nativo di 3 pagine (varianti `it` ed `en`) viene generato in memoria una sola volta con Apache PDFBox 3.0.4 (con testo selezionabile WinAnsi, `PDDocumentOutline` ancorato via `PDPageFitDestination.setPage(pdPage)` e copertina WebP `<= 400 px` via `CoverWebpGenerator`), caricato su Garage S3 sotto `users/{userId}/documents/{docId}/`, e persistito subito in stato `ready` con `extracted_text`, `document_chunks` e `document_tocs` senza dipendere da `backend-worker`.
   - **Idempotenza, concorrenza e `F-08`:** orchestratore `SampleDocumentService` non `@Transactional`, upload S3 prima di `TransactionTemplate`, singolo `UPDATE users` JDBC atomico per quota (`400 storage-quota-exceeded`) e `onboarding_done_at` (evitando sovrascritture Hibernate/JDBC), `catch (DataIntegrityViolationException)` fuori da `TransactionTemplate` con cleanup S3 del `docId` perdente, e ripristino automatico su riga esistente con `render_key IS NULL` dopo purge per inattività (`InactiveAccountService`).
   - **Email non verificata (Opzione 1A) e guardie anti-abuso:** la guida di esempio è apribile anche prima della conferma email; restano bloccati upload file propri, crediti AI (`F-191`) e OCR (`OcrPipelineService.requestOcr` rifiuta con `400 sample-ocr-not-needed` i documenti sample e richiede `emailVerified`). `AdminService.createTakedown` rifiuta takedown su documenti built-in (`sample_key != null`). Rate limit `checkUpload` su `POST /api/v1/documents/sample`.
   - Esposizione di `@JsonProperty("isSample") boolean isSample` in `LibraryDtos.DocumentResponse`, badge `Esempio`/`Sample` a `top-1.5 left-1.5` in Libreria (l'angolo destro resta riservato al badge offline) e pulsante secondario «Apri la guida di esempio» nello stato vuoto di `/library`.
3. **Metriche `/admin` trasparenti con provenienza separata (`F-94`, `F-95`):**
   - Il funnel principale (6 passi + attivazione 48h) e le metriche beta `documentsWithHighlightPercent` / `failedProcessingPercent` misurano i **contenuti propri dell'utente** (`sample_key IS NULL`), restando monotonici e senza diluire gli errori pipeline.
   - Nello stesso cruscotto `/admin` (`ActivationFunnelDto` + `AdminPage.tsx`) viene esposto il blocco separato **«Percorso guida di esempio (ultimi 30 giorni)»** con:
     - `sampleDocumentCount` (utenti non admin degli ultimi 30 gg che hanno aperto la guida di esempio),
     - `sampleEngagedCount` (quanti di loro hanno creato almeno 1 sottolineatura o carta sulla guida),
     - `sampleToOwnDocumentCount` (quanti di loro hanno poi caricato almeno 1 contenuto proprio), con percentuale di conversione e conteggio di chi si è fermato alla guida.

## Conseguenze

- **Positive:** prima impressione editoriale allineata a «Carta e inchiostro», zero blocco per chi arriva senza PDF pronto (o attende la conferma email), e analisi chiara in `/admin` di quanti provano la guida e quanti convertono verso un file proprio.
- **Budget bundle (`NF-20`):** `OnboardingPage.tsx` è in code-splitting (`App.tsx:66`) e `billingApi.ts` era già nel bundle iniziale (`ProfilePage.tsx:14`); l'impatto sul bundle iniziale resta limitato alle nuove stringhe IT e al pulsante/badge in `LibraryPage` (`< 1,5 KB` gzip, oltre `20 KB` di margine sotto `200,0 KB`).
