# Ancora — Stato del Progetto, Roadmap Post-MVP e Brainstorming Creativo

Ultimo aggiornamento: dicembre 2026 · Ramo di riferimento: `master`

Questo documento raccoglie la fotografia aggiornata di **Ancora** (`ancora.study`), le prossime fasi strutturali previste dopo l'MVP (allineate a [SPEC.md](SPEC.md) e alla [Landing Page](../landing/src/i18n/landingCopy.mjs)) e il brainstorming di funzionalità creative distintive, così da valutare e scegliere con calma le priorità future.

---

## 1. Dove siamo oggi (Stato dell'arte)

### 1.1 Fasi completate

Tutte le 9 fasi dell'MVP originario e le successive fasi di evoluzione completate, verificate in CI e pronte per il rilascio:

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
| **Fase 14A** | **Offline completo dei contenuti ("Scarica sul dispositivo")**: download esplicito di PDF, ebook e audio/video caricati in OPFS / IndexedDB a blocchi da 2 MB, avvio a freddo senza rete (sessione 30 gg), ripasso FSRS offline completo oltre 200 elementi ([docs/fase-14a.md](fase-14a.md), [ADR 0006](adr/0006-offline-completo-contenuti.md)) | Completata |
| **Fase 15** | **Piano Pro chiavi-in-mano (Paddle Billing v2 + Portafoglio AI incluso)**: Pro Mensile/Annuale e Pass Sessione d'Esame 90 gg, quote `30 GB`/`50 GB`, crediti AI e trascrizioni inclusi in coesistenza con BYOK, grant Admin con audit ([docs/pro.md](pro.md), [ADR 0005](adr/0005-piano-pro-paddle-e-portafoglio-ai.md)) | Completata |
| **Fase 16** | **Modalità Esame (Pro / Pass Sessione, include Idea C4)**: data d'esame su Progetto di Studio, conto alla rovescia e fasi (`READING`/`REVIEW_ONLY`/`EXAM_DAY`/`PAST`), piano giornaliero deterministico per sorgente, padronanza prevista FSRS a giorni frazionari con termometro sull'Indice PDF/ebook, ripasso anticipato «verso l'esame» con tetto 20/giorno in lettura e zero lock-in al downgrade ([docs/fase-16.md](fase-16.md), [ADR 0007](adr/0007-modalita-esame-pro.md)) | Completata |
| **Fase 17** | **Metodo Feynman Inverso («Spiegalo tu al libro», Idea C2)**: velo anti-sbirciata opaco sul lettore (con pausa audio/video e toggle gemello su mobile/desktop), valutazione AI a semaforo ancorata al testo (`<= 15.000` parole, singola fonte e Progetti multi-sorgente), citazioni cliccabili con spotlight, persistenza in `study_artifacts` con export GDPR e pulsante «Genera flashcard sulle lacune» ([docs/fase-17.md](fase-17.md), [ADR 0008](adr/0008-metodo-feynman-inverso.md)) | Completata |
| **Fase 18** | **Importazione Playlist YouTube & Sottotitoli Multipli nei Progetti di Studio**: anteprima e import selettivo di playlist YouTube pubbliche o non in lista (`F-180`, soglia conferma `> 15`, tetto `100` per import / `200` sorgenti per progetto, cache 5 min), raggruppamento `grouped_in_project` nella vista Libreria con foglio rapido episodi (`F-181`), abbinamento multiplo `.srt`/`.vtt` a 3 livelli senza scraping né costi AI (`F-182`), protezione Studio AI/Tutor per lezioni senza trascrizione e retrieval cross-sorgente senza N+1 (`F-183`), rimozione opzionale dei soli video raggruppati senza dati di studio all'eliminazione del progetto (`F-184`, [docs/fase-18.md](fase-18.md), [ADR 0009](adr/0009-import-playlist-youtube-e-sottotitoli.md)) | Completata |
| **Fase 19** | **Crediti AI di prova una tantum con tetti anti-abuso**: wallet gratuito per account Free verificati senza chiave BYOK (`0,15 $`, whitelist modelli leggeri, tetti giornalieri/globali UTC, anti-ricreazione HMAC-SHA256, kill-switch fail-closed, osservabilità `/admin`, `F-190`–`F-193`, [docs/crediti-ai-prova.md](crediti-ai-prova.md), [ADR 0010](adr/0010-crediti-ai-di-prova.md)) | Completata |
| **Refinement UX & YouTube PWA** | **Retry sottotitoli YouTube on-demand/batch, player PWA mobile & UX lettore 100+ fonti**: fallback `.sbv`, player resiliente PWA ([ADR 0011](adr/0011-retry-sottotitoli-youtube-e-player-pwa.md)); toggle batch AI 100+ fonti, riassunto/ricerca video completi, ancoraggio note AI, Quaderno a 2 righe, ingresso unico Esame nell'header e barra controlli YouTube su 1 riga ([ADR 0012](adr/0012-ottimizzazione-ux-lettore-progetti-video-quaderno.md)) | Completata |
| **P0 Beta chiusa** | **Primi 30 secondi, OAuth Google + GitHub, Onboarding operativo, Copertina → Lettore, Funnel `/admin` e Landing mobile**: pulsanti Google + GitHub PKCE in cima a `/login`/`/register` (`F-09`), onboarding agganciato alla registrazione con selettore file reale (`F-64`), copertina pronta → lettore + «Dettagli» (`F-65`), funnel di attivazione 30 gg / 48h / 7g su coorti mature in `/admin` (`F-95`), banner cookie mobile `<= 200 px` e demo FSRS interattiva, `en.json` lazy (`NF-20` `178,1 KB` gzip) ([docs/p0-beta-chiusa.md](p0-beta-chiusa.md), [ADR 0013](adr/0013-p0-beta-chiusa.md)) | Completata |
| **Benvenuto editoriale & Guida di esempio** | **Onboarding editoriale in 1 schermata e PDF interattivo pronto subito (`F-64`, `F-66`, `F-95`)**: `/welcome` con marchio Ancora, saluto personale, drag & drop + selettore file, anteprima viva in 3 momenti e badge crediti AI di prova; `POST /api/v1/documents/sample` idempotente (PDF nativo 3 pagine IT/EN con indice capitoli, `document_chunks`, copertina WebP, ripristino post-inattività `F-08` e guardie OCR/takedown); badge «Esempio» in Libreria, CTA nello stato vuoto e sezione separata «Percorso guida di esempio» in `/admin` ([docs/onboarding-editorial-sample.md](onboarding-editorial-sample.md), [ADR 0014](adr/0014-onboarding-editoriale-documento-esempio.md)) | Completata |

### 1.2 Salute ingegneristica e architettura live

- **Domini separati in produzione:**
  - `https://ancora.study` → Landing SEO statica IT/EN (zero Service Worker, JS `~2,4 KB` gzip).
  - `https://app.ancora.study` → Web App PWA + API REST + streaming SSE (`ANCORA_SESSION` isolato).
  - `https://files.ancora.study` → Storage S3 Garage con URL firmati brevi e `Range` request.
- **Suite automatica verde:** `183` test backend (`182` eseguiti + `1` skipped opzionale, JUnit 5 + Testcontainers, JaCoCo `85,20%`), `116` test unitari frontend (Vitest, copertura `72,78%`), `50` test E2E Playwright (`390 px` e `1280 px`, `Slow 3G`, `0` violazioni `axe-core` WCAG 2.1 AA), bundle iniziale app `197,2 KB` gzip (misurato il 04/12; limite `<= 200 KB`, `NF-20`).

### 1.3 Ultimi ritocchi operativi post-avvio sulla VPS

Prima o durante l'uso quotidiano in produzione ([MANUALE-VPS.md](MANUALE-VPS.md)):

- [ ] Verificare ricezione email reali da Mailgun UE (verifica indirizzo / reset password) e record DNS (`SPF`, `DKIM`, `DMARC`).
- [ ] Promuovere il proprio account principale a `role = 'admin', plan = 'pro'` (`Cap. 6.4` del manuale).
- [ ] Configurare quando desiderato i servizi opzionali: Google OAuth (`Cap. 3.4`), chiavi Web Push VAPID (`Cap. 4.2`) e backup giornalieri cifrati Restic (`Cap. 9`).
- [x] Inseriti i dati del *Titolare del trattamento* (Marco Rocci, Italia, `info@ancora.study` / `privacy@ancora.study`) in `landing/src/i18n/legalCopy.mjs` *(P.IVA, sede legale ed eventuale PEC da aggiungere all'attivazione commerciale/Paddle live)*.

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

### Fase 12 — OCR per PDF scansionati ed Export Anki (`.apkg`)

- **Problema reale:** in ambito universitario e professionale molte dispense, fotocopie o testi storici sono PDF scansionati (sole immagini senza testo selezionabile). Oggi non si possono sottolineare col testo né inviare come testo al Tutor.
- **Cosa include:**
  1. Integrazione di `ocrmypdf` (`Tesseract` `ita+eng`, più lingue principali) nel container `backend-worker`, eseguito automaticamente (o su richiesta) quando `PDFBox` rileva pagine prive di livello testuale, con concorrenza limitata come `ffmpeg` (`NF-45`).
  2. Rigenerazione automatica di `document_chunks` al termine dell'OCR per abilitare ricerca full-text, sottolineature e Studio AI.
  3. **Esportazione verso Anki** (pacchetto `.apkg` o formato TSV pronto per Anki Desktop / AnkiDroid con tag, fonte e citazione pagina) per libro, `#tag` o Progetto.
- **Complessità:** Media · **Impatto VPS:** Medio su CPU durante l'OCR (gestito in coda worker a bassa priorità).

### Fase 13 — Ricerca Semantica Ibrida (`pgvector` + `tsvector`) e Studio per `#tag`

- **Problema reale:** oggi `ProjectRetrievalService` e la pagina *Cerca* usano l'ottimo indice full-text per lingua di PostgreSQL (`tsvector`), ma se uno studente cerca *"teorema di convergenza"* e il docente sulle slide ha scritto *"stabilità asintotica"*, la sola corrispondenza lessicale può mancare il collegamento.
- **Cosa include:**
  1. Colonna vettoriale su `document_chunks` sfruttando `pgvector` (già attivo su PostgreSQL 17 nello stack) con fusione ibrida *Reciprocal Rank Fusion* (`BM25/tsvector` + similarità coseno).
  2. Generazione embedding opzionale (via chiave BYOK/OpenRouter economica o modello multilingue leggero) senza mai bloccare l'apertura immediata del libro.
  3. Estensione del retrieval trasversale anche per **`#tag`** dalla Libreria/Cerca (come previsto in `SPEC.md`), oltre ai Progetti espliciti.
- **Complessità:** Media · **Impatto VPS:** Basso (indici HNSW in Postgres molto compatti per volumi testuali).

### Fase 14 — Offline Completo dei Contenuti ("Scarica sul dispositivo") & Sintesi Vocale (TTS)

- **Fase 14A — Offline completo dei contenuti ✅ Completata (28 novembre 2026):** implementata secondo [`docs/fase-14a.md`](fase-14a.md) e [ADR 0006](adr/0006-offline-completo-contenuti.md) (`F-140`–`F-144`): download esplicito di PDF, ebook (tutti i formati) e audio Opus / video 480p con trascrizione e capitoli (escluso YouTube `F-70`), storage duale OPFS + ripiego IndexedDB a blocchi da 2 MB, controllo ETag/integrità e rinnovo URL firmati, avvio a freddo senza rete con sessione offline fail-closed (30 gg), lettura a blocchi locali (`LocalBlobPdfRangeTransport` / `BlobReader`), ripasso FSRS offline con correzione della paginazione `/api/v1/sync` oltre 200 elementi, e gestione spazio in Profilo.
- **Fase 14B — TTS con Web Speech API: accantonata (29 novembre 2026):**
  - Scartata dopo valutazione tecnica per limiti strutturali della Web Speech API: la qualità delle voci italiane varia molto da browser a browser (Edge e Chrome hanno voci buone ma solo online; Windows, Firefox e Linux offrono voci robotiche, quindi «voci neurali anche offline» è vero solo in parte), su iPhone — e di solito su Android — la lettura si interrompe a schermo spento o con l'app in secondo piano, l'evento `onboundary` è inaffidabile (evidenziazione possibile solo a livello di frase e non di parola), su Android `pause()` di fatto ferma la lettura, e il testo grezzo dei PDF (intestazioni, numeri di pagina, sillabazione, formule) viene letto male.
- **Fase 14C — Sintesi vocale neurale lato server (idea, da valutare):**
  - Generazione lato server con motore open source (**Kokoro**, Apache-2.0 con voci italiane, o **Piper**) eseguito come job a bassa priorità nel `backend-worker` (`NF-45`).
  - Produce file audio Opus veri, ascoltabili a schermo spento (`<audio>` + Media Session), scaricabili offline tramite il meccanismo della Fase 14A e riusabili per l'idea **C6** (ripasso audio a mani libere).
  - **Costo e accesso:** consumo CPU sulla VPS; eventualmente riservata al Piano Pro / Pass Sessione.
  - **Complessità:** Media-Alta · **Impatto VPS:** Medio (gestito in coda worker a bassa priorità).

### Fase 15 — Piano Pro chiavi-in-mano (Pagamenti Merchant of Record + Crediti AI inclusi) ✅ Completata

- **Stato (26 novembre 2026):** implementata secondo [`docs/pro.md`](pro.md) e [ADR 0005](adr/0005-piano-pro-paddle-e-portafoglio-ai.md): Paddle Billing v2 (con provider `mock` locale e `disabled`), Pro Mensile `7,90 €`, Pro Annuale `59 €`, Pass Sessione d'Esame `19 €`/90 giorni senza rinnovo, quote `30 GB`/`50 GB`, Portafoglio AI incluso con prenotazioni atomiche e piena coesistenza BYOK, grant Admin con audit. Configurazione in [MANUALE-VPS.md cap. 13](MANUALE-VPS.md). Resta da fare lato business: verifica fiscale col commercialista e attivazione dell'account Paddle live.
- **Problema reale:** gli utenti meno tecnici vogliono iniziare subito con più spazio cloud (`30 GB` documenti / `50 GB` video) e usare Studio AI / trascrizioni senza doversi registrare su OpenRouter o OpenAI per creare chiavi API.
- **Cosa include:**
  1. Integrazione con un **Merchant of Record** (es. *Paddle* o *Lemon Squeezy*, che incassano e versano autonomamente l'IVA nei vari paesi UE ed emettono fattura/ricevuta), previa verifica fiscale col commercialista.
  2. Webhook firmati per attivazione/rinnovo/downgrade automatico del piano (`free` ↔ `pro`, piani Mensile, Annuale, Studenti, Fondatori) senza mai bloccare l'esportazione dei dati in caso di ritorno a `Free`.
  3. **Portafoglio AI mensile incluso nel Pro** (chiave master lato server con budget mensile in euro/token calcolato su `ai_requests`, `F-47`), mantenendo sempre compatibile anche il BYOK personale per chi supera la soglia o preferisce modelli specifici.
- **Complessità:** Media lato codice, richiede adempimenti fiscali/legali preliminari · **Impatto VPS:** Nullo.

### Fase 16 — Modalità Esame (Pro) ✅ Completata

- **Stato (29 novembre 2026):** implementata e integrata in `master` secondo [`docs/fase-16.md`](fase-16.md) e [ADR 0007](adr/0007-modalita-esame-pro.md) (`F-160`–`F-165`): migrazione `V14__exam_mode.sql` (`study_exams`, `document_tocs`, `review_logs.prev_due`), calcolo deterministico del piano giornaliero e della padronanza prevista FSRS a giorni frazionari, pagina `/projects/:projectId/exam`, termometro sull'Indice PDF/ebook nel workspace di progetto (desktop e mobile), coda di ripasso «verso l'esame» (`/review?project=...&exam=1`) e controllo accesso Pro / Pass Sessione con zero lock-in al downgrade ed export GDPR.
- **Problema reale:** chi prepara un esame universitario o un concorso ha bisogno di rispondere ogni giorno a due domande concrete — *«quanto mi manca da studiare oggi per arrivare in tempo?»* e *«quali capitoli rischio di dimenticare prima dell'appello?»* — senza dover costruire fogli di calcolo manuali.
- **Cosa include:**
  1. **Data d'esame su un Progetto di Studio** (con titolo facoltativo e giorni finali di solo ripasso configurabili) e **piano giornaliero deterministico** per sorgente: pagine per i PDF, percentuale per gli ebook, minuti per audio/video e carico di carte del giorno.
  2. **Padronanza prevista alla data dell'esame** calcolata con la formula FSRS continua a giorni frazionari (`Scheduler.getFACTOR()` / `getDECAY()` di `java-fsrs`, incorpora l'**Idea C4**): panoramica per progetto, sorgente e capitolo (PDF, ebook e `media_chapters`), più **termometro discreto sull'Indice** nel workspace del progetto per PDF ed ebook (desktop e mobile).
  3. **Ripasso «verso l'esame»** con ripasso anticipato delle carte che FSRS prevede scenderanno sotto la ritenzione desiderata prima dell'appello (tetto di 20 carte extra al giorno, rimosso nei giorni di solo ripasso).
  4. **Accesso:** riservata al Piano Pro e al **Pass Sessione d'Esame** (`F-152`), con anteprima bloccata per Free e garanzia zero lock-in al downgrade (`GET`/`DELETE` ed export GDPR sempre permessi).
- **Complessità:** Media · **Impatto VPS:** Nullo (solo calcolo deterministico a costo AI zero).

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

### Idea C2 — 🧠 Metodo Feynman Inverso (*«Spiegalo tu al libro»*) ✅ Completata (Fase 17)

- **Stato (29 novembre 2026):** realizzata nella **Fase 17 — Metodo Feynman Inverso** ([`docs/fase-17.md`](fase-17.md), [ADR 0008](adr/0008-metodo-feynman-inverso.md), `F-170`–`F-174`): migrazione `V15__feynman_studio_artifact.sql` (`study_artifacts.kind = 'feynman'`, `ai_requests.action = 'studio_feynman'`), velo opaco anti-sbirciata `bg-paper` sul lettore con pausa audio/video e toggle gemello nel compositore inline, valutazione AI a semaforo su singola fonte e Progetti multi-sorgente (con retrieval arricchito e piena coesistenza BYOK + crediti Pro AI), salto alle citazioni con spotlight temporaneo, salvataggio opzionale in nota Markdown, export GDPR e pulsante «Genera flashcard sulle lacune» (inserimento solo testo, dettatura nativa OS su smartphone).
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

### Idea C4 — 🗺️ Termometro di Padronanza sull'Indice del Libro (*Metacognizione calma*) ✅ Integrata in Fase 16

- **Stato (29 novembre 2026):** realizzata nella **Fase 16 — Modalità Esame** ([`docs/fase-16.md`](fase-16.md), [ADR 0007](adr/0007-modalita-esame-pro.md), `F-162`–`F-163`), dove la probabilità di ricordo viene proiettata alla data dell'esame e mostrata accanto alle voci dell'Indice nel workspace del Progetto.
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
- **Sforzo tecnico:** Medio (si combina naturalmente con la Fase 14C se introdurremo la sintesi vocale neurale lato server).

### Idea C7 — 📡 Radar delle tracce d'esame (*Analisi degli appelli passati*)

- **Perché spacca:** chi prepara un esame universitario o un concorso ha spesso PDF di prove d'esame o elenchi di domande degli anni passati, ma incrociarli a mano con manuale e slide per capire quali argomenti tornano sempre richiede ore.
- **Come funziona in Ancora:**
  - Dentro un Progetto di Studio carichi le prove d'esame o incolli le liste di domande degli appelli passati.
  - L'AI estrae gli argomenti ricorrenti, li conta per frequenza e li collega direttamente ai capitoli e alle pagine delle fonti del Progetto con citazioni cliccabili `[p. X ↗]`.
  - Si integra naturalmente con la **Modalità Esame (Fase 16)**, aiutando a dare priorità ai capitoli più chiesti e con padronanza più bassa.
- **Sforzo tecnico:** Medio (riusa `ProjectRetrievalService` e l'infrastruttura Studio AI della Fase 10).

---

## 5. Matrice rapida per decidere con calma

| Proposta | Tipo | Valore per chi studia | Costo / Sforzo tecnico | Dipendenze |
| --- | --- | --- | --- | --- |
| **Fase 16 — Modalità Esame (Pro, include C4)** ✅ | Strutturale / Business | Altissimo + monetizzazione del Pass Sessione | Completata (costo AI `0 €`) | FSRS (`getFACTOR`/`getDECAY`) + Progetti |
| **Idea C7 — Radar delle tracce d'esame** | Creativa | Altissimo (si completa con la Fase 16) | Medio | `ProjectRetrievalService` + Studio AI |
| **Idea C1 — Simulatore d'Esame Orale** | Creativa | Altissimo e unico in Italia | Basso-Medio | Già tutto pronto (Fase 9–10) |
| **Idea C2 — Metodo Feynman Inverso** ✅ | Creativa → Fase 17 | Alto (vero studio attivo) | Completata in Fase 17 | Integrata in Fase 17 (`F-170`–`F-174`, BYOK + Pro AI) |
| **Idea C3 — Professore vs Manuale** | Creativa | Altissimo sui Progetti d'esame | Basso-Medio | Già tutto pronto (Fase 10) |
| **Idea C4 — Padronanza sull'Indice** ✅ | Creativa → Fase 16 | Medio-Alto (costo API `0 €`) | Completata in Fase 16 | Integrata in Fase 16 (`F-162`–`F-163`) |
| **Idea C5 — Correzione svolgimento su carta** | Creativa | Alto per materie STEM | Basso-Medio | Vision + `KaTeX` già pronti |
| **Fase 12 — OCR PDF scansionati + Export Anki** ✅ | Strutturale | Altissimo su dispense vecchie | Completata | `Tesseract` / `ocrmypdf` nel worker |
| **Fase 13 — Ricerca Semantica `pgvector` + `#tag`** | Strutturale | Alto su librerie grandi | Medio | `pgvector` già installato in DB |
| **Fase 14 — Offline completo & TTS** | Strutturale | 14A ✅ · 14B accantonata · 14C idea (sblocca **C6**) | 14A completata · 14C Medio-Alto | Cache OPFS / Kokoro o Piper nel worker |
| **Fase 15 — Piano Pro (Pagamenti + AI inclusa)** ✅ | Business | Monetizzazione & utenti non-BYOK | Completata (resta la parte fiscale) | Paddle Billing v2 scelto (ADR 0005) |

---

## 6. Appunti personali e prossime decisioni

*(Spazio libero per segnare cosa provare o approvare dopo qualche giorno di utilizzo reale sulla VPS)*

- [x] **Fase 16 — Modalità Esame:** completata e integrata in `master` ([`docs/fase-16.md`](fase-16.md), [ADR 0007](adr/0007-modalita-esame-pro.md))
- [x] **Fase 17 — Metodo Feynman Inverso (Idea C2):** implementata su `feat/fase17-metodo-feynman` ([`docs/fase-17.md`](fase-17.md), [ADR 0008](adr/0008-metodo-feynman-inverso.md))
- [ ] **Prossima fase o funzione creativa da selezionare:** `_________________________________`
- [ ] **Note dai test sui miei PDF reali:**
  - `...`
