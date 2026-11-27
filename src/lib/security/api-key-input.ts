import { z } from "zod";

const scope = z.enum(["subdomains:read", "subdomains:write", "dns:read", "dns:write", "webhooks:read", "webhooks:write"]);

export const apiKeyInput = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).optional(),
  expiresAt: z.iso.datetime({ offset: true }).transform((value) => new Date(value).toISOString()).nullish(),
  scopes: z.array(scope).max(scope.options.length).transform((values) => [...new Set(values)]).optional(),
});
