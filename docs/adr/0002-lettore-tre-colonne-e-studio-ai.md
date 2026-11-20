# ADR 0002 — Workspace di lettura a 3 colonne e Studio AI delimitato per range (Fase 9)

- **Stato:** Approvato
- **Data:** 2026-11-20
- **Requisiti correlati:** `F-43`, `F-46`, `F-47`, `F-48`, `F-50`, `F-100`–`F-108`, `NF-04`, `NF-07`, `NF-10`–`NF-12`, `NF-20`, `NF-23`, `NF-26`, `NF-30`–`NF-33`, `NF-46`

## Contesto

Dopo il completamento dell'MVP (Fase 8, `v0.9.0`) e il collaudo dal vivo su libri accademici voluminosi (es. *Introduction to Algorithms, Fourth Edition*, ~1.300 pagine), sono emerse due esigenze architetturali e di esperienza utente:

1. **Riduzione dei dialoghi modali durante lo studio:** aprire fogli modali con sfondo oscurato (`BottomSheet`) su schermi ampi per consultare l'indice, cercare un termine, regolare il testo (`Aa`) o rileggere sottolineature e note interrompe la continuità visiva sul libro. Un'organizzazione a **3 colonne ispirata a NotebookLM** consente di affiancare navigazione, testo e strumenti AI/quaderno senza popup bloccanti.
2. **Controllo rigoroso del perimetro inviato all'AI (`NF-46`):** su testi da centinaia o migliaia di pagine non è mai accettabile inviare l'intero `documents.extracted_text` a un fornitore BYOK (costi imprevisti, superamento della finestra di contesto, risposte generiche prive di riferimenti verificabili). Ogni generazione AI di studio (riassunto strutturato, mappa concettuale, mazzo di flashcard, mini-quiz di verifica) deve operare esclusivamente su un **range esplicito e delimitato** scelto dall'utente.

## Decisioni

1. **Layout ibrido a 3 colonne snelle + Modale ampia «Studio Viewer» in stile NotebookLM (`F-100`, `F-107`, `NF-30`):**
   - **Colonna sinistra (apribile/chiudibile con toggle `Indice`):** ricerca inline nel documento + indice dei capitoli/sezioni, con possibilità di pre-impostare con un clic l'intervallo dello Studio AI sul capitolo selezionato.
   - **Colonna centrale (rendering «Zero-Flash» e macchina a stati del puntatore):** superficie di lettura PDF / ebook / video-audio a tutta altezza. Nel lettore PDF il `<canvas>` è persistente con double-buffering offscreen e aggiornamento in-place dell'URL firmato S3 ogni 4 minuti (nessun flash né ricaricamento del documento). Il puntatore segue la regola **«1° clic pulisce, 2° clic agisce»** (se c'è una selezione, la toolbar o il popover `Aa` aperto, il primo clic chiude solo la selezione/menu senza commutare le barre; le zone laterali sono ristrette al `10%` esterno fuori dal testo e protette a `240 ms` così il doppio/triplo clic funziona anche sulle parole a fine riga).
   - **Colonna destra a 3 schede senza duplicazioni (`Studio | Tutor | Quaderno`, mantenute in memoria `0 ms`):**
     - **Studio:** ospita esclusivamente la griglia 2×2 dei generatori strutturati e l'elenco **Materiali generati** (nessuno specchietto ridondante dell'ambito fuori dal modale, nessuna duplicazione delle carte già salvate né chat schiacciata in fondo). Alla pressione di **Genera** nel modale di configurazione, il modale si chiude immediatamente e l'elemento compare in lavorazione dentro *Materiali generati* (con spinner e possibilità di annullamento), diventando cliccabile al termine senza aprire popup automatici invasivi.
     - **Tutor (`F-108`):** scheda a tutta altezza dedicata al dialogo contestuale su brani selezionati, sulla pagina corrente o su **ritagli rettangolari ad alta risoluzione (`2× DPI`)** catturati dal `<canvas>` PDF (`✂️ Ritaglia`, stile Snipping Tool), dotata di composer chat unificato con `<textarea>` auto-ridimensionabile, chip suggeriti neutri che popolano la casella di input senza auto-invio, pulsante circolare unico dinamico **Invio ↔ Stop** e pulsante **`Espandi`** per aprire la conversazione in modale ampia centrata (`max-w-[880px]`).
     - **Quaderno (`F-104`, `F-107`):** unica casa persistente di tutto il patrimonio salvato dall'utente (**Sottolineature**, **Carte salvate** con allenamento copri-retro e **Note** contestuali con chip `📍 Legata a p. X`), con indicatori colore circolari ed esportazione Markdown.
   - L'icona ingranaggio (`⚙️`) apre un **popup modale centrato** dedicato a Modello AI, Provider e Lingua risposta; la scelta dell'ambito (`Pagina corrente`, `Intervallo` o `Sottolineature`) avviene direttamente dentro il modale di configurazione di ciascuno strumento Studio.
   - **Modale ampia centrata «Studio Viewer» e «Tutor Espanso» (stile NotebookLM):** l'apertura o la generazione di **Mappa concettuale**, **Mini-Quiz**, **Riassunto strutturato**, **Revisione Mazzo**, **Flashcard del libro** (dal Quaderno) e **Tutor Espanso** apre una finestra modale centrata e spaziosa (`max-w-[880px]`); un clic su una citazione `[p. X]` chiude la vista espansa e porta subito il lettore alla pagina citata.
   - Su smartphone (`< 1024 px`) restano attivi i fogli dal basso (`BottomSheet`) ottimizzati per l'uso con una mano e bersagli di tocco `>= 44 px`.

2. **Selettore esplicito del range AI e guardrail hard frontend + backend (`F-101`, `NF-11`, `NF-46`):**
   - Lo Studio AI offre sempre in testa un selettore visibile dell'ambito: **Pagina / Sezione corrente** (predefinito sicuro), **Intervallo** (`Da pag. X a Y` per PDF, `Da § X a Y` per ebook, `Da mm:ss a mm:ss` per media, oppure precompilato da una voce dell'indice) o **Solo le mie sottolineature**.
   - Prima dell'invio, l'interfaccia mostra il conteggio delle parole estratte e la stima del costo in base al modello attivo.
   - Sia il client sia il server impongono limiti invalicabili per singola generazione: massimo **25 pagine** (o **30 minuti** di trascrizione media) e massimo **15.000 parole** (`400 Bad Request` Problem Details con codici `range-empty`, `range-too-many-pages`, `range-too-large`).
   - Anche sulle rotte legacy di capitolo (`/api/v1/ai/estimate`, `/api/v1/ai/actions`), l'assenza di `chapterText` non può mai riversare al provider un `extracted_text` superiore a `15.000` parole.

3. **Strumenti di studio attivo con Modale dedicata di Configurazione Pre-Invio e citazioni ancorate (`F-102`–`F-105`, `F-46`):**
   - Mentre l'ingranaggio `⚙️` ospita solo le scelte generali di sistema (Provider, Modello e Lingua risposta), cliccando ciascuno dei 4 generatori Studio si apre una **modale dedicata di configurazione pre-invio** che consente di controllare/ritoccare l'ambito pagine + costo stimato, scegliere i **parametri didattici specifici** dello strumento (memorizzati per singolo strumento) e aggiungere un **focus su misura opzionale** per quella singola generazione (oscurato nei log `NF-12`):
   - **Riassunto strutturato (`summary`):** scelta taglio (*Essenziale*, *Approfondito*, *Formule e teoremi*), sintesi, punti chiave e glossario con citazioni `[p. X]`, `[§ X]` o `[mm:ss]` cliccabili.
   - **Mappa concettuale interattiva nativa (`mindmap`):** scelta profondità (*Panoramica* / *Dettagliata*), albero JSON validato (`rootLabel` -> `branches` -> `children` con citazioni di origine) renderizzato con `StudioMindMap.tsx` (`< 3 KB`, zero librerie esterne per rispettare `NF-20` e `NF-26`) e salvabile come nota Markdown.
   - **Studio per ricordare — Mazzo Flashcard (`flashcards`):** scelta quantità (`5 / 8 / 12` carte) e formato (*Misto*, *Solo D/R*, *Solo Cloze*), con conferma esplicita singola o in blocco (`Salva tutte`) nel pieno rispetto di `F-46`.
   - **Studio per ricordare — Mini-Quiz interattivo (`quiz`):** scelta numero domande (`3 / 5 / 8`) e livello (*Base · ricordo* / *Esame · applicazione*), spiegazione motivata sul testo, citazione cliccabile e trasformazione in 1 clic degli errori in flashcard.

4. **Persistenza dedicata in `study_artifacts`, privacy dei log ed esportazione GDPR (`F-106`, `F-05`, `NF-10`, `NF-12`):**
   - La migrazione Flyway `V10__reader_studio_artifacts.sql` introduce la tabella `study_artifacts` isolata per `(user_id, document_id)` con `ON DELETE CASCADE`, metadati del range (`range_mode`, `range_label`, `range_start`, `range_end`), payload JSONB validato e conteggio token.
   - Il consumo token di ogni generazione viene registrato in `ai_requests` (`studio_summary`, `studio_mindmap`, `studio_quiz`, `studio_flashcards`) senza salvare prompt o estratti nei log applicativi (`NF-12`).
   - Gli artefatti salvati sono eliminabili in qualsiasi momento dall'utente e vengono inclusi automaticamente in `studio_artifacts.json` nell'archivio ZIP di esportazione dati (`POST /api/v1/me/export`, `F-05`).

5. **Tutor Multimodale Vision, Snipping Tool PDF `2× DPI` e Rendering Matematico `KaTeX` (`F-108`, `NF-12`, `NF-20`, `NF-23`):**
   - Nei libri scientifici e matematici in PDF, formule, sommatorie, ricorrenze e grafici non sono rappresentabili fedelmente con la sola selezione testuale. Il lettore PDF espone uno strumento di ritaglio rettangolare (**`✂️ Ritaglia`**) che ritaglia direttamente dal `<canvas>` nativo ad alta densità (`2× DPI`) di PDF.js (senza dipendenze esterne come `html2canvas` e senza permessi schermo) producendo un PNG nitido in memoria abbinato al riferimento `[p. X]` e al contesto testuale della pagina.
   - Al rilascio del rettangolo si apre la tab **Tutor** con miniatura del ritaglio, campo domanda a fuoco e 3 azioni rapide a 1 clic (*Decifra formula passo-passo*, *Spiega figura/grafico*, *Spiega pseudocodice*).
   - Il backend BYOK (`OpenRouter`, `OpenAI`, `Anthropic`) accetta `imageDataUrl` opzionale validato (`<= 2,2 MB` data URL, `[REDACTED]` nei log `NF-12`), usa un budget di uscita `max_tokens = 4096` compatibile coi modelli *thinking/reasoning* e intercetta eventuali errori SSE mid-stream.
   - Le espressioni LaTeX (`$...$` e `$$...$$`) nelle risposte AI vengono renderizzate con `KaTeX` caricato dinamicamente in un chunk lazy dedicato, mantenendo invariato il bundle iniziale (`NF-20 <= 200 KB`) e servendo tutti i font matematici in locale (`NF-23`).
