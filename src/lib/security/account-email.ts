import "server-only";
import { z } from "zod";
import { brand } from "../brand";
import { getD1 } from "../db";
import { issueAccountToken } from "../db/account-identity";
import { sendEmail, sendPasswordResetEmail } from "../email";
import { takeRateLimit } from "./rate-limit";

export const accountEmail = z.string().trim().max(254).toLowerCase().pipe(z.email());
export const accountToken = z.string().regex(/^[0-9a-f]{64}$/);
export const accountPassword = z.string().min(8).max(72)
  .refine((value) => new TextEncoder().encode(value).length <= 72);

type EmailPurpose = "verify-email" | "reset-password";

export async function sendAccountEmail(user: { id: string; email: string }, purpose: EmailPurpose) {
  const db = getD1();
  if (!(await takeRateLimit(db, `account-email:${purpose}:${user.id}`, 3, 3600))) return false;
  const token = await issueAccountToken(db, user, purpose);
  const path = purpose === "reset-password" ? "/auth/reset-password" : "/auth/verify";
  const link = new URL(path, process.env.APP_URL ?? process.env.NEXTAUTH_URL ?? brand.url);
  link.searchParams.set("token", token);

  if (purpose === "reset-password") return sendPasswordResetEmail(user.email, link.href);

  const href = link.href.replace(/[&"<>]/g, (value) => ({
    "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;",
  })[value] ?? value);
  return sendEmail(
    user.email,
    `Verify your ${brand.name} email address`,
    `<p>Confirm your email address to sign in to ${brand.name}.</p>
     <p><a href="${href}">Verify email address</a></p>
     <p>The link expires after 24 hours.</p>`,
  );
}
