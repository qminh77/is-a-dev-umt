CREATE TABLE contact_messages (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'UNREAD' CHECK (status IN ('UNREAD', 'READ', 'RESOLVED')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE INDEX contact_messages_created ON contact_messages(created_at DESC, id);
CREATE INDEX contact_messages_status ON contact_messages(status, created_at DESC, id);
CREATE INDEX contact_messages_sender ON contact_messages(user_id);

CREATE TABLE reports (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'ISSUE',
  subject TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED')),
  priority TEXT NOT NULL DEFAULT 'MEDIUM' CHECK (priority IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE INDEX reports_owner ON reports(user_id, created_at DESC, id);
CREATE INDEX reports_created ON reports(created_at DESC, id);
CREATE INDEX reports_status ON reports(status, created_at DESC, id);

CREATE TABLE user_agreements (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  agreement_type TEXT NOT NULL CHECK (agreement_type IN (
    'terms_of_service', 'privacy_policy', 'aup', 'dmca', 'refunds', 'cookies', 'disclaimer'
  )),
  accepted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ip_address TEXT,
  user_agent TEXT
) STRICT;

CREATE INDEX user_agreements_owner_type ON user_agreements(user_id, agreement_type, accepted_at DESC, id);
CREATE INDEX user_agreements_owner_time ON user_agreements(user_id, accepted_at DESC, id);

CREATE TABLE user_notification_preferences (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  notify_by_sms INTEGER NOT NULL DEFAULT 0 CHECK (notify_by_sms IN (0, 1)),
  notify_on_subdomain_created INTEGER NOT NULL DEFAULT 1 CHECK (notify_on_subdomain_created IN (0, 1)),
  notify_on_dns_created INTEGER NOT NULL DEFAULT 1 CHECK (notify_on_dns_created IN (0, 1)),
  notify_on_dns_updated INTEGER NOT NULL DEFAULT 1 CHECK (notify_on_dns_updated IN (0, 1)),
  notify_on_subdomain_down INTEGER NOT NULL DEFAULT 1 CHECK (notify_on_subdomain_down IN (0, 1)),
  notify_on_account_banned INTEGER NOT NULL DEFAULT 1 CHECK (notify_on_account_banned IN (0, 1)),
  notify_on_plan_changed INTEGER NOT NULL DEFAULT 1 CHECK (notify_on_plan_changed IN (0, 1)),
  notify_on_report_status INTEGER NOT NULL DEFAULT 1 CHECK (notify_on_report_status IN (0, 1)),
  notify_on_api_key_created INTEGER NOT NULL DEFAULT 1 CHECK (notify_on_api_key_created IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
