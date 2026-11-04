export function requestIp(request: Request): string | null {
  const header = process.env.CLOUDFLARE_DATA_URL ? "x-vercel-forwarded-for" : "cf-connecting-ip";
  const ip = request.headers.get(header)?.split(",", 1)[0]?.trim();
  return ip && ip.length <= 64 ? ip : null;
}
