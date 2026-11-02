CREATE TABLE uptime_monitors (
  id TEXT PRIMARY KEY NOT NULL,
  subdomain_id TEXT NOT NULL REFERENCES subdomains(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  url TEXT NOT NULL,
  check_interval INTEGER NOT NULL DEFAULT 5 CHECK (check_interval BETWEEN 1 AND 1440),
  timeout INTEGER NOT NULL DEFAULT 30 CHECK (timeout BETWEEN 1 AND 120),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  last_status TEXT CHECK (last_status IN ('UP', 'DOWN', 'UNKNOWN')),
  last_checked_at TEXT,
  uptime_percentage REAL NOT NULL DEFAULT 100 CHECK (uptime_percentage BETWEEN 0 AND 100),
  check_token TEXT,
  check_until INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE INDEX uptime_monitors_subdomain ON uptime_monitors(subdomain_id, created_at DESC, id);
CREATE INDEX uptime_monitors_created ON uptime_monitors(created_at DESC, id);

CREATE TABLE uptime_checks (
  id TEXT PRIMARY KEY NOT NULL,
  monitor_id TEXT NOT NULL REFERENCES uptime_monitors(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('UP', 'DOWN')),
  status_code INTEGER,
  response_time_ms INTEGER,
  error_message TEXT,
  checked_at TEXT NOT NULL
) STRICT;

CREATE INDEX uptime_checks_recent ON uptime_checks(monitor_id, checked_at DESC, id, status);
