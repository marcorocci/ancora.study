# Checklist dei test manuali (`TEST-MANUALI.md`)

Questo documento raccoglie le verifiche manuali che Marco esegue alla fine di ogni fase prima di approvare l'unione su `master`.

---

## Fase 0 — Fondamenta

**Obiettivo ("Fatto quando"):** su una VPS pulita `docker compose up` espone l'app in HTTPS con health check verde e la CI è verde. Requisiti: `NF-01`, `NF-32`, `NF-33`, `NF-41`–`NF-44`.

### A. Verifica in locale o staging — Desktop (1280 px+)

- [ ] Aprendo l'app su desktop compare a sinistra la barra laterale (`ancora` con logo, voci **Libreria**, **Studio**, **Cerca**, **Profilo**, sezione **Tag**) e a destra la schermata **Libreria** nello stato vuoto.
- [ ] Aprendo gli Strumenti Sviluppatore del browser (scheda **Console** e scheda **Rete / Network**):
  - [ ] non c'è **nessun errore in console**;
  - [ ] non parte **nessuna richiesta verso Google Fonts o CDN esterne** (i caratteri `Inter` e `Literata` arrivano dallo stesso server dell'app).
- [ ] Cliccando su **Studio**, **Cerca** e **Profilo** la voce attiva si evidenzia e il titolo della schermata cambia subito senza ricaricare la pagina.
- [ ] In **Libreria**, cliccando su **Aggiungi** si apre il pannello modale *Aggiungi alla libreria* e si richiude sia con la `X` sia con il tasto `Esc`.
- [ ] In **Profilo**:
  - [ ] cliccando su **English** tutti i testi dell'interfaccia e del menu passano subito in inglese (`Library`, `Study`, `Search`, `Profile`) e `<html lang="en">` si aggiorna (`NF-32`); tornando su **Italiano** tutto torna in italiano;
  - [ ] cliccando su **Scuro** lo sfondo passa a `#121417` con testi leggibili (`NF-33`); cliccando su **Chiaro** torna a `#FAF8F3`; cliccando su **Sistema** segue l'impostazione del sistema operativo.

### B. Verifica su Telefono (iPhone Safari / Android Chrome o viewport 390 × 844 px)

- [ ] A larghezza `390 px` la barra laterale scompare e compare in basso la barra di navigazione fissa alta `76 px` con le quattro icone (**Libreria**, **Studio**, **Cerca**, **Profilo**).
- [ ] Tutti i pulsanti, filtri a pillola e voci della barra inferiore si toccano comodamente con il pollice (almeno `44 × 44 px`, `NF-30`) senza scorrimento orizzontale indesiderato della pagina.
- [ ] In **Libreria**, toccando il pulsante `+` in alto a destra si apre il foglio dal basso (*bottom sheet*) *Aggiungi alla libreria*.
- [ ] Disattivando temporaneamente il Wi-Fi / dati mobili (o selezionando *Offline* negli Strumenti Sviluppatore), compare in alto l'avviso di assenza rete; riattivando la connessione l'avviso scompare.

### C. Verifica su VPS e CI (`NF-01`, `NF-41`–`NF-44`)

- [ ] Su GitHub, nella scheda **Actions**, i tre job (`Backend`, `Frontend`, `Infra`) sono tutti verdi ✅.
- [ ] Seguendo [docs/MANUALE-VPS.md](MANUALE-VPS.md) sulla VPS:
  - [ ] `http://ancora.study` reindirizza con `301` a `https://ancora.study` e la risposta contiene l'header `Strict-Transport-Security` (`NF-01`);
  - [ ] `https://ancora.study/actuator/health` risponde `{"status":"UP"}` (`NF-41`);
  - [ ] `https://ancora.study/api/v1/system/status` risponde `200 OK` con `"application":"ancora"` e lingue `["it","en"]`;
  - [ ] i virtual host preesistenti sulla VPS (Webmin, Calibre, altri siti Apache) continuano a funzionare senza interruzioni;
  - [ ] nessun servizio interno (`5432`, `8080`, `3000`, `3900`, `8000`, `3001`) è raggiungibile dall'esterno sull'IP pubblico della VPS (sono in ascolto solo su `127.0.0.1` o rete interna Docker);
  - [ ] **Umami** non imposta alcun cookie nel browser visitando `https://ancora.study` (`NF-44`);
  - [ ] **GlitchTip** è raggiungibile dall'amministratore e pronto a ricevere eventuali errori con DSN configurato (`NF-43`).

---

## Fase 1 — Account

**Obiettivo ("Fatto quando"):** l'intero ciclo dell'account funziona da telefono, e un test automatico dimostra che un utente non vede i dati di un altro. Requisiti: `F-01`–`F-08`, `NF-02`, `NF-03`, `NF-07`, `NF-10`.

### A. Pagine legali e registrazione (`F-01`, `F-07`, `NF-10`)
- [ ] Da ospite non autenticato, aprendo `/library` si viene portati automaticamente a `/login`.
- [ ] Prima di registrarsi, cliccando in basso su **Informativa privacy** (`/privacy`) e **Termini d'uso** (`/terms`) entrambe le pagine si aprono regolarmente e passano tra italiano e inglese (`NF-10`, `NF-32`).
- [ ] In `/register`, provando a premere **Crea account** senza spuntare *"Dichiaro di avere almeno 14 anni"* o *"Accetto i termini d'uso..."*, l'account **non** viene creato e compare il messaggio d'errore chiaro (`F-07`).
- [ ] Spuntando entrambe le caselle e registrandosi:
  - [ ] si entra in **Libreria** con il banner giallo in alto *"Conferma la tua email..."* (`F-01`);
  - [ ] aprendo **+ Aggiungi**, compare l'avviso che senza email verificata non è possibile caricare file (`F-01`);
  - [ ] in **Mailpit** (`http://127.0.0.1:8025` in locale) o nella casella reale (con Mailgun UE sulla VPS) arriva l'email di conferma: aprendo il link `/verify-email?token=...` compare *"Email confermata!"* e il banner scompare.

### B. Sessione, Reset Password, Esportazione ed Eliminazione (`F-02`–`F-05`, `NF-03`, `NF-07`)
- [ ] Chiudendo e riaprendo la scheda del browser, la sessione resta attiva senza dover rifare il login (`ANCORA_SESSION` `HttpOnly`, `SameSite=Lax`, durata 30 giorni, `F-02`, `NF-03`).
- [ ] Da **Profilo** → **Esci dall'account**, la sessione viene chiusa e si torna a `/login`.
- [ ] Da `/forgot-password`, inserendo la propria email arriva in Mailpit/Mailgun il link di recupero; aprendolo si imposta la nuova password (`F-03`). Riaprendo una seconda volta lo stesso link compare *"Link non valido o scaduto"*.
- [ ] Eseguendo più di 10 tentativi di login errati consecutivi in un minuto compare l'errore `429 Troppe richieste` (`NF-07`).
- [ ] Da **Profilo** → **Esporta i miei dati (ZIP)** viene scaricato il file `ancora-export.zip` contenente `account.json`, `notes/README.md` e `flashcards.csv` (`F-05`).
- [ ] Da **Profilo** → **Elimina l'account** → **Sì, elimina l'account**, l'account sparisce dal database e provando a riaccedere con le vecchie credenziali il login viene rifiutato (`F-04`).

---

## Fase 2 — Libreria e pipeline dei documenti

**Obiettivo ("Fatto quando"):** un file per ciascun formato supportato arriva a stato `"ready"` con copertina, e i file con DRM o malformati vengono rifiutati con un messaggio chiaro. Requisiti: `F-10`–`F-15`, `NF-05`, `NF-08`, `NF-34`.

### A. Caricamento multipart, formati e rifiuto file ostili (`F-10`, `F-11`, `F-12`, `NF-08`, `NF-23`)
- [ ] Con un account con email verificata, premendo **+ Aggiungi** → **Carica un file**:
  - [ ] caricando un **PDF**, un **EPUB**, un **DOCX** (con tabelle) e un file **TXT/MD/HTML** (puoi usare i campioni pronti in `testdata/documents/`), ciascuno mostra l'avanzamento, passa da *In elaborazione* a pronto e mostra la miniatura di copertina WebP (`<= 400 px`);
  - [ ] su un file di grandi dimensioni (es. PDF da 30–100 MB), disattivando per qualche secondo la rete durante il caricamento compare l'errore con il pulsante **Riprendi caricamento**, che riparte dai blocchi non ancora trasferiti senza ricaricare da zero (`F-10`);
  - [ ] provando a caricare `testdata/hostile/malformed.pdf` o `testdata/hostile/fake-extension.pdf` (o un ebook protetto da DRM), il lavoro passa a stato di errore con un messaggio chiaro in italiano senza bloccare il worker (`F-11`, `NF-08`), e dalla scheda dettaglio **Scarica originale** resta funzionante.

### B. Vista Griglia/Lista, Ricerca full-text IT/EN, Tag e Scheda Libro (`F-12`–`F-15`, `NF-05`, `NF-34`)
- [ ] In **Libreria**, alternando i due pulsanti **Vista a griglia** e **Vista a elenco**, la preferenza viene ricordata anche ricaricando la pagina (`F-13`).
- [ ] Caricato `testdata/documents/saggio-italiano.txt` (che contiene *"studio"* e *"studiato"*), cercando `studiare` nella barra di ricerca il documento viene trovato grazie allo stemming italiano (`NF-34`).
- [ ] Premendo **Gestisci tag**, creando due tag (es. `Esame` e `Priorità`), rinominandone uno e assegnandoli dalla scheda dettaglio libro (`+ Tag`), il filtro per uno o entrambi i tag mostra solo i contenuti corrispondenti, e su desktop i tag compaiono anche nella barra laterale sinistra (`F-13`, `F-14`).
- [ ] Aprendo un libro (`/documents/:id`) → **Modifica scheda**, aggiornando titolo, autore e lingua le modifiche compaiono subito (`F-12`, `NF-34`).
- [ ] Premendo **Apri file pronto**, il browser viene reindirizzato a un URL firmato su Garage valido 5 minuti (`X-Amz-Expires=300`); rimuovendo la firma dall'URL Garage risponde `403 Forbidden` (`NF-05`).
- [ ] Premendo **Elimina** → **Sì, elimina definitivamente**, il libro scompare dalla libreria e in **Profilo** lo spazio documenti occupato diminuisce (`F-15`).

---

## Fase 3 — Lettori

**Obiettivo ("Fatto quando"):** su *"Slow 3G"* un PDF da 200 MB mostra la prima pagina entro 8 s, e un libro aperto sul telefono riparte dallo stesso punto sul PC. Requisiti: `F-20`–`F-24`, `NF-06`, `NF-20`–`NF-23`, `NF-26`, `NF-30`–`NF-33`.

### A. Code Splitting, Lettore PDF e prova "Slow 3G" (`F-20`, `NF-20`, `NF-21`, `NF-26`)
- [ ] Aprendo **Libreria** (`/library`) con la scheda **Rete / Network** aperta, verifica che il bundle JS iniziale sia `< 200 KB` gzip e che **né** `PdfReaderView` **né** `EbookReaderView` vengano scaricati finché non si apre un libro (`NF-20`).
- [ ] Caricato un PDF grande (es. 50–200 MB, linearizzato automaticamente dal worker con `qpdf --linearize`), imposta il profilo **Slow 3G** negli Strumenti Sviluppatore e premi **Leggi ora**:
  - [ ] la **prima pagina appare entro 8 secondi** (`NF-26`);
  - [ ] nella scheda **Rete / Network** partono solo richieste parziali `206 Partial Content` (`Range: bytes=0-65535`, ecc.) senza scaricare l'intero file (`NF-21`).
- [ ] Nel lettore PDF verifica:
  - [ ] navigazione avanti/indietro, salto diretto al numero di pagina in basso e **Indice** (`TOC`, se il PDF ha segnalibri);
  - [ ] **Cerca nel documento** (lente in alto): cercando una parola presente nelle pagine successive compare l'estratto e toccandolo il lettore salta alla pagina corrispondente (`F-20`);
  - [ ] controlli di **Zoom** (`-`, `100%`, `+`) e commutazione tra vista **Impaginato** (pagina singola) e **Scorrimento** continuo da `Aa` (`F-20`).

### B. Lettore Ebook, Sicurezza, Preferenze Tipografiche e Touch a una mano (`F-21`, `F-24`, `NF-06`, `NF-22`)
- [ ] Aprendo un **EPUB** (o un DOCX/TXT convertito in EPUB dalla pipeline):
  - [ ] nella scheda **Rete / Network** il lettore (`zip.js` + `HttpRangeReader`) invia richieste `206 Partial Content` scaricando solo la directory centrale, il manifesto OPF e il capitolo corrente (`NF-22`);
  - [ ] ispezionando il DOM, il capitolo è isolato dentro `<iframe sandbox="allow-same-origin">` (senza `allow-scripts`) e con `Content-Security-Policy` restrittiva (`NF-06`).
- [ ] Premendo **Aa** (*Impostazioni del testo*) verifica in tempo reale:
  - [ ] cambio **Tema** (**Chiaro** `#FAF8F3`, **Seppia** `#F4ECD8`, **Scuro** `#121417`);
  - [ ] cambio **Impaginazione** (**Impaginato** a colonne vs **Scorrimento** continuo);
  - [ ] cambio **Carattere** (`Literata`, `Inter`, `Georgia`, `Sistema`), **Dimensione** (`15–28 px`), **Interlinea** (`1.45 / 1.65 / 1.85`) e **Margini** (`Stretti / Medi / Ampi`, `F-21`).
- [ ] Su **telefono (`390 px`, iPhone Safari / Android Chrome)** in modalità impaginata verifica la lettura a una mano (`F-24`, `NF-30`):
  - [ ] toccando il **bordo destro** (o facendo swipe verso sinistra) si gira alla pagina/capitolo successivo;
  - [ ] toccando il **bordo sinistro** (o facendo swipe verso destra) si torna alla pagina precedente;
  - [ ] toccando il **centro** dello schermo le barre superiore e inferiore scompaiono per la lettura immersiva e ricompaiono con un secondo tocco.

### C. Sincronizzazione Posizione e Progresso Telefono ↔ PC (`F-21`–`F-23`)
- [ ] Sul **telefono**, apri un libro, avanza fino a un capitolo o pagina intermedia e imposta da `Aa` il tema **Seppia** e un carattere diverso.
- [ ] Apri **Libreria** sul **PC**:
  - [ ] in alto compare la card **Continua a leggere** con la percentuale aggiornata e la barra ambra (`#F2B544`, `F-23`), e anche la scheda del libro nella griglia mostra l'avanzamento;
  - [ ] cliccando **Riprendi**, il lettore sul PC si apre **esattamente allo stesso capitolo/pagina** (`F-22`) e già con il tema **Seppia** e le preferenze scelte sul telefono (`F-21`).

---

## Fase 4 — Sottolineature, note e sincronizzazione

**Obiettivo ("Fatto quando"):** una sottolineatura fatta offline su iPhone compare sul PC dopo il ritorno della rete, e resta al suo posto dopo un cambio di carattere e di zoom. Requisiti: `F-30`–`F-35`, `NF-12`, `NF-24`, `NF-25`, `NF-30`–`NF-34`.

### A. Selezione mouse/touch, 4 colori, note e stabilità delle ancore (`F-30`, `F-31`)
- [ ] Aprendo un **EPUB** e un **PDF** su desktop (mouse) e su telefono (**maniglie di selezione su iPhone Safari e Android Chrome**):
  - [ ] selezionando una frase compare in basso il menu flottante blu inchiostro (`#1F3A5F`) con i **4 colori** (*Giallo*, *Verde*, *Blu*, *Rosa*) e i pulsanti **Nota**, **Flashcard**, **Chiedi** (`F-30`, tutti `>= 44 × 44 px`);
  - [ ] toccando un colore il passaggio resta evidenziato nel testo; premendo **Nota** si allega un appunto e accanto alla sottolineatura compare il pallino indicatore;
  - [ ] sull'**EPUB**, cambiando da `Aa` il carattere (`Literata` → `Georgia`) e ingrandendo la dimensione (`19 px` → `23 px`), la sottolineatura resta esattamente sulle stesse parole (`F-31`, ancora CFI);
  - [ ] sul **PDF**, aumentando lo zoom (`100%` → `130%` / `145%`), la sottolineatura scala e resta esattamente allineata alle parole selezionate (`F-31`, `TextQuoteSelector`).

### B. Pannello Sottolineature, Note libere, Esportazione Markdown e Cerca globale (`F-32`–`F-35`)
- [ ] Nel lettore, premendo l'icona dell'evidenziatore (**Sottolineature e note**):
  - [ ] filtrando per colore (*Giallo*, *Verde*, *Blu*, *Rosa*, *Tutte*) compaiono solo le sottolineature corrispondenti, e toccandone una il lettore salta subito al passaggio (`F-32`);
  - [ ] nella scheda **Note libere** si può aggiungere ed eliminare una nota non ancorata al testo (`F-33`), visibile anche nella scheda dettaglio del libro (`/documents/:id`).
- [ ] Premendo **Esporta** nella scheda dettaglio del libro (o **Esporta Markdown** nel pannello del lettore) viene scaricato il file `.md` con titolo, autore, colore, posizione, citazione e note (`F-34`), e anche **Esporta i miei dati (ZIP)** in **Profilo** include `notes/<titolo>.md` (`F-05`).
- [ ] Aprendo **Cerca** (`/search`) e digitando una parola presente in una sottolineatura o in una nota:
  - [ ] i risultati compaiono raggruppati per **Sottolineature**, **Contenuti** e **Note** con la parola cercata evidenziata;
  - [ ] toccando una sottolineatura si apre direttamente il libro **al punto esatto** evidenziato (`F-35`).

### C. Coda di scrittura offline e sincronizzazione Telefono → PC (`NF-24`, `NF-25`)
- [ ] Con un libro già aperto sul **telefono** (iPhone o Android), attiva la **Modalità Aereo / Offline**:
  - [ ] seleziona un passaggio, sottolinealo e aggiungi una nota ancorata e una nota libera: entrambe compaiono subito nell'interfaccia grazie al salvataggio locale in IndexedDB (`NF-25`).
- [ ] Riattiva il Wi-Fi / dati mobili sul telefono:
  - [ ] la coda offline viene inviata automaticamente a `/api/v1/sync` senza dover ricaricare la pagina;
  - [ ] aprendo lo stesso libro o la schermata **Cerca** sul **PC**, la sottolineatura e la nota fatte offline sul telefono sono presenti nel punto esatto.

---

## Fase 5 — AI con chiave propria (BYOK) e Traduzione della selezione

**Obiettivo ("Fatto quando"):** con una chiave OpenRouter, *Spiega* su una selezione risponde in streaming, la risposta diventa una nota, e la chiave non compare mai in log o risposte. Requisiti: `F-36`, `F-40`–`F-49`, `NF-04`, `NF-07`, `NF-11`, `NF-12`, `NF-45`.

### A. Stato senza chiave e configurazione chiavi BYOK (`F-40`, `F-41`, `F-48`, `NF-04`)
- [ ] Prima di configurare una chiave, apri un libro e tocca il pulsante **AI**:
  - [ ] le azioni (*Spiega*, *Riassumi*, *Traduci*, *Riassumi il capitolo*, *Domande sul capitolo*) sono visibili ma disattivate e compare l'invito chiaro con il pulsante **Aggiungi una chiave in Profilo** (`F-48`).
- [ ] Vai in **Profilo → AI e collegamenti** e tocca **OpenRouter**:
  - [ ] incollando una chiave errata compare subito il messaggio di rifiuto del provider senza salvare nulla;
  - [ ] incollando una chiave OpenRouter valida, lo stato diventa **Collegata ···xxxx** (solo ultime 4 cifre, `F-40`), compare il selettore **Modello AI predefinito** (`F-41`) e la chiave completa non compare né nella pagina né nelle risposte di rete DevTools (`NF-04`).

### B. Streaming SSE, tasto Stop, salvataggio come nota e lingua risposte (`F-42`–`F-47`, `F-49`, `NF-11`, `NF-12`)
- [ ] Apri un libro in **inglese** (con interfaccia in **italiano**), seleziona un passaggio e premi **Chiedi**:
  - [ ] nel pannello AI (foglio dal basso su telefono, colonna destra su desktop) compare il riquadro **Basato su questo passaggio** (`NF-11`) e la spiegazione di *Spiega* arriva parola per parola in **italiano** (`F-44`, `F-49`);
  - [ ] cambiando nel pannello la lingua risposta in **Inglese** o **Libro** e premendo **Riassumi**, la risposta arriva in inglese (`F-49`);
  - [ ] avviando una domanda lunga e premendo **Stop**, la generazione si interrompe subito (`F-44`).
- [ ] Al termine di una risposta premi **Salva come nota** (`F-45`): aprendo il pannello **Sottolineature e note** la spiegazione compare ancorata al passaggio selezionato.
- [ ] Premi **Crea flashcard** (`F-46`): compaiono 2–3 proposte modificabili o scartabili prima di qualsiasi salvataggio.
- [ ] Su un capitolo lungo (`> 3.000` parole), premendo **Riassumi il capitolo** compare l'avviso con il numero di blocchi e il **costo stimato in USD** prima dell'avvio (`F-43`).
- [ ] Tornando in **Profilo → Registro d'uso AI** compaiono il conteggio delle richieste e dei token per modello (`F-47`), senza alcun testo dei libri o delle domande nei log del server (`NF-12`).

### C. Pulsante Traduci sulla selezione con cache (`F-36`)
- [ ] Aprendo un libro nella **stessa lingua** dell'utente (es. libro italiano con traduzione verso italiano), il pulsante **Traduci** non compare nel menu di selezione.
- [ ] Aprendo un libro in **lingua diversa** (es. inglese) e selezionando una parola singola o una frase:
  - [ ] la traduzione **non** parte da sola: compare solo dopo il tocco su **Traduci**, entro ~1,5 s, con il badge del motore usato (*OpenRouter* / *OpenAI* / *Anthropic* oppure *LibreTranslate* se rimuovi le chiavi AI) e una breve definizione per le parole singole;
  - [ ] toccando **Salva come nota** la traduzione viene allegata al passaggio; riselezionando la stessa frase la traduzione è istantanea dalla cache senza nuove chiamate esterne.

---

## Fase 6 — Studio e ripasso (`F-50`–`F-57`, `F-46`, `NF-25`)

### A. Creazione flashcard in 2 tocchi e da proposta AI (`F-50`, `F-51`, `F-46`)
- [ ] Apri un libro su **iPhone (Safari)** o **Android (Chrome)** e seleziona una frase:
  - [ ] tocca **Flashcard** (tocco 1) e poi **Salva carta** (tocco 2): la carta *Frase con buco (cloze)* viene salvata subito in 2 tocchi totali (`F-51`);
  - [ ] seleziona un secondo passaggio, tocca **Flashcard**, passa a **Domanda / Risposta**, scrivi domanda e risposta e salva (`F-50`);
  - [ ] con una chiave AI attiva, tocca **Proponi con AI**, modifica o scarta una proposta e premi **Salva carta** (`F-46`).
- [ ] Apri la scheda dettaglio del libro e tocca il tab **Carte**: compaiono le carte create con badge **oggi** o **tra N giorni**.

### B. Sessione di ripasso FSRS, intercalazione per tag, Apri nel libro e offline (`F-52`–`F-55`, `NF-25`)
- [ ] Assegna lo stesso tag (es. `# Esame`) a **due libri diversi** che hanno entrambi carte in scadenza oggi (es. 10 + 10 carte).
- [ ] Apri l'app su `/`: avendo carte in scadenza si apre direttamente **Studio**, con il conteggio di oggi, il riepilogo per contenuto e l'istogramma **Ultimi 30 giorni** (`F-55`).
- [ ] Tocca `# Esame` e premi **Inizia ripasso**:
  - [ ] nella sessione a schermo intero le carte dei due libri **si alternano** (`Libro A`, `Libro B`, `Libro A`…, `F-53`), mostrando sempre libro e capitolo/pagina di origine (`F-50`);
  - [ ] tocca la carta o **Mostra risposta**: compare la risposta, la citazione evidenziata, il link **Apri nel libro** e i 4 pulsanti grandi usabili con una mano (**Di nuovo**, **Difficile**, **Bene**, **Facile**, `>= 64 px`, `F-52`);
  - [ ] toccando **Apri nel libro** si apre il lettore esattamente sul passaggio di origine (`F-54`).
- [ ] Disattiva Wi-Fi e dati durante una sessione, valuta 2–3 carte e poi riattiva la rete: le risposte vengono sincronizzate automaticamente senza perdita (`NF-25`).

### C. Promemoria Web Push VAPID ed email con disattivazione in un tocco (`F-56`, `F-57`)
- [ ] Su iPhone (con PWA aggiunta alla schermata Home) e su Android Chrome vai in **Profilo → Promemoria di ripasso**:
  - [ ] attiva **Notifica giornaliera**, scegli **Orario del promemoria** e **Fuso orario**, e concedi il permesso alle notifiche: all'orario impostato (solo se ci sono carte in scadenza) arriva la notifica *"Hai N carte da ripassare"* (`F-56`);
  - [ ] attiva **Anche via email**: l'email giornaliera contiene il pulsante **Disattivali con un tocco** che porta a `/unsubscribe-reminders?token=...` e spegne subito `Anche via email` senza richiedere il login (`F-57`).

---

## Fase 7 — Video e audio (`F-70`–`F-80`, `F-35`, `NF-13`, `NF-14`, `NF-24`, `NF-27`, `NF-45`)

**Obiettivo ("Fatto quando"):** una lezione caricata di un'ora viene trascritta; una flashcard creata sulla trascrizione si ripassa e *Apri nel video* riparte dal secondo giusto; su "Slow 3G" l'audio parte entro 5 s.

### A. Limiti pre-caricamento, caricamento lezione, sottotitoli compagni e codifica leggera (`F-72`, `F-73`, `F-77`, `F-80`, `NF-27`, `NF-45`)
- [ ] Apri **+ Aggiungi** su **iPhone (Safari)** o **Android (Chrome)**:
  - [ ] prova a selezionare un file video che supera `2 GB` o `2 ore` di durata (oppure la quota residua separata di `5 GB` Free / `30 GB` Pro): l'avviso chiaro compare **prima** che parta qualsiasi caricamento verso S3 (`F-72`);
  - [ ] seleziona insieme un file video/audio (es. `lezione.mp4`) e un file `.srt` o `.vtt` con lo stesso nome (`lezione.srt`): il caricamento abbina automaticamente i sottotitoli (`F-73`);
  - [ ] carica una lezione video di circa **1 ora** senza sottotitoli: il worker estrae subito l'audio Opus leggero (`~48 kbps`, `NF-27`) e accoda in secondo piano il video leggero H.264 `480p` con `+faststart` (`F-80`), rispettando il tetto di massimo 2 processi `ffmpeg` contemporanei a bassa priorità (`NF-45`).

### B. Trascrizione OpenAI BYOK con stima costo e consenso esplicito (`F-74`, `F-75`, `NF-13`)
- [ ] Senza chiave OpenAI configurata, apri la lezione caricata senza sottotitoli: il pulsante **Trascrivi con AI** è disattivato e compare l'invito ad aggiungere una chiave **OpenAI** in **Profilo** (mentre `.srt`/`.vtt` e riproduzione restano disponibili, `F-75`).
- [ ] In **Profilo → AI e collegamenti** collega una chiave **OpenAI**, torna nella lezione e premi **Trascrivi con AI**:
  - [ ] prima dell'invio compare il riquadro con **durata in minuti**, tariffa e **stima del costo in USD** (`F-74`);
  - [ ] alla **prima trascrizione assoluta** dell'account compare la casella obbligatoria di **consenso esplicito** all'invio dell'audio a OpenAI (`NF-13`, descritta anche in `/privacy`); nelle trascrizioni successive il consenso già registrato non viene più richiesto;
  - [ ] confermando, l'audio viene diviso dietro le quinte in blocchi, trascritto con `gpt-4o-transcribe` e riallineato coi minutaggi reali dell'intera ora (`F-74`), paginando la trascrizione a blocchi temporali (`NF-24`).

### C. Trascrizione sincronizzata, Sottolineature, Flashcard, Apri nel video e Cerca (`F-76`–`F-79`, `F-35`)
- [ ] Avvia la riproduzione e cambia velocità (`0,75×`–`2×`): il segmento attivo si illumina, cliccando un minutaggio il player salta a quel punto (`F-76`), e aprendo **Capitoli** puoi generare o cliccare i capitoli e premere **Riassumi** sul capitolo corrente (`F-79`).
- [ ] Seleziona una frase nella trascrizione:
  - [ ] sottolineala e aggiungi una nota (ancorata a `start_ms`–`end_ms`), poi verifica da **Cerca** che compaia nel gruppo **Trascrizioni** e che un tocco apra il video a quel secondo (`F-35`, `F-78`);
  - [ ] crea una **flashcard** in 2 tocchi sulla trascrizione, vai in **Studio → Inizia ripasso**, premi **Mostra risposta** e tocca **Apri nel video**: il player si apre e riparte **dal secondo esatto** del passaggio (`F-78`).

### D. Modalità Solo audio su Slow 3G `< 5 s` e Canale YouTube (`F-70`, `F-71`, `F-77`, `NF-14`, `NF-27`)
- [ ] Imposta **Slow 3G** negli Strumenti Sviluppatore (o su rete mobile debole), apri la lezione in modalità **Solo audio** e premi Play: l'audio Opus parte **entro 5 secondi** ricordando la posizione anche su schermo spento (`F-77`, `NF-27`).
- [ ] Da **+ Aggiungi → Incolla un link**, incolla un link YouTube pubblico: il video usa esclusivamente il **player incorporato ufficiale YouTube** (zero download dai server YouTube, `F-70`, `NF-14`) e puoi caricare `.srt`/`.vtt` o incollare la trascrizione coi minutaggi (`F-71`).
- [ ] In **Profilo → Canale YouTube**, collega il tuo canale (consenso incrementale Google) e importa un video del **tuo** canale con sottotitoli: i sottotitoli vengono importati automaticamente tramite l'API ufficiale; premendo **Scollega** il token viene revocato presso Google e rimosso dal database (`F-71`, `NF-14`).

---

## Fase 8 — PWA e beta chiusa (`F-60`–`F-63`, `F-90`–`F-94`, `NF-10`, `NF-30`, `NF-31`, `NF-40`)

**Obiettivo ("Fatto quando"):** i beta tester usano l'app per due settimane senza bug bloccanti.

### A. Installazione PWA su iPhone e Android + Share Target Android (`F-60`, `F-61`)
- [ ] Su **iPhone (Safari)** apri `https://ancora.study`, tocca **Condividi → Aggiungi alla schermata Home** e apri l'icona installata: l'app si avvia a schermo intero (`standalone`, senza barra del browser), mostra l'icona Ancora ad alta risoluzione e mantiene funzionanti le notifiche Web Push (`F-56`, `F-60`).
- [ ] Su **Android (Chrome)** apri `https://ancora.study`, installa l'app tramite il prompt **Installa app / Aggiungi a schermata Home** e verifica l'avvio standalone anche con modalità aereo attiva sulla schermata già caricata (`F-60`).
- [ ] Su **Android** apri un file PDF o EPUB dal gestore file o dal browser, tocca **Condividi** e scegli **Ancora** nell'elenco delle app di sistema: il file viene ricevuto tramite `/share-target`, caricato nella tua Libreria e si apre la scheda del contenuto (`F-61`).

### B. Primo avvio guidato e Segnala un problema (`F-62`, `F-63`)
- [ ] Accedi per la prima volta con un nuovo account di test su `https://ancora.study`:
  - [ ] si apre automaticamente il percorso guidato in 3 passi (`/welcome`: *Carica il tuo primo libro o video* → *Sottolinea una frase* → *Crea la tua prima carta*), sempre saltabile con **Salta** in alto a destra (`F-62`);
  - [ ] una volta completato o saltato, ricaricando o rientrando nell'app non viene più riproposto (`F-62`).
- [ ] Vai in **Profilo → Account e privacy → Segnala un problema**:
  - [ ] scegli una categoria (*Problema*, *Bloccante*, *Suggerimento*), inserisci la descrizione, allega opzionalmente una schermata PNG/JPEG/WebP (`<= 5 MB`) e invia: compare la conferma immediata, arriva l'email di avviso a `ADMIN_ALERT_EMAIL` via Mailgun UE e la segnalazione compare subito in `/admin` (`F-63`, `F-91`).

### C. Pannello di amministrazione, Documenti legali e Backup esterni (`F-90`–`F-94`, `NF-10`, `NF-40`)
- [ ] Verifica con un account utente normale (`role = user`) che `/admin` e tutte le API `/api/v1/admin/*` siano bloccate (`403` / redirect a `/library`, `F-90`).
- [ ] Accedi con il tuo account amministratore (`role = admin`) e apri **Profilo → Amministrazione** (`/admin`):
  - [ ] nella **Panoramica** controlla le 6 metriche aggregate della beta senza che compaia mai alcun titolo, testo, sottolineatura, nota o flashcard privata degli utenti (`F-94`);
  - [ ] in **Utenti** prova a sospendere e riattivare un account di test, verificando che la sessione sospesa venga invalidata subito e che ogni operazione compaia nel **Registro di audit** (`F-90`);
  - [ ] in **Segnalazioni** apri una schermata allegata e cambia lo stato (*Nuova* → *In corso* → *Chiusa*) con un tocco (`F-91`);
  - [ ] in **Lavori falliti** verifica il pulsante **Riprova** (`F-92`);
  - [ ] in **Richieste di rimozione** prova la procedura formale su un documento di test (*Registra e nascondi* → avviso email → *Ripristina contenuto* oppure *Rimuovi definitivamente*, `F-93`).
- [ ] Fai rivedere i testi definitivi di `/privacy` e `/terms` prima dell'apertura esterna e verifica sulla VPS che `/var/log/ancora-backup.log` riporti ogni notte `[OK]` sia per `backup-restic.sh` (locale 14gg + storage esterno UE 30gg) sia per `restore-verify-restic.sh` (`NF-10`, `NF-40`).
- [ ] Invita **5–10 beta tester reali** (amici e studenti) e monitora l'utilizzo reale per **2 settimane** consecutive azzerando ogni eventuale segnalazione bloccante prima del lancio pubblico.

---

## Fase 9 — Workspace di lettura a 3 colonne e Studio AI (`F-100`–`F-107`, `NF-46`, `ADR 0002`)

**Obiettivo ("Fatto quando"):** su un libro multipagina l'utente seleziona un intervallo di pagine nello Studio AI senza aprire popup modali, genera riassunto, mappa concettuale interattiva, mazzo flashcard e mini-quiz con citazioni `[p. X]` cliccabili che portano alla pagina giusta, salva le carte confermate nello Studio FSRS, e i guardrail impediscono sempre l'invio dell'intero libro oltre soglia.

### A. Layout a 3 colonne + Modale ampia «Studio Viewer» stile NotebookLM (`F-100`, `F-107`)
- [ ] Apri un libro multipagina (es. *Introduction to Algorithms*) su PC (`>= 1024 px`):
  - [ ] verifica le **3 colonne affiancate**: **Indice + Ricerca** a sinistra, **Libro** al centro, **Studio AI + Quaderno** snello a destra;
  - [ ] verifica che i pulsanti **Indice**, **Sottolineature e note** e **AI** funzionino come **toggle apri/chiudi** delle rispettive colonne e che il cambio scheda **Studio AI ↔ Quaderno** sia istantaneo senza sfarfallii o ricalcoli;
  - [ ] fai doppio clic su una parola anche vicina al margine destro della riga: la parola viene selezionata senza cambiare pagina; poi fai **1 clic** sul foglio: la selezione e il menu di traduzione scompaiono senza attivare il full screen, mentre un **2° clic** successivo nasconde/mostra le barre;
  - [ ] clicca l'icona ingranaggio **`⚙️`** per aprire il **popup centrato Impostazioni Studio AI** (Modello, Provider, Lingua risposta);
  - [ ] nel **Quaderno** verifica i filtri (`Tutto`, `Sottolineature`, `Carte`, `Note`, `Solo p. X`), le **flashcard salvate del libro** consultabili anche nel lettore e la creazione di una **nota libera legata alla pagina corrente** (`📍 Legata a p. X` con badge cliccabile `p. X ↗`, `F-107`).
- [ ] Apri lo stesso libro su smartphone (`390 px`): verifica che indice, `Aa`, sottolineature e Studio AI restino comodi fogli dal basso (`BottomSheet`) usabili con il pollice (`NF-30`).

### B. Ambito nel Modale di Configurazione e Guardrail contro l'invio dell'intero libro (`F-101`, `NF-46`)
- [ ] Nella scheda **Studio** verifica che in cima ci siano direttamente i **4 generatori** senza specchietti ridondanti dell'ambito; cliccando uno strumento si apre il **modale dedicato di configurazione**:
  - [ ] al primo avvio la **Pagina corrente** è già attiva con conteggio parole e costo stimato;
  - [ ] nel modale puoi passare a `Intervallo` o `Sottolineature` (oppure pre-impostare un capitolo cliccando la scintilla nell'**Indice** a sinistra);
  - [ ] impostando un intervallo superiore a **25 pagine** (es. `Da pag. 1` `A pag. 40`) compare l'avviso rosso di blocco e il tasto `Genera` si disattiva (`NF-46`).

### C. Generazione in Background stile NotebookLM + «Studio Viewer» (`F-102`–`F-106`, `F-46`, `F-05`)
- [ ] Con chiave BYOK attiva, clicca ciascuno dei 4 strumenti (**Riassunto**, **Mappa**, **Mazzo Carte**, **Mettimi alla prova**), scegli le opzioni didattiche (ed eventuale focus su misura) e premi **Genera**:
  - [ ] il modale di configurazione **si chiude subito**, e in **Materiali generati** compare la riga in lavorazione con spinner (non cliccabile finché elabora);
  - [ ] al termine **non si apre alcun popup forzato**: la riga diventa cliccabile con indicatore *Nuovo*; cliccandola si apre la **modale ampia centrata «Studio Viewer»** e un clic su `[p. X]` chiude la vista portando il lettore alla pagina citata (`F-106`).

### D. Separazione `Studio | Tutor | Quaderno`, Composer Tutor e Snipping Tool Matematico/Visivo (`F-107`, `F-108`)
- [ ] Verifica nella colonna destra le **3 tab separate senza duplicazioni**:
  - [ ] **Studio** contiene solo i 4 generatori e i materiali generati (le carte salvate vivono esclusivamente in **Quaderno**, e cliccando **Quaderno** il footer in basso resta immobile senza allungarsi);
  - [ ] nel menu di selezione testo e nei filtri del **Quaderno** tutti i pallini colore sono perfettamente **circolari**.
- [ ] Testa il **Tutor AI**, la **Pillola «Contesto»** e lo **Snipping Tool (`✂️ Ritaglia`)**:
  - [ ] in **Tutor** clicca la pillola **`📍 Pagina X ▾`** in alto: verifica la scelta rapida tra **Pagina corrente**, **Capitolo attuale** (1 clic se presente l'indice), **Intervallo** (`Da pag. … A pag. …`, `+3` / `+5 pag.` e blocco `NF-46` oltre `25` pagine) e **Sottolineature**, oltre all'aggiornamento diretto cliccando `✨` su un capitolo nell'**Indice** a sinistra mentre sei in **Tutor**;
  - [ ] clicca **`✂️`** nella barra superiore (o **`Ritaglia area`** dentro **Tutor**) e traccia un rettangolo su una formula o figura del PDF: al rilascio si apre **Tutor** con la miniatura nitida `[p. X]` e i 3 chip (*Decifra formula passo-passo*, *Spiega figura / grafico*, *Spiega pseudocodice*) **tutti non preselezionati**;
  - [ ] clicca **Decifra formula passo-passo**: il testo entra nell'**input box** (`<textarea>` unificata) senza partire da solo; premi Invio o clicca la **freccia** a destra (che durante la risposta diventa il tasto **Stop `■`**) e verifica che anche formule come `$Q[1 : n]$` e `$Q.\text{size}$` dentro elenchi/grassetti siano tutte renderizzate da `KaTeX` e salvabili nel **Quaderno**.

---

## Fase 10 — Progetti di Studio Multi-Sorgente (`F-110`–`F-116`, `NF-46`, `ADR 0003`)

**Obiettivo ("Fatto quando"):** dalla Libreria l'utente crea un Progetto scegliendo 2+ sorgenti già caricate (libri PDF/EPUB, slide, videolezioni), lavora al centro passando da una fonte all'altra (con 1 solo lettore attivo in memoria) senza mai perdere la conversazione o il Quaderno a destra, interroga il Tutor e i 4 strumenti Studio attraverso tutte le sorgenti spuntate `[✓]` saltando con 1 clic da una citazione `[S2 · Titolo, p. X]` alla pagina esatta dell'altro libro, esporta l'intero progetto in Markdown e ripassa in FSRS tutte le carte del progetto.

### A. Creazione Progetto in Libreria e Selezione Sorgenti (`F-110`)
- [ ] In **Libreria** (`/library`) clicca **Nuovo progetto** (oppure il filtro **Progetti**):
  - [ ] assegna nome, descrizione opzionale e colore identificativo;
  - [ ] cerca o filtra per `#tag` i libri/slide/video già presenti nella tua Libreria, seleziona almeno **2 sorgenti** e premi **Crea progetto**;
  - [ ] verifica che il progetto compaia sia nella barra laterale sinistra (**PROGETTI** su desktop) sia nel filtro **Progetti** della Libreria, mentre aprendo un singolo libro direttamente da Libreria (`/read/:id`) tutto continui a funzionare in modalità libro singolo.

### B. Tavolo di Lettura Multi-Sorgente e Persistenza Colonna Destra (`F-111`)
- [ ] Apri il progetto (`/projects/:projectId`) su PC (`>= 1024 px`):
  - [ ] nell'header superiore clicca sul titolo del progetto per **rinominarlo inline** (stile Google Docs / Word, invio o clic fuori per salvare) e sul **pallino colore** a sinistra del titolo per cambiare colore o descrizione/obiettivo al volo;
  - [ ] a sinistra verifica la scheda **Sorgenti (N)** con la casella **`[✓]`** per includere/escludere ciascuna fonte dal contesto AI e la scheda **Indice** del documento attualmente aperto; cliccando un secondo libro o video nella lista **Sorgenti** il lettore centrale cambia documento ripartendo dalla sua ultima pagina/minutaggio (con 100% di altezza pagina libera, senza tab ridondanti al centro) e **senza smontare né azzerare** la scheda attiva, la chat **Tutor** o il **Quaderno** nella colonna destra;
  - [ ] apri **Gestisci sorgenti** e verifica la possibilità di **caricare al volo un nuovo file** (`Carica file`) o **incollare un link YouTube/media** (`Incolla link`) che finisce sia nella Libreria generale sia già spuntato nel progetto;
  - [ ] nella barra inferiore (`reader-footer`, oltre che in **`⚙️`** accanto a **Quaderno** e in **`Aa`**) verifica i due pulsanti rapidi **Vista impaginata** / **Vista continua verticale** per scorrere verticalmente tutte le pagine di un PDF o EPUB;
  - [ ] su un PDF del progetto verifica che il tasto **`✂️` Ritaglia area** catturi formule/figure mandandole direttamente al **Tutor** condiviso del progetto.
- [ ] Apri lo stesso progetto su smartphone (`390 px`): verifica dal pulsante **Sorgenti / Indice** in alto il cambio fonte rapido e dal pulsante **Sottolineature / AI** l'accesso al Quaderno e allo Studio condivisi (`NF-30`).

### C. Tutor & Studio Multi-Sorgente con Citazioni Cross-Libro (`F-112`, `F-114`, `F-115`, `NF-46`)
- [ ] Con chiave BYOK attiva, apri **Tutor**:
  - [ ] verifica che la pillola contesto sia impostata su **`📍 Sorgenti [✓] (N)`** (con possibilità di restringerla in ogni momento alla sola pagina/capitolo del libro aperto o alle sole note/sottolineature del progetto);
  - [ ] fai una domanda trasversale che coinvolga due libri/slide diversi del progetto: verifica nella risposta le citazioni cliccabili **`[Titolo · p. X ↗]`** e che cliccando una citazione riferita a una fonte diversa da quella aperta il centro **cambi automaticamente libro e salti alla pagina/sezione/minuto citato**!
- [ ] In **Studio** genera un **Riassunto**, una **Mappa**, un **Mazzo Carte** o un **Quiz** sull'ambito **`Sorgenti [✓]`**:
  - [ ] verifica che l'artefatto compaia in **Materiali del progetto** e resti visibile anche cambiando libro al centro;
  - [ ] apri la modale **Studio Viewer**, clicca un badge citazione di un'altra fonte per verificare il salto cross-libro e salva le carte proposte (verificando che ogni carta venga associata automaticamente al documento sorgente citato).

### D. Quaderno Unificato, Export Markdown di Progetto e Ripasso FSRS (`F-113`, `F-116`)
- [ ] Apri **Quaderno** nel progetto:
  - [ ] verifica che mostri insieme sottolineature, flashcard e note di tutte le fonti del progetto (con filtro rapido **Tutte le fonti** / **Solo fonte aperta**), oltre alla possibilità di aggiungere una **Nota generale del progetto**;
  - [ ] clicca una sottolineatura o una carta appartenente a un'altra fonte e verifica che il centro apra quel libro alla posizione esatta;
  - [ ] clicca **Esporta progetto (.md)** in fondo al Quaderno e verifica il file Markdown scaricato diviso per note di progetto, artefatti Studio e sezioni per singola fonte.
- [ ] Vai in **Studio** (`/study`): verifica la riga filtro **Progetti**, seleziona il progetto appena studiato e avvia una sessione di ripasso FSRS limitata alle sole carte delle sue sorgenti (`F-116`).

---

## Percorso «Primo utente» e verifiche pre-beta (P0 — `F-09`, `F-64`, `F-65`, `F-95`, `ADR 0013`)

Da eseguire a mano su un **telefono reale** (`360–390 px`) e su **desktop** in produzione prima di ogni annuncio o invito beta:

- [ ] **Landing mobile (`https://ancora.study` e `/en/`):**
  - [ ] Al primo caricamento il banner cookie resta compatto (`<= 200 px`) con i 3 pulsanti su 1 riga e lascia il pulsante principale **Crea account gratuito** interamente visibile sopra il banner.
  - [ ] Nella demo interattiva (Tab 4 **Ripasso FSRS**), i 4 pulsanti di valutazione compaiono solo dopo **Mostra risposta** e cliccandone uno compare il riscontro immediato.
  - [ ] Su `/privacy` e `/en/privacy` è presente la sezione GitHub con trasferimento extra-UE (DPF/SCC) e link di revoca; dopo il deploy della Home aggiornata, inviare il ping IndexNow (`docs/SEO-LANDING.md`).
- [ ] **Accesso e registrazione (`https://app.ancora.study/register` e `/login`):**
  - [ ] I pulsanti **Continua con Google** e **Continua con GitHub** (con loghi ufficiali) compaiono **sopra** il modulo email/password (`GET /api/v1/system/status` riporta entrambi `true`).
  - [ ] Nuovo utente **GitHub** (con email primaria verificata non `noreply`): completa età `>= 14` anni e termini su `/register/complete-github` → atterra direttamente su `/welcome` già verificato e con crediti AI di prova attivi (`F-190`).
  - [ ] Utente **GitHub** con sola email `@users.noreply.github.com` o primaria non verificata: torna su `/login` con messaggio chiaro (mai JSON) e nessun account creato.
  - [ ] Nuovo utente **email**: dopo *Crea account* atterra su `/welcome` con l'avviso email non verificata e il tasto **Rinvia email** funzionante; riceve l'email reale da Mailgun UE (non in spam) e cliccando il link atterra su `/welcome` o `/library?openAdd=1`.
- [ ] **Primo avvio editoriale e Guida di esempio (`/welcome`, `F-64`, `F-66`, `ADR 0014`):**
  - [ ] Verifica il marchio **Ancora**, il saluto con il tuo nome, il layout a 2 colonne su desktop (`1280 px`) / 1 colonna su telefono (`390 px`), l'anteprima viva del metodo in 3 momenti e (con account verificato e trial attivo) la voce *Crediti AI di prova già attivi*.
  - [ ] Con account verificato, trascina un PDF nella dropzone su desktop o tocca **Scegli un file** (su iPhone Safari / Android Chrome / PWA): la Libreria apre subito il foglio di caricamento mostrando l'avanzamento multipart.
  - [ ] Tocca **Prova la guida di esempio (2 min)** (anche con account non ancora verificato): in `< 2 s` si apre direttamente `/read/:id` sul PDF di 3 pagine con indice capitoli funzionante, seleziona una frase a pag. 1 per sottolinearla in ambra, crea una flashcard e verifica che in Libreria compaia il badge **Esempio** (eliminabile da *Dettagli*).
  - [ ] Su Libreria vuota (dopo *Esplora prima la libreria* o dopo aver eliminato la guida), verifica la presenza del pulsante secondario **Apri la guida di esempio**.
  - [ ] Dopo il completamento o *Esplora prima la libreria*, riaprendo `/` il primo avvio non ricompare (`F-62`).
- [ ] **Libreria: copertina → lettore e pulsante «Dettagli» (`F-65`):**
  - [ ] Toccando la copertina di un PDF pronto si apre direttamente il lettore (`/read/:id`) in 1 tocco.
  - [ ] Toccando **Dettagli** sulla card (sia in griglia sia in lista) si apre la scheda metadati/OCR/tag (`/documents/:id`).
  - [ ] Un documento ancora *In elaborazione* o *Fallito* apre ancora la scheda al clic sulla copertina.
- [ ] **Verifiche operative VPS e Funnel `/admin` (P0 #4 e #5, `F-95`):**
  - [ ] **Mailgun UE:** email di verifica e reset password consegnate in posta in arrivo con SPF/DKIM/DMARC validi.
  - [ ] **Web Push VAPID (`F-56`):** chiavi configurate in `infra/.env`, promemoria abilitato su PWA e notifica di prova ricevuta.
  - [ ] **Funnel `/admin`:** crea almeno 1 sottolineatura, 1 flashcard e 1 ripasso con un account di prova non admin; apri `/admin` e verifica la card **Funnel di attivazione (ultimi 30 giorni)** con i 6 passi, la quota di attivazione a 48 ore e la retention a 7 giorni su coorti mature (zero email o ID esposti).
