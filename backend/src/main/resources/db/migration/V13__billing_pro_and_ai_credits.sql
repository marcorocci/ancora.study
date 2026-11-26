-- ==============================================================================
-- V13__billing_pro_and_ai_credits.sql
-- Fase 15 — Piano Pro chiavi-in-mano: Paddle Billing v2 (Merchant of Record),
-- Pass Sessione 90 giorni, grant Admin e Portafoglio AI incluso con prenotazioni atomiche.
-- Requisiti: docs/pro.md, F-04, F-05, F-08, F-47, F-72, F-90, F-94, NF-04, NF-12
-- ==============================================================================

-- 1. Utenti: tier dettagliato, scadenza e cliente MoR (retrocompatibile con plan IN ('free', 'pro'))
ALTER TABLE users
    ADD COLUMN plan_tier            VARCHAR(24) NOT NULL DEFAULT 'free'
        CHECK (plan_tier IN ('free', 'pro_monthly', 'pro_annual', 'session_pass_90d', 'admin_comp')),
    ADD COLUMN plan_expires_at      TIMESTAMPTZ,
    ADD COLUMN billing_customer_id  VARCHAR(128);

CREATE UNIQUE INDEX uq_users_billing_customer_id
    ON users (billing_customer_id)
    WHERE billing_customer_id IS NOT NULL;

-- 2. Impostazioni utente: modalità di addebito AI e modello Pro separato dal modello BYOK
ALTER TABLE user_settings
    ADD COLUMN ai_billing_mode    VARCHAR(16) NOT NULL DEFAULT 'auto'
        CHECK (ai_billing_mode IN ('auto', 'pro_included', 'byok')),
    ADD COLUMN pro_default_model  VARCHAR(128);

-- 3. Registro d'uso AI: sorgente di addebito e costo stimato in micro-USD (sempre zero testo, NF-12)
ALTER TABLE ai_requests
    ADD COLUMN billing_source         VARCHAR(16) NOT NULL DEFAULT 'byok'
        CHECK (billing_source IN ('byok', 'pro_included')),
    ADD COLUMN estimated_cost_micros  BIGINT NOT NULL DEFAULT 0
        CHECK (estimated_cost_micros >= 0);

CREATE INDEX idx_ai_requests_user_billing_created
    ON ai_requests (user_id, billing_source, created_at DESC);

-- 4. Abbonamenti ricorrenti, Pass Sessione 90gg e grant manuali Admin (sorgente di verità entitlement)
CREATE TABLE billing_subscriptions (
    id                        UUID PRIMARY KEY,
    user_id                   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider                  VARCHAR(24) NOT NULL CHECK (provider IN ('paddle', 'mock', 'admin')),
    external_customer_id      VARCHAR(128),
    external_subscription_id  VARCHAR(128),
    external_transaction_id   VARCHAR(128),
    price_id                  VARCHAR(128),
    plan_tier                 VARCHAR(24) NOT NULL
        CHECK (plan_tier IN ('pro_monthly', 'pro_annual', 'session_pass_90d', 'admin_comp')),
    status                    VARCHAR(24) NOT NULL
        CHECK (status IN ('active', 'trialing', 'past_due', 'paused', 'canceled', 'expired', 'refunded')),
    cancel_at_period_end      BOOLEAN NOT NULL DEFAULT FALSE,
    current_period_start      TIMESTAMPTZ NOT NULL,
    current_period_end        TIMESTAMPTZ,
    past_due_since            TIMESTAMPTZ,
    canceled_at               TIMESTAMPTZ,
    last_event_occurred_at    TIMESTAMPTZ,
    note                      VARCHAR(300),
    created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX uq_billing_sub_provider_ext_sub
    ON billing_subscriptions (provider, external_subscription_id)
    WHERE external_subscription_id IS NOT NULL;

CREATE UNIQUE INDEX uq_billing_sub_provider_ext_txn
    ON billing_subscriptions (provider, external_transaction_id)
    WHERE external_transaction_id IS NOT NULL AND external_subscription_id IS NULL;

CREATE INDEX idx_billing_sub_user_status
    ON billing_subscriptions (user_id, status, current_period_end DESC);

CREATE TRIGGER trg_billing_subscriptions_updated_at
BEFORE UPDATE ON billing_subscriptions
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 5. Webhook ricevuti: deduplicazione idempotente e traccia tecnica (nessun dato carta)
CREATE TABLE billing_webhook_events (
    provider          VARCHAR(24) NOT NULL,
    event_id          VARCHAR(128) NOT NULL,
    event_type        VARCHAR(64) NOT NULL,
    occurred_at       TIMESTAMPTZ NOT NULL,
    user_id           UUID REFERENCES users(id) ON DELETE SET NULL,
    processing_state  VARCHAR(24) NOT NULL CHECK (processing_state IN ('processed', 'ignored', 'failed')),
    summary           VARCHAR(500),
    received_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (provider, event_id)
);

-- 6. Portafoglio AI incluso: ledger per ciclo rolling di 30 giorni
CREATE TABLE pro_ai_credit_cycles (
    id                           UUID PRIMARY KEY,
    user_id                      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    period_start                 TIMESTAMPTZ NOT NULL,
    period_end                   TIMESTAMPTZ NOT NULL,
    budget_micros                BIGINT NOT NULL CHECK (budget_micros >= 0),
    spent_micros                 BIGINT NOT NULL DEFAULT 0 CHECK (spent_micros >= 0),
    reserved_micros              BIGINT NOT NULL DEFAULT 0 CHECK (reserved_micros >= 0),
    transcribe_seconds_limit     INT NOT NULL CHECK (transcribe_seconds_limit >= 0),
    transcribe_seconds_used      INT NOT NULL DEFAULT 0 CHECK (transcribe_seconds_used >= 0),
    transcribe_seconds_reserved  INT NOT NULL DEFAULT 0 CHECK (transcribe_seconds_reserved >= 0),
    created_at                   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at                   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_pro_ai_credit_cycles_user_period UNIQUE (user_id, period_start)
);

CREATE TRIGGER trg_pro_ai_credit_cycles_updated_at
BEFORE UPDATE ON pro_ai_credit_cycles
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 7. Prenotazioni atomiche in volo (chiuse da settle o rilasciate dal job di pulizia)
CREATE TABLE pro_ai_reservations (
    id                        UUID PRIMARY KEY,
    cycle_id                  UUID NOT NULL REFERENCES pro_ai_credit_cycles(id) ON DELETE CASCADE,
    user_id                   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    job_id                    UUID REFERENCES jobs(id) ON DELETE SET NULL,
    action                    VARCHAR(32) NOT NULL,
    model                     VARCHAR(128),
    status                    VARCHAR(16) NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'settled', 'expired')),
    reserved_micros           BIGINT NOT NULL DEFAULT 0 CHECK (reserved_micros >= 0),
    reserved_transcribe_secs  INT NOT NULL DEFAULT 0 CHECK (reserved_transcribe_secs >= 0),
    expires_at                TIMESTAMPTZ NOT NULL,
    settled_at                TIMESTAMPTZ,
    created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_pro_ai_res_open
    ON pro_ai_reservations (user_id, expires_at)
    WHERE status = 'open';

CREATE INDEX idx_pro_ai_res_job
    ON pro_ai_reservations (job_id)
    WHERE job_id IS NOT NULL;

-- 8. Backfill idempotente: eventuali account già Pro prima di Fase 15 diventano grant Admin illimitati,
--    con la relativa riga sorgente di verità (altrimenti il primo ricalcolo li riporterebbe a Free).
UPDATE users SET plan_tier = 'admin_comp' WHERE plan = 'pro' AND plan_tier = 'free';

INSERT INTO billing_subscriptions (id, user_id, provider, plan_tier, status, current_period_start, note)
SELECT gen_random_uuid(), u.id, 'admin', 'admin_comp', 'active', NOW(), 'Backfill Fase 15 (account Pro preesistente)'
FROM users u
WHERE u.plan = 'pro'
  AND NOT EXISTS (
      SELECT 1 FROM billing_subscriptions b
      WHERE b.user_id = u.id AND b.provider = 'admin' AND b.status = 'active'
  );

UPDATE system_info SET value = 'fase-15-pro-billing', updated_at = NOW() WHERE key = 'schema_phase';
