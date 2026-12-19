import { afterEach, beforeEach, vi } from "vitest";

export function stubLocalStorage(): Map<string, string> {
  const m = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => { m.set(k, v); },
    removeItem: (k: string) => { m.delete(k); },
    clear: () => { m.clear(); },
  });
  return m;
}
export function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e?: unknown) => void;
  return { promise: new Promise<T>((res, rej) => { resolve = res; reject = rej; }), resolve, reject };
}
export function seqIds(preset: string[] = []): () => string {
  const q = [...preset]; let n = 0; return () => q.shift() ?? `id-${++n}`;
}
export function advancingClock(start = 0, step = 10): () => number {
  let t = start; return () => { const cur = t; t += step; return cur; };
}
export const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
export function useTz(tz: string, now?: Date): void {
  let savedTz: string | undefined;
  beforeEach(() => {
    savedTz = process.env.TZ; process.env.TZ = tz;
    if (now) vi.useFakeTimers({ toFake: ["Date"], now });
  });
  afterEach(() => {
    if (now) vi.useRealTimers();
    if (savedTz === undefined) delete process.env.TZ; else process.env.TZ = savedTz;
  });
}
export const localNoon = (date: string) => {
  const [y, m, d] = date.split("-").map(Number); return new Date(y, m - 1, d, 12);
};
export function expectAppliedToken<K extends string, T extends { kind: string }>(
  result: { status: string; token?: T }, kind: K,
): Extract<T, { kind: K }> {
  if (result.status !== "applied" || !result.token || result.token.kind !== kind) {
    throw new Error(`expected applied ${kind} token, got ${result.status}`);
  }
  return result.token as Extract<T, { kind: K }>;
}
