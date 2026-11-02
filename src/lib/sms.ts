import "server-only";

function getSmsConfig() {
  const base = process.env.SMSGATE_API_URL;
  const login = process.env.SMSGATE_LOGIN;
  const password = process.env.SMSGATE_PASSWORD;
  if (!base || !login || !password) return null;
  try {
    const url = new URL(base);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
    return { base: url.href.replace(/\/+$/, ""), login, password };
  } catch {
    return null;
  }
}

export async function isSmsAvailable(): Promise<boolean> {
  const config = getSmsConfig();
  if (!config) return false;
  try {
    const response = await fetch(`${config.base}/health`, { signal: AbortSignal.timeout(5000), redirect: "error" });
    return response.ok;
  } catch {
    return false;
  }
}

export async function sendSms(phone: string, message: string): Promise<boolean> {
  const config = getSmsConfig();
  if (!config) return false;
  try {
    const response = await fetch(
      `${config.base}/api/3rdparty/v1/message`,
      {
        method: "POST",
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Basic ${Buffer.from(`${config.login}:${config.password}`).toString("base64")}`,
        },
        body: JSON.stringify({
          textMessage: { text: message },
          phoneNumbers: [phone],
        }),
        signal: AbortSignal.timeout(10000),
      }
    );
    return response.ok;
  } catch {
    return false;
  }
}

export function isPlaceholderEmail(email: string): boolean {
  const [local, domain, extra] = email.split("@");
  return Boolean(domain) && !extra && /^phone_\d+$/.test(local) && (
    domain === "phone.invalid" || domain === process.env.LEGACY_PHONE_EMAIL_DOMAIN
  );
}

export function placeholderEmailForPhone(phone: string): string {
  return `phone_${phone.slice(1)}@phone.invalid`;
}
