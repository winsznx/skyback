import { chromium } from "@playwright/test";
const out = "/private/tmp/claude-501/s/591882885447/scratchpad";
const b = await chromium.launch();
for (const [tag, w, h] of [["d", 1440, 900], ["m", 390, 844]]) {
  const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: tag === "m" ? 2 : 1 });
  await p.goto("https://skyback.vercel.app/", { waitUntil: "networkidle" });
  await p.waitForTimeout(2500);
  const secs = await p.locator("main.landing > section.screen").all();
  for (let i = 0; i < secs.length; i++) {
    const box = await secs[i].boundingBox();
    console.log(tag, i + 1, Math.round(box.height), box.height >= h ? "ok" : "SHORT");
    await secs[i].screenshot({ path: `${out}/land-${tag}-${i + 1}.png` });
  }
  await p.close();
}
await b.close();
