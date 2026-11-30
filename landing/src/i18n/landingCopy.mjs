export const LANDING_COPY = {
  it: {
    lang: 'it',
    localeSwitchLabel: 'EN',
    localeSwitchTitle: 'Switch to English',
    localeSwitchHref: '/en/',
    paths: {
      home: '/',
      privacy: '/privacy.html',
      cookies: '/cookie-policy.html',
      terms: '/terms.html',
      guideNotebooklm: '/alternativa-notebooklm',
      guidePdf: '/studiare-pdf-universitari',
      guideFsrs: '/flashcard-fsrs-da-pdf',
      guideExamFeynman: '/metodo-feynman-e-modalita-esame',
      guideOcrAnkiOffline: '/ocr-pdf-scansionati-e-anki',
    },
    altPaths: {
      home: '/en/',
      privacy: '/en/privacy.html',
      cookies: '/en/cookie-policy.html',
      terms: '/en/terms.html',
      guideNotebooklm: '/en/notebooklm-alternative',
      guidePdf: '/en/study-pdf-textbooks',
      guideFsrs: '/en/pdf-to-fsrs-flashcards',
      guideExamFeynman: '/en/feynman-technique-exam-mode',
      guideOcrAnkiOffline: '/en/ocr-scanned-pdf-anki-offline',
    },
    meta: {
      title: 'Ancora — App per studiare PDF, EPUB e video con AI, Metodo Feynman e FSRS',
      description:
        'Studia PDF universitari fino a 200 MB (anche scansionati con OCR), EPUB e videolezioni in un workspace a 3 colonne: Metodo Feynman, Modalità Esame, Tutor AI citato, lettura offline, FSRS ed export Anki .apkg. Gratis, server UE.',
      canonical: 'https://ancora.study/',
      ogLocale: 'it_IT',
      ogLocaleAlternate: 'en_US',
      ogImage: 'https://ancora.study/og-cover.png',
      ogImageAlt:
        'Ancora — Workspace a 3 colonne per studiare PDF con OCR, EPUB e videolezioni con Metodo Feynman, Modalità Esame e flashcard FSRS',
    },
    schemaFeatures: [
      'Lettore PDF ed EPUB ad alte prestazioni fino a 200 MB per file con streaming HTTP Range',
      'OCR integrato multilingua (italiano, inglese, francese, tedesco, spagnolo) per PDF scansionati',
      'Progetti di studio multi-sorgente con citazioni cliccabili alla pagina o al secondo',
      'Metodo Feynman Inverso con velo anti-sbirciata e valutazione AI a semaforo ancorata al libro',
      'Modalità Esame con data d’appello, piano giornaliero deterministico e termometro FSRS sull’Indice',
      'Ritaglio matematico visivo per equazioni, grafici e dimostrazioni in LaTeX/KaTeX',
      'Download completo dei contenuti offline sul dispositivo (PDF, EPUB, audio/video e FSRS)',
      'Ripasso a ripetizione spaziata FSRS ed esportazione aperta in Markdown (.md) e Anki (.apkg / .tsv)',
    ],
    nav: {
      ariaLabel: 'Navigazione principale',
      skipToContent: 'Salta al contenuto principale',
      workflow: 'Come funziona',
      projects: 'Demo Workspace',
      difference: 'Perché Ancora',
      pricing: 'Prezzi',
      faq: 'FAQ',
      signIn: 'Accedi',
      startFree: 'Inizia gratis',
      themeToggleAria: 'Cambia tema chiaro o scuro',
      mobileMenuAria: 'Apri o chiudi il menu di navigazione',
    },
    hero: {
      eyebrow: 'App di studio gratuita · Server in UE · PDF con OCR, EPUB, Video, Feynman & FSRS',
      titleLine1: 'Il libro resta al centro.',
      titleLine2: 'Tutto il tuo studio vive intorno.',
      subtitle:
        'L’app per studiare PDF universitari fino a 200 MB (anche fotocopie scansionate con OCR), EPUB e videolezioni senza nascondere i testi dietro una chat opaca: leggi anche offline in un Workspace a 3 colonne, mettiti alla prova con il Metodo Feynman, pianifica gli appelli con la Modalità Esame ed esporta in Markdown e Anki.',
      ctaPrimary: 'Crea account gratuito',
      ctaSecondary: 'Prova il workspace qui sotto',
      trustNote:
        'Piano Free incluso (2 GB documenti + 5 GB media, OCR e offline) · Nessuna carta richiesta · Export Markdown e Anki .apkg libero',
    },
    showcase: {
      sectionAria: 'Anteprima interattiva del Workspace a 3 colonne di Ancora',
      tabsAria: 'Modalità del workspace interattivo',
      tabs: {
        projects: '1. Progetti Multi-Sorgente',
        snip: '2. Ritaglio Formule ✂️',
        studio: '3. Mappe & Quiz AI',
        fsrs: '4. Ripasso FSRS & Anki',
        feynman: '5. Metodo Feynman',
        exam: '6. Modalità Esame',
      },
      projectHeaderTitle: 'Esame Algoritmi — Sessione Estiva',
      projectSubCormen: 'Introduction to Algorithms · Pag. 658 di 1312 · 50%',
      projectSubSlides: 'Slide Corso Grafi · Pag. 14 di 38 · 37%',
      sourcesHeader: 'Sorgenti (3)',
      activeBadge: 'Attiva',
      source1Title: 'Introduction to Algorithms',
      source1Meta: 'PDF · 1312 pag. · Offline ✓',
      source2Title: 'Slide Corso Grafi',
      source2Meta: 'PDF OCR · 38 pag.',
      source3Title: 'Lezione Dijkstra — Prof. Rossi',
      source3Meta: 'YouTube · 42 min',
      uploadOnFlyBadge: '+ Carica PDF/EPUB (anche scansionati) o link al volo',
      pdfHeadingCormen: '24.3 Algoritmo di Dijkstra su grafi pesati non negativi',
      pdfBodyCormen1:
        'L’algoritmo mantiene un insieme S di vertici i cui pesi dei cammini minimi dalla sorgente s sono già stati determinati definitivamente.',
      pdfBodyCormen2:
        'Ad ogni iterazione estrae il vertice u ∈ V − S con stima minima d[u] tramite una coda di priorità e rilassa tutti gli archi uscenti (u, v):',
      pdfFormulaCormen: 'se d[v] > d[u] + w(u, v)  ⇒  aggiorna d[v] ← d[u] + w(u, v)',
      pdfHeadingSlides: 'Slide 14 — Implementazione pratica con Heap Binario vs Fibonacci',
      pdfBodySlides1:
        'Nelle prove scritte d’esame utilizziamo sempre lo Heap Binario: ogni operazione Decrease-Key richiede O(log V) e il costo complessivo risulta O((V + E) log V).',
      pdfBodySlides2:
        'Attenzione: in presenza anche di un solo arco con peso negativo, l’invariante golosa cade; occorre passare a Bellman-Ford.',
      tutorScopePill: 'Contesto: Sorgenti [✓] (3) · Manuale + Slide + Video',
      tutorQuestion: 'Quale coda di priorità devo usare all’esame scritto e perché?',
      tutorAnswerIntro:
        'Il manuale generale analizza il limite teorico con Heap di Fibonacci, ma le slide del corso specificano chiaramente la convenzione d’esame:',
      tutorBullet1:
        'Usa lo Heap Binario con complessità totale O((V + E) log V) e aggiornamento Decrease-Key in O(log V)',
      tutorBullet2:
        'Verifica sempre prima l’assenza di archi negativi: altrimenti Dijkstra produce distanze errate',
      citeSlidesBtn: 'Slide Corso Grafi · p. 14 ↗',
      citeCormenBtn: 'Introduction to Algorithms · p. 658 ↗',
      crossJumpHint: 'Clicca una citazione per vedere il salto automatico tra libri senza chiudere il Tutor!',
      crossJumpToastSlides: 'Salto incrociato: aperto «Slide Corso Grafi» a pag. 14',
      crossJumpToastCormen: 'Salto incrociato: aperto «Introduction to Algorithms» a pag. 658',
      snipBadge: 'Ritaglio matematico ✂️ inviato al Tutor visivo',
      snipPdfHeading: '4.5 Il Teorema Master per le ricorrenze divide-et-impera',
      snipBoxLabel: 'Area ritagliata a pag. 97',
      snipFormula: 'T(n) = 2 T(n / 2) + Θ(n log n)',
      snipTutorTitle: 'Spiegazione passo-passo della formula ritagliata',
      snipStep1: '1. Confrontiamo f(n) = n log n con n^(log_b a) = n^(log_2 2) = n¹.',
      snipStep2:
        '2. Poiché f(n) = Θ(n¹ · log¹ n), ricadiamo nella versione estesa del Caso 2 del Teorema Master (k = 1).',
      snipStep3: '3. Soluzione asintotica chiusa: T(n) = Θ(n log² n).',
      snipSaveBtn: 'Salvato nel Quaderno con miniatura e link [p. 97 ↗]',
      studioScopeBadge: 'Ambito controllato: Sorgenti [✓] (3) · ~1.840 parole · BYOK o Crediti Pro',
      mindmapTitle: 'Mappa concettuale multi-sorgente',
      mindmapRoot: 'Cammini Minimi da Sorgente Singola',
      mindmapBranches: [
        {
          prefix: '├─ Pesi w(u,v) ≥ 0 → ',
          strong: 'Dijkstra + Heap Binario',
          suffix: ' · O((V + E) log V) [Slide · p. 14]',
        },
        {
          prefix: '├─ Limite teorico → ',
          strong: 'Heap di Fibonacci',
          suffix: ' · O(V log V + E) [Manuale · p. 662]',
        },
        {
          prefix: '└─ Pesi negativi ammessi → ',
          strong: 'Bellman-Ford',
          suffix: ' · O(V · E) [Manuale · p. 651]',
        },
      ],
      quizTitle: 'Mini-quiz di autovalutazione (clicca una risposta)',
      quizQuestion: 'Perché Dijkstra fallisce se esiste un arco (u, v) con peso negativo?',
      quizOptA: 'A. Perché la coda di priorità va in ciclo infinito sugli archi uscenti',
      quizOptB:
        'B. Perché assume che aggiungere archi futuri non possa mai ridurre un cammino già chiuso in S',
      quizOptC: 'C. Perché richiede che il grafo sia aciclico orientato (DAG)',
      quizFeedbackWrong: 'Non esatto: riprova osservando l’invariante dell’insieme S a pag. 658.',
      quizFeedbackRight:
        'Esatto! L’invariante golosa assume pesi w(u,v) ≥ 0. Fonte verificata: [Manuale · p. 658 ↗] e [Slide · p. 14 ↗].',
      fsrsBadge: 'Sessione FSRS · 4 min · Offline completo + Export Anki .apkg',
      fsrsDeckLabel: 'Progetto: Esame Algoritmi · Da «Slide Corso Grafi»',
      fsrsQuestion:
        'Qual è la complessità di Dijkstra con {{Heap Binario}} su lista di adiacenza e quale vincolo sui pesi richiede?',
      fsrsAnswer:
        'Complessità O((V + E) log V), purché tutti i pesi degli archi siano non negativi: w(u, v) ≥ 0.',
      fsrsRevealBtn: 'Mostra risposta',
      fsrsHideBtn: 'Nascondi risposta',
      fsrsOpenBook: 'Apri nel libro · pag. 14 ↗ · Esportabile anche in Anki (.apkg / .tsv)',
      fsrsRatings: ['Ripeti · 10m', 'Difficile · 2g', 'Bene · 6g', 'Facile · 15g'],
      feynmanBadge: 'Metodo Feynman Inverso · Velo anti-sbirciata attivo',
      feynmanVeilTitle: 'Testo del capitolo oscurato per non sbirciare',
      feynmanVeilDesc:
        'Spiega con parole tue ciò che hai appena letto: puoi alzare il velo in qualsiasi momento o riaprire il passaggio esatto dalla valutazione.',
      feynmanVeilShowBtn: 'Sbircia il testo originale',
      feynmanVeilHideBtn: 'Rimetti il velo anti-sbirciata',
      feynmanBookHighlight:
        'Ipotesi cruciale: ogni arco (u, v) deve avere peso non negativo w(u, v) ≥ 0 affinché d[u] sia già definitivo all’estrazione da Q.',
      feynmanStudentLabel: 'La tua spiegazione con parole tue',
      feynmanStudentText:
        '«Dijkstra mantiene le stime minime dalla sorgente, estrae il nodo più vicino con uno Heap Binario e rilassa gli archi uscenti finché non chiude tutti i vertici.»',
      feynmanOkTitle: 'Centrato',
      feynmanOkBody: 'Estrazione greedy del nodo minimo, rilassamento archi e uso dello Heap Binario.',
      feynmanWarnTitle: 'Da precisare',
      feynmanWarnBody: 'Specifica la complessità O((V + E) log V) su liste di adiacenza.',
      feynmanMissTitle: 'Passaggio chiave omesso',
      feynmanMissBody: 'Manca l’ipotesi di pesi non negativi w(u, v) ≥ 0, senza cui la dimostrazione cade.',
      feynmanCiteBtn: 'Verifica sul testo · Manuale p. 658 ↗',
      feynmanCardsHint: '+ Genera flashcard FSRS mirate sulle lacune emerse',
      examBadge: 'Modalità Esame · Piano Pro & Pass Sessione (19 € / 90 gg)',
      examTitle: 'Esame Algoritmi — 14 giorni all’appello',
      examPhasePill: 'Fase: Lettura + Ripasso · Ultimi 4 giorni solo ripasso',
      examDailyStats: ['18 pag. PDF / giorno', '12 min lezione / giorno', '15 carte FSRS oggi'],
      examTocTitle: 'Termometro di padronanza sull’Indice alla data d’esame (clicca un capitolo)',
      examChapters: [
        {
          id: 'ch22',
          label: 'Cap. 22 — Visita di grafi (BFS e DFS)',
          score: '91% · Stabile',
          statusTone: 'strong',
          detailTitle: 'Cap. 22 — Padronanza stimata all’appello: 91%',
          detailBody:
            'Le 14 flashcard di questo capitolo superano la soglia di ritenzione target fino al giorno dell’esame. Nessun ripasso extra richiesto oggi.',
          detailAction: 'Stato FSRS: 14/14 carte solide · 0 carte in anticipo',
        },
        {
          id: 'ch24',
          label: 'Cap. 24 — Cammini minimi (Dijkstra & Bellman-Ford)',
          score: '64% · Da rinforzare',
          statusTone: 'medium',
          detailTitle: 'Cap. 24 — Padronanza stimata all’appello: 64%',
          detailBody:
            'FSRS prevede che 6 carte su Dijkstra e sull’invariante dei pesi negativi scendano sotto l’85% prima dell’appello: Ancora le anticipa nella coda «verso l’esame».',
          detailAction: 'Ripasso anticipato consigliato: 6 carte (~3 min)',
        },
        {
          id: 'ch25',
          label: 'Cap. 25 — Flusso massimo (Ford-Fulkerson)',
          score: '38% · Priorità alta',
          statusTone: 'low',
          detailTitle: 'Cap. 25 — Padronanza stimata all’appello: 38%',
          detailBody:
            'Capitolo con 18 pagine ancora da completare e 9 carte fragili. Inserito in cima al piano deterministico di oggi prima dei giorni finali di solo ripasso.',
          detailAction: 'Piano di oggi: 18 pagine + 9 carte FSRS prioritarie',
        },
      ],
      examFooterNote:
        'Calcolo 100% deterministico sui parametri matematici FSRS — zero crediti AI consumati.',
    },
    difference: {
      eyebrow: 'Oltre i lettori passivi e le chat opache',
      title: 'Perché Ancora è diversa da NotebookLM, ChatGPT e dai normali lettori PDF',
      subtitle:
        'Studiare per un esame universitario o una ricerca non significa farsi fare un riassunto generico, ma padroneggiare le pagine vere dei tuoi testi — anche scansionati o offline.',
      cards: [
        {
          tag: 'Lettura + OCR PDF',
          title: 'PDF da 200 MB aperti subito — e OCR integrato per dispense scansionate',
          body: 'Streaming HTTP Range per aprire tomi da 1.000+ pagine in 2 secondi, più OCR multilingua (italiano, inglese, francese, tedesco, spagnolo) che trasforma fotocopie e dispense in testo selezionabile, ricercabile e sottolineabile.',
        },
        {
          tag: 'Progetti Multi-Sorgente',
          title: 'Manuale, slide del docente e videolezioni nello stesso tavolo di lavoro',
          body: 'Cambi libro a sinistra con un clic senza mai smontare il Tutor o il Quaderno a destra. Le citazioni incrociate aprono da sole il documento citato alla pagina o al minuto giusto.',
        },
        {
          tag: 'Metodo Feynman Inverso',
          title: '«Spiegalo tu al libro» con velo anti-sbirciata e riscontro a semaforo',
          body: 'Oscuri la pagina, spieghi il concetto con parole tue e ricevi subito un controllo ancorato al testo reale (concetti centrati, imprecisioni e passaggi omessi con link [p. X ↗]) più flashcard sulle lacune.',
        },
        {
          tag: 'Modalità Esame (Pro)',
          title: 'Data d’appello, piano giornaliero e termometro FSRS sull’Indice',
          body: 'Imposti la data dell’esame sul Progetto: Ancora calcola il ritmo giornaliero (pagine PDF, % ebook, minuti video) e proietta la memoria FSRS fino all’appello mostrando sull’Indice i capitoli che stanno sbiadendo.',
        },
        {
          tag: 'STEM & Formule ✂️',
          title: 'Mirino di ritaglio visivo per equazioni, grafici e dimostrazioni',
          body: 'Quando il testo di un PDF scientifico non basta, ritagli un rettangolo attorno a una formula, una matrice o un circuito e ottieni spiegazioni nitide passo-passo in notazione KaTeX salvabili nel Quaderno.',
        },
        {
          tag: 'AI trasparente',
          title: 'Decidi al millimetro cosa legge l’AI — con chiave BYOK o crediti Pro',
          body: 'Pagina corrente, capitolo, intervallo di pagine, sole sottolineature o sorgenti spuntate [✓]: vedi numero di parole e stima prima di generare, usando la tua chiave BYOK o i crediti inclusi nel Pro.',
        },
        {
          tag: 'Offline completo',
          title: '«Scarica sul dispositivo» per studiare PDF, EPUB e lezioni senza rete',
          body: 'Scarichi i tuoi libri, audio e video direttamente nella PWA (OPFS/IndexedDB) con avvio a freddo anche in treno o in aereo: leggi, sottolinei e ripassi con FSRS, poi tutto si sincronizza al ritorno online.',
        },
        {
          tag: 'Video & Audio sincronizzati',
          title: 'Trascrizioni cliccabili parola per parola e modalità solo-audio leggera',
          body: 'Importa lezioni MP4/MP3 o link YouTube, salta al secondo esatto dalla trascrizione, sottolinea il parlato come fosse un libro e ascolta in Opus 48 kbps anche con rete mobile debole.',
        },
        {
          tag: 'FSRS & Export Anki .apkg',
          title: 'Memoria scientifica FSRS ed esportazione libera in Anki e Markdown',
          body: 'Trasformi i passaggi evidenziati in flashcard D/R o Cloze ancorate alla pagina, le ripassi con FSRS ed esporti quando vuoi verso Anki (.apkg / .tsv) oppure Obsidian e Notion (.md).',
        },
      ],
    },
    workflow: {
      eyebrow: 'Il metodo completo',
      title: 'Dal primo capitolo letto al giorno dell’esame, senza cambiare 5 app',
      steps: [
        {
          num: '01',
          title: 'Raccogli le fonti (anche scansionate)',
          body: 'Carica PDF (con OCR integrato per le scansioni), EPUB, DOCX, audio, video o link YouTube dentro un Progetto d’esame, e scaricali sul dispositivo se studi offline.',
        },
        {
          num: '02',
          title: 'Leggi, sottolinea e ritaglia ✂️',
          body: 'Evidenzia in 4 colori pastello, scrivi note nel Quaderno, traduci passaggi in un tocco e ritaglia equazioni o schemi per il Tutor matematico.',
        },
        {
          num: '03',
          title: 'Verifica col Metodo Feynman',
          body: 'Alza il velo anti-sbirciata, spiega il capitolo a parole tue e scopri subito i passaggi mancanti [p. X ↗], oltre a mappe concettuali e mini-quiz ancorati al testo.',
        },
        {
          num: '04',
          title: 'Arriva pronto all’appello ed esporta',
          body: 'Segui il piano giornaliero e il termometro FSRS della Modalità Esame, completa il ripasso offline ed esporta liberamente in Markdown (.md) o Anki (.apkg / .tsv).',
        },
      ],
    },
    trust: {
      eyebrow: 'Privacy europea & trasparenza totale',
      title: 'I tuoi libri, i tuoi appunti e le tue chiavi restano sotto il tuo controllo',
      lead: 'Ancora nasce in Italia con un principio semplice: nessun lock-in sui tuoi appunti, nessuna profilazione pubblicitaria e costi AI trasparenti.',
      pillars: [
        {
          title: 'Infrastruttura nell’Unione Europea e conformità GDPR',
          body: 'Database, file di studio e backup cifrati risiedono su server nell’Unione Europea. Ogni utente accede esclusivamente alla propria libreria tramite URL firmati temporanei.',
        },
        {
          title: 'BYOK cifrato AES-256-GCM oppure AI inclusa nel Pro',
          body: 'Puoi collegare la tua chiave OpenRouter, OpenAI o Anthropic (pagando il consumo vivo del provider) oppure scegliere il Piano Pro chiavi-in-mano: nessun addestramento sui tuoi testi.',
        },
        {
          title: 'Portabilità aperta: Markdown (.md), Anki (.apkg) e ZIP GDPR',
          body: 'Scarichi in qualsiasi istante sottolineature e Quaderno in Markdown (per Obsidian e Notion), mazzi nativi per Anki Desktop/AnkiDroid (.apkg / .tsv) e l’intero archivio GDPR ZIP.',
        },
      ],
    },
    pricing: {
      eyebrow: 'Semplice e onesto',
      title: 'Inizia gratis oggi, con tutti gli strumenti essenziali già sbloccati',
      subtitle:
        'Nessun periodo di prova che blocca i tuoi appunti dopo 7 giorni: il piano Free è completo per studiare davvero, e il Pro aggiunge spazio, AI inclusa e Modalità Esame.',
      free: {
        badge: 'Disponibile subito',
        name: 'Piano Free',
        price: '0 €',
        period: 'per sempre · nessuna carta richiesta',
        description: 'Workspace a 3 colonne, Progetti multi-sorgente, OCR, offline completo, FSRS e AI con chiave propria (BYOK).',
        features: [
          '2 GB per libri e documenti (fino a 200 MB per singolo file PDF/EPUB/DOCX)',
          '5 GB per videolezioni e audio (fino a 2 ore per file) + link YouTube',
          'OCR integrato per PDF scansionati (ita, eng, fra, deu, spa) e download offline sul dispositivo',
          'Progetti multi-sorgente, sottolineature, Quaderno e ripasso FSRS offline illimitati',
          'Studio AI, Metodo Feynman Inverso, Tutor matematico ✂️ e trascrizioni con chiave BYOK',
          'Esportazione libera Markdown (.md), Anki (.apkg / .tsv) e archivio GDPR ZIP sempre inclusi',
        ],
        cta: 'Crea il tuo account gratis',
      },
      pro: {
        badge: 'AI inclusa + Modalità Esame',
        name: 'Piano Pro',
        price: '7,90 €/mese',
        period: 'oppure 59 €/anno · disdici quando vuoi',
        description:
          'Più spazio cloud per intere lauree e concorsi, AI e trascrizioni già incluse senza creare chiavi API e Modalità Esame completa.',
        features: [
          '30 GB per libri, manuali, dispense OCR e pubblicazioni scientifiche',
          '50 GB per videolezioni registrate e corsi universitari completi',
          'Modalità Esame sui Progetti: data d’appello, piano giornaliero, termometro FSRS sull’Indice e ripasso anticipato',
          'Crediti AI mensili e 3 ore di trascrizione audio inclusi (Tutor, Feynman, Studio AI, Capitoli)',
          'Piena compatibilità continua anche con le tue chiavi personali BYOK',
          'Zero lock-in: se torni a Free i tuoi libri, appunti e carte restano leggibili ed esportabili',
        ],
        sessionPassNote:
          'Sotto esame? Pass Sessione d’Esame: 19 € per 90 giorni di Pro (con Modalità Esame e AI inclusa), senza rinnovo automatico.',
        cta: 'Passa a Pro',
      },
    },
    faq: {
      eyebrow: 'Domande frequenti',
      title: 'Tutto quello che serve sapere prima di iniziare',
      items: [
        {
          q: 'Cosa cambia concretamente rispetto a ChatGPT o NotebookLM?',
          a: 'In ChatGPT o NotebookLM carichi file in una scatola nera e parli con una chat separata dal testo. In Ancora il libro o la lezione video restano aperti al centro del Workspace a 3 colonne: leggi anche PDF da 200 MB o scansionati con OCR, sottolinei, metti alla prova la comprensione col Metodo Feynman, pianifichi la data d’esame con FSRS e salti tra documenti con citazioni verificabili.',
        },
        {
          q: 'Posso usare Ancora gratis anche senza collegare una chiave AI?',
          a: 'Assolutamente sì. Lettori PDF/EPUB/DOCX, OCR per PDF scansionati, download offline sul dispositivo, player video/audio con sottotitoli .srt/.vtt, Progetti multi-sorgente, ricerca full-text, sottolineature, note, flashcard FSRS manuali ed export Markdown/Anki (.apkg) funzionano al 100% gratuitamente senza alcuna chiave API.',
        },
        {
          q: 'Come funziona l’OCR per i PDF scansionati e le dispense fotocopiate?',
          a: 'Quando carichi un PDF composto da sole immagini senza testo selezionabile, Ancora rileva automaticamente la scansione e ti permette di avviare l’OCR integrato (basato su Tesseract in italiano, inglese, francese, tedesco e spagnolo). Al termine il documento diventa selezionabile, sottolineabile, ricercabile full-text e pronto per Studio AI e flashcard.',
        },
        {
          q: 'Cos’è il Metodo Feynman Inverso e cosa include la Modalità Esame?',
          a: 'Nel Metodo Feynman Inverso («Spiegalo tu al libro») un velo opaco oscura il testo per non farti sbirciare mentre spieghi il capitolo a parole tue; l’AI confronta la tua risposta esclusivamente con le pagine lette restituendo un semaforo con citazioni cliccabili e flashcard sulle lacune. La Modalità Esame (inclusa nel Pro e nel Pass Sessione da 19 €) aggiunge data d’appello, piano giornaliero deterministico, termometro di padronanza FSRS sull’Indice dei capitoli e ripasso anticipato.',
        },
        {
          q: 'Come funziona la modalità BYOK rispetto al Piano Pro con AI inclusa?',
          a: 'Con BYOK incolli nel Profilo la tua chiave OpenRouter, OpenAI o Anthropic (cifrata AES-256-GCM e revocabile in un clic) pagando il solo consumo del provider (spesso meno di mezzo centesimo a capitolo). Se non vuoi creare chiavi API, il Piano Pro e il Pass Sessione d’Esame includono crediti AI mensili e 3 ore di trascrizione audio già pronti all’uso.',
        },
        {
          q: 'Funziona su iPad, Android, iPhone e completamente offline in treno o in aereo?',
          a: 'Sì. Ancora è una PWA installabile su iOS, iPadOS, Android, Windows, macOS e Linux. Con «Scarica sul dispositivo» salvi in locale interi PDF, EPUB e lezioni audio/video caricati (OPFS/IndexedDB) e puoi aprire l’app a freddo senza rete, leggere, sottolineare e completare il ripasso FSRS; tutto si sincronizza automaticamente al ritorno online.',
        },
        {
          q: 'I miei appunti e le mie flashcard restano bloccati dentro Ancora?',
          a: 'Mai. Con un clic esporti il Quaderno di ogni libro o Progetto in Markdown (.md) pulito per Obsidian e Notion, esporti le flashcard in formato nativo Anki (.apkg o .tsv per libro, #tag, Progetto o libreria) oppure scarichi l’intero archivio GDPR ZIP.',
        },
        {
          q: 'Dove vengono ospitati i miei libri e come tutelate la privacy in Italia e UE?',
          a: 'Tutti i database, i file caricati e i backup cifrati risiedono su server nell’Unione Europea nel pieno rispetto del GDPR (Reg. UE 2016/679) e del Codice Privacy italiano. Non vendiamo dati a terzi, non usiamo cookie pubblicitari e nessun altro utente può accedere alla tua libreria.',
        },
      ],
    },
    guidesSection: {
      eyebrow: 'Guide e confronti pratici',
      title: 'Approfondisci come studiare con Ancora',
      subtitle:
        'Confronti trasparenti e guide operative su PDF universitari, OCR per scansioni, Metodo Feynman, Modalità Esame, FSRS ed export Anki/Obsidian.',
      readMore: 'Leggi la guida',
    },
    finalCta: {
      title: 'Metti ordine tra libri, dispense OCR, slide e lezioni già da oggi.',
      subtitle:
        'Apri il tuo primo progetto di studio in meno di un minuto su app.ancora.study — gratuito, privato ed europeo.',
      primary: 'Inizia gratis su Ancora',
      secondary: 'Hai già un account? Accedi',
    },
    footer: {
      tagline: 'Il libro al centro. Leggi, verifica, collega le fonti e ricorda fino all’esame.',
      colProduct: 'Prodotto',
      colGuides: 'Guide e confronti',
      colLegal: 'Privacy & Note legali (Italia / UE)',
      colContacts: 'Contatti',
      privacyLink: 'Informativa Privacy (GDPR)',
      cookiePolicyLink: 'Cookie Policy',
      termsLink: 'Termini d’uso',
      cookiePrefsBtn: 'Preferenze cookie',
      copyright: '© 2026 Ancora (ancora.study) · Marco Rocci · Server nell’Unione Europea.',
    },
    cookieBanner: {
      regionAria: 'Informativa sui cookie e preferenze privacy',
      title: 'Informativa sull’uso dei cookie e scelte di privacy',
      bodyHtml:
        'Sul sito pubblico <strong>ancora.study</strong> utilizziamo strumenti tecnici strettamente necessari per memorizzare la tua scelta e il tema grafico, e — <strong>solo previo tuo consenso</strong> — statistiche aggregate anonime ospitate in UE (Umami, senza cookie pubblicitari né profilazione). Chiudendo questo banner con la <strong>✕</strong> o scegliendo <strong>«Rifiuta»</strong> continuerai la navigazione esclusivamente con gli strumenti tecnici necessari. Per tutti i dettagli consulta l’<a href="/privacy.html" data-inline-link="true" class="underline font-semibold text-ink">Informativa Privacy</a> e la <a href="/cookie-policy.html" data-inline-link="true" class="underline font-semibold text-ink">Cookie Policy</a>.',
      closeAria: 'Chiudi e continua solo con i cookie tecnici strettamente necessari',
      rejectBtn: 'Rifiuta',
      acceptBtn: 'Accetta tutti',
      customizeBtn: 'Personalizza',
      savePrefsBtn: 'Salva le mie scelte',
      necessaryTitle: 'Strumenti tecnici strettamente necessari',
      necessaryBadge: 'Sempre attivi',
      necessaryDesc:
        'Indispensabili per ricordare questa preferenza sui cookie, la lingua/tema scelti e, sull’applicazione app.ancora.study, mantenere l’accesso sicuro (sessione e protezione CSRF). Non richiedono consenso ai sensi dell’art. 122 D.Lgs. 196/2003.',
      analyticsTitle: 'Misurazione statistica aggregata (Umami self-hosted in UE)',
      analyticsDesc:
        'Ci aiuta a capire in forma aggregata quali sezioni della pagina vengono lette, senza cookie di terze parti e senza mai tracciarti su altri siti.',
      savedFeedback: 'Preferenze privacy salvate correttamente.',
    },
  },

  en: {
    lang: 'en',
    localeSwitchLabel: 'IT',
    localeSwitchTitle: 'Passa all’Italiano',
    localeSwitchHref: '/',
    paths: {
      home: '/en/',
      privacy: '/en/privacy.html',
      cookies: '/en/cookie-policy.html',
      terms: '/en/terms.html',
      guideNotebooklm: '/en/notebooklm-alternative',
      guidePdf: '/en/study-pdf-textbooks',
      guideFsrs: '/en/pdf-to-fsrs-flashcards',
      guideExamFeynman: '/en/feynman-technique-exam-mode',
      guideOcrAnkiOffline: '/en/ocr-scanned-pdf-anki-offline',
    },
    altPaths: {
      home: '/',
      privacy: '/privacy.html',
      cookies: '/cookie-policy.html',
      terms: '/terms.html',
      guideNotebooklm: '/alternativa-notebooklm',
      guidePdf: '/studiare-pdf-universitari',
      guideFsrs: '/flashcard-fsrs-da-pdf',
      guideExamFeynman: '/metodo-feynman-e-modalita-esame',
      guideOcrAnkiOffline: '/ocr-pdf-scansionati-e-anki',
    },
    meta: {
      title: 'Ancora — PDF, EPUB & Lecture Study App with Feynman, Exam Mode & FSRS',
      description:
        'Study 200 MB PDF textbooks (with OCR for scanned PDFs), EPUBs, and lectures in a 3-column workspace: Reverse Feynman, Exam Mode, cited AI Tutor, offline reading, FSRS & Anki .apkg export. Free, EU-hosted.',
      canonical: 'https://ancora.study/en/',
      ogLocale: 'en_US',
      ogLocaleAlternate: 'it_IT',
      ogImage: 'https://ancora.study/og-cover-en.png',
      ogImageAlt:
        'Ancora — 3-column study workspace for OCR PDFs, EPUBs, and video lectures with Reverse Feynman, Exam Mode, and FSRS flashcards',
    },
    schemaFeatures: [
      'High-speed PDF and EPUB reader up to 200 MB per file with HTTP Range streaming',
      'Built-in multilingual OCR (English, Italian, French, German, Spanish) for scanned PDFs',
      'Multi-source study projects with clickable page and timestamp citations',
      'Reverse Feynman active recall with anti-peek veil and source-grounded traffic-light feedback',
      'Exam Mode with exam date countdown, deterministic daily study plan, and FSRS mastery thermometer on the TOC',
      'Visual math snipping for equations, proofs, and diagrams rendered in LaTeX/KaTeX',
      'Full offline content downloads on device (PDFs, EPUBs, uploaded audio/video, and FSRS reviews)',
      'Native FSRS spaced repetition plus open Markdown (.md) and Anki (.apkg / .tsv) export',
    ],
    nav: {
      ariaLabel: 'Main navigation',
      skipToContent: 'Skip to main content',
      workflow: 'How it works',
      projects: 'Live Demo',
      difference: 'Why Ancora',
      pricing: 'Pricing',
      faq: 'FAQ',
      signIn: 'Sign in',
      startFree: 'Start free',
      themeToggleAria: 'Toggle light or dark theme',
      mobileMenuAria: 'Open or close navigation menu',
    },
    hero: {
      eyebrow: 'Free Study App · Hosted in the EU · OCR PDF, EPUB, Video, Feynman & FSRS',
      titleLine1: 'Your book stays at the center.',
      titleLine2: 'Your entire study workflow lives around it.',
      subtitle:
        'The study app built for 200 MB PDF textbooks (including scanned handouts via built-in OCR), slides, EPUBs, and lectures—not another black-box chat: read offline in a 3-column Workspace, test recall with Reverse Feynman, plan deadlines with Exam Mode, and export freely to Markdown and Anki.',
      ctaPrimary: 'Create free account',
      ctaSecondary: 'Try the live workspace below',
      trustNote:
        'Free Plan included (2 GB docs + 5 GB media, OCR & offline downloads) · No credit card required · Open Markdown & Anki .apkg export',
    },
    showcase: {
      sectionAria: 'Interactive preview of the Ancora 3-column Study Workspace',
      tabsAria: 'Interactive workspace modes',
      tabs: {
        projects: '1. Multi-Source Projects',
        snip: '2. Formula Snip ✂️',
        studio: '3. AI Mind Maps & Quizzes',
        fsrs: '4. Offline FSRS & Anki',
        feynman: '5. Reverse Feynman',
        exam: '6. Exam Mode',
      },
      projectHeaderTitle: 'Algorithms Exam — Summer Session',
      projectSubCormen: 'Introduction to Algorithms · Page 658 of 1312 · 50%',
      projectSubSlides: 'Graph Course Slides · Page 14 of 38 · 37%',
      sourcesHeader: 'Sources (3)',
      activeBadge: 'Active',
      source1Title: 'Introduction to Algorithms',
      source1Meta: 'PDF · 1312 pp. · Offline ✓',
      source2Title: 'Graph Course Slides',
      source2Meta: 'OCR PDF · 38 pp.',
      source3Title: 'Dijkstra Lecture — Prof. Rossi',
      source3Meta: 'YouTube · 42 min',
      uploadOnFlyBadge: '+ Upload PDF/EPUB (even scans) or paste link on the fly',
      pdfHeadingCormen: '24.3 Dijkstra’s Algorithm on Non-Negative Weighted Graphs',
      pdfBodyCormen1:
        'The algorithm maintains a set S of vertices whose final shortest-path weights from the source s have already been determined.',
      pdfBodyCormen2:
        'At each step it extracts vertex u ∈ V − S with minimum estimate d[u] from a priority queue and relaxes every outgoing edge (u, v):',
      pdfFormulaCormen: 'if d[v] > d[u] + w(u, v)  ⇒  update d[v] ← d[u] + w(u, v)',
      pdfHeadingSlides: 'Slide 14 — Exam Implementation: Binary Heap vs Fibonacci Heap',
      pdfBodySlides1:
        'In written exams we use a Binary Heap: each Decrease-Key takes O(log V), giving an overall running time of O((V + E) log V).',
      pdfBodySlides2:
        'Warning: even a single negative-weight edge breaks the greedy invariant; switch to Bellman-Ford instead.',
      tutorScopePill: 'Scope: Checked sources [✓] (3) · Textbook + Slides + Video',
      tutorQuestion: 'Which priority queue should I use on the written exam and why?',
      tutorAnswerIntro:
        'While the textbook proves the asymptotic bound with a Fibonacci Heap, your course slides state the exact exam convention:',
      tutorBullet1:
        'Use a Binary Heap with total complexity O((V + E) log V) and O(log V) Decrease-Key updates',
      tutorBullet2:
        'Always verify non-negative edge weights first; otherwise Dijkstra yields incorrect distances',
      citeSlidesBtn: 'Graph Course Slides · p. 14 ↗',
      citeCormenBtn: 'Introduction to Algorithms · p. 658 ↗',
      crossJumpHint: 'Click either citation pill to test instant cross-book jumping without unmounting the Tutor!',
      crossJumpToastSlides: 'Cross-source jump: opened “Graph Course Slides” at page 14',
      crossJumpToastCormen: 'Cross-source jump: opened “Introduction to Algorithms” at page 658',
      snipBadge: 'Math snip ✂️ sent to Visual Tutor',
      snipPdfHeading: '4.5 The Master Theorem for Divide-and-Conquer Recurrences',
      snipBoxLabel: 'Snipped region on page 97',
      snipFormula: 'T(n) = 2 T(n / 2) + Θ(n log n)',
      snipTutorTitle: 'Step-by-step derivation of the snipped recurrence',
      snipStep1: '1. Compare driving function f(n) = n log n against n^(log_b a) = n^(log_2 2) = n¹.',
      snipStep2:
        '2. Since f(n) = Θ(n¹ · log¹ n), the recurrence falls into the extended Case 2 of the Master Theorem (k = 1).',
      snipStep3: '3. Closed-form asymptotic bound: T(n) = Θ(n log² n).',
      snipSaveBtn: 'Saved to Notebook with thumbnail & [p. 97 ↗] link',
      studioScopeBadge: 'Bounded scope: Checked sources [✓] (3) · ~1,840 words · BYOK or Pro Credits',
      mindmapTitle: 'Multi-source Concept Mind Map',
      mindmapRoot: 'Single-Source Shortest Paths',
      mindmapBranches: [
        {
          prefix: '├─ Weights w(u,v) ≥ 0 → ',
          strong: 'Dijkstra + Binary Heap',
          suffix: ' · O((V + E) log V) [Slides · p. 14]',
        },
        {
          prefix: '├─ Theoretical bound → ',
          strong: 'Fibonacci Heap',
          suffix: ' · O(V log V + E) [Textbook · p. 662]',
        },
        {
          prefix: '└─ Negative weights allowed → ',
          strong: 'Bellman-Ford',
          suffix: ' · O(V · E) [Textbook · p. 651]',
        },
      ],
      quizTitle: 'Self-test Exam Quiz (click an answer)',
      quizQuestion: 'Why does Dijkstra fail when a graph contains a negative-weight edge (u, v)?',
      quizOptA: 'A. Because the priority queue enters an infinite loop on outgoing edges',
      quizOptB:
        'B. Because it assumes adding future edges can never shorten a path already finalized in S',
      quizOptC: 'C. Because it requires the graph to be a Directed Acyclic Graph (DAG)',
      quizFeedbackWrong: 'Not quite: check the greedy invariant for set S on page 658 and try again.',
      quizFeedbackRight:
        'Correct! The greedy invariant requires w(u,v) ≥ 0. Verified sources: [Textbook · p. 658 ↗] & [Slides · p. 14 ↗].',
      fsrsBadge: 'FSRS Session · ~4 min · Full offline + Anki .apkg export',
      fsrsDeckLabel: 'Project: Algorithms Exam · From “Graph Course Slides”',
      fsrsQuestion:
        'What is the time complexity of Dijkstra with a {{Binary Heap}} on adjacency lists, and what edge constraint applies?',
      fsrsAnswer:
        'Time complexity O((V + E) log V), provided every edge weight is non-negative: w(u, v) ≥ 0.',
      fsrsRevealBtn: 'Show answer',
      fsrsHideBtn: 'Hide answer',
      fsrsOpenBook: 'Open in book · page 14 ↗ · Also exports natively to Anki (.apkg / .tsv)',
      fsrsRatings: ['Again · 10m', 'Hard · 2d', 'Good · 6d', 'Easy · 15d'],
      feynmanBadge: 'Reverse Feynman · Anti-peek veil active',
      feynmanVeilTitle: 'Chapter page hidden to prevent peeking',
      feynmanVeilDesc:
        'Explain what you just studied in your own words: lift the veil anytime or jump straight back to the exact line from the feedback.',
      feynmanVeilShowBtn: 'Peek at original text',
      feynmanVeilHideBtn: 'Put anti-peek veil back',
      feynmanBookHighlight:
        'Crucial invariant: every edge (u, v) must have non-negative weight w(u, v) ≥ 0 so d[u] is already final when extracted from Q.',
      feynmanStudentLabel: 'Your own-words explanation',
      feynmanStudentText:
        '“Dijkstra keeps shortest-path estimates from the source, extracts the closest vertex using a Binary Heap, and relaxes outgoing edges until every vertex is settled.”',
      feynmanOkTitle: 'Nailed it',
      feynmanOkBody: 'Greedy extraction of the minimum vertex, edge relaxation, and Binary Heap choice.',
      feynmanWarnTitle: 'Needs precision',
      feynmanWarnBody: 'State the explicit O((V + E) log V) complexity on adjacency lists.',
      feynmanMissTitle: 'Key premise omitted',
      feynmanMissBody: 'Missing the non-negative weight requirement w(u, v) ≥ 0 without which correctness fails.',
      feynmanCiteBtn: 'Check in book · Textbook p. 658 ↗',
      feynmanCardsHint: '+ Generate targeted FSRS flashcards from your gaps',
      examBadge: 'Exam Mode · Pro Plan & Exam Session Pass (€19 / 90d)',
      examTitle: 'Algorithms Exam — 14 days to exam day',
      examPhasePill: 'Phase: Reading + Review · Final 4 days review-only',
      examDailyStats: ['18 PDF pp. / day', '12 min lecture / day', '15 FSRS cards today'],
      examTocTitle: 'FSRS Mastery Thermometer on the Table of Contents (click a chapter)',
      examChapters: [
        {
          id: 'ch22',
          label: 'Ch. 22 — Graph Traversal (BFS & DFS)',
          score: '91% · Solid',
          statusTone: 'strong',
          detailTitle: 'Ch. 22 — Projected exam-day mastery: 91%',
          detailBody:
            'All 14 flashcards for this chapter remain above target retention through exam day. No extra early review needed today.',
          detailAction: 'FSRS status: 14/14 cards solid · 0 early cards',
        },
        {
          id: 'ch24',
          label: 'Ch. 24 — Shortest Paths (Dijkstra & Bellman-Ford)',
          score: '64% · Reinforce',
          statusTone: 'medium',
          detailTitle: 'Ch. 24 — Projected exam-day mastery: 64%',
          detailBody:
            'FSRS predicts 6 cards on Dijkstra and negative-weight invariants will dip below 85% before the exam: Ancora queues them early in “toward exam” review.',
          detailAction: 'Early review queued: 6 cards (~3 min)',
        },
        {
          id: 'ch25',
          label: 'Ch. 25 — Maximum Flow (Ford-Fulkerson)',
          score: '38% · High priority',
          statusTone: 'low',
          detailTitle: 'Ch. 25 — Projected exam-day mastery: 38%',
          detailBody:
            '18 pages still unread and 9 fragile cards. Prioritized at the top of today’s deterministic reading plan before the final review-only window.',
          detailAction: 'Today’s quota: 18 pages + 9 priority FSRS cards',
        },
      ],
      examFooterNote:
        '100% deterministic calculation from your real FSRS memory curves — zero AI credits used.',
    },
    difference: {
      eyebrow: 'Beyond passive readers & black-box chats',
      title: 'Why Ancora is built differently from NotebookLM, ChatGPT, and standard PDF readers',
      subtitle:
        'Preparing for serious exams or research is not about skimming generic AI summaries—it is about mastering the actual pages of your sources, even scanned or offline.',
      cards: [
        {
          tag: 'Fast Reader + OCR',
          title: 'Open 200 MB PDFs instantly—with built-in OCR for scanned handouts',
          body: 'HTTP Range streaming opens 1,000-page textbooks in under two seconds, while integrated multilingual OCR (EN, IT, FR, DE, ES) turns scanned PDFs into selectable, searchable, highlightable text.',
        },
        {
          tag: 'Multi-Source Projects',
          title: 'Textbook, lecture slides, and videos on one unified desk',
          body: 'Switch active books in the left column without ever losing your Tutor conversation or shared Notebook on the right. Cross-book citations jump straight to the cited page or timestamp.',
        },
        {
          tag: 'Reverse Feynman',
          title: '“Explain it back to the book” with an anti-peek veil and traffic-light feedback',
          body: 'Cover the page so you cannot peek, write your own explanation, and get instant source-grounded feedback (nailed concepts, imprecise phrasing, and missed points with [p. X ↗] links) plus gap flashcards.',
        },
        {
          tag: 'Exam Mode (Pro)',
          title: 'Exam date planner & FSRS mastery thermometer right on the TOC',
          body: 'Set your exam date on any Study Project: Ancora computes your daily deterministic pace (PDF pages, ebook %, video minutes) and projects FSRS retention onto your chapter outline.',
        },
        {
          tag: 'STEM & Math Snip ✂️',
          title: 'Visual crop crosshair for equations, proofs, and diagrams',
          body: 'Drag a rectangle over any dense formula, matrix, or circuit in a PDF and get clear step-by-step KaTeX derivations you can save straight into your Notebook.',
        },
        {
          tag: 'Grounded, bounded AI',
          title: 'Control the exact scope sent to AI—with BYOK or included Pro credits',
          body: 'Current page, chapter, custom range, highlights only, or checked [✓] project sources: inspect word count and estimates upfront using your own API key or Pro credits.',
        },
        {
          tag: 'Full Offline Access',
          title: '“Download to device” for offline PDFs, EPUBs, and lectures',
          body: 'Save full textbooks, EPUBs, and uploaded audio/video locally in the PWA (OPFS/IndexedDB) with cold-start offline launch on planes or trains—everything syncs automatically once back online.',
        },
        {
          tag: 'Synced Video & Audio',
          title: 'Word-level clickable transcripts and low-bandwidth Opus audio mode',
          body: 'Import MP4/MP3 lectures or YouTube links, jump to the exact second from the transcript, highlight spoken lines like book text, and listen smoothly on weak mobile connections.',
        },
        {
          tag: 'FSRS & Anki .apkg Export',
          title: 'Scientific FSRS retention with open Anki and Markdown export',
          body: 'Turn highlights into page-anchored Q&A or Cloze flashcards scheduled by FSRS, and export anytime to native Anki (.apkg / .tsv) or clean Markdown (.md) for Obsidian and Notion.',
        },
      ],
    },
    workflow: {
      eyebrow: 'End-to-end study flow',
      title: 'From first reading to exam day without juggling five disconnected apps',
      steps: [
        {
          num: '01',
          title: 'Gather sources (even scans)',
          body: 'Upload PDFs (with built-in OCR for scans), EPUBs, DOCX, audio, video, or YouTube links into an exam Project—and download them to your device for offline study.',
        },
        {
          num: '02',
          title: 'Read, highlight & snip ✂️',
          body: 'Highlight in 4 editorial pastel colors, take Notebook notes, translate terms in one tap, and visually snip dense formulas for the Math Tutor.',
        },
        {
          num: '03',
          title: 'Test yourself with Feynman',
          body: 'Toggle the anti-peek veil, explain the chapter in your own words, spot missed premises [p. X ↗], or generate cited mind maps and exam mini-quizzes.',
        },
        {
          num: '04',
          title: 'Pace for exam day & export',
          body: 'Follow your Exam Mode daily quota and TOC mastery thermometer, finish offline FSRS reviews, and export freely to Markdown (.md) or Anki (.apkg / .tsv).',
        },
      ],
    },
    trust: {
      eyebrow: 'European privacy & full transparency',
      title: 'Your books, your notes, and your API keys remain strictly yours',
      lead: 'Built in Italy and hosted in the European Union: zero note lock-in, zero advertising trackers, and transparent AI usage.',
      pillars: [
        {
          title: 'European Union infrastructure & GDPR compliance',
          body: 'Databases, uploaded study files, and encrypted backups live on servers in the EU. Every user accesses strictly their own library via short-lived signed URLs.',
        },
        {
          title: 'AES-256-GCM encrypted BYOK or turnkey Pro AI credits',
          body: 'Connect your own OpenRouter, OpenAI, or Anthropic key at raw provider rates, or choose the turnkey Pro Plan with included credits: zero model training on your study texts.',
        },
        {
          title: 'Open portability: Markdown (.md), Anki (.apkg) & GDPR ZIP',
          body: 'Download chapter-ordered Markdown for Obsidian and Notion, native Anki packages (.apkg / .tsv) for Anki Desktop/AnkiDroid, and your full GDPR ZIP archive anytime.',
        },
      ],
    },
    pricing: {
      eyebrow: 'Simple & honest',
      title: 'Start free today with the full core study workflow unlocked',
      subtitle:
        'No 7-day paywall holding your notes hostage: the Free plan covers daily studying, while Pro adds cloud storage, included AI, and Exam Mode.',
      free: {
        badge: 'Available now',
        name: 'Free Plan',
        price: '€0',
        period: 'forever · no credit card required',
        description: 'Full 3-column workspace, Multi-Source Projects, OCR, offline downloads, FSRS, and BYOK AI.',
        features: [
          '2 GB for books & documents (up to 200 MB per PDF/EPUB/DOCX file)',
          '5 GB for video & audio lectures (up to 2 hours per file) + YouTube links',
          'Built-in OCR for scanned PDFs (EN, IT, FR, DE, ES) & full offline device downloads',
          'Unlimited Multi-Source Projects, highlights, Notebooks, and offline FSRS reviews',
          'AI Studio, Reverse Feynman, Math Snip Tutor ✂️, and transcriptions using your BYOK key',
          'Open Markdown (.md), native Anki (.apkg / .tsv), and full GDPR ZIP export always included',
        ],
        cta: 'Create your free account',
      },
      pro: {
        badge: 'AI included + Exam Mode',
        name: 'Pro Plan',
        price: '€7.90/month',
        period: 'or €59/year · cancel anytime',
        description:
          'Expanded EU cloud storage for multi-year degrees, turnkey AI and transcriptions without API keys, plus full Exam Mode.',
        features: [
          '30 GB for textbooks, OCR handouts, papers, and reference documents',
          '50 GB for recorded video lectures and full university courses',
          'Exam Mode on Projects: exam date, daily study plan, FSRS mastery thermometer on TOC & early review',
          'Monthly AI credits and 3 hours of audio transcription included (Tutor, Feynman, AI Studio, Chapters)',
          'Continued full support for your personal BYOK keys alongside included credits',
          'Zero lock-in: if you ever downgrade to Free, all books, notes & cards stay readable and exportable',
        ],
        sessionPassNote:
          'Exams coming up? Exam Session Pass: €19 for 90 days of Pro (including Exam Mode & AI credits), with no automatic renewal.',
        cta: 'Upgrade to Pro',
      },
    },
    faq: {
      eyebrow: 'Frequently asked questions',
      title: 'Everything you need to know before starting',
      items: [
        {
          q: 'How is Ancora different from ChatGPT or NotebookLM?',
          a: 'ChatGPT and NotebookLM put your files behind a chat window separated from the actual reading experience. Ancora keeps your textbook or video lecture open in the center of a 3-column workspace: read 200 MB or OCR-scanned PDFs, highlight, test yourself with Reverse Feynman, pace your exam date with FSRS, and jump across books via verified citations.',
        },
        {
          q: 'Can I use Ancora for free without connecting an AI API key?',
          a: 'Yes, 100%. PDF/EPUB/DOCX readers, OCR for scanned PDFs, full offline device downloads, video/audio players with .srt/.vtt captions, Multi-Source Projects, full-text search, highlights, notes, manual FSRS flashcards, and Markdown/Anki (.apkg) export all work completely free without any API key.',
        },
        {
          q: 'How does OCR for scanned PDFs and photocopied handouts work?',
          a: 'When you upload an image-only scanned PDF, Ancora automatically detects missing text layers and lets you run built-in OCR (Tesseract supporting English, Italian, French, German, and Spanish). Once processed, the PDF becomes selectable, highlightable, full-text searchable, and ready for AI Studio and flashcards.',
        },
        {
          q: 'What are Reverse Feynman and Exam Mode?',
          a: 'Reverse Feynman (“Explain it back to the book”) places an opaque anti-peek veil over your page while you explain what you just read in your own words, then checks your answer strictly against the real text with traffic-light citations and gap flashcards. Exam Mode (included in Pro and the €19 Exam Session Pass) adds an exam countdown, deterministic daily quotas, an FSRS mastery thermometer on your chapter outline, and early pre-exam review.',
        },
        {
          q: 'How does BYOK compare to the Pro Plan with AI included?',
          a: 'With BYOK you paste your own OpenRouter, OpenAI, or Anthropic API key in Profile (encrypted with AES-256-GCM and revocable anytime) and pay raw provider rates. If you prefer zero API setup, the Pro Plan and Exam Session Pass include monthly AI credits and 3 hours of audio transcription out of the box.',
        },
        {
          q: 'Does it work on iPad, Android, iPhone, and fully offline on a plane or train?',
          a: 'Yes. Ancora is an installable PWA for iOS, iPadOS, Android, Windows, macOS, and Linux. Use “Download to device” to store entire PDFs, EPUBs, and uploaded audio/video lectures locally (OPFS/IndexedDB): launch cold with zero connection, read, highlight, and complete FSRS reviews—everything syncs automatically once back online.',
        },
        {
          q: 'Are my highlights and flashcards locked inside Ancora?',
          a: 'Never. Export any book or multi-source Project Notebook to clean Markdown (.md) for Obsidian and Notion, export native Anki decks (.apkg or .tsv by book, #tag, Project, or library), or download your complete GDPR ZIP archive at any time.',
        },
        {
          q: 'Where are my files hosted and how is my privacy protected?',
          a: 'All databases, uploaded study materials, and encrypted backups live on servers in the European Union under GDPR (EU Reg. 2016/679) and Italian data protection law. We never sell data, never use ad trackers, and keep every library strictly private.',
        },
      ],
    },
    guidesSection: {
      eyebrow: 'Practical guides & comparisons',
      title: 'Explore how Ancora fits your study workflow',
      subtitle:
        'Honest comparisons and step-by-step guides on large & OCR PDF textbooks, Reverse Feynman, Exam Mode, FSRS flashcards, Anki .apkg, and Obsidian Markdown.',
      readMore: 'Read guide',
    },
    finalCta: {
      title: 'Bring your textbooks, OCR scans, slides, and lectures together today.',
      subtitle:
        'Open your first study project in under a minute on app.ancora.study — free, private, and EU-hosted.',
      primary: 'Start free on Ancora',
      secondary: 'Already have an account? Sign in',
    },
    footer: {
      tagline: 'Keep the book at the center. Read, test yourself, connect sources, and remember.',
      colProduct: 'Product',
      colGuides: 'Guides & comparisons',
      colLegal: 'Privacy & Legal (Italy / EU)',
      colContacts: 'Contact',
      privacyLink: 'Privacy Policy (GDPR)',
      cookiePolicyLink: 'Cookie Policy',
      termsLink: 'Terms of Use',
      cookiePrefsBtn: 'Cookie preferences',
      copyright: '© 2026 Ancora (ancora.study) · Marco Rocci · Hosted in the European Union.',
    },
    cookieBanner: {
      regionAria: 'Cookie notice and privacy preferences',
      title: 'Cookie Policy & Privacy Preferences',
      bodyHtml:
        'On <strong>ancora.study</strong> we use strictly necessary technical storage to remember your privacy choice and visual theme, and—<strong>only with your explicit consent</strong>—anonymous aggregate EU-hosted analytics (Umami, with zero advertising or cross-site tracking cookies). Closing this banner with <strong>✕</strong> or clicking <strong>“Reject”</strong> continues with strictly necessary technical storage only. Read our <a href="/en/privacy.html" data-inline-link="true" class="underline font-semibold text-ink">Privacy Policy</a> and <a href="/en/cookie-policy.html" data-inline-link="true" class="underline font-semibold text-ink">Cookie Policy</a>.',
      closeAria: 'Close and continue with strictly necessary technical storage only',
      rejectBtn: 'Reject',
      acceptBtn: 'Accept all',
      customizeBtn: 'Customize',
      savePrefsBtn: 'Save my preferences',
      necessaryTitle: 'Strictly necessary technical storage',
      necessaryBadge: 'Always active',
      necessaryDesc:
        'Required to store this cookie choice, your theme preference, and—on app.ancora.study—maintain secure authentication and CSRF protection. Exempt from prior consent under EU ePrivacy / Italian Garante guidelines.',
      analyticsTitle: 'Anonymous aggregate analytics (EU self-hosted Umami)',
      analyticsDesc:
        'Helps us understand aggregate page visits without third-party cookies and without tracking you across websites.',
      savedFeedback: 'Privacy preferences saved.',
    },
  },
};
