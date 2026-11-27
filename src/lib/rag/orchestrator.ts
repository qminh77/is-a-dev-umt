import { brand } from "@/lib/brand";
import { NextRequest } from "next/server";
import { z } from "zod";
import { getD1 } from "@/lib/db";
import { hashKey, takeRateLimit } from "@/lib/security/rate-limit";
import { getUserId } from "@/lib/get-user-id";
import { NVIDIA_API_URL, CHAT_MODEL, SYSTEM_PROMPT_BASE } from "./config";
import { searchKnowledge, formatKnowledgeContext } from "./search";
import { TOOLS_PROMPT_BLOCK } from "./tools";
import { executeTool } from "./executor";

const input = z.object({
  messages: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().min(1).max(6000) }))
    .min(1).max(24).refine((messages) => messages.at(-1)?.role === "user" &&
      messages.reduce((total, message) => total + message.content.length, 0) <= 24000),
});
const choice = z.object({
  tool: z.enum(["get_user_info", "list_subdomains", "get_dns_records", "get_subscription", "check_plan_access"]).nullable(),
  args: z.record(z.string(), z.unknown()).default({}),
});

type ToolCallResponse = z.infer<typeof choice>;

async function detectToolCall(
  userMessage: string
): Promise<ToolCallResponse> {
  const apiKey = process.env.NVIDIA_API_KEY;
  if (!apiKey) return { tool: null, args: {} };

  const prompt = `You are a router for the ${brand.name} AI assistant. Determine if the user's question requires looking up live account data via a tool.

Available tools:
${TOOLS_PROMPT_BLOCK.split("Available tools:")[1]?.trim() ?? ""}

User question: "${userMessage}"

Respond with ONLY a JSON object on a single line:
- If a tool is needed: {"tool": "tool_name", "args": { ... }}
- If no tool is needed: {"tool": null, "reason": "brief explanation"}`;

  try {
    const res = await fetch(`${NVIDIA_API_URL}/chat/completions`, {
      method: "POST",
      redirect: "error", signal: AbortSignal.timeout(8000),
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: CHAT_MODEL,
        messages: [{ role: "user", content: prompt }],
        temperature: 0.1,
        max_tokens: 256,
      }),
    });

    if (!res.ok) return { tool: null, args: {} };

    const data = await res.json();
    const text = data.choices?.[0]?.message?.content ?? "";

    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const result = choice.safeParse(JSON.parse(jsonMatch[0]));
      if (result.success) return result.data;
    }
  } catch {
    // fall through
  }

  return { tool: null, args: {} };
}

function buildSystemPrompt(knowledgeContext: string): string {
  return `${SYSTEM_PROMPT_BASE}

${TOOLS_PROMPT_BLOCK}
${knowledgeContext}`;
}

export interface ChatStreamResult {
  stream: ReadableStream;
  toolUsed: string | null;
}

export async function handleChat(
  req: NextRequest
): Promise<ChatStreamResult | { error: string; status: number }> {
  const userId = await getUserId(req);
  if (!userId) return { error: "Unauthorized", status: 401 };
  const body = input.safeParse(await req.json().catch(() => null));
  if (!body.success) return { error: "Invalid conversation messages", status: 400 };
  const { messages } = body.data;
  const userMessage = messages[messages.length - 1].content;
  const apiKey = process.env.NVIDIA_API_KEY;
  if (!apiKey) return { error: "AI service is temporarily unavailable", status: 503 };

  try {
    if (!await takeRateLimit(getD1(), await hashKey(`assistant:${userId}`), 10, 60)) {
      return { error: "Too many assistant requests", status: 429 };
    }
    const knowledgeResults = await searchKnowledge(userMessage);
    let knowledgeContext = formatKnowledgeContext(knowledgeResults);

    if (!knowledgeContext) {
      knowledgeContext = `\n\nNOTE: No relevant knowledge was found for this question. If you can't answer from tool results, say so and suggest what the user can ask about (pricing, features, DNS setup, etc.).`;
    }

    const toolDecision = await detectToolCall(userMessage);

    let toolResultString = "";
    let toolUsed: string | null = null;

    if (toolDecision.tool && userId) {
      toolUsed = toolDecision.tool;
      const result = await executeTool(
        userId,
        toolDecision.tool,
        toolDecision.args
      );
      toolResultString = `\n\nTOOL RESULT (${toolDecision.tool}):\n${JSON.stringify(result.data, null, 2).slice(0, 16000)}`;
    }

    const systemPrompt = buildSystemPrompt(knowledgeContext + toolResultString);

    const streamResponse = await fetch(`${NVIDIA_API_URL}/chat/completions`, {
      method: "POST",
      redirect: "error", signal: AbortSignal.timeout(45000),
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: CHAT_MODEL,
        messages: [
          { role: "system", content: systemPrompt },
          ...messages,
        ],
        temperature: 0.5,
        max_tokens: 1024,
        stream: true,
      }),
    });

    if (!streamResponse.ok || !streamResponse.body) {
      await streamResponse.body?.cancel().catch(() => undefined);
      console.error("Assistant upstream response", streamResponse.status);
      return { error: "AI service returned an error", status: 502 };
    }

    const encoder = new TextEncoder();
    let buffer = "";
    function sendLine(line: string, controller: TransformStreamDefaultController<Uint8Array>) {
      if (!line.startsWith("data: ")) return;
      const data = line.slice(6);
      if (data === "[DONE]") return;
      try {
        const parsed = JSON.parse(data) as { choices?: { delta?: { content?: unknown } }[] };
        const content = parsed.choices?.[0]?.delta?.content;
        if (typeof content === "string" && content) controller.enqueue(encoder.encode(content));
      } catch {
        // Ignore unrelated or malformed provider events.
      }
    }
    const stream = streamResponse.body.pipeThrough(new TextDecoderStream()).pipeThrough(
      new TransformStream<string, Uint8Array>({
        transform(value, controller) {
          const lines = (buffer + value).split("\n");
          buffer = lines.pop() ?? "";
          if (buffer.length > 64000) throw new Error("Invalid assistant response");
          for (const line of lines) sendLine(line.trim(), controller);
        },
        flush(controller) {
          sendLine(buffer.trim(), controller);
        },
      }),
    );

    return { stream, toolUsed };
  } catch (error) {
    console.error("Chat orchestrator error:", error);
    return { error: "Internal server error", status: 500 };
  }
}
