import { serve } from "@hono/node-server";
import { assertCluster } from "./chain.js";
import { env } from "./config.js";
import { q } from "./db.js";
import { indexOnce } from "./indexer.js";
import { keeperTick, settleAll } from "./keeper.js";
import { app } from "./server.js";
import { computeStats } from "./stats.js";

function log(event: string, detail: Record<string, unknown> = {}) {
  process.stdout.write(`${JSON.stringify({ at: new Date().toISOString(), component: "main", event, ...detail })}\n`);
}

async function loop(name: string, everyMs: number, fn: () => Promise<unknown>) {
  for (;;) {
    const started = Date.now();
    try {
      await fn();
      await q("insert into job_runs (job_key, type, status, heartbeat, updated_at) values ($1, $2, 'ok', now(), now()) on conflict (job_key) do update set status = 'ok', heartbeat = now(), last_error = null, updated_at = now()", [`worker:${name}`, name]);
    } catch (e) {
      const msg = e instanceof Error ? e.message.slice(0, 500) : String(e);
      log("loop_error", { loop: name, error: msg });
      await q("insert into job_runs (job_key, type, status, attempts, last_error, heartbeat, updated_at) values ($1, $2, 'error', 1, $3, now(), now()) on conflict (job_key) do update set status = 'error', attempts = job_runs.attempts + 1, last_error = excluded.last_error, heartbeat = now(), updated_at = now()", [`worker:${name}`, name, msg]).catch(() => undefined);
    }
    await new Promise((r) => setTimeout(r, Math.max(1000, everyMs - (Date.now() - started))));
  }
}

async function main() {
  if (env.ALLOW_REAL_MONEY !== "false") throw new Error("real money is disabled in this build");
  await assertCluster();
  serve({ fetch: app.fetch, port: env.PORT, hostname: "0.0.0.0" });
  log("listening", { port: env.PORT });
  if (env.WORKER_ENABLED === "true") {
    void loop("loop", 30_000, async () => undefined);
    void loop("indexer", 15_000, indexOnce);
    void loop("settle", 60_000, settleAll);
    void loop("stats", 120_000, computeStats);
    if (env.KEEPER_ENABLED === "true" && env.DEMO_ENABLED === "true") void loop("keeper", 60_000, keeperTick);
  }
}

main().catch((e: unknown) => {
  log("fatal", { error: e instanceof Error ? e.message : String(e) });
  process.exit(1);
});
