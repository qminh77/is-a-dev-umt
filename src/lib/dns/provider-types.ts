import type { DnsType } from "../db/dns-store.ts";

export interface ProviderRecord {
  id: string;
  type: string;
  name: string;
  comment?: string | null;
  content: string;
  ttl: number;
  proxied?: boolean;
  priority?: number;
}

export interface DnsRecordData {
  type: DnsType;
  name: string;
  content: string;
  ttl: number;
  proxied?: boolean;
  priority?: number;
  comment?: string;
}

export interface RegistrationDnsProvider {
  listAtName(zone: string, name: string): Promise<ProviderRecord[]>;
  createBatch(zone: string, records: DnsRecordData[]): Promise<ProviderRecord[]>;
}

export interface ManagedDnsProvider {
  findMarked(zone: string, name: string, comment: string): Promise<ProviderRecord[]>;
  get(zone: string, id: string): Promise<ProviderRecord | null>;
  create(zone: string, record: DnsRecordData): Promise<ProviderRecord>;
  update(zone: string, id: string, record: DnsRecordData): Promise<ProviderRecord>;
  delete(zone: string, id: string): Promise<boolean>;
}

export const recordMarker = (id: string) => `is-a-dev-umt:${id}`;

export function canonicalDnsName(name: string) {
  return name.toLowerCase().replace(/\.$/, "");
}

export interface DnsBatchProvider {
  listSubtree(zone: string, apex: string): Promise<ProviderRecord[]>;
  applyBatch(zone: string, changes: {
    deletes: string[];
    posts: DnsRecordData[];
    patches?: (DnsRecordData & { id: string })[];
  }): Promise<{
    deleted: string[];
    created: ProviderRecord[];
    patched?: ProviderRecord[];
  }>;
}
