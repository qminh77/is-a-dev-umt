import { getD1 } from "@/lib/db";
import { searchAssistantKnowledge } from "@/lib/db/assistant";
import { MATCH_COUNT } from "./config";

export function searchKnowledge(query: string) {
  return searchAssistantKnowledge(getD1(), query, MATCH_COUNT);
}

export function formatKnowledgeContext(results: Awaited<ReturnType<typeof searchKnowledge>>) {
  if (!results.length) return "";
  const sections = results.map(({ metadata, chunk_text }, index) => {
    const source = typeof metadata.source === "string" ? ` (source: ${metadata.source})` : "";
    return `[Knowledge ${index + 1}]${source}\n${chunk_text}`;
  });
  return `\n\nRETRIEVED PLATFORM KNOWLEDGE:\n${sections.join("\n\n---\n\n")}`;
}
