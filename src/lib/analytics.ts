import { getD1 } from "./db";

interface AnalyticsRow {
  date: string;
  queries: number;
  threats: number;
}

async function dnsAnalytics(days: number, userId?: string) {
  const span = Number.isSafeInteger(days) ? Math.min(90, Math.max(1, days)) : 7;
  const cutoff = new Date(Date.now() - span * 86400000).toISOString();
  const db = getD1();
  const projection = `
    SELECT substr(a.created_at, 1, 10) AS date, count(*) AS queries,
      sum(CASE WHEN json_extract(a.metadata, '$.blocked') THEN 1 ELSE 0 END) AS threats
    FROM activities a
  `;
  const rows = userId
    ? db.prepare(`${projection} JOIN subdomains s ON s.id = a.subdomain_id
        WHERE s.user_id = ? AND a.created_at >= ? GROUP BY date ORDER BY date`).bind(userId, cutoff)
    : db.prepare(`${projection} WHERE a.created_at >= ? GROUP BY date ORDER BY date`).bind(cutoff);
  const { results: daily } = await rows.all<AnalyticsRow>();
  return {
    daily,
    totalQueries: daily.reduce((sum, day) => sum + day.queries, 0),
    totalThreats: daily.reduce((sum, day) => sum + day.threats, 0),
  };
}

export function getDnsAnalytics(userId: string, days = 7) {
  return dnsAnalytics(days, userId);
}

export function getAllDnsAnalytics(days = 7) {
  return dnsAnalytics(days);
}
