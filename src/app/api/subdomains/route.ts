import { requestIp } from "@/lib/security/request-ip";
import { getD1 } from "@/lib/db";
import { getUserById } from "@/lib/db/users";
import { getRootDomain } from "@/lib/db/root-domains";
import { brand } from "@/lib/brand";
import { z } from "zod";
import { NextRequest, NextResponse } from "next/server";
import { recordAbuseFlag } from "@/lib/db/registration-reviews";
import { registrationDnsProvider, validateDnsRecord } from "@/lib/cloudflare";
import { getOwnedSubdomains } from "@/lib/db/dns-store";
import { normalizeDnsRecord } from "@/lib/dns/record-values";
import { dnsErrorResponse } from "@/lib/dns/route-error";
import { registerSubdomain } from "@/lib/dns/registration";
import type { DnsRecordData } from "@/lib/dns/provider-types";
import { logActivity } from "@/lib/activity";
import { isValidSubdomain, isReservedName } from "@/lib/utils";
import { getUserId } from "@/lib/get-user-id";
import { camelCaseKeys } from "@/lib/transform";
import { getPlan } from "@/lib/plans";
import { getEffectivePlanId } from "@/lib/subscription";
import {
  scoreSubdomainName,
  checkAbuseVelocity,
  scoreTargetDomain,
  computeVerdict,
} from "@/lib/abuse-detection";
import { getSettings } from "@/lib/settings-store";
import { classifyAbuse } from "@/lib/abuse-llm";
import { notify } from "@/lib/notifications";
import { validateNameservers } from "@/lib/validate-nameservers";

const claimRequest = z.object({
  name: z.string().trim().toLowerCase().min(1).max(63),
  target: z.string().trim().max(4096).nullish(),
  type: z.enum(["A", "AAAA", "CNAME", "TXT", "MX", "SRV", "CAA"]).default("CNAME"),
  proxied: z.boolean().default(false),
  priority: z.number().int().min(0).max(65535).default(10),
  domain: z.string().trim().toLowerCase().min(1).max(253).default(brand.domain),
  dnsMode: z.enum(["STANDARD", "DELEGATED"]).default("STANDARD"),
  nameservers: z.array(z.string()).max(8).nullish(),
});

export async function GET(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const subdomains = await getOwnedSubdomains(getD1(), userId);
  return NextResponse.json({ subdomains: camelCaseKeys(subdomains) });
}

export async function POST(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = claimRequest.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json({ error: "Invalid subdomain registration data" }, { status: 400 });
  }
  const { name, target, type, proxied, priority, domain, dnsMode, nameservers: rawNameservers } = body.data;
  let nameservers: string[] = [];

  if (!name) {
    return NextResponse.json({ error: "Name is required" }, { status: 400 });
  }

  if (dnsMode === "DELEGATED") {
    const nsResult = validateNameservers(rawNameservers);
    if (!nsResult.ok) {
      return NextResponse.json({ error: nsResult.error }, { status: 400 });
    }
    nameservers = nsResult.nameservers;
  } else if (!target) {
    return NextResponse.json({ error: "Target is required" }, { status: 400 });
  } else {
    const validation = await validateDnsRecord(type, target);
    if (!validation.valid) {
      return NextResponse.json({ error: validation.error ?? "Invalid DNS target" }, { status: 400 });
    }
  }

  if (!domain) {
    return NextResponse.json({ error: "Domain selection is required" }, { status: 400 });
  }

  const rootDomain = await getRootDomain(domain);

  if (!rootDomain) {
    return NextResponse.json({ error: "Selected root domain not found" }, { status: 404 });
  }

  if (!rootDomain.isActive) {
    return NextResponse.json({ error: "Selected root domain is not active" }, { status: 400 });
  }

  if (!isValidSubdomain(name)) {
    return NextResponse.json(
      { error: "Invalid subdomain name. Use only lowercase letters, numbers, and hyphens." },
      { status: 400 }
    );
  }

  const subSettings = await getSettings();
  const maxLen = parseInt(subSettings.maxSubdomainLength ?? "63");
  if (name.length > maxLen) {
    return NextResponse.json(
      { error: `Subdomain name must be at most ${maxLen} characters` },
      { status: 400 }
    );
  }

  if (isReservedName(name)) {
    return NextResponse.json({ error: "This subdomain name is reserved." }, { status: 400 });
  }
  const reservedName = await getD1()
    .prepare("SELECT id FROM reserved_names WHERE name = ?").bind(name).first();
  if (reservedName) return NextResponse.json({ error: "This subdomain name is reserved." }, { status: 400 });

  const user = await getUserById(userId);
  const plan = getPlan(await getEffectivePlanId(userId, user?.plan));

  const kycRequired = subSettings.requireKyc === "true";
  if (kycRequired) {
    const status = await getD1().prepare("SELECT verification_status FROM kyc_verifications WHERE user_id = ?")
      .bind(userId).first<string>("verification_status");
    if (!status || status === "rejected") {
      return NextResponse.json(
        { error: "KYC verification is required before creating subdomains. Please complete verification in your account settings." },
        { status: 403 }
      );
    }
  }

  const limit = plan.id === "BRONZE"
    ? parseInt(subSettings.defaultSubdomainLimit ?? String(plan.maxSubdomains))
    : plan.maxSubdomains;

  const zoneId = rootDomain.zoneId;
  if (!zoneId) return NextResponse.json({ error: "DNS zone is unavailable" }, { status: 503 });

  const nameSignals = scoreSubdomainName(name, domain, null);
  const velocitySignals = await checkAbuseVelocity(userId);
  const targetSignals = target && type === "CNAME" ? scoreTargetDomain(target) : [];
  const allSignals = [...nameSignals, ...velocitySignals, ...targetSignals];
  const totalScore = allSignals.reduce((sum, s) => sum + s.points, 0);
  const verdict = computeVerdict(totalScore);

  try {
    const llmResult = verdict === "review_sync" ? await classifyAbuse({
      subdomain: name,
      targetDomain: domain,
      accountAgeDays: user?.created_at ? (Date.now() - Date.parse(user.created_at)) / 86_400_000 : 999,
      heuristicSignals: allSignals.map(({ name, points }) => `${name}(+${points})`).join(", "),
    }) : null;
    const blocked = verdict === "block" || Boolean(llmResult?.isAbusive && llmResult.confidence !== "low");
    const abuseFlagId = verdict === "allow" ? undefined : await recordAbuseFlag(getD1(), {
      userId, name, domain, score: totalScore, signals: allSignals, verdict: blocked ? "block" : verdict,
      llmVerdict: llmResult,
    });
    if (blocked) {
      await logActivity({
        userId,
        event: "SECURITY_EVENT",
        description: `Abuse block: "${name}.${domain}" (score: ${totalScore})`,
        metadata: { name, domain, score: totalScore, abuseFlagId },
        ip: requestIp(req) ?? undefined,
        userAgent: req.headers.get("user-agent") ?? undefined,
      });
      return NextResponse.json({ error: "This subdomain name was flagged by our security system and cannot be created." },
        { status: 403 });
    }

    const fullName = `${name}.${domain}`;
    const records: DnsRecordData[] = dnsMode === "DELEGATED"
      ? nameservers.map((content) => ({ type: "NS", name: fullName, content, ttl: 3600 }))
      : [normalizeDnsRecord({ type, name: fullName, content: target ?? "", ttl: 1, proxied, priority })];
    const { subdomain, created } = await registerSubdomain(getD1(), registrationDnsProvider, {
      userId, name, domain, zoneId, records, limit, mode: dnsMode,
    });
    if (!created) return NextResponse.json({ subdomain: camelCaseKeys(subdomain) });

    await logActivity({
      userId,
      event: "SUBDOMAIN_CREATED",
      subdomainId: subdomain.id,
      metadata: { name, domain, target, type, proxied, dnsMode, abuseFlagId },
      ip: req.headers.get("x-forwarded-for") ?? undefined,
      userAgent: req.headers.get("user-agent") ?? undefined,
    });

    try { await notify(userId, "subdomain_created", { name, domain, target: target ?? undefined, dnsMode }); } catch {}

    return NextResponse.json({ subdomain: camelCaseKeys(subdomain) }, { status: 201 });
  } catch (error) {
    return dnsErrorResponse(error);
  }
}
