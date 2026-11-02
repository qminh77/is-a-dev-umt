import type { Account, NextAuthOptions, Profile } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import GitHubProvider from "next-auth/providers/github";
import GoogleProvider from "next-auth/providers/google";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { getD1 } from "./db";
import { getOAuthUserId, getOrLinkOAuthAccount, secretDigest } from "./db/account-identity";
import { getPasswordAccount, getUserById } from "./db/users";
import { consumePhoneLoginGrant } from "./security/phone-login";
import { takeRateLimit } from "./security/rate-limit";
import { getSettings } from "./settings-store";
import { accountEmail } from "./security/account-email";
import { isPlaceholderEmail } from "./sms";
import { brand } from "./brand";
import { verifyTurnstile } from "./security/turnstile";

async function getVerifiedOAuthEmail(account: Account, profile: Profile | undefined) {
  if (account.provider === "google") {
    const google = profile as (Profile & { email_verified?: boolean }) | undefined;
    return google?.email_verified === true ? accountEmail.safeParse(google.email).data : undefined;
  }
  if (account.provider !== "github" || !account.access_token) return undefined;

  const result = await fetch("https://api.github.com/user/emails", {
    headers: { Authorization: `Bearer ${account.access_token}`, Accept: "application/vnd.github+json" },
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  if (!result.ok) return undefined;
  const emails = z.array(z.object({ email: z.string(), primary: z.boolean(), verified: z.boolean() }))
    .safeParse(await result.json());
  return accountEmail.safeParse(emails.data?.find(({ primary, verified }) => primary && verified)?.email).data;
}

class RevokedSession extends Error {}

function requiresLoginChallenge() {
  if (process.env.TURNSTILE_SECRET_KEY) return true;
  const origin = new URL(process.env.APP_URL ?? process.env.NEXTAUTH_URL ?? brand.url);
  return origin.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
}

export const authOptions: NextAuthOptions = {
  session: { strategy: "jwt" },
  pages: {
    signIn: "/auth/login",
    verifyRequest: "/auth/verify",
    newUser: "/dashboard",
  },
  logger: {
    error(code, details) {
      const error = details instanceof Error ? details : details?.error;
      if (!(error instanceof RevokedSession)) console.error("Authentication error", code);
    },
  },
  providers: [
    CredentialsProvider({
      name: "credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
        turnstileToken: { label: "Human verification token", type: "password" },
        phone: { label: "Phone", type: "text" },
        phoneToken: { label: "Phone login token", type: "password" },
      },
      async authorize(credentials) {
        if (credentials?.phone) {
          const verified = await consumePhoneLoginGrant(credentials.phone, credentials.phoneToken ?? "");
          const user = verified ? await getUserById(verified.user_id) : undefined;
          if (!user || !user.is_active || user.is_banned || user.phone !== credentials.phone) return null;
          return { id: user.id };
        }

        const email = accountEmail.safeParse(credentials?.email);
        const password = credentials?.password;
        if (!email.success || !password || new TextEncoder().encode(password).length > 72) return null;

        if (!(await takeRateLimit(getD1(), `login:${secretDigest(email.data)}`, 20, 300))) return null;
        if (requiresLoginChallenge() && await verifyTurnstile(credentials?.turnstileToken, "login") !== "valid") {
          throw new Error("HumanVerificationRequired");
        }
        const user = await getPasswordAccount(email.data);
        if (!user?.password || !user.is_active || user.is_banned) return null;
        if (!(await bcrypt.compare(password, user.password))) return null;
        if (user.requires_email_verification && !user.email_verified) {
          throw new Error("EmailVerificationRequired");
        }
        return { id: user.id };
      },
    }),
    GitHubProvider({
      clientId: (process.env.NODE_ENV === "production" ? process.env.GITHUB_ID_PROD : process.env.GITHUB_ID_DEV) ?? "",
      clientSecret: (process.env.NODE_ENV === "production" ? process.env.GITHUB_SECRET_PROD : process.env.GITHUB_SECRET_DEV) ?? "",
    }),
    GoogleProvider({
      clientId: process.env.GOOGLE_ID ?? "",
      clientSecret: process.env.GOOGLE_SECRET ?? "",
    }),
  ],
  callbacks: {
    async signIn({ user, account, profile }) {
      if (account?.provider === "credentials") return true;
      if (account?.provider !== "github" && account?.provider !== "google") return false;

      const linked = await getOAuthUserId(getD1(), account.provider, account.providerAccountId);
      if (linked) {
        const current = await getUserById(linked.user_id);
        return Boolean(current?.is_active && !current.is_banned);
      }
      const email = await getVerifiedOAuthEmail(account, profile);
      if (!email) return false;
      const state = await getOrLinkOAuthAccount(getD1(), {
        provider: account.provider,
        providerAccountId: account.providerAccountId,
        verifiedEmail: email,
        name: user.name ?? null,
        image: user.image ?? null,
        allowCreate: (await getSettings()).registrationOpen === "true",
      });
      return Boolean(state?.is_active === 1 && state.is_banned === 0);
    },
    async jwt({ token, user, account }) {
      if (user && account) {
        if (account.provider === "credentials") {
          token.id = user.id;
        } else {
          const identity = await getOAuthUserId(getD1(), account.provider, account.providerAccountId);
          token.id = identity?.user_id;
        }
      }

      const current = token.id ? await getUserById(token.id) : undefined;
      if (!current || !current.is_active || current.is_banned ||
        (!user && (token.sessionVersion ?? 0) !== current.session_version)) {
        throw new RevokedSession();
      }
      return {
        ...token,
        id: current.id,
        sub: current.id,
        name: current.name,
        email: current.email,
        picture: current.image,
        plan: current.plan,
        role: current.role,
        phone: current.phone,
        canAddEmail: isPlaceholderEmail(current.email),
        sessionVersion: current.session_version,
      };
    },
    async session({ session, token }) {
      if (!token.id) throw new RevokedSession();
      session.user = {
        id: token.id,
        name: token.name,
        email: token.email,
        image: token.picture,
        role: token.role,
        plan: token.plan,
        phone: token.phone,
        canAddEmail: token.canAddEmail,
      };
      return session;
    },
  },
};
