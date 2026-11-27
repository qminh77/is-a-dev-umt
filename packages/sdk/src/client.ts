import { brand } from "./brand.js";
import type {
  Subdomain,
  DnsRecord,
  CreateSubdomainParams,
  UpdateSubdomainParams,
  CreateDnsRecordParams,
  UpdateDnsRecordParams,
  ApiKey,
  CreateApiKeyParams,
  UpdateApiKeyParams,
  Webhook,
  CreateWebhookParams,
  UpdateWebhookParams,
  WebhookDelivery,
  UserProfile,
  UserPlan,
  ProfileUpdateResult,
  NotificationPreferences,
  KycInfo,
  SubmitKycParams,
  Agreement,
  AgreementType,
  ActivityLogEntry,
  ListDomainsResponse,
} from "./types.js";
import { UmtError, ValidationError } from "./errors.js";

type FetchFn = typeof fetch;

export interface UmtClientOptions {
  apiKey: string;
  baseUrl?: string;
  fetch?: FetchFn;
}

function buildQuery(params: Record<string, string | number | undefined>): string {
  const entries = Object.entries(params).filter(
    ([, v]) => v !== undefined && v !== "",
  );
  if (entries.length === 0) return "";
  return "?" + entries.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join("&");
}

function pathId(id: string): string {
  if (!id || id === "." || id === "..") throw new ValidationError("Invalid resource ID");
  return encodeURIComponent(id);
}

export class UmtClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetch: FetchFn;

  constructor(options: UmtClientOptions) {
    this.apiKey = options.apiKey;
    const url = new URL(options.baseUrl ?? brand.url);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if ((url.protocol !== "https:" && !(local && url.protocol === "http:")) || url.username || url.password || url.search || url.hash) {
      throw new ValidationError("API URL must use HTTPS or local HTTP and contain no credentials, query, or fragment.");
    }
    this.baseUrl = url.href.replace(/\/+$/, "");
    this.fetch = options.fetch ?? globalThis.fetch;
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.apiKey}`,
    };

    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }

    const res = await this.fetch(url, {
      method,
      headers,
      redirect: "error",
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    if (!res.ok) {
      let errorBody: { error?: string } | undefined;
      try {
        errorBody = await res.json();
      } catch {
        // ignore parse failures
      }
      const message = errorBody?.error ?? res.statusText;
      throw new UmtError(message, res.status, errorBody);
    }

    if (res.status === 204) return undefined as T;

    return res.json() as Promise<T>;
  }

  // ---------------------------------------------------------------------------
  // Subdomains
  // ---------------------------------------------------------------------------

  async listSubdomains(): Promise<Subdomain[]> {
    return (await this.request<{ subdomains: Subdomain[] }>("GET", "/api/subdomains")).subdomains;
  }

  async getSubdomain(id: string): Promise<Subdomain> {
    return (await this.request<{ subdomain: Subdomain }>("GET", `/api/subdomains/${pathId(id)}`)).subdomain;
  }

  async createSubdomain(params: CreateSubdomainParams): Promise<Subdomain> {
    return (await this.request<{ subdomain: Subdomain }>("POST", "/api/subdomains", params)).subdomain;
  }

  async updateSubdomain(id: string, params: UpdateSubdomainParams): Promise<Subdomain> {
    return (await this.request<{ subdomain: Subdomain }>("PATCH", `/api/subdomains/${pathId(id)}`, params)).subdomain;
  }

  async deleteSubdomain(id: string): Promise<void> {
    await this.request("DELETE", `/api/subdomains/${pathId(id)}`);
  }

  bulkDeleteSubdomains(ids: string[]): Promise<{ deleted: number }> {
    return this.request("POST", "/api/subdomains/bulk-delete", { ids });
  }

  // ---------------------------------------------------------------------------
  // DNS Records
  // ---------------------------------------------------------------------------

  async createDnsRecord(params: CreateDnsRecordParams): Promise<DnsRecord> {
    const { value, content, ...fields } = params;
    return (await this.request<{ record: DnsRecord }>("POST", "/api/dns", { ...fields, content: content ?? value })).record;
  }

  async updateDnsRecord(id: string, params: UpdateDnsRecordParams): Promise<DnsRecord> {
    return (await this.request<{ record: DnsRecord }>("PATCH", `/api/dns/${pathId(id)}`, params)).record;
  }

  async deleteDnsRecord(id: string): Promise<void> {
    await this.request("DELETE", `/api/dns/${pathId(id)}`);
  }

  bulkDeleteDnsRecords(ids: string[]): Promise<{ deleted: number }> {
    return this.request("POST", "/api/dns/bulk-delete", { ids });
  }

  checkDnsPropagation(id: string): Promise<{ resolved: boolean; ips: string[]; cloudflare: boolean }> {
    return this.request("GET", `/api/dns/${pathId(id)}/propagation`);
  }

  // ---------------------------------------------------------------------------
  // Domains
  // ---------------------------------------------------------------------------

  listDomains(): Promise<ListDomainsResponse> {
    return this.request("GET", "/api/domains");
  }

  // ---------------------------------------------------------------------------
  // API Keys
  // ---------------------------------------------------------------------------

  listApiKeys(): Promise<{ keys: ApiKey[] }> {
    return this.request("GET", "/api/api-keys");
  }

  createApiKey(params: CreateApiKeyParams): Promise<{ key: string }> {
    return this.request("POST", "/api/api-keys", params);
  }

  updateApiKey(id: string, params: UpdateApiKeyParams): Promise<{ success: true }> {
    return this.request("PUT", `/api/api-keys/${pathId(id)}`, params);
  }

  async deleteApiKey(id: string): Promise<void> {
    await this.request("DELETE", `/api/api-keys/${pathId(id)}`);
  }

  // ---------------------------------------------------------------------------
  // Webhooks
  // ---------------------------------------------------------------------------

  async listWebhooks(): Promise<Webhook[]> {
    return (await this.request<{ webhooks: Webhook[] }>("GET", "/api/webhooks")).webhooks;
  }

  createWebhook(params: CreateWebhookParams): Promise<Webhook> {
    return this.request("POST", "/api/webhooks", params);
  }

  updateWebhook(id: string, params: UpdateWebhookParams): Promise<Webhook> {
    const { isActive, ...fields } = params;
    return this.request("PATCH", `/api/webhooks/${pathId(id)}`, { ...fields, is_active: isActive });
  }

  async deleteWebhook(id: string): Promise<void> {
    await this.request("DELETE", `/api/webhooks/${pathId(id)}`);
  }

  testWebhook(id: string): Promise<{ status: number; ok: boolean; duration_ms: number }> {
    return this.request("POST", `/api/webhooks/${pathId(id)}/test`);
  }

  listWebhookDeliveries(webhookId?: string): Promise<WebhookDelivery[]> {
    const qs = webhookId ? `?webhook_id=${encodeURIComponent(webhookId)}` : "";
    return this.request("GET", `/api/webhooks/deliveries${qs}`);
  }

  // ---------------------------------------------------------------------------
  // User
  // ---------------------------------------------------------------------------

  updateProfile({ name, email, phone, phoneOtp }: UserProfile): Promise<ProfileUpdateResult> {
    return this.request("PATCH", "/api/user/profile", { name, email, phone, phoneOtp });
  }

  getPlan(): Promise<UserPlan> {
    return this.request("GET", "/api/user/plan");
  }

  getNotificationPreferences(): Promise<NotificationPreferences> {
    return this.request("GET", "/api/user/notification-preferences");
  }

  updateNotificationPreferences(prefs: Partial<NotificationPreferences>): Promise<NotificationPreferences> {
    return this.request("PUT", "/api/user/notification-preferences", prefs);
  }

  async getKyc(): Promise<KycInfo | null> {
    return (await this.request<{ verification: KycInfo | null }>("GET", "/api/user/kyc")).verification;
  }

  async submitKyc(params: SubmitKycParams): Promise<KycInfo> {
    return (await this.request<{ verification: KycInfo }>("POST", "/api/user/kyc", params)).verification;
  }

  async listAgreements(): Promise<Agreement[]> {
    return (await this.request<{ agreements: Agreement[] }>("GET", "/api/user/agreements")).agreements;
  }

  async acceptAgreement(type: AgreementType): Promise<Agreement> {
    return (await this.request<{ agreement: Agreement }>("POST", "/api/user/agreements", { agreementType: type })).agreement;
  }

  async deleteAccount(): Promise<void> {
    await this.request("DELETE", "/api/user/account");
  }

  // ---------------------------------------------------------------------------
  // Activity
  // ---------------------------------------------------------------------------

  listActivity(page = 1, limit = 20): Promise<{ activities: ActivityLogEntry[]; pagination: { total: number; page: number; limit: number; pages: number } }> {
    return this.request("GET", `/api/activity${buildQuery({ page, limit })}`);
  }
}
