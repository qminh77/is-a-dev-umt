import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logActivity } from "@/lib/activity";
import { requireAdmin } from "@/lib/admin-auth-guard";
import { getD1 } from "@/lib/db";

const filters = z.object({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(["pending", "approved", "rejected", "all"]).default("pending"),
  search: z.string().trim().toLowerCase().max(253).default(""),
});
const review = z.object({
  id: z.string().min(1).max(128),
  reviewStatus: z.enum(["approved", "rejected"]),
  reviewNote: z.string().max(4000).nullish(),
});

export async function GET(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;

  const input = filters.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!input.success) return NextResponse.json({ error: "Invalid filters" }, { status: 400 });
  const { page, limit, status, search } = input.data;
  const db = getD1();
  const statusFilter = status === "all" ? "" : "a.review_status = ? AND ";
  const params = status === "all" ? [search, search, search] : [status, search, search, search];
  const where = `WHERE ${statusFilter}(? = '' OR instr(lower(a.subdomain_name), ?) > 0 OR instr(lower(a.target_domain), ?) > 0)`;
  const [listed, count] = await db.batch<Record<string, unknown>>([
    db.prepare(`SELECT a.*, u.name AS owner_name, u.email AS owner_email
      FROM abuse_flags a JOIN users u ON u.id = a.user_id ${where}
      ORDER BY a.score DESC, a.created_at DESC, a.id LIMIT ? OFFSET ?`).bind(...params, limit, (page - 1) * limit),
    db.prepare(`SELECT count(*) AS count FROM abuse_flags a ${where}`).bind(...params),
  ]);
  const total = Number(count.results[0]?.count ?? 0);
  const flags = listed.results.map(({ created_at, owner_name, owner_email, signals, llm_verdict, ...row }) => ({
    ...row, createdAt: created_at, user: { name: owner_name, email: owner_email },
    signals: JSON.parse(String(signals)), llm_verdict: llm_verdict == null ? null : JSON.parse(String(llm_verdict)),
  }));
  return NextResponse.json({ flags, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;

  const input = review.safeParse(await req.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: "Invalid review" }, { status: 400 });
  const { id, reviewStatus, reviewNote } = input.data;
  const found = await getD1().prepare(`
    UPDATE abuse_flags SET review_status = ?, reviewer_id = ?, review_note = ?,
      reviewed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE id = ? RETURNING id
  `).bind(reviewStatus, auth.userId, reviewNote ?? null, id).first();
  if (!found) return NextResponse.json({ error: "Abuse flag not found" }, { status: 404 });

  await logActivity({
    userId: auth.userId, event: "SECURITY_EVENT",
    description: `Abuse flag ${reviewStatus}: ${id}`, metadata: { abuseFlagId: id, reviewStatus, reviewNote },
  });
  return NextResponse.json({ ok: true });
}
