-- ==============================================================================
-- V8__media_transcripts_chapters_and_consent.sql
-- Fase 7 — Video e audio: trascrizioni sincronizzate, capitoli, consenso NF-13 e canale YouTube NF-14
-- Requisiti: F-35, F-70..F-80, NF-13, NF-14, NF-24, NF-27, NF-34, NF-45
-- ==============================================================================

-- 1. Consenso esplicito alla prima trascrizione audio con OpenAI (NF-13)
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS transcription_consent_at TIMESTAMPTZ;

-- 2. URL sorgente su documents (per video YouTube e link diretti a file multimediali, F-70, F-72)
ALTER TABLE documents
    ADD COLUMN IF NOT EXISTS source_url VARCHAR(2048);

-- 3. Metadati canale YouTube collegato tramite consenso incrementale OAuth (F-71, NF-14)
ALTER TABLE oauth_accounts
    ADD COLUMN IF NOT EXISTS youtube_channel_id VARCHAR(128),
    ADD COLUMN IF NOT EXISTS youtube_channel_title VARCHAR(255);

-- 4. Estensione azioni AI registrate in ai_requests per proposta capitoli (F-79, NF-12)
ALTER TABLE ai_requests
    DROP CONSTRAINT IF EXISTS ai_requests_action_check;

ALTER TABLE ai_requests
    ADD CONSTRAINT ai_requests_action_check CHECK (action IN (
        'explain',
        'summarize',
        'translate',
        'ask',
        'chapter_summary',
        'chapter_questions',
        'suggest_cards',
        'suggest_chapters',
        'transcribe'
    ));

-- 5. Segmenti della trascrizione a blocchi di minutaggio + ricerca full-text per lingua (F-35, F-76, NF-24, NF-34)
CREATE TABLE transcript_segments (
    id              UUID PRIMARY KEY,
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    document_id     UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    idx             INT NOT NULL,
    start_ms        BIGINT NOT NULL CHECK (start_ms >= 0),
    end_ms          BIGINT NOT NULL CHECK (end_ms >= start_ms),
    text            TEXT NOT NULL,
    search_config   VARCHAR(32) NOT NULL DEFAULT 'simple',
    tsv             TSVECTOR,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_transcript_segments_doc_start
    ON transcript_segments (document_id, start_ms ASC, idx ASC);

CREATE INDEX idx_transcript_segments_user_doc
    ON transcript_segments (user_id, document_id);

CREATE INDEX idx_transcript_segments_tsv
    ON transcript_segments USING GIN (tsv);

CREATE OR REPLACE FUNCTION transcript_segments_tsv_update()
RETURNS TRIGGER AS $$
DECLARE
    cfg regconfig;
BEGIN
    cfg := CASE NEW.search_config
        WHEN 'italian' THEN 'italian'::regconfig
        WHEN 'english' THEN 'english'::regconfig
        ELSE 'simple'::regconfig
    END;

    NEW.tsv := to_tsvector(cfg, COALESCE(NEW.text, ''));
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_transcript_segments_tsv
BEFORE INSERT OR UPDATE OF text, search_config ON transcript_segments
FOR EACH ROW EXECUTE FUNCTION transcript_segments_tsv_update();

-- 6. Indice dei capitoli video/audio (da YouTube o proposti dall'AI, F-79)
CREATE TABLE media_chapters (
    id              UUID PRIMARY KEY,
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    document_id     UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    idx             INT NOT NULL,
    start_ms        BIGINT NOT NULL CHECK (start_ms >= 0),
    end_ms          BIGINT,
    title           VARCHAR(300) NOT NULL,
    summary         TEXT,
    source          VARCHAR(16) NOT NULL CHECK (source IN ('youtube', 'ai', 'manual')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_media_chapters_doc_start
    ON media_chapters (document_id, start_ms ASC, idx ASC);

CREATE INDEX idx_media_chapters_user_doc
    ON media_chapters (user_id, document_id);

UPDATE system_info SET value = 'fase-7-video', updated_at = NOW() WHERE key = 'schema_phase';
