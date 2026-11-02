import { brand } from "@/lib/brand";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: `CLI Reference — ${brand.name}`,
  description:
    `Manage subdomains and DNS from your terminal. The ${brand.name} CLI lets you claim, configure, and automate your corner of the internet without ever touching a browser.`,
};

export default function CliDocsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
