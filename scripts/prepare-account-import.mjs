import { createHash } from "node:crypto";
import { z } from "zod";
import { checkUnique, insert, runImportCli } from "./d1-import-utils.mjs";

const text = z.string().refine((value) => !value.includes("\0"));
const instant = z.iso.datetime({ offset: true }).transform((value) => new Date(value).toISOString());
const id = text.min(1).max(128);
const token = text.min(1).max(256);
const emptyAsNull = text.nullish().transform((value) => value || null);
const digest = (value) => createHash("sha256").update(value).digest("hex");

const sourceSchema = z.object({
  users: z.array(z.object({
    id,
    email: text.min(1).max(254).transform((value) => value.trim().toLowerCase()).pipe(z.string().min(1)),
    name: emptyAsNull,
    image: emptyAsNull,
    phone: emptyAsNull,
    password: emptyAsNull,
    email_verified: instant.nullish(),
    role: z.string().toUpperCase().pipe(z.enum(["USER", "ADMIN", "SUPER_ADMIN"])).default("USER"),
    plan: text.default("BRONZE"),
    is_active: z.boolean().default(true),
    is_banned: z.boolean().default(false),
    max_subdomains: z.number().int().min(0).default(10),
    max_dns_records: z.number().int().min(0).default(50),
    created_at: instant,
    updated_at: instant.optional(),
  })),
  api_keys: z.array(z.object({
    id, user_id: id, name: text, key: token,
    scopes: z.array(text.min(1).max(64)).max(64).nullish(),
    description: text.nullish(), expires_at: instant.nullish(), last_used: instant.nullish(), created_at: instant,
  })),
  oauth_accounts: z.array(z.object({
    provider: z.enum(["github", "google"]), provider_account_id: id, user_id: id,
  })).default([]),
  password_reset_tokens: z.array(z.object({
    token: z.string().regex(/^[a-f0-9]{64}$/), user_id: id,
    expires_at: instant, created_at: instant, used: z.boolean(),
  })).default([]),
});

export function prepareAccountImport(input) {
  const parsed = sourceSchema.safeParse(input);
  if (!parsed.success) {
    throw new Error("Invalid account export fields: " + parsed.error.issues.map((issue) => issue.path.join(".")).join(", "));
  }
  const { users, api_keys, oauth_accounts, password_reset_tokens } = parsed.data;
  checkUnique(users, (row) => row.id, "user IDs");
  checkUnique(users, (row) => row.email, "user emails");
  checkUnique(users.filter(({ phone }) => phone), (row) => row.phone, "phone numbers");
  checkUnique(api_keys, (row) => row.id, "API key IDs");
  checkUnique(api_keys, (row) => row.key, "API keys");
  checkUnique(oauth_accounts, (row) => JSON.stringify([row.provider, row.provider_account_id]), "OAuth account IDs");
  checkUnique(password_reset_tokens, (row) => row.token, "password reset tokens");

  const byUserId = new Map(users.map((user) => [user.id, user]));
  if ([...api_keys, ...oauth_accounts, ...password_reset_tokens].some(({ user_id }) => !byUserId.has(user_id))) {
    throw new Error("Account export contains rows without their user");
  }

  const scopes = api_keys.flatMap(({ id, scopes }) =>
    [...new Set(scopes ?? [])].map((scope) => ({ api_key_id: id, scope })));
  const statements = [
    ...users.map(({ updated_at, email_verified, ...row }) => insert("users", {
      ...row, updated_at: updated_at ?? row.created_at, email_verified: email_verified ?? null,
    })),
    ...api_keys.map((row) => insert("api_keys", {
      id: row.id, user_id: row.user_id, name: row.name, description: row.description ?? "",
      expires_at: row.expires_at, last_used: row.last_used, created_at: row.created_at,
      key_hash: digest(row.key), key_prefix: row.key.slice(0, 12),
    })),
    ...scopes.map((row) => insert("api_key_scopes", row)),
    ...oauth_accounts.map((row) => insert("oauth_accounts", row)),
    ...password_reset_tokens.map((row) => insert("account_tokens", {
      token_hash: digest(row.token), user_id: row.user_id, purpose: "reset-password",
      created_at: Math.floor(Date.parse(row.created_at) / 1000),
      expires_at: Math.floor(Date.parse(row.expires_at) / 1000),
      used_at: row.used ? Math.floor(Date.parse(row.created_at) / 1000) : null,
      recipient_email: byUserId.get(row.user_id).email,
    })),
  ];

  return {
    counts: {
      users: users.length, api_keys: api_keys.length, api_key_scopes: scopes.length,
      oauth_accounts: oauth_accounts.length, account_tokens: password_reset_tokens.length,
    },
    statements,
  };
}

await runImportCli(import.meta.url, prepareAccountImport);
