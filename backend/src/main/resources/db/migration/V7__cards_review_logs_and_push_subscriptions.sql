-- Fase 6 — Studio e ripasso: flashcard (domanda/risposta e cloze), log dei ripassi FSRS e notifiche Web Push VAPID
-- Requisiti: F-50..F-57, NF-24, NF-25

-- 1. Flashcard collegate al passaggio di origine e con stato completo java-fsrs (F-50, F-51, F-52)
CREATE TABLE cards (
    id              UUID PRIMARY KEY,
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    document_id     UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    highlight_id    UUID REFERENCES highlights(id) ON DELETE SET NULL,
    type            VARCHAR(16) NOT NULL CHECK (type IN ('qa', 'cloze')),
    front           TEXT NOT NULL,
    back            TEXT NOT NULL,
    origin_quote    TEXT,
    locator         JSONB NOT NULL DEFAULT '{}'::jsonb,
    due             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    stability       DOUBLE PRECISION,
    difficulty      DOUBLE PRECISION,
    step            INT,
    elapsed_days    INT NOT NULL DEFAULT 0,
    scheduled_days  INT NOT NULL DEFAULT 0,
    reps            INT NOT NULL DEFAULT 0,
    lapses          INT NOT NULL DEFAULT 0,
    state           VARCHAR(16) NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'learning', 'review', 'relearning')),
    last_review     TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at      TIMESTAMPTZ
);

CREATE INDEX idx_cards_user_due ON cards (user_id, due ASC) WHERE deleted_at IS NULL;
CREATE INDEX idx_cards_user_doc ON cards (user_id, document_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_cards_user_sync ON cards (user_id, updated_at ASC, id ASC);

-- 2. Storico delle risposte FSRS (1=Di nuovo, 2=Difficile, 3=Bene, 4=Facile) per statistiche 30 giorni e futura ottimizzazione (F-52, F-55)
CREATE TABLE review_logs (
    id                   UUID PRIMARY KEY,
    user_id              UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    card_id              UUID NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    rating               SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 4),
    reviewed_at          TIMESTAMPTZ NOT NULL,
    duration_ms          INT NOT NULL DEFAULT 0,
    prev_state           VARCHAR(16) NOT NULL,
    prev_stability       DOUBLE PRECISION,
    prev_difficulty      DOUBLE PRECISION,
    prev_elapsed_days    INT NOT NULL DEFAULT 0,
    prev_scheduled_days  INT NOT NULL DEFAULT 0,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_review_logs_user_reviewed ON review_logs (user_id, reviewed_at DESC);
CREATE INDEX idx_review_logs_card ON review_logs (card_id, reviewed_at DESC);

-- 3. Dispositivi registrati per Web Push VAPID (F-56: rimossi automaticamente se rifiutati con 404/410)
CREATE TABLE push_subscriptions (
    id          UUID PRIMARY KEY,
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    endpoint    TEXT NOT NULL,
    p256dh      VARCHAR(255) NOT NULL,
    auth        VARCHAR(255) NOT NULL,
    user_agent  VARCHAR(500),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_push_subscriptions_user_endpoint UNIQUE (user_id, endpoint)
);

CREATE INDEX idx_push_subscriptions_user ON push_subscriptions (user_id);

-- 4. Tracciamento dell'ultimo giorno locale in cui è stato inviato il promemoria (F-56, F-57)
ALTER TABLE user_settings ADD COLUMN last_reminder_sent_date DATE;

UPDATE system_info SET value = 'fase-6-studio', updated_at = NOW() WHERE key = 'schema_phase';
