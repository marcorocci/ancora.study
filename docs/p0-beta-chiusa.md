# P0 — Pronto per la beta chiusa

> **Stato:** **Approvato da Marco il 13 dicembre 2026** (decisioni confermate: `1A, 2A, 3A, 4A, 5 ok`), registrato in [`docs/adr/0013-p0-beta-chiusa.md`](adr/0013-p0-beta-chiusa.md). In esecuzione su `feat/p0-beta-chiusa`.
> **Ramo:** `feat/p0-beta-chiusa` (da `master` @ `9cb4537`).
> **Origine:** piano d'azione P0 della review critica (documento privato `docs/REVIEW-CRITICA.md`, sezioni 3.1, 3.3, 3.10 e 8; decisione del 9 dicembre 2026: **Google + GitHub**).
> **ADR:** `docs/adr/0013-p0-beta-chiusa.md`, da scrivere all'inizio dell'esecuzione con le decisioni approvate e le eventuali deviazioni.

---

## 1. Obiettivo e requisiti

**Cosa si costruisce.** Il percorso del nuovo utente, dalla landing al primo contenuto caricato, perde i tre muri emersi nella review: entra già verificato con Google o GitHub (in cima a registrazione e login), arriva al primo avvio guidato che apre davvero il selettore dei file del dispositivo e avvia il caricamento in Libreria, e dalla Libreria un clic sulla copertina apre direttamente il lettore. In parallelo Marco ottiene in `/admin` il funnel di attivazione aggregato (con coorti mature a 48 ore e 7 giorni) e la landing su telefono smette di coprire il pulsante principale con il banner cookie.

**Per chi.** I primi 15–20 beta tester (ipotesi «lettori seri e autodidatti», molti in arrivo da LinkedIn e GitHub) e Marco, per misurare chi si attiva davvero.

### 1.1 I sette punti del P0 e cosa diventano

| # P0 | Punto | In questo piano | Requisiti |
| --- | --- | --- | --- |
| 1 | «Continua con Google» + «Continua con GitHub» come prima scelta | Blocco A (backend + frontend) | **F-09 (nuovo)**, F-06, F-07, F-191, NF-03, NF-04, NF-07, NF-10, NF-12 |
| 2 | Onboarding nel percorso, «Scegli un file» funzionante, copertina → lettore | Blocchi B e C | **F-64 (nuovo)**, **F-65 (nuovo)**, F-62, F-01, F-10, F-141 |
| 3 | Banner cookie compatto su telefono, finti pulsanti della demo | Blocco E (landing) | NF-30, NF-31, NF-32, NF-33 (+ regole `docs/SEO-LANDING.md`) |
| 4 | Funnel e attivazione a 48 ore in `/admin` | Blocco D | **F-95 (nuovo)**, F-94, NF-03 |
| 5 | Verifiche in produzione: Mailgun e VAPID | Solo documentazione e checklist (lo fa Marco sulla VPS) | F-01, F-56 |
| 6 | Crediti AI di prova | **Già fatto** (Fase 19, ADR 0010) | F-190–F-193 |
| 7 | Sezione «primo utente» in TEST-MANUALI | Blocco F (documentazione) | — |

**Fuori dal P0 dopo la misura.** La review segnalava voci della navbar della landing che vanno a capo a 1280 px. Misurato oggi (sezione 8): **nessuna voce va a capo né a 1024 né a 1280 px**, header alto 65 px. Non si cambia il layout; si aggiunge solo un controllo E2E che lo mantenga vero.

### 1.2 Requisiti nuovi da scrivere in `SPEC.md` (primo passo dell'esecuzione)

Gli ID sono liberi: verificato con ricerca su `SPEC.md` e sull'intero repository che `F-09`, `F-64`, `F-65` e `F-95` non compaiono.

| ID | Requisito | Criterio di accettazione |
| --- | --- | --- |
| F-09 | Accesso con GitHub (OAuth App con PKCE `S256`, scope `user:email`, verifica dello scope concesso) accanto a Google: si legge `GET /user/emails?per_page=100` e si accetta solo l'email `primary` **e** `verified`, mai un indirizzo `@users.noreply.github.com`; stesse regole di F-06 (unificazione con un account esistente con la stessa email), F-07 (età e termini prima di creare l'account) e F-191 (l'impronta `email_hmac` usa l'email dell'account); il token GitHub serve solo durante l'accesso e non viene mai salvato (né in DB né in sessione né nei log) | Un utente GitHub con email primaria verificata entra già verificato; con email primaria non verificata o solo `noreply` viene rimandato al login con un messaggio chiaro e nessun account viene creato; un account email con la stessa email diventa un solo account; il token non compare in database né nei log |
| F-64 | Il primo avvio guidato (F-62) parte subito dopo la registrazione e il primo accesso con Google o GitHub (incluso `RedirectIfAuthenticated` che indirizza a `/` → `HomeEntryRedirect`); nel passo «Carica il tuo primo libro o video» il pulsante «Scegli un file» apre il selettore dei file del dispositivo (`FILE_ACCEPT` condiviso con supporto `multiple`) e il file scelto apre il foglio di caricamento in Libreria mostrando subito avanzamento/errore/Riprova; senza email verificata (F-01) il passo lo spiega e offre «Rinvia email» (protetto da rate limit) | Dopo la registrazione si arriva a `/welcome`; scelto un PDF, la Libreria apre il pannello di avanzamento e avvia il caricamento multipart; un utente con email non verificata vede il motivo e il tasto di rinvio invece di un pulsante inerte |
| F-65 | In Libreria il clic sulla copertina o sul titolo di un contenuto pronto e leggibile (`status === 'ready'` e, se offline, disponibile localmente) apre il lettore (`/read/:id`); la scheda del contenuto (`/documents/:id`) resta raggiungibile da un pulsante «Dettagli» separato fuori dal `<Link>` (`>= 44×44 px`, nessun controllo interattivo annidato); i contenuti in elaborazione o falliti aprono ancora la scheda | Un clic sulla copertina di un PDF pronto apre `/read/:id`; il pulsante «Dettagli» apre `/documents/:id`; area di tocco `>= 44×44 px` anche a 390 px su 2 colonne |
| F-95 | Funnel di attivazione aggregato in `/admin` sugli utenti non admin (`role = 'user'`) iscritti negli ultimi 30 giorni: iscritti → email verificata → primo contenuto → prima sottolineatura → prima carta → primo ripasso → ancora attivi al giorno 7 (`last_active_at >= created_at + 7 giorni`, calcolato sulla sotto-coorte matura `created_at <= now - 7 giorni`), più la quota di attivati entro 48 ore (`>= 1` contenuto **E** (`>= 1` sottolineatura **O** `>= 1` carta) entro 48 ore dall'iscrizione, calcolata sulla sotto-coorte matura `created_at <= now - 48 ore`, obiettivo 35–40%) | La risposta di `GET /admin/metrics` contiene solo conteggi, denominatori di coorte matura e percentuali, mai email o ID; esclude gli account `admin`; i valori coincidono con un set di dati di prova noto |

Si aggiornano anche, in `SPEC.md`: la tabella fornitori (riga **GitHub, Inc.** con trasferimento USA e base giuridica DPF/SCC), la tabella API (`/auth/github…`, `GET /system/status` aggiornato con `githubOAuthEnabled`), la tabella delle schermate («Accesso e registrazione»: Google e GitHub; «Dettaglio contenuto»: «si apre dal pulsante Dettagli della card»).

### 1.3 Decisioni già prese con Marco

- Provider: **Google + GitHub**; Apple e Microsoft dopo la beta (9 dicembre 2026).
- Crediti AI di prova già attivi (Fase 19).
- Verticale di partenza «lettori seri e autodidatti» (7 dicembre 2026).

Le decisioni ancora aperte sono in sezione 14.

---

## 2. Regole che devono restare sempre vere (invarianti)

Ognuna diventa almeno un test automatico.

1. **Nessun account nasce senza età e termini (F-07)**, qualunque sia il provider: senza consenso pre-confermato si passa dalla pagina di completamento.
2. **Nessun account nasce né si unifica con un'email non verificata dal provider**: Google `email_verified = true` (`GoogleOAuthService.java:143-150`); GitHub `primary && verified` da `GET /user/emails?per_page=100`, scope concesso contenente `user:email`, e dominio diverso da `users.noreply.github.com`.
3. **Il token GitHub non viene mai salvato** (`refresh_token_ciphertext` e `nonce` restano `NULL` sulle righe `github`) **e non finisce mai nei log** (garantito da `toString()` oscurato, nessun log del token, e test con `ListAppender`).
4. **Le righe `github` non toccano mai YouTube**: tutte le query YouTube filtrano `provider = 'google'` (verificato: `OAuthAccountRepository.java:22-33`, `YouTubeIntegrationService.java:187, 274, 310, 347, 449, 580, 693`, `AccountService.java:125`), e i placeholder `yt-<userId>` non vengono contati come login Google collegato (`googleLinked`) né esportati come account Google.
5. **Il controllo `state` avviene prima di qualsiasi chiamata verso GitHub**, e lo stato del flusso si usa una volta sola (rimosso dalla sessione alla prima lettura, anche quando il provider ritorna `?error=`).
6. **Un account sospeso non entra** con nessun provider (`ensureActive`, `GoogleOAuthService.java:406-415`).
7. **Pre-account takeover su entrambi i percorsi (callback diretto e completamento consenso):** se esiste un account con la stessa email **non verificata**, il collegamento con un provider verificato cancella `passwordHash` e segna `emailVerifiedAt = now` (colma il bug oggi presente in `GoogleOAuthService.completePendingSignup:259-265`).
8. **Il funnel restituisce solo numeri aggregati** (F-94): nessuna email, nessun ID; esclude gli utenti `role = 'admin'`; i tassi a 48 ore e 7 giorni usano esclusivamente le sotto-coorti mature.
9. **Il primo avvio non ricompare** dopo «Salta» o dopo la fine (F-62): si basa su `onboarding_done_at`; `RedirectIfAuthenticated` non scavalca `/welcome` dopo la registrazione.
10. **Il caricamento resta vietato senza email verificata** (F-01): né l'onboarding né la Libreria lo aggirano.
11. **Banner cookie:** pari evidenza tra «Rifiuta» e «Accetta tutti» (differenza di altezza `<= 1,5 px`, `landing/e2e/landing.spec.ts:64-70`), pulsante ✕, informative minime del Garante (tecnici, statistiche solo con consenso, significato ✕, link Cookie Policy e Privacy con `data-inline-link="true"`, pannello «Personalizza»), `data-nosnippet` preservato (`docs/SEO-LANDING.md:38`).
12. **Budget:** JS iniziale dell'app `<= 200,0 KB` gzip (NF-20); JS della landing `<= 20,0 KB` gzip; `metaDescription` privacy IT/EN tra `110` e `155` caratteri (`docs/SEO-LANDING.md:11-21`).

---

## 3. Dati esistenti e migrazione

- **`oauth_accounts`** oggi accetta solo `provider = 'google'`: vincolo `CHECK (provider IN ('google'))` scritto in linea in `V2__accounts_and_sessions.sql:98`, con `UNIQUE (provider, subject)` (`:106`) e indice `(user_id, provider)` (`:109`). Colonne YouTube aggiunte in `V8__media_transcripts_chapters_and_consent.sql:16-18`.
- **Migrazione `V18__github_oauth_provider.sql`:** sostituisce il vincolo con `CHECK (provider IN ('google', 'github'))` usando un blocco `DO` idempotente che individua e rimuove qualsiasi `CHECK` di `oauth_accounts` che riferisca `provider` (pattern sicuro rispetto al precedente `DROP CONSTRAINT IF EXISTS` di `V8:22`), poi aggiunge il nuovo vincolo `oauth_accounts_provider_check`. Tutte le righe esistenti sono `google`, quindi restano valide.
  - Ritorno indietro: migrazione successiva che ripristina `('google')` dopo aver rimosso le righe `github` (gli utenti GitHub perderebbero il collegamento OAuth, non l'account né i dati). Nessun dato esistente viene modificato in avanti.
- **Sessioni Spring esistenti (`SPRING_SESSION_ATTRIBUTES`):** `GoogleOAuthService.OAuthFlowState` e `PendingGoogleSignup` sono `Serializable` e possono restare in sessione fino a 30 giorni. **Non si spostano né si rinominano** durante il refactoring; per GitHub si creano due nuovi record dedicati (`GitHubOAuthService.GitHubOAuthFlowState` e `PendingGitHubSignup`).
- **Nessuna nuova colonna** per onboarding (esiste `users.onboarding_done_at`, letto da `AccountService.java:144`). Per il funnel, vedi nota di precisione in sezione 4 e domanda aperta 3 in sezione 14 (query su tabelle esistenti vs eventuali colonne milestone `first_*_at`).
- **Dati nel browser:** il profilo salvato per l'offline viene sanitizzato campo per campo in `frontend/src/lib/offlineSession.ts:35-58`. Il nuovo campo `githubLinked` si aggiunge lì con `Boolean(profile.githubLinked)`, così un profilo salvato prima dell'aggiornamento resta valido (`isValidMeProfilePayload`, `offlineSession.ts:20-33`, non lo richiede). Il passaggio file onboarding → Libreria vive solo in memoria: nessun dato persistito.
- **Service worker (`frontend/public/sw.js`):** verificato che `PRECACHE_URLS` (`sw.js:12-20`) non elenca rotte dell'app, le navigazioni sono network-first e `/api/` è escluso (`sw.js:124-132, 159-175`). **Non serve cambiare versione della cache (`v19`)**, a meno che la strategia anti-sforamento `NF-20` non renda lazy `LoginPage` (in tal caso `sw.js` passerebbe a `v20` con pre-cache del chunk login per `F-144`).

---

## 4. Codice riusato

| Codice | Letto per intero | Limiti ed effetti nascosti | Uso nel piano |
| --- | --- | --- | --- |
| `GoogleOAuthService` (`account/GoogleOAuthService.java:1-508`) | Sì | Stato in sessione 15 min (`:36, :87-96`); errori nel callback lanciano `ApiProblemException` → **JSON nel browser**; unificazione per email (`:173-188`); **bug pre-account takeover in `completePendingSignup` (`:259-265`)** che non azzera `passwordHash` né verifica `emailVerifiedAt`; `saveOAuthLinkRaw` ha logica YouTube placeholder `yt-<userId>` (`:337-360`); `RestClient` senza timeout (`:63`); `OAuthFlowState` e `PendingGoogleSignup` sono `Serializable` in `SPRING_SESSION_ATTRIBUTES` | Estrazione delle parti neutrali (`createBaseSocialUser`, `ensureActive`, `touchActive`, regola unificazione anti-takeover su entrambi i percorsi) in `SocialAccountLinker`. Logica YouTube e record `Serializable` restano intatti in `GoogleOAuthService`. In `AccountLifecycleIntegrationTest.java:312-446` si aggiorna l'asserzione del redirect (`:376` da `/library` a `/`); le altre asserzioni (incluso placeholder `yt-` `:386-445`) restano invariate |
| `GoogleAuthController` (`account/GoogleAuthController.java:1-102`) | Sì | Callback riuscito → `/library` (`:79-81`); `?error=` non rimuove `SESSION_OAUTH_FLOW` (`:64-68`); `RestClientException` e `DataIntegrityViolationException`/`TransactionSystemException` al commit di `@Transactional` non sono intercettati e producono `500 JSON` | Modello per `GitHubAuthController`; entrambi puliscono la sessione su `?error=`, intercettano `ApiProblemException`, `RestClientException`, `DataIntegrityViolationException` e `TransactionSystemException` convertendoli in redirect `/login?oauthError=<codice>&provider=<google\|github>`, e su successo reindirizzano a `/` |
| `SystemController` (`system/SystemController.java:1-60`) e `SystemStatusResponse` | Sì | Endpoint `GET /api/v1/system/status` già pubblico (`SecurityConfig.java:82`) ed espone già `googleOAuthEnabled` (`:56`) | Si aggiunge `githubOAuthEnabled` qui — **nessun nuovo endpoint `/auth/providers` duplicato** |
| `OAuthAccountRepository` (`:1-34`) | Sì | `findByProviderAndSubject`, `existsByUserIdAndProvider` già presenti | Riuso diretto per GitHub e `githubLinked` |
| `AccountService.getMe` (`:110-154`) | Sì | Scrive `last_active_at` nella lettura (al massimo ogni ora, `:49, :115-122`); `googleLinked` (`:125-126`) risulta `true` anche con sola riga placeholder `yt-<userId>` | Aggiunta di `githubLinked`; esclusione dei subject `yt-` da `googleLinked` e dall'export `linkedAccounts` |
| `AccountService` export ZIP (`:259-320`, `account.json` `:268-279`) | Sì | `account.json` oggi non elenca gli account OAuth collegati | Aggiunta di `linkedAccounts: [{provider, email, linkedAt}]` escludendo placeholder `yt-`, senza `subject` né token |
| `AuthService` (`:236-264`) e `TrialAiBudgetService` (`:143-200`) | Sì | Canonicalizzazione anti-alias su Gmail; trial legato a `users.email` e `email_verified_at` | Nessuna modifica: l'email primaria verificata GitHub entra automaticamente nel flusso `F-191` |
| `SecurityConfig` (`common/security/SecurityConfig.java:55-140`) | Sì | Rotte pubbliche elencate esplicitamente (`:79-101`); CSRF attivo tranne 2 eccezioni (`:73`) | Aggiunta di `/api/v1/auth/github`, `/callback`, `/pending`, `/complete` in `permitAll()` |
| `AuthRateLimitFilter` (`:40-107`) | Sì | Limita solo `POST` elencati (`:66-95`); oggi mancano `/auth/google/complete`, `/auth/github/complete` e `/auth/verify/resend` | Aggiunta dei due `…/complete` al bucket `checkRegister` e di `/api/v1/auth/verify/resend` al bucket `checkForgotPassword`. *(Nota: i `GET` di avvio OAuth che chiamano `getSession(true)` restano non limitati come oggi — debito tecnico noto, annotato nell'ADR)* |
| `LogSanitizer` (`common/logging/LogSanitizer.java:1-81`) | Sì | Applicato a Sentry e `ApiExceptionHandler` (non a Logback diretto); non riconosce prefissi GitHub (`gho_`, `ghu_`, `ghs_`, `github_pat_`) né `code_verifier=` | Aggiunta dei pattern in `LogSanitizer` + garanzia reale nei log tramite `toString()` oscurato e test `ListAppender` |
| `App.tsx` (`:78-123, :205-215`) e `AuthProvider.tsx` (`:240-250, :372-389`) | Sì | **Corsa React Router 7:** `/register` è dentro `RedirectIfAuthenticated` (`App.tsx:205-215`); `register()` aggiorna `user` in modo urgente mentre `navigate()` usa `React.startTransition`, quindi `RedirectIfAuthenticated` scatta per primo con `<Navigate to={resolveSafeReturnTo(location.state)}>` (`AuthProvider.tsx:384-386`) il cui fallback è `'/library'` (`offlineSession.ts:164`), sovrascrivendo `navigate('/')`! | Cambiare il fallback di `RedirectIfAuthenticated` in `resolveSafeReturnTo(location.state, '/')` (così passa da `HomeEntryRedirect` → `/welcome` se `!onboardingCompleted`, altrimenti `/study` o `/library`); aggiornare `examApi.test.ts:130-134` e verificare con test Vitest su `AppRoutes` reale |
| `OnboardingPage` (`:1-182`) | Sì | «Scegli un file» passa solo alla slide 2 (`:146-154`); «Incolla un link YouTube» chiude e apre `/library?openAdd=1` (`:168-177`) | Vero `<input type="file" multiple accept={FILE_ACCEPT}>` dentro una `<label>` (gesto utente diretto, OK iOS PWA); stato esplicito se `!emailVerified` con «Rinvia email» |
| `LibraryPage` upload (`:124, :370, :507-580, :1362-1463`) | Sì | Avanzamento, errore e «Riprova» sono visibili **solo dentro il BottomSheet** (`:1362-1463`); `handleSelectedFileList` accetta solo `FileList` (`:564`); `startFileUpload` esce silenziosamente se `!isEmailVerified \|\| uploading` (`:508-510`); «Riprova» perde il sottotitolo associato (`:1455`); React `StrictMode` è attivo (`main.tsx:22`) | Spostare `FILE_ACCEPT` (`:124`) in `lib/uploadFormats.ts`; rifattorizzare `handleSelectedFiles(files: File[])`; conservare `retryableSubtitle` per «Riprova»; consumare l'handoff in `useEffect` con guardia `useRef` aprendo subito `setAddSheetOpen(true)` (così avanzamento/errori sono visibili immediatamente) e mostrando errore esplicito se email non verificata o upload già attivo |
| `GridDocumentCard` / `ListDocumentRow` (`LibraryPage.tsx:1801-2059`) | Sì | Link sempre a `/documents/:id` (`:1850, :1974`); pulsante offline in assoluto in alto a destra (`:1905-1933`); offline la lista mostra solo contenuti scaricati (`:644`) | Link principale → `/read/:id` se `status === 'ready' && (!isOffline \|\| isOfflineAvailable)`, altrimenti `/documents/:id`; pulsante/link «Dettagli» **fuori dal `<Link>`** (nella riga sotto titolo/sottotitolo su grid e a destra su list, `>= 44×44 px`, nome accessibile breve «Dettagli» + `aria-describedby` al titolo per non collidere coi locator strict `getByRole('link', { name: /Titolo/ })`) |
| `LegalPages.tsx` (`:65-101`) e `CompleteGooglePage.tsx` (`:1-107`) | Sì | In `LegalPages.tsx:65-101` la tabella fornitori è **elencata nel codice** (non solo nei JSON); `CompleteGooglePage` va a `/library` (`:43`) e cita solo Google | Aggiungere la riga `github` in `LegalPages.tsx:65-101` + JSON IT/EN; generalizzare in `CompleteSocialPage` con redirect a `/` |
| `AdminService.getBetaMetrics` (`:785-888`) e `adminAndFeedbackApi.ts` (`:69`) | Sì | Conta tutti gli utenti inclusi admin (`:791`); i documenti si eliminano con hard-delete (`LibraryService.java:552`, `ProjectService.java:325`) in cascata su highlights/cards/review_logs (`V5:11`, `V7:8`); highlights e cards sono soft-deleted (`deleted_at`); `last_active_at` è un singolo timestamp aggiornato al più ogni ora (`AccountService.java:49`) | Nuovo campo opzionale `activationFunnel` in `BetaMetricsResponse` (opzionale lato TS per non rompere i mock esistenti, es. `fase8:371`, `Fase15BillingAndProAiFlows.test.tsx:593`). Filtra `role = 'user'`, include anche highlights/cards soft-deleted (l'azione è avvenuta!), usa sotto-coorti mature (`created_at <= now - 48h` e `<= now - 7d`), documenta in ADR il limite noto sull'hard-delete dei documenti (o aggiunge colonne milestone se Marco lo preferisce — vedi §14.3) |
| Landing: `generate-html.mjs`, `main.ts`, `landingCopy.mjs`, `legalCopy.mjs`, `SEO-LANDING.md` | Sì | Cookie banner alto 389 px IT / 316 px EN a 390 px; pulsanti FSRS `<span>` inerti (`:537-544`); `metaDescription` privacy IT è 143 car. (`legalCopy.mjs:9`, max 155); cambio Home richiede `<lastmod>` sitemap + ping IndexNow (`SEO-LANDING.md:40, 92`) | Banner compatto `<= 200 px` testato a **360 px e 390 px** con testo conforme Garante + `data-inline-link="true"` + `data-nosnippet`; 4 veri `<button>` FSRS (`>= 44×44 px`) mostrati dopo «Mostra risposta»; riscrittura `metaDescription` privacy IT/EN dentro `110–155` car.; aggiornamento `<lastmod>` Home IT/EN |

---

## 5. Sistemi esterni: stati reali

### GitHub OAuth App (verificato su `docs.github.com`)

- **Autorizzazione:** `GET https://github.com/login/oauth/authorize` con `client_id`, `redirect_uri`, `scope=user:email`, `state`, `code_challenge`, `code_challenge_method=S256` (GitHub non accetta `plain`; PKCE supportato dal 14 luglio 2025).
- **Scambio del codice:** `POST https://github.com/login/oauth/access_token` con `client_id`, `client_secret`, `code`, `redirect_uri`, `code_verifier` e `Accept: application/json`.
  - **Stato reale critico:** gli errori arrivano con **HTTP 200 OK** e JSON `{"error": "bad_verification_code", "error_description": "..."}`. Il client verifica sia `error != null`, sia `accessToken != null && !blank`, sia che `scope` concesso contenga `user:email`.
  - Il codice vale una volta sola e scade dopo ~10 minuti.
- **Profilo ed email:** `GET https://api.github.com/user` (`id` numerico immutabile → `subject`, `name`, `login`) e `GET https://api.github.com/user/emails?per_page=100` (array di `{email, primary, verified, visibility}`; la paginazione default è 30, con `per_page=100` si coprono account con molte email). Intestazioni: `Authorization: Bearer <token>`, `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28`, **`User-Agent: Ancora-Study`** (obbligatorio su GitHub REST API).
- **Errori di callback da mappare:** `?error=access_denied` → `cancelled`; `?error=redirect_uri_mismatch` o altri → `provider-error`.
- **Revoca del token dopo l'uso:** il token GitHub non viene mai salvato; per difesa in profondità si valuta in ADR se fare anche un `DELETE /applications/{client_id}/token` best-effort (non bloccante) o lasciare solo la non-persistenza (i token OAuth App non scadono finché non revocati, ma uscendo subito dalla RAM senza mai essere scritti non lasciano superficie su Ancora; una revoca best-effort con timeout 2 s è pulita e non impatta il login se fallisce).
- **Limiti e costi:** 5.000 richieste/ora per token autenticato (2 chiamate a login); **0 €**.
- **Callback URL:** il manuale consiglia **due OAuth App separate** (produzione e locale), così il segreto locale non apre mai la produzione (indipendentemente dal numero di callback URL supportati da GitHub).
- **Fixture:** salvate in `backend/src/test/resources/fixtures/github/` (`token-ok.json`, `token-error-200.json`, `user-ok.json`, `emails-verified.json`, `emails-unverified.json`, `emails-noreply-only.json`).

### Google

Flusso OIDC invariato; cambiano: redirect finale (`/` invece di `/library`), pulizia della sessione su `?error=`, conversione degli errori callback in redirect `/login?oauthError=…&provider=google`, fix pre-account takeover in `completePendingSignup`, logo «G» ufficiale sul pulsante (`LoginPage.tsx:112-125`).

### API del browser

- **Selettore file dall'onboarding:** `<input type="file" multiple accept={FILE_ACCEPT}>` dentro `<label>` (attivazione utente diretta, funziona su Safari iOS e PWA installata).
- **Passaggio dei file alla Libreria:** modulo in memoria `frontend/src/lib/pendingUploadHandoff.ts` (`setPendingUploadFiles(File[])` / `consumePendingUploadFiles(): File[] | null`), consumato una sola volta in `LibraryPage` con guardia `useRef` contro il doppio mount di React `StrictMode`.

---

## 6. Casi di errore

| Passaggio | Se fallisce a metà | Se viene ripetuto | Se arriva fuori ordine | Se arriva due volte in parallelo |
| --- | --- | --- | --- | --- |
| Callback Google/GitHub con `?error=` | Rimuove l'attributo di flusso dalla sessione, nessuna scrittura, redirect `/login?oauthError=cancelled&provider=<…>` | Idempotente | Redirect pulito al login | Idempotente |
| Callback → scambio codice (HTTP 5xx/4xx/timeout `RestClientException` o GitHub HTTP 200 `error`) | Timeout connessione 5 s, lettura 10 s; controller intercetta `RestClientException` / `ApiProblemException` → nessuna scrittura, redirect `/login?oauthError=<provider>-unavailable&provider=<…>` (mai pagina JSON) | Stato già rimosso alla prima lettura → `invalid-oauth-state` → redirect al login | Callback senza flusso in sessione (scaduto > 15 min o altro browser) → redirect `invalid-oauth-state` | Solo il primo trova lo stato; il secondo va al login. Chiavi sessione separate per Google e GitHub |
| Lettura `/user/emails?per_page=100` o `scope` senza `user:email` | Nessuna email `primary && verified` o solo `noreply` → nessun account, redirect `/login?oauthError=github-email-unverified&provider=github` | Idempotente | — | — |
| Creazione utente + `oauth_accounts` (`@Transactional`) | Rollback atomico; controller intercetta `DataIntegrityViolationException` / `TransactionSystemException` al commit → redirect `/login?oauthError=retry&provider=<…>` | Secondo accesso trova `(provider, subject)` → login | — | Due callback paralleli per lo stesso nuovo utente: il secondo fallisce su `UNIQUE`, rollback e redirect pulito; al riprova entra. Test dedicato |
| `POST /auth/<provider>/complete` | Rollback; `PENDING` già rimosso → errore tradotto «Sessione scaduta, ripeti l'accesso» | Secondo invio: stesso messaggio | — | Bucket `checkRegister` (5 / 10 min) |
| `GET /api/v1/system/status` (timeout 4 s o risposta non valida/`204`/`{}` nei mock E2E) | Ripiego sicuro: mostra Google (come oggi), nasconde GitHub, pagina login sempre usabile | Idempotente | — | — |
| Onboarding → passaggio file a Libreria | Apre subito il BottomSheet (`setAddSheetOpen(true)`): se upload fallisce restano visibili errore e «Riprova» (preservando anche `retryableSubtitle`); se `!emailVerified` o upload già attivo mostra messaggio esplicito invece di scartare in silenzio | `consumePendingUploadFiles()` svuota lo slot: un reload non riavvia l'upload; guardia `useRef` contro `StrictMode` | — | — |
| `completeOnboardingApi` fallisce | Navigazione prosegue (`OnboardingPage.tsx:24-29`); il caricamento parte comunque | Idempotente lato server (`AccountService.java:156-165`) | — | — |
| Funnel `/admin` | Sola lettura: stato errore esistente in `AdminPage` | Idempotente | — | — |

---

## 7. Tempo e versioni

- **Cambio email su GitHub dopo il collegamento:** il login successivo usa `(provider, subject)` (`id` numerico immutabile) e non modifica `users.email` (coerente con Google). Registrato in ADR 0013.
- **Aggiornamento dell'app:** nuovi chunk lazy (`CompleteSocialPage`) e chiavi i18n; `sw.js` (`v19`) non cambia salvo scelta di rendere lazy `LoginPage` (vedi sezione 8).
- **Rete lenta:** timeout espliciti su GitHub e Google `RestClient` (connessione 5 s, lettura 10 s, come `YouTubeIntegrationService.java:171-172`); `GET /api/v1/system/status` con timeout client 4 s e ripiego non bloccante.
- **Scadenze:** flusso OAuth 15 min (`FLOW_TTL`, `GoogleOAuthService.java:36`), consenso in attesa 15 min, codice GitHub ~10 min.

---

## 8. Limiti del dispositivo e budget misurati

| Budget | Misura reale (9 dicembre 2026) | Comando | Stima dopo e piano B concreto |
| --- | --- | --- | --- |
| **JS iniziale app (`NF-20`)** | **197,7 KB** gzip (`index` 179,6 + `vendor` 18,0; margine **2,3 KB**). `it.json` + `en.json` valgono **48,5 KB** gzip dentro `index` (`I18nProvider.tsx:10-11`). `LoginPage` è statica (`App.tsx:11`) | `pnpm --dir frontend run check:bundle` | **Stima realistica: +1,7 – 2,6 KB gzip** (testi nuovi 0,8–1,3 KB + 2 SVG 0,6–0,8 KB + codice pulsanti/handoff/Dettagli 0,3–0,5 KB) → **rischio concreto di sforare 200,0 KB senza contromisura**. **Piano B obbligatorio misurato nel passo 0:** (1) testi concisi + SVG minimali; (2) se `check:bundle > 199,0 KB`, rendere **lazy la lingua non attiva** in `I18nProvider` (o `import()` dinamico per locale con cache nel SW `v20` — libera ~**24 KB gzip** immediati e risolve `NF-20` strutturalmente anche per le fasi future!), oppure spostare i pulsanti social/SVG in chunk lazy caricato solo su `/login` e `/register` |
| **JS landing** | **2,7 KB** gzip (limite 20,0 KB) | `pnpm --dir landing run check:bundle` | +0,3 KB (gestore pulsanti FSRS) → ~3,0 KB |
| **Banner cookie mobile** | **389 px (46%) in IT, 316 px in EN** a 390×844; copre la CTA (CTA y=575–623, banner da y=445 IT / y=519 EN) | Playwright su `vite preview` (390×844) | Obiettivo: banner `<= 200 px` sia a **360 px** sia a **390 px** (layout pulsanti studiato perché non vada a capo a 360 px) e `hero-register-cta` interamente sopra il banner in IT ed EN |
| **Banner cookie desktop** | 212 px a 1024 e 1280 px; non copre la CTA | Stesso script | Invariato |
| **Navbar landing** | 65 px, **0 voci a capo** a 1024 e 1280 px (IT ed EN) | Stesso script | Invariato (aggiunto controllo E2E `<= 72 px`) |

- **Memoria:** l'handoff onboarding → Libreria passa solo i riferimenti `File` (nessuna lettura in RAM); `uploadFileMultipart` a blocchi resta invariato.
- **Touch target a 360/390 px:** sulla card a griglia (2 colonne su 390 px ≈ 170 px per card) il pulsante «Dettagli» sta in una riga dedicata sotto il testo, fuori dal `<Link>`, largo almeno 44 px e alto 44 px, senza sovrapporsi al pulsante offline in alto a destra.

---

## 9. Risorse condivise e interazioni tra funzioni

- **Rate limit (`AuthRateLimitFilter.java:40-107`):**
  - `POST /api/v1/auth/google/complete` e `POST /api/v1/auth/github/complete` → bucket `checkRegister` (`5 / 10 min` per IP, `application.yml:117-118`).
  - `POST /api/v1/auth/verify/resend` → bucket `checkForgotPassword` (`5 / 10 min` per IP, `application.yml:119-120`), così il nuovo bottone in onboarding non può essere abusato verso Mailgun.
- **Sessione HTTP:** chiavi separate `ANCORA_GITHUB_OAUTH_FLOW` e `ANCORA_GITHUB_PENDING` (non toccano `ANCORA_GOOGLE_OAUTH_FLOW` / `ANCORA_GOOGLE_PENDING`).
- **Wallet AI di prova (`F-191`):** condiviso per `email_hmac`; unificare email + GitHub mantiene un solo account e un solo wallet.
- **YouTube:** zero interferenze (invariante 4).
- **Nessuna prenotazione o lock nuovo.**

---

## 10. Punti di ingresso dell'utente

| Da dove | Oggi | Dopo |
| --- | --- | --- |
| Landing «Crea account gratuito» → `/register` | Modulo email in alto, Google in fondo | Google e GitHub in alto, «oppure», poi modulo (vedi §14.1 per posizione caselle F-07) |
| `/login` | Modulo in alto, Google in fondo | Come sopra |
| Già autenticato su `/login` o `/register` (`RedirectIfAuthenticated`) | `/library` (`AuthProvider.tsx:385`) | `resolveSafeReturnTo(location.state, '/')` → se c'è `state.from` lo rispetta, altrimenti `/` (`HomeEntryRedirect`: `/welcome` se `!onboardingCompleted`, altrimenti `/study` o `/library`) |
| Callback Google/GitHub, utente esistente | `/library` (perde `state.from`) | `/` → `HomeEntryRedirect` *(nota: `state.from` resta non propagato sul redirect OAuth come oggi; opzionalmente salvabile come `returnTo` validato nel flow state)* |
| Callback, utente nuovo con consenso già confermato | `/library` | `/` → `/welcome` |
| Callback, utente nuovo senza consenso | `/register/complete-google` | `/register/complete-google` o `/register/complete-github` → dopo completamento `/` → `/welcome` |
| Callback con errore o annullamento | Pagina JSON (tranne `?error=` → `/login?oauthError=cancelled`) | `/login?oauthError=<codice>&provider=<google\|github>` con messaggio tradotto |
| Registrazione email | `/library` (`RegisterPage.tsx:37`) | `/` → `/welcome` (grazie al fix di `RedirectIfAuthenticated`; email non verificata spiegata nel passo 1 + «Rinvia email») |
| Link di verifica email → `/verify-email` | Pulsanti verso `/library` (`VerifyEmailPage.tsx:66, 80`) | Se l'utente è loggato e `!onboardingCompleted` → `/welcome`; altrimenti CTA principale «Carica il primo contenuto» → `/library?openAdd=1` (così non salta l'onboarding quando non è ancora stato visto) |
| PWA installata (`start_url: "/"`) | `HomeEntryRedirect` | Invariato |
| Offline | Login richiede rete | Invariato; `GET /api/v1/system/status` fallito non blocca la pagina |
| Self-hosting senza chiavi Google/GitHub | Google mostrato sempre (`503` JSON al clic) | `GET /api/v1/system/status` (`googleOAuthEnabled`, `githubOAuthEnabled`) nasconde i provider spenti (vedi §14.5) |

---

## 11. Processi e configurazione

- **Processi:** `GitHubAuthController` e `GitHubOAuthService` girano solo in `backend-api` (`@Profile("!worker")`, come `GoogleAuthController.java:17`). `backend-worker` non legge variabili GitHub.
- **Variabili nuove:** `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_REDIRECT_URI` (derivata da `APP_PUBLIC_URL` nei Compose, come Google `docker-compose.yml:82` e `docker-compose.local.yml:119`), più `GITHUB_AUTH_URL`, `GITHUB_TOKEN_URL`, `GITHUB_API_BASE_URL` con default ufficiali per i test WireMock.

| File | Modifica |
| --- | --- |
| `backend/src/main/resources/application.yml` | Blocco `ancora.github` accanto a `ancora.google` (`:151-157`) |
| `backend/src/main/resources/application-dev.yml` | `redirect-uri` locale accanto a Google (`:23`) |
| `infra/.env.example` | Righe `GITHUB_CLIENT_ID=` e `GITHUB_CLIENT_SECRET=` sotto Google (`:58-61`) |
| `infra/docker-compose.yml` | Solo `backend-api` (`:45`, accanto a `:80-82`), con `GITHUB_REDIRECT_URI: ${APP_PUBLIC_URL:-https://app.ancora.study}/api/v1/auth/github/callback` |
| `infra/docker-compose.local.yml` | Solo `backend-api` (`:81`, accanto a `:117-119`), con `GITHUB_REDIRECT_URI: http://127.0.0.1:${LOCAL_APP_PORT:-3000}/api/v1/auth/github/callback` |

- **CSP:** nessuna modifica (redirect di primo livello, nessuna `fetch` browser verso `github.com`).
- **CSRF:** `GET` di avvio/callback senza CSRF; `POST /api/v1/auth/github/complete` protetto da CSRF come Google.

---

## 12. Sicurezza e privacy

- **Segreti:** `GITHUB_CLIENT_SECRET` solo in `infra/.env`. Il token GitHub vive solo nella memoria del callback: mai in DB, mai in sessione, mai nei log (`toString()` oscurato, nessun log, test `ListAppender`; `LogSanitizer` aggiornato con `gho_`, `ghu_`, `ghs_`, `github_pat_`, `code_verifier=` per Sentry e `ApiExceptionHandler`).
- **Dati personali trattati per GitHub:** ID numerico (`subject`), email primaria verificata, nome visualizzato (troncato a 120 caratteri). Il `login` GitHub non viene salvato.
- **Trasferimento extra-UE:** GitHub, Inc. risiede negli USA; l'informativa privacy (landing + app + `SPEC.md`) indica esplicitamente il trasferimento extra-UE e la base giuridica (EU-US Data Privacy Framework / Standard Contractual Clauses di GitHub).
- **Export GDPR (`F-05`):** `account.json` (`AccountService.java:268-279`) aggiunge `linkedAccounts` (`provider`, `email`, `linkedAt`), escludendo placeholder `yt-` e senza `subject` né token.
- **Eliminazione account (`F-04`):** `oauth_accounts.user_id … ON DELETE CASCADE` (`V2__accounts_and_sessions.sql:97`) cancella la riga GitHub con l'account; l'informativa spiega come revocare l'OAuth App nelle impostazioni GitHub.
- **Informativa da aggiornare (tutti e 4 i punti):**
  1. `docs/SPEC.md` (tabella fornitori `:409-417` + `F-09`).
  2. `landing/src/i18n/legalCopy.mjs` (IT ed EN: dati raccolti, sottosezione GitHub con trasferimento USA DPF/SCC, tabella fornitori, tabella conservazione, data aggiornamento, **`metaDescription` IT/EN riscritte restando in `110–155` caratteri**; paragrafi Google/YouTube e link verificati da `landing.spec.ts:231-258` invariati).
  3. `frontend/src/pages/LegalPages.tsx:65-101` (aggiungere l'oggetto `github` nell'array `providers` hardcoded!) + `frontend/src/i18n/locales/it.json` e `en.json`.
  4. `docs/MANUALE-VPS.md` (nuovo §3.4-bis GitHub OAuth App, §4.2 `.env`, §7 riga 654 `googleOAuthEnabled` + `githubOAuthEnabled`).

---

## 13. Verifica

### Test automatici nuovi o aggiornati

**Backend** (JUnit 5 + Testcontainers + WireMock, nuovo `GitHubOAuthIntegrationTest` + estensioni):
- `F_09_newGitHubUserWithVerifiedPrimaryEmail_isCreatedVerifiedAndRedirectedHome` (flusso diretto + flusso `/register/complete-github` → `/`).
- `F_09_primaryEmailUnverifiedOrNoreplyOnlyOrMissingScope_isRejectedWithoutAccount` (redirect `github-email-unverified`, zero righe in `users`/`oauth_accounts`).
- `F_09_F_06_existingEmailAccount_isUnifiedAndUnverifiedPasswordCleared` — testato **sia** nel callback diretto **sia** in `completePendingSignup` (per Google e GitHub, invariante 7).
- `F_09_tokenErrorWithHttp200_isHandledAsFailure` (fixture `bad_verification_code` con status 200 → redirect errore).
- `F_09_stateMismatchOrReusedState_neverCallsGitHub` (WireMock verifica 0 chiamate) e `?error=access_denied` pulisce la sessione.
- `F_09_suspendedUser_isRedirectedWithAccountSuspended`.
- `F_09_NF_12_githubTokenNeverStoredNorLogged` (`ListAppender` + colonne `refresh_token_ciphertext`/`nonce` `NULL`).
- `F_09_parallelCallbacksForSameNewUser_createExactlyOneAccount` (verifica anche intercettazione `DataIntegrityViolationException` al commit → redirect pulito).
- `F_09_githubRowsNeverAffectYouTubeQueries_andYtPlaceholderNotReportedAsGoogleLinked`.
- `F_09_F_191_trialWalletUsesGitHubPrimaryEmail`.
- `F_05_exportListsLinkedAccountsWithoutSubjectTokensOrYtPlaceholder`.
- `F_06_googleCallbackError_redirectsToLoginInsteadOfJson` (`RestClientException` + `ApiProblemException`).
- `systemStatus_exposesGoogleAndGithubOAuthFlags`.
- `NF_07_rateLimitAppliesToOAuthCompleteAndVerifyResend`.
- Migrazione `V18`: riga `github` accettata, riga `facebook` rifiutata.
- `F_95_activationFunnel_matchesSeededCohort_excludesAdmins_usesMatureCohorts_includesSoftDeleted_andContainsNoPersonalData`.
- `AccountLifecycleIntegrationTest.java:312-446`: aggiornata solo l'asserzione del redirect (`:376` da `/library` a `/`); test `yt-` placeholder (`:386-445`) invariato.

**Frontend** (Vitest + Testing Library):
- Pulsanti social sopra il modulo su `/login` e `/register`, guidati da `GET /api/v1/system/status` (con ripiego sicuro su `204`/`{}`/timeout).
- `CompleteSocialPage` per Google e GitHub; tutti i codici `oauthError` tradotti.
- Test con `AppRoutes` reale: registrazione → `/welcome` (dimostra assenza della corsa `RedirectIfAuthenticated`).
- Onboarding: input file reale (`FILE_ACCEPT`, `multiple`); email non verificata → spiegazione + «Rinvia email»; file scelto → `LibraryPage` apre `addSheetOpen`, avvia `uploadFileMultipart`, mantiene `retryableSubtitle` su «Riprova», mostra errore se scartato; nessuna doppia chiamata in `StrictMode`.
- Card Libreria: pronto → `/read/:id`; offline non scaricato / in elaborazione / fallito → `/documents/:id`; pulsante «Dettagli» fuori dal `<Link>` con nome accessibile breve + `aria-describedby`.
- Profilo: riga «Account GitHub» + `offlineSession` compatibile con profili salvati privi di `githubLinked`.
- Aggiornamento unit test esistenti: `AuthFlows.test.tsx:76-112` e `:126-175`, `PwaOnboardingFeedbackAndAdmin.test.tsx:128-160`, `examApi.test.ts:130-134`; campo `activationFunnel` opzionale su `BetaMetrics` (`adminAndFeedbackApi.ts:69`) così i mock di `Fase15BillingAndProAiFlows.test.tsx:593` e `fase8:371` restano validi.
- Parità IT/EN (`NF-32`) automatica.

**E2E** (Playwright 390 + 1280 px, `axe-core` WCAG 2.1 AA):
- Aggiornamento E2E impattati (verificati uno per uno):
  - `fase1-account.spec.ts:199-203` (registrazione → `/welcome`) e `:209` (CTA pagina verifica email);
  - `fase2-library.spec.ts:331` e `:357` (clic su «Dettagli» per aprire la scheda, più test che la copertina apre il lettore);
  - `fase3-readers.spec.ts:484-489` (clic copertina apre direttamente `/read/...`);
  - `fase8-pwa-onboarding-admin.spec.ts:208-227` (flusso onboarding aggiornato).
- Nuovo `p0-beta-chiusa.spec.ts`: pulsanti Google + GitHub in cima a `/login` e `/register`, registrazione → `/welcome` → `setInputFiles` → Libreria con pannello upload aperto, copertina → `/read/:id`, «Dettagli» → `/documents/:id` (`>= 44×44 px` a 390 px), funnel in `/admin`.

**Landing** (`landing/e2e/landing.spec.ts`):
- A **360 px e 390 px**: altezza banner `<= 200 px`, `hero-register-cta` interamente sopra il banner, pari evidenza (`<= 1,5 px`), `data-nosnippet`, `data-inline-link="true"`, IT ed EN.
- Demo FSRS (Tab 4): 4 veri `<button>` mostrati solo dopo «Mostra risposta», cliccabili con feedback, `>= 44×44 px`, `axe-core` 0 violazioni.
- Privacy IT/EN: menziona GitHub + trasferimento USA; asserzioni Google/YouTube invariate; `metaDescription` `110–155` car.
- Navbar: header `<= 72 px` a 1024 e 1280 px.

### Controlli di qualità

Tutti quelli di `CLAUDE.md` («Controlli prima di dichiarare finito»): backend `mvn -B -f backend/pom.xml clean verify` (JaCoCo `>= 80%`), frontend `typecheck`, `test:coverage -- --maxWorkers=4`, `build`, `check:bundle`, `test:e2e -- --workers=4`, landing `typecheck`, `build`, `check:bundle`, `test:e2e`, infra `docker compose … config -q` (entrambi i file), `git diff --check`.

### Prove a mano (nuova sezione «Percorso primo utente» in `docs/TEST-MANUALI.md`)

Su telefono vero e in produzione: landing con banner compatto → registrazione Google, GitHub, email → `/welcome` → scelta PDF → upload visibile → copertina → lettore → 1ª sottolineatura → 1ª carta → verifica numeri del funnel in `/admin`. Più verifiche operative P0 #5: email reale Mailgun (non in spam), chiavi VAPID + notifica push di prova (`MANUALE-VPS.md` §3.3, §4.2), e ping IndexNow dopo aggiornamento Home landing (`SEO-LANDING.md:92`).

### Ordine di esecuzione

0. Prototipo/verifica budget `NF-20` (stima esatta con i testi reali e decisione su locale lazy se `> 199,0 KB`).
1. `SPEC.md` (`F-09`, `F-64`, `F-65`, `F-95`, tabelle) e `docs/adr/0013-p0-beta-chiusa.md`.
2. Backend: migrazione `V18`, `SocialAccountLinker` (con fix pre-account takeover su entrambi i percorsi), `GitHubOAuthService`/`Controller`/`Properties`, `githubOAuthEnabled` in `SystemController`, redirect `/` + gestione errori callback, `githubLinked` + fix `yt-` in `AccountService` ed export, `LogSanitizer`, `AuthRateLimitFilter`, test backend.
3. Frontend accesso: pulsanti social (Google + GitHub), `CompleteSocialPage`, messaggi `oauthError`, fix `RedirectIfAuthenticated`, Profilo «Account GitHub», `LegalPages.tsx` + i18n. Misura `check:bundle`.
4. Onboarding (`OnboardingPage`), `FILE_ACCEPT` condiviso, handoff `File[]` con apertura BottomSheet + `retryableSubtitle` + guardia `StrictMode`, CTA `VerifyEmailPage`. Misura `check:bundle`.
5. Libreria: copertina → lettore (`F-65`), pulsante «Dettagli» fuori dal `<Link>`, aggiornamento unit & E2E esistenti.
6. Funnel `F-95` in `AdminService` + `AdminPage`.
7. Landing: banner compatto (360/390 px), demo FSRS interattiva, privacy IT/EN (DPF/SCC + meta 110–155), controllo navbar, `<lastmod>` Home IT/EN in sitemap.
8. Documentazione: `MANUALE-VPS.md` (§3.4-bis GitHub OAuth, §4.2, §7:654), `TEST-MANUALI.md` («Percorso primo utente»), `ROADMAP-E-BRAINSTORMING.md`.
9. Esecuzione completa di tutti i controlli di qualità con esiti reali.

---

## 14. Domande aperte (da chiudere con Marco prima dell'esecuzione)

1. **Caselle età/termini (`F-07`) su `/register` con i pulsanti social in cima:**
   - **Opzione A (consigliata):** su `/register` i pulsanti Google e GitHub stanno subito in cima **senza** caselle prima; se l'utente è nuovo (prima volta), passa per la schermata rapida `/register/complete-<provider>` con le 2 caselle (1 passo pulito, chi ha già un account entra diretto senza spuntare nulla).
   - **Opzione B:** mettere le 2 caselle **sopra** i pulsanti social su `/register` (così chi spunta prima entra diretto, ma appesantisce la parte alta della pagina).
2. **Ordine dell'onboarding (`/welcome`):**
   - **Opzione A (consigliata):** il passo 1 resta «Carica il tuo primo libro o video» con «Scegli un file» che apre subito il selettore e avvia l'upload in Libreria; un link secondario «Prima mostrami come funziona» permette comunque di vedere le 2 slide su sottolineature e flashcard.
   - **Opzione B:** mostrare prima le 2 slide brevi e mettere «Scegli un file» al passo 3 (2 tocchi in più prima del primo upload).
3. **Precisione del funnel `F-95` se un utente cancella il suo primo PDF:**
   - **Opzione A (consigliata per P0, zero colonne nuove):** query aggregate sulle tabelle esistenti (includendo highlights/cards soft-deleted e usando coorti mature `48h`/`7g`), accettando e documentando in ADR che chi elimina definitivamente il proprio unico PDF non risulta nel conteggio; finestra **ultimi 30 giorni**, escludendo gli admin.
   - **Opzione B:** aggiungere 4 colonne timestamp su `users` (`first_document_at`, `first_highlight_at`, `first_card_at`, `first_review_at`) nella migrazione `V18` così il funnel resta esatto al 100% anche dopo eliminazioni (più un po' di codice di scrittura nei 4 servizi).
4. **Banner cookie sulla landing (`SPEC.md:407` vs Garante):**
   - **Opzione A (consigliata per P0, prudente):** tenere il banner ma renderlo **compatto (`<= 200 px` a 360/390 px)** con la CTA hero interamente visibile sopra, mantenendo le informative minime del Garante e la pari evidenza.
   - **Opzione B:** rimuovere il banner cookie perché Umami è senza cookie (`SPEC.md:407`), da confermare però con verifica legale.
5. **Pulsanti social nascosti se non configurati** (tramite `GET /api/v1/system/status` sia per GitHub sia per Google, utile per self-hosting) + **loghi ufficiali Google «G» e GitHub** sui pulsanti + **clic su copertina di contenuti in elaborazione/falliti che continua ad aprire la scheda:** tutto confermato?

---

## 15. Revisione critica

Piano rivisto il 9 dicembre 2026 da un revisore indipendente (`research`, senza accesso alla scrittura della bozza) verificando ogni riferimento `file:riga` sul codice reale. Sono stati trovati **22 punti** (4 Alta, 8 Media, 10 Bassa), tutti corretti in questa versione:

| # | Gravità | Problema trovato | Correzione applicata |
| --- | :---: | --- | --- |
| 1 | Alta | Contraddizione: `AccountLifecycleIntegrationTest.java:376` verifica `Location: .../library`, ma il piano cambia il redirect in `/` | Dichiarato l'aggiornamento di `:376` a `/` (test `yt-` `:386-445` invariato) |
| 2 | Alta | Corsa di `RedirectIfAuthenticated` (`AuthProvider.tsx:384-386`) con `React.startTransition` di React Router 7: dopo `register()` l'utente finiva comunque su `/library` invece di `/welcome` | Fallback di `RedirectIfAuthenticated` portato a `'/'` (`HomeEntryRedirect`) + test Vitest con `AppRoutes` reale + aggiornamento `examApi.test.ts:130-134` e §10 |
| 3 | Alta | Stima bundle `NF-20` troppo ottimistica (`+0,6–1,0 KB` vs realtà `1,7–2,6 KB` con `it.json`+`en.json` statici da `48,5 KB` gzip e solo `2,3 KB` di margine) e ripiego inesistente | Stima corretta, prototipo misurato nel passo 0, e piano B concreto (locale non attivo lazy in `I18nProvider` = ~24 KB risparmiati, o pulsanti social lazy) |
| 4 | Alta | Passaggio file onboarding → Libreria: avanzamento/errori vivono solo nel BottomSheet (`LibraryPage.tsx:1362-1463`), `handleSelectedFileList` vuole `FileList`, `startFileUpload` esce silenziosamente se `!isEmailVerified`, «Riprova» perde il sottotitolo, `StrictMode` attivo | `setAddSheetOpen(true)` al consumo, refactor `File[]`, `retryableSubtitle`, `FILE_ACCEPT` condiviso con `multiple`, guardia `useRef` e messaggio esplicito se scartato |
| 5 | Media | Elenco test da aggiornare impreciso (mancavano unit test e `fase1:209`; citati file che non cliccano card; rischio collisione strict link locator su «Dettagli»; mock metriche senza funnel) | Elenco E2E e Vitest verificato riga per riga; `activationFunnel` opzionale nel tipo TS; nome accessibile breve «Dettagli» + `aria-describedby` |
| 6 | Media | Posizione di «Dettagli» non specificata sulla card (dove esiste già il bottone offline assoluto) e regola offline incompleta | Collocato fuori dal `<Link>` in riga dedicata (`>= 44×44 px` a 390 px); regola completa `status === 'ready' && (!isOffline \|\| isOfflineAvailable)` |
| 7 | Media | `GoogleOAuthService.completePendingSignup` (`:259-265`) non protegge da pre-account takeover (non azzera `passwordHash` né imposta `emailVerifiedAt`) | Regola unificata in `SocialAccountLinker` su entrambi i percorsi, con test per Google e GitHub |
| 8 | Media | `RestClientException` e `DataIntegrityViolationException`/`TransactionSystemException` al commit `@Transactional` scappavano come `500 JSON`, e `?error=` non puliva la sessione | Intercettazione esplicita nei controller con redirect pulito e rimozione attributo di sessione su `?error=` |
| 9 | Media | Caselle `F-07` sotto il form vs pulsanti social in cima su `/register` | Portato come domanda aperta esplicita in §14.1 |
| 10 | Media | Funnel `F-95`: hard-delete documenti in cascata, soft-delete highlights/cards, denominatori su coorti non mature, definizione ambigua | Inclusi soft-deleted, sotto-coorti mature (`48h` e `7g`), formula booleana esplicita `E / O`, opzione colonne milestone in §14.3 |
| 11 | Media | Privacy GitHub: mancava trasferimento extra-UE USA (DPF/SCC), `LegalPages.tsx:65-101` ha elenco fornitori hardcoded, `metaDescription` IT già a 143 car. | Aggiunti trasferimento USA DPF/SCC, modifica a `LegalPages.tsx:65-101` e riscrittura `metaDescription` IT/EN entro `110–155` car. |
| 12 | Media | Banner cookie: minimi Garante, `data-inline-link="true"`, `data-nosnippet`, rischio wrap a 360 px, opzione rimozione `SPEC.md:407` | Vincoli aggiunti in §2/§8/§13 (test anche a 360 px) + alternativa in §14.4 |
| 13 | Bassa | `/auth/providers` duplicava `GET /api/v1/system/status` (`googleOAuthEnabled`) | Esteso `SystemStatusResponse` con `githubOAuthEnabled` + ripiego sicuro su mock `204`/`{}` |
| 14 | Bassa | Dettagli GitHub: paginazione `/user/emails`, verifica `scope`, mappatura `?error=`, eventuale revoca token | Aggiunti `?per_page=100`, verifica `user:email`, mappatura errori e nota revoca best-effort |
| 15 | Bassa | `POST /api/v1/auth/verify/resend` non limitato; `GET` avvio OAuth non limitati | Aggiunto `/verify/resend` a `checkForgotPassword` e annotato il debito noto dei `GET` OAuth |
| 16 | Bassa | `OAuthFlowState` / `PendingGoogleSignup` sono `Serializable` in `SPRING_SESSION_ATTRIBUTES` | Bloccati nome/package Google invariati; record nuovi per GitHub |
| 17 | Bassa | Riferimenti di riga imprecisi (`AccountService`, `AuthService`, test Google, `fase3`, `OnboardingPage`) | Tutti i numeri di riga corretti |
| 18 | Bassa | Due assunzioni già chiudibili (`sw.js` `PRECACHE_URLS`, precedente `V8:22`) | Chiuse direttamente in §3 |
| 19 | Bassa | Placeholder `yt-` falsava `googleLinked` e l'export `linkedAccounts` | Esclusi i subject `yt-` da `googleLinked` ed export |
| 20 | Bassa | `returnTo` su OAuth e CTA `/verify-email` che saltava `/welcome` | Annotato `returnTo`; `/verify-email` indirizza a `/welcome` se `!onboardingCompleted` |
| 21 | Bassa | Cambio Home landing richiede `<lastmod>` sitemap e ping IndexNow (`SEO-LANDING.md:40, 92`) | Aggiunti ai passi 7 e 8 / verifiche manuali |
| 22 | Bassa | `MANUALE-VPS.md:654`, `GITHUB_REDIRECT_URI` da `APP_PUBLIC_URL`, ambito reale di `LogSanitizer` | Integrati in §11, §12 e passo 8 |
