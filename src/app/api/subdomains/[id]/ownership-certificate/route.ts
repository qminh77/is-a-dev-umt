import { getUserById } from "@/lib/db/users";
import { brand } from "@/lib/brand";
import { NextRequest, NextResponse } from "next/server";
import { getD1 } from "@/lib/db";
import { getOwnedSubdomain } from "@/lib/db/dns-store";
import { getUserId } from "@/lib/get-user-id";
import PDFDocument from "pdfkit/js/pdfkit.standalone.js";
import {
  certificatePdfResponse, signCertificate,
  type CertificatePayload,
} from "@/lib/certificates";
import { getOwnershipCertificatePdf, saveOwnershipCertificate } from "@/lib/db/ownership-certificates";
import { getCloudflareContext } from "@opennextjs/cloudflare";

export const runtime = "nodejs";

// ---- formal certificate palette: navy ink + muted bronze accent on parchment ----
const ink = "#1c2541";
const inkSoft = "#5b6478";
const inkFaint = "#8b93a6";
const bronze = "#a9812f";
const line = "#d8dbe4";
const paper = "#fffdf8";

const statusStyles: Record<string, { fg: string }> = {
  ACTIVE: { fg: "#1e7a3d" },
  PENDING: { fg: "#a9670f" },
  INACTIVE: { fg: "#5b6478" },
  FAILED: { fg: "#b0322a" },
};

function fmt(d: string | Date) {
  return new Date(d).toLocaleDateString("en-US", {
    year: "numeric", month: "long", day: "numeric",
  });
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const userId = await getUserId(req);
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;

    const subdomain = await getOwnedSubdomain(getD1(), userId, id);

    if (!subdomain) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const existingId = req.nextUrl.searchParams.get("cert");
    if (existingId) {
      const existing = await getOwnershipCertificatePdf(getCloudflareContext().env, existingId, id, userId);
      return existing
        ? certificatePdfResponse(existing.pdf, existing.fullDomain)
        : NextResponse.json({ error: "Certificate not found" }, { status: 404 });
    }

    const user = await getUserById(userId);

    const fullDomain = `${subdomain.name}.${subdomain.domain}`;
    const issuedAt = new Date();
    const certId = `CERT-${subdomain.name}-${crypto.randomUUID().replaceAll("-", "").toUpperCase()}`;
    const ownerName = user?.name || "Account Holder";

    const payload: CertificatePayload = {
      certId,
      ownerName,
      subdomain: subdomain.name,
      domain: subdomain.domain,
      fullDomain,
      target: subdomain.target,
      status: subdomain.status,
      dnsMode: subdomain.dns_mode,
      ownerId: id,
      issuedAt: issuedAt.toISOString(),
      issuer: brand.name,
    };

    const signature = await signCertificate(payload);
    if (!signature) {
      return NextResponse.json({ error: "Certificate signing is unavailable" }, { status: 503 });
    }
    const sigShort = `${signature.slice(0, 16)} … ${signature.slice(-16)}`;
    const verifyUrl = new URL("/verify", process.env.APP_URL ?? brand.url);
    verifyUrl.searchParams.set("cert", certId);

    // landscape — the proportions read as a certificate, not a letter
    const doc = new PDFDocument({ margin: 0, size: "A4", layout: "landscape" });
    const buffers: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => buffers.push(chunk));

    const pdf = await new Promise<Buffer>((resolve, reject) => {
      doc.on("end", () => resolve(Buffer.concat(buffers)));
      doc.on("error", reject);

      try {
        const PAGE_W = doc.page.width;   // 841.89
        const PAGE_H = doc.page.height;  // 595.28
        const cx = PAGE_W / 2;
        const L = 90;
        const R = PAGE_W - 90;
        const CW = R - L;

        // ---- parchment background ----
        doc.rect(0, 0, PAGE_W, PAGE_H).fillColor(paper).fill();

        // ---- frame: outer bronze rule + inner hairline ----
        doc.lineWidth(1.2).strokeColor(bronze).rect(24, 24, PAGE_W - 48, PAGE_H - 48).stroke();
        doc.lineWidth(0.5).strokeColor(line).rect(30, 30, PAGE_W - 60, PAGE_H - 60).stroke();

        // corner flourishes
        const cLen = 16;
        const corners: [number, number, number, number][] = [
          [40, 40, 1, 1], [PAGE_W - 40, 40, -1, 1],
          [40, PAGE_H - 40, 1, -1], [PAGE_W - 40, PAGE_H - 40, -1, -1],
        ];
        corners.forEach(([px, py, dx, dy]) => {
          doc.lineWidth(1).strokeColor(bronze);
          doc.moveTo(px, py).lineTo(px + cLen * dx, py).stroke();
          doc.moveTo(px, py).lineTo(px, py + cLen * dy).stroke();
        });

        const logoSize = 70;
        const logoTop = 35;
        doc.lineWidth(1).strokeColor(bronze).circle(cx, logoTop + logoSize / 2, logoSize / 2).stroke();
        doc.fontSize(16).font("Times-Bold").fillColor(ink)
          .text(brand.cliCommand.toUpperCase(), cx - logoSize / 2, logoTop + logoSize / 2 - 8, { width: logoSize, align: "center" });

        doc.fontSize(8).font("Helvetica-Bold").fillColor(bronze)
          .text(brand.name.toUpperCase(), L, 114, { width: CW, align: "center", characterSpacing: 1 });
        doc.fontSize(7.5).font("Helvetica").fillColor(inkFaint)
          .text("DOMAIN OWNERSHIP REGISTRY", L, 126, { width: CW, align: "center", characterSpacing: 1.5 });

        // ---- title ----
        doc.fontSize(25).font("Times-Bold").fillColor(ink)
          .text("Certificate of Subdomain Ownership", L, 146, { width: CW, align: "center" });

        // ---- ornamental divider ----
        const divY = 186;
        doc.lineWidth(0.75).strokeColor(bronze);
        doc.moveTo(cx - 110, divY).lineTo(cx - 16, divY).stroke();
        doc.moveTo(cx + 16, divY).lineTo(cx + 110, divY).stroke();
        doc.save();
        doc.translate(cx, divY).rotate(45);
        doc.rect(-4, -4, 8, 8).fillColor(bronze).fill();
        doc.restore();

        // ---- certifying statement ----
        doc.fontSize(11).font("Times-Italic").fillColor(inkSoft)
          .text("This is to certify that", L, 204, { width: CW, align: "center" });

        doc.fontSize(16).font("Times-Bold").fillColor(ink)
          .text(ownerName, L, 223, { width: CW, align: "center" });

        doc.fontSize(11).font("Times-Italic").fillColor(inkSoft)
          .text("is the registered and verified owner of the subdomain", L, 248, { width: CW, align: "center" });

        doc.fontSize(25).font("Times-Bold").fillColor(ink)
          .text(fullDomain, L, 270, { width: CW, align: "center" });

        doc.lineWidth(1).strokeColor(bronze)
          .moveTo(cx - 80, 306).lineTo(cx + 80, 306).stroke();

        // ---- details band ----
        const bandY = 322;
        const bandH = 46;
        doc.lineWidth(0.5).strokeColor(line);
        doc.moveTo(L, bandY).lineTo(R, bandY).stroke();
        doc.moveTo(L, bandY + bandH).lineTo(R, bandY + bandH).stroke();

        const colW = CW / 4;
        function detail(i: number, label: string, value: string, color = ink) {
          const x = L + colW * i;
          doc.fontSize(7.5).font("Helvetica-Bold").fillColor(inkFaint)
            .text(label.toUpperCase(), x, bandY + 8, { width: colW, align: "center", characterSpacing: 0.5 });
          doc.fontSize(10.5).font("Helvetica-Bold").fillColor(color)
            .text(value, x, bandY + 21, { width: colW, align: "center" });
        }

        detail(0, "Parent Domain", subdomain.domain);
        detail(1, "Target", subdomain.target || "—");
        detail(2, "DNS Mode", subdomain.dns_mode);
        const st = statusStyles[subdomain.status as string] || statusStyles.INACTIVE;
        detail(3, "Status", subdomain.status, st.fg);

        // ---- signature / seal / date row ----
        const sigY = bandY + bandH + 34;

        // certificate no. — left
        doc.fontSize(11).font("Courier-Bold").fillColor(ink)
          .text(certId, L, sigY, { width: 200, align: "center" });
        doc.lineWidth(0.75).strokeColor(inkFaint)
          .moveTo(L + 20, sigY + 18).lineTo(L + 180, sigY + 18).stroke();
        doc.fontSize(7.5).font("Helvetica-Bold").fillColor(inkFaint)
          .text("CERTIFICATE NO.", L, sigY + 23, { width: 200, align: "center", characterSpacing: 0.5 });

        // official seal — center
        const sealC = { x: cx, y: sigY + 12, r: 32 };

        // laurel accents flanking the seal
        function laurel(side: 1 | -1) {
          const baseX = sealC.x + side * (sealC.r + 6);
          for (let i = 0; i < 4; i++) {
            const t = i / 3;
            const ly = sealC.y - 14 + t * 30;
            const spread = 10 + t * 4;
            doc.save();
            doc.lineWidth(0.75).strokeColor(bronze);
            doc.moveTo(baseX, sealC.y + 16)
              .quadraticCurveTo(baseX + side * spread * 0.6, ly, baseX + side * spread, ly - 2)
              .stroke();
            doc.restore();
          }
        }
        laurel(-1);
        laurel(1);

        // double ring
        doc.lineWidth(1.4).strokeColor(bronze).circle(sealC.x, sealC.y, sealC.r).stroke();
        doc.lineWidth(0.5).strokeColor(bronze).circle(sealC.x, sealC.y, sealC.r - 6).stroke();

        // small 5-point star, centered
        function starPoints(ox: number, oy: number, outerR: number, innerR: number) {
          const pts: [number, number][] = [];
          for (let i = 0; i < 10; i++) {
            const r = i % 2 === 0 ? outerR : innerR;
            const angle = -Math.PI / 2 + (i * Math.PI) / 5;
            pts.push([ox + r * Math.cos(angle), oy + r * Math.sin(angle)]);
          }
          return pts;
        }
        doc.polygon(...starPoints(sealC.x, sealC.y - 3, 7, 3)).fillColor(bronze).fill();

        // stacked labels, clear of the ring and the star
        doc.fontSize(6.5).font("Helvetica-Bold").fillColor(bronze)
          .text(brand.cliCommand.toUpperCase(), sealC.x - sealC.r, sealC.y - sealC.r + 10, { width: sealC.r * 2, align: "center", characterSpacing: 1 });
        doc.fontSize(7.5).font("Times-Bold").fillColor(bronze)
          .text("VERIFIED", sealC.x - sealC.r, sealC.y + 10, { width: sealC.r * 2, align: "center", characterSpacing: 0.5 });

        // date issued — right
        const rightColX = R - 200;
        doc.fontSize(11).font("Times-Bold").fillColor(ink)
          .text(fmt(issuedAt), rightColX, sigY, { width: 200, align: "center" });
        doc.lineWidth(0.75).strokeColor(inkFaint)
          .moveTo(rightColX + 20, sigY + 18).lineTo(rightColX + 180, sigY + 18).stroke();
        doc.fontSize(7.5).font("Helvetica-Bold").fillColor(inkFaint)
          .text("DATE ISSUED", rightColX, sigY + 23, { width: 200, align: "center", characterSpacing: 0.5 });

        // ---- registered contact ----
        const contactY = sigY + 56;
        doc.fontSize(8.5).font("Helvetica").fillColor(inkSoft)
          .text(`Registered to  ${ownerName}${user?.email ? "  ·  " + user.email : ""}`, L, contactY, { width: CW, align: "center" });

        // ---- verification note ----
        doc.fontSize(8).font("Times-Italic").fillColor(inkFaint)
          .text("This certificate is cryptographically signed with HMAC-SHA256 and may be verified using the certificate number above.",
            L, contactY + 18, { width: CW, align: "center" });
        doc.fontSize(7.5).font("Courier").fillColor(bronze)
          .text(verifyUrl.href, L, contactY + 34, { width: CW, align: "center" });

        // ---- footer signature hash ----
        const footerY = PAGE_H - 46;
        doc.lineWidth(0.5).strokeColor(line).moveTo(L, footerY).lineTo(R, footerY).stroke();
        doc.fontSize(7).font("Courier").fillColor(inkFaint)
          .text(sigShort, L, footerY + 8, { width: CW, align: "center" });

        doc.end();
      } catch (err) {
        reject(err);
      }
    });

    const bytes = new Uint8Array(pdf);
    await saveOwnershipCertificate(getCloudflareContext().env, payload, userId, signature, bytes);
    return certificatePdfResponse(bytes, fullDomain);
  } catch {
    console.error("Certificate generation or storage failed");
    return NextResponse.json({ error: "Failed to generate certificate" }, { status: 500 });
  }
}
