-- ==============================================================================
-- V19__sample_documents.sql
-- Documento di esempio interattivo per il benvenuto editoriale (F-66, ADR 0014)
-- ==============================================================================

ALTER TABLE documents
    ADD COLUMN IF NOT EXISTS sample_key VARCHAR(32);

CREATE UNIQUE INDEX IF NOT EXISTS uq_documents_user_sample_key
    ON documents (user_id, sample_key)
    WHERE sample_key IS NOT NULL;

UPDATE system_info
SET value = 'fase-21-onboarding-sample', updated_at = NOW()
WHERE key = 'schema_phase';
