# Piano di Implementazione — Fase 18: Importazione Playlist YouTube e Sottotitoli Multipli nei Progetti di Studio

**Data:** 4 dicembre 2026 · **Ramo:** `feat/fase18-youtube-playlist` (da `master` @ `9c0717d`)

**Ambito:** Importazione selettiva di playlist YouTube **pubbliche o non in lista (`unlisted`)** tramite `YouTube Data API v3` (senza mai scaricare flussi audio/video né fare scraping dalla VPS), trasformazione predefinita in **Progetto di Studio** ordinato con raggruppamento pulito nella Libreria (`grouped_in_project`), rimozione opzionale dei soli video senza dati di studio all'eliminazione del Progetto, e flusso a costo API zero (`Strada A`) per l'abbinamento multiplo di sottotitoli `.srt`/`.vtt` con protezione del contesto Studio AI / Tutor fino a `200` sorgenti.

**Regola delle prove:** ogni affermazione sul codice esistente cita `file:riga` verificato leggendo la funzione per intero; le misure sul bundle sono state eseguite sul codice attuale e la revisione critica indipendente è documentata in Sezione 15.

---

## 1. Obiettivo e requisiti

### Obiettivo
Permettere agli studenti di importare in pochi secondi un intero corso o videocorso da una playlist YouTube **pubblica o non in lista (`unlisted`)** — rifiutando le playlist private e rispettando rigorosamente i Termini di Servizio di YouTube (`F-70`, `F-71`) — trasformandola di default in un **Progetto di Studio** ordinato dalla prima all'ultima lezione senza inondare la griglia dei libri in Libreria. Affiancare un flusso a costo API zero (`Strada A`) per caricare e abbinare in blocco più file `.srt`/`.vtt` alle lezioni multimediali del progetto, garantendo paginazione coerente, quote protette e contesto AI multi-sorgente privo di allucinazioni o addebiti indebiti fino a `200` sorgenti.

### Requisiti esistenti coinvolti (verificati in `docs/SPEC.md`)
`F-01`, `F-04`, `F-05`, `F-08`, `F-12`–`F-15`, `F-35`, `F-47`, `F-48`, `F-61`, `F-70`, `F-71`, `F-73`, `F-79`, `F-93`, `F-110`–`F-116`, `F-123`, `F-140`–`F-142`, `F-160`–`F-165`, `NF-03`, `NF-04`, `NF-07`, `NF-12`, `NF-14`, `NF-20`, `NF-23`, `NF-24`, `NF-30`–`NF-34`, `NF-46`.

### Nuovi requisiti definiti in `docs/SPEC.md` (`F-180`–`F-184`)
- **`F-180` — Riconoscimento URL e anteprima senza scritture (`POST /api/v1/media/youtube/playlist/preview`):** riconosce `playlist?list=...`, `watch?v=...&list=...`, `youtu.be/...?list=...`, `/embed/videoseries?list=...` e `music.youtube.com`; denylist esplicita per liste personali o Mix infiniti (`WL`, `LL`, `LM`, `HL`, `RD*`, `FL*`, `UL*`: `400` se incollati come sola playlist, import diretto del singolo video se accompagnati da `v=` valido); scelta esplicita *«Solo questo video»* vs *«Intera playlist»* sugli URL con `v=` + `list=` valido; lettura via `YouTube Data API v3` (`playlists.list`, `playlistItems.list` fino a `250` elementi, `videos.list` a blocchi di `50`), rifiuto delle playlist `private` (`404`), scarto e conteggio dei video `private`/rimossi/takedown (`skippedUnavailableCount`) e segnalazione dei video già presenti in Libreria (`alreadyInLibrary`, `existingDocumentId`).
- **`F-181` — Importazione selettiva, guardie di numerosità e deduplicazione (`POST /api/v1/media/youtube/playlist/import`):** selezione da `1` a `100` episodi per richiesta (`400` oltre `100`), conferma esplicita obbligatoria oltre `15` episodi (`confirmLargeImport = true`, altrimenti `400`); ingresso doppio da `Libreria → Aggiungi link` (switch *«Crea un Progetto di studio»* attivo di default, oppure import in sola Libreria con `#tag` automatico normalizzato `<= 80` car. senza toccare tag preesistenti), da `Nuovo / Modifica Progetto` (`targetProjectId`, capienza massima `200` sorgenti totali per progetto) e da Android Share Target (`F-61`); deduplicazione concorrente per `(user_id, youtube_video_id)` con upload copertine WebP fuori transazione DB e pulizia S3 garantita in `finally`; sottotitoli OAuth canale proprio (`F-71`) scaricati in automatico in fase di import solo fino a `5` nuovi video.
- **`F-182` — Raggruppamento in Libreria (`grouped_in_project`) ed eliminazione opzionale dei video senza dati di studio:** i nuovi episodi importati in un Progetto sono marcati `grouped_in_project = true` su `study_project_sources` (mentre i video già autonomi in Libreria restano `grouped_in_project = false`) e non affollano la vista predefinita *Tutti i contenuti* (`GET /api/v1/documents` con `includeGrouped = false` e nessun filtro attivo), restando sempre visibili nel Progetto (anche tramite cassetto rapido episodi sulla card Progetto), in ricerca (`q` e `/search`), nei filtri (`Video`, `YOUTUBE`, `#tag`), in `Gestisci sorgenti` e tramite toggle *«Mostra anche episodi dei progetti»* (`includeGrouped = true`); `PUT /api/v1/projects/{id}/sources` preserva `grouped_in_project`; `DELETE /api/v1/projects/{id}?deleteGroupedVideosWithoutStudyData=true` offre una spunta opzionale per eliminare anche i soli video YouTube `grouped_in_project = true` non collegati ad altri progetti, non oscurati (`F-93`) e privi di sottolineature, note, carte FSRS attive (`deleted_at IS NULL`) e artefatti Studio singoli.
- **`F-183` — Abbinamento multiplo di sottotitoli `.srt`/`.vtt` nel Progetto (`Strada A`) e protezione contesto Studio AI:** modale lazy nel Progetto per selezionare più file `.srt`/`.vtt` (`<= 1,9 MB` ciascuno) con proposta deterministica di abbinamento agli episodi multimediali (per `youtubeVideoId` esatto delle sorgenti, titolo normalizzato senza suffissi lingua o numero lezione non ambiguo), override manuale, invio sequenziale interrompibile su `POST /api/v1/media/{id}/transcript` (`batchUpdate` JDBC sui segmenti) e indicatore stato trascrizione sulle sorgenti; in `ProjectRetrievalService` (`project_sources`) 3 query batch senza N+1, esclusione delle sorgenti media non trascritte da budget e intestazione, retrieval FTS cross-sorgente fino a `200` fonti e `400 range-empty` prima della prenotazione crediti Pro se `contentBlocksAdded == 0` (salvo ritaglio `imageDataUrl` nel Tutor, `F-114`).
- **`F-184` — Sicurezza, quote condivise, privacy, accessibilità e budget bundle:** email verificata (`F-01`), rate limit `checkUpload` sui due endpoint playlist (`NF-07`), timeout HTTP espliciti verso Google + cache in-memory `5 min` sulle anteprime via `YOUTUBE_API_KEY`, redazione di `AIza...` e `?key=` in `LogSanitizer` e `toString()` redatti sui DTO (`NF-04`, `NF-12`), export GDPR `projects.json` esteso con `youtubePlaylistId` e `groupedDocumentIds` (`F-05`), chunk lazy con JS iniziale `<= 200,0 KB` gzip (`NF-20`), parità `it`/`en` (`NF-32`) e `0` violazioni `axe-core` WCAG 2.1 AA (`NF-30`, `NF-31`, `NF-33`).

### Decisioni già prese con Marco (4 dicembre 2026)
1. **Ingresso doppio:** incollare un link playlist funziona sia da `Libreria → + Aggiungi contenuto` (con switch *«Crea un Progetto di studio con questa playlist»* attivo di default; se disattivato importa in Libreria con `#tag` automatico) sia da `Nuovo / Modifica Progetto` (`ProjectSourcesModal`), più Android Share Target (`F-61`).
2. **Sottotitoli — Strada A (costo API zero):** nessun download audio/video da YouTube né scraping server-side; OAuth automatico per canale proprio (`F-71`, tetto `5` nuovi video durante l'import playlist per proteggere la quota giornaliera), trascrizione *on-demand* sulla singola lezione e caricamento multiplo `.srt`/`.vtt` con matching automatico nel Progetto.
3. **Ordine in Libreria — Opzione 3A:** nessun terzo concetto *Cartella*; il Progetto funge da raccoglitore e nasconde i singoli episodi `grouped_in_project = true` dalla griglia predefinita *Tutti i contenuti*, lasciandoli sempre trovabili in ricerca, filtri e toggle *«Mostra anche episodi dei progetti»*.
4. **Eliminazione Progetto con pulizia opzionale:** spunta opzionale disattivata di default (*«Rimuovi dalla Libreria anche i video della playlist senza note, sottolineature o flashcard»*, visibile solo quando `groupedSourceCount > 0`) per ripulire in 1 clic importazioni errate senza mai toccare contenuti annotati o condivisi con altri progetti.

### Decisioni aperte
Nessuna: tutte le scelte funzionali e UX sono già state concordate con Marco prima della stesura.

---

## 2. Regole che devono restare sempre vere (invarianti)

Ogni invariante seguente corrisponde ad almeno un test automatico (Sezione 13):

1. **Isolamento multiutente ed esclusione takedown (`NF-03`, `F-93`):** ogni lettura e scrittura filtra per `user_id` ed esclude `documents.hidden_at IS NOT NULL`. Se un `youtube_video_id` è già presente per l'utente ma con `hidden_at IS NOT NULL`, non viene mai ri-esposto né duplicato: viene escluso e contato in `skippedUnavailableCount`.
2. **Rispetto dei Termini YouTube e rifiuto playlist/video privati (`F-70`, `F-71`, `F-180`):** il backend non scarica mai stream audio/video da YouTube né chiama endpoint non ufficiali (`timedtext`/`innertube`). Le playlist con `status.privacyStatus == "private"` vengono sempre rifiutate (`404 playlist-private-or-not-found`, anche con token OAuth del proprietario, perché il player incorporato `F-70` non riproduce video privati); i singoli video `private` o rimossi dentro playlist `public`/`unlisted` vengono scartati.
3. **Sorgente di verità unica per la visibilità in Libreria (`CLAUDE.md:34`, `F-182`):** nessun flag statico di occultamento su `documents`. Un documento è omesso dalla vista predefinita *Tutti i contenuti* **solo** finché esiste una riga in `study_project_sources` con `grouped_in_project = TRUE` su un progetto dell'utente. Rimuovendolo dal progetto o eliminando il progetto con `deleteGroupedVideosWithoutStudyData = false`, torna immediatamente visibile in Libreria senza rischio di «documenti fantasma».
4. **Protezione dei contenuti preesistenti e dei dati di studio (`F-110`, `F-181`, `F-182`):**
   - Un video già presente come elemento autonomo in Libreria prima dell'import playlist viene collegato al progetto con `grouped_in_project = FALSE` (non sparisce a sorpresa dalla Libreria) e conserva tutti i propri tag (`INSERT INTO document_tags ... ON CONFLICT DO NOTHING`, mai `DELETE`).
   - `DELETE /api/v1/projects/{id}?deleteGroupedVideosWithoutStudyData=true` **non elimina mai** libri/PDF/file caricati (`media_source != 'youtube' OR render_kind != 'media'`), né video oscurati (`hidden_at IS NOT NULL`), né video collegati ad altri progetti, né video aventi `>= 1` riga attiva (`deleted_at IS NULL`) in `highlights`, `notes` o `cards`, né `>= 1` artefatto singolo in `study_artifacts` (`document_id = d.id AND project_id IS NULL`).
5. **Idempotenza concorrente e zero oggetti S3 orfani (`CLAUDE.md:36-37`, `F-181`):** chiamate Google HTTP e generazione/upload delle copertine WebP su Garage S3 avvengono **fuori** dalla transazione DB; il salvataggio usa un `TransactionTemplate` breve con `pg_advisory_xact_lock(hashtext('yt_playlist_import'), hashtext(userId.toString()))`; nel blocco `finally` tutte le `coverKey` caricate su S3 ma non committate (`uploadedCoverKeys - committedCoverKeys`, sia per eccezione DB sia per deduplicazione da richiesta parallela) vengono rimosse con un solo `DeleteObjectsRequest`.
6. **Guardie di numerosità server-side (`F-181`, `F-182`):** `1 <= selectedVideoIds.size() <= 100` (`400` fuori intervallo); sopra `15` video selezionati è obbligatorio `confirmLargeImport = true` (`400 playlist-confirmation-required`); per aggiunte a un progetto esistente si controlla la cardinalità dell'unione `|existingProjectDocIds ∪ selectedDocIds| <= 200` (`400 project-sources-limit-exceeded`) prima di invocare Google.
7. **Zero addebiti AI Pro e zero allucinazioni su sorgenti vuote (`CLAUDE.md:37`, `F-183`, `NF-46`):** in `ProjectRetrievalService.assembleContext`, la presenza di contenuto reale è tracciata con un contatore esplicito `contentBlocksAdded` (mai con `out.contains("[S")`). Se `contentBlocksAdded == 0` (e non è presente `imageDataUrl` nel Tutor `F-114`), viene lanciato `400 range-empty` **prima** di `resolveAndReserveForAction`, lasciando `reserved_micros = 0` e `spent_micros = 0`.
8. **Coerenza paginazione a cursore e Home Libreria (`F-13`, `F-182`):** la clausola `NOT EXISTS` su `grouped_in_project` si applica in modo identico a `SELECT COUNT(*)` e alla `SELECT` paginata in `LibraryService.listDocuments`; in `LibraryPage.tsx`, `home-projects-section` resta visibile anche quando `allItems.length === 0` se `projects.length > 0`.
9. **Zero segreti o contenuti utente nei log (`NF-04`, `NF-12`):** `LogSanitizer` offusca le chiavi Google `AIza...` e i parametri query `key=`/`api_key=`/`access_token=`; ogni nuovo DTO request implementa `toString()` redatto senza URL, titoli, descrizioni o tag.
10. **Budget bundle JS iniziale, parità i18n e accessibilità (`NF-20`, `NF-30`–`NF-33`):** bundle JS iniziale `<= 200,0 KB` gzip, parità 1:1 `it.json`/`en.json`, controlli `>= 44×44 px` (`min-h-touch min-w-touch`), nessun `<button>` annidato dentro `<Link>` nelle card Progetto e `0` violazioni `axe-core` WCAG 2.1 AA in chiaro e `.dark`.

---

## 3. Dati esistenti e migrazione

### Stato attuale verificato
- Le migrazioni Flyway presenti terminano a `V15__feynman_studio_artifact.sql:1-41` (`system_info.schema_phase = 'fase-17'`).
- In `V3__library_documents_tags_and_jobs.sql:46` `documents.youtube_video_id VARCHAR(32)` non ha alcun indice né vincolo `UNIQUE`: utenti esistenti possono già avere più righe con lo stesso `(user_id, youtube_video_id)` create dal precedente `addYouTubeVideo` (`YouTubeIntegrationService.java:278-345`).
- In `V11__study_projects_and_document_chunks.sql:8-34` sono definite `study_projects` e `study_project_sources` (`PRIMARY KEY (project_id, document_id)` con `ON DELETE CASCADE` da `study_projects(id)` e `documents(id)`).

### Migrazione `backend/src/main/resources/db/migration/V16__youtube_playlists_and_grouped_sources.sql`
```sql
-- ==============================================================================
-- V16__youtube_playlists_and_grouped_sources.sql
-- Fase 18 — Importazione Playlist YouTube e raggruppamento sorgenti in Libreria
-- Requisiti: F-180..F-184, F-110, NF-03, NF-24
-- ==============================================================================

ALTER TABLE study_projects
    ADD COLUMN IF NOT EXISTS youtube_playlist_id VARCHAR(64);

ALTER TABLE study_project_sources
    ADD COLUMN IF NOT EXISTS grouped_in_project BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_study_project_sources_doc_grouped
    ON study_project_sources (document_id)
    WHERE grouped_in_project = TRUE;

-- Indice NON unico per compatibilità con eventuali duplicati storici (user_id, youtube_video_id)
CREATE INDEX IF NOT EXISTS idx_documents_user_youtube_vid
    ON documents (user_id, youtube_video_id, created_at ASC)
    WHERE youtube_video_id IS NOT NULL;

UPDATE system_info
SET value = 'fase-18-playlist', updated_at = NOW()
WHERE key = 'schema_phase';
```

### Compatibilità, idempotenza e rollback
- **Dati esistenti:** tutte le righe esistenti in `study_project_sources` ricevono `grouped_in_project = FALSE`, preservando al 100% la visibilità in Libreria di tutti i progetti già creati. L'indice non-unico `idx_documents_user_youtube_vid` evita ogni fallimento di migrazione su account con duplicati storici; `FoundationIntegrationTest.java:55-59` controlla `.startsWith("fase-")`, soddisfatto da `'fase-18-playlist'`.
- **Idempotenza:** tutte le `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` e `CREATE INDEX IF NOT EXISTS` sono idempotenti.
- **Rollback manuale SQL (se mai necessario prima del rilascio definitivo):**
  ```sql
  DROP INDEX IF EXISTS idx_documents_user_youtube_vid;
  DROP INDEX IF EXISTS idx_study_project_sources_doc_grouped;
  ALTER TABLE study_project_sources DROP COLUMN IF EXISTS grouped_in_project;
  ALTER TABLE study_projects DROP COLUMN IF EXISTS youtube_playlist_id;
  UPDATE system_info SET value = 'fase-17', updated_at = NOW() WHERE key = 'schema_phase';
  ```
- **Dati salvati nel browser (IndexedDB, `localStorage`, Service Worker):** i video YouTube sono già esclusi dal download offline (`F-140`, `LibraryPage.tsx:238-242`). Il toggle *«Mostra anche episodi dei progetti»* vive in stato di query/componente senza migrazioni Dexie; i nuovi chunk lazy vengono caricati on-demand online senza modificare il precache dei lettori offline.

---

## 4. Codice riusato

Ogni endpoint, servizio e componente riusato è stato letto per intero:

| Componente (`file:riga`) | Cosa fa oggi | Limiti / effetti nascosti rilevati | Adattamento nella Fase 18 |
| --- | --- | --- | --- |
| `YouTubeIntegrationService.java:131-137, 277-345, 501-671` | OAuth canale YouTube, aggiunta singolo video, metadati via `YouTube Data API v3` / oEmbed, download sottotitoli propri | `restClient` a `riga 131` **non ha timeout** connect/read; `addYouTubeVideo` tiene `@Transactional` aperto durante chiamate HTTP e S3; `downloadOwnVideoCaptionsOrNull` (`641-671`) costa `250` unità quota/video; `fetchYouTubeMetadata` non gestisce `quotaExceeded` né fallback OAuth->API key | Configurare `JdkClientHttpRequestFactory` (`5s` connect, `10s` read); nuove operazioni `previewYouTubePlaylist` e `importYouTubePlaylist` con HTTP/S3 **fuori** transazione, `TransactionTemplate` breve + `pg_advisory_xact_lock`, fallback OAuth->`YOUTUBE_API_KEY`, cache 5 min su API key e tetto `<= 5` auto-caption OAuth |
| `TranscriptParser.java:44-84, 226-312` | Parse `.srt`/`.vtt`/testo incollato, capitoli descrizione, `extractYouTubeVideoId`, `parseIso8601DurationMs` | `extractYouTubeVideoId` (`263-270`) esce su `youtu.be` prima di leggere la query string (`?list=`); `parseIso8601DurationMs` (`303-312`) restituisce `0L` per `"P0D"` / `"PT0S"` (Premiere/Live) | Aggiungere `extractYouTubeLinkInfo(rawUrl)` su tutti gli host YouTube (`youtube.com`, `m.youtube.com`, `music.youtube.com`, `youtu.be`, `youtube-nocookie.com`) con denylist `WL`/`LL`/`LM`/`HL`/`RD*`/`FL*`/`UL*`; normalizzare `<= 0` a `null` in `parseIso8601DurationMs` |
| `CoverWebpGenerator.java:28-42, 64-111` | Genera copertina WebP tipografica `360×540` in memoria | Thread-safe (alloca `BufferedImage` locale per chiamata), ~3–5 ms per copertina | Riusato fuori transazione DB solo per i video nuovi (non già in Libreria) |
| `MediaChapterService.java:92-128` | `saveYouTubeChapters` (`DELETE` + `INSERT` capitoli `source = 'youtube'`) | Loop di `jdbcTemplate.update` singoli | Usato dentro `TransactionTemplate` con `batchUpdate` opzionale per i capitoli estratti dalla descrizione |
| `MediaTranscriptService.java:71-155` | `uploadManualOrSubtitleTranscript` e `saveParsedSegments` + `documentChunkService.indexMediaTranscriptChunks` (`154`) | `righe 123-142` eseguono 1 `jdbcTemplate.update` per segmento (~2.000 `INSERT` per video di 2h × 40 `.srt` = 80.000 query!) | Convertire `righe 123-142` in `jdbcTemplate.batchUpdate(...)` (come `DocumentChunkService.java:438`), mantenendo identica semantica e re-indicizzazione chunk |
| `LibraryService.java:53-54, 91-291, 357-400, 467-524` | `listDocuments` (cursore, `DEFAULT_PAGE_LIMIT = 30`, `MAX_PAGE_LIMIT = 100`), `assignDocumentTags`, `deleteDocument` | `assignDocumentTags` (`390`) esegue `DELETE FROM document_tags WHERE document_id = ?` (cancellerebbe tag preesistenti!); `DocumentController.listLibrary` (`DocumentController.java:38-57`) non accetta `includeGrouped` | Aggiungere `includeGrouped` (default `false`) in `DocumentController` e `LibraryService.listDocuments` con `NOT EXISTS` su `grouped_in_project` solo quando `!includeGrouped` e nessun filtro/ricerca è attivo; **non** riusare `assignDocumentTags` in import playlist |
| `TagService.java:50-71, 113-124` | Creazione tag personali (`V3:99,104`: `VARCHAR(80)`, `uq_tags_user_name_lower`) | `createTag` lancia `409 tag-already-exists` e non tronca a `80` car. (titoli playlist fino a `150` car.) | Helper `findOrCreatePlaylistTag` case-insensitive con normalizzazione, troncamento a `80` car., fallback `"Playlist YouTube"` e `INSERT INTO document_tags ... ON CONFLICT DO NOTHING` |
| `ProjectService.java:125-169, 220-291, 544-579, 640-717` & `ProjectDtos.java:21-83` | CRUD progetti, `replaceProjectSources`, `deleteProject`, `exportUserProjects`, `loadSourcesForUserProjects` | `ProjectDtos.java:57, 81` hanno `@Size(max = 100)`; `replaceProjectSources` (`241-275`) cancella e reinserisce tutte le sorgenti perdendo nuove colonne; `ProjectSourceDto` (`21-36`) non espone `mediaSource`, `youtubeVideoId`, `transcriptStatus`, `groupedInProject`; `deleteProject` cancella solo `study_projects` (e `V11:28` fa `ON DELETE CASCADE` su `study_project_sources`) | Alzare `@Size(max = 200)`; preservare `grouped_in_project` in `ExistingSourceState`; estendere `ProjectSourceDto`, `ProjectResponse` (`youtubePlaylistId`, `groupedSourceCount`) e `ProjectExportDto`; in `deleteProject` selezionare candidati `FOR UPDATE` **prima** di cancellare `study_projects` ed eseguire `DeleteObjectsRequest` S3 **dopo** il commit |
| `ProjectRetrievalService.java:134-402, 510-544`, `StudioAiService.java:434-490`, `AiActionStreamService.java:145-207` | Assemblaggio contesto multi-sorgente (`NF-46 <= 15.000` parole) per Studio AI e Tutor | 5 bug su progetti grandi video (vedi Sez. 15 #3): header con titoli `[S...]` inganna `contains("[S")`, note progetto escluse, starvation oltre 24 sorgenti (`Math.max(600, ...)`), ~1.200 query N+1 su 200 sorgenti, e validazione `imageDataUrl`/`question` dopo `resolveProjectTutorContext` | Batch load (3 query), salto `ensureDocumentIndexed` su media senza trascrizione, contatore `contentBlocksAdded`, header solo con fonti contribuenti, FTS cross-sorgente prima del pavimento `120` parole, validazione anticipata in `AiActionStreamService` + parametro `allowEmptyForImageSnip` |
| `ProjectSourcesModal.tsx:122-282, 537-572` | Modale crea/modifica progetto e selettore sorgenti | Chiama `fetchDocuments({ limit: 100 })` senza `includeGrouped: true`, ignora `nextCursor`, filtra `searchQuery` solo lato client sui primi 100 doc e chiama `addYouTubeVideoApi` su link playlist | Passare `includeGrouped: true`, usare `useInfiniteQuery` + ricerca server-side `q` debounced, includere sempre `initialProject.sources` in `visibleDocs` e intercettare URL playlist in `handleAddLink` |
| `LibraryPage.tsx:312-390, 546-571, 864-1240` | Griglia/lista libreria, sezione Progetti, foglio Aggiungi | `riga 958` (`allItems.length === 0`) nasconde `home-projects-section` se l'utente ha solo progetti con video raggruppati; `riga 929` usa `window.confirm`; `riga 314` `deleteProjectMut` non invalida `LIBRARY_QUERY_KEY` né `TAGS_QUERY_KEY`; `riga 1126` `home-project-card` è un unico `<Link>` (non può annidare `<button>`) | Tenere visibile `home-projects-section` con `projects.length > 0`, aggiungere toggle `includeGrouped`, cassetto rapido episodi con `<button>` fratello di `<Link>`, dialogo accessibile `DeleteProjectConfirmDialog` con invalidazione `LIBRARY_QUERY_KEY` + `TAGS_QUERY_KEY` + `EXAMS_QUERY_KEY` |
| `ReaderPage.tsx:1343-1375, 3774-3880, 4791-4795, 5427-5470` | Workspace Progetto `/projects/:projectId` (desktop + mobile) | Supporta già `?doc=<id>` (`1343, 1359-1362`) e lista verticale scorrevole con 1 lettore in RAM; ma `onDocumentTranscriptReady` (`4791-4795`) aggiorna solo `doc` e non `project` | Aggiungere badge stato trascrizione, pulsante *«Abbina sottotitoli (.srt/.vtt)»* (chiudendo `tocOpen` su mobile) e refresh di `project` su `onDocumentTranscriptReady` |
| `ShareTargetPage.tsx:114-132` | Share Target PWA Android (`F-61`) | Chiama `addYouTubeVideoApi(candidateUrl)` su tutti gli URL YouTube (fallisce su playlist) | Se l'URL condiviso è una playlist valida senza `v=` (o playlist pura), redirect a `/library?playlistUrl=<encoded>` |

**Interazioni indirette verificate sane (nessuna modifica distruttiva necessaria):**
- `ExamService.java:267-293, 506-535` + `ReadingPlanCalculator.java:87-95`: gestisce `durationMs == null` / `0` come `"none"` senza divisioni per zero né `NaN` e carica `media_chapters` con 1 sola query `IN (...)` anche con 100+ video.
- `AnnotationService.java:461-559, 967-1150` (`/sync` offline e `/search` globale `F-35`), `CardService.java:95` & `ReviewService.java:109` (`F-116`), `AnkiExportService.java` (`F-123`) e `InactiveAccountService.java:88-92` (`F-08`): non filtrano su `grouped_in_project`, quindi gli episodi raggruppati restano ricercabili, ripassabili, esportabili e coerenti con la manutenzione inattività.
- `SecurityConfig.java:70-104`: CSRF SPA (`CookieCsrfTokenRepository` + `X-XSRF-TOKEN`) e `.anyRequest().authenticated()` coprono già i nuovi endpoint `/api/v1/media/youtube/playlist/*`.

---

## 5. Sistemi esterni: stati reali

### YouTube Data API v3 (verificato su documentazione ufficiale Google Developers)
- **Costi quota ufficiali** (pool predefinito Google Cloud: **10.000 unità/giorno**, reset mezzanotte Pacific Time):
  - `GET /playlists?part=snippet,contentDetails,status&id={playlistId}` -> **1 unità**.
  - `GET /playlistItems?part=snippet,contentDetails&playlistId={playlistId}&maxResults=50&pageToken=...` -> **1 unità/pagina** (tetto di scansione `250` elementi = max `5` pagine = max **5 unità**).
  - `GET /videos?part=snippet,contentDetails,status&id={id1,...,id50}` -> **1 unità/blocco da 50** (max `5` blocchi = max **5 unità**). Totale massimo per anteprima fino a 250 video: **11 unità** (~900–3.000 playlist/giorno gratis).
  - `GET /captions?part=snippet&videoId=...` (**50 unità**) + `GET /captions/{id}?tfmt=vtt` (**200 unità**) = **250 unità/video** -> per non esaurire la quota giornaliera con un solo clic, l'auto-download OAuth durante `importYouTubePlaylist` è limitato a `newVideos <= 5` (`ancora.media.youtube-playlist-auto-captions-max`).
- **Stati e payload reali (salvati come fixture JSON nei test WireMock):**
  - **Playlist pubblica o non in lista:** `playlists.list` restituisce `items[0].status.privacyStatus` in `{"public", "unlisted"}` e `contentDetails.itemCount`. Entrambe funzionano con `YOUTUBE_API_KEY`.
  - **Playlist privata o inesistente:** `items: []` (con API key) oppure `status.privacyStatus == "private"` (con OAuth del proprietario) -> mappati entrambi a `404 playlist-private-or-not-found`.
  - **Video eliminati o resi privati dentro la playlist:** `playlistItems.list` continua a restituirli (spesso con `snippet.title` = `"Deleted video"` o `"Private video"`), ma `videos.list` li omette da `items` oppure riporta `status.privacyStatus == "private"` -> filtrati e contati in `skippedUnavailableCount`.
  - **Duplicati interni alla playlist:** YouTube consente di inserire lo stesso `videoId` più volte nella stessa playlist -> deduplicazione con `LinkedHashMap` preservando la prima posizione.
  - **Premiere / Live / Upcoming:** `contentDetails.duration` vale `"P0D"` o `"PT0S"` -> `parseIso8601DurationMs` restituisce `null`.
  - **Errori credenziali e quota:**
    - Se `!hasApiKey && userAccessToken == null` -> `503 youtube-api-not-configured` (poiché `oEmbed` non espone gli item di una playlist).
    - Se `userAccessToken != null` fallisce con `401`/`403` su playlist altrui e `hasApiKey == true` -> **fallback automatico su `YOUTUBE_API_KEY`**.
    - Se Google risponde `403` con `errors[0].reason` = `"quotaExceeded"` o `"dailyLimitExceeded"` -> `503 youtube-quota-exceeded`.

### Garage S3 (`AWS SDK v2`)
- Upload copertine WebP con `PutObjectRequest` fuori transazione; cancellazione batch con `DeleteObjectsRequest` (fino a `1.000` chiavi per chiamata) nel `finally` di `importYouTubePlaylist` (per chiavi non committate) e dopo il commit di `deleteProject`.

### API del browser (desktop + Safari iOS / Android)
- Selezione multipla `.srt`/`.vtt`: `<input type="file" multiple accept=".srt,.vtt,text/vtt,application/x-subrip,text/plain">` (su Safari iOS il selettore File può disabilitare `.srt` se il MIME non è registrato; l'estensione viene poi validata rigorosamente in JS con `isSubtitleFilename`).
- Lettura testo singolo file alla volta: `file.text()` (supportato da Safari iOS 14+, Chrome 76+, Firefox 69+), con fallback `FileReader.readAsText` se `typeof file.text !== 'function'`.

---

## 6. Casi di errore

| Passaggio | Se fallisce a metà | Se viene ripetuto | Se arriva fuori ordine | Se arriva due volte in parallelo |
| --- | --- | --- | --- | --- |
| `POST /media/youtube/playlist/preview` | Nessuna scrittura su DB o S3; errore mappato a ProblemDetail (`400`/`404`/`503`/`504`) | Idempotente; se via `YOUTUBE_API_KEY`, la cache 5 min risponde in < 5 ms a 0 unità quota | Stato stateless; l'ultima risposta prevale nel modale (AbortController annulla anteprime precedenti) | Due chiamate simultanee innocue; nessuna scrittura su DB/S3 |
| `POST /media/youtube/playlist/import` | Se fallisce Google (es. pag. 3) nessuna scrittura S3/DB; se fallisce S3 o DB, rollback DB + `DeleteObjectsRequest` nel `finally` cancella tutte le `coverKey` caricate | Deduplicazione su `(user_id, youtube_video_id)`: riusa i `documents` esistenti, `ON CONFLICT DO NOTHING` su `study_project_sources` e `document_tags` (re-import incrementale sicuro) | Eventuale `import` basato su `preview` vecchia rivalida sempre i `videoId` su Google/cache e scarta video divenuti `private`/rimossi | `pg_advisory_xact_lock` serializza i due `TransactionTemplate` per utente (~30 ms); il secondo riusa le righe del primo e cancella le proprie `coverKey` inutilizzate nel `finally` |
| `DELETE /projects/{id}?deleteGroupedVideosWithoutStudyData=true` | Rollback DB preserva sia il progetto sia i video; un errore S3 post-commit è loggato come warning best-effort (`LibraryService.java:505`) senza fallire la delete già committata | Seconda chiamata risponde `404 project-not-found` | Se l'utente ha appena aggiunto una nota/carta prima del `DELETE`, i candidati sono selezionati e bloccati con `FOR UPDATE` nella stessa transazione **prima** del `DELETE FROM study_projects`: quel video viene preservato | La seconda transazione attende il lock sulla riga progetto e poi riceve `404 project-not-found`; zero doppia cancellazione |
| Invio multiplo `.srt`/`.vtt` (`ProjectBatchSubtitlesModal` -> `POST /media/{id}/transcript`) | I file già caricati restano salvati (`ready`); la riga fallita mostra errore specifico e pulsante *Riprova* (o *Riprova falliti*); *Interrompi* ferma la coda rimanente | `saveParsedSegments` sostituisce i segmenti in modo idempotente (`DELETE` + `batchUpdate` + re-index chunk) | Ogni file punta esplicitamente a un `documentId` distinto; nessun ordine obbligatorio tra episodi | Il client invia in sequenza (`concurrency = 1`); in caso di doppio tab sullo stesso video, `POST /transcript` è `@Transactional` e l'ultimo salvataggio vince in modo coerente |

---

## 7. Tempo e versioni

- **Mutazione YouTube tra `preview` e `import`:** tra l'anteprima e la conferma un video può essere eliminato o reso privato; `import` verifica la disponibilità effettiva e aggiorna `skippedUnavailableCount`, restituendo `422 playlist-no-available-videos` solo se `0` video selezionati risultano importabili.
- **Rete lenta, timeout e risposte proxy `502/503/504` (`CLAUDE.md:46`):**
  - Backend verso Google: `connectTimeout = 5s`, `readTimeout = 10s`, deadline totale `25s` su `preview` e `45s` su `import` (`504 youtube-upstream-timeout`).
  - Frontend `apiFetch`: `timeoutMs = 30_000` su `preview`, `timeoutMs = 60_000` su `import`, `timeoutMs = 30_000` per singolo `.srt`/`.vtt`; `502/503/504` e risposte non-JSON vengono trattati come errore di server irraggiungibile con *Riprova*, mai come sessione scaduta.
- **Scadenza token OAuth Google (`MANUALE-VPS.md:229`):** se il refresh token YouTube dell'utente è scaduto (es. 7 gg in stato *Testing*), `refreshYouTubeAccessTokenIfConnected` restituisce `null` (`YouTubeIntegrationService.java:525-528`) e il servizio usa automaticamente `YOUTUBE_API_KEY` senza interrompere l'import della playlist.
- **Aggiornamenti app (`CLAUDE.md:45`):** i nuovi componenti sono caricati via `lazy()` solo online; non alterano il manifest né il precache dei lettori offline.

---

## 8. Limiti del dispositivo e budget misurati

### Misura reale del bundle JS iniziale eseguita prima del piano
Comando eseguito il 4 dicembre 2026: `pnpm --dir frontend run check:bundle`
- `assets/index-B72SnGm1.js`: `594.8 KB` raw / `175.4 KB` gzip
- `assets/vendor-CBKJQ5Zd.js`: `51.2 KB` raw / `18.0 KB` gzip
- **Totale JS iniziale misurato:** `646.0 KB` raw / **`193.4 KB` gzip** (limite `NF-20`: `200.0 KB` gzip — margine residuo **`6.6 KB` gzip**).

### Piano per mantenere il bundle iniziale sotto `200.0 KB` gzip (stima post-modifica: `~194.6–195.4 KB` gzip)
- **Separazione netta dei moduli lazy:**
  - `frontend/src/lib/youtubePlaylistApi.ts` (tipi e chiamate `preview`/`import` + matcher deterministico `.srt`/`.vtt`) importato **solo** dai componenti lazy (mai da `LibraryPage.tsx` né da `mediaApi.ts`).
  - `frontend/src/components/projects/YouTubePlaylistImportModal.tsx` (`React.lazy`)
  - `frontend/src/components/projects/ProjectBatchSubtitlesModal.tsx` (`React.lazy`)
  - `frontend/src/components/projects/DeleteProjectConfirmDialog.tsx` (`React.lazy`)
  - `frontend/src/components/projects/ProjectQuickEpisodesSheet.tsx` (`React.lazy`)
- In `mediaApi.ts` entra solo `classifyYouTubeUrl(rawUrl)` (~25 righe pure). Stringhe `it.json` / `en.json` concise (senza duplicazioni). Se al momento della verifica `check:bundle` ci si avvicinasse a `197 KB`, si potrà rendere `lazy()` in `App.tsx` una rotta non-offline (`SearchPage` o `LegalPages`) liberando immediatamente `> 6 KB` gzip senza toccare l'avvio offline `F-141`.

### Memoria dispositivo e spazio storage (`CLAUDE.md:47`)
- **Multi-upload `.srt`/`.vtt`:** alla selezione di 50–80 file si ispezionano **solo `file.name` e `file.size`** (`0` byte di testo in RAM); ogni file viene validato (`0 < size <= 1_900_000` byte, entro `@Size(max = 2_000_000)` di `MediaDtos.java:43`) e letto con `await file.text()` **uno alla volta** in coda sequenziale.
- **Spazio utente e S3:** i documenti YouTube hanno `size_bytes = 0` (`YouTubeIntegrationService.java:318`) e non erodono la quota video `5 GB`/`50 GB` (`F-72`). Ogni copertina WebP tipografica pesa `~4–8 KB` (`100` video `< 800 KB` su Garage S3).

---

## 9. Risorse condivise e interazioni tra funzioni

- **Quota giornaliera `YouTube Data API v3` (`10.000` unità/giorno condivise):** cache in-memory `ConcurrentHashMap` limitata (`max 200` entry, TTL `5 min`, eviction FIFO/LRU) indicizzata per `playlistId` **esclusivamente** per chiamate effettuate con `YOUTUBE_API_KEY` (mai per chiamate OAuth). Così `preview` + `import` consuma **0 unità extra** (3–11 unità complessive).
- **Rate limit Bucket4j (`AuthRateLimitFilter.java:78-79`, `application.yml:121`):** aggiungere `/api/v1/media/youtube/playlist/preview` e `/api/v1/media/youtube/playlist/import` al bucket `rateLimitService.checkUpload(clientIp)` (`30/min`). Lasciare esplicitamente `/api/v1/media/{id}/transcript` **fuori** da `checkUpload`, altrimenti l'invio sequenziale di 40 `.srt` si bloccherebbe con `429` al 31° file.
- **Pool HikariCP (`maximum-pool-size: 10`, `application.yml:19`):** zero chiamate HTTP e zero operazioni S3 dentro `@Transactional`; invio `.srt` sequenziale (`concurrency = 1`); `batchUpdate` JDBC per `transcript_segments` e `media_chapters`.
- **Advisory lock & prenotazioni Pro AI:** `pg_advisory_xact_lock` resta aperto solo pochi millisecondi nel `TransactionTemplate` e viene rilasciato automaticamente da Postgres al termine della transazione; in `ProjectService.generateProjectStudio` e `AiActionStreamService.streamAction` ogni validazione (incluso `contentBlocksAdded == 0`) avviene **prima** di `resolveAndReserveForAction` (`CLAUDE.md:37`).

---

## 10. Punti di ingresso dell'utente

1. **`Libreria → + Aggiungi contenuto → Incolla link` (`LibraryPage.tsx:546-571, 1346-1392`):**
   - `playlist?list=PL...` -> apre direttamente `YouTubePlaylistImportModal` con switch *«Crea un Progetto di studio»* attivo di default.
   - `watch?v=ID&list=PL...` / `youtu.be/ID?list=PL...` -> mostra scelta immediata *«Solo questo video»* vs *«Intera playlist»*.
   - `watch?v=ID&list=RD...` / `WL` / `LL` -> importa direttamente il singolo video senza errore.
   - `playlist?list=WL` / `RD...` (senza `v=`) -> messaggio chiaro di lista non supportata.
2. **`Nuovo / Modifica Progetto → Incolla link` (`ProjectSourcesModal.tsx:263-282, 537-572`):** se il link è una playlist valida apre `YouTubePlaylistImportModal` collegato al progetto corrente (`initialProject.id`) o pre-compilando il nuovo progetto in creazione.
3. **Android PWA Share Target (`ShareTargetPage.tsx:114-132`, `F-61`):** condividendo una playlist dall'app YouTube verso Ancora, se l'URL è una playlist pura reindirizza a `/library?playlistUrl=<encoded>` (preservato anche in caso di passaggio da `/login` tramite `AuthProvider`), aprendo subito il modale di anteprima; se è un singolo video (o `v=` + `RD...`) continua col flusso rapido esistente.
4. **Workspace Progetto (`/projects/:projectId`) desktop (`>= 1024 px`) e mobile (`390 px`):** pulsante *«Abbina sottotitoli (.srt/.vtt)»* nella colonna sinistra (`ReaderPage.tsx:3774`) e nel `BottomSheet` mobile (`ReaderPage.tsx:5427`, chiudendo `setTocOpen(false)` prima di aprire la modale Radix per evitare dialog sovrapposti), più badge stato trascrizione (`Pronta` / `Senza trascrizione`) per le sorgenti media.
5. **Card Progetto in Libreria (`LibraryPage.tsx:864-951, 1125-1158`):** pulsante fratello di `<Link>` (mai annidato) per aprire `ProjectQuickEpisodesSheet` (salto diretto a `/projects/:id?doc=:docId`, già supportato da `ReaderPage.tsx:1343, 1359-1362`) + apertura di `DeleteProjectConfirmDialog` al clic sul cestino.
6. **Email non verificata (`F-01`):** pulsanti disabilitati in UI e `403 email-not-verified` lato server.
7. **Sessione offline (`F-140`–`F-142`):** pulsanti aggiunta link/playlist e gestione progetti disabilitati coerentemente con `LibraryPage.tsx:701-702`.

---

## 11. Processi e configurazione

- **`backend-api` (`@Profile("!worker")`):** ospita tutti i nuovi endpoint (`MediaController`, `ProjectController`, `DocumentController`). Utilizza `YOUTUBE_API_KEY`, già inoltrata al container `backend-api` in `infra/.env.example:61`, `infra/docker-compose.yml:83` e `infra/docker-compose.local.yml:117` e mappata in `application.yml:187`.
- **`backend-worker`:** nessun nuovo job asincrono (le playlist YouTube non toccano `ffmpeg` né `ocrmypdf`); beneficia automaticamente della migrazione `V16`.
- **Nuove proprietà configurabili (`MediaProperties.java` + `application.yml`, con default sicuri, nessuna nuova variabile obbligatoria in `.env`):**
  - `ancora.media.youtube-playlist-max-scan-items: ${YOUTUBE_PLAYLIST_MAX_SCAN_ITEMS:250}`
  - `ancora.media.youtube-playlist-max-import-items: ${YOUTUBE_PLAYLIST_MAX_IMPORT_ITEMS:100}`
  - `ancora.media.youtube-playlist-confirm-threshold: ${YOUTUBE_PLAYLIST_CONFIRM_THRESHOLD:15}`
  - `ancora.media.youtube-playlist-auto-captions-max: ${YOUTUBE_PLAYLIST_AUTO_CAPTIONS_MAX:5}`
- **Aggiornamento operativo obbligatorio nello stesso commit (`CLAUDE.md:8`):** aggiornare `docs/MANUALE-VPS.md` (§3.5 riga `221`, §4.3 riga `277`, §12.4 riga `1073`) precisando che `YOUTUBE_API_KEY` è richiesta anche per l'anteprima e l'importazione delle playlist YouTube pubbliche e non in lista.
- **CSP, CSRF e Auth:** invariati (`SecurityConfig.java:70-104`).
- **Landing (`ancora.study`):** non toccata in questa fase.

---

## 12. Sicurezza e privacy

- **Offuscamento chiavi e testi nei log (`NF-04`, `NF-12`):**
  - Estendere `LogSanitizer.BEARER_OR_KEY_PATTERN` (`LogSanitizer.java:15-17`) con `AIza[A-Za-z0-9_\\-]{20,}` e `([?&](?:key|api_key|access_token)=)[^&\\s"]+` (preservando il nome del parametro e oscurando il valore).
  - Non loggare mai `ex.getMessage()` non passato da `LogSanitizer.sanitizeText(...)` su errori verso Google.
  - Ridefinire `toString()` con `[REDACTED]` su `PreviewYouTubePlaylistRequest` (`url`) e `ImportYouTubePlaylistRequest` (`url`, `projectTitle`, `projectDescription`, `autoTagName`).
- **Protezione SSRF:** il backend non esegue mai richieste HTTP verso l'`url` grezzo fornito dall'utente; estrae solo `playlistId` validato con `^[A-Za-z0-9_-]{2,128}$` e contatta esclusivamente `mediaProperties.youtubeApiBaseUrl()`.
- **GDPR (`F-04`, `F-05`):**
  - `ProjectDtos.ProjectExportDto` (`ProjectDtos.java:137-147`, `ProjectService.java:544-579`) esporta `youtubePlaylistId` e `groupedDocumentIds` dentro `projects.json` di `POST /api/v1/me/export`.
  - `AccountService.deleteAccount` (`AccountService.java:326-341, 355-360`) elimina già in cascata `study_projects`, `study_project_sources`, `documents`, `transcript_segments`, `media_chapters` e tutto il prefisso S3 `users/{userId}/`.
- **Informativa fornitori (`SPEC.md:391`):** già aggiornata con l'uso di `YouTube Data API v3` per metadati/elenchi di video e playlist pubbliche o non in lista.

---

## 13. Verifica

### Ordine di implementazione previsto
1. Migrazione `V16__youtube_playlists_and_grouped_sources.sql` + `LogSanitizer` + `MediaProperties`/`application.yml` + `TranscriptParser`.
2. Backend YouTube Playlist (`YouTubeIntegrationService`, `MediaDtos`, `MediaController`, `AuthRateLimitFilter`) + `MediaTranscriptService` (`batchUpdate`).
3. Backend Libreria e Progetti (`LibraryService`, `DocumentController`, `ProjectDtos`, `ProjectService`, `ProjectController`, `ProjectRetrievalService`, `AiActionStreamService`).
4. Frontend (`mediaApi.ts`, `libraryApi.ts`, `projectsApi.ts`, `aiApi.ts`, `youtubePlaylistApi.ts`, `YouTubePlaylistImportModal.tsx`, `ProjectBatchSubtitlesModal.tsx`, `DeleteProjectConfirmDialog.tsx`, `ProjectQuickEpisodesSheet.tsx`, `LibraryPage.tsx`, `ProjectSourcesModal.tsx`, `ReaderPage.tsx`, `ShareTargetPage.tsx`, `it.json`, `en.json`).
5. Aggiornamento `docs/MANUALE-VPS.md` + `docs/adr/0009-import-playlist-youtube-e-sottotitoli.md` + test automatici completi.

### Test automatici obbligatori (copertura di ogni invariante Sez. 2 e di ogni riga Sez. 6–7)
1. **Unit test backend:**
   - `TranscriptParserTest`: parsing `playlist?list=`, `watch?v=...&list=`, `youtu.be/ID?list=`, `/embed/videoseries?list=`, `music.youtube.com`, prefissi `PL`/`CL`/`OLAK5uy_`/legacy 16-hex, denylist `WL`/`LL`/`LM`/`HL`/`RD*`/`FL*`/`UL*`, `parseIso8601DurationMs("P0D") == null`.
   - `LogSanitizerTest`: redazione di `AIza...`, `?key=AIza...`, `&access_token=...`.
2. **Integration test backend (`YouTubePlaylistIntegrationTest` + estensione `MultiSourceProjectsIntegrationTest` con Testcontainers Postgres + S3 + WireMock con fixture JSON reali di YouTube Data API v3):**
   - Preview `public` e `unlisted` (`200`, `0` righe DB, `0` oggetti S3), scarto `"Deleted video"` / `"Private video"` / video `hidden_at IS NOT NULL` (`F-93`), deduplicazione `videoId` ripetuti, segnalazione `alreadyInLibrary`, playlist `private` -> `404` (sia con API key sia con OAuth proprietario), fallback automatico OAuth `403` -> `YOUTUBE_API_KEY`, `quotaExceeded` -> `503`, assenza totale credenziali -> `503`, `403` con email non verificata, `429` su rate limit `checkUpload`.
   - Import guardie: `0` o `> 100` -> `400`; `16..100` senza `confirmLargeImport` -> `400`; unione `> 200` su `targetProjectId` -> `400`; creazione Progetto con `grouped_in_project = TRUE`; video già autonomo in Libreria che mantiene `grouped_in_project = FALSE`; re-import incrementale su `targetProjectId` senza duplicati né `DuplicateKeyException`; import standalone con `#tag` da titolo `> 80` car. (troncato a 80, case-insensitive, zero cancellazione tag preesistenti); OAuth auto-captions solo fino a `5` nuovi video.
   - Concorrenza & rollback S3: 2 thread paralleli sullo stesso utente/playlist -> `0` duplicati DB e `0` copertine S3 orfane; errore simulato DB -> `0` copertine S3 rimaste; cache `5 min` (preview + import = 1 sola serie di chiamate WireMock).
   - `GET /api/v1/documents`: vista predefinita esclude `grouped_in_project = TRUE` mantenendo `totalCount` e cursore da 30 coerenti; inclusione con `q`, `category=media`, `format=youtube`, `tag`, `includeGrouped=true`.
   - `PUT /api/v1/projects/{id}/sources`: preserva `grouped_in_project` fino a `200` sorgenti.
   - `DELETE /api/v1/projects/{id}`: con `deleteGroupedVideosWithoutStudyData=false` i video riappaiono in Libreria; con `=true` elimina da DB e S3 solo i video YouTube raggruppati senza dati di studio attivi (un video con solo highlight soft-deleted `deleted_at IS NOT NULL` viene ripulito; un video con 1 highlight/nota/carta attiva, o in altro progetto, o con artefatto Studio singolo, o non-YouTube resta intatto).
   - `MediaTranscriptService` `batchUpdate` + `ProjectRetrievalService`: progetto da `60` video con titolo `[S01E01]` senza trascrizioni -> `400 range-empty` con `reserved_micros = 0` e `spent_micros = 0`; progetto con sola nota generale di progetto -> `200`; progetto con `60` video trascritti -> query mirata recupera la lezione `S55`; Tutor con `imageDataUrl` consentito anche senza trascrizioni; verifica `ListAppender` zero leak di `AIza...`/URL/titoli (`NF-12`); export GDPR `projects.json` (`F-05`).
3. **Unit / Component test frontend (Vitest, copertura `>= 70%`):**
   - `classifyYouTubeUrl` e matcher deterministico `.srt`/`.vtt` (`[youtubeVideoId]` solo contro il set sorgenti del progetto, stripping `.it.srt`/`.en.vtt`/`.it-orig.vtt`, `Analisi 1 - Lezione 05.srt` -> Lezione 5 e mai Lezione 1, nessuna assegnazione automatica su collisioni ambigue).
   - Parità chiavi `it.json` / `en.json` (`NF-32`), inclusa traduzione `range-empty`.
   - Test componenti: `YouTubePlaylistImportModal`, `ProjectBatchSubtitlesModal`, `DeleteProjectConfirmDialog`, `LibraryPage` (incluso caso `0` documenti autonomi + `1` progetto attivo).
4. **Test E2E Playwright (`390 px` mobile + `1280 px` desktop, chiaro e `.dark`, `axe-core` WCAG 2.1 AA):**
   - Flusso da `Libreria → Aggiungi link` con playlist `> 15` video -> conferma -> creazione Progetto -> Libreria pulita + cassetto rapido episodi + toggle `Mostra episodi dei progetti` -> abbinamento multiplo di 2 `.srt` nel workspace Progetto con aggiornamento badge -> eliminazione Progetto con spunta selettiva; `0` violazioni `axe-core`, `0` overflow orizzontale, touch target `>= 44×44 px`.

### Controlli di qualità obbligatori prima di dichiarare finita l'implementazione (`CLAUDE.md:54-76`)
```bash
mvn -B -f backend/pom.xml clean verify
pnpm --dir frontend run typecheck
pnpm --dir frontend run test:coverage
pnpm --dir frontend run build
pnpm --dir frontend run check:bundle
pnpm --dir frontend run test:e2e
docker compose -f infra/docker-compose.yml config -q
docker compose -f infra/docker-compose.local.yml config -q
git diff --check
```

### Prova manuale prevista (desktop e smartphone `390 px`)
- Incollare una playlist YouTube pubblica e una *non in lista* (sia `playlist?list=` sia `watch?v=...&list=`), verificare tempi anteprima, avviso sopra 15 video, Libreria ordinata senza invasione, salto rapido episodio, caricamento di 3 `.srt` insieme (anche da iPhone/Safari Files) ed eliminazione Progetto con e senza spunta.

---

## 14. Domande aperte

Nessuna domanda aperta residua: tutti i requisiti funzionali, UX e operativi sono chiusi e definiti in `docs/SPEC.md` (`F-180`–`F-184`).

---

## 15. Revisione critica

Il piano è stato sottoposto a revisione critica indipendente su codice sorgente reale da un agente separato (`conversationId: b4460830-0fcd-4926-ba85-b54f8b7c3023`) prima della consegna a Marco. Sono stati individuati **12 problemi reali**, tutti integrati e corretti nelle sezioni precedenti:

1. **ID `F-180`–`F-184` assenti da `docs/SPEC.md` (`TEMPLATE-PIANO.md:14`):** aggiunti preventivamente in `docs/SPEC.md` insieme all'eccezione su `F-110`, modello dati, rotte REST e riga fornitore Google.
2. **`ProjectSourcesModal.tsx:122-181, 263-282` rotto con `includeGrouped = false` e `limit: 100`:** aggiunto `includeGrouped: true`, ricerca server-side + paginazione a cursore oltre 100 doc, unione garantita di `initialProject.sources`, aumento `@Size(max = 200)` anche su `CreateProjectRequest` (`ProjectDtos.java:57`) e intercettazione link playlist in `handleAddLink`.
3. **Cinque bug in `ProjectRetrievalService.java:206, 243, 272, 323, 391` su progetti da 40–200 video:** sostituito `!out.contains("[S")` (bucato da titoli YouTube tipo `[S01E01]` e cieco alle note di progetto) con contatore `contentBlocksAdded`, eliminate ~1.200 query N+1 tramite 3 query batch, saltato `ensureDocumentIndexed` per media non trascritti, ripulito l'header dai titoli vuoti e introdotto retrieval FTS cross-sorgente senza pavimento fisso da 600 parole.
4. **`ProjectSourceDto` (`ProjectDtos.java:21-36`) privo di metadati media/trascrizione + stato stale in `ReaderPage.tsx:4791`:** aggiunti `mediaSource`, `youtubeVideoId`, `transcriptStatus`, `transcriptSource` e `groupedInProject`, più aggiornamento di `project` su `onDocumentTranscriptReady`.
5. **Ordine `ON DELETE CASCADE` (`V11:28`), soft-delete (`V5:20,70`, `V7:27`), takedown (`V9:5`), S3 e cache in `deleteProject`:** selezione candidati `FOR UPDATE` **prima** di `DELETE FROM study_projects`, filtro `deleted_at IS NULL` e `hidden_at IS NULL`, `DeleteObjectsRequest` batch dopo il commit e invalidazione `LIBRARY_QUERY_KEY` + `TAGS_QUERY_KEY` + `EXAMS_QUERY_KEY` in `LibraryPage.tsx:314-319`.
6. **Tag automatico `#playlist` (`V3:99,104`, `TagService.java:50-71`, `LibraryService.java:390`):** normalizzazione/troncamento a `80` car. con fallback, `findOrCreate` case-insensitive (evitando `409`) e `INSERT INTO document_tags ... ON CONFLICT DO NOTHING` per non azzerare i tag preesistenti sui video riusati.
7. **S3 leak su deduplicazione concorrente, indice `V16` non-unico e re-import incrementale:** pulizia `uploadedCoverKeys - committedCoverKeys` nel `finally` (anche senza eccezione DB), indice non-unico su `(user_id, youtube_video_id)` per compatibilità con duplicati storici, controllo unione `|existing ∪ selected| <= 200` con `ON CONFLICT DO NOTHING` e `grouped_in_project = FALSE` sui video già autonomi in Libreria.
8. **`RestClient` senza timeout (`YouTubeIntegrationService.java:131`), leak `YOUTUBE_API_KEY` (`LogSanitizer.java:15-17`) e fallback OAuth -> API Key:** configurati timeout connect/read e deadline, aggiunti pattern `AIza...` e `?key=` in `LogSanitizer`, mappatura `503 youtube-api-not-configured` e fallback automatico OAuth -> `YOUTUBE_API_KEY` su playlist altrui `unlisted`.
9. **Edge case URL e API YouTube (`TranscriptParser.java:263, 308`):** supporto completo di `youtu.be/ID?list=`, `music.youtube.com` ed `/embed/videoseries`, denylist esplicita invece di whitelist chiusa `PL*`, deduplicazione `videoId` ripetuti nella stessa playlist e normalizzazione `"P0D"`/`"PT0S"` a `durationMs = null`.
10. **`MediaTranscriptService.java:123-142` (80.000 `INSERT` singoli) e falsi positivi matching `.srt`:** passaggio a `jdbcTemplate.batchUpdate`, invio `.srt` sequenziale senza caricare tutti i file in RAM, matching `[youtubeVideoId]` solo sul set chiuso delle sorgenti del progetto, rimozione suffissi lingua `.it.srt`/`.en.vtt`, disambiguazione numeri lezione (`Analisi 1 - Lezione 05.srt`), e chiusura `tocOpen` su mobile prima di aprire la modale.
11. **Margine bundle iniziale (`193.4 / 200.0 KB` gzip), `axe-core nested-interactive` (`LibraryPage.tsx:1126`), validazione Tutor e i18n errori AI:** separato `youtubePlaylistApi.ts` nei chunk lazy, pulsante episodi fratello di `<Link>` sulla card Progetto, validazione `imageDataUrl`/`question` anticipata in `AiActionStreamService.java:172-199` e traduzione i18n di `range-empty` in `aiApi.ts`.
12. **Quota giornaliera condivisa VPS (`10.000`/giorno) e Android Share Target (`ShareTargetPage.tsx:121`):** introdotta cache in-memory `5 min` per le letture via `YOUTUBE_API_KEY` + mappatura `quotaExceeded -> 503`, e reindirizzamento playlist da `ShareTargetPage` a `/library?playlistUrl=...`.
