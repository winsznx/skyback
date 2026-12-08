// Fetch helpers. Server components call the backend origin directly; the browser calls the
// same-origin /api rewrite. Failures come back as values, never thrown into the UI.

export type Result<T> = { ok: true; data: T; at: number } | { ok: false; status: number; code: string; message: string; at: number };

function base(): string {
  if (typeof window !== "undefined") return "";
  return process.env.SKYBACK_API_ORIGIN ?? "http://127.0.0.1:8787";
}

export async function api<T>(path: string, init?: RequestInit & { revalidate?: number }): Promise<Result<T>> {
  const at = Math.floor(Date.now() / 1000);
  try {
    const res = await fetch(`${base()}${path}`, {
      ...init,
      headers: { "content-type": "application/json", "Skyback-Version": "1", ...(init?.headers ?? {}) },
      credentials: "include",
      ...(typeof window === "undefined" ? { next: { revalidate: init?.revalidate ?? 0 } } : { cache: "no-store" }),
    } as RequestInit);
    const text = await res.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (!res.ok) {
      const err = (body as { error?: { code?: string; message?: string } } | null)?.error;
      return { ok: false, status: res.status, code: err?.code ?? `HTTP_${res.status}`, message: err?.message ?? "Request failed", at };
    }
    return { ok: true, data: body as T, at };
  } catch (e) {
    return { ok: false, status: 0, code: "UNREACHABLE", message: e instanceof Error ? e.message : "unreachable", at };
  }
}

export const post = <T>(path: string, body: unknown, headers?: Record<string, string>) =>
  api<T>(path, { method: "POST", body: JSON.stringify(body), headers });
