import { NextResponse } from "next/server";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/lib/db";
import { listRootDomains, rootDomains } from "@/lib/db/root-domains";
import { brand } from "@/lib/brand";
import { requireAdmin } from "@/lib/admin-auth-guard";

const newRootDomain = z.object({
  domain: z.string().trim().toLowerCase().max(253)
    .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/),
  cloudflareZoneId: z.string().trim().optional(),
  active: z.boolean().default(true),
  default: z.boolean().default(false),
  sortOrder: z.number().int().min(0).max(2_000_000_000).optional(),
});

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;
  try {
    return NextResponse.json(await listRootDomains());
  } catch {
    return NextResponse.json({ error: "Failed to list root domains" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;

  const body = newRootDomain.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Invalid root domain data" }, { status: 400 });
  const data = body.data;
  const zoneId = data.cloudflareZoneId || (data.domain === brand.domain ? process.env.CLOUDFLARE_ZONE_ID : "");
  if (!zoneId || !/^[a-f0-9]{32}$/i.test(zoneId)) {
    return NextResponse.json({ error: "A valid Cloudflare zone ID is required" }, { status: 400 });
  }

  try {
    const database = getDatabase();
    const insert = database.insert(rootDomains).values({
      id: crypto.randomUUID(),
      domain: data.domain,
      zoneId,
      isActive: data.active,
      isDefault: data.default,
      sortOrder: data.sortOrder ?? sql`(SELECT COALESCE(MAX(sort_order), 0) + 1000 FROM root_domains)`,
    }).returning();

    const [created] = data.default
      ? (await database.batch([
        database.update(rootDomains).set({ isDefault: false }).where(eq(rootDomains.isDefault, true)),
        insert,
      ]))[1]
      : await insert;
    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    if (error instanceof Error && /UNIQUE constraint failed/i.test(String(error.cause))) {
      return NextResponse.json({ error: "Root domain already exists" }, { status: 409 });
    }
    return NextResponse.json({ error: "Failed to create root domain" }, { status: 500 });
  }
}
