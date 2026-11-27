import { brand } from "@/lib/brand";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Login",
  description:
    `Sign in to ${brand.name} with your Google or GitHub account to manage your free subdomains and DNS records.`,
};

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}
