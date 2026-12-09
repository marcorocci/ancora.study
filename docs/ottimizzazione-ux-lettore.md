# Piano di implementazione — Ottimizzazione UX/UI del Lettore (Progetti 100+ fonti, Video, Ancoraggio Note AI e Quaderno)

Piano compilato secondo [`docs/TEMPLATE-PIANO.md`](TEMPLATE-PIANO.md) e [`CLAUDE.md`](../CLAUDE.md), con misure preventive e revisione critica indipendente integrata prima dell'esecuzione.

---

## 1. Obiettivo e requisiti

Ottimizzare l'esperienza d'uso del lettore (singolo contenuto e Progetto di Studio multi-sorgente) riportando sempre la fonte aperta al centro:
1. Gestire comodamente progetti con `100+` sorgenti (spunte AI batch `Tutti/Nessuno`, azione rapida `Solo aperta`, filtri nella colonna Fonti e nel modale `Gestisci sorgenti`).
2. Correggere il flusso `Riassumi` sui video (eliminando il bug che scartava la trascrizione del video aperto usando le 100 sorgenti del progetto e il troncamento silenzioso a `600` segmenti), aggiungere citazioni a minutaggio `[mm:ss]`, ambito `Questo video` in Tutor/Studio e ricerca nella trascrizione.
3. Ancorare sempre le note AI salvate su singola fonte al `document_id` e al minutaggio/pagina di origine (salvando come *Nota generale del progetto* solo le risposte multi-sorgente), unificare gli artefatti Studio single-source nei Progetti, e migliorare layout (2 righe a tutta larghezza) e filtri del Quaderno e dello Studio.

**Requisiti coinvolti (`docs/SPEC.md`, tutti verificati presenti):**
- Annotazioni, esportazioni e ricerca: `F-32`, `F-33`, `F-34`, `F-123`.
- AI contestuale, capitoli e salvataggio note: `F-43`, `F-45`.
- Video, trascrizione sincronizzata, ancore a minutaggio e capitoli: `F-76`, `F-78`, `F-79`.
- Moderazione / isolamento contenuti oscurati: `F-93`.
- Workspace 3 colonne, Studio AI, artefatti, Quaderno e Tutor: `F-100`, `F-101`, `F-102`, `F-103`, `F-106`, `F-107`, `F-108`.
- Progetti multi-sorgente, Quaderno unificato, Tutor e Studio multi-sorgente: `F-110`, `F-111`, `F-113`, `F-114`, `F-115`.
- Offline completo e continuità: `F-141`, `F-142`, `F-143`, `F-144`.
- Feynman citazioni e artefatti: `F-172`, `F-173`.
- Playlist YouTube e sottotitoli nei Progetti: `F-183`.
- Requisiti non funzionali: `NF-03`, `NF-11`, `NF-12`, `NF-20`, `NF-24`, `NF-30`, `NF-31`, `NF-32`, `NF-33`, `NF-34`, `NF-46`.

**Decisioni già prese con Marco:**
- Gestione 100+ fonti: Master Checkbox a 3 stati (`☐`/`−`/`✓`) allineato ai checkbox delle sorgenti con `Contesto AI · X/N` e `Solo aperta`, azioni `+ Sorgenti` / `Sottotitoli` affiancate su 1 riga, barra ricerca + toggle `CC` mostrata solo con `>= 6` fonti (e `CC` solo con stati misti), oltre ai filtri/selezione in `ProjectSourcesModal`.
- Player video & riassunto: bottone `Compatta video / Mostra video` con pill interattivo `Play/Pausa + minutaggio` da compattato + splitter orizzontale trascinabile su desktop (`180–560 px`, persistito in `localStorage`); `Riassumi` agisce sempre e solo sul video/capitolo aperto con minutaggi cliccabili `[mm:ss]`, senza troncamento a 600 segmenti; nota salvata sul documento con badge cliccabile; nuovo chip ambito `Questo video` in Tutor/Studio; nuova ricerca nella trascrizione.
- Layout Quaderno: layout unificato a 2 righe a tutta larghezza su Note, Sottolineature e Flashcard salvate + pulizia/coerenza filtri Quaderno e Studio.

---

## 2. Regole che devono restare sempre vere (invarianti)

1. **Isolamento multiutente e contenuti oscurati (`NF-03`, `F-93`):** ogni lettura e mutazione (`PATCH /projects/{id}/sources/ai-enabled`, `GET /media/{id}/transcript/search`, `GET /projects/{id}/studio/artifacts`) filtra sempre per `user_id` ed esclude i documenti con `hidden_at IS NOT NULL`.
2. **Azione sul documento aperto mai deviata sul Progetto:** `chapter_summary` e `chapter_questions` non invocano mai `ProjectRetrievalService`, anche se il payload include `projectId` e `projectScopeMode`; usano sempre e solo il documento/video aperto e rispettano `NF-46` (`<= 15.000` parole, rifiuto `400` prima di prenotare crediti AI).
3. **Coerenza stima/esecuzione capitolo (`F-43`):** `POST /api/v1/ai/estimate` e `POST /api/v1/ai/actions` usano lo stesso identico resolver `resolveChapterTextForDocument`.
4. **Ancoraggio al documento al centro (`F-45`, `F-78`, `F-113`):** `Salva come nota` su risposte Tutor o artefatti Studio di una singola fonte salva con `document_id = <fonte>` e tag `[mm:ss]` / `[p. X]` / `[§ X]`; `document_id = NULL` (*Nota generale del progetto*) è usato solo per azioni multi-sorgente o senza fonte aperta.
5. **Integrità `ai_enabled` (`V11`):** `batchPatchProjectSourcesAi` rifiuta con `400` elementi `null` o `exclusive = true` con `aiEnabled != true` o lista vuota, deduplica `documentIds`, verifica l'appartenenza visibile al progetto e aggiorna atomicamente sotto lock `FOR UPDATE` sul progetto.
6. **Zero controlli interattivi annidati e target touch (`NF-30`, `NF-31`):** nessun `<button>` annidato dentro `<button>` nelle card del Quaderno e della colonna Fonti; tutti i controlli interattivi rispettano `>= 44×44 px` e `0` violazioni `axe-core` WCAG 2.1 AA in chiaro e scuro (`NF-33`).
7. **Budget bundle iniziale e offline (`NF-20`, `F-141`..`F-144`):** JS iniziale `<= 200,0 KB` gzip; `LoginPage`, `LibraryPage`, `StudyPage`, `DocumentDetailPage` e `ProfilePage` restano nel bundle iniziale; i chunk lazy di `SearchPage` e `RegisterPage` gestiscono il fallimento offline senza schermata bianca.

---

## 3. Dati esistenti e migrazione

**Nessuna migrazione Flyway necessaria:**
- `study_project_sources` (`V11`) dispone già di `(project_id, document_id, ai_enabled BOOLEAN NOT NULL)`.
- `transcript_segments` (`V8`) dispone già degli indici `(user_id, document_id)`, `(document_id, start_ms ASC, idx ASC)` e GIN su `tsv` (`italian`, `english`, `simple`).
- `notes` e `study_artifacts` (`V10`, `V11`) dispongono già di `document_id`, `project_id` e `source_document_ids`.
- Le note generali di progetto già salvate in passato restano leggibili, filtrabili col nuovo chip `Note di progetto` e modificabili con il nuovo layout a tutta larghezza.
- Cache Service Worker (`frontend/public/sw.js`): bump `ancora-shell-v18` / `ancora-assets-v18` → `v19` per invalidare i vecchi asset dopo il rilascio (`F-141`).

---

## 4. Codice riusato

| Componente / Endpoint | Prova (`file:riga`) | Limiti, paginazione ed effetti verificati |
| --- | --- | --- |
| `DocumentRepository.findByIdAndUserId` | `backend/src/main/java/study/ancora/library/DocumentRepository.java:11-12` | Filtra già `d.id = :id AND d.userId = :userId AND d.hiddenAt IS NULL`; nessuna scrittura nascosta. |
| `MediaTranscriptService.requireOwnedMediaDocument` | `backend/src/main/java/study/ancora/media/MediaTranscriptService.java:479-496` | Chiama `findByIdAndUserId` e controlla `renderKind == "media"`; restituisce `404` su altro utente o `hidden_at IS NOT NULL`. |
| `MediaTranscriptService.getTranscriptWindow` | `backend/src/main/java/study/ancora/media/MediaTranscriptService.java:263-342` | Pagina a blocchi da `30 min` / `600` segmenti (`limit` max `1000`) con `nextFromMs`; il client precedente (`MediaReaderView.tsx:312, 383, 839`) si fermava al primo blocco. Corretto paginando fino a `endMs` con guardia anti-loop e tetto `12` pagine. |
| `AnnotationService` ricerca FTS + `escapeLike` | `backend/src/main/java/study/ancora/annotations/AnnotationService.java:1165-1198, 1705-1710` | Usa `websearch_to_tsquery('italian'|'english'|'simple', ?)` + `LOWER(text) LIKE ? ESCAPE '\\'` con `escapeLike`; evita errori di cast `regconfig` pgjdbc e crash su `\`. |
| `ProjectService.getProjectNotebook` | `backend/src/main/java/study/ancora/projects/ProjectService.java:496-528` | Aggrega già `n.project_id = ?` e `n.document_id` delle sorgenti visibili del progetto restituendo `document_title`; stesso pattern replicato in `StudioAiService.listProjectArtifacts`. |
| `StudioAiService.generate` & `validateRangeBounds` | `backend/src/main/java/study/ancora/ai/StudioAiService.java:192-224, 754-798` | `ALLOWED_RANGE_MODES` accetta `page`, `range`, `chapter`, `highlights`, `selection`; impone `<= 1800 s` su media e `<= 15.000` parole (`NF-46`). Il nuovo chip `Questo video` in Studio mappa su `range` (`0..duration`) con guardrail client `<= 30 min`. |
| `useAutoGrowTextarea` | `frontend/src/components/ui/useAutoGrowTextarea.ts:15-31` | Default `minHeightPx = 44`; per l'editing note lunghe va usato in un sottocomponente dedicato fuori da `.map()` con `{ minHeightPx: 140, maxHeightPx: 360 }`. |

---

## 5. Sistemi esterni: stati reali

Non si aggiungono né si modificano chiamate a sistemi esterni (YouTube OAuth/Data API, Paddle, OpenRouter, OpenAI, Anthropic, S3). I prompt inviati ai provider AI esistenti mantengono gli stessi contratti SSE/JSON già testati, aggiungendo solo l'istruzione di preservare i marcatori `[mm:ss]` nei riassunti di trascrizioni temporizzate.

---

## 6. Casi di errore

| Passaggio | Se fallisce a metà | Se viene ripetuto | Se arriva fuori ordine | Se arriva due volte in parallelo |
| --- | --- | --- | --- | --- |
| `PATCH /projects/{id}/sources/ai-enabled` | Transazione `@Transactional` rollbacka l'intero batch; sul client rollback con `fetchProjectApi` | Idempotente (stesso stato finale `ai_enabled`) | Sul client `projectMutationSeqRef` scarta risposte più vecchie dell'ultima mutazione avviata | Lock `FOR UPDATE` sulla riga `study_projects` serializza gli update senza deadlock |
| `POST /ai/actions` (`chapter_summary` in Progetto) | Validazioni `documentId` e `MAX_STUDIO_RANGE_WORDS` avvengono prima di `resolveAndReserveForAction` (zero crediti bloccati) | Nuova esecuzione indipendente; `AbortController` annulla lo stream precedente sul client | `abortRef` chiude lo stream precedente prima di aprirne uno nuovo | Controllo concorrenza Pro/Trial invariato in `AiKeyAndUsageService` |
| `GET /media/{id}/transcript/search` | Sola lettura; nessuna scrittura; UI mostra errore non bloccante | Idempotente | Debounce `200 ms` + seq counter/cleanup `cancelled` scarta risposte superate | Sola lettura concorrente sicura |
| `Salva come nota` (`saveNoteOfflineFirst`) | Coda offline / errore propagato senza perdere il testo nel Tutor o nel viewer | Nuovo salvataggio esplicito (il pulsante mostra `Salvata` per evitare doppi clic accidentali) | Stato locale `notes` e `projectNotebook.notes` deduplicato per `id` | Deduplicazione per `id` lato client e `ON CONFLICT (id)` lato server |

---

## 7. Tempo e versioni

- **Aggiornamento frontend e offline (`F-141`):** bump di `SHELL_CACHE` e `ASSETS_CACHE` da `v18` a `v19` in `frontend/public/sw.js`; `warmReaderChunksForKind` pre-carica anche `SearchPage` in background quando l'utente ha contenuti offline; `.catch(() => ({ default: LazyChunkOfflineFallback }))` sui lazy import di `SearchPage` e `RegisterPage` evita schermate bianche in caso di cambio hash/rete assente.
- **Cambio sorgente durante la visualizzazione di un artefatto o nota:** `onSaveAsNote` riceve esplicitamente `options.documentId` (dall'artefatto o dal turno Tutor memorizzato in `history`) così salvare una nota dopo aver cambiato scheda al centro non la attribuisce mai alla fonte sbagliata.
- **Paginazione trascrizione:** in `ensureSegmentsLoadedForRange`, guardia `win.nextFromMs === null || win.nextFromMs <= cursor` e limite di `12` pagine prevengono loop infiniti se la trascrizione cambia durante la lettura.

---

## 8. Limiti del dispositivo e budget misurati

- **Misura pre-modifica (`pnpm --dir frontend run check:bundle`):**
  - `assets/index-DS35VWNs.js`: `605.7 KB raw / 180.3 KB gzip`
  - `assets/vendor-659MSshj.js`: `51.2 KB raw / 18.0 KB gzip`
  - **Totale iniziale `NF-20`:** **`656.9 KB raw / 198.4 KB gzip`** (limite `200.0 KB`, margine residuo `1.6 KB`).
- **Misura post-modifica (`pnpm --dir frontend run check:bundle`):**
  - `assets/index-*.js`: `601.4 KB raw / 179.8 KB gzip`
  - `assets/vendor-*.js`: `51.2 KB raw / 18.0 KB gzip`
  - **Totale iniziale `NF-20`:** **`652.5 KB raw / 197.8 KB gzip`** (limite `200.0 KB`, `-0.6 KB` rispetto al pre-modifica nonostante le nuove chiavi i18n IT/EN).
- **Piano di rientro `NF-20` applicato:** spostando `SearchPage` e `RegisterPage` (rotte strettamente online) in `React.lazy` in `App.tsx` (con fallback offline) il bundle iniziale è sceso da `198.4 KB` a `197.8 KB` gzip mantenendo statiche tutte le schermate offline.
- **Memoria su trascrizioni lunghe:** la ricerca server restituisce al massimo `80` segmenti (`LIMIT 80`); la paginazione client in `ensureSegmentsLoadedForRange` è limitata a `12` pagine; la lista sorgenti del progetto (`<= 200` elementi) viene filtrata in memoria in `< 1 ms`.
- **Viewport mobile (`360 px` / `390 px`, `NF-30`):** la lente `🔍` nell'header di `ReaderPage` resta desktop-only (`isThreeColumnDesktop && (isPdf || isMedia)`), mentre su mobile la barra `media-transcript-search-input` è direttamente sopra i segmenti; le card del Quaderno guadagnano ~`96 px` di larghezza utile spostando le icone `Modifica`/`Elimina` nella riga d'intestazione.

---

## 9. Risorse condivise e interazioni tra funzioni

- **Budget AI / concorrenza (`F-154`, `F-190`, `F-191`):** nessuna modifica alle prenotazioni o ai lock di `AiKeyAndUsageService`; le validazioni di `chapter_summary` avvengono prima della prenotazione crediti.
- **Limite `200` sorgenti per progetto (`ProjectDtos.java:129, 153`):** `Seleziona visibili` in `ProjectSourcesModal` rispetta il tetto massimo di `200` sorgenti totali avvisando l'utente se raggiunto.
- **Export Anki / Markdown (`F-34`, `F-113`, `F-123`):** in modalità Progetto, quando il filtro attivo nel Quaderno è `Solo fonte aperta`, i link di export usano gli endpoint del singolo documento già esistenti (`/documents/{id}/export.md` e `/cards/export?format=apkg&documentId=...`).

---

## 10. Punti di ingresso dell'utente

- `/projects/:projectId` (desktop `>= 1024 px` a 3 colonne e mobile `390 px` con fogli dal basso) con sorgenti PDF, EPUB e Video/Audio YouTube o caricati.
- `/read/:id` (lettore singolo online e offline per contenuti scaricati `F-141`).
- Modale `Gestisci sorgenti` da Libreria e dal Lettore di Progetto.
- `/search` e `/register` (lazy-loaded online con fallback offline pulito se raggiunti senza rete).

---

## 11. Processi e configurazione

- Tutto il codice backend gira in `backend-api` (`@Profile("!worker")`). Nessuna modifica a `backend-worker`, `docker-compose*.yml`, `.env.example`, `MANUALE-VPS.md` o regole CSP/rate-limit (i due nuovi endpoint sono protetti da sessione + CSRF standard Spring Security e isolamento `user_id` `NF-03`).

---

## 12. Sicurezza e privacy

- `NF-03` / `F-93`: tutti i nuovi endpoint filtrano per `CurrentUser.requireUserId()` ed escludono `hidden_at IS NOT NULL`.
- `NF-12`: nessun testo di trascrizione, query di ricerca o nota compare nei log applicativi; `MediaDtos.TranscriptSearchResponse.toString()` redige `query=[REDACTED]`.
- `F-04` / `F-05`: nessun dato personale nuovo persistito (si riusano le tabelle esistenti già incluse in export GDPR e cancellazione account).

---

## 13. Verifica

- Backend: `mvn -B -f backend/pom.xml clean verify` (JUnit 5 + Testcontainers, JaCoCo `>= 80%`).
- Frontend: `pnpm --dir frontend run typecheck`, `test:coverage` (`>= 70%`), `build`, `check:bundle` (`<= 200.0 KB` gzip), `test:e2e` (Playwright `390 px` + `1280 px` + `axe-core` WCAG 2.1 AA).
- Landing: `pnpm --dir landing run typecheck`, `build`, `check:bundle`, `test:e2e`.
- Infra & Git: `docker compose -f infra/docker-compose.yml config -q`, `docker compose -f infra/docker-compose.local.yml config -q`, `git diff --check`.

---

## 14. Domande aperte

Nessuna domanda aperta: tutte le scelte funzionali e UX sono state approvate da Marco prima dell'esecuzione.

---

## 15. Revisione critica

Il piano è stato rivisto da un agente revisore indipendente sul codice reale. Rilievi individuati e corretti prima dell'esecuzione:
1. **`hidden_at` in `MediaTranscriptService`:** già filtrato in `DocumentRepository.findByIdAndUserId` (`DocumentRepository.java:11-12`); rimosso il controllo duplicato per evitare dead code in JaCoCo, mantenendo il test `404` su media oscurato.
2. **SQL Postgres su `searchTranscriptSegments`:** adottata la terna `'italian'/'english'/'simple'` in `websearch_to_tsquery` (evitando l'errore di firma `varchar` su `regconfig`) + `LOWER(text) LIKE ? ESCAPE '\\'` con `escapeLike` (come `AnnotationService.java:1165-1198, 1705-1710`) e `toString()` redatto su `TranscriptSearchResponse` (`NF-12`).
3. **Edge case su `batchPatchProjectSourcesAi`:** aggiunto rifiuto `400` per elementi `null` in `documentIds` (che in SQL `IN (..., NULL)` causavano violazione `NOT NULL` su `ai_enabled`), rifiuto `400` per `exclusive = true` con `aiEnabled != true`, deduplicazione con `LinkedHashSet` e `JOIN documents ... hidden_at IS NULL`.
4. **Coerenza `estimateChapter` e multi-chunk `[mm:ss]`:** condiviso `resolveChapterTextForDocument` tra `estimateChapter` e `streamAction` e aggiunta istruzione di preservazione `[mm:ss]` anche nel prompt intermedio per `slices.size() > 1`.
5. **Artefatti Studio single-source nei Progetti:** esteso `StudioAiService.listProjectArtifacts` alle sorgenti visibili del progetto, corretto `handleDeleteArtifact` (evitando `404` su artefatti con `projectId == null`), passato `options.documentId` su `Salva come nota` e `sourceDocumentId` su `handleModalJumpCitation`.
6. **Cortocircuito `effectiveTutorText` su `onSummarizeChapter`:** aggiunta prop dedicata `getChapterSummaryText` su `AiPanelContent`, allineamento contesto Tutor via `externalRangePreset` dopo `onSummarizeChapter` e persistenza `{ scope, documentId, unitCitation }` in ogni `TutorTurn`.
7. **Clamp 30 min in `MediaReaderView.extractRangeText`:** rimosso il clamp `startMs + 1_800_000` (lasciando `<= 30 min` al solo Studio `NF-46` e `<= 15.000` parole al Tutor) e aggiunta guardia anti-loop `win.nextFromMs <= cursor`.
8. **Resilienza offline lazy-loading `SearchPage`/`RegisterPage`:** aggiunto `.catch()` fallback offline sui due `React.lazy` in `App.tsx` e pre-warm di `SearchPage` in `warmReaderChunksForKind`.
9. **Accessibilità WCAG 2.1 AA, `360 px` mobile e Rules of Hooks:** zero `<button>` annidati nelle card del Quaderno (Riga 2 fratello `<button>` su Sottolineature/Flashcard e `<div>` su Note), lente `🔍` header solo desktop `>= 1024 px`, `useAutoGrowTextarea` in sottocomponente `<NotebookNoteEditForm>` con `{ minHeightPx: 140, maxHeightPx: 360 }`, cap `200` sorgenti in `ProjectSourcesModal` e `projectMutationSeqRef` anti-race in `ReaderPage`.
