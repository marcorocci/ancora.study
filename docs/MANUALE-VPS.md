# Manuale di installazione sulla VPS (`MANUALE-VPS.md`)

Questo manuale guida passo dopo passo l'installazione e la gestione di **Ancora** sulla tua VPS Linux in UE (AMD EPYC 6 core, 12 GB RAM, 2 TB disco) su cui sono **già attivi Apache, Webmin / Virtualmin, altri siti in reverse proxy, Calibre e Docker**, senza alterare né interrompere nessuno dei servizi esistenti.

> **Stato del manuale (Fase 15 — Piano Pro con Paddle Billing v2 e Portafoglio AI incluso, oltre a Workspace Studio AI, Progetti Multi-Sorgente, OCR e Landing Page IT/EN conforme al Garante Privacy):** tutti i **13 capitoli** sono completi e operativi con architettura di dominio separata (**`ancora.study`** e **`www.ancora.study`** per la **Landing Page pubblica IT/EN**, **`app.ancora.study`** per la **Web App PWA + API**, **`files.ancora.study`** per lo storage S3 URL firmati, **`errors.ancora.study`** per GlitchTip e **`staging.ancora.study`** per lo staging): prerequisiti e gestione porte anti-conflitto, DNS e Mailgun UE (SPF/DKIM/DMARC), servizi esterni (GlitchTip, Umami, Google Cloud OAuth e YouTube Data API v3), file `.env`, configurazione Apache + Let's Encrypt **sia tramite Webmin/Virtualmin (Percorso A) sia manuale con `certbot` (Percorso B)**, primo avvio con Garage + Flyway `V1`–`V13` + LibreTranslate, verifiche su PC e telefono, sicurezza e staging, backup cifrato `restic` (14 giorni locale + 30 giorni esterno UE) con verifica notturna e ripristino passo per passo, aggiornamenti e rollback, monitoraggio e problemi frequenti.

### Quale configurazione Docker Compose usare?

Nel repository trovi **tre file Compose separati** dentro `infra/`, ognuno con volumi e porte dedicati così da non andare mai in conflitto:

| File in `infra/` | Dove e quando si usa | Cosa avvia in Docker | Come si avvia / guida |
| --- | --- | --- | --- |
| **`docker-compose.yml`** | **Produzione e Staging sulla VPS** (questo manuale) | Stack completo (`postgres`, `garage`, `backend-api`, `backend-worker`, `frontend`, `landing`, `redis`, `glitchtip`, `umami`, `libretranslate`) dietro Apache con HTTPS | Capitoli **4–6** di questo manuale |
| **`docker-compose.local.yml`** | **PC locale — app intera isolata in Docker** (per usare o collaudare l'app senza Apache e senza dipendenze sul PC) | `landing` (`:3002`), `frontend` PWA + gateway Nginx (`:3000`), `backend-api`, `backend-worker` (`ffmpeg`/`pandoc`/`qpdf` inclusi), `postgres` (`:5433`), `garage` + `garage-init` automatico (`:3910`), `mailpit` (`:8026`) e `libretranslate` opzionale (`--profile translate`) | `.\infra\scripts\start-docker.cmd` ([README.md](../README.md)) |
| **`docker-compose.dev.yml`** | **PC locale — sviluppo con hot-reload** (quando modifichi codice Java/React/Landing) | Solo servizi di supporto (`postgres` `:5432`, `garage` `:3900`, `mailpit` `:8025`, `wiremock` `:8089`); Backend (`:8080`), App (`:5173`) e Landing (`:5174`) girano sul PC | `.\infra\scripts\start-dev.cmd` ([README.md](../README.md)) |

---

## 1. Prerequisiti

### 1.1 Verifica versioni software e spazio disco

Collegati in SSH alla VPS e controlla le versioni installate (minimi richiesti: **Docker Engine >= 24.0**, **Docker Compose v2 >= 2.24**, **Apache >= 2.4.52**, almeno **30 GB** liberi iniziali):

```bash
docker --version
docker compose version
apache2 -v
df -h /
free -h
```

**Risultato atteso:** Docker e `docker compose` rispondono con le rispettive versioni; `/` mostra lo spazio disponibile; `apache2 -v` conferma Apache 2.4.x.

### 1.2 Creazione dell'utente dedicato non-root e della cartella `/opt/ancora`

Non eseguire mai l'applicazione come `root`. Crea l'utente di servizio `ancora` (aggiungendolo al gruppo `docker`) e la cartella `/opt/ancora`:

```bash
sudo id -u ancora >/dev/null 2>&1 || sudo useradd --system --create-home --home-dir /home/ancora --shell /bin/bash ancora
sudo usermod -aG docker ancora
sudo mkdir -p /opt/ancora
sudo chown -R ancora:ancora /opt/ancora
```

**Verifica:**

```bash
id ancora
ls -ld /opt/ancora
```

**Risultato atteso:** `ancora` appartiene al gruppo `docker` e `/opt/ancora` ha proprietario `ancora:ancora`.

### 1.3 Verifica porte locali e convivenza con altri siti in reverse proxy

Ancora espone le sue porte **esclusivamente su `127.0.0.1`** (mai su `0.0.0.0`) per non interferire con Apache (`80`/`443`), Webmin/Virtualmin (`10000`) o altri siti ospitati sulla VPS.
Inoltre, **PostgreSQL (`postgres`), Redis (`redis`), `backend-worker`, `glitchtip-worker` e `libretranslate` non pubblicano alcuna porta sull'host** (comunicano solo sulla rete Docker interna `internal`), quindi non possono mai entrare in conflitto nemmeno se sul server girano già PostgreSQL (`5432`) o Redis (`6379`).

Le **uniche 7 porte `127.0.0.1`** usate da Ancora sono queste:

| Porta predefinita (`127.0.0.1`) | Alternativa consigliata (`2xxxx`) | Variabile in `infra/.env` | Servizio Ancora | Dove compare nel Reverse Proxy Apache / Virtualmin |
| --- | --- | --- | --- | --- |
| `8080` | `28080` | `API_PORT` | Backend API Spring Boot | `app.ancora.study` (`/api/`, `/actuator/health`, `/api/v1/ai/actions`, `/api/v1/media/`) |
| `3000` | `23000` | `FRONTEND_PORT` | Frontend Web App PWA (`Nginx`) | `app.ancora.study` (`/`) |
| `3002` | `23002` | `LANDING_PORT` | Landing Page statica IT/EN (`Nginx`) | `ancora.study` (`/`) |
| `3900` | `23900` | `GARAGE_S3_PORT` | Garage S3 API | `files.ancora.study` (`/` con `nocanon`) |
| `3903` | `23903` | `GARAGE_ADMIN_PORT` | Garage Admin *(solo locale)* | **Nessun VirtualHost** *(mai esposta su Apache)* |
| `8000` | `28000` | `GLITCHTIP_PORT` | GlitchTip Web | `errors.ancora.study` (`/`, opzionale) |
| `3001` | `23001` | `UMAMI_PORT` | Umami Analytics | `app.ancora.study` (`/stats/`) e `ancora.study` (`/stats/`) |

Controlla subito in SSH se una di queste 7 porte è già occupata da altri tuoi siti o container in reverse proxy:

```bash
sudo ss -tulpn | grep -E ':(8080|3000|3001|3002|3900|3903|8000)\b' || echo "Tutte le 7 porte predefinite sono libere"
```

- **Se sono tutte libere:** non devi cambiare nessuna porta.
- **Se anche solo una porta è già occupata** (es. `3000`, `8000` o `8080` usate da altre app Node/Python/Java o Calibre), puoi cambiare solo quella singola porta oppure spostare l'intero blocco di Ancora sulla serie **`2xxxx`** (verifica che sia libera con `sudo ss -tulpn | grep -E ':(28080|23000|23001|23002|23900|23903|28000)\b'`):
  1. In `/opt/ancora/infra/.env` (Capitolo 4.2) imposta:
     ```env
     API_PORT=28080
     FRONTEND_PORT=23000
     LANDING_PORT=23002
     GARAGE_S3_PORT=23900
     GARAGE_ADMIN_PORT=23903
     GLITCHTIP_PORT=28000
     UMAMI_PORT=23001
     ```
  2. Nelle direttive `ProxyPass` / `ProxyPassReverse` di Apache o Virtualmin (Capitolo 5) usa gli stessi numeri di porta scelti sopra. Lo script `check-health.sh` (Capitolo 7) legge automaticamente le porte personalizzate da `infra/.env`.

---

## 2. DNS

Nel pannello DNS del registrar di **`ancora.study`**, imposta i seguenti record puntando all'indirizzo IPv4 (e IPv6, se usato) della VPS:

| Nome / Host | Tipo | Valore | TTL | Scopo |
| --- | --- | --- | --- | --- |
| `@` | `A` | `<IP_PUBBLICO_VPS>` | 3600 | Landing page pubblica (`ancora.study`) |
| `www` | `CNAME` | `ancora.study.` | 3600 | Redirect `301` verso `ancora.study` |
| `app` | `A` | `<IP_PUBBLICO_VPS>` | 3600 | Web App PWA e API (`app.ancora.study`) |
| `files` | `A` | `<IP_PUBBLICO_VPS>` | 3600 | Storage S3 URL firmati (`files.ancora.study`) |
| `staging` | `A` | `<IP_PUBBLICO_VPS>` | 3600 | Ambiente di prova (`staging.ancora.study`) |
| `errors` | `A` | `<IP_PUBBLICO_VPS>` | 3600 | Cruscotto privato GlitchTip (`errors.ancora.study`) |

### 2.1 Record DNS per Mailgun UE (`SPF`, `DKIM`, `DMARC`)

Dopo aver aggiunto il dominio `ancora.study` in **Mailgun Regione UE** (Capitolo 3.3), inserisci nel pannello DNS del dominio i record forniti da Mailgun per garantire che le email di verifica e reset non finiscano nello spam:

| Nome / Host | Tipo | Valore | Scopo |
| --- | --- | --- | --- |
| `@` | `TXT` | `v=spf1 include:mailgun.org ~all` *(se hai già un record SPF, aggiungi `include:mailgun.org` prima di `~all`)* | **SPF** — autorizza Mailgun a spedire per `@ancora.study` |
| `<selettore>._domainkey` *(es. `pic._domainkey`)* | `TXT` | `k=rsa; p=MIIBIjANBgkq...` *(copiato testualmente da Mailgun)* | **DKIM** — firma crittografica a 2048 bit |
| `_dmarc` | `TXT` | `v=DMARC1; p=quarantine; rua=mailto:dmarc@ancora.study; adkim=s; aspf=s` | **DMARC** — protezione anti-spoofing |
| `email` *(facoltativo)* | `CNAME` | `eu.mailgun.org.` | Tracciamento rimbalzi tecnici se richiesto da Mailgun UE |

**Verifica propagazione DNS e record email:**

```bash
dig +short A ancora.study
dig +short A app.ancora.study
dig +short A files.ancora.study
dig +short A errors.ancora.study
dig +short TXT ancora.study
dig +short TXT _dmarc.ancora.study
```

**Risultato atteso:** i record `A` restituiscono `<IP_PUBBLICO_VPS>`; `TXT ancora.study` mostra `v=spf1 include:mailgun.org ~all`; `_dmarc.ancora.study` mostra `v=DMARC1...`. Nel pannello Mailgun clicca **Verify DNS Settings** finché compaiono le spunte verdi.

---

## 3. Servizi esterni e self-hosted di monitoraggio

### 3.1 GlitchTip self-hosted (`NF-43`)

GlitchTip gira direttamente dentro `infra/docker-compose.yml` (servizi `glitchtip-web`, `glitchtip-worker` e `redis`, appoggiandosi al database `glitchtip` nello stesso PostgreSQL 17). La registrazione pubblica è disattivata (`ENABLE_USER_REGISTRATION=false`).

Dopo il primo avvio (Capitolo 6), creerai il tuo utente amministratore e un progetto **Backend** e uno **Frontend** per ottenere le due stringhe `DSN` da inserire in `.env` *(poi applicale con i comandi del **Capitolo 4.3**)*:

```bash
cd /opt/ancora
sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml \
  exec glitchtip-web ./manage.py createsuperuser
```

### 3.2 Umami self-hosted senza cookie (`NF-44`)

Umami gira in `infra/docker-compose.yml` (servizio `umami` sul database `umami`) e viene esposto in primo piano tramite proxy su `/stats/` sia su `https://app.ancora.study/stats/` sia su `https://ancora.study/stats/`, senza domini terzi. Sulla Landing Page pubblica (`ancora.study`), lo script `/stats/script.js` resta inoltre bloccato preventivamente finché il visitatore non esprime consenso nel banner conforme alle Linee guida del Garante Privacy.

Dopo il primo avvio (Capitolo 6):
1. Accedi all'interfaccia di amministrazione Umami (tramite tunnel SSH `ssh -L 3001:127.0.0.1:3001 utente@vps` — oppure la tua `UMAMI_PORT` — aprendo `http://localhost:3001`, login iniziale `admin` / `umami`) e **cambia subito la password**.
2. Aggiungi il sito `app.ancora.study` e il sito `ancora.study`, copia i rispettivi `Website ID` e imposta in `infra/.env` *(poi ricompila `frontend` e `landing` come indicato al **Capitolo 4.3**)*:
   - `UMAMI_SCRIPT_URL=/stats/script.js`
   - `UMAMI_WEBSITE_ID=<uuid-app-ancora-study>`
   - `UMAMI_LANDING_WEBSITE_ID=<uuid-landing-ancora-study>`

### 3.3 Mailgun Regione UE (`F-01`, `F-03`, `F-08`)

1. Accedi a [Mailgun](https://app.mailgun.com/) → **Send** → **Sending** → **Domains** → **Add New Domain**.
2. Inserisci `ancora.study` e seleziona obbligatoriamente **Domain region: EU** *(attenzione: la regione del dominio non si può cambiare dopo la creazione; l'endpoint corrispondente è `https://api.eu.mailgun.net`)*. Scegli chiave DKIM a **2048 bit**.
3. Configura i record DNS mostrati al Capitolo 2.1 e premi **Verify DNS Settings**.
4. Vai in **Domain Settings** → **Sending API keys** → **Add sending key**, copia la chiave generata e imposta in `/opt/ancora/infra/.env`:
   ```env
   MAIL_FROM=noreply@ancora.study
   MAILGUN_API_BASE_URL=https://api.eu.mailgun.net
   MAILGUN_DOMAIN=ancora.study
   MAILGUN_API_KEY=<chiave-sending-mailgun-eu>
   ```

### 3.4 Google Cloud — Accesso con Google (`F-06`, consenso incrementale)

> La console Google ha sostituito la vecchia pagina *OAuth consent screen* con **Google Auth Platform** (menu **Branding**, **Audience**, **Data Access**, **Clients**). I passaggi sotto usano i nomi nuovi; il vecchio percorso *APIs & Services → OAuth consent screen* porta comunque lì.

1. Apri [Google Cloud Console](https://console.cloud.google.com/) e crea un progetto dedicato (es. `Ancora Study`).
2. Apri **Google Auth Platform** (menu ☰ → *APIs & Services* → *OAuth consent screen*, oppure cerca «Google Auth Platform»). Se è la prima volta premi **Get started** e compila la procedura guidata:
   - **App information:** App name `Ancora Study` *(deve coincidere esattamente con il nome esposto sulla landing `https://ancora.study` e in `https://ancora.study/privacy`)* · User support email: la tua email.
   - **Audience:** *External*.
   - **Contact information:** la tua email.
   - Accetta le norme sui dati utente e premi **Create**.
3. **Branding** → completa e salva:
   - Application home page: `https://ancora.study`
   - Application privacy policy link: `https://ancora.study/privacy`
   - Application terms of service link: `https://ancora.study/terms`
   - **Authorized domains:** `ancora.study` *(copre anche `app.ancora.study` e `staging.ancora.study`)*.
4. **Data Access** → **Add or remove scopes**: seleziona **solo** `openid`, `.../auth/userinfo.email` e `.../auth/userinfo.profile`.
   - Se nella tabella compare solo `openid`, spunta quello e incolla le altre due nel riquadro **Manually add scopes**, una per riga, poi premi **Add to table**:
     ```text
     https://www.googleapis.com/auth/userinfo.email
     https://www.googleapis.com/auth/userinfo.profile
     ```
   - Controlla che tutte e tre siano spuntate (sono nella sezione *Your non-sensitive scopes*), premi **Update**, poi **Save** in fondo alla pagina.
   - L'elenco serve a Google per mostrare e verificare i permessi. Ancora chiede comunque `openid email profile` al momento del login, quindi questo passaggio non blocca l'accesso. *(Lo scope YouTube si aggiunge al §3.5.)*
5. **Audience** → **Publishing status**:
   - Con i soli scope `openid`/`email`/`profile` l'accesso con Google funziona per **tutti** gli utenti anche in stato *Testing*, senza elenco *Test users* e senza scadenza dei token.
   - Quando aggiungi lo scope YouTube (§3.5) valgono le regole di quel paragrafo.
6. **Clients** → **Create client**:
   - **Application type:** *Web application* · **Name:** `Ancora Web`.
   - **Authorized JavaScript origins:** non servono (il flusso è tutto lato server); puoi lasciarle vuote.
   - **Authorized redirect URIs** (devono coincidere **esattamente**, schema, host, porta e percorso; altrimenti Google risponde `redirect_uri_mismatch`):
     - `https://app.ancora.study/api/v1/auth/google/callback`
     - `https://app.ancora.study/api/v1/integrations/youtube/callback` *(serve dal §3.5, aggiungila subito)*
     - *(solo se usi staging)* le stesse due con `https://staging.ancora.study`.
   - Premi **Create**.
7. **Copia subito il Client secret.** Google mostra il secret **solo al momento della creazione** (poi resta visibile solo nelle ultime 4 cifre). Usa **Download JSON** oppure copialo in un gestore di password. Se lo perdi: apri il client → **Add secret**, aggiorna `.env`, poi disattiva ed elimina il vecchio secret.
8. Incolla i valori in `/opt/ancora/infra/.env`:
   ```env
   GOOGLE_CLIENT_ID=<id>.apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=<secret>
   ```
   Non serve impostare `GOOGLE_REDIRECT_URI`: `docker-compose.yml` lo ricava da `APP_PUBLIC_URL` (`${APP_PUBLIC_URL}/api/v1/auth/google/callback`). Quindi `APP_PUBLIC_URL` deve essere **esattamente** l'URL registrato al punto 6, senza `/` finale.
9. Ricrea il backend (vedi §4.3, «Variabili lette a runtime dal backend») e verifica con `curl -s https://app.ancora.study/api/v1/system/status`: deve riportare `"googleOAuthEnabled":true`.

**Per lo sviluppo sul PC** non usare questo client: crea un secondo client `Ancora Local` nello stesso progetto (vedi `README.md`, «Continua con Google in locale»). Così il secret di produzione non finisce sul PC e gli URI locali non stanno nel client di produzione.

### 3.4-bis GitHub — Accesso con GitHub (`F-09`, OAuth App PKCE)

L'accesso con GitHub è gratuito (`0 €`), non richiede revisione esterna e permette agli utenti provenienti da GitHub/LinkedIn di entrare già verificati (usando solo lo scope minimo `user:email`, senza mai salvare il token di accesso).

1. Vai su [GitHub Settings → Developer settings → OAuth Apps](https://github.com/settings/developers) e premi **New OAuth App**.
2. Compila i campi per la **produzione**:
   - **Application name:** `Ancora Study`
   - **Homepage URL:** `https://ancora.study`
   - **Authorization callback URL:** `https://app.ancora.study/api/v1/auth/github/callback`
   - *(Per lo sviluppo in locale crea una **seconda OAuth App** separata `Ancora Local` con callback `http://127.0.0.1:3000/api/v1/auth/github/callback`, così il segreto di produzione non esce mai dalla VPS.)*
3. Premi **Register application**, poi **Generate a new client secret** e copia `Client ID` e `Client Secret`.
4. Inseriscili in `/opt/ancora/infra/.env`:
   ```env
   GITHUB_CLIENT_ID=<client-id>
   GITHUB_CLIENT_SECRET=<client-secret>
   ```
   Non serve impostare `GITHUB_REDIRECT_URI`: `docker-compose.yml` lo ricava da `APP_PUBLIC_URL` (`${APP_PUBLIC_URL}/api/v1/auth/github/callback`).
5. Ricrea `backend-api` (vedi §4.3, `docker compose up -d --force-recreate backend-api`) e verifica con `curl -s https://app.ancora.study/api/v1/system/status`: deve riportare `"githubOAuthEnabled":true`.
   - *Nota self-hosting:* se `GOOGLE_CLIENT_ID` o `GITHUB_CLIENT_ID` sono vuoti, il relativo pulsante viene nascosto automaticamente nella schermata di login/registrazione.

### 3.5 Google Cloud — YouTube Data API v3 per sottotitoli del proprio canale (`F-70`, `F-71`, `NF-14`)

Ancora rispetta rigorosamente i Termini di Servizio di YouTube (`NF-14`): i video YouTube vengono riprodotti solo tramite il player incorporato ufficiale (senza mai scaricare flussi audio/video dai server YouTube) e le API ufficiali `captions.list` / `captions.download` vengono interrogate **solo** per i video caricati sul canale personale dell'utente che ha collegato il proprio canale.

1. Nello stesso progetto di [Google Cloud Console](https://console.cloud.google.com/), apri **APIs & Services** → **Library**, cerca **YouTube Data API v3** e premi **Enable**.
2. *(Consigliato per metadati, capitoli nella descrizione e **importazione di playlist YouTube pubbliche o non in lista**, `F-70`, `F-180`)* Vai in **APIs & Services** → **Credentials** → **Create Credentials** → **API key**:
   - In **API restrictions**, seleziona **Restrict key** e limita la chiave esclusivamente a **YouTube Data API v3**.
   - Incolla la chiave in `/opt/ancora/infra/.env` alla voce `YOUTUBE_API_KEY=<chiave-api>`.
   - *Nota quota:* `YOUTUBE_API_KEY` consuma ~`3–11` unità per playlist da 1–250 video, con cache in memoria da `5 minuti` lato backend (`playlist/preview` + `playlist/import` condividono lo stesso snapshot). Senza `YOUTUBE_API_KEY`, l'importazione di playlist funziona solo per gli utenti che hanno collegato il proprio canale YouTube OAuth (`F-71`).
3. **Google Auth Platform** → **Clients** → `Ancora Web`: controlla che tra gli **Authorized redirect URIs** ci sia `https://app.ancora.study/api/v1/integrations/youtube/callback` (aggiunto al §3.4, punto 6; con staging anche la variante `https://staging.ancora.study`). `YOUTUBE_OAUTH_REDIRECT_URI` viene ricavato da `APP_PUBLIC_URL` in `docker-compose.yml`, come per il login.
4. **Google Auth Platform** → **Data Access** → **Add or remove scopes**:
   - Aggiungi `https://www.googleapis.com/auth/youtube.force-ssl` *(necessario per `captions.list` e `captions.download` sui video del proprio canale)*; se non compare nell'elenco, incollalo in **Manually add scopes**. Premi **Update** → **Save**.
   - **Consenso incrementale:** Ancora **non** chiede mai questo permesso durante il normale *Continua con Google* (`F-06`), ma solo quando l'utente preme esplicitamente **Collega canale YouTube** in **Profilo** (`NF-14`). Alla disconnessione del canale, il backend revoca il token presso `https://oauth2.googleapis.com/revoke` e lo cancella dal database.
5. **Stato di pubblicazione e verifica** (*Audience* e *Verification Center*): `youtube.force-ssl` è uno scope **sensibile**, quindi cambia il comportamento:
   - **In stato *Testing*:** solo gli indirizzi in **Audience → Test users** (massimo 100) possono collegare il canale. Inoltre Google fa **scadere dopo 7 giorni** l'autorizzazione e il refresh token: dopo una settimana il canale va ricollegato da **Profilo** (in caso di token scaduto, Ancora mostra un avviso chiaro con collegamento diretto a Profilo senza disconnettere la sessione). Il login con Google non è toccato da questi limiti.
   - **Nota iPhone/iPad (PWA installata):** su iOS la PWA gira in un contenitore WebKit con cookie isolati rispetto a Safari. Se il collegamento OAuth del canale YouTube avviato dall'icona sulla schermata Home fallisce per sessione isolata, apri `https://app.ancora.study/profile` in **Safari** normale per completare il collegamento una volta sola.
   - **In produzione senza verifica:** gli utenti vedono l'avviso «app non verificata» e c'è un tetto di 100 utenti in tutto.
   - **Prima dell'apertura al pubblico:** imposta **Publish app** e invia la verifica dal **Verification Center**, indicando l'informativa `https://ancora.study/privacy` e spiegando l'uso di `captions.list`/`captions.download` solo sui video del canale dell'utente.

---

## 4. Scaricamento del codice e file `.env`

### 4.1 Clona il repository in `/opt/ancora`

```bash
sudo -u ancora git clone https://github.com/marcorocci/ancora.study.git /opt/ancora
cd /opt/ancora
```

### 4.2 Creazione e messa in sicurezza di `infra/.env`

Puoi generare automaticamente tutti i segreti crittografici casuali usando lo script idempotente incluso (`infra/scripts/generate-env.sh`):

```bash
cd /opt/ancora
sudo -u ancora chmod +x infra/scripts/*.sh
sudo -u ancora ./infra/scripts/generate-env.sh
```

> **Cosa fa `generate-env.sh`:** copia `infra/.env.example` in `infra/.env` (se non esiste già), imposta permessi `600` (leggibile solo dall'utente `ancora`), sostituisce solo i segnaposto `CHANGE_ME_...` con valori casuali generati da `openssl rand` senza mai sovrascrivere segreti già configurati, e genera `infra/garage/garage.toml` a partire da `garage.toml.template`.

#### Procedura manuale equivalente (anche senza script)

Se preferisci fare tutto a mano senza eseguire `generate-env.sh`:

```bash
cd /opt/ancora/infra
sudo -u ancora cp .env.example .env
sudo -u ancora chmod 600 .env
```

Genera ciascun segreto con i seguenti comandi e incollalo nella relativa riga di `/opt/ancora/infra/.env`:

| Variabile in `infra/.env` | Descrizione | Comando per generarla |
| --- | --- | --- |
| `DB_PASSWORD` | Password dell'utente PostgreSQL `ancora` | `openssl rand -hex 24` |
| `MASTER_ENCRYPTION_KEY` | Chiave master AES-256-GCM (32 byte in Base64) per cifrare chiavi BYOK e token OAuth (`NF-04`, `NF-14`) | `openssl rand -base64 32` |
| `GARAGE_RPC_SECRET` | Segreto RPC interno di Garage (32 byte esadecimali) | `openssl rand -hex 32` |
| `GARAGE_ADMIN_TOKEN` | Token API admin locale di Garage | `openssl rand -hex 32` |
| `GLITCHTIP_SECRET_KEY` | Chiave segreta Django di GlitchTip | `openssl rand -hex 32` |
| `UMAMI_APP_SECRET` | Segreto applicativo di Umami | `openssl rand -hex 32` |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | Coppia di chiavi P-256 in Base64URL per i promemoria Web Push (`F-56`) | `npx --yes web-push generate-vapid-keys --json` |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | Credenziali OAuth App GitHub per «Continua con GitHub» (`F-09`) | Creati al Capitolo 3.4-bis |
| `YOUTUBE_API_KEY` | Chiave ristretta a *YouTube Data API v3* per metadati, capitoli nella descrizione e importazione playlist pubbliche/non in lista (`F-70`, `F-79`, `F-180`) | Creata al Capitolo 3.5 |
| `MAX_PARALLEL_FFMPEG` | Tetto massimo di lavori `ffmpeg` in parallelo a bassa priorità `nice` (`NF-45`, predefinito `2`) | Già impostata a `2` in `.env.example` |
| `MAX_PARALLEL_OCR` / `OCR_JOBS_PER_PROCESS` | Tetto massimo di lavori `ocrmypdf` paralleli (`1`, `nice -n 15`, `OMP_THREAD_LIMIT=1`) e thread interni per processo (`1`) per proteggere CPU/RAM (`NF-45`) | Già impostate a `1` in `.env.example` |
| `OCR_AUTO_MAX_PAGES` / `OCR_MAX_PAGES` | Soglia di pagine scansionate per avvio OCR automatico (`80`) e tetto massimo assoluto per singolo OCR (`600`, oltre richiede suddivisione del PDF) | Già impostate a `80` / `600` in `.env.example` |
| `WORKER_JAVA_TOOL_OPTIONS` | Limite heap JVM sul solo container `backend-worker` (`-XX:MaxRAMPercentage=45.0`) per lasciare oltre `1 GB` di margine RAM a `ocrmypdf`/`tesseract`/`ffmpeg` dentro `mem_limit: 2g` | Già impostata in `.env.example` |
| `GUEST_DEMO_ENABLED` / `GUEST_DEMO_TTL_HOURS` / `GUEST_DEMO_MAX_ACTIVE` / `GUEST_DEMO_CLEANUP_CRON` | Sandbox demo 1-clic senza registrazione (`F-67`, ADR 0016): abilitazione (`true`), durata fissa (`24` ore), tetto massimo di sandbox contemporanee (`500`, kill-switch immediato impostando `GUEST_DEMO_ENABLED=false`) e frequenza pulizia oraria sul worker (`'0 37 * * * *'`, tra apici singoli in `.env` per compatibilità con `source` negli script di backup) | Già impostate in `.env.example` |
| `RATELIMIT_GUEST_CAPACITY` / `RATELIMIT_GUEST_WINDOW` | Rate limit per IP sulla creazione di nuove sessioni demo `POST /api/v1/auth/guest` (predefinito `5` richieste / `1h`) | Già impostate in `.env.example` |
| `S3_ACCESS_KEY` / `S3_SECRET_KEY` | Credenziali S3 dell'app verso Garage | Generate al Capitolo 6.2 da `garage key create` |

Se procedi a mano, crea anche `/opt/ancora/infra/garage/garage.toml` sostituendo `__GARAGE_RPC_SECRET__` e `__GARAGE_ADMIN_TOKEN__` coi due valori appena messi in `.env` e imposta `chmod 600 /opt/ancora/infra/garage/garage.toml`.

**Verifica permessi del file `.env`:**

```bash
stat -c "%a %U:%G %n" /opt/ancora/infra/.env
```

**Risultato atteso:** `600 ancora:ancora /opt/ancora/infra/.env`.

### 4.3 Come applicare modifiche a `infra/.env` quando lo stack è già acceso (`up -d`, mai `restart`)

Se aggiungi o cambi una variabile in `/opt/ancora/infra/.env` dopo il primo avvio (ad esempio `MAILGUN_API_KEY`, `GOOGLE_CLIENT_ID`, `YOUTUBE_API_KEY`, `VAPID_*`, `UMAMI_*` o `GLITCHTIP_*`):

> **Attenzione:** il comando `docker compose restart` **non** rilegge il file `.env` (riavvia i container con le vecchie variabili in memoria). Usa sempre **`docker compose ... up -d`**.

- **Variabili lette a runtime dal backend** (`MAILGUN_*`, `MAIL_FROM`, `GOOGLE_*`, `GITHUB_*`, `YOUTUBE_API_KEY`, `VAPID_*`, `GLITCHTIP_BACKEND_DSN`, `MAX_PARALLEL_FFMPEG`, `WORKER_PROCESS_TIMEOUT`, `GUEST_DEMO_*`, `RATELIMIT_GUEST_*`) — *nessuna ricompilazione, impiega pochi secondi e non tocca database né storage*:
  ```bash
  cd /opt/ancora
  sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml up -d backend-api backend-worker
  ```
- **Variabili incorporate al build statico del frontend / landing** (`UMAMI_SCRIPT_URL`, `UMAMI_WEBSITE_ID`, `UMAMI_LANDING_WEBSITE_ID`, `GLITCHTIP_FRONTEND_DSN`, `APP_PUBLIC_URL`) — *serve `--build` sui due container Nginx statici*:
  ```bash
  cd /opt/ancora
  sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml up -d --build frontend landing
  ```

---

## 5. Configurazione di Apache (Reverse Proxy + HTTPS + HSTS)

Questa configurazione **non tocca `apache2.conf` né gli altri siti attivi sulla VPS**.

> **Scegli UNO solo dei due percorsi dopo il passo 5.1:**
> - **Percorso A (`5.2A` — Consigliato se sul server usi Webmin + Virtualmin):** Virtualmin crea VirtualHost legati all'IP del server (`<VirtualHost IP_SERVER:443>`), che in Apache hanno priorità sui file manuali `<VirtualHost *:443>`, ed emette i certificati Let's Encrypt **prima ancora che Docker sia avviato** usando la propria cartella `public_html`. **Non** eseguire `a2ensite` dei file in `infra/apache/` se segui il Percorso A.
> - **Percorso B (`5.2B` — Server Apache standard senza Virtualmin):** usa `certbot --apache` e copia i file pronti da `/opt/ancora/infra/apache/` in `/etc/apache2/sites-available/`.

### 5.1 Abilita i moduli Apache necessari *(comune a entrambi i percorsi)*

```bash
sudo a2enmod proxy proxy_http headers ssl rewrite deflate brotli
sudo apache2ctl configtest
```

**Risultato atteso:** `Syntax OK`.

---

### 5.2A Percorso A — Server con Webmin e Virtualmin *(consigliato sul tuo server)*

La Landing Page (`ancora.study` + `www.ancora.study`), la Web App (`app.ancora.study`), Garage S3 (`files.ancora.study`) ed eventualmente GlitchTip (`errors.ancora.study`) girano tutti in Docker: le cartelle `public_html` create da Virtualmin servono **solo** per validare e rinnovare in automatico i certificati Let's Encrypt (`/.well-known/acme-challenge/`).

#### Passo 1 — Crea il Virtual Server e i Sub-server in Virtualmin

1. Apri **Virtualmin** → **Create Virtual Server** → **Top-level server**:
   - **Domain name:** `ancora.study` *(Virtualmin aggiunge automaticamente l'alias `www.ancora.study`)*.
   - **Enabled features:** lascia attivi **solo** **`Setup Apache website`** e **`Setup Apache SSL website`**. Disattiva *Setup DNS zone* (se gestisci il DNS dal registrar), *Accept mail for domain*, *Setup MySQL/MariaDB database* e *Webalizer/AWStats*.
   - Premi **Create Server**.
2. Crea ora i sottodomini selezionando `ancora.study` in alto a sinistra → **Create Virtual Server** → **Sub-server**:
   - Crea **`app.ancora.study`** (sempre solo *Apache website* + *Apache SSL website*).
   - Crea **`files.ancora.study`** (sempre solo *Apache website* + *Apache SSL website*).
   - *(Opzionale, per il cruscotto errori GlitchTip)* Crea **`errors.ancora.study`** (sempre solo *Apache website* + *Apache SSL website*).
3. *(Consigliato)* Poiché Ancora non usa PHP, per ciascuno dei server creati apri **Web Configuration** *(o Server Configuration)* → **PHP Options** e imposta **PHP script execution mode: Disabled** *(oppure None)*, così Virtualmin non inserisce handler `fcgi://` inutili.

#### Passo 2 — Emetti i certificati Let's Encrypt da Virtualmin *(prima di avviare Docker)*

Ora Apache risponde già sulle porte `80`/`443` per tutti i domini anche se i container Docker non sono ancora accesi:

1. Seleziona **`ancora.study`** → **Manage Virtual Server** *(o Server Configuration)* → **SSL Certificate** → scheda **Let's Encrypt**:
   - In **Request certificate for**, scegli **Domain names listed here** e verifica che siano elencati `ancora.study` e `www.ancora.study`.
   - Premi **Request Certificate**.
2. Ripeti per **`app.ancora.study`**, **`files.ancora.study`** *(ed eventualmente **`errors.ancora.study`**)*:
   - **Attenzione ai Sub-server:** nella scheda **Let's Encrypt** seleziona **Domain names listed here** e inserisci **solo** `app.ancora.study` *(senza `www.app.ancora.study`, che non ha record DNS; analogo per `files.ancora.study` senza `www.files.ancora.study`)*.
   - Premi **Request Certificate**.
3. Per ciascuno dei domini attiva il reindirizzamento automatico HTTP → HTTPS: **Web Configuration** *(o Server Configuration)* → **Website Options** → **Redirect all requests to SSL site?: Yes** → **Save**.

#### Passo 3 — Incolla le direttive Reverse Proxy nel sito SSL (`:443`) di ciascun dominio

Per ogni dominio in Virtualmin apri **Web Configuration** *(o Services)* → **Configure SSL Website** → **Edit Directives**, scorri in fondo **fuori dai blocchi `<Directory ...>`** e incolla il relativo blocco **subito prima della riga finale `</VirtualHost>`**.

> **Nota porte personalizzate:** nei blocchi seguenti sono indicate le porte predefinite (`8080`, `3000`, `3002`, `3900`, `8000`, `3001`). Se al **Capitolo 1.3** hai scelto il blocco alternativo `2xxxx`, sostituisci i numeri con quelli messi in `infra/.env` (`28080`, `23000`, `23002`, `23900`, `28000`, `23001`).
> La riga **`ProxyPass /.well-known/acme-challenge/ !`** va lasciata **sempre per prima**, così i rinnovi automatici Let's Encrypt di Virtualmin ogni 60 giorni continuano a funzionare senza mai spegnere il proxy.

1. **Direttive SSL per `ancora.study` *(Landing Page IT/EN + redirect canonico `www`)*:**
   ```apache
   # Redirect canonico 301: www.ancora.study -> https://ancora.study
   RewriteEngine On
   RewriteCond %{HTTP_HOST} ^www\.ancora\.study$ [NC]
   RewriteCond %{REQUEST_URI} !^/\.well-known/acme-challenge/
   RewriteRule ^ https://ancora.study%{REQUEST_URI} [R=301,L]

   # NF-01: HSTS e header di sicurezza
   Header always set Strict-Transport-Security "max-age=31536000; includeSubDomains"
   Header always set X-Content-Type-Options "nosniff"
   Header always set Referrer-Policy "strict-origin-when-cross-origin"
   Header always set X-Frame-Options "SAMEORIGIN"

   ProxyPreserveHost On
   RequestHeader set X-Forwarded-Proto "https"

   # Mantieni libero ACME Let's Encrypt di Virtualmin
   ProxyPass /.well-known/acme-challenge/ !

   # Statistiche aggregate Umami ospitate in UE (caricate sulla landing solo previo consenso)
   ProxyPass /stats/ http://127.0.0.1:3001/ retry=0 timeout=15
   ProxyPassReverse /stats/ http://127.0.0.1:3001/

   # Landing Page statica SEO (IT / EN + Privacy + Cookie Policy + Termini)
   ProxyPass / http://127.0.0.1:3002/ retry=0 timeout=15
   ProxyPassReverse / http://127.0.0.1:3002/

   <IfModule mod_brotli.c>
       AddOutputFilterByType BROTLI_COMPRESS text/html text/plain text/css application/javascript text/javascript application/json application/xml image/svg+xml
   </IfModule>
   <IfModule mod_deflate.c>
       AddOutputFilterByType DEFLATE text/html text/plain text/css application/javascript text/javascript application/json application/xml image/svg+xml
   </IfModule>
   ```

2. **Direttive SSL per `app.ancora.study` *(Web App PWA + API REST + Streaming SSE AI)*:**
   ```apache
   # NF-01: HSTS e header di sicurezza
   Header always set Strict-Transport-Security "max-age=31536000; includeSubDomains"
   Header always set X-Content-Type-Options "nosniff"
   Header always set Referrer-Policy "strict-origin-when-cross-origin"

   # Limite corpo richieste API (i file grandi vanno direttamente su files.ancora.study)
   LimitRequestBody 26214400

   ProxyPreserveHost On
   RequestHeader set X-Forwarded-Proto "https"
   RequestHeader set X-Forwarded-Port "443"

   # Mantieni libero ACME Let's Encrypt di Virtualmin
   ProxyPass /.well-known/acme-challenge/ !

   # Esclude gli stream SSE AI dalla compressione per evitare qualsiasi buffering
   SetEnvIfNoCase Request_URI "^/api/v1/ai/" no-gzip dont-vary

   # Streaming Server-Sent Events per risposte AI (F-44): disattiva il buffering del proxy
   <Location "/api/v1/ai/actions">
       ProxyPass http://127.0.0.1:8080/api/v1/ai/actions flushpackets=on retry=0 timeout=300
       ProxyPassReverse http://127.0.0.1:8080/api/v1/ai/actions
       SetEnv proxy-sendcl 1
       SetEnv no-gzip 1
   </Location>

   # Trascrizione audio/video fino a 2 ore in blocchi (F-74) e importazione URL media (F-72)
   <Location "/api/v1/media/">
       ProxyPass http://127.0.0.1:8080/api/v1/media/ retry=0 timeout=600
       ProxyPassReverse http://127.0.0.1:8080/api/v1/media/
   </Location>

   # API REST Spring Boot e Health Check Actuator (NF-41)
   ProxyPass /api/ http://127.0.0.1:8080/api/ retry=0 timeout=60
   ProxyPassReverse /api/ http://127.0.0.1:8080/api/

   ProxyPass /actuator/health http://127.0.0.1:8080/actuator/health retry=0 timeout=10
   ProxyPassReverse /actuator/health http://127.0.0.1:8080/actuator/health

   # Statistiche anonime senza cookie Umami (NF-44)
   ProxyPass /stats/ http://127.0.0.1:3001/ retry=0 timeout=15
   ProxyPassReverse /stats/ http://127.0.0.1:3001/

   # Frontend statico React PWA
   ProxyPass / http://127.0.0.1:3000/ retry=0 timeout=30
   ProxyPassReverse / http://127.0.0.1:3000/

   <IfModule mod_brotli.c>
       AddOutputFilterByType BROTLI_COMPRESS text/html text/plain text/css application/javascript text/javascript application/json image/svg+xml
   </IfModule>
   <IfModule mod_deflate.c>
       AddOutputFilterByType DEFLATE text/html text/plain text/css application/javascript text/javascript application/json image/svg+xml
   </IfModule>
   ```

3. **Direttive SSL per `files.ancora.study` *(Garage S3 URL firmati + HTTP 206 Range + CORS)*:**
   ```apache
   Header always set Strict-Transport-Security "max-age=31536000; includeSubDomains"
   Header always set X-Content-Type-Options "nosniff"

   # Caricamento fino a 2 GB per i video (F-72) e parti S3 multipart (F-10)
   LimitRequestBody 2147483648

   # CORS restrittivo per PDF.js, foliate-js (HttpRangeReader) e caricamenti diretti da app.ancora.study
   SetEnvIf Origin "^https://(app\.|staging\.)?ancora\.study$" ALLOWED_ORIGIN=$0
   Header always set Access-Control-Allow-Origin "%{ALLOWED_ORIGIN}e" env=ALLOWED_ORIGIN
   Header always set Access-Control-Allow-Methods "GET, HEAD, PUT, POST, OPTIONS" env=ALLOWED_ORIGIN
   Header always set Access-Control-Allow-Headers "Authorization, Content-Type, Content-MD5, Range, If-Match, If-None-Match, x-amz-content-sha256, x-amz-date, x-amz-acl" env=ALLOWED_ORIGIN
   Header always set Access-Control-Expose-Headers "Accept-Ranges, Content-Length, Content-Range, ETag" env=ALLOWED_ORIGIN
   Header always set Vary "Origin"

   RewriteEngine On
   RewriteCond %{REQUEST_METHOD} OPTIONS
   RewriteRule ^(.*)$ $1 [R=204,L]

   # Disattiva compressione sui flussi binari per preservare Content-Length e HTTP 206 Range
   SetEnv no-gzip 1
   SetEnv no-brotli 1

   # Importante per le firme AWS SigV4: passa l'URI originale non alterato a Garage
   ProxyPreserveHost On
   AllowEncodedSlashes NoDecode
   ProxyPass /.well-known/acme-challenge/ !
   ProxyPass / http://127.0.0.1:3900/ nocanon retry=0 timeout=600
   ProxyPassReverse / http://127.0.0.1:3900/
   ```

4. **Direttive SSL per `errors.ancora.study` *(opzionale — GlitchTip)*:**
   ```apache
   Header always set Strict-Transport-Security "max-age=31536000; includeSubDomains"
   Header always set X-Content-Type-Options "nosniff"
   Header always set X-Robots-Tag "noindex, nofollow"

   ProxyPreserveHost On
   RequestHeader set X-Forwarded-Proto "https"

   ProxyPass /.well-known/acme-challenge/ !
   ProxyPass / http://127.0.0.1:8000/ retry=0 timeout=60
   ProxyPassReverse / http://127.0.0.1:8000/
   ```

#### Passo 4 — Verifica configurazione Apache e ricarica

```bash
sudo apache2ctl configtest
sudo systemctl reload apache2
```

**Risultato atteso:** `Syntax OK` e ricaricamento completato senza errori. *(Se apri ora `https://ancora.study` prima di eseguire il Capitolo 6 vedrai un lucchetto HTTPS valido con `503 Service Unavailable`: è normale e conferma che certificato SSL e Reverse Proxy sono pronti in attesa dell'avvio dei container Docker al Capitolo 6.)*

---

### 5.2B Percorso B — Server Apache standard senza Virtualmin (`certbot` + `sites-available`)

Usa questo percorso **solo** se la VPS **non** utilizza Virtualmin per gestire Apache:

1. Copia e abilita i VirtualHost pronti da `/opt/ancora/infra/apache/` *(se hai cambiato le porte in `infra/.env`, aggiorna prima le righe `127.0.0.1:...` nei tre file `.conf`)* e genera i certificati Let's Encrypt:
   ```bash
   sudo certbot certonly --apache -d ancora.study -d www.ancora.study
   sudo certbot certonly --apache -d app.ancora.study
   sudo certbot certonly --apache -d files.ancora.study

   sudo cp /opt/ancora/infra/apache/ancora.study.conf /etc/apache2/sites-available/ancora.study.conf
   sudo cp /opt/ancora/infra/apache/app.ancora.study.conf /etc/apache2/sites-available/app.ancora.study.conf
   sudo cp /opt/ancora/infra/apache/files.ancora.study.conf /etc/apache2/sites-available/files.ancora.study.conf

   sudo a2ensite ancora.study.conf app.ancora.study.conf files.ancora.study.conf
   sudo apache2ctl configtest
   sudo systemctl reload apache2
   ```
2. **Verifica certificati e stato Apache:**
   ```bash
   sudo ls -l /etc/letsencrypt/live/ancora.study/fullchain.pem
   sudo ls -l /etc/letsencrypt/live/app.ancora.study/fullchain.pem
   sudo ls -l /etc/letsencrypt/live/files.ancora.study/fullchain.pem
   sudo systemctl status apache2 --no-pager
   ```

---

## 6. Primo avvio

### 6.1 Avvio del database e di Garage

Avvia inizialmente PostgreSQL 17 e Garage:

```bash
cd /opt/ancora
sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml up -d postgres garage
```

Verifica i database (`ancora`, `umami`, `glitchtip`) e l'estensione `pgvector` con lo script idempotente `init-db.sh`:

```bash
sudo -u ancora ./infra/scripts/init-db.sh
```

*(Senza script: `sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml exec postgres psql -U ancora -d ancora -c '\dx'` deve elencare `pgcrypto` e `vector` dopo la migrazione Flyway.)*

### 6.2 Inizializzazione di Garage (layout, bucket `ancora-files`, chiavi S3)

Esegui lo script idempotente `init-garage.sh`, che assegna il ruolo al nodo Garage, crea il bucket `ancora-files`, genera la chiave S3 e aggiorna `S3_ACCESS_KEY` e `S3_SECRET_KEY` in `infra/.env`:

```bash
cd /opt/ancora
sudo -u ancora ./infra/scripts/init-garage.sh
```

#### Procedura manuale equivalente (senza script)

1. Leggi il Node ID:
   ```bash
   sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml exec garage /garage status
   ```
2. Assegna layout, crea bucket e chiave:
   ```bash
   sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml exec garage /garage layout assign -z eu1 -c 500G <NODE_ID>
   sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml exec garage /garage layout apply --version 1
   sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml exec garage /garage bucket create ancora-files
   sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml exec garage /garage key create ancora-app-key
   sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml exec garage /garage bucket allow --read --write --owner ancora-files --key ancora-app-key
   ```
3. Copia `Key ID` e `Secret key` mostrati a schermo dentro `S3_ACCESS_KEY` e `S3_SECRET_KEY` in `/opt/ancora/infra/.env`.

### 6.3 Avvio completo di tutti i servizi (`NF-42`)

```bash
cd /opt/ancora
sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml up -d --build
sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml exec glitchtip-web ./manage.py migrate
```

All'avvio di `backend-api`, **Flyway** applica automaticamente tutte le migrazioni (`V1__initial_foundation.sql`..`V21__ocr_progress_and_cancel.sql`). L'immagine Docker `ancora-backend` include già al proprio interno `qpdf` (per linearizzare i PDF, `NF-21`), `ocrmypdf` + `tesseract-ocr` (`ita`, `eng`, `fra`, `deu`, `spa`, `hrv`, `srp-latn`, `script-latn` e `script-cyrl`, avviati su richiesta dell'utente con `OCR_AUTO_ENQUEUE=false`, eseguiti a bassa priorità su coda separata con `MAX_PARALLEL_OCR=1` e `OMP_THREAD_LIMIT=1`, `NF-45`), `pandoc` (eseguito con `--sandbox` nel container `backend-worker` senza porte pubbliche, `NF-08`), `ffmpeg` + `ffprobe` (estrazione audio Opus ~48 kbps `F-77`/`NF-27`, video leggero H.264 480p `+faststart` `F-80` e spezzettamento audio per `gpt-4o-transcribe` `F-74`, limitati a **massimo 2 lavori `ffmpeg` in parallelo** a bassa priorità `nice` per non rallentare la VPS, `NF-45`), oltre al codec nativo WebP per generare le copertine `<= 400 px` (`NF-23`).

Il servizio interno **`libretranslate`** (`mem_limit: 2g` secondo `NF-45`, non esposto su porte pubbliche) scarica automaticamente al primo avvio nel volume persistente `libretranslate_models` i soli modelli linguistici elencati in `LIBRETRANSLATE_LANGS` (`it,en,fr,de,es`, `F-36`). Puoi verificarne il completamento con:

```bash
sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml logs --tail=20 libretranslate
```

### 6.4 Creazione / promozione del primo utente amministratore

1. Apri `https://app.ancora.study/register`, registra il tuo account personale e conferma l'email cliccando sul link ricevuto.
2. Promuovi il tuo account al ruolo `admin` direttamente in PostgreSQL:
   ```bash
   cd /opt/ancora
   sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml \
     exec postgres psql -U ancora -d ancora \
     -c "UPDATE users SET role = 'admin' WHERE LOWER(email) = LOWER('tua-email@esempio.it');"
   ```
3. Verifica con `SELECT email, role, email_verified_at FROM users;` che la colonna `role` mostri `admin`.

---

## 7. Verifiche

Esegui lo script di controllo `infra/scripts/check-health.sh` *(legge automaticamente anche eventuali porte personalizzate da `infra/.env`)*:

```bash
cd /opt/ancora
PUBLIC_DOMAIN=app.ancora.study ./infra/scripts/check-health.sh
```

Oppure verifica manualmente ciascun punto *(sostituisci `8080` se hai cambiato `API_PORT`)*:

```bash
# 1. Stato dei container (tutti Up / healthy)
sudo -u ancora docker compose --env-file /opt/ancora/infra/.env -f /opt/ancora/infra/docker-compose.yml ps

# 2. Health check locale del backend (atteso: {"status":"UP"})
curl -fsS http://127.0.0.1:8080/actuator/health && echo

# 3. Redirect HTTP -> HTTPS e redirect canonico www -> ancora.study (atteso: 301 Moved Permanently)
curl -I http://ancora.study/
curl -I http://app.ancora.study/
curl -I https://www.ancora.study/

# 4. Landing Page IT/EN e informative legali pubbliche (atteso: HTTP/2 200)
curl -fsSI https://ancora.study/ | head -n 1
curl -fsSI https://ancora.study/en/ | head -n 1
curl -fsSI https://ancora.study/privacy | head -n 1
curl -fsSI https://ancora.study/cookie-policy | head -n 1
curl -fsSI https://ancora.study/terms | head -n 1

# 5. HTTPS + HSTS + Health pubblico dell'app tramite Apache (atteso: HTTP/2 200 + strict-transport-security)
curl -fsSI https://app.ancora.study/actuator/health

# 6. Stato API v1 pubblico (googleOAuthEnabled e githubOAuthEnabled: true se configurati)
curl -fsS https://app.ancora.study/api/v1/system/status && echo
```

Inoltre verifica dal tuo telefono su `https://app.ancora.study`:
1. Registrazione con email → ricezione entro pochi secondi dell'email firmata DKIM da `noreply@ancora.study` (Mailgun UE, non in spam) → atterraggio su `/welcome` con avviso verifica e tasto «Rinvia email» → clic sul link email → scomparsa del banner di verifica.
2. Recupero password da `/forgot-password` → ricezione link valido 1 ora → cambio password riuscito.
3. Pulsanti **Continua con Google** e **Continua con GitHub** in cima a `/login` e `/register` → redirect al provider → ritorno su `/` (`/welcome` per un nuovo utente dopo `/register/complete-google` o `/register/complete-github`, oppure Libreria/Studio per un utente esistente).
   - *(Verifica P0 #5 prima della beta chiusa)* Controlla anche la consegna reale delle notifiche Web Push (`VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`, §4.2) abilitando il promemoria in **Profilo** su PWA installata.
4. **Caricamento e pipeline documenti (`F-10`–`F-15`, `NF-05`, `NF-08`):**
   - Premi **+ Aggiungi** → **Carica un file** e seleziona un PDF e un DOCX/EPUB: la barra di avanzamento invia i blocchi direttamente a `https://files.ancora.study` tramite URL firmati S3; entro pochi secondi `backend-worker` porta il documento a stato `ready` con miniatura WebP visibile in Libreria.
   - Verifica che provando ad aprire direttamente un oggetto su `https://files.ancora.study/ancora-files/...` **senza** i parametri di firma compaia `403 Forbidden` (`NF-05`).
   - Controlla i log del worker in caso di verifica:
     ```bash
     sudo -u ancora docker compose --env-file /opt/ancora/infra/.env -f /opt/ancora/infra/docker-compose.yml logs --tail=50 backend-worker
     ```
5. **Lettori PDF ed Ebook, Range Request `206` e sincronizzazione posizione (`F-20`–`F-24`, `NF-06`, `NF-20`–`NF-22`, `NF-26`):**
   - Apri un PDF e un EPUB da `https://app.ancora.study`: nella scheda **Rete / Network** degli Strumenti Sviluppatore verifica che le chiamate verso `https://files.ancora.study/ancora-files/...` usino l'header `Range: bytes=...` e ricevano `206 Partial Content` scaricando solo i blocchi da 64 KB o il singolo capitolo corrente.
   - Verifica che su un EPUB l'elemento `<iframe data-testid="ebook-sandbox-iframe">` abbia `sandbox="allow-same-origin"` (senza `allow-scripts`, `NF-06`).
   - Avanza di qualche pagina sul telefono e imposta il tema **Seppia** da `Aa`; apri `https://app.ancora.study/library` sul PC e verifica che la card **Continua a leggere** riparta dallo stesso punto e con le stesse preferenze (`F-21`–`F-23`).

6. **Video, audio, trascrizione OpenAI BYOK, flashcard a minutaggio e Solo audio (`F-70`–`F-80`, `NF-13`, `NF-14`, `NF-27`, `NF-45`):**
   - Premi **+ Aggiungi** e carica un file `.mp4` o `.mp3` (anche insieme a un `.srt`/`.vtt` con lo stesso nome): entro pochi secondi `backend-worker` estrae la traccia audio Opus leggera (`~48 kbps`, `NF-27`) rendendo subito riproducibile il contenuto, e avvia in secondo piano la codifica H.264 `480p` con `+faststart` (`F-80`).
   - Con una chiave **OpenAI** configurata in **Profilo**, apri una lezione senza sottotitoli e premi **Trascrivi con AI**: verifica che compaia la stima preventiva del costo in USD e, alla prima esecuzione, la richiesta di consenso esplicito all'invio dell'audio a OpenAI (`F-74`, `NF-13`).
   - Seleziona un passaggio nella trascrizione sincronizzata, crea una flashcard in 2 tocchi e avvia il ripasso da **Studio**: dopo *Mostra risposta*, premi **Apri nel video** e verifica che il player riparta esattamente dal secondo del segmento di origine (`F-78`).
   - Attiva **Solo audio** o imposta negli Strumenti Sviluppatore il profilo di rete **Slow 3G**: verifica che l'audio Opus parta entro `5 s` (`NF-27`).

---

## 8. Sicurezza e ambiente `staging.ancora.study`

### 8.1 Firewall (`ufw`) con convivenza dei servizi esistenti

Esporre all'esterno solo `22` (SSH), `80` (HTTP redirect Let's Encrypt) e `443` (HTTPS Apache).

> **Attenzione prima di attivare `ufw`:** se raggiungi Webmin (`10000`) o Calibre direttamente via IP pubblico invece che dietro tunnel SSH o Apache, autorizza anche quelle porte (meglio se limitate al tuo IP) **prima** di dare `ufw enable`.

```bash
sudo apt-get update && sudo apt-get install -y ufw
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 22/tcp comment 'SSH'
sudo ufw allow 80/tcp comment 'Apache HTTP'
sudo ufw allow 443/tcp comment 'Apache HTTPS'
# Opzionale se usi Webmin direttamente senza tunnel SSH:
# sudo ufw allow from IL_TUO_IP to any port 10000 proto tcp comment 'Webmin'
sudo ufw --force enable
sudo ufw status verbose
```

**Risultato atteso:** `Status: active` con sole porte `22/tcp`, `80/tcp` e `443/tcp` aperte verso Internet.

### 8.2 Protezione brute-force con `fail2ban`

```bash
sudo apt-get install -y fail2ban
sudo tee /etc/fail2ban/jail.d/ancora.local >/dev/null <<'EOF'
[DEFAULT]
bantime = 1h
findtime = 10m
maxretry = 5

[sshd]
enabled = true

[apache-auth]
enabled = true
port = http,https
logpath = /var/log/apache2/*error.log
EOF
sudo systemctl enable --now fail2ban
sudo fail2ban-client status
```

**Risultato atteso:** jail `sshd` e `apache-auth` attive.

### 8.3 Aggiornamenti automatici di sicurezza del sistema operativo

```bash
sudo apt-get install -y unattended-upgrades apt-listchanges
sudo dpkg-reconfigure -f noninteractive unattended-upgrades
sudo unattended-upgrade --dry-run --debug | tail -n 10
```

### 8.4 Controllo che nessun container Docker sia esposto su `0.0.0.0`

In `infra/docker-compose.yml` tutte le porte pubblicate usano esplicitamente il prefisso `127.0.0.1:` (così Docker non apre varchi nella catena `iptables` verso l'esterno). Verificalo con:

```bash
sudo ss -tulpn | grep -E 'docker-proxy'
```

**Risultato atteso:** ogni riga `docker-proxy` mostra `127.0.0.1:8080`, `127.0.0.1:3000`, `127.0.0.1:3002`, `127.0.0.1:3900`, `127.0.0.1:3903`, `127.0.0.1:8000`, `127.0.0.1:3001` *(oppure le porte `2xxxx` scelte al Capitolo 1.3)* e **nessuna** voce `0.0.0.0:` o `[::]:`.

### 8.5 Ambiente di prova `staging.ancora.study` sulla stessa VPS

Per provare ogni rilascio con dati finti e chiavi di test senza toccare la produzione:

1. Crea i record DNS `A`/`AAAA` per `staging.ancora.study` e `files-staging.ancora.study` verso la stessa VPS.
2. Clona una seconda copia isolata in `/opt/ancora-staging`:
   ```bash
   sudo mkdir -p /opt/ancora-staging && sudo chown ancora:ancora /opt/ancora-staging
   sudo -u ancora git clone https://github.com/marcorocci/ancora.study.git /opt/ancora-staging
   cd /opt/ancora-staging
   sudo -u ancora ./infra/scripts/generate-env.sh
   ```
3. Modifica `/opt/ancora-staging/infra/.env` impostando porte locali dedicate e dominio staging:
   ```ini
   APP_ENV=staging
   APP_PUBLIC_URL=https://staging.ancora.study
   APP_FILES_URL=https://files-staging.ancora.study
   API_PORT=18080
   FRONTEND_PORT=13000
   LANDING_PORT=13002
   GARAGE_S3_PORT=13900
   GARAGE_ADMIN_PORT=13903
   GLITCHTIP_PORT=18000
   UMAMI_PORT=13001
   ```
4. Avvia lo stack con nome progetto Compose separato (`-p ancora-staging`) così volumi e rete restano completamente isolati dalla produzione:
   ```bash
   sudo -u ancora docker compose -p ancora-staging \
     --env-file /opt/ancora-staging/infra/.env \
     -f /opt/ancora-staging/infra/docker-compose.yml up -d --build
   ```
5. Configura i due sottodomini `staging.ancora.study` e `files-staging.ancora.study` su Virtualmin *(Percorso 5.2A)* oppure tramite `staging.ancora.study.conf` *(Percorso 5.2B)* puntando a `127.0.0.1:13000`, `127.0.0.1:18080` e `127.0.0.1:13900`.

---

## 9. Backup e ripristino cifrato con `restic` (`NF-40`)

Ancora salva ogni notte una copia cifrata AES-256 (tramite `restic`) sia di **PostgreSQL** (`ancora`, `umami`, `glitchtip`) sia dei volumi **Garage** (`meta` + `data`):
- **14 giorni** di storico in locale sulla VPS (`/var/backups/ancora-restic`);
- **30 giorni** di storico su uno storage esterno nell'Unione Europea (`RESTIC_REPOSITORY_REMOTE`);
- **ripristino automatico notturno di prova** in un container PostgreSQL 17 temporaneo isolato (`restore-verify-restic.sh`).

### 9.1 Installazione di `restic` e preparazione cartella locale

```bash
sudo apt-get update && sudo apt-get install -y restic
sudo mkdir -p /var/backups/ancora-restic
sudo chown -R ancora:ancora /var/backups/ancora-restic
sudo chmod 700 /var/backups/ancora-restic
```

### 9.2 Configurazione dello storage esterno in UE e custodia della password

Scegli uno storage esterno situato nell'UE (ad esempio **Hetzner Storage Box** in Germania/Finlandia via SFTP oppure **Backblaze B2 EU Central `eu-central-003` / Scaleway Parigi** via S3):

- **Opzione A — Hetzner Storage Box (SFTP in UE):**
  1. Genera una chiave SSH dedicata per l'utente `ancora`:
     ```bash
     sudo -u ancora ssh-keygen -t ed25519 -N "" -f /home/ancora/.ssh/id_storagebox
     sudo -u ancora ssh-copy-id -p 23 -s -i /home/ancora/.ssh/id_storagebox uXXXXXX@uXXXXXX.your-storagebox.de
     ```
  2. Imposta in `/opt/ancora/infra/.env`:
     ```ini
     RESTIC_REPOSITORY_REMOTE=sftp://uXXXXXX@uXXXXXX.your-storagebox.de:23/ancora-restic
     ```

- **Opzione B — Bucket S3 compatibile in UE (es. Backblaze B2 Francoforte/Amsterdam):**
  Imposta in `/opt/ancora/infra/.env`:
  ```ini
  RESTIC_REPOSITORY_REMOTE=s3:https://s3.eu-central-003.backblazeb2.com/NOME-BUCKET-BACKUP/ancora-restic
  AWS_ACCESS_KEY_ID=LA_TUA_KEY_ID_BACKUP
  AWS_SECRET_ACCESS_KEY=LA_TUA_APPLICATION_KEY_BACKUP
  ```

> **Custodia obbligatoria dei segreti fuori dalla VPS:** copia subito in un gestore di password sicuro (1Password / Bitwarden / KeePass su disco esterno) due valori presenti in `/opt/ancora/infra/.env`:
> 1. `RESTIC_PASSWORD` — senza questa password i backup esterni su SFTP/S3 sono matematicamente indecifrabili se la VPS andasse persa;
> 2. `MASTER_ENCRYPTION_KEY` — necessaria dopo un ripristino per decifrare le chiavi API BYOK e i token OAuth degli utenti.

### 9.3 Primo backup manuale, verifica di ripristino e pianificazione `cron`

Esegui subito una prova manuale completa dei due script inclusi nel repository:

```bash
sudo -u ancora /opt/ancora/infra/scripts/backup-restic.sh
sudo -u ancora /opt/ancora/infra/scripts/restore-verify-restic.sh
```

**Risultato atteso:**
- `backup-restic.sh` stampa `[OK] Backup cifrato completato (...)` dopo aver creato lo snapshot locale (14 gg) e quello esterno UE (30 gg) ed eseguito `restic check`;
- `restore-verify-restic.sh` estrae l'ultimo snapshot, avvia un container temporaneo `pgvector/pgvector:pg17`, esegue `pg_restore`, legge il conteggio righe di `system_info`, `users` e `documents`, rimuove il container temporaneo e stampa `[OK] Verifica ripristino completata`.

Attiva ora la pianificazione giornaliera automatica (backup alle `03:15`, ripristino di prova alle `04:00` con avviso email via Mailgun UE in caso di errore):

```bash
sudo tee /etc/cron.d/ancora-backup >/dev/null <<'EOF'
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/sbin:/bin:/usr/sbin:/usr/bin

15 3 * * * ancora /opt/ancora/infra/scripts/backup-restic.sh >> /var/log/ancora-backup.log 2>&1
0 4 * * * ancora /opt/ancora/infra/scripts/restore-verify-restic.sh >> /var/log/ancora-backup.log 2>&1 || echo "ERRORE verifica backup Ancora su $(hostname)" | logger -t ancora-backup-error
EOF
sudo chmod 644 /etc/cron.d/ancora-backup
sudo touch /var/log/ancora-backup.log && sudo chown ancora:ancora /var/log/ancora-backup.log
```

### 9.4 Procedura completa di ripristino da zero su una nuova VPS (Disaster Recovery)

Se la VPS dovesse rompersi e dovessi ripartire da una macchina Ubuntu 24.04 pulita:

1. Esegui i Capitoli **1**, **2**, **5** (prerequisiti, DNS puntati al nuovo IP, Apache + Certbot) e clona il repository in `/opt/ancora`.
2. Ricrea `/opt/ancora/infra/.env` inserendo i valori custoditi di `RESTIC_PASSWORD`, `RESTIC_REPOSITORY_REMOTE` e `MASTER_ENCRYPTION_KEY`, poi genera `garage.toml` con `./infra/scripts/generate-env.sh`.
3. Estrai l'ultimo snapshot cifrato dallo storage esterno UE:
   ```bash
   sudo mkdir -p /tmp/ancora-dr && sudo chmod 700 /tmp/ancora-dr
   set -a && source /opt/ancora/infra/.env && set +a
   restic -r "${RESTIC_REPOSITORY_REMOTE}" snapshots
   restic -r "${RESTIC_REPOSITORY_REMOTE}" restore latest --target /tmp/ancora-dr
   SNAP_ROOT="$(dirname "$(find /tmp/ancora-dr -name 'backup-manifest.json' -print -quit)")"
   ls -lh "${SNAP_ROOT}/postgres" "${SNAP_ROOT}/garage"
   ```
4. Avvia solo `postgres` e `garage`, ripristina database e blocchi oggetti:
   ```bash
   cd /opt/ancora
   sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml up -d postgres garage
   sleep 8
   sudo -u ancora ./infra/scripts/init-db.sh

   # Ripristino database principale ancora (e opzionalmente umami / glitchtip)
   sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml exec -T postgres \
     psql -U "${DB_USER:-ancora}" -d postgres -c "DROP DATABASE IF EXISTS ancora; CREATE DATABASE ancora OWNER ${DB_USER:-ancora};"
   sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml exec -T postgres \
     psql -U "${DB_USER:-ancora}" -d ancora -c "CREATE EXTENSION IF NOT EXISTS vector;"
   sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml exec -T postgres \
     pg_restore -U "${DB_USER:-ancora}" -d ancora --no-owner --no-privileges --exit-on-error \
     < "${SNAP_ROOT}/postgres/ancora.dump"

   # Ripristino metadati e blocchi oggetti di Garage
   sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml stop garage
   GARAGE_CID="$(sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml ps -aq garage)"
   docker cp "${SNAP_ROOT}/garage/meta/." "${GARAGE_CID}:/var/lib/garage/meta/"
   docker cp "${SNAP_ROOT}/garage/data/." "${GARAGE_CID}:/var/lib/garage/data/"
   sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml start garage
   ```
5. Avvia il resto dello stack, verifica la salute e rimuovi la cartella temporanea:
   ```bash
   sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml up -d
   sudo -u ancora ./infra/scripts/check-health.sh
   sudo rm -rf /tmp/ancora-dr
   ```

**Verifica:** apri `https://app.ancora.study`, accedi col tuo account e apri un PDF o una lezione già caricata prima del disastro.

---

## 10. Aggiornamenti e rollback

### 10.1 Installare una nuova versione con tag esplicito

Ogni rilascio usa un tag Git semantico (es. `v0.9.0`) salvato in `APP_VERSION` dentro `infra/.env`, così le immagini locali `ancora-backend:0.9.0`, `ancora-frontend:0.9.0` e `ancora-landing:0.9.0` restano disponibili per tornare indietro in pochi secondi.

```bash
cd /opt/ancora

# 1. Backup cifrato preventivo immediato prima dell'aggiornamento
sudo -u ancora ./infra/scripts/backup-restic.sh

# 2. Scarica il nuovo tag verificato su staging
sudo -u ancora git fetch --tags origin
sudo -u ancora git checkout v0.9.0

# 3. Aggiorna APP_VERSION in infra/.env
sudo -u ancora sed -i 's/^APP_VERSION=.*/APP_VERSION=0.9.0/' infra/.env

# 4. Ricostruisci le immagini taggate e riavvia (Flyway applica in automatico eventuali nuove migrazioni)
sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml build backend-api frontend landing
sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml up -d

# 5. Verifica readiness e salute
sudo -u ancora ./infra/scripts/check-health.sh
```

### 10.2 Aggiornamento rapido dal branch `master` (e di singoli servizi)

Se sulla VPS segui direttamente il branch `master` (ad esempio durante la beta o per piccoli ritocchi) e vuoi applicare subito le ultime modifiche pubblicate su GitHub senza dover ricompilare ciò che non è cambiato:

```bash
cd /opt/ancora

# 1. (Consigliato prima di modifiche al backend/DB) Backup preventivo:
sudo -u ancora ./infra/scripts/backup-restic.sh

# 2. Scarica gli ultimi commit dal branch master
sudo -u ancora git pull origin master

# 3A. Solo Frontend Web App (più veloce, ~30 s; non tocca DB né backend):
sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml up -d --build --no-deps frontend

# 3B. Solo Landing Page:
sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml up -d --build --no-deps landing

# 3C. Solo Backend (API + Worker — ricompila una sola immagine condivisa e riavvia entrambi):
sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml build backend-api
sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml up -d --no-deps backend-api backend-worker

# 3D. Tutto lo stack applicativo insieme (backend + frontend + landing):
sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml build backend-api frontend landing
sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml up -d

# 4. Verifica readiness e salute finale
sudo -u ancora ./infra/scripts/check-health.sh
```

> **Nota PWA / browser:** dopo aver aggiornato `frontend`, i browser caricano automaticamente i nuovi asset alla riapertura (o subito con un ricaricamento forzato `Ctrl + Shift + R`).

### 10.3 Come tornare alla versione precedente (Rollback)

- **Caso A — Nessuna migrazione distruttiva del database:**
  ```bash
  cd /opt/ancora
  sudo -u ancora git checkout v0.8.0
  sudo -u ancora sed -i 's/^APP_VERSION=.*/APP_VERSION=0.8.0/' infra/.env
  sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml up -d --no-build backend-api backend-worker frontend landing
  sudo -u ancora ./infra/scripts/check-health.sh
  ```
- **Caso B — La nuova versione ha modificato lo schema DB in modo incompatibile:**
  Ferma `backend-api` e `backend-worker` (`docker compose stop backend-api backend-worker`), ripristina lo snapshot `ancora.dump` creato al punto 1 seguendo i comandi del paragrafo **9.4**, riporta `APP_VERSION` al tag precedente e riavvia i due servizi.

---

## 11. Monitoraggio

### 11.1 Log strutturati JSON e rotazione automatica (`NF-12`)

- **Container Docker:** in `infra/docker-compose.yml` tutti i servizi applicano `max-size: "10m"` e `max-file: "5"` (`x-logging`), quindi nessun container può saturare il disco coi log. Per consultarli:
  ```bash
  sudo -u ancora docker compose --env-file /opt/ancora/infra/.env -f /opt/ancora/infra/docker-compose.yml logs -f --tail=100 backend-api backend-worker
  ```
- **Log di Apache e backup (conservazione massima 30 giorni per `NF-12`):** verifica che `/etc/logrotate.d/apache2` ruoti giornalmente con `rotate 30` (oppure `weekly` con `rotate 4`) e aggiungi la rotazione di `/var/log/ancora-backup.log`:
  ```bash
  sudo tee /etc/logrotate.d/ancora >/dev/null <<'EOF'
  /var/log/ancora-backup.log {
      weekly
      rotate 4
      compress
      missingok
      notifempty
      create 0640 ancora ancora
  }
  EOF
  ```

### 11.2 Spazio disco (2 TB) con allarme automatico via email

Installa un controllo giornaliero che invia un'email tramite Mailgun UE a `ADMIN_ALERT_EMAIL` se l'uso del disco `/` supera l'**80%**:

```bash
sudo tee /usr/local/bin/ancora-disk-check.sh >/dev/null <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
source /opt/ancora/infra/.env
USED_PCT="$(df --output=pcent / | tail -n 1 | tr -dc '0-9')"
if [[ "${USED_PCT}" -ge 80 && -n "${MAILGUN_API_KEY:-}" ]]; then
  curl -fsS --user "api:${MAILGUN_API_KEY}" \
    "${MAILGUN_API_BASE_URL:-https://api.eu.mailgun.net}/v3/${MAILGUN_DOMAIN}/messages" \
    -F from="Ancora Monitor <${MAIL_FROM}>" \
    -F to="${ADMIN_ALERT_EMAIL:-admin@ancora.study}" \
    -F subject="[Ancora] Allarme spazio disco al ${USED_PCT}%" \
    -F text="Lo spazio occupato sulla partizione principale della VPS ha raggiunto il ${USED_PCT}%." >/dev/null
fi
EOF
sudo chmod +x /usr/local/bin/ancora-disk-check.sh
echo "30 * * * * root /usr/local/bin/ancora-disk-check.sh" | sudo tee /etc/cron.d/ancora-disk-alert >/dev/null
```

### 11.3 GlitchTip, Umami e pannello `/admin`

- **Errori applicativi (`NF-43`):** apri `https://errors.ancora.study` (GlitchTip) e attiva nelle impostazioni del progetto gli avvisi email immediati per ogni nuova eccezione non gestita del backend o del frontend.
- **Statistiche aggregate senza cookie (`NF-44`):** apri Umami per consultare visitatori e pagine viste senza tracciamento personale.
- **Metriche della beta e salute operativa (`F-90`–`F-94`):** accedi con il tuo account amministratore su `https://app.ancora.study/admin` per controllare ritenzione a 7 giorni, carte al giorno, primo avvio completato, segnalazioni aperte e lavori falliti.

### 11.4 Ispezione della coda lavori e dei processi `ffmpeg` (`NF-45`)

Per vedere da terminale quanti lavori di conversione, codifica video `ffmpeg` (massimo 2 in parallelo a bassa priorità) o trascrizione sono in coda, in esecuzione o falliti:

```bash
sudo -u ancora docker compose --env-file /opt/ancora/infra/.env -f /opt/ancora/infra/docker-compose.yml \
  exec -T postgres psql -U ancora -d ancora -c \
  "SELECT type, status, COUNT(*), MAX(updated_at) AS ultimo_aggiornamento FROM jobs GROUP BY type, status ORDER BY status, type;"
```

---

## 12. Problemi frequenti

### 12.1 Le email di verifica o recupero finiscono nello spam (o non arrivano)
1. Verifica che `MAILGUN_API_BASE_URL=https://api.eu.mailgun.net` in `infra/.env` corrisponda alla regione **EU** in cui è stato creato il dominio su Mailgun (usare `api.mailgun.net` US per un dominio EU restituisce `401`/`404`).
2. Controlla i record DNS SPF, DKIM e DMARC:
   ```bash
   dig +short TXT ancora.study
   dig +short TXT _dmarc.ancora.study
   ```
3. Controlla nei log di `backend-api` eventuali errori HTTP da Mailgun:
   ```bash
   sudo -u ancora docker compose --env-file /opt/ancora/infra/.env -f /opt/ancora/infra/docker-compose.yml logs --tail=80 backend-api | grep -i mail
   ```

### 12.2 Certificati Let's Encrypt scaduti o rinnovo bloccato (Virtualmin o `certbot`)
1. Assicurati che nelle direttive Apache/Virtualmin sia presente `ProxyPass /.well-known/acme-challenge/ !` **prima** di qualsiasi `ProxyPass /` generico (Capitolo **5.2A** / **5.2B**).
2. Su **Virtualmin**, nei Sub-server (`app.ancora.study`, `files.ancora.study`, `errors.ancora.study`), verifica in **SSL Certificate → Let's Encrypt** che sia selezionato **Domain names listed here** con il solo sottodominio reale *(senza `www.app.ancora.study` o `www.files.ancora.study`, che non esistono nel DNS)*.
3. Su installazione manuale `certbot`, testa e forza il rinnovo con:
   ```bash
   sudo certbot renew --dry-run
   sudo certbot renew && sudo systemctl reload apache2
   ```

### 12.3 Spazio disco pieno o in rapido esaurimento
1. Individua subito cosa occupa spazio:
   ```bash
   df -h /
   sudo du -xh --max-depth=2 /var/lib/docker /var/backups | sort -hr | head -n 15
   ```
2. Rimuovi vecchie immagini Docker non più referenziate e applica la pulizia `restic`:
   ```bash
   docker image prune -af --filter "until=168h"
   set -a && source /opt/ancora/infra/.env && set +a
   sudo -u ancora -E restic -r "${RESTIC_REPOSITORY_LOCAL}" forget --keep-daily 14 --prune
   ```

### 12.4 Quota giornaliera YouTube Data API v3 esaurita (`10.000` unità/giorno) e player YouTube su iOS PWA
- **Sintomo quota esaurita:** aggiungendo un nuovo link YouTube, aprendo l'anteprima di una playlist (`F-180`) o scaricando i sottotitoli del proprio canale (in import o tramite il pulsante «Scarica sottotitoli YouTube», `POST /api/v1/media/{id}/transcript/youtube`) compare errore di servizio temporaneo (`503 youtube-quota-exceeded`, `quotaExceeded` nei log).
- **Soluzione immediata:** la quota gratuita Google si azzera ogni giorno a mezzanotte Pacific Time (`09:00` ora italiana). Il backend riduce già i consumi grazie alla cache in memoria di `5 minuti` sugli snapshot playlist (condivisa tra anteprima e importazione), al limite di `5` tentativi automatici di sottotitoli OAuth per singola importazione playlist (`F-181`, `ADR 0011`), al tetto di `3` chiamate `captions.download` per singolo video e al blocco preventivo sui video di altri canali (`1` unità invece di `251`). I restanti video del proprio canale possono essere scaricati on-demand dal lettore o dal modale sottotitoli del Progetto (`max 15` video per passata). Nel frattempo i video YouTube già salvati continuano a funzionare tramite l'embed ufficiale e gli utenti possono sempre incollare la trascrizione dal pannello *«Mostra trascrizione»* di YouTube oppure caricare file `.srt`/`.vtt` nel Progetto (`F-71`, `F-183`). Se il volume cresce oltre la beta, richiedi l'aumento quota gratuito nella Google Cloud Console (*IAM & Admin → Quotas → YouTube Data API v3*).
- **Sintomo iPhone/iPad Safari PWA («Sign in to confirm you're not a bot»):** su iOS in modalità `standalone`, WebKit isola i cookie di terze parti e, in presenza di *Relay privato iCloud*, *Nascondi indirizzo IP*, VPN o *Impedisci tracciamento cross-site*, YouTube può bloccare il player incorporato senza consentire il login dentro la PWA. Verifica che Apache (`app.ancora.study.conf` / `staging.ancora.study.conf`) e il container `frontend` emettano `Referrer-Policy: strict-origin-when-cross-origin`; lato utente, nel lettore sono disponibili il pulsante **«Apri su YouTube»** (al minutaggio corrente, comodo in Picture-in-Picture) e il pannello **«Problemi col video?»** (con ricarica player, toggle `youtube-nocookie` e guida rapida Safari/iOS).

### 12.5 Trascrizione audio/video fallita
1. Apri `https://app.ancora.study/admin` → **Lavori falliti** per leggere il motivo esatto senza mai esporre i contenuti dell'utente:
   - **`401 Unauthorized` / `429 Insufficient Quota` OpenAI:** la chiave API personale (BYOK) dell'utente è stata revocata o ha esaurito il credito prepagato OpenAI; l'utente può aggiornarla in **Profilo → AI e collegamenti** e riavviare la trascrizione.
   - **Timeout di processo (`WORKER_PROCESS_TIMEOUT`):** per lezioni molto lunghe su rete verso OpenAI rallentata, puoi alzare `WORKER_PROCESS_TIMEOUT=40m` in `infra/.env`, riavviare `backend-worker` e premere **Riprova** direttamente da `/admin` → **Lavori falliti** (`F-92`).

### 12.6 Le risposte AI in streaming (SSE) arrivano tutte alla fine invece che parola per parola
- **Causa:** Apache o `mod_deflate` sta bufferizzando le risposte `text/event-stream`.
- **Soluzione:** verifica nel VirtualHost Apache/Virtualmin di `app.ancora.study` (Capitolo 5) che siano presenti la direttiva `ProxyPass http://127.0.0.1:8080/api/v1/ai/actions flushpackets=on` *(con la tua `API_PORT`)* e l'esclusione dalla compressione gzip per gli stream SSE:
  ```apache
  SetEnvIfNoCase Request_URI "^/api/v1/ai/" no-gzip dont-vary
  ```
  Quindi ricarica Apache con `sudo apache2ctl configtest && sudo systemctl reload apache2`.

### 12.7 Su server Webmin / Virtualmin aprendo il dominio risponde un altro sito (o errore sintassi Apache)
1. **Non mescolare Percorso A e Percorso B:** Virtualmin crea blocchi `<VirtualHost IP_SERVER:443>`, che prevalgono sui blocchi `<VirtualHost *:443>`. Se per errore avevi abilitato i file manuali con `a2ensite`, disattivali lasciando gestire i VirtualHost solo a Virtualmin:
   ```bash
   sudo a2dissite ancora.study.conf app.ancora.study.conf files.ancora.study.conf 2>/dev/null || true
   sudo apache2ctl configtest && sudo systemctl reload apache2
   ```
2. **Posizione di `AllowEncodedSlashes NoDecode` (`files.ancora.study`):** in **Configure SSL Website → Edit Directives**, il blocco del Capitolo **5.2A** va incollato **fuori** dai blocchi `<Directory ...>`, subito prima di `</VirtualHost>`.
3. **Conflitto con PHP-FPM di Virtualmin:** in **PHP Options** imposta **PHP script execution mode: Disabled**, così nessun handler `fcgi://` intercetta le rotte prima di `ProxyPass`.

---

## 13. Piano Pro: Paddle Billing e Portafoglio AI incluso (Fase 15)

Il Piano Pro (`docs/pro.md`, `docs/adr/0005-piano-pro-paddle-e-portafoglio-ai.md`) si attiva **solo tramite variabili d'ambiente** in `infra/.env`. Finché `BILLING_PROVIDER=disabled` il checkout resta spento, ma puoi già concedere il Pro a mano da `/admin` (beta tester, il tuo account) e i crediti AI inclusi funzionano se configuri le chiavi master.

> ⚠️ `BILLING_PROVIDER=mock` è **rifiutato all'avvio** con `APP_ENV=production`: in produzione usa solo `disabled` o `paddle`.

### 13.1 Prima Paddle Sandbox, poi Live

Ripeti gli stessi passi prima su **sandbox** (`https://sandbox-vendors.paddle.com`) e solo dopo il collaudo su **live** (`https://vendors.paddle.com`).

1. **Approvazione domini (Live):** in *Paddle → Checkout → Website approval* in ambiente Live l'approvazione del dominio principale non si estende automaticamente ai sottodomini, quindi vanno approvati **entrambi**:
   - `ancora.study` (sito pubblico con descrizione prodotto, prezzi e pagine legali IT/EN `/en/terms`, `/en/privacy`, `/en/refund`);
   - `app.ancora.study` (obbligatorio in live per aprire l'overlay del checkout e impostare il *Default Payment Link*). Per i visitatori non autenticati (incluso lo scanner automatico di Paddle) la root `https://app.ancora.study/` mostra una porta d'ingresso pubblica senza login wall (descrizione prodotto, 4 piani con prezzi, garanzia 30 giorni, demo 1-clic `/demo` e link legali `/terms`, `/privacy`, `/refund`), mentre gli utenti già autenticati entrano direttamente nell'app; lato SEO `app.ancora.study` resta completamente `noindex, nofollow` così tutta l'indicizzazione resta concentrata su `ancora.study`. Se il supporto Paddle chiede contesto o accesso al flusso da loggato, allega un account di prova.
2. **Prodotto e 3 prezzi** (*Catalog → Products*): crea il prodotto «Ancora Pro» (puoi impostare **Image URL** su `https://app.ancora.study/icons/icon-512.png`, quadrato 1:1, così compare l'icona di Ancora accanto al piano nel checkout) con:
   - **Pro Mensile** — ricorrente mensile, `7,90 €` → copia l'ID `pri_…` in `PADDLE_PRICE_PRO_MONTHLY`
   - **Pro Annuale** — ricorrente annuale, `59 €` → `PADDLE_PRICE_PRO_ANNUAL`
   - **Pass Sessione d'Esame 90 giorni** — **una tantum** (nessun intervallo di fatturazione), `19 €` → `PADDLE_PRICE_SESSION_PASS_90D`
   - **Limiti quantità obbligatori su tutti e 3 i prezzi:** in ciascun Price imposta **`Minimum = 1`** e **`Maximum = 1`** *(il default di Paddle è `1–100`: senza questo limite il cliente può aumentare la quantità nel checkout e pagare più volte per un singolo account)*.
   - Gli sconti studenti si gestiscono con i *Discounts* nativi di Paddle, senza modifiche al codice.
3. **Default Payment Link e stile del checkout** (*Checkout → Checkout settings*):
   - **Default Payment Link:** `https://app.ancora.study/billing/checkout`. Paddle aggiunge `?_ptxn=txn_…` e la pagina apre il checkout anche dai link nelle email di Paddle (es. aggiornamento della carta).
   - **Styling (`Checkout → Checkout settings → Styling`):** imposta tutte e 5 le sezioni (*Overall*, *Buttons*, *Inputs*, *Links*, *Messages*) sia su **Light** sia su **Dark** usando i token ufficiali di Ancora (`docs/design/tokens.json`), così elimini il verde predefinito `#06C668` di Paddle e allinei altezze (`44 px`, `NF-30`), raggi (`10–12 px`) e colori all'app. Il frontend passa già automaticamente `variant: 'one-page'` e `theme: 'light' | 'dark'`.
     > **Nota Paddle:** `Overall → Brand color (overlay)` agisce direttamente sul nostro checkout `overlay`; le altre voci (*Fonts*, *Buttons*, *Inputs*, *Links*, *Messages*) governano anche le pagine hosted/email di Paddle e un eventuale checkout `inline`. Per l'icona del prodotto nel checkout usa **Image URL** al punto 2.

     **a) `Overall`**
     | Sottosezione → Campo | Condiviso (`shared`) | Light | Dark |
     | --- | --- | --- | --- |
     | `Fonts` → `Fonts` | `Lato` | — | — |
     | `Focus state` → `Shadow color` | — | `#E8EDF4` | `#2C3A4E` |
     | `Focus state` → `Border color` | — | `#1F3A5F` | `#8FB3E0` |
     | `General` → `Checkout padding` | `Yes` | — | — |
     | `General` → `Max width (px)` | `643` | — | — |
     | **`Brand color (overlay)` → `Brand color`** | **`#1F3A5F`** | — | — |

     **b) `Buttons`**
     | Sottosezione → Campo | Condiviso (`shared`) | Light | Dark |
     | --- | --- | --- | --- |
     | `All buttons` → `Button width (%)` / `Focus state` | `100` / `Yes` | — | — |
     | `Payment Method selector` → `Border` | — | `#1F3A5F` | `#8FB3E0` |
     | `Primary button` → `Height (px)` / `Radius (px)` | `44` / `12` | — | — |
     | `Primary button` → `Background color` / `Hover color` | — | `#1F3A5F` / `#152A45` | `#8FB3E0` / `#A6C4EA` |
     | `Primary button` → `Button border` (`Border` / `Width`) | `Yes` / `1` | — | — |
     | `Primary button` → `Button border` (`Color` / `Hover`) | — | `#1F3A5F` / `#152A45` | `#8FB3E0` / `#A6C4EA` |
     | `Primary button` → `Font` (`Size`) | `15` | — | — |
     | `Primary button` → `Font` (`Color` / `Hover`) | — | `#FFFFFF` / `#FFFFFF` | `#121417` / `#121417` |
     | `Secondary button` → `Height (px)` / `Radius (px)` | `44` / `12` | — | — |
     | `Secondary button` → `Background color` / `Hover color` | — | `#FFFFFF` / `#F4F1EA` | `#181B1F` / `#2C3137` |
     | `Secondary button` → `Button border` (`Border` / `Width`) | `Yes` / `1` | — | — |
     | `Secondary button` → `Button border` (`Color` / `Hover`) | — | `#CFC8BB` / `#1F3A5F` | `#2C3137` / `#8FB3E0` |
     | `Secondary button` → `Font` (`Size`) | `14` | — | — |
     | `Secondary button` → `Font` (`Color` / `Hover`) | — | `#1F3A5F` / `#152A45` | `#E7E3DA` / `#FFFFFF` |

     **c) `Inputs`**
     | Sottosezione → Campo | Condiviso (`shared`) | Light | Dark |
     | --- | --- | --- | --- |
     | `All inputs labels` → `Visible` / `Position` | `Yes` / `Top left` | — | — |
     | `All inputs labels` → `Font size (px)` / `Weight` | `14` / `Normal` | — | — |
     | `All inputs labels` → `Color` | — | `#1E2228` | `#E7E3DA` |
     | `Text and select inputs` → `Background color` | — | `#FFFFFF` | `#181B1F` |
     | `Text and select inputs` → `Placeholder color` | — | `#5B6470` | `#A3ACB7` |
     | `Text and select inputs` → `Font color` | — | `#1E2228` | `#E7E3DA` |
     | `Text and select inputs` → `Font size (px)` | `14` | — | — |
     | `Text and select inputs` → `Border color` | — | `#CFC8BB` | `#2C3137` |
     | `Text and select inputs` → `Radius (px)` / `Box shadow` | `10` / `No` | — | — |
     | `Text and select inputs` → `Border width (px)` / `Height (px)` | `1` / `44` | — | — |
     | `Checkbox inputs` → `Background color` / `Radius (px)` | `4` *(radius)* | `#FFFFFF` | `#181B1F` |

     **d) `Links` e `Messages`**
     | Sezione → Campo | Condiviso (`shared`) | Light | Dark |
     | --- | --- | --- | --- |
     | `Links` → `Font size (px)` | `13` | — | — |
     | `Links` → `Color` / `Hover color` | — | `#1F3A5F` / `#152A45` | `#8FB3E0` / `#A6C4EA` |
     | `Messages` → `All` (`Font size` / `Container radius`) | `13` / `10` | — | — |
     | `Messages` → `Coupon` (`Border color` / `Background color`) | — | `#E4DED3` / `#FAF8F3` | `#2C3137` / `#181B1F` |
4. **Chiavi:**
   - *Developer tools → Authentication → API keys*: crea una chiave con permessi su transactions, subscriptions, customers e customer portal sessions → `PADDLE_API_KEY`.
   - *Developer tools → Authentication → Client-side tokens*: crea un token → `PADDLE_CLIENT_TOKEN` (pubblico, usato da Paddle.js nel browser).
5. **Webhook** (*Developer tools → Notifications → New destination*):
   - URL: `https://app.ancora.study/api/v1/billing/webhooks/paddle`
   - Eventi: `subscription.created`, `subscription.activated`, `subscription.updated`, `subscription.resumed`, `subscription.past_due`, `subscription.paused`, `subscription.canceled`, `transaction.completed`, `adjustment.created`, `adjustment.updated`
   - Copia il **secret key** (`pdl_ntfset_…`) in `PADDLE_WEBHOOK_SECRET`.
6. **`infra/.env`** (sandbox):
   ```bash
   BILLING_PROVIDER=paddle
   PADDLE_ENVIRONMENT=sandbox
   PADDLE_API_BASE_URL=            # vuoto = https://sandbox-api.paddle.com
   PADDLE_API_KEY=pdl_sdbx_apikey_...
   PADDLE_CLIENT_TOKEN=test_...
   PADDLE_WEBHOOK_SECRET=pdl_ntfset_...
   PADDLE_PRICE_PRO_MONTHLY=pri_...
   PADDLE_PRICE_PRO_ANNUAL=pri_...
   PADDLE_PRICE_SESSION_PASS_90D=pri_...
   ```
   Per il **live** cambia `PADDLE_ENVIRONMENT=live` e sostituisci chiave, token, secret e ID prezzo con quelli dell'account live.
7. Riavvia solo il backend (Flyway applica `V13__billing_pro_and_ai_credits.sql` in automatico):
   ```bash
   cd /opt/ancora
   docker compose -f infra/docker-compose.yml up -d --build backend-api backend-worker
   docker compose -f infra/docker-compose.yml logs --tail=50 backend-api | grep -i billing
   ```
   Nei log deve comparire `Billing provider Paddle attivo environment=sandbox`.

### 13.1-bis Collaudo di Paddle Sandbox sul PC locale (Docker Compose + tunnel HTTPS)

Il paragrafo **13.1** presuppone un dominio HTTPS raggiungibile da Internet (`staging.ancora.study` o `app.ancora.study`). Se vuoi collaudare il Piano Pro **direttamente sul tuo PC locale** con `infra/docker-compose.local.yml` (porta `3000`), lasciando `BILLING_PROVIDER=disabled` sulla VPS finché il Live non è approvato, hai due modalità:

- **Senza Paddle esterno (`BILLING_PROVIDER=mock`):** è il predefinito di `infra/docker-compose.local.yml` se in `infra/.env` non lo sovrascrivi con `disabled`. Simula il checkout sul PC firmando veri webhook HMAC-SHA256 in formato Paddle v2, così collaudi UI, macchina a stati, quote e portafoglio AI senza alcun tunnel.
- **Con la vera Paddle Sandbox (`BILLING_PROVIDER=paddle`):** i server di Paddle devono poter chiamare il webhook `POST /api/v1/billing/webhooks/paddle` (che non può raggiungere `127.0.0.1`). Serve quindi un **tunnel HTTPS temporaneo** verso la porta `3000` (in alternativa, senza tunnel, usa `staging.ancora.study` del Capitolo **8.5**):

1. **Apri un tunnel HTTPS** verso lo stack Docker locale (`http://127.0.0.1:3000`):
   ```powershell
   cloudflared tunnel --url http://127.0.0.1:3000
   ```
   *(In alternativa `ngrok http 3000`.)*
   - Copia l'URL pubblica `https://<nome-casuale>.trycloudflare.com` stampata nel riquadro in alto (`Your quick Tunnel has been created!`). Le righe successive `Registered tunnel connection ... ip=...` indicano solo il server edge Cloudflare, non l'indirizzo del tunnel.
   - **Tieni aperta la finestra del tunnel** per tutta la durata del collaudo: chiudendola e riaprendola cambia URL e dovrai aggiornare Default Payment Link e webhook in Sandbox.
2. **Configura la Sandbox (`https://sandbox-vendors.paddle.com`):**
   - **Prodotto e 3 prezzi** (*Catalog → Products → Ancora Pro*): crea i 3 prezzi (Pro Mensile `7,90 €`, Pro Annuale `59 €`, Pass Sessione una tantum `19 €`), imposta su ciascuno i limiti di quantità **`Minimum = 1` / `Maximum = 1`** (per nascondere il selettore quantità nel checkout) e copia i **3 Price ID `pri_…`** *(non il Product ID `pro_…` del prodotto padre)*.
   - **Default Payment Link e Styling** (*Checkout → Checkout settings*): imposta il Default Payment Link su `https://<tuo-tunnel>.trycloudflare.com/billing/checkout` e applica in **Styling** (*Overall*, *Buttons*, *Inputs*, *Links*, *Messages*, Light + Dark) le tabelle complete del **§13.1** punto 3 (per l'icona prodotto nel checkout imposta `Image URL` su `https://app.ancora.study/icons/icon-512.png` dentro *Catalog → Products → Ancora Pro*).
   - **Chiavi** (*Developer tools → Authentication*): API key Sandbox (`pdl_sdbx_apikey_…`, con permessi su `transactions`, `subscriptions`, `customers`, `customer_portal_sessions`) e Client-side token (`test_…`).
   - **Webhook** (*Developer tools → Notifications → New destination*):
     - URL: `https://<tuo-tunnel>.trycloudflare.com/api/v1/billing/webhooks/paddle`
     - Eventi: tutti i 10 eventi indicati al **§13.1** punto 5.
     - Apri il menu **`⋮ → Edit destination`** sulla destinazione appena creata e copia il campo **Secret key** che inizia con **`pdl_ntfset_…`** in `PADDLE_WEBHOOK_SECRET` *(attenzione: non copiare l'ID della destinazione `ntfset_…`, altrimenti il webhook risponde `401 webhook-signature-invalid`)*.
3. **Inserisci le variabili in `infra/.env`** *(file locale escluso da Git; **non** scrivere mai chiavi in `infra/.env.example`)*:
   ```env
   BILLING_PROVIDER=paddle
   PADDLE_ENVIRONMENT=sandbox
   PADDLE_API_BASE_URL=
   PADDLE_API_KEY=pdl_sdbx_apikey_...
   PADDLE_CLIENT_TOKEN=test_...
   PADDLE_WEBHOOK_SECRET=pdl_ntfset_...
   PADDLE_PRICE_PRO_MONTHLY=pri_...
   PADDLE_PRICE_PRO_ANNUAL=pri_...
   PADDLE_PRICE_SESSION_PASS_90D=pri_...
   ```
4. **Ricrea i container backend locali** (Docker Compose legge `infra/.env` automaticamente) e verifica l'avvio:
   ```powershell
   docker compose -f infra/docker-compose.local.yml up -d backend-api backend-worker
   docker compose -f infra/docker-compose.local.yml logs --tail=30 backend-api
   ```
   Nei log deve comparire `Billing provider Paddle attivo environment=sandbox`.
5. **Collaudo end-to-end:**
   - Invia prima un evento simulato `subscription.created` da *Developer tools → Simulations* (atteso HTTP `200`, riga `ignored` in `billing_webhook_events` sul PostgreSQL locale, verificabile con `docker compose -f infra/docker-compose.local.yml exec postgres psql -U ancora -d ancora -c "SELECT event_type, processing_state, received_at FROM billing_webhook_events ORDER BY received_at DESC LIMIT 5;"`).
   - Esegui poi un acquisto di prova con la carta test `4242 4242 4242 4242`.
   - **Nota tecnica su `http://127.0.0.1:3000`:** `infra/docker-compose.local.yml` usa `APP_PUBLIC_URL=http://127.0.0.1:3000`. Quando `APP_PUBLIC_URL` non è `https://`, il backend omette automaticamente `checkout.url` in `POST /transactions`, così Paddle utilizza il *Default Payment Link* HTTPS del tunnel configurato al passo 2. Se ricevi comunque errore dal provider, controlla il campo `errorCode=` nei log di `backend-api`.
   - **A fine collaudo:** per tornare al checkout simulato offline rimetti `BILLING_PROVIDER=mock` (o `disabled`) in `infra/.env` e rilancia `docker compose -f infra/docker-compose.local.yml up -d backend-api backend-worker`.

### 13.2 Chiavi master AI con limite di spesa lato provider

I crediti inclusi usano chiavi **del server**, mai visibili nel browser. Imposta **sempre** un tetto mensile anche presso il provider, come seconda difesa oltre al budget per utente di Ancora:

1. **OpenRouter** (*Settings → Keys → Create key*): imposta il **Credit limit** mensile (es. `50 $` per la beta) → `PRO_AI_OPENROUTER_API_KEY`.
2. **OpenAI** (opzionale, solo trascrizioni `gpt-4o-transcribe`): *Settings → Limits → Monthly budget* sul progetto dedicato → `PRO_AI_OPENAI_API_KEY`.
3. Budget per utente ogni 30 giorni (default già sensati, modelli OpenRouter Vision verificati — `ADR 0017`):
   ```bash
   PRO_AI_DEFAULT_MODEL=google/gemini-2.5-flash-lite
   PRO_AI_MONTHLY_BUDGET_MICROS=2500000      # 2,50 $
   PRO_AI_MONTHLY_TRANSCRIBE_MINUTES=180     # 3 ore
   ```
   > **Aggiornamento di una VPS già attiva (`ADR 0017`):** se `/opt/ancora/infra/.env` era stato generato da una versione precedente, aggiorna esplicitamente `OCR_AUTO_ENQUEUE=false`, `PRO_AI_DEFAULT_MODEL=google/gemini-2.5-flash-lite` e `FREE_TRIAL_AI_DEFAULT_MODEL=google/gemini-2.5-flash-lite` (poiché i vecchi valori nel file `.env` sovrascrivono i default di `docker-compose.yml` e i vecchi modelli `gemini-2.0-flash-001` / `claude-3.5-haiku` restituiscono `404` su OpenRouter), poi ricostruisci i container con `docker compose --env-file infra/.env -f infra/docker-compose.yml up -d --build backend-api backend-worker frontend`.
4. Riavvia `backend-api` **e** `backend-worker` (il worker esegue le trascrizioni incluse).

### 13.2-bis Crediti AI di prova gratuiti per account Free verificati (Fase 19)

Per sbloccare subito Studio/Tutor/Feynman ai nuovi utenti Free verificati senza chiedere una chiave API, attiva il portafoglio di prova una tantum (`docs/crediti-ai-prova.md`, `docs/adr/0010-crediti-ai-di-prova.md`) in `infra/.env`:

```bash
FREE_TRIAL_AI_ENABLED=true
# Opzionale: se vuota riusa PRO_AI_OPENROUTER_API_KEY (imposta un Credit limit su OpenRouter superiore al tetto mensile del trial)
FREE_TRIAL_AI_OPENROUTER_API_KEY=
FREE_TRIAL_AI_DEFAULT_MODEL=google/gemini-2.5-flash-lite
FREE_TRIAL_AI_BUDGET_MICROS=150000               # 0,15 $ una tantum per account
FREE_TRIAL_AI_USER_DAILY_MAX_ACTIONS=20          # max 20 azioni/giorno UTC per utente
FREE_TRIAL_AI_MAX_CONCURRENT=1                   # max 1 richiesta simultanea
FREE_TRIAL_AI_GLOBAL_DAILY_BUDGET_MICROS=2000000 # 2,00 $/giorno UTC su tutta la piattaforma
FREE_TRIAL_AI_GLOBAL_MONTHLY_BUDGET_MICROS=20000000 # 20,00 $/mese UTC su tutta la piattaforma
FREE_TRIAL_AI_RESERVATION_TTL_MINUTES=10
FREE_TRIAL_AI_RETENTION_DAYS=365
```

- **Kill-switch istantaneo del solo trial** (senza toccare mai gli utenti Pro): imposta `FREE_TRIAL_AI_ENABLED=false` e riavvia `backend-api`. Le prenotazioni già in volo e il purge GDPR nel `backend-worker` continuano regolarmente.
- **Monitoraggio:** in `/admin` controlli separatamente **Spesa AI Pro (30 gg)**, **Spesa AI Prova oggi (UTC)**, **Spesa AI Prova (30 gg)** e **Utenti AI Prova**.

### 13.3 Verifica con un evento di prova

1. Da *Paddle → Developer tools → Simulations* invia un evento simulato `subscription.created` alla tua destinazione: nello storico delle notifiche deve risultare consegnato con risposta `200`.
2. Controlla che sia stato registrato (senza dati personali):
   ```bash
   docker compose -f infra/docker-compose.yml exec postgres \
     psql -U ancora -d ancora -c "SELECT event_type, processing_state, received_at FROM billing_webhook_events ORDER BY received_at DESC LIMIT 5;"
   ```
   Un evento di prova senza utente collegato risulta `ignored`: è il comportamento corretto.
3. Acquisto reale in sandbox con la carta di test Paddle `4242 4242 4242 4242`: dal Profilo → **Passa a Pro** → al ritorno compare «Piano Pro attivato» e `/admin` mostra **Utenti Pro attivi = 1**.
4. Una firma errata deve essere rifiutata:
   ```bash
   curl -s -o /dev/null -w "%{http_code}\n" -X POST https://app.ancora.study/api/v1/billing/webhooks/paddle \
     -H 'Content-Type: application/json' -H 'Paddle-Signature: ts=1;h1=00' -d '{}'
   # atteso: 401
   ```

### 13.4 Concedere il Pro a mano (beta tester e account personale)

In `/admin` → **Utenti** scegli la durata (senza scadenza, 30, 90 o 365 giorni) e premi **Concedi Pro**; **Revoca Pro** annulla solo i grant manuali, mai gli abbonamenti pagati. Ogni operazione resta nel registro di audit (`user.plan_grant` / `user.plan_revoke`).

### 13.5 Kill-switch di emergenza

Se la spesa AI cresce in modo anomalo:
```bash
# 1. In infra/.env svuota la chiave master testuale (e/o quella OpenAI)
PRO_AI_OPENROUTER_API_KEY=
# 2. Riavvia
docker compose -f infra/docker-compose.yml up -d backend-api backend-worker
```
I crediti inclusi si disattivano subito: gli utenti Pro con una chiave personale continuano a usare l'AI con il proprio BYOK, gli altri vedono l'invito a collegare una chiave in Profilo (lo stesso comportamento del piano Free). Pagamenti, quote 30/50 GB e contenuti non sono toccati. Revoca anche la chiave dal pannello del provider se sospetti una compromissione.

### 13.6 Problemi frequenti del Piano Pro

- **Il checkout non si apre / errore CSP in console:** verifica che `frontend/nginx.conf` sia aggiornato (consente `cdn.paddle.com` e `*.paddle.com`) e che il dominio sia approvato in Paddle.
- **Pagato ma il Pro non si attiva:** in Paddle controlla la consegna del webhook; un `401` indica `PADDLE_WEBHOOK_SECRET` errato o orologio del server fuori sincrono oltre 5 minuti (`timedatectl status`). Paddle ritenta automaticamente: una volta corretto, l'evento viene elaborato.
- **Eliminazione account con abbonamento attivo e Paddle irraggiungibile:** l'account viene eliminato comunque (GDPR) e ricevi un'email su `ADMIN_ALERT_EMAIL` con l'ID dell'abbonamento da chiudere a mano in Paddle.
