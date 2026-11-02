CREATE TABLE subdomain_dns_changes (
  subdomain_id TEXT PRIMARY KEY NOT NULL REFERENCES subdomains(id) ON DELETE CASCADE,
  request TEXT NOT NULL,
  plan TEXT NOT NULL CHECK (json_valid(plan))
) STRICT;

CREATE TABLE dns_deletion_receipts (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('DOMAIN', 'RECORD')),
  resource_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, kind, resource_id)
) STRICT;

CREATE INDEX dns_deletion_receipts_expiration ON dns_deletion_receipts(expires_at);

CREATE INDEX subdomains_provider ON subdomains(cloudflare_id) WHERE cloudflare_id IS NOT NULL;
