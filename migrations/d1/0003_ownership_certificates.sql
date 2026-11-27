CREATE TABLE ownership_certificates (
  cert_id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  subdomain_id TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  size_bytes INTEGER NOT NULL CHECK (size_bytes BETWEEN 5 AND 262144),
  payload TEXT NOT NULL CHECK (json_valid(payload)),
  signature TEXT NOT NULL CHECK (length(signature) = 64),
  state TEXT NOT NULL DEFAULT 'PENDING' CHECK (state IN ('PENDING', 'READY')),
  created_at INTEGER NOT NULL
) STRICT;

CREATE INDEX ownership_certificates_owner
  ON ownership_certificates(user_id, subdomain_id, created_at DESC);
CREATE INDEX ownership_certificates_pending
  ON ownership_certificates(created_at) WHERE state = 'PENDING';
