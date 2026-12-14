-- ==============================================================================
-- V18__github_oauth_provider.sql
-- P0 Beta chiusa — Accesso OAuth con GitHub accanto a Google (F-09, ADR 0013)
-- ==============================================================================

DO $$
DECLARE
    r RECORD;
BEGIN
    FOR r IN
        SELECT c.conname
        FROM pg_constraint c
        WHERE c.conrelid = 'oauth_accounts'::regclass
          AND c.contype = 'c'
          AND pg_get_constraintdef(c.oid) ILIKE '%provider%'
    LOOP
        EXECUTE format('ALTER TABLE oauth_accounts DROP CONSTRAINT %I', r.conname);
    END LOOP;
END $$;

ALTER TABLE oauth_accounts
    ADD CONSTRAINT oauth_accounts_provider_check CHECK (provider IN ('google', 'github'));

UPDATE system_info SET value = 'fase-20-p0-beta-chiusa', updated_at = NOW() WHERE key = 'schema_phase';
