# ADR 0003 — Progetti di Studio Multi-Sorgente e Workspace a 3 Colonne Condiviso (Fase 10)

- **Stato:** Approvato
- **Data:** 2026-11-21
- **Requisiti correlati:** `F-05`, `F-34`, `F-46`, `F-47`, `F-50`–`F-53`, `F-100`–`F-108`, `F-110`–`F-116`, `NF-04`, `NF-07`, `NF-10`–`NF-12`, `NF-20`, `NF-23`–`NF-26`, `NF-30`–`NF-34`, `NF-46`

## Contesto

Nella Fase 9 (`v0.10.0`) abbiamo introdotto il Workspace di lettura a 3 colonne con **Studio**, **Tutor** (multimodale Vision + `KaTeX`) e **Quaderno** sul singolo libro o video. Nello studio universitario e professionale reale, però, uno studente prepara una materia (es. *Algoritmi e Strutture Dati*) lavorando contemporaneamente su più sorgenti complementari: il manuale principale in PDF, i plichi di slide del docente, le dispense di esercizi e le videolezioni.

A differenza di strumenti *contenitore-centrici* come NotebookLM — in cui i file perdono la propria identità di lettura lineare — **Ancora resta centrata sui libri e sui video come sorgenti vive di lettura**. Serve quindi un meccanismo che permetta di:
1. Raggruppare `2..N` sorgenti della Libreria in un **Progetto di Studio** senza duplicare file, sottolineature o flashcard e senza confondere i progetti operativi con le etichette leggere di catalogo (`#tag`).
2. Continuare a **leggere, sottolineare e ritagliare formule (`✂️`) al centro** passando istantaneamente da un libro/slide/video all'altro, mantenendo **a destra un unico pannello `Studio | Tutor | Quaderno` condiviso dell'intero progetto**.
3. Consentire a **Tutor** e **Studio** di ragionare e citare anche le sorgenti del progetto non attualmente aperte al centro, rispettando il modello BYOK (qualunque provider, zero costi nascosti al caricamento) e il guardrail `NF-46` (`<= 15.000` parole).

## Decisioni

1. **Separazione chiara tra Libri (`documents`), Tag (`tags`) e Progetti (`study_projects`) — Zero duplicazione dati (`F-110`, `F-113`):**
   - Ogni file caricato vive sempre in `documents` (apribile anche singolarmente in `/read/:id` col suo quaderno singolo).
   - I `#tag` restano etichette trasversali di catalogo (e offrono un filtro rapido comodo quando si scelgono i contenuti da aggiungere a un progetto).
   - Un **Progetto** (`study_projects` + `study_project_sources` ordinati con flag `ai_enabled` e `last_active_document_id`) è un tavolo di lavoro attivo accessibile da `Libreria → Progetti` e dalla sidebar desktop (`PROGETTI`). Eliminare un progetto rimuove solo il contenitore, le note generali di progetto e gli artefatti Studio di progetto, lasciando intatti libri, sottolineature e carte FSRS.
   - **Sottolineature e flashcard** restano sempre ancorate al rispettivo `document_id`: compaiono automaticamente sia nel Quaderno del singolo libro, sia nel Quaderno di ogni Progetto che include quel libro, sia nel Ripasso FSRS (`/study`, filtrabile anche per `project`).
   - **Note libere (`notes`) e artefatti Studio (`study_artifacts`)** estendono il proprio schema con `project_id` opzionale (`CHECK (document_id IS NOT NULL OR project_id IS NOT NULL)`), distinguendo in modo pulito gli appunti ancorati a una singola fonte dagli appunti/sintesi trasversali dell'intero progetto.

2. **Riuso del Workspace a 3 colonne su `/projects/:projectId` con 1 solo lettore montato in RAM (`F-111`, `NF-20`, `NF-26`):**
   - La rotta `/projects/:projectId` condivide lo stesso bundle lazy del lettore (`LazyReaderPage`), lasciando invariato il budget JS iniziale (`NF-20 <= 200 KB` gzip).
   - **Colonna sinistra:** sezione **Sorgenti del progetto** (clic = apre al centro, spunta `[✓]` = `ai_enabled`, `+ Aggiungi sorgente`) affiancata a **Indice & Cerca** della sorgente attiva.
   - **Colonna centrale:** barra superiore delle **linguette rapide delle sorgenti** + montaggio in memoria **della sola sorgente attiva (`activeDocumentId`)**. Cambiare sorgente salva/riprende posizione e pagina (`reading_positions`) senza accumulare canvas PDF o player multipli in RAM.
   - **Colonna destra (`key={projectId}`):** `StudioWorkspacePanel` resta montato attraverso i cambi di sorgente al centro; la conversazione del **Tutor**, i job asincroni di **Studio** e i filtri del **Quaderno** non si azzerano mai cambiando libro. Un clic su un riferimento incrociato `[Titolo fonte · p. X ↗]` o `[Titolo · mm:ss ↗]` commuta automaticamente `activeDocumentId` al centro e salta al punto esatto.

3. **Tabella `document_chunks` con Full-Text per lingua e Retrieval Multi-Sorgente bilanciato (`F-112`, `F-114`, `F-115`, `NF-34`, `NF-46`):**
   - La migrazione `V11__study_projects_and_document_chunks.sql` introduce `document_chunks` (`document_id`, `ordinal`, `unit_index`, `unit_label`, `locator` JSONB, `text`, `word_count`, `search_config`, `tsv` GIN + colonna `embedding vector(1536)` opzionale), popolata pagina per pagina nei PDF (`1..N`), sezione per sezione negli EPUB e per blocchi temporali nelle trascrizioni media, con **backfill automatico idempotente** per i documenti `ready` già presenti in libreria.
   - Per garantire **costo 0 € al caricamento, zero RAM aggiuntiva sulla VPS e compatibilità con qualsiasi chiave BYOK** (inclusi provider privi di endpoint embedding come Anthropic), `ProjectRetrievalService` costruisce il contesto multi-sorgente combinando:
     1. sottolineature e note dell'utente sulle sorgenti `[✓]`;
     2. ranking full-text PostgreSQL (`ts_rank_cd` / fallback distribuito per introduzioni e sintesi) sui `document_chunks` delle sorgenti `[✓]`, con **quota bilanciata per documento** (così un manuale da 1.000 pagine non schiaccia 20 pagine di slide);
     3. tetto rigido invalicabile **`NF-46` (`<= 15.000` parole)** e redazione completa nei log (`NF-12`).
   - Ogni blocco inviato all'AI porta un'intestazione univoca con indice e titolo della fonte così le citazioni prodotte (`[Fonte, p. X]` / `[S1, p. X]`) vengono risolte dal client verso `(documentId, locator)` e aprono con un clic il libro giusto alla pagina giusta.
