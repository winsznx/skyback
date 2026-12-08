/**
 * Short-lived response cache with in-flight deduplication. Public pages are
 * read far more often than the chain changes; concurrent visitors share one
 * set of RPC reads instead of each starting their own.
 */
const entries = new Map<string, { at: number; value: Promise<unknown> }>();

export function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = entries.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as Promise<T>;
  const value = load();
  entries.set(key, { at: Date.now(), value });
  value.catch(() => entries.delete(key));
  return value;
}

/** Drops every entry whose key starts with `prefix` (after a payment changes cover). */
export function invalidate(prefix: string): void {
  for (const k of entries.keys()) if (k.startsWith(prefix)) entries.delete(k);
}
