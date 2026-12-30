-- Consente engine = 'pro' in translation_cache per mostrare il badge "AI Pro" invece di "OpenRouter"
-- sulle traduzioni rapide pagate con i crediti inclusi del Piano Pro (F-36, F-154).

ALTER TABLE translation_cache DROP CONSTRAINT IF EXISTS translation_cache_engine_check;
ALTER TABLE translation_cache
    ADD CONSTRAINT translation_cache_engine_check
    CHECK (engine IN ('pro', 'openrouter', 'openai', 'anthropic', 'libretranslate'));
