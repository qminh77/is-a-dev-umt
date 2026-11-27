import "server-only";
import { DnsOperationError } from "./dns/lease";
import { canonicalDnsName, type DnsBatchProvider, type ManagedDnsProvider, type ProviderRecord, type RegistrationDnsProvider } from "./dns/provider-types";

const CF_API = "https://api.cloudflare.com/client/v4";
const CLOUDFLARE_TIMEOUT_MS = 5000;
const DNS_RECORD_MISSING = 81044;

class CloudflareDnsError extends DnsOperationError {
  constructor(readonly providerStatus: number, readonly code?: number) {
    super(providerStatus === 429 ? 503 : 502,
      providerStatus === 429 ? "Cloudflare DNS rate limit reached. Retry shortly." : "Cloudflare DNS request failed");
  }
}

interface CfResponse<T> {
  success: boolean;
  errors: { code: number; message: string }[];
  messages: string[];
  result: T;
  result_info?: { cursor?: string; total_pages?: number };
}

async function cfFetch<T>(
  path: string,
  options: RequestInit = {},
  zoneId?: string,
  countRequest?: () => void,
): Promise<CfResponse<T>> {
  const zone = zoneId || process.env.CLOUDFLARE_ZONE_ID;
  const token = process.env.CLOUDFLARE_API_TOKEN;

  if (!token || !zone || !/^[a-f0-9]{32}$/i.test(zone)) {
    throw new DnsOperationError(503, "Cloudflare DNS zone or authorization is unavailable");
  }

  const url = `${CF_API}/zones/${zone}/${path}`;
  const method = options.method ?? "GET";
  const headers = {
    Authorization: `Bearer ${token}`,
    ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
  };

  const send = () => {
    countRequest?.();
    return fetch(url, {
      ...options, headers, redirect: "error", signal: AbortSignal.timeout(CLOUDFLARE_TIMEOUT_MS),
    });
  };

  let res: Response;
  try {
    res = await send();
    if (method === "GET" && [502, 503, 504].includes(res.status)) {
      await res.body?.cancel();
      res = await send();
    }
  } catch (error) {
    if (error instanceof DnsOperationError) throw error;
    throw new DnsOperationError(503, "Cloudflare DNS is temporarily unreachable");
  }

  const data = await res.json().catch(() => null) as CfResponse<T> | null;
  if (!res.ok || !data || data.success !== true || data.result == null) {
    console.error("Cloudflare DNS request rejected", res.status, data?.errors?.[0]?.code);
    throw new CloudflareDnsError(res.status, data?.errors?.[0]?.code);
  }

  return data;
}

export interface DnsRecord {
  id: string;
  type: string;
  name: string;
  content: string;
  proxied: boolean;
  ttl: number;
  priority?: number;
  comment?: string | null;
  created_on: string;
  modified_on: string;
}

export async function createDnsRecord(params: {
  type: string;
  name: string;
  content: string;
  ttl?: number;
  proxied?: boolean;
  priority?: number;
}, zoneId?: string) {
  return cfFetch<DnsRecord>("dns_records", {
    method: "POST",
    body: JSON.stringify(params),
  }, zoneId);
}

export async function updateDnsRecord(
  recordId: string,
  params: {
    type?: string;
    name?: string;
    content?: string;
    ttl?: number;
    proxied?: boolean;
    priority?: number;
  },
  zoneId?: string
) {
  return cfFetch<DnsRecord>(`dns_records/${encodeURIComponent(recordId)}`, {
    method: "PATCH",
    body: JSON.stringify(params),
  }, zoneId);
}

export async function deleteDnsRecord(recordId: string, zoneId?: string) {
  return cfFetch<{ id: string }>(`dns_records/${encodeURIComponent(recordId)}`, {
    method: "DELETE",
  }, zoneId);
}

export async function listDnsRecords(params?: {
  type?: string;
  name?: string;
  exactName?: boolean;
  exactComment?: string;
  page?: number;
  per_page?: number;
}, zoneId?: string) {
  const query = new URLSearchParams();
  if (params?.type) query.set("type", params.type);
  if (params?.name) query.set(params.exactName ? "name.exact" : "name", params.name);
  if (params?.exactComment) query.set("comment.exact", params.exactComment);
  if (params?.page) query.set("page", params.page.toString());
  if (params?.per_page) query.set("per_page", params.per_page.toString());

  const qs = query.toString();
  return cfFetch<DnsRecord[]>(`dns_records${qs ? `?${qs}` : ""}`, {}, zoneId);
}

export function createDnsBatchProvider(requestLimit = 40): DnsBatchProvider {
  let sent = 0;
  const countRequest = () => {
    if (sent >= requestLimit) {
      throw new DnsOperationError(503, "DNS request limit reached for this operation. Retry to continue.");
    }
    sent++;
  };
  return {
    async listSubtree(zone, apex) {
      const records: ProviderRecord[] = [];
      const perPage = 500;
      // The extra suffix matches are discarded locally. Only exact apex and descendant names are owned.
      for (let page = 1; page <= 8; page++) {
        const query = new URLSearchParams({ "name.endswith": apex, page: String(page), per_page: String(perPage) });
        const { result, result_info } = await cfFetch<ProviderRecord[]>(`dns_records?${query}`, {}, zone, countRequest);
        records.push(...result.filter(({ name }) => {
          const fqdn = canonicalDnsName(name);
          return fqdn === apex || fqdn.endsWith(`.${apex}`);
        }));
        if (result_info?.total_pages !== undefined ? page >= result_info.total_pages : result.length < perPage) {
          return records;
        }
      }
      throw new DnsOperationError(502, "DNS provider did not return a complete subtree");
    },
    async applyBatch(zone, { deletes, posts, patches }) {
      const { result } = await cfFetch<{ deletes?: { id: string }[]; posts?: ProviderRecord[]; patches?: ProviderRecord[] }>("dns_records/batch", {
        method: "POST",
        body: JSON.stringify({ deletes: deletes.map((id) => ({ id })), posts, patches }),
      }, zone, countRequest);
      return {
        deleted: result.deletes?.map(({ id }) => id) ?? [],
        created: result.posts ?? [], patched: result.patches ?? [],
      };
    },
  };
}

export const registrationDnsProvider: RegistrationDnsProvider = {
  listAtName: (zone, name) => createDnsBatchProvider().listSubtree(zone, name),
  async createBatch(zone, records) {
    return (await createDnsBatchProvider().applyBatch(zone, { deletes: [], posts: records })).created;
  },
};

export async function getDnsRecord(recordId: string, zoneId?: string) {
  return cfFetch<DnsRecord>(`dns_records/${encodeURIComponent(recordId)}`, {}, zoneId);
}

export const managedDnsProvider: ManagedDnsProvider = {
  async findMarked(zone, name, comment) {
    const { result } = await listDnsRecords({ name, exactName: true, exactComment: comment }, zone);
    return result;
  },
  async get(zone, id) {
    try {
      return (await getDnsRecord(id, zone)).result;
    } catch (error) {
      if (error instanceof CloudflareDnsError && error.code === DNS_RECORD_MISSING &&
          [400, 404].includes(error.providerStatus)) return null;
      throw error;
    }
  },
  async create(zone, record) {
    return (await createDnsRecord(record, zone)).result;
  },
  async update(zone, id, record) {
    return (await updateDnsRecord(id, record, zone)).result;
  },
  async delete(zone, id) {
    try {
      return (await deleteDnsRecord(id, zone)).result.id === id;
    } catch (error) {
      if (error instanceof CloudflareDnsError && error.code === DNS_RECORD_MISSING &&
          [400, 404].includes(error.providerStatus)) return true;
      throw error;
    }
  },
};

export async function detectDuplicateRecords(
  type: string,
  name: string,
  content: string,
  zoneId?: string
): Promise<boolean> {
  const records = await listDnsRecords({ type, name }, zoneId);
  return records.result.some((record) => record.type === type && record.name.toLowerCase() === name.toLowerCase() && record.content === content);
}

export async function checkDnsPropagation(domain: string): Promise<{
  resolved: boolean;
  ips: string[];
  cloudflare: boolean;
}> {
  try {
    const dnsServers = [
      "https://cloudflare-dns.com/dns-query",
      "https://dns.google/resolve",
    ];
    const lookups = await Promise.allSettled(dnsServers.map(async (server) => {
      const url = new URL(server);
      url.search = new URLSearchParams({ name: domain, type: "A" }).toString();
      const res = await fetch(url, {
        headers: { Accept: "application/dns-json" },
        signal: AbortSignal.timeout(CLOUDFLARE_TIMEOUT_MS),
      });
      if (!res.ok) return [];
      const data = await res.json() as { Answer?: { data?: unknown; type?: number }[] };
      return (data.Answer ?? []).flatMap(({ data, type }) => type === 1 && typeof data === "string" ? [data] : []);
    }));

    const uniqueIps = [...new Set(lookups.flatMap((lookup) => lookup.status === "fulfilled" ? lookup.value : []))];
    const isCloudflare = uniqueIps.some(
      (ip) =>
        ip.startsWith("104.") ||
        ip.startsWith("172.") ||
        ip.startsWith("173.")
    );

    return {
      resolved: uniqueIps.length > 0,
      ips: uniqueIps,
      cloudflare: isCloudflare,
    };
  } catch {
    return { resolved: false, ips: [], cloudflare: false };
  }
}

export { validateDnsRecord } from "./dns/record-values";
