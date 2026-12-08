import { ImageResponse } from "next/og";

// 0.6.9: white canvas, left aligned headline at 96px, a mono line, one 2px ink rule with a
// square terminal crossing the right edge. No screenshot, gradient or photo.

async function font(weight: 600 | 400, family: "Instrument Sans" | "IBM Plex Mono"): Promise<ArrayBuffer | null> {
  try {
    const css = await (await fetch(`https://fonts.googleapis.com/css2?family=${family.replace(/ /g, "+")}:wght@${weight}`)).text();
    const url = css.match(/src: url\((https:[^)]+)\) format\('(?:truetype|opentype)'\)/)?.[1];
    return url ? await (await fetch(url)).arrayBuffer() : null;
  } catch {
    return null;
  }
}

export async function ogImage(headline: string, line: string) {
  const [sans, mono] = await Promise.all([font(600, "Instrument Sans"), font(400, "IBM Plex Mono")]);
  const fonts = [
    ...(sans ? [{ name: "Instrument Sans", data: sans, weight: 600 as const }] : []),
    ...(mono ? [{ name: "IBM Plex Mono", data: mono, weight: 400 as const }] : []),
  ];
  return new ImageResponse(
    (
      <div style={{ width: 1200, height: 630, background: "#ffffff", display: "flex", flexDirection: "column", justifyContent: "center", padding: "0 96px", position: "relative" }}>
        <div style={{ fontFamily: "Instrument Sans", fontWeight: 600, fontSize: 96, lineHeight: 1.0, letterSpacing: "-0.038em", color: "#0b0b0c", maxWidth: 900 }}>{headline}</div>
        <div style={{ fontFamily: "IBM Plex Mono", fontSize: 28, color: "#5b6270", marginTop: 36, whiteSpace: "pre" }}>{line}</div>
        <div style={{ position: "absolute", right: 0, top: 470, width: 380, height: 2, background: "#0b0b0c", display: "flex" }} />
        <div style={{ position: "absolute", right: 380, top: 465, width: 12, height: 12, background: "#0b0b0c", display: "flex" }} />
      </div>
    ),
    { width: 1200, height: 630, fonts },
  );
}
