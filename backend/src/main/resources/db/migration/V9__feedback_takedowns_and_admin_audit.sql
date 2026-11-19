-- Fase 8 — Segnalazioni (F-63, F-91), Richieste di rimozione (F-93) e Registro di audit admin (F-90..F-94)
-- Requisiti: F-62, F-63, F-90..F-94, NF-10, NF-12

-- 1. Oscuramento immediato di un documento sotto procedura di rimozione (F-93)
ALTER TABLE documents
    ADD COLUMN IF NOT EXISTS hidden_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_documents_user_visible
    ON documents (user_id, hidden_at) WHERE hidden_at IS NULL;

-- 2. Segnalazioni "Segnala un problema" inviate dagli utenti (F-63, F-91)
CREATE TABLE feedback (
    id                      UUID PRIMARY KEY,
    user_id                 UUID REFERENCES users(id) ON DELETE SET NULL,
    reporter_email          VARCHAR(320),
    category                VARCHAR(24) NOT NULL DEFAULT 'bug'
                                CHECK (category IN ('bug', 'blocking', 'suggestion')),
    body                    TEXT NOT NULL,
    screenshot_key          VARCHAR(512),
    screenshot_content_type VARCHAR(64),
    page                    VARCHAR(500),
    platform                VARCHAR(64),
    status                  VARCHAR(16) NOT NULL DEFAULT 'new'
                                CHECK (status IN ('new', 'in_progress', 'closed')),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_feedback_status_created
    ON feedback (status, created_at DESC);

CREATE INDEX idx_feedback_user
    ON feedback (user_id);

CREATE TRIGGER trg_feedback_updated_at
BEFORE UPDATE ON feedback
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 3. Richieste di rimozione (F-93): registrazione, oscuramento, notifica utente, decisione finale
CREATE TABLE takedown_requests (
    id                  UUID PRIMARY KEY,
    document_id         UUID REFERENCES documents(id) ON DELETE SET NULL,
    target_user_id      UUID REFERENCES users(id) ON DELETE SET NULL,
    reporter_email      VARCHAR(320) NOT NULL,
    reason              TEXT NOT NULL,
    status              VARCHAR(24) NOT NULL
                            CHECK (status IN ('open', 'notified', 'removed', 'restored')),
    decision            VARCHAR(24)
                            CHECK (decision IS NULL OR decision IN ('remove', 'restore')),
    decision_note       TEXT,
    content_hidden_at   TIMESTAMPTZ NOT NULL,
    user_notified_at    TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    closed_at           TIMESTAMPTZ,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_takedown_status_created
    ON takedown_requests (status, created_at DESC);

CREATE INDEX idx_takedown_document
    ON takedown_requests (document_id);

CREATE TRIGGER trg_takedown_requests_updated_at
BEFORE UPDATE ON takedown_requests
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 4. Registro di audit amministrativo immutabile, senza contenuti privati degli utenti (F-90..F-94, NF-12)
CREATE TABLE admin_audit_log (
    id          UUID PRIMARY KEY,
    admin_id    UUID REFERENCES users(id) ON DELETE SET NULL,
    action      VARCHAR(64) NOT NULL,
    target_type VARCHAR(32) NOT NULL,
    target_id   VARCHAR(128) NOT NULL,
    details     JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_admin_audit_created
    ON admin_audit_log (created_at DESC);

CREATE INDEX idx_admin_audit_admin
    ON admin_audit_log (admin_id, created_at DESC);

UPDATE system_info SET value = 'fase-8-pwa-beta', updated_at = NOW() WHERE key = 'schema_phase';
