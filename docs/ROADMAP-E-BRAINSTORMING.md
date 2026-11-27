# Ancora — Stato del Progetto, Roadmap Post-MVP e Brainstorming Creativo

Ultimo aggiornamento: novembre 2026 · Ramo di riferimento: `master`

Questo documento raccoglie la fotografia aggiornata di **Ancora** (`ancora.study`), le prossime fasi strutturali previste dopo l'MVP (allineate a [SPEC.md](SPEC.md) e alla [Landing Page](../landing/src/i18n/landingCopy.mjs)) e il brainstorming di funzionalità creative distintive, così da valutare e scegliere con calma le priorità future.

---

## 1. Dove siamo oggi (Stato dell'arte)

### 1.1 Fasi completate (`Fasi 0 → 12`)

Tutte le 9 fasi dell'MVP originario più 4 fasi di evoluzione prodotto sono completate, verificate in CI e pronte per il rilascio:

| Fase | Ambito | Stato |
| --- | --- | --- |
| **Fase 0** | Monorepo, Docker Compose, Postgres 17 + `pgvector`, Garage S3, CI, design system `Carta e inchiostro` | Completata (`v0.1.0`) |
| **Fase 1** | Account, verifica email Mailgun UE, Google OAuth, export GDPR ZIP, eliminazione e pulizia inattivi | Completata (`v0.2.0`) |
| **Fase 2** | Libreria, upload multipart S3 resumable, worker (`Tika`, `qpdf`, `Pandoc`), metadati, copertine e `#tag` | Completata (`v0.3.0`) |
| **Fase 3** | Lettori `PDF.js` (range request + scorrimento virtualizzato) e `foliate-js` (EPUB/ebook), sync posizione | Completata (`v0.4.0`) |
| **Fase 4** | Sottolineature a 4 colori (CFI / W3C `TextQuoteSelector`), note, ricerca globale, coda offline `IndexedDB` | Completata (`v0.5.0`) |
| **Fase 5** | AI BYOK cifrata `AES-256-GCM` (OpenRouter, OpenAI, Anthropic), streaming SSE con Stop, Traduci + LibreTranslate | Completata (`v0.6.0`) |
| **Fase 6** | Flashcard D/R e Cloze ancorate alla fonte, algoritmo `java-fsrs`, promemoria Web Push VAPID ed email | Completata (`v0.7.0`) |
| **Fase 7** | Video YouTube e caricamento audio/video (`ffmpeg` Opus + 480p), trascrizione sincronizzata (`gpt-transcribe` / `.srt` / `.vtt`) | Completata (`v0.8.0`) |
| **Fase 8** | PWA installabile, Share Target Android, onboarding, segnalazioni, pannello `/admin`, backup Restic, manuale VPS | Completata (`v0.9.0` — MVP) |
| **Fase 9** | Workspace desktop a 3 colonne (`Studio \| Tutor \| Quaderno`), Studio AI in background (Riassunto, Mappa, Carte, Quiz), Snipping Tool matematico `✂️` (Vision + `KaTeX`) e pillola `📍 Contesto` ([ADR 0002](adr/0002-lettore-tre-colonne-e-studio-ai.md)) | Completata (`v0.10.0`) |
| **Fase 10** | **Progetti di Studio Multi-Sorgente** (`/projects/:projectId`), chunking `document_chunks`, salto incrociato `[Fonte · p. X ↗]`, upload al volo e ripasso FSRS per progetto ([ADR 0003](adr/0003-progetti-multi-sorgente-e-workspace-condiviso.md)) | Completata |
| **Fase 11** | **Landing Page pubblica** statica IT/EN (`ancora.study` / `www.ancora.study`), mockup interattivo dal vivo, banner cookie conforme alle Linee Guida del Garante Privacy e separazione da `app.ancora.study` | Completata |
| **Fase 12** | **OCR per PDF scansionati & Export Anki (`.apkg` / `.tsv`)**: rilevamento scansioni, `ocrmypdf` + Tesseract (`ita+eng`, `fra`, `deu`, `spa`) nel worker protetto `NF-45`, rigenerazione `document_chunks`, esportazione Anki per libro, `#tag`, Progetto e libreria ([ADR 0004](adr/0004-ocr-pdf-scansionati-e-export-anki.md)) | Completata |

### 1.2 Salute ingegneristica e architettura live

- **Domini separati in produzione:**
  - `https://ancora.study` → Landing SEO statica IT/EN (zero Service Worker, JS `~2,5 KB` gzip).
  - `https://app.ancora.study` → Web App PWA + API REST + streaming SSE (`ANCORA_SESSION` isolato).
  - `https://files.ancora.study` → Storage S3 Garage con URL firmati brevi e `Range` request.
- **Suite automatica verde:** `127` test backend (JUnit 5 + Testcontainers), `54` test unitari frontend (Vitest), `30` test E2E Playwright (`390 px` e `1280 px`, `Slow 3G`, `0` violazioni `axe-core` WCAG 2.1 AA), bundle iniziale app `~172 KB` gzip (`<= 200 KB`, `NF-20`).

### 1.3 Ultimi ritocchi operativi post-avvio sulla VPS

Prima o durante l'uso quotidiano in produzione ([MANUALE-VPS.md](MANUALE-VPS.md)):

- [ ] Verificare ricezione email reali da Mailgun UE (verifica indirizzo / reset password) e record DNS (`SPF`, `DKIM`, `DMARC`).
- [ ] Promuovere il proprio account principale a `role = 'admin', plan = 'pro'` (`Cap. 6.4` del manuale).
- [ ] *(Opzionale subito)* Creare `infra/scripts/import-folder.py` (solo libreria standard Python 3, con gestione CSRF/sessione, multipart S3 resumable e rispetto `429 Retry-After`) per importare in blocco i PDF già presenti sulla VPS.
- [ ] Configurare quando desiderato i servizi opzionali: Google OAuth (`Cap. 3.4`), chiavi Web Push VAPID (`Cap. 4.2`) e backup giornalieri cifrati Restic (`Cap. 9`).
- [ ] Inserire i dati completi del *Titolare del trattamento* in `landing/src/i18n/legalCopy.mjs` prima dell'apertura pubblica.

---

## 2. Bussola di prodotto per le prossime scelte

Qualsiasi nuova fase dovrebbe rispettare i 5 pilastri che distinguono Ancora da ChatGPT, NotebookLM e Readwise:

1. **Il libro (o la lezione) resta sempre al centro:** l'AI affianca la fonte primaria, non la sostituisce con una chat separata.
2. **Zero scatole nere:** ogni sintesi, risposta o carta cita la pagina `[p. X]` o il minuto `[mm:ss]` verificabile con un clic, rispettando il tetto di sicurezza `NF-46` (`<= 15.000` parole).
3. **Studio attivo invece di lettura passiva:** favorire il richiamo attivo (*active recall*, FSRS, autovalutazione) rispetto alla generazione infinita di riassunti passivi.
4. **Leggerezza e sostenibilità sulla VPS (`NF-20`, `NF-45`):** mantenere il bundle iniziale `<= 200 KB` gzip e proteggere CPU/RAM della VPS (`6 core`, `12 GB RAM`) eseguendo eventuali job pesanti in coda a bassa priorità nel `backend-worker`.
5. **Portabilità e rispetto dell'utente:** nessun lock-in sui dati (export Markdown, CSV/Anki, ZIP GDPR) e nessun dark pattern o gamification ansiogena.

---

## 3. Fasi successive "strutturali" (Roadmap Post-MVP)

Queste fasi completano il percorso delineato in [SPEC.md § Dopo l'MVP](SPEC.md) e ciò che è anticipato come *«In arrivo»* sulla landing page.

### Fase 12 — OCR per PDF scansionati, Export Anki (`.apkg`) e Import massivo

- **Problema reale:** in ambito universitario e professionale molte dispense, fotocopie o testi storici sono PDF scansionati (sole immagini senza testo selezionabile). Oggi non si possono sottolineare col testo né inviare come testo al Tutor.
- **Cosa include:**
  1. Integrazione di `ocrmypdf` (`Tesseract` `ita+eng`, più lingue principali) nel container `backend-worker`, eseguito automaticamente (o su richiesta) quando `PDFBox` rileva pagine prive di livello testuale, con concorrenza limitata come `ffmpeg` (`NF-45`).
  2. Rigenerazione automatica di `document_chunks` al termine dell'OCR per abilitare ricerca full-text, sottolineature e Studio AI.
  3. **Esportazione verso Anki** (pacchetto `.apkg` o formato TSV pronto per Anki Desktop / AnkiDroid con tag, fonte e citazione pagina) per libro, `#tag` o Progetto.
  4. Script CLI ufficiale `infra/scripts/import-folder.py` documentato nel manuale per importare intere cartelle da VPS o PC.
- **Complessità:** Media · **Impatto VPS:** Medio su CPU durante l'OCR (gestito in coda worker a bassa priorità).

### Fase 13 — Ricerca Semantica Ibrida (`pgvector` + `tsvector`) e Studio per `#tag`

- **Problema reale:** oggi `ProjectRetrievalService` e la pagina *Cerca* usano l'ottimo indice full-text per lingua di PostgreSQL (`tsvector`), ma se uno studente cerca *"teorema di convergenza"* e il docente sulle slide ha scritto *"stabilità asintotica"*, la sola corrispondenza lessicale può mancare il collegamento.
- **Cosa include:**
  1. Colonna vettoriale su `document_chunks` sfruttando `pgvector` (già attivo su PostgreSQL 17 nello stack) con fusione ibrida *Reciprocal Rank Fusion* (`BM25/tsvector` + similarità coseno).
  2. Generazione embedding opzionale (via chiave BYOK/OpenRouter economica o modello multilingue leggero) senza mai bloccare l'apertura immediata del libro.
  3. Estensione del retrieval trasversale anche per **`#tag`** dalla Libreria/Cerca (come previsto in `SPEC.md`), oltre ai Progetti espliciti.
- **Complessità:** Media · **Impatto VPS:** Basso (indici HNSW in Postgres molto compatti per volumi testuali).

### Fase 14 — Offline Completo dei Contenuti ("Scarica sul dispositivo") & Sintesi Vocale (TTS)

- **Problema reale:** oggi offline funzionano annotazioni, note e sessioni di ripasso FSRS (`IndexedDB`), ma per aprire un PDF o ascoltare una lezione in treno/aereo serve rete per le `Range` request su Garage S3.
- **Cosa include:**
  1. Pulsante **«Rendi disponibile offline»** su singoli libri, EPUB o tracce audio Opus, salvati in `Cache Storage` / `Origin Private File System (OPFS)` con indicatore dello spazio occupato sul telefono/tablet e rimozione in un tocco.
  2. **Sintesi vocale (TTS) sincronizzata** nei lettori ebook e PDF: lettura ad alta voce paragrafo per paragrafo con evidenziazione della frase attiva, controllo velocità (`0.8x–2x`) e possibilità di usare le voci neurali di sistema/browser a costo zero (o provider AI opzionale).
- **Complessità:** Media-Alta (gestione quote storage mobile iOS/Safari) · **Impatto VPS:** Nullo (tutto lato client).

### Fase 15 — Piano Pro chiavi-in-mano (Pagamenti Merchant of Record + Crediti AI inclusi) ✅ Completata

- **Stato (26 novembre 2026):** implementata secondo [`docs/pro.md`](pro.md) e [ADR 0005](adr/0005-piano-pro-paddle-e-portafoglio-ai.md): Paddle Billing v2 (con provider `mock` locale e `disabled`), Pro Mensile `7,90 €`, Pro Annuale `59 €`, Pass Sessione d'Esame `19 €`/90 giorni senza rinnovo, quote `30 GB`/`50 GB`, Portafoglio AI incluso con prenotazioni atomiche e piena coesistenza BYOK, grant Admin con audit. Configurazione in [MANUALE-VPS.md cap. 13](MANUALE-VPS.md). Resta da fare lato business: verifica fiscale col commercialista e attivazione dell'account Paddle live.
- **Problema reale:** gli utenti meno tecnici vogliono iniziare subito con più spazio cloud (`30 GB` documenti / `50 GB` video) e usare Studio AI / trascrizioni senza doversi registrare su OpenRouter o OpenAI per creare chiavi API.
- **Cosa include:**
  1. Integrazione con un **Merchant of Record** (es. *Paddle* o *Lemon Squeezy*, che incassano e versano autonomamente l'IVA nei vari paesi UE ed emettono fattura/ricevuta), previa verifica fiscale col commercialista.
  2. Webhook firmati per attivazione/rinnovo/downgrade automatico del piano (`free` ↔ `pro`, piani Mensile, Annuale, Studenti, Fondatori) senza mai bloccare l'esportazione dei dati in caso di ritorno a `Free`.
  3. **Portafoglio AI mensile incluso nel Pro** (chiave master lato server con budget mensile in euro/token calcolato su `ai_requests`, `F-47`), mantenendo sempre compatibile anche il BYOK personale per chi supera la soglia o preferisce modelli specifici.
- **Complessità:** Media lato codice, richiede adempimenti fiscali/legali preliminari · **Impatto VPS:** Nullo.

---

## 4. Brainstorming Creativo — Funzionalità distintive "Stile Ancora"

Idee progettate per rendere Ancora memorabile e radicalmente diversa dai soliti "chatta col PDF", puntando sul **vero metodo di studio** (specialmente universitario, STEM, giuridico/umanistico e concorsuale).

### Idea C1 — 🎙️ Simulatore d'Esame Orale (*Modalità Interrogazione Socratica*)

- **Perché spacca:** quasi tutte le app internazionali nascono attorno ai test a crocette americani, mentre in Italia (università, maturità, abilitazioni, concorsi) lo scoglio decisivo è **l'esame orale**: saper collegare gli argomenti ed esporli con proprietà di linguaggio.
- **Come funziona in Ancora:**
  - Dentro un libro o un Progetto premi **«Simula interrogazione»** (scegliendo capitolo/fonti e rigore: *Ripasso morbido* vs *Commissione d'esame*).
  - Il Tutor ti pone una domanda aperta iniziale e poi **2 domande di incalzo socratico** (*«Sotto quale ipotesi vale questo teorema?»*, *«Come si collega a quanto visto a lezione?»*), a cui rispondi scrivendo o dettando al microfono.
  - Al termine ricevi una scheda di valutazione chiara (**Completezza**, **Lessico tecnico**, **Collegamenti**), l'elenco dei punti chiave che hai dimenticato con **apertura automatica al centro della pagina esatta `[Manuale, p. 142 ↗]`** e un pulsante *«Genera flashcard sulle mie lacune»*.
- **Sforzo tecnico:** Basso-Medio (sfrutta l'infrastruttura `ProjectRetrievalService` + Tutor + citazioni incrociate già esistenti!).

### Idea C2 — 🧠 Metodo Feynman Inverso (*«Spiegalo tu al libro»*)

- **Perché spacca:** ribalta il vizio più pericoloso dell'AI nello studio (leggere riassunti fatti dalla macchina illudendosi di aver capito).
- **Come funziona in Ancora:**
  - Finito un paragrafo o capitolo, premi **«Verifica Feynman»**: la colonna centrale oscura/sfuma temporaneamente il testo del libro per non farti sbirciare.
  - Scrivi (o detti) in 5–8 righe con parole tue cosa hai appena studiato, come se lo spiegassi a un compagno di corso.
  - L'AI confronta la tua spiegazione esclusivamente col testo reale del range appena letto e restituisce un riscontro a semaforo:
    - ✅ **Concetti centrati**
    - ⚠️ **Imprecisioni o ambiguità terminologiche**
    - ❌ **Passaggi chiave omessi** (ciascuno con link `[p. X ↗]` che riapre e illumina il punto sul libro).
- **Sforzo tecnico:** Basso-Medio (nuovo strumento didattico nello Studio AI / Tutor, zero dipendenze pesanti).

### Idea C3 — ⚖️ «Professore vs Manuale» (*Confronto automatico multi-sorgente*)

- **Perché spacca:** chiunque prepari un esame con *Manuale ufficiale + Slide + Sbobine/Video delle lezioni* perde ore a capire dove il professore ha cambiato notazione, saltato una dimostrazione o aggiunto un argomento che sul libro non c'è (e che puntualmente chiede all'esame).
- **Come funziona in Ancora:**
  - Nei **Progetti di Studio** (`/projects/:projectId`), un generatore dedicato **«Confronta le fonti»** su un argomento o modulo produce una vista strutturata a tre blocchi:
    1. **Punti concordi** (con doppia citazione `[Manuale, p. 88]` ↔ `[Lezione 04 · 31:20]`);
    2. **Differenze di approccio, formule o definizioni** tra docente e libro;
    3. **Esclusive della lezione / Esclusive del manuale** (ciò che compare solo in una fonte).
- **Sforzo tecnico:** Basso-Medio (estende `StudioAiService` + `ProjectRetrievalService` già pronti in Fase 10).

### Idea C4 — 🗺️ Termometro di Padronanza sull'Indice del Libro (*Metacognizione calma*)

- **Perché spacca:** unisce visivamente **lettura** e **memoria a lungo termine** senza punteggi infantili o "streak" che mettono ansia.
- **Come funziona in Ancora:**
  - Ogni flashcard e ogni Mini-Quiz in Ancora conosce già la pagina/sezione di origine (`locator`) e i parametri matematici FSRS (`stability`, `difficulty`, probabilità attuale di ricordo `retrievability`).
  - Incrociando questi dati con gli intervalli di pagine dell'Indice nella colonna sinistra, accanto a ogni capitolo compare un indicatore discreto a inchiostro/ambra: a pochi giorni dall'esame vedi subito quali capitoli padroneggi stabilmente e quali stanno "sbiadendo" e meritano una sessione mirata.
- **Sforzo tecnico:** Basso (puro calcolo deterministico su dati FSRS e `toc` già presenti, costo AI zero!).

### Idea C5 — 📐 Correzione Socratica dello Svolgimento su Carta (*STEM & Esercizi*)

- **Perché spacca:** per Analisi, Fisica, Algoritmi, Chimica o Statistica gli esercizi si fanno ancora con carta e penna (o pennino su iPad), e farsi dare subito la soluzione completa dall'AI non insegna a risolvere il prossimo esercizio.
- **Come funziona in Ancora:**
  - Ritagli col `✂️` il testo dell'esercizio dal PDF aperto al centro, lo svolgi sul tuo foglio, carichi/scatti la foto del tuo svolgimento nel Tutor (anche da smartphone inquadrando il quaderno).
  - In modalità **«Controlla i miei passaggi (senza spoiler)»**, il Tutor legge sia la traccia sia la tua scrittura matematica e **ti segnala solo la riga esatta in cui compare il primo errore concettuale o di calcolo**, rimandandoti al teorema del manuale `[p. X ↗]` per fartelo correggere da solo (sbloccando la soluzione completa solo se la chiedi).
- **Sforzo tecnico:** Basso-Medio (estende il supporto multimodale Vision + `KaTeX` già introdotto in Fase 9.2).

### Idea C6 — 🎧 Ripasso Audio Attivo «A mani libere» (*Passeggiata pre-esame*)

- **Perché spacca:** trasforma i tempi morti (camminata, mezzi pubblici, palestra) in richiamo attivo vero, invece di un podcast passivo generico.
- **Come funziona in Ancora:**
  - Generi una sessione vocale breve (5–10 minuti) costruita **esclusivamente** sulle tue sottolineature importanti e sulle carte FSRS in scadenza o segnate *Difficile / Di nuovo*.
  - La traccia alterna: *Domanda letta ad alta voce* → **pausa silenziosa configurabile (es. 4–6 secondi)** per rispondere a mente o a bassa voce → *Risposta sintetica con citazione del capitolo*.
- **Sforzo tecnico:** Medio (si combina naturalmente con la Fase 14 quando introduciamo il motore TTS).

---

## 5. Matrice rapida per decidere con calma

| Proposta | Tipo | Valore per chi studia | Costo / Sforzo tecnico | Dipendenze |
| --- | --- | --- | --- | --- |
| **Script `import-folder.py` + setup finale VPS** | Operativo | Immediato (usi subito i tuoi PDF) | Molto basso (~1 ora) | Nessuna |
| **Idea C1 — Simulatore d'Esame Orale** | Creativa | Altissimo e unico in Italia | Basso-Medio | Già tutto pronto (Fase 9–10) |
| **Idea C2 — Metodo Feynman Inverso** | Creativa | Alto (vero studio attivo) | Basso-Medio | Già tutto pronto (Fase 9) |
| **Idea C3 — Professore vs Manuale** | Creativa | Altissimo sui Progetti d'esame | Basso-Medio | Già tutto pronto (Fase 10) |
| **Idea C4 — Padronanza sull'Indice** | Creativa | Medio-Alto (costo API `0 €`) | Basso | FSRS + Indice già pronti |
| **Idea C5 — Correzione svolgimento su carta** | Creativa | Alto per materie STEM | Basso-Medio | Vision + `KaTeX` già pronti |
| **Fase 12 — OCR PDF scansionati + Export Anki** | Strutturale | Altissimo su dispense vecchie | Medio | `Tesseract` / `ocrmypdf` nel worker |
| **Fase 13 — Ricerca Semantica `pgvector` + `#tag`** | Strutturale | Alto su librerie grandi | Medio | `pgvector` già installato in DB |
| **Fase 14 — Offline completo libri + TTS** | Strutturale | Alto in mobilità + sblocca **C6** | Medio-Alto | Cache OPFS / Web Speech |
| **Fase 15 — Piano Pro (Pagamenti + AI inclusa)** ✅ | Business | Monetizzazione & utenti non-BYOK | Completata (resta la parte fiscale) | Paddle Billing v2 scelto (ADR 0005) |

---

## 6. Appunti personali e prossime decisioni

*(Spazio libero per segnare cosa provare o approvare dopo qualche giorno di utilizzo reale sulla VPS)*

- [ ] **Priorità immediata selezionata:** `________________________________________`
- [ ] **Prima funzione creativa da prototipare:** `_________________________________`
- [ ] **Note dai test sui miei PDF reali:**
  - `...`
