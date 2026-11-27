import { NextResponse } from "next/server";
import { getD1 } from "@/lib/db";
import { requireAdmin } from "@/lib/admin-auth-guard";

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;

  const { results } = await getD1().prepare(`
    SELECT u.id, u.name, u.email, u.role, u.plan, u.is_banned AS isBanned, u.created_at AS createdAt,
      (SELECT count(*) FROM subdomains s WHERE s.user_id = u.id) AS subdomains
    FROM users u ORDER BY created_at DESC, id
  `).all<{ id: string; name: string | null; email: string; role: string; plan: string; isBanned: number; createdAt: string; subdomains: number }>();

  return NextResponse.json(results.map(({ isBanned, subdomains, ...user }) => ({
    ...user, isBanned: Boolean(isBanned), _count: { subdomains },
  })), { headers: { "Cache-Control": "no-store" } });
}
