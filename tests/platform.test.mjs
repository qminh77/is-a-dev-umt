import assert from "node:assert/strict";
import { prepareWebhookImport } from "../scripts/prepare-webhook-import.mjs";
import { prepareAssistantImport } from "../scripts/prepare-assistant-import.mjs";
import { createWebhook, listDeliveries, listWebhooks, updateWebhook } from "../src/lib/db/webhooks.ts";
import { dispatchWebhooks, enqueueWebhooks, validateWebhookTarget } from "../src/lib/webhook-dispatch.ts";
import { deleteConversation, listConversations, readConversation, renameConversation,
  replaceKnowledge, searchAssistantKnowledge } from "../src/lib/db/assistant.ts";
import { deleteAccount } from "../src/lib/db/account-deletion.ts";
import { createHmac } from "node:crypto";
import { cashfreeSignatureMatches } from "../src/lib/cashfree-signature.ts";
import { prepareBillingImport } from "../scripts/prepare-billing-import.mjs";
import { applyConfirmedPayment, cancelSubscription, expireOwnedSubscriptions, findActiveOrder, findOrder,
  listAdminOrders, readPlans, reserveOrder, savePlan, toMinorUnits } from "../src/lib/db/billing.ts";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { getPlatformProxy } from "wrangler";
import { preparePlatformImport } from "../scripts/prepare-platform-import.mjs";
import { prepareAccountImport } from "../scripts/prepare-account-import.mjs";
import { prepareCustomDomainImport } from "../scripts/prepare-custom-domain-import.mjs";
import { addCustomDomain, getCustomDomains, deleteCustomDomain, verifyCustomDomain } from "../src/lib/custom-domains.ts";
import { prepareSupportImport } from "../scripts/prepare-support-import.mjs";
import { getNotificationPreferences, setNotificationPreferences } from "../src/lib/db/notification-preferences.ts";
import { createContact, listContactMessages, listReports, setContactStatus, updateReport } from "../src/lib/db/support.ts";
import { prepareUptimeImport } from "../scripts/prepare-uptime-import.mjs";
import { createMonitor, getAdminMonitors, listMonitors, runMonitorCheck, updateMonitor } from "../src/lib/db/uptime.ts";
import { prepareRegistrationReviewImport } from "../scripts/prepare-registration-review-import.mjs";
import { prepareDnsImport } from "../scripts/prepare-dns-import.mjs";
import {
  createPasswordAccount, getOrCreatePhoneAccount, getOrLinkOAuthAccount,
  hasAccountToken, issueAccountToken, redeemAccountToken, secretDigest,
} from "../src/lib/db/account-identity.ts";
import { createApiKey, deleteApiKey, findApiKeyOwner, listApiKeys, updateApiKey } from "../src/lib/db/api-key-store.ts";
import { getOwnedSubdomains } from "../src/lib/db/dns-store.ts";
import { registerSubdomain } from "../src/lib/dns/registration.ts";
import { editSubdomain, removeDnsSelection, removeSubdomain } from "../src/lib/dns/subdomain-changes.ts";
import { addManagedRecord, editManagedRecord, removeManagedRecord, setDynamicAddress } from "../src/lib/dns/records.ts";
import { qualifyRecordName } from "../src/lib/dns/record-name.ts";
import { rejectsRequestOrigin } from "../src/lib/security/request-origin.ts";
import { takeRateLimit } from "../src/lib/security/rate-limit.ts";
import {
  cleanPendingCertificates,
  getOwnershipCertificatePdf,
  saveOwnershipCertificate,
} from "../src/lib/db/ownership-certificates.ts";

test("isolates DNS names to the owned subdomain", () => {
  assert.equal(qualifyRecordName("@", "project", "umt.media"), "project.umt.media");
  assert.equal(qualifyRecordName("WWW", "project", "umt.media"), "www.project.umt.media");
  assert.equal(qualifyRecordName("_acme-challenge.project.umt.media.", "project", "umt.media"), "_acme-challenge.project.umt.media");
  assert.equal(qualifyRecordName("*.project.umt.media", "project", "umt.media"), "*.project.umt.media");
  assert.equal(qualifyRecordName("other.umt.media", "project", "umt.media"), null);
  assert.equal(qualifyRecordName("umt.media", "project", "umt.media"), null);
  assert.equal(qualifyRecordName("example.com.", "project", "umt.media"), null);
});

test("checks exact browser origins with stateless API clients supported", () => {
  const request = (headers, path = "/api/subdomains") =>
    new Request(`https://umt.media${path}`, { method: "POST", headers });
  assert.equal(rejectsRequestOrigin(request({ Origin: "https://umt.media" }), "https://umt.media"), false);
  assert.equal(rejectsRequestOrigin(request({ Origin: "https://project.umt.media" }), "https://umt.media"), true);
  assert.equal(rejectsRequestOrigin(request({ Referer: "https://umt.media/dashboard" }), "https://umt.media"), false);
  assert.equal(rejectsRequestOrigin(request({ Authorization: "Bearer example" }), "https://umt.media"), false);
  assert.equal(rejectsRequestOrigin(request({ Authorization: "Bearer example", Cookie: "session=example" }), "https://umt.media"), true);
  assert.equal(rejectsRequestOrigin(request({}, "/api/auth/register"), "https://umt.media"), true);
  assert.equal(rejectsRequestOrigin(new Request("https://umt.media/api/ddns/update", {
    headers: { Authorization: "Basic Zm9vOmJhcg==", "Sec-Fetch-Site": "same-site", Referer: "https://project.umt.media/" },
  }), "https://umt.media"), true);
  assert.equal(rejectsRequestOrigin(new Request("https://umt.media/api/nic/update", {
    headers: { Authorization: "Basic Zm9vOmJhcg==" },
  }), "https://umt.media"), false);
});

async function platformFor(t) {
  const platform = await getPlatformProxy({ configPath: "wrangler.jsonc", persist: false });
  t.after(() => platform.dispose());
  const migrations = new URL("../migrations/d1/", import.meta.url);
  for (const migration of (await readdir(migrations)).filter((file) => file.endsWith(".sql")).sort()) {
    const source = await readFile(new URL(migration, migrations), "utf8");
    const statements = source.split(";").map((entry) => entry.trim()).filter(Boolean);
    await platform.env.DB.batch(statements.map((statement) => platform.env.DB.prepare(statement)));
  }
  return platform;
}

test("applies D1 migrations and integrates private certificate storage", async (t) => {
  const platform = await platformFor(t);
  const { DB, STORAGE } = platform.env;

  const now = Math.floor(Date.now() / 1000);
  const root = {
    id: "primary",
    domain: "UMT.media",
    zone_id: "0".repeat(32),
    is_active: true,
    is_default: true,
    sort_order: 0,
    created_at: "2026-11-01T10:00:00+07:00",
  };
  const rows = preparePlatformImport({
    app_settings: [{ key: "registrationOpen", value: "true" }, { key: "siteName", value: "Legacy'" }],
    root_domains: [root],
  });
  assert.deepEqual(rows.counts, { app_settings: 1, root_domains: 1 });
  await DB.batch(rows.statements.map((statement) => DB.prepare(statement)));
  const domain = await DB.prepare("SELECT domain, created_at FROM root_domains").first();
  assert.equal(domain.domain, "umt.media");
  assert.equal(domain.created_at, "2026-11-01T03:00:00.000Z");
  assert.throws(() => preparePlatformImport({
    app_settings: [],
    root_domains: [root, { ...root, id: "another", domain: "another.example" }],
  }), /Resolve duplicate/);

  const count = await Promise.all(Array.from({ length: 16 }, () => takeRateLimit(DB, "test", 6, 60, now)));
  assert.equal(count.filter(Boolean).length, 6);
  assert.equal(await takeRateLimit(DB, "test", 6, 60, now + 60), true);

  await DB.prepare("INSERT INTO users(id, email) VALUES (?, ?)").bind("owner", "test@example.com").run();
  await assert.rejects(DB.prepare("INSERT INTO users(id, email) VALUES (?, ?)").bind("other", "TEST@example.com").run());
  await assert.rejects(DB.prepare("INSERT INTO activities(id, type, description, user_id) VALUES (?, ?, ?, ?)")
    .bind("invalid", "LOGIN", "unowned", "unknown").run());

  const payload = {
    certId: "CERT-project-12345678",
    ownerName: "Test owner",
    subdomain: "project",
    domain: "umt.media",
    fullDomain: "project.umt.media",
    target: "project.example",
    status: "ACTIVE",
    dnsMode: "STANDARD",
    ownerId: "project",
    issuedAt: new Date(now * 1000).toISOString(),
    issuer: "is-a-dev-umt",
  };
  await DB.prepare("INSERT INTO subdomains(id, user_id, name, domain) VALUES ('project','owner','project','umt.media')").run();
  const pdf = new TextEncoder().encode("%PDF-1.7\nFixture for local R2 integration.\n%%EOF\n");
  await assert.rejects(saveOwnershipCertificate(platform.env, payload, "owner", "0".repeat(64), new Uint8Array([0])));
  await saveOwnershipCertificate(platform.env, payload, "owner", "0".repeat(64), pdf);
  const object = await getOwnershipCertificatePdf(platform.env, payload.certId, "project", "owner");
  assert.equal(object.fullDomain, payload.fullDomain);
  assert.deepEqual(new Uint8Array(object.pdf), pdf);
  assert.equal(await getOwnershipCertificatePdf(platform.env, payload.certId, "project", "other"), null);
  assert.equal(await getOwnershipCertificatePdf(platform.env, payload.certId, "other", "owner"), null);

  const key = "certificates/pending.pdf";
  await STORAGE.put(key, pdf);
  await DB.prepare(`
    INSERT INTO ownership_certificates
      (cert_id, user_id, subdomain_id, object_key, size_bytes, payload, signature, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).bind("pending", "owner", "project", key, pdf.byteLength, "{}", "0".repeat(64), now - 3601).run();
  await cleanPendingCertificates(platform.env, now);
  assert.equal(await STORAGE.get(key), null);
  assert.equal(await DB.prepare("SELECT cert_id FROM ownership_certificates WHERE cert_id = 'pending'").first(), null);
  assert.ok(await getOwnershipCertificatePdf(platform.env, payload.certId, "project", "owner"));
});

test("D1 enforces account identity, one-time tokens, and session revocation", async (t) => {
  const { env: { DB } } = await platformFor(t);
  const cutoff = Math.floor(Date.now() / 1000);
  const creates = await Promise.all(Array.from({ length: 6 }, () =>
    createPasswordAccount(DB, { email: "member@example.com", name: "Member", password: "stored-password-hash" })));
  const accounts = creates.filter(Boolean);
  assert.equal(accounts.length, 1);
  const [user] = accounts;
  assert.deepEqual(await DB.prepare("SELECT requires_email_verification, email_verified FROM users WHERE id = ?")
    .bind(user.id).first(), { requires_email_verification: 0, email_verified: null });
  const oauth = {
    provider: "google", providerAccountId: "oauth-subject", verifiedEmail: user.email,
    name: "Member", image: null, allowCreate: true,
  };
  assert.equal(await getOrLinkOAuthAccount(DB, oauth), undefined);

  const verification = await issueAccountToken(DB, user, "verify-email", cutoff);
  assert.equal(await hasAccountToken(DB, verification, "reset-password", cutoff), false);
  const verify = () => redeemAccountToken(DB, verification, { purpose: "verify-email" }, cutoff);
  assert.equal((await Promise.all([verify(), verify(), verify()])).filter(Boolean).length, 1);
  assert.ok((await DB.prepare("SELECT email_verified FROM users WHERE id = ?").bind(user.id).first()).email_verified);
  assert.equal((await getOrLinkOAuthAccount(DB, oauth)).id, user.id);
  assert.equal((await getOrLinkOAuthAccount(DB, { ...oauth, verifiedEmail: "new-email@example.com" })).id, user.id);

  const reset = await issueAccountToken(DB, user, "reset-password", cutoff);
  const anotherReset = await issueAccountToken(DB, user, "reset-password", cutoff);
  const tokenRow = await DB.prepare("SELECT token_hash, recipient_email FROM account_tokens WHERE token_hash = ?")
    .bind(secretDigest(reset)).first();
  assert.equal(tokenRow.recipient_email, user.email);
  assert.notEqual(tokenRow.token_hash, reset);
  const changePassword = () => redeemAccountToken(DB, reset, { purpose: "reset-password", password: "new-password-hash" }, cutoff);
  assert.equal((await Promise.all([changePassword(), changePassword()])).filter(Boolean).length, 1);
  assert.equal(await hasAccountToken(DB, anotherReset, "reset-password", cutoff), false);
  const account = await DB.prepare("SELECT password, session_version FROM users WHERE id = ?").bind(user.id).first();
  assert.equal(account.password, "new-password-hash");
  assert.equal(account.session_version, 1);

  const expired = await issueAccountToken(DB, user, "reset-password", cutoff - 3601);
  assert.equal(await redeemAccountToken(DB, expired, { purpose: "reset-password", password: "unchanged" }, cutoff), false);
  const phones = await Promise.all(Array.from({ length: 5 }, () =>
    getOrCreatePhoneAccount(DB, "+12025550123", "phone_12025550123@phone.invalid", true)));
  assert.equal(new Set(phones.map((phone) => phone.id)).size, 1);
  const phoneId = phones[0].id;
  const newContact = "phone-contact@example.com";
  await DB.prepare("UPDATE users SET pending_email = ? WHERE id = ?").bind(newContact, phoneId).run();
  const link = await issueAccountToken(DB, { id: phoneId, email: newContact }, "verify-email", cutoff);
  assert.equal(await redeemAccountToken(DB, link, { purpose: "verify-email" }, cutoff), true);
  assert.equal((await DB.prepare("SELECT email FROM users WHERE id = ?").bind(phoneId).first()).email, newContact);
});

test("upgrades pending password signups without verifying their addresses or changing admin activation", async (t) => {
  const { env: { DB } } = await platformFor(t);
  await DB.prepare(`
    INSERT INTO users (id, email, password, role, requires_email_verification)
    VALUES ('member', 'member@example.com', 'stored-password-hash', 'USER', 1),
      ('admin', 'admin@example.com', 'stored-password-hash', 'ADMIN', 1)
  `).run();
  const migration = await readFile(new URL("../migrations/d1/0016_password_signup_without_email_verification.sql", import.meta.url), "utf8");
  await DB.prepare(migration).run();
  const { results } = await DB.prepare("SELECT id, requires_email_verification, email_verified FROM users ORDER BY id").all();
  assert.deepEqual(results, [
    { id: "admin", requires_email_verification: 1, email_verified: null },
    { id: "member", requires_email_verification: 0, email_verified: null },
  ]);
});

test("migrates account exports and protects API key quotas and tenant scope", async (t) => {
  const { env: { DB } } = await platformFor(t);
  const fixtureKey = "legacy-test-key-kept-by-client";
  const timestamp = "2026-11-01T10:00:00+07:00";
  const legacy = prepareAccountImport({
    users: [
      { id: "owner", email: "Owner@example.com", password: "fixture-password-hash", created_at: timestamp },
      { id: "other", email: "other@example.com", created_at: timestamp },
    ],
    api_keys: [{ id: "legacy-key", user_id: "owner", name: "Legacy", key: fixtureKey, scopes: ["dns:write"], created_at: timestamp }],
  });
  assert.equal(legacy.counts.api_key_scopes, 1);
  assert.ok(!legacy.statements.join(" ").includes(fixtureKey));
  await DB.batch(legacy.statements.map((statement) => DB.prepare(statement)));
  assert.equal(await findApiKeyOwner(DB, fixtureKey, "dns:read"), "owner");
  assert.equal(await findApiKeyOwner(DB, fixtureKey, "subdomains:write"), null);
  assert.equal(await findApiKeyOwner(DB, fixtureKey), null);
  assert.equal(await updateApiKey(DB, "other", "legacy-key", { scopes: ["webhooks:write"] }), false);
  assert.equal(await deleteApiKey(DB, "other", "legacy-key"), null);
  assert.equal((await listApiKeys(DB, "other")).length, 0);
  assert.equal((await listApiKeys(DB, "owner"))[0].key, fixtureKey.slice(0, 12) + "...");

  const concurrent = await Promise.all(Array.from({ length: 8 }, (_, index) =>
    createApiKey(DB, "owner", `new-key-${index}`, 3, { name: "Generated", scopes: ["dns:read"] })));
  assert.equal(concurrent.filter(Boolean).length, 2);
  const past = await createApiKey(DB, "other", "expiry-check-key", 1, { name: "Expiration", expiresAt: "2026-01-01T00:00:00.000Z" });
  assert.ok(past);
  assert.equal(await findApiKeyOwner(DB, "expiry-check-key", undefined, new Date(timestamp)), null);

  assert.equal(await updateApiKey(DB, "owner", "legacy-key", { scopes: ["subdomains:read"] }), true);
  assert.equal(await findApiKeyOwner(DB, fixtureKey, "dns:read"), null);
  assert.equal(await findApiKeyOwner(DB, fixtureKey, "subdomains:read"), "owner");
  await DB.prepare("UPDATE users SET is_banned = 1 WHERE id = 'owner'").run();
  assert.equal(await findApiKeyOwner(DB, fixtureKey, "subdomains:read"), null);
  assert.equal((await deleteApiKey(DB, "owner", "legacy-key")).name, "Legacy");
});

test("prepares DNS and activity imports with original provider and owner IDs", async (t) => {
  const { env: { DB } } = await platformFor(t);
  const timestamp = "2026-11-03T09:15:00+07:00";
  await DB.batch([
    DB.prepare("INSERT INTO users(id, email) VALUES ('owner','owner@example.com')"),
    DB.prepare("INSERT INTO root_domains(id, domain, zone_id) VALUES ('primary','umt.media',?)").bind("a".repeat(32)),
  ]);
  const registered = {
    id: "my-id", user_id: "owner", domain: "umt.media", name: "my-app", full_domain: "my-app.umt.media",
    type: "NS", status: "ACTIVE", proxied: false, dns_mode: "DELEGATED",
    nameservers: '["ns1.example.com"]', created_at: timestamp,
  };
  const record = {
    id: "record-id", subdomain_id: registered.id, type: "NS", name: "my-app",
    content: "ns1.example.com", ttl: 3600, proxied: false, status: "ACTIVE",
    cloudflare_id: "b".repeat(32), created_at: timestamp,
  };
  const queued = prepareDnsImport({
    subdomains: [registered], dns_records: [record],
    reserved_names: [{ id: "r1", name: "status" }],
    activities: [{
      id: "activity-id", type: "SUBDOMAIN_CREATED", description: "Owner's activity",
      user_id: "owner", subdomain_id: registered.id, created_at: timestamp, metadata: { blocked: false },
    }],
  });
  assert.deepEqual(queued.counts, { subdomains: 1, dns_records: 1, reserved_names: 1, activities: 1 });
  await DB.batch(queued.statements.map((statement) => DB.prepare(statement)));
  assert.equal((await DB.prepare("SELECT full_domain FROM subdomains WHERE id = 'my-id'").first()).full_domain, "my-app.umt.media");
  assert.equal((await DB.prepare("SELECT cloudflare_id FROM dns_records WHERE id = 'record-id'").first()).cloudflare_id, "b".repeat(32));
  assert.equal((await DB.prepare("SELECT description FROM activities WHERE id = 'activity-id'").first()).description, "Owner's activity");
  assert.throws(() => prepareDnsImport({ subdomains: [registered], dns_records: [] }), /missing its source DNS record/);
  assert.throws(() => prepareDnsImport({ subdomains: [], dns_records: [record] }), /absent subdomain/);
});

test("reserves subdomains atomically and reconciles provider timeouts without duplicating records", async (t) => {
  const { env: { DB } } = await platformFor(t);
  const zoneId = "0".repeat(32);
  await DB.batch([
    DB.prepare("INSERT INTO root_domains(id, domain, zone_id) VALUES ('root', 'umt.media', ?)").bind(zoneId),
    DB.prepare("INSERT INTO users(id, email) VALUES ('owner', 'owner@example.com'), ('other', 'other@example.com')"),
  ]);
  const claim = (name, userId = "owner", mode = "STANDARD") => ({
    userId, name, domain: "umt.media", zoneId, limit: 3, mode,
    records: mode === "DELEGATED" ?
      ["ns1.example.com", "ns2.example.com"].map((content) => ({
        name: name + ".umt.media", type: "NS", content, ttl: 3600,
      })) :
      [{ name: name + ".umt.media", type: "A", content: "192.0.2.1", ttl: 1 }],
  });
  const remoteRecords = new Map();
  let createCalls = 0;
  let simulatedFailure;
  const provider = {
    async listAtName(zone, name) {
      assert.equal(zone, zoneId);
      return remoteRecords.get(name) ?? [];
    },
    async createBatch(zone, records) {
      assert.equal(zone, zoneId);
      createCalls++;
      const saved = records.map((record, index) => ({
        ...record, id: (createCalls * 10 + index).toString(16).padStart(32, "0"),
      }));
      const name = records[0].name;
      remoteRecords.set(name, [...(remoteRecords.get(name) ?? []), ...saved]);
      if (simulatedFailure === "timeout") throw new Error("provider connection closed");
      if (simulatedFailure === "incomplete") return saved.slice(0, 1);
      return saved;
    },
  };

  const duplicate = await Promise.allSettled([
    registerSubdomain(DB, provider, claim("project")),
    registerSubdomain(DB, provider, claim("project", "other")),
  ]);
  assert.equal(duplicate.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(duplicate.find((result) => result.status === "rejected").reason.status, 409);
  assert.equal(createCalls, 1);
  const owned = duplicate.find((result) => result.status === "fulfilled").value.subdomain;
  const retry = await registerSubdomain(DB, provider, claim("project", owned.user_id));
  assert.equal(retry.created, false);
  assert.equal(retry.subdomain.id, owned.id);
  assert.equal((await getOwnedSubdomains(DB, owned.user_id === "owner" ? "other" : "owner", owned.id)).length, 0);

  simulatedFailure = "timeout";
  await assert.rejects(registerSubdomain(DB, provider, claim("delegate", "owner", "DELEGATED")), /connection closed/);
  const [pending] = (await getOwnedSubdomains(DB, "owner")).filter((s) => s.name === "delegate");
  assert.equal(pending.status, "PENDING");
  assert.deepEqual(pending.dns_records.map((row) => row.status), ["PENDING", "PENDING"]);
  await assert.rejects(registerSubdomain(DB, provider, claim("delegate", "owner", "DELEGATED")), { status: 409 });
  await DB.prepare("UPDATE dns_mutation_leases SET expires_at = 0 WHERE subdomain_id = ?").bind(pending.id).run();
  const recovered = await registerSubdomain(DB, provider, claim("delegate", "owner", "DELEGATED"));
  assert.equal(createCalls, 2);
  assert.equal(recovered.subdomain.status, "ACTIVE");
  assert.deepEqual([...recovered.subdomain.nameservers].sort(), ["ns1.example.com", "ns2.example.com"]);
  assert.equal(recovered.subdomain.dns_records.filter((row) => row.cloudflare_id).length, 2);

  simulatedFailure = "incomplete";
  await assert.rejects(registerSubdomain(DB, provider, claim("partial", "owner", "DELEGATED")), { status: 502 });
  assert.equal((await getOwnedSubdomains(DB, "owner")).find((row) => row.name === "partial").status, "PENDING");
  assert.equal(createCalls, 3);

  await assert.rejects(registerSubdomain(DB, provider, { ...claim("over-quota"), limit: 1 }), { status: 429 });
  await assert.rejects(registerSubdomain(DB, provider, { ...claim("wrong-zone"), limit: 10, zoneId: "f".repeat(32) }), { status: 409 });
  assert.equal(createCalls, 3);
});

test("keeps record mutations scoped to the owning zone and reconciles uncertain provider writes", async (t) => {
  const { env: { DB } } = await platformFor(t);
  const zoneId = "1".repeat(32);
  await DB.batch([
    DB.prepare("INSERT INTO root_domains(id, domain, zone_id) VALUES ('zone', 'umt.media', ?)").bind(zoneId),
    DB.prepare("INSERT INTO users(id, email) VALUES ('owner', 'owner@example.com'), ('other', 'other@example.com')"),
    DB.prepare(`INSERT INTO subdomains(id, user_id, name, domain, status)
      VALUES ('project', 'owner', 'project', 'umt.media', 'ACTIVE')`),
  ]);

  const calls = [];
  const remote = new Map();
  let outcome;
  const provider = {
    async findMarked(zone, name, comment) {
      assert.equal(zone, zoneId);
      calls.push("find");
      return [...remote.values()].filter((record) => record.name === name && record.comment === comment);
    },
    async get(zone, id) {
      assert.equal(zone, zoneId);
      calls.push("get");
      return remote.get(id) ?? null;
    },
    async create(zone, record) {
      assert.equal(zone, zoneId);
      calls.push("create");
      const saved = { ...record, id: crypto.randomUUID().replaceAll("-", "") };
      remote.set(saved.id, saved);
      if (outcome === "timeout") throw new Error("timeout after provider create");
      return saved;
    },
    async update(zone, id, record) {
      assert.equal(zone, zoneId);
      calls.push("update");
      const saved = { ...remote.get(id), ...record, id };
      remote.set(id, saved);
      if (outcome === "timeout") throw new Error("timeout after provider update");
      return saved;
    },
    async delete(zone, id) {
      assert.equal(zone, zoneId);
      calls.push("delete");
      if (outcome === "did not delete") return false;
      return remote.delete(id);
    },
  };
  const expireLease = () => DB.prepare("UPDATE dns_mutation_leases SET expires_at = 0 WHERE subdomain_id = 'project'").run();
  const add = (owner, input, quota = 2) => addManagedRecord(DB, provider, owner, "project", input, quota);
  const input = { type: "AAAA", name: "www", content: "2001:db8::1", ttl: 1 };
  await assert.rejects(add("other", input), { status: 404 });
  await assert.rejects(add("owner", { ...input, name: "other.umt.media" }), { status: 400 });
  await assert.rejects(add("owner", { ...input, content: "2001:::1" }), { status: 400 });
  assert.deepEqual(calls, []);

  outcome = "timeout";
  await assert.rejects(add("owner", input), /timeout after provider create/);
  const pending = await DB.prepare("SELECT * FROM dns_records").first();
  assert.equal(pending.status, "PENDING");
  assert.equal(pending.cloudflare_id, null);
  await expireLease();
  outcome = undefined;
  const { record } = await add("owner", input);
  assert.equal(record.name, "www.project.umt.media");
  assert.equal(record.status, "ACTIVE");
  assert.deepEqual(calls, ["create", "find"]);
  await assert.rejects(add("owner", { ...input, name: "next" }, 1), { status: 429 });
  await expireLease();

  const edit = (owner, patch) => editManagedRecord(DB, provider, owner, record.id, patch);
  const remove = (owner) => removeManagedRecord(DB, provider, owner, record.id);
  await assert.rejects(edit("other", { ttl: 600 }), { status: 404 });
  await assert.rejects(remove("other"), { status: 404 });
  assert.deepEqual(calls, ["create", "find"]);
  outcome = "timeout";
  const updatedContent = "2001:db8::2";
  await assert.rejects(edit("owner", { content: updatedContent }), /timeout after provider update/);
  assert.equal(await DB.prepare("SELECT content FROM dns_records").first("content"), input.content);
  assert.equal(await DB.prepare("SELECT content FROM dns_record_updates").first("content"), updatedContent);
  await expireLease();
  await assert.rejects(edit("owner", { content: "2001:db8::3" }), { status: 409 });
  assert.equal((await edit("owner", { content: updatedContent })).content, updatedContent);
  assert.equal(calls.filter((call) => call === "update").length, 1);
  assert.equal(await DB.prepare("SELECT count(*) AS count FROM dns_record_updates").first("count"), 0);

  const current = remote.get(record.cloudflare_id);
  remote.set(record.cloudflare_id, { ...current, name: "other.umt.media" });
  await assert.rejects(remove("owner"), { status: 409 });
  assert.equal(calls.includes("delete"), false);
  remote.set(record.cloudflare_id, current);
  outcome = "did not delete";
  await assert.rejects(remove("owner"), { status: 502 });
  assert.equal(await DB.prepare("SELECT count(*) AS count FROM dns_records").first("count"), 1);
  outcome = undefined;
  await expireLease();
  await remove("owner");
  assert.equal(await DB.prepare("SELECT count(*) AS count FROM dns_records").first("count"), 0);
  assert.equal(remote.size, 0);

  const setIp = (userId, ip) => setDynamicAddress(DB, provider, userId, "project.umt.media", "AAAA", ip, 2);
  await assert.rejects(setIp("other", input.content), { status: 404 });
  assert.equal((await setIp("owner", input.content)).changed, true);
  assert.equal((await setIp("owner", "2001:db8:0::1")).changed, false);
  assert.equal((await setIp("owner", updatedContent)).changed, true);
  assert.equal(remote.size, 1);
  assert.equal(await DB.prepare("SELECT content FROM dns_records").first("content"), updatedContent);
});

test("switches DNS mode atomically and reconciles partial bulk deletion within the owning zone", async (t) => {
  const { env: { DB } } = await platformFor(t);
  const zone = "1".repeat(32);
  const apex = "project.umt.media";
  const hexId = (input) => input.toString(16).padStart(32, "0");
  const initial = { id: hexId(1), name: apex, type: "A", content: "192.0.2.1", ttl: 1 };
  const child = { id: hexId(2), name: "www." + apex, type: "CNAME", content: "project.example", ttl: 1 };
  const unrelated = { id: hexId(3), name: "other.umt.media", type: "A", content: "192.0.2.2", ttl: 1 };
  await DB.batch([
    DB.prepare("INSERT INTO root_domains (id, domain, zone_id) VALUES ('root', 'umt.media', ?)").bind(zone),
    DB.prepare("INSERT INTO users (id, email) VALUES ('owner', 'owner@example.com'), ('other', 'other@example.com')"),
    DB.prepare(`INSERT INTO subdomains(id, user_id, name, domain, type, target, cloudflare_id, status) VALUES
      ('project', 'owner', 'project', 'umt.media', 'A', ?, ?, 'ACTIVE'),
      ('other-project', 'other', 'other', 'umt.media', 'A', ?, ?, 'ACTIVE')`)
      .bind(initial.content, initial.id, unrelated.content, unrelated.id),
    ...[["primary", "project", initial], ["child", "project", child], ["other-record", "other-project", unrelated]]
      .map(([id, subdomain, row]) => DB.prepare(`
        INSERT INTO dns_records (id, subdomain_id, name, type, content, cloudflare_id, status)
        VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE')
      `).bind(id, subdomain, row.name, row.type, row.content, row.id)),
  ]);

  const remote = new Map([initial, child, unrelated].map((record) => [record.id, record]));
  const batches = [];
  let calls = 0;
  let sequence = 500;
  let failure;
  const provider = {
    async listSubtree(candidateZone, name) {
      assert.equal(candidateZone, zone);
      calls++;
      return [...remote.values()].filter((record) => record.name === name || record.name.endsWith("." + name));
    },
    async applyBatch(candidateZone, { deletes, posts, patches = [] }) {
      assert.equal(candidateZone, zone);
      assert.ok(deletes.length + posts.length + patches.length <= 200);
      batches.push({ deletes, posts, patches });
      for (const id of deletes) assert.equal(remote.delete(id), true);
      const created = posts.map((record) => ({ ...record, id: hexId(sequence++) }));
      for (const record of created) remote.set(record.id, record);
      const patched = patches.map((record) => ({ ...remote.get(record.id), ...record }));
      for (const record of patched) remote.set(record.id, record);
      if (failure === "timeout-after-commit") throw new Error("provider timed out after committing");
      if (failure === "incomplete-response") return { deleted: deletes.slice(1), created };
      return { deleted: deletes, created, patched };
    },
  };
  const expire = () => DB.prepare("UPDATE dns_mutation_leases SET expires_at = 0 WHERE subdomain_id = 'project'").run();
  const nameservers = ["ns1.example.com", "ns2.example.com"];
  const delegate = { dnsMode: "DELEGATED", nameservers };
  const patch = (value) => editSubdomain(DB, provider, "owner", "project", value);
  const select = (ids) => removeDnsSelection(DB, provider, "owner", "RECORD", ids);

  await assert.rejects(editSubdomain(DB, provider, "other", "project", delegate), { status: 404 });
  await assert.rejects(removeSubdomain(DB, provider, "other", "project"), { status: 404 });
  assert.deepEqual((await select(["primary", "other-record"])).missing, ["other-record"]);
  assert.equal(calls, 0);

  const manual = { id: hexId(4), name: "manual." + apex, type: "TXT", content: "manual", ttl: 1 };
  remote.set(manual.id, manual);
  await assert.rejects(patch(delegate), { status: 409 });
  assert.equal(batches.length, 0);
  assert.equal(await DB.prepare("SELECT count(*) AS n FROM subdomain_dns_changes").first("n"), 0);
  remote.delete(manual.id);

  failure = "timeout-after-commit";
  await assert.rejects(patch(delegate), /provider timed out/);
  assert.equal(await DB.prepare("SELECT dns_mode FROM subdomains WHERE id = 'project'").first("dns_mode"), "STANDARD");
  assert.equal(batches.length, 1);
  assert.equal(batches[0].deletes.length, 2);
  assert.equal(batches[0].posts.length, 2);
  await expire();
  await assert.rejects(patch({ target: "192.0.2.33" }), { status: 409 });
  await assert.rejects(addManagedRecord(DB, {}, "owner", "project", {
    type: "TXT", name: "new", content: "sample", ttl: 1,
  }, 5), { status: 409 });
  failure = undefined;
  const delegated = await patch(delegate);
  assert.equal(delegated.dns_mode, "DELEGATED");
  assert.deepEqual([...delegated.nameservers].sort(), nameservers);
  assert.equal("zone_id" in delegated, false);
  assert.equal(batches.length, 1);

  const managed = await patch({ dnsMode: "STANDARD", target: "192.0.2.9", type: "A" });
  assert.equal(managed.dns_records.length, 1);
  assert.equal(managed.dns_records[0].content, "192.0.2.9");
  assert.equal(remote.size, 2);
  assert.equal(remote.get(unrelated.id), unrelated);

  const stable = await patch({ target: "192.0.2.10" });
  assert.equal(stable.dns_records[0].id, managed.dns_records[0].id);
  assert.equal(stable.dns_records[0].cloudflare_id, managed.dns_records[0].cloudflare_id);
  assert.equal(stable.target, "192.0.2.10");
  assert.equal(batches.at(-1).patches.length, 1);


  await DB.prepare(`
    WITH RECURSIVE fixture(idx) AS (VALUES(1) UNION ALL SELECT idx + 1 FROM fixture WHERE idx < 206)
    INSERT INTO dns_records (id, subdomain_id, name, type, content, cloudflare_id, status)
    SELECT 'txt-' || idx, 'project', 'x' || idx || '.project.umt.media', 'TXT', 'fixture',
      printf('%032x', 1000 + idx), 'ACTIVE' FROM fixture
  `).run();
  for (let index = 1; index <= 206; index++) {
    const record = { id: hexId(1000 + index), type: "TXT", name: "x" + index + "." + apex, content: "fixture", ttl: 1 };
    remote.set(record.id, record);
  }
  const group = [...Array.from({ length: 206 }, (_, index) => "txt-" + (index + 1)), managed.dns_records[0].id];
  failure = "incomplete-response";
  const partial = await select(group);
  assert.equal(partial.failed.status, 502);
  assert.equal(partial.deleted.length, 0);
  assert.equal(await DB.prepare("SELECT count(*) AS n FROM dns_records WHERE subdomain_id = 'project'").first("n"), 207);

  await expire();
  failure = undefined;
  const reconciled = await select(group);
  assert.equal(reconciled.failed, undefined);
  assert.equal(reconciled.deleted.length, 207);
  assert.equal(remote.size, 1);
  assert.equal(await DB.prepare("SELECT target FROM subdomains WHERE id = 'project'").first("target"), null);
  assert.equal((await select(group)).deleted.length, 207);

  await removeSubdomain(DB, provider, "owner", "project");
  assert.equal(await removeSubdomain(DB, provider, "owner", "project"), null);
  assert.equal((await removeDnsSelection(DB, provider, "owner", "DOMAIN", ["project"])).deleted.length, 1);
  await assert.rejects(removeSubdomain(DB, provider, "other", "project"), { status: 404 });
});

test("preserves review IDs, reviewer links and private metadata during D1 import", async (t) => {
  const { env: { DB } } = await platformFor(t);
  const when = "2026-11-27T13:25:10+07:00";
  const fixture = {
    kyc_verifications: [{
      id: "verification", user_id: "member", full_name: "Fixture O'Rourke", date_of_birth: "2001-09-10",
      address: "Fixture address", verification_status: "verified", verified_by: "reviewer",
      id_front_url: "legacy-fixture-reference", verified_at: when, created_at: when, updated_at: when,
    }],
    abuse_flags: [{
      id: "abuse", user_id: "member", subdomain_name: "fixture", target_domain: "umt.media",
      score: 63, signals: [{ name: "fixture", points: 63 }], verdict: "review_sync",
      review_status: "approved", reviewer_id: "reviewer", llm_verdict: { confidence: "high" },
      created_at: when, reviewed_at: when,
    }],
  };
  const prepared = prepareRegistrationReviewImport(fixture);
  assert.deepEqual(prepared.counts, { kyc_verifications: 1, abuse_flags: 1 });
  assert.throws(() => prepareRegistrationReviewImport({
    ...fixture, kyc_verifications: [...fixture.kyc_verifications, { ...fixture.kyc_verifications[0], id: "duplicate-owner" }],
  }), /Duplicate verification owners/);
  await DB.prepare("INSERT INTO users(id,email) VALUES ('member','member@example.com'),('reviewer','reviewer@example.com')").run();
  await DB.batch(prepared.statements.map((statement) => DB.prepare(statement)));
  const identity = await DB.prepare("SELECT full_name, id_front_url, verified_at, verified_by FROM kyc_verifications").first();
  assert.deepEqual(identity, {
    full_name: "Fixture O'Rourke", id_front_url: "legacy-fixture-reference",
    verified_at: "2026-11-27T06:25:10.000Z", verified_by: "reviewer",
  });
  const flag = await DB.prepare("SELECT signals, llm_verdict, reviewer_id FROM abuse_flags").first();
  assert.deepEqual(JSON.parse(flag.signals), fixture.abuse_flags[0].signals);
  assert.deepEqual(JSON.parse(flag.llm_verdict), fixture.abuse_flags[0].llm_verdict);
  assert.equal(flag.reviewer_id, "reviewer");
});

test("imports uptime ownership and records checks once per active lease", async (t) => {
  const { env: { DB } } = await platformFor(t);
  await DB.batch([
    DB.prepare("INSERT INTO users(id, email) VALUES ('member','member@example.com'), ('other','other@example.com')"),
    DB.prepare("INSERT INTO root_domains(id, domain, zone_id) VALUES ('root','umt.media',?)").bind("f".repeat(32)),
    DB.prepare("INSERT INTO subdomains(id, user_id, name, domain, status) VALUES ('site','member','site','umt.media','ACTIVE')"),
  ]);

  const time = new Date(Date.now() - 60_000).toISOString();
  const fixture = {
    uptime_monitors: [{
      id: "migration-monitor", user_id: "member", subdomain_id: "site", label: "Monitor",
      url: "https://site.umt.media/health", check_interval: 5, timeout: 30, is_active: true,
      last_status: "UP", last_checked_at: time, uptime_percentage: 100, created_at: time, updated_at: time,
    }],
    uptime_checks: [{
      id: "migration-check", monitor_id: "migration-monitor", status: "UP", status_code: 200,
      response_time_ms: 10, checked_at: time,
    }],
  };
  const bad = prepareUptimeImport({ ...fixture, uptime_monitors: [{ ...fixture.uptime_monitors[0], user_id: "other" }] });
  await assert.rejects(DB.batch(bad.statements.map((statement) => DB.prepare(statement))), /NOT NULL/);
  const imported = prepareUptimeImport(fixture);
  await DB.batch(imported.statements.map((statement) => DB.prepare(statement)));
  assert.equal((await listMonitors(DB, "member"))[0].subdomainName, "site");
  assert.deepEqual(await listMonitors(DB, "other"), []);

  const input = { label: "Check", url: "https://elsewhere.example/", checkInterval: 5, timeout: 30 };
  await assert.rejects(createMonitor(DB, "member", "site", input), { status: 400 });
  await assert.rejects(createMonitor(DB, "other", "site", input), { status: 404 });
  await assert.rejects(updateMonitor(DB, "member", "migration-monitor", { url: "https://site.umt.media:8443/" }), { status: 400 });

  let called = 0;
  const probe = async (url, options) => {
    called++;
    assert.equal(url, fixture.uptime_monitors[0].url);
    assert.equal(options.method, "HEAD");
    assert.equal(options.redirect, "manual");
    await new Promise((done) => setTimeout(done, 25));
    return new Response(null, { status: 503 });
  };
  await assert.rejects(runMonitorCheck(DB, "other", "migration-monitor", probe), { status: 404 });
  const results = await Promise.allSettled(Array.from({ length: 4 }, () => runMonitorCheck(DB, "member", "migration-monitor", probe)));
  const [checked] = results.filter((result) => result.status === "fulfilled");
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(checked.value.check.status, "DOWN");
  assert.equal(checked.value.recentChecks.length, 2);
  assert.equal(called, 1);
  assert.equal((await getAdminMonitors(DB, 1))[0].uptimePercentage, 50);

  const custom = await addCustomDomain(DB, "member", "elsewhere.example", "site");
  await assert.rejects(createMonitor(DB, "member", "site", input), { status: 400 });
  await verifyCustomDomain(DB, custom.id, "member", async () => "MATCH");
  const usingCustom = await createMonitor(DB, "member", "site", input);
  const check = await runMonitorCheck(DB, "member", usingCustom.id, async (url) => {
    assert.equal(url, input.url);
    return new Response(null, { status: 200 });
  });
  assert.equal(check.check.status, "UP");
  await deleteCustomDomain(DB, custom.id, "member");
  await assert.rejects(runMonitorCheck(DB, "member", usingCustom.id, probe), { status: 400 });

});

test("preserves support history, separates report owners and merges concurrent notification changes", async (t) => {
  const { env: { DB } } = await platformFor(t);
  await DB.prepare("INSERT INTO users(id, email) VALUES ('member','member@example.com'), ('other','other@example.com')").run();
  const time = "2026-11-26T11:59:00.000Z";
  const input = {
    contact_messages: [{
      id: "contact", user_id: "member", name: "Fixture O'Rourke", email: "fixture@example.com",
      subject: "Fixture topic", message: "Fixture message", status: "UNREAD", created_at: time,
    }],
    reports: [{
      id: "report", user_id: "member", type: "BUG", subject: "Bug", description: "Fixture description",
      status: "OPEN", priority: "MEDIUM", created_at: time,
    }],
    user_agreements: ["same-first", "same-second"].map((id) => ({
      id, user_id: "member", agreement_type: "aup", accepted_at: time, ip_address: null,
    })),
    user_notification_preferences: [{
      id: "preferences", user_id: "member", notify_by_sms: false,
      notify_on_dns_created: false, notify_on_plan_changed: null, created_at: time,
    }],
  };
  const prepared = prepareSupportImport(input);
  assert.deepEqual(prepared.counts, { contact_messages: 1, reports: 1, user_agreements: 2, user_notification_preferences: 1 });
  await DB.batch(prepared.statements.map((statement) => DB.prepare(statement)));
  assert.equal(await DB.prepare("SELECT count(*) AS count FROM user_agreements").first("count"), 2);
  assert.equal((await listContactMessages(DB, 1, "UNREAD"))[0].name, "Fixture O'Rourke");
  assert.equal((await setContactStatus(DB, "contact", "RESOLVED")).status, "RESOLVED");
  const newsletter = await createContact(DB, { name: "Fixture", email: "news@example.com", subject: "News", message: "Fixture" });
  assert.equal((await listContactMessages(DB, 1, "UNREAD"))[0].id, newsletter.id);
  assert.deepEqual(await listReports(DB, 1, undefined, "other"), []);
  assert.equal((await listReports(DB, 1, "OPEN", "member"))[0].id, "report");
  assert.equal((await updateReport(DB, "report", { status: "RESOLVED" })).user_id, "member");
  assert.equal((await listReports(DB, 1, "RESOLVED"))[0].user.email, "member@example.com");

  await Promise.all([
    setNotificationPreferences(DB, "member", { notify_by_sms: true }),
    setNotificationPreferences(DB, "member", { notify_on_dns_updated: false }),
    getNotificationPreferences(DB, "other", true),
  ]);
  const preferences = await getNotificationPreferences(DB, "member");
  assert.equal(preferences.id, "preferences");
  assert.equal(preferences.notify_on_dns_created, false);
  assert.equal(preferences.notify_on_dns_updated, false);
  assert.equal(preferences.notify_by_sms, true);
  assert.equal(preferences.notify_on_plan_changed, true);
  assert.equal((await getNotificationPreferences(DB, "other")).notify_by_sms, false);
});

test("retains historical domain verification tokens and permits only one DNS-proven owner", async (t) => {
  const { env: { DB } } = await platformFor(t);
  await DB.batch([
    DB.prepare("INSERT INTO users(id, email) VALUES ('member','member@example.com'), ('other','other@example.com')"),
    DB.prepare("INSERT INTO root_domains(id, domain, zone_id) VALUES ('root','umt.media',?)").bind("e".repeat(32)),
    DB.prepare("INSERT INTO subdomains(id, user_id, name, domain, status) VALUES ('site','member','site','umt.media','ACTIVE')"),
  ]);
  const when = "2026-11-19T20:16:00+07:00";
  const legacy = {
    custom_domains: [{
      id: "legacy-domain", user_id: "member", subdomain_id: "site", domain: "historical.example",
      verification_status: "VERIFIED", verification_token: "existing-token", ssl_status: "ACTIVE",
      created_at: when, updated_at: when,
    }],
    certificates: [{
      id: "legacy-cert", cert_id: "CERT-site-12345678", owner_name: "Member", owner_email: "private@example.com",
      subdomain_id: "site", subdomain_name: "site", domain: "umt.media", full_domain: "site.umt.media",
      target: "192.0.2.16", status: "ACTIVE", dns_mode: "STANDARD", signature: "f".repeat(64),
      issued_at: when, created_at: when,
    }],
  };
  const wrongOwner = prepareCustomDomainImport({ custom_domains: [{ ...legacy.custom_domains[0], user_id: "other" }] });
  await assert.rejects(DB.batch(wrongOwner.statements.map((sql) => DB.prepare(sql))), /NOT NULL/);
  const imported = prepareCustomDomainImport(legacy);
  await DB.batch(imported.statements.map((sql) => DB.prepare(sql)));
  assert.equal((await getCustomDomains(DB, "member"))[0].verificationToken, "existing-token");
  assert.equal(await DB.prepare("SELECT issued_at FROM legacy_certificates").first("issued_at"), "2026-11-19T13:16:00.000Z");

  await assert.rejects(addCustomDomain(DB, "other", "https://new.example/", "site"), { status: 404 });
  await assert.rejects(addCustomDomain(DB, "other", "site.umt.media", null), { status: 409 });
  const pending = await addCustomDomain(DB, "other", "new.example", null);
  const claim = await addCustomDomain(DB, "member", "https://New.Example/start", "site");
  assert.equal(claim.domain, "new.example");
  assert.notEqual(pending.verification_token, claim.verification_token);
  await assert.rejects(verifyCustomDomain(DB, claim.id, "other", async () => "MATCH"), { status: 404 });
  await assert.rejects(verifyCustomDomain(DB, claim.id, "member", async () => "UNAVAILABLE"), { status: 503 });
  assert.equal((await getCustomDomains(DB, "member")).find((row) => row.id === claim.id).verificationStatus, "PENDING");
  await verifyCustomDomain(DB, claim.id, "member", async (domain, token) => {
    assert.equal(domain, "new.example");
    assert.equal(token, claim.verification_token);
    return "MATCH";
  });
  await assert.rejects(verifyCustomDomain(DB, pending.id, "other", async () => "MATCH"), { status: 409 });
  assert.equal(await deleteCustomDomain(DB, claim.id, "other"), false);
  assert.equal(await deleteCustomDomain(DB, claim.id, "member"), true);
});

test("validates Cashfree signatures over the timestamp and exact request bytes", async () => {
  const timestamp = "1795795200123";
  const body = '{"data":{"amount":199.00,"subject":"fixture UTF-8"}}';
  const secret = "fixture-key-for-local-test";
  const encode = (value) => new TextEncoder().encode(value);
  const signed = createHmac("sha256", secret).update(timestamp + body).digest("base64");
  assert.equal(await cashfreeSignatureMatches(signed, timestamp, encode(body), secret), true);
  assert.equal(await cashfreeSignatureMatches(signed, timestamp, encode(JSON.stringify(JSON.parse(body))), secret), false);
  assert.equal(await cashfreeSignatureMatches(signed, timestamp, encode(body), "other-key"), false);
  assert.equal(await cashfreeSignatureMatches(signed, "unspecified", encode(body), secret), false);
});

test("reserves checkout once, confirms exact payments atomically and preserves the highest current entitlement", async (t) => {
  const { env: { DB } } = await platformFor(t);
  await DB.prepare("INSERT INTO users(id, email) VALUES ('member','member@example.com'), ('other','other@example.com')").run();
  assert.equal(toMinorUnits(99.95), 9995);
  assert.throws(() => toMinorUnits(0.001), { status: 400 });
  const created = "2026-11-20T20:01:00+07:00";
  const billingImport = prepareBillingImport({
    subscriptions: [{
      id: "historical", user_id: "other", plan: "SILVER", order_id: "ORD-HISTORICAL",
      order_amount: "99.99", status: "ACTIVE", paid_at: created, created_at: created,
    }],
    plan_configs: [{ id: "silver-config", plan_id: "SILVER", name: "Silver fixture",
      price: "199.65", features: ["Fixture"], created_at: created }],
  });
  await DB.batch(billingImport.statements.map((sql) => DB.prepare(sql)));
  assert.equal((await findOrder(DB, "ORD-HISTORICAL", "other")).order_amount_minor, 9999);
  assert.equal(await findActiveOrder(DB, "other", true, "2026-11-22T00:00:00.000Z"), null);
  assert.equal((await readPlans(DB)).find((plan) => plan.id === "SILVER").price, 199.65);
  await assert.rejects(savePlan(DB, "BRONZE", { name: "Fixture", description: "", price: 1, features: [] }), { status: 400 });

  const now = Date.parse("2026-11-25T00:00:00.000Z");
  const newOrder = (plan, priceMinor, mode = "prod") => reserveOrder(DB, {
    userId: "member", plan, priceMinor, mode, includeTest: false,
  }, now);
  const reserved = await Promise.all(Array.from({ length: 6 }, () => newOrder("SILVER", 19965)));
  assert.equal(reserved.filter((result) => result.created).length, 1);
  assert.equal(new Set(reserved.map((result) => result.row.id)).size, 1);
  const silver = reserved[0].row;
  assert.equal((await newOrder("SILVER", 29900)).row.order_amount_minor, 19965);
  assert.equal(await findOrder(DB, silver.order_id, "other"), null);
  const gold = (await newOrder("GOLD", 49900)).row;
  const sandbox = (await newOrder("GOLD", 49900, "test")).row;
  const evidence = (row, paymentId) => ({
    orderId: row.order_id, paymentId, amount: row.order_amount_minor / 100,
    currency: "INR", paidAt: new Date(now + 1000).toISOString(), mode: row.payment_mode,
  });

  await assert.rejects(applyConfirmedPayment(DB, silver, { ...evidence(silver, "silver-pg"), amount: 1 }, false, now + 2000), { status: 409 });
  await assert.rejects(applyConfirmedPayment(DB, silver, { ...evidence(silver, "silver-pg"), currency: "USD" }, false, now + 2000), { status: 409 });
  await assert.rejects(applyConfirmedPayment(DB, silver, { ...evidence(silver, "silver-pg"), mode: "test" }, false, now + 2000), { status: 409 });
  assert.equal((await findOrder(DB, silver.order_id)).status, "PENDING");

  const duplicate = await Promise.all(Array.from({ length: 6 }, () =>
    applyConfirmedPayment(DB, gold, evidence(gold, "gold-pg"), false, now + 2000)));
  assert.equal(duplicate.filter((result) => result.changed).length, 1);
  assert.equal(await DB.prepare("SELECT count(*) AS total FROM activities WHERE user_id='member'").first("total"), 1);
  await assert.rejects(applyConfirmedPayment(DB, silver, evidence(silver, "gold-pg"), false, now + 2000), { status: 409 });
  await applyConfirmedPayment(DB, silver, evidence(silver, "silver-pg"), false, now + 2000);
  await applyConfirmedPayment(DB, sandbox, evidence(sandbox, "sandbox-pg"), false, now + 2000);
  assert.equal(await DB.prepare("SELECT plan FROM users WHERE id='member'").first("plan"), "GOLD");

  await cancelSubscription(DB, gold.id, false, "2026-11-25T00:01:00.000Z");
  assert.equal(await DB.prepare("SELECT plan FROM users WHERE id='member'").first("plan"), "SILVER");
  const replay = await applyConfirmedPayment(DB, gold, evidence(gold, "gold-pg"), false, now + 8000);
  assert.equal(replay.changed, false);
  assert.equal(replay.row.status, "CANCELLED");
  assert.equal((await findActiveOrder(DB, "member", true, "2026-11-26T00:00:00.000Z")).plan, "GOLD");
  await expireOwnedSubscriptions(DB, "member", false, "2026-12-26T00:00:00.000Z");
  assert.equal(await DB.prepare("SELECT plan FROM users WHERE id='member'").first("plan"), "BRONZE");
  const admin = await listAdminOrders(DB, "CANCELLED", 1, 10);
  assert.equal(admin.total, 1);
  assert.equal(admin.subscriptions[0].order_id, gold.order_id);
});

test("queues webhook retries in D1, masks secrets and blocks destinations outside approved hosts", async (t) => {
  const { env: { DB } } = await platformFor(t);
  await DB.prepare("INSERT INTO users(id, email) VALUES ('owner','owner@example.com'), ('other','other@example.com')").run();
  const now = "2026-11-26T11:00:00.000Z";
  const exported = prepareWebhookImport({
    webhooks: [{
      id: "existing-hook", user_id: "owner", url: "https://hooks.example/path",
      events: ["dns.created", "dns.created"], secret: "fixture-signing-secret", created_at: now,
    }],
    webhook_deliveries: [{
      id: "old-log", webhook_id: "existing-hook", event: "dns.created", url: "https://hooks.example/path",
      status: 200, ok: true, request_body: "old body", response_body: "old result",
      duration_ms: 10, attempt: 1, max_retries: 3, created_at: now,
    }],
  });
  await DB.batch(exported.statements.map((sql) => DB.prepare(sql)));
  assert.equal((await listWebhooks(DB, "owner", false))[0].secret, null);
  assert.equal((await listWebhooks(DB, "owner", true))[0].secret, "fixture-signing-secret");
  assert.deepEqual(await listWebhooks(DB, "other", true), []);
  await assert.rejects(validateWebhookTarget(DB, "owner", "https://unapproved.example/path"), { status: 400 });
  await assert.rejects(validateWebhookTarget(DB, "owner", "https://umt.media/api/", { allowedHosts: "umt.media" }), { status: 400 });
  assert.equal(await validateWebhookTarget(DB, "owner", "https://hooks.example/path", { allowedHosts: "hooks.example" }),
    "https://hooks.example/path");

  const hook = await createWebhook(DB, "owner", { url: "https://hooks.example/path", events: ["dns.created"] }, 1);
  assert.equal(hook, null);
  assert.equal(await enqueueWebhooks(DB, "owner", "dns.updated", {}), 0);
  assert.equal(await enqueueWebhooks(DB, "owner", "dns.created", { type: "TXT" }), 1);

  const requests = [];
  const dispatch = async () => dispatchWebhooks(DB, { allowedHosts: "hooks.example", fetch: async (url, input) => {
    const headers = new Headers(input.headers);
    assert.equal(url, "https://hooks.example/path");
    assert.equal(input.redirect, "manual");
    assert.equal(headers.get("X-is-a-dev-umt-Signature-256"),
      createHmac("sha256", "fixture-signing-secret").update(input.body).digest("hex"));
    requests.push(headers.get("X-is-a-dev-umt-Delivery-Id"));
    return new Response("fixture response", { status: requests.length === 1 ? 503 : 200 });
  } });
  await Promise.all([dispatch(), dispatch()]);
  assert.equal(requests.length, 1);
  await DB.prepare("UPDATE webhook_jobs SET due_at = 0").run();
  await dispatch();
  assert.equal(requests.length, 2);
  assert.ok(requests[0]);
  assert.equal(requests[0], requests[1]);
  assert.equal(await DB.prepare("SELECT count(*) AS n FROM webhook_jobs").first("n"), 0);
  assert.deepEqual((await listDeliveries(DB, "owner", 10, "existing-hook")).map((row) => row.ok), [true, false, true]);
  assert.deepEqual(await listDeliveries(DB, "other", 10, "existing-hook"), []);

  await enqueueWebhooks(DB, "owner", "dns.created", {});
  await updateWebhook(DB, "existing-hook", "owner", { is_active: false });
  await dispatch();
  assert.equal(requests.length, 2);
});

test("preserves assistant history and rebuilds the searchable D1 index atomically", async (t) => {
  const { env: { DB } } = await platformFor(t);
  await DB.prepare("INSERT INTO users(id, email) VALUES ('owner','owner@example.com'), ('other','other@example.com')").run();
  const created = "2026-11-26T09:00:00.000Z";
  const original = prepareAssistantImport({
    conversations: [{ id: "private", user_id: "owner", title: "DNS question", created_at: created, updated_at: created }],
    messages: [{ id: "question", conversation_id: "private", role: "user", content: "Private question",
      tool_args: { plan: "BRONZE" }, created_at: created }],
    knowledge_chunks: [{ id: "original", chunk_text: "Use DNS records for domain verification.",
      metadata: { source: "domain_verification" }, created_at: created }],
  });
  await DB.batch(original.statements.map((sql) => DB.prepare(sql)));
  assert.equal((await listConversations(DB, "owner", 10, 0)).conversations.length, 1);
  assert.equal((await listConversations(DB, "other", 10, 0)).total, 0);
  assert.equal(await readConversation(DB, "other", "private", 10, 0), null);
  assert.deepEqual((await readConversation(DB, "owner", "private", 10, 0)).messages[0].tool_args, { plan: "BRONZE" });
  assert.equal(await renameConversation(DB, "other", "private", "Changed"), null);
  assert.equal(await deleteConversation(DB, "other", "private"), null);
  assert.equal((await searchAssistantKnowledge(DB, "DNS verification"))[0].id, "original");
  assert.deepEqual(await searchAssistantKnowledge(DB, '"*()--'), []);
  const article = { id: "new", chunk_text: "Manage GitHub Pages using a CNAME record.", metadata: { source: "hosting" } };
  await assert.rejects(replaceKnowledge(DB, [article, article]), /UNIQUE/);
  assert.equal((await searchAssistantKnowledge(DB, "verification"))[0].id, "original");
  await replaceKnowledge(DB, [article]);
  assert.equal((await searchAssistantKnowledge(DB, "GitHub CNAME"))[0].id, "new");
  assert.deepEqual(await searchAssistantKnowledge(DB, "verification"), []);
  await deleteConversation(DB, "owner", "private");
  assert.equal(await DB.prepare("SELECT count(*) AS total FROM messages").first("total"), 0);
});

test("retries account deletion across DNS and private R2 without touching another account", async (t) => {
  const { env } = await platformFor(t);
  const { DB, STORAGE } = env;
  const zoneId = "1".repeat(32);
  const cfId = "2".repeat(32);
  await DB.batch([
    DB.prepare("INSERT INTO users(id, email) VALUES ('owner','owner@example.com'), ('other','other@example.com')"),
    DB.prepare("INSERT INTO root_domains(id, domain, zone_id) VALUES ('root','umt.media',?)").bind(zoneId),
    DB.prepare("INSERT INTO subdomains(id, user_id, name, domain, type, status) VALUES ('site','owner','site','umt.media','A','ACTIVE')"),
    DB.prepare("INSERT INTO subdomains(id, user_id, name, domain, type, status) VALUES ('other-site','other','other','umt.media','A','ACTIVE')"),
    DB.prepare(`INSERT INTO dns_records(id, subdomain_id, type, name, content, status, cloudflare_id)
      VALUES ('dns','site','A','site.umt.media','192.0.2.5','ACTIVE',?)`).bind(cfId),
    DB.prepare("INSERT INTO conversations(id,user_id,title) VALUES ('owned-chat','owner','Owner'),('other-chat','other','Other')"),
  ]);
  const certificate = {
    certId: "CERT-site-12345678", ownerName: "Owner", ownerId: "site",
    subdomain: "site", domain: "umt.media", fullDomain: "site.umt.media", target: "192.0.2.5",
    status: "ACTIVE", dnsMode: "STANDARD", issuedAt: new Date().toISOString(), issuer: "is-a-dev-umt",
  };
  const pdf = new TextEncoder().encode("%PDF-1.4\nfixture\n");
  await saveOwnershipCertificate(env, certificate, "owner", "a".repeat(64), pdf);
  await assert.rejects(saveOwnershipCertificate(env, { ...certificate, certId: "CERT-other-12345678" }, "other", "b".repeat(64), pdf));
  await saveOwnershipCertificate(env, { ...certificate, certId: "CERT-other-12345678", ownerId: "other-site" }, "other", "b".repeat(64), pdf);
  const key = await DB.prepare("SELECT object_key FROM ownership_certificates WHERE user_id = 'owner'").first("object_key");
  let remote = [{ id: cfId, type: "A", name: "site.umt.media", content: "192.0.2.5", ttl: 1 }];
  let calls = 0;
  const provider = {
    async listSubtree(zone, host) {
      assert.equal(zone, zoneId);
      assert.equal(host, "site.umt.media");
      return remote;
    },
    async applyBatch(_zone, { deletes }) {
      calls++;
      assert.deepEqual(deletes, [cfId]);
      remote = [];
      throw new Error("provider disconnected after applying deletions");
    },
  };
  await assert.rejects(deleteAccount(env, provider, "owner"), { status: 503 });
  assert.ok(await STORAGE.head(key));
  assert.ok(await DB.prepare("SELECT 1 FROM account_deletions WHERE user_id = 'owner'").first());
  await assert.rejects(saveOwnershipCertificate(env, { ...certificate, certId: "CERT-site-87654321" }, "owner", "a".repeat(64), pdf));
  await DB.prepare("UPDATE dns_mutation_leases SET expires_at = 0 WHERE subdomain_id = 'site'").run();
  await deleteAccount(env, provider, "owner");
  assert.equal(calls, 1);
  assert.equal(await STORAGE.head(key), null);
  assert.equal(await DB.prepare("SELECT 1 FROM users WHERE id = 'owner'").first(), null);
  assert.equal(await DB.prepare("SELECT 1 FROM conversations WHERE user_id = 'owner'").first(), null);
  assert.ok(await DB.prepare("SELECT 1 FROM conversations WHERE user_id = 'other'").first());
  assert.ok(await DB.prepare("SELECT 1 FROM ownership_certificates WHERE user_id = 'other'").first());
});
