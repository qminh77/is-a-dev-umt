import type { MetadataRoute } from "next"
import { brand } from "@/lib/brand"

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/api/", "/_next/", "/dashboard/", "/admin/", "/sign-in/", "/sign-up/"],
      },
    ],
    sitemap: `${brand.url}/sitemap.xml`,
  }
}
