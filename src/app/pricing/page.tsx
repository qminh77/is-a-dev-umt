import { brand } from "@/lib/brand";
import type { Metadata } from "next";
import { PricingPage } from "./pricing-client";

export const metadata: Metadata = {
  title: `Pricing — ${brand.name}`,
  description:
    "Free subdomains and DNS management for the developer community.",
  alternates: { canonical: `${brand.url}/pricing` },
};

export default function Page() {
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: `${brand.name} Subdomain Plans`,
    description: "Free subdomains and DNS management for the developer community.",
    url: `${brand.url}/pricing`,
    offers: [{ "@type": "Offer", name: "Bronze", price: "0", priceCurrency: "INR",
      description: "Free subdomains and DNS management" }],
  };
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <PricingPage />
    </>
  );
}
