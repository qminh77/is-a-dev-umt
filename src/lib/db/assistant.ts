type KnowledgeChunk = { id: string; chunk_text: string; metadata: Record<string, unknown> };
const ignoredWords = new Set(["and", "can", "could", "for", "how", "the", "that", "this", "what", "which", "with", "you", "your"]);

export function knowledgeTerms(query: string) {
  const terms = query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return Array.from(new Set(terms.filter((term) => term.length > 1 && term.length <= 64 && !ignoredWords.has(term)))).slice(0, 10);
}

export async function replaceKnowledge(db: D1Database, chunks: KnowledgeChunk[]) {
  const statements = [db.prepare("DELETE FROM knowledge_index"), db.prepare("DELETE FROM knowledge_chunks")];
  if (chunks.length) {
    const payload = JSON.stringify(chunks);
    statements.push(
      db.prepare(`INSERT INTO knowledge_chunks(id, chunk_text, metadata)
        SELECT json_extract(value, '$.id'), json_extract(value, '$.chunk_text'), json_extract(value, '$.metadata')
        FROM json_each(?)`).bind(payload),
      db.prepare(`INSERT INTO knowledge_index(id, chunk_text, source)
        SELECT id, chunk_text, replace(coalesce(json_extract(metadata, '$.source'), ''), '_', ' ') FROM knowledge_chunks`),
    );
  }
  await db.batch(statements);
  return chunks.length;
}

export async function searchAssistantKnowledge(db: D1Database, query: string, limit = 5) {
  const terms = knowledgeTerms(query).map((term) => `"${term}"*`);
  if (!terms.length) return [];
  const search = (joined: string) => db.prepare(`
    SELECT k.id, k.chunk_text, k.metadata FROM knowledge_index
    JOIN knowledge_chunks k ON k.id = knowledge_index.id
    WHERE knowledge_index MATCH ? ORDER BY bm25(knowledge_index, 0.0, 1.0, 2.0), k.id LIMIT ?
  `).bind(joined, limit).all<{ id: string; chunk_text: string; metadata: string }>();
  let { results } = await search(terms.join(" AND "));
  if (!results.length && terms.length > 1) ({ results } = await search(terms.join(" OR ")));
  return results.map((row) => ({ ...row, metadata: JSON.parse(row.metadata) as Record<string, unknown> }));
}

export async function listConversations(db: D1Database, userId: string, limit: number, offset: number) {
  const [list, total] = await db.batch<Record<string, unknown>>([
    db.prepare("SELECT * FROM conversations WHERE user_id = ? ORDER BY updated_at DESC, id LIMIT ? OFFSET ?")
      .bind(userId, limit, offset),
    db.prepare("SELECT count(*) AS count FROM conversations WHERE user_id = ?").bind(userId),
  ]);
  return { conversations: list.results, total: Number(total.results[0]?.count ?? 0) };
}

export function createConversation(db: D1Database, userId: string, title: string, domain: string | null) {
  return db.prepare("INSERT INTO conversations(id, user_id, title, domain_context) VALUES (?, ?, ?, ?) RETURNING *")
    .bind(crypto.randomUUID(), userId, title, domain).first();
}

export async function readConversation(db: D1Database, userId: string, id: string, limit: number, offset: number) {
  const [current, messages] = await db.batch<Record<string, unknown>>([
    db.prepare("SELECT * FROM conversations WHERE id = ? AND user_id = ?").bind(id, userId),
    db.prepare(`
      SELECT m.* FROM conversations c JOIN messages m ON m.conversation_id = c.id
      WHERE c.id = ? AND c.user_id = ? ORDER BY m.created_at, m.id LIMIT ? OFFSET ?
    `).bind(id, userId, limit, offset),
  ]);
  const conversation = current.results[0];
  if (!conversation) return null;
  const rows = messages.results.map(({ tool_args, metadata, ...message }) => ({
    ...message, tool_args: tool_args == null ? null : JSON.parse(String(tool_args)),
    metadata: metadata == null ? null : JSON.parse(String(metadata)),
  }));
  return { conversation, messages: rows };
}

export function renameConversation(db: D1Database, userId: string, id: string, title: string) {
  return db.prepare(`UPDATE conversations SET title = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE id = ? AND user_id = ? RETURNING *`).bind(title, id, userId).first();
}

export function deleteConversation(db: D1Database, userId: string, id: string) {
  return db.prepare("DELETE FROM conversations WHERE id = ? AND user_id = ? RETURNING id").bind(id, userId).first();
}
