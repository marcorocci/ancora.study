# ADR 0013 — P0 Pronto per la beta chiusa: OAuth Google + GitHub, Onboarding reale, Copertina → Lettore, Funnel `/admin` e Landing mobile

- **Stato:** Approvato (13 dicembre 2026)
- **Piano di riferimento:** [`docs/p0-beta-chiusa.md`](../p0-beta-chiusa.md)
- **Requisiti correlati:** `F-01`, `F-04`–`F-09`, `F-10`, `F-56`, `F-62`, `F-64`, `F-65`, `F-94`, `F-95`, `F-141`, `F-191`, `NF-03`, `NF-04`, `NF-07`, `NF-10`, `NF-12`, `NF-20`, `NF-30`–`NF-33`, `NF-41`

## Contesto

Dalla revisione critica del percorso «primo utente» (`docs/REVIEW-CRITICA.md`, documento locale) sono emersi tre colli di bottiglia che bloccavano i primi 30 secondi prima della beta chiusa:
1. I pulsanti di accesso social stavano in fondo al modulo di registrazione e mancava GitHub (rilevante per i primi beta tester da LinkedIn/GitHub), lasciando molti nuovi utenti fermi alla conferma email; inoltre gli errori di callback OAuth esponevano JSON nel browser.
2. L'onboarding (`/welcome`) restava fuori dal percorso reale (corsa di `RedirectIfAuthenticated` su `/library` e redirect fissi a `/library`), «Scegli un file» non apriva il selettore file del dispositivo, e in Libreria il clic su una copertina apriva la scheda metadati anziché il lettore.
3. Su telefono (`360–390 px`) il banner cookie della landing (`389 px` IT / `316 px` EN) copriva la CTA principale sopra la piega, i 4 pulsanti FSRS nella demo erano `<span>` inerti e `/admin` non esponeva ancora un funnel di attivazione aggregato con coorti mature.

## Decisioni approvate con Marco (13 dicembre 2026)

1. **OAuth Google + GitHub in cima a `/login` e `/register` (`F-06`, `F-07`, `F-09`, `F-191`):**
   - Scelta **1A**: su `/register` i pulsanti Google e GitHub compaiono subito in cima senza caselle `F-07` sopra; i nuovi utenti (non ancora esistenti) completano età `>= 14` anni e termini nella pagina dedicata `/register/complete-google` o `/register/complete-github`. Gli utenti già registrati entrano in un clic.
   - Scelta **5**: i pulsanti social sono guidati da `GET /api/v1/system/status` (`googleOAuthEnabled`, `githubOAuthEnabled`) così le istanze self-hosted senza chiavi non mostrano pulsanti rotti; i pulsanti usano i loghi ufficiali Google «G» e GitHub.
   - Migrazione `V18__github_oauth_provider.sql` che amplia il `CHECK` di `oauth_accounts.provider` a `('google', 'github')` tramite blocco `DO` idempotente.
   - Estrazione di `SocialAccountLinker` per la logica comune (creazione utente, unificazione su email verificata e protezione anti-pre-account-takeover applicata **sia** nel callback diretto **sia** in `completePendingSignup`, chiudendo il bug precedente in `GoogleOAuthService:259-265`). I record `Serializable` di sessione di Google (`OAuthFlowState`, `PendingGoogleSignup`) restano intatti per compatibilità con `SPRING_SESSION_ATTRIBUTES`.
   - GitHub OAuth usa PKCE `S256`, scope `user:email`, `GET /user/emails?per_page=100`, verifica dello scope concesso e accetta solo email `primary && verified` non `@users.noreply.github.com`. Il `subject` è l'`id` numerico immutabile (un eventuale cambio email su GitHub dopo il collegamento non altera `users.email`, come in Google). Il token GitHub non viene mai salvato in DB né in sessione né loggato (`refresh_token_ciphertext = NULL`, `nonce = NULL`, `toString()` oscurato, `ListAppender` nei test, `LogSanitizer` esteso con `gho_`/`ghu_`/`ghs_`/`github_pat_`/`code_verifier=`).
   - Gli errori di callback OAuth (inclusi `RestClientException`, `DataIntegrityViolationException`, `TransactionSystemException` al commit e risposte GitHub HTTP 200 con campo `error`) puliscono la sessione e reindirizzano a `/login?oauthError=<codice>&provider=<google|github>`.
   - I placeholder YouTube `yt-<userId>` in `oauth_accounts` sono esclusi da `googleLinked` e dall'export GDPR `account.json -> linkedAccounts`, evitando falsi positivi per utenti GitHub che collegano YouTube.
   - Rate limit (`NF-07`): `POST /api/v1/auth/google/complete` e `/github/complete` entrano nel bucket `checkRegister`; `POST /api/v1/auth/verify/resend` entra nel bucket `checkForgotPassword`. *(Debito noto invariato: i `GET` di avvio OAuth creano sessione via `getSession(true)` senza rate limit dedicato.)*
   - Informativa privacy aggiornata su `SPEC.md`, landing (`legalCopy.mjs` IT/EN con trasferimento extra-UE USA DPF/SCC e `metaDescription` `110–155` car.) e app (`LegalPages.tsx:65-101` + `it.json`/`en.json`).

2. **Onboarding nel percorso reale e passaggio file (`F-62`, `F-64`, `F-01`):**
   - Scelta **2A**: il passo 1 di `/welcome` resta «Carica il tuo primo libro o video» con un vero `<input type="file" multiple accept={FILE_ACCEPT}>` dentro `<label>` (gesto utente diretto, compatibile iOS PWA), affiancato da un link secondario «Prima mostrami come funziona» per sfogliare le 2 slide su sottolineature e carte.
   - `RedirectIfAuthenticated` usa fallback `'/'` (`HomeEntryRedirect`) invece di `'/library'`, eliminando la corsa con `React.startTransition` di React Router 7 dopo `register()`. Anche i callback Google/GitHub e `CompleteSocialPage` reindirizzano a `'/'`.
   - `VerifyEmailPage` porta a `/welcome` se l'utente autenticato non ha ancora concluso l'onboarding, altrimenti a `/library?openAdd=1` («Carica il primo contenuto»).
   - I file scelti in onboarding passano a `LibraryPage` tramite `lib/pendingUploadHandoff.ts` in memoria, consumati una sola volta con guardia `useRef` (anti-`StrictMode`), aprendo subito `setAddSheetOpen(true)` così avanzamento, errori e «Riprova» (con `retryableSubtitle` preservato) sono immediatamente visibili; se email non verificata, `OnboardingPage` lo segnala chiaramente offrendo «Rinvia email».

3. **Libreria: copertina → lettore e pulsante «Dettagli» (`F-65`):**
   - Scelta **5**: clic su copertina/titolo apre `/read/:id` quando `status === 'ready' && (!isOffline || isOfflineAvailable)`; contenuti `uploaded`/`processing`/`failed` o non scaricati offline continuano ad aprire `/documents/:id`.
   - Un pulsante/link «Dettagli» dedicato (`>= 44×44 px`, fuori dal `<Link>`, nome accessibile breve + `aria-describedby` verso il titolo) apre sempre `/documents/:id` sia in griglia sia in lista.

4. **Funnel di attivazione aggregato in `/admin` (`F-94`, `F-95`):**
   - Scelta **3A**: query aggregate sulle tabelle esistenti, senza nuove colonne DB, sugli utenti `role = 'user'` iscritti negli ultimi 30 giorni; inclusi highlights e cards anche se `deleted_at IS NOT NULL` (l'azione è avvenuta); tassi di attivazione 48h (`>= 1` contenuto E (`>= 1` sottolineatura O `>= 1` carta) entro 48h) e retention giorno 7 (`last_active_at >= created_at + 7 giorni`) calcolati esclusivamente sulle sotto-coorti mature (`created_at <= now - 48h` e `<= now - 7g`).
   - **Limite noto accettato:** poiché l'eliminazione di un documento è fisica (`DELETE FROM documents` con cascata su highlights/cards/review_logs), un utente che cancella definitivamente il proprio unico documento non rientra più nei passi successivi del funnel.

5. **Landing mobile e demo FSRS (`NF-30`–`NF-33`, `SEO-LANDING.md`):**
   - Scelta **4A**: banner cookie mantenuto per prudenza GDPR, ma compattato su mobile (`<= 200 px` sia a `360 px` sia a `390 px`) così `hero-register-cta` resta interamente visibile sopra il banner in IT ed EN, conservando i minimi del Garante, `data-inline-link="true"`, `data-nosnippet` e pari evidenza `<= 1,5 px`.
   - Nella demo interattiva (Tab 4 FSRS), i 4 `<span>` inerti diventano veri `<button>` (`>= 44×44 px`) rivelati dopo «Mostra risposta» con feedback visivo immediato.
   - Aggiornamento `<lastmod>` della Home IT/EN in sitemap (`SEO-LANDING.md:40`).

## Conseguenze

- **Positive:** riduzione drastica dell'attrito nei primi 30 secondi (accesso verificato in 1 clic con Google o GitHub, onboarding operativo con vero selettore file, lettura immediata dalla copertina, CTA landing visibile su telefono) e misurabilità reale del funnel in `/admin` senza nuovo tracciamento utente.
- **Budget bundle (`NF-20`):** con i nuovi pulsanti OAuth, testi ed etichette funnel il bundle iniziale era salito da `197,7 KB` a `200,1 KB` gzip (oltre il limite `200,0 KB`). Applicato il Piano B approvato in `docs/p0-beta-chiusa.md` §8: il dizionario inglese (`en.json`, `23,47 KB` gzip) è caricato in chunk lazy in `I18nProvider.tsx` (con `it.json` statico come fallback immediato, pre-riscaldamento di `en.json` in `warmReaderChunksForKind` per l'offline `F-141`, e aggiornamento Service Worker `v19` → `v20`). Bundle iniziale misurato dopo la modifica: **`178,1 KB` gzip** (`595,6 KB` raw; margine `21,9 KB` sotto il tetto `200,0 KB`).
