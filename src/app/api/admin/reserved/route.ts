import { NextRequest, NextResponse } from "next/server";
import { getD1 } from "@/lib/db";
import { requireAdmin } from "@/lib/admin-auth-guard";
import { isValidSubdomain } from "@/lib/utils";
import { z } from "zod";

const createName = z.object({ name: z.string().trim().toLowerCase().refine(isValidSubdomain) });

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;

  const { results } = await getD1().prepare("SELECT id, name FROM reserved_names ORDER BY name").all();
  return NextResponse.json(results);
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;

  const body = createName.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "A valid subdomain name is required" }, { status: 400 });

  const added = await getD1().prepare(`
    INSERT INTO reserved_names (id, name) VALUES (?, ?)
    ON CONFLICT (name) DO NOTHING RETURNING id, name
  `).bind(crypto.randomUUID(), body.data.name).first();

  return added
    ? NextResponse.json(added, { status: 201 })
    : NextResponse.json({ error: "This name is already reserved" }, { status: 409 });
}
