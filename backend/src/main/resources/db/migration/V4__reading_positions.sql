-- ==============================================================================
-- V4__reading_positions.sql
-- Posizione di lettura sincronizzata e avanzamento per ogni documento (F-22, F-23)
-- ==============================================================================

CREATE TABLE reading_positions (
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    locator     JSONB NOT NULL,
    progress    DOUBLE PRECISION NOT NULL DEFAULT 0.0
                CHECK (progress >= 0.0 AND progress <= 1.0),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, document_id)
);

CREATE INDEX idx_reading_positions_user_updated
    ON reading_positions (user_id, updated_at DESC);

UPDATE system_info SET value = 'fase-3-lettori', updated_at = NOW() WHERE key = 'schema_phase';
