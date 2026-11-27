import { brand } from "@/lib/brand";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Register",
  description:
    `Create your free ${brand.name} account to claim a subdomain under ${brand.domain} and start managing DNS records instantly.`,
};

export default function RegisterLayout({ children }: { children: React.ReactNode }) {
  return children;
}
