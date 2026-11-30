-- Apply this migration to the PostgreSQL/Supabase database before enabling Web Push.
CREATE TABLE IF NOT EXISTS push_subscriptions (
    id BIGSERIAL PRIMARY KEY,
    user_email VARCHAR(320) NOT NULL,
    endpoint VARCHAR(2048) NOT NULL,
    p256dh_key VARCHAR(512) NOT NULL,
    auth_key VARCHAR(512) NOT NULL,
    CONSTRAINT uk_push_user_endpoint UNIQUE (user_email, endpoint)
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_email
    ON push_subscriptions (user_email);
