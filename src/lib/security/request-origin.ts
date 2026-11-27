const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const NEXTAUTH_ACTIONS = new Set(["signin", "signout", "callback", "session"]);
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function rejectsRequestOrigin(request: Request, trustedOrigin: string, allowLoopback = false): boolean {
  const url = new URL(request.url);
  const path = url.pathname;
  const ddns = path === "/api/ddns/update" || path === "/api/nic/update";
  if (!path.startsWith("/api/") || (!MUTATION_METHODS.has(request.method) && !(ddns && request.method === "GET"))) {
    return false;
  }

  const segments = path.split("/");
  if (path === "/api/payment/webhook" || (segments[2] === "auth" && NEXTAUTH_ACTIONS.has(segments[3]))) {
    return false;
  }

  if (!path.startsWith("/api/auth/") && !request.headers.has("cookie")) {
    const authorization = request.headers.get("authorization") ?? "";
    const stateless = /^Bearer \S+$/i.test(authorization) || (ddns && /^Basic \S+$/i.test(authorization));
    if (stateless && (!ddns || !request.headers.has("sec-fetch-site"))) return false;
  }

  const source = request.headers.get("origin") ?? request.headers.get("referer");
  if (!source) return true;
  try {
    const origin = new URL(source).origin;
    return origin !== new URL(trustedOrigin).origin
      && !(allowLoopback && LOOPBACK.has(url.hostname) && origin === url.origin);
  } catch {
    return true;
  }
}
