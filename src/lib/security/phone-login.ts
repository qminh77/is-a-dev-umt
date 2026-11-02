import "server-only";
import { randomInt } from "node:crypto";
import { getD1 } from "../db";
import { hashKey, takeRateLimit } from "./rate-limit";

export const phonePattern = /^\+[1-9]\d{6,14}$/;

async function privateHash(value: string) {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error("NEXTAUTH_SECRET is required for phone authentication");

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, encoder.encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const phoneKey = (phone: string) => privateHash(`phone:${phone}`);
const otpHash = (phone: string, code: string) => privateHash(`otp:${phone}:${code}`);
const nowSeconds = () => Math.floor(Date.now() / 1000);

export async function issuePhoneOtp(phone: string) {
  const database = getD1();
  const key = await phoneKey(phone);
  if (!(await takeRateLimit(database, `sms:${key}`, 1, 30))) return null;
  if (!(await takeRateLimit(database, `sms-hour:${key}`, 5, 3600))) return null;

  const code = randomInt(100000, 1000000).toString();
  const challengeId = crypto.randomUUID();
  await database.prepare(`
    INSERT INTO phone_challenges (phone_key, challenge_id, code_hash, expires_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT (phone_key) DO UPDATE SET
      challenge_id = excluded.challenge_id,
      code_hash = excluded.code_hash,
      expires_at = excluded.expires_at,
      attempts = 0,
      used = 0
  `).bind(key, challengeId, await otpHash(phone, code), nowSeconds() + 300).run();
  return { code, challengeId };
}

export async function discardPhoneOtp(phone: string, challengeId: string) {
  await getD1().prepare("DELETE FROM phone_challenges WHERE phone_key = ? AND challenge_id = ?")
    .bind(await phoneKey(phone), challengeId).run();
}

export async function consumePhoneOtp(phone: string, code: string) {
  const row = await getD1().prepare(`
    UPDATE phone_challenges
    SET attempts = attempts + 1, used = CASE WHEN code_hash = ?1 THEN 1 ELSE 0 END
    WHERE phone_key = ?2 AND expires_at > ?3 AND attempts < 5 AND used = 0
    RETURNING used
  `).bind(await otpHash(phone, code), await phoneKey(phone), nowSeconds()).first<{ used: number }>();
  return row?.used === 1;
}

export async function issuePhoneLoginGrant(phone: string, userId: string) {
  const token = crypto.randomUUID();
  await getD1().prepare(`
    INSERT INTO phone_login_grants (token_hash, phone_key, user_id, expires_at)
    VALUES (?, ?, ?, ?)
  `).bind(await hashKey(token), await phoneKey(phone), userId, nowSeconds() + 60).run();
  return token;
}

export async function consumePhoneLoginGrant(phone: string, token: string) {
  if (!phonePattern.test(phone) || !/^[a-f0-9-]{36}$/.test(token)) return null;
  return getD1().prepare(`
    DELETE FROM phone_login_grants WHERE token_hash = ? AND phone_key = ? AND expires_at > ?
    RETURNING user_id
  `).bind(await hashKey(token), await phoneKey(phone), nowSeconds()).first<{ user_id: string }>();
}
