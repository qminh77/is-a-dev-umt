import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth-guard";
import { clearKnowledge, crawlKnowledge } from "@/lib/rag/crawler";

export async function POST() {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;
  try {
    const count = await crawlKnowledge();
    return NextResponse.json({ success: true, count });
  } catch {
    return NextResponse.json({ error: "Could not reindex the knowledge base" }, { status: 503 });
  }
}

export async function DELETE() {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;
  try {
    await clearKnowledge();
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: "Could not clear the knowledge base" }, { status: 503 });
  }
}
