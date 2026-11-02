export class DnsOperationError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function withDnsLease<T>(
  db: D1Database, subdomainId: string, operation: (token: string) => Promise<T>
) {
  const token = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);
  const lease = await db.prepare(`
    INSERT INTO dns_mutation_leases (subdomain_id, token, expires_at)
    SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM subdomains WHERE id = ?)
    ON CONFLICT (subdomain_id) DO UPDATE SET token = excluded.token, expires_at = excluded.expires_at
    WHERE dns_mutation_leases.expires_at <= ?
  `).bind(subdomainId, token, now + 60, subdomainId, now).run();
  if (lease.meta.changes !== 1) {
    throw new DnsOperationError(409, "Another DNS change is in progress. Retry shortly.");
  }

  async function release() {
    await db.prepare("DELETE FROM dns_mutation_leases WHERE subdomain_id = ? AND token = ?")
      .bind(subdomainId, token).run();
  }

  let result: T;
  try {
    result = await operation(token);
  } catch (error) {
    // A timed-out provider call may still commit. Leave the lease to expire before reconciliation.
    if (error instanceof DnsOperationError && error.status < 500) {
      await release().catch(() => undefined);
    }
    throw error;
  }
  await release().catch(() => undefined);
  return result;
}

export const dnsLeaseCondition = "EXISTS (SELECT 1 FROM dns_mutation_leases WHERE subdomain_id = ? AND token = ?)";

export async function assertNoSubdomainDnsChange(db: D1Database, subdomainId: string) {
  if (await db.prepare("SELECT 1 FROM subdomain_dns_changes WHERE subdomain_id = ?").bind(subdomainId).first()) {
    throw new DnsOperationError(409, "A previous DNS change needs to finish before another change can start");
  }
}

export async function extendDnsLease(db: D1Database, subdomainId: string, token: string) {
  const now = Math.floor(Date.now() / 1000);
  const result = await db.prepare(`
    UPDATE dns_mutation_leases SET expires_at = ?
    WHERE subdomain_id = ? AND token = ? AND expires_at > ?
  `).bind(now + 60, subdomainId, token, now).run();
  if (result.meta.changes !== 1) throw new DnsOperationError(503, "DNS change is awaiting synchronization");
}
