import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { randomBytes, randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createServer } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { DataWorker, WorkerCertificateStorage, WorkerDatabase } from "../src/lib/db/data-worker-client.ts";

const repo = resolve(fileURLToPath(new URL("..", import.meta.url)));

test("hosted app uses private D1 and R2 bindings through the data Worker", async () => {
  const temp = await mkdtemp(join(tmpdir(), "umt-data-worker-"));
  let worker;
  try {
    const config = JSON.parse(await readFile(join(repo, "wrangler.jsonc"), "utf8"));
    delete config.$schema;
    delete config.assets;
    delete config.triggers;
    config.main = join(repo, "workers", "data-entry.ts");
    config.d1_databases[0].migrations_dir = join(repo, "migrations", "d1");
    const configPath = join(temp, "wrangler.json");
    const key = randomBytes(32).toString("hex");
    config.vars = { CLOUDFLARE_DATA_SECRET: key };
    await writeFile(configPath, JSON.stringify(config), { mode: 0o600 });
    const wrangler = join(repo, "node_modules", ".bin", "wrangler");
    const persisted = join(temp, "state");
    const env = { ...process.env, WRANGLER_SEND_METRICS: "false" };
    execFileSync(wrangler, [
      "d1", "execute", "DB", "--config", configPath, "--local", "--persist-to", persisted,
      "--command", "CREATE TABLE fixture (id TEXT PRIMARY KEY, amount INTEGER, detail TEXT); CREATE TABLE rate_limits (key TEXT PRIMARY KEY, hits INTEGER, expires_at INTEGER)",
    ], { cwd: repo, env, stdio: "pipe" });

    const listener = createServer().listen(0, "127.0.0.1");
    await once(listener, "listening");
    const { port } = listener.address();
    await new Promise((done) => listener.close(done));
    const url = `http://127.0.0.1:${port}`;
    worker = spawn(wrangler, ["dev", "--local", "--config", configPath,
      "--ip", "127.0.0.1", "--port", String(port), "--persist-to", persisted], {
      cwd: repo, env, stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    worker.stdout.on("data", (chunk) => { output += chunk; });
    worker.stderr.on("data", (chunk) => { output += chunk; });
    for (let attempt = 0; attempt < 80 && !output.includes("Ready on"); attempt += 1) {
      assert.equal(worker.exitCode, null, "Data Worker exited before startup");
      await delay(200);
    }
    assert.ok(output.includes("Ready on"), "Data Worker startup timed out");

    const client = new DataWorker(url, key);
    const db = new WorkerDatabase(client);
    const bucket = new WorkerCertificateStorage(client);
    assert.equal((await fetch(url + "/query", { method: "POST" })).status, 401);
    assert.equal((await fetch(url + "/storage?key=" + encodeURIComponent("certificates/not-an-id.pdf"))).status, 401);
    assert.equal((await client.json("/rate", { ip: "192.0.2.1" })).allowed, true);
    await db.batch([
      db.prepare("INSERT INTO fixture(id,amount,detail) VALUES (?,?,?)").bind("fixture", 23, null),
      db.prepare("INSERT INTO fixture(id,amount,detail) VALUES (?,?,?)").bind("second", 24, "test"),
    ]);
    assert.equal(await db.prepare("SELECT amount FROM fixture WHERE id=?").bind("fixture").first("amount"), 23);
    assert.deepEqual(await db.prepare("SELECT amount,detail FROM fixture WHERE id=?").bind("fixture").raw({
      columnNames: true,
    }), [["amount", "detail"], [23, null]]);
    await assert.rejects(db.batch([
      db.prepare("INSERT INTO fixture(id) VALUES (?)").bind("must roll back"),
      db.prepare("INSERT INTO fixture(id) VALUES (?)").bind("fixture"),
    ]), /UNIQUE constraint failed/);
    assert.equal(await db.prepare("SELECT id FROM fixture WHERE id=?").bind("must roll back").first(), null);

    const object = `certificates/${randomUUID()}.pdf`;
    const pdf = new TextEncoder().encode("%PDF-hosted-test");
    await bucket.put(object, pdf);
    const stored = await bucket.get(object);
    assert.equal(stored.size, pdf.byteLength);
    assert.equal(stored.httpMetadata.contentType, "application/pdf");
    assert.deepEqual(new Uint8Array(await stored.arrayBuffer()), pdf);
    assert.equal((await fetch(url + "/storage?key=" + encodeURIComponent(object))).status, 401);
    await bucket.delete(object);
    assert.equal(await bucket.get(object), null);
  } finally {
    if (worker && worker.exitCode === null) {
      worker.kill();
      await once(worker, "close");
    }
    await rm(temp, { recursive: true, force: true });
  }
});
