-- ==============================================================================
-- V10__reader_studio_artifacts.sql
-- Fase 9 — Workspace di lettura a 3 colonne e Studio AI delimitato per range
-- Requisiti: F-100..F-107, F-05, F-46, F-47, NF-10..NF-12, NF-46
-- ==============================================================================

-- 1. Estensione check sulle azioni registrate in ai_requests (senza testo, NF-12)
ALTER TABLE ai_requests
    DROP CONSTRAINT IF EXISTS ai_requests_action_check;

ALTER TABLE ai_requests
    ADD CONSTRAINT ai_requests_action_check CHECK (action IN (
        'explain',
        'summarize',
        'translate',
        'ask',
        'chapter_summary',
        'chapter_questions',
        'suggest_cards',
        'suggest_chapters',
        'transcribe',
        'studio_summary',
        'studio_mindmap',
        'studio_quiz',
        'studio_flashcards'
    ));

-- 2. Artefatti persistenti dello Studio AI per utente e documento (F-102, F-103, F-105, F-106)
CREATE TABLE study_artifacts (
    id              UUID PRIMARY KEY,
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    document_id     UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    kind            VARCHAR(24) NOT NULL CHECK (kind IN ('summary', 'mindmap', 'quiz')),
    title           VARCHAR(300) NOT NULL,
    range_mode      VARCHAR(24) NOT NULL CHECK (range_mode IN ('page', 'range', 'chapter', 'highlights', 'selection')),
    range_label     VARCHAR(160) NOT NULL,
    range_start     INT,
    range_end       INT,
    payload         JSONB NOT NULL,
    provider        VARCHAR(32) NOT NULL,
    model           VARCHAR(128) NOT NULL,
    word_count      INT NOT NULL DEFAULT 0 CHECK (word_count >= 0),
    input_tokens    INT NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
    output_tokens   INT NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_study_artifacts_user_doc_created
    ON study_artifacts (user_id, document_id, created_at DESC);

CREATE INDEX idx_study_artifacts_user_created
    ON study_artifacts (user_id, created_at DESC);

CREATE TRIGGER trg_study_artifacts_updated_at
BEFORE UPDATE ON study_artifacts
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

UPDATE system_info SET value = 'fase-9-studio-workspace', updated_at = NOW() WHERE key = 'schema_phase';
