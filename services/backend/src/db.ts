import pg from "pg";
import { env } from "./config.js";

pg.types.setTypeParser(1700, (v) => v); // numeric stays a decimal string
pg.types.setTypeParser(20, (v) => Number(v)); // bigint columns hold slots/ms, within 2^53

/** Worker pool: service role, used by public reads of non-tenant rows and by jobs. */
export const pool = new pg.Pool({ connectionString: env.DATABASE_WORKER_URL ?? env.DATABASE_URL, max: 6 });
/** App pool: subject to row level security; every query runs inside `withOrg`. */
export const appPool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 4 });

export async function q<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const r = await pool.query(text, params);
  return r.rows as T[];
}

export async function q1<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T | null> {
  const rows = await q<T>(text, params);
  return rows[0] ?? null;
}

/** Runs `fn` in a transaction with `app.org_id` set, so RLS scopes every row to the org. */
export async function withOrg<T>(orgId: string, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await appPool.connect();
  try {
    await c.query("begin");
    await c.query("select set_config('app.org_id', $1, true)", [orgId]);
    const out = await fn(c);
    await c.query("commit");
    return out;
  } catch (e) {
    await c.query("rollback").catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    const out = await fn(c);
    await c.query("commit");
    return out;
  } catch (e) {
    await c.query("rollback").catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}
