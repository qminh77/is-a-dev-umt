import { VerifyEmailForm } from "./verify-email-form";

export const metadata = { referrer: "no-referrer", robots: { index: false } };

export default async function VerifyPage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const { token } = await searchParams;
  return <VerifyEmailForm token={typeof token === "string" ? token : undefined} />;
}
