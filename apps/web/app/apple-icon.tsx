import { ImageResponse } from "next/og";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div style={{ width: 180, height: 180, background: "#101114", display: "flex", position: "relative" }}>
        <div style={{ position: "absolute", left: 34, top: 86, width: 78, height: 8, background: "#ffffff", display: "flex" }} />
        <div style={{ position: "absolute", left: 112, top: 73, width: 34, height: 34, background: "#ffffff", display: "flex" }} />
      </div>
    ),
    size,
  );
}
