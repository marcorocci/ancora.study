# ADR 0015 — Rifinitura UX/UI del Lettore: Note collassabili, Divisore & Espansione pannello destro, «Solo aperta» persistente, Menu Esporta e Ripasso diretto

- **Stato:** Approvato (14 dicembre 2026)
- **Requisiti correlati:** `F-32`, `F-34`, `F-45`, `F-52`, `F-100`, `F-107`, `F-111`, `F-113`, `F-116`, `F-123`, `NF-20`, `NF-30`, `NF-31`, `NF-32`, `NF-33`

## Contesto

Dall'uso reale del lettore (sia su singoli documenti sia nei Progetti multi-sorgente) sono emersi cinque attriti ergonomici che rallentavano lo studio quotidiano:

1. **Note lunghe nel Quaderno sempre completamente espanse:** i riassunti AI salvati come nota occupavano l'intera altezza della colonna destra, rendendo faticoso scorrere le altre note, sottolineature e flashcard.
2. **Larghezza fissa della colonna destra (`384 px`):** su desktop non era possibile allargare la colonna Studio/Tutor/Quaderno trascinando il bordo, né espanderla temporaneamente sopra la colonna centrale per leggere comodamente una risposta lunga o modificare le note tenendo la colonna Fonti visibile a sinistra.
3. **Comportamento one-shot di «Solo aperta» (`project-sources-only-active-ai`):** il pulsante applicava `exclusive: true` una volta sola e spariva; cambiando video o libro nella colonna Fonti, il contesto AI restava fermo sulla fonte precedente invece di seguire la fonte aperta.
4. **Pulsanti di esportazione mescolati ai chip di filtro:** `Esporta progetto (.md)` e `Anki (.apkg)` apparivano in mezzo ai chip categoria del Quaderno (e scomparivano con `0` elementi), dando un'impressione di posizionamento casuale.
5. **Scopribilità del ripasso FSRS dentro al lettore:** l'utente vedeva le flashcard salvate nel Quaderno del libro o del progetto ma non aveva un accesso diretto per avviare la sessione di ripasso FSRS contestuale senza tornare alla pagina `/study`.

## Decisioni

### 1. Card lunghe collassabili e sezioni richiudibili nel Quaderno (`F-32`, `F-45`, `F-107`, `F-113`, `NF-30`)
- **Card lunghe su tutte e 3 le tipologie:**
  - **Note libere:** considerate lunghe oltre `240` caratteri o `>= 4` righe non vuote (`isLongNotebookNote`), collassate di default in anteprima testuale pulita di 3 righe (`line-clamp-3`) con pulsante `Mostra tutto` / `Riduci` (`data-testid="notebook-note-toggle-expand"`, `aria-expanded`, fratello diretto dopo la riga 2 per non rompere la struttura a 2 righe di ADR 0012).
  - **Sottolineature:** considerate lunghe quando citazione o nota allegata (incluse spiegazioni AI salvate su selezione) superano le soglie (`isLongNotebookHighlight`), collassate di default con `line-clamp-3` + anteprima pulita e pulsante fratello `Mostra tutto` / `Riduci` (`data-testid="notebook-highlight-toggle-expand"`, zero `<button>` annidati).
  - **Flashcard salvate:** considerate lunghe quando fronte o retro superano `160` caratteri o `>= 4` righe (`isLongNotebookCard`), rimuovendo il troncamento permanente `line-clamp-3` tramite il pulsante fratello `Mostra tutto` / `Riduci` (`data-testid="notebook-card-toggle-expand"`).
  - Tutte le card appena create o modificate inline vengono auto-espanse; durante una ricerca attiva nel Quaderno (`notebook-search-input`) tutte le card corrispondenti sono espanse automaticamente.
- **Sezioni richiudibili (accordion):**
  - Le intestazioni `Sottolineature (N)`, `Carte (N)` e `Note (N)` sono pulsanti `min-h-touch` con `aria-expanded` e `aria-controls` (`notebook-section-toggle-highlights`, `notebook-section-toggle-cards`, `notebook-section-toggle-notes`).
  - Chiudendo `Sottolineature` si piegano sia i chip colore sia le card; chiudendo `Carte` restano sempre accessibili sulla testata `Rivedi e salva` e `Ripassa (N)`; selezionando un chip categoria, creando una nuova nota o digitando nella ricerca le sezioni interessate si riaprono automaticamente.

### 2. Divisore verticale desktop (`360–680 px`) ed Espansione verso sinistra (`F-100`, `NF-30`, `NF-31`)
- **Divisore verticale (`data-testid="right-panel-resizer"`):** `role="separator"`, `aria-orientation="vertical"`, trascinabile con puntatore e controllabile da tastiera (`ArrowLeft`/`ArrowRight` ±24 px, `Home`/`End`, doppio clic o `Invio`/`0` per ripristinare).
- **Larghezza minima `360 px` (non `320 px`):** in `tailwind.config.ts` i breakpoint definiti sono solo `sidebar: 768px` e `desktop: 1024px`. Con `360 px` e 3 icone nell'header (`⤢`, `⚙️`, `✕`), i 3 tab `Studio | Tutor | Quaderno` restano larghi `>= 56 px` (sopra il minimo WCAG `44 px`, `NF-30`). Il massimo è `min(680, max(360, viewportWidth - leftWidth - 440))`, riservando sempre almeno `440 px` al lettore centrale.
- **Zero impatto sul layout di default:** la maniglia vive dentro un contenitore fratello `w-0 relative z-20` prima di `<aside>` (`384 px` invariati quando nessuna larghezza è salvata in `localStorage` `ancora_right_panel_width_v1`). Durante il drag `<main>` riceve `pointer-events-none select-none` così gli iframe (YouTube/EPUB) non intercettano il puntatore.
- **Espansione full-width verso la colonna Fonti (`data-testid="studio-panel-expand-toggle"`):**
  - **Mai `display: none` su `<main>`:** nascondere `<main>` con `display: none` azzera `pageInSection` in `EbookReaderView`, smonta i canvas PDF, mette in pausa YouTube su Firefox/WebKit e rompe i salti sincroni alle citazioni.
  - Il pannello destro espanso si sovrappone a `<main>` tramite `absolute inset-0 z-20` dentro un wrapper `relative` che lascia visibile la colonna sinistra `Fonti/Indice`; `<main>` resta montato con `inert` + `aria-hidden="true"` (così tastiera e screen reader restano confinati nel pannello e `axe-core` non segnala `aria-hidden-focus`). I contenuti interni usano `max-w-[820px] mx-auto` per una misura di lettura confortevole.
  - I popover dell'header (`project-header-popover` e `reader-aa-popover`) sono montati fuori da `<main>` (`z-30`) per restare interattivi anche con il pannello espanso.
  - In `EbookReaderView.applyStylesAndMeasure` è aggiunta una guardia difensiva su `clientWidth <= 0 || clientHeight <= 0`.
  - Il pannello torna automaticamente alla larghezza normale su qualsiasi azione che rimanda al documento: clic su citazione, sottolineatura, carta, sorgente del progetto, Indice/capitoli, risultati di ricerca, zoom/adatta/mano, ritaglio, cambio pagina, `focusMode`, chiusura del pannello, viewport `< 1024 px` o tasto `Escape` (solo se non sono aperti modali `[role="dialog"]` o il popover `notebook-export-menu`).
  - La tastiera globale del lettore ignora gli eventi provenienti da `[role="separator"]` (evitando di girare pagina mentre si ridimensiona) e blocca i cambi pagina mentre il pannello destro è espanso.

### 3. Toggle persistente «Solo aperta» nei Progetti (`F-111`)
- Il pulsante `project-sources-only-active-ai` è sempre visibile quando il progetto ha più di 1 sorgente, espone `aria-pressed` e si attiva in stato pieno (`bg-ink-solid text-on-ink`).
- La preferenza è persistita per progetto in `localStorage` (`ancora_project_only_active_ai_${projectId}`) e **riconciliata** al caricamento del progetto e al salvataggio di `ProjectSourcesModal`: se lo stato server contraddice `activeSource.aiEnabled && aiEnabledCount === 1`, la modalità si disattiva silenziosamente senza `PATCH` a sorpresa all'avvio.
- Quando è attiva, cambiare libro o video (`handleSelectProjectSource`) aggiorna in modo **sequenziale e anti-race** sotto `projectMutationSeqRef`: prima `batchPatchProjectSourcesAiApi({ aiEnabled: true, documentIds: [nextDocId], exclusive: true })` e, verificato che la sequenza sia ancora corrente, `patchProjectSourceApi({ markActive: true })`.
- Un secondo clic su «Solo aperta» disattiva solo il seguito automatico con `0` chiamate HTTP; qualsiasi modifica manuale di una singola spunta o del Master Checkbox disattiva automaticamente «Solo aperta».

### 4. Menu compatto fisso «Esporta ▾» nel Quaderno (`F-34`, `F-107`, `F-113`, `F-123`)
- Rimosse le chip di esportazione dalla riga dei filtri categoria e posizionata una barra superiore fissa fuori dallo scroll del Quaderno con i filtri fonte (in modalità Progetto) a sinistra e un pulsante compatto `Esporta ▾` (`data-testid="notebook-export-menu-button"`) a destra.
- Il popover (`role="region"`, `data-testid="notebook-export-menu"`, chiuso su clic esterno o `Escape` in capture phase senza chiudere il `BottomSheet` mobile) mostra sempre l'ambito corrente (`Tutto il progetto` vs `Questo documento`), `Markdown (.md)` e — quando presenti carte nell'ambito attivo — `Anki (.apkg)`, restando accessibile sia nei Progetti sia nei singoli documenti anche con `0` elementi.

### 5. Accesso diretto «Ripassa (N)» alle flashcard FSRS dal Quaderno (`F-52`, `F-116`)
- Nell'intestazione della sezione Flashcard del Quaderno, accanto al conteggio e a `Rivedi e salva`, compare il link diretto `Ripassa (N)` (`data-testid="notebook-start-review-link"`) quando esistono carte in scadenza (`dueAt <= now`) nell'ambito attivo.
- Il link punta a `/review?project={projectId}` (ambito progetto) oppure `/review?document={documentId}` (ambito documento singolo o filtro «Solo fonte aperta»), rimanendo nascosto su ambito progetto quando `isOffline` è attivo (poiché la coda offline filtra solo per `documentId`).

## Conseguenze

- **Positive:** Quaderno molto più leggibile anche con riassunti AI lunghi; pieno controllo dello spazio di lettura su desktop senza mai perdere posizione o stato del documento aperto; contesto AI sincronizzato automaticamente al cambio lezione quando desiderato; esportazione e ripasso FSRS scopribili esattamente dove l'utente lavora, senza appesantire il bundle iniziale (`NF-20`) e con zero violazioni `axe-core` / touch target `>= 44 px` (`NF-30`, `NF-31`).
- **Limiti noti accettati:** la preferenza «Solo aperta» e la larghezza personalizzata del pannello destro sono preferenze locali per dispositivo (`localStorage`) e non sincronizzate sul profilo server.
