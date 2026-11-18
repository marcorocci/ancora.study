-- Fase 2 — Libreria, caricamenti multipart S3, tag, coda lavori e full-text per lingua
-- Requisiti: F-10..F-15, NF-05, NF-08, NF-24, NF-34

-- 1. Sessioni di caricamento multipart verso Garage S3 con supporto ripresa (F-10)
CREATE TABLE upload_sessions (
    id                  UUID PRIMARY KEY,
    user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    filename            VARCHAR(500) NOT NULL,
    size_bytes          BIGINT NOT NULL,
    part_size_bytes     INT NOT NULL,
    total_parts         INT NOT NULL,
    s3_key              VARCHAR(512) NOT NULL,
    s3_upload_id        VARCHAR(256) NOT NULL,
    client_fingerprint  VARCHAR(128),
    status              VARCHAR(16) NOT NULL CHECK (status IN ('initiated', 'completed', 'aborted')),
    expires_at          TIMESTAMPTZ NOT NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_upload_sessions_user_fp
    ON upload_sessions (user_id, client_fingerprint, status);

CREATE TRIGGER trg_upload_sessions_updated_at
BEFORE UPDATE ON upload_sessions
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 2. Documenti / Libri / Media (F-11..F-15, NF-34, già pronto per Fase 7 video/audio)
CREATE TABLE documents (
    id                  UUID PRIMARY KEY,
    user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title               VARCHAR(500) NOT NULL,
    author              VARCHAR(300),
    language            VARCHAR(16),
    search_config       VARCHAR(32) NOT NULL DEFAULT 'simple',
    original_format     VARCHAR(16) NOT NULL,
    render_kind         VARCHAR(16) NOT NULL CHECK (render_kind IN ('pdf', 'ebook', 'media')),
    original_key        VARCHAR(512),
    render_key          VARCHAR(512),
    cover_key           VARCHAR(512),
    size_bytes          BIGINT NOT NULL DEFAULT 0,
    page_count          INT,
    status              VARCHAR(16) NOT NULL CHECK (status IN ('uploaded', 'processing', 'ready', 'failed')),
    error               TEXT,
    media_source        VARCHAR(16),
    youtube_video_id    VARCHAR(32),
    duration_ms         BIGINT,
    audio_key           VARCHAR(512),
    video_low_key       VARCHAR(512),
    transcript_status   VARCHAR(16) NOT NULL DEFAULT 'none' CHECK (transcript_status IN ('none', 'pending', 'ready', 'failed')),
    transcript_source   VARCHAR(32),
    extracted_text      TEXT,
    tsv                 TSVECTOR,
    last_opened_at      TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_documents_user_recent
    ON documents (user_id, last_opened_at DESC NULLS LAST, created_at DESC);
CREATE INDEX idx_documents_user_status
    ON documents (user_id, status);
CREATE INDEX idx_documents_user_format
    ON documents (user_id, original_format);
CREATE INDEX idx_documents_tsv
    ON documents USING GIN (tsv);

CREATE OR REPLACE FUNCTION documents_tsv_update()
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
        setweight(to_tsvector(cfg, COALESCE(NEW.title, '')), 'A') ||
        setweight(to_tsvector(cfg, COALESCE(NEW.author, '')), 'B') ||
        setweight(to_tsvector(cfg, COALESCE(NEW.extracted_text, '')), 'C');
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_documents_tsv
BEFORE INSERT OR UPDATE OF title, author, extracted_text, search_config ON documents
FOR EACH ROW EXECUTE FUNCTION documents_tsv_update();

CREATE TRIGGER trg_documents_updated_at
BEFORE UPDATE ON documents
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 3. Tag e associazione molti-a-molti con i documenti (F-14)
CREATE TABLE tags (
    id          UUID PRIMARY KEY,
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name        VARCHAR(80) NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX uq_tags_user_name_lower ON tags (user_id, LOWER(name));

CREATE TRIGGER trg_tags_updated_at
BEFORE UPDATE ON tags
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE document_tags (
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    tag_id      UUID NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (document_id, tag_id)
);

CREATE INDEX idx_document_tags_tag ON document_tags (tag_id, document_id);

-- 4. Coda dei lavori in Postgres con SELECT ... FOR UPDATE SKIP LOCKED (NF-08, F-92)
CREATE TABLE jobs (
    id            UUID PRIMARY KEY,
    user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type          VARCHAR(32) NOT NULL,
    document_id   UUID REFERENCES documents(id) ON DELETE CASCADE,
    status        VARCHAR(16) NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
    attempts      INT NOT NULL DEFAULT 0,
    max_attempts  INT NOT NULL DEFAULT 3,
    run_after     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    locked_at     TIMESTAMPTZ,
    error         TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_jobs_poll
    ON jobs (run_after ASC) WHERE status = 'queued';
CREATE INDEX idx_jobs_document
    ON jobs (document_id);

CREATE TRIGGER trg_jobs_updated_at
BEFORE UPDATE ON jobs
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

UPDATE system_info SET value = 'fase-2-libreria', updated_at = NOW() WHERE key = 'schema_phase';
