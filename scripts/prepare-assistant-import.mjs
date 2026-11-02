import { z } from "zod";
import { checkUnique, insert, runImportCli } from "./d1-import-utils.mjs";

const text = z.string().refine((value) => !value.includes("\0"));
const id = text.min(1).max(128);
const date = z.iso.datetime({ offset: true }).transform((value) => new Date(value).toISOString());
const schema = z.object({
  conversations: z.array(z.object({
    id, user_id: id, title: text, domain_context: text.nullish(), created_at: date, updated_at: date,
  })).default([]),
  messages: z.array(z.object({
    id, conversation_id: id, role: z.enum(["user", "assistant", "system", "tool"]),
    content: text, tool_name: text.nullish(), tool_args: z.json().nullish(), tool_result: text.nullish(),
    metadata: z.json().nullish(), created_at: date,
  })).default([]),
  knowledge_chunks: z.array(z.object({
    id, chunk_text: text, metadata: z.record(z.string(), z.json()).default({}), created_at: date,
  })).default([]),
});

const json = (value) => value == null ? null : JSON.stringify(value);

export function prepareAssistantImport(input) {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new Error("Invalid assistant export fields: " + parsed.error.issues.map((issue) => issue.path.join(".")).join(", "));
  }
  const { conversations, messages, knowledge_chunks } = parsed.data;
  checkUnique(conversations, (row) => row.id, "conversation IDs");
  checkUnique(messages, (row) => row.id, "message IDs");
  checkUnique(knowledge_chunks, (row) => row.id, "knowledge chunk IDs");
  const conversationsById = new Set(conversations.map(({ id }) => id));
  if (messages.some((row) => !conversationsById.has(row.conversation_id))) throw new Error("A message refers to an absent conversation");
  return {
    counts: { conversations: conversations.length, messages: messages.length, knowledge_chunks: knowledge_chunks.length },
    statements: [
      ...conversations.map((row) => insert("conversations", row)),
      ...messages.map(({ metadata, tool_args, ...row }) =>
        insert("messages", { ...row, metadata: json(metadata), tool_args: json(tool_args) })),
      ...knowledge_chunks.flatMap(({ metadata, ...row }) => [
        insert("knowledge_chunks", { ...row, metadata: json(metadata) }),
        insert("knowledge_index", { id: row.id, chunk_text: row.chunk_text,
          source: typeof metadata.source === "string" ? metadata.source.replaceAll("_", " ") : "" }),
      ]),
    ],
  };
}

await runImportCli(import.meta.url, prepareAssistantImport);
