import { requestIp } from "@/lib/security/request-ip";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getD1 } from "@/lib/db";
import { getUserId } from "@/lib/get-user-id";

const agreements = z.object({
  agreementType: z.enum(["terms_of_service", "privacy_policy", "aup", "dmca", "refunds", "cookies", "disclaimer"]),
});

export async function POST(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const input = agreements.safeParse(await req.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: "Invalid agreement type" }, { status: 400 });

  const agreement = await getD1().prepare(`
    INSERT INTO user_agreements (id, user_id, agreement_type, ip_address, user_agent)
    SELECT ?1, ?2, ?3, ?4, ?5
    WHERE NOT EXISTS (SELECT 1 FROM user_agreements WHERE user_id = ?2 AND agreement_type = ?3)
    RETURNING *
  `).bind(crypto.randomUUID(), userId, input.data.agreementType, requestIp(req),
    req.headers.get("user-agent")).first();
  if (!agreement) return NextResponse.json({ error: "Agreement already accepted" }, { status: 409 });
  return NextResponse.json({ agreement }, { status: 201 });
}

export async function GET(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { results } = await getD1().prepare(`
    SELECT * FROM user_agreements WHERE user_id = ? ORDER BY accepted_at DESC, id
  `).bind(userId).all();
  return NextResponse.json({ agreements: results }, { headers: { "Cache-Control": "no-store" } });
}
