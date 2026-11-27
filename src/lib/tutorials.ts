import gettingStarted from "../../docs/tutorials/getting-started.md";
import platformGuide from "../../docs/tutorials/platform-guide.md";
import howItWorks from "../../docs/tutorials/how-it-works.md";
import dnsManagement from "../../docs/tutorials/dns-management.md";
import cliGuide from "../../docs/tutorials/cli-guide.md";
import dnsRecordTypesDeepDive from "../../docs/tutorials/dns-record-types-deep-dive.md";
import cloudflareProxySslGuide from "../../docs/tutorials/cloudflare-proxy-ssl-guide.md";
import dnsPropagationTtl from "../../docs/tutorials/dns-propagation-ttl.md";
import dnssecExplained from "../../docs/tutorials/dnssec-explained.md";
import troubleshootingDnsIssues from "../../docs/tutorials/troubleshooting-dns-issues.md";
import subdomainUseCases from "../../docs/tutorials/subdomain-use-cases.md";

export const tutorials: Record<string, { title: string; content: string }> = {
  "getting-started": { title: "Getting Started", content: gettingStarted },
  "platform-guide": { title: "Platform Setup Guide", content: platformGuide },
  "how-it-works": { title: "How It Works", content: howItWorks },
  "dns-management": { title: "DNS Management", content: dnsManagement },
  "cli-guide": { title: "CLI Guide", content: cliGuide },
  "dns-record-types-deep-dive": { title: "DNS Record Types Deep Dive", content: dnsRecordTypesDeepDive },
  "cloudflare-proxy-ssl-guide": { title: "Cloudflare Proxy & SSL Guide", content: cloudflareProxySslGuide },
  "dns-propagation-ttl": { title: "DNS Propagation & TTL Explained", content: dnsPropagationTtl },
  "dnssec-explained": { title: "DNSSEC Explained", content: dnssecExplained },
  "troubleshooting-dns-issues": { title: "Troubleshooting DNS Issues", content: troubleshootingDnsIssues },
  "subdomain-use-cases": { title: "Subdomain Use Cases", content: subdomainUseCases },
};
