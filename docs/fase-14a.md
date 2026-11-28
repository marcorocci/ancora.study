# Piano di Implementazione — Fase 14A: Offline Completo dei Contenuti («Scarica sul dispositivo»)

**Data:** 28 novembre 2026 · **Ramo:** `feat/fase14a-offline-contenuti` (da `master` @ `077e178`)
**Ambito:** sola Parte A (offline completo dei contenuti e ripasso offline). La sintesi vocale (TTS) resta la Fase 14B su ramo separato.

**Regola delle prove:** ogni affermazione sul codice esistente ha il riferimento `file:riga` verificato leggendo la funzione per intero; ciò che non è verificabile a tavolino è marcato **[Assunzione]** e verificato con una prova pratica nello Step 1.

---

## 1. Obiettivo e requisiti

### Obiettivo
Consentire all'utente di scaricare sul proprio dispositivo singoli PDF, ebook (EPUB, CBZ, FB2, MOBI, AZW3 e documenti convertiti in EPUB) e file audio/video caricati, insieme a copertina, trascrizione completa, capitoli e annotazioni. Senza rete l'utente può riaprire l'app a freddo, leggere o ascoltare, sottolineare, prendere note, spostare la posizione di lettura e ripassare le flashcard; al ritorno della rete le modifiche si sincronizzano.

### Requisiti esistenti coinvolti (tutti verificati in `docs/SPEC.md`)
`F-02`, `F-04`, `F-05`, `F-15`, `F-20`–`F-22`, `F-30`–`F-33`, `F-50`–`F-55`, `F-60`, `F-70`, `F-76`–`F-80`, `F-120`–`F-122`, `NF-03`, `NF-05`, `NF-06`, `NF-10`, `NF-20`–`NF-27`, `NF-30`–`NF-33`.

### Nuovi requisiti definiti in `docs/SPEC.md` (`F-140`–`F-144`)

| ID | Requisito | Criterio di accettazione |
| --- | --- | --- |
| `F-140` | «Rendi disponibile offline» / «Rimuovi dal dispositivo» per PDF, ebook e audio/video caricati e pronti; mai per YouTube (`F-70`). Per i video: di default audio Opus + trascrizione, opzione «Scarica anche video 480p» se pronta. Avanzamento, annullamento, controllo spazio | Il contenuto scaricato ha lo stato «Offline» in Libreria e Dettaglio; l'annullamento libera subito lo spazio; con spazio insufficiente compare un messaggio chiaro e i download esistenti restano integri; un file cambiato sul server durante il download non viene mai salvato come pronto |
| `F-141` | Avvio e apertura senza rete: sessione offline valida 30 giorni dall'ultimo accesso riuscito (`F-02`), codice dei lettori in cache anche dopo un aggiornamento dell'app, Libreria con filtro «Offline», lettura PDF/ebook a blocchi dal file locale, riproduzione media locale con trascrizione e capitoli | Con rete spenta e ricaricamento completo l'utente apre Libreria, un PDF, un EPUB e un audio scaricati senza errori; con rete lenta o server irraggiungibile l'app entra in modalità offline entro 8 s invece di restare in caricamento |
| `F-142` | Studio offline: posizione di lettura (`F-22`), sottolineature, note, flashcard e ripasso FSRS su tutte le carte dell'utente, inviati a `POST /api/v1/sync` al ritorno online; avviso chiaro per AI, Tutor, Traduci, YouTube e Progetti | Le modifiche offline compaiono subito e arrivano al server al ritorno online; il mazzo offline contiene tutte le carte dell'utente anche oltre 200; posizioni aggiornate su un altro dispositivo arrivano su questo |
| `F-143` | Gestione dello spazio: nuova versione sul server (OCR, nuova trascrizione) segnalata con «Aggiorna»; copia locale rimossa con l'eliminazione del contenuto (`F-15`) o dell'account (`F-04`); sezione in Profilo con elenco, spazio usato, rimozione singola o totale, modifiche in coda | Dopo un OCR o una nuova trascrizione la copia locale risulta aggiornabile; eliminando un libro la copia sparisce; dal Profilo si libera spazio anche offline |
| `F-144` | Separazione per utente: dati e file locali separati per `user_id`; logout e `401/403` chiudono subito la sessione offline (le modifiche non ancora inviate restano e partono al nuovo accesso dello stesso utente); i file scaricati restano sul dispositivo fino a rimozione o eliminazione account e lo dice l'informativa | Un secondo utente che accede dall'app sullo stesso browser non vede i contenuti del primo; dopo il logout l'avvio offline porta a `/login`; l'informativa spiega che i contenuti scaricati restano sul dispositivo, non cifrati, finché non vengono rimossi |

### Decisioni confermate con Marco
1. 14A prima, 14B (TTS) dopo, su rami separati.
2. Video caricati: audio Opus + trascrizione di default, opzione «Scarica anche video 480p» se pronta.
3. Logout: chiude la sessione offline, conserva i file isolati per `userId`; `Elimina account` (`F-04`) cancella tutto.
4. Ripasso FSRS offline (`/study` e `/review`) incluso in 14A.
5. Progetti (`/projects/:id`) fuori ambito: offline mostrano «Disponibile online» con link alle eventuali fonti scaricate.
6. Correzione del bug di paginazione di `/api/v1/sync` inclusa.

---

## 2. Regole che devono restare sempre vere (invarianti)

1. **Pronto significa integro.** Un contenuto è offline solo se `offlineDocuments.status === 'ready'` e il file esiste, ha i byte attesi ed è stato scaricato tutto con lo stesso ETag. Download interrotti non lasciano righe pronte né blocchi orfani.
2. **Separazione per `userId` (`NF-03`)** in ogni tabella IndexedDB e in ogni directory OPFS (`ancora-offline/{userId}/`).
3. **Sessione offline fail-closed.** Solo `401/403` o logout cancellano la sessione offline, e cancellano **solo** quella: la coda delle modifiche (`outbox`) e la cache annotazioni restano. Errore di rete, timeout (8 s), `502/503/504` o risposta non-JSON attivano la modalità offline se la sessione salvata ha meno di 30 giorni (`F-02`).
4. **Mai YouTube offline (`F-70`).**
5. **Service worker invariato su `NF-05`:** nessun `/api/*` né URL firmato S3 in Cache Storage; i file privati stanno solo in OPFS/IndexedDB.
6. **Nessun file intero in RAM:** PDF letti a blocchi da 64 KB con `blob.slice()`, ebook ZIP con `BlobReader`, ripiego IndexedDB scritto e letto a blocchi da 2 MB.
7. **Posizione (`F-22`):** al massimo una operazione `position` in coda per `(userId, documentId)`; vince il timestamp più recente (`AnnotationService.applySyncPositionUpsert`, `AnnotationService.java:1128-1143`).
8. **Sincronizzazione completa:** il pull continua finché il server segnala altri dati (`hasMore = true`); nessun elemento viene saltato anche oltre 200 elementi o con timestamp identici.
9. **Pulizia deterministica:** eliminare un contenuto (`F-15`) rimuove la copia locale; eliminare l'account (`F-04`) rimuove tutti i dati locali dell'utente.
10. **Bundle iniziale `<= 200 KB` gzip (`NF-20`):** Dexie e il motore offline non entrano mai nel bundle iniziale (verificato da `check:bundle` e da un test sugli import statici).
11. **Il download non è una lettura:** scaricare o rinnovare un URL firmato con `intent=offline` non modifica `last_opened_at`.

---

## 3. Dati esistenti e migrazione

### Backend (PostgreSQL / Flyway)
- **Nessuna migrazione Flyway.**
- **Quattro modifiche retrocompatibili:**
  1. Paginazione con cursore composito `(updated_at, id)` per tipo su `GET /api/v1/sync` (`AnnotationService.pullSync`, `AnnotationService.java:455-551`, `CardService.pullCardsDelta`, `CardService.java:258-300`), includendo `hasMore` anche su `reading_positions` (`AnnotationService.java:517-534`) e restituendo `nextCursor` quando `hasMore = true`.
  2. `sizeBytes` ed `etag` in `MediaDtos.SignedMediaVariantResponse` (`MediaTranscriptService.java:234-335`) ed `etag` in `LibraryDtos.SignedContentUrlResponse` (`LibraryService.java:561-596`), letti tramite `headObject`.
  3. Parametro opzionale `intent=offline` su `GET /api/v1/documents/{id}/content-url` e `GET /api/v1/media/{id}/content`: salta l'aggiornamento di `last_opened_at` (`LibraryService.java:544`, `MediaTranscriptService.java:314`).
  4. `transcriptUpdatedAt` (calcolato da `MAX(created_at)` di `transcript_segments`, `V8__media_transcripts_chapters_and_consent.sql:48`) esposto in `LibraryDtos.DocumentResponse` per rilevare trascrizioni rifatte a parità di `transcriptStatus = 'ready'`.

### Client (IndexedDB `ancora_offline_v1`, versione attuale 2 — `offlineSync.ts:56-71`)
- **Migrazione Dexie v2 → v3 (solo aggiunte, idempotente):** mantiene invariati i 5 store esistenti (`highlights`, `notes`, `cards`, `outbox`, `syncMeta`), aggiunge l'indice `[userId+entity+documentId]` su `outbox` e aggiunge 5 nuovi store:
  - `readerPrefs`: `userId`
  - `readingPositions`: `[userId+documentId], userId, updatedAt`
  - `offlineDocuments`: `[userId+documentId], userId, status, downloadedAt`
  - `offlineBlobChunks`: `[fileKey+index], fileKey, userId` (blocchi da 2 MB per ripiego IDB + copertine WebP)
  - `offlineTranscripts`: `[userId+documentId], userId`
- **Sessione offline:** `localStorage['ancora.offlineSession.v1']` (soli campi di visualizzazione del profilo + `cachedAt`, zero segreti, zero peso Dexie nel bundle iniziale).
- **Rollback:** i dati sul server restano la sorgente autoritativa; gli store client nuovi sono azzerabili senza perdita di dati.

---

## 4. Codice riusato

- `AnnotationService.pullSync` (`AnnotationService.java:455-551`) e `CardService.pullCardsDelta` (`CardService.java:258-300`): letti per intero; limite 200 righe per tipo, `positions` senza controllo `hasMore`, nessun cursore di paginazione, `serverTime = now` anche con `hasMore = true` → **corretti nello Step 2**.
- `AnnotationService.applySyncPositionUpsert` (`AnnotationService.java:1106-1163`): letto per intero; già supporta `entity = "position"`, `action = "upsert"` con last-write-wins su `updated_at`.
- `ReviewService.applySyncReview` (`ReviewService.java:354-381`): letto per intero; ricalcola FSRS con `effectiveTs` (ora reale del ripasso offline).
- `LibraryService.presignContentUrl` (`LibraryService.java:519-558`) e `MediaTranscriptService.resolveSignedMediaVariant` (`MediaTranscriptService.java:234-335`): letti per intero; entrambi scrivono `last_opened_at = now` → evitato quando `intent=offline`.
- `OcrPipelineService` (`OcrPipelineService.java:267-282`): letto per intero; sovrascrive la stessa chiave `renderKey` su S3 → controllato tramite ETag / `If-Match`.
- `offlineSync.ts` (`offlineSync.ts:187-292`): letto per intero; ignorava `delta.positions` e `delta.hasMore` → **corretti nello Step 3**.
- `AuthRateLimitFilter.java:62-89`: letto per intero; GET e `POST /api/v1/sync` non sono soggetti a rate limit.
- `rangeEbookLoader.ts:50-434`: letto per intero; EPUB/CBZ usano `HttpRangeReader`, mentre FB2/MOBI/AZW3 usano `fetch(signedUrl)` → aggiunte varianti locali per tutti i formati.

---

## 5. Sistemi esterni: stati reali

- **OPFS `FileSystemFileHandle.createWritable()`:** supportato su Chrome, Edge, Firefox e Safari 26+; assente su iOS Safari 15.2–18.x e Firefox in navigazione privata (fonte: MDN). Rilevamento a runtime con ripiego automatico a `offlineBlobChunks` in IndexedDB. **[Assunzione]** comportamento pratico da provare su iPhone reale iOS 26 / iOS 18.
- **Quote WebKit / ITP 7 giorni:** fino al 60% del disco su Safari/PWA standalone (15% in WebView), eviction possibile dopo 7 giorni di inattività nei tab non installati (fonte: WebKit blog). Mitigazione: `navigator.storage.estimate()` con margine 15% / 50 MB, `persist()` chiamato solo su clic utente (su Firefox mostra un prompt), stato `evicted` gestito all'apertura, consiglio Home Screen su iOS in Profilo.
- **Garage S3 + Apache `files.ancora.study`:** URL firmati TTL 5 minuti (`libraryProperties.signedUrlTtl()`), CORS già abilitato per `Range`, `If-Match`, `Content-Range`, `ETag` (`infra/apache/files.ancora.study.conf:31-34`). **[Assunzione]** `If-Match` / ETag su Garage verificati nello Step 1/2 (con fallback sul confronto dell'header `ETag` di ogni blocco).
- **Sessione Spring Session:** `timeout: 30d` (`application.yml:11,40`), allineata alla scadenza della sessione offline (`F-02`).

---

## 6. Casi di errore

| Passaggio | Se fallisce a metà | Se viene ripetuto | Se arriva fuori ordine | Se arriva due volte in parallelo |
| --- | --- | --- | --- | --- |
| Download file (OPFS / IDB a blocchi) | Chiude stream, elimina `.part` / blocchi parziali, conserva la versione precedente; messaggio chiaro + Riprova | Stesso `renderVersion`, `etag` e variante = no-op; versione nuova scrive su chiave temporanea e sostituisce atomicamente a fine verifica | ETag diverso (`412` o header diverso): scarta tutto e riparte 1 volta; se ricambia, errore «Il file è cambiato sul server, riprova» | `activeDownloads` Map per `(userId, documentId)` + `BroadcastChannel`: il secondo clic condivide lo stesso avanzamento |
| Scadenza URL firmato (`> 5 min`) | Rinnovo 45 s prima di `expiresAt`; su `403` da S3 ritenta 1 volta rinnovando l'URL dallo stesso offset | Non riscarica i blocchi già scritti | Non applicabile | Un solo controller per documento |
| Verifica byte finale | `bytesWritten !== expectedBytes`: rifiuta e pulisce, mai `'ready'` | — | — | — |
| Trascrizione, capitoli, copertina, annotazioni | Trascrizione `ready` obbligatoria (retry 1x poi fallisce il download); copertina best-effort (segnaposto) | Upsert idempotente per `[userId+documentId]` | Confronto `transcriptUpdatedAt` e `updatedAt` | Protetto dal lock documento |
| Cache chunk JS/worker lettori | Retry 1x, poi avviso chiaro | Gratis (Cache First in `sw.js`) | Dopo ogni rilascio i nomi cambiano: ad ogni avvio online con `>= 1` contenuto offline si rimettono in cache lettori, ripasso e Quaderno | Promesse deduplicate per tipo |
| Bootstrap `/api/v1/me` | `401/403`: cancella solo `authSession` e va a `/login`. Errore rete, timeout 8 s, `502/503/504` o risposta non-JSON: usa `authSession` se `< 30 gg` | Rivalida su `online`; se `401`, esce e svuota le cache in memoria | `authEpoch` scarta risposte lente partite prima del logout | Richieste deduplicate |
| Salvataggio posizione + sync | Salvato subito in `readingPositions` e `outbox`; ritenta su `online` / `visibilitychange` | Idempotente su `opId` | Last-write-wins su `updated_at` | `activeFlushPromise` serializza i flush |
| Pull sync paginato | Cursore salvato solo dopo pagina applicata; `serverTime` salvato solo con `hasMore = false` | Upsert idempotente per `id` | Cursore composito `(updated_at, id)` evita salti con timestamp uguali | Serializzato dentro `activeFlushPromise` |
| Eviction OS / Safari | File mancante all'apertura → stato `'evicted'`; online fallback streaming + avviso, offline messaggio chiaro | Riscaricando torna `'ready'` | — | Idempotente |

---

## 7. Tempo e versioni

- **File cambiato durante il download (OCR):** `If-Match: <etag>` e confronto `ETag` ad ogni blocco da 2 MB + verifica `bytesWritten === expectedBytes`.
- **Aggiornamento dell'app (nuovi hash Vite):** ad ogni avvio online, se l'utente ha almeno un contenuto offline `'ready'`, il client esegue in background il warming dei chunk di `ReaderPage`, `StudioWorkspacePanel`, `ReviewSessionPage` e dei lettori dei `renderKind` scaricati (`pdf.worker.min.mjs` incluso). `sw.js` (`v17`) rimuove le vecchie cache al `activate`.
- **Rete lenta o server giù:** timeout di 8 s su `/api/v1/me` e apertura immediata dal file locale in `ReaderPage` se già scaricato e aggiornato; `502/503/504` e risposte HTML (captive portal) trattati come server irraggiungibile.
- **Scadenza URL firmati (5 min):** rinnovo automatico a `expiresAt - 45 s` senza ripartire da zero.

---

## 8. Limiti del dispositivo e budget misurati

- **Memoria:** PDF letti con `LocalBlobPdfRangeTransport` (64 KB via `blob.slice()`), ebook ZIP con `BlobReader`, ripiego IndexedDB a blocchi da 2 MB (`offlineBlobChunks`) letti on-demand con `new Blob(chunks)` o slice per blocco senza mai allocare un singolo `ArrayBuffer` da centinaia di MB.
- **Spazio:** margine minimo 15% e almeno 50 MB liberi prima di iniziare un download; gestione esplicita di `QuotaExceededError`.
- **Browser vecchi:** iOS Safari `< 26` e Firefox privato usano automaticamente il ripiego `offlineBlobChunks` in IndexedDB.
- **Budget JS iniziale (`NF-20 <= 200 KB` gzip):**
  - Misura attuale su `master` (`node frontend/scripts/check-bundle-size.mjs`): **176,4 KB gzip** (`index` 158,3 KB + `vendor` 18,0 KB), margine **23,6 KB**.
  - Chunk `offlineSync` (include `dexie`): **33,9 KB gzip** (già fuori dal bundle iniziale).
  - Vincolo progettuale: `offlineSession.ts` usa solo `localStorage` (~0,5 KB); nessuna pagina del bundle iniziale (`AuthProvider`, `LibraryPage`, `DocumentDetailPage`, `ProfilePage`, `StudyPage`) importa staticamente `dexie`, `offlineSync` o `offlineContentStore`; i pannelli offline dedicati usano `import()` / `React.lazy`.

---

## 9. Risorse condivise e interazioni tra funzioni

- **Storage del browser:** quota condivisa tra App Shell, coda annotazioni/ripassi, Share Target e file offline; il margine 15%/50 MB impedisce ai download di bloccare il salvataggio delle sottolineature.
- **Video con solo audio scaricato:** online il video si guarda normalmente in streaming e il file locale si usa in modalità «Solo audio»; offline il pulsante video è disattivato con spiegazione.
- **OCR / trascrizioni:** `renderVersion` e `transcriptUpdatedAt` segnalano «Aggiornamento disponibile» senza perdere la copia funzionante fino al completamento del nuovo download.
- **Eliminazioni:** `deleteDocument` (`F-15`) rimuove subito la copia offline; `deleteAccount` (`F-04`) cancella tutto lo spazio locale dell'utente.
- **Schede multiple:** `BroadcastChannel('ancora-offline-v1')` propaga gli aggiornamenti di stato tra tab.

---

## 10. Punti di ingresso dell'utente

- `/`: offline porta a `/study` se ci sono carte locali dovute, altrimenti `/library`; senza sessione valida va a `/login`.
- `/library`: online mostra badge «Offline» e filtro «Offline»; offline mostra i contenuti scaricati con copertine locali e disattiva upload/aggiunta.
- `/documents/:id`: controlli «Rendi disponibile offline» (per video: Audio Opus default + scelta Video 480p se pronta), progresso, Annulla, Aggiorna, Rimuovi; su YouTube l'azione è assente con spiegazione; offline apre da snapshot locale.
- `/read/:id`: online con copia locale aggiornata apre subito da locale e applica la posizione server solo se l'utente non si è ancora spostato; offline apre PDF, ebook (tutti i formati) e media con trascrizione/capitoli; AI/Tutor/Traduci mostrano avviso offline.
- `/projects/:id`: offline mostra «Disponibile online» con link alle singole fonti scaricate.
- `/study` e `/review`: offline usa le carte in IndexedDB (`due <= now`, filtro per libro) e accoda le valutazioni FSRS nell'outbox (`NF-25`).
- `/profile`: nuova sezione «Spazio offline sul dispositivo» (elenco, peso, spazio stimato, rimozione singola/totale, coda sync, tip iOS Home Screen), usabile anche offline.
- Parametri URL (`?highlight=`, `?document=`): preservati anche in avvio offline.

---

## 11. Processi e configurazione

- **frontend:** motore offline, bootstrap `AuthProvider`, lettori locali, UI e traduzioni IT/EN, `sw.js` (`v17`).
- **backend-api:** paginazione sync, `sizeBytes`/`etag`, `intent=offline`, `transcriptUpdatedAt`.
- **backend-worker:** nessuna modifica.
- **landing:** una riga nell'informativa (`landing/src/i18n/legalCopy.mjs`) sui contenuti scaricati sul dispositivo.
- **Variabili d'ambiente / CSP / CSRF / Manuale VPS:** nessuna nuova variabile, nessun allargamento CSP (`blob:` già autorizzato in `frontend/nginx.conf:14` e `infra/nginx/local-gateway.conf:17`), nessuna esenzione CSRF, nessun passo nuovo sulla VPS (registrato in `ADR 0006`).

---

## 12. Sicurezza e privacy

- Nessun segreto in `localStorage`, IndexedDB o OPFS.
- Separazione rigida per `userId` in tutti gli store e cartelle OPFS; revoca `ObjectURL` e pulizia cache in memoria al cambio utente (`NF-03`).
- Trasparenza privacy: i file scaricati restano non cifrati sul dispositivo finché non vengono rimossi dall'utente o all'eliminazione dell'account (`F-04`); dichiarato esplicitamente in `frontend/src/pages/LegalPages.tsx`, `landing/src/i18n/legalCopy.mjs` e in `/profile`.
- Ebook offline (`NF-06`): stessa sanitizzazione `sanitizeBookBodyHtml` e stesso iframe isolato.

---

## 13. Verifica

- **Backend (`mvn -B -f backend/pom.xml clean verify`, JaCoCo `>= 80%`):** sync paginato con > 200 carte/sottolineature/posizioni (inclusi timestamp identici) e isolamento multiutente; `sizeBytes`/`etag` firmati + `400` YouTube + `404` altro utente; `intent=offline` non tocca `last_opened_at`; `transcriptUpdatedAt` aggiornato dopo nuova trascrizione.
- **Frontend (Vitest `>= 70%`):** test completi su `OfflineContentStore`, `AuthOfflineBootstrap`, `Fase14aOfflineFlows`, tutti i formati ebook locali, media audio-only online/offline, parità IT/EN (`NF-32`), guardia anti-import statico di `dexie`/motore offline nel bundle iniziale (`NF-20`).
- **Bundle & Landing:** `pnpm --dir frontend run build && pnpm --dir frontend run check:bundle` (`<= 200 KB` gzip); `pnpm --dir landing run typecheck && pnpm --dir landing run build && pnpm --dir landing run check:bundle && pnpm --dir landing run test:e2e`.
- **E2E (`frontend/e2e/fase14a-offline-contenuti.spec.ts`):** `390 px` + `1280 px`, `setOffline(true)` + cold reload + lettura PDF/EPUB/Audio + sottolineatura + ripasso FSRS + reconnect sync + `0` violazioni `axe-core` WCAG 2.1 AA + touch `>= 44 px` + tema chiaro/scuro. Nota documentata in ADR sui limiti SW di WebKit/Firefox in Playwright.
- **Infra & igiene:** `docker compose config -q` sui due file e `git diff --check` pulito (`0` CRLF).
- **Prove a mano:** iPhone (iOS 26 / iOS 18) PWA installata + Android Chrome con modalità aereo.

---

## 14. Domande aperte

Nessuna: tutte le scelte di prodotto sono confermate con Marco; le due assunzioni tecniche (ETag/`If-Match` su Garage, OPFS su iOS) hanno ripieghi definiti e verifica esplicita.

---

## 15. Revisione critica

Eseguita il 28 novembre 2026 sul codice reale prima dell'esecuzione. Problemi trovati e corretti in questa versione:
1. Sforamento del bundle `NF-20` (176,4 KB + Dexie 33,9 KB) → sessione in `localStorage`, lazy loading rigoroso e guardia statica nei test.
2. Bug di paginazione a 200 elementi in `GET /api/v1/sync` + `hasMore` ignorato → cursore composito `(updated_at, id)` lato server e loop lato client.
3. Posizioni dal server ignorate in `offlineSync.ts` → applicazione e salvataggio in `readingPositions`.
4. Corruzione PDF se l'OCR riscrive la stessa chiave durante il download → controllo ETag / `If-Match` e verifica byte finale.
5. Ripiego IndexedDB in un solo Blob (picco RAM su iPhone vecchi) → salvataggio a blocchi da 2 MB (`offlineBlobChunks`).
6. Rilasci che invalidano i nomi dei chunk JS dei lettori → re-warming in background ad ogni avvio online.
7. Timeout assente su `/api/v1/me` e apertura lenta in `ReaderPage` → timeout 8 s e apertura immediata dal file locale.
8. `502/503/504` e captive portal trattati come logout → trattati come server irraggiungibile.
9. Protezione esplicita di `outbox` su `401/403` e logout.
10. `last_opened_at` sporcato dal download → parametro `intent=offline`.
11. Formati ebook FB2/MOBI/AZW3 mancanti → aggiunte varianti locali.
12. Comportamento definito per video con solo audio scaricato (online vs offline).
13. Rilevamento trascrizioni rifatte tramite `transcriptUpdatedAt`.
14. Trasparenza sui file non cifrati sul dispositivo aggiunta nell'informativa (app e landing) e in `F-144`.
15. Progetti offline esplicitamente esclusi dall'ambito 14A.
