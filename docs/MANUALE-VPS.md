# Manuale di installazione sulla VPS (`MANUALE-VPS.md`)

Questo manuale guida passo dopo passo l'installazione e la gestione di **Ancora** sulla tua VPS Linux in UE (AMD EPYC 6 core, 12 GB RAM, 2 TB disco) su cui sono **già attivi Apache, Webmin, Calibre e Docker**, senza alterare né interrompere nessuno dei servizi esistenti.

> **Stato del manuale (Fase 7):** sono completi e operativi i capitoli **1, 2 (inclusi SPF, DKIM e DMARC Mailgun), 3 (GlitchTip, Umami, Mailgun UE, Google Cloud OAuth e YouTube Data API v3 con consenso incrementale), 4 (inclusi VAPID Web Push e parametri video/trascrizione), 5 (inclusi CORS Range Request per `files.ancora.study`, SSE senza buffering e timeout trascrizioni lunghe), 6 (pipeline `qpdf`/`pandoc`/`ffmpeg` con tetto di 2 lavori paralleli `NF-45`, LibreTranslate e migrazioni `V1`–`V8`) e 7 (verifiche salute, email, Google OAuth, pipeline libreria, lettori PDF/Ebook `206` e video/audio/trascrizione)**. I capitoli relativi a backup, aggiornamenti, monitoraggio e problemi frequenti (Fase 8) verranno completati nella Fase 8 come previsto da `docs/SPEC.md`.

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

### 1.3 Verifica porte locali non occupate

Ancora espone le sue porte **esclusivamente su `127.0.0.1`** (mai su `0.0.0.0`) per non interferire con Apache (`80`/`443`), Webmin (`10000`) o Calibre. Verifica che le porte locali scelte siano libere:

| Porta locale (`127.0.0.1`) | Servizio Ancora | Variabile `.env` se vuoi cambiarla |
| --- | --- | --- |
| `8080` | Backend API Spring Boot | `API_PORT` |
| `3000` | Frontend statico Nginx | `FRONTEND_PORT` |
| `3900` | Garage S3 API (`files.ancora.study`) | `GARAGE_S3_PORT` |
| `3903` | Garage Admin (solo locale) | `GARAGE_ADMIN_PORT` |
| `8000` | GlitchTip (`errors.ancora.study`) | `GLITCHTIP_PORT` |
| `3001` | Umami (`/stats/` o sottodominio) | `UMAMI_PORT` |

```bash
sudo ss -tulpn | grep -E ':(8080|3000|3900|3903|8000|3001)\b' || echo "Tutte le porte sono libere"
```

Se una porta fosse già usata da Calibre o da un altro tuo servizio (ad esempio `8080`), ti basterà cambiare il valore corrispondente in `/opt/ancora/infra/.env` e nella riga `ProxyPass` del file Apache (Capitolo 5).

---

## 2. DNS

Nel pannello DNS del registrar di **`ancora.study`**, imposta i seguenti record puntando all'indirizzo IPv4 (e IPv6, se usato) della VPS:

| Nome / Host | Tipo | Valore | TTL | Scopo |
| --- | --- | --- | --- | --- |
| `@` | `A` | `<IP_PUBBLICO_VPS>` | 3600 | App principale (`ancora.study`) |
| `www` | `CNAME` | `ancora.study.` | 3600 | Redirect verso `ancora.study` |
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

Dopo il primo avvio (Capitolo 6), creerai il tuo utente amministratore e un progetto **Backend** e uno **Frontend** per ottenere le due stringhe `DSN` da inserire in `.env`:

```bash
cd /opt/ancora
sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml \
  exec glitchtip-web ./manage.py createsuperuser
```

### 3.2 Umami self-hosted senza cookie (`NF-44`)

Umami gira in `infra/docker-compose.yml` (servizio `umami` sul database `umami`) e viene servito sotto `https://ancora.study/stats/` così non usa cookie né domini terzi (nessun banner cookie necessario).

Dopo il primo avvio (Capitolo 6):
1. Accedi all'interfaccia di amministrazione Umami (tramite tunnel SSH `ssh -L 3001:127.0.0.1:3001 utente@vps` aprendo `http://localhost:3001`, login iniziale `admin` / `umami`) e **cambia subito la password**.
2. Aggiungi il sito `ancora.study`, copia il `Website ID` e imposta in `infra/.env`:
   - `UMAMI_SCRIPT_URL=/stats/script.js`
   - `UMAMI_WEBSITE_ID=<uuid-generato-da-umami>`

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

1. Apri [Google Cloud Console](https://console.cloud.google.com/) e crea un progetto dedicato (es. `Ancora Study`).
2. Vai in **APIs & Services** → **OAuth consent screen**:
   - **User Type:** *External*.
   - **App name:** `Ancora` · **User support email:** la tua email.
   - **App domain:**
     - Application home page: `https://ancora.study`
     - Application privacy policy link: `https://ancora.study/privacy`
     - Application terms of service link: `https://ancora.study/terms`
   - **Authorized domains:** `ancora.study`.
   - **Scopes:** aggiungi **solo** gli scope standard non sensibili `openid`, `.../auth/userinfo.email` e `.../auth/userinfo.profile` *(il permesso per YouTube Data API verrà aggiunto nella Fase 7 come consenso incrementale solo quando l'utente collega il canale)*.
3. Vai in **APIs & Services** → **Credentials** → **Create Credentials** → **OAuth client ID**:
   - **Application type:** *Web application* (`Ancora Web`).
   - **Authorized JavaScript origins:** `https://ancora.study` (e `https://staging.ancora.study` se usi staging).
   - **Authorized redirect URIs:** `https://ancora.study/api/v1/auth/google/callback` (e `https://staging.ancora.study/api/v1/auth/google/callback` per staging).
4. Copia `Client ID` e `Client Secret` in `/opt/ancora/infra/.env`:
   ```env
   GOOGLE_CLIENT_ID=<id>.apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=<secret>
   ```

### 3.5 Google Cloud — YouTube Data API v3 per sottotitoli del proprio canale (`F-70`, `F-71`, `NF-14`)

Ancora rispetta rigorosamente i Termini di Servizio di YouTube (`NF-14`): i video YouTube vengono riprodotti solo tramite il player incorporato ufficiale (senza mai scaricare flussi audio/video dai server YouTube) e le API ufficiali `captions.list` / `captions.download` vengono interrogate **solo** per i video caricati sul canale personale dell'utente che ha collegato il proprio canale.

1. Nello stesso progetto di [Google Cloud Console](https://console.cloud.google.com/), apri **APIs & Services** → **Library**, cerca **YouTube Data API v3** e premi **Enable**.
2. *(Opzionale ma consigliato per metadati e capitoli nella descrizione dei video pubblici)* Vai in **APIs & Services** → **Credentials** → **Create Credentials** → **API key**:
   - In **API restrictions**, seleziona **Restrict key** e limita la chiave esclusivamente a **YouTube Data API v3**.
   - Incolla la chiave in `/opt/ancora/infra/.env` alla voce `YOUTUBE_API_KEY=<chiave-api>`.
3. Vai in **APIs & Services** → **Credentials**, apri il tuo client **OAuth 2.0 Web application** (`Ancora Web`) e aggiungi tra gli **Authorized redirect URIs**:
   - `https://ancora.study/api/v1/integrations/youtube/callback`
   - *(e `https://staging.ancora.study/api/v1/integrations/youtube/callback` se usi staging)*
4. Vai in **APIs & Services** → **OAuth consent screen** → **Edit App** → **Scopes**:
   - Aggiungi lo scope `https://www.googleapis.com/auth/youtube.force-ssl` *(necessario per `captions.list` e `captions.download` sui video del proprio canale)*.
   - **Consenso incrementale:** Ancora **non** chiede mai questo permesso durante il normale *Continua con Google* (`F-06`), ma solo quando l'utente preme esplicitamente **Collega canale YouTube** in **Profilo** (`NF-14`). Alla disconnessione del canale, il backend revoca il token presso `https://oauth2.googleapis.com/revoke` e lo cancella dal database.
   - **Nota sulla verifica Google:** finché l'app resta in stato *Testing*, aggiungi gli indirizzi Google autorizzati nell'elenco **Test users**; prima dell'apertura al pubblico oltre 100 utenti, invia la richiesta **Verify App** dalla schermata OAuth indicando l'informativa `https://ancora.study/privacy`.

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
| `YOUTUBE_API_KEY` | Chiave ristretta a *YouTube Data API v3* per metadati e capitoli nella descrizione (`F-70`, `F-79`) | Creata al Capitolo 3.5 |
| `MAX_PARALLEL_FFMPEG` | Tetto massimo di lavori `ffmpeg` in parallelo a bassa priorità `nice` (`NF-45`, predefinito `2`) | Già impostata a `2` in `.env.example` |
| `S3_ACCESS_KEY` / `S3_SECRET_KEY` | Credenziali S3 dell'app verso Garage | Generate al Capitolo 6.2 da `garage key create` |

Se procedi a mano, crea anche `/opt/ancora/infra/garage/garage.toml` sostituendo `__GARAGE_RPC_SECRET__` e `__GARAGE_ADMIN_TOKEN__` coi due valori appena messi in `.env` e imposta `chmod 600 /opt/ancora/infra/garage/garage.toml`.

**Verifica permessi del file `.env`:**

```bash
stat -c "%a %U:%G %n" /opt/ancora/infra/.env
```

**Risultato atteso:** `600 ancora:ancora /opt/ancora/infra/.env`.

---

## 5. Configurazione di Apache (Reverse Proxy + HTTPS + HSTS)

Questa configurazione **non tocca `apache2.conf` né gli altri file in `/etc/apache2/sites-enabled/`** (Webmin, Calibre o altri siti restano intatti).

### 5.1 Abilita i moduli Apache necessari

```bash
sudo a2enmod proxy proxy_http headers ssl rewrite deflate brotli
sudo apache2ctl configtest
```

**Risultato atteso:** `Syntax OK`.

### 5.2 Emissione iniziale dei certificati Let's Encrypt (`certbot`)

Crea prima due virtual host HTTP minimi temporanei oppure usa `certbot --apache` per ottenere i certificati di `ancora.study` e `files.ancora.study`:

```bash
sudo certbot certonly --apache -d ancora.study -d www.ancora.study
sudo certbot certonly --apache -d files.ancora.study
```

**Verifica:**

```bash
sudo ls -l /etc/letsencrypt/live/ancora.study/fullchain.pem
sudo ls -l /etc/letsencrypt/live/files.ancora.study/fullchain.pem
```

### 5.3 Attivazione dei VirtualHost di Ancora

Copia i file pronti da `/opt/ancora/infra/apache/` in `/etc/apache2/sites-available/`:

```bash
sudo cp /opt/ancora/infra/apache/ancora.study.conf /etc/apache2/sites-available/ancora.study.conf
sudo cp /opt/ancora/infra/apache/files.ancora.study.conf /etc/apache2/sites-available/files.ancora.study.conf

sudo a2ensite ancora.study.conf files.ancora.study.conf
sudo apache2ctl configtest
sudo systemctl reload apache2
```

> **Punti chiave già configurati nei due file:**
> - **Redirect 301 da HTTP a HTTPS** + header `Strict-Transport-Security: max-age=31536000; includeSubDomains` (`NF-01`).
> - **Streaming SSE senza buffering** su `/api/v1/ai/actions` (`flushpackets=on`, `no-gzip`).
> - **Supporto Range Request (`206 Partial Content`) e firme S3 integre** su `files.ancora.study` (`AllowEncodedSlashes NoDecode`, `nocanon`, `LimitRequestBody 2147483648` fino a 2 GB).

**Risultato atteso:** `Syntax OK` e `reload` completato senza errori (`sudo systemctl status apache2` attivo).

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

All'avvio di `backend-api`, **Flyway** applica automaticamente tutte le migrazioni (`V1__initial_foundation.sql`..`V8__media_transcripts_chapters_and_consent.sql`). L'immagine Docker `ancora-backend` include già al proprio interno `qpdf` (per linearizzare i PDF, `NF-21`), `pandoc` (eseguito con `--sandbox` nel container `backend-worker` senza porte pubbliche, `NF-08`), `ffmpeg` + `ffprobe` (estrazione audio Opus ~48 kbps `F-77`/`NF-27`, video leggero H.264 480p `+faststart` `F-80` e spezzettamento audio per `gpt-4o-transcribe` `F-74`, limitati a **massimo 2 lavori `ffmpeg` in parallelo** a bassa priorità `nice` per non rallentare la VPS, `NF-45`), oltre al codec nativo WebP per generare le copertine `<= 400 px` (`NF-23`).

Il servizio interno **`libretranslate`** (`mem_limit: 2g` secondo `NF-45`, non esposto su porte pubbliche) scarica automaticamente al primo avvio nel volume persistente `libretranslate_models` i soli modelli linguistici elencati in `LIBRETRANSLATE_LANGS` (`it,en,fr,de,es`, `F-36`). Puoi verificarne il completamento con:

```bash
sudo -u ancora docker compose --env-file infra/.env -f infra/docker-compose.yml logs --tail=20 libretranslate
```

### 6.4 Creazione / promozione del primo utente amministratore

1. Apri `https://ancora.study/register`, registra il tuo account personale e conferma l'email cliccando sul link ricevuto.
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

Esegui lo script di controllo `infra/scripts/check-health.sh`:

```bash
cd /opt/ancora
PUBLIC_DOMAIN=ancora.study ./infra/scripts/check-health.sh
```

Oppure verifica manualmente ciascun punto:

```bash
# 1. Stato dei container (tutti Up / healthy)
sudo -u ancora docker compose --env-file /opt/ancora/infra/.env -f /opt/ancora/infra/docker-compose.yml ps

# 2. Health check locale del backend (atteso: {"status":"UP"})
curl -fsS http://127.0.0.1:8080/actuator/health && echo

# 3. Redirect HTTP -> HTTPS (atteso: HTTP/1.1 301 Moved Permanently verso https://ancora.study/)
curl -I http://ancora.study/

# 4. HTTPS + HSTS + Health pubblico tramite Apache (atteso: HTTP/2 200 + strict-transport-security)
curl -fsSI https://ancora.study/actuator/health

# 5. Stato API v1 pubblico (googleOAuthEnabled: true se GOOGLE_CLIENT_ID è configurato)
curl -fsS https://ancora.study/api/v1/system/status && echo

# 6. Pagine legali pubbliche raggiungibili prima della registrazione (NF-10)
curl -fsSI https://ancora.study/privacy | head -n 1
curl -fsSI https://ancora.study/terms | head -n 1
```

Inoltre verifica dal tuo telefono su `https://ancora.study`:
1. Registrazione con email → ricezione entro pochi secondi dell'email firmata DKIM da `noreply@ancora.study` (Mailgun UE) → clic sul link → scomparsa del banner di verifica.
2. Recupero password da `/forgot-password` → ricezione link valido 1 ora → cambio password riuscito.
3. Pulsante **Continua con Google** → redirect a Google → ritorno su `/library` (o `/register/complete-google` per un nuovo indirizzo Google).
4. **Caricamento e pipeline documenti (`F-10`–`F-15`, `NF-05`, `NF-08`):**
   - Premi **+ Aggiungi** → **Carica un file** e seleziona un PDF e un DOCX/EPUB: la barra di avanzamento invia i blocchi direttamente a `https://files.ancora.study` tramite URL firmati S3; entro pochi secondi `backend-worker` porta il documento a stato `ready` con miniatura WebP visibile in Libreria.
   - Verifica che provando ad aprire direttamente un oggetto su `https://files.ancora.study/ancora-files/...` **senza** i parametri di firma compaia `403 Forbidden` (`NF-05`).
   - Controlla i log del worker in caso di verifica:
     ```bash
     sudo -u ancora docker compose --env-file /opt/ancora/infra/.env -f /opt/ancora/infra/docker-compose.yml logs --tail=50 backend-worker
     ```
5. **Lettori PDF ed Ebook, Range Request `206` e sincronizzazione posizione (`F-20`–`F-24`, `NF-06`, `NF-20`–`NF-22`, `NF-26`):**
   - Apri un PDF e un EPUB da `https://ancora.study`: nella scheda **Rete / Network** degli Strumenti Sviluppatore verifica che le chiamate verso `https://files.ancora.study/ancora-files/...` usino l'header `Range: bytes=...` e ricevano `206 Partial Content` scaricando solo i blocchi da 64 KB o il singolo capitolo corrente.
   - Verifica che su un EPUB l'elemento `<iframe data-testid="ebook-sandbox-iframe">` abbia `sandbox="allow-same-origin"` (senza `allow-scripts`, `NF-06`).
   - Avanza di qualche pagina sul telefono e imposta il tema **Seppia** da `Aa`; apri `https://ancora.study/library` sul PC e verifica che la card **Continua a leggere** riparta dallo stesso punto e con le stesse preferenze (`F-21`–`F-23`).

6. **Video, audio, trascrizione OpenAI BYOK, flashcard a minutaggio e Solo audio (`F-70`–`F-80`, `NF-13`, `NF-14`, `NF-27`, `NF-45`):**
   - Premi **+ Aggiungi** e carica un file `.mp4` o `.mp3` (anche insieme a un `.srt`/`.vtt` con lo stesso nome): entro pochi secondi `backend-worker` estrae la traccia audio Opus leggera (`~48 kbps`, `NF-27`) rendendo subito riproducibile il contenuto, e avvia in secondo piano la codifica H.264 `480p` con `+faststart` (`F-80`).
   - Con una chiave **OpenAI** configurata in **Profilo**, apri una lezione senza sottotitoli e premi **Trascrivi con AI**: verifica che compaia la stima preventiva del costo in USD e, alla prima esecuzione, la richiesta di consenso esplicito all'invio dell'audio a OpenAI (`F-74`, `NF-13`).
   - Seleziona un passaggio nella trascrizione sincronizzata, crea una flashcard in 2 tocchi e avvia il ripasso da **Studio**: dopo *Mostra risposta*, premi **Apri nel video** e verifica che il player riparta esattamente dal secondo del segmento di origine (`F-78`).
   - Attiva **Solo audio** o imposta negli Strumenti Sviluppatore il profilo di rete **Slow 3G**: verifica che l'audio Opus parta entro `5 s` (`NF-27`).

---

## 8. Sicurezza *(completamento in Fase 8)*

Regola immediata già attiva in Fase 0: nel file `infra/docker-compose.yml` **nessun container pubblica porte su `0.0.0.0`** (solo `127.0.0.1`). Verifica dall'esterno o con `sudo ss -tulpn | grep -v 127.0.0.1` che restino esposte solo `22`, `80`, `443` (e le eventuali porte preesistenti della tua VPS).

---

## 9. Backup e ripristino *(Fase 8 — `NF-40`)*

*(Verrà completato nella Fase 8 con `restic` locale 14 giorni + esterno UE 30 giorni e test di ripristino passo per passo.)*

---

## 10. Aggiornamenti e rollback *(Fase 8)*

*(Verrà completato nella Fase 8 con tag di versione immagini, migrazioni e procedura di rollback.)*

---

## 11. Monitoraggio *(Fase 8)*

*(Verrà completato nella Fase 8 con allarmi disco, rotazione log e coda lavori ffmpeg.)*

---

## 12. Problemi frequenti *(Fase 8)*

*(Verrà completato nella Fase 8.)*
