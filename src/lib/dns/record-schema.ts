import { z } from "zod";

export const newRecordRequest = z.object({
  subdomainId: z.string().min(1).max(128),
  type: z.enum(["A", "AAAA", "CNAME", "TXT", "MX", "SRV", "CAA"]),
  name: z.string().max(254).optional(),
  content: z.string().min(1).max(4096),
  ttl: z.number().int().min(1).max(86400).default(1),
  priority: z.number().int().min(0).max(65535).optional(),
  proxied: z.boolean().default(false),
});
