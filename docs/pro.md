# Piano di Implementazione — Fase 15: Piano Pro Chiavi-in-Mano (Paddle Billing v2 + Portafoglio AI Incluso)

**Data:** 26 novembre 2026 · **Ramo target:** `master` (da commit `7428a75`)  
**Requisiti di riferimento:** `F-150`–`F-157`, `F-04`, `F-05`, `F-08`, `F-47`, `F-72`, `F-74`, `F-75`, `F-90`, `F-94`, `NF-03`, `NF-04`, `NF-06`, `NF-07`, `NF-10`, `NF-12`, `NF-20`, `NF-30`–`NF-33`, `NF-42`  
**Decisioni confermate con Marco:**
1. **Merchant of Record:** **Paddle Billing API v2** (previsto in [SPEC.md](file:///C:/Users/marco/Documents/Progetti/Studio/ancora.study/docs/SPEC.md#L329), sandbox + webhook HMAC-SHA256 + Customer Portal) dietro interfaccia `BillingProvider`, con **modalità `mock` locale** (fail-closed in produzione) e modalità `disabled` sicura quando le credenziali Paddle non sono ancora configurate.
2. **Offerta & Quote unificate:** **Pro Mensile**, **Pro Annuale** (sconti studenti gestiti via Coupon/Discount nativi Paddle) e **Pass Sessione d'Esame 90 giorni** (una tantum, **senza rinnovo automatico**), con quote configurabili unificate a **30 GB documenti / 50 GB video e audio** (Free: **2 GB / 5 GB**).
3. **Portafoglio AI incluso lato server:** **OpenRouter** (chiave master server con whitelist curata di modelli veloci/economici per Tutor, Studio AI, Snipping Vision, Capitoli e Traduzioni) + **OpenAI** server-side opzionale per trascrizioni audio (`gpt-4o-transcribe`), in **piena coesistenza con BYOK**.

---

## 1. Principi Inviolabili e Guardrail Anti-Errore

1. **Zero lock-in al downgrade (`Pro → Free`):** nessun documento, video, sottolineatura, nota, flashcard, artefatto Studio o progetto viene mai bloccato o rimosso. Tutto resta leggibile ed esportabile (`.md`, `.apkg`, `.tsv`, ZIP GDPR). Solo i *nuovi upload* oltre la quota Free vengono rifiutati con messaggio chiaro.
2. **Nessun addebito fantasma dopo eliminazione account (`F-04`):** `AccountService.deleteAccount(userId)` revoca immediatamente l'eventuale abbonamento Paddle attivo (`POST /subscriptions/{id}/cancel` con `effective_from: "immediately"`). In caso di errore di rete Paddle, l'eliminazione GDPR procede comunque e invia un avviso ad `ADMIN_ALERT_EMAIL` con l'ID abbonamento (senza PII eliminata) per chiusura manuale.
3. **Protezione inattività al downgrade (`F-08`):** al ritorno `Pro → Free`, `last_active_at` viene aggiornato a `now` e `inactivity_warned_at` azzerato, evitando qualsiasi avviso o rimozione file immediata per ex-utenti Pro.
4. **Budget AI a prova di race condition:** prenotazione atomica pre-volo + chiusura post-volo in transazioni indipendenti (`Propagation.REQUIRES_NEW`) su `pro_ai_credit_cycles` + `pro_ai_reservations`, con **limite di concorrenza** (`<= 2` richieste incluse simultanee per utente), **whitelist server-side dei modelli Pro** e **cleanup automatico** delle prenotazioni orfane (`> 10 min`).
5. **Webhook sicuri, idempotenti e ordinati:** verifica HMAC-SHA256 sui **byte grezzi** del body (`Paddle-Signature: ts=...;h1=...`, supporto multi-`h1` per rotazione chiavi, anti-replay `<= 5 min`), deduplicazione su `billing_webhook_events(provider, event_id)` e confronto `occurred_at` per scartare eventi vecchi arrivati fuori ordine.
6. **Fail-closed su ambienti e segreti (`NF-04`, `NF-12`):**
   - L'avvio fallisce esplicitamente (`IllegalStateException`) se `BILLING_PROVIDER=mock` è impostato con `APP_ENV=production`.
   - `LogSanitizer` viene esteso per oscurare anche i token Paddle (`pdl_*`) e gli header `paddle-signature` / `webhook_secret`.
7. **Bundle iniziale `<= 200 KB` gzip (`NF-20`) e CSP stretta (`NF-06`):**
   - Zero SDK Paddle installati via npm: `Paddle.js` viene caricato **dinamicamente on-demand solo** sulla rotta lazy-loaded `/billing/checkout` (o al clic esplicito di checkout). Gli utenti in lettura/studio/ripasso non scaricano un singolo byte di Paddle.
8. **Retrocompatibilità completa:** tutti i test esistenti (inclusi `F-48 ai-key-missing` e `F-75 openai-key-required` per utenti Free) restano 100% verdi senza regressioni.

---

## 2. Architettura del Flusso di Pagamento e Crediti

```mermaid
flowchart LR
    U["Utente (/profile o /billing)"] -->|"1. POST /api/v1/billing/checkout"| API["Backend API (BillingService)"]
    API -->|"2. POST /transactions (custom_data.user_id)"| P["Paddle Billing API v2"]
    P -->|"transaction_id + checkout.url"| API
    API -->|"3. Apri /billing/checkout?_ptxn=..."| U
    U -->|"4. Paddle.js on-demand + pagamento"| P
    P -->|"5. POST /api/v1/billing/webhooks/paddle (HMAC-SHA256)"| WH["BillingWebhookService"]
    WH -->|"6. Idempotenza + recomputeUserPlan()"| DB[("PostgreSQL (users + billing_subscriptions + pro_ai_credit_cycles)")]
    API -->|"7. GET /api/v1/billing/status (polling ritorno)"| U
```

```mermaid
flowchart TD
    Req["Richiesta AI / Studio / Trascrizione"] --> Check{"Modalità utente (auto / pro_included / byok)"}
    Check -->|"Free o byok"| BYOK["Usa chiave BYOK cifrata (comportamento attuale)"]
    Check -->|"Effective Pro + chiave master configurata"| Res["ProAiBudgetService.reserve() (REQUIRES_NEW, lock riga ciclo, max 2 concurrent)"]
    Res -->|"Budget disponibile"| Call["Chiama OpenRouter (modello whitelisted) o OpenAI Transcribe"]
    Call --> Settle["settle() (REQUIRES_NEW) + ai_requests (billing_source='pro_included', estimated_cost_micros)"]
    Res -->|"Budget esaurito"| Fallback{"Modalità auto + chiave BYOK presente?"}
    Fallback -->|"Sì"| BYOK
    Fallback -->|"No"| Err["402 / 429 pro-ai-budget-exceeded (data rinnovo + opzione BYOK)"]
```

---

## 3. Modello Dati — Migrazione Flyway `V13__billing_pro_and_ai_credits.sql`

File: [V13__billing_pro_and_ai_credits.sql](file:///C:/Users/marco/Documents/Progetti/Studio/ancora.study/backend/src/main/resources/db/migration/V13__billing_pro_and_ai_credits.sql)

### 3.1 Estensioni alle tabelle esistenti
- **`users`** (retrocompatibile con `plan IN ('free', 'pro')`):
  - `plan_tier VARCHAR(24) NOT NULL DEFAULT 'free' CHECK (plan_tier IN ('free', 'pro_monthly', 'pro_annual', 'session_pass_90d', 'admin_comp'))`
  - `plan_expires_at TIMESTAMPTZ` *(valorizzato per `session_pass_90d`, `admin_comp` a termine o abbonamento con disdetta/past_due; `NULL` per `free`, `admin_comp` illimitato o abbonamento attivo ricorrente)*
  - `billing_customer_id VARCHAR(128)` con indice unico parziale `uq_users_billing_customer_id ON users(billing_customer_id) WHERE billing_customer_id IS NOT NULL`
  - Backfill idempotente per eventuali account già `plan = 'pro'` prima della migrazione: `UPDATE users SET plan_tier = 'admin_comp' WHERE plan = 'pro' AND plan_tier = 'free';`
- **`user_settings`**:
  - `ai_billing_mode VARCHAR(16) NOT NULL DEFAULT 'auto' CHECK (ai_billing_mode IN ('auto', 'pro_included', 'byok'))`
  - `pro_default_model VARCHAR(128)` *(modello scelto dall'utente nella whitelist Pro, separato da `default_model` BYOK così passando tra Pro e BYOK non si perde nessuna preferenza!)*
- **`ai_requests`** *(sempre ZERO testo dei libri/domande, `NF-12`)*:
  - `billing_source VARCHAR(16) NOT NULL DEFAULT 'byok' CHECK (billing_source IN ('byok', 'pro_included'))`
  - `estimated_cost_micros BIGINT NOT NULL DEFAULT 0 CHECK (estimated_cost_micros >= 0)` *(micro-USD interi: `1 USD = 1_000_000`)*
  - Indice `idx_ai_requests_user_billing_created ON ai_requests (user_id, billing_source, created_at DESC)`

### 3.2 Nuove tabelle
1. **`billing_subscriptions`** — sorgente di verità di abbonamenti ricorrenti, Pass Sessione 90gg e grant manuali Admin:
   - `id UUID PRIMARY KEY`
   - `user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE`
   - `provider VARCHAR(24) NOT NULL CHECK (provider IN ('paddle', 'mock', 'admin'))`
   - `external_customer_id VARCHAR(128)`
   - `external_subscription_id VARCHAR(128)` *(es. `sub_...` per mensile/annuale)*
   - `external_transaction_id VARCHAR(128)` *(es. `txn_...` per Pass Sessione 90gg)*
   - `price_id VARCHAR(128)`
   - `plan_tier VARCHAR(24) NOT NULL CHECK (plan_tier IN ('pro_monthly', 'pro_annual', 'session_pass_90d', 'admin_comp'))`
   - `status VARCHAR(24) NOT NULL CHECK (status IN ('active', 'trialing', 'past_due', 'paused', 'canceled', 'expired', 'refunded'))`
   - `cancel_at_period_end BOOLEAN NOT NULL DEFAULT FALSE`
   - `current_period_start TIMESTAMPTZ NOT NULL`
   - `current_period_end TIMESTAMPTZ`
   - `canceled_at TIMESTAMPTZ`
   - `last_event_occurred_at TIMESTAMPTZ`
   - `note VARCHAR(300)` *(per motivazione grant admin, mai PII)*
   - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
   - Indici unici parziali:
     - `uq_billing_sub_provider_ext_sub ON billing_subscriptions (provider, external_subscription_id) WHERE external_subscription_id IS NOT NULL`
     - `uq_billing_sub_provider_ext_txn ON billing_subscriptions (provider, external_transaction_id) WHERE external_transaction_id IS NOT NULL AND external_subscription_id IS NULL`
   - Indice operativo: `idx_billing_sub_user_status ON billing_subscriptions (user_id, status, current_period_end DESC)`
   - Trigger `trg_billing_subscriptions_updated_at`
2. **`billing_webhook_events`** — deduplicazione idempotente e traccia tecnica:
   - `provider VARCHAR(24) NOT NULL`
   - `event_id VARCHAR(128) NOT NULL`
   - `event_type VARCHAR(64) NOT NULL`
   - `occurred_at TIMESTAMPTZ NOT NULL`
   - `user_id UUID REFERENCES users(id) ON DELETE SET NULL`
   - `processing_state VARCHAR(24) NOT NULL CHECK (processing_state IN ('processed', 'ignored', 'failed'))`
   - `summary VARCHAR(500)`
   - `received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
   - `PRIMARY KEY (provider, event_id)`
3. **`pro_ai_credit_cycles`** — ledger mensile rolling (30 giorni) per utente:
   - `id UUID PRIMARY KEY`
   - `user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE`
   - `period_start TIMESTAMPTZ NOT NULL`
   - `period_end TIMESTAMPTZ NOT NULL`
   - `budget_micros BIGINT NOT NULL CHECK (budget_micros >= 0)`
   - `spent_micros BIGINT NOT NULL DEFAULT 0 CHECK (spent_micros >= 0)`
   - `reserved_micros BIGINT NOT NULL DEFAULT 0 CHECK (reserved_micros >= 0)`
   - `transcribe_seconds_limit INT NOT NULL CHECK (transcribe_seconds_limit >= 0)`
   - `transcribe_seconds_used INT NOT NULL DEFAULT 0 CHECK (transcribe_seconds_used >= 0)`
   - `transcribe_seconds_reserved INT NOT NULL DEFAULT 0 CHECK (transcribe_seconds_reserved >= 0)`
   - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
   - `CONSTRAINT uq_pro_ai_credit_cycles_user_period UNIQUE (user_id, period_start)`
   - Trigger `trg_pro_ai_credit_cycles_updated_at`
4. **`pro_ai_reservations`** — prenotazioni atomiche in-flight:
   - `id UUID PRIMARY KEY`
   - `cycle_id UUID NOT NULL REFERENCES pro_ai_credit_cycles(id) ON DELETE CASCADE`
   - `user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE`
   - `job_id UUID REFERENCES jobs(id) ON DELETE SET NULL`
   - `action VARCHAR(32) NOT NULL`
   - `reserved_micros BIGINT NOT NULL DEFAULT 0 CHECK (reserved_micros >= 0)`
   - `reserved_transcribe_secs INT NOT NULL DEFAULT 0 CHECK (reserved_transcribe_secs >= 0)`
   - `expires_at TIMESTAMPTZ NOT NULL`
   - `settled_at TIMESTAMPTZ`
   - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
   - Indice parziale: `idx_pro_ai_res_open ON pro_ai_reservations (user_id, expires_at) WHERE settled_at IS NULL`
5. Aggiornamento finale: `UPDATE system_info SET value = 'fase-15-pro-billing', updated_at = NOW() WHERE key = 'schema_phase';`

---

## 4. Design Dettagliato del Backend (`study.ancora.billing` + integrazioni)

### 4.1 Configurazione centralizzata (`BillingProperties.java` + `application.yml`)
Nuovo record `@ConfigurationProperties(prefix = "ancora.billing")` con valori di default sicuri e configurabili da env:
- **Quote storage unificate (F-150):**
  - `freeDocsQuotaBytes`: `2 GiB` (`2_147_483_648`)
  - `proDocsQuotaBytes`: **`30 GiB`** (`32_212_254_720`)
  - `freeVideoQuotaBytes`: `5 GiB` (`5_368_709_120`)
  - `proVideoQuotaBytes`: **`50 GiB`** (`53_687_091_200`)
  - **Refattorizzazione zero-duplicati:** `AccountService`, `UploadService` e `YouTubeIntegrationService` leggono tutte le quote da `BillingEntitlementService` / `BillingProperties` (rimuovendo le vecchie costanti `20L`/`30L` hardcoded e aggiornando il testo dell'errore quota media a `50 GB`).
- **Provider MoR (`provider`: `disabled` | `paddle` | `mock`):**
  - `paddleEnvironment`: `sandbox` | `live`
  - `paddleApiBaseUrl`: default `https://sandbox-api.paddle.com` (o `https://api.paddle.com` in live)
  - `paddleApiKey`: `${PADDLE_API_KEY:}`
  - `paddleClientToken`: `${PADDLE_CLIENT_TOKEN:}` *(token pubblico client-side per `Paddle.js`, non segreto)*
  - `paddleWebhookSecret`: `${PADDLE_WEBHOOK_SECRET:}`
  - `paddlePriceProMonthly`: `${PADDLE_PRICE_PRO_MONTHLY:}`
  - `paddlePriceProAnnual`: `${PADDLE_PRICE_PRO_ANNUAL:}`
  - `paddlePriceSessionPass90d`: `${PADDLE_PRICE_SESSION_PASS_90D:}`
  - `paddleWebhookMaxAgeSeconds`: `300` (5 minuti anti-replay)
  - `pastDueGraceHours`: `72` (3 giorni di tolleranza per retry carta)
  - `sessionPassDays`: `90`
  - Prezzi display configurabili lato catalogo (per mostrare etichette chiare in UI anche in `mock` o prima del checkout: `proMonthlyDisplayPriceEur: 7.90`, `proAnnualDisplayPriceEur: 59.00`, `sessionPassDisplayPriceEur: 19.00`).
- **Portafoglio AI incluso Pro (`proAi`):**
  - `openrouterApiKey`: `${PRO_AI_OPENROUTER_API_KEY:}`
  - `openaiApiKey`: `${PRO_AI_OPENAI_API_KEY:}` *(opzionale per trascrizioni `gpt-4o-transcribe`)*
  - `defaultModel`: `${PRO_AI_DEFAULT_MODEL:openai/gpt-4o-mini}`
  - `monthlyBudgetMicros`: `${PRO_AI_MONTHLY_BUDGET_MICROS:2500000}` (`$2.50` / 30gg di costo API vivo ≈ ~300–450 azioni Tutor/Studio su modelli Flash/mini, margine lordo `~70%`)
  - `monthlyTranscribeMinutes`: `${PRO_AI_MONTHLY_TRANSCRIBE_MINUTES:180}` (`3 ore/mese` di trascrizione audio `gpt-4o-transcribe` inclusa nel budget, ~$0.81 vivo)
  - `maxConcurrentRequestsPerUser`: `${PRO_AI_MAX_CONCURRENT:2}`
  - `reservationTtlMinutes`: `10` (`45` per trascrizioni worker)
  - **Whitelist curata modelli Pro** (configurabile, default):
    1. `openai/gpt-4o-mini` (`$0.15` / `$0.60` per 1M tok — veloce, supporta Vision `✂️`)
    2. `google/gemini-2.0-flash-001` (`$0.10` / `$0.40` per 1M tok — rapidissimo, Vision `✂️`)
    3. `anthropic/claude-3.5-haiku` (`$0.80` / `$4.00` per 1M tok — qualità alta su testi umanistici/giuridici)
    4. `openai/gpt-4o` (`$2.50` / `$10.00` per 1M tok — opzione avanzata per formule STEM complesse; consuma più velocemente il budget, chiaramente indicato in UI!)

### 4.2 Nuovo package `study.ancora.billing`
1. **`BillingProperties.java`** — configurazione validata + controllo startup `@PostConstruct` che **blocca l'avvio** se `provider=mock` e `APP_ENV=production`.
2. **`BillingDtos.java`** — contratti puliti:
   - `BillingStatusResponse` (stato completo del piano utente, `effectivePro`, `planTier`, `subscriptionStatus`, `cancelAtPeriodEnd`, `currentPeriodStart`, `currentPeriodEnd`, `billingProvider`, `checkoutEnabled`, `paddleEnvironment`, `paddleClientToken`, `canOpenPortal`, `plans: List<PlanOfferDto>`, `aiBudget: ProAiBudgetDto`, `storageDocsQuotaBytes`, `storageVideoQuotaBytes`)
   - `CreateCheckoutRequest` (`planTier`: `pro_monthly` | `pro_annual` | `session_pass_90d`)
   - `CheckoutSessionResponse` (`provider`, `mode`: `paddle_overlay` | `redirect` | `mock`, `transactionId`, `checkoutUrl`, `paddleEnvironment`, `paddleClientToken`, `planTier`)
   - `PortalSessionResponse` (`portalUrl`)
   - `MockCompleteCheckoutRequest` (`transactionId`, `planTier`, `outcome`: `paid` | `canceled`)
   - `BillingExportDto` (per `POST /api/v1/me/export` `F-05`, zero dati carta)
3. **`BillingProvider.java`** (interfaccia) + 3 implementazioni:
   - **`PaddleBillingProvider.java`:**
     - `createCheckoutTransaction(UserEntity user, String planTier, String priceId, String returnUrl)`: chiama `POST {paddleApiBaseUrl}/transactions` con `Authorization: Bearer {apiKey}`, `items: [{ price_id, quantity: 1 }]`, `customer_id` (se presente), `custom_data: { user_id: user.getId().toString(), plan_tier: planTier }`, `checkout: { url: publicUrl + "/billing/checkout" }`. Restituisce `transactionId` (`txn_...`) e `checkoutUrl`.
     - `createPortalSession(String customerId, List<String> subscriptionIds)`: chiama `POST {paddleApiBaseUrl}/customers/{customerId}/portal-sessions` (endpoint API v2 verificato!), restituisce `data.urls.general.overview`.
     - `cancelSubscriptionImmediately(String subscriptionId)`: chiama `POST {paddleApiBaseUrl}/subscriptions/{subscriptionId}/cancel` con `{"effective_from": "immediately"}` (usato solo in `F-04 deleteAccount`).
     - `verifyWebhookSignature(String signatureHeader, byte[] rawBody, Instant now)`: implementa lo standard Paddle v2 esatto (`ts=...;h1=...`, supporto multipli `h1`, finestra `Math.abs(now - ts) <= 300s`, `signedPayload = ts + ":" + rawBody`, HMAC-SHA256 hex lowercase, `MessageDigest.isEqual` constant-time).
   - **`MockBillingProvider.java`:** attivo solo quando `provider=mock` (bloccato in `production`); genera `txn_mock_...` e firma webhook sintetici validi HMAC-SHA256 così i flussi locali/E2E testano lo stesso identico codice di verifica e state-machine di Paddle!
   - **`DisabledBillingProvider.java`:** attivo quando `provider=disabled` (es. prima dell'attivazione commerciale): `checkoutEnabled = false`, ma **tutto il motore entitlement + Portafoglio AI Pro + grant manuale Admin funziona comunque**!
4. **`BillingEntitlementService.java`** — **Unica sorgente di verità** per piano e quote:
   - `isEffectivePro(UserEntity user)` / `isEffectivePro(UUID userId)` (controllo live su `plan == 'pro'` e scadenza).
   - `docsQuotaBytes(UserEntity user)` e `videoQuotaBytes(UserEntity user)` (30 GB / 50 GB se effective Pro, 2 GB / 5 GB altrimenti).
   - `recomputeUserPlan(UUID userId)` (`@Transactional`): legge `billing_subscriptions` dell'utente, applica precedenza deterministica (`admin_comp > pro_annual > pro_monthly > session_pass_90d`), aggiorna `users.plan`, `users.plan_tier`, `users.plan_expires_at`, e al downgrade `Pro → Free` aggiorna `last_active_at = now` e `inactivity_warned_at = null`.
   - `grantAdminPlan(UUID adminId, UUID targetUserId, String planTier, Instant expiresAt, String note)` e `revokeAdminPlan(UUID adminId, UUID targetUserId)` per `/admin` (con audit log `F-90`).
   - `cancelActiveSubscriptionsForAccountDeletion(UUID userId)` chiamato da `AccountService.deleteAccount`.
   - `expireElapsedEntitlements()` (`@Scheduled` ogni ora su profilo `worker`/`dev` o in `InactiveAccountService` + check lazy a runtime): marca `'expired'` i Pass Sessione o grant scaduti e invoca `recomputeUserPlan`.
5. **`BillingWebhookService.java`**:
   - Riceve `byte[] rawBody` + header `Paddle-Signature`.
   - Verifica firma (rifiuta `400/401` su firma mancante/invalida/scaduta).
   - Parsa `event_id`, `event_type`, `occurred_at`, `data`.
   - Inserimento idempotente su `billing_webhook_events` (`ON CONFLICT DO NOTHING` → se già esistente ritorna `200 OK` subito senza rielaborare!).
   - Risoluzione sicura `user_id` (1. `custom_data.user_id`, 2. `billing_subscriptions.external_subscription_id`, 3. `users.billing_customer_id`).
   - Gestione completa eventi:
     - `subscription.created`, `subscription.activated`, `subscription.updated`, `subscription.resumed`
     - `subscription.past_due` (mantiene Pro durante grace period `72h`, segnala `past_due` in UI)
     - `subscription.canceled`, `subscription.paused` (ricalcola piano → downgrade pulito a Free se nessun altro entitlement attivo)
     - `transaction.completed`: se `subscription_id == null` e `price_id == sessionPass90d` → crea/estende Pass Sessione di **+90 giorni** (`max(existingEnd, occurredAt) + 90d`) e invia email di conferma!
     - `adjustment.created` (`action = refund | chargeback`, `status = approved`): revoca eventuale Pass Sessione associato alla transazione rimborsata.
   - Protezione out-of-order: ignora aggiornamenti su una riga `billing_subscriptions` se `occurred_at < last_event_occurred_at`.
   - Invia email transazionali (attivazione Pro / Pass Sessione, pagamento fallito `past_due`, disdetta/rientro a Free con promemoria zero lock-in) via `EmailService` + `EmailTemplates`.
6. **`ProAiBudgetService.java`** — Portafoglio AI mensile atomico (`F-154`):
   - Calcolo deterministico del ciclo rolling di 30 giorni dall'ancora dell'entitlement attivo (`period_start`, `period_end`).
   - `getSnapshot(UUID userId)` (crea ciclo corrente se l'utente è effective Pro, restituisce budget, speso, riservato, residuo, percentuale, minuti trascrizione usati/limite, `periodEnd`, `exhausted`, `textCreditsConfigured`, `transcriptionCreditsConfigured`).
   - `reserveForText(UUID userId, String action, String model, int estimatedInputTokens, int estimatedOutputTokens)` (`@Transactional(propagation = REQUIRES_NEW)`):
     - Verifica `isEffectivePro`, chiave master OpenRouter configurata, modello nella whitelist Pro, `activeOpenReservations < maxConcurrent`, `spent + reserved + estCost <= budget`.
     - Restituisce `ReservationHandle(reservationId, cycleId, reservedMicros)`.
   - `reserveForTranscription(UUID userId, UUID jobId, int estimatedAudioSeconds)` (`@Transactional(propagation = REQUIRES_NEW)`):
     - Verifica `isEffectivePro`, chiave master OpenAI configurata, `transcribe_seconds_used + reserved + est <= limit` E `spent + reserved + estAudioMicros <= budget`.
   - `settleText(UUID reservationId, String model, int actualInputTokens, int actualOutputTokens, boolean succeeded)` (`@Transactional(propagation = REQUIRES_NEW)`): idempotente (`WHERE settled_at IS NULL`), calcola costo reale con tabella prezzi server-side (`computeTextCostMicros`), aggiorna `spent_micros` e libera `reserved_micros`.
   - `settleTranscription(UUID reservationId, int actualAudioSeconds, boolean succeeded)` (`@Transactional(propagation = REQUIRES_NEW)`): idempotente, aggiorna `transcribe_seconds_used` + `spent_micros` e libera le riserve.
   - `releaseExpiredReservations()` (`@Scheduled` ogni 5 minuti): rilascia eventuali prenotazioni rimaste aperte dopo `expires_at` (crash/timeout).
7. **`BillingController.java`** (`@Profile("!worker")`, `/api/v1/billing`):
   - `GET /api/v1/billing/status` (autenticato)
   - `POST /api/v1/billing/checkout` (autenticato, rate-limited `NF-07`)
   - `POST /api/v1/billing/portal` (autenticato, rate-limited `NF-07`)
   - `POST /api/v1/billing/webhooks/paddle` (pubblico, esente CSRF, firma HMAC-SHA256 obbligatoria sui raw bytes, rate-limited `NF-07`)
   - `POST /api/v1/billing/mock/complete` (autenticato, risponde `404` se `provider != mock` o `production`)

### 4.3 Integrazioni pulite sui servizi esistenti
1. **`AiKeyAndUsageService.java`:**
   - Estende `ResolvedKey` con `BillingSource` (`BYOK` | `PRO_INCLUDED`) e `UUID reservationId`.
   - Nuovo metodo `resolveAndReserveForAction(UUID userId, String requestedProvider, String requestedModel, String action, int estInTok, int estOutTok)` che applica la logica `ai_billing_mode` (`auto` | `pro_included` | `byok`):
     - Se utente è Free → risolve solo BYOK (identico ad oggi: `422 ai-key-missing` se nessuna chiave, `F-48` preservato al 100%).
     - Se utente è Pro:
       - `byok` → solo BYOK.
       - `pro_included` → solo crediti Pro (modello nella whitelist Pro; se budget esaurito → `402 Payment Required` codice `pro-ai-budget-exceeded` con `periodEnd` nei dettagli!).
       - `auto` → prova crediti Pro (se chiave server OpenRouter configurata e non richiesto esplicitamente un provider/modello BYOK diverso); se budget Pro esaurito, ripiega automaticamente su eventuale chiave BYOK configurata, altrimenti restituisce `402 pro-ai-budget-exceeded` (con indicazione chiara che può collegare una chiave BYOK o attendere il rinnovo).
   - `resolveForEstimate(...)` (senza prenotazione, per `/api/v1/ai/estimate`).
   - `listKeys(userId)` e `listModels(userId, provider)` arricchiti con `proIncludedAvailable`, `proTranscriptionAvailable`, `aiBillingMode`, `proDefaultModel`, `proModels`, `proBudget`.
   - `recordRequest(...)` registra anche `billing_source` ed `estimated_cost_micros`.
   - `getUsage(userId)` include `byBillingSource` / totale speso stimato Pro del ciclo corrente.
2. **`AiActionStreamService.java`, `StudioAiService.java`, `MediaChapterService.java`, `TranslationService.java`:**
   - Usano `resolveAndReserveForAction(...)` e garantiscono `proAiBudgetService.settleText(...)` in tutti i rami (`succeeded`, `stopped`, `failed`, `empty-ai-response`, `AiStreamCancelledException`).
   - `AiStreamMetaEvent` espone anche `billingSource` (`byok` | `pro_included`) così il Tutor/Studio può mostrare un discreto badge di trasparenza.
   - `TranslationService`: prova la risoluzione preferita (Pro se attivo con budget, o BYOK); se fallisce o budget esaurito, cade silenziosamente su LibreTranslate self-hosted senza errori!
3. **`MediaTranscriptionService.java`:**
   - `MediaDtos.TranscribeResponse` mantiene `hasOpenAiKey` (BYOK OpenAI, retrocompatibile con `F-75`!) e aggiunge `canUseProCredits`, `billingSource`, `proMinutesRemaining`.
   - `requestOrEstimateTranscription(dryRun=false)`: se `billingSource == pro_included`, prenota i secondi con `ProAiBudgetService.reserveForTranscription(...)` (passando `jobId`!) e rispetta comunque il consenso esplicito `NF-13` (`transcription_consent_at`) prima di inviare audio a OpenAI!
   - `executeTranscriptionJob(documentId)` nel worker: risolve la prenotazione aperta (o ne apre una nuova in caso di Admin Retry `F-92`), usa `PRO_AI_OPENAI_API_KEY` se `pro_included` o la chiave BYOK OpenAI altrimenti, e chiude con `settleTranscription(...)` + `recordRequest(...)` in `finally`.
4. **`AccountService.java`, `AccountDtos.java`, `UserEntity.java`, `UserSettingsEntity.java`:**
   - `MeResponse` aggiunge `planTier`, `planExpiresAt`, `proAiAvailable` (tutti retrocompatibili per il frontend esistente); `storageQuotaBytes` e `videoQuotaBytes` arrivano da `BillingEntitlementService` (`30 GB` / `50 GB` per Pro).
   - `UserSettingsResponse` & `UpdateSettingsRequest` aggiungono `aiBillingMode` e `proDefaultModel`.
   - `exportUserDataZip` (`F-05`) aggiunge `billing_summary.json`.
   - `deleteAccount` (`F-04`) invoca `billingEntitlementService.cancelActiveSubscriptionsForAccountDeletion(userId)` prima di eliminare la riga `users`.
5. **`SecurityConfig.java` & `AuthRateLimitFilter.java`:**
   - `/api/v1/billing/webhooks/paddle` aggiunto a `permitAll()` e `csrf.ignoringRequestMatchers(...)`.
   - Rate limit (`NF-07`) aggiunto su `/api/v1/billing/checkout`, `/api/v1/billing/portal`, `/api/v1/billing/webhooks/paddle`.
6. **`AdminService.java`, `AdminController.java`, `AdminDtos.java`:**
   - `AdminUserItem` aggiunge `planTier` e `planExpiresAt`.
   - Nuovo endpoint `PATCH /api/v1/admin/users/{id}/plan` (`plan`: `free` | `pro`, `expiresAt` opzionale, `note` opzionale) per concedere o revocare accesso `admin_comp` con tracciamento obbligatorio in `admin_audit_log` (`F-90`).
   - `BetaMetricsResponse` aggiunge `proUsersCount`, `sessionPassUsersCount`, `monthlyProAiSpendUsd` (solo totali aggregati, zero contenuti privati `F-94`).
7. **`EmailService.java` & `EmailTemplates.java`:**
   - 3 nuovi template bilingue IT/EN puliti stile *Carta e inchiostro*:
     - Conferma attivazione Pro / Pass Sessione 90gg
     - Avviso pagamento da aggiornare (`past_due`, con link a `/profile`)
     - Conferma rientro al Piano Free (rassicurazione esplicita: *nessun libro, appunto o flashcard è stato bloccato o eliminato*)

---

## 5. Design Dettagliato del Frontend (`frontend/`) e della Landing (`landing/`)

### 5.1 Frontend Web App (`frontend/src/`)
1. **Nuovo client API [billingApi.ts](file:///C:/Users/marco/Documents/Progetti/Studio/ancora.study/frontend/src/lib/billingApi.ts):**
   - Tipi `BillingStatusDto`, `PlanOfferDto`, `ProAiBudgetDto`, `CheckoutSessionDto`
   - Funzioni `fetchBillingStatusApi()`, `createCheckoutApi(planTier)`, `openBillingPortalApi()`, `completeMockCheckoutApi(...)`.
   - Loader lazy `loadPaddleJs(environment, clientToken)` che inietta `<script src="https://[sandbox-]cdn.paddle.com/paddle/v2/paddle.js">` **una sola volta e solo quando serve**, mantenendo a zero l'impatto sul bundle iniziale (`NF-20`).
2. **Nuova rotta lazy-loaded `/billing` e `/billing/checkout` ([BillingCheckoutPage.tsx](file:///C:/Users/marco/Documents/Progetti/Studio/ancora.study/frontend/src/pages/BillingCheckoutPage.tsx)):**
   - Montata con `React.lazy(...)` in `App.tsx`.
   - Gestisce 3 casi in modo limpido e mobile-first (`390 px`+, touch target `>= 44 px`, WCAG 2.1 AA):
     - **Selezione piano (`/billing`):** confronto pulito Free vs **Pro Mensile (`7,90 €/mese`)**, **Pro Annuale (`59 €/anno`, badge Risparmio)** e **Pass Sessione d'Esame 90gg (`19 € una tantum · nessun rinnovo`)**, con garanzia anti-lock-in ben visibile.
     - **Apertura transazione Paddle (`/billing/checkout?_ptxn=txn_...`):** serve anche come **Default Payment Link** di Paddle! Carica `Paddle.js` on-demand, apre il checkout per la transazione e al completamento esegue polling breve (`GET /api/v1/billing/status`) fino all'arrivo del webhook, poi aggiorna `refreshUser()` e reindirizza a `/profile?billing=activated` con conferma chiara.
     - **Checkout simulato locale (`/billing/checkout?mockTxn=...&plan=...`):** attivo solo con `BILLING_PROVIDER=mock` per test locali ed E2E senza carte reali.
3. **Aggiornamento [ProfilePage.tsx](file:///C:/Users/marco/Documents/Progetti/Studio/ancora.study/frontend/src/pages/ProfilePage.tsx):**
   - **Sezione "Piano e Abbonamento"** subito dopo la barra di spazio:
     - Badge piano (`Piano Free`, `Pro Mensile`, `Pro Annuale`, `Pass Sessione · scade il ...`, `Pro Admin`) + eventuale banner `past_due` con pulsante diretto al Portale Cliente.
     - Per utenti Free: CTA **"Passa a Pro o attiva Pass Sessione (90 gg)"** → apre `/billing` (o mostra nota se `checkoutEnabled=false`).
     - Per utenti Pro:
       - Barra **Crediti AI mensili inclusi** (percentuale/importo residuo + data di rinnovo ciclo) e barra **Minuti trascrizione audio inclusi** (`usati / 180 min`).
       - Selettore **Modalità AI** (`Auto: Crediti Pro → BYOK`, `Solo Crediti Pro`, `Solo chiave BYOK`) + selettore **Modello Pro predefinito** (tra i modelli curati).
       - Pulsante **"Gestisci abbonamento e fatture"** (apre Paddle Customer Portal) oppure **"Estendi Pass Sessione (+90 gg)"** se l'utente ha un Pass una tantum.
   - **Sezione "AI e collegamenti"**: resta completamente accessibile per gestire le chiavi BYOK anche per utenti Pro (chiarendo in una riga che con Pro le chiavi BYOK sono facoltative).
4. **Aggiornamento Lettore, Studio AI, Tutor e Media ([ReaderPage.tsx](file:///C:/Users/marco/Documents/Progetti/Studio/ancora.study/frontend/src/pages/ReaderPage.tsx), [StudioWorkspacePanel.tsx](file:///C:/Users/marco/Documents/Progetti/Studio/ancora.study/frontend/src/readers/StudioWorkspacePanel.tsx), [AiPanel.tsx](file:///C:/Users/marco/Documents/Progetti/Studio/ancora.study/frontend/src/readers/AiPanel.tsx), [MediaReaderView.tsx](file:///C:/Users/marco/Documents/Progetti/Studio/ancora.study/frontend/src/readers/media/MediaReaderView.tsx)):**
   - Calcoliamo `canUseAi = hasAnyByokKey || Boolean(aiKeys?.proIncludedAvailable)` e `canTranscribe = hasOpenAiKey || Boolean(aiKeys?.proTranscriptionAvailable)`.
   - Quando un utente Pro non ha chiavi BYOK:
     - Scompaiono i banner *"Collega una chiave API"* e si attivano subito Tutor, Studio AI, Snipping Tool `✂️`, Capitoli AI e Trascrizione automatica!
     - Il badge provider mostra **`AI Pro`** (e nel modale `⚙️` sono selezionabili i modelli curati Pro + indicazione discreta della % di crediti residui).
     - Nel modale di conferma trascrizione audio, se usa crediti Pro mostra *"Incluso nel tuo Piano Pro (restano X min questo mese)"* mantenendo il checkbox di consenso `NF-13` alla prima trascrizione.
     - Se riceve errore `pro-ai-budget-exceeded`, mostra un avviso gentile con data del prossimo reset e link rapido a `/profile` per collegare una chiave BYOK opzionale.
5. **Aggiornamento [AdminPage.tsx](file:///C:/Users/marco/Documents/Progetti/Studio/ancora.study/frontend/src/pages/AdminPage.tsx):**
   - Nella tab `Overview`: card compatte con utenti Pro attivi, Pass Sessione attivi e spesa AI Pro stimata del mese (zero dati privati).
   - Nella tab `Utenti`: badge piano dettagliato (`pro_monthly`, `session_pass_90d`, `admin_comp`) + pulsante **"Concedi Pro" / "Revoca Pro"** (`admin_comp`, con scadenza opzionale) per gestire beta tester e l'account di Marco direttamente dall'interfaccia senza SQL a mano.
6. **Traduzioni IT/EN (`it.json` & `en.json`, `NF-32`):**
   - Tutte le nuove chiavi aggiunte con parità 1:1 IT/EN (verificata dal test automatico esistente `I18nParity`).
   - Correzione stringa storica `errorMediaQuotaExceeded` da `30 GB` a **`50 GB`** sia in `it.json` sia in `en.json`, più aggiornamento di `LegalPages.tsx` (Paddle Merchant of Record + AI server-side Pro).

### 5.2 Landing Page (`landing/`)
- Aggiornamento [landingCopy.mjs](file:///C:/Users/marco/Documents/Progetti/Studio/ancora.study/landing/src/i18n/landingCopy.mjs) (IT/EN): sezione Prezzi allineata con **Piano Free (`0 €`)**, **Piano Pro (`7,90 €/mese` o `59 €/anno`, 30 GB docs + 50 GB media + AI e trascrizioni incluse)** e menzione chiara del **Pass Sessione d'Esame (`19 €` per 90 giorni senza rinnovo automatico)** + CTA verso `app.ancora.study/billing`.
- Aggiornamento [legalCopy.mjs](file:///C:/Users/marco/Documents/Progetti/Studio/ancora.study/landing/src/i18n/legalCopy.mjs) (IT/EN): aggiunta di **Paddle.com Market Ltd** (Merchant of Record per pagamenti/fatturazione IVA UE) e chiarimento sui provider AI usati nel Piano Pro (OpenRouter / OpenAI con zero training sui dati utente e zero log dei testi), più sezione Termini d'uso su abbonamenti, Pass 90gg senza rinnovo automatico e garanzia di esportabilità al downgrade.
- Rigenerazione pagine statiche landing (`pnpm --dir landing run build && pnpm --dir landing run check:bundle`).

---

## 6. Infrastruttura, CSP, Docker e Manuale VPS (`NF-06`, `NF-42`)

1. **`frontend/nginx.conf`:** aggiornamento mirato di `$ancora_csp` per autorizzare `Paddle.js` solo dove serve senza indebolire `object-src 'none'` né `frame-ancestors 'none'`:
   - `script-src`: aggiunge `https://cdn.paddle.com https://sandbox-cdn.paddle.com`
   - `frame-src`: aggiunge `https://*.paddle.com`
   - `connect-src`: aggiunge `https://*.paddle.com`
   - `img-src`: aggiunge `https://*.paddle.com`
   - *(Note: per `local-gateway.conf` controlliamo e allineiamo identica CSP così il test Docker locale corrisponde alla produzione.)*
2. **`infra/.env.example`, `infra/docker-compose.yml`, `infra/docker-compose.local.yml`:**
   - Aggiunta variabili `BILLING_PROVIDER`, `PADDLE_ENVIRONMENT`, `PADDLE_API_BASE_URL`, `PADDLE_API_KEY`, `PADDLE_CLIENT_TOKEN`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_PRICE_PRO_MONTHLY`, `PADDLE_PRICE_PRO_ANNUAL`, `PADDLE_PRICE_SESSION_PASS_90D`, `PRO_AI_OPENROUTER_API_KEY`, `PRO_AI_OPENAI_API_KEY`, `PRO_AI_DEFAULT_MODEL`, `PRO_AI_MONTHLY_BUDGET_MICROS`, `PRO_AI_MONTHLY_TRANSCRIBE_MINUTES`.
   - **Cruciale:** `PRO_AI_OPENAI_API_KEY` e `PRO_AI_MONTHLY_BUDGET_MICROS` / `PRO_AI_MONTHLY_TRANSCRIBE_MINUTES` passate anche a **`backend-worker`** (per eseguire le trascrizioni audio incluse nel Pro!) e `BILLING_PROVIDER=mock` di default in `docker-compose.local.yml` così Marco può provare subito tutto il flusso di pagamento in locale con `start-docker.cmd`!
3. **Documentazione (`docs/`):**
   - Nuovo **ADR 0005** ([0005-piano-pro-paddle-e-portafoglio-ai.md](file:///C:/Users/marco/Documents/Progetti/Studio/ancora.study/docs/adr/0005-piano-pro-paddle-e-portafoglio-ai.md)).
   - Nuovo capitolo in [MANUALE-VPS.md](file:///C:/Users/marco/Documents/Progetti/Studio/ancora.study/docs/MANUALE-VPS.md): guida passo-passo per configurare Paddle Sandbox e Live (prodotti, 3 prezzi, Default Payment Link `https://app.ancora.study/billing/checkout`, webhook `https://app.ancora.study/api/v1/billing/webhooks/paddle`, secret `pdl_ntfset_...`, approvazione dominio), creazione chiavi master OpenRouter/OpenAI con **hard spending limit mensile** lato provider, verifica con evento di prova e procedura di emergenza kill-switch (`PRO_AI_OPENROUTER_API_KEY=` vuoto).
   - Aggiornamento [ROADMAP-E-BRAINSTORMING.md](file:///C:/Users/marco/Documents/Progetti/Studio/ancora.study/docs/ROADMAP-E-BRAINSTORMING.md) a Fase 15 completata.

---

## 7. Piano di Verifica e Qualità (Zero Compromessi)

### 7.1 Backend (`mvn -B -f backend/pom.xml clean verify`, JaCoCo `>= 80%`)
1. **`PaddleWebhookSignatureUnitTest`:**
   - Firma valida singola `h1`, firma valida con multipli `h1` (rotazione chiavi), firma manomessa (`401`), body alterato di 1 byte (`401`), timestamp scaduto `> 5 min` (`401`), header assente/malformato (`400`), redazione `pdl_*` in `LogSanitizer`.
2. **`BillingPaddleAndEntitlementIntegrationTest` (Testcontainers Postgres + WireMock Paddle):**
   - Utente Free → quote `2 GB / 5 GB`; creazione checkout Paddle (`POST /transactions` verificato su WireMock con `custom_data.user_id`).
   - Webhook `subscription.created` + `subscription.updated` → upgrade immediato a `pro` (`pro_monthly`), quote `30 GB / 50 GB` riflesse su `/api/v1/me` e accettate da `UploadService`.
   - **Idempotenza:** reinvio identico dello stesso `event_id` → `200 OK`, nessuna duplicazione.
   - **Out-of-order:** evento più vecchio (`occurred_at` precedente) non sovrascrive uno stato più recente.
   - **Pass Sessione 90 giorni:** `transaction.completed` attiva Pro per 90 giorni (`renewsAutomatically = false`); un secondo acquisto estende a `180 giorni` senza perdere giorni; avanzamento del `Clock` oltre la scadenza → downgrade automatico a Free.
   - **Rimborso (`adjustment.created`):** revoca immediata del Pass rimborsato.
   - **Zero lock-in al downgrade:** documento esistente rimane leggibile ed esportabile dopo `subscription.canceled`; `last_active_at` rinfrescato; nuovi upload oltre quota Free rifiutati con `storage-quota-exceeded`.
   - **GDPR Delete (`F-04`) con abbonamento attivo:** `DELETE /api/v1/me` chiama `POST /subscriptions/{id}/cancel` su WireMock Paddle!
   - **Customer Portal:** `POST /api/v1/billing/portal` chiama `POST /customers/{id}/portal-sessions` e restituisce l'URL.
   - **Admin grant/revoke (`F-90`):** concessione/revoca `admin_comp` con voce in `admin_audit_log`, bloccata `403` per utenti non admin.
   - **Multiutente (`SPEC.md`):** nessuna perdita di isolamento tra utente A Pro e utente B Free.
3. **`ProAiBudgetAndCoexistenceIntegrationTest` (Testcontainers Postgres + WireMock OpenRouter/OpenAI):**
   - Utente Pro **senza alcuna chiave BYOK** esegue Tutor SSE streaming, Studio AI (`summary`/`flashcards`), Capitoli AI e Trascrizione audio `gpt-4o-transcribe` (con consenso `NF-13`) → tutti riusciti con `billing_source = 'pro_included'` e `estimated_cost_micros > 0` in `ai_requests`, prenotazione creata e chiusa (`settled_at != null`, `reserved_micros = 0`).
   - Modello fuori whitelist Pro rifiutato (`400`) su crediti Pro, consentito con chiave BYOK personale.
   - **Concorrenza e cap:** 3 richieste simultanee con `maxConcurrent=2` → la 3ª rifiutata (`429`); al raggiungimento del budget mensile → `402 pro-ai-budget-exceeded` se senza BYOK, oppure **fallback automatico su BYOK** in modalità `auto`!
   - Modalità `byok` su utente Pro → non tocca `spent_micros` del portafoglio Pro.
   - Utente Free senza chiave → continua a ricevere `422 ai-key-missing` (`F-48`) e `422 openai-key-required` (`F-75`).
   - Verifica `NF-12`: zero chiavi `PRO_AI_*` / `PADDLE_*` e zero testi utente nei log.

### 7.2 Frontend (`typecheck`, Vitest `>= 70%`, Bundle `<= 200 KB`, Playwright 4 browser)
1. **Unit/Component (`Fase15BillingAndProAiFlows.test.tsx`):**
   - `ProfilePage` Free vs Pro (mensile, Pass 90gg, `past_due`), barre budget AI + minuti trascrizione, cambio modalità AI (`auto`/`pro_included`/`byok`), `AdminPage` grant/revoke Pro, `StudioWorkspacePanel` / `AiPanel` / `MediaReaderView` sbloccati con `proIncludedAvailable=true` anche a `keys: []`, gestione errore `pro-ai-budget-exceeded`.
   - Parità traduzioni IT/EN `NF-32` (`0` chiavi mancanti).
2. **Bundle check (`NF-20`):** `pnpm --dir frontend run build && pnpm --dir frontend run check:bundle` (`<= 200 KB` gzip) + build e bundle check della `landing/`.
3. **Playwright E2E 4 browser (`phone-390-chromium`, `desktop-1280-chromium`, `phone-390-webkit`, `desktop-1280-firefox`):**
   - Nuovo `frontend/e2e/fase15-pro-billing.spec.ts`: flusso completo Free → `/billing` → checkout mock → attivazione Pro (quote 30/50 GB + portafoglio AI) → uso Tutor/Studio AI senza chiave BYOK → switch modalità AI → verifica `0` violazioni `axe-core` WCAG 2.1 AA (`NF-31`) e touch target `>= 44 px` (`NF-30`) in tema chiaro e scuro (`NF-33`).
   - Regressione sugli E2E chiave (`fase5`, `fase7`, `fase8`, `fase9`, `fase12`).
4. **Docker & Hygiene:**
   - `docker compose -f infra/docker-compose.yml config -q` e `docker-compose.local.yml config -q` verdi.
   - `0` file con terminazioni `CRLF` (solo `LF`).

---

## 8. Ordine di Esecuzione (6 Step Chiari)

1. **Schema DB & Configurazione:** migrazione `V13__billing_pro_and_ai_credits.sql`, `BillingProperties`, centralizzazione quote `30 GB / 50 GB` in `AccountService` / `UploadService` / `YouTubeIntegrationService`, aggiornamento `LogSanitizer`.
2. **Core Billing & Paddle v2:** `BillingProvider` (`Paddle`, `Mock`, `Disabled`), `BillingEntitlementService`, `BillingWebhookService`, `BillingController`, sicurezza/rate-limit, cancellazione abbonamento in `AccountService.deleteAccount`, export `billing_summary.json`, email transazionali, gestione Admin `F-90/F-94`.
3. **Portafoglio AI Mensile & Coesistenza BYOK:** `ProAiBudgetService` (cicli 30gg + prenotazioni atomiche `REQUIRES_NEW`), integrazione in `AiKeyAndUsageService`, `AiActionStreamService`, `StudioAiService`, `MediaChapterService`, `TranslationService`, `MediaTranscriptionService`.
4. **Frontend App & Admin:** `billingApi.ts`, `BillingCheckoutPage.tsx` (lazy + `Paddle.js` on-demand + mock checkout), `ProfilePage.tsx`, sblocco AI Pro in `ReaderPage` / `StudioWorkspacePanel` / `AiPanel` / `MediaReaderView`, `AdminPage.tsx`, i18n IT/EN (`NF-32`) + `LegalPages.tsx`.
5. **Landing, Infra, CSP & Documentazione:** `landingCopy.mjs`, `legalCopy.mjs`, `frontend/nginx.conf`, `infra/nginx/local-gateway.conf`, `infra/.env.example`, `infra/docker-compose*.yml`, `ADR 0005`, `MANUALE-VPS.md`, `ROADMAP-E-BRAINSTORMING.md`.
6. **Verifica Integrale:** test unitari + integrazione backend (JaCoCo `>= 80%`), Vitest (`>= 70%`), bundle `<= 200 KB`, landing build, Playwright 4 browser (`0` axe, `>= 44 px`), Docker compose config e controllo `LF`.
