import { readFileSync } from "node:fs";
import { expect, vi } from "vitest";
import type { CachedRevision } from "@/lib/db/catalog-cache";
import type { LogCommitRequest, LogCommitResponse } from "@/lib/log/contract";
import type { LoggedFood } from "@/lib/types";

export const DAY_MS = 24 * 60 * 60 * 1000;
export const DATE = "2026-11-02";
export const YESTERDAY = "2026-11-01";
export const AT_ISO = "2026-11-02T17:00:00.000Z";
export const AT = new Date(AT_ISO);
export const ENTRY_ID = "aaaaaaaa-1111-4111-8111-111111111111";
export const ITEM_ID = "bbbbbbbb-2222-4222-8222-222222222222";
export const REF_ID = "cccccccc-3333-4333-8333-333333333333";
export const ALT_ID = "dddddddd-4444-4444-8444-444444444444";
export const EXTRA_ID = "eeeeeeee-9999-4999-8999-999999999999";
export const DELETED_AT = "2026-11-02T18:00:00.000Z";
export const SERVER_TIME = "2026-11-02T17:00:05.000Z";
export const EMPTY_TOTALS = { local_date: DATE, nutrients: [], micro_coverage_pct: 0 };
export const ZERO_MACROS = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
export const CTX_NY = { localDate: "2026-09-17", tz: "America/New_York", slot: "meal-2" as const };
export const CTX_UTC = { localDate: "2026-09-17", tz: "UTC", slot: "meal-2" as const };

export const REQ: LogCommitRequest = {
  entry_id: ENTRY_ID, eaten_at: AT_ISO, tz: "UTC", local_date: DATE, slot: "meal-2", method: "search",
  items: [{ id: ITEM_ID, seq: 1, food_ref_id: REF_ID, qty: 1, unit: "g", grams: 100, confidence: 0.4 }],
};
export const ENTRY: LoggedFood = {
  id: ENTRY_ID, foodId: "rice", name: "Rice", portionLabel: "100 g", qty: 1, grams: 100,
  macros: { kcal: 130, protein: 2.7, carbs: 28, fat: 0.3 }, at: AT_ISO,
};
export const OPTIMISTIC = { date: DATE, entry: ENTRY };

export const makeItem = (over: Partial<NonNullable<LoggedFood["items"]>[number]> = {}) => ({
  id: ITEM_ID, seq: 1, food_ref_id: REF_ID, grams: 100, qty: 1, unit: "g",
  snapshot: {}, foodId: "rice", name: "Rice", portionLabel: "100 g", macros: ENTRY.macros, ...over,
});
export const serverItem = (id = ITEM_ID, grams = 100, over: Record<string, unknown> = {}) => ({
  id, entry_id: ENTRY_ID, seq: 1, food_ref_id: REF_ID, qty: 1, unit: "g", grams,
  portion_id: null, food_revision_id: null, was_edited: false, confidence: null, snapshot: {} as never, ...over,
}) as LogCommitResponse["items"][number];

export const OK: LogCommitResponse = { status: "ok", entry_id: ENTRY_ID, rev: 1, items: [serverItem()], totals: EMPTY_TOTALS };
export const SERVER_ROW = {
  id: ENTRY_ID, rev: 6, eaten_at: AT_ISO, tz: "UTC", local_date: DATE, slot: "meal-2",
  method: "search", note: null, items: [serverItem(ITEM_ID, 175)],
};
export const makeRevision = (over: Record<string, unknown> = {}) => ({
  revision_id: 910, catalog_food_id: 41, description: "Ella's pouch", brand: "Ella's Kitchen",
  source: "off", version_label: "off-2026-09", cached_at: AT_ISO,
  per_100g: { energy_kcal: 60, protein: 1, carbohydrate: 12, fat_total: 0.4 },
  portions: [{ id: 5, description: "1 pouch (90 g)", gramWeight: 90, isDefault: true }], ...over,
}) as unknown as CachedRevision;

export const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
export const jsonFetch = (status: number, body: unknown) =>
  vi.fn(async () => jsonRes(body, status)) as unknown as typeof fetch;
export const downFetch = () =>
  vi.fn(async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch;
export const hangingFetch = () => vi.fn(() => new Promise<Response>(() => {})) as unknown as typeof fetch;
export function heldFetch() {
  let resolve!: (res: Response) => void;
  let reject!: (err: unknown) => void;
  const fetchImpl = vi.fn(() => new Promise<Response>((res, rej) => { resolve = res; reject = rej; })) as unknown as typeof fetch;
  return {
    fetchImpl, resolve: (r: Response) => resolve(r), reject: (e: unknown) => reject(e),
    called: () => vi.waitFor(() => { expect(fetchImpl).toHaveBeenCalledTimes(1); }),
  };
}
export const unreadableFetch = (status: number) => vi.fn(async () => new Response(
  new ReadableStream({ start(c) { c.error(new Error("the body never arrived")); } }),
  { status, headers: { "content-type": "application/json" } },
)) as unknown as typeof fetch;
export const stallingFetch = (status = 200) => vi.fn(async () => new Response(
  new ReadableStream({ start() {} }), { status, headers: { "content-type": "application/json" } },
)) as unknown as typeof fetch;
export function deferred<T = void>() {
  let resolve!: (value: T) => void;
  return { promise: new Promise<T>((r) => { resolve = r; }), resolve };
}
export const flushTurns = async (n = 20) => {
  for (let i = 0; i < n; i += 1) await new Promise((r) => setTimeout(r, 0));
};
export const readRepo = (rel: string) => readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8");
