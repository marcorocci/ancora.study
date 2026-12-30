-- ==============================================================================
-- V21__ocr_progress_and_cancel.sql
-- Evoluzione OCR (ADR 0017): avanzamento per pagina, annullamento cross-processo
-- e stato 'cancelled' sulla coda jobs (F-120..F-122, NF-45).
-- ==============================================================================

ALTER TABLE documents
    ADD COLUMN IF NOT EXISTS ocr_pages_done       INT NOT NULL DEFAULT 0 CHECK (ocr_pages_done >= 0),
    ADD COLUMN IF NOT EXISTS ocr_cancel_requested BOOLEAN NOT NULL DEFAULT FALSE;

DO $$
DECLARE
    con_name TEXT;
BEGIN
    SELECT c.conname INTO con_name
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    WHERE t.relname = 'jobs'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%status%';
    IF con_name IS NOT NULL THEN
        EXECUTE format('ALTER TABLE jobs DROP CONSTRAINT %I', con_name);
    END IF;
END $$;

ALTER TABLE jobs
    ADD CONSTRAINT jobs_status_check
        CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled'));

UPDATE system_info SET value = 'fase-21-ocr-vision-ux', updated_at = NOW() WHERE key = 'schema_phase';
