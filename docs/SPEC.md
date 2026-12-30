# Ancora — app di studio per libri e video con AI — Specifica MVP e piano d'azione

Nov 17, 2026 · @Marijana

## Istruzioni per l'AI che sviluppa

Questo documento è la specifica da cui si costruisce il prodotto. Si lavora una fase alla volta (sezione Piano d'azione), e una fase è finita solo quando il suo "Fatto quando" è verificato.

- **Fonte di verità:** in caso di dubbio valgono, in ordine, i requisiti con ID (F-xx, NF-xx), poi il modello dati, poi l'API. Se qualcosa manca o è in conflitto, chiedi prima di inventare.
- **Tracciabilità:** ogni commit, test e pull request cita l'ID del requisito (es. `F-12`).
- **Ambito:** costruisci solo ciò che è nella fase corrente; le voci "Dopo l'MVP" non si implementano, ma il modello dati non deve impedirle.
- **Multiutente sempre:** ogni query su dati utente filtra per `user_id` lato server. Nessun endpoint restituisce dati di un altro utente; c'è un test che lo verifica per ogni risorsa.
- **Database:** schema gestito solo con migrazioni Flyway versionate, mai modifiche a mano.
- **Test:** JUnit 5 + Testcontainers (Postgres, storage S3) per il backend; Vitest + Testing Library per il frontend; Playwright per i flussi end-to-end, anche con viewport mobile.
- **Stile:** Java 21, Spring Boot 3.x, codice organizzato per funzionalità (package per dominio); frontend TypeScript in modalità strict.
- **Segreti:** mai nel repository; solo variabili d'ambiente o file `.env` esclusi da git.
- **Definizione di fatto:** test verdi in CI, migrazioni applicate, endpoint documentati in OpenAPI, funzione provata su desktop e su telefono (viewport 390 px), nessun errore in console.

Struttura del repository: monorepo con `backend/` (Spring Boot), `frontend/` (React + Vite), `infra/` (docker-compose, configurazione del reverse proxy, script) e `docs/` (questa specifica esportata in Markdown, decisioni architetturali, riferimento visivo in docs/design).

### Ambiente di lavoro e consegna

- **Dove lavori:** solo nella cartella locale del progetto, sul computer di Marco. Non hai accesso alla VPS e non esegui comandi su di essa: l'installazione la fa Marco a mano.
- **Questa specifica:** va salvata in `docs/SPEC.md` e riletta all'inizio di ogni fase.
- **Il manuale è un deliverable:** `docs/MANUALE-VPS.md`, in italiano, scritto per chi esegue i passi a mano (contenuto nella sezione Manuale di installazione sulla VPS). Ogni fase che tocca installazione, configurazione o servizi esterni aggiorna il manuale nello stesso commit.
- **Script di supporto:** in `infra/scripts/`, idempotenti (eseguibili più volte senza danni), ognuno spiegato nel manuale. Il manuale resta comunque completo anche senza script.
- **Definizione di fatto, in più:** una fase non è finita se il manuale non permette di portarne il risultato sulla VPS.
- **Sviluppo in locale: **README.md spiega come avviare tutto sul computer di Marco con docker-compose.dev.yml, con ricaricamento automatico di backend e frontend e servizi esterni simulati (WireMock per le API, Mailpit per le email).
- **Dati di esempio: **un comando di seed crea due utenti di prova, alcuni libri e video da testdata/, sottolineature e carte in scadenza oggi.
- **Git: **un ramo per fase (es. fase-0-fondamenta), commit piccoli in stile Conventional Commits con l'ID del requisito, pull request che Marco rivede e approva prima di unire su main; ogni fase chiusa riceve un tag di versione.
- **Riferimento visivo: **docs/design contiene le schermate approvate, i token e il logo. Leggi docs/design/README.md prima di ogni schermata: ricostruisci con React, Tailwind e Radix, rispetta disposizione, testi e valori dei token, non copiare il codice delle bozze.

## Prodotto e obiettivi

Un'app web e mobile per studiare sui propri libri, documenti e video: leggi, sottolinei, chiedi all'AI e ripassi con la ripetizione dilazionata. Il valore sta nel ciclo di studio completo, non nel solo lettore.

- **Utenti:** studenti, professionisti e autodidatti che studiano su libri e documenti propri.
- **Differenza rispetto a Readwise Reader:** non solo rivedere le sottolineature, ma trasformarle in flashcard e ripassarle con FSRS, con l'AI che aiuta a capire e a verificare.

Principi:

- **Mobile-first:** ogni schermata nasce per il telefono e si allarga al desktop, non il contrario.
- **Leggero:** usabile con connessione lenta (3G, rete instabile).
- **File privati:** ogni utente vede solo i propri file; niente condivisione di libri tra utenti.
- **AI su richiesta:** l'AI parte solo quando l'utente la chiama, e mostra sempre da quale passaggio prende le informazioni.
- **Dati portabili:** note, sottolineature e flashcard sono esportabili (Markdown, CSV per Anki).

### Metriche di successo della beta

Obiettivi proposti per la beta chiusa, misurati con eventi anonimi in Umami e query aggregate sul database, mai sul contenuto degli utenti.

| Metrica | Obiettivo |
| --- | --- |
| Utenti che tornano dopo 7 giorni | Almeno il 40% |
| Carte ripassate al giorno per utente attivo | Almeno 10 |
| Contenuti caricati con almeno una sottolineatura | Almeno il 50% |
| Utenti che completano il primo avvio | Almeno il 70% |
| File che falliscono l'elaborazione | Meno del 2% |
| Segnalazioni bloccanti aperte a fine beta | Nessuna |

## Ambito

L'MVP copre lettura di libri e video, sottolineature, AI con chiave propria (BYOK) e ripasso. Pagamenti e chat su più libri vengono subito dopo.

| Area | MVP | Dopo l'MVP | Fuori ambito |
| --- | --- | --- | --- |
| Account | Registrazione, login, reset password, eliminazione account, accesso con Google | — | Team e condivisione |
| Formati | PDF, EPUB, MOBI, AZW3, FB2, CBZ; DOCX, ODT, RTF, TXT, MD, HTML convertiti in EPUB | OCR dei PDF scansionati | File con DRM |
| Lettura | Lettore PDF e lettore ebook, posizione sincronizzata | Sintesi vocale | — |
| Video e audio | YouTube con player ufficiale; trascrizione via OAuth (video propri), testo incollato o file .srt/.vtt; caricamento di video e audio con trascrizione gpt-transcribe; modalità solo audio | Trascrizione automatica dei video YouTube pubblici tramite servizio esterno, se richiesta | Scaricare video o audio da YouTube, proxy, Vimeo, corsi protetti |
| Studio | Sottolineature, note, flashcard, ripasso FSRS, tag | Domande guida prima del capitolo, richiamo attivo guidato, esportazione Anki | — |
| AI | BYOK, AI sulla selezione e sul capitolo, scelta del modello | Piano Pro con AI inclusa, chat su un libro o più libri tramite tag | Addestrare modelli sui contenuti degli utenti |
| Pagamenti | — | Piano Free/Pro tramite Merchant of Record | — |
| Piattaforme | Web responsive + PWA installabile | Offline completo, app negli store con Capacitor | App native separate |
| Marketing | — | — | Landing page |

## Requisiti funzionali (MVP)

Ogni requisito ha un ID e un criterio di accettazione verificabile. I valori numerici (limiti, quote) sono predefiniti e vanno resi configurabili.

### Account

| ID | Requisito | Criterio di accettazione |
| --- | --- | --- |
| F-01 | Registrazione con email e password, verifica dell'email | Senza email verificata non si può caricare nessun file |
| F-02 | Login e logout, sessione persistente | Sul telefono la sessione resta attiva 30 giorni senza nuovo login |
| F-03 | Reset della password via email | Il link scade dopo 1 ora e funziona una sola volta |
| F-04 | Eliminazione dell'account | Cancella righe nel database, file nello storage e indici; l'utente non può più accedere |
| F-05 | Esportazione dei propri dati | Un archivio ZIP con note e sottolineature in Markdown e flashcard in CSV |
| F-06 | Accesso con Google (OpenID Connect); il permesso su YouTube si chiede solo quando l'utente collega il canale (consenso incrementale) | Un account email e uno Google con la stessa email verificata diventano un solo account |
| F-07 | Dichiarazione di avere almeno 14 anni alla registrazione, anche con Google o GitHub | Senza la dichiarazione l'account non viene creato; data della dichiarazione salvata |
| F-08 | Gestione degli account Free inattivi: avviso dopo 12 mesi, cancellazione dei file dopo 13 mesi | Un lavoro giornaliero invia gli avvisi e cancella i file scaduti; un accesso azzera il conteggio |
| F-09 | Accesso con GitHub (OAuth App con PKCE `S256`, scope `user:email`, verifica dello scope concesso) accanto a Google: legge `GET /user/emails?per_page=100` e accetta solo l'email `primary` **e** `verified`, mai un indirizzo `@users.noreply.github.com`; stesse regole di unificazione e anti-pre-account-takeover (`F-06`), età e termini (`F-07`) e crediti di prova (`F-191`); il token GitHub serve solo durante il callback e non viene mai salvato né loggato | Un utente GitHub con email primaria verificata entra già verificato; con email primaria non verificata o solo `noreply` torna al login con messaggio chiaro senza creare account; il token non compare mai in DB, sessione o log |

### Libreria e caricamento

| ID | Requisito | Criterio di accettazione |
| --- | --- | --- |
| F-10 | Caricamento file da selettore e trascinamento; max 200 MB per file, quota 2 GB per utente (video a parte, F-72) | Caricamento a blocchi (multipart S3) che riprende se la rete cade |
| F-11 | Formati accettati: PDF, EPUB, MOBI, AZW3, FB2, CBZ, DOCX, ODT, RTF, TXT, MD, HTML | Un formato non supportato o un file con DRM viene rifiutato con un messaggio chiaro |
| F-12 | Metadati automatici: titolo, autore, copertina; modificabili | Dopo il caricamento il libro compare con copertina entro 30 secondi (file fino a 50 MB) |
| F-13 | Libreria a griglia e a lista, ricerca per titolo e autore, filtri per tag e formato, ordine per ultima lettura | Con 500 libri la ricerca risponde in meno di 300 ms |
| F-14 | Tag: crea, rinomina, elimina; più tag per libro | Il filtro per tag mostra solo i libri con quel tag |
| F-15 | Eliminazione di un libro | Spariscono file, sottolineature, note e flashcard collegate, dopo una conferma |

### Lettura

| ID | Requisito | Criterio di accettazione |
| --- | --- | --- |
| F-20 | Lettore PDF (PDF.js): pagine, zoom, indice, ricerca nel testo, scorrimento continuo o a pagine | Un PDF linearizzato da 200 MB mostra la prima pagina senza scaricare tutto il file |
| F-21 | Lettore ebook (foliate-js): impaginato o a scorrimento; carattere, dimensione, interlinea, margini; tema chiaro, scuro, seppia | Le preferenze restano per utente e valgono su tutti i dispositivi |
| F-22 | Posizione di lettura sincronizzata tra dispositivi | Aperto su un altro dispositivo, il libro riparte dalla stessa pagina (PDF) o dallo stesso punto (CFI) |
| F-23 | Progresso in percentuale per ogni libro | Visibile nella libreria |
| F-24 | Navigazione touch: tocco ai lati per girare pagina, tocco al centro per i menu, swipe | Usabile con una mano su un telefono da 390 px |

### Sottolineature e note

| ID | Requisito | Criterio di accettazione |
| --- | --- | --- |
| F-30 | Selezione del testo → menu con 4 colori, nota, Chiedi all'AI, Crea flashcard | Funziona con mouse e con le maniglie di selezione su iOS e Android |
| F-31 | Ancore stabili: CFI per gli ebook; per i PDF pagina + citazione del testo (prima, esatta, dopo) secondo il TextQuoteSelector del W3C Web Annotation | Le sottolineature restano al posto giusto dopo zoom, cambio di carattere e riapertura su un altro dispositivo |
| F-32 | Pannello delle sottolineature del libro, filtro per colore, salto al punto | Un tocco su una voce porta al passaggio evidenziato |
| F-33 | Note libere sul libro, non ancorate al testo | Visibili nel pannello insieme alle sottolineature |
| F-34 | Esportazione in Markdown per libro | Il file contiene citazione, nota, colore e posizione di ogni sottolineatura |
| F-35 | Ricerca in tutta la libreria: titoli, sottolineature, note e trascrizioni, con risultati raggruppati per tipo | Con 10.000 sottolineature i risultati arrivano in meno di 500 ms; un tocco porta al punto esatto |
| F-36 | Pulsante Traduci nel menu di selezione, visibile quando la lingua del documento è diversa da quella dell'utente; la traduzione compare solo dopo il tocco, ogni volta, in un riquadro in cima al menu con Salva come nota; per una parola singola anche una breve definizione. Usa un modello AI piccolo con la chiave dell'utente, altrimenti LibreTranslate installato sulla VPS. Nessuna traduzione automatica | La traduzione compare entro 1,5 s dal tocco su Traduci, anche senza chiave AI; la stessa frase riselezionata viene servita dalla cache senza nuove chiamate; si indica sempre quale motore ha tradotto |

### AI (BYOK)

| ID | Requisito | Criterio di accettazione |
| --- | --- | --- |
| F-40 | Chiavi API dell'utente per OpenRouter, OpenAI e Anthropic | La chiave viene verificata al salvataggio, salvata cifrata e mostrata solo con le ultime 4 cifre |
| F-41 | Scelta del modello predefinito, tra quelli del provider configurato | La scelta vale per tutte le azioni AI finché l'utente non la cambia |
| F-42 | Azioni sulla selezione: Spiega, Riassumi, Traduci (lingua a scelta), Domanda libera | Al modello arrivano solo la selezione e i paragrafi vicini (max circa 2.000 parole) |
| F-43 | AI sul capitolo corrente: riassunto e domande | Capitoli troppo lunghi vengono riassunti a pezzi, con un avviso sul costo stimato |
| F-44 | Risposte in streaming, interrompibili | Il primo testo appare mentre la risposta è ancora in generazione; il tasto Stop interrompe la chiamata |
| F-45 | Salvare una risposta come nota ancorata alla selezione | La nota appare nel pannello delle sottolineature |
| F-46 | Proposta di flashcard dall'AI a partire da una sottolineatura | L'utente modifica o scarta prima del salvataggio; nessuna carta viene salvata senza conferma |
| F-47 | Registro d'uso per utente: richieste, modello, token | Base per i limiti del futuro piano Pro |
| F-48 | Senza chiave configurata né crediti inclusi/di prova attivi, le azioni AI restano visibili ma disattivate | Un messaggio spiega come aggiungere una chiave o attivare la prova/Pro (F-192) |
| F-49 | Lingua delle risposte AI: lingua dell'interfaccia (predefinita), lingua del contenuto o una lingua scelta; modificabile anche per la singola richiesta | Con interfaccia in italiano e libro in inglese, Spiega risponde in italiano; cambiando l'impostazione risponde in inglese |

### Workspace Studio AI e lettura a 3 colonne

| ID | Requisito | Criterio di accettazione |
| --- | --- | --- |
| F-100 | Su desktop (`>= 1024 px`) il lettore si organizza in un workspace a 3 colonne apribili/chiudibili tramite i pulsanti `Indice`, `Sottolineature` e `AI`: colonna sinistra con ricerca e indice, colonna centrale col libro/video (rendering PDF double-buffered senza sfarfallio, gestione puntatore «1° clic pulisce selezione/menu, 2° clic commuta le barre» e strumento di ritaglio rettangolare `✂️`) e popover `Aa`, colonna destra snella con 3 tab nette senza duplicazioni (**Studio**, **Tutor**, **Quaderno**) mantenute in memoria senza refresh, popup modale `⚙️` per le opzioni AI e modali ampie centrate per Studio Viewer e Tutor espanso; su mobile (`< 1024 px`) restano i fogli dal basso | I pulsanti aprono/chiudono le colonne; il doppio clic seleziona parole anche a fine riga senza girare pagina; il cambio tab non ricarica il pannello né allunga il footer |
| F-101 | Selettore esplicito dell'ambito AI dentro il modale di configurazione di ciascuno strumento Studio (senza specchietto duplicato nella colonna `Studio`): scelta tra Pagina/Sezione corrente (predefinita), Intervallo (`Da pag. X a Y` / `Da § X a Y` / `Da mm:ss a mm:ss` o capitolo pre-impostato dall'indice) o Solo sottolineature, con conteggio parole e stima preventiva del costo; premendo `Genera` il modale si chiude subito e l'elemento lavora in background in *Materiali generati* fino a diventare cliccabile | Cliccando uno strumento la pagina corrente è già pronta; cambiando l'intervallo si aggiornano parole e costo; `Genera` chiude il modale, mostra lo stato di lavorazione in lista e non apre popup forzati a fine lavoro |
| F-102 | Riassunto strutturato del range selezionato tramite modale di configurazione pre-invio (scelta taglio *Essenziale*, *Approfondito* o *Formule e teoremi* + focus su misura opzionale): panoramica, punti chiave e termini essenziali con citazioni (`[p. X]`, `[§ X]` o `[mm:ss]`) cliccabili | Si sceglie taglio/focus senza toccare le impostazioni generali; una volta pronto in lista, un clic apre il viewer e `[p. X]` porta al punto citato |
| F-103 | Mappa concettuale interattiva del range selezionato tramite modale di configurazione (profondità *Panoramica* o *Dettagliata* + focus opzionale): nodo radice, rami e sotto-nodi espandibili con citazioni cliccabili e salvataggio come nota Markdown | La mappa viene generata in background, si esplora nel viewer al clic senza librerie esterne pesanti e i riferimenti aprono il punto citato |
| F-104 | Studio per ricordare — Mazzo di flashcard dal range tramite modale di configurazione (`5 / 8 / 12` carte, formato *Misto / Solo D/R / Solo Cloze* + focus opzionale): generato in background in *Materiali generati*, revisionabile al clic con salvataggio singolo o `Salva tutte` (`F-46`) e archiviazione esclusiva nel **Quaderno** con modalità allenamento copri-retro | Nessuna carta entra nello Studio senza conferma; una volta salvate, le carte vivono nel Quaderno dove sono filtrabili per pagina, allenabili e modificabili |
| F-105 | Studio per ricordare — Mini-quiz interattivo («Mettimi alla prova») tramite modale di configurazione (`3 / 5 / 8` domande, livello *Base* o *Esame* + focus opzionale): generato in background, verifica immediata al clic, spiegazione con citazione cliccabile e pulsante «Trasforma errori in flashcard» | Dopo aver aperto il quiz pronto e risposto, l'utente vede subito esito e spiegazione e può convertire gli errori in flashcard proposte |
| F-106 | Persistenza degli artefatti dello Studio AI (riassunti, mappe, quiz) per utente e documento con indicazione del range usato, eliminazione singola ed esportazione nell'archivio dati GDPR (`F-05`) | Riaprendo il libro gli artefatti salvati sono subito consultabili; `POST /me/export` include `studio_artifacts.json` |
| F-107 | Quaderno inline nella colonna destra (unica casa del patrimonio salvato dall'utente): filtri per categoria (`Tutto`, `Sottolineature`, `Carte`, `Note`), pallini colore circolari e `Solo pagina corrente`, note libere con contesto pagina attivabile/disattivabile (`[p. X]` con badge cliccabile), modifica inline senza popup ed esportazione Markdown | Note contestuali, sottolineature e carte si filtrano, modificano e aprono alla pagina citata direttamente dal Quaderno |
| F-108 | **Tutor AI contestuale & Snipping Tool matematico/visivo**: scheda dedicata `Tutor` (espandibile a scelta in modale ampia) dotata di **pillola «Contesto» cliccabile stile NotebookLM** (`Pagina corrente`, `Capitolo attuale` a 1 clic, `Intervallo` con `+3/+5 pag.` o `Sottolineature`, entro i limiti `NF-46` + collegamento diretto `✨` dall'Indice), composer multimodale unificato in basso (allegati ritaglio/citazione con miniatura cliccabile in lightbox `z-[80]`, bottone compatto `✂️`, `<textarea>` e `Invio ↔ Stop`), chip rapidi neutri (incluso `Traduci` sul ritaglio) che popolano l'input senza auto-inviare, **ritaglio rettangolare persistente e regolabile in 2 tempi** con maniglie `44×44 px`, contorno tratteggiato ancorato alla pagina e **render offscreen ad alta risoluzione** (`<= 1600 px`, `"detail": "high"`), più **fallback Vision automatico** sulle pagine PDF scansionate prive di testo OCR (mai invio di `chapterTitle` come contenuto); invia l'immagine via Vision (Pro/Trial/BYOK, fail-fast se `vision: false`, `imageDataUrl` redatto nei log `NF-12`), auto-consuma il solo ritaglio all'invio con `Riusa immagine` sulla cronologia e renderizza LaTeX con `KaTeX` locale in chunk lazy (`NF-20`, `NF-23`) | La pillola Contesto in Tutor si apre al clic; tracciando un rettangolo su una pagina PDF il box resta regolabile e confermabile, l'allegato vive nel composer in basso con zoom/modifica, su PDF non-OCR la pagina corrente viene inviata automaticamente come immagine al Tutor Vision e le equazioni sono renderizzate con KaTeX |

### Progetti di studio multi-sorgente

| ID | Requisito | Criterio di accettazione |
| --- | --- | --- |
| F-110 | **Gestione Progetti di Studio (`study_projects`)**: creazione, modifica (titolo, descrizione, colore) ed eliminazione di un progetto senza mai cancellare i libri o le loro annotazioni; associazione ordinata di più sorgenti dalla Libreria (`study_project_sources`, con filtro rapido anche per `#tag` in fase di scelta) e caricamento diretto; accesso da `Libreria → Progetti` e dalla sidebar desktop (`PROGETTI`) | Eliminando un progetto i contenuti, le sottolineature e le flashcard restano intatti in Libreria (salvo rimozione esplicita opzionale dei soli video YouTube raggruppati da playlist e privi di dati di studio, F-182); un libro può appartenere a più progetti senza duplicazione |
| F-111 | **Workspace a 3 colonne Multi-Sorgente (`/projects/:projectId`)**: colonna sinistra con **Sorgenti del progetto** (clic = apre al centro, spunta `[✓]` = `ai_enabled`, `+ Aggiungi`) + **Indice & Cerca** della fonte attiva; colonna centrale con linguette rapide delle sorgenti e **1 sola istanza del lettore montata in RAM**; colonna destra (`Studio \| Tutor \| Quaderno`) persistente sull'intero progetto senza refresh al cambio fonte | Cambiando libro o video al centro si riprende la posizione salvata di ciascuna fonte, mentre chat Tutor, generazioni Studio in corso e filtri Quaderno restano intatti |
| F-112 | **Indicizzazione `document_chunks` per unità e backfill automatico**: estrazione nella pipeline worker pagina per pagina (`PDF` `1..N`), sezione per sezione (`EPUB`) e per blocchi temporali (`Media`) con `locator` JSONB e indice full-text `tsvector` GIN per lingua (`NF-34`) a costo API zero, più backfill automatico idempotente per i contenuti `ready` già presenti | Ogni documento in un progetto dispone dei chunk indicizzati per lingua senza chiamate esterne al caricamento e funziona con qualsiasi chiave BYOK |
| F-113 | **Quaderno Unificato del Progetto e salto incrociato**: aggrega sottolineature, carte FSRS e note di tutte le sorgenti del progetto + note generali di progetto, con filtro per categoria e sorgente ed **esportazione Markdown unica** (`GET /api/v1/projects/{id}/export.md`); cliccando `[Titolo fonte · p. X ↗]` o `[Titolo · mm:ss ↗]` la colonna centrale commuta automaticamente su quella fonte e salta al punto esatto | Una sottolineatura fatta nel progetto compare anche aprendo il libro singolo; il clic sul riferimento incrociato cambia fonte al centro e apre la pagina o il minuto citato |
| F-114 | **Tutor Multi-Sorgente + Snipping Tool**: pillola `📍 Contesto` estesa con **«Sorgenti spuntate `[✓]` del progetto»** (retrieval ibrido su sottolineature/note + `document_chunks` bilanciato per documento entro `NF-46` `<= 15.000` parole) e **«Solo sottolineature/note del progetto»**, combinabile coi ritagli `✂️` del PDF attivo al centro; citazioni multi-fonte cliccabili | Una domanda trasversale tra manuale e slide produce risposta con `KaTeX` e citazioni cliccabili che aprono la fonte corrispondente alla pagina esatta |
| F-115 | **Studio AI Multi-Sorgente in background**: i 4 generatori operano sulla fonte attiva o sulle sorgenti `[✓]` del progetto salvando gli artefatti su `study_artifacts.project_id` (inclusi in `POST /me/export` `F-05`); le flashcard confermate si salvano sul `document_id` della fonte citata | `Genera` chiude il modale, lavora in background in *Materiali generati* del progetto e salva le carte confermate sui rispettivi libri |
| F-116 | **Ripasso FSRS filtrato per Progetto**: in `/study` e nelle API `/cards`, `/review/queue`, `/review/stats` è possibile filtrare e avviare una sessione di ripasso FSRS sulle carte di tutte le sorgenti di un progetto, alternandole tra i contenuti | Scegliendo un progetto nello Studio FSRS, le carte in scadenza delle sue sorgenti vengono ripassate in modo alternato |

### Studio e ripasso

| ID | Requisito | Criterio di accettazione |
| --- | --- | --- |
| F-50 | Flashcard di due tipi: domanda/risposta e frase con buco (cloze); ogni carta è collegata al passaggio di origine | Ogni carta mostra libro e posizione di provenienza |
| F-51 | Creazione di una carta da una sottolineatura | Al massimo 2 tocchi dalla selezione alla carta salvata |
| F-52 | Ripasso giornaliero con FSRS: risposta a 4 livelli (Di nuovo, Difficile, Bene, Facile) | Le date di ripasso sono calcolate con la libreria java-fsrs; ritenzione desiderata predefinita 0,9, configurabile |
| F-53 | Ripasso filtrato per libro o per tag | Con un tag scelto, le carte di libri diversi si alternano nella sessione |
| F-54 | Da una carta, Apri nel libro | Si apre il lettore sul passaggio di origine |
| F-55 | Riepilogo: carte da ripassare oggi, carte ripassate negli ultimi 30 giorni | Visibile nella schermata Studio |
| F-56 | Promemoria di ripasso con notifica push (Web Push con chiavi VAPID; su iPhone funziona con la PWA installata) all'orario e nel fuso scelti dall'utente | Notifica "Hai N carte da ripassare" solo nei giorni con carte in scadenza; si disattiva dalle impostazioni |
| F-57 | Promemoria via email, facoltativo, al posto o in aggiunta alla notifica | Ogni email ha un link per disattivarla con un tocco |

### App mobile (PWA)

| ID | Requisito | Criterio di accettazione |
| --- | --- | --- |
| F-60 | PWA installabile con manifest e service worker | Si installa dalla schermata Home su iOS e Android |
| F-61 | Condivisione di un file verso l'app (share target) | Su Android un PDF condiviso da un'altra app viene caricato in libreria |

### Video e audio

| ID | Requisito | Criterio di accettazione |
| --- | --- | --- |
| F-70 | Aggiungere un video YouTube incollando il link; riproduzione con il player ufficiale incorporato (IFrame Player API) | Il video si riproduce nell'app; la qualità si adatta alla rete tramite YouTube |
| F-71 | Trascrizione dei video YouTube: video propri con OAuth e API ufficiale (`captions.list`, `captions.download`); altri video con testo incollato dal pannello "Mostra trascrizione" o file .srt/.vtt | Il testo incollato con minutaggi viene diviso in segmenti con inizio e fine; nessun download di audio o video da YouTube |
| F-72 | Caricamento di video e audio (MP4, WebM, MOV, MP3, M4A, WAV, OGG) o link diretto a un file; max 2 ore e 2 GB per file; quota video separata di 5 GB per utente nel piano Free (50 GB nel Pro, F-150) | Oltre i limiti, messaggio chiaro prima di iniziare il caricamento |
| F-73 | Sottotitoli .srt/.vtt caricati insieme al file e usati come trascrizione | Nessuna trascrizione AI se i sottotitoli sono presenti |
| F-74 | Trascrizione automatica con gpt-transcribe (chiave OpenAI dell'utente): audio estratto, diviso in pezzi entro il limite dell'API, risultato riunito con i minutaggi | Prima di avviare viene mostrato il costo stimato (listino attuale 0,0045 $/minuto, valore configurabile) |
| F-75 | Senza chiave OpenAI la trascrizione automatica è disattivata | Un messaggio spiega che serve una chiave OpenAI; restano i file .srt/.vtt |
| F-76 | Lettore video: trascrizione sincronizzata con la riga corrente evidenziata, tocco su una riga = salto al minuto, velocità da 0,5x a 2x, posizione salvata | Il salto avviene entro 1 s sui file caricati |
| F-77 | Modalità solo audio + trascrizione: traccia Opus per i file caricati, qualità minima per YouTube | Su "Slow 3G" l'audio parte entro 5 s |
| F-78 | Sottolineature, note, AI e flashcard sulla trascrizione, con ancora a minutaggio; Apri nel video | La carta riapre il video al secondo d'inizio del passaggio |
| F-79 | Capitoli: da YouTube quando presenti, altrimenti proposti dall'AI dalla trascrizione; riassunto per capitolo | I capitoli compaiono come indice cliccabile |
| F-80 | Versione video a 480p generata al caricamento per le reti lente; l'originale resta | Finché non è pronta si riproduce l'originale |

### Primo avvio e feedback

| ID | Requisito | Criterio di accettazione |
| --- | --- | --- |
| F-62 | Primo avvio guidato: carica il primo libro o video, fai la prima sottolineatura, crea la prima carta | Si può saltare e non ricompare |
| F-63 | Tasto Segnala un problema, con descrizione e screenshot facoltativo | La segnalazione arriva all'amministratore via email e resta nel database |
| F-64 | Primo avvio editoriale nel percorso reale: parte subito dopo la registrazione e il primo accesso social (`RedirectIfAuthenticated` → `/`); accoglie l'utente con marchio Ancora e nome, mostra in 1 vista il ciclo in 3 momenti (lettura/sottolineatura → AI citata → flashcard FSRS) e le rassicurazioni chiave (incluso lo stato dei crediti AI di prova se attivi), offre drag & drop + selettore file reale (`multiple`, formati supportati) con caricamento visibile in Libreria e gestione email non verificata (`Rinvia email` protetto da rate limit) | Dopo la registrazione si arriva a `/welcome`; scelto o trascinato un PDF, la Libreria apre il pannello di caricamento e mostra l'avanzamento; senza email verificata compare il messaggio e «Rinvia email» |
| F-65 | In Libreria il clic su copertina o titolo di un contenuto pronto e leggibile (`status = ready` e, offline, scaricato) apre il lettore (`/read/:id`); la scheda (`/documents/:id`) resta accessibile da un pulsante «Dettagli» separato (`>= 44×44 px`, fuori dal `<Link>`); contenuti in elaborazione o falliti aprono ancora la scheda | Un clic sulla copertina di un PDF pronto apre `/read/:id`; «Dettagli» apre `/documents/:id` con area di tocco `>= 44×44 px` |
| F-66 | Documento di esempio interattivo (`POST /documents/sample`): da `/welcome`, dallo stato vuoto di `/library` e dalla sandbox ospite (`F-67`), l'utente può aprire in 1 clic una guida PDF di 3 pagine (IT/EN, con indice capitoli, testo selezionabile, copertina WebP, `document_chunks` e seed iniziale di 2 sottolineature, 1 nota `[p. 2]`, 1 Riassunto Studio, 1 valutazione Feynman a semaforo con `gapCards` e 3 flashcard FSRS in scadenza marcati `is_sample_seed = true`) subito pronta in `/read/:id`, idempotente (max 1 copia per account, ripristinata senza ri-seed dopo purge inattività `F-08`), apribile anche prima della verifica email (con OCR e crediti AI bloccati finché non verifica) ed eliminabile come un normale documento | Un clic su «Prova la guida di esempio» apre subito `/read/:id` con PDF 3 pagine pronto e annotazioni/Studio/FSRS cliccabili; doppio clic parallelo non crea duplicati; la card in Libreria mostra il badge «Esempio» ed è eliminabile liberando la quota |
| F-67 | Sandbox ospite effimera 1-clic (`POST /auth/guest`, `/demo`, Modello C / Scelta 3A): da `/demo` (con `?lang=it\|en` e 1 clic esplicito `POST`, mai creazione automatica su `GET`) e dalla fascia su `/login` e `/register`, un visitatore non autenticato avvia un account ospite isolato ed effimero (`is_guest = true`, durata rigida 24h verificata su ogni richiesta autenticata, pulizia automatica DB + S3 + sessioni nel `backend-worker`, protetto da CSRF, rate limit per IP e tetto globale `max-active`) che apre subito `/read/:id` sulla guida pre-popolata (`F-66`); lettura, sottolineature, note, ripasso FSRS, carte da `gapCards`, ricerca ed export Markdown/Anki funzionano live, mentre upload, OCR, media/YouTube, BYOK, AI live, `DELETE` artefatti Studio, traduzione, creazione/modifica Progetti/Esami, billing, push, feedback, invio email, `POST /me/export` e `DELETE /me` restituiscono `403 guest-action-not-allowed`; nessun salvataggio offline in `localStorage` e logout pulito verso `/register` | Un visitatore apre `/demo?lang=en`, clicca «Launch instant demo» e atterra in `/read/:id` con 2 sottolineature, Studio/Feynman cliccabili e 3 carte FSRS; due ospiti sono completamente isolati (`NF-03`); tutti gli endpoint bloccati rispondono `403`; dopo 24h l'ospite scade subito (`401`) e viene ripulito dal worker senza file S3 orfani |

### Amministrazione

| ID | Requisito | Criterio di accettazione |
| --- | --- | --- |
| F-90 | Ruolo admin; elenco utenti con piano, spazio usato e ultimo accesso; sospensione, grant manuale Pro ed eliminazione definitiva di un account non amministratore | Solo gli admin vedono queste schermate; ogni azione finisce nel registro di audit |
| F-91 | Elenco delle segnalazioni (F-63) con stato: nuova, in corso, chiusa | Lo stato si cambia con un tocco |
| F-92 | Lavori falliti (conversioni, trascrizioni, ricodifiche) con errore e Riprova | Riprova rimette il lavoro in coda |
| F-93 | Richieste di rimozione: registrazione, contenuto nascosto all'utente, notifica all'utente, decisione finale | Ogni passaggio resta tracciato con data |
| F-94 | Cruscotto con le metriche della beta, solo dati aggregati | Nessun contenuto degli utenti visibile |
| F-95 | Funnel di attivazione aggregato in `/admin` sugli utenti reali non admin (`role = 'user' AND is_guest = false`) iscritti negli ultimi 30 giorni: funnel principale sui contenuti propri (`sample_key IS NULL`: iscritti → email verificata → primo contenuto proprio → prima sottolineatura → prima carta → primo ripasso → attivi al giorno 7 su sotto-coorte matura `>= 7g`, più attivazione entro 48 ore su sotto-coorte matura `>= 48h`, obiettivo 35–40%), affiancato dal riepilogo separato «Percorso guida di esempio» (escludendo le righe `is_sample_seed = true` ma includendo `review_logs` reali sulla guida) e dal contatore aggregato separato della sandbox ospite (`guest_demo_daily_stats`: attive ora, avviate e con interazione negli ultimi 30 giorni) | `GET /admin/metrics` restituisce solo conteggi, denominatori di coorte matura e percentuali, mai email o ID; esclude admin e ospiti dalle metriche reali, separa guida di esempio e sandbox ospite |

### OCR dei PDF scansionati ed esportazione Anki (Fase 12, dopo l'MVP)

Dettagli tecnici in `docs/adr/0004-ocr-pdf-scansionati-e-export-anki.md`.

| ID | Requisito | Criterio di accettazione |
| --- | --- | --- |
| F-120 | Rilevamento automatico dei PDF scansionati (pagine immagine prive di livello testuale, escludendo pagine bianche) senza ritardare l'apertura immediata del file | Un PDF scansionato raggiunge subito stato `ready` con conteggio delle pagine senza testo; pagine bianche non generano falsi positivi |
| F-121 | Riconoscimento ottico del testo (OCR) nel worker (`ocrmypdf` + Tesseract, lingue principali, balcanico latino `hrv+srp_latn` e alfabeti universali `script-latn`/`script-cyrl`, concorrenza limitata `NF-45`), **su richiesta di default** (`OCR_AUTO_ENQUEUE=false`, `POST /documents/{id}/ocr`), con avanzamento pagina per pagina (`ocr_pages_done`), annullamento atomico (`DELETE /documents/{id}/ocr` con terminazione albero processi) e recovery dei job orfani (`ADR 0017`) | L'upload di un PDF scansionato imposta `ocr_status = recommended` senza accodare job; avviando l'OCR il worker avanza pagina per pagina senza degradare il documento in caso di errore o annullamento, e al termine rigenera `render.pdf` linearizzato (`NF-21`), incrementa `render_version` e aggiorna indice full-text e `document_chunks` |
| F-122 | Controllo OCR nell'interfaccia (Dettaglio e Lettore): selettore lingua raggruppato con memoria locale e stima durata, avanzamento `pagina X di Y`, pulsante `Annulla`, avvio o riesecuzione forzata e gestione errori/offline | L'utente sceglie la lingua direttamente nel Lettore o nel Dettaglio, segue il progresso pagina per pagina, può annullare in qualsiasi momento e al termine il testo del PDF diventa selezionabile e ricercabile |
| F-123 | Esportazione delle flashcard in formato nativo Anki `.apkg` (`GET /cards/export?format=apkg`) per libro, tag, Progetto o intera libreria | Il pacchetto contiene modelli Basic e Cloze compatibili tema chiaro/scuro, mazzi gerarchici, citazioni fonte, matematica `\(...\)` / `\[...\]` e GUID stabili senza dipendenze JS nel frontend (`NF-20`) |
| F-124 | Esportazione alternativa `.tsv` per Anki 2.1.54+ (`GET /cards/export?format=tsv`) con direttive native di separatore, tipo nota, mazzo e tag | Il file TSV si importa direttamente in Anki Desktop / AnkiDroid con tag e citazioni intatti |

### Offline completo dei contenuti (Fase 14A, dopo l'MVP)

Dettagli tecnici in `docs/fase-14a.md` e `docs/adr/0006-offline-completo-contenuti.md`.

| ID | Requisito | Criterio di accettazione |
| --- | --- | --- |
| F-140 | Download esplicito sul dispositivo («Rendi disponibile offline» / «Rimuovi dal dispositivo») per PDF, ebook e audio/video caricati e pronti; mai per YouTube (`F-70`). Per i video: di default audio Opus + trascrizione, con opzione «Scarica anche video 480p» se pronta. Avanzamento, annullamento e controllo spazio | Il contenuto scaricato mostra stato «Offline» in Libreria e Dettaglio; l'annullamento libera subito lo spazio; con spazio insufficiente compare un messaggio chiaro senza corrompere altri download; un file cambiato sul server durante il download non viene mai salvato come pronto |
| F-141 | Avvio a freddo e apertura senza rete: sessione offline valida 30 giorni dall'ultimo accesso riuscito (`F-02`), codice dei lettori rimesso in cache anche dopo un aggiornamento dell'app, Libreria con filtro «Offline», lettura PDF/ebook a blocchi dal file locale e riproduzione media locale con trascrizione e capitoli | Con rete spenta e ricaricamento completo l'utente apre Libreria, un PDF, un EPUB e un audio scaricati senza errori; con rete lenta o server irraggiungibile l'app entra in modalità offline entro 8 s |
| F-142 | Continuità di studio offline: posizione di lettura (`F-22`), sottolineature, note, flashcard e ripasso FSRS su tutte le carte dell'utente, sincronizzati tramite `/api/v1/sync` al ritorno online; avviso chiaro per AI, Tutor, Traduci, YouTube e Progetti | Le modifiche offline compaiono subito e arrivano al server al ritorno online; il mazzo offline include tutte le carte anche oltre 200; posizioni aggiornate su altri dispositivi vengono applicate |
| F-143 | Integrità e gestione dello spazio sul dispositivo: nuova versione sul server (OCR o nuova trascrizione) segnalata con «Aggiorna»; copia locale rimossa all'eliminazione del contenuto (`F-15`) o dell'account (`F-04`); sezione in Profilo con elenco, spazio usato, rimozione singola o totale e stato coda sincronizzazione | Dopo OCR o nuova trascrizione la copia locale è segnalata come aggiornabile; eliminando un contenuto la copia sparisce; dal Profilo si libera spazio anche offline |
| F-144 | Separazione per utente e trasparenza: dati e file locali separati per `user_id` (`NF-03`); logout e `401/403` chiudono subito la sessione offline conservando la coda modifiche non ancora inviata; i file scaricati restano non cifrati sul dispositivo fino a rimozione o eliminazione account e lo dichiara l'informativa | Un secondo utente sullo stesso browser non vede i contenuti del primo nell'app; dopo il logout l'avvio offline porta a `/login`; l'informativa chiarisce la conservazione locale dei file scaricati |

### Piano Pro (Fase 15, dopo l'MVP)

Dettagli tecnici in `docs/pro.md` e `docs/adr/0005-piano-pro-paddle-e-portafoglio-ai.md`.

| ID | Requisito | Criterio di accettazione |
| --- | --- | --- |
| F-150 | Quote di spazio: Free 2 GB documenti e 5 GB video/audio; Pro 30 GB documenti e 50 GB video/audio | Le quote cambiano subito all'attivazione o alla fine del Pro; oltre quota il nuovo caricamento è rifiutato con messaggio chiaro |
| F-151 | Abbonamento Pro Mensile (7,90 €) e Pro Annuale (59 €) tramite checkout Paddle (Merchant of Record); sconti studenti solo con coupon Paddle | Il pagamento si completa senza che Ancora tratti dati di carta; un secondo abbonamento ricorrente attivo viene bloccato |
| F-152 | Pass Sessione d'Esame: 19 € una tantum per 90 giorni di Pro, senza rinnovo automatico | Un secondo acquisto estende la scadenza senza perdere giorni; alla scadenza si torna a Free senza addebiti |
| F-153 | Attivazione, rinnovo, pagamento non riuscito, disdetta e rimborso del piano gestiti in automatico dai webhook firmati di Paddle | Firma HMAC verificata; un evento ripetuto non ha effetti doppi e uno più vecchio non sovrascrive lo stato più recente; con pagamento non riuscito il Pro resta attivo per 72 ore |
| F-154 | Portafoglio AI mensile incluso nel Pro: Tutor, Studio AI, ritagli, capitoli e traduzioni con modelli scelti lato server, budget per ciclo di 30 giorni | Oltre il budget la richiesta è rifiutata con la data di rinnovo; al massimo 2 richieste AI incluse simultanee per utente; costo stimato registrato senza testo (F-47) |
| F-155 | Coesistenza con le chiavi personali (BYOK): modalità AI automatica (crediti Pro, poi chiave personale), solo crediti Pro o solo chiave personale; 180 minuti di trascrizione inclusi al mese | Per gli utenti Free con chiave BYOK o con trial disattivato/esaurito valgono F-48 e F-75 (altrimenti F-190–F-192); a budget Pro esaurito la modalità automatica passa alla chiave personale se presente |
| F-156 | Portale cliente Paddle per abbonamento, metodo di pagamento e fatture; nessun blocco al ritorno a Free; abbonamento revocato subito con l'eliminazione dell'account (F-04) | Dopo il downgrade ogni libro, nota e flashcard resta leggibile ed esportabile e il contatore di inattività (F-08) riparte da zero |
| F-157 | Pro concesso o revocato a mano dall'admin (beta tester, account interni), con scadenza facoltativa, e metriche Pro aggregate (utenti Pro, Pass attivi, spesa AI del mese) | Ogni concessione o revoca finisce nel registro di audit (F-90); la revoca non tocca abbonamenti o Pass pagati; nessun contenuto degli utenti visibile (F-94) |

### Modalità Esame (Fase 16, dopo l'MVP)

Dettagli tecnici in `docs/fase-16.md`.

| ID | Requisito | Criterio di accettazione |
| --- | --- | --- |
| F-160 | Configurazione di un esame su un Progetto di Studio (`study_exams`): data d'esame come data locale nel fuso dell'utente (da oggi a oggi+365), titolo facoltativo (`<= 200` caratteri) e giorni finali di solo ripasso (`0..14`, predefinito `3`); al massimo un esame per progetto (`PUT` idempotente), modificabile ed eliminabile; l'eliminazione del progetto rimuove l'esame, mentre il ritorno a Free lo conserva | Data nel passato o oltre 365 giorni restituisce `400`; `reviewOnlyDays = 15` restituisce `400`; un secondo `PUT` aggiorna lo stesso record senza duplicati; eliminando il progetto l'esame viene rimosso |
| F-161 | Panoramica d'esame su `/projects/:projectId/exam`: conto alla rovescia e fase (`READING`, `REVIEW_ONLY`, `EXAM_DAY`, `PAST`), piano giornaliero per ogni sorgente pronta (pagine per PDF da `pageCount` e `readingProgress` con ripiego percentuale se `pageCount` manca, percentuale per ebook, minuti per media da `durationMs`) con obiettivo di oggi `ceil(rimanente / (giorni_mancanti - reviewOnlyDays))` (`0` se `giorni_mancanti <= reviewOnlyDays`) e carico di carte di oggi (scadute + extra d'esame) | Con orologio fisso, un PDF da 300 pagine al 40%, 10 giorni all'esame e 2 giorni di solo ripasso produce 180 pagine rimanenti e obiettivo giornaliero di 23 pagine; in fase `REVIEW_ONLY` con pagine rimanenti non divide per zero e segnala le pagine residue |
| F-162 | Padronanza prevista alla data dell'esame (`examDate.atTime(9, 0)` nel fuso dell'utente, oppure `now` se già passato) calcolata con la formula FSRS continua a giorni frazionari `(1 + FACTOR * t / S)^DECAY` usando `Scheduler.getFACTOR()`/`getDECAY()` di `java-fsrs`: livelli carta Solida (`>= 0,90`), In calo (`0,70–0,90`), Debole (`< 0,70`, e sempre per carte in `relearning`; `learning` al massimo In calo) e Da studiare (`last_review` nullo o `stability` nulla/<=0/non finita); aggregazione per progetto, sorgente e capitolo (`EMPTY` se 0 carte, `UNSTUDIED` se 0 studiate, `SOLID` degradato a `FADING` se copertura `< 0,80`); livello mai affidato al solo colore (`NF-31`) | Una carta valutata «Di nuovo» (`relearning`) a `< 24h` dall'esame non risulta mai Solida; carte mai ripassate risultano «Da studiare» senza errori; per `t` intero la formula coincide con `getCardRetrievability`; ogni badge mostra testo o percentuale oltre al colore |
| F-163 | Persistenza dell'Indice di primo livello dei documenti PDF ed ebook (`document_tocs` via `PUT /documents/{id}/toc`, inviato dal lettore solo al cambio hash) e termometro di padronanza accanto alle voci dell'Indice nel workspace del progetto per PDF ed ebook (colonna sinistra desktop e foglio dal basso mobile); per i media la padronanza per capitolo da `media_chapters` (`F-79`) è mostrata nella panoramica `/projects/:projectId/exam` | Aprendo un PDF/ebook una volta l'indice viene salvato senza reinvii a hash invariato (rifiuto `400` per media o incoerenze); nel workspace del progetto con esame compaiono livello e percentuale accanto ai capitoli PDF/ebook senza duplicati; senza indice la padronanza resta visibile per sorgente con avviso chiaro |
| F-164 | Ripasso «verso l'esame» (`/projects/{id}/exam/queue`): esclude documenti oscurati (`F-93`); prima le carte scadute alternate tra sorgenti, poi fino a 20 carte extra al giorno in stato `review` non ancora scadute con probabilità di ricordo all'esame inferiore alla `desired_retention` dell'utente ordinate dalla più a rischio; tetto rimosso in `REVIEW_ONLY`/`EXAM_DAY`, `0` extra in `PAST`; conteggio extra del giorno tramite `COUNT(DISTINCT card_id)` su `review_logs` (`prev_state = 'review'` e `prev_due > reviewed_at + 1 min`) nel fuso locale; offline ripiego sulla coda normale con avviso | Le carte scadute precedono gli extra; carte in `learning`/`relearning` non entrano negli extra e la stessa carta ripassata due volte nello stesso giorno conta per 1; il tetto di 20 si applica in `READING` e viene rimosso in `REVIEW_ONLY`/`EXAM_DAY`; ogni ripasso registra `prev_due`; offline l'utente vede l'avviso e ripassa con la coda locale |
| F-165 | Accesso riservato al Piano Pro e al Pass Sessione d'Esame (`F-152`): creare/modificare l'esame, leggere la panoramica/padronanza e aprire la coda d'esame richiedono Pro effettivo (altrimenti `402 pro-plan-required`); Free vede un'anteprima bloccata con invito al Pass/Pro; leggere (`GET`) ed eliminare (`DELETE`) l'esame e l'export GDPR (`F-05`, inclusi esami e indici) restano sempre permessi (zero lock-in) | Un utente Free riceve `402` su `PUT /exam`, `GET /overview` e `GET /queue`, ma può leggere ed eliminare un esame preesistente dopo downgrade e riceve `exams.json` e `document_tocs.json` nell'export GDPR |

### Metodo Feynman Inverso (Fase 17, dopo l'MVP)

Dettagli tecnici in `docs/fase-17.md` e `docs/adr/0008-metodo-feynman-inverso.md`.

| ID | Requisito | Criterio di accettazione |
| --- | --- | --- |
| F-170 | Compositore «Verifica Feynman» (*Spiegalo tu al libro*) nel tab Studio AI su singola fonte (PDF, ebook, media: pagina/sezione/finestra, capitolo, intervallo, sottolineature) e nei Progetti di Studio multi-sorgente (`project_sources`, `project_highlights`): spiegazione testuale dello studente (`10..6.000` caratteri dopo `trim`) e velo anti-sbirciata opaco sul lettore centrale (`bg-paper` solido, pausa automatica di audio/video, pulsante `Mostra il testo / Copri il testo` `>= 44×44 px` sia sul velo sia nel compositore per l'uso da `BottomSheet` mobile, disattivazione automatica su invio, chiusura, cambio scheda/documento, modalità focus/ritaglio e salto a citazione) | Aprendo Verifica Feynman il lettore centrale viene coperto con opacità piena senza coprire l'header media (56 px); la bozza resta preservata in caso di errore di rete, timeout o annullamento; sotto `10` o oltre `6.000` caratteri dopo `trim` il backend risponde `400` prima di prenotare crediti AI |
| F-171 | Valutazione AI fedele esclusivamente al testo reale dell'intervallo (`<= 15.000` parole, `NF-46`; nei Progetti retrieval `tsvector` arricchito con fino a 16 termini significativi distribuiti sulla spiegazione dello studente, senza negazioni da trattini `-` e con omissioni valutate solo sugli argomenti affrontati): riscontro strutturato a semaforo senza voti numerici (`overview`, `accuratePoints`, `imprecisions`, `omissions`) con citazioni verificabili e accessibilità mai affidata al solo colore (`NF-31`, contrasto WCAG 2.1 AA in chiaro e scuro `NF-33`) | La spiegazione dello studente viene incapsulata e neutralizzata contro prompt injection (`<`/`>` escapati); ogni voce del semaforo mostra icona, testo esplicito e citazione; `0` violazioni `axe-core` WCAG 2.1 AA in chiaro e scuro |
| F-172 | Salto e illuminazione del punto citato sul libro: cliccando `[p. X ↗]`, `[§ X ↗]`, `[mm:ss ↗]` (inclusi intervalli `[p. 12–14]` e citazioni multi-sorgente `[S1 · Titolo, p. X]` ordinate secondo `sourceDocumentIds` originali dell'artefatto), la modale si chiude, il velo eventuale sparisce, il lettore raggiunge la posizione (anche dopo cambio sorgente nel Progetto) e mostra un indicatore visivo temporaneo non bloccante (`reader-citation-spotlight`, `motion-reduce:animate-none`) | Cliccando una citazione su singolo documento o su altra fonte del Progetto, il lettore si posiziona sul punto esatto e mostra lo spotlight (dopo il completamento del caricamento nei salti cross-sorgente) |
| F-173 | Persistenza tra gli artefatti Studio (`study_artifacts`, `kind = 'feynman'`, con `studentExplanation` iniettata lato server nel `payload` JSONB senza eco dall'LLM), salvataggio opzionale come nota Markdown nel Quaderno (`<= 19.500` caratteri), inclusione in `studio_artifacts.json` dell'export GDPR (`F-05`), cancellazione in cascata su documento/progetto/account (`F-04`, `F-15`) e pulsante «Genera flashcard sulle lacune» che popola il mazzo proposto (`proposedDeck`, deduplicato, `F-46`) con carte `qa`/`cloze` ancorate a citazione e `sourceDocumentId` | Gli artefatti `feynman` compaiono nella lista Materiali generati, sono eliminabili, esportati in `studio_artifacts.json` e isolati per `user_id` (`NF-03`); con lacune presenti il pulsante apre il mazzo proposto senza duplicati; senza lacune `gapCards` è vuoto |
| F-174 | Coesistenza BYOK + crediti AI inclusi nel Piano Pro / Pass Sessione (`action = 'studio_feynman'` in `ai_requests`, `F-47`, `F-48`, `F-154`, `F-155`): tutte le validazioni precedono la prenotazione atomica Pro e `assembleContext`; `INSERT INTO study_artifacts` precede l'addebito `recordRequest(..., "succeeded")` con rilascio garantito in `try/finally`; nessun testo del libro o della spiegazione finisce mai in `ai_requests` o nei log applicativi (`toString()` offuscato e `LogSanitizer`, `NF-12`) | Una richiesta invalida di utente Pro lascia `reserved_micros = 0` e `spent_micros = 0`; in caso di errore provider la prenotazione è rilasciata a costo `0`; `spent_micros` coincide sempre con `SUM(ai_requests.estimated_cost_micros)`; `ListAppender` non contiene mai `studentExplanation` né `rangeText` |

### Importazione Playlist YouTube e Sottotitoli Multipli nei Progetti (Fase 18, dopo l'MVP)

Dettagli tecnici in `docs/fase-18.md`.

| ID | Requisito | Criterio di accettazione |
| --- | --- | --- |
| F-180 | Riconoscimento URL e anteprima senza scritture di playlist YouTube pubbliche o non in lista (`POST /media/youtube/playlist/preview`): supporto di `playlist?list=...`, `watch?v=...&list=...`, `youtu.be/...?list=...` ed `/embed/videoseries?list=...`; denylist esplicita per raccolte personali o Mix infiniti (`WL`, `LL`, `LM`, `HL`, `RD*`, `FL*`, `UL*`: `400` se incollati come sola playlist, import diretto del singolo video se accompagnati da `v=` valido); scelta esplicita «Solo questo video» vs «Intera playlist» sugli URL con `v=` + `list=` valido; lettura via `YouTube Data API v3` (`playlists.list`, `playlistItems.list` fino a 250 elementi, `videos.list` a blocchi di 50), rifiuto delle playlist `private` (`404`), scarto e conteggio dei video `private`/rimossi/takedown (`skippedUnavailableCount`) e segnalazione dei video già presenti in Libreria (`alreadyInLibrary`) | Una playlist pubblica o `unlisted` restituisce titolo, canale, durata, episodi deduplicati e conteggio indisponibili senza creare righe su DB o oggetti S3; una playlist `private` risponde `404`; un URL `watch?v=ID&list=RD...` importa il singolo video senza errore |
| F-181 | Importazione selettiva, guardie di numerosità e deduplicazione (`POST /media/youtube/playlist/import`): selezione da `1` a `100` episodi per richiesta (`400` oltre `100`), conferma esplicita obbligatoria oltre `15` episodi selezionati (`confirmLargeImport = true`, altrimenti `400`); ingresso da `Libreria → Aggiungi link` (switch «Crea un Progetto di studio» attivo di default, oppure import in sola Libreria con `#tag` automatico normalizzato `<= 80` car. senza sovrascrivere tag esistenti), da `Nuovo / Modifica Progetto` (`targetProjectId`, fino a `200` sorgenti totali per progetto) e da Share Target PWA (`F-61`); deduplicazione concorrente per `(user_id, youtube_video_id)` con upload copertine WebP fuori transazione DB e pulizia S3 garantita in `finally`; sottotitoli OAuth canale proprio (`F-71`) scaricati in automatico in fase di import solo fino a `5` nuovi video | Selezionando 20 video con `confirmLargeImport = false` il server risponde `400`; due richieste parallele identiche non creano duplicati in `documents` né lasciano `cover.webp` orfane su S3; i video già presenti in Libreria vengono riusati mantenendo intatti i loro tag e annotazioni |
| F-182 | Raggruppamento in Libreria (`study_project_sources.grouped_in_project`) ed eliminazione opzionale dei video senza dati di studio: i nuovi episodi importati in un Progetto sono marcati `grouped_in_project = true` (mentre i contenuti già autonomi in Libreria mantengono `grouped_in_project = false`) e non affollano la vista predefinita *Tutti i contenuti* (`GET /documents` con `includeGrouped = false` e nessun filtro attivo), restando visibili nel Progetto (anche tramite elenco rapido episodi sulla card Progetto), in ricerca (`q` e `/search` `F-35`), nei filtri (`Video`, `YOUTUBE`, `#tag`), in `Gestisci sorgenti` e col toggle «Mostra anche episodi dei progetti» (`includeGrouped = true`); `PUT /projects/{id}/sources` preserva `grouped_in_project`; eliminando il progetto (`DELETE /projects/{id}?deleteGroupedVideosWithoutStudyData=true`) una spunta opzionale rimuove anche i soli video YouTube `grouped_in_project = true` non collegati ad altri progetti, non oscurati (`F-93`) e privi di sottolineature, note, carte FSRS attive (`deleted_at IS NULL`) e artefatti Studio singoli | Con 1 libro e 1 playlist da 30 video raggruppata in un Progetto, la vista predefinita di Libreria mostra la card del Progetto e 1 libro senza falsare il cursore da 30; eliminando il progetto con spunta disattivata i 30 video tornano visibili in Libreria; con spunta attivata un episodio avente una nota o una flashcard resta intatto in Libreria mentre gli altri 29 e le loro copertine S3 vengono rimossi |
| F-183 | Abbinamento multiplo di sottotitoli `.srt`/`.vtt` nel Progetto (`Strada A` a costo API zero) e protezione del contesto AI multi-sorgente: modale lazy nel Progetto per selezionare più file `.srt`/`.vtt` (`<= 1,9 MB` ciascuno) con proposta deterministica di abbinamento agli episodi multimediali (per `youtubeVideoId` esatto delle sorgenti, titolo normalizzato senza suffissi lingua o numero lezione non ambiguo), modifica manuale, invio sequenziale interrompibile su `POST /media/{id}/transcript` (`batchUpdate` SQL sui segmenti) e indicatore stato trascrizione sulle sorgenti del progetto; in `ProjectRetrievalService` (`project_sources`) le query sono eseguite in batch senza N+1, le sorgenti media prive di trascrizione non diluiscono il budget parole né inquinano l'intestazione, il retrieval FTS cross-sorgente copre progetti fino a `200` fonti e, se non esiste alcun blocco di testo o nota (salvo ritaglio immagine `imageDataUrl` nel Tutor, `F-114`), viene restituito `400 range-empty` prima di prenotare crediti Pro | Caricando 5 file `.srt` numerati su un progetto video, gli episodi corrispondenti passano a `transcriptStatus = ready` e il badge si aggiorna nel workspace; su un progetto con soli video senza trascrizione né note, `POST /projects/{id}/studio/generate` risponde `400 range-empty` lasciando `reserved_micros = 0` e `spent_micros = 0` |
| F-184 | Sicurezza, quote condivise, privacy, accessibilità e budget bundle (`F-01`, `F-04`, `F-05`, `NF-03`, `NF-04`, `NF-07`, `NF-12`, `NF-20`, `NF-30`–`NF-33`): email verificata obbligatoria, rate limit Bucket4j `checkUpload` sui due endpoint playlist, timeout HTTP espliciti verso Google + cache in-memory `5 min` sulle anteprime via `YOUTUBE_API_KEY`, offuscamento di `AIza...` e `?key=` in `LogSanitizer` e `toString()` redatti sui DTO, inclusione di `youtubePlaylistId` e `groupedDocumentIds` in `projects.json` dell'export GDPR (`F-05`), componenti playlist e multi-sottotitoli in code-splitting con JS iniziale `<= 200,0 KB` gzip, parità `it`/`en` (inclusi errori AI) e `0` violazioni `axe-core` WCAG 2.1 AA (nessun controllo interattivo annidato nelle card Progetto) | `LogSanitizer` redige chiavi `AIza...` e query `?key=...`; `POST /me/export` espone i nuovi campi in `projects.json`; `pnpm --dir frontend run check:bundle` resta `<= 200,0 KB` gzip e i test Playwright `390 px` + `1280 px` registrano `0` violazioni `axe` |

### Crediti AI di prova con tetti (Fase 19, dopo l'MVP)

Dettagli tecnici in `docs/crediti-ai-prova.md` e `docs/adr/0010-crediti-ai-di-prova.md`.

| ID | Requisito | Criterio di accettazione |
| --- | --- | --- |
| F-190 | Portafoglio AI di prova una tantum per account Free verificati (`email_verified_at IS NOT NULL`, inclusi account Google) privi di chiave BYOK: budget configurabile (predefinito `150.000` micro-USD = `0,15 $`), valido per Tutor, Studio (riassunto, mappa, flashcard, quiz, Feynman), suggerimento carte e capitoli AI; whitelist dedicata di soli modelli leggeri Vision (`google/gemini-2.5-flash-lite`, `openai/gpt-4o-mini`) con `maxTokens <= 2.000`; escluse trascrizioni audio (solo Pro/BYOK) e traduzione rapida (resta LibreTranslate gratuito) | Un utente Free verificato senza chiave esegue azioni AI nel lettore fino al budget di prova con `billing_source = 'free_trial'`; trascrizioni, traduzione rapida e modelli costosi non usano mai il trial |
| F-191 | Tetti anti-abuso, anti-ricreazione account e kill-switch: (a) email verificata obbligatoria (`F-01`); (b) tetto una tantum per account (`FREE_TRIAL_AI_BUDGET_MICROS`); (c) tetto giornaliero per utente (`FREE_TRIAL_AI_USER_DAILY_MAX_ACTIONS`, predefinito `20` azioni/giorno UTC, rimborsato se errore esterno a `0` token) e max `1` richiesta simultanea; (d) tetto globale giornaliero (`2,00 $`) e mensile (`20,00 $`) con lock atomico in ordine gerarchico senza mai impattare utenti Pro o BYOK; (e) anti-ricreazione account dopo `F-04` e anti-alias Gmail tramite impronta pseudonimizzata `email_hmac` (HMAC-SHA256) conservata fino a 12 mesi dopo eliminazione account, con stato `already_claimed` privo di leak cross-account se un altro account attivo condivide lo stesso `email_hmac`; (f) kill-switch `FREE_TRIAL_AI_ENABLED=false` di default (fail-closed sulle nuove prenotazioni, senza mai bloccare chiusure o cleanup GDPR) | A tetto globale raggiunto il trial risponde `503 trial-ai-paused` lasciando il Pro inalterato; re-iscrivendosi dopo `DELETE /account` o usando un alias Gmail parallelo non si ottiene un secondo trial né si leggono i dati dell'altro account |
| F-192 | Coesistenza trasparente con BYOK e Pro (`provider BYOK esplicito > Pro > chiave BYOK salvata > prova gratuita`): nel lettore compare una barra discreta con il residuo della prova aggiornata dopo ogni azione; a prova esaurita il banner propone Piano Pro (`/billing`, solo se `proCheckoutEnabled = true`) e chiave API (`/profile`); senza email verificata invita a confermare l'email | Chi ha una chiave BYOK o un Piano Pro non tocca mai il wallet trial; a prova esaurita aggiungere una chiave BYOK o attivare Pro sblocca subito l'AI; con `FREE_TRIAL_AI_ENABLED=false` vale al 100% `F-48` |
| F-193 | Osservabilità Admin (`F-94`), Profilo, Privacy ed Export GDPR (`F-05`): `/admin` mostra spesa trial di oggi (UTC), spesa trial degli ultimi 30 giorni e numero utenti trial separati dal Pro; Profilo mostra lo stato del portafoglio di prova; export ZIP include `trialAiBudget` in `billing_summary.json` (mai `email_hmac`) e le righe `free_trial` in `ai_usage.json`; informativa privacy app e landing aggiornata con OpenRouter in prova e retention 12 mesi dell'impronta HMAC | In `/admin` spese Pro e Trial sono distinte; l'export ZIP non contiene mai segreti né `email_hmac`; `check:bundle` resta `<= 200,0 KB` gzip e `0` violazioni `axe-core` WCAG 2.1 AA |

## Requisiti non funzionali

Le regole di sicurezza e di banda valgono per ogni fase, non sono un passaggio finale.

### Sicurezza

| ID | Requisito | Verifica |
| --- | --- | --- |
| NF-01 | Solo HTTPS, con HSTS | Le richieste HTTP vengono reindirizzate |
| NF-02 | Password con hash Argon2id | Nessuna password in chiaro nel database o nei log |
| NF-03 | Sessione con cookie HttpOnly, Secure, SameSite=Lax (Spring Session su Postgres) + protezione CSRF | Test di sicurezza Spring verdi |
| NF-04 | Chiavi BYOK cifrate AES-256-GCM con chiave master da variabile d'ambiente; decifrate solo al momento della chiamata | Mai presenti in log, risposte API o messaggi di errore |
| NF-05 | File privati nello storage: accesso solo con URL firmati che scadono in 5 minuti, generati dopo il controllo del proprietario | Un URL scaduto o di un altro utente restituisce 403 |
| NF-06 | Contenuto degli ebook isolato: nessuno script eseguito, Content-Security-Policy restrittiva | Un EPUB con JavaScript non esegue codice |
| NF-07 | Limiti di frequenza su login, caricamento e AI (Bucket4j) | Oltre la soglia risponde 429 |
| NF-08 | Validazione dei file: tipo reale letto dal contenuto (Apache Tika), protezione da archivi "bomba", conversioni in un container isolato con timeout | Un file ostile non blocca né compromette il worker |

### Privacy

| ID | Requisito | Verifica |
| --- | --- | --- |
| NF-10 | GDPR: informativa privacy e termini d'uso, cancellazione (F-04), esportazione (F-05), dati ospitati in UE | Pagine legali raggiungibili prima della registrazione |
| NF-11 | Ai provider AI arriva solo la porzione di testo necessaria; l'utente è informato che con BYOK vale l'informativa del provider | Il testo inviato è visibile all'utente nella risposta ("basato su questo passaggio") |
| NF-12 | I log non contengono il testo dei libri, le trascrizioni né le domande all'AI | Revisione dei log in CI con un test dedicato |
| NF-13 | L'informativa cita l'invio dell'audio a OpenAI per la trascrizione, solo su richiesta dell'utente | Consenso esplicito alla prima trascrizione |
| NF-14 | Token OAuth di Google cifrati come le chiavi BYOK (NF-04); permesso YouTube revocabile dall'app | Scollegando il canale il token viene cancellato e revocato presso Google |
| NF-46 | Guardrail sul perimetro inviato all'AI: nessuna azione invia mai l'intero libro oltre la soglia di sicurezza; ogni generazione dello Studio AI richiede un range esplicito e rifiuta sul client e sul server richieste vuote o superiori a 25 pagine (30 minuti per media) o 15.000 parole | Test automatici verificano il rifiuto `400` oltre 25 pagine o 15.000 parole e l'assenza di invio integrale su libri lunghi |

### Poca banda e prestazioni

| ID | Requisito | Verifica |
| --- | --- | --- |
| NF-20 | JavaScript iniziale ≤ 200 KB compressi; PDF.js, foliate-js e il lettore video caricati solo all'apertura di un contenuto | Controllo della dimensione del bundle in CI |
| NF-21 | PDF linearizzati e letti con range request | All'apertura si scaricano solo le pagine visibili |
| NF-22 | Ebook letti con zip.js e HttpRangeReader | All'apertura si scarica solo il capitolo corrente |
| NF-23 | Compressione Brotli/gzip; copertine WebP larghe al massimo 400 px; cache lunga per gli asset con hash | Verifica con Lighthouse |
| NF-24 | API compatte e paginate; sincronizzazione incrementale di sottolineature, note e ripassi; trascrizioni caricate a blocchi di minutaggio | Una sincronizzazione senza novità pesa meno di 1 KB |
| NF-25 | Coda di scrittura offline: sottolineature, note e ripassi fatti senza rete vengono salvati in IndexedDB e inviati al ritorno della connessione | Test Playwright con rete disattivata e poi riattivata |
| NF-26 | Obiettivi su "Slow 3G": libreria visibile entro 5 s, prima pagina di un PDF entro 8 s, audio entro 5 s | Test Playwright con throttling |
| NF-27 | Media per reti lente: MP4 H.264 480p con faststart, audio Opus mono circa 48 kbps, servizio con range request | Si può saltare in un punto qualsiasi senza scaricare il file intero |

### Interfaccia e mobile

| ID | Requisito | Verifica |
| --- | --- | --- |
| NF-30 | Layout da 360 px in su; aree di tocco di almeno 44 px | Test end-to-end su viewport 390 px e 1280 px |
| NF-31 | Accessibilità WCAG 2.1 AA per l'interfaccia | Controllo con axe in CI |
| NF-32 | Interfaccia in italiano e inglese fin dall'inizio | Nessun testo fisso nel codice: tutto nei file di traduzione |
| NF-33 | Tema chiaro e scuro, che segue il sistema | Verifica visiva nei due temi |
| NF-34 | Ricerca nel testo per lingua: la lingua di ogni documento viene rilevata al caricamento (Tika) e resta modificabile; l'indice full-text di Postgres usa la configurazione di quella lingua (italian, english, simple per le altre) | Cercando "studiare" in un libro italiano si trovano anche "studio" e "studiato" |

### Operatività

| ID | Requisito | Verifica |
| --- | --- | --- |
| NF-40 | Backup giornaliero cifrato con restic di Postgres e dello storage: copia locale per 14 giorni e copia fuori dalla VPS, su uno storage esterno in UE, per 30 giorni | Un ripristino di prova documentato |
| NF-41 | Log strutturati in JSON, health check e metriche (Spring Boot Actuator) | Endpoint di health raggiungibile dal reverse proxy |
| NF-42 | Avvio di tutto l'ambiente con un solo comando docker-compose | Funziona su una VPS pulita seguendo docs/MANUALE-VPS.md |
| NF-43 | Monitoraggio degli errori di frontend e backend con GlitchTip self-hosted (compatibile con l'SDK Sentry) | Un errore provocato in staging compare in GlitchTip |
| NF-44 | Statistiche d'uso senza cookie, self-hosted (Umami) | Nessun banner cookie necessario per le statistiche |
| NF-45 | Risorse della VPS (6 core, 12 GB RAM): al massimo 2 lavori ffmpeg in parallelo, a priorità bassa; limiti di CPU e memoria per container (LibreTranslate al massimo 2 GB di RAM) | Durante una ricodifica l'API risponde entro i tempi normali |

## Interfaccia e identità visiva

Quattro aree principali: Libreria, Studio, Cerca, Profilo. Sul telefono sono in una barra in basso, da 768 px in su in una barra laterale; il lettore occupa tutto lo schermo.

| Schermata | Contenuto | Note |
| --- | --- | --- |
| Accesso e registrazione | Pulsanti «Continua con Google» e «Continua con GitHub» in cima (se configurati), poi email e password, dichiarazione dell'età (F-07), link a informativa e termini | Una sola colonna, anche su desktop |
| Primo avvio | Benvenuto editoriale in 1 schermata con saluto personale, drag & drop / selettore file, link YouTube, guida di esempio interattiva in 1 clic e anteprima viva del metodo in 3 momenti (F-62, F-64, F-66) | Saltabile («Esplora prima la libreria») |
| Libreria | Copertine in griglia o lista con barra di avanzamento; clic su copertina pronta → lettore, pulsante «Dettagli» → scheda (F-65); filtri per tag, formato e tipo; ordinamento; stato di elaborazione | Pulsante + per caricare un file o incollare un link YouTube o di un file |
| Dettaglio contenuto | Metadati, tag, sottolineature e carte collegate, Leggi o Guarda, Esporta | Si apre dal pulsante «Dettagli» della card (o cliccando contenuti in elaborazione/falliti) |
| Lettore PDF ed ebook | Su telefono a schermo intero con barre a scomparsa e fogli dal basso; su desktop (`>= 1024 px`) workspace a 3 colonne senza popup modali: sinistra indice + ricerca, centro libro + popover `Aa`, destra Studio AI + Quaderno | Menu a comparsa sulla selezione del testo |
| Lettore video | Player in alto (a sinistra su desktop), trascrizione sotto (al centro/destra) con la riga corrente evidenziata; capitoli, velocità, solo audio, Studio AI sul range di trascrizione | Stesso menu di selezione dei libri |
| Pannello AI e Studio | Foglio dal basso sul telefono, colonna persistente a destra su desktop (`Studio AI` + `Quaderno`); selettore esplicito del range, Riassunto, Mappa interattiva, Mazzo Flashcard e Mini-Quiz, oltre alle azioni in streaming con Stop | Mostra sempre range/passaggio usato e stima preventiva |
| Studio | Carte di oggi, Inizia ripasso, filtri per libro e tag, riepilogo degli ultimi 30 giorni | Schermata di partenza se ci sono carte da ripassare |
| Sessione di ripasso | Una carta per schermata, tocco per girarla, quattro pulsanti grandi in basso, Apri nel libro o nel video | Usabile con una mano |
| Cerca | Un campo; risultati raggruppati per contenuti, sottolineature, note e trascrizioni (F-35) | Un tocco porta al punto esatto |
| Profilo e impostazioni | Account, lingua dell'interfaccia e delle risposte AI, chiavi AI, canale YouTube, promemoria, spazio usato, esporta dati, elimina account, Segnala un problema |  |
| Amministrazione | Utenti, segnalazioni, lavori falliti, richieste di rimozione, metriche (F-90–F-94) | Visibile solo al ruolo admin |

Ogni schermata ha quattro stati progettati: vuoto (con un invito all'azione), caricamento (con segnaposto), errore (messaggio chiaro e Riprova), offline (avviso e funzioni disponibili).

Identità visiva, confermata il 17 novembre 2026 (valori completi in docs/design/tokens.md):

- **Logo:** un'àncora stilizzata il cui fusto è una sottolineatura; scritta "ancora" in minuscolo.
- **Colori:** blu inchiostro `#1F3A5F` come primario, ambra da evidenziatore `#F2B544` come accento, fondo carta `#FAF8F3`, tema scuro su `#121417`. Quattro colori di sottolineatura (giallo, verde, blu, rosa) leggibili in chiaro e in scuro.
- **Caratteri:** Inter per l'interfaccia, Literata come carattere di lettura predefinito; entrambi open source e serviti dal nostro server, non da CDN esterne.
- **Componenti:** Tailwind CSS, primitive accessibili Radix UI, icone Lucide; spaziatura su multipli di 4 e 8 px, angoli di 12 px per pulsanti, campi e schede (8 px per elementi piccoli, 16–20 px per pannelli), aree di tocco di almeno 44 px.
- **Tono dei testi:** si dà del tu, frasi brevi, incoraggiante senza gamification invadente; nessun meccanismo che spinga a restare nell'app contro l'interesse dell'utente.

Le schermate approvate sono nella cartella `docs/design` del progetto, con le regole d'uso in `docs/design/README.md`; la bozza originale, navigabile, è su claude.ai: [Ancora — bozza del lettore](https://claude.ai/artifact/7XqJ2jzQmPwu4JHhvx9R3H).

## Aspetti legali e conservazione dei dati

Qui c'è cosa devono contenere i documenti legali e come l'app li applica; i testi finali vanno rivisti da un legale prima della beta pubblica.

- **Età minima:** 14 anni, perché in Italia sotto questa soglia serve il consenso dei genitori per i servizi online; l'utente lo dichiara alla registrazione (F-07).
- **Documenti:** informativa privacy; termini d'uso (contenuti caricati di proprietà dell'utente o usati lecitamente, divieto di condivisione, responsabilità per le chiavi BYOK); procedura di segnalazione e rimozione con indirizzo dedicato e risposta entro 7 giorni; registro dei trattamenti interno.
- **Cookie:** solo tecnici (sessione) e statistiche senza cookie, quindi nessun banner.

| Fornitore | Cosa tratta | Dove |
| --- | --- | --- |
| Fornitore della VPS | Tutti i dati dell'app | UE |
| Storage esterno per i backup | Backup cifrati | UE |
| Mailgun | Indirizzo email e testo delle email di servizio | Regione UE |
| Google | Accesso con Google, metadati ed elenchi di video e playlist YouTube pubbliche o non in lista (`YouTube Data API v3`), sottotitoli dei video YouTube propri | Secondo le condizioni di Google |
| GitHub, Inc. | Accesso con GitHub (OAuth App `user:email`: ID account, nome, email primaria verificata; token non salvato) | USA (EU-US Data Privacy Framework / Clausole Contrattuali Tipo di GitHub) |
| OpenAI, Anthropic, OpenRouter | Passaggi di testo e audio inviati su richiesta, con la chiave dell'utente | Secondo le condizioni del provider, anche fuori UE |
| OpenRouter e OpenAI (Piano Pro) | Passaggi di testo e audio inviati su richiesta con le chiavi server di Ancora (F-154, F-155) | Secondo le condizioni del provider, anche fuori UE |
| Paddle.com Market Ltd (Piano Pro) | Pagamenti, IVA e fatture; Ancora non riceve mai i dati della carta | Come Merchant of Record |

| Dato | Conservazione |
| --- | --- |
| Account attivo | Finché esiste |
| Account eliminato | Dati e file cancellati subito; le copie nei backup spariscono entro 30 giorni |
| Elementi cancellati (sottolineature, note, carte) | Eliminati definitivamente dopo 30 giorni |
| Account Free inattivi | Email di avviso dopo 12 mesi senza accessi e 30 giorni prima della scadenza; file cancellati dopo 13 mesi, esportazione possibile fino ad allora (F-08) |
| Log applicativi | 30 giorni |
| Registro d'uso AI, senza testo | 24 mesi |
| Artefatti Studio AI (riassunti, mappe, quiz) | Finché l'account o il contenuto esistono (eliminabili in qualsiasi momento dall'utente; inclusi in `POST /me/export`) |
| Segnalazioni e richieste di rimozione | 24 mesi |
| Token di verifica e reset | Cancellati alla scadenza |

## Architettura e stack

Un'app React parla con un'API Spring Boot; i file non passano dall'API ma arrivano da Garage tramite URL firmati, così funzionano le range request.

&#91;embedded content: architettura · 6 componenti sulla VPS, 2 servizi esterni\]

L'API e il worker sono la stessa applicazione Spring Boot avviata con due profili: `api` serve le richieste, `worker` elabora la coda dei lavori.

| Livello | Scelta | Motivo |
| --- | --- | --- |
| Frontend | React 19, Vite, TypeScript strict, TanStack Query, React Router, Tailwind CSS, Radix UI, Lucide | Applicazione solo lato client: l'app sta dietro il login, la SEO non serve |
| Lettori | PDF.js; foliate-js con zip.js; video HTML5 e YouTube IFrame Player API | Pagine fisse per i PDF, testo adattabile per gli ebook, caricamento parziale |
| Offline e PWA | Workbox (service worker), IndexedDB (Dexie) | Coda di scrittura offline, installazione |
| Backend | Java 21, Spring Boot 3.x, Spring Security, Spring Session JDBC, Spring Data JPA, Flyway | Stack noto, robusto per sicurezza e lavori in background |
| Ripasso | java-fsrs | Implementazione ufficiale di FSRS |
| Elaborazione file | Apache Tika, PDFBox, jsoup, qpdf, Pandoc, ffmpeg/ffprobe (processi esterni nel container del worker) | Validazione, linearizzazione, conversione, estrazione del testo |
| Database | PostgreSQL 17 + pgvector | Un solo database per dati, sessioni, coda e (dopo) vettori |
| Storage | Garage, API S3 (AWS SDK v2) | Leggero su una VPS; sostituibile con S3 o R2 cambiando la configurazione |
| AI | Client HTTP verso OpenRouter, OpenAI, Anthropic; trascrizione con gpt-transcribe di OpenAI; YouTube Data API con OAuth per i sottotitoli dei video propri; LibreTranslate self-hosted per tradurre la selezione anche senza chiave; streaming SSE verso il browser | Una sola interfaccia `AiProvider` con un'implementazione per provider |
| Infrastruttura | docker-compose sulla VPS esistente (AMD EPYC 6 core, 12 GB RAM, 2 TB di disco, in UE), Apache come reverse proxy, GitHub Actions | Un comando per avviare tutto (NF-42) |

## Modello dati (Postgres)

Tutte le tabelle con dati utente hanno `user_id` e un indice che lo comprende. Le tabelle sincronizzate hanno `updated_at` e cancellazione logica (`deleted_at`) per la sincronizzazione incrementale.

| Tabella | Campi principali | Note |
| --- | --- | --- |
| `users` | `id` uuid, `email` unica, `password_hash`, `email_verified_at`, `locale`, `created_at` | Eliminazione fisica a cascata (F-04) |
| `email_tokens` | `id`, `user_id`, `type` (verify, reset), `token_hash`, `expires_at`, `used_at` | Si salva solo l'hash del token |
| `user_settings` | `user_id`, `reader_prefs` jsonb, `default_provider`, `default_model`, `desired_retention` (0,9) | Una riga per utente |
| `api_keys` | `id`, `user_id`, `provider` (openrouter, openai, anthropic), `key_ciphertext`, `key_nonce`, `last4`, `verified_at` | Cifratura NF-04; una chiave per provider |
| `documents` | `id`, `user_id`, `title`, `author`, `language`, `original_format`, `render_kind` (pdf, ebook), `original_key`, `render_key`, `cover_key`, `size_bytes`, `page_count`, `status` (uploaded, processing, ready, failed), `error`, `last_opened_at`, `created_at` | Il file originale resta; il lettore usa `render_key` |
| `tags`, `document_tags` | `tags`: `id`, `user_id`, `name` (unico per utente); `document_tags`: `document_id`, `tag_id` | Tag per libri, usati anche da ripasso e chat |
| `reading_positions` | `user_id`, `document_id`, `locator` jsonb, `progress` (0–1), `updated_at` | Vince l'aggiornamento più recente |
| `highlights` | `id`, `user_id`, `document_id`, `color`, `locator` jsonb, `quote`, `note`, `created_at`, `updated_at`, `deleted_at` | Il formato di `locator` è descritto sotto |
| `notes` | `id`, `user_id`, `document_id`, `body`, `created_at`, `updated_at`, `deleted_at` | Note libere, non ancorate |
| `cards` | `id`, `user_id`, `document_id`, `highlight_id` (facoltativo), `type` (qa, cloze), `front`, `back`, `locator` jsonb, stato FSRS (`due`, `stability`, `difficulty`, `elapsed_days`, `scheduled_days`, `reps`, `lapses`, `state`, `last_review`), `updated_at`, `deleted_at` | Indice su (`user_id`, `due`) |
| `review_logs` | `id`, `user_id`, `card_id`, `rating` (1–4), `reviewed_at`, `duration_ms`, stato prima della risposta | Serve in futuro a ottimizzare i parametri FSRS |
| `ai_requests` | `id`, `user_id`, `document_id`, `action`, `provider`, `model`, `input_tokens`, `output_tokens`, `status`, `created_at` | Senza testo (NF-12) |
| `jobs` | `id`, `type`, `document_id`, `status`, `attempts`, `run_after`, `error` | Coda dei lavori in Postgres con `SELECT … FOR UPDATE SKIP LOCKED`, niente Redis |
| `document_chunks` (dopo l'MVP) | `id`, `user_id`, `document_id`, `ordinal`, `locator`, `text`, `embedding` vector, `tsv` | Per la chat su più libri: estensioni pgvector e full-text già abilitate nell'MVP |

Formato di `locator`, unico per sottolineature, carte e posizione:

```json
{ "kind": "ebook", "cfi": "epubcfi(/6/14!/4/2/8,/1:0,/1:54)" }
{ "kind": "pdf", "page": 42, "quote": { "prefix": "...", "exact": "...", "suffix": "..." }, "rects": [[x, y, w, h]] }
```

Nel PDF i `rects` servono solo a disegnare in fretta; se il testo non coincide, l'ancora si ricostruisce dalla `quote`.

### Aggiunte per video, audio, Google e feedback

| Tabella | Campi principali | Note |
| --- | --- | --- |
| `documents` (campi in più) | `render_kind` accetta anche `media`; `media_source` (youtube, upload, url), `youtube_video_id`, `duration_ms`, `audio_key` (Opus), `video_low_key` (480p), `transcript_status` (none, pending, ready, failed), `transcript_source` (youtube\_oauth, pasted, subtitle\_file, gpt\_transcribe) | Un video è un documento come gli altri: tag, sottolineature e carte restano uguali |
| `transcript_segments` | `id`, `user_id`, `document_id`, `idx`, `start_ms`, `end_ms`, `text` | Indice su (`document_id`, `start_ms`); il testo serve anche alle azioni AI |
| `media_chapters` | `document_id`, `start_ms`, `title`, `source` (youtube, ai) | Indice dei capitoli (F-79) |
| `oauth_accounts` | `id`, `user_id`, `provider` (google), `subject`, `email`, `scopes`, `refresh_token_ciphertext`, `nonce` | Accesso con Google e permesso YouTube (NF-14) |
| `users` (campi in più) | `storage_used_bytes`, `video_used_bytes`, `onboarding_done_at` | Quote Free: 2 GB documenti, 5 GB video; Pro: 30 GB documenti, 50 GB video (F-150) |
| `feedback` | `id`, `user_id`, `body`, `screenshot_key`, `page`, `created_at` | Segnala un problema (F-63) |
| user\_settings (campi in più) | ai\_response\_language: ui, content oppure un codice lingua (es. it, en) | Lingua delle risposte AI (F-49) |
| documents (campi in più) | language rilevata al caricamento; search\_config (regconfig di Postgres derivata da language); tsv su titolo, autore e testo estratto | Ricerca per lingua (NF-34) |
| users (altri campi) | role (user, admin), status (active, suspended), age\_confirmed\_at, last\_active\_at, inactivity\_warned\_at | F-07, F-08, F-90 |
| user\_settings (altri campi) | timezone, reminder\_time, reminder\_push, reminder\_email | Promemoria (F-56, F-57) |
| push\_subscriptions | id, user\_id, endpoint, p256dh, auth, user\_agent, created\_at | Una riga per dispositivo; rimossa se il servizio push la rifiuta |
| takedown\_requests | id, document\_id, reporter\_email, reason, status, decision, created\_at, closed\_at | F-93 |
| admin\_audit\_log | id, admin\_id, action, target\_type, target\_id, created\_at | F-90 |
| highlights, notes, transcript\_segments (indici) | colonna tsv con la configurazione della lingua del documento, indice GIN | Ricerca globale (F-35, NF-34) |
| translation\_cache | id, user\_id, text\_hash, source\_lang, target\_lang, engine (ai, libretranslate), translation, created\_at | Cache per utente (mai condivisa tra utenti), F-36 |
| user\_settings (traduzione) | translate\_to (lingua dell'interfaccia di base) | F-36 |
| `study_artifacts` | `id`, `user_id`, `document_id` (nullable se di progetto), `project_id` (nullable), `source_document_ids` jsonb, `kind` (`summary`, `mindmap`, `quiz`), `title`, `range_mode` (`page`, `range`, `chapter`, `highlights`, `selection`, `project_sources`, `project_highlights`), `range_label`, `range_start`, `range_end`, `payload` jsonb, `provider`, `model`, `word_count`, `input_tokens`, `output_tokens`, `created_at`, `updated_at` | Artefatti dello Studio AI per libro o progetto con `ON DELETE CASCADE` (F-102–F-106, F-115) |
| `study_projects`, `study_project_sources` | `study_projects`: `id`, `user_id`, `title`, `description`, `color`, `last_active_document_id`, `youtube_playlist_id` (opzionale), `created_at`, `updated_at`; `study_project_sources`: `project_id`, `document_id`, `position`, `ai_enabled`, `grouped_in_project` (`false` predefinito), `added_at`; `notes.project_id` opzionale | Progetti di studio multi-sorgente e playlist raggruppate senza duplicazione dei contenuti (F-110–F-116, F-181, F-182) |
| `document_chunks` | `id`, `user_id`, `document_id`, `ordinal`, `unit_index`, `unit_label`, `locator` jsonb, `text`, `word_count`, `search_config`, `tsv` GIN, `embedding` vector(1536) opzionale | Indicizzazione per pagina/sezione/blocco media per retrieval multi-sorgente (F-112, F-114, NF-34) |
| `study_exams` | `id`, `user_id`, `project_id` (unico, `ON DELETE CASCADE`), `title`, `exam_date` DATE, `review_only_days` (`0..14`), `created_at`, `updated_at` | Configurazione della Modalità Esame su un Progetto di Studio (F-160, F-165) |
| `document_tocs` | `document_id` PK (`ON DELETE CASCADE`), `user_id`, `toc_hash` CHAR(64), `items` jsonb, `updated_at` | Indice di primo livello persistito per PDF/ebook ai fini della padronanza per capitolo (F-163) |
| `review_logs` (campo in più) | `prev_due` TIMESTAMPTZ nullable + indice parziale `idx_review_logs_user_early` su `(user_id, reviewed_at DESC) WHERE prev_due IS NOT NULL` | Scadenza della carta prima del ripasso, per contare i ripassi anticipati giornalieri (`prev_state = 'review' AND prev_due > reviewed_at + 1 min`, F-164) |

Le trascrizioni AI si registrano in `ai_requests` con `action` = `transcribe` e i secondi di audio. Ancora per video e audio:

```json
{ "kind": "media", "start_ms": 61500, "end_ms": 68200, "quote": "..." }
```

## API REST

Tutte le rotte sono sotto `/api/v1` e sono descritte in OpenAPI (springdoc). Gli elenchi usano paginazione a cursore; gli errori seguono il formato Problem Details (RFC 9457).

| Metodo e percorso | Scopo | Requisiti |
| --- | --- | --- |
| `POST /auth/register`, `POST /auth/verify` | Registrazione e verifica dell'email | F-01 |
| `POST /auth/login`, `POST /auth/logout` | Sessione | F-02 |
| `POST /auth/password/forgot`, `POST /auth/password/reset` | Reset della password | F-03 |
| `GET /me`, `DELETE /me`, `POST /me/export` | Profilo, eliminazione, esportazione | F-04, F-05 |
| `GET /settings`, `PUT /settings` | Preferenze di lettura, modello, ritenzione | F-21, F-41, F-52 |
| `POST /uploads` | Avvia un caricamento a blocchi e restituisce gli URL firmati delle parti | F-10 |
| `POST /uploads/{id}/complete` | Chiude il caricamento e accoda l'elaborazione | F-10, F-11 |
| `GET /documents?q=&tag=&format=&category=&includeGrouped=&sort=&cursor=` | Libreria con ricerca, filtri e visibilità episodi raggruppati | F-13, F-182 |
| `GET /documents/{id}`, `PATCH /documents/{id}`, `DELETE /documents/{id}` | Dettaglio, modifica dei metadati, eliminazione | F-12, F-15 |
| `GET /documents/{id}/content` | Redirect 302 a un URL firmato del file da leggere (supporta range request) | F-20, F-21, NF-05 |
| `GET /documents/{id}/cover` | Copertina WebP | NF-23 |
| `GET /tags`, `POST /tags`, `PATCH /tags/{id}`, `DELETE /tags/{id}` | Gestione dei tag | F-14 |
| `PUT /documents/{id}/tags` | Assegna i tag a un libro | F-14 |
| `PUT /documents/{id}/position` | Salva posizione e progresso | F-22, F-23 |
| `GET /documents/{id}/highlights`, `POST /highlights`, `PATCH /highlights/{id}`, `DELETE /highlights/{id}` | Sottolineature e loro note | F-30–F-32 |
| `GET /documents/{id}/notes`, `POST /notes`, `PATCH /notes/{id}`, `DELETE /notes/{id}` | Note libere | F-33 |
| `GET /documents/{id}/export.md` | Esportazione in Markdown | F-34 |
| `GET /sync?since=`, `POST /sync` | Modifiche dal momento indicato; invio in blocco della coda offline | NF-24, NF-25 |
| `GET /ai/keys`, `PUT /ai/keys/{provider}`, `DELETE /ai/keys/{provider}` | Chiavi BYOK (verifica al salvataggio), stato crediti Pro e crediti AI di prova | F-40, F-154, F-190, F-192 |
| `GET /ai/models?provider=` | Modelli disponibili per la chiave dell'utente, per il Pro (`pro`) o per la prova (`trial`) | F-41, F-154, F-190 |
| `POST /ai/actions` | Azione AI in streaming (Server-Sent Events); corpo: `documentId`, `action`, `selection`, `locator`, `model` | F-42–F-44, F-47 |
| `POST /ai/cards/suggest` | Proposta di flashcard da una sottolineatura | F-46 |
| `GET /cards?document=&tag=`, `POST /cards`, `PATCH /cards/{id}`, `DELETE /cards/{id}` | Flashcard | F-50, F-51 |
| `GET /review/queue?document=&tag=&limit=` | Carte in scadenza, alternate tra libri se si filtra per tag | F-52, F-53 |
| `POST /review/{cardId}` | Risposta 1–4 e durata; restituisce il nuovo stato FSRS | F-52 |
| `GET /review/stats` | Carte di oggi e storico 30 giorni | F-55 |

### Aggiunte per video, Google e feedback

| Metodo e percorso | Scopo | Requisiti |
| --- | --- | --- |
| `GET /system/status` | Stato pubblico dell'istanza, lingue e flag `googleOAuthEnabled` / `githubOAuthEnabled` / `guestDemoEnabled` | F-06, F-09, F-67, NF-32, NF-41 |
| `POST /auth/guest` | Avvia o riusa in modo idempotente una sandbox ospite effimera 24h con guida PDF di esempio pre-popolata | F-66, F-67, NF-03, NF-07 |
| `GET /auth/google`, `GET /auth/google/callback`, `GET /auth/google/pending`, `POST /auth/google/complete` | Accesso OpenID Connect con Google e completamento consenso età/termini | F-06, F-07 |
| `GET /auth/github`, `GET /auth/github/callback`, `GET /auth/github/pending`, `POST /auth/github/complete` | Accesso OAuth PKCE con GitHub (email primaria verificata) e completamento consenso età/termini | F-07, F-09 |
| `POST /integrations/youtube`, `DELETE /integrations/youtube` | Collega o scollega il canale YouTube (consenso incrementale) | F-71, NF-14 |
| `POST /media/youtube` | Aggiunge un video dal link; se il video è dell'utente, scarica i sottotitoli ufficiali | F-70, F-71 |
| `POST /media/youtube/playlist/preview`, `POST /media/youtube/playlist/import` | Anteprima senza scritture e importazione selettiva (max 100 per richiesta) di playlist YouTube pubbliche o non in lista in un Progetto o in Libreria | F-180, F-181, F-182, F-184 |
| `POST /media/{id}/transcript` | Trascrizione incollata o file .srt/.vtt/.sbv | F-71, F-73 |
| `POST /media/{id}/transcript/youtube` | Scarica o ritenta i sottotitoli ufficiali YouTube (video del proprio canale OAuth, `captions.list`/`captions.download`) | F-71, F-79, F-181, NF-14 |
| `POST /media/{id}/transcribe?dryRun=` | Avvia gpt-transcribe; con `dryRun=true` restituisce solo durata e costo stimato | F-74, F-75 |
| `GET /media/{id}/transcript?fromMs=&toMs=` | Segmenti della trascrizione, a blocchi di minutaggio | F-76, NF-24 |
| `GET /media/{id}/chapters`, `POST /media/{id}/chapters/suggest` | Capitoli e proposta dall'AI | F-79 |
| `GET /media/{id}/content?variant=original\|low\|audio` | Redirect a un URL firmato della versione richiesta | F-77, F-80, NF-27 |
| `PUT /me/onboarding` | Segna il primo avvio come completato | F-62 |
| `POST /documents/sample` | Crea o restituisce in modo idempotente la guida PDF di esempio pronta (3 pagine IT/EN, indice e chunk) con completamento opzionale dell'onboarding | F-62, F-66, NF-07 |
| `POST /feedback` | Segnalazione di un problema | F-63 |
| GET /search?q=&types= | Ricerca in titoli, sottolineature, note e trascrizioni | F-35 |
| POST /push/subscriptions, DELETE /push/subscriptions/{id} | Registra o rimuove un dispositivo per le notifiche | F-56 |
| GET /admin/users, PATCH /admin/users/{id}, PATCH /admin/users/{id}/plan, DELETE /admin/users/{id} | Elenco utenti, sospensione/riattivazione, grant manuale Pro ed eliminazione definitiva di account non amministratori | F-90, F-04 |
| GET /admin/feedback, PATCH /admin/feedback/{id} | Segnalazioni e loro stato | F-91 |
| GET /admin/jobs?status=failed, POST /admin/jobs/{id}/retry | Lavori falliti e nuovo tentativo | F-92 |
| GET /admin/takedowns, POST /admin/takedowns, PATCH /admin/takedowns/{id} | Richieste di rimozione | F-93 |
| GET /admin/metrics | Metriche aggregate della beta e funnel di attivazione 30 gg / 48h / 7g | F-94, F-95 |
| POST /translate | Traduce la selezione: corpo con documentId, text, from, to; risposta con traduzione, definizione (parola singola) e motore usato | F-36 |
| `GET /documents/{id}/studio/artifacts` | Elenco degli artefatti Studio AI salvati per il contenuto | F-106 |
| `POST /documents/{id}/studio/generate` | Genera sul range delimitato riassunto, mappa concettuale, mazzo flashcard (proposte), mini-quiz o Verifica Feynman | F-101–F-106, F-170–F-174, NF-46 |
| `DELETE /documents/{id}/studio/artifacts/{artifactId}` | Elimina un artefatto Studio AI del contenuto | F-106, F-173 |
| `GET /projects`, `POST /projects`, `GET /projects/{id}`, `PATCH /projects/{id}`, `DELETE /projects/{id}?deleteGroupedVideosWithoutStudyData=` | Gestione dei Progetti di Studio multi-sorgente e rimozione opzionale video playlist senza dati di studio | F-110, F-111, F-182 |
| `PUT /projects/{id}/sources`, `PATCH /projects/{id}/sources/{documentId}` | Associazione ordinata delle sorgenti, spunta `aiEnabled` e ultima fonte attiva | F-110, F-111 |
| `GET /projects/{id}/notebook`, `POST /projects/{id}/notes`, `GET /projects/{id}/export.md` | Quaderno unificato multi-sorgente, note generali di progetto ed esportazione Markdown | F-113 |
| `GET /projects/{id}/studio/artifacts`, `POST /projects/{id}/studio/generate`, `DELETE /projects/{id}/studio/artifacts/{artifactId}` | Generatori e artefatti Studio AI (inclusa Verifica Feynman) trasversali alle sorgenti `[✓]` del progetto | F-115, F-170–F-174, NF-46 |
| `GET /projects/{id}/exam`, `PUT /projects/{id}/exam`, `DELETE /projects/{id}/exam` | Lettura, configurazione idempotente (Pro) ed eliminazione dell'esame associato a un progetto | F-160, F-165 |
| `GET /exams` | Elenco degli esami configurati dall'utente con titolo progetto e giorni mancanti | F-160, F-165 |
| `GET /projects/{id}/exam/overview` | Panoramica d'esame (Pro): conto alla rovescia, fase, piano giornaliero per sorgente e padronanza prevista per sorgente e capitolo | F-161, F-162, F-163, F-165 |
| `GET /projects/{id}/exam/queue?limit=` | Coda di ripasso «verso l'esame» (Pro): carte scadute alternate + ripasso anticipato delle carte a rischio prima dell'esame | F-164, F-165 |
| `PUT /documents/{id}/toc` | Salvataggio idempotente dell'indice di primo livello estratto dal lettore PDF/ebook (solo al cambio hash) | F-163 |

Il caricamento di video e audio usa le stesse rotte `/uploads` dei documenti (F-72).

## Pipeline di elaborazione dei documenti

Per i testi il lettore gestisce solo due motori: PDF.js per i PDF e foliate-js per tutto il resto; ogni altro formato di testo viene convertito al caricamento. Video e audio seguono un percorso a parte che produce versioni leggere e la trascrizione.

&#91;embedded content: pipeline dei documenti · 5 passi, 3 percorsi per formato\]

Ogni passo è un lavoro nella tabella `jobs`, con al massimo 3 tentativi e un timeout per processo esterno (5 minuti). In caso di errore il documento passa a `failed` con un messaggio leggibile, e il file originale resta scaricabile.

- **Validazione:** il tipo si legge dal contenuto con Tika, non dall'estensione. Si rifiutano i file con DRM e gli archivi anomali (troppi file o rapporto di compressione sospetto).
- **PDF:** `qpdf --linearize` produce il file da leggere; l'originale resta in `original_key`.
- **Documenti:** Pandoc li converte in EPUB, in un container senza rete.
- **Testo estratto:** viene salvato per capitolo o per pagina ed è usato dalle azioni AI sul capitolo (F-43); dopo l'MVP alimenta la chat.

Percorso di video e audio:

- **YouTube:** nessun file passa dal server. Si salvano ID, titolo, durata e capitoli; la trascrizione arriva dall'API ufficiale (video propri), da testo incollato o da un file .srt/.vtt.
- **Validazione:** ffprobe controlla durata (max 2 ore), codec e tracce; i file non conformi vengono rifiutati.
- **Audio:** ffmpeg estrae subito una traccia Opus mono a circa 48 kbps, usata per la modalità solo audio e per la trascrizione.
- **Video leggero:** ffmpeg produce una versione H.264 480p con faststart, a priorità bassa (NF-45).
- **Trascrizione:** se ci sono sottotitoli si leggono; altrimenti, su richiesta, l'audio viene diviso in pezzi entro il limite di dimensione dell'API e mandato a gpt-transcribe. I minutaggi dei pezzi vengono riallineati e salvati in `transcript_segments`.
- **Capitoli:** da YouTube se presenti, altrimenti proposti dall'AI a trascrizione pronta.

## Strategia di test

Ogni requisito con ID ha almeno un test automatico che ne verifica il criterio di accettazione, con l'ID nel nome del test. In CI i servizi esterni non vengono mai chiamati davvero; il rilascio è bloccato se un test è rosso.

| Livello | Strumenti | Cosa copre | Quando gira |
| --- | --- | --- | --- |
| Unit backend | JUnit 5, AssertJ, Mockito | Logica di dominio: FSRS, quote, cifratura, parser di .srt/.vtt e di trascrizioni incollate, ancore | Ogni commit |
| Integrazione backend | Spring Boot Test, Testcontainers (Postgres + pgvector, Garage), WireMock per OpenRouter, OpenAI, Anthropic, Mailgun, Google e YouTube | API, sicurezza, isolamento tra utenti, migrazioni Flyway, pipeline dei documenti e dei video | Ogni commit |
| Contratto API | Schema OpenAPI generato, confronto con la versione precedente (openapi-diff) | Nessuna modifica incompatibile senza nuova versione dell'API | Ogni pull request |
| Unit frontend | Vitest, Testing Library, MSW per simulare l'API | Componenti, coda offline, sincronizzazione, chiavi di traduzione | Ogni commit |
| End-to-end | Playwright su Chromium, WebKit e Firefox; viewport 390 e 1280 px; throttling "Slow 3G"; rete disattivata | Flussi principali di ogni fase | Suite rapida a ogni pull request, completa ogni notte |
| Accessibilità | axe-core dentro Playwright | WCAG 2.1 AA (NF-31) | Ogni pull request |
| Prestazioni | k6 sull'API, Lighthouse CI, controllo della dimensione del bundle | Tempi di risposta, NF-20–NF-27 | Ogni notte |
| Sicurezza | Dependabot, OWASP Dependency-Check, Trivy sulle immagini Docker, OWASP ZAP (scansione di base) su staging | Dipendenze vulnerabili, configurazioni deboli | Ogni settimana e prima di ogni rilascio |
| Manuali su dispositivi veri | Checklist in `docs/TEST-MANUALI.md`, eseguita da Marco | iPhone (Safari) e Android (Chrome): selezione del testo, PWA, video, poca banda | Alla fine di ogni fase |

Regole specifiche:

- **File di prova:** una cartella `testdata/` con file liberi da diritti, uno per formato (EPUB di pubblico dominio, PDF generati, un PDF scansionato, DOCX con tabelle, MOBI e AZW3 senza DRM, CBZ). Ci sono anche file ostili: archivio "bomba", PDF malformato, EPUB con script, estensione falsa, un file con DRM simulato. Per i media servono brevi video e audio generati con ffmpeg (10–30 s), file .srt e .vtt e una trascrizione YouTube incollata di esempio. Nel repository nessun contenuto protetto da diritti d'autore.
- **Isolamento tra utenti:** un test parametrizzato su ogni endpoint con un ID verifica che l'utente B riceva 404 sulle risorse dell'utente A.
- **Ancore:** test end-to-end che creano sottolineature, cambiano zoom, carattere e dispositivo e verificano che restino sullo stesso testo.
- **FSRS:** le date calcolate vengono confrontate con vettori di riferimento della libreria.
- **AI e trascrizione:** risposte simulate e deterministiche. Si testano streaming SSE e tasto Stop, stima del costo, e che chiavi e token non compaiano mai in log o risposte (log catturati nel test).
- **Migrazioni:** applicate sia a un database vuoto sia a una copia di quello della versione precedente.
- **Backup:** ogni notte uno script ripristina un backup in un container e verifica i dati con alcune query di controllo.
- **Traduzioni:** un test fallisce se una chiave manca in italiano o in inglese.
- **Copertura:** almeno l'80% delle righe nel codice di dominio del backend (JaCoCo) e il 70% nel frontend. È un minimo, non l'obiettivo: contano i criteri di accettazione.
- **Staging:** `staging.ancora.study` sulla stessa VPS, con dati finti e chiavi di test, per le prove manuali prima di ogni rilascio; il manuale spiega come installarlo.
- **Checklist manuali:** ogni "Fatto quando" delle fasi diventa una checklist passo per passo in `docs/TEST-MANUALI.md`, scritta dall'AI nella stessa fase.

## Manuale di installazione sulla VPS

Il manuale `docs/MANUALE-VPS.md` porta Marco da una VPS con servizi già attivi (Apache, Webmin, Calibre, Docker) ad Ancora in produzione, senza toccare ciò che c'è già. Ogni passo ha i comandi da copiare, il risultato atteso e come verificarlo.

| Capitolo | Contenuto obbligatorio |
| --- | --- |
| 1. Prerequisiti | Versioni minime di Docker e Compose; spazio disco; utente dedicato non root; cartella `/opt/ancora`; porte usate solo in locale |
| 2. DNS | Record per `ancora.study` e `files.ancora.study`; record di Mailgun (SPF, DKIM, DMARC, MX se servono); come verificarli |
| 3. Servizi esterni | Mailgun (dominio in regione UE); Google Cloud (schermata di consenso OAuth, credenziali, YouTube Data API, avvio della verifica dell'app); GlitchTip e Umami |
| 4. File `.env` | Ogni variabile con descrizione, esempio e come generarla (chiave master AES, segreti di sessione, password Postgres, chiavi Garage, API key Mailgun, client OAuth Google, DSN GlitchTip, chiavi VAPID per le notifiche, password e destinazione di restic); permessi del file |
| 5. Apache | Virtual host per i due domini come reverse proxy; certificati Let's Encrypt con certbot; HSTS; dimensione massima dei caricamenti; streaming SSE senza buffering; range request verso Garage; convivenza con i virtual host esistenti |
| 6. Primo avvio | `docker compose up -d`; inizializzazione di Garage (layout, bucket, chiavi); estensione pgvector; migrazioni Flyway all'avvio; download dei modelli di lingua di LibreTranslate (italiano, inglese e le altre lingue scelte); creazione del primo utente amministratore |
| 7. Verifiche | Health check, email di prova, caricamento di un PDF e di un video, trascrizione di prova, login con Google, test su telefono |
| 8. Sicurezza | Firewall (solo 22, 80, 443 aperte), fail2ban, aggiornamenti automatici di sicurezza del sistema, servizi interni non esposti |
| 9. Backup e ripristino | Backup giornaliero cifrato con restic di Postgres e Garage: copia locale per 14 giorni e copia esterna per 30 giorni; configurazione dello storage esterno e custodia della password di cifratura; procedura di ripristino provata passo per passo |
| 10. Aggiornamenti e rollback | Come installare una nuova versione (immagini con tag di versione), migrazioni, come tornare alla versione precedente |
| 11. Monitoraggio | Log e loro rotazione, spazio disco con allarme, GlitchTip, lavori ffmpeg in coda |
| 12. Problemi frequenti | Email nello spam, certificati scaduti, disco pieno, quota YouTube esaurita, trascrizione fallita, SSE che non arrivano |

Il manuale cresce fase per fase: la fase 0 scrive i capitoli 1, 2, 4, 5 e 6; la fase 1 aggiunge Mailgun e Google; la fase 7 aggiunge YouTube e i lavori video; la fase 8 completa backup, aggiornamenti, monitoraggio e problemi frequenti. Prima della beta il manuale va provato da zero su una VPS pulita.

## Piano d'azione

Nove fasi fino all'MVP in beta chiusa; ogni fase produce qualcosa di usabile sul telefono. Non si passa alla fase successiva finché il "Fatto quando" non è verificato.

### Fase 0 — Fondamenta

- [x] Monorepo `backend/`, `frontend/`, `infra/`, `docs/`; CI su GitHub Actions (build, test, controllo dimensione del bundle)
- [x] docker-compose: Postgres 17 con pgvector, Garage, backend, frontend statico; Apache esistente come reverse proxy con HTTPS
- [x] Spring Boot con Flyway (migrazione iniziale), Actuator, springdoc OpenAPI, log in JSON; GlitchTip per gli errori e Umami per le statistiche
- [x] React + Vite + TypeScript, router, i18n (IT/EN), componenti base pensati per il touch, temi chiaro e scuro; Tailwind configurato da docs/design/tokens.json, Radix UI, Lucide, caratteri Inter e Literata serviti in locale; schermate vuote con la navigazione definitiva

**Fatto quando:** su una VPS pulita `docker compose up` espone l'app in HTTPS con health check verde e la CI è verde. Requisiti: NF-01, NF-32, NF-33, NF-41–NF-44.

### Fase 1 — Account

- [x] Registrazione, verifica email, login, logout, reset password; accesso con Google
- [x] Invio delle email di servizio con Mailgun (regione UE, API REST), template in italiano e inglese
- [x] Eliminazione ed esportazione dell'account; pagine privacy e termini; dichiarazione dell'età; lavoro giornaliero per gli account inattivi
- [x] Limiti di frequenza su login e registrazione

**Fatto quando:** l'intero ciclo dell'account funziona da telefono, e un test automatico dimostra che un utente non vede i dati di un altro. Requisiti: F-01–F-08, NF-02, NF-03, NF-07, NF-10.

### Fase 2 — Libreria e pipeline dei documenti

- [x] Caricamento a blocchi verso Garage con URL firmati e ripresa
- [x] Coda dei lavori in Postgres e worker: validazione, conversione, linearizzazione, metadati, copertina (vedi Pipeline)
- [x] Schermata Libreria: griglia e lista, ricerca, filtri, tag
- [x] Eliminazione di un libro con tutto ciò che lo riguarda

**Fatto quando:** un file per ciascun formato supportato arriva a stato "ready" con copertina, e i file con DRM o malformati vengono rifiutati con un messaggio chiaro. Requisiti: F-10–F-15, NF-05, NF-08, NF-34.

### Fase 3 — Lettori

- [x] Lettore PDF con PDF.js e range request
- [x] Lettore ebook con foliate-js e zip.js con HttpRangeReader
- [x] Preferenze di lettura, navigazione touch, posizione e progresso sincronizzati
- [x] Caricamento separato del codice dei lettori (code splitting)

**Fatto quando:** su "Slow 3G" un PDF da 200 MB mostra la prima pagina entro 8 s, e un libro aperto sul telefono riparte dallo stesso punto sul PC. Requisiti: F-20–F-24, NF-20–NF-23, NF-26.

### Fase 4 — Sottolineature, note e sincronizzazione

- [x] Menu di selezione per mouse e touch; 4 colori; nota
- [x] Ancore: CFI per gli ebook, citazione del testo per i PDF
- [x] Pannello delle sottolineature, note libere, esportazione in Markdown; ricerca in tutta la libreria
- [x] Sincronizzazione incrementale e coda offline in IndexedDB

**Fatto quando:** una sottolineatura fatta offline su iPhone compare sul PC dopo il ritorno della rete, e resta al suo posto dopo un cambio di carattere e di zoom. Requisiti: F-30–F-35, NF-24, NF-25.

### Fase 5 — AI con chiave propria

- [x] Gestione delle chiavi cifrate per OpenRouter, OpenAI e Anthropic, con verifica
- [x] Scelta del modello; azioni sulla selezione e sul capitolo, in streaming SSE con Stop
- [x] Salvataggio della risposta come nota; registro d'uso; pulsante Traduci sulla selezione (AI o LibreTranslate) con cache

**Fatto quando:** con una chiave OpenRouter, Spiega su una selezione risponde in streaming, la risposta diventa una nota, e la chiave non compare mai in log o risposte. Requisiti: F-36, F-40–F-49, NF-04, NF-11, NF-12.

### Fase 6 — Studio e ripasso

- [x] Flashcard domanda/risposta e cloze, collegate al passaggio
- [x] Creazione in 2 tocchi da una sottolineatura; proposta dall'AI con conferma
- [x] Sessione di ripasso FSRS (java-fsrs), filtri per libro e tag, Apri nel libro, riepilogo; promemoria push ed email

**Fatto quando:** 20 carte da due libri con lo stesso tag vengono ripassate alternate, e le date calcolate coincidono con quelle di riferimento della libreria FSRS. Requisiti: F-50–F-57.

### Fase 7 — Video e audio

- [x] YouTube: player ufficiale incorporato, capitoli, trascrizione incollata o da file .srt/.vtt
- [x] Collegamento del canale YouTube con OAuth e sottotitoli ufficiali dei video propri
- [x] Caricamento di video e audio; ffmpeg per traccia Opus e versione 480p, al massimo 2 lavori in parallelo
- [x] Trascrizione con gpt-transcribe (chiave OpenAI), con costo stimato prima dell'avvio e consenso alla prima volta
- [x] Lettore video con trascrizione sincronizzata, modalità solo audio, sottolineature, note e flashcard a minutaggio

**Fatto quando:** una lezione caricata di un'ora viene trascritta; una flashcard creata sulla trascrizione si ripassa e Apri nel video riparte dal secondo giusto; su "Slow 3G" l'audio parte entro 5 s. Requisiti: F-70–F-80, NF-13, NF-14, NF-27, NF-45.

### Fase 8 — PWA e beta chiusa

- [x] Manifest, service worker, installazione, share target su Android
- [x] Controllo di accessibilità, test end-to-end su 390 px e 1280 px; pannello di amministrazione; documenti legali rivisti; backup esterni attivi
- [x] Backup giornalieri e ripristino di prova; manuale VPS completo e provato da zero su una VPS pulita
- [x] Primo avvio guidato e Segnala un problema; beta chiusa con 5–10 utenti reali

**Fatto quando:** i beta tester usano l'app per due settimane senza bug bloccanti. Requisiti: F-60–F-63, F-90–F-94, NF-30, NF-31, NF-40.

### Fase 9 — Workspace di lettura a 3 colonne e Studio AI (stile NotebookLM)

- [x] Lettore a 3 colonne collassabili senza popup modali su desktop (`>= 1024 px`): ricerca + indice inline a sinistra, libro/video + popover `Aa` al centro, **Studio AI** + **Quaderno** inline a destra; continuità dei fogli dal basso su mobile (`< 1024 px`) (ADR 0002)
- [x] Selettore esplicito del range AI (Pagina/Sezione corrente, Intervallo di pagine/minutaggio o capitolo, Solo sottolineature) con conteggio parole, stima preventiva del costo e guardrail rigidi client + server (`<= 25` pagine / `<= 30` min / `<= 15.000` parole; mai invio dell'intero libro)
- [x] Riassunto strutturato e Mappa concettuale interattiva nativa (`< 3 KB`) con citazioni `[p. X]` / `[§ X]` / `[mm:ss]` cliccabili per saltare al punto esatto e salvataggio in `study_artifacts` (incluso in esportazione GDPR `F-05`)
- [x] Studio per ricordare sul range: generazione mazzo Flashcard con revisione inline e `Salva tutte` nel mazzo FSRS (`F-46`), più Mini-Quiz interattivo con spiegazioni ancorate e `Trasforma errori in flashcard`; modifica inline delle note nel Quaderno

**Fatto quando:** su un libro multipagina l'utente seleziona un intervallo di pagine nello Studio AI senza aprire popup modali, genera riassunto, mappa concettuale interattiva, mazzo flashcard e mini-quiz con citazioni `[p. X]` cliccabili che portano alla pagina giusta, salva le carte confermate nello Studio FSRS, e i test automatici verificano il blocco oltre i limiti del range (`NF-46`), il budget bundle (`NF-20`) e l'accessibilità WCAG 2.1 AA (`NF-30`, `NF-31`). Requisiti: F-100–F-108, NF-46.

### Fase 10 — Progetti di Studio Multi-Sorgente (Workspace condiviso tra più libri e video)

- [x] Gestione Progetti di Studio (`study_projects`, `study_project_sources`) accessibili da Libreria e sidebar desktop senza duplicare libri, sottolineature o flashcard (`ADR 0003`, `F-110`)
- [x] Workspace a 3 colonne su `/projects/:projectId`: sorgenti con spunta `[✓]` + indice a sinistra, 1 solo lettore attivo in RAM + linguette fonti al centro, `Studio | Tutor | Quaderno` condiviso dell'intero progetto a destra con salto incrociato tra sorgenti (`F-111`, `F-113`)
- [x] Indicizzazione `document_chunks` per pagina/sezione/blocco media con full-text per lingua e backfill automatico + retrieval multi-fonte bilanciato entro `NF-46` (`<= 15.000` parole) per Tutor e Studio AI di progetto (`F-112`, `F-114`, `F-115`)
- [x] Esportazione Markdown unica del progetto, inclusione in export GDPR (`F-05`) e filtro Ripasso FSRS per Progetto (`F-113`, `F-115`, `F-116`)

**Fatto quando:** l'utente crea un progetto con almeno due sorgenti (es. manuale PDF + slide/ebook/video), passa da una sorgente all'altra al centro mantenendo intatti Quaderno, Tutor e Studio a destra, interroga il Tutor e genera materiali Studio incrociati con citazioni `[Fonte, p. X]` cliccabili che aprono la fonte giusta alla pagina esatta, e avvia il ripasso FSRS filtrato sul progetto. Requisiti: F-110–F-116, NF-46.

### Dopo l'MVP, in quest'ordine

1. Piano Pro con AI inclusa e limiti mensili, pagamenti tramite Merchant of Record — fatto nella Fase 15 (F-150–F-157)
2. Chat su un libro o più libri tramite tag (pgvector + ricerca full-text, citazioni cliccabili)
3. Domande guida prima del capitolo e richiamo attivo dopo il capitolo — richiamo attivo con Metodo Feynman Inverso fatto nella Fase 17 (F-170–F-174, `docs/fase-17.md`, `ADR 0008`)
4. Offline completo (libri e media caricati scaricati sul dispositivo, ripasso FSRS offline) — fatto nella Fase 14A (F-140–F-144); esportazione verso Anki — fatto nella Fase 12 (F-123–F-124)
5. OCR per i PDF scansionati — fatto nella Fase 12 (F-120–F-122); sintesi vocale (Fase 14B), app negli store con Capacitor; trascrizione automatica dei video YouTube pubblici tramite servizio esterno, se gli utenti la chiedono
6. Modalità Esame sui Progetti di Studio (data d'esame, piano giornaliero, padronanza prevista FSRS sull'Indice, ripasso anticipato «verso l'esame», riservata a Piano Pro e Pass Sessione) — fatto nella Fase 16 (F-160–F-165, `docs/fase-16.md`, `ADR 0007`)
7. Importazione di playlist YouTube pubbliche o non in lista nei Progetti di Studio con raggruppamento in Libreria e abbinamento multiplo di sottotitoli .srt/.vtt — fatto nella Fase 18 (F-180–F-184, `docs/fase-18.md`, `ADR 0009`)
8. Crediti AI di prova una tantum con tetti anti-abuso e osservabilità per account Free verificati — Fase 19 (F-190–F-193, `docs/crediti-ai-prova.md`, `ADR 0010`)

## Rischi e mitigazioni

Il rischio principale è l'ambito rispetto al tempo disponibile; il rischio tecnico principale è la selezione del testo sul telefono.

| Rischio | Mitigazione |
| --- | --- |
| Ambito troppo grande per il tempo disponibile | Fasi chiuse con "Fatto quando"; beta dopo la fase 8; gli extra solo dopo l'MVP |
| Selezione del testo scomoda sul telefono, soprattutto nei PDF | Prototipo nelle fasi 3–4 provato su iPhone e Android veri, non solo nell'emulatore |
| Sottolineature che si spostano | CFI e TextQuoteSelector; test automatici con cambio di zoom e carattere |
| Utenti che caricano libri o video piratati | File sempre privati, nessuna condivisione, termini d'uso che lo vietano, procedura di rimozione su segnalazione |
| Video YouTube pubblici senza trascrizione automatica | Flusso "incolla la trascrizione" chiaro e veloce; OAuth per i video propri; servizio esterno valutato dopo l'MVP |
| Termini di YouTube | Solo player ufficiale e API ufficiale; nessun download di audio o video, nessun proxy |
| Quota della YouTube Data API (10.000 unità al giorno per progetto) | Cache dei risultati; richiesta di aumento (audit di conformità) prima della beta pubblica |
| Verifica dell'app Google per il permesso YouTube | Avviare la procedura di verifica durante la fase 7 |
| CPU e disco per i video | Max 2 lavori ffmpeg, priorità bassa, quote per utente; 2 TB di disco con allarme di spazio |
| File caricati ostili | Validazione e conversioni isolate (NF-08) |
| Furto delle chiavi BYOK o dei token Google | Cifratura e regole di NF-04 e NF-14; la chiave master non sta mai nel database |
| Abbandono del progetto di storage (com'è successo a MinIO) | Il codice usa solo l'API S3: si passa a S3 o Cloudflare R2 cambiando la configurazione |
| Una sola VPS: guasto | Backup NF-40 e ripristino provato |
| Costi AI del piano Pro | Limiti mensili per utente e registro d'uso (F-47) prima del lancio del Pro |
| Vendere abbonamenti da lavoratore dipendente | Prima del Pro: parere di un commercialista sulla forma fiscale e verifica delle clausole del contratto di lavoro |
| Conversioni imperfette (DOCX complessi) | L'originale resta scaricabile; le conversioni si migliorano nel tempo |

## Costi e modello di business

Nell'MVP il costo vivo è quasi zero: con il BYOK l'AI la pagano gli utenti. Le stime vanno verificate al momento della scelta dei fornitori.

| Voce | Costo | Note |
| --- | --- | --- |
| VPS | Quella esistente | AMD EPYC 6 core, 12 GB RAM, 2 TB di disco, in UE: sufficiente per la beta, video compresi |
| Software | 0 € | Tutto open source |
| AI | 0 € con il BYOK | Nel Pro è a consumo, coperta dal prezzo e dai limiti |
| Trascrizione dei video | 0 € con il BYOK | A carico dell'utente: listino gpt-transcribe 0,0045 $ al minuto, circa 0,27 $ per un'ora |
| YouTube Data API | 0 € | Gratuita, ma con quota giornaliera |
| Email di servizio | 0 € in beta | Mailgun Free: 100 email al giorno, 1 dominio; poi Basic a 15 $ al mese per 10.000 email |
| Dominio | Pochi euro l'anno | Acquistato: ancora.study |
| Merchant of Record | Una percentuale sulle vendite | Solo dal piano Pro in poi |
| Storage esterno per i backup | Pochi euro al mese | Ad esempio Hetzner Storage Box o Backblaze B2 (regione UE); il costo cresce con i video |

Modello previsto:

| Piano | Prezzo (IVA inclusa) | Cosa include |
| --- | --- | --- |
| Free | 0 € | Lettore completo, sottolineature, flashcard e ripasso; quota una tantum di crediti AI di prova (testo, email verificata, con tetti), poi AI e trascrizioni con chiave propria o Piano Pro; 2 GB di documenti e 5 GB di video |
| Pro Mensile | 7,90 € al mese | AI inclusa con budget mensile, 3 ore di trascrizione al mese, 30 GB di documenti e 50 GB di video; chiavi personali sempre utilizzabili |
| Pro Annuale | 59 € all'anno | Come il mensile, circa il 38% in meno (4,92 € al mese) |
| Pass Sessione d'Esame | 19 € una tantum | Tutto il Pro per 90 giorni, senza rinnovo automatico |

- **Sconti studenti:** solo tramite coupon (Discount) di Paddle sul Pro, senza piani dedicati né modifiche al codice.
- **Budget AI del Pro:** 2,50 $ di costo API per utente ogni 30 giorni (trascrizioni comprese) e 180 minuti di trascrizione; entrambi configurabili (`PRO_AI_MONTHLY_BUDGET_MICROS`, `PRO_AI_MONTHLY_TRANSCRIBE_MINUTES`) e da ritarare sul registro d'uso (F-47).
- **Commissione Paddle:** 5% + 0,50 $ per transazione, cioè circa 0,90 € sul Mensile (≈ 11%), 1,45 € sul Pass (≈ 7,6%) e 3,45 € sull'Annuale (≈ 5,8%). Sotto i 10 $ (il Mensile, circa 8,5 $) Paddle non pubblica una tariffa e rimanda a condizioni su misura: da chiedere a Paddle prima del lancio. Su un anno il Mensile costa circa 10,80 € di commissioni contro 3,45 € dell'Annuale.
- **Margine indicativo nel caso peggiore** (budget AI esaurito in ogni ciclo, IVA al 22%, prima della VPS):

  | Piano | Netto IVA | Paddle | AI massima | Resta circa |
  | --- | --- | --- | --- | --- |
  | Pro Mensile | 6,48 € | 0,90 € | 2,50 $ | 3,3 € |
  | Pass 90 giorni | 15,57 € | 1,45 € | 7,50 $ (3 cicli) | 7 € |
  | Pro Annuale | 48,36 € | 3,45 € | circa 30 $ (12 cicli) | 17–19 € |

  Con un uso tipico (budget non esaurito) il margine è più alto. Da verificare con il commercialista, anche se la commissione Paddle si calcola sul prezzo con IVA o sul netto.

## Decisioni aperte

Tra parentesi il momento entro cui serve ciascuna; le altre servono prima del lancio del piano Pro. Le scelte già fatte sono elencate sotto, perché l'AI che sviluppa non le rimetta in discussione.

- [ ] Forma fiscale per vendere il Pro, sentito un commercialista (il Merchant of Record è deciso: Paddle)
- [ ] Condizioni Paddle per il Pro Mensile sotto i 10 $ e attivazione dell'account live (prima del lancio del Pro)
- [ ] Storage esterno per i backup (per ultimo, alla fine della fase 8; fino ad allora solo backup locali)
- [ ] Revisione legale di informativa, termini e procedura di rimozione (prima della beta)

Decisioni già prese:

- Stack: React + Spring Boot + PostgreSQL + Garage (non MinIO)
- Nessuna landing page; l'app non richiede SSR
- AI con chiave propria (BYOK) nell'MVP; piano Pro dopo
- Video nell'MVP; trascrizione con gpt-transcribe; nessun proxy e nessun download da YouTube
- Quote: 200 MB per documento, 2 GB di documenti; 2 ore e 2 GB per video, 5 GB di video per utente nel Free
- Accesso con Google nell'MVP; solo YouTube e link diretti a file come fonti video
- Monitoraggio con GlitchTip, statistiche con Umami
- VPS esistente in UE: AMD EPYC 6 core, 12 GB RAM, 2 TB di disco
- Interfaccia in italiano e inglese al lancio; altre lingue dopo, aggiungendo file di traduzione; contenuti in qualsiasi lingua
- Nome del prodotto: Ancora ("di nuovo", il ripasso, e "àncora", le sottolineature ancorate al testo). Dominio: ancora.study. App su ancora.study, storage S3 su files.ancora.study, email di servizio da noreply@ancora.study con SPF, DKIM e DMARC
- Email di servizio con Mailgun: dominio di invio creato nella regione UE (endpoint api.eu.mailgun.net, scelta definitiva per dominio); invio via API REST dal backend; SPF, DKIM e DMARC configurati nel DNS di ancora.study
- Prezzi del Pro: 7,90 € al mese, 59 € all'anno, Pass Sessione d'Esame 19 € per 90 giorni senza rinnovo; sconti studenti solo con coupon Paddle; Free con 2 GB di documenti e 5 GB di video, Pro con 30 GB e 50 GB
- Merchant of Record: Paddle Billing (API v2), con provider simulato per lo sviluppo locale (ADR 0005)
- Traduzione della selezione solo su richiesta, con il pulsante Traduci (mai automatica), quando la lingua del testo è diversa da quella dell'utente: modello AI piccolo con chiave propria, altrimenti LibreTranslate sulla VPS, così funziona anche nel piano Free senza chiave
- Identità visiva "Carta e inchiostro": blu inchiostro #1F3A5F, ambra #F2B544, fondo carta #FAF8F3, Inter e Literata, logo con l'àncora e la sottolineatura; valori in docs/design/tokens.md

## Fonti

- [MinIO Support After Project Archival — TuxCare](https://tuxcare.com/blog/minio-els/): archiviazione del repository MinIO a febbraio 2026
- [MinIO Is Dead, Long Live MinIO — Vonng](https://blog.vonng.com/en/db/minio-resurrect/index.md): fine di binari e immagini Docker a ottobre 2025
- [MinIO Is Done With Open Source — It's FOSS](https://itsfoss.com/news/minio-moves-away-from-open-source.md): alternative SeaweedFS, Garage, RustFS
- [foliate-js — README](https://cdn.jsdelivr.net/npm/@ray-d-song/foliate-js@0.0.1/README.md): formati supportati
- [foliate-js — fork con note sulla sicurezza](https://github.com/ismaelcompsci/foliate-js): niente script negli ebook
- [Open Spaced Repetition](https://github.com/open-spaced-repetition): algoritmo FSRS
- [Repository di open-spaced-repetition — ecosyste.ms](https://repos.ecosyste.ms/hosts/GitHub/owners/open-spaced-repetition): libreria java-fsrs
- [YouTube Data API — Captions: download](https://developers.google.com/youtube/data/reference/rest/v3/captions/download): serve il permesso di modifica del video
- [YouTube Data API — costi di quota](https://developers.google.com/youtube/v3/determine_quota_cost): 10.000 unità al giorno per progetto
- [YouTube Transcript API in 2026 — OutlierKit](https://outlierkit.com/resources/youtube-transcript-api/): blocco degli IP dei cloud
- [GPT Transcribe — Digital Applied](https://www.digitalapplied.com/blog/openai-gpt-transcribe-stt-model-comparison-2026): prezzo di 0,0045 $ al minuto
- [YouTube Videos — Readwise Docs](https://docs.readwise.io/reader/docs/faqs/videos): video con trascrizione sincronizzata in Readwise Reader
- [Mailgun — Pricing](https://mailgun.com/pricing): piano Free da 100 email al giorno, regioni USA e UE
