import { createHash, randomBytes } from "node:crypto";

type TokenPurpose = "verify-email" | "reset-password";
type AccountState = { id: string; is_active: number; is_banned: number };

export function secretDigest(secret: string) {
  return createHash("sha256").update(secret).digest("hex");
}

export function createPasswordAccount(db: D1Database, account: { email: string; name: string; password: string }) {
  return db.prepare(`
    INSERT INTO users (id, email, name, password, requires_email_verification)
    VALUES (?, ?, ?, ?, 1)
    ON CONFLICT (email) DO NOTHING
    RETURNING id, email, name
  `).bind(crypto.randomUUID(), account.email, account.name, account.password)
    .first<{ id: string; email: string; name: string }>();
}

export async function getOrCreatePhoneAccount(db: D1Database, phone: string, email: string, allowCreate: boolean) {
  const existing = await db.prepare("SELECT id, is_active, is_banned FROM users WHERE phone = ?")
    .bind(phone).first<AccountState>();
  if (existing || !allowCreate) return existing;
  const [, result] = await db.batch<AccountState>([
    db.prepare(`
      INSERT INTO users (id, email, name, phone)
      VALUES (?, ?, ?, ?) ON CONFLICT (phone) DO NOTHING
    `).bind(crypto.randomUUID(), email, phone, phone),
    db.prepare("SELECT id, is_active, is_banned FROM users WHERE phone = ?").bind(phone),
  ]);
  return result.results[0];
}

export async function getOrLinkOAuthAccount(db: D1Database, account: {
  provider: "github" | "google";
  providerAccountId: string;
  verifiedEmail: string;
  name: string | null;
  image: string | null;
  allowCreate: boolean;
}) {
  const { provider, providerAccountId, verifiedEmail, name, image } = account;
  const [, , identity] = await db.batch<AccountState>([
    db.prepare(`
      INSERT INTO users (id, email, name, image, email_verified)
      SELECT ?1, ?2, ?3, ?4, ?5
      WHERE ?8 = 1 AND NOT EXISTS (
        SELECT 1 FROM oauth_accounts WHERE provider = ?6 AND provider_account_id = ?7
      ) ON CONFLICT (email) DO NOTHING
    `).bind(crypto.randomUUID(), verifiedEmail, name, image, new Date().toISOString(), provider, providerAccountId,
      Number(account.allowCreate)),
    db.prepare(`
      INSERT INTO oauth_accounts (provider, provider_account_id, user_id)
      SELECT ?1, ?2, id FROM users
      WHERE email = ?3 AND is_active = 1 AND is_banned = 0
        AND (email_verified IS NOT NULL OR ((password IS NULL OR password = '') AND phone IS NULL))
      ON CONFLICT (provider, provider_account_id) DO NOTHING
    `).bind(provider, providerAccountId, verifiedEmail),
    db.prepare(`
      SELECT u.id, u.is_active, u.is_banned FROM oauth_accounts a
      JOIN users u ON u.id = a.user_id WHERE a.provider = ? AND a.provider_account_id = ?
    `).bind(provider, providerAccountId),
  ]);
  return identity.results[0];
}

export function getOAuthUserId(db: D1Database, provider: string, providerAccountId: string) {
  return db.prepare("SELECT user_id FROM oauth_accounts WHERE provider = ? AND provider_account_id = ?")
    .bind(provider, providerAccountId).first<{ user_id: string }>();
}

export async function issueAccountToken(
  db: D1Database, user: { id: string; email: string }, purpose: TokenPurpose, now = Math.floor(Date.now() / 1000),
) {
  const token = randomBytes(32).toString("hex");
  const lifetime = purpose === "reset-password" ? 3600 : 86400;
  await db.prepare(`
    INSERT INTO account_tokens (token_hash, user_id, purpose, expires_at, created_at, recipient_email)
    VALUES (?, ?, ?, ?, ?, ?)
  `).bind(secretDigest(token), user.id, purpose, now + lifetime, now, user.email).run();
  return token;
}

const eligibleAccount = `
  SELECT u.id FROM account_tokens t JOIN users u ON u.id = t.user_id
  WHERE t.token_hash = ?1 AND t.purpose = ?2 AND t.used_at IS NULL AND t.expires_at > ?3
    AND (u.email = t.recipient_email OR (t.purpose = 'verify-email' AND u.pending_email = t.recipient_email))
    AND u.is_active = 1 AND u.is_banned = 0
`;

export async function hasAccountToken(
  db: D1Database, token: string, purpose: TokenPurpose, now = Math.floor(Date.now() / 1000),
) {
  return Boolean(await db.prepare(eligibleAccount).bind(secretDigest(token), purpose, now).first());
}

export async function redeemAccountToken(
  db: D1Database,
  token: string,
  operation: { purpose: "verify-email" } | { purpose: "reset-password"; password: string },
  now = Math.floor(Date.now() / 1000),
) {
  const digest = secretDigest(token);
  const timestamp = new Date(now * 1000).toISOString();
  const verifyEmail = "email_verified = COALESCE(email_verified, ?4), requires_email_verification = 0, updated_at = ?4";
  const mutation = operation.purpose === "reset-password"
    ? db.prepare(`
        UPDATE users SET ${verifyEmail}, password = ?5, session_version = session_version + 1
        WHERE id IN (${eligibleAccount})
      `).bind(digest, operation.purpose, now, timestamp, operation.password)
    : db.prepare(`
        UPDATE users SET ${verifyEmail},
          email = (SELECT recipient_email FROM account_tokens WHERE token_hash = ?1),
          pending_email = CASE WHEN pending_email = (SELECT recipient_email FROM account_tokens WHERE token_hash = ?1)
            THEN NULL ELSE pending_email END
        WHERE id IN (${eligibleAccount})
      `)
      .bind(digest, operation.purpose, now, timestamp);

  const [updated] = await db.batch([
    mutation,
    db.prepare(`
      UPDATE account_tokens SET used_at = ?3 WHERE purpose = ?2 AND used_at IS NULL
        AND user_id IN (${eligibleAccount})
    `).bind(digest, operation.purpose, now),
  ]);
  return updated.meta.changes === 1;
}
