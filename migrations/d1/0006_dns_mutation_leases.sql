CREATE TABLE dns_mutation_leases (
  subdomain_id TEXT PRIMARY KEY NOT NULL REFERENCES subdomains(id) ON DELETE CASCADE,
  token TEXT NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;

CREATE INDEX dns_mutation_leases_expiration ON dns_mutation_leases(expires_at);

CREATE TABLE dns_record_updates (
  record_id TEXT PRIMARY KEY NOT NULL REFERENCES dns_records(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  ttl INTEGER NOT NULL CHECK (ttl > 0),
  proxied INTEGER NOT NULL CHECK (proxied IN (0, 1)),
  priority INTEGER CHECK (priority BETWEEN 0 AND 65535)
) STRICT;
