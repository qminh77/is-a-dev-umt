export interface Subdomain {
  id: string;
  name: string;
  domain: string;
  fullDomain: string;
  target: string | null;
  type: DnsRecord["type"];
  dnsMode: "STANDARD" | "DELEGATED";
  nameservers: string[] | null;
  status: "ACTIVE" | "SUSPENDED" | "PENDING" | "FAILED" | "INACTIVE";
  proxied: boolean;
  dnsStatus: string | null;
  isFavorite: boolean;
  userId: string;
  createdAt: string;
  updatedAt: string;
  dnsRecords: DnsRecord[];
}

export interface DnsRecord {
  id: string;
  type: "A" | "AAAA" | "CNAME" | "NS" | "TXT" | "MX" | "SRV" | "CAA";
  name: string;
  content: string;
  ttl: number;
  proxied: boolean;
  priority: number | null;
  status: "ACTIVE" | "PENDING" | "FAILED";
  subdomainId: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateSubdomainParams {
  name: string;
  domain?: string;
  target?: string;
  type?: Exclude<DnsRecord["type"], "NS">;
  dnsMode?: "STANDARD" | "DELEGATED";
  proxied?: boolean;
  priority?: number;
  nameservers?: string[];
}

export interface UpdateSubdomainParams {
  target?: string;
  proxied?: boolean;
  dnsMode?: "STANDARD" | "DELEGATED";
  nameservers?: string[];
}

export type CreateDnsRecordParams = {
  subdomainId: string;
  type: Exclude<DnsRecord["type"], "NS">;
  name?: string;
  ttl?: number;
  proxied?: boolean;
  priority?: number;
} & ({ content: string; value?: string } | { value: string; content?: string });

export interface UpdateDnsRecordParams {
  content?: string;
  ttl?: number;
  proxied?: boolean;
  priority?: number;
}

export interface ApiKey {
  id: string;
  name: string;
  key: string;
  scopes: string[];
  description: string;
  expiresAt: string | null;
  lastUsed: string | null;
  createdAt: string;
}

export interface CreateApiKeyParams {
  name: string;
  scopes?: string[];
  description?: string;
  expiresAt?: string;
}

export interface UpdateApiKeyParams {
  name?: string;
  description?: string;
  expiresAt?: string | null;
  scopes?: string[];
}

export interface Webhook {
  id: string;
  url: string;
  events: string[];
  is_active: boolean;
  secret: string | null;
  max_retries: number;
  last_sent_at: string | null;
  last_status: number | null;
  created_at: string;
  updated_at: string;
}

export interface CreateWebhookParams {
  url: string;
  events: string[];
  secret?: string;
  max_retries?: number;
}

export interface UpdateWebhookParams {
  url?: string;
  events?: string[];
  isActive?: boolean;
  secret?: string | null;
  max_retries?: number;
}

export interface WebhookDelivery {
  id: string;
  webhook_id: string;
  event: string;
  url: string;
  status: number;
  ok: boolean;
  request_body: string;
  response_body: string;
  duration_ms: number;
  attempt: number;
  max_retries: number;
  created_at: string;
}

export interface UserProfile {
  id?: string;
  name: string;
  email?: string;
  phone?: string;
  phoneOtp?: string;
}

export interface ProfileUpdateResult {
  success: true;
  verificationEmailSent?: boolean;
}

export interface UserPlan {
  plan: "BRONZE" | "SILVER" | "GOLD";
}

export interface NotificationPreferences {
  notify_by_sms: boolean;
  notify_on_subdomain_created: boolean;
  notify_on_dns_created: boolean;
  notify_on_dns_updated: boolean;
  notify_on_subdomain_down: boolean;
  notify_on_account_banned: boolean;
  notify_on_plan_changed: boolean;
  notify_on_report_status: boolean;
  notify_on_api_key_created: boolean;
}

export interface KycInfo {
  id: string;
  verification_status: "pending" | "verified" | "rejected";
  full_name: string;
  date_of_birth: string;
  address: string;
  phone: string;
  purpose: string;
  verified_at: string | null;
  rejection_reason: string | null;
}

export interface SubmitKycParams {
  fullName: string;
  dateOfBirth: string;
  address: string;
  phone: string;
  purpose: string;
}

export interface Agreement {
  id: string;
  agreement_type: AgreementType;
  accepted_at: string;
  ip_address: string | null;
}

export type AgreementType =
  | "terms_of_service"
  | "privacy_policy"
  | "aup"
  | "dmca"
  | "refunds"
  | "cookies"
  | "disclaimer";

export interface ActivityLogEntry {
  id: string;
  type: string;
  description: string;
  ip: string | null;
  userAgent: string | null;
  metadata: unknown;
  userId: string | null;
  subdomainId: string | null;
  createdAt: string;
}

export interface Domain {
  id: string;
  name: string;
  isActive: boolean;
}

export interface ListDomainsResponse {
  domains: string[];
  defaultDomain: string | null;
}

export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  page: number;
  perPage: number;
  totalPages: number;
}

export interface ApiError {
  error: string;
  status: number;
}
