CREATE TABLE kyc_verifications (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  date_of_birth TEXT NOT NULL,
  address TEXT NOT NULL,
  phone TEXT,
  purpose TEXT,
  id_type TEXT,
  id_number TEXT,
  id_front_url TEXT,
  id_back_url TEXT,
  verification_status TEXT NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending', 'verified', 'rejected')),
  rejection_reason TEXT,
  verified_at TEXT,
  verified_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE INDEX kyc_verifications_status ON kyc_verifications(verification_status);

CREATE TABLE abuse_flags (
  id TEXT PRIMARY KEY NOT NULL,
  subdomain_name TEXT NOT NULL,
  target_domain TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  score INTEGER NOT NULL DEFAULT 0 CHECK (score >= 0),
  signals TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(signals) AND json_type(signals) = 'array'),
  verdict TEXT NOT NULL CHECK (verdict IN ('allow','review_async','review_sync','block')),
  review_status TEXT NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending','approved','rejected')),
  reviewer_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  review_note TEXT,
  llm_verdict TEXT CHECK (llm_verdict IS NULL OR json_valid(llm_verdict)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  reviewed_at TEXT
) STRICT;

CREATE INDEX abuse_flags_review ON abuse_flags(review_status, score DESC, created_at DESC, id);
CREATE INDEX abuse_flags_rank ON abuse_flags(score DESC, created_at DESC, id);
CREATE INDEX abuse_flags_owner ON abuse_flags(user_id);
