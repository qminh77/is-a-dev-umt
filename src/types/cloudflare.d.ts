type D1Database = import("@cloudflare/workers-types").D1Database;

interface CloudflareEnv {
  DB: D1Database;
  STORAGE: import("@cloudflare/workers-types").R2Bucket;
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
