-- Eseguito al primo avvio del volume Postgres: crea i database separati per Umami e GlitchTip
SELECT 'CREATE DATABASE umami OWNER ' || current_user
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'umami')\gexec

SELECT 'CREATE DATABASE glitchtip OWNER ' || current_user
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'glitchtip')\gexec
