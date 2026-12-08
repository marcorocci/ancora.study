-- ==============================================================================
-- V17__free_trial_ai_credits.sql
-- Fase 19 — Crediti AI di prova una tantum con tetti anti-abuso (F-190..F-193).
-- Ledger completamente isolato dal Piano Pro: nessuna interferenza sui lock o
-- sui tetti globali rispetto agli utenti Pro paganti o BYOK.
-- ==============================================================================

-- 1. Registro d'uso AI: estende billing_source con 'free_trial' (zero testo, NF-12)
ALTER TABLE ai_requests
    DROP CONSTRAINT IF EXISTS ai_requests_billing_source_check;

ALTER TABLE ai_requests
    ADD CONSTRAINT ai_requests_billing_source_check
        CHECK (billing_source IN ('byok', 'pro_included', 'free_trial'));

-- 2. Portafogli AI di prova una tantum (anti-ricreazione account e anti-alias tramite email_hmac)
CREATE TABLE trial_ai_wallets (
    id                  UUID PRIMARY KEY,
    user_id             UUID REFERENCES users(id) ON DELETE SET NULL,
    email_hmac          VARCHAR(64) NOT NULL UNIQUE,
    budget_micros       BIGINT NOT NULL CHECK (budget_micros >= 0),
    spent_micros        BIGINT NOT NULL DEFAULT 0 CHECK (spent_micros >= 0),
    reserved_micros     BIGINT NOT NULL DEFAULT 0 CHECK (reserved_micros >= 0),
    actions_count       INT NOT NULL DEFAULT 0 CHECK (actions_count >= 0),
    daily_window_day    DATE,
    daily_actions_used  INT NOT NULL DEFAULT 0 CHECK (daily_actions_used >= 0),
    retention_until     TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX uq_trial_ai_wallets_user_id
    ON trial_ai_wallets (user_id)
    WHERE user_id IS NOT NULL;

CREATE INDEX idx_trial_ai_wallets_orphan_retention
    ON trial_ai_wallets (retention_until)
    WHERE user_id IS NULL AND retention_until IS NOT NULL;

CREATE TRIGGER trg_trial_ai_wallets_updated_at
BEFORE UPDATE ON trial_ai_wallets
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 3. Prenotazioni atomiche in volo per il trial (user_id ON DELETE SET NULL: mai orfani nei bucket globali)
CREATE TABLE trial_ai_reservations (
    id                UUID PRIMARY KEY,
    wallet_id         UUID NOT NULL REFERENCES trial_ai_wallets(id) ON DELETE CASCADE,
    user_id           UUID REFERENCES users(id) ON DELETE SET NULL,
    day_bucket_key    VARCHAR(16) NOT NULL,
    month_bucket_key  VARCHAR(16) NOT NULL,
    action            VARCHAR(32) NOT NULL,
    model             VARCHAR(128) NOT NULL,
    status            VARCHAR(16) NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'settled', 'expired')),
    reserved_micros   BIGINT NOT NULL DEFAULT 0 CHECK (reserved_micros >= 0),
    expires_at        TIMESTAMPTZ NOT NULL,
    settled_at        TIMESTAMPTZ,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_trial_ai_res_open
    ON trial_ai_reservations (wallet_id, expires_at)
    WHERE status = 'open';

CREATE INDEX idx_trial_ai_res_expires
    ON trial_ai_reservations (expires_at)
    WHERE status = 'open';

-- 4. Contatori globali atomici giornalieri ('day:YYYY-MM-DD') e mensili ('month:YYYY-MM') in UTC
CREATE TABLE trial_ai_global_buckets (
    bucket_key      VARCHAR(16) PRIMARY KEY,
    spent_micros    BIGINT NOT NULL DEFAULT 0 CHECK (spent_micros >= 0),
    reserved_micros BIGINT NOT NULL DEFAULT 0 CHECK (reserved_micros >= 0),
    requests_count  INT NOT NULL DEFAULT 0 CHECK (requests_count >= 0),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_trial_ai_global_buckets_updated_at
BEFORE UPDATE ON trial_ai_global_buckets
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
