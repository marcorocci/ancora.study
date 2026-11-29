# ADR 0008 — Metodo Feynman Inverso nel Workspace Studio AI (Fase 17, Idea C2)

- **Stato:** Approvato
- **Data:** 29 novembre 2026
- **Piano di riferimento:** [`docs/fase-17.md`](../fase-17.md)
- **Requisiti correlati:** `F-170`–`F-174`, `F-04`, `F-05`, `F-15`, `F-46`, `F-47`, `F-48`, `F-93`, `F-100`–`F-106`, `F-110`–`F-115`, `F-142`, `F-154`, `F-155`, `NF-03`, `NF-04`, `NF-07`, `NF-12`, `NF-20`, `NF-30`–`NF-33`, `NF-46`

## Contesto

Gli strumenti Studio AI introdotti nelle Fasi 9 e 10 (Riassunto, Mappa concettuale, Flashcard, Mini-Quiz) offrono sintesi e verifica guidata, ma possono favorire un'illusione di competenza se lo studente legge solo materiale generato dall'AI senza rielaborarlo attivamente. La Fase 17 introduce l'**Idea C2 — Metodo Feynman Inverso (*«Spiegalo tu al libro»*)**: lo studente copre il testo aperto al centro, scrive con parole proprie ciò che ha appena studiato e riceve un riscontro strutturato a semaforo (**Concetti centrati**, **Imprecisioni o ambiguità**, **Passaggi chiave omessi**) ancorato esclusivamente al testo reale dell'intervallo, con citazioni cliccabili che riaprono e illuminano il punto sul libro e conversione immediata delle lacune in flashcard FSRS.

## Decisioni

1. **Integrazione nativa nel canale Studio AI (`study_artifacts` + `ai_requests`) in coesistenza BYOK e Pro (`F-173`, `F-174`):**
   - La Verifica Feynman riusa gli endpoint esistenti `POST /api/v1/documents/{id}/studio/generate` e `POST /api/v1/projects/{id}/studio/generate` con `kind = "feynman"`, ereditando automaticamente rate limit (`AuthRateLimitFilter.checkAi`), CSRF, coesistenza BYOK/Pro (`AiKeyAndUsageService`), export GDPR (`studio_artifacts.json`) e cancellazione in cascata (`ON DELETE CASCADE`).
   - La migrazione `V15__feynman_studio_artifact.sql` estende i vincoli `CHECK` di `study_artifacts.kind` (`'feynman'`) e `ai_requests.action` (`'studio_feynman'`).
   - Tutte le validazioni (`kind`, `scopeMode`, `studentExplanation` tra `10` e `6.000` caratteri dopo `trim`) precedono sia `ProjectRetrievalService.assembleContext` (che può scrivere `document_chunks`) sia `resolveAndReserveForAction`.
   - In `StudioAiService.generate` e `generateForProject`, `INSERT INTO study_artifacts` viene eseguito **prima** di `keyService.recordRequest(..., "succeeded")` (che chiude la prenotazione Pro in `Propagation.REQUIRES_NEW`) e l'intero blocco è protetto da `try/finally { if (!settled) keyService.releaseReservation(resolved); }`, così un fallimento di persistenza non addebita mai `spent_micros` per un artefatto mai salvato e preserva `spent_micros == SUM(ai_requests.estimated_cost_micros)`.
   - Per evitare spreco di token di output (e rischio troncamento a `maxTokens = 4096`), l'LLM non riecheggia `studentExplanation`: `parseFeynmanPayload` la inietta lato server nel `FeynmanPayloadDto` salvato in `study_artifacts.payload`.
   - `studentExplanation` e `focusPrompt` sono offuscati nei `toString()` dei DTO e aggiunti a `LogSanitizer.SENSITIVE_FIELD_NAMES` (`NF-12`); `<` e `>` vengono escapati e racchiusi in `<student_explanation>...</student_explanation>` contro prompt injection.

2. **Velo anti-sbirciata `bg-paper` solido, ramo media singolo e controllo mobile (`F-170`, `NF-30`, `NF-31`, `NF-33`):**
   - In Tailwind v3.4 (`tailwind.config.ts:60`), i colori collegati a variabili CSS esadecimali (`var(--color-paper)`) scartano silenziosamente i modificatori di opacità come `bg-paper/95`. Il velo usa quindi **`bg-paper text-text` solido al 100%**, garantendo copertura totale anti-sbirciata su tutti i browser e contrasto deterministico `> 14:1` per `axe-core` in chiaro e scuro (senza mai mescolare `CHROME_PALETTES[prefs.theme]` con `text-text`).
   - Nel ramo media singolo (`ReaderPage.tsx:3009-3104`), l'header da `56 px` è interno a `MediaReaderView`: il contenitore riceve `relative` e il velo parte da `top-[56px] inset-x-0 bottom-0` lasciando sempre raggiungibili Indietro, Quaderno e Studio AI.
   - All'attivazione del velo viene invocato `mediaRef.current?.pause()`, implementato sia sul player nativo sia su `YouTubeEmbeddedPlayer` (incluso `setPlaying(false)` sul timer simulato `!apiReady`).
   - Su mobile (`< 1024 px`), poiché `BottomSheet` usa un `Dialog` Radix modale che intercetta i clic esterni, il compositore inline espone un pulsante gemello `Mostra il testo / Copri il testo` (`>= 44×44 px`). Lo stato effettivo del velo in `ReaderPage` è un booleano derivato puro che richiede anche `!focusMode && !snipMode`, rendendo impossibile rimanere bloccati dietro al velo.

3. **Retrieval multi-sorgente equo nei Progetti (`F-171`):**
   - `ProjectRetrievalService.buildFeynmanRetrievalQuery` rimuove i trattini `-` (che `websearch_to_tsquery` interpreta come negazione `!termine`), filtra le parole colloquiali IT/EN e campiona fino a 16 termini significativi distribuiti lungo tutta la spiegazione (portando `buildOrKeywordTsQuery` da `< 8` a `< 16` termini).
   - Nel prompt multi-sorgente le omissioni vengono valutate esclusivamente rispetto agli argomenti affrontati dallo studente (e all'eventuale `focusPrompt`), evitando penalizzazioni ingiuste su capitoli non toccati inclusi solo dal campionamento bilanciato del progetto.

4. **Generazione flashcard sulle lacune in singola chiamata LLM + fallback deterministico (`F-173`, `F-46`):**
   - Lo schema JSON di Verifica Feynman include `gapCards` nella stessa risposta LLM (vuoto se `imprecisions` e `omissions` sono entrambe vuote; altrimenti con `sourceDocumentId` risolto tramite `citationResolver` nei progetti, coercizione a `qa` per eventuali `cloze` senza `{{c1::` e sintesi deterministica lato server se il modello le omette).
   - Cliccando «Genera flashcard sulle lacune» il client deduplica e apre immediatamente il mazzo proposto (`proposedDeck`) senza una seconda chiamata AI e anche a distanza di giorni o offline.

5. **Citazioni intervallo, `artifact.sourceDocumentIds` e spotlight cross-sorgente (`F-172`):**
   - `parseStudioCitation` (`studioApi.ts`) e `SOURCE_MARKER_PATTERN` (`StudioAiService`) supportano anche `pp.`, intervalli (`[p. 12–14]`, `[§ 2–3]`, `[02:10–03:00]`) e freccia `↗`.
   - Nella modale Studio Viewer, le sorgenti di citazione `S1..Sn` vengono ricostruite dall'array persistito `artifact.sourceDocumentIds` anziché dalle spunte correnti del progetto.
   - `reader-citation-spotlight` (`bg-ink-solid text-on-ink`, `11,6:1`, `pointer-events-none`, `motion-reduce:animate-none`) parte subito sui salti nella stessa fonte e dopo il caricamento (`pendingCrossSourceJumpRef`) sui salti cross-sorgente.

## Conseguenze e note operative

- **VPS / `docs/MANUALE-VPS.md`:** nessuna nuova variabile d'ambiente, nessuna modifica a `docker-compose` o `backend-worker`; la migrazione `V15__feynman_studio_artifact.sql` è additiva e si applica automaticamente con Flyway all'avvio di `backend-api`.
- **Inserimento solo testo:** scelta confermata con Marco per evitare fragilità cross-browser della Web Speech API e costi audio lato server; su mobile resta sempre disponibile la dettatura nativa della tastiera iOS/Android.
