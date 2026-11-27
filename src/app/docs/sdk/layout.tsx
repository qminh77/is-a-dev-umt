import { brand } from "@/lib/brand";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: `SDK Reference — ${brand.name}`,
  description:
    `Integrate ${brand.name} into your applications with our JavaScript/TypeScript SDK. Create and manage subdomains programmatically.`,
};

export default function SdkDocsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
