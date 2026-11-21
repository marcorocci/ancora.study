-- ==============================================================================
-- V11__study_projects_and_document_chunks.sql
-- Fase 10 — Progetti di Studio Multi-Sorgente e indicizzazione document_chunks
-- Requisiti: ADR 0003, F-110..F-116, F-05, F-53, NF-10..NF-12, NF-34, NF-46
-- ==============================================================================

-- 1. Progetti di studio multi-sorgente (F-110, F-111)
CREATE TABLE study_projects (
    id                      UUID PRIMARY KEY,
    user_id                 UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title                   VARCHAR(200) NOT NULL,
    description             VARCHAR(600),
    color                   VARCHAR(16) NOT NULL DEFAULT 'ink' CHECK (color IN ('ink', 'amber', 'green', 'blue', 'pink')),
    last_active_document_id UUID REFERENCES documents(id) ON DELETE SET NULL,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_study_projects_user_updated
    ON study_projects (user_id, updated_at DESC, created_at DESC);

CREATE TRIGGER trg_study_projects_updated_at
BEFORE UPDATE ON study_projects
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 2. Sorgenti ordinate del progetto con spunta AI per fonte (F-110, F-111, F-114)
CREATE TABLE study_project_sources (
    project_id  UUID NOT NULL REFERENCES study_projects(id) ON DELETE CASCADE,
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    position    INT NOT NULL DEFAULT 0,
    ai_enabled  BOOLEAN NOT NULL DEFAULT TRUE,
    added_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (project_id, document_id)
);

CREATE INDEX idx_study_project_sources_proj_pos
    ON study_project_sources (project_id, position ASC, added_at ASC);

CREATE INDEX idx_study_project_sources_doc
    ON study_project_sources (document_id);

-- 3. Chunk per pagina/sezione/blocco temporale per retrieval multi-fonte (F-112, F-114, NF-34)
CREATE TABLE document_chunks (
    id              UUID PRIMARY KEY,
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    document_id     UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    ordinal         INT NOT NULL,
    unit_index      INT NOT NULL,
    unit_label      VARCHAR(80) NOT NULL,
    locator         JSONB NOT NULL,
    text            TEXT NOT NULL,
    word_count      INT NOT NULL DEFAULT 0 CHECK (word_count >= 0),
    search_config   VARCHAR(32) NOT NULL DEFAULT 'simple',
    tsv             TSVECTOR,
    embedding       vector(1536),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_document_chunks_doc_ordinal UNIQUE (document_id, ordinal)
);

CREATE INDEX idx_document_chunks_user_doc_unit
    ON document_chunks (user_id, document_id, unit_index ASC, ordinal ASC);

CREATE INDEX idx_document_chunks_tsv
    ON document_chunks USING GIN (tsv);

CREATE OR REPLACE FUNCTION document_chunks_tsv_update()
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
        setweight(to_tsvector(cfg, COALESCE(NEW.unit_label, '')), 'B') ||
        setweight(to_tsvector(cfg, COALESCE(NEW.text, '')), 'A');
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_document_chunks_tsv
BEFORE INSERT OR UPDATE OF unit_label, text, search_config ON document_chunks
FOR EACH ROW EXECUTE FUNCTION document_chunks_tsv_update();

-- 4. Estensione compatibile di notes e study_artifacts per appartenenza opzionale a un progetto (F-113, F-115)
ALTER TABLE notes
    ALTER COLUMN document_id DROP NOT NULL;

ALTER TABLE notes
    ADD COLUMN project_id UUID REFERENCES study_projects(id) ON DELETE CASCADE;

ALTER TABLE notes
    ADD CONSTRAINT notes_owner_check CHECK (document_id IS NOT NULL OR project_id IS NOT NULL);

CREATE INDEX idx_notes_user_project
    ON notes (user_id, project_id, created_at DESC)
    WHERE deleted_at IS NULL AND project_id IS NOT NULL;

ALTER TABLE study_artifacts
    ALTER COLUMN document_id DROP NOT NULL;

ALTER TABLE study_artifacts
    ADD COLUMN project_id UUID REFERENCES study_projects(id) ON DELETE CASCADE;

ALTER TABLE study_artifacts
    ADD COLUMN source_document_ids JSONB;

ALTER TABLE study_artifacts
    DROP CONSTRAINT IF EXISTS study_artifacts_range_mode_check;

ALTER TABLE study_artifacts
    ADD CONSTRAINT study_artifacts_range_mode_check CHECK (range_mode IN (
        'page',
        'range',
        'chapter',
        'highlights',
        'selection',
        'project_sources',
        'project_highlights'
    ));

ALTER TABLE study_artifacts
    ADD CONSTRAINT study_artifacts_owner_check CHECK (document_id IS NOT NULL OR project_id IS NOT NULL);

CREATE INDEX idx_study_artifacts_user_project_created
    ON study_artifacts (user_id, project_id, created_at DESC)
    WHERE project_id IS NOT NULL;

UPDATE system_info SET value = 'fase-10-progetti-studio', updated_at = NOW() WHERE key = 'schema_phase';
