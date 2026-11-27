import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import bcrypt from "bcryptjs";
import { UmtClient, UmtError } from "@is-a-dev-umt/sdk";

const repo = resolve(fileURLToPath(new URL("..", import.meta.url)));
const temp = await mkdtemp(join(tmpdir(), "umt-worker-auth-"));
const configPath = join(temp, "wrangler.json");
const persistPath = join(temp, "state");
const wrangler = join(repo, "node_modules", ".bin", "wrangler");
const inherited = ["PATH", "HOME", "TMPDIR", "TEMP", "TMP", "SystemRoot", "LANG"];
const env = Object.fromEntries(inherited.flatMap((name) => process.env[name] ? [[name, process.env[name]]] : []));
env.WRANGLER_SEND_METRICS = "false";
const server = createServer();
server.listen(0, "127.0.0.1");
await once(server, "listening");
const { port } = server.address();
await new Promise((done) => server.close(done));
const base = `http://127.0.0.1:${port}`;
const now = Math.floor(Date.now() / 1000);
const digest = (value) => createHash("sha256").update(value).digest("hex");
const verifyToken = randomBytes(32).toString("hex");
const resetToken = randomBytes(32).toString("hex");
const original = "fixture-original-password";
const replacement = "fixture-replacement-password";
const legacyKey = randomBytes(32).toString("hex");
const legacyCert = {
  subdomain: "fixture-member", domain: "umt.media", fullDomain: "fixture-member.umt.media",
  target: "192.0.2.9", status: "ACTIVE", dnsMode: "STANDARD", ownerId: "fixture-member",
  issuedAt: "2026-11-25T12:00:00.000Z", issuer: "Fixture Issuer",
};
const legacySignature = createHmac("sha256", legacyKey).update(JSON.stringify(legacyCert)).digest("hex");
const cashfreeKey = randomBytes(32).toString("hex");
const orderId = "ORD-PAYMENT-FIXTURE";
const orderTime = new Date(now * 1000).toISOString();


const prefix = ["--config", configPath];
const migrationChecks = process.argv.includes("--migration");
const challengeChecks = process.argv.includes("--challenge");
let worker;
let workerOutput = "";

function runWrangler(args) {
  return execFileSync(wrangler, [...prefix, ...args], { env, cwd: repo, encoding: "utf8" });
}

function requestWithCookies() {
  const cookies = new Map();
  return async (path, { method = "GET", json, form, auth } = {}) => {
    const response = await fetch(base + path, {
      method, redirect: "manual", signal: AbortSignal.timeout(15_000),
      headers: {
        ...(cookies.size ? { Cookie: Array.from(cookies, ([name, value]) => `${name}=${value}`).join("; ") } : {}),
        ...(method !== "GET" ? { Origin: base } : {}),
        ...(json ? { "Content-Type": "application/json" } : {}),
        ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
        ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
      },
      body: json ? JSON.stringify(json) : form ? new URLSearchParams(form) : undefined,
    });
    for (const value of response.headers.getSetCookie()) {
      const cookie = value.split(";", 1)[0];
      const separator = cookie.indexOf("=");
      const name = cookie.slice(0, separator);
      const content = cookie.slice(separator + 1);
      if (content && name.endsWith("next-auth.session-token")) {
        assert.match(value, /;\s*HttpOnly(?:;|$)/i);
        assert.match(value, /;\s*SameSite=Lax(?:;|$)/i);
        assert.doesNotMatch(value, /;\s*Domain=/i);
      }
      if (content) cookies.set(name, content);
      else cookies.delete(name);
    }
    return response;
  };
}

async function signIn(request, email, password) {
  const csrf = await request("/api/auth/csrf");
  assert.equal(csrf.status, 200);
  const { csrfToken } = await csrf.json();
  const response = await request("/api/auth/callback/credentials", {
    method: "POST", form: { email, password, csrfToken, json: "true", callbackUrl: base + "/dashboard" },
  });
  return (await response.json()).url;
}

try {
  const config = JSON.parse(await readFile(join(repo, "wrangler.jsonc"), "utf8"));
  delete config.$schema;
  config.main = join(repo, config.main);
  config.assets.directory = join(repo, config.assets.directory);
  config.d1_databases[0].migrations_dir = join(repo, config.d1_databases[0].migrations_dir);
  config.vars = {
    APP_URL: challengeChecks ? "https://staging.example.invalid" : base,
    NEXTAUTH_URL: base, NEXTAUTH_SECRET: randomBytes(32).toString("hex"),
    LEGACY_CERTIFICATE_SIGNING_KEY: legacyKey, LEGACY_CERTIFICATE_ISSUER: legacyCert.issuer,
    CASHFREE_SECRET_KEY: cashfreeKey,
  };
  await writeFile(configPath, JSON.stringify(config), { mode: 0o600 });

  runWrangler(["d1", "migrations", "apply", "DB", "--local", "--persist-to", persistPath]);
  const fixturePath = join(temp, "fixture.sql");
  const passwordHash = await bcrypt.hash(original, 10);
  await writeFile(fixturePath, `
    INSERT INTO users (id,email,name,password,role,requires_email_verification)
    VALUES ('member','member@example.com','Member','${passwordHash}','USER',1),
      ('admin','admin@example.com','Admin','${passwordHash}','ADMIN',0),
      ('delete-fixture','delete-fixture@example.com','Delete Fixture','${passwordHash}','USER',0);
    INSERT INTO account_tokens (token_hash, user_id, purpose, expires_at, created_at, recipient_email)
    VALUES ('${digest(verifyToken)}','member','verify-email',${now + 3600},${now},'member@example.com'),
      ('${digest(resetToken)}','member','reset-password',${now + 3600},${now},'member@example.com');
    INSERT INTO api_keys(id,user_id,name,key_hash,key_prefix)
    VALUES ('admin-key','admin','Admin Access','${digest("admin-local-fixture-key")}','admin-local-');
    INSERT INTO root_domains(id, domain, zone_id) VALUES ('fixture-zone', 'umt.media', '${"f".repeat(32)}');
    INSERT INTO subdomains(id, user_id, name, domain, type, target, status)
    VALUES ('fixture-member', 'member', 'fixture-member', 'umt.media', 'A', '192.0.2.9', 'ACTIVE'),
      ('fixture-admin', 'admin', 'fixture-admin', 'umt.media', 'A', '192.0.2.10', 'ACTIVE');
    INSERT INTO dns_records(id, subdomain_id, type, name, content, status)
    VALUES ('fixture-record', 'fixture-admin', 'A', 'fixture-admin.umt.media', '192.0.2.10', 'ACTIVE');
    INSERT INTO legacy_certificates(id, cert_id, owner_name, owner_email, subdomain_id, subdomain_name, domain, full_domain,
      target, status, dns_mode, signature, issued_at, created_at)
    VALUES ('fixture-certificate', 'CERT-fixture-member-12345678', 'Fixture Member','private@example.com',
      'fixture-member','fixture-member','umt.media','fixture-member.umt.media','192.0.2.9','ACTIVE','STANDARD',
      '${legacySignature}', '${legacyCert.issuedAt}', '${legacyCert.issuedAt}');
    INSERT INTO subscriptions(id, user_id, plan, order_id, order_amount_minor, payment_mode, created_at)
    VALUES ('billing-fixture', 'member', 'SILVER', '${orderId}', 9995, 'prod', '${orderTime}');
    INSERT INTO webhooks(id, user_id, url, secret) VALUES
      ('fixture-webhook','member','https://fixture-member.umt.media/webhook','fixture-hook-secret');
    INSERT INTO webhook_events(webhook_id, event) VALUES ('fixture-webhook', 'dns.created');



  `, { mode: 0o600 });
  runWrangler(["d1", "execute", "DB", "--local", "--persist-to", persistPath, "--file", fixturePath]);

  worker = spawn(wrangler, [...prefix, "dev", "--local", "--ip", "127.0.0.1", "--port", String(port),
    "--persist-to", persistPath, "--show-interactive-dev-session", "false"], {
    env, cwd: repo, stdio: ["ignore", "pipe", "pipe"],
  });
  worker.stdout.on("data", (chunk) => { workerOutput += chunk; });
  worker.stderr.on("data", (chunk) => { workerOutput += chunk; });
  for (let attempt = 0; attempt < 80 && !workerOutput.includes("Ready on"); attempt += 1) {
    assert.equal(worker.exitCode, null);
    await delay(250);
  }
  assert.ok(workerOutput.includes("Ready on"), "Wrangler preview did not start");

  if (challengeChecks) {
    const admin = requestWithCookies();
    assert.match(await signIn(admin, "admin@example.com", original), /HumanVerificationRequired/);
    assert.deepEqual(await admin("/api/auth/session").then((response) => response.json()), {});
    console.log("Worker credential sign-in requires Turnstile for hosted deployments");
  } else if (migrationChecks) {
    const member = requestWithCookies();
    assert.equal((await member("/api/auth/verify-email", { method: "POST", json: { token: verifyToken } })).status, 200);
    assert.equal(await signIn(member, "member@example.com", original), base + "/dashboard");
    const conversation = await member("/api/agent/conversations", { method: "POST", json: { title: "D1 fixture" } });
    assert.equal(conversation.status, 201);
    const { conversation: { id } } = await conversation.json();
    const listed = await member("/api/agent/conversations").then((res) => res.json());
    assert.equal(listed.conversations[0].id, id);
    assert.equal((await member("/api/agent/chat", {
      method: "POST", json: { messages: [{ role: "system", content: "Invalid caller role" }] },
    })).status, 400);
    assert.equal((await member("/api/agent/reindex", { method: "POST" })).status, 403);

    const admin = requestWithCookies();
    assert.equal(await signIn(admin, "admin@example.com", original), base + "/dashboard");
    assert.equal((await admin(`/api/agent/conversations/${id}`)).status, 404);
    assert.equal((await admin("/api/webhooks/fixture-webhook")).status, 404);
    const indexed = await admin("/api/agent/reindex", { method: "POST" }).then((res) => res.json());
    assert.equal(indexed.success, true);
    assert.ok(indexed.count > 0);

    const hooks = await member("/api/webhooks").then((res) => res.json());
    assert.equal(hooks.webhooks[0].id, "fixture-webhook");
    assert.equal(hooks.webhooks[0].secret, "fixture-hook-secret");
    assert.equal((await member("/api/webhooks/fixture-webhook", {
      method: "PATCH", json: { url: "https://unapproved.example/" },
    })).status, 400);

    const sdkCredentials = await member("/api/api-keys", {
      method: "POST", json: { name: "SDK preview", scopes: ["subdomains:read", "webhooks:read"] },
    });
    assert.equal(sdkCredentials.status, 201);
    const { key: sdkKey } = await sdkCredentials.json();
    const sdk = new UmtClient({ baseUrl: base, apiKey: sdkKey });
    assert.deepEqual(await sdk.listDomains(), { domains: ["umt.media"], defaultDomain: "umt.media" });
    assert.deepEqual((await sdk.listSubdomains()).map((subdomain) => subdomain.id), ["fixture-member"]);
    assert.equal((await sdk.getSubdomain("fixture-member")).fullDomain, "fixture-member.umt.media");
    assert.equal((await sdk.listWebhooks())[0].secret, null);
    await assert.rejects(sdk.getSubdomain("fixture-admin"), (error) => error instanceof UmtError && error.status === 404);

    const cli = join(repo, "cli", "dist", "index.js");
    const output = execFileSync(process.execPath, [cli, "list"], {
      env: { ...env, UMT_API_URL: base, UMT_API_KEY: sdkKey }, cwd: repo, encoding: "utf8", timeout: 10_000,
    });
    assert.match(output, /fixture-member\.umt\.media/);
    assert.doesNotMatch(output, /fixture-admin\.umt\.media/);

    const deletion = requestWithCookies();
    assert.equal(await signIn(deletion, "delete-fixture@example.com", original), base + "/dashboard");
    assert.equal((await deletion("/api/user/account", { method: "DELETE" })).status, 200);
    assert.deepEqual(await deletion("/api/auth/session").then((res) => res.json()), {});
    console.log("Worker migration E2E passed");
  } else {
    const certificate = await fetch(base + "/api/verify?cert=CERT-fixture-member-12345678").then((res) => res.json());
    assert.equal(certificate.valid, true);
    assert.equal(certificate.certificate.ownerEmail, null);

    const member = requestWithCookies();
    assert.match(await signIn(member, "member@example.com", original), /EmailVerificationRequired/);
    assert.equal((await member("/api/auth/verify-email", { method: "POST", json: { token: verifyToken } })).status, 200);
    assert.equal((await member("/api/auth/verify-email", { method: "POST", json: { token: verifyToken } })).status, 400);
    assert.equal(await signIn(member, "member@example.com", original), base + "/dashboard");
    assert.equal((await member("/api/auth/session").then((response) => response.json())).user.id, "member");
    assert.equal((await member("/dashboard")).status, 200);
    assert.equal((await member("/api/admin/users")).status, 403);
    assert.equal((await member("/api/api-keys/admin-key", { method: "PUT", json: { name: "Unauthorized" } })).status, 404);
    const key = await member("/api/api-keys", { method: "POST", json: { name: "DNS readonly", scopes: ["dns:read"] } });
    assert.equal(key.status, 201);
    const { key: secret } = await key.json();
    assert.equal((await member("/api/activity", { auth: secret })).status, 401);
    assert.equal((await member("/api/activity")).status, 200);
    assert.equal((await member("/api/dns/fixture-record/propagation")).status, 404);
    assert.equal((await member("/api/dns/fixture-record", { method: "PATCH", json: { content: "192.0.2.11" } })).status, 404);
    assert.equal((await member("/api/dns/fixture-record", { method: "DELETE" })).status, 404);
    assert.equal((await member("/api/subdomains/fixture-admin")).status, 404);
    assert.equal((await member("/api/ddns/update", { method: "HEAD" })).status, 405);
    assert.equal((await member("/api/nic/update", { method: "HEAD" })).status, 405);
    const listed = await member("/api/subdomains").then((response) => response.json());
    assert.deepEqual(listed.subdomains.map(({ id }) => id), ["fixture-member"]);
    assert.equal((await member("/api/dns", {
      method: "POST", auth: secret, json: { subdomainId: "fixture-member", type: "A", content: "192.0.2.11" },
    })).status, 401);

    assert.equal((await member("/api/subdomains/fixture-admin", { method: "DELETE" })).status, 404);
    assert.equal((await member("/api/subdomains/fixture-admin", { method: "PATCH", json: { target: "192.0.2.11" } })).status, 404);
    assert.equal((await member("/api/dns/bulk-delete", { method: "POST", json: { ids: ["fixture-record"] } })).status, 404);
    assert.equal((await member("/api/admin/dns")).status, 403);
    const identity = { fullName: "Fixture Member", dateOfBirth: "2001-03-05",
      address: "Fixture address", phone: "+12025550123", purpose: "Fixture use" };
    assert.equal((await member("/api/user/kyc", { method: "POST", json: identity })).status, 201);
    assert.equal((await member("/api/user/kyc", { method: "POST", json: identity })).status, 200);
    assert.equal((await member("/api/user/kyc").then((res) => res.json())).verification.full_name, identity.fullName);

    const monitor = await member("/api/uptime", { method: "POST", json: {
      subdomainId: "fixture-member", label: "Fixture monitor", url: "https://fixture-member.umt.media/health",
    } });
    assert.equal(monitor.status, 201);
    const { data: { id: monitorId } } = await monitor.json();
    assert.equal((await member(`/api/uptime/${monitorId}`, {
      method: "PATCH", json: { checkInterval: 7, isActive: false },
    })).status, 200);
    const monitorList = await member("/api/uptime").then((res) => res.json());
    assert.equal(monitorList.data[0].checkInterval, 7);
    assert.equal(monitorList.data[0].isActive, false);
    assert.equal((await member("/api/user/agreements", { method: "POST", json: { agreementType: "aup" } })).status, 201);
    assert.equal((await member("/api/user/agreements", { method: "POST", json: { agreementType: "aup" } })).status, 409);
    const contact = await member("/api/contact", {
      method: "POST", json: { name: "Fixture", email: "fixture@example.com", subject: "Help", message: "Fixture message" },
    });
    assert.equal(contact.status, 200);
    assert.equal((await member("/api/contact")).status, 403);

    const admin = requestWithCookies();
    assert.equal(await signIn(admin, "admin@example.com", original), base + "/dashboard");
    assert.equal((await admin("/api/admin/users")).status, 200);
    assert.equal((await admin(`/api/uptime/${monitorId}`, { method: "POST" })).status, 404);
    assert.equal((await admin("/api/contact").then((res) => res.json())).messages[0].subject, "Help");

    assert.equal((await admin("/api/admin/abuse")).status, 200);
    assert.equal((await admin("/api/admin/dns").then((res) => res.json()))[0].id, "fixture-record");
    const registrations = await admin("/api/admin/subdomains?search=fixture-member").then((res) => res.json());
    assert.equal(registrations.subdomains[0].kyc.fullName, identity.fullName);
    assert.equal((await admin("/api/admin/subdomains/fixture-admin", {
      method: "PATCH", json: { status: "ACTIVE", domain: "another.example" },
    })).status, 409);
    assert.equal((await admin("/api/admin/subdomains/fixture-admin", {
      method: "PATCH", json: { status: "SUSPENDED" },
    }).then((res) => res.json())).status, "SUSPENDED");

    assert.equal((await admin("/api/admin/users/member", { method: "PATCH", json: { role: "ADMIN" } })).status, 403);
    assert.equal((await admin("/api/admin/reserved", { method: "POST", json: { name: "fixture-reserved" } })).status, 201);
    assert.equal((await admin("/api/admin/reserved", { method: "POST", json: { name: "fixture-reserved" } })).status, 409);

    assert.equal((await member("/api/auth/reset-password/confirm", {
      method: "POST", json: { token: resetToken, password: replacement },
    })).status, 200);
    assert.deepEqual(await member("/api/auth/session").then((response) => response.json()), {});
    assert.match(await signIn(member, "member@example.com", original), /CredentialsSignin/);
    assert.equal(await signIn(member, "member@example.com", replacement), base + "/dashboard");
    const paidAt = new Date().toISOString();
    const raw = JSON.stringify({ type: "PAYMENT_SUCCESS_WEBHOOK", event_time: paidAt,
      data: {
        order: { order_id: orderId, order_amount: 99.95, order_currency: "INR" },
        payment: { cf_payment_id: "fixture-transaction", payment_status: "SUCCESS", payment_amount: 99.95,
          payment_currency: "INR", payment_time: paidAt },
      },
    });
    const timestamp = String(Date.now());
    const signature = createHmac("sha256", cashfreeKey).update(timestamp + raw).digest("base64");
    const callback = () => fetch(base + "/api/payment/webhook", {
      method: "POST", body: raw,
      headers: { "Content-Type": "application/json", "x-webhook-signature": signature, "x-webhook-timestamp": timestamp },
    });
    const callbacks = await Promise.all([callback(), callback()]);
    assert.deepEqual(callbacks.map((res) => res.status), [200, 200]);
    assert.equal((await admin(`/api/billing/invoices/${orderId}`)).status, 404);
    const invoice = await member(`/api/billing/invoices/${orderId}`).then((res) => res.json());
    assert.equal(invoice.invoice.status, "ACTIVE");
    assert.equal(invoice.invoice.total, 99.95);
    assert.equal(invoice.invoice.transactionId, "fixture-transaction");
    const pdf = await member(`/api/billing/invoices/${orderId}/download`);
    assert.equal(pdf.headers.get("content-type"), "application/pdf");
    assert.equal(new TextDecoder().decode((await pdf.arrayBuffer()).slice(0, 5)), "%PDF-");
    assert.equal((await member("/api/payment/create-order", { method: "POST", json: { planId: "GOLD" } })).status, 503);
    console.log("Worker auth and billing E2E passed");
  }
} catch (error) {
  console.error(workerOutput.split("\n").filter((line) =>
    !/env\.(NEXTAUTH_SECRET|LEGACY_CERTIFICATE_SIGNING_KEY|CASHFREE_SECRET_KEY)\b/.test(line)
  ).join("\n").slice(-4500));
  throw error;
} finally {
  if (worker?.exitCode === null && worker.signalCode === null) {
    const exited = once(worker, "exit");
    worker.kill("SIGINT");
    await Promise.race([exited, delay(5000)]);
  }
  await rm(temp, { recursive: true, force: true });
}
