export const LEGAL_COPY = {
  it: {
    backHome: 'Torna alla home',
    lastUpdated: 'Ultimo aggiornamento: 30 novembre 2026',
    openCookieModalBtn: 'Modifica le tue preferenze cookie ora',
    privacy: {
      metaTitle: 'Informativa sulla Privacy (GDPR) — Ancora',
      metaDescription:
        'Informativa GDPR (Reg. UE 2016/679 e D.Lgs. 196/2003) sul trattamento dei dati personali per ancora.study e app.ancora.study su server UE.',
      title: 'Informativa sulla Privacy (GDPR)',
      intro:
        'Ai sensi degli artt. 13 e 14 del Regolamento (UE) 2016/679 («GDPR») e del D.Lgs. 196/2003 (Codice in materia di protezione dei dati personali, come modificato dal D.Lgs. 101/2018), questa informativa descrive come Ancora (ancora.study e app.ancora.study) tratta i dati personali degli utenti. Ogni utente accede esclusivamente ai propri file, progetti, sottolineature, note e flashcard.',
      sections: [
        {
          title: '1. Titolare del trattamento e contatti privacy',
          body: 'Il Titolare del trattamento dei dati personali è Marco Rocci (Italia). Per qualsiasi richiesta relativa al trattamento dei dati personali, all’esercizio dei diritti GDPR o a chiarimenti su questa informativa puoi scrivere in ogni momento all’indirizzo dedicato privacy@ancora.study oppure a info@ancora.study.',
        },
        {
          title: '2. Base giuridica, finalità e localizzazione nell’Unione Europea',
          body: 'Il trattamento avviene per l’esecuzione del servizio richiesto dall’utente (art. 6, par. 1, lett. b GDPR), per obblighi di legge e sicurezza informatica (art. 6, par. 1, lett. c/f GDPR) e, limitatamente alle statistiche aggregate opzionali sulla landing page o alla trascrizione audio su richiesta, previo consenso esplicito (art. 6, par. 1, lett. a GDPR). Il database e lo storage dei file risiedono su server situati nell’Unione Europea; le email transazionali di servizio vengono inviate tramite Mailgun nella regione UE (api.eu.mailgun.net).',
        },
        {
          title: '3. Chiavi AI personali (BYOK) e trascrizione audio su richiesta',
          body: 'Con la modalità BYOK (Bring Your Own Key), eventuali chiavi OpenRouter, OpenAI o Anthropic inserite dall’utente sono custodite cifrate AES-256-GCM e usate esclusivamente quando l’utente avvia esplicitamente un’azione AI o una trascrizione audio (previo consenso dedicato). Ancora non vende dati a terzi e non scrive nei propri log applicativi il contenuto dei passaggi o delle trascrizioni.',
        },
        {
          title: '4. Cookie e strumenti di tracciamento',
          body: 'Sul sito vetrina ancora.study e sull’applicazione app.ancora.study non vengono mai utilizzati cookie di profilazione pubblicitaria né traccianti di terze parti. Gli strumenti tecnici necessari e la misurazione statistica anonima opzionale (Umami self-hosted in UE, soggetta a blocco preventivo fino ad eventuale accettazione) sono descritti in dettaglio nella Cookie Policy dedicata.',
        },
        {
          title: '5. Conservazione dei dati, contenuti offline e account gratuiti inattivi',
          body: 'I dati restano attivi finché mantieni l’account. Quando elimini l’account dal Profilo, righe del database e file nello storage vengono cancellati immediatamente (e decadono dai backup cifrati entro 30 giorni). Se scegli di rendere disponibili offline singoli libri o audio su un dispositivo, la copia locale resta salvata nello storage del browser (OPFS o IndexedDB), separata per account all’interno dell’app ma non cifrata sul disco locale, finché non la rimuovi dal Profilo o elimini l’account. Per gli account Free senza accessi per 12 mesi inviamo un preavviso via email; dopo 13 mesi di inattività i file caricati vengono rimossi, mentre un singolo accesso azzera il conteggio.',
        },
        {
          title: '6. Diritti dell’interessato (artt. 15–22 GDPR) e reclamo al Garante',
          body: 'Hai diritto di accesso, rettifica, cancellazione («diritto all’oblio»), limitazione, portabilità dei dati (tramite esportazione autonoma ZIP, Markdown .md, Anki .apkg/.tsv e CSV dal Profilo) e revoca del consenso in qualsiasi momento senza pregiudicare la liceità del trattamento precedente. Hai inoltre il diritto di proporre reclamo all’Autorità Garante per la protezione dei dati personali (Piazza Venezia 11, 00187 Roma — www.garanteprivacy.it).',
        },
      ],
      providersTitle: 'Fornitori e responsabili esterni del trattamento',
      providersCols: ['Fornitore', 'Dati trattati', 'Localizzazione'],
      providers: [
        ['Infrastruttura VPS europea', 'Database applicativo e file di studio caricati', 'Unione Europea'],
        ['Storage esterno backup', 'Copie di backup cifrate (restic)', 'Unione Europea'],
        ['Mailgun EU', 'Indirizzo email e messaggi transazionali di servizio', 'Unione Europea (api.eu.mailgun.net)'],
        ['Google (solo se scelto dall’utente)', 'Accesso OAuth Google e sottotitoli YouTube propri', 'Secondo i termini Google'],
        [
          'OpenRouter, OpenAI, Anthropic (solo BYOK su richiesta)',
          'Passaggi di testo/immagini/audio inviati con chiave personale dell’utente',
          'Secondo l’informativa del provider scelto (anche extra-UE con garanzie SCC)',
        ],
        [
          'OpenRouter e OpenAI (Piano Pro, AI inclusa)',
          'Passaggi di testo/immagini/audio inviati solo su richiesta con le chiavi server di Ancora: nessun addestramento sui dati dell’utente e nessun testo nei log di Ancora',
          'Secondo l’informativa del provider (anche extra-UE con garanzie SCC)',
        ],
        [
          'Paddle.com Market Ltd (Merchant of Record)',
          'Pagamenti, IVA e fatturazione del Piano Pro: Ancora non riceve né conserva mai i dati della carta',
          'Regno Unito e Unione Europea, secondo l’informativa Paddle',
        ],
      ],
      retentionTitle: 'Tabella dei tempi di conservazione',
      retentionCols: ['Categoria di dato', 'Periodo di conservazione'],
      retentions: [
        ['Account attivo', 'Finché l’account resta attivo'],
        ['Account eliminato dall’utente', 'Cancellazione immediata da DB e S3; rimozione dai backup cifrati entro 30 giorni'],
        ['Sottolineature, note e carte cestinate', 'Rimozione definitiva dopo 30 giorni'],
        ['Account Free inattivi', 'Avviso email a 12 mesi; rimozione file dopo 13 mesi senza accessi'],
        ['Log tecnici di sicurezza', '30 giorni'],
        ['Registro d’uso AI (metadati token senza testo)', '24 mesi'],
        ['Segnalazioni e pratiche di rimozione', '24 mesi'],
        ['Preferenza consenso cookie (localStorage)', '6 mesi o fino a revoca/cancellazione dal browser'],
      ],
    },
    cookies: {
      metaTitle: 'Cookie Policy (Linee guida Garante Privacy) — Ancora',
      metaDescription:
        'Informativa estesa su cookie e strumenti di tracciamento di Ancora conforme al GDPR e alle Linee guida del Garante Privacy del 10 giugno 2021.',
      title: 'Cookie Policy',
      intro:
        'La presente Cookie Policy è resa in conformità all’art. 122 del D.Lgs. 196/2003, al Regolamento UE 2016/679 (GDPR) e alle «Linee guida cookie e altri strumenti di tracciamento» emanate dal Garante per la protezione dei dati personali il 10 giugno 2021.',
      sections: [
        {
          title: '1. Nessun cookie pubblicitario o di profilazione',
          body: 'Ancora non utilizza alcun cookie di marketing, remarketing, profilazione comportamentale o pixel pubblicitari di terze parti né su ancora.study né su app.ancora.study. Anche i caratteri tipografici (Literata e Inter) sono ospitati localmente sui nostri server in UE senza connessioni verso Google Fonts.',
        },
        {
          title: '2. Strumenti tecnici strettamente necessari (esenti da consenso)',
          body: 'Sul dominio vetrina ancora.study vengono salvate nel localStorage del browser esclusivamente le chiavi tecniche necessarie a ricordare la tua scelta sul banner privacy (ancora_cookie_consent_v1) e l’eventuale tema chiaro/scuro selezionato (ancora_landing_theme). Sull’applicazione web app.ancora.study vengono utilizzati esclusivamente i cookie tecnici sicuri HttpOnly/SameSite indispensabili per mantenere l’autenticazione e proteggere dalle richieste malevole CSRF.',
        },
        {
          title: '3. Statistiche aggregate opzionali (soggette a consenso preventivo)',
          body: 'Solo se premi esplicitamente «Accetta tutti» (o attivi la voce «Misurazione statistica» in «Personalizza»), la landing page carica lo script self-hosted Umami (/stats/script.js) ospitato direttamente sulla nostra infrastruttura europea. Se premi «Rifiuta» o chiudi il banner con la «✕», lo script statistico non viene caricato (blocco preventivo).',
        },
        {
          title: '4. Come modificare o revocare il consenso in ogni momento',
          body: 'Puoi rivedere e modificare in qualsiasi istante la tua scelta cliccando il pulsante qui sotto oppure il collegamento permanente «Preferenze cookie» presente nel piè di pagina di ogni schermata.',
        },
      ],
      tableTitle: 'Elenco dettagliato di cookie e storage locale',
      tableCols: ['Nome', 'Dominio', 'Tipologia / Finalità', 'Durata'],
      rows: [
        [
          'ancora_cookie_consent_v1',
          'ancora.study (localStorage)',
          'Tecnico necessario — memorizza l’accettazione o il rifiuto espresso nel banner',
          '180 giorni',
        ],
        [
          'ancora_landing_theme',
          'ancora.study (localStorage)',
          'Tecnico di preferenza — ricorda il tema Chiaro o Scuro scelto dall’utente',
          'Persistente (fino a cancellazione)',
        ],
        [
          'Umami (/stats/script.js)',
          'ancora.study (1ª parte UE)',
          'Statistico aggregato senza cookie identificativi — caricato solo previo consenso',
          'Sessione anonima (nessun cookie persistente)',
        ],
        [
          'ANCORA_SESSION',
          'app.ancora.study',
          'Cookie tecnico HttpOnly / Secure — mantiene la sessione autenticata nell’app',
          'Sessione / fino al logout',
        ],
        [
          'XSRF-TOKEN',
          'app.ancora.study',
          'Cookie tecnico di sicurezza — protezione contro attacchi Cross-Site Request Forgery',
          'Sessione',
        ],
      ],
    },
    terms: {
      metaTitle: 'Termini d’uso e Condizioni del Servizio — Ancora',
      metaDescription:
        'Termini e condizioni d’uso di Ancora: requisiti di età, studio personale, chiavi BYOK, Piano Free, Piano Pro, Pass Sessione e tutela copyright.',
      title: 'Termini d’uso',
      intro:
        'Utilizzando Ancora (ancora.study e app.ancora.study), gestita da Marco Rocci (Italia — contatti: info@ancora.study), accetti queste regole essenziali pensate per mantenere il servizio sicuro, trasparente e rispettoso del diritto d’autore.',
      sections: [
        {
          title: '1. Età minima (14 anni)',
          body: 'Per creare un account su Ancora devi avere almeno 14 anni compiuti (soglia del consenso digitale in Italia ai sensi dell’art. 2-quinquies del D.Lgs. 196/2003 e dell’art. 8 GDPR).',
        },
        {
          title: '2. Contenuti caricati e studio strettamente personale',
          body: 'Puoi caricare esclusivamente libri, dispense, documenti, audio e video privi di DRM di cui detieni i diritti o che hai legittimo diritto di utilizzare per studio e ricerca personale. Ancora è un ambiente privato individuale: non esiste condivisione pubblica di file protetti ed è vietato caricare materiale illecito.',
        },
        {
          title: '3. Chiavi API personali (BYOK) e quote del Piano Free',
          body: 'Se colleghi chiavi API personali (OpenRouter, OpenAI, Anthropic), resti titolare dei consumi fatturati dal rispettivo fornitore; le chiavi sono cifrate AES-256-GCM e rimovibili in qualsiasi momento. Nel Piano Free sono inclusi gratuitamente 2 GB per i documenti (max 200 MB/file) e 5 GB per audio/video (max 2 ore e 2 GB/file).',
        },
        {
          title: '4. Segnalazioni sul diritto d’autore e rimozione (Notice & Takedown)',
          body: 'Eventuali segnalazioni documentate di violazione dei diritti possono essere trasmesse a abuse@ancora.study indicando l’opera e la motivazione: ogni segnalazione viene protocollata nel registro di audit, il contenuto può essere cautelativamente oscurato con notifica all’utente interessato e riceve decisione entro 7 giorni.',
        },
        {
          title: '5. Piano Pro, abbonamenti e Pass Sessione d’Esame',
          body: 'Il Piano Pro è venduto da Paddle.com Market Ltd in qualità di Merchant of Record, che gestisce pagamento, IVA ed emissione della fattura. Pro Mensile e Pro Annuale si rinnovano automaticamente finché non vengono disdetti dal portale cliente; il Pass Sessione d’Esame dura 90 giorni e non si rinnova mai automaticamente. I crediti AI e i minuti di trascrizione inclusi hanno un tetto mensile e si azzerano a ogni ciclo di 30 giorni. Se torni al Piano Free nessun contenuto viene bloccato o eliminato: libri, appunti e flashcard restano leggibili ed esportabili (.md, .apkg, .tsv, ZIP) e sono sospesi solo i nuovi caricamenti oltre la quota Free.',
        },
      ],
    },
  },

  en: {
    backHome: 'Back to home',
    lastUpdated: 'Last updated: November 30, 2026',
    openCookieModalBtn: 'Manage your cookie preferences now',
    privacy: {
      metaTitle: 'Privacy Policy (EU GDPR) — Ancora',
      metaDescription:
        'GDPR Privacy Policy (Articles 13 & 14 of EU Regulation 2016/679 and Italian Legislative Decree 196/2003) for ancora.study and app.ancora.study.',
      title: 'Privacy Policy (GDPR)',
      intro:
        'Pursuant to Articles 13 and 14 of Regulation (EU) 2016/679 (“GDPR”) and the Italian Personal Data Protection Code (Legislative Decree 196/2003 as amended by Decree 101/2018), this policy explains how Ancora (ancora.study and app.ancora.study) processes personal data. Every user sees strictly their own files, projects, highlights, notes, and flashcards.',
      sections: [
        {
          title: '1. Data Controller & Privacy Contact',
          body: 'The Data Controller is Marco Rocci (Italy). For any inquiry regarding personal data processing, exercising your GDPR rights, or questions about this notice, please contact us anytime at privacy@ancora.study or info@ancora.study.',
        },
        {
          title: '2. Legal Basis, Purposes & European Union Hosting',
          body: 'Data is processed to provide the study service requested by the user (Art. 6(1)(b) GDPR), comply with security and legal obligations (Art. 6(1)(c)/(f) GDPR), and—strictly for optional aggregate landing analytics or requested audio transcription—upon explicit consent (Art. 6(1)(a) GDPR). Databases and file storage reside on servers in the European Union; transactional emails are delivered via Mailgun EU (api.eu.mailgun.net).',
        },
        {
          title: '3. Personal AI Keys (BYOK) & On-Demand Audio Transcription',
          body: 'With Bring Your Own Key (BYOK), any OpenRouter, OpenAI, or Anthropic key you configure is encrypted with AES-256-GCM and used exclusively when you trigger an AI action or audio transcription (after dedicated consent). Ancora never sells user data and never writes passage text or transcripts into application logs.',
        },
        {
          title: '4. Cookies & Tracking Technologies',
          body: 'Neither ancora.study nor app.ancora.study ever uses advertising, profiling, or cross-site tracking cookies. Strictly necessary technical storage and optional EU self-hosted statistics (Umami, prior-blocked unless you opt in) are detailed in our dedicated Cookie Policy.',
        },
        {
          title: '5. Data Retention, Offline Contents & Inactive Free Accounts',
          body: 'Your data stays active while you keep your account. Deleting your account from Profile immediately erases database rows and storage files (with encrypted backup copies expiring within 30 days). If you explicitly download books or audio for offline use on a device, that local copy stays in browser storage (OPFS or IndexedDB), separated per account inside the app but unencrypted on local disk, until you remove it from Profile or delete your account. Free accounts without a sign-in for 12 months receive an advance email notice; after 13 months of inactivity uploaded files are removed, while signing in once resets the timer.',
        },
        {
          title: '6. Your GDPR Rights (Arts. 15–22) & Supervisory Authority',
          body: 'You have the right to access, rectify, erase (“right to be forgotten”), restrict processing, export your data in portable open formats (via self-service ZIP, Markdown .md, Anki .apkg/.tsv, and CSV export in Profile), and withdraw consent at any time. You also have the right to lodge a complaint with the Italian Data Protection Authority (Garante per la protezione dei dati personali — www.garanteprivacy.it) or your local EU supervisory authority.',
        },
      ],
      providersTitle: 'Service Providers & Data Processors',
      providersCols: ['Provider', 'Data Processed', 'Location'],
      providers: [
        ['European VPS Infrastructure', 'Application database and uploaded study files', 'European Union'],
        ['External Backup Storage', 'Encrypted restic backups', 'European Union'],
        ['Mailgun EU', 'Email address and transactional service emails', 'European Union (api.eu.mailgun.net)'],
        ['Google (only if chosen by user)', 'Google Sign-In and your own YouTube captions', 'Under Google terms'],
        [
          'OpenRouter, OpenAI, Anthropic (BYOK on demand only)',
          'Text/image/audio excerpts sent on demand with your personal API key',
          'Under chosen provider terms (including outside EU under SCC safeguards)',
        ],
        [
          'OpenRouter and OpenAI (Pro plan, AI included)',
          'Text/image/audio excerpts sent only on demand with Ancora server keys: no training on user data and no text in Ancora logs',
          'Under provider terms (including outside EU under SCC safeguards)',
        ],
        [
          'Paddle.com Market Ltd (Merchant of Record)',
          'Pro plan payments, VAT and invoicing: Ancora never receives or stores card details',
          'United Kingdom and European Union, under Paddle privacy terms',
        ],
      ],
      retentionTitle: 'Data Retention Schedule',
      retentionCols: ['Data Category', 'Retention Period'],
      retentions: [
        ['Active account', 'As long as your account remains active'],
        ['Deleted account', 'Immediate deletion from DB & S3; encrypted backups expire within 30 days'],
        ['Trashed highlights, notes & cards', 'Permanently purged after 30 days'],
        ['Inactive Free accounts', 'Email warning at 12 months; uploaded files removed after 13 months'],
        ['Security & application logs', '30 days'],
        ['AI usage metadata log (token counts without text)', '24 months'],
        ['Feedback & takedown records', '24 months'],
        ['Cookie consent preference (localStorage)', '6 months or until cleared/updated'],
      ],
    },
    cookies: {
      metaTitle: 'Cookie Policy & Privacy Preferences — Ancora',
      metaDescription:
        'Extended Cookie Policy compliant with GDPR, EU ePrivacy rules, and the Italian Data Protection Authority (Garante Privacy) guidelines of June 10, 2021.',
      title: 'Cookie Policy',
      intro:
        'This Cookie Policy is provided pursuant to EU ePrivacy rules, Italian Legislative Decree 196/2003 (Art. 122), GDPR, and the Italian Data Protection Authority (“Garante Privacy”) Guidelines on cookies and other tracking tools of June 10, 2021.',
      sections: [
        {
          title: '1. Zero Advertising or Profiling Cookies',
          body: 'Ancora uses zero marketing, retargeting, behavioral profiling, or third-party advertising cookies on either ancora.study or app.ancora.study. Even web fonts (Literata and Inter) are self-hosted on our EU servers with zero requests to Google Fonts.',
        },
        {
          title: '2. Strictly Necessary Technical Storage (Consent-Exempt)',
          body: 'On the public landing site ancora.study, browser localStorage stores only the technical record of your cookie banner choice (ancora_cookie_consent_v1) and any chosen light/dark theme (ancora_landing_theme). On the web app app.ancora.study, strictly necessary HttpOnly/SameSite cookies maintain authenticated sessions and protect against CSRF attacks.',
        },
        {
          title: '3. Optional Aggregate Analytics (Prior-Blocked Until Consent)',
          body: 'Only if you explicitly click “Accept all” (or enable “Anonymous aggregate analytics” under “Customize”), the landing page loads our first-party EU self-hosted Umami script (/stats/script.js). Clicking “Reject” or closing the banner via “✕” keeps analytics strictly disabled.',
        },
        {
          title: '4. Reviewing or Withdrawing Consent Anytime',
          body: 'You can change or withdraw your consent at any time using the button below or via the permanent “Cookie preferences” button in the footer of every page.',
        },
      ],
      tableTitle: 'Detailed Schedule of Cookies & Local Storage',
      tableCols: ['Name', 'Domain', 'Category / Purpose', 'Duration'],
      rows: [
        [
          'ancora_cookie_consent_v1',
          'ancora.study (localStorage)',
          'Strictly necessary — records your explicit accept/reject cookie preference',
          '180 days',
        ],
        [
          'ancora_landing_theme',
          'ancora.study (localStorage)',
          'Technical preference — remembers your chosen Light or Dark theme',
          'Persistent (until cleared)',
        ],
        [
          'Umami (/stats/script.js)',
          'ancora.study (1st-party EU)',
          'Anonymous aggregate statistics without tracking cookies — loaded only upon consent',
          'Anonymous session (no persistent cookie)',
        ],
        [
          'ANCORA_SESSION',
          'app.ancora.study',
          'Strictly necessary HttpOnly / Secure cookie — keeps your app session signed in',
          'Session / until sign-out',
        ],
        [
          'XSRF-TOKEN',
          'app.ancora.study',
          'Strictly necessary security cookie — Cross-Site Request Forgery protection',
          'Session',
        ],
      ],
    },
    terms: {
      metaTitle: 'Terms of Use & Service Conditions — Ancora',
      metaDescription:
        'Terms of Use for Ancora (ancora.study): minimum age, personal study rules, BYOK keys, Free and Pro plans, Exam Session Pass, and copyright policy.',
      title: 'Terms of Use',
      intro:
        'By using Ancora (ancora.study and app.ancora.study), operated by Marco Rocci (Italy — contact: info@ancora.study), you agree to these clear rules designed to keep the platform safe, sustainable, and respectful of copyright.',
      sections: [
        {
          title: '1. Minimum Age (14 Years)',
          body: 'You must be at least 14 years old to create an Ancora account (pursuant to Art. 8 GDPR and Art. 2-quinquies of Italian Legislative Decree 196/2003).',
        },
        {
          title: '2. Uploaded Content & Strictly Personal Study',
          body: 'You may upload only DRM-free books, lecture notes, documents, audio, and videos that you own or have the legal right to use for personal study and research. Ancora is a private individual workspace: public file sharing is disabled and unlawful content is prohibited.',
        },
        {
          title: '3. Personal API Keys (BYOK) & Free Plan Quotas',
          body: 'When you connect personal API keys (OpenRouter, OpenAI, Anthropic), you remain responsible for usage billed by that provider; keys are stored AES-256-GCM encrypted and can be removed anytime. Free Plan accounts include 2 GB for documents (max 200 MB/file) and 5 GB for audio/video (max 2 hours and 2 GB/file).',
        },
        {
          title: '4. Copyright Notices & Takedown Procedure',
          body: 'Rights holders may submit documented takedown notices to abuse@ancora.study specifying the work and grounds: every request is logged in the audit trail, the reported item may be temporarily hidden with notice to the user, and a final decision is issued within 7 days.',
        },
        {
          title: '5. Pro Plan, Subscriptions & Exam Session Pass',
          body: 'The Pro plan is sold by Paddle.com Market Ltd acting as Merchant of Record, which handles payment, VAT and invoicing. Pro Monthly and Pro Annual renew automatically until cancelled from the customer portal; the Exam Session Pass lasts 90 days and never renews automatically. Included AI credits and transcription minutes have a monthly cap and reset every 30-day cycle. If you go back to the Free plan no content is locked or deleted: books, notes and flashcards stay readable and exportable (.md, .apkg, .tsv, ZIP) and only new uploads beyond the Free quota are paused.',
        },
      ],
    },
  },
};
