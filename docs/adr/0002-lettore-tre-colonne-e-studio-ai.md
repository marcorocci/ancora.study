# ADR 0002 — Workspace di lettura a 3 colonne e Studio AI delimitato per range (Fase 9)

- **Stato:** Approvato
- **Data:** 2026-11-20
- **Requisiti correlati:** `F-43`, `F-46`, `F-47`, `F-48`, `F-50`, `F-100`–`F-107`, `NF-04`, `NF-07`, `NF-10`–`NF-12`, `NF-20`, `NF-26`, `NF-30`–`NF-33`, `NF-46`

## Contesto

Dopo il completamento dell'MVP (Fase 8, `v0.9.0`) e il collaudo dal vivo su libri accademici voluminosi (es. *Introduction to Algorithms, Fourth Edition*, ~1.300 pagine), sono emerse due esigenze architetturali e di esperienza utente:

1. **Riduzione dei dialoghi modali durante lo studio:** aprire fogli modali con sfondo oscurato (`BottomSheet`) su schermi ampi per consultare l'indice, cercare un termine, regolare il testo (`Aa`) o rileggere sottolineature e note interrompe la continuità visiva sul libro. Un'organizzazione a **3 colonne ispirata a NotebookLM** consente di affiancare navigazione, testo e strumenti AI/quaderno senza popup bloccanti.
2. **Controllo rigoroso del perimetro inviato all'AI (`NF-46`):** su testi da centinaia o migliaia di pagine non è mai accettabile inviare l'intero `documents.extracted_text` a un fornitore BYOK (costi imprevisti, superamento della finestra di contesto, risposte generiche prive di riferimenti verificabili). Ogni generazione AI di studio (riassunto strutturato, mappa concettuale, mazzo di flashcard, mini-quiz di verifica) deve operare esclusivamente su un **range esplicito e delimitato** scelto dall'utente.

## Decisioni

1. **Layout ibrido a 3 colonne snelle + Modale ampia «Studio Viewer» in stile NotebookLM (`F-100`, `F-107`, `NF-30`):**
   - **Colonna sinistra (apribile/chiudibile con toggle `Indice`):** ricerca inline nel documento + indice dei capitoli/sezioni, con possibilità di pre-impostare con un clic l'intervallo dello Studio AI sul capitolo selezionato.
   - **Colonna centrale (rendering «Zero-Flash» e macchina a stati del puntatore):** superficie di lettura PDF / ebook / video-audio a tutta altezza. Nel lettore PDF il `<canvas>` è persistente con double-buffering offscreen e aggiornamento in-place dell'URL firmato S3 ogni 4 minuti (nessun flash né ricaricamento del documento). Il puntatore segue la regola **«1° clic pulisce, 2° clic agisce»** (se c'è una selezione, la toolbar o il popover `Aa` aperto, il primo clic chiude solo la selezione/menu senza commutare le barre; le zone laterali sono ristrette al `10%` esterno fuori dal testo e protette a `240 ms` così il doppio/triplo clic funziona anche sulle parole a fine riga).
   - **Colonna destra snella (apribile/chiudibile con toggle `AI` e tab in memoria `0 ms`):** pannello compatto a due schede (**Studio AI** e **Quaderno**) mantenute montate in DOM con cache dell'ambito estratto per evitare refresh al cambio scheda. L'icona ingranaggio (`⚙️`) apre un **popup modale centrato** dedicato a Modello AI, Provider e Lingua risposta; l'ambito attivo è mostrato come pillola compatta su 1 riga (`Pagina X · N parole · Cambia ▾`).
   - **Flashcard salvate nel lettore e Note contestuali alla pagina (`F-104`, `F-107`):** le flashcard confermate restano sempre consultabili, filtrabili per pagina corrente e modificabili dentro il lettore (sia nel **Quaderno** sia nella vista ampia **Flashcard del libro** con modalità copri-retro); le note libere offrono un chip attivo per default **`📍 Legata a p. X`** (disattivabile per note generali) che inserisce il riferimento standard `[p. X]` come badge cliccabile compatibile con l'export Markdown.
   - **Modale ampia centrata «Studio Viewer» (stile NotebookLM):** l'apertura o la generazione di **Mappa concettuale**, **Mini-Quiz**, **Riassunto strutturato**, **Revisione Mazzo** e **Flashcard del libro** apre una finestra modale centrata e spaziosa (`max-w-4xl`); un clic su una citazione `[p. X]` chiude la vista espansa e porta subito il lettore alla pagina citata.
   - Su smartphone (`< 1024 px`) restano attivi i fogli dal basso (`BottomSheet`) ottimizzati per l'uso con una mano e bersagli di tocco `>= 44 px`.

2. **Selettore esplicito del range AI e guardrail hard frontend + backend (`F-101`, `NF-11`, `NF-46`):**
   - Lo Studio AI offre sempre in testa un selettore visibile dell'ambito: **Pagina / Sezione corrente** (predefinito sicuro), **Intervallo** (`Da pag. X a Y` per PDF, `Da § X a Y` per ebook, `Da mm:ss a mm:ss` per media, oppure precompilato da una voce dell'indice) o **Solo le mie sottolineature**.
   - Prima dell'invio, l'interfaccia mostra il conteggio delle parole estratte e la stima del costo in base al modello attivo.
   - Sia il client sia il server impongono limiti invalicabili per singola generazione: massimo **25 pagine** (o **30 minuti** di trascrizione media) e massimo **15.000 parole** (`400 Bad Request` Problem Details con codici `range-empty`, `range-too-many-pages`, `range-too-large`).
   - Anche sulle rotte legacy di capitolo (`/api/v1/ai/estimate`, `/api/v1/ai/actions`), l'assenza di `chapterText` non può mai riversare al provider un `extracted_text` superiore a `15.000` parole.

3. **Strumenti di studio attivo ancorati alle fonti (`F-102`–`F-105`, `F-46`):**
   - **Riassunto strutturato (`summary`):** sintesi, punti chiave e glossario con citazioni `[p. X]`, `[§ X]` o `[mm:ss]` cliccabili che portano immediatamente il lettore al punto citato.
   - **Mappa concettuale interattiva nativa (`mindmap`):** il backend produce un albero JSON validato (`rootLabel` -> `branches` -> `children` con citazioni di origine) e il frontend lo renderizza con un componente React/CSS/SVG accessibile (`StudioMindMap.tsx`, `< 3 KB`), espandibile e salvabile anche come nota Markdown. Si evita deliberatamente l'inclusione di librerie grafiche pesanti (es. `mermaid` o `d3`) per rispettare il budget JS iniziale `<= 200 KB` gzip (`NF-20`) e i tempi su rete lenta (`NF-26`).
   - **Studio per ricordare — Mazzo Flashcard (`flashcards`):** generazione di `5–10` carte (`qa` e `cloze`) dal range selezionato, ciascuna ancorata alla pagina/sezione/minuto citato, modificabili inline nella colonna destra con conferma esplicita singola o in blocco (`Salva tutte`), nel pieno rispetto di `F-46` (nessun salvataggio cieco nel mazzo FSRS).
   - **Studio per ricordare — Mini-Quiz interattivo (`quiz`):** `3–5` domande a scelta multipla con verifica immediata, spiegazione motivata sul testo, citazione cliccabile e trasformazione in 1 clic delle risposte errate in flashcard di ripasso.

4. **Persistenza dedicata in `study_artifacts`, privacy dei log ed esportazione GDPR (`F-106`, `F-05`, `NF-10`, `NF-12`):**
   - La migrazione Flyway `V10__reader_studio_artifacts.sql` introduce la tabella `study_artifacts` isolata per `(user_id, document_id)` con `ON DELETE CASCADE`, metadati del range (`range_mode`, `range_label`, `range_start`, `range_end`), payload JSONB validato e conteggio token.
   - Il consumo token di ogni generazione viene registrato in `ai_requests` (`studio_summary`, `studio_mindmap`, `studio_quiz`, `studio_flashcards`) senza salvare prompt o estratti nei log applicativi (`NF-12`).
   - Gli artefatti salvati sono eliminabili in qualsiasi momento dall'utente e vengono inclusi automaticamente in `studio_artifacts.json` nell'archivio ZIP di esportazione dati (`POST /api/v1/me/export`, `F-05`).
