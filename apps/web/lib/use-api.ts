"use client";

import { useCallback, useEffect, useState } from "react";
import { api, type Result } from "./api";

/**
 * Client data with honest states: loading, data with its read time (stale after 60 s),
 * offline (last known data kept), error. Never invents a value.
 */
export function useApi<T>(path: string | null) {
  const [res, setRes] = useState<Result<T> | null>(null);
  const [last, setLast] = useState<{ data: T; at: number } | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!path) return;
    let live = true;
    api<T>(path).then((r) => {
      if (!live) return;
      setRes(r);
      if (r.ok) setLast({ data: r.data, at: r.at });
    });
    return () => {
      live = false;
    };
  }, [path, tick]);

  const refresh = useCallback(() => setTick((t) => t + 1), []);
  const loading = path !== null && res === null;
  const offline = res !== null && !res.ok && res.status === 0;
  return { res, data: last?.data ?? null, at: last?.at ?? null, loading, offline, refresh };
}
