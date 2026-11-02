import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getD1 } from "@/lib/db";
import { createConversation, listConversations } from "@/lib/db/assistant";
import { getUserId } from "@/lib/get-user-id";

const pagination = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
});
const conversation = z.object({
  title: z.string().trim().max(100).optional(), domainContext: z.string().trim().max(253).nullish(),
});

export async function GET(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const input = pagination.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!input.success) return NextResponse.json({ error: "Invalid pagination" }, { status: 400 });
  const result = await listConversations(getD1(), userId, input.data.limit, input.data.offset);
  return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const input = conversation.safeParse(await req.json().catch(() => ({})));
  if (!input.success) return NextResponse.json({ error: "Invalid conversation" }, { status: 400 });
  const created = await createConversation(getD1(), userId, input.data.title || "New conversation", input.data.domainContext || null);
  if (!created) return NextResponse.json({ error: "Unable to create the conversation" }, { status: 503 });
  return NextResponse.json({ conversation: created }, { status: 201 });
}
