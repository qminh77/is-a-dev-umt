type D1Database = import("@cloudflare/workers-types").D1Database;

interface CertificateObjectStorage {
  put(key: string, contents: Uint8Array<ArrayBuffer>, options: { httpMetadata: { contentType: string } }): Promise<unknown>;
  get(key: string): Promise<{
    size: number;
    httpMetadata?: { contentType?: string };
    arrayBuffer(): Promise<ArrayBuffer>;
  } | null>;
  head(key: string): Promise<{ size: number } | null>;
  delete(keys: string | string[]): Promise<void>;
}

interface CloudflareEnv {
  DB: D1Database;
  STORAGE: CertificateObjectStorage;
  APP_URL?: string;
  WEBHOOK_ALLOWED_HOSTS?: string;
}

declare module "*/.open-next/worker.js" {
  const worker: {
    fetch(
      request: Request,
      env: CloudflareEnv,
      ctx: import("@cloudflare/workers-types").ExecutionContext,
    ): Promise<Response>;
  };
  export default worker;
}
