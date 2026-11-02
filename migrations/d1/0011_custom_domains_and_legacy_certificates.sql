CREATE TABLE custom_domains (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  domain TEXT COLLATE NOCASE NOT NULL,
  subdomain_id TEXT REFERENCES subdomains(id) ON DELETE SET NULL,
  verification_token TEXT NOT NULL,
  verification_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (verification_status IN ('PENDING', 'VERIFIED', 'FAILED')),
  ssl_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (ssl_status IN ('PENDING', 'ACTIVE', 'FAILED')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (user_id, domain)
) STRICT;

CREATE UNIQUE INDEX custom_domains_verified ON custom_domains(domain) WHERE verification_status = 'VERIFIED';
CREATE INDEX custom_domains_owner_created ON custom_domains(user_id, created_at DESC, id);
CREATE INDEX custom_domains_subdomain ON custom_domains(subdomain_id) WHERE subdomain_id IS NOT NULL;

CREATE TABLE legacy_certificates (
  id TEXT PRIMARY KEY NOT NULL,
  cert_id TEXT NOT NULL UNIQUE,
  owner_name TEXT NOT NULL,
  owner_email TEXT,
  subdomain_id TEXT NOT NULL REFERENCES subdomains(id) ON DELETE CASCADE,
  subdomain_name TEXT NOT NULL,
  domain TEXT NOT NULL,
  full_domain TEXT NOT NULL,
  target TEXT,
  status TEXT NOT NULL,
  dns_mode TEXT NOT NULL,
  signature TEXT NOT NULL,
  issued_at TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;

CREATE INDEX legacy_certificates_subdomain ON legacy_certificates(subdomain_id);
