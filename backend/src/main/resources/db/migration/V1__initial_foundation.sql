-- Fase 0 — Migrazione iniziale (NF-41, preparazione estensioni Postgres 17 + pgvector)
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "vector";

-- Funzione riutilizzabile per aggiornare automaticamente updated_at nelle tabelle sincronizzate (NF-24)
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Tabella tecnica di stato dell'installazione (nessun dato utente)
CREATE TABLE IF NOT EXISTS system_info (
    key         VARCHAR(64) PRIMARY KEY,
    value       VARCHAR(255) NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO system_info (key, value)
VALUES ('schema_phase', 'fase-0-fondamenta')
ON CONFLICT (key) DO UPDATE
SET value = EXCLUDED.value,
    updated_at = NOW();
