CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  name TEXT,
  email_verified TEXT,
  image TEXT,
  password TEXT,
  phone TEXT UNIQUE,
  role TEXT NOT NULL DEFAULT 'USER' CHECK (role IN ('USER', 'ADMIN', 'SUPER_ADMIN')),
  plan TEXT NOT NULL DEFAULT 'BRONZE',
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  is_banned INTEGER NOT NULL DEFAULT 0 CHECK (is_banned IN (0, 1)),
  max_subdomains INTEGER NOT NULL DEFAULT 10 CHECK (max_subdomains >= 0),
  max_dns_records INTEGER NOT NULL DEFAULT 50 CHECK (max_dns_records >= 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE INDEX users_created_at ON users(created_at DESC, id);

CREATE TABLE oauth_accounts (
  provider TEXT NOT NULL,
  provider_account_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (provider, provider_account_id)
) STRICT;

CREATE INDEX oauth_accounts_user ON oauth_accounts(user_id);

CREATE TABLE account_tokens (
  token_hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('verify-email', 'reset-password')),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  used_at INTEGER
) STRICT;

CREATE INDEX account_tokens_user_purpose ON account_tokens(user_id, purpose, expires_at);
CREATE INDEX account_tokens_expiry ON account_tokens(expires_at);

CREATE TABLE root_domains (
  id TEXT PRIMARY KEY NOT NULL,
  domain TEXT NOT NULL COLLATE NOCASE UNIQUE,
  zone_id TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE UNIQUE INDEX root_domains_one_default ON root_domains(is_default) WHERE is_default = 1;
CREATE INDEX root_domains_available ON root_domains(is_active, sort_order, domain);

CREATE TABLE reserved_names (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE
) STRICT;

CREATE TABLE subdomains (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  domain TEXT NOT NULL COLLATE NOCASE REFERENCES root_domains(domain) ON DELETE RESTRICT,
  name TEXT NOT NULL COLLATE NOCASE CHECK (length(name) BETWEEN 1 AND 63),
  full_domain TEXT COLLATE NOCASE GENERATED ALWAYS AS (name || '.' || domain) STORED,
  target TEXT,
  type TEXT NOT NULL DEFAULT 'CNAME',
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('ACTIVE', 'SUSPENDED', 'PENDING', 'FAILED', 'INACTIVE')),
  proxied INTEGER NOT NULL DEFAULT 0 CHECK (proxied IN (0, 1)),
  cloudflare_id TEXT,
  ssl_status TEXT DEFAULT 'pending',
  dns_status TEXT DEFAULT 'pending',
  dns_mode TEXT NOT NULL DEFAULT 'STANDARD' CHECK (dns_mode IN ('STANDARD', 'DELEGATED')),
  is_favorite INTEGER NOT NULL DEFAULT 0 CHECK (is_favorite IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (domain, name),
  UNIQUE (full_domain)
) STRICT;

CREATE INDEX subdomains_owner_created ON subdomains(user_id, created_at DESC, id);
CREATE INDEX subdomains_created ON subdomains(created_at DESC, id);

CREATE TABLE dns_records (
  id TEXT PRIMARY KEY NOT NULL,
  subdomain_id TEXT NOT NULL REFERENCES subdomains(id) ON DELETE RESTRICT,
  type TEXT NOT NULL CHECK (type IN ('A', 'AAAA', 'CNAME', 'TXT', 'MX', 'SRV', 'CAA', 'NS')),
  name TEXT NOT NULL COLLATE NOCASE,
  content TEXT NOT NULL,
  ttl INTEGER NOT NULL DEFAULT 1 CHECK (ttl > 0),
  proxied INTEGER NOT NULL DEFAULT 0 CHECK (proxied IN (0, 1)),
  priority INTEGER CHECK (priority BETWEEN 0 AND 65535),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('ACTIVE', 'PENDING', 'FAILED')),
  cloudflare_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (subdomain_id, type, name, content)
) STRICT;

CREATE INDEX dns_records_subdomain_created ON dns_records(subdomain_id, created_at DESC, id);
CREATE INDEX dns_records_provider ON dns_records(cloudflare_id) WHERE cloudflare_id IS NOT NULL;

CREATE TABLE api_keys (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  key_prefix TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  expires_at TEXT,
  last_used TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE INDEX api_keys_user_created ON api_keys(user_id, created_at DESC, id);

CREATE TABLE api_key_scopes (
  api_key_id TEXT NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  PRIMARY KEY (api_key_id, scope)
) STRICT;

CREATE TABLE activities (
  id TEXT PRIMARY KEY NOT NULL,
  type TEXT NOT NULL,
  description TEXT NOT NULL,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  subdomain_id TEXT REFERENCES subdomains(id) ON DELETE SET NULL,
  ip TEXT,
  user_agent TEXT,
  metadata TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(metadata)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE INDEX activities_user_created ON activities(user_id, created_at DESC, id);
CREATE INDEX activities_subdomain_created ON activities(subdomain_id, created_at DESC, id);
CREATE INDEX activities_type_created ON activities(type, created_at DESC, id);
CREATE INDEX activities_created ON activities(created_at DESC, id);
