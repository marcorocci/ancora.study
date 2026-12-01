# Istruzioni per gli agenti AI — Ancora

Questo file vale per qualsiasi agente AI che lavora nel repository (Claude Code e altri: `AGENTS.md` rimanda qui).

## Prima di tutto

- La specifica è `docs/SPEC.md`: rileggi la sezione **«Istruzioni per l'AI che sviluppa»** all'inizio di ogni fase. Lì ci sono le regole su fonte di verità, tracciabilità dei requisiti, multiutente, migrazioni Flyway, test, segreti, Git e definizione di fatto. Non vengono ripetute qui.
- Le decisioni architetturali sono in `docs/adr/`; il manuale della VPS è `docs/MANUALE-VPS.md` e va aggiornato nello stesso commit di ogni modifica a installazione, configurazione o servizi esterni.
- Le regole SEO/Webmaster della landing (`ancora.study`, Google Search Console, Bing Webmaster Tools e IndexNow) sono in `docs/SEO-LANDING.md`: leggile prima di creare o modificare pagine della landing (`<title>` 30–60 car., `<meta description>` 110–155 car., 1 solo `<h1>`, verificati automaticamente da `generate-html.mjs` e dai test E2E).
- Documentazione, commenti e messaggi all'utente sono in italiano; testi dell'interfaccia sempre in italiano **e** inglese (parità verificata dai test, NF-32).

## Scrivere un piano: prove, misure e revisione critica prima della consegna

Quando ti viene chiesto di scrivere un piano, segui `docs/TEMPLATE-PIANO.md` e queste regole:

1. **Ogni affermazione sul codice esistente ha la sua prova.** «Il codice fa già X» si scrive solo con il link `file:riga` alla funzione letta **per intero** (non solo l'inizio del file). Senza prova è un'**[Assunzione]**, e ogni assunzione ha una prova pratica nel primo passo dell'esecuzione.
2. **Misura prima di pianificare.** Peso del bundle iniziale, limiti e paginazione delle API riusate, dimensione dei file: si misurano con un comando e il valore va nel piano. «Resta sotto il limite» senza una misura è un errore del piano.
3. **Revisione critica prima della consegna.** Scritto il piano, fallo rivedere da un agente separato (che non l'ha scritto) con il compito di trovare problemi leggendo il codice e rispondendo alle domande del modello. Correggi il piano e consegnalo a Marco insieme all'elenco di cosa è stato trovato e corretto.

## Eseguire un piano: prima la revisione

Quando ti viene chiesto di eseguire un piano (es. `docs/pro.md`), **non scrivere codice subito**. Prima fai una revisione del piano rispetto al codice reale:

1. Leggi il piano e i file che tocca.
2. Controllalo con le domande di `docs/TEMPLATE-PIANO.md` (regole sempre vere, dati esistenti, codice riusato, stati reali dei sistemi esterni, casi di errore, tempo e versioni, limiti del dispositivo e budget misurati, risorse condivise, punti di ingresso dell'utente, processi e configurazione, sicurezza).
3. Verifica che ogni ID di requisito citato esista davvero in `docs/SPEC.md`.
4. Presenta a Marco un elenco breve: **errori trovati** (con la correzione proposta), **assunzioni da verificare** e **domande aperte**. Aspetta la sua risposta sulle domande che cambiano il risultato.
5. Solo dopo esegui, registrando nell'ADR della fase le deviazioni dal piano e il motivo.

Se la revisione non trova nulla, dillo esplicitamente e procedi.

## Regole nate dagli errori della Fase 15

- **Sorgente di verità unica:** se un valore viene ricalcolato da una tabella (es. il piano da `billing_subscriptions`), ogni migrazione o backfill deve scrivere anche la riga sorgente, non solo il valore derivato.
- **Sistemi esterni:** stati, eventi e payload si verificano sulla documentazione ufficiale o nella sandbox; nei test si usano payload reali come fixture.
- **Idempotenza:** la registrazione anti-duplicato e l'elaborazione stanno nella stessa transazione; un evento ripetuto o fuori ordine non deve avere effetti doppi.
- **Prenotazioni e lock:** prima le validazioni, poi la prenotazione; ogni prenotazione si chiude in tutti i percorsi (successo, stop, errore). Una registrazione avviene una volta sola anche se il passaggio successivo fallisce.
- **Streaming SSE:** gli header della risposta si fissano sul thread della richiesta prima che il thread dello stream scriva (vedi `AiController.executeStreamingAction`).
- **Processi:** il codice può girare in `backend-api` e in `backend-worker`; ogni variabile d'ambiente va passata a tutti i processi che la usano (`infra/.env.example`, `infra/docker-compose.yml`, `infra/docker-compose.local.yml`).

## Regole nate dagli errori della Fase 14A

- **Riuso solo dopo averlo letto tutto:** prima di riusare un endpoint o una funzione, controlla limiti, paginazione ed effetti nascosti (es. una lettura che scrive `last_opened_at`, una risposta paginata il cui cursore fa saltare righe, un campo della risposta che il client ignora).
- **Il dato può cambiare mentre lo usi:** se un file o una riga può essere riscritto durante un'operazione lunga (es. l'OCR riscrive lo stesso file mentre lo si scarica a blocchi), serve un controllo di versione (ETag, `renderVersion`) e una verifica finale prima di considerare il risultato valido.
- **Ogni rilascio cambia i nomi dei file del frontend:** ciò che deve funzionare offline va rimesso in cache dopo ogni aggiornamento, non solo la prima volta.
- **Rete lenta non è rete assente:** ogni chiamata da cui dipende l'avvio o l'apertura di un contenuto ha un tempo massimo; `502/503/504` e risposte non-JSON significano «server irraggiungibile», non «sessione scaduta».
- **Limiti del dispositivo:** niente file interi in memoria (blocchi, `Blob.slice()`); ogni API del browser recente ha un ripiego verificato per i browser che non la supportano (iPhone in particolare).
- **Bundle iniziale:** le pagine importate staticamente in `App.tsx` sono nel bundle iniziale; le librerie pesanti (es. Dexie) vi entrano solo con `import()`.

## Controlli prima di dichiarare finito

Esegui e riporta l'esito reale (niente «dovrebbe funzionare»):

```bash
# Backend: JUnit 5 + Testcontainers (serve Docker), copertura righe JaCoCo >= 80%
mvn -B -f backend/pom.xml clean verify

# Frontend: TypeScript strict, Vitest (copertura >= 70%), build, bundle iniziale <= 200 KB gzip
pnpm --dir frontend run typecheck
pnpm --dir frontend run test:coverage
pnpm --dir frontend run build
pnpm --dir frontend run check:bundle
pnpm --dir frontend run test:e2e          # Playwright 390 px + 1280 px, axe WCAG 2.1 AA

# Landing
pnpm --dir landing run typecheck
pnpm --dir landing run build
pnpm --dir landing run check:bundle
pnpm --dir landing run test:e2e

# Infra
docker compose -f infra/docker-compose.yml config -q
docker compose -f infra/docker-compose.local.yml config -q
```

- Nessun file con terminazioni CRLF (`git diff --check` pulito).
- La matrice E2E completa si attiva con `PLAYWRIGHT_FULL_MATRIX=true` (aggiunge WebKit e Firefox). Su Windows Firefox può andare in crash durante axe sulle pagine lunghe anche senza modifiche all'app: prima di attribuire un fallimento al codice nuovo, confrontalo con una build senza le modifiche.
- Se un test esistente fallisce, verifica sempre se falliva già prima delle tue modifiche; non aggiungere skip silenziosi.

## Git

- Mai commit diretti su `master`: lavora su un ramo dedicato. Commit e push solo quando Marco lo chiede.
- Messaggi in stile Conventional Commits con l'ID del requisito o la fase (es. `feat(fase15): …`).
- Non committare `.env`, chiavi o file personali non tracciati (es. `marketing/`) se non richiesto.
