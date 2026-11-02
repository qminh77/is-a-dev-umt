import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getD1 } from "@/lib/db";
import { getUserId } from "@/lib/get-user-id";

const kycRequest = z.object({
  fullName: z.string().trim().min(1).max(200),
  dateOfBirth: z.iso.date(),
  address: z.string().trim().min(1).max(1000),
  phone: z.string().trim().min(1).max(48),
  purpose: z.string().trim().min(1).max(2000),
});

const fields = `id, user_id, full_name, date_of_birth, address, phone, purpose,
  verification_status, rejection_reason, verified_at, created_at, updated_at`;

export async function POST(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = kycRequest.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json({ error: "Invalid name, date of birth, address, phone, or purpose" }, { status: 400 });
  }

  const db = getD1();
  const { fullName, dateOfBirth, address, phone, purpose } = body.data;
  const id = crypto.randomUUID();
  const verification = await db.prepare(`
    INSERT INTO kyc_verifications (id, user_id, full_name, date_of_birth, address, phone, purpose)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (user_id) DO UPDATE SET
      full_name = excluded.full_name, date_of_birth = excluded.date_of_birth,
      address = excluded.address, phone = excluded.phone, purpose = excluded.purpose,
      verification_status = 'pending', rejection_reason = NULL, verified_at = NULL, verified_by = NULL,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE kyc_verifications.verification_status <> 'verified'
    RETURNING ${fields}
  `).bind(id, userId, fullName, dateOfBirth, address, phone, purpose).first<{ id: string }>();
  if (!verification) return NextResponse.json({ error: "KYC has already been verified" }, { status: 409 });

  return NextResponse.json({ verification }, {
    status: verification.id === id ? 201 : 200,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function GET(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const verification = await getD1().prepare(`SELECT ${fields} FROM kyc_verifications WHERE user_id = ?`)
    .bind(userId).first();
  return NextResponse.json({ verification }, { headers: { "Cache-Control": "no-store" } });
}
