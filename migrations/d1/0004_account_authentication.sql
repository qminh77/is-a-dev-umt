ALTER TABLE users ADD COLUMN requires_email_verification INTEGER NOT NULL DEFAULT 0
  CHECK (requires_email_verification IN (0, 1));
ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0
  CHECK (session_version >= 0);
ALTER TABLE account_tokens ADD COLUMN recipient_email TEXT;
