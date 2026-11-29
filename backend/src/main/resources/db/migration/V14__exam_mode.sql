-- ==============================================================================
-- V14__exam_mode.sql
-- Fase 16 — Modalità Esame (Pro): configurazione esami, indici persistiti e prev_due
-- Requisiti: F-160..F-165, F-04, F-05, F-93, NF-03
-- ==============================================================================

CREATE TABLE study_exams (
    id               UUID PRIMARY KEY,
    user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    project_id       UUID NOT NULL REFERENCES study_projects(id) ON DELETE CASCADE,
    title            VARCHAR(200),
    exam_date        DATE NOT NULL,
    review_only_days SMALLINT NOT NULL DEFAULT 3 CHECK (review_only_days BETWEEN 0 AND 14),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_study_exams_project UNIQUE (project_id)
);

CREATE INDEX idx_study_exams_user
    ON study_exams (user_id, exam_date ASC);

CREATE TRIGGER trg_study_exams_updated_at
BEFORE UPDATE ON study_exams
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE document_tocs (
    document_id UUID PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    toc_hash    CHAR(64) NOT NULL,
    items       JSONB NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_document_tocs_user
    ON document_tocs (user_id);

ALTER TABLE review_logs
    ADD COLUMN prev_due TIMESTAMPTZ;

CREATE INDEX idx_review_logs_user_early
    ON review_logs (user_id, reviewed_at DESC)
    WHERE prev_due IS NOT NULL;

UPDATE system_info
SET value = 'fase-16', updated_at = NOW()
WHERE key = 'schema_phase';
