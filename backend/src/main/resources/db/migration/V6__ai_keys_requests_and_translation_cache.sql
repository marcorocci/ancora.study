-- Fase 5 — AI con chiave propria (BYOK), registro d'uso senza testo e cache traduzioni per utente
-- Requisiti: F-36, F-40..F-49, NF-04, NF-11, NF-12

-- 1. Chiavi API BYOK cifrate AES-256-GCM (F-40, NF-04)
CREATE TABLE api_keys (
    id              UUID PRIMARY KEY,
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider        VARCHAR(32) NOT NULL CHECK (provider IN ('openrouter', 'openai', 'anthropic')),
    key_ciphertext  BYTEA NOT NULL,
    key_nonce       BYTEA NOT NULL,
    last4           VARCHAR(8) NOT NULL,
    verified_at     TIMESTAMPTZ NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_api_keys_user_provider UNIQUE (user_id, provider)
);

CREATE INDEX idx_api_keys_user ON api_keys (user_id);

CREATE TRIGGER trg_api_keys_updated_at
BEFORE UPDATE ON api_keys
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 2. Registro d'uso AI per utente — NESSUN testo di libri o domande salvato (F-47, NF-12, conservazione 24 mesi)
CREATE TABLE ai_requests (
    id             UUID PRIMARY KEY,
    user_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    document_id    UUID REFERENCES documents(id) ON DELETE SET NULL,
    action         VARCHAR(32) NOT NULL CHECK (action IN (
                       'explain',
                       'summarize',
                       'translate',
                       'ask',
                       'chapter_summary',
                       'chapter_questions',
                       'suggest_cards',
                       'transcribe'
                   )),
    provider       VARCHAR(32) NOT NULL,
    model          VARCHAR(128) NOT NULL,
    input_tokens   INT NOT NULL DEFAULT 0,
    output_tokens  INT NOT NULL DEFAULT 0,
    audio_seconds  INT,
    status         VARCHAR(24) NOT NULL CHECK (status IN ('succeeded', 'stopped', 'failed')),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_ai_requests_user_created ON ai_requests (user_id, created_at DESC);
CREATE INDEX idx_ai_requests_created ON ai_requests (created_at);

-- 3. Cache delle traduzioni della selezione isolata per utente (F-36: mai condivisa tra utenti)
CREATE TABLE translation_cache (
    id           UUID PRIMARY KEY,
    user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    text_hash    VARCHAR(64) NOT NULL,
    source_lang  VARCHAR(16) NOT NULL,
    target_lang  VARCHAR(16) NOT NULL,
    engine       VARCHAR(32) NOT NULL CHECK (engine IN ('openrouter', 'openai', 'anthropic', 'libretranslate')),
    translation  TEXT NOT NULL,
    definition   TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_translation_cache_user_lookup UNIQUE (user_id, text_hash, source_lang, target_lang)
);

CREATE INDEX idx_translation_cache_user_created ON translation_cache (user_id, created_at DESC);

UPDATE system_info SET value = 'fase-5-ai', updated_at = NOW() WHERE key = 'schema_phase';
