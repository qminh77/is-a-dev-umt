import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import { Providers } from "@/components/providers";
import { SmoothScroll } from "@/components/smooth-scroll";
import { brand } from "@/lib/brand";
import "./globals.css";

const title = `${brand.name} | ${brand.slogan}`;
const description = `Claim a free subdomain on ${brand.domain}, manage your DNS records, and connect your project to your hosting provider.`;

export const metadata: Metadata = {
  title: {
    default: title,
    template: `%s | ${brand.name}`,
  },
  description,
  keywords: ["subdomain", "dns", "cloudflare", "free subdomain", brand.domain, "developer tools"],
  authors: [{ name: brand.name }],
  metadataBase: new URL(brand.url),
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title,
    description,
    url: brand.url,
    siteName: brand.name,
    type: "website",
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title,
    description,
  },
  icons: {
    icon: "/icon",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        name: brand.name,
        url: brand.url,
        description: "An independent, non-commercial community project.",
      },
      {
        "@type": "WebSite",
        name: brand.name,
        url: brand.url,
        description,
      },
      {
        "@type": "SoftwareApplication",
        name: brand.cliPackage,
        url: `${brand.url}/docs/cli`,
        applicationCategory: "DeveloperApplication",
        operatingSystem: "Cross-platform",
        offers: { "@type": "Offer", price: "0" },
      },
    ],
  };

  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <body className={`${GeistSans.variable} ${GeistMono.variable} font-sans`}>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
        />
        <Providers>
          <SmoothScroll>
            {children}
          </SmoothScroll>
        </Providers>
      </body>
    </html>
  );
}
