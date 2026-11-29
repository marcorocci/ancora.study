-- ==============================================================================
-- V15__feynman_studio_artifact.sql
-- Fase 17 — Metodo Feynman Inverso (Studio AI): azione studio_feynman e kind feynman
-- Requisiti: F-170..F-174, F-04, F-05, F-47, NF-12
-- ==============================================================================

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
        'transcribe',
        'studio_summary',
        'studio_mindmap',
        'studio_quiz',
        'studio_flashcards',
        'studio_feynman'
    ));

ALTER TABLE study_artifacts
    DROP CONSTRAINT IF EXISTS study_artifacts_kind_check;

ALTER TABLE study_artifacts
    ADD CONSTRAINT study_artifacts_kind_check CHECK (kind IN (
        'summary',
        'mindmap',
        'quiz',
        'feynman'
    ));

UPDATE system_info
SET value = 'fase-17', updated_at = NOW()
WHERE key = 'schema_phase';
