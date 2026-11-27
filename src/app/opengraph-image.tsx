import { ImageResponse } from "next/og";
import { brand } from "@/lib/brand";

export const alt = `${brand.name} | ${brand.slogan}`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    <div style={{
      width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center",
      background: "#0a0a0a", color: "#ffffff",
    }}>
      <div style={{
        width: 1000, height: 430, display: "flex", flexDirection: "column", alignItems: "center",
        justifyContent: "center", borderRadius: 24, border: "1px solid #312e81",
        background: "linear-gradient(140deg, #24204e, #0a0a0a 85%)",
      }}>
        <div style={{ fontSize: 68, fontWeight: 700 }}>{brand.name}</div>
        <div style={{ fontSize: 30, color: "#d4d4d4", marginTop: 14 }}>{brand.slogan}</div>
        <div style={{ color: "#c7d2fe", fontSize: 22, marginTop: 28 }}>{brand.domain}</div>
      </div>
    </div>,
    size,
  );
}
