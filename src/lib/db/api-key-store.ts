import { secretDigest } from "./account-identity.ts";

type Scope = string;

type KeySettings = {
  name?: string;
  description?: string;
  expiresAt?: string | null;
  scopes?: Scope[];
};

function insertScopes(db: D1Database, keyId: string, userId: string, scopes: Scope[]) {
  return scopes.map((scope) => db.prepare(`
    INSERT INTO api_key_scopes (api_key_id, scope)
    SELECT id, ? FROM api_keys WHERE id = ? AND user_id = ?
  `).bind(scope, keyId, userId));
}

export async function createApiKey(db: D1Database, userId: string, key: string, limit: number, settings: KeySettings & { name: string }) {
  const id = crypto.randomUUID();
  const [result] = await db.batch([
    db.prepare(`
      INSERT INTO api_keys (id, user_id, name, key_hash, key_prefix, description, expires_at)
      SELECT ?, ?, ?, ?, ?, ?, ?
      WHERE (SELECT count(*) FROM api_keys WHERE user_id = ?) < ?
    `).bind(id, userId, settings.name, secretDigest(key), key.slice(0, 12), settings.description ?? "",
      settings.expiresAt ?? null, userId, limit),
    ...insertScopes(db, id, userId, settings.scopes ?? []),
  ]);
  return result.meta.changes === 1 ? id : null;
}

type KeySummary = {
  id: string;
  name: string;
  key: string;
  description: string;
  createdAt: string;
  expiresAt: string | null;
  lastUsed: string | null;
};

export async function listApiKeys(db: D1Database, userId: string) {
  const { results } = await db.prepare(`
    SELECT k.id, k.name, k.key_prefix || '...' AS key, k.description,
      k.created_at AS createdAt, k.expires_at AS expiresAt, k.last_used AS lastUsed,
      (SELECT json_group_array(scope ORDER BY scope) FROM api_key_scopes WHERE api_key_id = k.id) AS scope_json
    FROM api_keys k WHERE k.user_id = ? ORDER BY k.created_at DESC, k.id
  `).bind(userId).all<KeySummary & { scope_json: string }>();
  return results.map(({ scope_json, ...summary }) => ({ ...summary, scopes: JSON.parse(scope_json) as string[] }));
}

export async function updateApiKey(db: D1Database, userId: string, id: string, settings: KeySettings) {
  const statements = [
    db.prepare(`
      UPDATE api_keys SET name = COALESCE(?1, name), description = COALESCE(?2, description),
        expires_at = CASE WHEN ?3 THEN ?4 ELSE expires_at END
      WHERE id = ?5 AND user_id = ?6
    `).bind(settings.name ?? null, settings.description ?? null, Number(settings.expiresAt !== undefined),
      settings.expiresAt ?? null, id, userId),
  ];
  if (settings.scopes !== undefined) {
    statements.push(
      db.prepare(`
        DELETE FROM api_key_scopes WHERE api_key_id IN (SELECT id FROM api_keys WHERE id = ? AND user_id = ?)
      `).bind(id, userId),
      ...insertScopes(db, id, userId, settings.scopes),
    );
  }
  const [result] = await db.batch(statements);
  return result.meta.changes === 1;
}

export function deleteApiKey(db: D1Database, userId: string, id: string) {
  return db.prepare("DELETE FROM api_keys WHERE user_id = ? AND id = ? RETURNING name")
    .bind(userId, id).first<{ name: string }>();
}

export async function findApiKeyOwner(db: D1Database, key: string, scope?: string, now = new Date()) {
  if (!key || key.length > 256) return null;
  const timestamp = now.toISOString();
  const writeScope = scope?.endsWith(":read") ? scope.replace(/:read$/, ":write") : null;
  const row = await db.prepare(`
    SELECT k.id, k.user_id, k.last_used FROM api_keys k JOIN users u ON u.id = k.user_id
    WHERE k.key_hash = ?1 AND (k.expires_at IS NULL OR k.expires_at > ?2)
      AND u.is_active = 1 AND u.is_banned = 0
      AND (NOT EXISTS (SELECT 1 FROM api_key_scopes WHERE api_key_id = k.id)
        OR EXISTS (SELECT 1 FROM api_key_scopes WHERE api_key_id = k.id AND scope IN (?3, ?4)))
  `).bind(secretDigest(key), timestamp, scope ?? null, writeScope)
    .first<{ id: string; user_id: string; last_used: string | null }>();
  if (!row) return null;

  const cutoff = new Date(now.getTime() - 60_000).toISOString();
  if (!row.last_used || row.last_used < cutoff) {
    await db.prepare("UPDATE api_keys SET last_used = ? WHERE id = ? AND (last_used IS NULL OR last_used < ?)")
      .bind(timestamp, row.id, cutoff).run();
  }
  return row.user_id;
}

export async function countApiKeys(db: D1Database) {
  return (await db.prepare("SELECT count(*) AS count FROM api_keys").first<{ count: number }>())!;
}
