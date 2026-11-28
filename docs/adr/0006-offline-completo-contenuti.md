# ADR 0006 — Offline Completo dei Contenuti («Scarica sul dispositivo», Fase 14A)

- **Stato:** Approvato
- **Data:** 28 novembre 2026
- **Piano di riferimento:** [`docs/fase-14a.md`](../fase-14a.md)
- **Requisiti correlati:** `F-140`–`F-144`, `F-02`, `F-04`, `F-15`, `F-20`–`F-22`, `F-30`–`F-33`, `F-50`–`F-55`, `F-60`, `F-70`, `F-76`–`F-80`, `NF-03`, `NF-05`, `NF-06`, `NF-10`, `NF-20`–`NF-27`, `NF-30`–`NF-33`

## Contesto

Fino alla Fase 12/15 funzionavano offline solo sottolineature, note, flashcard e la coda di sincronizzazione in IndexedDB (`NF-25`), ma l'apertura di un PDF, di un ebook o di una lezione audio/video richiedeva comunque rete per le richieste Range su Garage S3 e per la verifica iniziale `/api/v1/me`. Inoltre la paginazione di `GET /api/v1/sync` era troncata a 200 elementi per tipo e il client non applicava le posizioni di lettura ricevute dal server.

## Decisioni

1. **Separazione Fase 14A (Offline) e Fase 14B (TTS):**
   - La sintesi vocale (TTS) resta una fase successiva separata su ramo dedicato, così da chiudere e verificare in modo indipendente lo storage offline e la continuità di studio senza rete.

2. **Storage duale OPFS + ripiego IndexedDB a blocchi da 2 MB (`offlineContentStore.ts`):**
   - L'adapter rileva a runtime `navigator.storage.getDirectory()` + `FileSystemFileHandle.createWritable()` (Chrome, Edge, Firefox, Safari 26+) e scrive i file in `ancora-offline/{userId}/{fileKey}` in streaming su disco senza picchi di memoria.
   - Su browser privi di `createWritable()` (Safari iOS 15.2–18.x, Firefox in navigazione privata, JSDOM) ripiega automaticamente su blocchi da 2 MB nello store Dexie `offlineBlobChunks`, senza mai caricare un intero file da 200 MB in un singolo `ArrayBuffer`.
   - Ogni download usa un `fileKey` univoco e aggiorna `offlineDocuments.status = 'ready'` solo dopo la verifica dei byte totali, eliminando il vecchio `fileKey` solo dopo il commit atomico.

3. **Integrità su Garage S3 durante download lunghi e OCR concorrente (esito spike reale):**
   - **Verifica empirica su Garage v1.0.1 (`OfflineSyncAndDownloadIntegrationTest`):** quando `OcrPipelineService` sovrascrive la stessa chiave `render.pdf` durante un download a blocchi `Range`, **Garage v1.0.1 non restituisce `412 Precondition Failed` su `If-Match`**, ma risponde `206 Partial Content` esponendo un nuovo header `ETag` stabile e diverso dal precedente.
   - Di conseguenza `offlineContentStore.ts` invia `If-Match: <etag>` (compatibile con S3/R2 standard) **e** confronta l'header `ETag` e il totale `Content-Range` su ogni blocco da 2 MB, più `bytesWritten === expectedTotal` a fine download. In caso di cambio file scarta il file parziale e riparte una volta da capo.
   - Gli URL firmati (`NF-05`, TTL 5 min) vengono rinnovati 45 s prima della scadenza con il parametro `intent=offline`, che impedisce a `LibraryService` e `MediaTranscriptService` di sporcare `last_opened_at`.

4. **Lettori locali a zero picco RAM e continuità di studio:**
   - **PDF (`PdfReaderView`):** `LocalBlobPdfRangeTransport` estende `PDFDataRangeTransport` leggendo fette da 64 KB con `blob.slice().arrayBuffer()`.
   - **Ebook (`rangeEbookLoader` + `EbookReaderView`):** `openLocalEbook` copre EPUB e CBZ via `ZipReader(new BlobReader(blob))` più FB2, MOBI e AZW3 dal `Blob` locale, tutti filtrati dalla stessa sanitizzazione HTML (`NF-06`).
   - **Media (`MediaReaderView`):** per i video caricati il download predefinito è la sola traccia audio Opus + trascrizione completa (~21 MB/ora), con opzione esplicita per il video 480p quando pronto (`hasLowVideo`). Online con solo audio locale il video resta fruibile in streaming e il file locale viene usato in «Solo audio»; offline il lettore blocca il video con spiegazione. YouTube resta sempre solo online (`F-70`).
   - **Apertura immediata e posizione (`ReaderPage` + `offlineSync`):** se un contenuto è già pronto sul dispositivo si apre subito dal `Blob` locale senza attendere la rete; la posizione server arrivata in background si applica solo se l'utente non si è già spostato. Le posizioni modificate offline sono deduplicate nell'outbox (max 1 per `(userId, documentId)`) e sincronizzate via `/api/v1/sync`.

5. **Correzione della paginazione di `GET /api/v1/sync` (`AnnotationService`, `CardService`, `offlineSync`):**
   - Aggiunto cursore composito Base64 URL-safe `(updated_at, id)` indipendente per ognuno dei 4 flussi (`highlights`, `notes`, `positions`, `cards`), includendo `hasMore` anche su `reading_positions`.
   - `syncNow` ripete il pull finché `hasMore === false`, applica `positions` in `readingPositions` e salva `lastServerTime` solo a giro completato, rendendo affidabile `/study` e `/review` offline anche con migliaia di carte.

6. **Bootstrap offline fail-closed e budget JS iniziale `<= 200 KB` (`NF-20`):**
   - Lo snapshot non segreto della sessione (`offlineSession.ts`) vive in `localStorage` (validità 30 giorni allineata a Spring Session `F-02`), lasciando Dexie (~34 KB gzip) e i pannelli offline (`DocumentOfflineCard`, `ProfileOfflineSection`) completamente fuori dal bundle iniziale tramite `React.lazy` e `import()` dinamici.
   - `AuthProvider` applica un timeout di 8 s su `/api/v1/me` e tratta errori di rete, timeout, `502/503/504` e risposte non-JSON (captive portal) come server irraggiungibile (modalità offline); `401/403` e logout cancellano **solo** lo snapshot sessione, preservando `outbox` e file isolati per `userId` (`F-144`). `deleteAccount` (`F-04`) cancella invece tutto lo spazio locale dell'utente.
   - Ad ogni avvio online con contenuti scaricati, `warmReaderChunksIfNeeded` rimette in cache in background i chunk JS e `pdf.worker.min.mjs` della release corrente; `sw.js` (`v17`) mantiene invariate le regole di sicurezza `NF-05` e limita la crescita di `ASSETS_CACHE`.

7. **Progetti offline esclusi e trasparenza privacy:**
   - `/projects/:projectId` offline mostra «Progetti disponibili online» con link alle singole fonti scaricate.
   - L'informativa privacy nell'app (`LegalPages.tsx`), nella landing (`legalCopy.mjs`) e nella sezione Profilo dichiara esplicitamente che i file scaricati offline restano non cifrati sul disco locale del dispositivo fino a rimozione o eliminazione dell'account.

## Conseguenze e note operative

- **VPS / `docs/MANUALE-VPS.md`:** nessuna nuova migrazione Flyway, nessuna nuova variabile d'ambiente, nessun allargamento CSP (`blob:` già consentito in `frontend/nginx.conf` e `infra/nginx/local-gateway.conf`) e nessun passo manuale aggiuntivo sulla VPS.
- **Test E2E multi-browser:** lo scenario di riavvio a freddo da offline con Service Worker è verificato su Chromium; su WebKit e Firefox in Playwright il ciclo di vita offline del Service Worker presenta limiti noti del runner e va integrato con la prova manuale su iPhone reale (PWA aggiunta alla schermata Home su iOS 26 e iOS 18).
