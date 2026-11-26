-- ==============================================================================
-- V12__ocr_metadata.sql
-- Fase 12 — OCR per PDF scansionati nel worker (metadati, stato e versioning render)
-- Requisiti: ADR 0004, F-120..F-124, NF-08, NF-21, NF-34, NF-45
-- ==============================================================================

ALTER TABLE documents
    ADD COLUMN ocr_status              VARCHAR(16) NOT NULL DEFAULT 'none'
        CHECK (ocr_status IN ('none', 'recommended', 'queued', 'processing', 'ready', 'failed')),
    ADD COLUMN ocr_language            VARCHAR(32),
    ADD COLUMN ocr_pages_missing_text  INT NOT NULL DEFAULT 0 CHECK (ocr_pages_missing_text >= 0),
    ADD COLUMN ocr_force               BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN ocr_error               TEXT,
    ADD COLUMN ocr_completed_at        TIMESTAMPTZ,
    ADD COLUMN render_version          INT NOT NULL DEFAULT 1 CHECK (render_version >= 1);

CREATE INDEX idx_documents_user_ocr_status
    ON documents (user_id, ocr_status)
    WHERE ocr_status IN ('recommended', 'queued', 'processing', 'failed');

UPDATE system_info SET value = 'fase-12-ocr-anki', updated_at = NOW() WHERE key = 'schema_phase';
