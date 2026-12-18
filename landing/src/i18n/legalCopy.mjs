export const LEGAL_COPY = {
  it: {
    backHome: 'Torna alla home',
    lastUpdated: 'Ultimo aggiornamento: 18 dicembre 2026',
    openCookieModalBtn: 'Modifica le tue preferenze cookie ora',
    privacy: {
      metaTitle: 'Informativa Privacy (GDPR) — Ancora Study',
      metaDescription:
        'Informativa Privacy GDPR su server UE, accesso Google/GitHub OAuth e YouTube API per Ancora Study (ancora.study e app.ancora.study).',
      title: 'Informativa sulla Privacy (GDPR) — Ancora Study',
      intro:
        'Ai sensi degli artt. 13 e 14 del Regolamento (UE) 2016/679 («GDPR») e del D.Lgs. 196/2003 (Codice in materia di protezione dei dati personali, come modificato dal D.Lgs. 101/2018), questa informativa descrive in dettaglio quali dati personali raccoglie, utilizza, conserva e protegge Ancora Study (ancora.study e app.ancora.study). Ogni utente accede esclusivamente ai propri file, progetti, sottolineature, note e flashcard.',
      sections: [
        {
          title: '1. Titolare del trattamento e contatti privacy',
          body: 'Il Titolare del trattamento dei dati personali è Marco Rocci, Via Nizza 78, 00198 Roma (RM), Italia. Per qualsiasi richiesta relativa al trattamento dei dati personali, all’esercizio dei diritti GDPR, alla cancellazione dei dati o a chiarimenti su questa informativa puoi scrivere in ogni momento all’indirizzo dedicato privacy@ancora.study oppure al supporto clienti info@ancora.study.',
        },
        {
          title: '2. Categorie di dati personali raccolti e modalità di utilizzo',
          body: 'Ancora Study raccoglie esclusivamente i dati necessari a erogare lo spazio di studio personale: (a) dati dell’account — indirizzo email, nome visualizzato, lingua e preferenze di lettura/studio, stato di verifica email e, in caso di registrazione con email e password, l’hash crittografico della password (mai salvata in chiaro); (b) materiali di studio caricati dall’utente — file PDF, EPUB, DOCX, audio, video o link YouTube salvati nella libreria privata, insieme a progetti multi-sorgente, sottolineature, note Markdown, ritagli di formule e flashcard FSRS con i relativi parametri di ripasso; (c) dati tecnici e di abbonamento — cookie tecnici di sessione e sicurezza CSRF, log tecnici minimizzati (privi del testo dei documenti, conservati 30 giorni) e, per il Piano Pro, il solo stato dell’abbonamento gestito da Paddle.com Market Ltd (Ancora Study non riceve né memorizza mai i dati della carta di pagamento). I dati sono utilizzati unicamente per fornire e sincronizzare il servizio richiesto dall’utente, mantenere la sicurezza dell’infrastruttura e rispondere a richieste di supporto; non vendiamo mai dati personali a terzi e non effettuiamo profilazione pubblicitaria.',
        },
        {
          title: '3. Dati utente Google (Google Sign-In), YouTube API Services e conformità Limited Use',
          body: 'Accesso con Google (scope openid, email, profile): solo se scegli volontariamente «Continua con Google», Ancora Study riceve da Google l’identificativo univoco dell’account (sub), l’indirizzo email primario verificato e il nome pubblico del profilo, usati esclusivamente per creare o autenticare il tuo account Ancora Study. Integrazione YouTube API Services: Ancora Study utilizza i YouTube API Services per recuperare i metadati pubblici o non in lista (titolo, canale, durata, capitoli nella descrizione) dei video e delle playlist che importi e per riprodurre i video tramite il player incorporato ufficiale di YouTube. Solo se premi esplicitamente «Collega canale YouTube» nel Profilo (consenso incrementale, mai richiesto al login), Ancora Study richiede lo scope https://www.googleapis.com/auth/youtube.force-ssl esclusivamente per leggere in sola lettura (chiamate GET) l’ID e il titolo del tuo canale e scaricare i sottotitoli ufficiali (captions.list e captions.download) dei soli video appartenenti al tuo canale personale; Ancora Study non carica, modifica né elimina mai video, commenti, valutazioni o sottotitoli sul tuo account YouTube. Custodia, nessun trasferimento indebito e Limited Use: l’eventuale refresh token OAuth è custodito cifrato AES-256-GCM su server nell’Unione Europea; i dati ottenuti dalle API Google non vengono mai venduti, condivisi per pubblicità o marketing né utilizzati per addestrare modelli di intelligenza artificiale. L’uso e il trasferimento da parte di Ancora Study verso qualsiasi altra applicazione delle informazioni ricevute dalle API Google rispettano la Google API Services User Data Policy, inclusi i requisiti di Limited Use (Ancora Study’s use and transfer to any other app of information received from Google APIs will adhere to the Google API Services User Data Policy, including the Limited Use requirements). Revoca immediata e norme Google: l’uso delle funzioni Google e YouTube è soggetto anche alla Google Privacy Policy e ai YouTube Terms of Service. Puoi revocare in qualsiasi momento il collegamento del canale da Profilo → Scollega in Ancora Study (che invia la revoca immediata a Google e cancella il token dal database) oppure direttamente dalla pagina delle impostazioni di sicurezza Google.',
          links: [
            { label: 'Google Privacy Policy', href: 'https://policies.google.com/privacy' },
            { label: 'YouTube Terms of Service', href: 'https://www.youtube.com/t/terms' },
            {
              label: 'Google API Services User Data Policy',
              href: 'https://developers.google.com/terms/api-services-user-data-policy',
            },
            {
              label: 'Google Security Permissions',
              href: 'https://security.google.com/settings/security/permissions',
            },
          ],
        },
        {
          title: '3-bis. Accesso con GitHub (OAuth App e trasferimento extra-UE)',
          body: 'Solo se scegli volontariamente «Continua con GitHub», Ancora Study avvia un flusso OAuth PKCE (scope minimo user:email) verso GitHub, Inc. (Stati Uniti) per leggere esclusivamente il tuo ID numerico immutabile, il nome pubblico del profilo e l’indirizzo email primario verificato (esclusi indirizzi @users.noreply.github.com). Il token di accesso GitHub viene usato una sola volta durante l’accesso e non viene mai salvato nel database, nella sessione né nei log. L’eventuale trasferimento dei dati di autenticazione verso gli USA avviene in conformità alle garanzie previste da GitHub (EU-US Data Privacy Framework e Clausole Contrattuali Tipo). Puoi revocare in qualsiasi momento l’autorizzazione dell’app dalle impostazioni GitHub; eliminando l’account Ancora Study il collegamento OAuth viene cancellato immediatamente.',
          links: [
            { label: 'GitHub Privacy Statement', href: 'https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement' },
            { label: 'GitHub Authorized OAuth Apps', href: 'https://github.com/settings/applications' },
          ],
        },
        {
          title: '4. Base giuridica, finalità e localizzazione nell’Unione Europea',
          body: 'Il trattamento avviene per l’esecuzione del servizio di studio richiesto dall’utente (art. 6, par. 1, lett. b GDPR), per obblighi di legge e sicurezza informatica (art. 6, par. 1, lett. c/f GDPR) e, limitatamente alle statistiche aggregate opzionali sulla landing page, alla trascrizione audio su richiesta o al collegamento opzionale del canale YouTube, previo consenso esplicito (art. 6, par. 1, lett. a GDPR). Il database e lo storage dei file risiedono su server situati nell’Unione Europea; le email transazionali di servizio vengono inviate tramite Mailgun nella regione UE (api.eu.mailgun.net).',
        },
        {
          title: '5. Chiavi AI personali (BYOK), funzioni AI su richiesta e sicurezza dei contenuti',
          body: 'Con la modalità BYOK (Bring Your Own Key), eventuali chiavi OpenRouter, OpenAI o Anthropic inserite dall’utente sono custodite cifrate AES-256-GCM e usate esclusivamente quando l’utente avvia esplicitamente un’azione AI o una trascrizione audio (previo consenso dedicato). Anche nel Piano Pro e con i crediti AI di prova gratuiti i soli estratti selezionati vengono inviati su richiesta esplicita, senza addestramento sui dati dell’utente e senza registrare il testo dei passaggi o delle trascrizioni nei log applicativi. Ancora Study è uno strumento testuale ed educativo: non genera né manipola immagini o video di persone e non consente alcun uso delle API Google o dell’AI per AI NCII (AI-generated Non-Consensual Intimate Imagery).',
        },
        {
          title: '6. Cookie e strumenti di tracciamento',
          body: 'Sul sito vetrina ancora.study e sull’applicazione app.ancora.study non vengono mai utilizzati cookie di profilazione pubblicitaria né traccianti o inserzioni di terze parti. Gli strumenti tecnici necessari e la misurazione statistica anonima opzionale (Umami self-hosted in UE, soggetta a blocco preventivo fino ad eventuale accettazione) sono descritti in dettaglio nella Cookie Policy dedicata.',
        },
        {
          title: '7. Conservazione dei dati, contenuti offline e account gratuiti inattivi',
          body: 'I dati restano attivi finché mantieni l’account. Quando elimini l’account dal Profilo, righe del database, eventuali token OAuth e file nello storage vengono cancellati immediatamente (e decadono dai backup cifrati entro 30 giorni); la sola impronta pseudonimizzata dell’email (HMAC-SHA256, irreversibile e priva dell’indirizzo in chiaro) per prevenire abusi sui crediti AI di prova può essere conservata fino a 12 mesi (legittimo interesse, art. 6, par. 1, lett. f GDPR). Se scegli di rendere disponibili offline singoli libri o audio su un dispositivo, la copia locale resta salvata nello storage del browser (OPFS o IndexedDB), separata per account all’interno dell’app ma non cifrata sul disco locale, finché non la rimuovi dal Profilo o elimini l’account. Per gli account Free senza accessi per 12 mesi inviamo un preavviso via email; dopo 13 mesi di inattività i file caricati vengono rimossi, mentre un singolo accesso azzera il conteggio.',
        },
        {
          title: '8. Diritti dell’interessato (artt. 15–22 GDPR) e reclamo al Garante',
          body: 'Hai diritto di accesso, rettifica, cancellazione («diritto all’oblio»), limitazione, portabilità dei dati (tramite esportazione autonoma ZIP, Markdown .md, Anki .apkg/.tsv e CSV dal Profilo) e revoca del consenso in qualsiasi momento senza pregiudicare la liceità del trattamento precedente. Hai inoltre il diritto di proporre reclamo all’Autorità Garante per la protezione dei dati personali (Piazza Venezia 11, 00187 Roma — www.garanteprivacy.it).',
        },
      ],
      providersTitle: 'Fornitori e responsabili esterni del trattamento',
      providersCols: ['Fornitore', 'Dati trattati', 'Localizzazione'],
      providers: [
        ['Infrastruttura VPS europea', 'Database applicativo e file di studio caricati', 'Unione Europea'],
        ['Storage esterno backup', 'Copie di backup cifrate (restic)', 'Unione Europea'],
        ['Mailgun EU', 'Indirizzo email e messaggi transazionali di servizio', 'Unione Europea (api.eu.mailgun.net)'],
        [
          'Google / YouTube API Services (solo se scelto dall’utente)',
          'Google Sign-In (openid, email, profile) e lettura sola-lettura dei sottotitoli del proprio canale YouTube (youtube.force-ssl), secondo Google API Services User Data Policy (Limited Use)',
          'Secondo la Google Privacy Policy e i YouTube Terms of Service',
        ],
        [
          'GitHub, Inc. (solo se scelto dall’utente)',
          'Accesso OAuth con GitHub (scope user:email: ID numerico, nome, email primaria verificata; il token di accesso non viene mai salvato)',
          'Stati Uniti (EU-US Data Privacy Framework / Clausole Contrattuali Tipo di GitHub)',
        ],
        [
          'OpenRouter, OpenAI, Anthropic (solo BYOK su richiesta)',
          'Passaggi di testo/immagini/audio inviati con chiave personale dell’utente',
          'Secondo l’informativa del provider scelto (anche extra-UE con garanzie SCC)',
        ],
        [
          'OpenRouter e OpenAI (Piano Pro e crediti AI di prova)',
          'Passaggi di testo/immagini (anche in prova gratuita) e audio (solo Pro) inviati solo su richiesta con le chiavi server di Ancora Study: nessun addestramento sui dati dell’utente e nessun testo nei log',
          'Secondo l’informativa del provider (anche extra-UE con garanzie SCC)',
        ],
        [
          'Paddle.com Market Ltd (Merchant of Record)',
          'Pagamenti, IVA e fatturazione del Piano Pro: Ancora Study non riceve né conserva mai i dati della carta',
          'Regno Unito e Unione Europea, secondo l’informativa Paddle',
        ],
      ],
      retentionTitle: 'Tabella dei tempi di conservazione',
      retentionCols: ['Categoria di dato', 'Periodo di conservazione'],
      retentions: [
        ['Account attivo', 'Finché l’account resta attivo'],
        [
          'Sandbox demo senza account (/demo)',
          'Eliminazione automatica completa da DB, sessioni e storage S3 dopo 24 ore (nessuna email o dato personale raccolto)',
        ],
        ['Account eliminato dall’utente', 'Cancellazione immediata da DB e S3; rimozione dai backup cifrati entro 30 giorni'],
        [
          'Impronta email anti-abuso prova AI (HMAC, senza email in chiaro)',
          'Fino a 12 mesi dopo l’eliminazione dell’account (legittimo interesse, art. 6.1.f GDPR)',
        ],
        [
          'Token OAuth Google / YouTube',
          'Cancellazione e revoca immediata alla disconnessione dal Profilo o all’eliminazione dell’account',
        ],
        [
          'Collegamento OAuth GitHub',
          'Nessun token memorizzato; il riferimento (ID account e email) è cancellato immediatamente all’eliminazione dell’account',
        ],
        ['Sottolineature, note e carte cestinate', 'Rimozione definitiva dopo 30 giorni'],
        ['Account Free inattivi', 'Avviso email a 12 mesi; rimozione file dopo 13 mesi senza accessi'],
        ['Log tecnici di sicurezza', '30 giorni'],
        ['Registro d’uso AI (metadati token senza testo)', '24 mesi'],
        ['Segnalazioni e pratiche di rimozione', '24 mesi'],
        ['Preferenza consenso cookie (localStorage)', '6 mesi o fino a revoca/cancellazione dal browser'],
      ],
    },
    cookies: {
      metaTitle: 'Cookie Policy (Garante Privacy) — Ancora Study',
      metaDescription:
        'Informativa estesa su cookie e strumenti tecnici di Ancora Study conforme al GDPR e alle Linee guida del Garante Privacy del 10 giugno 2021.',
      title: 'Cookie Policy — Ancora Study',
      intro:
        'La presente Cookie Policy di Ancora Study è resa in conformità all’art. 122 del D.Lgs. 196/2003, al Regolamento UE 2016/679 (GDPR) e alle «Linee guida cookie e altri strumenti di tracciamento» emanate dal Garante per la protezione dei dati personali il 10 giugno 2021.',
      sections: [
        {
          title: '1. Nessun cookie pubblicitario o di profilazione',
          body: 'Ancora Study non utilizza alcun cookie di marketing, remarketing, profilazione comportamentale o pixel pubblicitari di terze parti né su ancora.study né su app.ancora.study. Anche i caratteri tipografici (Literata e Inter) sono ospitati localmente sui nostri server in UE senza connessioni verso Google Fonts.',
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
          'Cookie tecnico HttpOnly / Secure — mantiene la sessione autenticata (o la sandbox demo temporanea /demo)',
          'Sessione / fino al logout (max 24 ore in modalità demo)',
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
      metaTitle: 'Termini d’uso e Condizioni — Ancora Study',
      metaDescription:
        'Termini d’uso di Ancora Study: studio personale, conformità Google e YouTube API, divieto AI NCII, chiavi BYOK, Piano Free, Piano Pro e copyright.',
      title: 'Termini d’uso — Ancora Study',
      intro:
        'Utilizzando Ancora Study (ancora.study e app.ancora.study), gestita da Marco Rocci, Via Nizza 78, 00198 Roma (RM), Italia (supporto clienti: info@ancora.study), accetti queste regole essenziali pensate per mantenere il servizio sicuro, trasparente e rispettoso del diritto d’autore.',
      sections: [
        {
          title: '1. Età minima (14 anni)',
          body: 'Per creare un account su Ancora Study devi avere almeno 14 anni compiuti (soglia del consenso digitale in Italia ai sensi dell’art. 2-quinquies del D.Lgs. 196/2003 e dell’art. 8 GDPR).',
        },
        {
          title: '2. Contenuti caricati e studio strettamente personale',
          body: 'Puoi caricare esclusivamente libri, dispense, documenti, audio e video privi di DRM di cui detieni i diritti o che hai legittimo diritto di utilizzare per studio e ricerca personale. Ancora Study è un ambiente privato individuale: non esiste condivisione pubblica di file protetti ed è vietato caricare materiale illecito.',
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
          body: 'Il Piano Pro (Mensile e Annuale) e il Pass Sessione d’Esame (90 giorni) sono venduti da Paddle.com Market Ltd in qualità di Merchant of Record, che gestisce pagamento, IVA, fatturazione e rimborsi. Pro Mensile e Pro Annuale si rinnovano automaticamente finché non vengono disdetti dal portale cliente; il Pass Sessione d’Esame dura 90 giorni e non si rinnova mai automaticamente. I crediti AI e i minuti di trascrizione inclusi hanno un tetto mensile e si azzerano a ogni ciclo di 30 giorni. Se torni al Piano Free nessun contenuto viene bloccato o eliminato: libri, appunti e flashcard restano leggibili ed esportabili (.md, .apkg, .tsv, ZIP) e sono sospesi solo i nuovi caricamenti oltre la quota Free.',
        },
        {
          title: '6. Rimborsi e garanzia soddisfatti o rimborsati (30 giorni)',
          body: 'Tutti i piani a pagamento di Ancora Study (Pro Mensile, Pro Annuale e Pass Sessione d’Esame 90 giorni) sono coperti da una garanzia soddisfatti o rimborsati di 30 giorni senza condizioni: puoi richiedere il rimborso integrale entro 30 giorni dall’acquisto, senza dover fornire motivazioni, tramite il supporto Paddle oppure scrivendo a info@ancora.study. Tutti i dettagli sono nella Politica di rimborso dedicata.',
          links: [
            { label: 'Leggi la Politica di rimborso', href: '/refund' },
            { label: 'Supporto acquirenti Paddle', href: 'https://paddle.net' },
          ],
        },
        {
          title: '7. Conformità Google e YouTube API Services e divieto assoluto di AI NCII',
          body: 'Utilizzando l’accesso con Google o le funzioni YouTube integrate in Ancora Study (riproduzione tramite player ufficiale YouTube, importazione metadati e lettura in sola lettura dei sottotitoli del proprio canale tramite YouTube API Services), accetti di essere vincolato anche ai YouTube Terms of Service e ai Google APIs Terms of Service. Ancora Study è destinata esclusivamente allo studio e alla ricerca accademica, non fornisce alcuno strumento di generazione o manipolazione di immagini o video di persone e vieta tassativamente il caricamento, la generazione o l’elaborazione di contenuti sessualmente espliciti non consensuali o AI NCII (AI-generated Non-Consensual Intimate Imagery).',
          links: [
            { label: 'YouTube Terms of Service', href: 'https://www.youtube.com/t/terms' },
            { label: 'Google APIs Terms of Service', href: 'https://developers.google.com/terms' },
            { label: 'Google Privacy Policy', href: 'https://policies.google.com/privacy' },
          ],
        },
        {
          title: '8. Contatti e supporto clienti',
          body: 'Gestore del servizio: Marco Rocci — Ancora Study, Via Nizza 78, 00198 Roma (RM), Italia. Per assistenza tecnica, domande sugli abbonamenti o richieste di rimborso scrivi a info@ancora.study (risposta entro 2 giorni lavorativi). Per richieste privacy scrivi a privacy@ancora.study; per segnalazioni sul diritto d’autore scrivi a abuse@ancora.study.',
          links: [{ label: 'Scrivi a info@ancora.study', href: 'mailto:info@ancora.study' }],
        },
      ],
    },
    refund: {
      metaTitle: 'Politica di rimborso (30 giorni) — Ancora Study',
      metaDescription:
        'Garanzia soddisfatti o rimborsati di 30 giorni senza condizioni su Ancora Study Pro e Pass Sessione, gestiti da Paddle o info@ancora.study.',
      title: 'Politica di rimborso — Ancora Study',
      intro:
        'Vogliamo che tu possa provare Ancora Study Pro e il Pass Sessione d’Esame in totale serenità. Tutti i pagamenti, la fatturazione e i rimborsi di Ancora Study sono elaborati da Paddle.com Market Ltd in qualità di nostro Merchant of Record.',
      sections: [
        {
          title: '1. Garanzia soddisfatti o rimborsati di 30 giorni senza condizioni',
          body: 'Puoi richiedere il rimborso completo entro 30 giorni di calendario dalla data di acquisto, senza domande e senza condizioni restrittive. La garanzia copre integralmente tutti i piani a pagamento di Ancora Study: Piano Pro Mensile, Piano Pro Annuale e Pass Sessione d’Esame (90 giorni).',
        },
        {
          title: '2. Come richiedere un rimborso',
          body: 'Puoi ottenere il rimborso integrale in uno di questi due modi: (a) direttamente tramite il supporto acquirenti di Paddle usando il collegamento presente nella ricevuta email o su paddle.net; oppure (b) scrivendo a info@ancora.study con l’indirizzo email dell’account o il numero dell’ordine/ricevuta Paddle. Gestiamo ogni richiesta entro 2 giorni lavorativi e disponiamo il rimborso completo tramite Paddle sullo stesso metodo di pagamento utilizzato per l’acquisto.',
          links: [
            { label: 'Scrivi a info@ancora.study', href: 'mailto:info@ancora.study' },
            { label: 'Supporto acquirenti Paddle', href: 'https://paddle.net' },
          ],
        },
        {
          title: '3. Disdetta degli abbonamenti e Pass Sessione',
          body: 'Puoi annullare in qualsiasi momento il rinnovo automatico del Piano Pro Mensile o Annuale dal portale cliente Paddle accessibile dalla schermata Profilo; mantieni l’accesso Pro fino alla fine del periodo già pagato e ogni addebito resta comunque coperto dalla garanzia di rimborso incondizionato di 30 giorni. Il Pass Sessione d’Esame (90 giorni) è un acquisto una tantum che non si rinnova mai automaticamente.',
        },
        {
          title: '4. I tuoi file e appunti restano sempre tuoi',
          body: 'Dopo un rimborso o una disdetta nessuno dei tuoi libri, sottolineature, note o flashcard viene bloccato o eliminato: l’account torna al Piano Free e puoi continuare a leggere ed esportare tutto liberamente in Markdown (.md), Anki (.apkg / .tsv) e archivio ZIP.',
        },
        {
          title: '5. Contatti del supporto clienti',
          body: 'Ancora Study è gestita da Marco Rocci, Via Nizza 78, 00198 Roma (RM), Italia. Per assistenza clienti, fatture o richieste di rimborso scrivi a info@ancora.study (risposta entro 2 giorni lavorativi). Consulta anche i nostri Termini d’uso e l’Informativa Privacy.',
          links: [
            { label: 'Termini d’uso', href: '/terms' },
            { label: 'Informativa Privacy', href: '/privacy' },
          ],
        },
      ],
    },
  },

  en: {
    backHome: 'Back to home',
    lastUpdated: 'Last updated: December 18, 2026',
    openCookieModalBtn: 'Manage your cookie preferences now',
    privacy: {
      metaTitle: 'Privacy Policy (EU GDPR) — Ancora Study',
      metaDescription:
        'EU GDPR Privacy Policy covering EU hosting, Google & GitHub OAuth sign-in, and YouTube API data for Ancora Study (ancora.study).',
      title: 'Privacy Policy (GDPR) — Ancora Study',
      intro:
        'Pursuant to Articles 13 and 14 of Regulation (EU) 2016/679 (“GDPR”) and the Italian Personal Data Protection Code (Legislative Decree 196/2003 as amended by Decree 101/2018), this policy details what personal data Ancora Study (ancora.study and app.ancora.study) collects, uses, stores, and protects. Every user sees strictly their own files, projects, highlights, notes, and flashcards.',
      sections: [
        {
          title: '1. Data Controller & Privacy Contact',
          body: 'The Data Controller is Marco Rocci, Via Nizza 78, 00198 Rome, Italy. For any inquiry regarding personal data processing, exercising your GDPR rights, requesting data deletion, or questions about this notice, please contact us anytime at privacy@ancora.study or customer support at info@ancora.study.',
        },
        {
          title: '2. Personal Data We Collect & How We Use It',
          body: 'Ancora Study collects only the personal data strictly needed to provide your private study workspace: (a) account details — email address, display name, language and reading/study preferences, email verification status, and, if you sign up with email and password, a salted cryptographic password hash (never stored in plain text); (b) user-uploaded study content — PDFs, EPUBs, DOCX files, audio, video, or YouTube links saved to your private library, together with multi-source projects, highlights, Markdown notes, formula snips, and FSRS flashcards with review statistics; (c) technical and billing records — strictly necessary session and CSRF cookies, minimized security logs (containing zero document text, kept for 30 days), and, for Pro subscribers, subscription status synced from Paddle.com Market Ltd (Ancora Study never receives or stores payment card details). Data is used solely to deliver and sync the study service you requested, keep the infrastructure secure, and respond to support requests. We never sell personal data to third parties and never engage in ad profiling.',
        },
        {
          title: '3. Google User Data (Google Sign-In), YouTube API Services & Limited Use Compliance',
          body: 'Google Sign-In (openid, email, profile scopes): only if you voluntarily choose “Continue with Google”, Ancora Study receives your unique Google account identifier (sub), verified primary email address, and public profile display name solely to authenticate or create your Ancora Study account. YouTube API Services integration: Ancora Study uses YouTube API Services to display metadata (title, channel, duration, description chapters) for public or unlisted YouTube videos and playlists you import and to play videos through the official YouTube embedded player. Only if you explicitly click “Connect YouTube channel” in Profile (incremental consent, never requested during sign-in), Ancora Study requests the https://www.googleapis.com/auth/youtube.force-ssl scope strictly for read-only (GET) access to your channel ID/title and official captions (captions.list and captions.download) exclusively on videos uploaded to your own channel; Ancora Study never uploads, edits, or deletes videos, comments, ratings, or captions on your YouTube account. Security, non-sharing & Limited Use: any OAuth refresh token is encrypted at rest with AES-256-GCM on servers in the European Union. Data received from Google APIs is never sold, transferred for advertising/marketing, or used to train generalized AI/ML models. Ancora Study’s use and transfer to any other app of information received from Google APIs will adhere to the Google API Services User Data Policy, including the Limited Use requirements. Google policies & instant revocation: use of Google and YouTube features is also governed by the Google Privacy Policy and the YouTube Terms of Service. You can revoke access at any time from Profile → Disconnect inside Ancora Study (which immediately revokes the token with Google and deletes it from our database) or directly via the Google security settings page.',
          links: [
            { label: 'Google Privacy Policy', href: 'https://policies.google.com/privacy' },
            { label: 'YouTube Terms of Service', href: 'https://www.youtube.com/t/terms' },
            {
              label: 'Google API Services User Data Policy',
              href: 'https://developers.google.com/terms/api-services-user-data-policy',
            },
            {
              label: 'Google Security Permissions',
              href: 'https://security.google.com/settings/security/permissions',
            },
          ],
        },
        {
          title: '3b. GitHub Sign-In (OAuth App & Non-EU Data Transfer)',
          body: 'Only if you voluntarily choose “Continue with GitHub”, Ancora Study runs a PKCE OAuth flow (minimal user:email scope) with GitHub, Inc. (United States) strictly to read your immutable numeric account ID, public profile display name, and verified primary email address (excluding @users.noreply.github.com addresses). The GitHub access token is used once during sign-in and is never stored in our database, session, or logs. Authentication data transfers to the United States rely on GitHub’s safeguards (EU-US Data Privacy Framework and Standard Contractual Clauses). You can revoke the app authorization at any time in your GitHub settings; deleting your Ancora Study account immediately erases the OAuth link.',
          links: [
            { label: 'GitHub Privacy Statement', href: 'https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement' },
            { label: 'GitHub Authorized OAuth Apps', href: 'https://github.com/settings/applications' },
          ],
        },
        {
          title: '4. Legal Basis, Purposes & European Union Hosting',
          body: 'Data is processed to provide the study service requested by the user (Art. 6(1)(b) GDPR), comply with security and legal obligations (Art. 6(1)(c)/(f) GDPR), and—strictly for optional aggregate landing analytics, on-demand audio transcription, or optional YouTube channel connection—upon explicit consent (Art. 6(1)(a) GDPR). Databases and file storage reside on servers in the European Union; transactional emails are delivered via Mailgun EU (api.eu.mailgun.net).',
        },
        {
          title: '5. Personal AI Keys (BYOK), On-Demand AI & Content Safety',
          body: 'With Bring Your Own Key (BYOK), any OpenRouter, OpenAI, or Anthropic key you configure is encrypted with AES-256-GCM and used exclusively when you trigger an AI action or audio transcription (after dedicated consent). On the Pro plan and with free starter AI trial credits, only user-selected excerpts are processed on demand, with zero AI model training on user data and zero passage text or transcripts written to application logs. Ancora Study is an educational text-and-study workspace: it does not generate or manipulate images or videos of people and prohibits any use of Google APIs or AI features for AI NCII (AI-generated Non-Consensual Intimate Imagery).',
        },
        {
          title: '6. Cookies & Tracking Technologies',
          body: 'Neither ancora.study nor app.ancora.study ever uses advertising, profiling, third-party ad serving, or cross-site tracking cookies. Strictly necessary technical storage and optional EU self-hosted statistics (Umami, prior-blocked unless you opt in) are detailed in our dedicated Cookie Policy.',
        },
        {
          title: '7. Data Retention, Offline Contents & Inactive Free Accounts',
          body: 'Your data stays active while you keep your account. Deleting your account from Profile immediately erases database rows, any OAuth tokens, and storage files (with encrypted backup copies expiring within 30 days); only an irreversible pseudonymized email digest (HMAC-SHA256, with no plaintext email) used solely to prevent free-trial AI abuse may be retained for up to 12 months (legitimate interest, Art. 6(1)(f) GDPR). If you explicitly download books or audio for offline use on a device, that local copy stays in browser storage (OPFS or IndexedDB), separated per account inside the app but unencrypted on local disk, until you remove it from Profile or delete your account. Free accounts without a sign-in for 12 months receive an advance email notice; after 13 months of inactivity uploaded files are removed, while signing in once resets the timer.',
        },
        {
          title: '8. Your GDPR Rights (Arts. 15–22) & Supervisory Authority',
          body: 'You have the right to access, rectify, erase (“right to be forgotten”), restrict processing, export your data in portable open formats (via self-service ZIP, Markdown .md, Anki .apkg/.tsv, and CSV export in Profile), and withdraw consent at any time. You also have the right to lodge a complaint with the Italian Data Protection Authority (Garante per la protezione dei dati personali — www.garanteprivacy.it) or your local EU supervisory authority.',
        },
      ],
      providersTitle: 'Service Providers & Data Processors',
      providersCols: ['Provider', 'Data Processed', 'Location'],
      providers: [
        ['European VPS Infrastructure', 'Application database and uploaded study files', 'European Union'],
        ['External Backup Storage', 'Encrypted restic backups', 'European Union'],
        ['Mailgun EU', 'Email address and transactional service emails', 'European Union (api.eu.mailgun.net)'],
        [
          'Google / YouTube API Services (only if chosen by user)',
          'Google Sign-In (openid, email, profile) and read-only captions of your own YouTube channel (youtube.force-ssl), compliant with Google API Services User Data Policy (Limited Use)',
          'Under Google Privacy Policy and YouTube Terms of Service',
        ],
        [
          'GitHub, Inc. (only if chosen by user)',
          'GitHub OAuth sign-in (user:email scope: numeric ID, display name, verified primary email; access token is never stored)',
          'United States (EU-US Data Privacy Framework / GitHub Standard Contractual Clauses)',
        ],
        [
          'OpenRouter, OpenAI, Anthropic (BYOK on demand only)',
          'Text/image/audio excerpts sent on demand with your personal API key',
          'Under chosen provider terms (including outside EU under SCC safeguards)',
        ],
        [
          'OpenRouter and OpenAI (Pro plan & free AI trial)',
          'Text/image excerpts (including free trial) and audio (Pro only) sent only on demand with Ancora Study server keys: no training on user data and no text in logs',
          'Under provider terms (including outside EU under SCC safeguards)',
        ],
        [
          'Paddle.com Market Ltd (Merchant of Record)',
          'Pro plan payments, VAT and invoicing: Ancora Study never receives or stores card details',
          'United Kingdom and European Union, under Paddle privacy terms',
        ],
      ],
      retentionTitle: 'Data Retention Schedule',
      retentionCols: ['Data Category', 'Retention Period'],
      retentions: [
        ['Active account', 'As long as your account remains active'],
        [
          'No-signup demo sandbox (/demo)',
          'Automatically purged from DB, sessions, and S3 storage after 24 hours (no email or personal data collected)',
        ],
        ['Deleted account', 'Immediate deletion from DB & S3; encrypted backups expire within 30 days'],
        [
          'Anti-abuse AI trial email digest (HMAC, no plaintext email)',
          'Up to 12 months after account deletion (legitimate interest, Art. 6(1)(f) GDPR)',
        ],
        [
          'Google / YouTube OAuth tokens',
          'Immediately revoked with Google and deleted upon disconnect in Profile or account deletion',
        ],
        [
          'GitHub OAuth link',
          'No access token stored; the link reference (account ID and email) is deleted immediately upon account deletion',
        ],
        ['Trashed highlights, notes & cards', 'Permanently purged after 30 days'],
        ['Inactive Free accounts', 'Email warning at 12 months; uploaded files removed after 13 months'],
        ['Security & application logs', '30 days'],
        ['AI usage metadata log (token counts without text)', '24 months'],
        ['Feedback & takedown records', '24 months'],
        ['Cookie consent preference (localStorage)', '6 months or until cleared/updated'],
      ],
    },
    cookies: {
      metaTitle: 'Cookie Policy & Preferences — Ancora Study',
      metaDescription:
        'Extended Cookie Policy for Ancora Study compliant with GDPR, EU ePrivacy rules, and the Italian Data Protection Authority guidelines of June 10, 2021.',
      title: 'Cookie Policy — Ancora Study',
      intro:
        'This Cookie Policy for Ancora Study is provided pursuant to EU ePrivacy rules, Italian Legislative Decree 196/2003 (Art. 122), GDPR, and the Italian Data Protection Authority (“Garante Privacy”) Guidelines on cookies and other tracking tools of June 10, 2021.',
      sections: [
        {
          title: '1. Zero Advertising or Profiling Cookies',
          body: 'Ancora Study uses zero marketing, retargeting, behavioral profiling, or third-party advertising cookies on either ancora.study or app.ancora.study. Even web fonts (Literata and Inter) are self-hosted on our EU servers with zero requests to Google Fonts.',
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
          'Strictly necessary HttpOnly / Secure cookie — keeps your app session (or ephemeral /demo sandbox) signed in',
          'Session / until sign-out (max 24 hours in demo mode)',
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
      metaTitle: 'Terms of Use & Conditions — Ancora Study',
      metaDescription:
        'Terms of Use for Ancora Study (ancora.study): personal study rules, Google & YouTube API compliance, anti-AI NCII policy, BYOK, Free & Pro plans.',
      title: 'Terms of Use — Ancora Study',
      intro:
        'By using Ancora Study (ancora.study and app.ancora.study), operated by Marco Rocci, Via Nizza 78, 00198 Rome, Italy (customer support: info@ancora.study), you agree to these clear rules designed to keep the platform safe, sustainable, and respectful of copyright.',
      sections: [
        {
          title: '1. Minimum Age (14 Years)',
          body: 'You must be at least 14 years old to create an Ancora Study account (pursuant to Art. 8 GDPR and Art. 2-quinquies of Italian Legislative Decree 196/2003).',
        },
        {
          title: '2. Uploaded Content & Strictly Personal Study',
          body: 'You may upload only DRM-free books, lecture notes, documents, audio, and videos that you own or have the legal right to use for personal study and research. Ancora Study is a private individual workspace: public file sharing is disabled and unlawful content is prohibited.',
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
          body: 'The Pro plan (Monthly and Annual) and the Exam Session Pass (90 days) are sold by Paddle.com Market Ltd acting as our Merchant of Record, handling payment processing, VAT/sales tax, invoicing, and refunds. Pro Monthly and Pro Annual renew automatically until cancelled from the customer portal; the Exam Session Pass lasts 90 days and never renews automatically. Included AI credits and transcription minutes have a monthly cap and reset every 30-day cycle. If you go back to the Free plan no content is locked or deleted: books, notes and flashcards stay readable and exportable (.md, .apkg, .tsv, ZIP) and only new uploads beyond the Free quota are paused.',
        },
        {
          title: '6. Refunds & 30-Day Unconditional Money-Back Guarantee',
          body: 'All paid Ancora Study plans (Pro Monthly, Pro Annual, and the 90-day Exam Session Pass) are backed by an unconditional 30-day money-back guarantee: you may request a full refund within 30 days of purchase, no questions asked, either directly through Paddle Buyer Support or by emailing info@ancora.study. See our dedicated Refund Policy for complete details.',
          links: [
            { label: 'Read our Refund Policy', href: '/en/refund' },
            { label: 'Paddle Buyer Support', href: 'https://paddle.net' },
          ],
        },
        {
          title: '7. Google & YouTube API Services Compliance and Anti-AI NCII Policy',
          body: 'By using Google Sign-In or YouTube integrations inside Ancora Study (official embedded YouTube playback, metadata import, and read-only caption retrieval for your own channel via YouTube API Services), you also agree to be bound by the YouTube Terms of Service and the Google APIs Terms of Service. Ancora Study is strictly an educational reading and academic study workspace, provides no image or video generation or manipulation of people, and strictly prohibits uploading, generating, or processing non-consensual intimate content or AI NCII (AI-generated Non-Consensual Intimate Imagery).',
          links: [
            { label: 'YouTube Terms of Service', href: 'https://www.youtube.com/t/terms' },
            { label: 'Google APIs Terms of Service', href: 'https://developers.google.com/terms' },
            { label: 'Google Privacy Policy', href: 'https://policies.google.com/privacy' },
          ],
        },
        {
          title: '8. Customer Support & Operator Contact',
          body: 'Service operator: Marco Rocci — Ancora Study, Via Nizza 78, 00198 Rome, Italy. For customer support, subscription questions, or refund requests email info@ancora.study (we reply within 2 business days). For privacy inquiries email privacy@ancora.study; for copyright notices email abuse@ancora.study.',
          links: [{ label: 'Email info@ancora.study', href: 'mailto:info@ancora.study' }],
        },
      ],
    },
    refund: {
      metaTitle: 'Refund Policy (30-Day Guarantee) — Ancora Study',
      metaDescription:
        'Unconditional 30-day money-back guarantee on Ancora Study Pro plans and Exam Session Pass, no questions asked, via Paddle or info@ancora.study.',
      title: 'Refund Policy — Ancora Study',
      intro:
        'We want you to try Ancora Study Pro and the Exam Session Pass with complete peace of mind. All payments, invoicing, and refunds for Ancora Study are processed by Paddle.com Market Ltd acting as our Merchant of Record.',
      sections: [
        {
          title: '1. Unconditional 30-Day Money-Back Guarantee',
          body: 'You may request a full refund within 30 calendar days of your purchase date, no questions asked and with no restrictive conditions. This guarantee applies in full to every paid Ancora Study plan: Pro Monthly, Pro Annual, and the 90-day Exam Session Pass.',
        },
        {
          title: '2. How to Request a Refund',
          body: 'Request a full refund in whichever way is easiest for you: (a) directly through Paddle Buyer Support using the link in your Paddle receipt email or at paddle.net; or (b) by emailing info@ancora.study with your account email or Paddle order/receipt ID. We respond within 2 business days and instruct Paddle to refund the full amount back to your original payment method.',
          links: [
            { label: 'Email info@ancora.study', href: 'mailto:info@ancora.study' },
            { label: 'Paddle Buyer Support', href: 'https://paddle.net' },
          ],
        },
        {
          title: '3. Subscription Cancellations & Exam Session Pass',
          body: 'You can cancel auto-renewal for Pro Monthly or Pro Annual anytime from the Paddle customer portal inside your Profile; Pro access continues through the end of your current billing period, and any payment remains covered by our 30-day unconditional refund guarantee. The 90-day Exam Session Pass is a one-time purchase that never auto-renews.',
        },
        {
          title: '4. Zero Lock-In on Your Study Materials',
          body: 'After a refund or cancellation, none of your books, highlights, notes, or flashcards are locked or deleted: your account returns to the Free plan and you retain full read access plus open export to Markdown (.md), Anki (.apkg / .tsv), and GDPR ZIP archives.',
        },
        {
          title: '5. Customer Support & Operator Details',
          body: 'Ancora Study is operated by Marco Rocci, Via Nizza 78, 00198 Rome, Italy. For customer support, billing inquiries, or refunds contact info@ancora.study (replies within 2 business days). You can also review our Terms of Use and Privacy Policy.',
          links: [
            { label: 'Terms of Use', href: '/en/terms' },
            { label: 'Privacy Policy', href: '/en/privacy' },
          ],
        },
      ],
    },
  },
};
