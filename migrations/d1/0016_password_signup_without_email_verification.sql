UPDATE users
SET requires_email_verification = 0,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE role = 'USER'
  AND password IS NOT NULL AND password <> ''
  AND requires_email_verification = 1
  AND email_verified IS NULL;
