import { NextResponse } from "next/server";
import { z } from "zod";
import { getD1 } from "@/lib/db";
import { notify } from "@/lib/notifications";
import { requireAdmin } from "@/lib/admin-auth-guard";
import { logActivity } from "@/lib/activity";

const patchUser = z.strictObject({
  banned: z.boolean().optional(),
  role: z.enum(["USER", "ADMIN"]).optional(),
  plan: z.enum(["BRONZE", "SILVER", "GOLD"]).optional(),
}).refine((patch) => Object.keys(patch).length > 0);

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;

  const { id } = await params;
  const body = patchUser.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "No valid fields to update" }, { status: 400 });
  const { banned, role, plan } = body.data;
  if ((role !== undefined && auth.role !== "SUPER_ADMIN") || (auth.userId === id && (banned || role))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const db = getD1();
  const user = await db.prepare(`
    UPDATE users SET is_banned = COALESCE(?1, is_banned), role = COALESCE(?2, role), plan = COALESCE(?3, plan),
      session_version = session_version + CASE WHEN ?1 = 1 AND is_banned = 0 THEN 1 ELSE 0 END, updated_at = ?4
    WHERE id = ?5 AND role <> 'SUPER_ADMIN'
      AND EXISTS (
        SELECT 1 FROM users admin WHERE admin.id = ?6 AND admin.is_active = 1 AND admin.is_banned = 0
          AND (admin.role = 'SUPER_ADMIN' OR (admin.role = 'ADMIN' AND users.role = 'USER' AND ?2 IS NULL))
      )
    RETURNING id, name, email, role, plan, is_banned, created_at
  `).bind(banned === undefined ? null : Number(banned), role ?? null, plan ?? null, new Date().toISOString(), id, auth.userId)
    .first<{ id: string; name: string | null; email: string; role: string; plan: string; is_banned: number; created_at: string }>();
  if (!user) return NextResponse.json({ error: "Account unavailable" }, { status: 404 });

  await logActivity({ userId: auth.userId, type: "SECURITY_EVENT", description: "Admin updated an account", metadata: { targetId: id, ...body.data } });
  if (banned) await notify(id, "account_banned", {}).catch(() => undefined);
  const count = await db.prepare("SELECT count(*) AS count FROM subdomains WHERE user_id = ?").bind(id).first<number>("count");
  const { is_banned, created_at, ...details } = user;
  return NextResponse.json({ ...details, isBanned: Boolean(is_banned), createdAt: created_at, _count: { subdomains: count ?? 0 } });
}
