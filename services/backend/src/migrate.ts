import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import pg from "pg";

/** Applies db/migrations/*.sql in order with the owner connection (MIGRATION_DATABASE_URL). */
async function main() {
  const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_WORKER_URL ?? process.env.DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is not set");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  await client.query("create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())");
  const dir = resolve(import.meta.dirname, "../../../db/migrations");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
    const done = await client.query("select 1 from schema_migrations where name = $1", [f]);
    if (done.rowCount) continue;
    await client.query("begin");
    await client.query(readFileSync(resolve(dir, f), "utf8"));
    await client.query("insert into schema_migrations(name) values ($1)", [f]);
    await client.query("commit");
    process.stdout.write(`applied ${f}\n`);
  }
  await client.end();
}

main().catch((e: unknown) => {
  process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
});
