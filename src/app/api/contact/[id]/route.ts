import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth-guard";
import { getD1 } from "@/lib/db";
import { contactStatus, setContactStatus } from "@/lib/db/support";
import { camelCaseKeys } from "@/lib/transform";

const statusChange = z.object({ status: contactStatus });

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;
  const input = statusChange.safeParse(await req.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: "Invalid status" }, { status: 400 });

  const updated = await setContactStatus(getD1(), (await params).id, input.data.status);
  if (!updated) return NextResponse.json({ error: "Contact message not found" }, { status: 404 });
  return NextResponse.json({ message: camelCaseKeys(updated) });
}
