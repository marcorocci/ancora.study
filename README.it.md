<p><strong><a href="README.md">English</a></strong> · <strong>Italiano</strong></p>

# Ancora Study (`ancora.study`)

App web e mobile per studiare sui propri libri, documenti, videolezioni e intere playlist YouTube (con sottotitoli `.srt`/`.vtt` in blocco): leggi, sottolinei, chiedi all'AI e ripassi con ripetizione dilazionata (FSRS).

- **Demo live (senza registrazione):** [app.ancora.study/demo?lang=it](https://app.ancora.study/demo?lang=it) · **Sito web:** [ancora.study](https://ancora.study/) · **App:** [app.ancora.study](https://app.ancora.study)
- **Specifica e piano d'azione:** [docs/SPEC.md](docs/SPEC.md)
- **Riferimento visivo e token:** [docs/design/README.md](docs/design/README.md) · [docs/design/tokens.md](docs/design/tokens.md)
- **Manuale di installazione VPS:** [docs/MANUALE-VPS.md](docs/MANUALE-VPS.md)
- **Checklist test manuali:** [docs/TEST-MANUALI.md](docs/TEST-MANUALI.md)
- **Roadmap post-MVP e brainstorming:** [docs/ROADMAP-E-BRAINSTORMING.md](docs/ROADMAP-E-BRAINSTORMING.md)
- **Licenza:** [GNU AGPL-3.0](LICENSE)

---

## Struttura del repository

```text
ancora.study/
├── backend/    # Java 21 + Spring Boot 3.4 (profili api e worker), Flyway, OpenAPI
├── frontend/   # Web App PWA (app.ancora.study): React 19 + Vite + TypeScript strict + Tailwind
├── landing/    # Landing Page SEO statica (ancora.study / www.ancora.study): IT/EN + GDPR/Cookie
├── infra/      # docker-compose (prod, local, dev), virtual host Apache, Garage, script
└── docs/       # Specifica, manuale VPS, checklist manuali, ADR, design approvato
```

---

## Prerequisiti sul computer locale (Windows / Linux / macOS)

- **JDK 21 LTS** (es. `C:\Program Files\Java\jdk-21` su Windows)
- **Apache Maven 3.9+**
- **Node.js 22+** e **pnpm 10+**
- **Docker Desktop** (con motore Linux WSL 2 attivo)

---

## Avvio sul computer locale (due modalità indipendenti)

Puoi avviare Ancora sul tuo PC in **due modi separati** (con porte e volumi isolati, così non vanno mai in conflitto):
1. **Modalità Docker Compose isolata (`start-docker.cmd`):** tutta l'app gira dentro container Linux isolati (Frontend PWA + Nginx gateway, Backend API, Worker con `ffmpeg`/`pandoc`/`qpdf` già inclusi, PostgreSQL 17, Garage S3 auto-inizializzato e Mailpit). Serve **solo Docker Desktop**.
2. **Modalità Sviluppatore con hot-reload (`start-dev.cmd`):** solo i servizi di supporto girano in Docker, mentre Backend (`mvn spring-boot:run`) e Frontend (`pnpm dev`) girano direttamente sul PC per modificare il codice con ricaricamento istantaneo.

---

### Modalità 1 — Stack completo isolato in Docker Compose (`http://127.0.0.1:3000`)

Avvia tutti i componenti applicativi isolati con volumi dedicati (`ancora_local_*`):

```powershell
# Avvia (e compila se necessario) l'intero stack isolato:
.\infra\scripts\start-docker.cmd

# Opzionale — include anche LibreTranslate self-hosted (~1,5 GB RAM):
.\infra\scripts\start-docker.cmd -WithTranslate

# Avvio rapido successivo senza ricompilare le immagini:
.\infra\scripts\start-docker.cmd -NoBuild
```

Per **applicare modifiche al codice quando lo stack Docker è già acceso** (senza perdere database né libri già caricati):

```powershell
# Aggiorna solo il Frontend Web App (più veloce, ~30 s; poi Ctrl+Shift+R nel browser):
docker compose -f infra/docker-compose.local.yml up -d --build --no-deps frontend

# Aggiorna solo il Backend (API + Worker):
docker compose -f infra/docker-compose.local.yml up -d --build --no-deps backend-api backend-worker

# Aggiorna solo la Landing Page:
docker compose -f infra/docker-compose.local.yml up -d --build --no-deps landing

# Ricompila e aggiorna tutto lo stack insieme (frontend + backend + landing):
docker compose -f infra/docker-compose.local.yml up -d --build
```

Servizi esposti solo su `127.0.0.1`:
- **Landing Page pubblica (`ancora.study`):** `http://127.0.0.1:3002` (IT `/` · EN `/en/`)
- **App Web + PWA + Gateway API (`app.ancora.study`):** `http://127.0.0.1:3000`
- **Mailpit (casella email locale):** `http://127.0.0.1:8026`
- **Swagger UI / OpenAPI:** `http://127.0.0.1:3000/swagger-ui.html`
- **Garage S3 (URL firmati):** `http://127.0.0.1:3910` · **PostgreSQL 17:** `127.0.0.1:5433`

Per promuovere il tuo utente locale ad amministratore (così da provare anche `/admin`):

```powershell
docker compose -f infra/docker-compose.local.yml exec postgres psql -U ancora -d ancora -c "UPDATE users SET role='admin', email_verified_at=NOW() WHERE email='tua@email.local';"
```

Quando hai finito:

```powershell
# Ferma i container preservando libri e database dello stack Docker:
.\infra\scripts\stop-docker.cmd

# Oppure azzera completamente volumi e database dello stack Docker locale:
.\infra\scripts\stop-docker.cmd -RemoveVolumes
```

*(Su Linux / macOS puoi usare direttamente `docker compose -f infra/docker-compose.local.yml up -d --build` e `docker compose -f infra/docker-compose.local.yml stop`.)*

---

### Modalità 2 — Sviluppatore con ricaricamento automatico (`http://127.0.0.1:5173`)

Per risparmiare RAM durante lo sviluppo attivo, i container in `infra/docker-compose.dev.yml` avviano solo i servizi di supporto (**PostgreSQL 17 + pgvector**, **Garage S3**, **Mailpit** e **WireMock**), mentre **backend** e **frontend** girano direttamente sulla macchina con ricaricamento automatico.

#### Opzione A — Avvio rapido con un solo comando (Windows)

Dalla radice del repository (funziona sia da PowerShell che da Prompt dei comandi, senza problemi di `ExecutionPolicy`):

```powershell
# Prima volta o dopo aggiornamenti delle dipendenze frontend / landing:
pnpm --dir frontend install
pnpm --dir landing install

# Avvia Docker + inizializza Garage S3/CORS + apre Backend (8080), App (5173) e Landing (5174):
.\infra\scripts\start-dev.cmd
```

Quando hai finito:

```powershell
# Ferma Frontend, Backend e container Docker mantenendo libri e database locali:
.\infra\scripts\stop-dev.cmd

# Oppure, se vuoi azzerare completamente database e bucket locali:
.\infra\scripts\stop-dev.cmd -RemoveVolumes
```

#### Opzione B — Avvio manuale passo-passo (Windows / Linux / macOS)

#### 1. Avvia i servizi di supporto e inizializza Garage S3 (idempotente)

Lo script [infra/scripts/init-dev.mjs](infra/scripts/init-dev.mjs) avvia `docker-compose.dev.yml` e, se necessario, configura automaticamente su Garage S3 il layout del nodo, il bucket `ancora-files`, le chiavi di sviluppo usate da `application-dev.yml` e le regole CORS per `http://127.0.0.1:5173`:

```powershell
node infra/scripts/init-dev.mjs
```

Servizi disponibili in locale:
- **PostgreSQL 17 + pgvector:** `127.0.0.1:5432` (db `ancora`, utente `ancora`, password `ancora_dev_password`)
- **Garage S3 API:** `http://127.0.0.1:3900` (bucket `ancora-files`)
- **Mailpit (interfaccia web email simulate):** `http://127.0.0.1:8025` (SMTP su `127.0.0.1:1025`)
- **WireMock (API esterne simulate):** `http://127.0.0.1:8089/__mock/status`

#### 2. Avvia il backend con ricaricamento automatico

In un terminale PowerShell:

```powershell
$env:JAVA_HOME = 'C:\Program Files\Java\jdk-21'
$env:SPRING_PROFILES_ACTIVE = 'api,dev'
mvn -f backend/pom.xml spring-boot:run
```

- API attiva su `http://127.0.0.1:8080/api/v1/system/status`
- Health check su `http://127.0.0.1:8080/actuator/health`
- Documentazione OpenAPI / Swagger UI su `http://127.0.0.1:8080/swagger-ui.html`

#### 3. Avvia il frontend con Hot Module Replacement

In un secondo terminale PowerShell:

```powershell
pnpm --dir frontend install
pnpm --dir frontend run dev -- --host 127.0.0.1
```

Apri `http://127.0.0.1:5173` (le chiamate `/api` e `/actuator` vengono inoltrate automaticamente a `localhost:8080`, e i link di conferma email in Mailpit puntano a `http://127.0.0.1:5173`).

### Come funzionano Registrazione, Email e Google OAuth in locale

1. **Registrazione con email e password (attiva subito in locale):**
   - Vai su `http://127.0.0.1:5173/register`, inserisci **qualsiasi indirizzo email** (anche inventato, es. `marco@studio.local`), una **password di almeno 10 caratteri** e spunta **entrambe** le caselle obbligatorie (*almeno 14 anni* e *Termini/Privacy*).
   - In locale le email **non** vengono spedite su Internet: finiscono istantaneamente in **Mailpit** su `http://127.0.0.1:8025`.
   - Apri `http://127.0.0.1:8025`, apri il messaggio *"Conferma il tuo indirizzo email"* e clicca il link di verifica per sbloccare il caricamento dei libri (`NF-10`).
2. **Continua con Google (disattivato di default in locale):**
   - Senza `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET` il pulsante *Continua con Google* risponde *"L'accesso con Google non è configurato su questa istanza"*. Per la maggior parte dei test basta la registrazione con email + Mailpit.
   - Per provarlo davvero segui «Continua con Google in locale» qui sotto.

### Continua con Google in locale

Il consenso (*Branding*, *Audience*, *Data Access*) è quello del progetto di produzione, configurato come in [`docs/MANUALE-VPS.md`](docs/MANUALE-VPS.md) §3.4. In locale serve solo un **client separato**, così il secret di produzione non finisce sul PC.

1. [Google Cloud Console](https://console.cloud.google.com/) → **Google Auth Platform** → **Clients** → **Create client** → *Web application*, nome `Ancora Local`.
2. **Authorized redirect URIs** (Google accetta `http` solo per gli indirizzi di loopback; gli URI devono coincidere **esattamente**, porta compresa):

   | Modalità | URI da registrare |
   | --- | --- |
   | 1 — Docker Compose (`:3000`) | `http://127.0.0.1:3000/api/v1/auth/google/callback`<br>`http://127.0.0.1:3000/api/v1/integrations/youtube/callback` |
   | 2 — Sviluppo con Vite (`:5173`) | `http://127.0.0.1:5173/api/v1/auth/google/callback`<br>`http://127.0.0.1:5173/api/v1/integrations/youtube/callback` |

   Se cambi `LOCAL_APP_PORT`, registra gli URI con la nuova porta. Le *Authorized JavaScript origins* non servono.
3. Premi **Create** e **copia subito il Client secret**: Google lo mostra solo adesso (dopo, solo le ultime 4 cifre).
4. Passa le credenziali all'app:
   - **Modalità 1 (Docker):** crea `infra/.env` con solo queste due righe (Docker Compose lo legge in automatico perché sta nella cartella di `docker-compose.local.yml`; il file è già escluso da Git), poi riavvia con `.\infra\scripts\start-docker.cmd -NoBuild`:
     ```env
     GOOGLE_CLIENT_ID=<id>.apps.googleusercontent.com
     GOOGLE_CLIENT_SECRET=<secret>
     ```
   - **Modalità 2 (Vite):** Spring Boot non legge file `.env`. Imposta le variabili nello **stesso** terminale da cui lanci l'avvio (le finestre aperte da `start-dev.cmd` le ereditano):
     ```powershell
     $env:GOOGLE_CLIENT_ID = '<id>.apps.googleusercontent.com'
     $env:GOOGLE_CLIENT_SECRET = '<secret>'
     .\infra\scripts\start-dev.cmd
     ```
5. Apri l'app **sempre da `http://127.0.0.1:…`, mai da `http://localhost:…`**. Il cookie di sessione che conserva lo stato OAuth è legato al nome host: se parti da `localhost`, Google ti rimanda a `127.0.0.1`, il cookie non c'è e il backend risponde *"Sessione OAuth non valida"*.
6. Controllo rapido: `http://127.0.0.1:3000/api/v1/system/status` (o `:5173`) deve riportare `"googleOAuthEnabled":true`.

**Errori frequenti**

| Messaggio | Causa |
| --- | --- |
| `Error 400: redirect_uri_mismatch` | L'URI mostrato nei dettagli dell'errore non è tra quelli del client (porta, `127.0.0.1` vs `localhost`, `/` finale). Le modifiche in console possono richiedere qualche minuto. |
| `Error 401: invalid_client` | `GOOGLE_CLIENT_ID` o `GOOGLE_CLIENT_SECRET` sbagliati, con spazi o di un altro client. |
| *Sessione OAuth non valida* | App aperta da `localhost`, oppure sono passati più di 15 minuti tra il clic e il ritorno da Google. |
| *Accesso con Google non disponibile* | Il backend non vede le variabili: in modalità 2 non erano impostate nel terminale; in modalità 1 manca `infra/.env` o il container non è stato ricreato. |
| `Error 403: access_denied` su *Collega canale YouTube* | App in stato *Testing* e il tuo indirizzo non è in **Audience → Test users**. |

---

## Esecuzione dei test e controlli di qualità

### Backend (JUnit 5 + Testcontainers Postgres 17/pgvector + JaCoCo >= 80%)

```powershell
$env:JAVA_HOME = 'C:\Program Files\Java\jdk-21'
mvn -f backend/pom.xml -B verify
```

### Frontend (TypeScript strict, Vitest >= 70%, parità traduzioni IT/EN, bundle <= 200 KB, Playwright + axe WCAG 2.1 AA)

```powershell
pnpm --dir frontend run typecheck
pnpm --dir frontend run test:coverage
pnpm --dir frontend run build
pnpm --dir frontend run check:bundle
pnpm --dir frontend run test:e2e
```

---

## Spegnimento e pulizia dello spazio su disco

Quando hai finito di lavorare in locale, puoi fermare i servizi e liberare spazio temporaneo:

```powershell
# Ferma processi locali (5173/8080) e container di sviluppo mantenendo i dati
.\infra\scripts\stop-dev.ps1

# Rimuove container fermi, reti inutilizzate e immagini penzolanti (sicuro)
docker system prune -f

# Pulisce artefatti di compilazione pesanti rigenerabili in qualsiasi momento
mvn -f backend/pom.xml clean
pnpm store prune
```

---

## Licenza

Copyright (C) 2026 Marco Rocci.

Il codice sorgente di **Ancora** è distribuito sotto licenza **GNU Affero General Public License v3.0 (`AGPL-3.0-only`)**. Consulta il testo completo in [LICENSE](LICENSE).

- **Uso personale e self-hosting:** puoi scaricare, eseguire, studiare e modificare liberamente il codice per uso personale o interno.
- **Servizi di rete modificati (Sezione 13 AGPL-3.0):** se modifichi Ancora e rendi la versione modificata accessibile ad altri utenti in rete (es. come SaaS o istanza ospitata), devi mettere a disposizione di tali utenti il codice sorgente completo corrispondente sotto la stessa licenza `AGPL-3.0`.
- **Marchi e branding:** il nome **Ancora**, il logo e il dominio `ancora.study` non sono coperti dalla licenza `AGPL-3.0`; chi distribuisce o ospita un fork modificato deve utilizzare un proprio nome e branding.
- **Licenze commerciali:** per accordi o licenze commerciali dedicate, contatta il titolare tramite [ancora.study](https://ancora.study).
