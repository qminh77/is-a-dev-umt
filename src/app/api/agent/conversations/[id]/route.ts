import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getD1 } from "@/lib/db";
import { deleteConversation, readConversation, renameConversation } from "@/lib/db/assistant";
import { getUserId } from "@/lib/get-user-id";

type Context = { params: Promise<{ id: string }> };
const missing = () => NextResponse.json({ error: "Conversation not found" }, { status: 404 });
const pagination = z.object({
  limit: z.coerce.number().int().min(1).max(1000).default(1000),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
});
const rename = z.object({ title: z.string().trim().min(1).max(100) });

export async function GET(req: NextRequest, { params }: Context) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const input = pagination.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!input.success) return NextResponse.json({ error: "Invalid pagination" }, { status: 400 });
  const data = await readConversation(getD1(), userId, (await params).id, input.data.limit, input.data.offset);
  return data ? NextResponse.json(data, { headers: { "Cache-Control": "no-store" } }) : missing();
}

export async function PATCH(req: NextRequest, { params }: Context) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const input = rename.safeParse(await req.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: "Invalid title" }, { status: 400 });
  const conversation = await renameConversation(getD1(), userId, (await params).id, input.data.title);
  return conversation ? NextResponse.json({ conversation }) : missing();
}

export async function DELETE(req: NextRequest, { params }: Context) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const deleted = await deleteConversation(getD1(), userId, (await params).id);
  return deleted ? NextResponse.json({ success: true }) : missing();
}
