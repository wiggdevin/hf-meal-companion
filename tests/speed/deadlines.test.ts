/** T0 §2 / AC2 — every client fetch goes through fetchWithDeadline and settles within its budget. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { captureMedia, captureText } from "@/lib/capture-client";
import { scanGtin, ScanUnavailable } from "@/lib/barcode/client";
import { commitLogEntry } from "@/lib/log-commit-client";
import { CoachError, postTurn } from "@/lib/coach-client";
import { getFoodDetail, searchFoods } from "@/lib/catalog-client";
import { DEADLINES } from "@/lib/fetch-with-deadline";
import { allOps } from "@/lib/sync/idb";
import { resetTestAccount } from "@/tests/helpers/account";
import type { AccountHandle } from "@/lib/device/account";
import { CTX_NY, ENTRY_ID, ITEM_ID, REF_ID, jsonRes } from "./_fixtures";

let h: AccountHandle;
vi.mock("@/lib/supabase/client", () => ({
  browserClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
    auth: { getClaims: async () => ({ data: null }) },
  }),
}));

const abortErr = () => new DOMException("Aborted", "AbortError");
const slowServer = (ms = 60_000): typeof fetch => vi.fn((_i: unknown, init?: RequestInit) =>
  new Promise<Response>((resolve, reject) => {
    const t = setTimeout(() => resolve(new Response("{}", { status: 200 })), ms);
    init?.signal?.addEventListener("abort", () => { clearTimeout(t); reject(abortErr()); });
  })) as unknown as typeof fetch;
const abortOnly = (): typeof fetch => vi.fn((_i: unknown, init?: RequestInit) =>
  new Promise<Response>((_res, rej) => init?.signal?.addEventListener("abort", () => rej(abortErr())))) as never;
const within = async <T>(ms: number, work: Promise<T>): Promise<T> => {
  const settled = work.then((v) => v, (e: unknown) => e as T);
  await vi.advanceTimersByTimeAsync(ms);
  return settled;
};
const flushImmediates = async (n = 20) => {
  for (let i = 0; i < n; i += 1) await new Promise((r) => setImmediate(r));
};
const COMMIT = {
  entry_id: ENTRY_ID, eaten_at: "2026-09-17T12:00:00.000Z", tz: CTX_NY.tz, local_date: CTX_NY.localDate,
  slot: CTX_NY.slot, method: "search" as const,
  items: [{ id: ITEM_ID, seq: 1, food_ref_id: REF_ID, qty: 1, unit: "g", grams: 100 }],
};

beforeEach(async () => {
  h = await resetTestAccount();
  globalThis.indexedDB = new IDBFactory();
  // Keep setImmediate real so fake-indexeddb transactions do not deadlock.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("fetchWithDeadline budgets", () => {
  it("gives up on propose at 25 s and points her at search", async () => {
    expect(await within(DEADLINES.propose, captureText("two eggs", { ...CTX_NY, fetchFn: slowServer() })))
      .toEqual({ kind: "error", status: 0, message: "Capture is resting, try search" });
  });
  it("gives up on sign at 5 s and upload at 20 s", async () => {
    const blob = new Blob(["x"], { type: "image/jpeg" });
    expect(await within(DEADLINES.sign, captureMedia("label", blob, { ...CTX_NY, fetchFn: slowServer() })))
      .toMatchObject({ kind: "error", message: "Capture is resting, try search" });
    const fetchFn = vi.fn((input: unknown, init?: RequestInit) => String(input) === "/api/media/sign"
      ? Promise.resolve(jsonRes({ path: "media/u1/a.jpg", uploadUrl: "https://s.test/u", expiresInSeconds: 60 }))
      : abortOnly()(input as RequestInfo, init)) as unknown as typeof fetch;
    expect(await within(DEADLINES.upload, captureMedia("photo", blob, { ...CTX_NY, fetchFn })))
      .toMatchObject({ kind: "error", message: "The upload did not finish. Try again." });
  });
  it("gives up on barcode at 8 s and coach at 40 s", async () => {
    expect(await within(DEADLINES.barcode, scanGtin({ gtin: "04006381333931" }, { fetchImpl: slowServer() })))
      .toBeInstanceOf(ScanUnavailable);
    const coach = await within(DEADLINES.coach, postTurn(
      { threadId: null, messageId: "44444444-4444-4444-8444-444444444444", text: "hi" }, { fetchImpl: slowServer() }));
    expect(coach).toBeInstanceOf(CoachError);
    expect(coach).toMatchObject({ status: 503, code: "timeout" });
  });
  it("gives up on search and food detail at 6 s", async () => {
    expect(await within(DEADLINES.search, searchFoods("rice", { fetchImpl: slowServer() })))
      .toMatchObject({ kind: "offline", reason: "network" });
    expect(await within(DEADLINES.search, getFoodDetail(12, { fetchImpl: slowServer() })))
      .toEqual({ kind: "blocked" });
  });
  it.each([
    ["slow 60 s server", slowServer, DEADLINES.commit, false],
    ["abort-only server", abortOnly, DEADLINES.commit + 1_000, true],
  ])("gives up on commit against %s and queues one op", async (_l, makeFetch, ms, checkOp) => {
    let done = false;
    const p = commitLogEntry(COMMIT, { fetchImpl: makeFetch() }).then((v) => { done = true; return v; });
    await flushImmediates(); await vi.advanceTimersByTimeAsync(ms); await flushImmediates();
    expect(done).toBe(true);
    expect(await p).toEqual({ status: "queued" });
    if (checkOp) expect((await allOps(h)).filter((o) => o.entity_id === COMMIT.entry_id)).toHaveLength(1);
  });
});
