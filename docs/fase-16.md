# Piano di Implementazione — Fase 16: Modalità Esame (Pro)

**Data:** 29 novembre 2026 · **Ramo:** `feat/fase16-modalita-esame` (da `master` @ `40e8702`)

**Ambito:** Modalità Esame sui Progetti di Studio (data d'esame, piano giornaliero deterministico, padronanza prevista alla data dell'esame con termometro sull'Indice per PDF/ebook, ripasso «verso l'esame» con ripasso anticipato), riservata al Piano Pro e al Pass Sessione d'Esame (`F-152`). Incorpora l'**Idea C4** della roadmap.

**Regola delle prove:** ogni affermazione sul codice esistente ha il riferimento `file:riga` verificato leggendo la funzione per intero (o ispezionando il bytecode con `javap -c`); ciò che richiede verifica pratica durante l'esecuzione è marcato **[Assunzione]**.

---

## 1. Obiettivo e requisiti

### Obiettivo
Su un Progetto di Studio (`/projects/:projectId`), l'utente Pro o con Pass Sessione d'Esame attivo imposta la data dell'esame e i giorni finali di solo ripasso. Ancora calcola in modo completamente deterministico — a costo AI zero e senza job pesanti sulla VPS — il conto alla rovescia, il piano di studio di oggi (pagine, percentuale o minuti per sorgente, più il carico di carte), la padronanza prevista alla data dell'esame per sorgente e per capitolo (mostrata nella panoramica `/projects/:projectId/exam` per tutti i formati e come termometro accanto alle voci dell'Indice nel workspace del progetto per PDF ed ebook) e una coda di ripasso dedicata «verso l'esame» che anticipa le carte a rischio di oblio prima dell'appello.

### Requisiti esistenti coinvolti (verificati in `docs/SPEC.md`)
`F-02`, `F-04`, `F-05`, `F-22`, `F-50`–`F-55`, `F-79`, `F-93`, `F-110`–`F-116`, `F-152`, `F-156`, `NF-03`, `NF-06`, `NF-12`, `NF-20`, `NF-30`–`NF-33`.

### Nuovi requisiti definiti in `docs/SPEC.md` (`F-160`–`F-165`)

| ID | Requisito | Criterio di accettazione |
| --- | --- | --- |
| `F-160` | Configurazione di un esame su un Progetto di Studio (`study_exams`): data d'esame come data locale nel fuso dell'utente (da oggi a oggi+365), titolo facoltativo (`<= 200` caratteri) e giorni finali di solo ripasso (`0..14`, predefinito `3`); al massimo un esame per progetto (`PUT` idempotente), modificabile ed eliminabile; l'eliminazione del progetto rimuove l'esame, mentre il ritorno a Free lo conserva | Data nel passato o oltre 365 giorni restituisce `400`; `reviewOnlyDays = 15` restituisce `400`; un secondo `PUT` aggiorna lo stesso record senza duplicati; eliminando il progetto l'esame viene rimosso |
| `F-161` | Panoramica d'esame su `/projects/:projectId/exam`: conto alla rovescia e fase (`READING`, `REVIEW_ONLY`, `EXAM_DAY`, `PAST`), piano giornaliero per ogni sorgente pronta (pagine per PDF da `pageCount` e `readingProgress` con ripiego percentuale se `pageCount` manca, percentuale per ebook, minuti per media da `durationMs`) con obiettivo di oggi `ceil(rimanente / (giorni_mancanti - reviewOnlyDays))` (`0` se `giorni_mancanti <= reviewOnlyDays`) e carico di carte di oggi (scadute + extra d'esame) | Con orologio fisso, un PDF da 300 pagine al 40%, 10 giorni all'esame e 2 giorni di solo ripasso produce 180 pagine rimanenti e obiettivo giornaliero di 23 pagine; in fase `REVIEW_ONLY` con pagine rimanenti non divide per zero e segnala le pagine residue |
| `F-162` | Padronanza prevista alla data dell'esame (`examDate.atTime(9, 0)` nel fuso dell'utente, oppure `now` se già passato) calcolata con la formula FSRS continua a giorni frazionari `(1 + FACTOR * t / S)^DECAY` usando `Scheduler.getFACTOR()`/`getDECAY()` di `java-fsrs`: livelli carta Solida (`>= 0,90`), In calo (`0,70–0,90`), Debole (`< 0,70`, e sempre per carte in `relearning`; `learning` al massimo In calo) e Da studiare (`last_review` nullo o `stability` nulla/<=0/non finita); aggregazione per progetto, sorgente e capitolo (`EMPTY` se 0 carte, `UNSTUDIED` se 0 studiate, `SOLID` degradato a `FADING` se copertura `< 0,80`); livello mai affidato al solo colore (`NF-31`) | Una carta valutata «Di nuovo» (`relearning`) a `< 24h` dall'esame non risulta mai Solida; carte mai ripassate risultano «Da studiare» senza errori; per `t` intero la formula coincide con `getCardRetrievability`; ogni badge mostra testo o percentuale oltre al colore |
| `F-163` | Persistenza dell'Indice di primo livello dei documenti PDF ed ebook (`document_tocs` via `PUT /documents/{id}/toc`, inviato dal lettore solo al cambio hash) e termometro di padronanza accanto alle voci dell'Indice nel workspace del progetto per PDF ed ebook (colonna sinistra desktop e foglio dal basso mobile); per i media la padronanza per capitolo da `media_chapters` (`F-79`) è mostrata nella panoramica `/projects/:projectId/exam` | Aprendo un PDF/ebook una volta l'indice viene salvato senza reinvii a hash invariato (rifiuto `400` per media o incoerenze); nel workspace del progetto con esame compaiono livello e percentuale accanto ai capitoli PDF/ebook senza duplicati; senza indice la padronanza resta visibile per sorgente con avviso chiaro |
| `F-164` | Ripasso «verso l'esame» (`/projects/{id}/exam/queue`): esclude documenti oscurati (`F-93`); prima le carte scadute alternate tra sorgenti, poi fino a 20 carte extra al giorno in stato `review` non ancora scadute con probabilità di ricordo all'esame inferiore alla `desired_retention` dell'utente ordinate dalla più a rischio; tetto rimosso in `REVIEW_ONLY`/`EXAM_DAY`, `0` extra in `PAST`; conteggio extra del giorno tramite `COUNT(DISTINCT card_id)` su `review_logs` (`prev_state = 'review'` e `prev_due > reviewed_at + 1 min`) nel fuso locale; offline ripiego sulla coda normale con avviso | Le carte scadute precedono gli extra; carte in `learning`/`relearning` non entrano negli extra e la stessa carta ripassata due volte nello stesso giorno conta per 1; il tetto di 20 si applica in `READING` e viene rimosso in `REVIEW_ONLY`/`EXAM_DAY`; ogni ripasso registra `prev_due`; offline l'utente vede l'avviso e ripassa con la coda locale |
| `F-165` | Accesso riservato al Piano Pro e al Pass Sessione d'Esame (`F-152`): creare/modificare l'esame, leggere la panoramica/padronanza e aprire la coda d'esame richiedono Pro effettivo (altrimenti `402 pro-plan-required`); Free vede un'anteprima bloccata con invito al Pass/Pro; leggere (`GET`) ed eliminare (`DELETE`) l'esame e l'export GDPR (`F-05`, inclusi esami e indici) restano sempre permessi (zero lock-in) | Un utente Free riceve `402` su `PUT /exam`, `GET /overview` e `GET /queue`, ma può leggere ed eliminare un esame preesistente dopo downgrade e riceve `exams.json` e `document_tocs.json` nell'export GDPR |

### Decisioni già prese
**Confermate con Marco (29 novembre 2026):**
1. **Accesso:** funzione riservata a Piano Pro e Pass Sessione d'Esame (`F-152`); gli utenti Free vedono un'anteprima bloccata con invito all'upgrade.
2. **Ripasso anticipato:** sì, con tetto di 20 carte extra al giorno in fase di lettura e senza tetto nei giorni finali di solo ripasso (e nel giorno dell'esame).
3. **Promemoria push/email:** non toccati in questa fase; il job `PushAndReminderService` resta invariato.
4. **Termometro sull'Indice:** mostrato solo nel workspace del progetto (`/projects/:projectId`) quando il progetto ha un esame attivo (utente Pro), non nel lettore singolo `/read/:id`.

**Fissate a seguito della revisione critica e confermate da Marco (29 novembre 2026):**
5. **CTA di upgrade per Free → `/billing`:** verificato che `/profile#billing` non esiste (`PlanAndBillingSection.tsx:140` usa `id="group-plan"` e per utenti Free mostra solo un link a `/billing`), mentre `/billing` (`BillingCheckoutPage.tsx:149-190`) è l'unica schermata che mostra i 3 piani (Pro Mensile, Pro Annuale, Pass Sessione 90 gg).
6. **Soglie di padronanza (`0,90` / `0,70`):** confermate Solida `>= 90%`, In calo `70–89%`, Debole `< 70%`.
7. **`StudyPage` invariata:** la schermata `/study` non viene toccata; gli esami si aprono dai Progetti, preservando interamente il margine sul bundle iniziale (`NF-20`).
8. **Formula FSRS continua (`B1`), media solo in panoramica (`B5`) e cap di copertura `0,80` (`B7`):** confermate integralmente (dettagli in §4bis e `docs/adr/0007-modalita-esame-pro.md`).

### Decisioni aperte
Nessuna — tutte le decisioni aperte della sezione 14 sono state chiuse con Marco il 29 novembre 2026.

---

## 2. Regole che devono restare sempre vere (invarianti)

Ogni regola corrisponde ad almeno un test automatico (sezione 13):

1. **Isolamento multiutente e ordine dei controlli (`SPEC.md:12`, `NF-03`):** ogni query su `study_exams`, `document_tocs`, `study_projects`, `cards`, `review_logs` e `media_chapters` filtra per `user_id`. In ogni endpoint d'esame l'ordine di verifica è sempre: **proprietà del progetto (`404 project-not-found`) → controllo Pro (`402 pro-plan-required`) → esistenza dell'esame (`404 exam-not-found`)**. Un secondo utente (anche Free) riceve sempre `404` su tutti gli endpoint d'esame, su `PUT /api/v1/documents/{id}/toc` e sui filtri `?project=` di `/review/queue` e `/review/stats`.
2. **Esclusione dei documenti oscurati (`F-93`):** panoramica, coda d'esame, conteggio extra giornaliero e `PUT /documents/{id}/toc` escludono sempre i documenti con `documents.hidden_at IS NOT NULL`, garantendo coerenza tra `sources` e `overallMastery` e impedendo il ripasso di contenuti sotto takedown.
3. **Un solo esame per progetto:** garantito dal vincolo `CONSTRAINT uq_study_exams_project UNIQUE (project_id)`; `PUT /api/v1/projects/{id}/exam` esegue upsert idempotente (senza mai sovrascrivere `id` né `created_at` e con clausola difensiva `WHERE study_exams.user_id = EXCLUDED.user_id`).
4. **Zero lock-in al downgrade (`Pro → Free`, `docs/pro.md:14`):** la scadenza del Pass o del Piano Pro non cancella né altera righe di `study_exams` o `document_tocs`; `GET /api/v1/projects/{id}/exam`, `GET /api/v1/exams`, `DELETE /api/v1/projects/{id}/exam` e `POST /api/v1/me/export` restano sempre permessi anche da Free.
5. **Letture pure senza effetti collaterali:** `GET /exam`, `GET /exams`, `GET /exam/overview` e `GET /exam/queue` girano in `@Transactional(readOnly = true)` e non modificano `documents.last_opened_at`, `study_projects.updated_at` né alcun record del DB.
6. **Tracciamento deterministico del ripasso anticipato:** ogni ripasso registrato tramite `ReviewService.submitReview` (anche tramite `POST /api/v1/sync` → `applySyncReview`) salva `prev_due` = `due` della carta immediatamente prima della valutazione.
7. **Sicurezza matematica FSRS (`B1`):** carte con `lastReview == null` oppure `stability == null || stability <= 0 || !Double.isFinite(stability)` sono sempre `UNSTUDIED` senza mai causare NPE o `NaN`; carte in `relearning` sono sempre `WEAK`; carte in `learning` sono al massimo `FADING` (mai `SOLID`); una carta sbagliata `< 24h` prima dell'esame non risulta mai «Solida 100%».
8. **Calcolo delle date nel fuso dell'utente:** `todayLocal`, `daysLeft`, fase dell'esame, `examInstant` (`examDate.atTime(9, 0)` nel fuso utente) e l'inizio della giornata per il conteggio delle 20 carte extra usano sempre il fuso orario di `user_settings.timezone` (fallback `Europe/Rome`).
9. **Bundle iniziale `<= 200 KB` gzip (`NF-20`):** `ExamPage` e `examApi` sono caricati esclusivamente in chunk lazy (verificato da `check:bundle` e dal test sugli import statici esteso in `frontend/src/lib/OfflineContentStore.test.ts:1079-1099`).

---

## 3. Dati esistenti e migrazione

### Migrazione `backend/src/main/resources/db/migration/V14__exam_mode.sql`
L'ultima migrazione presente è `V13__billing_pro_and_ai_credits.sql`. La nuova migrazione `V14__exam_mode.sql` applica:

```sql
-- ==============================================================================
-- V14__exam_mode.sql
-- Fase 16 — Modalità Esame (Pro): configurazione esami, indici persistiti e prev_due
-- Requisiti: F-160..F-165, F-04, F-05, F-93, NF-03
-- ==============================================================================

CREATE TABLE study_exams (
    id               UUID PRIMARY KEY,
    user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    project_id       UUID NOT NULL REFERENCES study_projects(id) ON DELETE CASCADE,
    title            VARCHAR(200),
    exam_date        DATE NOT NULL,
    review_only_days SMALLINT NOT NULL DEFAULT 3 CHECK (review_only_days BETWEEN 0 AND 14),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_study_exams_project UNIQUE (project_id)
);

CREATE INDEX idx_study_exams_user
    ON study_exams (user_id, exam_date ASC);

CREATE TRIGGER trg_study_exams_updated_at
BEFORE UPDATE ON study_exams
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE document_tocs (
    document_id UUID PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    toc_hash    CHAR(64) NOT NULL,
    items       JSONB NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_document_tocs_user
    ON document_tocs (user_id);

ALTER TABLE review_logs
    ADD COLUMN prev_due TIMESTAMPTZ;

CREATE INDEX idx_review_logs_user_early
    ON review_logs (user_id, reviewed_at DESC)
    WHERE prev_due IS NOT NULL;

UPDATE system_info
SET value = 'fase-16', updated_at = NOW()
WHERE key = 'schema_phase';
```

*(Trigger `set_updated_at()` già definito nel DB e usato nello stesso formato in `backend/src/main/resources/db/migration/V11__study_projects_and_document_chunks.sql:22-24`.)*

### Dati esistenti e compatibilità
- **Database esistente:** nessun backfill necessario. I progetti esistenti non hanno esami finché l'utente Pro non li configura; le righe storiche di `review_logs` avranno `prev_due = NULL` e non verranno conteggiate come ripassi anticipati (`prev_due IS NOT NULL`).
- **Eliminazione a cascata (`F-04`, `F-110`):** eliminare un utente elimina `study_exams` e `document_tocs` tramite `ON DELETE CASCADE`; eliminare un progetto elimina la relativa riga in `study_exams`; eliminare un documento elimina la relativa riga in `document_tocs`.
- **Reversibilità:** migrazione puramente additiva; per tornare indietro basta `DROP INDEX IF EXISTS idx_review_logs_user_early; DROP TABLE IF EXISTS document_tocs; DROP TABLE IF EXISTS study_exams; ALTER TABLE review_logs DROP COLUMN IF EXISTS prev_due;`.
- **Dati salvati nel browser:** nessuna nuova tabella IndexedDB. Si usa una famiglia di chiavi leggere in `localStorage` (`ancora_toc_hash:{userId}:{documentId}`) contenente l'hash SHA-256 esadecimale (64 caratteri) dell'ultimo indice inviato al server. Ogni lettura/scrittura/cancellazione su `localStorage` è protetta da `try/catch` (Safari iOS modalità privata / quota piena, come in `frontend/src/lib/offlineSession.ts:64-73`). Al `logout` (`AuthProvider.tsx:268-277`, catturando `const uid = currentUserIdRef.current;` prima di `setUser(null)`) e a `deleteAccount` (`AuthProvider.tsx:279-294`), un helper leggero raccoglie prima tutte le chiavi con prefisso `ancora_toc_hash:${uid}:` in un array e poi le rimuove una per una (evitando salti dovuti a mutazione durante l'iterazione), senza importare `examApi` nel bundle iniziale.

---

## 4. Codice riusato (verificato per intero)

### Backend
- **`CardService.listCards(userId, documentId, tagId, projectId)`** (`backend/src/main/java/study/ancora/study/CardService.java:65-101`): `@Transactional(readOnly = true)`, nessun `LIMIT` e nessuna paginazione, nessuna scrittura. Filtra per `user_id`, `deleted_at IS NULL` ed `EXISTS study_project_sources` (ignora `ai_enabled`, coerente col fatto che l'esame copre tutte le sorgenti del progetto). **Scoperta della revisione (`B2`):** non filtra `d.hidden_at IS NULL`; pertanto `ExamService` non modifica `CardService.listCards`, ma filtra sempre le carte restituite sull'insieme `visibleSourceDocIds` fornito da `ProjectService.getProject`.
- **`CardService.normalizeAndValidateLocator` / `describeLocatorLabel`** (`backend/src/main/java/study/ancora/study/CardService.java:562-626`): i locator delle carte sono garantiti con `kind` in `pdf` (`page >= 1`), `ebook` (`cfi` che inizia con `epubcfi(`, più `section` 0-based facoltativo) e `media` (`start_ms >= 0`). **Attenzione:** `backend/src/main/java/study/ancora/library/pipeline/DocumentChunkService.java:268-343` usa invece `section` 1-based e **non** deve essere usato dalla Modalità Esame.
- **`DocumentRepository.findByIdAndUserId`** (`backend/src/main/java/study/ancora/library/DocumentRepository.java:11-12`): filtra già `d.id = :id AND d.userId = :userId AND d.hiddenAt IS NULL`; usato da `DocumentTocService` per restituire `404` su documenti altrui o oscurati (`F-93`).
- **`ReviewService.getReviewQueue`** (`backend/src/main/java/study/ancora/study/ReviewService.java:70-144`): `@Transactional(readOnly = true)`, `limit` clampato `1..200`, carica tutte le carte scadute (`due <= now`) ordinate per `due, created_at, id`, applica `interleaveAcrossDocuments` (`:383-415`) e calcola `previewIntervals`. Nessuna scrittura.
- **`ReviewService.submitReview`** (`backend/src/main/java/study/ancora/study/ReviewService.java:146-241`): **verificato che non impone alcun controllo `due <= now`**, quindi accetta nativamente il ripasso anticipato di carte non ancora scadute. Passa da qui anche la sincronizzazione offline (`applySyncReview`, `:353-381`). Modifica mirata richiesta: aggiungere `prev_due` all'`INSERT INTO review_logs` (`:210-232`) valorizzato con `Timestamp.from(currentCard.due())` (preso prima dell'`UPDATE cards`).
- **`ReviewService.resolveDesiredRetention` (`:424-428`), `resolveUserZone` (`:430-439`) e `toSnapshot` (`:452-466`)**: attualmente `private`. Saranno estratti/esposti in un piccolo componente pubblico nel package `study.ancora.study` (`StudyUserPrefs`) + `ReviewService.buildQueueItem(card, now, desiredRetention)` pubblico + `FsrsEngine.CardSnapshot.from(CardResponse)` per evitare duplicazione. `PushAndReminderService` resta invariato.
- **`FsrsEngine.buildScheduler(BigDecimal)` (`backend/src/main/java/study/ancora/study/FsrsEngine.java:53-61`) e `toFsrsCard(CardSnapshot)` (`:131-146`)**: usano `io.github.open-spaced-repetition:fsrs:1.0.0`. Verificato tramite `javap -c` su `fsrs-1.0.0.jar`: `Scheduler.getCardRetrievability(Card, Instant)` tronca l'intervallo a giorni interi (`ChronoUnit.DAYS.between`), producendo `1.0` per `< 24h`, mentre `Scheduler.getFACTOR()` e `Scheduler.getDECAY()` espongono direttamente i coefficienti della formula FSRS usata dalla libreria. La Fase 16 utilizza `getFACTOR()` e `getDECAY()` con giorni frazionari (`B1`).
- **`ProjectService.getProject` (`backend/src/main/java/study/ancora/projects/ProjectService.java:117-123`), `loadSourcesForUserProjects` (`:628-679`) e `requireOwnedProjectRow` (`:707-722`)**: filtrano già `d.hidden_at IS NULL` (`:640`) e restituiscono `ProjectDtos.ProjectResponse` (`ProjectDtos.java:39-51`) con lista `ProjectSourceDto` (`:21-37`) già popolata con `documentId`, `title`, `renderKind`, `status`, `pageCount`, `durationMs`, `readingProgress` (`LEFT JOIN reading_positions`, `null` se mai aperto). Nessuna scrittura.
- **`BillingEntitlementService.isEffectivePro(UUID)` (`backend/src/main/java/study/ancora/billing/BillingEntitlementService.java:114-117`)**: verifica `plan == 'pro'` e `planExpiresAt == null || planExpiresAt.isAfter(now)` (copre Pro Mensile, Pro Annuale, Pass Sessione 90 gg e `admin_comp`). Modello di errore `402` ripreso da `ProAiBudgetService.requireEffectivePro` (`backend/src/main/java/study/ancora/billing/ProAiBudgetService.java:455-465`: `HttpStatus.PAYMENT_REQUIRED`, codice `"pro-plan-required"`).
- **`AccountService.exportUserDataZip` (`backend/src/main/java/study/ancora/account/AccountService.java:247-307`)**: assembla i JSON dell'archivio GDPR tramite `writeZipEntry` (`projects.json` alle righe `:293-295`, `billing_summary.json` alle righe `:297-300`). Qui si aggiungono `exams.json` e `document_tocs.json`.
- **`media_chapters` (`backend/src/main/resources/db/migration/V8__media_transcripts_chapters_and_consent.sql:81-92`)**: contiene `document_id`, `user_id`, `idx`, `start_ms`, `end_ms`, `title` per i capitoli di audio/video; usata lato backend per aggregare le carte media nella panoramica `/projects/:projectId/exam`.

### Frontend
- **`TocItem`** (`frontend/src/lib/readerApi.ts:68-74`): struttura piatta `{ id, label, sectionIndex?, pageNumber?, href? }`.
- **Estrazione TOC PDF** (`frontend/src/readers/pdf/PdfReaderView.tsx:714-747`): legge `pdfDoc.getOutline()` (solo nodi di primo livello) e risolve ciascuna destinazione in `pageNumber` (1-based; fallback `1`).
- **Estrazione TOC ebook** (`frontend/src/readers/foliate/rangeEbookLoader.ts:218-261`): legge `nav.xhtml` (EPUB 3), appiattisce tutti gli `a[href]` (anche sottocapitoli nello stesso file XHTML), mappa su `sectionIndex` 0-based (fallback `0` se non risolto; se mancano voci genera `"Capitolo N"` per ogni elemento dello spine; FB2/CBZ/MOBI popolano anch'essi `sectionIndex`).
- **Consegna e resa dell'Indice in `ReaderPage`** (`frontend/src/pages/ReaderPage.tsx`): `onTocReady` per PDF (`:4293`) ed ebook (`:4327`); elenco desktop in colonna sinistra (`:4043-4085`) e foglio dal basso mobile (`:4976-5003`).
- **Inizializzazione progetto, deep link e blocco offline** (`frontend/src/pages/ReaderPage.tsx:785-825, 1011-1113`): supporta `?doc={documentId}` (`:1054, 1069-1073`) e blocca il workspace offline (`:1026-1052`). I parametri `?page=`, `?section=` e `?t=` vanno letti direttamente dentro `applyResolvedSource` (`:790-810`) prima del mount del lettore per eliminare la race condition del `setTimeout(..., 120)` (`:1455-1517`).
- **Header e popover del progetto (desktop e mobile)** (`frontend/src/pages/ReaderPage.tsx`):
  - **Desktop (`isThreeColumnDesktop`, `:3508`):** blocco titolo (`:3536-3608`) e popover info progetto (`:4346-4441`).
  - **Mobile (`!isThreeColumnDesktop`):** header mobile (`:3610-3634`) + azioni barra superiore (`:3649-3917`) e lista sorgenti nel foglio `renderProjectSourcesList` (`:3335-3450`).
- **`ReviewSessionPage`** (`frontend/src/pages/ReviewSessionPage.tsx:28-109, 189-235`): `loadQueue` online/offline (`:48-109`), invalidazione `STUDY_STATS_QUERY_KEY` (`:141`), schermata completata (`:189-213`), link chiusura `X` in header (`:226-232`).
- **`apiFetch`** (`frontend/src/lib/api.ts:59-134`): include `credentials: 'include'`, CSRF `X-XSRF-TOKEN`, `timeoutMs` via `AbortController` e solleva `ApiError(status, payload)`. **Nota verificata (`I6`):** su risposta `200 OK` non-JSON (es. captive portal HTML) restituisce `undefined` senza lanciare errore (`:129-133`), quindi `examApi.ts` deve validare la forma del payload.
- **Upgrade e design system:** i 3 piani (Pro Mensile, Pro Annuale, Pass Sessione 90 gg) sono in `frontend/src/pages/BillingCheckoutPage.tsx:149-190` (rotta `/billing`); nel Profilo (`frontend/src/components/billing/PlanAndBillingSection.tsx:140, 198-214`) c'è solo un link verso `/billing`. Barra di avanzamento accessibile da prendere come modello: `PlanAndBillingSection.tsx:229-238` (`role="progressbar"`, `bg-divider`, `bg-ink-solid`); badge calmo in `ReaderPage.tsx:3432` (`rounded-pill bg-amber-tint text-amber-text`); modale/foglio accessibile Radix riutilizzabile: `frontend/src/components/ui/BottomSheet.tsx`. Tutti i colori dai token Tailwind, zero esadecimali scritti a mano.
- **Redirect post-login (`B3`):** `RequireAuth` (`frontend/src/auth/AuthProvider.tsx:346-354`) salva `state={{ from: pathname + search }}`, ma sia `RedirectIfAuthenticated` (`frontend/src/auth/AuthProvider.tsx:359-375`) sia `LoginPage.tsx:31` reindirizzano oggi sempre a `/library`. Entrambi vanno aggiornati con un helper condiviso `resolveSafeReturnTo(state)`.

---

## 4bis. Progetto tecnico

### Backend — nuovo package `study.ancora.exam`
JdbcTemplate (come `study` e `projects`), `Clock` iniettato, `@Profile("!worker")` sui controller, annotazioni OpenAPI (`@Tag`, `@Operation`):

1. **`ExamDtos`**: record immutabili per richiesta/risposta:
   - `UpsertExamRequest(@Size(max = 200) String title, @NotNull LocalDate examDate, @Min(0) @Max(14) Integer reviewOnlyDays)`
   - `ExamConfigResponse(UUID id, UUID projectId, String projectTitle, String title, LocalDate examDate, int reviewOnlyDays, int daysLeft, String phase, Instant createdAt, Instant updatedAt)`
   - `MasterySummaryDto(Double avgRetrievability, String level, int totalCards, int studiedCount, int solidCount, int fadingCount, int weakCount, int unstudiedCount)`
   - `ExamOverviewResponse(ExamConfigResponse exam, LocalDate todayLocal, int readingDaysLeft, int dueCardsCount, int examExtraTotal, int examExtraAtRiskTotal, Integer examExtraRemainingToday, Integer examExtraCapDaily, MasterySummaryDto overallMastery, List<ExamSourceOverviewDto> sources)`
     - `examExtraCapDaily` e `examExtraRemainingToday` sono `Integer` **nullable**: `20` e `0..20` in `READING`; `null` (illimitato) in `REVIEW_ONLY` ed `EXAM_DAY`; `0` in `PAST`.
     - `examExtraTotal` è il numero di carte extra effettivamente servibili oggi (dopo il tetto); `examExtraAtRiskTotal` è il totale assoluto delle carte a rischio prima del tetto.
   - `ExamSourceOverviewDto(UUID documentId, String title, String renderKind, String status, String planUnit, Integer remainingUnits, Integer dailyTargetUnits, Double readingProgress, boolean tocAvailable, MasterySummaryDto mastery, List<ChapterMasteryDto> chapters)`
   - `ChapterMasteryDto(String key, String label, Integer pageNumber, Integer sectionIndex, Long startMs, Double avgRetrievability, String level, int totalCards, int studiedCount, int solidCount, int fadingCount, int weakCount, int unstudiedCount)`
   - `ExamQueueResponse(int dueTotal, int examExtraTotal, int examExtraAtRiskTotal, Integer examExtraRemainingToday, Integer examExtraCapDaily, String phase, int estimatedMinutes, int documentCount, List<ExamQueueItemResponse> items)` dove `ExamQueueItemResponse(StudyDtos.CardResponse card, StudyDtos.RatingIntervalsDto intervals, boolean examExtra, Double projectedRetrievability)`. `estimatedMinutes` (`ReviewService.estimateMinutes(items.size())`) e `documentCount` (documenti distinti in `items`) si calcolano sugli `items` restituiti.
   - `SaveDocumentTocRequest(@NotNull @Size(max = 1000) List<TocEntryInput> items)` con `TocEntryInput(String label, Integer pageNumber, Integer sectionIndex)`.
2. **`ExamService`** (ordine tassativo dei controlli su ogni endpoint per progetto: **1. proprietà progetto → `404`**, **2. Pro effettivo (dove richiesto) → `402`**, **3. esistenza esame → `404`**):
   - `getExam(userId, projectId)` — accessibile a tutti i piani (owner check `404` → `exam-not-found` `404`).
   - `upsertExam(userId, projectId, req)` — owner check (`404`) → `requireEffectivePro(userId)` (`402 pro-plan-required`) → valida `examDate` nel fuso utente (`todayLocal <= examDate <= todayLocal.plusDays(365)`, altrimenti `400 exam-date-invalid`) e `reviewOnlyDays` (`0..14`, default `3`) → `INSERT INTO study_exams (...) VALUES (...) ON CONFLICT (project_id) DO UPDATE SET title = EXCLUDED.title, exam_date = EXCLUDED.exam_date, review_only_days = EXCLUDED.review_only_days WHERE study_exams.user_id = EXCLUDED.user_id` (non sovrascrive mai `id` né `created_at`).
   - `deleteExam(userId, projectId)` — accessibile a tutti i piani (owner check `404` → `DELETE WHERE project_id = ? AND user_id = ?`, `404 exam-not-found` se 0 righe, altrimenti `204`).
   - `listExams(userId)` — accessibile a tutti i piani, restituisce tutti gli esami dell'utente ordinati per `exam_date ASC` con `projectTitle`, `daysLeft` e `phase` (sempre `200`, lista vuota se nessuno).
   - `getOverview(userId, projectId)` — `@Transactional(readOnly = true)`, owner check (`404`) → Pro (`402`) → carica esame (`404`); carica progetto+sorgenti visibili (`ProjectService.getProject`, già filtrato `d.hidden_at IS NULL`); carica carte del progetto (`CardService.listCards`) e le **filtra sul set `visibleSourceDocIds`** (`B2`); carica `document_tocs` e `media_chapters` delle sorgenti visibili; legge `desired_retention` e `ZoneId` da `StudyUserPrefs`; conta gli extra già ripassati oggi sulle sorgenti visibili del progetto:
     ```sql
     SELECT COUNT(DISTINCT rl.card_id)
     FROM review_logs rl
     JOIN cards c ON c.id = rl.card_id AND c.user_id = rl.user_id
     JOIN documents d ON d.id = c.document_id AND d.user_id = c.user_id AND d.hidden_at IS NULL
     WHERE rl.user_id = ?
       AND rl.reviewed_at >= ?
       AND rl.prev_due IS NOT NULL
       AND rl.prev_state = 'review'
       AND rl.prev_due > rl.reviewed_at + INTERVAL '1 minute'
       AND EXISTS (SELECT 1 FROM study_project_sources sps WHERE sps.document_id = c.document_id AND sps.project_id = ?)
     ```
     Delega a `ReadingPlanCalculator` e `ExamMasteryCalculator`.
   - `getExamQueue(userId, projectId, limitParam)` — `@Transactional(readOnly = true)`, owner check (`404`) → Pro (`402`) → esame (`404`), `limit` clamp `1..200` (default `50`):
     - carica carte del progetto filtrate su `visibleSourceDocIds` (`d.hidden_at IS NULL`);
     - partiziona in **scadute** (`due <= now`) e **non scadute** (`due > now`);
     - le scadute sono ordinate (`due, created_at, id`) e alternate tra sorgenti tramite `ReviewService.interleaveAcrossDocuments`;
     - se `phase` è `PAST`: `examExtraTotal = 0`, `examExtraAtRiskTotal = 0`, `examExtraCapDaily = 0`, `examExtraRemainingToday = 0`;
     - altrimenti, tra le non scadute seleziona solo le carte **in stato `review`** (`"review".equalsIgnoreCase(card.state())`) con `lastReview != null && stability != null && stability > 0 && Double.isFinite(stability)` la cui retrievability continua a `targetInstant` è `< desiredRetention`, ordinate per `projectedRetrievability ASC, due ASC, id ASC`;
     - `examExtraAtRiskTotal = atRiskExtras.size()`; in fase `READING` applica `cap = 20`, `remainingQuota = Math.max(0, 20 - earlyReviewedTodayCount)`; in `REVIEW_ONLY` ed `EXAM_DAY` il tetto è rimosso (`examExtraCapDaily = null`, `examExtraRemainingToday = null`, `remainingQuota = atRiskExtras.size()`);
     - `examExtraTotal = Math.min(atRiskExtras.size(), remainingQuota)`;
     - concatena `[scadute alternate, extra fino a examExtraTotal]` troncando a `limit` e costruisce `intervals` tramite `ReviewService.buildQueueItem`.
   - `exportUserExams(userId)` — usato da `AccountService.exportUserDataZip` per `exams.json`.
3. **`ReadingPlanCalculator`** (classe pura senza dipendenze Spring/DB):
   - `daysLeft = (int) ChronoUnit.DAYS.between(todayLocal, examDate)`.
   - Fasi: `daysLeft < 0` → `PAST`; `daysLeft == 0` → `EXAM_DAY`; `daysLeft <= reviewOnlyDays` → `REVIEW_ONLY`; `daysLeft > reviewOnlyDays` → `READING`.
   - `readingDaysLeft = Math.max(0, daysLeft - reviewOnlyDays)`.
   - `safeProgress = progress == null ? 0.0 : Math.clamp(progress, 0.0, 1.0)`.
   - Per ciascuna sorgente:
     - se `!"ready".equals(status)` → `planUnit = "none"`, `remainingUnits = null`, `dailyTargetUnits = null`;
     - **PDF** (`"pdf".equals(renderKind)`): se `pageCount != null && pageCount > 0` → `planUnit = "pages"`, `currentPage = Math.clamp(Math.round(safeProgress * pageCount), 0, pageCount)`, `remainingPages = Math.max(0, pageCount - currentPage)`, `dailyTarget = readingDaysLeft > 0 ? (int) Math.ceil((double) remainingPages / readingDaysLeft) : 0`; se `pageCount == null || pageCount <= 0` → ripiego su `planUnit = "percent"` (stesso calcolo degli ebook);
     - **Ebook** (`"ebook".equals(renderKind)`): `planUnit = "percent"`, `remainingPct = Math.clamp((int) Math.round((1.0 - safeProgress) * 100.0), 0, 100)`, `dailyTarget = readingDaysLeft > 0 ? (int) Math.ceil((double) remainingPct / readingDaysLeft) : 0`;
     - **Media** (`"media".equals(renderKind)`): se `durationMs != null && durationMs > 0` → `planUnit = "minutes"`, `remainingMinutes = (int) Math.ceil((durationMs * (1.0 - safeProgress)) / 60_000.0)`, `dailyTarget = readingDaysLeft > 0 ? (int) Math.ceil((double) remainingMinutes / readingDaysLeft) : 0`; se `durationMs == null || durationMs <= 0` → `planUnit = "none"`, `remainingUnits = null`, `dailyTargetUnits = null`.
   - **Limite noto esplicitato:** `reading_positions.progress` memorizza l'ultima posizione salvata e non la pagina massima mai raggiunta (`LibraryService.saveReadingPosition`); tornare indietro a consultare una pagina precedente aggiorna temporaneamente le unità rimanenti.
4. **`ExamMasteryCalculator`** (classe pura):
   - Istante target: `examInstant = examDate.atTime(9, 0).atZone(userZone).toInstant()`. Se `examInstant.isBefore(now)` (giorno dell'esame dopo le 09:00 locali, o fase `PAST`), usa `targetInstant = now`.
   - **Formula FSRS continua a giorni frazionari (`B1`):** dato `Scheduler scheduler = fsrsEngine.buildScheduler(desiredRetention)`, non si usa `scheduler.getCardRetrievability(card, targetInstant)` (che tronca a giorni interi), bensì i suoi stessi coefficienti:
     ```java
     double tDays = Math.max(0.0, Duration.between(card.lastReview(), targetInstant).toSeconds() / 86_400.0);
     double r = Math.pow(1.0 + scheduler.getFACTOR() * tDays / card.stability(), scheduler.getDECAY());
     ```
   - **Classificazione singola carta:**
     - se `card.lastReview() == null || card.stability() == null || card.stability() <= 0.0 || !Double.isFinite(card.stability())` → `UNSTUDIED` (`retrievability = null`);
     - se `"relearning".equalsIgnoreCase(card.state())` → `WEAK` (carta appena dimenticata, mai Solida né In calo);
     - altrimenti calcola `r` e classifica `r >= 0.90` → `SOLID`, `r >= 0.70` → `FADING`, `r < 0.70` → `WEAK`;
     - se `"learning".equalsIgnoreCase(card.state())` e il livello risulterebbe `SOLID`, viene limitato a `FADING` (carta non ancora graduata).
   - **Aggregazione e livello di un gruppo (progetto, sorgente o capitolo — `B7`):**
     - `studiedCount = solidCount + fadingCount + weakCount`;
     - `avgRetrievability`: media aritmetica delle sole carte studiate (`null` se `studiedCount == 0`);
     - `level` del gruppo:
       - `totalCards == 0` → `"EMPTY"`;
       - `studiedCount == 0` → `"UNSTUDIED"`;
       - altrimenti calcolato da `avgRetrievability` (`>= 0.90` → `SOLID`, `>= 0.70` → `FADING`, `< 0.70` → `WEAK`), ma se `level == SOLID` e la copertura `studiedCount / (double) totalCards < 0.80`, scende a `"FADING"`.
   - **Raggruppamento per capitolo (ordinamento stabile prima della deduplicazione sulla prima occorrenza — `I8`):**
     - **PDF:** voci ordinate stabilmente per `pageNumber ASC` (prima occorrenza per ciascun `pageNumber`); la carta con `locator.page = P` cade nell'ultima voce con `pageNumber <= P`; se `P < primaVoce.pageNumber`, confluisce nel bucket sintetico `"intro"` (omesso se `totalCards == 0`, clic → `page=1`).
     - **Ebook:** voci ordinate stabilmente per `sectionIndex ASC` (prima occorrenza per ciascun `sectionIndex`); la carta usa `locator.section` (0-based); se assente, estrae da `locator.cfi` con regex case-insensitive `epubcfi\(/6/(\d+)(?:\[[^\]]*\])?!` → `section = (N / 2) - 1` (se pari e `>= 2`); se non risolvibile o `< primaVoce.sectionIndex`, confluisce nel bucket sintetico `"unassigned"` (omesso se `totalCards == 0`, clic → solo `?doc={id}`).
     - **Media:** `media_chapters` ordinati per `start_ms ASC, idx ASC` (deduplicati sulla prima occorrenza per `start_ms`); la carta con `locator.start_ms` cade nell'ultimo capitolo con `start_ms <= card.start_ms`; se precedente al primo capitolo confluisce in `"intro"` (omesso se `totalCards == 0`, clic → `t=0`).
5. **`DocumentTocService`**:
   - `PUT /api/v1/documents/{documentId}/toc` — accessibile a tutti gli utenti autenticati (così gli indici dei libri già aperti da Free sono subito pronti all'upgrade).
   - Carica il documento con `DocumentRepository.findByIdAndUserId(documentId, userId)` (`404` se inesistente, altrui o oscurato `F-93`).
   - Validazioni (`400 invalid-toc`): `items` non nullo e `1 <= size <= 1000` (rifiuta lista vuota); rifiuta `render_kind == 'media'`; per `pdf` ogni voce deve avere `pageNumber != null && sectionIndex == null` (`1 <= pageNumber`, e `<= page_count` se noto); per `ebook` ogni voce deve avere `sectionIndex != null && pageNumber == null` (`0 <= sectionIndex <= 10000`); ogni `label` trimmato deve avere lunghezza `1..300`.
   - Serializza in JSON canonico, calcola `SHA-256` lato server (`toc_hash`) ed esegue `INSERT INTO document_tocs (document_id, user_id, toc_hash, items, updated_at) VALUES (?, ?, ?, ?::jsonb, ?) ON CONFLICT (document_id) DO UPDATE SET toc_hash = EXCLUDED.toc_hash, items = EXCLUDED.items, updated_at = EXCLUDED.updated_at WHERE document_tocs.toc_hash <> EXCLUDED.toc_hash` passando `Timestamp.from(Instant.now(clock))` (deterministico con `MutableClock`). Risposta `204 No Content`.
   - `exportUserDocumentTocs(userId)` — usato da `AccountService.exportUserDataZip` per `document_tocs.json`.

### API REST (nuove rotte sotto `/api/v1`, documentate in OpenAPI e aggiunte a `docs/SPEC.md`)

| Metodo e percorso | Accesso | Risposta / Note |
| --- | --- | --- |
| `GET /api/v1/projects/{projectId}/exam` | Tutti gli autenticati | `200 ExamConfigResponse` o `404` |
| `PUT /api/v1/projects/{projectId}/exam` | Solo Pro / Pass | `200 ExamConfigResponse` (`404` progetto altrui → `402` Free → `400` validazione) |
| `DELETE /api/v1/projects/{projectId}/exam` | Tutti gli autenticati | `204 No Content` (zero lock-in al downgrade) |
| `GET /api/v1/exams` | Tutti gli autenticati | `200 List<ExamConfigResponse>` (sempre `200`, anche `[]`) |
| `GET /api/v1/projects/{projectId}/exam/overview` | Solo Pro / Pass | `200 ExamOverviewResponse` (`404` progetto altrui → `402` Free → `404` esame assente) |
| `GET /api/v1/projects/{projectId}/exam/queue?limit=` | Solo Pro / Pass | `200 ExamQueueResponse` (`limit` default 50, clamp `1..200`; `404` → `402` → `404`) |
| `PUT /api/v1/documents/{documentId}/toc` | Tutti gli autenticati | `204 No Content` (`404` documento altrui/nascosto; `400 invalid-toc`) |

### Frontend
- **`frontend/src/lib/examApi.ts`** (importato **solo** da chunk lazy):
  - Tipi TypeScript strict allineati a `ExamDtos`, query key `EXAMS_QUERY_KEY = ['study-exams']`, `EXAM_OVERVIEW_QUERY_PREFIX = ['exam-overview']`, `examOverviewQueryKey(projectId)`.
  - Funzioni client (`fetchProjectExamApi`, `upsertProjectExamApi`, `deleteProjectExamApi`, `fetchExamsApi`, `fetchExamOverviewApi`, `fetchExamQueueApi`, `saveDocumentTocApi`) su `apiFetch` con `timeoutMs: 15_000`. Ogni funzione `GET`/`PUT` che attende JSON verifica esplicitamente che la risposta sia un oggetto/array valido, sollevando un errore in caso di `200 OK` non-JSON (captive portal, `I6`).
  - `syncDocumentToc(userId, documentId, renderKind, toc)`: non fa nulla se offline, se `renderKind === 'media'` o se dopo la sanitizzazione non restano voci; sanitizza facendo `trim()` su `label` (scartando voci vuote), troncando a `300` caratteri e tagliando a max `1000` voci (`I2`); calcola `SHA-256` con `crypto.subtle.digest` (ripiego: invia direttamente se `crypto.subtle` assente), confronta con `localStorage` dentro `try/catch`, chiama `PUT /documents/{id}/toc` solo se cambiato, aggiorna `localStorage` dentro `try/catch` e ignora silenziosamente eventuali errori di rete. Restituisce `Promise<boolean>`.
- **`frontend/src/pages/ExamPage.tsx`** (caricata con `lazy(() => import('./pages/ExamPage'))` in `App.tsx`, rotta `/projects/:projectId/exam` dentro `<AppShell>`):
  - Usa prima `GET /api/v1/exams` (`EXAMS_QUERY_KEY`, sempre `200`) per sapere se esiste un esame sul progetto e chiama `GET /overview` **solo** se `user?.plan === 'pro' && projectExam != null` — **zero errori `404`/`402` in console** (`I7`).
  - **Intestazione:** breadcrumb verso `/projects/:projectId`, titolo progetto/esame, conto alla rovescia (`N giorni all'esame` / `Giorno dell'esame` / `Esame concluso`), chip di fase e pulsante «Modifica esame».
  - **Card «Oggi»:** carico di lettura per sorgente pronta (in `REVIEW_ONLY`/`EXAM_DAY`, se `remainingUnits > 0`, mostra un testo dedicato «Fase di solo ripasso · restano ancora N pagine/minuti» invece di un fuorviante «0 pagine oggi», `I10`), carico carte (`N scadute + M extra d'esame`) e pulsante primario «Inizia ripasso d'esame» → `/review?project={projectId}&exam=1`. Gestisce esplicitamente gli stati progetto con **0 sorgenti** (invito ad aggiungere sorgenti) o tutte le sorgenti `processing`/`failed` (avviso di elaborazione in corso).
  - **Padronanza prevista:** barra segmentata accessibile con i token (`bg-success`, `bg-amber`, `bg-danger`, `bg-divider`), legenda testuale e indicazione esplicita «X/Y carte studiate» (`B7`, `NF-31`).
  - **Sorgenti e capitoli:** per PDF, ebook e media (`media_chapters`, `B5`), elenco capitoli con livello, percentuale e «X/Y studiate»; clic su capitolo → `/projects/:projectId?doc={documentId}&page={pageNumber}` (PDF), `&section={sectionIndex}` (ebook), `&t={Math.max(0, Math.floor(startMs))}` (media, in millisecondi come `ReaderPage.tsx:1494` e `studyApi.ts:376`) o solo `?doc={documentId}` per `"unassigned"`. Se `tocAvailable === false` su PDF/ebook mostra «Indice non ancora disponibile: apri il libro una volta».
  - **`ExamSettingsDialog`:** costruito riusando `frontend/src/components/ui/BottomSheet.tsx` (`z-50` sopra la tabbar mobile `z-30`, accessibile Radix Dialog). Calcola `min` e `max` di `<input type="date">` nel **fuso locale** (non con `toISOString()` UTC, evitando lo slittamento tra `00:00` e `02:00`, `Minore 1`), titolo facoltativo, `select` `reviewOnlyDays` (`0..14`), Salva ed Elimina con conferma.
  - **Utente Free (anteprima bloccata, `F-165`):** card descrittiva con CTA di upgrade verso **`/billing`** (`BillingCheckoutPage.tsx:149-190`, dove compaiono Pro Mensile, Pro Annuale e Pass Sessione 90 gg). Se esiste già un esame salvato (caso downgrade `Pro → Free`, letto da `GET /exams`), mostra comunque data salvata, titolo e il pulsante «Elimina esame».
- **Integrazione in `frontend/src/pages/ReaderPage.tsx`** (già chunk lazy):
  - **Ingresso Desktop (`isThreeColumnDesktop`):** pulsante/badge «Esame» o «Esame tra N gg» (`min-h-touch`) nel blocco titolo (`:3536-3608`) e voce dedicata nel popover info progetto (`:4346-4441`).
  - **Ingresso Mobile (`!isThreeColumnDesktop`, `B4`):** icona compatta con `aria-label` e badge giorni (`min-w-touch min-h-touch`) nell'header mobile (`:3610-3634`, verificata su `360–390 px` senza schiacciare il titolo) **e** card/voce «Modalità Esame» in cima a `renderProjectSourcesList` (`:3335-3450`).
  - **Caricamento esame senza rumore in console (`I7`):** in modalità progetto usa `GET /api/v1/exams`; carica `GET /overview` solo se `user?.plan === 'pro'` e il progetto ha un esame.
  - **Invio TOC sicuro da race condition (`Minore 4`):** passa il `documentId` nella closure (`onTocReady={(items) => handleTocReady(doc.id, items)}`) invece di leggere lo stato mutabile `activeProjectDocId`; invoca `syncDocumentToc` sia su `/read/:id` sia nei progetti (solo PDF/ebook); in progetto con esame, se l'invio aggiorna il server, ricarica `overview`.
  - **Termometro sull'Indice (`F-163`, `B5`, `I8`):** solo in modalità progetto (utente Pro con esame), per sorgenti PDF ed ebook, abbina il badge di padronanza (desktop `:4043-4085` e mobile `:4976-5003`) **solo alla prima voce del `toc`** con quel `pageNumber` (PDF) o `sectionIndex` (ebook), in corrispondenza 1:1 con `/exam` (evitando badge ripetuti su sottocapitoli `nav.xhtml` o destinazioni non risolte). `MediaReaderView` non viene modificato (`B5`).
  - **Deep link deterministici da capitolo (`I5`):** in `applyResolvedSource` (`ReaderPage.tsx:790-810`), prima di montare il lettore, legge `?page=`, `?section=` e `?t=` da `searchParams` (se corrispondono al documento aperto) impostando `effectiveLocator` direttamente, così il salto funziona anche con caricamento PDF lento su Slow 3G.
- **Integrazione in `frontend/src/pages/ReviewSessionPage.tsx`** (già chunk lazy, `I4`):
  - Legge `exam=1` insieme a `project`. Online chiama `fetchExamQueueApi(projectFilter, 100)`, mostra il titolo «Ripasso d'esame» e un badge discreto sulle carte `examExtra` («Anticipo esame · ricordo previsto XX%»).
  - Nel `catch` di `loadQueue` (`:100-105`), intercetta `ApiError` con `status === 402` (avviso Pro + link a `/projects/:id/exam`) e `status === 404` (esame non configurato + link a `/projects/:id/exam`) **prima** del ripiego offline.
  - Offline ripiega sulla coda locale con banner `review.examOfflineNotice`.
  - Usa `backHref = examMode && projectFilter ? \`/projects/${encodeURIComponent(projectFilter)}/exam\` : '/study'` sia sulla **`X` in header (`:227`)** sia nella **schermata completata (`:206`)**.
  - In `handleRate` (`:141`), invalida sia `STUDY_STATS_QUERY_KEY` sia `['exam-overview']` quando `projectFilter` è presente.
- **Redirect post-login (`B3`):** helper condiviso `resolveSafeReturnTo(state)` (accetta solo stringhe che iniziano con `/`, non `//`, non `/login` né `/register`, altrimenti `/library`) applicato sia in `RedirectIfAuthenticated` (`frontend/src/auth/AuthProvider.tsx:359-375`) sia in `LoginPage.tsx:31`. *Limite noto:* il login con Google OAuth (`GoogleAuthController.java:79-81`) continua a reindirizzare a `/library`.
- **`StudyPage.tsx` (nel bundle iniziale):** lasciata invariata come deciso con Marco (29 novembre 2026) per preservare l'intero margine sul budget `NF-20`.
- **Internazionalizzazione (`NF-32`):** namespace `exam` in `frontend/src/i18n/locales/it.json` e `en.json` + chiavi `review.exam*` e `projects.exam*`, verificate 1:1 da `NF_32_translations.test.tsx`.

---

## 5. Sistemi esterni: stati reali

- **Libreria `io.github.open-spaced-repetition:fsrs:1.0.0`:** verifica effettuata direttamente con `javap -c` sul JAR in `~/.m2/repository`:
  - `Scheduler.getCardRetrievability(Card, Instant)` calcola `days = (int) Math.max(0L, ChronoUnit.DAYS.between(lastReview, currentDatetime))` (giorni interi troncati) e poi `Math.pow(1.0 + FACTOR * days / stability, DECAY)`; lancia `NullPointerException` se `stability == null` con `lastReview != null`.
  - Proprio per evitare che carte valutate `Again` o ripassate `< 24h` prima dell'esame risultino `1.0` (`100% SOLID`), `ExamMasteryCalculator` legge `scheduler.getFACTOR()` e `scheduler.getDECAY()` (entrambi `public double` verificati nel bytecode) e applica la stessa formula con giorni frazionari `t = max(0, Duration.between(lastReview, target).toSeconds() / 86_400.0)`, più le guardie su `stability <= 0` / non finita / `relearning` / `learning` (`B1`). Per `t` intero positivo i risultati coincidono esattamente con `getCardRetrievability` (verificato da test unitario).
- **Web Crypto API (`crypto.subtle.digest('SHA-256', ...)`):** disponibile solo in contesto sicuro (HTTPS o `localhost`). Ripiego: se assente, `syncDocumentToc` salta la cache locale e invia direttamente `PUT /documents/{id}/toc`, lasciando al server l'idempotenza su `toc_hash`.
- **`<input type="date">` (HTML5):** supportato su iOS Safari 14.1+, Android Chrome e browser desktop; restituisce sempre `YYYY-MM-DD`. Gli attributi `min`/`max` si formattano in data locale del browser (mai `.toISOString()` UTC); la validazione server-side su `LocalDate` nel fuso di `user_settings.timezone` resta fonte di verità.
- **Servizi esterni terzi (Paddle, Mailgun, OpenRouter, S3):** *Non si applica* — la Fase 16 non chiama alcun servizio esterno.

---

## 6. Casi di errore

| Passaggio | Se fallisce a metà | Se viene ripetuto | Se arriva fuori ordine | Se arriva due volte in parallelo |
| --- | --- | --- | --- | --- |
| `PUT /projects/{id}/exam` (upsert esame) | Rollback della transazione `@Transactional`; nessun record parziale in `study_exams` | Idempotente su `UNIQUE (project_id)` con `ON CONFLICT (project_id) DO UPDATE ... WHERE study_exams.user_id = EXCLUDED.user_id`: aggiorna lo stesso record preservando `id` e `created_at` | Vince l'ultima richiesta ricevuta (l'esame è solo online) | `INSERT ... ON CONFLICT (project_id) DO UPDATE` serializzato dal vincolo univoco di Postgres: una sola riga creata/aggiornata, nessun `500` né duplicato |
| `PUT /documents/{id}/toc` (salvataggio indice) | Rollback della transazione; `localStorage` sul client non viene aggiornato quindi la prossima apertura ritenta | Idempotente: il server ricalcola `SHA-256` e fa `DO UPDATE ... WHERE toc_hash <> EXCLUDED.toc_hash`, senza modificare `updated_at` | Un tab vecchio pre-OCR può inviare un indice superato; alla prima riapertura del PDF post-OCR l'hash nuovo lo sovrascrive | `ON CONFLICT (document_id) DO UPDATE` su PK `document_id`: atomico in Postgres, nessun duplicato né errore di chiave primaria |
| `POST /review/{cardId}` (ripasso anticipato) | Rollback della transazione (`UPDATE cards` + `INSERT review_logs` nella stessa `@Transactional`) | Già idempotente su `review_logs.id` (`ReviewService.java:160-173`): restituisce lo stato corrente senza inserire un secondo log; inoltre il tetto usa `COUNT(DISTINCT card_id)` | Se una sessione offline sincronizza via `POST /api/v1/sync`, `applySyncReview` (`ReviewService.java:353-381`) passa da `submitReview` salvando `prev_due` | Due richieste parallele con lo stesso `reviewLogId` trovano il vincolo PK su `review_logs(id)` (nessun doppio log); con ID diversi la seconda aggiorna dal nuovo stato |
| `DELETE /projects/{id}/exam` | Rollback; l'esame resta intatto | Seconda chiamata restituisce `404 exam-not-found` senza effetti collaterali | Ininfluente (risorsa singola) | Una chiamata restituisce `204`, l'altra `404` |

---

## 7. Tempo e versioni

- **Fuso orario e passaggio di mezzanotte:** tutte le date locali (`todayLocal`, `daysLeft`, `phase`, `examInstant = examDate.atTime(9, 0)` nel fuso utente, finestra del giorno per il tetto delle 20 carte extra) usano `ZoneId` dell'utente (`StudyUserPrefs`, fallback `Europe/Rome`). Quando arriva la data dell'esame (`daysLeft == 0`), la fase passa a `EXAM_DAY`; il giorno successivo (`daysLeft < 0`) passa a `PAST` e la panoramica propone di cambiare data (nuovo appello) oppure eliminare l'esame.
- **Cambio contenuto sul server (OCR Fase 12 o nuova conversione):** se un PDF viene sottoposto a OCR o sostituito e cambia l'outline, alla riapertura nel lettore `syncDocumentToc` calcola un nuovo SHA-256 e aggiorna automaticamente `document_tocs`.
- **Aggiornamento dell'app frontend:** `ExamPage` è un chunk lazy servito online; nessuna cache Service Worker aggiuntiva né impatto su `warmReaderChunksIfNeeded`.
- **Rete lenta, server irraggiungibile o captive portal:** tutte le chiamate in `examApi.ts` impostano `timeoutMs: 15_000` e validano che le risposte `200 OK` siano JSON strutturati (`I6`). Timeout, `502/503/504` o risposte HTML non-JSON mostrano `ErrorState` con pulsante «Riprova», senza sloggare l'utente.
- **Offline:** il workspace `/projects/:projectId` è bloccato offline (`ReaderPage.tsx:1026-1052`), quindi anche `/projects/:projectId/exam` è solo online (mostra avviso offline chiaro con link a `/study`). Se l'utente apre `/review?project=ID&exam=1` offline, `ReviewSessionPage` ripiega sulla coda offline locale con banner `review.examOfflineNotice`.
- **Scadenza del Pass Sessione durante l'uso:** la chiamata successiva a `/overview`, `PUT /exam` o `/queue` restituisce `402 pro-plan-required`; il frontend passa alla vista anteprima bloccata (conservando visibilità di data/elimina via `GET /exams`).

---

## 8. Limiti del dispositivo e budget misurati

### Misure reali eseguite oggi (29 novembre 2026)
- **Bundle iniziale (`NF-20`, limite `200.0 KB` gzip):** misurato con `pnpm --dir frontend run build` seguito da `pnpm --dir frontend run check:bundle`:
  - `assets/index-VhTU2y5t.js`: `579.8 KB` raw / **`170.6 KB` gzip**
  - `assets/vendor-CBKJQ5Zd.js`: `51.2 KB` raw / **`18.0 KB` gzip**
  - **Totale iniziale misurato:** `631.0 KB` raw, **`188.6 KB` gzip** (`2/25` chunk) — margine residuo rispetto al limite `NF-20`: **`11.4 KB` gzip**.
- **Dimensione attuale delle pagine toccate** (misurata con PowerShell `(Get-Content ...).Length`):
  - `frontend/src/pages/ReaderPage.tsx`: `5051` righe (chunk lazy: `24.01 KB` gzip)
  - `frontend/src/pages/StudyPage.tsx`: `517` righe (nel bundle iniziale)
  - `frontend/src/pages/ReviewSessionPage.tsx`: `424` righe (chunk lazy: `2.91 KB` gzip)

### Stima dell'impatto sul budget
- **Senza blocco su `StudyPage`:** impatto sul bundle iniziale ≈ **`+1,0–1,4 KB` gzip** (rotta `lazy(() => import('./pages/ExamPage'))` in `App.tsx`, helper `resolveSafeReturnTo` + pulizia prefisso `localStorage` in `AuthProvider`/`LoginPage`, nuove chiavi i18n `exam` in `it.json`/`en.json`) → totale atteso **`~189,8–190,0 KB` gzip**, ben sotto `200 KB`.
- **Con eventuale sezione «Esami in arrivo» in `StudyPage`:** `+1,0–1,5 KB` gzip ulteriori (totale stimato `~191,5 KB` gzip, comunque `<= 195 KB`). Se la misura reale superasse `195 KB` gzip, la sezione in `StudyPage` verrà resa lazy o rinviata.
- **Memoria e CPU lato server:** `ExamMasteryCalculator` elabora in memoria le carte visibili del singolo progetto (`O(n)` con formule aritmetiche pure): per `10.000` carte il tempo di calcolo è di pochi millisecondi. Nessun file viene caricato in RAM.
- **Spazio DB e `localStorage`:** una riga di `document_tocs` (max `1000` voci brevi) occupa tipicamente `2–20 KB` in JSONB; in `localStorage` si salvano solo `64` byte per documento aperto (con `try/catch`).
- **Browser supportati:** stessi della PWA esistente (iOS Safari 15+, Chrome/Edge/Firefox moderni); nessuna API sperimentale richiesta (`crypto.subtle` ha ripiego).

---

## 9. Risorse condivise e interazioni tra funzioni

- **Lock, prenotazioni AI, quote e code worker:** *Non toccati*. La Modalità Esame non usa crediti AI (`ProAiBudgetService`), non accoda job nel `backend-worker`, non incide sulle quote di spazio e non modifica `PushAndReminderService`.
- **Interazione con lo stato FSRS condiviso:** le flashcard appartengono ai documenti (`cards.document_id`), che possono comparire in più progetti e nello Studio globale (`/study`). Ripassare anticipatamente una carta in Modalità Esame invoca il normale `ReviewService.submitReview`, aggiornando `stability`, `difficulty` e `due` della carta in tutto Ancora: **questo è l'effetto voluto** (FSRS riduce l'incremento di stabilità in proporzione al minor tempo trascorso, senza gonfiare gli intervalli).
- **Interazione con il test di guardia bundle (`NF-20`):** `frontend/src/lib/OfflineContentStore.test.ts:1079-1099` vieta import statici di moduli pesanti nelle pagine iniziali; estenderemo quel test per vietare anche import statici di `examApi` dai file del bundle iniziale.

---

## 10. Punti di ingresso dell'utente

| Punto di ingresso | Comportamento atteso |
| --- | --- |
| **Header desktop del progetto** (`ReaderPage.tsx:3536-3608`) | Pulsante/badge «Esame» (o «Esame tra N gg» se configurato, `min-h-touch`) → `/projects/:projectId/exam` |
| **Popover info progetto (desktop)** (`ReaderPage.tsx:4346-4441`) | Voce «Modalità Esame» → `/projects/:projectId/exam` |
| **Workspace progetto mobile (`< 1024 px`)** (`ReaderPage.tsx:3610-3634`, `:3335-3450`) | Icona compatta + badge giorni in header mobile (`min-w-touch min-h-touch`, verificata a `360–390 px`) e card/voce «Modalità Esame» in cima alla lista sorgenti |
| **Link diretto** (`/projects/:projectId/exam`) | Autenticato Pro → panoramica (o stato vuoto con «Configura esame»); Free → anteprima bloccata con CTA `/billing` (+ data/elimina se preesistente da downgrade); non loggato → `/login` con ritorno alla rotta originaria |
| **Avvio ripasso** (`/review?project={id}&exam=1`) | Autenticato Pro online → `GET /projects/{id}/exam/queue`; Free → avviso Pro + link a `/projects/:id/exam`; esame assente → avviso + link a `/projects/:id/exam`; offline → coda locale con banner `review.examOfflineNotice` |
| **Sessione scaduta (`401`) / passaggio dal login** | `RequireAuth` (`AuthProvider.tsx:348-352`) salva `state={{ from: pathname + search }}`. Aggiornando **sia** `RedirectIfAuthenticated` (`AuthProvider.tsx:359-375`) **sia** `LoginPage.tsx:31` con `resolveSafeReturnTo`, `/projects/:id/exam` e `/review?project=...&exam=1` sopravvivono al login bloccando open redirect (`//evil.com`). *Limite noto:* Google OAuth continua a reindirizzare a `/library` |
| **PWA installata / Mobile (`390 px`)** | `ExamPage` dentro `AppShell` con bottom bar; `ExamSettingsDialog` tramite `BottomSheet` (`z-50` sopra tabbar `z-30`, `min-h-touch >= 44 px`); termometro PDF/ebook nel foglio dal basso Indice (`ReaderPage.tsx:4976-5003`) |
| **Secondo tab / cambio piano** | Se il Pass viene attivato o scade in un altro tab, il prossimo `refetch` (o `402`) allinea la UI senza errori bloccanti |

---

## 11. Processi e configurazione

- **Processi coinvolti:**
  - `backend-api` (profilo `!worker`): controller e servizi `study.ancora.exam`, `StudyUserPrefs`, aggiunta `prev_due` in `ReviewService`, export GDPR in `AccountService`, migrazione Flyway `V14`.
  - `frontend`: `ExamPage` (lazy), `examApi`, integrazioni in `ReaderPage`, `ReviewSessionPage`, `LoginPage`, `AuthProvider`, `App.tsx`, `it.json`/`en.json`.
  - `backend-worker`, `service worker`, `landing`: **nessuna modifica**.
- **Variabili d'ambiente:** nessuna nuova variabile richiesta. `infra/.env.example`, `infra/docker-compose.yml`, `infra/docker-compose.local.yml` e `docs/MANUALE-VPS.md` non richiedono nuove chiavi (la migrazione `V14` viene applicata automaticamente da Flyway all'avvio).
- **Sicurezza, CSRF, CSP, rate limit:**
  - Tutti i nuovi endpoint sono sotto `/api/v1/**` e quindi coperti da `.anyRequest().authenticated()` e dalla protezione CSRF `X-XSRF-TOKEN` (`backend/src/main/java/study/ancora/common/security/SecurityConfig.java:68-104`).
  - Nessuno script esterno nuovo → CSP invariata (`NF-06`).
  - Nessuna modifica al rate limit auth (`AuthRateLimitFilter`).

---

## 12. Sicurezza e privacy

- **Segreti:** *Non si applica* — nessun segreto, chiave API o token esterno coinvolto; nei log si registrano solo `userId`, `projectId`, `documentId`, `examDate`, mai titoli di esami/libri o testo delle carte (`NF-12`).
- **Nuovi dati personali:**
  - `study_exams`: titolo opzionale dell'esame, data d'esame e `review_only_days` associati al progetto dell'utente.
  - `document_tocs`: etichette dell'indice di primo livello dei documenti PDF/ebook dell'utente.
  - `review_logs.prev_due`: timestamp tecnico della scadenza precedente al ripasso.
- **Diritti GDPR:**
  - **Portabilità (`F-05`):** `POST /api/v1/me/export` includerà `exams.json` e `document_tocs.json` (sempre, anche dopo downgrade a Free).
  - **Cancellazione (`F-04`):** `ON DELETE CASCADE` su `users(id)` elimina immediatamente tutte le righe di `study_exams` e `document_tocs`; sul browser `AuthProvider.logout` e `deleteAccount` rimuovono le chiavi `ancora_toc_hash:{userId}:*` da `localStorage`.
- **Informativa privacy (verificata):** lette `landing/src/i18n/legalCopy.mjs:12,32,64-73` e `frontend/src/i18n/locales/it.json:86-182`. L'informativa descrive in modo generale i dati di studio salvati nell'account, non elenca singole tabelle DB, e non introduce nuovi fornitori né nuovi tempi di conservazione (esami e indici seguono «Account attivo / cancellazione immediata»). Nessuna modifica obbligatoria ai fornitori in `docs/SPEC.md`.

---

## 13. Verifica

### Test automatici Backend (JUnit 5 + Testcontainers)
1. **Unit test puri (`ExamCalculatorsUnitTest`):**
   - `ReadingPlanCalculator`: tutte e 4 le fasi (`READING`, `REVIEW_ONLY`, `EXAM_DAY`, `PAST`), calcolo esatto PDF (`300` pagine al `40%`, `10` gg, `2` di solo ripasso → `180` rimanenti, `23`/giorno), fallback PDF senza `pageCount` → percentuale, ebook in %, media in minuti, media senza `durationMs` → `none`, sorgenti non `ready`, `progress == null` / `< 0` / `> 1` / `1.0`, `REVIEW_ONLY` con `remainingUnits > 0` (`dailyTargetUnits == 0`, nessuna divisione per zero).
   - `ExamMasteryCalculator`:
     - formula continua vs `Scheduler.getCardRetrievability` su giorni interi esatti (coincidenza entro `1e-12`);
     - carta valutata `Again` (`relearning`, `stability ≈ 0.21`) a `14 ore` dall'esame (`daysLeft == 1`) → `WEAK` (mai `SOLID 100%`);
     - carta in `learning` con alta `R` → al massimo `FADING` (mai `SOLID`);
     - guardie `lastReview == null`, `stability == null`, `stability == 0`, `stability < 0`, `Double.NaN` → `UNSTUDIED` senza NPE;
     - soglie di confine `0.90` e `0.70`;
     - livelli di gruppo: `0` carte → `EMPTY`, tutte `UNSTUDIED` → `UNSTUDIED`, caso misto (`1 SOLID + 9 UNSTUDIED`, copertura `0,10 < 0,80` → degradato a `FADING`; `8 SOLID + 2 UNSTUDIED`, copertura `0,80` → `SOLID`);
     - raggruppamento PDF (compresi outline fuori ordine ordinati stabilmente, duplicati sulla stessa pagina, bucket «Inizio» omesso se vuoto), ebook con `section` esplicita e CFI con/senza ID assertion (`epubcfi(/6/4[ch1]!/...)`), media con `media_chapters` (inclusi `start_ms` uguali ordinati per `idx`).
2. **Test di integrazione (`ExamModeIntegrationTest`, modello `StudyReviewAndRemindersIntegrationTest.java:83-106` con `MutableClock` come `AccountLifecycleIntegrationTest.java:76,100-107`):**
   - CRUD esame (`PUT` crea, secondo `PUT` aggiorna preservando `id` e `created_at`, `GET`, `GET /exams`, `DELETE`), validazioni `400` (data passata, data > +365 gg, `reviewOnlyDays = -1` / `15`, titolo > 200 caratteri).
   - Accesso Pro (`F-165`): Free riceve `402 pro-plan-required` su `PUT /exam`, `GET /overview`, `GET /queue`; utente con Pass Sessione `session_pass_90d` accede; dopo downgrade a Free i dati restano intatti e `GET /exam`, `GET /exams`, `DELETE /exam` e `POST /me/export` riescono.
   - **Isolamento multiutente e ordine authz (`NF-03`, `B6`):** utente B **Free** e utente B **Pro** ricevono sempre **`404 project-not-found`** (mai `402`) su tutti gli endpoint d'esame (`/exam`, `/overview`, `/queue`) del progetto di utente A, `404` su `PUT /documents/{id}/toc`, e `404` sui filtri `?project=` di `GET /review/queue` e `GET /review/stats`.
   - **Documenti oscurati (`F-93`, `B2`):** `GET /overview` e `GET /queue` escludono le carte di un documento con `hidden_at IS NOT NULL` (mantenendo `sum(sources.totalCards) == overallMastery.totalCards`); `PUT /documents/{id}/toc` restituisce `404`.
   - **Progetto vuoto e metadati mancanti (`I10`):** 0 sorgenti, solo sorgenti `processing`/`failed`, PDF con `page_count = null`, media con `duration_ms = null` → `200` pulito senza NPE.
   - **Letture pure:** `GET /overview` e `GET /queue` non modificano `documents.last_opened_at` né `study_projects.updated_at`.
   - **Cascata:** eliminare il progetto elimina `study_exams` lasciando intatti documenti e carte; eliminare un documento elimina `document_tocs`.
   - **Coda d'esame, `prev_due` e casi limite (`F-164`, `I1`):**
     - carte scadute sempre prima degli extra e alternate tra sorgenti; `dueTotal > limit` riempie prima la coda con le scadute; `limit` clampato (`0` → `1`, `500` → `200`);
     - extra ordinati per `projectedRetrievability ASC`; carte in `learning`/`relearning` con `due > now` (step 10m) **non** entrano in `examExtra`;
     - `submitReview` e `POST /api/v1/sync` (`applySyncReview`) salvano `prev_due`;
     - carta `new` ripassata con piccolo clock skew (`reviewedAt < due` di pochi secondi) **non** conta come extra; stessa carta ripassata 2 volte nello stesso giorno consuma **1 solo slot** (`COUNT(DISTINCT card_id)`);
     - tetto di `20` extra verificato in `READING` (21ª bloccata, `examExtraRemainingToday == 0`), rimosso avanzando `MutableClock` in `REVIEW_ONLY` (`examExtraCapDaily == null`, `examExtraRemainingToday == null`), azzerato in `PAST` (`examExtraTotal == 0`);
     - fuso orario e DST (`America/New_York` vs `Europe/Rome` a cavallo di mezzanotte) per validazione `examDate` e finestra del tetto 20.
   - **`PUT /documents/{id}/toc` (`I2`):** salvataggio, idempotenza su hash uguale (non modifica `updated_at` con `MutableClock`), aggiornamento su hash diverso, validazioni `400` (`items: []`, `> 1000` voci, documento `media`, `sectionIndex` su PDF, `pageNumber` su ebook, `pageNumber > page_count`).
   - **Export GDPR (`F-05`):** lo ZIP di `POST /me/export` contiene `exams.json` e `document_tocs.json` (anche per utente Free post-downgrade).
   - **Stress/concorrenza:** chiamate parallele a `PUT /exam` e `PUT /documents/{id}/toc` sullo stesso progetto/documento producono una sola riga senza errori 500.

### Test automatici Frontend (Vitest + Testing Library)
- `examApi.test.ts`: `syncDocumentToc` invia una sola volta a hash invariato, sanitizza spazi/vuoti/>300 caratteri/>1000 voci, reinvia al cambio hash, gestisce assenza di `crypto.subtle`, non invia offline né per `media`, valida payload `200 OK` non-JSON (captive portal → errore, `I6`), non lancia eccezioni se `localStorage` è bloccato/pieno (`I9`), e `clearTocHashCacheForUser` rimuove tutte le chiavi dell'utente senza saltarne nessuna.
- `ExamPage.test.tsx`: vista Free bloccata con CTA `/billing` (con e senza esame preesistente post-downgrade, zero chiamate `/overview` quindi zero `402`), vista Pro per tutte le fasi (`READING`, `REVIEW_ONLY` con pagine rimanenti, `EXAM_DAY`, `PAST`), stati 0 sorgenti e sorgenti `processing`, configurazione/modifica/eliminazione tramite `ExamSettingsDialog` con date min/max locali, stato «Indice non ancora disponibile», «X/Y carte studiate», gestione errore `503`/timeout/non-JSON.
- `ReaderPage` / termometro & `ReviewSessionPage`:
  - badge sull'Indice PDF ed ebook abbinato solo alla prima occorrenza della chiave (nessun duplicato), ingresso mobile su `< 1024 px`, nessuna chiamata `/overview` se progetto senza esame (zero `404`), deep link `?doc=...&page=...` e `?section=...`;
  - `ReviewSessionPage` con `?project=...&exam=1`: online con badge extra, `402` e `404` gestiti prima del ripiego offline, `X` in header e schermata finale verso `/projects/:id/exam`, invalidazione cache `['exam-overview']` in `handleRate`, ripiego offline con banner `review.examOfflineNotice`.
- `AuthProvider` + `LoginPage`: redirect post-login tramite `RedirectIfAuthenticated` e `LoginPage` preserva `/projects/:id/exam` e `/review?project=...&exam=1` e blocca open redirect (`//evil.com`, `https://evil.com`).
- Parità i18n `NF_32_translations.test.tsx` e test guardia import statici `NF-20` in `frontend/src/lib/OfflineContentStore.test.ts:1079-1099` esteso per vietare import statici di `examApi`.

### Test End-to-End (Playwright)
- `frontend/e2e/fase16-exam-mode.spec.ts` su `phone-390-chromium` (390 px) e `desktop-1280-chromium` (1280 px) con `page.route` simulato:
  1. Da un progetto (con PDF a 2 capitoli generato come in `frontend/e2e/fase10-projects-workspace.spec.ts:6-36`), verifica salvataggio automatico del TOC, zero errori console (`404`/`402`) e navigazione a `/projects/:id/exam` sia su desktop sia su **mobile 390 px**.
  2. Configurazione dell'esame → panoramica (conto alla rovescia, piano giornaliero, padronanza per capitolo con «X/Y studiate») → clic su capitolo (deep link `?doc=...&page=...`) → verifica del termometro accanto ai 2 capitoli dell'Indice (desktop e foglio mobile).
  3. Avvio ripasso «verso l'esame» (`/review?project=...&exam=1`) → valutazione carta → ritorno alla panoramica sia dalla `X` sia a fine sessione.
  4. Utente Free su `/projects/:id` e `/projects/:id/exam` → anteprima bloccata con CTA `/billing` e zero errori in console.
  5. `axe-core` WCAG 2.1 AA (`0` violazioni, `NF-31`) e verifica aree di tocco `>= 44 px` (`NF-30`) in tema chiaro e scuro (`NF-33`).

### Controlli di qualità obbligatori (`CLAUDE.md`)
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

### Prova manuale prima della chiusura
- Desktop (`1280 px`) e telefono (`390 px`) in tema chiaro e scuro, con utente Pro/Pass e con utente Free (anteprima + downgrade): creazione esame, ingresso mobile dal workspace progetto, lettura PDF con outline, verifica del termometro sull'Indice, deep link al capitolo, sessione di ripasso d'esame e verifica del ripiego offline.

---

## 14. Domande aperte (chiuse con Marco il 29 novembre 2026)

1. **Soglie di padronanza (`0,90` / `0,70`):** **Confermate** (`Solida >= 90%`, `In calo 70–89%`, `Debole < 70%`).
2. **Sezione «Esami in arrivo» in `StudyPage` (`/study`):** **`StudyPage` resta invariata**; accesso agli esami dai Progetti per preservare il margine sul bundle iniziale (`NF-20`).
3. **Tre scelte tecniche post-revisione (`B1`, `B5`, `B7`):** **Tutte confermate** (formula FSRS continua alle `09:00` locali con `relearning` sempre Debole e `learning` al massimo In calo; termometro in-reader solo per PDF ed ebook con capitoli media in `/projects/:projectId/exam`; copertura minima `80%` per «Solida» con indicazione «X/Y carte studiate»).

---

## 15. Revisione critica

Piano sottoposto a revisione indipendente da un agente separato (`research`, lettura integrale del codice e ispezione bytecode `javap -c` su `fsrs-1.0.0.jar`). Di seguito tutto ciò che è stato trovato e come è stato corretto prima della consegna:

### Problemi Bloccanti trovati e risolti (7)
1. **`B1` — Troncamento a giorni interi di `Scheduler.getCardRetrievability`:** nel bytecode di `fsrs-1.0.0.jar` usa `ChronoUnit.DAYS.between`, restituendo `1.0` (`100% SOLID`) per qualsiasi carta ripassata o sbagliata (`Again`) a `< 24h` dall'esame. **Corretto:** formula FSRS continua a giorni frazionari con `scheduler.getFACTOR()` / `getDECAY()`, istante target alle `09:00` locali (o `now` se passato), guardie `stability <= 0` / non finita, `relearning` sempre `WEAK`, `learning` al massimo `FADING` (`SPEC.md` `F-162` e §4bis/§5/§13 aggiornati).
2. **`B2` — Carte di documenti oscurati (`F-93`, `hidden_at IS NOT NULL`) in `CardService.listCards`:** `CardService.listCards` non filtra `d.hidden_at IS NULL`, mentre `ProjectService.getProject` sì. **Corretto:** `ExamService` filtra sempre carte e `review_logs` sui documenti visibili del progetto (`d.hidden_at IS NULL`) senza alterare `CardService.listCards`; `DocumentTocService` usa `DocumentRepository.findByIdAndUserId` (`404` sui documenti oscurati).
3. **`B3` — `RedirectIfAuthenticated` sovrascrive `location.state.from` al login:** in `AuthProvider.tsx:359-375` un login riuscito faceva scattare `<Navigate to="/library" replace />` prima di `LoginPage.tsx:31`, perdendo `/projects/:id/exam` e `/review?project=...&exam=1`. **Corretto:** helper condiviso `resolveSafeReturnTo(state)` applicato sia in `RedirectIfAuthenticated` sia in `LoginPage` (segnalato il limite noto di Google OAuth).
4. **`B4` — Nessun punto di ingresso su mobile (`< 1024 px`) nel workspace progetto:** i due punti citati in `ReaderPage.tsx` (`:3536-3608` e `:4346-4441`) esistono solo su `isThreeColumnDesktop`. **Corretto:** aggiunti ingresso nell'header mobile (`:3610-3634`, icona+badge `>= 44 px`) e card/voce «Modalità Esame» in cima a `renderProjectSourcesList` (`:3335-3450`).
5. **`B5` — Termometro in-reader rotto per i `media`:** `MediaReaderView` gestisce `media_chapters` internamente e `ReaderPage` azzera `toc` per i media. **Corretto:** il termometro in-reader copre PDF ed ebook, mentre la padronanza per capitolo dei media compare nella panoramica `/projects/:projectId/exam` (`SPEC.md` `F-163` aggiornato).
6. **`B6` — Ordine controlli autorizzazione `402` prima di `404`:** un utente B Free avrebbe ricevuto `402` su un progetto altrui violando l'Invariante 1. **Corretto:** in ogni metodo di `ExamService` l'ordine è sempre proprietà progetto (`404`) → Pro (`402`) → esistenza esame (`404`).
7. **`B7` — DTO incompleti, `Integer.MAX_VALUE` nel JSON e capitolo misto «Solida 95%» con 9/10 carte mai studiate:** mancava `MasterySummaryDto`, mancava la regola per `0` carte / caso misto, e `int` primitivo serializzava `2147483647` quando illimitato. **Corretto:** definito `MasterySummaryDto` con `studiedCount`, aggiunti `EMPTY` e degradazione `SOLID → FADING` sotto copertura `0,80` (con «X/Y carte studiate» in UI), resi `Integer` nullable `examExtraCapDaily` / `examExtraRemainingToday` e distinti `examExtraTotal` (servibili oggi) e `examExtraAtRiskTotal`.

### Problemi Importanti trovati e risolti (10)
1. **`I1` — Falsi positivi nel conteggio dei 20 extra e carte `learning`/`relearning` in coda extra:** clock skew client/server su carte `new`, doppio conteggio della stessa carta nello stesso giorno e ingresso improprio di carte in step da 10 minuti. **Corretto:** candidati extra solo con `state = 'review'`; conteggio `COUNT(DISTINCT rl.card_id)` con `prev_state = 'review' AND prev_due > reviewed_at + INTERVAL '1 minute'`; indice parziale `idx_review_logs_user_early` in `V14`.
2. **`I2` — `PUT /documents/{id}/toc` senza controllo su `render_kind` / `items = []` e titoli con soli spazi dal client:** **Corretto:** rifiuto `400` per `media`, lista vuota e incoerenze `pageNumber`/`sectionIndex`; sanitizzazione client (trim, scarto vuoti, taglio 300 caratteri / 1000 voci).
3. **`I3` — `/profile#billing` inesistente e privo dei 3 piani per Free:** **Corretto:** CTA di upgrade fissata su `/billing` (`BillingCheckoutPage.tsx:149-190`), chiusa la vecchia domanda §14.2.
4. **`I4` — Tre bug di integrazione in `ReviewSessionPage`:** `catch` cieco su `402`/`404` (ripiegava in offline), link `X` in header verso `/study`, cache `ExamPage` stantia per 30 s. **Corretto:** gestione `402`/`404` prima del ripiego offline, `backHref` verso `ExamPage` su `X` e schermata finale, invalidazione `['exam-overview']` in `handleRate`.
5. **`I5` — Race condition sul deep link capitolo (`setTimeout(..., 120)`) e assenza di `?section=`:** **Corretto:** lettura di `?page=`, `?section=` e `?t=` direttamente in `applyResolvedSource` (`ReaderPage.tsx:790-810`) prima del mount del lettore.
6. **`I6` — `apiFetch` restituisce `undefined` su `200 OK` non-JSON (captive portal):** **Corretto:** validazione esplicita della forma del payload in `examApi.ts` + test.
7. **`I7` — Errori `404`/`402` in console all'apertura dei progetti:** **Corretto:** `ReaderPage` ed `ExamPage` interrogano `GET /api/v1/exams` (sempre `200`) e chiamano `/overview` solo con utente Pro ed esame esistente.
8. **`I8` — Badge duplicati su `nav.xhtml` annidato e `start_ms` uguali nei media:** **Corretto:** ordinamento stabile prima della deduplicazione lato server (incluso `start_ms ASC, idx ASC` per i media) e badge in `ReaderPage` solo sulla prima voce dell'Indice per chiave.
9. **`I9` — `localStorage` senza `try/catch`, iterazione mutata nella pulizia e `uid` perso in `logout()`:** **Corretto:** `try/catch` ovunque, cattura `uid` prima di `setUser(null)` in `logout()`, raccolta chiavi in array prima di `removeItem`.
10. **`I10` — Fallback `ReadingPlanCalculator`, UX «0 pagine oggi» in `REVIEW_ONLY` e progetto vuoto:** **Corretto:** fallback PDF senza `pageCount` → percentuale e media senza durata → `none`, `safeProgress` clampato `[0, 1]`, testo dedicato in `REVIEW_ONLY` se `remainingUnits > 0` e stati espliciti per 0 sorgenti / tutte `processing`.

### Problemi Minori e riferimenti `file:riga` corretti (9 + tabella)
- Calcolo locale (non UTC `toISOString()`) di `min`/`max` per `<input type="date">` in `ExamSettingsDialog`; riuso di `BottomSheet` (`z-50`).
- `document_tocs.updated_at` passato da `Instant.now(clock)` per determinismo con `MutableClock`; `ON CONFLICT` su `study_exams` con `WHERE user_id = EXCLUDED.user_id` senza toccare `id`/`created_at`.
- `onTocReady={(items) => handleTocReady(doc.id, items)}` per evitare race al cambio sorgente; regex CFI estesa per ID assertion opzionale `(?:\[[^\]]*\])?`; omissione bucket sintetici `"intro"`/`"unassigned"` vuoti; definizione di `estimatedMinutes`/`documentCount` su `items`.
- Aggiunti `NF-12`, `F-79` e `F-93` in §1; corretta la formula `F-161` in `SPEC.md` e `fase-16.md` (nessuna divisione per zero); aggiornato il bundle in `docs/ROADMAP-E-BRAINSTORMING.md:39` a `188,6 KB`; corretti tutti i riferimenti `file:riga` segnalati (`it.json:86-182`, `ReaderPage.tsx:1011-1113`, percorsi completi, `AuthProvider.tsx:359-375`, `PlanAndBillingSection.tsx:140`); aggiunti in §13 tutti i test mancanti backend, frontend ed E2E (inclusa l'estensione della guardia `NF-20` su `examApi`).
