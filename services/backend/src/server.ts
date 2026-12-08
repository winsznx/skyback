import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { env } from "./config.js";
import { errorBody } from "./http.js";
import { merchantRoutes } from "./routes/merchant.js";
import { payRoutes } from "./routes/pay.js";
import { publicRoutes } from "./routes/public.js";

export const app = new Hono();

const hits = new Map<string, { n: number; reset: number }>();
function limited(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const h = hits.get(key);
  if (!h || h.reset < now) {
    hits.set(key, { n: 1, reset: now + windowMs });
    return false;
  }
  h.n += 1;
  return h.n > max;
}

app.use("*", async (c, next) => {
  const id = c.req.header("x-request-id") ?? randomUUID();
  c.set("requestId" as never, id as never);
  c.header("x-request-id", id);
  c.header("skyback-version", "1");
  const ip = c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  if (limited(`${ip}:${c.req.method === "GET" ? "r" : "w"}`, c.req.method === "GET" ? 600 : 120, 60_000)) {
    return c.json({ error: { code: "RATE_LIMITED", message: "Too many requests. Try again in a minute.", requestId: id, retryable: true } }, 429);
  }
  const start = Date.now();
  await next();
  process.stdout.write(`${JSON.stringify({ at: new Date().toISOString(), requestId: id, method: c.req.method, path: c.req.path.replace(/\/(receipts|orders)\/[^/]+/, "/$1/:id"), status: c.res.status, ms: Date.now() - start })}\n`);
});

// Solana Pay wallets call /api/pay from their own origin.
app.use("/api/pay/*", cors({ origin: "*", allowMethods: ["GET", "POST", "OPTIONS"], allowHeaders: ["content-type"] }));
// Mutations must come from the app's own origin (CSRF); Solana Pay is exempt by spec.
app.use("/api/*", async (c, next) => {
  if (c.req.method !== "GET" && c.req.method !== "OPTIONS" && !c.req.path.startsWith("/api/pay/")) {
    const origin = c.req.header("origin");
    const allowed = new URL(env.APP_URL).origin;
    if (origin && origin !== allowed && !origin.startsWith("http://localhost")) {
      return c.json({ error: { code: "BAD_ORIGIN", message: "Request origin not allowed.", requestId: "", retryable: false } }, 403);
    }
  }
  await next();
});

app.get("/health/live", (c) => c.json({ ok: true }));
app.get("/api/health/live", (c) => c.json({ ok: true }));
app.route("/api/public", publicRoutes);
app.route("/api/pay", payRoutes);
app.route("/api", merchantRoutes);
app.notFound((c) => c.json({ error: { code: "NOT_FOUND", message: "Not found.", requestId: "", retryable: false } }, 404));
app.onError((e, c) => errorBody(c, e));
