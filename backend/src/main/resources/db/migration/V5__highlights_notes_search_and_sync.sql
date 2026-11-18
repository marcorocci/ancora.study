-- ==============================================================================
-- V5__highlights_notes_search_and_sync.sql
-- Fase 4 — Sottolineature, note libere, ricerca globale FTS e sincronizzazione
-- Requisiti: F-30..F-35, NF-24, NF-25, NF-34
-- ==============================================================================

-- 1. Sottolineature ancorate con CFI (ebook), TextQuoteSelector (PDF) o minutaggio (media)
CREATE TABLE highlights (
    id              UUID PRIMARY KEY,
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    document_id     UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    color           VARCHAR(16) NOT NULL CHECK (color IN ('yellow', 'green', 'blue', 'pink')),
    locator         JSONB NOT NULL,
    quote           TEXT NOT NULL,
    note            TEXT,
    search_config   VARCHAR(32) NOT NULL DEFAULT 'simple',
    tsv             TSVECTOR,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at      TIMESTAMPTZ
);

CREATE INDEX idx_highlights_user_doc
    ON highlights (user_id, document_id, created_at ASC)
    WHERE deleted_at IS NULL;

CREATE INDEX idx_highlights_user_color
    ON highlights (user_id, document_id, color)
    WHERE deleted_at IS NULL;

CREATE INDEX idx_highlights_user_sync
    ON highlights (user_id, updated_at ASC, id ASC);

CREATE INDEX idx_highlights_tsv
    ON highlights USING GIN (tsv)
    WHERE deleted_at IS NULL;

CREATE OR REPLACE FUNCTION highlights_tsv_update()
RETURNS TRIGGER AS $$
DECLARE
    cfg regconfig;
BEGIN
    cfg := CASE NEW.search_config
        WHEN 'italian' THEN 'italian'::regconfig
        WHEN 'english' THEN 'english'::regconfig
        ELSE 'simple'::regconfig
    END;

    NEW.tsv :=
        setweight(to_tsvector(cfg, COALESCE(NEW.quote, '')), 'A') ||
        setweight(to_tsvector(cfg, COALESCE(NEW.note, '')), 'B');
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_highlights_tsv
BEFORE INSERT OR UPDATE OF quote, note, search_config ON highlights
FOR EACH ROW EXECUTE FUNCTION highlights_tsv_update();

-- 2. Note libere sul libro, non ancorate a una selezione (F-33)
CREATE TABLE notes (
    id              UUID PRIMARY KEY,
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    document_id     UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    body            TEXT NOT NULL,
    search_config   VARCHAR(32) NOT NULL DEFAULT 'simple',
    tsv             TSVECTOR,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at      TIMESTAMPTZ
);

CREATE INDEX idx_notes_user_doc
    ON notes (user_id, document_id, created_at DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX idx_notes_user_sync
    ON notes (user_id, updated_at ASC, id ASC);

CREATE INDEX idx_notes_tsv
    ON notes USING GIN (tsv)
    WHERE deleted_at IS NULL;

CREATE OR REPLACE FUNCTION notes_tsv_update()
RETURNS TRIGGER AS $$
DECLARE
    cfg regconfig;
BEGIN
    cfg := CASE NEW.search_config
        WHEN 'italian' THEN 'italian'::regconfig
        WHEN 'english' THEN 'english'::regconfig
        ELSE 'simple'::regconfig
    END;

    NEW.tsv := to_tsvector(cfg, COALESCE(NEW.body, ''));
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_notes_tsv
BEFORE INSERT OR UPDATE OF body, search_config ON notes
FOR EACH ROW EXECUTE FUNCTION notes_tsv_update();

UPDATE system_info SET value = 'fase-4-sottolineature', updated_at = NOW() WHERE key = 'schema_phase';
