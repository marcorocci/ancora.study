# ADR 0009 — Importazione Playlist YouTube, Raggruppamento nei Progetti e Sottotitoli Multipli (Fase 18)

- **Stato:** Approvato
- **Data:** 4 dicembre 2026
- **Piano di riferimento:** [`docs/fase-18.md`](../fase-18.md)
- **Requisiti correlati:** `F-180`–`F-184`, `F-04`, `F-05`, `F-14`, `F-61`, `F-70`, `F-71`, `F-79`, `F-93`, `F-110`–`F-115`, `NF-01`, `NF-04`, `NF-07`, `NF-12`, `NF-14`, `NF-20`, `NF-30`–`NF-33`, `NF-46`

## Contesto

Ancora supporta già singoli video YouTube via player ufficiale (`F-70`) e i Progetti di Studio multi-sorgente (`F-110`), ma chi studia corsi universitari, seminari o serie di lezioni organizzate in playlist YouTube pubbliche o non in lista (*unlisted*) doveva incollare decine di URL uno alla volta. Inoltre, importare 20–100 episodi in un colpo solo pone tre problemi strutturali:

1. **Conformità YouTube e costi dei sottotitoli:** non è consentito scaricare audio/video da YouTube né effettuare scraping dei sottotitoli dalla VPS (`SPEC.md`, `NF-14`), né si vuole imporre un costo di API esterne di terze parti.
2. **Ordine della Libreria:** 40 episodi di un videocorso riversati nella griglia piatta *Tutti i contenuti* soffocherebbero i libri e le dispense dell'utente, senza tuttavia voler introdurre un concetto parallelo di "cartelle" ridondante rispetto ai Progetti di Studio e ai `#tag`.
3. **Sicurezza dei dati di studio e protezione Studio AI:** cancellare un progetto con molti video importati deve permettere di fare pulizia su richiesta esplicita senza rischiare mai di perdere note, sottolineature, flashcard o artefatti Studio, e il Tutor/Studio AI non deve bruciare crediti Pro (`spent_micros`) su progetti composti solo da video privi di trascrizione.

## Decisioni

1. **Import selettivo a due fasi (`preview` + `import`) su YouTube Data API v3 ufficiale (`F-180`):**
   - `POST /api/v1/media/youtube/playlist/preview` legge esclusivamente metadati tramite API ufficiale (`playlists.list`, `playlistItems.list` paginato fino a `250` elementi, `videos.list` a blocchi da `50`) senza scrivere su DB né su Garage S3. Le playlist `private` rispondono `404`; le liste speciali (`WL`, `LL`, `LM`, `HL`, `RD*`, `FL*`, `UL*`) sono rifiutate (`400`) come playlist (mentre restano importabili come video singolo quando accompagnate da un `v=` valido).
   - Uno snapshot in memoria limitato (`max 200` voci, TTL `5 minuti`, solo quando attivo `YOUTUBE_API_KEY`) evita di rileggere due volte le API tra anteprima e importazione. Gli errori `quotaExceeded` / `dailyLimitExceeded` vengono tradotti in `503 youtube-quota-exceeded`.
   - `POST /api/v1/media/youtube/playlist/import` applica una soglia di conferma esplicita sopra i `15` video (`confirmLargeImport = true`), un tetto di `100` video per importazione e un tetto di `200` sorgenti per progetto.
   - Tutto l'I/O di rete (YouTube Data API, copertine WebP verso Garage S3, eventuali caption OAuth) avviene **fuori** dalla transazione DB; la sezione critica DB usa `TransactionTemplate` + `pg_advisory_xact_lock` per utente, deduplica per `(user_id, youtube_video_id)` rispettando `hidden_at IS NOT NULL` (`F-93`), e in un blocco `finally` elimina da S3 eventuali copertine caricate ma non committate (concorrenza sicura e zero file orfani).
   - `LogSanitizer` redige esplicitamente le chiavi Google (`AIza...`), i query param `key=` / `api_key=` / `access_token=` e i campi `playlistUrl` / `autoTagName` (`NF-12`).

2. **Raggruppamento nei Progetti senza nuove entità "Cartella" (`Opzione 3A`, `F-181`):**
   - La migrazione `V16__youtube_playlists_and_grouped_sources.sql` aggiunge `study_projects.youtube_playlist_id VARCHAR(64)` e `study_project_sources.grouped_in_project BOOLEAN NOT NULL DEFAULT FALSE`.
   - Solo i video **nuovi** importati direttamente in un Progetto (e gli episodi già raggruppati in altri progetti) ricevono `grouped_in_project = TRUE`; un video standalone preesistente in Libreria mantiene `grouped_in_project = FALSE` e i propri `#tag`.
   - `GET /api/v1/documents` accetta `includeGrouped` (predefinito `false`) e nasconde i documenti raggruppati **solo** nella vista predefinita non filtrata; qualsiasi ricerca (`q`, `/search`), filtro (`category`, `format`, `tagId`), il selettore sorgenti (`ProjectSourcesModal`, ora con `useInfiniteQuery` e `includeGrouped=true`) o il toggle esplicito «Episodi dei progetti» (`includeGrouped=true`) li mostra normalmente.
   - Se l'utente possiede solo progetti con episodi raggruppati (`allItems.length === 0` nella griglia predefinita), `LibraryPage` mantiene comunque visibile la sezione `home-projects-section` con accesso rapido agli episodi (`ProjectQuickEpisodesSheet`) e il CTA per mostrare tutti gli episodi.

3. **Sottotitoli a costo zero (`Strada A`) e abbinamento multiplo `.srt`/`.vtt` (`F-182`):**
   - Nessun download audio/video da YouTube e nessuna API esterna a pagamento. Per il canale personale collegato via OAuth (`F-71`), l'import automatico delle caption ufficiali durante l'import playlist è limitato ai primi `5` nuovi video per proteggere la quota giornaliera Google (`200` unità per `captions.download`).
   - Per tutti gli altri video, l'utente può incollare/caricare la trascrizione on-demand sul singolo video (`F-71`) oppure aprire **«Abbina .srt / .vtt»** (`ProjectBatchSubtitlesModal`, lazy-loaded) nel workspace del progetto: un matcher deterministico a 3 livelli (ID `[videoId]`, numero episodio `Lezione N`/`Ep N`, token Jaccard) propone l'abbinamento senza ambiguità e invia i file in coda sequenziale (`1` alla volta) a `POST /api/v1/media/{id}/transcript` (con `batchUpdate` lato backend), escludendo deliberatamente `/transcript` dal limite `checkUpload` (`30/min`).

4. **Protezione Studio AI/Tutor e scaling `ProjectRetrievalService` (`F-183`):**
   - `ProjectRetrievalService` sostituisce il loop N+1 sulle sorgenti con `3` query batch SQL, salta `ensureDocumentIndexed` per i media senza trascrizione pronta, usa un contatore esplicito `contentBlocksAdded` per evitare falsi positivi da titoli come `[S01E01]`, e aggiunge un passaggio FTS trasversale top-24 su tutte le sorgenti (fino a 200) per non perdere risposte oltre la 25ª lezione.
   - Se le sorgenti AI abilitate non hanno alcun testo indicizzato né trascrizioni pronte (e non è presente un ritaglio immagine nel Tutor), `ProjectRetrievalService` risponde `400 range-empty` **prima** di prenotare crediti Pro (`resolveAndReserveForAction`) o invocare l'LLM (`0` addebiti `spent_micros`).

5. **Pulizia opzionale e conservativa all'eliminazione del Progetto (`F-184`):**
   - `DELETE /api/v1/projects/{id}` mantiene il comportamento conservativo predefinito (`deleteGroupedVideosWithoutStudyData=false`, `F-110`), ma supporta `?deleteGroupedVideosWithoutStudyData=true` tramite un dialogo accessibile (`DeleteProjectConfirmDialog`, spunta disattiva di default e mostrata solo se `groupedSourceCount > 0`).
   - Nella stessa transazione DB (bloccando i candidati `FOR UPDATE OF d` prima di cancellare il progetto) vengono eliminati **solo** i documenti `media_source = 'youtube'` con `grouped_in_project = TRUE` nel progetto eliminato, non presenti in altri progetti, non nascosti (`hidden_at IS NULL`) e privi di `highlights`, `notes`, `cards` attivi (`deleted_at IS NULL`) e di `study_artifacts` su singolo documento. Le copertine S3 vengono rimosse in batch solo dopo il commit.

6. **Integrazione nativa di `MediaReaderView` nel Workspace Progetto a 3 colonne (`embedded`):**
   - Quando `ReaderPage` renderizza una sorgente `media` dentro `/projects/:projectId`, passa `embedded={true}` a `MediaReaderView` e `YouTubeEmbeddedPlayer` (mentre `/read/:id` standalone resta invariato): `MediaReaderView` omette la propria barra superiore da 56 px (eliminando la duplicazione di freccia indietro, titolo, Quaderno e pulsante `AI`), sostituisce `min-h-screen` con un layout flex vincolato al contenitore senza doppio scroll né `<main>` annidato, e dispone player 16:9 compatto in alto + trascrizione a larghezza piena scorrevole sotto anziché comprimere una griglia a 4 colonne.
   - L'intestazione unificata del Progetto mostra il minutaggio (`mm:ss / mm:ss`) al posto di `% del libro` e offre il pulsante Quaderno anche su mobile per le sorgenti media; la scheda sinistra `Indice` si sincronizza con i capitoli media (`onChaptersReady`) e il salvataggio di `.srt`/`.vtt` o trascrizione incollata aggiorna immediatamente il badge nella colonna `Sorgenti`.

## Conseguenze e note operative

- **VPS / `docs/MANUALE-VPS.md`:** nessuna nuova variabile d'ambiente obbligatoria né modifica a `docker-compose` o `backend-worker`; `YOUTUBE_API_KEY` (già prevista) abilita l'importazione di playlist pubbliche/non in lista per tutti gli utenti. La migrazione `V16__youtube_playlists_and_grouped_sources.sql` è additiva e applicata automaticamente da Flyway all'avvio di `backend-api`.
- **Bundle iniziale (`NF-20`):** `youtubePlaylistApi.ts` e tutti e quattro i nuovi modali/sheet (`YouTubePlaylistImportModal`, `ProjectBatchSubtitlesModal`, `DeleteProjectConfirmDialog`, `ProjectQuickEpisodesSheet`) sono caricati esclusivamente con `React.lazy`, preservando il tetto `<= 200 KB` gzip.
