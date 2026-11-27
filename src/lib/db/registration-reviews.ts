import type { AbuseResult, AbuseSignal } from "../abuse-detection";

export async function recordAbuseFlag(db: D1Database, flag: {
  userId: string;
  name: string;
  domain: string;
  score: number;
  signals: AbuseSignal[];
  verdict: AbuseResult["verdict"];
  llmVerdict?: unknown;
}) {
  const id = crypto.randomUUID();
  await db.prepare(`
    INSERT INTO abuse_flags (id, subdomain_name, target_domain, user_id, score, signals, verdict, llm_verdict)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(id, flag.name, flag.domain, flag.userId, flag.score, JSON.stringify(flag.signals), flag.verdict,
    flag.llmVerdict == null ? null : JSON.stringify(flag.llmVerdict)).run();
  return id;
}
