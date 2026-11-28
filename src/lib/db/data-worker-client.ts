import type { D1ExecResult, D1PreparedStatement, D1Result } from "@cloudflare/workers-types";

export class DataWorkerError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message, { cause: message });
    this.status = status;
  }
}

export class DataWorker {
  private readonly origin: string;
  private readonly secret: string;

  constructor(origin: string, secret: string) {
    const url = new URL(origin);
    const loopback = url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]";
    if ((url.protocol !== "https:" && !(loopback && url.protocol === "http:")) || url.href !== url.origin + "/") {
      throw new Error("Invalid data Worker origin");
    }
    if (!/^[a-f0-9]{64}$/.test(secret)) throw new Error("Data Worker credential is missing or invalid");
    this.origin = url.origin;
    this.secret = secret;
  }

  async send(path: string, init: RequestInit): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${this.secret}`);
    const res = await fetch(this.origin + path, {
      ...init,
      headers,
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(35_000),
    });
    if (!res.ok && !(res.status === 404 && path.startsWith("/storage?"))) {
      const body = await res.json().catch(() => null) as { error?: string } | null;
      throw new DataWorkerError(res.status, body?.error ?? "Data Worker request failed");
    }
    return res;
  }

  async json<T>(path: string, value: unknown): Promise<T> {
    const res = await this.send(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(value),
    });
    return res.json() as Promise<T>;
  }
}

type SqlValue = string | number | boolean | null;
type Statement = { sql: string; params: SqlValue[] };

class WorkerStatement implements D1PreparedStatement {
  readonly db: DataWorker;
  readonly statement: Statement;

  constructor(db: DataWorker, statement: Statement) {
    this.db = db;
    this.statement = statement;
  }

  bind(...values: unknown[]) {
    if (values.some((value) => value !== null && typeof value !== "string" && typeof value !== "boolean" &&
      (typeof value !== "number" || !Number.isFinite(value)))) {
      throw new TypeError("Unsupported D1 binding parameter");
    }
    return new WorkerStatement(this.db, { sql: this.statement.sql, params: values as SqlValue[] });
  }

  first<T = Record<string, unknown>>(column?: string): Promise<T | null> {
    return this.db.json("/query", { operation: "first", statement: this.statement, column });
  }

  all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    return this.db.json("/query", { operation: "all", statement: this.statement });
  }

  run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    return this.db.json("/query", { operation: "run", statement: this.statement });
  }

  raw<T = unknown[]>(options: { columnNames: true }): Promise<[string[], ...T[]]>;
  raw<T = unknown[]>(options?: { columnNames?: false }): Promise<T[]>;
  raw<T = unknown[]>(options?: { columnNames?: boolean }): Promise<T[] | [string[], ...T[]]> {
    return this.db.json("/query", { operation: "raw", statement: this.statement, columnNames: options?.columnNames });
  }
}

export class WorkerDatabase implements D1Database {
  private readonly client: DataWorker;

  constructor(client: DataWorker) { this.client = client; }

  prepare(sql: string) {
    return new WorkerStatement(this.client, { sql, params: [] });
  }

  async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
    const queries = statements.map((statement) => {
      if (!(statement instanceof WorkerStatement) || statement.db !== this.client) {
        throw new Error("Batch statement belongs to another database");
      }
      return statement.statement;
    });
    return queries.length ? this.client.json("/query", { operation: "batch", statements: queries }) : [];
  }

  async exec(): Promise<D1ExecResult> {
    throw new Error("Use Wrangler to apply migrations");
  }

  withSession(): never {
    throw new Error("Read replicas are not enabled for the hosted database");
  }

  async dump(): Promise<ArrayBuffer> {
    throw new Error("Use Wrangler to export the database");
  }
}

export class WorkerCertificateStorage implements CertificateObjectStorage {
  private readonly client: DataWorker;

  constructor(client: DataWorker) { this.client = client; }

  async put(key: string, contents: Uint8Array<ArrayBuffer>) {
    await this.client.send("/storage?key=" + encodeURIComponent(key), {
      method: "PUT", body: contents, headers: { "Content-Type": "application/pdf" },
    });
  }

  async get(key: string) {
    const res = await this.client.send("/storage?key=" + encodeURIComponent(key), { method: "GET" });
    if (res.status === 404) return null;
    return {
      size: Number(res.headers.get("Content-Length")),
      httpMetadata: { contentType: res.headers.get("Content-Type") ?? undefined },
      arrayBuffer: () => res.arrayBuffer(),
    };
  }

  async head(key: string) {
    const res = await this.client.send("/storage?key=" + encodeURIComponent(key), { method: "HEAD" });
    return res.status === 404 ? null : { size: Number(res.headers.get("Content-Length")) };
  }

  async delete(keys: string | string[]) {
    await this.client.json("/storage", { keys: Array.isArray(keys) ? keys : [keys] });
  }
}

export function getDataWorker() {
  const origin = process.env.CLOUDFLARE_DATA_URL;
  if (!origin) return null;
  return new DataWorker(origin, process.env.CLOUDFLARE_DATA_SECRET ?? "");
}
