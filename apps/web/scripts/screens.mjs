// Screenshots every route at desktop (1440) and phone (390) widths.
// Usage: BASE=http://localhost:3100 node scripts/screens.mjs [route ...]
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";

const BASE = process.env.BASE ?? "http://localhost:3100";
const OUT = process.env.OUT ?? "/private/tmp/claude-501/s/591882885447/scratchpad/screens";
const ALL = [
  "/", "/c/live-link", "/try", "/r/rcpt-yes", "/r/rcpt-no", "/r/rcpt-waiting", "/r/rcpt-due", "/r/rcpt-late",
  "/v", "/v/DevFixtureSig1", "/stats", "/docs", "/docs/program-reference", "/status", "/terms", "/privacy", "/security",
  "/auth", "/app", "/app/new", "/app/c/live", "/app/c/live/sales", "/app/c/live/refunds", "/app/settings", "/app/reports", "/app/operations",
];
const routes = process.argv.slice(2).length ? process.argv.slice(2) : ALL;
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
for (const [w, h, tag] of [[1440, 900, "desk"], [390, 844, "phone"]]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  for (const r of routes) {
    const name = (r === "/" ? "home" : r.slice(1).replace(/[/]/g, "_")) + `.${tag}.png`;
    try {
      await page.goto(BASE + r, { waitUntil: "networkidle", timeout: 60000 });
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${OUT}/${name}`, fullPage: true });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      console.log(`${tag} ${r} ok${overflow ? " HORIZONTAL-OVERFLOW" : ""}`);
    } catch (e) {
      console.log(`${tag} ${r} FAIL ${e.message.split("\n")[0]}`);
    }
  }
  await ctx.close();
}
await browser.close();
