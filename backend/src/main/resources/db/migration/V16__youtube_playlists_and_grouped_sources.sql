-- ==============================================================================
-- V16__youtube_playlists_and_grouped_sources.sql
-- Fase 18 — Importazione Playlist YouTube e raggruppamento sorgenti in Libreria
-- Requisiti: F-180..F-184, F-110, NF-03, NF-24
-- ==============================================================================

ALTER TABLE study_projects
    ADD COLUMN IF NOT EXISTS youtube_playlist_id VARCHAR(64);

ALTER TABLE study_project_sources
    ADD COLUMN IF NOT EXISTS grouped_in_project BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_study_project_sources_doc_grouped
    ON study_project_sources (document_id)
    WHERE grouped_in_project = TRUE;

-- Indice NON unico per compatibilità con eventuali duplicati storici (user_id, youtube_video_id)
CREATE INDEX IF NOT EXISTS idx_documents_user_youtube_vid
    ON documents (user_id, youtube_video_id, created_at ASC)
    WHERE youtube_video_id IS NOT NULL;

UPDATE system_info
SET value = 'fase-18-playlist', updated_at = NOW()
WHERE key = 'schema_phase';
