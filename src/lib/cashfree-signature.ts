export async function cashfreeSignatureMatches(signature: string, timestamp: string, body: Uint8Array<ArrayBuffer>, secret: string) {
  if (!secret || !/^\d{10}(?:\d{3})?$/.test(timestamp) || !/^[A-Za-z0-9+/]{43}=$/.test(signature)) {
    return false;
  }

  const encoder = new TextEncoder();
  const prefix = encoder.encode(timestamp);
  const message = new Uint8Array(prefix.length + body.length);
  message.set(prefix);
  message.set(body, prefix.length);
  const expected = Uint8Array.from(atob(signature), (char) => char.charCodeAt(0));
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  return crypto.subtle.verify("HMAC", key, expected, message);
}
