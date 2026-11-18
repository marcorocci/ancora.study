-- Fase 1 — Account, sessioni persistenti Spring Session e OAuth Google
-- Requisiti: F-01..F-08, NF-02, NF-03, NF-04, NF-10, NF-14

-- 1. Tabelle Spring Session JDBC su PostgreSQL (NF-03, F-02)
CREATE TABLE SPRING_SESSION (
    PRIMARY_ID CHAR(36) NOT NULL,
    SESSION_ID CHAR(36) NOT NULL,
    CREATION_TIME BIGINT NOT NULL,
    LAST_ACCESS_TIME BIGINT NOT NULL,
    MAX_INACTIVE_INTERVAL INT NOT NULL,
    EXPIRY_TIME BIGINT NOT NULL,
    PRINCIPAL_NAME VARCHAR(100),
    CONSTRAINT SPRING_SESSION_PK PRIMARY KEY (PRIMARY_ID)
);

CREATE UNIQUE INDEX SPRING_SESSION_IX1 ON SPRING_SESSION (SESSION_ID);
CREATE INDEX SPRING_SESSION_IX2 ON SPRING_SESSION (EXPIRY_TIME);
CREATE INDEX SPRING_SESSION_IX3 ON SPRING_SESSION (PRINCIPAL_NAME);

CREATE TABLE SPRING_SESSION_ATTRIBUTES (
    SESSION_PRIMARY_ID CHAR(36) NOT NULL,
    ATTRIBUTE_NAME VARCHAR(200) NOT NULL,
    ATTRIBUTE_BYTES BYTEA NOT NULL,
    CONSTRAINT SPRING_SESSION_ATTRIBUTES_PK PRIMARY KEY (SESSION_PRIMARY_ID, ATTRIBUTE_NAME),
    CONSTRAINT SPRING_SESSION_ATTRIBUTES_FK FOREIGN KEY (SESSION_PRIMARY_ID)
        REFERENCES SPRING_SESSION(PRIMARY_ID) ON DELETE CASCADE
);

-- 2. Utenti (F-01, F-04, F-07, F-08, F-90)
CREATE TABLE users (
    id                          UUID PRIMARY KEY,
    email                       VARCHAR(320) NOT NULL,
    display_name                VARCHAR(120),
    password_hash               TEXT,
    email_verified_at           TIMESTAMPTZ,
    locale                      VARCHAR(16) NOT NULL DEFAULT 'it',
    role                        VARCHAR(16) NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
    status                      VARCHAR(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
    plan                        VARCHAR(16) NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'pro')),
    age_confirmed_at            TIMESTAMPTZ NOT NULL,
    terms_accepted_at           TIMESTAMPTZ NOT NULL,
    storage_used_bytes          BIGINT NOT NULL DEFAULT 0,
    video_used_bytes            BIGINT NOT NULL DEFAULT 0,
    onboarding_done_at          TIMESTAMPTZ,
    last_active_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    inactivity_warned_at        TIMESTAMPTZ,
    inactivity_files_purged_at  TIMESTAMPTZ,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_users_email UNIQUE (email)
);

CREATE UNIQUE INDEX idx_users_email_lower ON users (LOWER(email));
CREATE INDEX idx_users_inactivity ON users (plan, status, last_active_at);

CREATE TRIGGER trg_users_updated_at
BEFORE UPDATE ON users
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 3. Token di verifica email e reset password (F-01, F-03: solo hash SHA-256 salvato)
CREATE TABLE email_tokens (
    id          UUID PRIMARY KEY,
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type        VARCHAR(16) NOT NULL CHECK (type IN ('verify', 'reset')),
    token_hash  VARCHAR(64) NOT NULL UNIQUE,
    expires_at  TIMESTAMPTZ NOT NULL,
    used_at     TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_email_tokens_user_type ON email_tokens (user_id, type);
CREATE INDEX idx_email_tokens_expires ON email_tokens (expires_at);

-- 4. Impostazioni utente (F-21, F-36, F-41, F-49, F-52, F-56, F-57)
CREATE TABLE user_settings (
    user_id               UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    reader_prefs          JSONB NOT NULL DEFAULT '{}'::jsonb,
    default_provider      VARCHAR(32),
    default_model         VARCHAR(128),
    desired_retention     NUMERIC(4,3) NOT NULL DEFAULT 0.900,
    ai_response_language  VARCHAR(16) NOT NULL DEFAULT 'ui',
    translate_to          VARCHAR(16) NOT NULL DEFAULT 'it',
    timezone              VARCHAR(64) NOT NULL DEFAULT 'Europe/Rome',
    reminder_time         TIME NOT NULL DEFAULT '20:30:00',
    reminder_push         BOOLEAN NOT NULL DEFAULT FALSE,
    reminder_email        BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_user_settings_updated_at
BEFORE UPDATE ON user_settings
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 5. Collegamenti OAuth (Google login e futuro consenso YouTube, F-06, NF-14)
CREATE TABLE oauth_accounts (
    id                        UUID PRIMARY KEY,
    user_id                   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider                  VARCHAR(32) NOT NULL CHECK (provider IN ('google')),
    subject                   VARCHAR(255) NOT NULL,
    email                     VARCHAR(320) NOT NULL,
    scopes                    TEXT NOT NULL DEFAULT '',
    refresh_token_ciphertext  BYTEA,
    nonce                     BYTEA,
    created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_oauth_provider_subject UNIQUE (provider, subject)
);

CREATE INDEX idx_oauth_user_provider ON oauth_accounts (user_id, provider);

CREATE TRIGGER trg_oauth_accounts_updated_at
BEFORE UPDATE ON oauth_accounts
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

UPDATE system_info SET value = 'fase-1-account', updated_at = NOW() WHERE key = 'schema_phase';
