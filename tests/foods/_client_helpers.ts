import { expect, vi } from "vitest";
import type { Food } from "@/lib/foods";
import { DEADLINES } from "@/lib/fetch-with-deadline";

export const USER_ID = "11111111-1111-4111-8111-111111111111";
export const OTHER_USER = "99999999-9999-4999-8999-999999999999";

export function installMemoryStorage(): Storage {
  const map = new Map<string, string>();
  const store = {
    get length() { return map.size; },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, String(v)); },
    removeItem: (k: string) => { map.delete(k); },
    clear: () => { map.clear(); },
  } as Storage;
  (globalThis as { localStorage?: Storage }).localStorage = store;
  return store;
}

export const jsonFetch = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
export const failingFetch = (error: unknown) => vi.fn(async () => { throw error; }) as unknown as typeof fetch;
export const sentRequest = (fetchImpl: typeof fetch, call = 0) => {
  const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[call] as [string, RequestInit];
  return { url, init, headers: new Headers(init.headers), body: JSON.parse(String(init.body)) };
};
export async function expectCommitTimeout<T>(run: (fetchImpl: typeof fetch) => Promise<T>, expected: T) {
  vi.useFakeTimers();
  try {
    const out = run(vi.fn(() => new Promise<Response>(() => {})) as unknown as typeof fetch);
    await vi.advanceTimersByTimeAsync(DEADLINES.commit + 10);
    await expect(out).resolves.toBe(expected);
  } finally { vi.useRealTimers(); }
}

export const makeFood = (over: Partial<Food> = {}): Food => ({
  id: "white-rice", name: "White rice, cooked", role: "carb", unit: "cup",
  perUnit: { protein: 4.3, carbs: 44.5, fat: 0.4 }, status: "eats", updatedAt: "2026-09-17T00:00:00.000Z", ...over,
});
export const manyFoods = (n: number): Record<string, Food> => Object.fromEntries(
  Array.from({ length: n }, (_, i) => {
    const id = `food-${String(i).padStart(2, "0")}`;
    return [id, makeFood({ id, name: `Food ${i}` })];
  }),
);
export const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
export function deferred() {
  let release!: () => void;
  return { promise: new Promise<void>((r) => { release = r; }), release };
}
export async function within<T>(work: Promise<T>, ms: number, msg: string): Promise<T> {
  let t!: ReturnType<typeof setTimeout>;
  try {
    return await Promise.race([work, new Promise<never>((_, rej) => { t = setTimeout(() => rej(new Error(msg)), ms); })]);
  } finally { clearTimeout(t); }
}
