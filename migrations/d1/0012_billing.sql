CREATE TABLE plan_configs (
  id TEXT PRIMARY KEY NOT NULL,
  plan_id TEXT NOT NULL UNIQUE CHECK (plan_id IN ('BRONZE', 'SILVER', 'GOLD')),
  name TEXT,
  description TEXT,
  price_minor INTEGER CHECK (price_minor >= 0),
  features TEXT CHECK (features IS NULL OR (json_valid(features) AND json_type(features) = 'array')),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TABLE subscriptions (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan TEXT NOT NULL CHECK (plan IN ('BRONZE', 'SILVER', 'GOLD')),
  order_id TEXT NOT NULL UNIQUE,
  order_amount_minor INTEGER NOT NULL CHECK (order_amount_minor >= 0),
  payment_session_id TEXT,
  paid_amount_minor INTEGER CHECK (paid_amount_minor >= 0),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACTIVE', 'FAILED', 'CANCELLED', 'EXPIRED')),
  payment_mode TEXT CHECK (payment_mode IN ('test', 'prod')),
  payment_id TEXT,
  paid_at TEXT,
  expires_at TEXT,
  checkout_expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (payment_id IS NULL OR (payment_mode IS NOT NULL AND paid_at IS NOT NULL AND paid_amount_minor IS NOT NULL))
) STRICT;

CREATE UNIQUE INDEX subscriptions_payment_id ON subscriptions(payment_mode, payment_id) WHERE payment_id IS NOT NULL;
CREATE INDEX subscriptions_owner_created ON subscriptions(user_id, created_at DESC, id);
CREATE INDEX subscriptions_created ON subscriptions(created_at DESC, id);
CREATE INDEX subscriptions_status ON subscriptions(status, created_at DESC, id);
CREATE INDEX subscriptions_active ON subscriptions(user_id, expires_at) WHERE status = 'ACTIVE';
CREATE INDEX subscriptions_pending ON subscriptions(user_id, plan, payment_mode, checkout_expires_at) WHERE status = 'PENDING';
