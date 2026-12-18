-- ==============================================================================
-- V20__guest_sandbox_demo.sql
-- Sandbox ospite effimera 1-clic (F-67), seed guida di esempio (F-66) e
-- statistiche aggregate zero-PII per /admin (F-95, ADR 0016)
-- ==============================================================================

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS is_guest BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS guest_expires_at TIMESTAMPTZ;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'chk_users_guest_expiry'
          AND conrelid = 'users'::regclass
    ) THEN
        ALTER TABLE users
            ADD CONSTRAINT chk_users_guest_expiry
            CHECK (
                (is_guest = FALSE AND guest_expires_at IS NULL)
                OR (is_guest = TRUE AND guest_expires_at IS NOT NULL)
            );
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_users_guest_expires
    ON users (guest_expires_at)
    WHERE is_guest = TRUE;

ALTER TABLE highlights
    ADD COLUMN IF NOT EXISTS is_sample_seed BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE notes
    ADD COLUMN IF NOT EXISTS is_sample_seed BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE cards
    ADD COLUMN IF NOT EXISTS is_sample_seed BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE study_artifacts
    ADD COLUMN IF NOT EXISTS is_sample_seed BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS guest_demo_daily_stats (
    day              DATE PRIMARY KEY,
    sessions_created INTEGER NOT NULL DEFAULT 0 CHECK (sessions_created >= 0),
    sessions_engaged INTEGER NOT NULL DEFAULT 0 CHECK (sessions_engaged >= 0),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

UPDATE system_info
SET value = 'fase-22-guest-sandbox-demo', updated_at = NOW()
WHERE key = 'schema_phase';
