import { NextResponse } from "next/server";
import { and, eq, exists, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/lib/db";
import { rootDomains } from "@/lib/db/root-domains";
import { requireAdmin } from "@/lib/admin-auth-guard";

const updateRootDomain = z.object({
  isActive: z.boolean().optional(),
  isDefault: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(2_000_000_000).optional(),
}).refine((data) => Object.keys(data).length > 0);

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;

  const { id } = await params;
  try {
    const database = getDatabase();
    const current = await database.select({ domain: rootDomains.domain }).from(rootDomains)
      .where(eq(rootDomains.id, id)).get();
    if (!current) return NextResponse.json({ error: "Root domain not found" }, { status: 404 });

    const [deleted] = await database.delete(rootDomains).where(eq(rootDomains.id, id)).returning({ id: rootDomains.id });
    return deleted
      ? NextResponse.json({ success: true })
      : NextResponse.json({ error: "Root domain not found" }, { status: 404 });
  } catch (error) {
    if (error instanceof Error && /FOREIGN KEY constraint failed/i.test(String(error.cause))) {
      return NextResponse.json({ error: "Root domain has registrations" }, { status: 409 });
    }
    return NextResponse.json({ error: "Failed to delete root domain" }, { status: 500 });
  }
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;

  const { id } = await params;
  const body = updateRootDomain.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Invalid root domain changes" }, { status: 400 });

  try {
    const database = getDatabase();
    const update = database.update(rootDomains).set(body.data)
      .where(eq(rootDomains.id, id)).returning();
    const targetExists = database.select({ one: sql`1` }).from(rootDomains).where(eq(rootDomains.id, id));
    const [updated] = body.data.isDefault
      ? (await database.batch([
        database.update(rootDomains).set({ isDefault: false }).where(and(
          eq(rootDomains.isDefault, true), ne(rootDomains.id, id), exists(targetExists),
        )),
        update,
      ]))[1]
      : await update;
    return updated
      ? NextResponse.json(updated)
      : NextResponse.json({ error: "Root domain not found" }, { status: 404 });
  } catch {
    return NextResponse.json({ error: "Failed to update root domain" }, { status: 500 });
  }
}
