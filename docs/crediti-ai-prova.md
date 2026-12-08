# Piano — Crediti AI di prova con tetti (Fase 19)

> **Stato:** approvato da Marco l'8 dicembre 2026 (tutte le domande della sezione 14 chiuse; in esecuzione).
> **Data:** 7 dicembre 2026, ramo `docs/review-critica-ancora`.
> **Origine:** decisione di Marco del 7 dicembre 2026 sulla [Review critica di Ancora Study](REVIEW-CRITICA.md) (criterio 3.1: eliminare il muro della chiave API al primo ingresso).

---

## 1. Obiettivo e requisiti

Dare a ogni utente Free con email verificata (o accesso Google) una piccola quota **una tantum** di crediti AI testuali gratuiti (usando la chiave OpenRouter della piattaforma, già usata per il Pro), protetta da **quattro livelli di tetti**: per account, giornaliero per utente, globale giornaliero/mensile della piattaforma e anti-ricreazione account. Così chi apre Ancora per la prima volta prova subito riassunti, mappe, flashcard, quiz, verifica Feynman e Tutor senza dover creare una chiave API, senza esporre Ancora a spese impreviste.

### Passo prerequisito obbligatorio prima del codice: `docs/SPEC.md` + ADR

Oggi i requisiti `F-190`–`F-193` **non esistono ancora** in `docs/SPEC.md` (l'ultimo requisito funzionale è `F-184` in [SPEC.md:295](SPEC.md#L295)). Come **primo passo dell'esecuzione** (prima di scrivere codice) si aggiorneranno:
- `docs/SPEC.md`: nuova sezione *«Crediti AI di prova (Fase 19, dopo l'MVP)»* dopo riga 295 con `F-190`–`F-193`; aggiornamento di `F-48` ([SPEC.md:139](SPEC.md#L139)), `F-155` ([SPEC.md:256](SPEC.md#L256)), tabella Free ([SPEC.md:803](SPEC.md#L803)), elenco "Dopo l'MVP" ([SPEC.md:750-758](SPEC.md#L750-L758)) e contratti API ([SPEC.md:528-529](SPEC.md#L528-L529));
- nuovo ADR in `docs/adr/0010-crediti-ai-di-prova.md` con le scelte architetturali e gli eventuali scostamenti.

| ID | Requisito da aggiungere in `SPEC.md` | Criterio di accettazione |
| --- | --- | --- |
| **F-190** | **Portafoglio AI di prova una tantum per account Free verificati:** ogni utente Free con `email_verified_at IS NOT NULL` (incluso accesso Google) e senza chiave BYOK configurata riceve un budget AI testuale una tantum configurabile (proposta: `150.000` micro-USD = **0,15 $**, circa 30–70 azioni su modelli leggeri). Ammesso solo su Tutor, Studio (riassunto, mappa, flashcard, quiz, Feynman), suggerimento carte e capitoli AI. **Escluse** le trascrizioni audio (solo Pro/BYOK) e la traduzione rapida (usa LibreTranslate gratuito, [SPEC.md:845](SPEC.md#L845)). Whitelist separata di soli modelli economici (`openai/gpt-4o-mini`, `google/gemini-2.0-flash-001`) con `maxTokens` output limitato a `<= 2.000` per contenere lo scarto stima/reale. | Un utente Free verificato senza chiave esegue azioni AI nel lettore fino al budget di prova; trascrizioni audio, traduzione rapida e modelli costosi (`gpt-4o`, `claude-3.5-haiku`) non usano mai il trial. |
| **F-191** | **Tetti di sicurezza, anti-abuso e kill-switch:** (a) email verificata obbligatoria (`F-01`); (b) tetto una tantum per account (`FREE_TRIAL_AI_BUDGET_MICROS`); (c) tetto giornaliero per utente (`FREE_TRIAL_AI_USER_DAILY_MAX_ACTIONS`, proposta `20` azioni/giorno UTC, e max `1` richiesta simultanea); (d) tetto globale giornaliero (`FREE_TRIAL_AI_GLOBAL_DAILY_BUDGET_MICROS`, proposta `2.000.000` = 2,00 $/giorno) e mensile (`FREE_TRIAL_AI_GLOBAL_MONTHLY_BUDGET_MICROS`, proposta `20.000.000` = 20,00 $/mese) con blocco atomico; (e) anti-ricreazione account dopo eliminazione (`F-04`) e anti-alias Gmail tramite impronta pseudonimizzata `email_hmac` (HMAC-SHA256) conservata fino a 12 mesi dopo l'eliminazione; (f) kill-switch `FREE_TRIAL_AI_ENABLED` **spento di default (`false`, fail-closed)** in `application.yml` (che blocca solo nuove prenotazioni, mai chiusure o cleanup). | A tetto globale raggiunto il trial risponde `503 trial-ai-paused` senza mai impattare utenti Pro o BYOK; chi elimina l'account e si re-iscrive con la stessa email (o registra in parallelo un alias Gmail) non ottiene un secondo trial e non legge né altera il wallet di un altro account. |
| **F-192** | **Coesistenza con BYOK e Piano Pro + UX trasparente:** precedenza `provider BYOK esplicito > Pro incluso > chiave BYOK dell'utente > prova gratuita`. Nel lettore (Studio/Tutor) compare una barra discreta col residuo della prova che si aggiorna dopo ogni azione; a prova esaurita il messaggio guida verso il Piano Pro (se `checkoutEnabled=true`, link a `/billing`) **e** verso la propria chiave API (`/profile`); senza email verificata invita a confermare l'email. | Chi ha una chiave BYOK o un Piano Pro non tocca mai il wallet trial; a prova esaurita l'aggiunta di una chiave BYOK o l'attivazione del Pro sblocca subito l'AI; con `FREE_TRIAL_AI_ENABLED=false` vale al 100% `F-48`. |
| **F-193** | **Osservabilità Admin, Profilo ed Export GDPR:** `/admin` mostra spesa trial di oggi (giorno UTC), spesa trial degli ultimi 30 giorni e numero utenti che hanno usato il trial (separati dal Pro, senza contenuti privati `F-94`); Profilo mostra lo stato del portafoglio di prova; export GDPR (`F-05`) include il riepilogo trial in `billing_summary.json` (mai `email_hmac`) e le righe `billing_source = 'free_trial'` in `ai_usage.json`. | In `/admin` le spese Pro e Trial sono distinte; l'export ZIP non contiene mai chiavi o `email_hmac`. |

Requisiti esistenti vincolanti: `F-01` ([SPEC.md:85](SPEC.md#L85)), `F-04` ([SPEC.md:88](SPEC.md#L88)), `F-05` ([SPEC.md:89](SPEC.md#L89)), `F-47` ([SPEC.md:138](SPEC.md#L138)), `F-48` ([SPEC.md:139](SPEC.md#L139)), `F-94` ([SPEC.md:219](SPEC.md#L219)), `F-155` ([SPEC.md:256](SPEC.md#L256)), `NF-04`, `NF-07`, `NF-12`, `NF-20` (bundle iniziale ≤ 200 KB gzip), `NF-30`–`NF-33`.

### Decisioni già prese e aperte

- **Prese con Marco (7–8 dicembre 2026):** attivare subito i crediti AI di prova con tetti (`0,15 $` una tantum per account, tetti globali `2,00 $/giorno` e `20,00 $/mese`, inclusi utenti Free già registrati verificati senza chiave BYOK, codice pronto sia per chiave dedicata sia per riuso di `PRO_AI_OPENROUTER_API_KEY`, aggiornamento informativa privacy app + landing con OpenRouter in prova e conservazione 12 mesi dell'impronta HMAC).
- **Aperte:** nessuna (tutte chiuse in Sezione 14).

---

## 2. Regole che devono restare sempre vere (invarianti)

Ogni invariante avrà almeno un test automatico dedicato:

1. **Email verificata obbligatoria:** nessun account con `email_verified_at IS NULL` può mai creare o consumare una prenotazione trial (`F-01`).
2. **Isolamento totale del Piano Pro:** i tetti globali del trial, i lock del trial e gli errori del trial non bloccano, non rallentano e non alterano mai gli utenti Pro (`pro_included`) né gli utenti BYOK.
3. **Precedenza deterministica:** per una richiesta senza provider esplicito vale sempre `Pro effettivo (non in modalità BYOK) > chiave BYOK salvata > prova gratuita (solo Free verificato) > 422 ai-key-missing`. Con provider esplicito `provider = "trial"`, il server ammette la chiamata **solo** se l'utente è Free, verificato, senza chiave BYOK e con flag acceso; in ogni altro caso risponde con errore chiaro senza toccare alcun wallet (vedi matrice in Sezione 4).
4. **Ammissione atomica entro i tetti (e overrun limitato):** nessuna nuova prenotazione trial viene ammessa se `spent_micros + reserved_micros + estimate > budget_micros` (wallet) oppure `spent_micros + reserved_micros + estimate > cap_micros` (bucket globale giornaliero e mensile), verificato dopo `SELECT ... FOR UPDATE` in transazione `REQUIRES_NEW` prima della chiamata HTTP. In fase di `settleText` (dove il costo reale può discostarsi leggermente dalla stima o arrivare su prenotazione `expired`), **non** si impone un `CHECK (spent + reserved <= budget)` che farebbe fallire il settle, ma in prova `maxTokens` output è limitato a `<= 2.000` (allineato alla stima) così l'eventuale scarto sulla singola ultima chiamata resta trascurabile (< 0,001 $).
5. **Ordine di lock anti-deadlock:** in ogni transazione che tocca più tabelle trial, l'ordine di acquisizione dei lock è sempre e solo `trial_ai_reservations -> trial_ai_wallets -> trial_ai_global_buckets (day) -> trial_ai_global_buckets (month)`. Nessuna transazione acquisisce mai un lock in ordine inverso.
6. **Chiusura garantita di ogni prenotazione:** ogni `ResolvedKey` con `billingSource = 'free_trial'` e `reservationId != null` viene chiuso esattamente una volta (`settleText` idempotente in `REQUIRES_NEW`) su successo, stop SSE, errore HTTP/rete, rifiuto dell'executor, oppure liberato dal job `releaseExpiredReservations` dopo il TTL (10 minuti).
7. **Nessun reset del trial e nessun leak cross-account tra alias Gmail:**
   - Eliminare l'account (`F-04`) imposta `user_id = NULL` su `trial_ai_wallets` (con `retention_until = NOW() + 365 giorni`) e su `trial_ai_reservations`, senza cancellare `spent_micros` né `reserved_micros`.
   - Se lo stesso utente si re-iscrive (o arriva una richiesta con lo stesso `email_hmac`) e sul wallet esistente `user_id IS NULL`, il wallet viene riagganciato (`user_id = currentUserId`, **`retention_until = NULL`**) mantenendo il residuo precedente (`0` se già esaurito).
   - Se invece sul wallet esistente `user_id` è **non nullo e diverso da `currentUserId`** (es. due account attivi in parallelo `mario.rossi@gmail.com` e `mariorossi+2@gmail.com`), il secondo account **non** legge i contatori del primo, **non** sovrascrive `user_id` e vede stato `already_claimed` (richiesta rifiutata con `402 trial-ai-budget-exceeded`).
8. **Fail-closed solo sulle nuove prenotazioni:** con `FREE_TRIAL_AI_ENABLED=false` (default in `application.yml`) o chiave OpenRouter vuota, non si aprono nuove prenotazioni trial e l'app si comporta come `F-48`; **tuttavia** `settleText`, `releaseExpiredReservations` e `purgeExpiredOrphanWallets` continuano sempre a girare anche con flag spento, così nessuna prenotazione in volo resta bloccata e la retention GDPR viene sempre rispettata.
9. **Esclusioni fisse:** trascrizioni audio (`MediaTranscriptionService`) e traduzione rapida (`TranslationService`) non prenotano né consumano mai crediti trial; la whitelist trial non include mai modelli con costo output > 1 $/1M token.
10. **Zero dati personali in chiaro nei log e nella retention anti-abuso:** nessun testo utente o chiave nei log (`NF-12`, `NF-04`); `email_hmac` è irreversibile senza `MASTER_ENCRYPTION_KEY` e non appare mai in API, log o export GDPR.

---

## 3. Dati esistenti e migrazione

- **Dati esistenti in produzione:** tabella `users` con account di Marco e di eventuali tester; `ai_requests` ha `CHECK (billing_source IN ('byok', 'pro_included'))` ([V13__billing_pro_and_ai_credits.sql:27-28](../backend/src/main/resources/db/migration/V13__billing_pro_and_ai_credits.sql#L27-L28)).
- **Migrazione `V17__free_trial_ai_credits.sql`** (ultima esistente: `V16__youtube_playlists_and_grouped_sources.sql`):
  1. Aggiorna il vincolo `CHECK` su `ai_requests.billing_source`:
     ```sql
     ALTER TABLE ai_requests DROP CONSTRAINT IF EXISTS ai_requests_billing_source_check;
     ALTER TABLE ai_requests ADD CONSTRAINT ai_requests_billing_source_check
         CHECK (billing_source IN ('byok', 'pro_included', 'free_trial'));
     ```
  2. Crea `trial_ai_wallets`:
     - `id UUID PRIMARY KEY`
     - `user_id UUID REFERENCES users(id) ON DELETE SET NULL` (+ indice `UNIQUE (user_id) WHERE user_id IS NOT NULL`)
     - `email_hmac VARCHAR(64) NOT NULL UNIQUE`
     - `budget_micros BIGINT NOT NULL CHECK (budget_micros >= 0)`
     - `spent_micros BIGINT NOT NULL DEFAULT 0 CHECK (spent_micros >= 0)`
     - `reserved_micros BIGINT NOT NULL DEFAULT 0 CHECK (reserved_micros >= 0)`
     - `actions_count INT NOT NULL DEFAULT 0 CHECK (actions_count >= 0)`
     - `daily_window_day DATE` (giorno UTC dell'ultimo consumo)
     - `daily_actions_used INT NOT NULL DEFAULT 0 CHECK (daily_actions_used >= 0)`
     - `retention_until TIMESTAMPTZ` (valorizzato a `NOW() + INTERVAL '365 days'` su `deleteAccount`, riportato a `NULL` al riaggancio)
     - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()` + trigger `set_updated_at()`.
  3. Crea `trial_ai_reservations`:
     - `id UUID PRIMARY KEY`
     - `wallet_id UUID NOT NULL REFERENCES trial_ai_wallets(id) ON DELETE CASCADE`
     - `user_id UUID REFERENCES users(id) ON DELETE SET NULL` (**non** `ON DELETE CASCADE`, così un `deleteAccount` durante una richiesta AI in volo non distrugge la riga e non lascia `reserved_micros` bloccato nei bucket globali)
     - `day_bucket_key VARCHAR(16) NOT NULL` (es. `'day:2026-12-07'`), `month_bucket_key VARCHAR(16) NOT NULL` (es. `'month:2026-12'`)
     - `action VARCHAR(32) NOT NULL`, `model VARCHAR(128) NOT NULL`
     - `status VARCHAR(16) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'settled', 'expired'))`
     - `reserved_micros BIGINT NOT NULL DEFAULT 0 CHECK (reserved_micros >= 0)`
     - `expires_at TIMESTAMPTZ NOT NULL`, `settled_at TIMESTAMPTZ`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
     - Indice parziale `idx_trial_ai_res_open ON trial_ai_reservations (wallet_id, expires_at) WHERE status = 'open'`.
  4. Crea `trial_ai_global_buckets`:
     - `bucket_key VARCHAR(16) PRIMARY KEY` (`'day:YYYY-MM-DD'` oppure `'month:YYYY-MM'`)
     - `spent_micros BIGINT NOT NULL DEFAULT 0 CHECK (spent_micros >= 0)`
     - `reserved_micros BIGINT NOT NULL DEFAULT 0 CHECK (reserved_micros >= 0)`
     - `requests_count INT NOT NULL DEFAULT 0 CHECK (requests_count >= 0)`
     - `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
     - **Inizializzazione atomica (zero race condition al cambio giorno/mese):** in `reserveForTrial`, per `dayKey` e poi `monthKey`, si esegue sempre `INSERT INTO trial_ai_global_buckets (bucket_key) VALUES (?) ON CONFLICT (bucket_key) DO NOTHING` seguito da `SELECT * FROM trial_ai_global_buckets WHERE bucket_key = ? FOR UPDATE` (stesso pattern verificato di [ProAiBudgetService.java:479-497](../backend/src/main/java/study/ancora/billing/ProAiBudgetService.java#L479-L497)).
- **Utenti Free già esistenti:** nessun backfill in `V17`. Il wallet nasce lazy alla prima prenotazione effettiva; `getSnapshot` in sola lettura restituisce lo stato "disponibile con budget intero" se non esiste ancora alcuna riga per `email_hmac` (o `already_claimed` se esiste una riga con `user_id != currentUserId`).
- **Idempotenza e rollback:** migrazione solo additiva + estensione del `CHECK`. Per disattivare in emergenza senza toccare il DB basta impostare `FREE_TRIAL_AI_ENABLED=false` e riavviare `backend-api`.
- **Dati nel browser:** nessuno stato nuovo in IndexedDB o `localStorage`; la cache PWA del lettore si aggiorna automaticamente al rilascio.

---

## 4. Codice riusato e contratti esatti

Ogni funzione riusata è stata letta per intero:

| File e righe | Cosa riusiamo | Verifiche fatte (limiti, effetti nascosti, correzioni necessarie) |
| --- | --- | --- |
| [AiKeyAndUsageService.java:78-107, 207-331, 379-469, 629-658](../backend/src/main/java/study/ancora/ai/AiKeyAndUsageService.java#L78-L107) | `listKeys`, `listModels`, `resolve`, `resolveForTranslationOrNull`, `recordRequest`, `releaseReservation`, `ResolvedKey` | `listKeys` (:78) è `@Transactional(readOnly = true)`: `TrialAiBudgetService.getSnapshot` sarà solo lettura. `resolveForTranslationOrNull` (:248-255) passerà un flag `allowTrial = false` così la traduzione rapida resta su LibreTranslate. `ResolvedKey` (:629-658) aggiunge `freeTrial()`, `platformFunded()`, `publicProviderId()` → `"trial"` e `publicProviderLabel()` → `"AI Prova"`. `listModels` (:207-216) gestisce `resolved.freeTrial()` restituendo la whitelist locale di modelli trial (senza chiamare OpenRouter remoto). **`insertRequest` (:433-469) va spostato in un bean/metodo `REQUIRES_NEW`** (dopo `settleText`, già `REQUIRES_NEW`) con `catch (DataIntegrityViolationException)` interno, così se `deleteAccount` avviene durante una chiamata in volo dentro un metodo `@Transactional` (`StudioAiService:191,433`, `MediaChapterService:130`), la transazione chiamante PostgreSQL non va in stato aborted (`25P02`). |
| [ProAiBudgetService.java:84-94, 128-145, 406-449](../backend/src/main/java/study/ancora/billing/ProAiBudgetService.java#L84-L94) | `textCreditsConfigured`, `masterOpenRouterKey`, `computeTextCostMicros` | `textCreditsConfigured` e `masterOpenRouterKey` (:84-94) e `computeTextCostMicros` (:128-137) sono puri e side-effect free. Il cleanup scaduto del trial gira sullo stesso scheduler del worker (`@Profile({"worker", "dev"})`, [WorkerSchedulingConfig.java:15](../backend/src/main/java/study/ancora/worker/WorkerSchedulingConfig.java#L15)). |
| [BillingEntitlementService.java:106-145, 383-405](../backend/src/main/java/study/ancora/billing/BillingEntitlementService.java#L106-L145) | `isEffectivePro`, `proAiAvailable`, `exportSummary` | Nessuna scrittura nascosta. `exportSummary` (:383) accetterà anche `TrialAiBudgetDto` (privo di `email_hmac`) per `billing_summary.json`. |
| [AiActionStreamService.java:268-335, 517-545, 644-671](../backend/src/main/java/study/ancora/ai/AiActionStreamService.java#L268-L335), [StudioAiService.java:191, 243, 433, 479](../backend/src/main/java/study/ancora/ai/StudioAiService.java#L191), [MediaChapterService.java:130, 200-270](../backend/src/main/java/study/ancora/media/MediaChapterService.java#L130) | Chiamanti di `resolveAndReserveForAction` | **Due correzioni verificate:** (1) in `AiActionStreamService.suggestCards` (:520-545) aggiungiamo il flag `boolean recorded` come in `MediaChapterService:204` per impedire doppi insert su `ai_requests`; (2) per `resolved.freeTrial()`, limitiamo `maxTokens` di output a `Math.min(maxTokens, 2_000)` in `AiActionStreamService` (:644,:656,:671 oggi passano `4096`) e in `StudioAiService` (oggi `2500`), così la prenotazione copre realisticamente il costo massimo della risposta. Tutti i DTO accettano `@Size(max = 32) String provider` ([AiDtos.java:80](../backend/src/main/java/study/ancora/ai/AiDtos.java#L80), [StudioDtos.java:62](../backend/src/main/java/study/ancora/ai/StudioDtos.java#L62), [MediaDtos.java:186](../backend/src/main/java/study/ancora/media/MediaDtos.java#L186)). |
| [TranslationService.java:133-170](../backend/src/main/java/study/ancora/ai/TranslationService.java#L133-L170) | `resolveForTranslationOrNull` | Non usa mai il trial: resta su LibreTranslate per utenti Free senza chiave BYOK. |
| [EncryptionService.java:27-37](../backend/src/main/java/study/ancora/common/crypto/EncryptionService.java#L27-L37) | `MASTER_ENCRYPTION_KEY` (32 byte) | Aggiungeremo `hmacSha256Hex(String domain, String value)` usando `Mac.getInstance("HmacSHA256")` con `secretKey` su `domain + ":" + value`, senza esporre `secretKey`. |
| [AccountService.java:256-341](../backend/src/main/java/study/ancora/account/AccountService.java#L256-L341) | `exportUserDataZip`, `deleteAccount` | In `deleteAccount` (:326-341), prima di `userRepository.delete(user)`, aggiorniamo `trial_ai_wallets SET retention_until = NOW() + retentionDays WHERE user_id = ?` (il FK `ON DELETE SET NULL` azzera `user_id` automaticamente senza toccare wallet di altri utenti). |
| [AuthService.java:236-238](../backend/src/main/java/study/ancora/account/AuthService.java#L236-L238) | `normalizeEmail` | Non esiste cambio email in tutto il backend (`setEmail` solo in `AuthService.java:73` e `GoogleOAuthService.java:293`). Aggiungiamo `canonicalizeEmailForTrial(email)` (lowercase + trim + per `gmail.com`/`googlemail.com` rimozione `.` e `+tag` nella parte locale). |
| [InactiveAccountService.java:63-108](../backend/src/main/java/study/ancora/account/InactiveAccountService.java#L63-L108) | Job notturno di manutenzione | Aggiungiamo `trialAiBudgetService.purgeExpiredOrphanWallets(now)` (`DELETE FROM trial_ai_wallets WHERE user_id IS NULL AND retention_until <= ?`). |
| [AdminService.java:782-876](../backend/src/main/java/study/ancora/admin/AdminService.java#L782-L876), [AdminPage.tsx:388-407](../frontend/src/pages/AdminPage.tsx#L388-L407) | `getBetaMetrics`, UI Admin | Estendiamo `BetaMetricsResponse`, `adminAndFeedbackApi.ts` e `AdminPage.tsx` con `trialUsersCount`, `todayTrialAiSpendUsd` (giorno UTC corrente, coerente con `trial_ai_global_buckets`) e `monthlyTrialAiSpendUsd` (ultimi 30 giorni), separati da `monthlyProAiSpendUsd`. |
| [aiApi.ts:7, 55-125](../frontend/src/lib/aiApi.ts#L7), [AiPanel.tsx:121-126, 180-186, 270-286, 1037-1053, 1255-1267](../frontend/src/readers/AiPanel.tsx#L121-L126), [StudioWorkspacePanel.tsx:127-132, 321-327, 370, 458-488, 1235, 1363, 1871-1887](../frontend/src/readers/StudioWorkspacePanel.tsx#L127-L132), [ReaderPage.tsx:393, 966, 3290-3296, 5036, 5295](../frontend/src/pages/ReaderPage.tsx#L3290-L3296), [MediaReaderView.tsx:727-738](../frontend/src/readers/MediaReaderView.tsx#L727-L738), [PlanAndBillingSection.tsx:198-245](../frontend/src/components/billing/PlanAndBillingSection.tsx#L198-L245) | Provider AI, modelli, refresh, banner ed errori | Estensioni complete dettagliate sotto: `AiRequestProvider = AiProviderId | 'pro' | 'trial'`, `billingSource = 'byok' | 'pro_included' | 'free_trial'`, etichette in `PROVIDER_NAMES`/`PROVIDER_DISPLAY`, reset di `selectedModel`/`overrideModel` al cambio di `activeProvider` o se fuori lista, `studioErrorCode` in `StudioWorkspacePanel`, `onRefreshAiKeys` da `ReaderPage` verso `StudioWorkspacePanel`/`AiPanel`/`MediaReaderView`, `describeAiError` in `MediaReaderView.handleSuggestChapters`, `hasAnyAiKey` esteso in `ReaderPage:3294-3296` (lasciando invariato `hasOpenAiKey` per le trascrizioni). |

### Matrice esatta di `AiKeyAndUsageService.resolve(...)`

| `requestedProvider` | Profilo utente | Risultato |
| --- | --- | --- |
| `openrouter` / `openai` / `anthropic` | Qualunque | BYOK puro (`requireResolvedKey`), invariato |
| `pro` | Pro effettivo (mode ≠ `byok`) | Pro incluso (`pro_included`), invariato |
| `pro` | Free o Pro in mode `byok` | `requireResolvedKey` (o `422 ai-key-missing`), invariato |
| `trial` | Free + email verificata + **nessuna chiave BYOK** + flag acceso | **Trial** (`free_trial`, whitelist modelli trial, prenotazione atomica se `reserve=true`) |
| `trial` | Pro effettivo | `400 trial-not-applicable` (deve usare `pro` o BYOK) |
| `trial` | Free con chiave BYOK configurata | `400 trial-not-applicable` (ha già chiave BYOK) |
| `trial` | Free con email non verificata | `403 email-not-verified` (con messaggio chiaro su conferma email) |
| `trial` | Flag spento o OpenRouter non configurata | `422 ai-key-missing` (`F-48`) |
| `null` (default) | Pro effettivo (mode ≠ `byok`) | Pro incluso (con fallback BYOK se `mode=auto`), invariato |
| `null` (default) | Free con chiave BYOK configurata | BYOK (`findPreferredKeyOrNull`), invariato |
| `null` (default) | Free senza chiave BYOK + email verificata + flag acceso | **Trial** (`free_trial`) |
| `null` (default) | Free senza chiave BYOK + (email non verificata **o** flag spento) | `422 ai-key-missing` (`F-48`) |

### Schema JSON dei DTO estesi

- **`BillingDtos.TrialAiBudgetDto`** (incluso in `AiKeysListResponse.trialBudget`, `BillingStatusResponse.trialBudget` e `BillingExportDto.trialAiBudget`):
  ```json
  {
    "enabled": true,
    "status": "available | email_unverified | exhausted | daily_limit_reached | global_cap_reached | already_claimed | disabled | not_applicable",
    "budgetMicros": 150000,
    "spentMicros": 12400,
    "reservedMicros": 0,
    "remainingMicros": 137600,
    "usedPercent": 8,
    "actionsUsed": 6,
    "dailyActionsLimit": 20,
    "dailyActionsUsed": 6,
    "exhausted": false
  }
  ```
  *(Nota sicurezza: per `status = "already_claimed"`, `budgetMicros`/`spentMicros`/`reservedMicros`/`remainingMicros`/`actionsUsed`/`dailyActionsUsed` sono sempre `0` e `exhausted = true`, così nessun dato dell'altro account viene mai esposto.)*
- **`AiDtos.AiKeysListResponse`** aggiunge in coda (tutti campi opzionali retrocompatibili):
  - `boolean trialAiAvailable` (`true` solo quando `trialBudget.status == "available"` e utente Free senza chiavi BYOK)
  - `String trialDefaultModel`
  - `List<AiModelOption> trialModels` (con `provider = "trial"`)
  - `TrialAiBudgetDto trialBudget`
  - `boolean proCheckoutEnabled` (da `BillingProperties`, così `AiPanel` e `StudioWorkspacePanel` sanno se mostrare la CTA `/billing` senza una chiamata HTTP aggiuntiva in `ReaderPage`).
- **Codici errore coerenti backend ↔ `describeAiError` (`frontend/src/lib/aiApi.ts`):**
  - `402 trial-ai-budget-exceeded` → banner esaurito con CTA `/billing` (se `proCheckoutEnabled`) + CTA `/profile` (BYOK)
  - `429 trial-ai-daily-limit` → «Hai raggiunto il limite giornaliero della prova AI (riprova domani o aggiungi una tua chiave in Profilo)»
  - `429 trial-ai-concurrency-limit` → «Attendi che termini l'azione AI in corso prima di avviarne un'altra»
  - `503 trial-ai-paused` → «La prova AI gratuita è in pausa per oggi (riprova domani o aggiungi una tua chiave in Profilo)»
  - `400 trial-model-not-allowed` → «Modello non incluso nella prova gratuita»

---

## 5. Sistemi esterni: stati reali

- **OpenRouter (chiave master `PRO_AI_OPENROUTER_API_KEY` o dedicata `FREE_TRIAL_AI_OPENROUTER_API_KEY`):** stesso provider e stessa integrazione HTTP/SSE già in produzione per il Piano Pro (`OpenRouterProvider`).
  - **Prezzi dei modelli nella whitelist trial** (da [BillingProperties.java:132-141](../backend/src/main/java/study/ancora/billing/BillingProperties.java#L132-L141), unità micro-USD/token = USD/1M token):
    - `openai/gpt-4o-mini`: `0,15` input / `0,60` output (`vision: true`, supporta Snipping Tool).
    - `google/gemini-2.0-flash-001`: `0,10` input / `0,40` output (`vision: true`).
  - **Tariffe verificate (8 dicembre 2026):** i prezzi listino base OpenRouter coincidono con `BillingProperties.java:132-135` (`openai/gpt-4o-mini` 0,15 / 0,60 $/1M token; `google/gemini-2.0-flash-001` 0,10 / 0,40 $/1M token). In produzione va comunque impostato un **Credit limit** mensile nella dashboard OpenRouter (hard stop di ultima istanza, come già documentato in [MANUALE-VPS.md:1151](MANUALE-VPS.md#L1151)).
  - **Stima realistica dei costi per azione su `gpt-4o-mini`:**
    - Domanda Tutor / spiegazione (2.000 tok in, 800 out): ~`780` micro-USD (~0,0008 $).
    - Studio (Riassunto / Mappa / Quiz / Flashcard / Feynman su capitolo 8.000 tok in, 1.500 out): ~`2.100` micro-USD (~0,0021 $).
    - Prenotazione conservativa su capitolo grande (20.000 tok in, 2.000 out): ~`4.200` micro-USD (~0,0042 $).
    - Con **0,15 $ (`150.000` micro-USD)** per account un nuovo utente fa comodamente **30–70 azioni reali**, con tetto massimo assoluto di **20 $/mese** su tutta la piattaforma.
- **Browser API:** nessuna nuova API del browser coinvolta.
- **Paddle:** non toccato (il pulsante «Passa a Pro» si mostra solo se `proCheckoutEnabled === true`).

---

## 6. Casi di errore

| Passaggio | Se fallisce a metà | Se viene ripetuto | Se arriva fuori ordine | Se arriva due volte in parallelo |
| --- | --- | --- | --- | --- |
| `reserveForTrial` (transazione `REQUIRES_NEW`) | Rollback integrale: nessun `reserved_micros` né riga `open` rimane sul wallet o sui bucket globali. | Crea una nuova prenotazione solo se capienza, limite giornaliero e concorrenza (max 1) lo permettono. | Non applicabile (sincrono). | `SELECT ... FOR UPDATE` sul wallet serializza lo stesso utente: il secondo vede `open >= 1` e riceve `429 trial-ai-concurrency-limit`. Due utenti diversi si serializzano sui bucket globali (`day` poi `month`, < 5 ms): impossibile superare il tetto globale. Due account diversi con lo stesso `email_hmac` (alias Gmail): il secondo vede `user_id != currentUserId` e riceve `402 trial-ai-budget-exceeded` senza modificare il wallet del primo. |
| Chiamata HTTP / SSE verso OpenRouter dopo `reserveForTrial` | `AiActionStreamService.recordOnce` / `StudioAiService` / `MediaChapterService` chiamano `recordRequest` (o `releaseReservation` se l'executor rifiuta), che chiama `settleText` in `REQUIRES_NEW`: scala `reserved_micros`, addebita i soli token effettivi e restituisce `-1` su `daily_actions_used` se `!succeeded && inputTokens == 0 && outputTokens == 0` (stesso giorno UTC). | Nuovo tentativo crea una nuova prenotazione. | Se il worker scade la prenotazione prima del `settleText` tardivo, `settleText` vede `status = 'expired'`: non tocca `reserved_micros` (già liberato) ma contabilizza comunque `spent_micros` sul wallet e sui bucket originali (`day_bucket_key`, `month_bucket_key`). | Protetto dal limite di concorrenza `1` per utente trial. |
| `settleText` (chiusura prenotazione) | Se il DB fallisce durante `settleText`, la prenotazione resta `open` fino al TTL (10 min), poi il worker la marca `expired` e rilascia `reserved_micros` su wallet e bucket globali. | **Idempotente:** `lockReservation FOR UPDATE` controlla `status = 'settled'` e ritorna `0L` senza doppio addebito. | Se arriva dopo la mezzanotte UTC, usa `day_bucket_key` e `month_bucket_key` salvati sulla prenotazione, mai `LocalDate.now()`. | Serializzato da `SELECT ... FOR UPDATE` sulla riga `trial_ai_reservations`. |
| `deleteAccount` durante una richiesta AI in volo | `trial_ai_wallets.user_id` e `trial_ai_reservations.user_id` diventano `NULL` (`ON DELETE SET NULL`), la riga di prenotazione sopravvive e viene chiusa da `settleText` o dal cleanup worker. `insertRequest` gira in una propria `REQUIRES_NEW` con `catch (DataIntegrityViolationException)` così non manda mai in `25P02` (rollback-only) la transazione chiamante. | `deleteAccount` fallisce con `401` se l'utente non esiste più. | `settleText` usa `wallet_id` e `bucket_key`, non `user_id`. | Gestito dalla transazione. |
| `releaseExpiredReservations` (worker ogni 5 min) | Rollback della singola batch; riprova al ciclo successivo. Gira sempre anche se `FREE_TRIAL_AI_ENABLED=false`. | `FOR UPDATE SKIP LOCKED` su `status = 'open' AND expires_at <= now`: ogni riga scade una volta sola. | Se `settleText` chiude un istante prima, `SKIP LOCKED` salta la riga. | `SKIP LOCKED` impedisce doppi rilasci anche con più repliche worker. |

---

## 7. Tempo e versioni

- **Cambio di giorno / mese a cavallo della richiesta (mezzanotte UTC):** `day_bucket_key` e `month_bucket_key` sono salvati su `trial_ai_reservations` al momento della prenotazione, così `settleText` e `releaseExpiredReservations` decrementano sempre `reserved_micros` sugli stessi bucket.
- **Regola netta per `daily_actions_used`:** il contatore si azzera al cambio di data UTC dentro il lock del wallet, si incrementa di `+1` in `reserveForTrial` e viene **rimborsato di `-1`** in `settleText` solo se `!succeeded && inputTokens == 0 && outputTokens == 0` e la prenotazione appartiene allo stesso giorno UTC (`day_bucket_key` uguale a oggi). Così un 502/timeout OpenRouter non fa perdere tentativi all'utente, mentre lo spam resta bloccato da `AuthRateLimitFilter.checkAi` (30 req/min).
- **Cambio piano o esaurimento mentre il lettore è aperto:** `ReaderPage` passa il callback `onRefreshAiKeys` a `StudioWorkspacePanel`, `AiPanel` e `MediaReaderView`; dopo ogni `done` o errore `trial-ai-*` viene richiamato `fetchAiKeys()` in background per aggiornare residuo, barra e banner senza ricaricare la pagina. Quando cambia `activeProvider` (o `selectedModel`/`overrideModel` non è più presente nella lista `models`), i componenti resettano automaticamente il modello al `providerDefaultModel` corrente.
- **Aggiornamento dell'app:** nuovi campi JSON opzionali, retrocompatibili.
- **Rete lenta / 502-503-504:** `503 trial-ai-paused` è un `ProblemDetail` JSON gestito da `describeAiError` senza mai portare al login.

---

## 8. Limiti del dispositivo e budget misurati

- **Memoria / Spazio dispositivo:** nessun impatto (solo JSON di pochi centinaia di byte in RAM).
- **Browser supportati:** nessuna API recente aggiunta; compatibile con tutti i browser già supportati (incluso iOS Safari).
- **Budget bundle iniziale (`NF-20`, limite `200.0 KB` gzip) — MISURATO OGGI:**
  - Comando eseguito: `pnpm --dir frontend run check:bundle`
  - Risultato reale: `assets/index-HyCm1mDo.js` `179.6 KB` gzip + `assets/vendor-CBKJQ5Zd.js` `18.0 KB` gzip = **`197.6 KB` gzip** (margine attuale: **`2.4 KB` gzip**).
  - **Analisi per chunk (verificata su codice):**
    - `ReaderPage` (`AiPanel`, `StudioWorkspacePanel`, `MediaReaderView`), `AdminPage` e `BillingCheckoutPage` sono **lazy** ([App.tsx:25-31](../frontend/src/App.tsx#L25-L31)) → **0 KB** sul bundle iniziale.
    - Entrano nel bundle iniziale: `aiApi.ts`, `billingApi.ts`, `PlanAndBillingSection.tsx` (importato staticamente da `ProfilePage.tsx:14`, statica in [App.tsx:15](../frontend/src/App.tsx#L15)), `it.json` e `en.json` (statici in `I18nProvider.tsx`).
    - **Stima incremento:** ~12 chiavi brevi IT+EN (~`0,50 KB` gzip) + tipi/helper/errori in `aiApi.ts` (~`0,20 KB` gzip) + barra trial in `PlanAndBillingSection.tsx` (~`0,20 KB` gzip) = **`+0,9 KB` gzip** → totale stimato **`~198,5 KB` gzip** (`<= 200.0 KB`).
    - **Piano di contingenza (se si supera `199,2 KB`):** rendere `ProfilePage` lazy in `App.tsx` (libera > 6 KB gzip dal bundle iniziale).

---

## 9. Risorse condivise e interazioni tra funzioni

- **Chiave OpenRouter:** supportiamo `FREE_TRIAL_AI_OPENROUTER_API_KEY` dedicata con ripiego su `PRO_AI_OPENROUTER_API_KEY` se vuota. Con chiave dedicata Marco può impostare due credit limit indipendenti su OpenRouter (Pro vs Trial). Con chiave condivisa, il tetto globale mensile del trial (default 20 $) va mantenuto ben sotto il credit limit OpenRouter (es. 50 $).
- **Rate limit Bucket4j (`checkAi`, [AuthRateLimitFilter.java:63-86](../backend/src/main/java/study/ancora/common/ratelimit/AuthRateLimitFilter.java#L63-L86)):** resta condiviso per IP (30 req/min). Il trial aggiunge concorrenza max `1` per utente e limite giornaliero `20` azioni/giorno UTC su DB (sopravvivono ai riavvii).
- **Concorrenza Pro vs Trial:** `pro_ai_reservations` e `trial_ai_reservations` sono tabelle separate → zero interferenze.
- **Trascrizioni audio e Traduzione rapida:** non toccano mai il trial (invariante 9).

---

## 10. Punti di ingresso dell'utente

- **Nuovo utente via email non ancora verificata:** entra in `/library` (upload bloccato da `F-01`); `trialBudget.status = 'email_unverified'` e nessun credito viene concesso né speso.
- **Nuovo utente via Google (o dopo conferma email):** `email_verified_at != null`. Al primo PDF/EPUB/video aperto in `/read/:id`, `GET /api/v1/ai/keys` restituisce `trialAiAvailable: true` e `trialBudget.status: 'available'`. I pulsanti di Studio, Tutor e Capitoli AI sono **subito attivi**, senza configurazioni.
- **Utente offline:** `isOffline` ha precedenza su tutto ([AiPanel.tsx:1038](../frontend/src/readers/AiPanel.tsx#L1038), [StudioWorkspacePanel.tsx:1872](../frontend/src/readers/StudioWorkspacePanel.tsx#L1872)).
- **Sessione scaduta / non loggato:** gli endpoint `/api/v1/ai/*` restano autenticati (401 → login).
- **Due schede aperte dallo stesso utente trial:** la seconda richiesta simultanea riceve `429 trial-ai-concurrency-limit`.
- **Da telefono (390 px) o PWA:** barra residuo trial compatta su 1 riga; tutti i controlli rispettano `>= 44×44 px` (`NF-30`) e contrasto WCAG 2.1 AA (`NF-31`).

---

## 11. Processi e configurazione

Il codice gira in **entrambi** i processi backend:
- **`backend-api`:** risoluzione chiavi, `reserveForTrial`, `settleText`, snapshot `GET /api/v1/ai/keys` e `GET /api/v1/billing/status`, metriche `GET /api/v1/admin/metrics`, `deleteAccount`.
- **`backend-worker`:** job pianificato `TrialAiBudgetService.releaseExpiredReservations` (ogni 5 minuti, `@Profile({"worker", "dev"})`) e job notturno `InactiveAccountService` (`purgeExpiredOrphanWallets`). **Entrambi girano indipendentemente da `FREE_TRIAL_AI_ENABLED`**, così spegnere il kill-switch non lascia mai prenotazioni aperte né blocca la pulizia GDPR.
- **`frontend`:** banner, barra residuo, `describeAiError`, scheda Profilo, `MediaReaderView` e sezione `/admin`.
- **`landing`:** aggiornamento di `landing/src/i18n/landingCopy.mjs` (`pricing.free` IT/EN `:359,:365` e FAQ, nel rispetto di `docs/SEO-LANDING.md`) e `landing/src/i18n/legalCopy.mjs` (IT `:44,:52,:76,:90` e EN `:246,:254,:278,:292`).

### Variabili d'ambiente per processo

Tutte da aggiungere in `infra/.env.example`, `infra/docker-compose.yml`, `infra/docker-compose.local.yml` (con default `${FREE_TRIAL_AI_ENABLED:-false}` così gli E2E esistenti che testano `ai-no-key-banner` non cambiano comportamento), `backend/src/main/resources/application.yml` e documentare in `docs/MANUALE-VPS.md`:

| Variabile | Default `application.yml` | `backend-api` | `backend-worker` | Note |
| --- | --- | :---: | :---: | --- |
| `FREE_TRIAL_AI_ENABLED` | `false` *(fail-closed)* | Sì | No *(cleanup sempre attivo)* | Kill-switch immediato (`true` in `.env` per attivare) |
| `FREE_TRIAL_AI_OPENROUTER_API_KEY` | `""` *(ripiega su `PRO_AI_OPENROUTER_API_KEY`)* | Sì | No | Chiave OpenRouter dedicata opzionale con proprio credit limit |
| `FREE_TRIAL_AI_DEFAULT_MODEL` | `openai/gpt-4o-mini` | Sì | No | Modello predefinito del trial |
| `FREE_TRIAL_AI_BUDGET_MICROS` | `150000` *(0,15 $)* | Sì | No | Tetto una tantum per account |
| `FREE_TRIAL_AI_USER_DAILY_MAX_ACTIONS` | `20` | Sì | No | Massimo azioni/giorno UTC per utente |
| `FREE_TRIAL_AI_MAX_CONCURRENT` | `1` | Sì | No | Massimo richieste AI simultanee per utente trial |
| `FREE_TRIAL_AI_GLOBAL_DAILY_BUDGET_MICROS` | `2000000` *(2,00 $)* | Sì | No | Tetto globale giornaliero UTC di tutta la piattaforma |
| `FREE_TRIAL_AI_GLOBAL_MONTHLY_BUDGET_MICROS` | `20000000` *(20,00 $)* | Sì | No | Tetto globale mensile UTC di tutta la piattaforma |
| `FREE_TRIAL_AI_RESERVATION_TTL_MINUTES` | `10` | Sì | Sì | TTL prenotazioni orfane (letto anche dal worker) |
| `FREE_TRIAL_AI_RETENTION_DAYS` | `365` | Sì | Sì | Conservazione impronta `email_hmac` dopo `deleteAccount` (letto da API e worker) |

- **CSP / CSRF / Permessi:** nessun nuovo endpoint pubblico, nessuno script esterno; tutti gli endpoint toccati sono già protetti da sessione + CSRF (`SpaCsrfSupport`) + rate limit (`AuthRateLimitFilter`).

---

## 12. Sicurezza e privacy

- **Segreti:** `FREE_TRIAL_AI_OPENROUTER_API_KEY` (e `PRO_AI_OPENROUTER_API_KEY`) restano solo in env sul server; `ResolvedKey.toString()` redige sempre `decryptedKey` ([AiKeyAndUsageService.java:654-657](../backend/src/main/java/study/ancora/ai/AiKeyAndUsageService.java#L654-L657)). `LogSanitizer` continua a filtrare i log.
- **Anti-abuso e GDPR (F-04, F-05):**
  - `email_hmac` = `HMAC-SHA256(MASTER_ENCRYPTION_KEY, "ancora-trial-email-v1:" + canonicalEmail)` → impronta pseudonimizzata, mai in chiaro, mai loggata, mai esposta in API o export ZIP.
  - Su eliminazione account (`F-04`): `user_id` diventa `NULL` e `retention_until = NOW() + 365 giorni`; al termine dei 365 giorni `InactiveAccountService` cancella la riga definitivamente.
  - **Aggiornamento informativa privacy obbligatorio** (in [LegalPages.tsx:92-95, 103-136](../frontend/src/pages/LegalPages.tsx#L92-L95), `frontend/src/i18n/locales/{it,en}.json` e [legalCopy.mjs:44, 52, 76, 90, 246, 254, 278, 292](../landing/src/i18n/legalCopy.mjs#L44)):
    1. Specificare che OpenRouter è usato come fornitore AI sia per il **Piano Pro** sia per i **crediti di prova gratuiti** (solo su richiesta esplicita dell'utente).
    2. Aggiungere nella tabella retention la conservazione fino a 12 mesi dell'impronta pseudonimizzata dell'email (HMAC) dopo l'eliminazione dell'account al solo fine di prevenire abusi sui crediti gratuiti (base giuridica: legittimo interesse, art. 6.1.f GDPR).
  - **Export GDPR (`F-05`):** `billing_summary.json` aggiunge `trialAiBudget` (privo di `email_hmac`); `ai_usage.json` include già tutte le righe `ai_requests` con `billing_source = 'free_trial'`.

---

## 13. Verifica

### Test automatici da aggiungere/estendere

1. **Backend — nuova suite `FreeTrialAiCreditsIntegrationTest` (JUnit 5 + Testcontainers + WireMock + clock mutabile):**
   - Utente Free **non verificato** (`email_verified_at == null`): `trialAiAvailable=false`, `status=email_unverified`, chiamata AI (`provider=null` → `422 ai-key-missing`; `provider="trial"` → `403 email-not-verified`), zero righe in `trial_ai_wallets`.
   - Utente Free **verificato** senza chiave (e utente Google): `trialAiAvailable=true`, `GET /api/v1/ai/models?provider=trial` restituisce la whitelist locale senza chiamare OpenRouter remoto; esegue Tutor SSE, Studio (Riassunto + Feynman), Suggerimento carte e Capitoli AI con `billing_source='free_trial'`; verifica `maxTokens <= 2000`, `spent_micros` reale e `reserved_micros == 0`.
   - **Esclusioni:** trascrizione audio → `422 openai-key-required`; traduzione rapida → LibreTranslate (non consuma trial); modello non in whitelist trial (`openai/gpt-4o`, `anthropic/claude-3.5-haiku`) → `400 trial-model-not-allowed`.
   - **Precedenza e isolamento:** utente Free con chiave BYOK usa BYOK (`provider="trial"` → `400 trial-not-applicable`); utente Pro usa `pro_included` (`provider="trial"` → `400`) anche quando il tetto globale trial è raggiunto.
   - **Tetti:**
     - Esaurimento budget account → `402 trial-ai-budget-exceeded`;
     - Limite giornaliero per utente → `429 trial-ai-daily-limit`; errore OpenRouter con 0 token rimborsa `-1` su `daily_actions_used`; cambio giorno UTC con clock mutabile sblocca;
     - Tetto globale giornaliero e mensile → `503 trial-ai-paused`; cambio giorno/mese sblocca;
     - Kill-switch `FREE_TRIAL_AI_ENABLED=false` → `422 ai-key-missing` (`F-48`), ma `settleText`, `releaseExpiredReservations` e `purgeExpiredOrphanWallets` continuano a funzionare.
   - **Concorrenza (test parallelo con `ExecutorService` + `CountDownLatch`):**
     - 5 richieste parallele dello stesso utente → solo 1 ammessa, le altre `429 trial-ai-concurrency-limit`;
     - 6 utenti diversi in parallelo con tetto globale sufficiente solo per 2 → esattamente 2 ammesse, 4 ricevono `503`.
   - **Anti-alias Gmail in parallelo e anti-ricreazione account (`F-04`, `F-05`):**
     - Due account attivi contemporaneamente `mario.rossi@gmail.com` e `mariorossi+2@gmail.com`: il primo ottiene il trial, il secondo vede `status=already_claimed` con tutti i contatori a `0` (nessun leak cross-account) e `402 trial-ai-budget-exceeded` in chiamata, senza alterare `user_id` del primo;
     - Consuma 100% del trial → `DELETE /api/v1/account` → re-registrazione stessa email → wallet riagganciato (`user_id` aggiornato, `retention_until = NULL`), già esaurito;
     - `deleteAccount` con prenotazione `open` dentro flusso `@Transactional` (`StudioAiService` / `MediaChapterService`) → `settleText` chiude pulito e `insertRequest` in `REQUIRES_NEW` non manda in `25P02` la transazione esterna;
     - `purgeExpiredOrphanWallets` cancella dopo 365 giorni;
     - Export ZIP contiene `trialAiBudget` in `billing_summary.json` e mai `email_hmac`.
   - **Mezzanotte UTC:** prenotazione alle 23:59 UTC chiusa/scaduta alle 00:05 UTC decrementa `reserved_micros` sul bucket del giorno precedente.
   - **Admin (`F-94`):** `GET /api/v1/admin/metrics` riporta `todayTrialAiSpendUsd` (UTC), `monthlyTrialAiSpendUsd` e `trialUsersCount` separati da `monthlyProAiSpendUsd`.
   - **Regressione:** `ProAiBudgetAndCoexistenceIntegrationTest:384-396`, `AiByokStreamingAndTranslateIntegrationTest`, `StudioWorkspaceAiIntegrationTest` continuano a passare con `FREE_TRIAL_AI_ENABLED=false`.
2. **Frontend — Vitest (`Fase15BillingAndProAiFlows.test.tsx` + nuovo `Fase19TrialAiCreditsFlows.test.tsx`):**
   - `resolveAiRequestProvider`: priorità `pro > byok > trial > null`.
   - `AiPanel` e `StudioWorkspacePanel`: stato `available` (pulsanti attivi + barra residuo + refresh `onRefreshAiKeys` + reset `selectedModel`/`overrideModel` al cambio provider), `email_unverified`, `exhausted` (con `proCheckoutEnabled=true` e `false`), `already_claimed`, `global_cap_reached`, `daily_limit_reached`, gestione `studioErrorCode`.
   - `MediaReaderView`: errore capitoli AI visibile tramite `describeAiError` + refresh `onRefreshAiKeys`.
   - `PlanAndBillingSection`: stato trial in Profilo per utenti Free.
   - Parità chiavi i18n IT/EN (`NF-32`).
3. **E2E Playwright (390 px + 1280 px, `axe-core` WCAG 2.1 AA, touch target ≥ 44 px):**
   - Nuovo spec `fase19-trial-ai-credits.spec.ts`: utente Free verificato apre PDF, esegue azione AI in prova (mockata), verifica aggiornamento residuo, poi vede stato esaurito con CTA corrette e `0` violazioni WCAG.
4. **Controlli completi (`CLAUDE.md`):**
   - `mvn -B -f backend/pom.xml clean verify` (JaCoCo ≥ 80%)
   - `pnpm --dir frontend run typecheck`, `test:coverage` (≥ 70%), `build`, `check:bundle` (≤ 200,0 KB gzip), `test:e2e`
   - `pnpm --dir landing run typecheck`, `build`, `check:bundle`, `test:e2e`
   - `docker compose -f infra/docker-compose.yml config -q` e `docker compose -f infra/docker-compose.local.yml config -q`
   - `git diff --check` pulito.
5. **Prova manuale (desktop + telefono 390 px sullo stack locale con `FREE_TRIAL_AI_ENABLED=true`):**
   - Registrazione nuovo account → verifica email via Mailpit → carica PDF → apri lettore → verifica pulsanti AI subito attivi → lancia Riassunto e Tutor → controlla barra residuo e spesa in `/admin`.

---

## 14. Domande aperte — chiuse con Marco (8 dicembre 2026)

1. **Budget una tantum per account:** **0,15 $** (`150.000` micro-USD, ~30–70 azioni su `gpt-4o-mini`) — **confermato**.
2. **Tetto globale della piattaforma:** **2,00 $/giorno** (`2.000.000` micro-USD) e **20,00 $/mese** (`20.000.000` micro-USD) configurabili da `.env` — **confermato**.
3. **Utenti Free già registrati prima del rilascio:** **sì**, ricevono il trial una tantum se hanno email verificata e nessuna chiave BYOK — **confermato**.
4. **Chiave OpenRouter dedicata:** il codice supporta sia `FREE_TRIAL_AI_OPENROUTER_API_KEY` dedicata sia il ripiego su `PRO_AI_OPENROUTER_API_KEY`; per adesso in produzione si riusa quella esistente — **confermato**.
5. **Informativa privacy app + landing:** aggiornata con OpenRouter in prova e conservazione per 12 mesi dell'impronta HMAC anti-abuso dopo l'eliminazione dell'account (legittimo interesse, art. 6.1.f GDPR) — **confermato**.

---

## 15. Revisione critica

Il piano è stato rivisto da un agente indipendente (in sola lettura sul codice reale). Ha trovato **9 problemi** (5 alta, 3 media, 1 bassa), tutti integrati in questa versione:

| # | Gravità | Problema trovato | Correzione applicata |
| --- | --- | --- | --- |
| 1 | Alta | Collisione anti-alias Gmail su due account attivi contemporaneamente (`UNIQUE (email_hmac)` + singolo `user_id`) → rischio furto wallet, leak cross-account o `23505`; mancato reset di `retention_until = NULL` al riaggancio | Definita regola di proprietà in Invariante 7: riaggancio solo se `user_id IS NULL` (con `retention_until = NULL`), altrimenti stato `already_claimed` con contatori a `0` e `402` senza toccare il primo account |
| 2 | Alta | Invariante 4 ("mai sforato") non garantito se `actualCost > reserved_micros` (`AiActionStreamService` usava `maxTokens = 4096` contro `estOut = 1500`); mancava inizializzazione atomica `trial_ai_global_buckets` | Invariante 4 riformulata esattamente (ammissione atomica + `maxTokens <= 2000` in trial); esplicitato `INSERT ... ON CONFLICT DO NOTHING` + `SELECT ... FOR UPDATE` sui bucket globali |
| 3 | Alta | `DataIntegrityViolationException` in `recordRequest` dentro metodi `@Transactional` (`StudioAiService:191,433`, `MediaChapterService:130`) abortirebbe la transazione PostgreSQL (`25P02`) | Spostato `insertRequest` in transazione `REQUIRES_NEW` separata con `catch (DataIntegrityViolationException)` interno |
| 4 | Alta | `resolve(...)` e `listModels(...)` non gestivano `requestedProvider = "trial"`; mancavano reset di `selectedModel`/`overrideModel` al cambio provider ed etichette `PROVIDER_NAMES`/`PROVIDER_DISPLAY` | Aggiunta matrice completa di `resolve(...)`, `listModels` su whitelist locale, `ResolvedKey` `"trial"` / `"AI Prova"`, reset stato modello in `AiPanel` e `StudioWorkspacePanel` |
| 5 | Alta | Mancavano schema JSON di `TrialAiBudgetDto`, `proCheckoutEnabled` in `AiKeysListResponse`, callback `onRefreshAiKeys` da `ReaderPage` e gestione errori in `MediaReaderView.handleSuggestChapters` | Definito contratto JSON esatto, aggiunto `onRefreshAiKeys` da `ReaderPage` e gestione errori con `describeAiError` in `MediaReaderView` |
| 6 | Media | `FREE_TRIAL_AI_ENABLED=false` sul worker non deve bloccare `releaseExpiredReservations` né `purgeExpiredOrphanWallets` | Esplicitato in Invariante 8 e Sezione 11: cleanup e purge GDPR girano sempre indipendentemente dal flag |
| 7 | Media | Regola `daily_actions_used` lasciata in forma dubitativa; errori esterni 502/timeout penalizzavano l'utente | Regola netta in Sezione 7: `-1` in `settleText` se `!succeeded && inputTokens == 0 && outputTokens == 0` nello stesso giorno UTC |
| 8 | Media | Link errati (`SPEC.md:191` → `:219`, `ProAiBudgetService:128-145` → `:84-94`), mancavano `studioErrorCode`, alcuni file privacy/landing IT+EN e specifica giorno UTC su `todayTrialAiSpendUsd` | Tutti corretti in Sezioni 1, 4, 11 e 12 |
| 9 | Bassa | Mancava passo prerequisito esplicito per `SPEC.md` + ADR e default `FREE_TRIAL_AI_ENABLED=false` in `docker-compose.local.yml` per non rompere gli E2E esistenti | Aggiunti in Sezioni 1 e 11 |
