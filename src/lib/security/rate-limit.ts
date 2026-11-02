export async function takeRateLimit(
  database: D1Database,
  key: string,
  maxHits: number,
  windowSeconds: number,
  now = Math.floor(Date.now() / 1000),
) {
  const row = await database
    .prepare(`
      INSERT INTO rate_limits (key, expires_at, hits) VALUES (?1, ?2 + ?3, 1)
      ON CONFLICT (key) DO UPDATE SET
        expires_at = CASE WHEN expires_at <= ?2 THEN excluded.expires_at ELSE expires_at END,
        hits = CASE WHEN expires_at <= ?2 THEN 1 ELSE hits + 1 END
      WHERE expires_at <= ?2 OR hits < ?4
      RETURNING expires_at
    `)
    .bind(key, now, windowSeconds, maxHits)
    .first<{ expires_at: number }>();

  return row !== null;
}

export async function hashKey(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
