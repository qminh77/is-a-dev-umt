import Conf from "conf";
import { brand } from "@is-a-dev-umt/sdk";

const store = new Conf({ projectName: brand.name, configFileMode: 0o600 });

export function getApiKey(): string | undefined {
  return process.env.UMT_API_KEY || (store.get("apiKey") as string | undefined);
}

export function setApiKey(key: string): void {
  store.set("apiKey", key);
}

export function clearApiKey(): void {
  store.delete("apiKey");
}

export function getBaseUrl(): string {
  return parseBaseUrl(process.env.UMT_API_URL ?? (store.get("baseUrl") as string) ?? brand.url);
}

export function setBaseUrl(url: string): void {
  store.set("baseUrl", parseBaseUrl(url));
}

function parseBaseUrl(value: string): string {
  const url = new URL(value);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
    url.username || url.password || url.search || url.hash
  ) {
    throw new Error("API URL must use HTTPS or local HTTP and contain no credentials, query, or fragment.");
  }
  return url.href.replace(/\/+$/, "");
}

export function getAllConfig(): Record<string, unknown> {
  return store.store as Record<string, unknown>;
}

export function getConfig(key: string): unknown {
  return store.get(key);
}
