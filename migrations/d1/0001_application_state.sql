CREATE TABLE app_settings (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
) STRICT;

CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY NOT NULL,
  expires_at INTEGER NOT NULL,
  hits INTEGER NOT NULL CHECK (hits > 0)
) STRICT;

CREATE INDEX rate_limits_expiry ON rate_limits(expires_at);

CREATE TABLE phone_challenges (
  phone_key TEXT PRIMARY KEY NOT NULL,
  challenge_id TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  used INTEGER NOT NULL DEFAULT 0 CHECK (used IN (0, 1))
) STRICT;

CREATE INDEX phone_challenges_expiry ON phone_challenges(expires_at);

CREATE TABLE phone_login_grants (
  token_hash TEXT PRIMARY KEY NOT NULL,
  phone_key TEXT NOT NULL,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;

CREATE INDEX phone_login_grants_expiry ON phone_login_grants(expires_at);
