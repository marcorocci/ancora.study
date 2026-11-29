# ADR 0007 — Modalità Esame per Progetti di Studio (Fase 16, Pro)

- **Stato:** Approvato
- **Data:** 29 novembre 2026
- **Piano di riferimento:** [`docs/fase-16.md`](../fase-16.md)
- **Requisiti correlati:** `F-160`–`F-165`, `F-02`, `F-04`, `F-05`, `F-22`, `F-50`–`F-55`, `F-79`, `F-93`, `F-110`–`F-116`, `F-152`, `F-156`, `NF-03`, `NF-06`, `NF-12`, `NF-20`, `NF-30`–`NF-33`

## Contesto

Nei Progetti di Studio multi-sorgente (`/projects/:projectId`, ADR 0003) gli studenti raccolgono manuale, slide, appunti e lezioni video dello stesso esame, ma fino alla Fase 15 non avevano modo di impostare la data dell'appello per sapere quanto studiare ogni giorno, quali capitoli rischiano di scendere sotto la ritenzione desiderata prima dell'esame o quali carte conviene ripassare in anticipo. La Fase 16 introduce la **Modalità Esame** in modo completamente deterministico, a costo AI zero e senza nuovi lavori nel `backend-worker`, riservandola al Piano Pro e al Pass Sessione d'Esame (`F-152`) nel rispetto del principio zero lock-in (`docs/pro.md:14`).

## Decisioni

1. **Formula FSRS continua a giorni frazionari invece di `Scheduler.getCardRetrievability` (`F-162`):**
   - L'ispezione del bytecode di `io.github.open-spaced-repetition:fsrs:1.0.0` ha mostrato che `Scheduler.getCardRetrievability(Card, Instant)` tronca l'intervallo a giorni interi (`ChronoUnit.DAYS.between`), restituendo `1.0` (`100%`) per qualsiasi carta ripassata o sbagliata (`Again`) a meno di 24 ore dall'istante di riferimento.
   - `ExamMasteryCalculator` usa quindi i coefficienti esposti dallo stesso `Scheduler` (`getFACTOR()` e `getDECAY()`) con giorni frazionari `t = max(0, Duration.between(lastReview, targetInstant).toSeconds() / 86_400.0)` verso `examDate.atTime(9, 0)` nel fuso dell'utente (oppure `now` se già passato).
   - Le carte mai ripassate (`lastReview == null` o `stability` nulla/`<= 0`/non finita) risultano `UNSTUDIED` senza mai causare NPE; le carte in `relearning` sono sempre `WEAK` (con `effectiveR <= 0,69` così anche la media di gruppo resta coerente); le carte in `learning` non possono superare `FADING` (`effectiveR <= 0,89`).
   - Nei gruppi (progetto, sorgente, capitolo), 0 carte producono `EMPTY`, 0 carte studiate producono `UNSTUDIED`, e una copertura `studiedCount / totalCards < 0,80` limita il livello massimo a `FADING` (mostrando sempre «X/Y carte studiate» in UI).

2. **Persistenza client-driven dell'Indice (`document_tocs`) e ambito del termometro (`F-163`):**
   - Poiché il backend non estrae né memorizza l'outline di PDF ed ebook, il lettore invia al server l'indice di primo livello già estratto (`PUT /api/v1/documents/{id}/toc`, non riservato al Pro) con deduplicazione SHA-256 sia in `localStorage` (chiave isolata per `userId`, ripulita a `logout` e `deleteAccount`, protetta da `try/catch`) sia lato server (`ON CONFLICT ... WHERE toc_hash <> EXCLUDED.toc_hash`).
   - Il termometro nell'Indice del workspace (`/projects/:projectId`, desktop e mobile) copre PDF ed ebook (abbinato solo alla prima voce per `pageNumber`/`sectionIndex` per evitare badge ripetuti su sottocapitoli `nav.xhtml`); i capitoli dei media (`media_chapters`, `F-79`) sono aggregati nella panoramica `/projects/:projectId/exam` senza modificare `MediaReaderView`.

3. **Ripasso anticipato «verso l'esame» e tracciamento `review_logs.prev_due` (`F-164`):**
   - `ReviewService.submitReview` (e di conseguenza anche `applySyncReview` per `/api/v1/sync`) registra nella nuova colonna `review_logs.prev_due` la scadenza precedente della carta prima dell'aggiornamento FSRS (migrazione `V14__exam_mode.sql` + indice parziale `idx_review_logs_user_early`).
   - La coda `/api/v1/projects/{id}/exam/queue` serve prima le carte scadute alternate tra sorgenti e poi gli extra in stato `review` con `projectedRetrievability < desired_retention`, limitati a 20 carte distinte al giorno in fase `READING` (`COUNT(DISTINCT card_id)` con `prev_state = 'review'` e tolleranza `prev_due > reviewed_at + 1 minute` contro piccoli clock skew), senza tetto in `REVIEW_ONLY`/`EXAM_DAY` (`examExtraCapDaily = null`) e `0` in `PAST`.

4. **Accesso Pro/Pass zero lock-in, ordine autorizzazioni ed esclusione documenti oscurati (`F-165`, `F-93`):**
   - Su tutti gli endpoint per progetto l'ordine dei controlli è sempre: proprietà progetto (`404 project-not-found`) → Pro effettivo (`402 pro-plan-required`, dove richiesto) → esistenza esame (`404 exam-not-found`), così un secondo utente (anche Free) riceve sempre `404`.
   - `GET /projects/{id}/exam`, `GET /exams`, `DELETE /projects/{id}/exam` e l'export GDPR `POST /me/export` (`exams.json`, `document_tocs.json`) restano sempre permessi anche dopo il downgrade a Free.
   - Panoramica, coda d'esame e conteggio extra filtrano sempre sui documenti visibili (`documents.hidden_at IS NULL`, `F-93`); `DocumentTocService` usa `DocumentRepository.findByIdAndUserId` (`404` sui documenti oscurati).

5. **Budget JS iniziale (`NF-20`), deep link post-login e contrasto scuro (`NF-31`, `NF-33`):**
   - `ExamPage` (`5,30 KB` gzip) ed `examApi` (`1,53 KB` gzip) sono caricati esclusivamente in chunk lazy; `StudyPage` (`/study`) resta invariata come concordato con Marco per preservare il margine sul limite di `200 KB` gzip — bundle iniziale misurato a fine implementazione: **`192,1 KB` gzip** (`642,1 KB` raw, margine `7,9 KB`, guardia estesa in `OfflineContentStore.test.ts`).
   - Il parametro deep link media `?t=` in `ExamPage` usa i millisecondi (allineato a `ReaderPage.tsx:1494` e `studyApi.ts:376`, deviazione rispetto alla prima bozza che indicava secondi). I parametri `?page=`, `?section=` e `?t=` sono applicati in `applyResolvedSource` prima del mount del lettore tramite `searchParamsRef` per eliminare race condition senza rieseguire il bootstrap del progetto.
   - `RedirectIfAuthenticated` e `LoginPage` condividono `resolveSafeReturnTo` per preservare `/projects/:id/exam` e `/review?project=...&exam=1` dopo il login bloccando open redirect.
   - I badge testuali di livello `SOLID` usano `bg-success text-on-ink` (`#2F6B3A` su `#FFFFFF`, contrasto `6,25:1` anche in dark mode, dove `text-success` su `bg-surface` fallirebbe WCAG 2.1 AA).

## Conseguenze e note operative

- **VPS / `docs/MANUALE-VPS.md`:** nessuna nuova variabile d'ambiente, nessuna modifica a `docker-compose`, nessun nuovo servizio esterno e nessuna modifica al `backend-worker`; la migrazione `V14__exam_mode.sql` è additiva e si applica automaticamente via Flyway all'avvio di `backend-api`.
- **Deviazioni dal piano registrate:** parametro `?t=` corretto da secondi a millisecondi per allineamento a `ReaderPage.tsx:1494`; validazione dei DTO d'esame/TOC eseguita nei servizi dopo i controlli di proprietà e piano per garantire `404` → `402` → `400` in modo deterministico; `effectiveR` delle carte `relearning`/`learning` limitata rispettivamente a `<= 0,69` e `<= 0,89` per mantenere coerenza tra livello singola carta e media di gruppo.
