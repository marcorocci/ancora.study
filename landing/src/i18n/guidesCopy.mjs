export const GUIDES_COPY = {
  it: {
    backHome: 'Torna alla home di Ancora',
    homeLabel: 'Home',
    guidesLabel: 'Guide e confronti',
    summaryHeading: 'In sintesi',
    faqEyebrow: 'Domande frequenti',
    relatedHeading: 'Altre guide utili',
    ctaPrimary: 'Crea account gratuito',
    ctaSecondary: 'Prova la demo del workspace',
    finalCtaTitle: 'Prova Ancora sui tuoi veri PDF e appunti.',
    finalCtaSubtitle:
      'Piano Free incluso (2 GB documenti + 5 GB media), server nell’Unione Europea, esportazione Markdown sempre aperta.',
    finalCtaButton: 'Inizia gratis su Ancora',
    pages: {
      notebooklm: {
        filePath: 'alternativa-notebooklm.html',
        path: '/alternativa-notebooklm',
        altPath: '/en/notebooklm-alternative',
        breadcrumbLabel: 'Alternativa a NotebookLM',
        cardTag: 'Confronto onesto',
        cardTitle: 'Alternativa a NotebookLM per studiare PDF e libri',
        cardDesc:
          'Confronto pratico: perché tenere il libro aperto al centro, sottolineare, ritagliare formule e ripassare con FSRS cambia il modo di preparare un esame.',
        metaTitle: 'Alternativa a NotebookLM per PDF e studio universitario — Ancora',
        metaDescription:
          'Cerchi un’alternativa a NotebookLM in UE per studiare PDF grandi, dispense e videolezioni? Con Ancora leggi il libro al centro, sottolinei, ritagli formule ✂️ e ripassi con FSRS.',
        eyebrow: 'Confronto · Ancora vs NotebookLM',
        h1: 'Un’alternativa a NotebookLM pensata per studiare davvero i tuoi libri',
        lead: 'NotebookLM è ottimo per generare riassunti rapidi o podcast audio da documenti caricati in una chat. Ma quando devi preparare un esame universitario o una ricerca su manuali da 800 pagine, hai bisogno di leggere il testo originale, sottolineare, prendere appunti tuoi e fissare i concetti nella memoria nel tempo.',
        summaryPoints: [
          'Il libro o la dispensa resta aperto al centro in un Workspace a 3 colonne, non nascosto in una barra laterale.',
          'Progetti Multi-Sorgente con citazioni cliccabili [Fonte · p. X ↗] che aprono il PDF alla pagina esatta e il video al secondo preciso.',
          'Flashcard FSRS offline, ritaglio matematico ✂️, server nell’Unione Europea (GDPR), chiave AI BYOK ed export Markdown libero.',
        ],
        comparison: {
          title: 'Ancora vs NotebookLM: confronto diretto e trasparente',
          subtitle:
            'Due approcci diversi allo studio con l’intelligenza artificiale: chat documentale vs postazione completa di lettura e richiamo attivo.',
          columns: ['Aspetto dello studio', 'Ancora (ancora.study)', 'NotebookLM'],
          rows: [
            [
              'Lettura del PDF / EPUB originale',
              'Lettore integrato ad alte prestazioni fino a 200 MB per file (pagina singola o scorrimento continuo, zoom, indice)',
              'Anteprima testo estratto in pannello laterale; non è un vero lettore per studiare manuali completi',
            ],
            [
              'Sottolineature e note persistenti',
              'Evidenziatore a 4 colori, note a margine e Quaderno condiviso esportabile in Markdown (.md)',
              'Note generate o salvate nella chat, senza evidenziatore diretto sulle pagine del PDF/EPUB',
            ],
            [
              'Formule STEM, grafici e dimostrazioni',
              'Mirino di ritaglio visivo ✂️ direttamente sul PDF con spiegazione passo-passo in LaTeX/KaTeX',
              'Basato principalmente sul testo estratto; meno preciso su equazioni complesse e schemi grafici',
            ],
            [
              'Memoria a lungo termine (Active Recall)',
              'Flashcard D/R e Cloze ancorate alla pagina con algoritmo scientifico FSRS funzionante anche offline',
              'Guide di studio e domande testuali, ma nessuno scheduler FSRS integrato per il ripasso quotidiano',
            ],
            [
              'Controllo su cosa legge l’AI e sui costi',
              'Scegli pagina, capitolo, intervallo o sorgenti spuntate [✓]; vedi parole e costo stimato prima di inviare (BYOK)',
              'Gestione automatica del contesto Google; nessun controllo granulare sul modello o sulla chiave API',
            ],
            [
              'Privacy UE e portabilità dei dati',
              'Server nell’Unione Europea, zero profilazione, export completo Markdown (.md), CSV flashcard e ZIP GDPR',
              'Ecosistema cloud Google; esportazione strutturata limitata rispetto a un archivio Markdown/CSV aperto',
            ],
            [
              'Audio Overview / Podcast automatici',
              'Focus su lettura attiva, video/audio lezioni reali con trascrizione cliccabile e FSRS',
              'Punto di forza nativo: genera podcast conversazionali audio molto rapidi sulle fonti',
            ],
          ],
        },
        sections: [
          {
            title: 'Quando scegliere NotebookLM e quando scegliere Ancora',
            body: 'NotebookLM brilla se devi farti un’idea veloce di dieci articoli mentre guidi ascoltando un riassunto audio. Ancora nasce invece per lo studio profondo: quando devi aprire un manuale da 1.000 pagine insieme alle slide del docente e alle registrazioni delle lezioni, evidenziare i passaggi critici, chiarire una dimostrazione oscura e ricordare tutto il giorno dell’esame.',
            bullets: [
              'Non sostituisce la lettura: affianca il Tutor AI e lo Studio AI esattamente accanto alla pagina che stai studiando.',
              'Zero scatole nere: ogni risposta e ogni mappa cita [Manuale · p. 142 ↗] o [Lezione 04 · 31:20 ↗] e salta lì con un clic.',
              'Funziona al 100% gratis anche senza collegare alcuna chiave AI: lettori PDF/EPUB, evidenziazioni, Progetti e FSRS sono sempre inclusi.',
            ],
          },
          {
            title: 'Progetti Multi-Sorgente: manuale, slide e video sullo stesso tavolo',
            body: 'Come nei notebook multi-fonte, in Ancora raccogli tutto il materiale di un esame in un unico Progetto. La differenza è che passi da una fonte all’altra nella colonna sinistra senza mai chiudere il Tutor o il Quaderno a destra, e decidi tu con una spunta [✓] quali fonti includere in ogni singola domanda.',
            bullets: [
              'Supporta PDF pesanti (fino a 200 MB), EPUB, DOCX, audio/video locali e link YouTube con trascrizione sincronizzata.',
              'Puoi interrogare il solo capitolo corrente oppure confrontare cosa dice il libro rispetto alle slide del professore.',
              'Ogni nota, ritaglio matematico e sintesi finisce nel Quaderno del progetto, pronto da esportare in Markdown per Obsidian o Notion.',
            ],
          },
          {
            title: 'Privacy europea e modello BYOK trasparente',
            body: 'Molti studenti, ricercatori e professionisti cercano un’alternativa europea a NotebookLM perché lavorano su tesi inedite, documenti aziendali o appunti personali che non vogliono legare a ecosistemi pubblicitari. Ancora gira su server nell’Unione Europea e supporta chiavi API personali cifrate AES-256-GCM (OpenRouter, OpenAI, Anthropic) così paghi solo il consumo effettivo dei token senza abbonamenti AI gonfiati.',
            bullets: [
              'Database, file S3 e backup cifrati ospitati nell’Unione Europea nel rispetto del GDPR.',
              'Puoi scegliere liberamente il modello che preferisci (es. Gemini Flash, GPT-4o mini, Claude) e cambiare chiave o revocarla in un clic.',
              'Nessun lock-in: in qualsiasi momento scarichi l’intero archivio di note Markdown e flashcard CSV.',
            ],
          },
        ],
        faq: [
          {
            q: 'Ancora è gratuita come alternativa a NotebookLM?',
            a: 'Sì. Il piano Free include 2 GB per documenti (fino a 200 MB per singolo file), 5 GB per audio e video, Progetti multi-sorgente illimitati, sottolineature, note, ripasso FSRS offline ed export Markdown. Per le funzioni AI colleghi gratuitamente la tua chiave BYOK (OpenRouter, OpenAI o Anthropic) pagando al provider pochi millesimi di euro a capitolo.',
          },
          {
            q: 'Posso importare in Ancora sia PDF sia link YouTube nello stesso progetto?',
            a: 'Sì. Dentro un Progetto di studio puoi unire PDF universitari, EPUB, DOCX, file audio/video e lezioni YouTube con trascrizione cliccabile, e fare domande al Tutor con citazioni incrociate tra tutte le fonti selezionate.',
          },
          {
            q: 'Posso usare Ancora su iPad, Android e PC senza perdere la pagina?',
            a: 'Sì. Ancora è una Web App progressiva (PWA) installabile su Windows, macOS, Linux, iPadOS, iOS e Android: posizione di lettura, sottolineature, note e carte FSRS restano sincronizzate su tutti i dispositivi.',
          },
        ],
        relatedKeys: ['pdf', 'fsrs'],
      },

      pdf: {
        filePath: 'studiare-pdf-universitari.html',
        path: '/studiare-pdf-universitari',
        altPath: '/en/study-pdf-textbooks',
        breadcrumbLabel: 'Studiare PDF universitari',
        cardTag: 'Guida PDF & STEM',
        cardTitle: 'Come studiare PDF universitari grandi, dispense e formule STEM',
        cardDesc:
          'Apri manuali da 200 MB in meno di due secondi, sottolinea con precisione, ritaglia formule con ✂️ e tieni appunti e Tutor affiancati.',
        metaTitle: 'App per studiare PDF universitari, sottolineare e capire formule — Ancora',
        metaDescription:
          'Apri PDF universitari fino a 200 MB in 2 secondi, sottolinea in 4 colori, ritaglia equazioni e grafici col Tutor AI ✂️ e costruisci il tuo Quaderno esportabile in Markdown.',
        eyebrow: 'Guida pratica · PDF pesanti, dispense & STEM',
        h1: 'L’app progettata per studiare PDF universitari pesanti, slide e formule STEM',
        lead: 'I normali lettori PDF ti fanno leggere passivamente ma non ti aiutano a capire né a ricordare; i chatbot AI non ti permettono di leggere un manuale da 1.200 pagine né di sottolineare i passaggi chiave. Ancora unisce entrambe le cose in un solo tavolo di lavoro pulito.',
        summaryPoints: [
          'Streaming HTTP Range e virtualizzazione: apri tomi PDF fino a 200 MB in meno di due secondi anche su smartphone o tablet.',
          'Selezione testo precisa, 4 colori pastello per evidenziare, note a margine e traduzione istantanea di termini tecnici.',
          'Mirino di ritaglio visivo ✂️ per equazioni, dimostrazioni, circuiti e grafici con spiegazione matematica passo-passo.',
        ],
        comparison: {
          title: 'Lettore PDF tradizionale vs Chat AI vs Ancora',
          subtitle:
            'Perché tenere aperte 4 finestre diverse (PDF, traduttore, ChatGPT, file Word/Notion) spezza la concentrazione.',
          columns: ['Attività su PDF', 'Ancora', 'Lettore PDF standard + Chat AI separata'],
          rows: [
            [
              'Apertura manuali 100–200 MB',
              'Streaming a blocchi (Range) + vista pagina singola o scorrimento continuo, posizione sincronizzata',
              'Spesso download integrale lento o file bloccati su un solo dispositivo',
            ],
            [
              'Spiegare equazioni e grafici complessi',
              'Ritaglio visivo ✂️ diretto sulla pagina PDF → spiegazione passo-passo in LaTeX/KaTeX salvabile nel Quaderno',
              'Copia-incolla di formule rotte in testo illeggibile o screenshot manuali salvati sul desktop',
            ],
            [
              'Affiancare manuale e slide del docente',
              'Colonna Sorgenti nel Progetto: cambi documento in un clic mantenendo aperto Tutor e Quaderno',
              'Decine di schede e finestre sovrapposte senza collegamento fra le note',
            ],
            [
              'Dalle sottolineature agli appunti finali',
              'Quaderno ordinato automaticamente per pagina/capitolo + export Markdown (.md) in un clic',
              'Trascrizione manuale lenta oppure evidenziazioni intrappolate dentro il singolo PDF',
            ],
          ],
        },
        sections: [
          {
            title: 'Lettura fluida di manuali universitari da 1.000+ pagine',
            body: 'Un buon strumento di studio deve innanzitutto farti leggere bene. Il lettore PDF di Ancora carica le pagine on-demand via HTTP Range, supporta sia la vista a pagina singola (perfetta con frecce o tastiera) sia lo scorrimento continuo, zoom calibrato con pan e modalità Focus senza distrazioni.',
            bullets: [
              'Indice navigabile (TOC) sempre a portata di mano nella colonna sinistra per saltare tra i capitoli.',
              'Ricerca full-text istantanea dentro il singolo libro o trasversalmente su tutte le fonti del Progetto.',
              'Interfaccia pensata anche per mobile e tablet con pinch-to-zoom, doppio tocco e zero doppio scroll.',
            ],
          },
          {
            title: 'Ritaglio matematico ✂️ per Ingegneria, Fisica, Informatica ed Economia',
            body: 'Chi studia materie STEM sa che selezionare una matrice, un integrale o un diagramma da un PDF quasi sempre produce caratteri corrotti. Con il mirino di ritaglio ✂️ tracci un rettangolo attorno alla formula o alla tabella e lo invii al Tutor multimodale senza uscire dalla pagina.',
            bullets: [
              'Ricevi spiegazioni chiare dei passaggi algebrici rese in notazione matematica leggibile (KaTeX).',
              'Salvi la miniatura del ritaglio + spiegazione nel Quaderno con collegamento diretto alla pagina esatta [p. X ↗].',
              'Controlli sempre quante parole invii all’AI (pagina corrente, capitolo o intervallo personalizzato) con stima trasparente.',
            ],
          },
          {
            title: 'Sottolineature, Quaderno e ripasso nello stesso flusso',
            body: 'Evidenziare un PDF serve a poco se poi non rivedi mai quei passaggi. In Ancora ogni evidenziazione colorata appare subito nel Quaderno, può diventare una nota commentata oppure una flashcard FSRS in due tocchi, mantenendo sempre il link vivo al punto esatto del libro.',
            bullets: [
              '4 colori editoriali calibrati per tema chiaro e tema scuro (contrasto WCAG AA).',
              'Traduzione rapida di parole o paragrafi in inglese o altre lingue direttamente dalla barra di selezione.',
              'Esportazione pulita in Markdown (.md) per stampare gli appunti o portarli in Obsidian e Notion.',
            ],
          },
        ],
        faq: [
          {
            q: 'Quanto può essere grande un singolo file PDF caricato su Ancora?',
            a: 'Ogni singolo file PDF, EPUB o DOCX può arrivare fino a 200 MB già nel piano Free (con 2 GB di spazio totale per documenti, più 5 GB separati per video e audio lezioni).',
          },
          {
            q: 'Funziona bene anche su smartphone e tablet?',
            a: 'Sì. Su mobile e tablet Ancora si installa come app PWA, offre zoom fluido a due dita e doppio tocco, barra strumenti compatta e sincronizzazione automatica della pagina corrente col PC.',
          },
          {
            q: 'Posso esportare le sottolineature e le note prese sul PDF?',
            a: 'Sempre. Con un clic esporti il Quaderno del singolo libro o dell’intero Progetto in un file Markdown (.md) pulito ordinato per pagina/capitolo, oltre all’archivio completo ZIP.',
          },
        ],
        relatedKeys: ['notebooklm', 'fsrs'],
      },

      fsrs: {
        filePath: 'flashcard-fsrs-da-pdf.html',
        path: '/flashcard-fsrs-da-pdf',
        altPath: '/en/pdf-to-fsrs-flashcards',
        breadcrumbLabel: 'Flashcard FSRS da PDF',
        cardTag: 'Memoria & Obsidian',
        cardTitle: 'Da PDF evidenziati a flashcard FSRS e Markdown per Obsidian',
        cardDesc:
          'Trasforma passaggi del libro e slide in carte a ripetizione spaziata FSRS ancorate alla pagina originale, ripassabili anche offline.',
        metaTitle: 'Creare flashcard FSRS da PDF e appunti esportabili in Obsidian — Ancora',
        metaDescription:
          'Trasforma le sottolineature di PDF, EPUB e videolezioni in flashcard con algoritmo FSRS ancorate alla pagina, ripassa offline ed esporta tutto in Markdown per Obsidian.',
        eyebrow: 'Active Recall · FSRS & Export Markdown',
        h1: 'Trasforma PDF e sottolineature in flashcard FSRS ancorate alla pagina',
        lead: 'Creare mazzi di flashcard a mano copiando paragrafi da un PDF ad Anki richiede ore e stacca la carta dal suo contesto originale. Con Ancora trasformi una sottolineatura o un capitolo in carte FSRS in due tocchi, ripassi anche offline in treno e puoi sempre riaprire la pagina esatta del libro.',
        summaryPoints: [
          'Algoritmo scientifico FSRS (Free Spaced Repetition Scheduler): meno ripassi ridondanti, maggiore ritenzione prima dell’esame.',
          'Ogni flashcard D/R o Cloze conserva il collegamento vivo [Libro · p. X ↗] o [Lezione · mm:ss ↗].',
          'Coda di ripasso offline in IndexedDB + esportazione aperta in CSV e Markdown (.md) compatibile con Obsidian e Notion.',
        ],
        comparison: {
          title: 'Workflow classico (PDF + Anki manuale) vs Ancora',
          subtitle:
            'Stesso principio scientifico della ripetizione spaziata FSRS, ma senza attrito tra lettura, sintesi e memorizzazione.',
          columns: ['Fase del ripasso', 'Ancora (integrato)', 'Lettore PDF + Anki separato'],
          rows: [
            [
              'Creare una carta da un passaggio del libro',
              'Selezioni il testo → 2 tocchi (o generazione Studio AI guidata dal capitolo scelto)',
              'Copia manuale, cambio finestra, incolla, formattazione e inserimento pagina a mano',
            ],
            [
              'Tornare al contesto se hai un dubbio',
              'Un clic su «Apri nel libro · p. X ↗» riapre la pagina esatta con il passaggio evidenziato',
              'Devi cercare manualmente quale file PDF e quale pagina contenevano quel concetto',
            ],
            [
              'Algoritmo di programmazione',
              'FSRS nativo (Ripeti / Difficile / Bene / Facile) con ritenzione target configurabile',
              'FSRS eccellente in Anki, ma disconnesso dalla tua libreria di testi e video',
            ],
            [
              'Ripasso in mobilità offline',
              'PWA con coda IndexedDB offline: ripassi in treno o metro e si sincronizza al ritorno della rete',
              'Ottimo offline, ma senza accesso integrato al manuale e alle slide del progetto',
            ],
            [
              'Integrazione con Obsidian / Notion',
              'Export Markdown (.md) pulito con citazioni per libro o Progetto + export CSV/ZIP completo',
              'Richiede plugin esterni di terze parti per estrarre PDF e collegarli alle note',
            ],
          ],
        },
        sections: [
          {
            title: 'Perché l’algoritmo FSRS batte la rilettura passiva',
            body: 'Rileggere dieci volte le stesse pagine sottolineate crea illusione di competenza: riconosci le frasi ma non sai esporle all’esame. FSRS calcola in modo adattivo stabilità e difficoltà di ogni singolo concetto, riproponendoti la carta esattamente poco prima che la curva dell’oblio la faccia svanire.',
            bullets: [
              'Supporta sia flashcard Domanda/Risposta sia carte a completamento Cloze (`{{concetto}}`).',
              'Puoi ripassare per singolo libro, per intero Progetto d’esame oppure nella coda globale giornaliera.',
              'Promemoria discreti opzionali (Web Push o email) senza streak ansiogene né gamification invasiva.',
            ],
          },
          {
            title: 'Creazione manuale immediata o generazione AI controllata',
            body: 'Non sei obbligato a usare l’AI per creare flashcard: puoi crearle a mano mentre evidenzi in due tocchi, completamente gratis. Se colleghi una chiave BYOK, puoi anche chiedere allo Studio AI di proporre un mazzo sul capitolo o sulle tue sole sottolineature, verificando sempre fonte e citazione pagina prima di studiarle.',
            bullets: [
              'Ogni carta mantiene l’ancora alla fonte originale: niente definizioni slegate dal libro.',
              'Funziona anche sulle trascrizioni di videolezioni YouTube o MP4/MP3, con salto al minuto esatto.',
              'Le carte create vengono subito programmate nello scheduler FSRS senza passaggi intermedi.',
            ],
          },
          {
            title: 'Zero lock-in: porta i tuoi appunti su Obsidian, Notion o in stampa',
            body: 'I tuoi appunti appartengono a te. Ancora nasce per affiancarsi bene anche al tuo archivio personale su Obsidian o Notion: con un pulsante scarichi il Quaderno del libro o del Progetto in Markdown ordinato con citazioni di pagina, oppure l’intero archivio ZIP con note e flashcard CSV.',
            bullets: [
              'Markdown pulito e leggibile, senza markup proprietario da ripulire.',
              'Export sempre incluso anche nel piano Free, senza blocchi dopo periodi di prova.',
              'Architettura europea conforme al GDPR con cancellazione account ed export self-service.',
            ],
          },
        ],
        faq: [
          {
            q: 'Serve una chiave API AI per usare le flashcard FSRS su Ancora?',
            a: 'No. Puoi creare flashcard manualmente dalle tue sottolineature (o da zero) e ripassarle con l’algoritmo FSRS offline al 100% gratis senza alcuna chiave AI. La chiave BYOK è facoltativa e serve solo se vuoi far generare mazzi o mini-quiz dall’AI.',
          },
          {
            q: 'Posso ripassare le flashcard sul telefono senza connessione Internet?',
            a: 'Sì. Ancora salva la coda di ripasso e le valutazioni FSRS in locale (IndexedDB) nella PWA e sincronizza automaticamente i progressi appena il telefono torna online.',
          },
          {
            q: 'Posso esportare appunti e flashcard verso Obsidian o altri strumenti?',
            a: 'Sì. Puoi scaricare il Quaderno di ogni libro o Progetto in formato Markdown (.md) pulito pronto per Obsidian o Notion, e scaricare le tue flashcard in CSV tramite l’export dati completo.',
          },
        ],
        relatedKeys: ['notebooklm', 'pdf'],
      },
    },
  },

  en: {
    backHome: 'Back to Ancora home',
    homeLabel: 'Home',
    guidesLabel: 'Guides & comparisons',
    summaryHeading: 'At a glance',
    faqEyebrow: 'Frequently asked questions',
    relatedHeading: 'Related guides',
    ctaPrimary: 'Create free account',
    ctaSecondary: 'Try the live workspace demo',
    finalCtaTitle: 'Try Ancora on your real PDFs and study notes.',
    finalCtaSubtitle:
      'Free Plan included (2 GB documents + 5 GB media), EU-hosted infrastructure, and always-open Markdown export.',
    finalCtaButton: 'Start free on Ancora',
    pages: {
      notebooklm: {
        filePath: 'en/notebooklm-alternative.html',
        path: '/en/notebooklm-alternative',
        altPath: '/alternativa-notebooklm',
        breadcrumbLabel: 'NotebookLM Alternative',
        cardTag: 'Honest comparison',
        cardTitle: 'NotebookLM Alternative for Studying PDFs & Textbooks',
        cardDesc:
          'Side-by-side comparison: keeping your book open at the center, highlighting pages, snipping math formulas, and retaining with FSRS.',
        metaTitle: 'NotebookLM Alternative for PDF Textbooks & FSRS Study — Ancora',
        metaDescription:
          'Looking for an EU-hosted NotebookLM alternative to study large PDFs, slides, and lectures? Keep the book open at the center, highlight, snip math ✂️, and review with FSRS.',
        eyebrow: 'Comparison · Ancora vs NotebookLM',
        h1: 'A NotebookLM alternative built for actually studying your textbooks',
        lead: 'NotebookLM is great for quick overviews and generated audio podcasts over uploaded files. But when preparing for university exams or deep technical research across 800-page textbooks, you need to read the real pages, highlight passages, keep your own structured notes, and retain key concepts long-term.',
        summaryPoints: [
          'Your PDF, EPUB, or video lecture stays open at the center of a 3-column workspace—not buried behind a chat box.',
          'Multi-Source Projects with clickable citations [Source · p. X ↗] that jump straight to the exact PDF page or video second.',
          'Offline FSRS flashcards, visual math snip ✂️, EU-hosted GDPR privacy, Bring-Your-Own-Key (BYOK) AI, and clean Markdown export.',
        ],
        comparison: {
          title: 'Ancora vs NotebookLM: transparent feature comparison',
          subtitle:
            'Two distinct philosophies: document chat & audio summaries vs an end-to-end active reading and spaced repetition desk.',
          columns: ['Study capability', 'Ancora (ancora.study)', 'NotebookLM'],
          rows: [
            [
              'Reading full PDFs & EPUBs',
              'Dedicated fast reader up to 200 MB per file (paginated or smooth scroll, zoom, outline, synced position)',
              'Extracted source viewer in a side drawer; not built as a primary reader for long textbooks',
            ],
            [
              'Persistent highlights & margin notes',
              '4-color editorial highlighter directly on PDF/EPUB pages + unified Notebook exported to Markdown (.md)',
              'Saved chat notes without direct page-anchored PDF/EPUB highlighting',
            ],
            [
              'STEM formulas, proofs & diagrams',
              'Visual crop crosshair ✂️ directly on the PDF page with step-by-step LaTeX/KaTeX explanations',
              'Relies mostly on extracted text; weaker on dense equations, matrices, and circuit diagrams',
            ],
            [
              'Long-term retention (Active Recall)',
              'Page-anchored Q&A and Cloze flashcards powered by FSRS spaced repetition, working offline too',
              'Generated study guides and Q&A, with no built-in FSRS daily review scheduler',
            ],
            [
              'Context scope & AI cost control',
              'Pick exact page, chapter, custom range, highlights, or checked [✓] project sources; see cost estimate upfront (BYOK)',
              'Google-managed automatic context and model selection with no BYOK flexibility',
            ],
            [
              'EU privacy & note portability',
              'Hosted in the European Union (GDPR), zero ad tracking, open Markdown (.md), CSV cards, and GDPR ZIP export',
              'Google cloud ecosystem; limited open Markdown/CSV export workflows',
            ],
            [
              'Instant AI audio podcasts',
              'Focused on active reading, real video/audio lectures with clickable transcripts, and FSRS recall',
              'Signature strength: rapid conversational Audio Overviews generated from sources',
            ],
          ],
        },
        sections: [
          {
            title: 'When NotebookLM shines—and when Ancora fits better',
            body: 'Choose NotebookLM when you want a fast conversational audio digest of ten articles on a commute. Choose Ancora when you actually need to master a 1,000-page textbook alongside lecture slides and recorded classes: reading actively, highlighting core claims, clarifying hard derivations, and recalling them weeks later on exam day.',
            bullets: [
              'Reading stays primary: AI Studio and the Visual Tutor sit beside the open page instead of replacing it.',
              'Zero black-box hallucinations: every synthesis and answer links to [Textbook · p. 142 ↗] or [Lecture 04 · 31:20 ↗].',
              'Works 100% free even with no AI key connected: PDF/EPUB readers, highlights, Projects, and offline FSRS are always unlocked.',
            ],
          },
          {
            title: 'Multi-Source Projects: textbook, slides, and videos on one desk',
            body: 'Just like multi-source notebooks, Ancora groups every exam source into one Project. The difference is that you switch active books in the left column without ever unmounting your Tutor conversation or shared Notebook on the right, and toggle [✓] checkboxes to choose exact sources per prompt.',
            bullets: [
              'Combines large PDFs (up to 200 MB), EPUBs, DOCX files, MP4/MP3 lectures, and YouTube videos with synced transcripts.',
              'Cross-source citations jump across books automatically so you can verify textbook proofs against professor slides.',
              'Every highlight, math snip, and synthesis lands in a unified Project Notebook ready to export to Obsidian or Notion.',
            ],
          },
          {
            title: 'EU hosting, GDPR compliance, and transparent BYOK pricing',
            body: 'Researchers, students, and professionals looking for a European NotebookLM alternative want control over private PDFs and drafts. Ancora runs on EU infrastructure and supports AES-256-GCM encrypted personal API keys (OpenRouter, OpenAI, Anthropic) so you pay raw token rates with zero AI markup.',
            bullets: [
              'Databases, object storage, and encrypted backups live in the European Union under GDPR.',
              'Choose the exact LLM you prefer (Gemini Flash, GPT-4o mini, Claude, etc.) and revoke keys anytime in one click.',
              'Zero lock-in: download your full Markdown notes and CSV flashcards whenever you like.',
            ],
          },
        ],
        faq: [
          {
            q: 'Is Ancora free to use as a NotebookLM alternative?',
            a: 'Yes. The Free plan includes 2 GB for documents (up to 200 MB per file), 5 GB for video/audio lectures, unlimited Multi-Source Projects, highlights, notes, offline FSRS reviews, and Markdown export. For AI actions you connect your own BYOK key (OpenRouter, OpenAI, or Anthropic) and pay only raw provider token usage.',
          },
          {
            q: 'Can I combine PDF textbooks and YouTube lectures in the same project?',
            a: 'Yes. Inside any Study Project you can mix large PDFs, EPUBs, DOCX files, uploaded media, and YouTube links with clickable transcripts, then ask cross-source questions with verifiable citations.',
          },
          {
            q: 'Does Ancora work across desktop, iPad, Android, and iPhone?',
            a: 'Yes. Ancora is an installable Progressive Web App (PWA) that syncs your reading position, highlights, notes, and FSRS flashcards across Windows, macOS, Linux, iPadOS, iOS, and Android.',
          },
        ],
        relatedKeys: ['pdf', 'fsrs'],
      },

      pdf: {
        filePath: 'en/study-pdf-textbooks.html',
        path: '/en/study-pdf-textbooks',
        altPath: '/studiare-pdf-universitari',
        breadcrumbLabel: 'Study Large PDF Textbooks',
        cardTag: 'PDF & STEM guide',
        cardTitle: 'How to Study Large PDF Textbooks, Slides & STEM Formulas',
        cardDesc:
          'Open 200 MB PDFs in under two seconds, highlight accurately, visually snip equations ✂️, and keep notes beside every page.',
        metaTitle: 'App to Study Large PDF Textbooks, Highlight & Snip Math — Ancora',
        metaDescription:
          'Open 200 MB PDF textbooks in under 2 seconds, highlight in 4 colors, visually snip equations & diagrams for step-by-step AI explanations ✂️, and export notes to Markdown.',
        eyebrow: 'Practical guide · Large PDFs & STEM courses',
        h1: 'Built for studying 200 MB PDF textbooks, lecture slides, and STEM formulas',
        lead: 'Standard PDF viewers leave you reading passively with notes scattered across files, while AI chat apps cannot render a 1,200-page textbook or let you highlight properly. Ancora brings fast PDF reading, visual math snipping, and structured notes into one calm desk.',
        summaryPoints: [
          'HTTP Range streaming and virtualized pages open 200 MB textbooks in under two seconds on desktop, tablet, and phone.',
          'Precision text selection, 4 pastel highlight colors, margin notes, and instant translation right from the selection bar.',
          'Visual crop crosshair ✂️ for equations, proofs, circuits, and charts with clear step-by-step KaTeX derivations.',
        ],
        comparison: {
          title: 'Standard PDF viewer + separate AI chat vs Ancora',
          subtitle:
            'Eliminate constant window-switching between PDF reader, translator, ChatGPT, and note apps.',
          columns: ['Textbook workflow', 'Ancora', 'PDF reader + separate AI chat'],
          rows: [
            [
              'Opening 100–200 MB textbooks',
              'On-demand HTTP Range streaming with paginated or continuous scroll and cross-device sync',
              'Slow full-file downloads or local-only files stuck on one computer',
            ],
            [
              'Understanding equations & diagrams',
              'Visual snip ✂️ straight on the PDF page → step-by-step LaTeX/KaTeX explanation saved to Notebook',
              'Broken copy-pasted math symbols or messy desktop screenshots',
            ],
            [
              'Cross-checking textbook & slides',
              'Left Sources column switches books in one click while keeping Tutor and Notebook open',
              'Dozens of tabs and disconnected note files with no clickable citations',
            ],
            [
              'Turning highlights into clean study notes',
              'Shared Notebook auto-organized by page/chapter + one-click Markdown (.md) export',
              'Slow manual copy-pasting or annotations trapped inside a single PDF file',
            ],
          ],
        },
        sections: [
          {
            title: 'Fast, comfortable reading for 1,000+ page academic PDFs',
            body: 'Deep study starts with a reader that never gets in your way. Ancora streams only the byte ranges you need, supports both crisp single-page navigation and continuous vertical scroll, calibrated zoom and hand-pan mode, keyboard shortcuts, and distraction-free Focus mode.',
            bullets: [
              'Navigable table of contents (TOC) right in the left rail to jump straight to any chapter.',
              'Full-text search across a single textbook or across every source in your exam Project.',
              'Smooth mobile & tablet reading with pinch-to-zoom, double-tap zoom, and zero nested-scroll glitches.',
            ],
          },
          {
            title: 'Visual Math Snip ✂️ for Engineering, Physics, CS & Economics',
            body: 'Anyone studying STEM knows copying an integral, matrix, or algorithm block from a PDF produces garbled characters. With Ancora’s crop crosshair ✂️, drag a box around any equation, proof, or diagram and send it to the multimodal Visual Tutor without leaving the page.',
            bullets: [
              'Step-by-step derivations rendered cleanly in mathematical notation (KaTeX).',
              'Save the cropped thumbnail and explanation into your Notebook with a live [p. X ↗] link back to the page.',
              'Always see word counts and estimated cost before running AI on a page, chapter, or custom page range.',
            ],
          },
          {
            title: 'From page highlights to structured notes and active recall',
            body: 'Highlighting only helps when you review and connect what you marked. Every highlight in Ancora flows into your Notebook automatically, can carry margin commentary, or becomes a scheduled FSRS flashcard in two taps—always anchored to the original page.',
            bullets: [
              '4 calm pastel highlight colors tuned for both light and dark modes (WCAG AA contrast).',
              'One-tap translation for foreign-language papers and technical terms.',
              'Clean Markdown (.md) export ready for Obsidian, Notion, or printing before exams.',
            ],
          },
        ],
        faq: [
          {
            q: 'How large can a single PDF file be on Ancora?',
            a: 'Each individual PDF, EPUB, or DOCX file can be up to 200 MB even on the Free plan (2 GB total document storage plus 5 GB separate video/audio storage).',
          },
          {
            q: 'Does the PDF reader work well on iPad, Android tablets, and phones?',
            a: 'Yes. Ancora installs as a lightweight PWA with smooth pinch-to-zoom, double-tap zoom, touch-friendly controls, and instant reading position sync with your laptop.',
          },
          {
            q: 'Can I export my PDF highlights and notes out of Ancora?',
            a: 'Anytime. Export any book or multi-source Project Notebook to clean chapter-ordered Markdown (.md), or download your complete GDPR ZIP archive with notes and CSV flashcards.',
          },
        ],
        relatedKeys: ['notebooklm', 'fsrs'],
      },

      fsrs: {
        filePath: 'en/pdf-to-fsrs-flashcards.html',
        path: '/en/pdf-to-fsrs-flashcards',
        altPath: '/flashcard-fsrs-da-pdf',
        breadcrumbLabel: 'PDF to FSRS Flashcards',
        cardTag: 'Memory & Obsidian',
        cardTitle: 'Turn PDF Highlights into FSRS Flashcards & Obsidian Markdown',
        cardDesc:
          'Convert book passages and slides into page-anchored FSRS spaced repetition cards you can review offline and export cleanly.',
        metaTitle: 'Turn PDF Highlights into FSRS Flashcards & Obsidian Markdown — Ancora',
        metaDescription:
          'Convert highlights from PDFs, EPUBs, and video lectures into page-anchored FSRS flashcards. Review offline on mobile and export clean Markdown notes for Obsidian.',
        eyebrow: 'Active Recall · FSRS & Obsidian Workflow',
        h1: 'Turn PDF highlights into page-anchored FSRS flashcards—and export clean Markdown',
        lead: 'Manually copying excerpts from textbooks into Anki takes hours and severs every flashcard from its source page. Ancora lets you turn highlights or chapters into FSRS cards in two taps, review offline on the train, and jump straight back to the exact textbook page whenever you need context.',
        summaryPoints: [
          'Built-in FSRS (Free Spaced Repetition Scheduler): fewer repetitive reviews and stronger exam recall.',
          'Every Q&A or Cloze card keeps its live source anchor [Textbook · p. X ↗] or [Lecture · mm:ss ↗].',
          'Offline IndexedDB review queue + open Markdown (.md) export for Obsidian/Notion and CSV card export.',
        ],
        comparison: {
          title: 'Manual PDF + Anki workflow vs Ancora integrated FSRS',
          subtitle:
            'The same modern FSRS spaced repetition science, without the friction between reading and remembering.',
          columns: ['Review workflow', 'Ancora (all-in-one)', 'Separate PDF reader + manual Anki'],
          rows: [
            [
              'Creating cards from a textbook',
              'Highlight passage → 2 taps (or scope-bounded AI Studio card suggestions from a chosen chapter)',
              'Manual copy-paste, window switching, reformatting, and typing page numbers by hand',
            ],
            [
              'Checking source context during review',
              'One tap on “Open in book · p. X ↗” jumps straight to the highlighted textbook page',
              'Manually hunting down which PDF and page a card originally came from',
            ],
            [
              'Spaced repetition algorithm',
              'Native FSRS engine (Again / Hard / Good / Easy) with configurable target retention',
              'Great FSRS in Anki, but disconnected from your reading library and lecture videos',
            ],
            [
              'Offline mobile reviews',
              'Installable PWA with local IndexedDB queue that syncs automatically when back online',
              'Strong offline mobile review, without integrated textbook or lecture playback',
            ],
            [
              'Obsidian & Notion compatibility',
              'One-click clean Markdown (.md) export per book or Project + full CSV/ZIP archive',
              'Requires third-party plugins to bridge PDF highlights, cards, and Markdown vaults',
            ],
          ],
        },
        sections: [
          {
            title: 'Why FSRS spaced repetition outperforms passive re-reading',
            body: 'Re-reading highlighted paragraphs creates an illusion of mastery: text feels familiar on the page, yet vanishes during an oral or written exam. FSRS tracks memory stability and difficulty per card and schedules each review right before forgetting sets in.',
            bullets: [
              'Supports both Q&A cards and Cloze deletion cards (`{{term}}`).',
              'Review by single book, by full exam Project, or across your unified daily queue.',
              'Optional gentle Web Push or email reminders—zero anxious streaks or manipulative gamification.',
            ],
          },
          {
            title: 'Manual 2-tap card creation or controlled BYOK AI generation',
            body: 'You never need an AI key to build and review FSRS decks: manual card creation from highlights is 100% free forever. If you attach a BYOK key, AI Studio can also draft flashcards or exam mini-quizzes strictly from the chapter or highlights you pick, always citing the exact source page.',
            bullets: [
              'Every card stays linked to its exact book page or lecture timestamp.',
              'Works seamlessly on PDFs, EPUBs, DOCX files, and transcribed MP4/YouTube lectures.',
              'Cards enter your FSRS schedule immediately with zero export/import ceremony.',
            ],
          },
          {
            title: 'Zero lock-in: seamless Markdown export for Obsidian and Notion',
            body: 'Your study archive should remain portable forever. Ancora pairs naturally with personal knowledge vaults like Obsidian or Notion: export any book or multi-source Project Notebook to clean Markdown (.md) with page citations, or download your entire ZIP archive with notes and CSV cards.',
            bullets: [
              'Clean, human-readable Markdown with zero proprietary syntax.',
              'Full export unlocked on the Free plan with no trial traps.',
              'EU-hosted GDPR-compliant architecture with self-service export and deletion.',
            ],
          },
        ],
        faq: [
          {
            q: 'Do I need an AI API key to create and review FSRS flashcards?',
            a: 'No. Manual flashcard creation from highlights (or from scratch) and full offline FSRS spaced repetition are 100% free with no API key required. BYOK is optional for AI-assisted deck generation.',
          },
          {
            q: 'Can I review my FSRS flashcards offline on my phone?',
            a: 'Yes. Ancora stores your review queue and ratings locally in IndexedDB inside the installable PWA and syncs automatically as soon as your connection returns.',
          },
          {
            q: 'How does Ancora work with Obsidian or Notion?',
            a: 'With one click you export the Notebook of any book or multi-source Project as clean Markdown (.md) complete with page citations, ready to drop straight into an Obsidian vault or Notion page, plus CSV flashcards in the ZIP export.',
          },
        ],
        relatedKeys: ['notebooklm', 'pdf'],
      },
    },
  },
};
