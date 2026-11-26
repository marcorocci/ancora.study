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
    },
    altPaths: {
      home: '/en/',
      privacy: '/en/privacy.html',
      cookies: '/en/cookie-policy.html',
      terms: '/en/terms.html',
      guideNotebooklm: '/en/notebooklm-alternative',
      guidePdf: '/en/study-pdf-textbooks',
      guideFsrs: '/en/pdf-to-fsrs-flashcards',
    },
    meta: {
      title: 'Ancora — App per studiare PDF, EPUB e video con AI e flashcard FSRS',
      description:
        'Studia PDF universitari fino a 200 MB, dispense e videolezioni in un workspace a 3 colonne: sottolinea, usa il Tutor AI con citazioni alla pagina e ripassa con FSRS. Gratis, server UE.',
      canonical: 'https://ancora.study/',
      ogLocale: 'it_IT',
      ogLocaleAlternate: 'en_US',
      ogImage: 'https://ancora.study/og-cover.png',
      ogImageAlt:
        'Ancora — Workspace a 3 colonne per studiare PDF, EPUB e videolezioni con Tutor AI citato e flashcard FSRS',
    },
    nav: {
      ariaLabel: 'Navigazione principale',
      skipToContent: 'Salta al contenuto principale',
      workflow: 'Come funziona',
      projects: 'Progetti Multi-Fonte',
      difference: 'Perché Ancora',
      pricing: 'Prezzi',
      faq: 'FAQ',
      signIn: 'Accedi',
      startFree: 'Inizia gratis',
      themeToggleAria: 'Cambia tema chiaro o scuro',
      mobileMenuAria: 'Apri o chiudi il menu di navigazione',
    },
    hero: {
      eyebrow: 'App di studio gratuita · Server in UE · PDF, EPUB, DOCX, Video e YouTube',
      titleLine1: 'Il libro resta al centro.',
      titleLine2: 'Tutto il tuo studio vive intorno.',
      subtitle:
        'L’app per studiare PDF universitari fino a 200 MB, dispense, EPUB e videolezioni senza nascondere i testi dietro una chat opaca: leggi in un Workspace a 3 colonne, incrocia più fonti con citazioni cliccabili alla pagina esatta e trasforma ciò che evidenzi in flashcard FSRS.',
      ctaPrimary: 'Crea account gratuito',
      ctaSecondary: 'Prova il workspace qui sotto',
      trustNote:
        'Piano Free incluso (2 GB documenti + 5 GB media) · Nessuna carta richiesta · Esportazione Markdown libera',
    },
    showcase: {
      sectionAria: 'Anteprima interattiva del Workspace a 3 colonne di Ancora',
      tabsAria: 'Modalità del workspace interattivo',
      tabs: {
        projects: '1. Progetti Multi-Sorgente',
        snip: '2. Ritaglio Formule ✂️',
        studio: '3. Mappe & Quiz AI',
        fsrs: '4. Ripasso FSRS Offline',
      },
      projectHeaderTitle: 'Esame Algoritmi — Sessione Estiva',
      projectSubCormen: 'Introduction to Algorithms · Pag. 658 di 1312 · 50%',
      projectSubSlides: 'Slide Corso Grafi · Pag. 14 di 38 · 37%',
      sourcesHeader: 'Sorgenti (3)',
      activeBadge: 'Attiva',
      source1Title: 'Introduction to Algorithms',
      source1Meta: 'PDF · 1312 pag.',
      source2Title: 'Slide Corso Grafi',
      source2Meta: 'PDF · 38 pag.',
      source3Title: 'Lezione Dijkstra — Prof. Rossi',
      source3Meta: 'YouTube · 42 min',
      uploadOnFlyBadge: '+ Carica file o link al volo nel progetto',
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
        'Attenzione: in presenza anche di un solo arco con peso negativo, l’invariante golosa diamentralmente cade; occorre passare a Bellman-Ford.',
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
      studioScopeBadge: 'Ambito controllato: Sorgenti [✓] (3) · ~1.840 parole · stima ~$0.003 USD',
      mindmapTitle: 'Mappa concettuale multi-sorgente',
      quizTitle: 'Mini-quiz di autovalutazione (clicca una risposta)',
      quizQuestion: 'Perché Dijkstra fallisce se esiste un arco (u, v) con peso negativo?',
      quizOptA: 'A. Perché la coda di priorità va in ciclo infinito sugli archi uscenti',
      quizOptB:
        'B. Perché assume che aggiungere archi futuri non possa mai ridurre un cammino già chiuso in S',
      quizOptC: 'C. Perché richiede che il grafo sia aciclico orientato (DAG)',
      quizFeedbackWrong: 'Non esatto: riprova osservando l’invariante dell’insieme S a pag. 658.',
      quizFeedbackRight:
        'Esatto! L’invariante golosa assume pesi w(u,v) ≥ 0. Fonte verificata: [Manuale · p. 658 ↗] e [Slide · p. 14 ↗].',
      fsrsBadge: 'Sessione FSRS · 4 minuti stimati · Funziona anche offline',
      fsrsDeckLabel: 'Progetto: Esame Algoritmi · Da «Slide Corso Grafi»',
      fsrsQuestion:
        'Qual è la complessità di Dijkstra con {{Heap Binario}} su lista di adiacenza e quale vincolo sui pesi richiede?',
      fsrsAnswer:
        'Complessità O((V + E) log V), purché tutti i pesi degli archi siano non negativi: w(u, v) ≥ 0.',
      fsrsRevealBtn: 'Mostra risposta',
      fsrsHideBtn: 'Nascondi risposta',
      fsrsOpenBook: 'Apri nel libro · pag. 14 ↗',
      fsrsRatings: ['Ripeti · 10m', 'Difficile · 2g', 'Bene · 6g', 'Facile · 15g'],
    },
    difference: {
      eyebrow: 'Oltre i lettori passivi e le chat opache',
      title: 'Perché Ancora è diversa da NotebookLM, ChatGPT e dai normali lettori PDF',
      subtitle:
        'Studiare per un esame universitario o una ricerca non significa farsi fare un riassunto generico, ma padroneggiare le pagine vere dei tuoi testi.',
      cards: [
        {
          tag: 'Lettura istantanea',
          title: 'PDF da 200 MB aperti subito, in pagina singola o scorrimento continuo',
          body: 'Grazie allo streaming HTTP Range e alla virtualizzazione delle pagine, apri tomi universitari in meno di due secondi su PC, tablet e smartphone, ritrovando sempre il rigo esatto.',
        },
        {
          tag: 'Progetti Multi-Sorgente',
          title: 'Manuale, slide del docente e videolezioni nello stesso tavolo di lavoro',
          body: 'Cambi libro a sinistra con un clic senza mai smontare il Tutor o il Quaderno a destra. Le citazioni incrociate aprono da sole il documento citato alla pagina o al minuto giusto.',
        },
        {
          tag: 'Zero allucinazioni fuori contesto',
          title: 'Decidi tu al millimetro cosa legge l’intelligenza artificiale',
          body: 'Pagina corrente, capitolo, intervallo di pagine, sole sottolineature o sorgenti spuntate [✓] del progetto: vedi numero di parole e costo stimato prima di generare.',
        },
        {
          tag: 'STEM & Formule',
          title: 'Mirino di ritaglio ✂️ per equazioni, grafici e tabelle complesse',
          body: 'Quando il testo di un PDF scientifico non basta, ritagli un rettangolo attorno a una dimostrazione o a un circuito e ottieni spiegazioni nitide passo-passo in simboli matematici.',
        },
        {
          tag: 'Video & Audio sincronizzati',
          title: 'Trascrizioni cliccabili parola per parola e modalità solo-audio leggera',
          body: 'Importa lezioni MP4/MP3 o link YouTube, salta al secondo esatto dalla trascrizione, sottolinea il parlato come fosse un libro e ascolta in Opus 48 kbps anche sotto rete mobile debole.',
        },
        {
          tag: 'Memoria FSRS scientifica',
          title: 'Dal passaggio evidenziato alla flashcard programmata in 2 tocchi',
          body: 'L’algoritmo FSRS (Free Spaced Repetition Scheduler) calcola il momento ideale prima che tu dimentichi. Ripassi in coda anche in treno senza rete e torni sempre alla pagina originale.',
        },
      ],
    },
    workflow: {
      eyebrow: 'Il metodo completo',
      title: 'Dal primo capitolo letto al giorno dell’esame, senza cambiare 5 app',
      steps: [
        {
          num: '01',
          title: 'Raccogli le tue fonti',
          body: 'Carica PDF, EPUB, DOCX, audio, video o link YouTube nella Libreria — oppure importali direttamente al volo dentro un nuovo Progetto d’esame.',
        },
        {
          num: '02',
          title: 'Leggi, sottolinea e traduci',
          body: 'Evidenzia in 4 colori pastello, scrivi note a margine, traduci passaggi in un tocco e ritaglia formule o schemi senza mai perdere la concentrazione.',
        },
        {
          num: '03',
          title: 'Sintetizza e mettiti alla prova',
          body: 'Genera riassunti strutturati, mappe concettuali navigabili, mazzi di flashcard e mini-quiz d’esame ancorati alle pagine reali con link [p. X ↗].',
        },
        {
          num: '04',
          title: 'Fissa nella memoria ed esporta',
          body: 'Completa la sessione giornaliera FSRS da 5 minuti su telefono o PC ed esporta quando vuoi l’intero Quaderno del libro o del progetto in Markdown (.md) pulito.',
        },
      ],
    },
    trust: {
      eyebrow: 'Privacy europea & trasparenza totale',
      title: 'I tuoi libri, i tuoi appunti e le tue chiavi restano sotto il tuo controllo',
      lead: 'Ancora nasce in Italia con un principio semplice: nessun lock-in sui tuoi appunti, nessuna profilazione pubblicitaria e costi AI trasparenti al centesimo.',
      pillars: [
        {
          title: 'Infrastruttura nell’Unione Europea e conformità GDPR',
          body: 'Database, file di studio e backup cifrati risiedono su server nell’Unione Europea. Ogni utente accede esclusivamente alla propria libreria tramite URL firmati temporanei.',
        },
        {
          title: 'Chiave AI personale (BYOK) cifrata AES-256-GCM',
          body: 'Colleghi la tua chiave OpenRouter, OpenAI o Anthropic: paghi solo il consumo vivo del provider (spesso pochi millesimi di euro a capitolo), senza abbonamenti AI gonfiati.',
        },
        {
          title: 'Portabilità aperta in Markdown (.md) e archivio ZIP',
          body: 'Scarichi in qualsiasi istante sottolineature, note e sintesi in Markdown ordinato per capitolo o per Progetto (perfetto per Obsidian e Notion), oltre all’export completo GDPR.',
        },
      ],
    },
    pricing: {
      eyebrow: 'Semplice e onesto',
      title: 'Inizia gratis oggi, con tutti gli strumenti di studio sbloccati',
      subtitle:
        'Nessun periodo di prova che blocca i tuoi appunti dopo 7 giorni: il piano Free è completo per studiare davvero.',
      free: {
        badge: 'Disponibile subito',
        name: 'Piano Free',
        price: '0 €',
        period: 'per sempre · nessuna carta richiesta',
        description: 'Tutto il workspace di lettura, Progetti multi-sorgente, FSRS e AI con chiave propria (BYOK).',
        features: [
          '2 GB per libri e documenti (fino a 200 MB per singolo file PDF/EPUB/DOCX)',
          '5 GB per videolezioni e audio (fino a 2 ore per file) + link YouTube',
          'Progetti di studio multi-sorgente, sottolineature e Quaderno illimitati',
          'Studio AI, Tutor matematico ✂️ e trascrizioni con la tua chiave API (BYOK)',
          'Ripasso programmato FSRS anche offline su smartphone, tablet e PC',
          'Esportazione Markdown (.md) e archivio completo dati ZIP sempre inclusi',
        ],
        cta: 'Crea il tuo account gratis',
      },
      pro: {
        badge: 'AI inclusa',
        name: 'Piano Pro',
        price: '7,90 €/mese',
        period: 'oppure 59 €/anno · disdici quando vuoi',
        description:
          'Più spazio cloud per intere lauree e dottorati, con AI e trascrizioni già incluse: nessuna chiave API da creare.',
        features: [
          '30 GB per libri, manuali e pubblicazioni scientifiche',
          '50 GB per videolezioni registrate e corsi completi',
          'Crediti AI mensili e 3 ore di trascrizione audio inclusi (Tutor, Studio AI, Capitoli)',
          'Piena compatibilità continua anche con le tue chiavi personali BYOK',
          'Nessun vincolo: se torni a Free i tuoi appunti e flashcard restano esportabili',
        ],
        sessionPassNote:
          'Sotto esame? Pass Sessione d’Esame: 19 € per 90 giorni di Pro, senza rinnovo automatico.',
        cta: 'Passa a Pro',
      },
    },
    faq: {
      eyebrow: 'Domande frequenti',
      title: 'Tutto quello che serve sapere prima di iniziare',
      items: [
        {
          q: 'Cosa cambia concretamente rispetto a ChatGPT o NotebookLM?',
          a: 'In ChatGPT o NotebookLM carichi file in una scatola nera e parli con una chat separata dal testo. In Ancora il libro o la lezione video sono aperti davanti a te al centro dello schermo: sottolinei, scorri, cambi fonte nel Progetto, vedi esattamente quale pagina viene letta dall’AI, salti tra documenti con citazioni verificabili e trasformi subito i concetti in flashcard FSRS.',
        },
        {
          q: 'Posso usare Ancora gratis anche senza collegare una chiave AI?',
          a: 'Assolutamente sì. Lettori PDF/EPUB/DOCX, player video/audio con sottotitoli .srt/.vtt, Progetti multi-sorgente, ricerca full-text, sottolineature, note, creazione manuale di flashcard, algoritmo di ripasso FSRS offline ed esportazione Markdown funzionano al 100% gratuitamente senza alcuna chiave API.',
        },
        {
          q: 'Come funziona la modalità BYOK (chiave propria) e quanto si spende?',
          a: 'Nel Profilo puoi incollare una chiave personale di OpenRouter, OpenAI o Anthropic (custodita cifrata AES-256-GCM sul server e revocabile in un clic). Prima di ogni generazione su capitoli lunghi o più fonti vedi la stima preventiva: con modelli moderni come GPT-4o mini o Gemini Flash riassumere un capitolo costa tipicamente meno di mezzo centesimo di euro.',
        },
        {
          q: 'Dove vengono ospitati i miei libri e come tutelate la privacy in Italia e UE?',
          a: 'Tutti i database, i file caricati e i backup cifrati risiedono su server nell’Unione Europea nel pieno rispetto del GDPR (Reg. UE 2016/679) e del Codice Privacy italiano. Non vendiamo dati a terzi, non usiamo cookie pubblicitari e nessun altro utente può vedere i tuoi file.',
        },
        {
          q: 'Funziona su iPad, Android, iPhone e quando sono in treno senza connessione?',
          a: 'Sì: Ancora è una Web App progressiva (PWA) installabile sulla schermata Home di iOS, iPadOS, Android, Windows, macOS e Linux. Le sessioni di ripasso FSRS e le annotazioni funzionano anche offline e si sincronizzano automaticamente appena torni in rete.',
        },
        {
          q: 'I miei appunti restano bloccati dentro Ancora?',
          a: 'Mai. Con un clic esporti il Quaderno di ogni libro o dell’intero Progetto in formato Markdown (.md) pulito con citazioni e pagine, pronto per Obsidian, Notion o la stampa, oppure scarichi l’intero archivio ZIP con note e flashcard CSV.',
        },
      ],
    },
    guidesSection: {
      eyebrow: 'Guide e confronti pratici',
      title: 'Approfondisci come studiare con Ancora',
      subtitle:
        'Confronti trasparenti e flussi reali per preparare esami universitari, materie STEM e ripassi FSRS.',
      readMore: 'Leggi la guida',
    },
    finalCta: {
      title: 'Metti ordine tra libri, slide e lezioni già da oggi.',
      subtitle:
        'Apri il tuo primo progetto di studio in meno di un minuto su app.ancora.study — gratuito, privato ed europeo.',
      primary: 'Inizia gratis su Ancora',
      secondary: 'Hai già un account? Accedi',
    },
    footer: {
      tagline: 'Il libro al centro. Leggi, collega le fonti, ricorda nel tempo.',
      colProduct: 'Prodotto',
      colGuides: 'Guide e confronti',
      colLegal: 'Privacy & Note legali (Italia / UE)',
      colContacts: 'Contatti',
      privacyLink: 'Informativa Privacy (GDPR)',
      cookiePolicyLink: 'Cookie Policy',
      termsLink: 'Termini d’uso',
      cookiePrefsBtn: 'Preferenze cookie',
      copyright: '© 2026 Ancora (ancora.study). Server nell’Unione Europea.',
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
    },
    altPaths: {
      home: '/',
      privacy: '/privacy.html',
      cookies: '/cookie-policy.html',
      terms: '/terms.html',
      guideNotebooklm: '/alternativa-notebooklm',
      guidePdf: '/studiare-pdf-universitari',
      guideFsrs: '/flashcard-fsrs-da-pdf',
    },
    meta: {
      title: 'Ancora — PDF, EPUB & Lecture Study App with Cited AI & FSRS Cards',
      description:
        'Study 200 MB PDF textbooks, slides, and video lectures in a 3-column workspace. Highlight, ask a cited AI Tutor, snip math formulas, and retain with offline FSRS. Free, EU-hosted.',
      canonical: 'https://ancora.study/en/',
      ogLocale: 'en_US',
      ogLocaleAlternate: 'it_IT',
      ogImage: 'https://ancora.study/og-cover-en.png',
      ogImageAlt:
        'Ancora — 3-column study workspace for PDFs, EPUBs, and video lectures with cited AI Tutor and FSRS flashcards',
    },
    nav: {
      ariaLabel: 'Main navigation',
      skipToContent: 'Skip to main content',
      workflow: 'How it works',
      projects: 'Multi-Source Projects',
      difference: 'Why Ancora',
      pricing: 'Pricing',
      faq: 'FAQ',
      signIn: 'Sign in',
      startFree: 'Start free',
      themeToggleAria: 'Toggle light or dark theme',
      mobileMenuAria: 'Open or close navigation menu',
    },
    hero: {
      eyebrow: 'Free Study App · Hosted in the EU · PDF, EPUB, DOCX, Video & YouTube',
      titleLine1: 'Your book stays at the center.',
      titleLine2: 'Your entire study workflow lives around it.',
      subtitle:
        'The study app built for 200 MB PDF textbooks, lecture slides, EPUBs, and videos—not another black-box chat: read in a unified 3-column Workspace, cross-reference sources with exact clickable citations, and turn highlights into offline FSRS flashcards.',
      ctaPrimary: 'Create free account',
      ctaSecondary: 'Try the live workspace below',
      trustNote:
        'Free Plan included (2 GB docs + 5 GB media) · No credit card required · Always-free Markdown export',
    },
    showcase: {
      sectionAria: 'Interactive preview of the Ancora 3-column Study Workspace',
      tabsAria: 'Interactive workspace modes',
      tabs: {
        projects: '1. Multi-Source Projects',
        snip: '2. Formula Snip ✂️',
        studio: '3. AI Mind Maps & Quizzes',
        fsrs: '4. Offline FSRS Review',
      },
      projectHeaderTitle: 'Algorithms Exam — Summer Session',
      projectSubCormen: 'Introduction to Algorithms · Page 658 of 1312 · 50%',
      projectSubSlides: 'Graph Course Slides · Page 14 of 38 · 37%',
      sourcesHeader: 'Sources (3)',
      activeBadge: 'Active',
      source1Title: 'Introduction to Algorithms',
      source1Meta: 'PDF · 1312 pp.',
      source2Title: 'Graph Course Slides',
      source2Meta: 'PDF · 38 pp.',
      source3Title: 'Dijkstra Lecture — Prof. Rossi',
      source3Meta: 'YouTube · 42 min',
      uploadOnFlyBadge: '+ Upload file or paste link on the fly',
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
      studioScopeBadge: 'Bounded scope: Checked sources [✓] (3) · ~1,840 words · est. ~$0.003 USD',
      mindmapTitle: 'Multi-source Concept Mind Map',
      quizTitle: 'Self-test Exam Quiz (click an answer)',
      quizQuestion: 'Why does Dijkstra fail when a graph contains a negative-weight edge (u, v)?',
      quizOptA: 'A. Because the priority queue enters an infinite loop on outgoing edges',
      quizOptB:
        'B. Because it assumes adding future edges can never shorten a path already finalized in S',
      quizOptC: 'C. Because it requires the graph to be a Directed Acyclic Graph (DAG)',
      quizFeedbackWrong: 'Not quite: check the greedy invariant for set S on page 658 and try again.',
      quizFeedbackRight:
        'Correct! The greedy invariant requires w(u,v) ≥ 0. Verified sources: [Textbook · p. 658 ↗] & [Slides · p. 14 ↗].',
      fsrsBadge: 'FSRS Session · ~4 min due · Works offline too',
      fsrsDeckLabel: 'Project: Algorithms Exam · From “Graph Course Slides”',
      fsrsQuestion:
        'What is the time complexity of Dijkstra with a {{Binary Heap}} on adjacency lists, and what edge constraint applies?',
      fsrsAnswer:
        'Time complexity O((V + E) log V), provided every edge weight is non-negative: w(u, v) ≥ 0.',
      fsrsRevealBtn: 'Show answer',
      fsrsHideBtn: 'Hide answer',
      fsrsOpenBook: 'Open in book · page 14 ↗',
      fsrsRatings: ['Again · 10m', 'Hard · 2d', 'Good · 6d', 'Easy · 15d'],
    },
    difference: {
      eyebrow: 'Beyond passive readers & black-box chats',
      title: 'Why Ancora is built differently from NotebookLM, ChatGPT, and standard PDF readers',
      subtitle:
        'Preparing for serious exams or research is not about skimming generic AI summaries—it is about mastering the actual pages of your sources.',
      cards: [
        {
          tag: 'Instant reading',
          title: 'Open 200 MB textbooks in under two seconds—paginated or smooth vertical scroll',
          body: 'HTTP Range streaming and virtualized page rendering let you jump across 1,000-page textbooks effortlessly on desktop, tablet, and phone, syncing your exact spot.',
        },
        {
          tag: 'Multi-Source Projects',
          title: 'Textbook, lecture slides, and videos on one unified desk',
          body: 'Switch active books in the left column without ever losing your Tutor conversation or shared Notebook on the right. Cross-book citations jump straight to the cited source.',
        },
        {
          tag: 'Bounded, grounded AI',
          title: 'You control the exact scope sent to AI—down to the page',
          body: 'Current page, chapter, custom page range, highlights only, or checked [✓] project sources: inspect word count and estimated cost before generating.',
        },
        {
          tag: 'STEM & Math Snip',
          title: 'Visual crop crosshair ✂️ for equations, proofs, and diagrams',
          body: 'Drag a rectangle over any dense formula, table, or circuit in a PDF and get clear step-by-step mathematical explanations you can save right into your Notebook.',
        },
        {
          tag: 'Synced Video & Audio',
          title: 'Word-level clickable transcripts and low-bandwidth Opus audio mode',
          body: 'Import MP4/MP3 lectures or YouTube links, jump to the exact timestamp from the transcript, highlight spoken lines like book text, and listen smoothly on slow connections.',
        },
        {
          tag: 'Scientific FSRS Memory',
          title: 'From highlighted passage to scheduled flashcard in 2 taps',
          body: 'Powered by FSRS (Free Spaced Repetition Scheduler) to review right before forgetting—even offline on the train—with one-tap jump back to the exact book page or video second.',
        },
      ],
    },
    workflow: {
      eyebrow: 'End-to-end study flow',
      title: 'From first reading to exam day without juggling five disconnected apps',
      steps: [
        {
          num: '01',
          title: 'Gather your sources',
          body: 'Upload PDF, EPUB, DOCX, audio, video, or YouTube links to your Library—or import new sources on the fly straight inside an exam Project.',
        },
        {
          num: '02',
          title: 'Read, highlight & translate',
          body: 'Highlight in 4 editorial pastel colors, jot margin notes, translate selections in one tap, and snip dense formulas without breaking flow.',
        },
        {
          num: '03',
          title: 'Synthesize & test yourself',
          body: 'Generate structured summaries, navigable mind maps, flashcard decks, and exam quizzes anchored to verified [p. X ↗] citations.',
        },
        {
          num: '04',
          title: 'Retain with FSRS & export freely',
          body: 'Complete 5-minute daily FSRS reviews on mobile or desktop, and export your entire book or project Notebook to clean Markdown (.md) anytime.',
        },
      ],
    },
    trust: {
      eyebrow: 'European privacy & full transparency',
      title: 'Your books, your notes, and your API keys remain strictly yours',
      lead: 'Built in Italy and hosted in the European Union: zero note lock-in, zero advertising trackers, and penny-transparent AI usage.',
      pillars: [
        {
          title: 'European Union infrastructure & GDPR compliance',
          body: 'Databases, uploaded study files, and encrypted backups live on servers in the EU. Every user accesses strictly their own library via short-lived signed URLs.',
        },
        {
          title: 'AES-256-GCM encrypted Bring-Your-Own-Key (BYOK)',
          body: 'Connect your own OpenRouter, OpenAI, or Anthropic key: pay raw provider token rates (often fractions of a cent per chapter) with zero markup.',
        },
        {
          title: 'Open Markdown (.md) & full GDPR ZIP portability',
          body: 'Download highlights, notes, and syntheses as clean chapter-ordered Markdown (ready for Obsidian or Notion) plus full CSV/ZIP data export whenever you want.',
        },
      ],
    },
    pricing: {
      eyebrow: 'Simple & honest',
      title: 'Start free today with the full study workflow unlocked',
      subtitle:
        'No 7-day paywall holding your notes hostage: the Free plan gives you every core study tool.',
      free: {
        badge: 'Available now',
        name: 'Free Plan',
        price: '€0',
        period: 'forever · no credit card required',
        description: 'Full 3-column workspace, Multi-Source Projects, FSRS spaced repetition, and BYOK AI.',
        features: [
          '2 GB for books & documents (up to 200 MB per PDF/EPUB/DOCX file)',
          '5 GB for video & audio lectures (up to 2 hours per file) + YouTube links',
          'Unlimited Multi-Source Projects, highlights, and unified Notebooks',
          'AI Studio, Math Snip Tutor ✂️, and transcriptions using your API key (BYOK)',
          'Offline-ready FSRS spaced repetition across phone, tablet, and desktop',
          'Markdown (.md) export and full GDPR ZIP data archive always included',
        ],
        cta: 'Create your free account',
      },
      pro: {
        badge: 'AI included',
        name: 'Pro Plan',
        price: '€7.90/month',
        period: 'or €59/year · cancel anytime',
        description:
          'Expanded EU cloud storage for multi-year libraries, with AI and transcriptions already included: no API key to create.',
        features: [
          '30 GB for textbooks, papers, and reference documents',
          '50 GB for recorded video lectures and full university courses',
          'Monthly AI credits and 3 hours of audio transcription included (Tutor, AI Studio, Chapters)',
          'Continued full support for your personal BYOK keys as well',
          'Zero lock-in: if you ever downgrade to Free, all notes & cards stay exportable',
        ],
        sessionPassNote:
          'Exams coming up? Exam Session Pass: €19 for 90 days of Pro, with no automatic renewal.',
        cta: 'Upgrade to Pro',
      },
    },
    faq: {
      eyebrow: 'Frequently asked questions',
      title: 'Everything you need to know before starting',
      items: [
        {
          q: 'How is Ancora different from ChatGPT or NotebookLM?',
          a: 'ChatGPT and NotebookLM put your files behind a chat window separated from the actual reading experience. Ancora keeps your textbook or video lecture open in the center of a 3-column workspace: you read, highlight, switch project sources, control the exact page range sent to AI, jump across books via verified citations, and review flashcards with FSRS.',
        },
        {
          q: 'Can I use Ancora for free without connecting an AI API key?',
          a: 'Yes, 100%. PDF/EPUB/DOCX readers, video/audio players with .srt/.vtt captions, Multi-Source Projects, full-text search, highlights, notes, manual flashcards, offline FSRS scheduling, and Markdown export all work completely free without any API key.',
        },
        {
          q: 'How does BYOK (Bring Your Own Key) work and what does it cost?',
          a: 'In your Profile you can paste an API key from OpenRouter, OpenAI, or Anthropic (stored encrypted with AES-256-GCM and revocable anytime). Before long-chapter or multi-source runs, Ancora shows a cost estimate: with modern models like GPT-4o mini or Gemini Flash, summarizing a chapter typically costs less than half a euro cent.',
        },
        {
          q: 'Where are my files hosted and how is my privacy protected?',
          a: 'All databases, uploaded study materials, and encrypted backups are hosted on servers in the European Union under GDPR (EU Reg. 2016/679) and Italian data protection law. We never sell data, never use ad trackers, and keep every library strictly private.',
        },
        {
          q: 'Does it work on iPad, Android, iPhone, and offline on a train?',
          a: 'Yes. Ancora is an installable Progressive Web App (PWA) for iOS, iPadOS, Android, Windows, macOS, and Linux. Scheduled FSRS review decks and annotations work offline and sync automatically once you reconnect.',
        },
        {
          q: 'Are my highlights and notes locked inside Ancora?',
          a: 'Never. Export any book or multi-source Project Notebook to clean Markdown (.md) with page citations—ready for Obsidian or Notion—or download a full ZIP archive with Markdown notes and CSV flashcards at any time.',
        },
      ],
    },
    guidesSection: {
      eyebrow: 'Practical guides & comparisons',
      title: 'Explore how Ancora fits your study workflow',
      subtitle:
        'Honest comparisons and step-by-step guides for large PDF textbooks, STEM formulas, FSRS flashcards, and Obsidian Markdown.',
      readMore: 'Read guide',
    },
    finalCta: {
      title: 'Bring your textbooks, slides, and lectures together today.',
      subtitle:
        'Open your first study project in under a minute on app.ancora.study — free, private, and EU-hosted.',
      primary: 'Start free on Ancora',
      secondary: 'Already have an account? Sign in',
    },
    footer: {
      tagline: 'Keep the book at the center. Read, connect sources, remember.',
      colProduct: 'Product',
      colGuides: 'Guides & comparisons',
      colLegal: 'Privacy & Legal (Italy / EU)',
      colContacts: 'Contact',
      privacyLink: 'Privacy Policy (GDPR)',
      cookiePolicyLink: 'Cookie Policy',
      termsLink: 'Terms of Use',
      cookiePrefsBtn: 'Cookie preferences',
      copyright: '© 2026 Ancora (ancora.study). Hosted in the European Union.',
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
