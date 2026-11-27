import knowledge from "@/lib/ai-knowledge.json";
import { getD1 } from "@/lib/db";
import { replaceKnowledge } from "@/lib/db/assistant";
import { CHUNK_SIZE, CHUNK_OVERLAP } from "./config";

interface Chunk {
  chunk_text: string;
  metadata: Record<string, unknown>;
}

function chunkObject(
  obj: Record<string, unknown>,
  prefix: string = ""
): Chunk[] {
  const chunks: Chunk[] = [];

  for (const [key, value] of Object.entries(obj)) {
    if (key.startsWith("_")) continue;

    const fullPath = prefix ? `${prefix}.${key}` : key;

    if (
      typeof value === "object" &&
      value !== null &&
      !Array.isArray(value)
    ) {
      const sub = value as Record<string, unknown>;
      const hasComplexChildren = Object.values(sub).some(
        (v) => typeof v === "object" && v !== null && !Array.isArray(v)
      );

      if (hasComplexChildren) {
        chunks.push(...chunkObject(sub, fullPath));
      } else {
        chunks.push({
          chunk_text: formatSection(fullPath, sub),
          metadata: { source: fullPath },
        });
      }
    } else if (Array.isArray(value)) {
      chunks.push({
        chunk_text: `${fullPath}: ${value.join(", ")}`,
        metadata: { source: fullPath },
      });
    } else {
      chunks.push({
        chunk_text: `${fullPath}: ${String(value)}`,
        metadata: { source: fullPath },
      });
    }
  }

  return chunks;
}

function formatSection(path: string, data: Record<string, unknown>): string {
  const lines = [`## ${path}`];
  for (const [k, v] of Object.entries(data)) {
    if (k.startsWith("_")) continue;
    if (Array.isArray(v)) {
      lines.push(`${k}:`);
      for (const item of v) lines.push(`- ${item}`);
    } else if (typeof v === "object" && v !== null) {
      lines.push(`${k}: ${JSON.stringify(v)}`);
    } else {
      lines.push(`${k}: ${v}`);
    }
  }
  return lines.join("\n");
}

function splitIntoChunks(text: string): string[] {
  if (text.length <= CHUNK_SIZE) return [text];
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    const end = Math.min(start + CHUNK_SIZE, text.length);
    let splitPoint = end;
    if (end < text.length) {
      const lastNewline = text.lastIndexOf("\n", end);
      if (lastNewline >= start + Math.floor(CHUNK_SIZE / 2)) splitPoint = lastNewline;
    }
    chunks.push(text.slice(start, splitPoint));
    if (splitPoint === text.length) break;
    start = Math.max(start + 1, splitPoint - CHUNK_OVERLAP);
  }
  return chunks;
}

export async function crawlKnowledge() {
  const raw = chunkObject(knowledge);
  const chunks = raw.flatMap(({ chunk_text, metadata }) => splitIntoChunks(chunk_text).map((text) => ({
    id: crypto.randomUUID(), chunk_text: text, metadata,
  })));
  if (!chunks.length) throw new Error("No platform knowledge was found");
  return replaceKnowledge(getD1(), chunks);
}

export function clearKnowledge() {
  return replaceKnowledge(getD1(), []);
}
