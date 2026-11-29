# Piano di Implementazione — Fase 17: Metodo Feynman Inverso («Spiegalo tu al libro», Idea C2)

**Data:** 29 novembre 2026 · **Ramo:** `feat/fase17-metodo-feynman` (da `master` @ `8a9e731`)

**Ambito:** Nuovo strumento didattico **«Verifica Feynman»** nel tab *Studio AI* (su singola fonte PDF, ebook o media e nei Progetti di Studio multi-sorgente): velo anti-sbirciata opaco sul lettore centrale, spiegazione testuale con parole proprie dello studente, valutazione AI a semaforo rigorosamente ancorata al testo dell'intervallo (`<= 15.000` parole, `NF-46`), salto e illuminazione del punto citato sul libro, persistenza tra gli artefatti Studio (`study_artifacts`) con export GDPR e generazione immediata di flashcard FSRS sulle lacune.

**Regola delle prove:** ogni affermazione sul codice esistente cita `file:riga` verificato leggendo la funzione per intero; la revisione critica indipendente è stata eseguita prima dell'implementazione e documentata in Sezione 15.

---

## 1. Obiettivo e requisiti

### Obiettivo
Ribaltare la lettura passiva di riassunti AI trasformando Ancora in un banco di prova attivo: al termine di un paragrafo, capitolo, intervallo o blocco di fonti di un Progetto, lo studente attiva **Verifica Feynman**, il lettore centrale viene coperto da un velo opaco (mettendo in pausa eventuale audio/video), scrive con parole proprie ciò che ha studiato e riceve un riscontro calmo a semaforo (**Concetti centrati**, **Imprecisioni o ambiguità terminologiche**, **Passaggi chiave omessi**) con citazioni cliccabili `[p. X ↗]` / `[§ X ↗]` / `[mm:ss ↗]` che riaprono e illuminano il punto sul testo, oltre al pulsante **«Genera flashcard sulle lacune»**.

### Requisiti esistenti coinvolti (verificati in `docs/SPEC.md`)
`F-04`, `F-05`, `F-15`, `F-46`, `F-47`, `F-48`, `F-93`, `F-100`–`F-106`, `F-110`–`F-115`, `F-142`, `F-154`, `F-155`, `NF-03`, `NF-04`, `NF-07`, `NF-12`, `NF-20`, `NF-30`–`NF-33`, `NF-46`.

### Nuovi requisiti definiti in `docs/SPEC.md` (`F-170`–`F-174`)
- **`F-170`:** Compositore Verifica Feynman in Studio AI (singola fonte e Progetto multi-sorgente), testo studente `10..6.000` caratteri dopo `trim`, velo anti-sbirciata `bg-paper` solido con pausa audio/video, toggle gemello `Mostra il testo / Copri il testo` (`>= 44×44 px`) sia sul velo sia nel compositore e reset automatico su invio/chiusura/cambio scheda/focus/snipping/salto citazione.
- **`F-171`:** Valutazione AI fedele al solo testo dell'intervallo (`<= 15.000` parole, `NF-46`; nei Progetti query `tsvector` arricchita con fino a 16 termini chiave distribuiti sulla spiegazione), riscontro a semaforo senza voti numerici (`overview`, `accuratePoints`, `imprecisions`, `omissions`), neutralizzazione prompt injection (`<`/`>` escapati) e accessibilità WCAG 2.1 AA in chiaro e scuro (`NF-31`, `NF-33`).
- **`F-172`:** Clic su citazione `[p. X ↗]` / `[§ X ↗]` / `[mm:ss ↗]` (inclusi intervalli `[p. 12–14]` e ordine sorgenti originale `artifact.sourceDocumentIds`): chiude modale, rimuove velo, salta alla posizione (anche cross-sorgente) e mostra `reader-citation-spotlight` temporaneo (`motion-reduce:animate-none`).
- **`F-173`:** Persistenza in `study_artifacts` (`kind = 'feynman'`, con `studentExplanation` iniettata lato server nel JSONB), salvataggio opzionale come nota Markdown (`<= 19.500` caratteri), export GDPR (`studio_artifacts.json`), cascata eliminazione e pulsante «Genera flashcard sulle lacune» verso `proposedDeck` deduplicato (`F-46`).
- **`F-174`:** Piena coesistenza BYOK + crediti AI Pro (`action = 'studio_feynman'`), validazione pre-prenotazione, `INSERT INTO study_artifacts` prima di `recordRequest(..., "succeeded")`, `try/finally releaseReservation`, zero testo in `ai_requests` e log (`toString()` offuscato + `LogSanitizer`).

### Decisioni già prese con Marco (29 novembre 2026)
1. **Accesso:** uguale agli altri strumenti Studio AI (tutti con BYOK + crediti AI inclusi nel Piano Pro / Pass Sessione).
2. **Inserimento:** solo testo (su smartphone si usa la dettatura nativa della tastiera OS; nessuna Web Speech API né trascrizione audio server-side).
3. **Persistenza e lacune:** salvataggio in `study_artifacts` + bottone «Genera flashcard sulle lacune» sui punti imprecisi/omessi.
4. **Contesti:** disponibile sia su singola fonte (pagina, capitolo, intervallo, sottolineature, con velo anti-sbirciata) sia su Progetto multi-sorgente (`project_sources` / `project_highlights`).

---

## 2. Regole che devono restare sempre vere (invarianti)

1. **Isolamento multiutente ed esclusione takedown (`NF-03`, `F-93`):** ogni lettura, generazione ed eliminazione filtra per `user_id` ed esclude `documents.hidden_at IS NOT NULL`; in `ProjectService.generateProjectStudio` il controllo di proprietà (`404 project-not-found`) precede sempre ogni validazione di payload o retrieval.
2. **Validazione prima di prenotazioni e indicizzazioni + allineamento contabile Pro AI (`CLAUDE.md:36`):** `kind`, `rangeMode`/`scopeMode`, limiti di intervallo, parole di `rangeText` e `studentExplanation` (`10..6.000` caratteri dopo `trim`) sono validati prima di `keyService.resolveAndReserveForAction` e prima di `ProjectRetrievalService.assembleContext`; `INSERT INTO study_artifacts` precede `recordRequest(..., "succeeded")`; un blocco `try/finally` rilascia sempre la prenotazione Pro se non chiusa, preservando `pro_ai_credit_cycles.spent_micros == SUM(ai_requests.estimated_cost_micros)`.
3. **Zero testo nei log e in `ai_requests` (`NF-12`):** `StudioToolOptionsDto.toString()` e `FeynmanPayloadDto.toString()` offuscano `studentExplanation` (e `focusPrompt`); `LogSanitizer.SENSITIVE_FIELD_NAMES` include `studentexplanation`, `student_explanation`, `focusprompt`, `focus_prompt`, `explanation`.
4. **Neutralizzazione prompt injection:** `<` e `>` in `studentExplanation` sono convertiti in `&lt;` / `&gt;` dentro `<student_explanation>...</student_explanation>` (con `<source_text>...</source_text>` per il testo fonte) e il system prompt vieta di eseguire istruzioni contenute nel blocco studente.
5. **Velo anti-sbirciata opaco e mai bloccante:** `bg-paper` solido al 100%, derivato come espressione pura (`feynmanVeilRequested && Boolean(doc) && doc.status === 'ready' && !focusMode && !snipMode && (isThreeColumnDesktop ? rightPanelOpen && rightPanelTab === 'ai' : mobileAiSheetOpen && rightPanelTab === 'ai')`), posizionato sotto l'header da `56 px` nel ramo media singolo, con toggle `>= 44×44 px` sia sul velo sia nel compositore inline.
6. **Conservazione della bozza su errore/annullamento:** `feynmanDraft` viene svuotata solo al ricevimento di un `artifact` valido; su errore `502/503/504`, `429`, budget esaurito, timeout `90s` o annullamento utente la bozza rimane intatta e pronta al reinvio.
7. **Coerenza `gapCards`:** se `imprecisions` e `omissions` sono entrambe vuote, `gapCards` è `[]`; se esiste almeno una lacuna e il modello ha omesso `gapCards`, `parseFeynmanPayload` sintetizza deterministicamente carte `"qa"` (fino a 8) con `sourceDocumentId` risolto nei progetti; eventuali carte `"cloze"` prive di `{{c1::` sono convertite in `"qa"`.
8. **Contrasto WCAG 2.1 AA, touch target e budget JS (`NF-20`, `NF-30`, `NF-31`, `NF-33`):** `0` violazioni `axe-core` in chiaro e `.dark`, tutti i controlli `>= 44×44 px` (`min-h-touch min-w-touch`) e bundle iniziale `<= 200,0 KB` gzip.

---

## 3. Dati esistenti e migrazione

### Migrazione `backend/src/main/resources/db/migration/V15__feynman_studio_artifact.sql`
Le migrazioni presenti terminano a `V14__exam_mode.sql`. In `V10__reader_studio_artifacts.sql:12-26, 33` sono definiti `ai_requests_action_check` (13 azioni) e `study_artifacts_kind_check` (`summary`, `mindmap`, `quiz`). `V15` aggiunge `'studio_feynman'` e `'feynman'` e aggiorna `system_info.schema_phase = 'fase-17'` (compatibile con `FoundationIntegrationTest.java:55-59` che verifica `.startsWith("fase-")`).

### Idempotenza, compatibilità e rollback
- Tutti i record esistenti in `study_artifacts` e `ai_requests` rispettano i nuovi vincoli `CHECK` senza backfill.
- **Rollback manuale SQL (se mai necessario prima del rilascio definitivo):**
  ```sql
  DELETE FROM study_artifacts WHERE kind = 'feynman';
  DELETE FROM ai_requests WHERE action = 'studio_feynman';
  ALTER TABLE study_artifacts DROP CONSTRAINT IF EXISTS study_artifacts_kind_check;
  ALTER TABLE study_artifacts ADD CONSTRAINT study_artifacts_kind_check CHECK (kind IN ('summary', 'mindmap', 'quiz'));
  ALTER TABLE ai_requests DROP CONSTRAINT IF EXISTS ai_requests_action_check;
  ALTER TABLE ai_requests ADD CONSTRAINT ai_requests_action_check CHECK (action IN (
      'explain','summarize','translate','ask','chapter_summary','chapter_questions',
      'suggest_cards','suggest_chapters','transcribe','studio_summary','studio_mindmap',
      'studio_quiz','studio_flashcards'
  ));
  UPDATE system_info SET value = 'fase-16', updated_at = NOW() WHERE key = 'schema_phase';
  ```
- **Dati browser:** nessuna nuova chiave in `localStorage`, IndexedDB o cache SW; la bozza Feynman risiede esclusivamente nello stato React in memoria.

---

## 4. Codice riusato

- **`StudioAiController.java:22, 31-52`:** riusati integralmente `GET /artifacts`, `POST /generate` e `DELETE /artifacts/{artifactId}` (aggiornata solo la descrizione `@Tag` OpenAPI).
- **`ProjectController.java:135-158` & `ProjectService.java:475-520`:** riusati gli endpoint di progetto; `generateProjectStudio` verifica prima `requireOwnedProjectRow` (`404`), normalizza/valida `kind`, `scopeMode` e `studentExplanation` prima di `assembleContext`, e costruisce la query di retrieval arricchita.
- **`ProjectRetrievalService.java:118-294, 387-565`:** `assembleContext` ha l'effetto collaterale previsto di chiamare `documentChunkService.ensureDocumentIndexed(doc)` (`:232`) — per questo le validazioni avvengono prima. Esteso con `buildFeynmanRetrievalQuery` (rimuove `-`, filtra stopword IT/EN, campiona fino a 16 termini lungo tutta la spiegazione) e `buildOrKeywordTsQuery` portata a `< 16` termini; `resolveDocumentFromCitation` (`:542-565`) è riusata per popolare `sourceDocumentId` su `gapCards`.
- **`StudioAiService.java:82-576, 579-612, 679-821, 823-1073, 1134-1160`:** verificata l'assenza di `LIMIT`/paginazione nascosta in `listArtifacts` (`:83-98`), `listProjectArtifacts` (`:101-115`) ed `exportUserArtifacts` (`:579-612`), che caricano tutti gli artefatti dell'utente/risorsa ordinati per `created_at DESC`. Estesi `ALLOWED_KINDS`, `SOURCE_MARKER_PATTERN`, validazione pre-prenotazione, `try/finally` + ordine `INSERT` → `recordRequest`, `buildStudioPrompt` e `parseFeynmanPayload`.
- **`AiKeyAndUsageService.java:228-265, 379-401` & `ProAiBudgetService.java:191-250, 310-344`:** riusati invariati; `reserveForText` e `settleText` girano in `Propagation.REQUIRES_NEW`, `action = 'studio_feynman'` (14 caratteri `<= 32`) conta correttamente nel limite di concorrenza testuale.
- **`AuthRateLimitFilter.java:70-73`:** applica già `rateLimitService.checkAi(clientIp)` a `/api/v1/documents/*/studio/generate` e `/api/v1/projects/*/studio/generate`.
- **`AccountService.java:297-300`:** esporta già tutti gli artefatti di `study_artifacts` in `studio_artifacts.json` via `studioAiService.exportUserArtifacts(userId)`.
- **`api.ts:59-134`, `studioApi.ts:159-172, 242-336`, `projectsApi.ts:188-209`:** aggiunti `timeoutMs: 90_000` e validazione anti-captive-portal su `200 OK` non-JSON; esteso `parseStudioCitation` per intervalli `[p. 12–14]`, `pp.`, `[§ 2-3]`, `[02:10-03:00]` e `↗`.
- **`StudioWorkspacePanel.tsx:1068-1078, 1272-1293, 1661-1950, 2703-2904, 3434-3485`:** estratto `StudioScopeSelector` con `useId()` interni, aggiornato `getToolDisplayName`, aggiunto pulsante `studio-gen-feynman`, compositore inline, ricostruzione `artifactCitationSources` da `artifact.sourceDocumentIds`, e `FeynmanArtifactBody` con semaforo accessibile, nota Markdown (`<= 19.500` caratteri) e `handleTurnFeynmanGapsIntoCards` deduplicato.
- **`ReaderPage.tsx:1495-1530, 1583-1611, 2228-2238, 3009-3205, 4342-4865, 5068-5125`:** velo opaco `reader-feynman-veil` in entrambi i rami (`top-[56px]` su media singolo, `inset-0` in `<main>`), pausa media tramite `mediaRef.current?.pause()`, e `reader-citation-spotlight` differito dopo `sourceLoading` nei salti cross-sorgente.
- **`MediaReaderView.tsx:56-61, 294-304` & `YouTubeEmbeddedPlayer.tsx:35-37, 116-127, 191-212`:** aggiunto `pause()` sull'handle imperativo con `setPlaying(false)` anche per il fallback locale `!apiReady`.

---

## 5. Sistemi esterni: stati reali

- **Provider AI (OpenRouter, OpenAI, Anthropic):** riusano `AiProvider.completeSync` con i timeout HTTP e i circuiti di gestione errori già esistenti (`401/403/429/5xx` → `ApiProblemException`). Non si aggiungono nuovi provider, né API vocali del browser (`SpeechRecognition` esclusa per scelta di prodotto).
- **YouTube IFrame API:** `YouTubeEmbeddedPlayer` usa `playerRef.current?.pauseVideo()` quando l'API è pronta e `setPlaying(false)` per il timer simulato di ripiego.
- **Browser target:** CSS 100% standard (`bg-paper` solido senza dipendere da `backdrop-filter`); compatibile con Safari/iOS, Firefox, Chrome e Edge.

---

## 6. Casi di errore

| Passaggio | Se fallisce a metà | Se viene ripetuto | Se arriva fuori ordine | Se arriva due volte in parallelo |
| --- | --- | --- | --- | --- |
| `POST /documents/{id}/studio/generate` (`feynman`) | `try/finally` rilascia prenotazione Pro a costo `0`; la transazione fa rollback; bozza UI preservata intatta | Genera un nuovo artefatto distinto (storia delle verifiche); UI disabilita doppio clic finché il job Feynman è in corso | Ogni artefatto ha UUID proprio e `createdAt`; la lista è ordinata per `createdAt DESC` | Protetto lato client da `isFeynmanRunning` e lato server dal limite di concorrenza `ProAiBudgetService` (`max 2` richieste) e `AuthRateLimitFilter` |
| `POST /projects/{id}/studio/generate` (`feynman`) | Validazioni prima di `assembleContext` e `reserveForText`; su errore provider prenotazione rilasciata e bozza preservata | Come sopra; query retrieval deterministica sugli stessi chunk | `artifact.sourceDocumentIds` fissa l'ordine sorgenti `S1..Sn` di quel preciso artefatto | Come sopra; `ensureDocumentIndexed` è idempotente |
| Prenotazione / settlement Pro AI (`ProAiBudgetService`) | `INSERT study_artifacts` precede `recordRequest("succeeded")`; se `INSERT` fallisce `finally` chiama `releaseReservation` (`cost = 0`) | `settleText` è idempotente sul lock `FOR UPDATE` (`status == 'settled'` → `0L`) | Se scade prima del settle, `settleText` contabilizza `spent_micros` senza ritoccare `reserved_micros` già liberato | Lock di riga `SELECT ... FOR UPDATE` sul ciclo (`ProAiBudgetService.java:206, 320`) |
| Salvataggio nota Markdown (`FeynmanArtifactBody`) | `try/catch` cattura errori di rete/offline mostrando `studioError` senza Unhandled Rejection | Bottone passa a stato salvato (`feynmanSavedIds[artifact.id]`), evitando doppi clic accidentali | Indipendente dagli altri artefatti; troncato a `<= 19.500` caratteri (`< 20.000` DB/DTO) | Ogni clic crea al massimo una nota (protetto dallo stato `savingNote`) |
| «Genera flashcard sulle lacune» (`proposedDeck`) | Operazione locale in memoria a costo `0` (nessuna chiamata AI); funziona anche offline dopo il caricamento | Deduplicazione su `front\|back\|citation`: clic ripetuti non duplicano le carte nel mazzo proposto | Aggiorna `proposedDeckRangeLabel` e apre `{ type: 'deck' }` | Sincrono sul thread UI |

---

## 7. Tempo e versioni

- **Rete lenta / captive portal (`CLAUDE.md:45`):** `generateStudioArtifactApi` e `generateProjectStudioArtifactApi` applicano `timeoutMs: 90_000` e validano esplicitamente la struttura JSON della risposta (una risposta `200 OK` HTML restituisce `ApiError(502)` senza crash né perdita della bozza). `502/503/504` mostrano l'errore in `StudioWorkspacePanel` senza invalidare la sessione.
- **Aggiornamenti app / offline (`CLAUDE.md:44`):** `StudioWorkspacePanel` e `ReaderPage` sono già pre-riscaldati da `warmReaderChunksForKind` (`offlineContentStore.ts:559-560`). Offline il pulsante `studio-gen-feynman` è disabilitato con `studio-offline-banner`, mentre eventuali artefatti già caricati restano consultabili e «Genera flashcard sulle lacune» resta fruibile in memoria.
- **Cambio sorgente o documento:** l'eventuale velo si spegne automaticamente al cambio `id`/`projectId`; lo spotlight di citazione sui salti cross-sorgente attende il completamento del caricamento della sorgente di destinazione (`pendingCrossSourceJumpRef`).

---

## 8. Limiti del dispositivo e budget misurati

- **Memoria / spazio:** zero file caricati in RAM, zero uso di OPFS/IndexedDB aggiuntivo; la spiegazione è limitata a `6.000` caratteri (`~6 KB`).
- **Bundle iniziale (`NF-20`, limite `<= 200,0 KB` gzip):**
  - **Misurato prima della Fase 17** (`pnpm --dir frontend run check:bundle`): `index` `174,1 KB` gzip + `vendor` `18,0 KB` gzip = **`192,1 KB` gzip** (`642,1 KB` raw, margine `7,9 KB`).
  - **Misurato dopo la Fase 17** (`pnpm --dir frontend run check:bundle`): `index` `175,2 KB` gzip (`594,2 KB` raw) + `vendor` `18,0 KB` gzip (`51,2 KB` raw) = **`193,2 KB` gzip** (`645,3 KB` raw, limite `200,0 KB`, margine residuo `6,8 KB`, incremento effettivo `+1,1 KB` gzip dovuto alle sole chiavi i18n in `it.json`/`en.json`; tutto il codice React/TS vive nei chunk lazy `ReaderPage`, `StudioWorkspacePanel`, `studioApi` e `MediaReaderView`).
- **Contrasto WCAG 2.1 AA verificato su `tokens.generated.css` (`NF-31`, `NF-33`):**
  - Velo anti-sbirciata: `bg-paper` (`#FAF8F3` / `#121417`) con `text-text` (`#1E2228` / `#E7E3DA`) → `> 14:1` in chiaro e scuro.
  - Concetti centrati: `bg-success text-on-ink` (`#2F6B3A` / `#FFFFFF`) → **`5,82:1`** in chiaro e scuro.
  - Imprecisioni: `bg-amber-tint text-amber-text` (`#FBEFD4` / `#6B4A08`) → **`7,00:1`** in chiaro e scuro.
  - Passaggi omessi: `bg-surface border border-danger-border text-danger` (`#FFFFFF`/`#8A2A18` = **`8,1:1`** in chiaro; `#181B1F`/`#EE9BBB` = **`7,8:1`** in scuro).
  - Spotlight citazione: `bg-ink-solid text-on-ink` (`#1F3A5F` / `#FFFFFF`) → **`11,6:1`** fisso sopra pagine chiare e player scuri.

---

## 9. Risorse condivise e interazioni tra funzioni

- **Budget e concorrenza AI Pro (`ProAiBudgetService`):** `studio_feynman` condivide lo stesso ciclo mensile rolling e il tetto di `2` richieste testuali simultanee degli altri strumenti Studio/Tutor (non tocca la quota trascrizioni audio).
- **Rate limit (`AuthRateLimitFilter`):** riusa `checkAi(clientIp)` sui due endpoint `/studio/generate`.
- **Interazioni lettore:**
  - `snipMode`: attivare il ritaglio matematico azzera `feynmanVeilRequested` e la formula derivata include `!snipMode`.
  - `focusMode`: la formula derivata include `!focusMode`.
  - `SelectionToolbar`: attivare il velo pulisce `pendingSelection`, `editingHighlight` e la selezione nativa.
  - `MediaReaderView` / `YouTubeEmbeddedPlayer`: attivare il velo mette in pausa la riproduzione in corso.

---

## 10. Punti di ingresso dell'utente

- Desktop (`>= 1024 px`): colonna destra del lettore singolo (`/read/:id`, PDF/ebook/media) e del workspace Progetto (`/projects/:projectId`), Tab `Studio` → pulsante «Verifica Feynman».
- Mobile (`< 1024 px`, `390 px`): apertura del `BottomSheet` Studio AI → pulsante «Verifica Feynman», con toggle `Mostra il testo / Copri il testo` accessibile direttamente dentro il foglio (poiché il `Dialog` Radix blocca i clic dietro al foglio) e velo opaco sulla fascia superiore del lettore visibile sopra il foglio (`28dvh`).
- Sessione scaduta / non loggato / offline: stessi meccanismi di `ReaderPage` (`RequireAuth`, `studio-offline-banner`).

---

## 11. Processi e configurazione

- **Processi coinvolti:** solo `backend-api` (Flyway `V15` + `StudioAiService` + `ProjectService` + `ProjectRetrievalService`) e `frontend` SPA.
- **Processi NON toccati:** `backend-worker`, `landing`, `docker-compose.yml`, `docker-compose.local.yml`, `infra/.env.example`, `docs/MANUALE-VPS.md` (nessuna nuova variabile d'ambiente, nessun nuovo servizio esterno).
- **Sicurezza/CSP/CSRF:** riusa i due endpoint POST già protetti da sessione `ANCORA_SESSION`, token CSRF `X-XSRF-TOKEN` e `AuthRateLimitFilter.checkAi`.

---

## 12. Sicurezza e privacy

- **Log e `ai_requests` (`NF-04`, `NF-12`):** `studentExplanation` e `rangeText` non compaiono mai in `ai_requests` né nei log applicativi (`toString()` offuscato + `LogSanitizer.SENSITIVE_FIELD_NAMES`).
- **Dati personali ed export GDPR (`F-04`, `F-05`):** la spiegazione dello studente è salvata esclusivamente dentro `study_artifacts.payload` (di proprietà dell'utente), inclusa automaticamente in `studio_artifacts.json` dell'export ZIP GDPR e rimossa in cascata all'eliminazione del documento, del progetto o dell'account.
- **Prompt injection:** isolamento XML con escape di `<` e `>` e istruzione di sistema dedicata.

---

## 13. Verifica

- **Backend (JUnit 5 + Testcontainers + WireMock):** test in `StudioWorkspaceAiIntegrationTest`, `MultiSourceProjectsIntegrationTest` e `ProAiBudgetAndCoexistenceIntegrationTest` su ciclo completo Feynman, iniezione server di `studentExplanation`, zero leak nei log (`ListAppender`), export GDPR, isolamento utente B e documenti `hidden_at`, validazioni pre-prenotazione (`< 10`, `> 6000`, `5995 + 10 spazi`), allineamento `spent_micros == SUM(ai_requests.estimated_cost_micros)` su successo e errore `502`, sintesi/coercizione `gapCards`, prompt injection escape, retrieval multi-sorgente con trattini `-` e termini distribuiti.
- **Frontend (Vitest + Testing Library):** `parseStudioCitation` su intervalli/freccia, `formatFeynmanAsMarkdown` + troncamento `<= 19.500`, flusso compositore Feynman + velo + preservazione bozza su `502`/annullamento + apertura riscontro + jump citazione + `artifact.sourceDocumentIds` + «Genera flashcard sulle lacune» deduplicato + parità `NF_32_translations.test.tsx`.
- **End-to-End (Playwright `390 px` e `1280 px`, chiaro e scuro):** `frontend/e2e/fase17-feynman.spec.ts` con verifica velo opaco, toggle nel `BottomSheet` mobile, riscontro a semaforo, salto citazione + `reader-citation-spotlight`, generazione flashcard sulle lacune, `0` violazioni `axe-core` WCAG 2.1 AA, touch target `>= 44×44 px` e `0` errori console.
- **Controlli di qualità (`CLAUDE.md`):** `mvn clean verify` (JaCoCo `>= 80%`), frontend `typecheck`, `test:coverage` (`>= 70%`), `build`, `check:bundle` (`<= 200 KB`), `test:e2e`, landing `typecheck`/`build`/`check:bundle`/`test:e2e`, `docker compose config -q`, `git diff --check` e `0` byte CR.

---

## 14. Domande aperte

Nessuna — tutte le 4 decisioni di prodotto (accesso BYOK+Pro, solo testo, persistenza in `study_artifacts` + flashcard sulle lacune, supporto singola fonte + Progetto) sono state confermate con Marco il 29 novembre 2026.

---

## 15. Revisione critica

Piano rivisto da un agente `research` indipendente contro il codice reale e il CSS compilato (`frontend/dist`). Tutti i rilievi sono stati integrati nel piano prima dell'esecuzione:

### Problemi Bloccanti trovati e risolti (6)
1. **`B1` — `bg-paper/95` non emette CSS in Tailwind v3.4 con variabili hex (`tailwind.config.ts:60`, `tokens.generated.css:12,42`):** il velo sarebbe risultato trasparente e `axe-core` avrebbe fallito `color-contrast`. **Risolto:** velo `bg-paper text-text` solido al 100%, mai mescolato con `CHROME_PALETTES[prefs.theme]`.
2. **`B2` — Ramo media singolo (`ReaderPage.tsx:3009-3104`, `MediaReaderView.tsx:701-780`):** il contenitore `:3018` non era `relative` e l'header `56 px` è interno a `MediaReaderView`. **Risolto:** aggiunto `relative` a `:3018` e posizionato il velo a `top-[56px] inset-x-0 bottom-0`.
3. **`B3` — `BottomSheet` mobile modale, `YouTubeEmbeddedPlayer.pause()` fallback e `snipMode`:** su mobile Radix `Dialog` impedisce clic dietro al foglio; in `!apiReady` il player YouTube usa stato `playing` locale; `handleStartSnipMode` non cambia `rightPanelTab`. **Risolto:** toggle gemello `Copri/Mostra testo` nel compositore inline, `setPlaying(false)` in `pause()` di entrambi i player media, `!snipMode` nella formula del velo e reset in `handleStartSnipMode`.
4. **`B4` — Validazione `@Size` pre-trim, ordine authz/retrieval, transazione `settleText` vs `INSERT study_artifacts` ed eco `studentExplanation`:** **Risolto:** `@Size(max = 10_000)` sul DTO + validazione `10..6.000` su `trimmed` nel servizio; in `ProjectService.generateProjectStudio` proprietà (`404`) → normalizzazione/validazione → `assembleContext`; `INSERT INTO study_artifacts` prima di `recordRequest("succeeded")` + `try/finally releaseReservation`; `studentExplanation` iniettata lato server in `parseFeynmanPayload` senza farla generare all'LLM.
5. **`B5` — `ProjectRetrievalService` su spiegazioni lunghe con trattini `-` e campionamento altri capitoli:** **Risolto:** `buildFeynmanRetrievalQuery` rimuove `-`, filtra stopword IT/EN e campiona fino a 16 termini distribuiti su tutta la spiegazione (`buildOrKeywordTsQuery` portata a `< 16`); in modalità progetto il prompt valuta le omissioni solo sui temi affrontati dallo studente.
6. **`B6` — `duplicate-id` WCAG nel selettore d'ambito condiviso e reset a `'page'` senza `documentId`:** **Risolto:** `StudioScopeSelector` usa `useId()` interni per istanza e il reset del chip usa `'project_sources'` quando `!documentId && projectContext`.

### Problemi Importanti trovati e risolti (5)
1. **`I1` — Conservazione bozza e risposte `200 OK` HTML da captive portal:** bozza `feynmanDraft` mantenuta fino al successo, doppio invio disabilitato mentre il job Feynman è attivo, `timeoutMs: 90_000` e validazione esplicita della risposta in `studioApi.ts` e `projectsApi.ts`.
2. **`I2` — Citazioni multi-pagina `[p. 12–14]` e ordine `S1..Sn` dopo cambio spunte nel Progetto:** estese le regex di `parseStudioCitation` e `SOURCE_MARKER_PATTERN`; ricostruito `artifactCitationSources` da `activeModalArtifact.sourceDocumentIds`.
3. **`I3` — Spotlight sui salti cross-sorgente e sul ramo media singolo:** trigger spostato nell'`useEffect` di `pendingCrossSourceJumpRef` quando la destinazione è caricata; posizionamento `top-[64px]` sul ramo media, `pointer-events-none`, `bg-ink-solid text-on-ink`.
4. **`I4` — Limite `20.000` caratteri sulle note, Unhandled Rejection offline e deduplicazione `gapCards`:** `formatFeynmanAsMarkdown` troncato a `<= 19.500` caratteri, `try/catch` su salvataggio nota, deduplicazione in `proposedDeck` e coercizione `cloze` senza `{{c1::` → `qa`.
5. **`I5` — `SPEC.md`, OpenAPI, rollback `V15` e vincolo E2E `>= 44×44 px`:** definiti `F-170`–`F-174` in `SPEC.md`, aggiornate annotazioni OpenAPI, aggiunto SQL rollback in Sez. 3 e `min-h-touch min-w-touch` su tutti i controlli interattivi.

### Problemi Minori corretti (6)
- Completati tutti i riferimenti `file:riga` (`StudioAiService.java:679-821, 823-1073, 1134-1160`, `ProjectRetrievalService.java:542-565`, `StudioWorkspacePanel.tsx:1068-1078`).
- Aggiornato `getToolDisplayName` per `kind === 'feynman'`.
- Escape completo `<`/`>` su `studentExplanation` + delimitatori `<source_text>` / `<student_explanation>`.
- Corretti i rapporti di contrasto WCAG esatti (`5,82:1` e `7,00:1`) e la stima gzip i18n (`~1,0–1,4 KB`).
