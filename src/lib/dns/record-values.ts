import { isIP } from "node:net";
import { DnsOperationError } from "./lease.ts";
import { canonicalDnsName, type DnsRecordData, type ProviderRecord } from "./provider-types.ts";

const hostname = /^(?=.{1,254}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.?$/i;

function recordValue(type: string, value: string) {
  if (type === "A") return isIP(value) === 4;
  if (type === "AAAA") return isIP(value) === 6;
  if (type === "CNAME" || type === "MX" || type === "NS") return hostname.test(value);
  if (type === "TXT") return value.length > 0 && !/[\r\n\0]/.test(value) && new TextEncoder().encode(value).length <= 4096;
  if (type === "SRV") {
    const match = /^(\d{1,5})\s+(\d{1,5})\s+(\d{1,5})\s+(\S+)$/.exec(value);
    return Boolean(match && match.slice(1, 4).every((number) => Number(number) <= 65535)
      && (match[4] === "." || hostname.test(match[4])));
  }
  if (type === "CAA") {
    const match = /^(\d{1,3})\s+([a-z0-9]{1,15})\s+"([^"\r\n\0]+)"$/i.exec(value);
    return Boolean(match && Number(match[1]) <= 255 && match[3].length <= 255);
  }
  return false;
}

export function validateDnsRecord(type: string, value: string): { valid: boolean; error?: string } {
  return recordValue(type, value) ? { valid: true } : { valid: false, error: `Invalid ${type} record format` };
}

export function normalizeDnsRecord(input: DnsRecordData): DnsRecordData {
  if (!recordValue(input.type, input.content)) {
    throw new DnsOperationError(400, `Invalid ${input.type} record format`);
  }
  if (!Number.isInteger(input.ttl) || (input.ttl !== 1 && (input.ttl < 30 || input.ttl > 86400))) {
    throw new DnsOperationError(400, "Invalid DNS record TTL");
  }
  const canProxy = ["A", "AAAA", "CNAME"].includes(input.type);
  const priority = input.type === "MX" ? input.priority ?? 10 : undefined;
  return {
    ...input, priority, proxied: canProxy ? Boolean(input.proxied) : undefined,
    ttl: canProxy && input.proxied ? 1 : input.ttl,
  };
}

export function equivalentDnsContent(type: string, expected: string, actual: string) {
  if (type === "AAAA" && isIP(expected) === 6 && isIP(actual) === 6) {
    return new URL(`http://[${expected}]`).hostname === new URL(`http://[${actual}]`).hostname;
  }
  if (["CNAME", "MX", "NS"].includes(type)) return canonicalDnsName(expected) === canonicalDnsName(actual);
  if (type === "TXT") return expected === actual || `"${expected}"` === actual || `"${actual}"` === expected;
  if (type === "SRV") {
    const a = expected.split(/\s+/);
    const b = actual.split(/\s+/);
    return a.length === 4 && b.length === 4 && a.slice(0, 3).every((value, index) => Number(value) === Number(b[index]))
      && canonicalDnsName(a[3]) === canonicalDnsName(b[3]);
  }
  return expected === actual;
}

export function confirmsRecordData(expected: DnsRecordData, actual: ProviderRecord) {
  return actual.type === expected.type && canonicalDnsName(actual.name) === expected.name
    && actual.ttl === expected.ttl && Boolean(actual.proxied) === Boolean(expected.proxied)
    && (expected.priority === undefined || actual.priority === expected.priority)
    && typeof actual.content === "string" && equivalentDnsContent(expected.type, expected.content, actual.content);
}
