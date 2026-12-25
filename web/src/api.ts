import { useCallback, useEffect, useState } from "react";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Throws ApiError when the server answers with an error, and TypeError when there is no connection. */
export async function api<T>(path: string, body?: object, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: body ? "POST" : "GET",
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body && JSON.stringify(body),
    signal: signal ?? AbortSignal.timeout(15_000),
  });
  const data = await res.json().catch(() => null);
  // The session ended on the server: App goes back to the sign-in page.
  if (res.status === 401 && path !== "/login") window.dispatchEvent(new Event("signed-out"));
  if (!res.ok) throw new ApiError(res.status, data?.error ?? "The server did not answer correctly");
  return data as T;
}

export const messageOf = (err: unknown) =>
  err instanceof ApiError ? err.message : "No connection. Check your signal and try again.";

/** Loads a path, and again every `every` ms while the tab is visible. Old data stays on screen if a refresh fails. */
export function useData<T>(path: string | null, every = 0) {
  const [state, setState] = useState<{ path: string | null; data?: T; error?: string }>({ path: null });
  const [turn, setTurn] = useState(0);
  const reload = useCallback(() => setTurn((n) => n + 1), []);

  useEffect(() => {
    if (!path) return;
    const abort = new AbortController();
    const load = () =>
      api<T>(path, undefined, abort.signal).then(
        (data) => setState({ path, data }),
        (err) => {
          if (abort.signal.aborted) return;
          setState((old) => ({ path, data: old.path === path ? old.data : undefined, error: messageOf(err) }));
        },
      );
    load();
    const timer = every ? setInterval(() => document.visibilityState === "visible" && load(), every) : undefined;
    return () => {
      abort.abort();
      clearInterval(timer);
    };
  }, [path, every, turn]);

  const current = state.path === path ? state : { data: undefined, error: undefined };
  return { data: current.data, error: current.error, reload };
}
