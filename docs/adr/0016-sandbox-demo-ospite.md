# ADR 0016 — Sandbox ospite effimera 1-clic (Modello C, Scelta 3A) e Guida di esempio pre-popolata (`F-66`, `F-67`, `F-95`)

- **Stato:** Approvato (18 dicembre 2026)
- **Piano di riferimento:** [`docs/sandbox-demo-ospite.md`](../sandbox-demo-ospite.md)
- **Requisiti correlati:** `F-01`–`F-09`, `F-20`, `F-30`–`F-36`, `F-50`–`F-54`, `F-62`–`F-67`, `F-94`, `F-95`, `F-100`–`F-107`, `F-123`–`F-124`, `F-170`–`F-174`, `F-190`–`F-193`, `NF-01`–`NF-08`, `NF-20`, `NF-23`, `NF-30`–`NF-34`, `NF-45`

## Contesto

Le linee guida di `Show HN` (e l'esperienza di onboarding di visitatori freddi da GitHub, Reddit e motori di ricerca) penalizzano fortemente le web app che mostrano subito un muro di login/registrazione prima di far toccare il prodotto reale. Su `app.ancora.study` ogni visitatore non autenticato veniva rimandato immediatamente a `/login`, impedendo di provare il lettore PDF, le sottolineature, le citazioni cliccabili, il Metodo Feynman Inverso e il ripasso FSRS.

Allo stesso tempo, aprire un account demo condiviso avrebbe causato interferenze e vandalismo tra visitatori simultanei, mentre consentire chiamate AI live, BYOK, upload S3 o invio email da sessioni anonime avrebbe esposto la VPS a costi imprevisti, abuso CPU/RAM e rischi di sicurezza/fiducia.

## Decisioni approvate con Marco (18 dicembre 2026)

1. **Account ospite isolato ed effimero (`F-67`, Scelta 3A):**
   - Migrazione `V20__guest_sandbox_demo.sql`: aggiunge `users.is_guest BOOLEAN NOT NULL DEFAULT FALSE`, `users.guest_expires_at TIMESTAMPTZ`, vincolo `chk_users_guest_expiry`, indice parziale `idx_users_guest_expires` e tabella aggregata zero-PII `guest_demo_daily_stats(day, sessions_created, sessions_engaged, updated_at)`.
   - `POST /api/v1/auth/guest` (protetto da CSRF, rate limit per IP `RATELIMIT_GUEST_CAPACITY`/`WINDOW` separato da login/register, kill-switch `GUEST_DEMO_ENABLED` e tetto globale `GUEST_DEMO_MAX_ACTIVE` filtrato su `guest_expires_at > NOW()`) carica prima i 2 oggetti S3 della guida fuori transazione DB, poi in una singola `TransactionTemplate` atomica crea un utente `is_guest = true` isolato (`email = guest-<uuid>@demo.ancora.local`, `email_verified_at = null`, `onboarding_done_at = now`, `guest_expires_at = now + 24h`), inserisce la guida PDF pre-popolata nella lingua richiesta (`it`/`en`) e incrementa `guest_demo_daily_stats.sessions_created`.
   - `AncoraPrincipal` resta invariato (4 campi, `serialVersionUID = 1L`) per preservare le sessioni JDBC live in `SPRING_SESSION`.
   - `GuestSessionEnforcementFilter` (`OncePerRequestFilter`) verifica `(status, is_guest, guest_expires_at)` su ogni richiesta autenticata: scade immediatamente con `401 guest-session-expired` qualsiasi ospite oltre le 24h (indipendentemente dal timeout sliding della sessione) e pulisce silenziosamente eventuali cookie scaduti sulle rotte `permitAll()`.
   - `GuestGuard` blocca con `403 guest-action-not-allowed` (prima dei controlli `email-not-verified`) tutti gli endpoint esterni, pesanti o sensibili: upload, OCR, media/YouTube, OAuth YouTube, BYOK, AI live, `DELETE` artefatti Studio, `POST /translate`, creazione/modifica Progetti ed Esami, billing checkout/portal, feedback, push, resend email, `POST /me/export`, `DELETE /me` e campi protetti di `PUT /settings`. Restano pienamente funzionanti lettura PDF (`PUT /documents/{id}/toc` incluso), sottolineature, note, ripasso FSRS, creazione carte da `gapCards`, ricerca, export Markdown e Anki `.apkg`/`.tsv`.
   - Pulizia oraria nel `backend-worker` (`GuestCleanupService`, fino a 5 batch da 200 per giro, pool `@Scheduled` alzato da `2` a `4` in `WorkerSchedulingConfig`): rimuove prima gli oggetti S3 tramite `boolean tryPurgeUserStoragePrefix` (saltando il `DELETE` DB su errore S3 per evitare file orfani), revoca tutte le sessioni JDBC e in una singola transazione registra l'eventuale `sessions_engaged` sul `day` UTC di `created_at` solo se `DELETE FROM users WHERE id = ? AND is_guest = TRUE` ha rimosso 1 riga.

2. **Guida PDF di esempio pre-popolata sia in sandbox sia da `/welcome` (`F-66`, `F-95`):**
   - `SampleGuideSeedService` arricchisce ogni nuova guida di esempio IT/EN (mai in `restorePurgedSample` dopo purge `F-08`) con: 2 sottolineature PDF ancorate verbatim al testo reale di `SamplePdfGenerator`, 1 nota ancorata `[p. 2]`, 1 Riassunto Studio e 1 valutazione Metodo Feynman Inverso a semaforo con citazioni `[p. 1]`/`[p. 2]`/`[p. 3]` e `gapCards`, più 3 flashcard FSRS subito in scadenza (`due <= now`, `state = 'new'`, `0` righe in `ai_requests`).
   - Le righe seeded su `highlights`, `notes`, `cards` e `study_artifacts` sono marcate `is_sample_seed = TRUE` così `AdminService.computeActivationFunnel` (`F-95`) continua a misurare il vero `sampleEngagedCount` solo su annotazioni/carte create dall'utente o `review_logs` reali.
   - Tutte le query di `AdminService` (`listUsers` con parentesi `AND`/`OR`, `getBetaMetrics` inclusi `review_logs`, e tutte le 13 query del funnel) escludono `is_guest = TRUE`, aggiungendo un blocco separato per le metriche aggregate della sandbox demo.

3. **Doppio ingresso editoriale (Modello C) e igiene sessione/offline:**
   - Rotta pubblica dedicata `/demo` (lazy-loaded in `App.tsx`, supporto `?lang=it|en` in `I18nProvider` e `DemoPage`) con schermata di framing 3 punti e 1 pulsante esplicito `POST` (zero creazione automatica su `GET`), gestione «Torna alla demo» per chi è già ospite e protezione per chi è già connesso con un account reale.
   - Fascia discreta su `/login` e `/register` (pilotata da `guestDemoEnabled` su `/api/v1/system/status` tramite l'hook esistente `oauthProviders.ts`), link `Live Demo (no signup)` come primo collegamento in `README.md` / `README.it.md`, e link `data-app-path="/demo?lang=..."` sulla landing (`hero-demo-cta` con freccia `→`, sezione `#workspace-demo` e CTA finale, `+0 byte` JS).
   - `<GuestBanner />` montato dentro `AppShell`, `ReaderPage` (primo figlio `shrink-0` in `.ancora-reader-shell` con offset sicuro per popover `Aa`, Focus e popover Progetto) e `ReviewSessionPage`.
   - Zero persistenza offline in `ancora.offlineSession.v1` per sessioni guest, `purgeAllOfflineDataForUser` su logout e `401` a tab aperto (callback globale `setOnUnauthorizedHandler` in `api.ts`), e `logout({ redirectTo })` con `state={null}` in `<RequireAuth>` per prevenire race verso `/login` e redirect post-registrazione verso `/read/<guestDocId>`.
   - Transizione pulita verso login/register/OAuth: `SessionManager.establishSession` imposta sempre esplicitamente `maxInactiveInterval` (`30d` reali vs `24h` ospiti) e i controller OAuth puliscono un eventuale principal ospite senza emettere doppi `Set-Cookie` conflittuali.

## Conseguenze

- **Positive:** qualsiasi visitatore da HN, GitHub, Reddit o landing prova in 1 clic il prodotto reale (PDF, evidenziazioni, citazioni Studio/Feynman, FSRS, export Anki) con costo AI garantito `0,00 $`, isolamento totale e zero inquinamento delle metriche beta.
- **Compromessi accettati:** nessuna migrazione automatica delle annotazioni dalla sandbox all'account registrato nella v1 (poiché vivono solo sulla guida di esempio, ricreabile in 1 clic anche dopo la registrazione); `POST /translate` e creazione Progetti bloccati in sandbox per minimizzare il consumo CPU/RAM anonimo sulla VPS.
