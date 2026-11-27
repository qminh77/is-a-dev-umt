import { NextResponse } from "next/server";
import { getD1 } from "@/lib/db";
import { requireAdmin } from "@/lib/admin-auth-guard";

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;

  const { id } = await params;
  const result = await getD1().prepare("DELETE FROM reserved_names WHERE id = ?").bind(id).run();
  return result.meta.changes === 1
    ? NextResponse.json({ success: true })
    : NextResponse.json({ error: "Reserved name not found" }, { status: 404 });
}
