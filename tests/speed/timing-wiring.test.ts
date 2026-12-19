/** T0 §1 / AC1 — timing marks sit on the real client hops and close each run as one row set. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { captureMedia, captureText } from "@/lib/capture-client";
import { scanGtin } from "@/lib/barcode/client";
import { commitLogEntry } from "@/lib/log-commit-client";
import { beginRun, buffered, mark, resetTimings } from "@/lib/timing";
import type { LogCommitRequest } from "@/lib/log/contract";
import { resetTestAccount } from "@/tests/helpers/account";
import { CTX_NY, EMPTY_TOTALS, ENTRY, ENTRY_ID, ITEM_ID, REF_ID, deferred, downFetch, jsonRes } from "./_fixtures";

vi.mock("@/lib/sync/outbox", () => ({ enqueue: vi.fn(async () => undefined) }));
vi.mock("@/lib/sync/idb", () => {
  const openAccountDb = vi.fn(async (_h?: unknown) => ({
    get: async (..._a: unknown[]): Promise<unknown[]> => [], put: async (..._a: unknown[]): Promise<undefined> => undefined,
  }));
  return {
    allOps: vi.fn(async () => []), putRow: vi.fn(async () => undefined),
    getRow: vi.fn(async () => undefined), deleteRow: vi.fn(async () => undefined),
    getMeta: vi.fn(async (h: unknown, k: string) => (await openAccountDb(h)).get("meta", k)),
    putMeta: vi.fn(async (h: unknown, k: string, v: unknown) => { await (await openAccountDb(h)).put("meta", v, k); }),
    closeAllAccountDbs: vi.fn(async () => undefined), META_STORE: "meta", openAccountDb,
  };
});
vi.mock("@/lib/store", () => ({
  addExtra: vi.fn(), getDay: vi.fn(() => undefined), removeExtra: vi.fn(), updateExtra: vi.fn(), upsertExtra: vi.fn(),
}));
let serverRead: Record<string, unknown> | null = null;
vi.mock("@/lib/supabase/client", () => ({
  browserClient: () => ({
    auth: { getClaims: async () => ({ data: { claims: { sub: "user-a" } } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: serverRead, error: null }) }) }) }),
  }),
}));

const DATE = CTX_NY.localDate;
const DRAFT = {
  draftId: "3b1f0c62-3d2c-4a52-9a1e-0c2f5d8a7b10", method: "photo", notes: [], items: [],
  spend: { usedToday: 1, softCap: 30 }, timings: { model: 1800, ground: 240 },
};
const REQ: LogCommitRequest = {
  entry_id: ENTRY_ID, eaten_at: "2026-09-17T12:00:00.000Z", tz: "UTC", local_date: DATE, slot: "meal-2", method: "search",
  items: [{ id: ITEM_ID, seq: 1, food_ref_id: REF_ID, qty: 1, unit: "g", grams: 100 }],
};
const OPTIMISTIC = { date: DATE, entry: { ...ENTRY, at: REQ.eaten_at } };
const okCommit = () => vi.fn(async () => jsonRes({
  status: "ok", entry_id: REQ.entry_id, rev: 1, items: [], totals: { ...EMPTY_TOTALS, local_date: DATE },
})) as unknown as typeof fetch;
const scanFetch = () => vi.fn(async () => jsonRes({ status: "not_found", gtin14: "04006381333931", searchHint: {} })) as never;
const mediaFetch = () => vi.fn(async (input: unknown) => String(input) === "/api/media/sign"
  ? jsonRes({ path: "media/u1/a.jpg", uploadUrl: "https://s.test/u", expiresInSeconds: 60 }) : jsonRes(DRAFT)) as never;
const steps = () => buffered().map((r) => r.step);
const runIds = () => new Set(buffered().map((r) => r.run_id)).size;
const runsMap = () => {
  const runs = new Map<string, string[]>();
  for (const r of buffered()) runs.set(r.run_id, [...(runs.get(r.run_id) ?? []), r.step]);
  return runs;
};
const commitSearch = (fetchImpl: typeof fetch, extra: Record<string, unknown> = {}) =>
  commitLogEntry(REQ, { fetchImpl, timingPath: "search-log", optimistic: OPTIMISTIC, ...extra });

beforeEach(async () => { resetTimings(); serverRead = null; await resetTestAccount(); });
afterEach(() => { resetTimings(); vi.restoreAllMocks(); });

describe("a search-log run", () => {
  it("closes as one run carrying the commit and the moment the card went up", async () => {
    await commitSearch(okCommit());
    expect(steps()).toEqual(expect.arrayContaining(["commit", "card-visible"]));
    expect(runIds()).toBe(1);
  });
  it("keeps the card-visible sample when the commit ends in the outbox, and only that", async () => {
    await commitSearch(downFetch());
    expect(steps()).toContain("card-visible");
    expect(steps()).not.toContain("commit");
  });
  it("measures the card from the tap, not from the writes behind it", async () => {
    vi.mocked((await import("@/lib/sync/idb")).getRow).mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 80)); return undefined;
    });
    await commitSearch(okCommit());
    expect(buffered().find((r) => r.step === "card-visible")?.ms).toBeLessThan(80);
  });
  it("counts the record the card cannot exist without, and nothing after the card", async () => {
    const [idb, outbox] = [await import("@/lib/sync/idb"), await import("@/lib/sync/outbox")];
    let clock = 0;
    const nowSpy = vi.spyOn(performance, "now").mockImplementation(() => clock);
    try {
      const [idbGate, reachedIdb, outboxGate, reachedOutbox] = [deferred(), deferred(), deferred(), deferred()];
      vi.mocked(idb.openAccountDb).mockImplementation(async () => {
        reachedIdb.resolve(); await idbGate.promise; return { get: async () => [], put: async () => undefined } as never;
      });
      vi.mocked(outbox.enqueue).mockImplementation(async () => {
        reachedOutbox.resolve(); await outboxGate.promise; return undefined as never;
      });
      let settled = false;
      const done = commitSearch(okCommit()).then((r) => { settled = true; return r; });
      await reachedIdb.promise; clock = 30; idbGate.resolve();
      await reachedOutbox.promise; expect(settled).toBe(false);
      clock = 999_999; outboxGate.resolve(); await done;
      expect(buffered().find((r) => r.step === "card-visible")?.ms).toBe(30);
    } finally { nowSpy.mockRestore(); }
  });
  it("files no sample when there is no card or no path, and keeps card-visible on 503", async () => {
    await commitLogEntry(REQ, { fetchImpl: downFetch(), timingPath: "search-log" });
    await commitLogEntry(REQ, { fetchImpl: okCommit() });
    expect(buffered()).toHaveLength(0);
    await commitSearch(vi.fn(async () => jsonRes({ error: "down" }, 503)) as never);
    expect(steps()).toEqual(["card-visible"]);
  });
  it("measures a commit whose entry turned out to be deleted", async () => {
    serverRead = { id: "44444444-4444-4444-8444-444444444444", rev: 3, local_date: DATE,
      deleted_at: "2026-09-17T18:00:00.000Z", items: [] };
    await commitSearch(okCommit());
    expect(steps()).toContain("commit");
  });
  it("keeps two overlapping search commits in two runs", async () => {
    const ok = okCommit();
    await commitSearch(ok, { run: beginRun("search-log") });
    await commitSearch(ok, { run: beginRun("search-log") });
    expect(runIds()).toBe(2);
  });
});

describe("barcode and capture runs", () => {
  it("keeps the scanner's decode, the lookup and the commit in one row set", async () => {
    mark("barcode", "decode");
    await scanGtin({ gtin: "04006381333931" }, { fetchImpl: scanFetch() });
    await commitLogEntry({ ...REQ, method: "barcode" }, { fetchImpl: okCommit(), timingPath: "barcode" });
    expect(steps()).toEqual(expect.arrayContaining(["decode", "lookup", "commit"]));
    expect(runIds()).toBe(1);
    expect(new Set(buffered().map((r) => r.path))).toEqual(new Set(["barcode"]));
  });
  it("keeps each overlapping scan's lookup and commit under its own run", async () => {
    const [scan, commit, r1, r2] = [scanFetch(), okCommit(), beginRun("barcode"), beginRun("barcode")];
    mark("barcode", "decode", r1); mark("barcode", "decode", r2);
    await scanGtin({ gtin: "04006381333931" }, { fetchImpl: scan, run: r1 });
    await scanGtin({ gtin: "04006381333931" }, { fetchImpl: scan, run: r2 });
    await commitLogEntry({ ...REQ, method: "barcode" }, { fetchImpl: commit, timingPath: "barcode", run: r1 });
    await commitLogEntry({ ...REQ, method: "barcode" }, { fetchImpl: commit, timingPath: "barcode", run: r2 });
    const runs = runsMap();
    expect(runs.size).toBe(2);
    for (const s of runs.values()) {
      expect(s).toEqual(expect.arrayContaining(["decode", "lookup", "commit"]));
      expect(s.filter((step) => step === "lookup")).toHaveLength(1);
    }
  });
  it("keeps each overlapping capture's propose and commit under its own run", async () => {
    const fetchImpl = vi.fn(async () => jsonRes(DRAFT)) as unknown as typeof fetch;
    const r1 = await captureText("two eggs", { ...CTX_NY, fetchFn: fetchImpl });
    const r2 = await captureText("a banana", { ...CTX_NY, fetchFn: fetchImpl });
    if (r1.kind !== "draft" || r2.kind !== "draft") throw new Error("expected drafts");
    expect(r1.run?.key).not.toBe(r2.run?.key);
    const commit = okCommit();
    await commitLogEntry({ ...REQ, method: "text" }, { fetchImpl: commit, timingPath: "text", run: r1.run });
    await commitLogEntry({ ...REQ, method: "text" }, { fetchImpl: commit, timingPath: "text", run: r2.run });
    const runs = runsMap();
    expect(runs.size).toBe(2);
    for (const s of runs.values()) expect(s).toContain("propose");
  });
  it("marks propose/model/ground on text and sign/upload/propose/onStep on media", async () => {
    const fetchImpl = vi.fn(async () => jsonRes(DRAFT)) as unknown as typeof fetch;
    await captureText("two eggs", { ...CTX_NY, fetchFn: fetchImpl });
    await commitLogEntry({ ...REQ, method: "text" }, { fetchImpl, timingPath: "text" });
    const byStep = new Map(buffered().map((r) => [r.step, r.ms]));
    expect(byStep.has("propose")).toBe(true);
    expect([byStep.get("model"), byStep.get("ground")]).toEqual([1800, 240]);
    resetTimings();
    const seen: string[] = [];
    const media = mediaFetch();
    await captureMedia("photo", new Blob(["x"], { type: "image/jpeg" }), { ...CTX_NY, fetchFn: media, onStep: (s) => seen.push(s) });
    await commitLogEntry({ ...REQ, method: "photo" }, { fetchImpl: media, timingPath: "photo" });
    expect(seen).toEqual(["sign", "upload", "propose"]);
    expect(steps()).toEqual(expect.arrayContaining(["sign", "upload", "propose"]));
  });
  it("closes its own run when a hop fails, so the next capture starts clean", async () => {
    const failed = await captureMedia("photo", new Blob(["x"], { type: "image/jpeg" }), { ...CTX_NY, fetchFn: downFetch() });
    expect(failed.kind).toBe("error");
    mark("photo", "commit");
    await commitLogEntry({ ...REQ, method: "photo" }, { fetchImpl: okCommit(), timingPath: "photo" });
    expect(steps()).not.toContain("sign");
  });
});
