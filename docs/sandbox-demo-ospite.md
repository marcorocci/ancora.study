# Piano di implementazione — Sandbox ospite 1-clic (Modello C, Scelta 3A) e Guida di esempio pre-popolata

- **Data:** 18 dicembre 2026
- **Ramo:** `feat/guest-sandbox-demo` (da `master`)
- **ADR:** [`docs/adr/0016-sandbox-demo-ospite.md`](adr/0016-sandbox-demo-ospite.md)
- **Migrazione Flyway:** `backend/src/main/resources/db/migration/V20__guest_sandbox_demo.sql`
- **Stato:** Approvato da Marco (18 dicembre 2026) dopo revisione critica indipendente (15 rilievi integrati, vedi Sezione 15).

---

## 1. Obiettivo e requisiti

### Cosa si costruisce e per chi
Si introduce una **sandbox ospite istantanea senza registrazione** (1 clic esplicito da `/demo`, con fascia discreta su `/login` e `/register`, link diretto in cima a `README.md` / `README.it.md` e link dalla landing `ancora.study`) pensata per i visitatori di Hacker News, GitHub, Reddit e studenti che vogliono toccare con mano il vero lettore PDF, le sottolineature, le citazioni cliccabili, il Metodo Feynman Inverso e il ripasso FSRS prima di creare un account.

Ogni visitatore riceve un **account ospite isolato ed effimero (`is_guest = true`, TTL rigido 24 ore)**, con la guida PDF di esempio pre-popolata (in italiano o inglese in base a `?lang=` / browser) già arricchita da **2 sottolineature**, **1 nota ancorata alla pagina**, **1 Riassunto Studio** e **1 valutazione Metodo Feynman Inverso a semaforo** con citazioni `[p. X]` cliccabili e `gapCards`, più **3 flashcard FSRS** subito in scadenza pronte da ripassare o esportare (Markdown / Anki `.apkg`). L'arricchimento della guida di esempio vale **anche** per gli utenti registrati che aprono la guida da `/welcome` o dallo stato vuoto di `/library`.

### Requisiti coinvolti (verificati in `docs/SPEC.md`)
- `F-01`, `F-02`, `F-03`, `F-04`, `F-05`, `F-06`, `F-07`, `F-08`, `F-09` (`docs/SPEC.md:85-93`): account, sessioni 30 giorni, reset password, eliminazione, export GDPR, OAuth Google/GitHub, inattività.
- `F-20`, `F-30`–`F-36`, `F-50`–`F-54`, `F-123`–`F-124` (`docs/SPEC.md:110,120-126,173-177,235-236`): lettore PDF, sottolineature W3C `TextQuoteSelector`, note, export Markdown, ricerca, traduzione, FSRS, export Anki `.apkg`/`.tsv`.
- `F-62`, `F-63`, `F-64`, `F-65`, `F-66`, **`F-67`** (`docs/SPEC.md:209-214`): onboarding `/welcome`, segnalazioni, copertina → lettore, guida PDF di esempio pre-popolata (`F-66`) e sandbox ospite effimera 1-clic (`F-67`).
- `F-94`, `F-95` (`docs/SPEC.md:223-225`): metriche beta aggregate e funnel di attivazione 30 gg in `/admin` (con blocco separato guida di esempio e blocco separato sandbox ospite).
- `F-100`–`F-107`, `F-170`–`F-174`, `F-190`–`F-193` (`docs/SPEC.md:147-154,284-288,308-311`): Studio AI, Metodo Feynman Inverso, Crediti AI di prova.
- `NF-01`–`NF-08`, `NF-20`, `NF-23`, `NF-30`–`NF-34`, `NF-45` (`docs/SPEC.md:321-328,345,348,358-362,373`): sicurezza multi-tenant, rate limit, bundle `<= 200 KB` gzip, touch target `>= 44 px`, WCAG 2.1 AA, parità IT/EN.

### Decisioni confermate con Marco (18 dicembre 2026)
1. **Isolamento totale:** 1 utente effimero dedicato per visitatore (`is_guest = true`, TTL rigido 24h), mai account demo condiviso.
2. **BYOK e AI live nella sandbox (Scelta 3A):** **disabilitati** (zero chiamate verso OpenRouter/OpenAI/Anthropic/YouTube/Mailgun; costo AI sotto picco HN = `0,00 $`). Gli esempi Studio (Riassunto + valutazione Feynman a semaforo con `gapCards`) sono pre-caricati e pienamente cliccabili (`[p. X ↗]`).
3. **Ingresso (Modello C):** rotta dedicata `/demo` (con supporto `?lang=en|it`, framing in 3 punti, 1 bottone esplicito `POST`, gestione intelligente se già ospite o già loggato) + fascia discreta su `/login` e `/register` + link **`Live Demo (no signup)`** in cima a `README.md` / `README.it.md` e link su landing `ancora.study`.
4. **Pre-popolamento guida di esempio:** attivo **sia** nella sandbox ospite **sia** per gli utenti registrati che aprono la guida da `/welcome` o `/library`.
5. **Uscita / conversione (v1):** banner discreto 24h in cima all'app (inclusi Lettore e Ripasso) + pulsante «Crea account gratuito» che chiude la sessione ospite (`logout({ redirectTo: '/register' })`) senza migrazione dati nella v1.
6. **`POST /api/v1/translate` e `POST/PATCH/DELETE /api/v1/projects` in sandbox:** **confermati bloccati (`403 guest-action-not-allowed`)** per proteggere LibreTranslate/VPS e mantenere focalizzata la sandbox a singola fonte.

---

## 2. Regole che devono restare sempre vere (invarianti)

Ogni invariante è coperta da almeno un test automatico (JUnit 5 / Vitest / Playwright):

1. **Isolamento multi-tenant assoluto (`NF-03`):** ogni sessione ospite ha un proprio `user_id` univoco; nessun ospite può leggere, modificare o cancellare risorse di un altro ospite o di un utente registrato.
2. **Zero traffico esterno e zero abusi dalla sandbox:** un utente `is_guest = true` riceve sempre `403` (`code: "guest-action-not-allowed"`) — **prima** di qualsiasi controllo `email-not-verified` (`F-01`) — su tutti questi endpoint:
   - Upload & OCR: `POST/GET /uploads/**`, `POST /documents/{id}/ocr`;
   - Media & YouTube: `POST /media/**`, `POST/DELETE /integrations/youtube`, `GET /integrations/youtube/callback`;
   - BYOK, AI live & traduzione: `PUT/DELETE /ai/keys/*`, `GET /ai/models`, `POST /ai/estimate`, `POST /ai/actions`, `POST /ai/cards/suggest`, `POST /documents/{id}/studio/generate`, `DELETE /documents/{id}/studio/artifacts/{id}`, `POST /projects/{id}/studio/generate`, `POST /translate`;
   - Billing, feedback, push & account protetti: `POST /billing/checkout|portal|mock/complete`, `POST /feedback`, `POST/DELETE /push/subscriptions`, `POST /auth/verify/resend`, `POST /me/export`, `DELETE /me`, campi protetti di `PUT /settings` (`reminderEmail`, `reminderPush`, `defaultProvider`, `defaultModel`, `aiBillingMode`, `proDefaultModel`);
   - Progetti & Esami mutanti: `POST/PATCH/DELETE /projects/**`, `PUT/PATCH /projects/{id}/sources*`, `PUT/DELETE /projects/{id}/exam`, `GET /projects/{id}/exam/overview|queue`.
   - Difesa in profondità: `TrialAiBudgetService.getSnapshot` restituisce `STATUS_NOT_APPLICABLE` per `user.isGuest()`, `TrialAiBudgetService.reserveForTrial` e `AiKeyAndUsageService` rifiutano `user.isGuest()`, `POST /auth/password/forgot` è no-op silenzioso per indirizzi guest, e `InactiveAccountService` / `PushAndReminderService` filtrano `is_guest = FALSE`.
3. **Scadenza rigida centralizzata (`GuestSessionEnforcementFilter`):** un `OncePerRequestFilter` in `SecurityConfig` dopo il caricamento del `SecurityContext` e prima di `AuthorizationFilter` esegue 1 PK lookup `(status, is_guest, guest_expires_at)` su `users` per ogni richiesta autenticata (salvando `isGuest` in un attributo della richiesta riusabile da `GuestGuard`). Se l'utente non esiste più o `is_guest = TRUE AND guest_expires_at <= now`:
   - sulle rotte `permitAll()` (`/api/v1/auth/csrf`, `/api/v1/auth/guest`, `/api/v1/auth/login`, `/api/v1/auth/register`, `/api/v1/auth/logout`, `/api/v1/auth/google/**`, `/api/v1/auth/github/**`, `/api/v1/auth/password/**`, `/api/v1/auth/verify`, `/api/v1/system/status`, `/api/v1/billing/public-config`, `/actuator/health/**`): invalida silenziosamente la sessione obsoleta + `SecurityContextHolder.clearContext()` e lascia proseguire come richiesta anonima;
   - su **qualsiasi** altra rotta autenticata: invoca `sessionManager.clearCurrentSession(req, res)` e risponde immediatamente `401` (`application/problem+json`, `code: "guest-session-expired"`).
4. **Compatibilità binaria delle sessioni live (`AncoraPrincipal`) e TTL reale 30 giorni (`F-02`):**
   - `AncoraPrincipal` (`AncoraPrincipal.java:18-26`) **non cambia firma né campi** (`serialVersionUID = 1L`).
   - `SessionManager.establishSession` imposta sempre esplicitamente `session.setMaxInactiveInterval(ttlSeconds)` (`30d` per utenti reali, `guestTtlSeconds` per ospiti) e scade l'eventuale principal ospite precedente.
5. **Nessuna resurrezione offline né residui IndexedDB per gli ospiti:** `saveOfflineSession` ignora sempre `profile.isGuest === true` (svuotando la cache) e `loadValidOfflineSession` scarta qualsiasi snapshot guest; `AuthProvider` non esegue `warmReaderChunksIfNeeded` per ospiti, gestisce `401` a tab aperto via callback globale in `api.ts`, e chiama `purgeAllOfflineDataForUser(uid)` sia su `logout()` sia su `401` / scadenza guest.
6. **Zero inquinamento di `/admin` e `F-95`:** `AdminService.listUsers` (con parentesi esplicite su `AND`/`OR`), `getBetaMetrics` (inclusi `users` e `review_logs` con `JOIN users u ON u.id = r.user_id AND u.is_guest = FALSE`) e tutte le 13 query di `computeActivationFunnel` escludono `is_guest = TRUE`. Le righe pre-popolate sulla guida di esempio sono marcate `is_sample_seed = TRUE` così `sampleEngagedCount` conta solo interazioni reali dell'utente (sottolineatura/carta non-seed o `review_logs` su carte della guida).
7. **Idempotenza, zero righe orfane e protezione sessione utente reale su `/demo`:**
   - Un utente reale autenticato (`!isGuest`) che chiama `POST /api/v1/auth/guest` riceve `409 already-authenticated` senza mai essere disconnesso.
   - Un ospite attivo che richiama `POST /api/v1/auth/guest` riusa il proprio `userId` e invoca `sampleDocumentService.createOrGetWelcomeSample(...)` (restituendo la guida esistente o ricreandola se eliminata).
   - Su errore S3 durante la creazione guest: **0 righe `users` orfane** e `sessions_created` non incrementato.
   - Su errore S3 durante `GuestCleanupService.purgeExpiredGuests`: la riga `users` **non** viene cancellata (0 file orfani su S3).
   - Il cap globale `GUEST_DEMO_MAX_ACTIVE` e `guestDemoActiveCount` filtrano sempre `WHERE is_guest = TRUE AND guest_expires_at > ?`.
8. **Zero banner «Verifica la tua email» e zero redirect verso URL ospite:** in tutti i punti UI (`AppShell`, `LibraryPage`, `StudioWorkspacePanel`, `AiPanel`, `PlanAndBillingSection`, `OnboardingPage`, `TrialAiBudgetService.getSnapshot`), un ospite non vede mai avvisi di conferma email né il proprio indirizzo sintetico `guest-*@demo.ancora.local`; uscire dalla demo o scadere non lascia mai `state: { from: '/read/<guestDocId>' }` su `/login` o `/register`.
9. **Budget e qualità:** `frontend` initial JS `<= 200,0 KB` gzip (`NF-20`), `landing` JS `<= 20,0 KB` gzip, `<title>` `30–60` car., `<meta description>` `110–155` car., `h1 === 1`, touch target `>= 44×44 px` (`NF-30`), `0` violazioni `axe-core` WCAG 2.1 AA (`NF-31`), parità 100% `it.json` / `en.json` (`NF-32`).

---

## 3. Dati esistenti e migrazione (`V20__guest_sandbox_demo.sql`)

1. **`users`:** colonne `is_guest BOOLEAN NOT NULL DEFAULT FALSE`, `guest_expires_at TIMESTAMPTZ`, vincolo `chk_users_guest_expiry` e indice parziale `idx_users_guest_expires ON users (guest_expires_at) WHERE is_guest = TRUE`. Allineamento `@Column` in `UserEntity.java` per `hibernate.ddl-auto: validate`.
2. **Flag `is_sample_seed BOOLEAN NOT NULL DEFAULT FALSE`** su `highlights`, `notes`, `cards`, `study_artifacts` (tabelle 100% JDBC; le righe esistenti restano `FALSE`, quindi 0 impatti sull'engagement storico).
3. **Tabella aggregata zero-PII `guest_demo_daily_stats`:** `(day DATE PRIMARY KEY, sessions_created INT, sessions_engaged INT, updated_at TIMESTAMPTZ)` con `sessions_engaged` attribuito al `day` UTC di `created_at` dell'ospite nella stessa transazione del `DELETE`.
4. **Aggiornamento `system_info`:** `UPDATE system_info SET value = 'fase-22-guest-sandbox-demo', updated_at = NOW() WHERE key = 'schema_phase';`.
5. **Rollback:** `GUEST_DEMO_ENABLED=false` disattiva subito la creazione nuove sandbox lasciando attivo il worker di pulizia.

---

## 4. Codice riusato (verificato con prove `file:riga`)

- `SampleDocumentService.java:85-325` e `SamplePdfGenerator.java:56-67,357-473` (cache PDF in RAM, `searchConfig()`, `TransactionTemplate` fuori upload S3, `restorePurgedSample` senza ri-seed).
- `AccountService.java:347-405` (estrazione `boolean tryPurgeUserStoragePrefix(UUID)` senza ingoiare errori S3 nel worker).
- `SessionManager.java:43-135` e `AncoraPrincipal.java:18-26` (TTL esplicito per sessione senza alterare `AncoraPrincipal`).
- `AuthRateLimitFilter.java:32-101`, `RateLimitService.java:15-79` (bucket separato `checkGuest(ip)`).
- `TrialAiBudgetService.java:152-165,235-240`, `AiKeyAndUsageService.java:349,414` (`STATUS_NOT_APPLICABLE` + difesa `isGuest`).
- `AdminService.java:116-141,795-1083` (parentesi `AND`/`OR` su `listUsers`, `is_guest = FALSE` su `users` + `review_logs` + 13 query funnel, `is_sample_seed = FALSE` in `sampleEngagedCount`).
- `oauthProviders.ts:15-65` (`guestDemoEnabled` sullo stesso `/api/v1/system/status`, default `true` per retrocompatibilità mock).
- `PdfReaderView.tsx:2353-2502,2760`, `StudioWorkspacePanel.tsx:1612-1665,2871,4941-5660`, `studioApi.ts:34-127,294-401,508-553`.
- `I18nProvider.tsx:47-57`, `AuthProvider.tsx:109-117,213-284,360-387`, `api.ts:112-123`.
- `landing/src/main.ts:15-43` (`wireAppLinks` su `data-app-path="/demo?lang=${c.lang}"`, `+0 byte` JS), `landing/scripts/generate-html.mjs:945-958`.

---

## 5. Sistemi esterni: stati reali

- **Nessun nuovo servizio esterno.** Garage S3 (~35 KB/ospite, caricati fuori TX e ripuliti con verifica booleana prima del `DELETE` DB).
- **Google / GitHub OAuth (`F-06`, `F-09`):** su inizio OAuth da sessione ospite, scadenza guest + `session.invalidate()` + `SecurityContextHolder.clearContext()` prima di `getSession(true)` (singolo `Set-Cookie` pulito, zero conflitto con `Max-Age=0`).
- **OpenRouter / OpenAI / Anthropic / YouTube / Mailgun / Paddle / Web Push:** 0 chiamate dalla sandbox.

---

## 6. Casi di errore

| Passaggio | Se fallisce a metà | Se viene ripetuto | Se arriva fuori ordine | Se arriva due volte in parallelo |
| --- | --- | --- | --- | --- |
| **`POST /api/v1/auth/guest`** | Upload S3 prima della TX DB unica: se fallisce S3 → 0 `users` orfani e 0 `sessions_created`; se fallisce TX DB → rollback + `deleteSampleObjectsQuietly`. | Ospite attivo riusa `guestUserId` + `createOrGetWelcomeSample` (ricrea la guida se eliminata). | Utente reale → `409 already-authenticated`; ex-ospite scaduto → filtro pulisce cookie vecchio e crea nuova sandbox. | Bottone disabilitato sul client + rate limit IP `5/h` + cap `max-active`. |
| **`SampleDocumentService` + `SampleGuideSeedService`** | Seed nella stessa `TransactionTemplate` di `INSERT INTO documents`; su errore rollback + cleanup S3. | Trova `(user_id, sample_key)` esistente senza ri-eseguire il seed. | Dopo purge `F-08` entra in `restorePurgedSample` senza ri-seed. | Vincolo unico `uq_documents_user_sample_key` gestito fuori TX con cleanup S3 del perdente. |
| **`POST /api/v1/auth/logout` ospite** | Frontend `logout({ redirectTo: '/register' })` pulisce `user`, IndexedDB e `<RequireAuth>` porta a `/register` con `state={null}`. Server scade ospite + `deleteAllUserSessions`. | `204` idempotente. | Altro tab ospite → `401 guest-session-expired` → `api.ts` slogga subito a `/login`. | `204` idempotente, `LEAST(guest_expires_at, now)` monotono. |
| **`GuestCleanupService.purgeExpiredGuests`** | `tryPurgeUserStoragePrefix` = `false` → salta `DELETE` DB e riprova al giro dopo (0 file S3 orfani). | Seleziona solo righe residue scadute (fino a 5 batch da 200 per sweep). | API già bloccata `401` da `GuestSessionEnforcementFilter`. | `DELETE ... WHERE id = ? AND is_guest = TRUE` restituisce `deleted == 0` sul perdente, 0 doppi conteggi `sessions_engaged`. |

---

## 7. Tempo e versioni

- Scadenza rigida 24h via `GuestSessionEnforcementFilter` + handler globale `401` in `api.ts` (logout immediato a tab aperto).
- `AncoraPrincipal` invariato (0 sessioni live rotte al deploy); `DemoPage` lazy-loaded con fallback offline.
- `timeoutMs: 15_000` su `POST /auth/guest`; nessuna persistenza ospite in `ancora.offlineSession.v1`.

---

## 8. Limiti del dispositivo e budget misurati (18 dicembre 2026)

| Metrica | Comando | Baseline misurata | Limite | Stima post-modifica |
| --- | --- | --- | --- | --- |
| **Frontend JS iniziale (`NF-20`)** | `pnpm --dir frontend run build && check:bundle` | **`179,5 KB` gzip** (`600,3 KB` raw) | `<= 200,0 KB` gzip | `~182–183,5 KB` gzip |
| **Landing JS** | `pnpm --dir landing run build && check:bundle` | **`2,8 KB` gzip** (`8,5 KB` raw) | `<= 20,0 KB` gzip | **`2,8 KB` gzip** (`+0 byte`) |
| **Storage S3 sandbox** | `~35 KB` / ospite × `max-active=500` | — | Max `~17,5 MB` | Ripuliti ogni ora dopo 24h |

- `ReaderPage.tsx`: `<GuestBanner />` montato come primo figlio `shrink-0` dentro `.ancora-reader-shell`; offset adattivo per `Aa` (`:6006`), pillola uscita Focus (`:5402`) e `project-header-popover` (`:5909`).
- Landing `360 px`/`390 px`/`1280 px`: `<header> <= 72 px` e `hero-register-cta` interamente sopra `#cookie-banner`.

---

## 9. Risorse condivise e interazioni tra funzioni

- `WorkerSchedulingConfig.java:22`: `poolSize` alzato da `2` a `4` così OCR/ffmpeg non affamano `GuestCleanupService` e promemoria.
- Bucket rate limit separato `checkGuest(ip)` (non consuma `login`/`register`).
- `OnboardingPage` e `LibraryPage` invalidano `STUDY_STATS_QUERY_KEY` dopo `createSampleDocumentApi`.
- `PUT /documents/{id}/toc` resta consentito per gli ospiti.
- Guardie UI complete su `AppShell`, `ReaderPage`, `StudioWorkspacePanel` (nascosto `studio-delete-artifact`), `AiPanel`, `SelectionToolbar`, `LibraryPage`, `ProfilePage` (fix `0/0 = NaN%` + mascheramento email), `DocumentDetailPage`, `StudyPage`, `OnboardingPage`, `BillingCheckoutPage`, `ShareTargetPage`, `ExamPage`.

---

## 10. Punti di ingresso dell'utente

- `/demo` (con `?lang=it|en`): schermata editoriale 3 punti + 1 bottone esplicito `POST` (anonimo), «Torna alla demo» (già ospite), «Sei già connesso» (utente reale, mai sloggato).
- `/login` e `/register`: fascia discreta sotto al titolo → `/demo` (nascosta se `guestDemoEnabled === false`).
- `README.md` / `README.it.md`: **`Live Demo (no signup)`** (`?lang=en` / `?lang=it`) come primo link in cima.
- Landing `ancora.study` / `/en/`: `hero-demo-cta` (`→`), CTA in `#workspace-demo` e CTA finale → `/demo?lang=it|en`.

---

## 11. Processi e configurazione

Variabili d'ambiente propagate in `application.yml`, `infra/.env.example`, `infra/docker-compose.yml`, `infra/docker-compose.local.yml` e `docs/MANUALE-VPS.md`:
- `GUEST_DEMO_ENABLED` (`true`, `backend-api`)
- `GUEST_DEMO_TTL_HOURS` (`24`, `backend-api` + `backend-worker`)
- `GUEST_DEMO_MAX_ACTIVE` (`500`, `backend-api`)
- `GUEST_DEMO_CLEANUP_CRON` (`0 37 * * * *`, `backend-worker`)
- `RATELIMIT_GUEST_CAPACITY` (`5`, `backend-api`)
- `RATELIMIT_GUEST_WINDOW` (`1h`, `backend-api`)

---

## 12. Sicurezza e privacy

- Zero segreti nuovi, zero PII reale, `guest_demo_daily_stats` puramente aggregata, zero persistenza in `localStorage` offline, `purgeAllOfflineDataForUser` su logout e `401`, aggiornamento nota informativa privacy (app + landing) sulla conservazione 24h della modalità demo senza account.

---

## 13. Verifica

- Backend (`GuestSandboxIntegrationTest` + `SampleDocumentIntegrationTest` + JaCoCo >= 80%): creazione IT/EN, isolamento `NF-03`, errore S3 senza righe orfane, matrice completa `403`/`200`, scadenza su tutte le rotte + `permitAll()`, cleanup worker sicuro su errore S3 + stats UTC, `login`/`register`/`OAuth` post-demo con TTL 30d e singolo `Set-Cookie`, esclusione admin + `is_sample_seed`.
- Frontend (`GuestSandboxFlow.test.tsx`, `offlineSession.test.ts`, `NF_32_translations.test.tsx`, coverage >= 70%, bundle `<= 200 KB`).
- E2E Playwright (`frontend/e2e/guest-sandbox-demo.spec.ts` + `landing/e2e/landing.spec.ts`, `390 px` & `1280 px`, `0` violazioni `axe-core` WCAG 2.1 AA, touch targets `>= 44 px`).
- `docker compose config -q` e `git diff --check` pulito.

---

## 14. Domande aperte

Tutte chiuse con Marco il 18 dicembre 2026:
1. `POST /api/v1/translate` in sandbox: **confermato bloccato (`403`)**.
2. Creazione/modifica Progetti (`POST/PATCH/DELETE /api/v1/projects`) in sandbox: **confermato bloccato (`403`)** mantenendo `GET /api/v1/projects` in lettura (`[]`).

---

## 15. Revisione critica

Revisione eseguita da agente indipendente (`Independent Critical Plan Reviewer`) sul codice reale del repository (`V1..V19`, backend, frontend, landing e test esistenti). Tutti i **15 rilievi** (5 Critical, 5 High, 4 Medium, 1 Low) sono stati integrati nel piano prima dell'esecuzione:
1. `[CRITICAL]` Tabella `schema_info` → `system_info` (`schema_phase`) in `V20`.
2. `[CRITICAL]` Scadenza centralizzata via `GuestSessionEnforcementFilter` su tutte le rotte autenticate (con pulizia silenziosa su `permitAll()`) + `GuestGuard` prima di `requireVerifiedEmail`.
3. `[CRITICAL]` Upload S3 fuori TX prima dell'unica `TransactionTemplate` atomica in `GuestSandboxService` (zero `users` orfani su errore S3).
4. `[CRITICAL]` `boolean tryPurgeUserStoragePrefix` (salta `DELETE` DB su errore S3), filtro `guest_expires_at > ?` su cap/metriche attive, `day = UTC(created_at)` su `sessions_engaged` e 5 batch da 200 per sweep.
5. `[CRITICAL]` Callback globale `401` in `api.ts`, `logout({ redirectTo })` + `wasGuestRef` con `state={null}` in `AuthProvider` (zero race `<RequireAuth>`, zero redirect post-login verso `/read/<guestDocId>`).
6. `[HIGH]` `maxInactiveInterval` esplicito (`30d` reali vs `24h` ospiti) in `SessionManager.establishSession` e singolo `Set-Cookie` sui redirect OAuth.
7. `[HIGH]` Aggiunti `DELETE /me`, `GET /integrations/youtube/callback`, `deleteAllUserSessions` su logout ospite, riuso via `createOrGetWelcomeSample` e check `isGuest` in `TrialAiBudgetService`/`AiKeyAndUsageService`.
8. `[HIGH]` Disabilitato `warmReaderChunksIfNeeded` per ospiti, `purgeAllOfflineDataForUser` anche su `401`, nascosti i controlli «Salva offline».
9. `[HIGH]` Offset sotto `<GuestBanner />` per gli overlay `fixed` in `ReaderPage.tsx` (`Aa`, Focus, `project-header-popover`).
10. `[HIGH]` Guardie UI complete (`studio-delete-artifact`, `onSuggestCards`, `AppShell` sidebar progetti, `ProfilePage` `0/0 = NaN%` e mascheramento email).
11. `[MEDIUM]` Parentesi esplicite `AND`/`OR` in `AdminService.listUsers`.
12. `[MEDIUM]` Estensione `oauthProviders.ts` (zero fetch duplicate, default `guestDemoEnabled = true` per mock esistenti).
13. `[MEDIUM]` Aggiornamento `hero-demo-cta` in `generate-html.mjs` (`href`, `data-app-path`, freccia `→`).
14. `[MEDIUM]` Annotazioni `UserEntity` per `ddl-auto: validate`, `search_config` FTS, `range_mode` CHECK e compatibilità `SampleDocumentIntegrationTest`.
15. `[LOW]` Completezza citazioni `SPEC.md` (`F-03`, `F-05`, `F-36`, `F-63`) e 5 casi di test backend aggiuntivi.
