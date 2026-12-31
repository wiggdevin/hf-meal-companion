// @vitest-environment jsdom
/** Account-switch isolation, rules-epoch stamping, and IndexedDB read-error resilience for resolveScan. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { closeAllAccountDbs, openAccountDb } from "@/lib/sync/idb";
import { resolveScan } from "@/lib/barcode/resolve-scan";
import * as scanCache from "@/lib/barcode/scan-cache";
import { offlineMatch } from "@/lib/barcode/client";
import type { CachedRevision } from "@/lib/db/catalog-cache";
import { foodRulesEpoch, noteFoodRulesChanged, noteRulesToken } from "@/lib/foods/rules-epoch";
import { GTIN } from "./_helpers";

const [A, B] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"];
const RESOLVED = {
  status: "resolved", gtin14: GTIN,
  match: {
    catalogFoodId: 7, revisionId: 70, foodRefId: "dddddddd-4444-4444-8444-444444444444",
    description: "Oats", brand: "Acme", source: "off", catalogVersion: "off-1",
    per100g: {}, portions: [], allergenTags: [], policy: { verdict: "allowed" },
  },
};
const catalogRows = async (uid: string) => (unbindAccount(), (await openAccountDb(bindAccount(uid))).getAll("catalog_revisions"));
const deferred = () => {
  const d = { resolve: (_r: Response) => {}, reject: (_e: Error) => {} };
  const fetchImpl = vi.fn(() => new Promise<Response>((res, rej) => { d.resolve = res; d.reject = rej; }));
  return { fetchImpl, resolve: (r: Response) => d.resolve(r), reject: (e: Error) => d.reject(e) };
};
const run = (fetchImpl: unknown) => resolveScan(bindAccount(A), GTIN, undefined, undefined, { fetchImpl: fetchImpl as never });

beforeEach(async () => {
  vi.restoreAllMocks();
  await closeAllAccountDbs();
  unbindAccount();
  localStorage.clear();
  globalThis.indexedDB = new IDBFactory();
});

describe("resolveScan", () => {
  it("returns gone and writes nothing for B when A's lookup settles after B binds", async () => {
    const ok = deferred();
    const p1 = run(ok.fetchImpl);
    await vi.waitFor(() => expect(ok.fetchImpl).toHaveBeenCalled());
    bindAccount(B);
    ok.resolve(Response.json(RESOLVED));
    await expect(p1).resolves.toEqual({ kind: "gone" });
    expect(await catalogRows(B)).toEqual([]);

    const fail = deferred();
    const p2 = run(fail.fetchImpl);
    await vi.waitFor(() => expect(fail.fetchImpl).toHaveBeenCalled());
    bindAccount(B);
    fail.reject(new TypeError("offline"));
    await expect(p2).resolves.toEqual({ kind: "gone" });
    expect(scanCache.readPendingScans()).toEqual([]);
  });

  it("does not trust an answer that was on its way while the phone heard of newer rules", async () => {
    const out = await run(vi.fn(async () => (noteRulesToken({ rulesVersion: 9, evidenceVersion: 1 }, A), Response.json(RESOLVED))));
    expect(out).toMatchObject({ kind: "resolved", response: { status: "resolved", match: { description: "Oats", policy: { verdict: "unverified" } } } });
    const [row] = await catalogRows(A) as CachedRevision[];
    expect(offlineMatch(row)?.policy).toEqual({ verdict: "unverified" });
  });

  it("shows a block and the open questions of such an answer as they came, and an answer under standing rules whole", async () => {
    const answer = (policies: unknown[]) => ({ status: "ambiguous", gtin14: GTIN, cached: false, matches: policies.map((policy) => ({ ...RESOLVED.match, policy })) });
    const blocked = { verdict: "blocked", reason: "allergen:dairy" };
    const open = { verdict: "unverified", allergens: [{ allergen: "dairy", outcome: "unknown", text: "Check the label for dairy", checkable: true }] };
    const said = async (change: () => void, policies: unknown[]) => {
      const out = await run(vi.fn(async () => (change(), Response.json(answer(policies)))));
      return out.kind === "resolved" && out.response.status === "ambiguous" ? out.response.matches.map((m) => m.policy) : out;
    };
    expect(await said(() => {}, [{ verdict: "allowed" }, blocked, open])).toEqual([{ verdict: "allowed" }, blocked, open]);
    expect(await said(noteFoodRulesChanged, [{ verdict: "allowed" }, blocked, open])).toEqual([{ verdict: "unverified" }, blocked, open]);
  });

  it("caches for A with the pre-lookup rules epoch and survives offline cache read errors", async () => {
    const before = foodRulesEpoch();
    const out = await run(vi.fn(async () => (noteFoodRulesChanged(), Response.json(RESOLVED))));
    expect(out.kind).toBe("resolved");
    const rows = await catalogRows(A) as CachedRevision[];
    expect([rows.length, rows[0].rules_epoch, offlineMatch(rows[0])?.policy]).toEqual([1, before, { verdict: "unverified" }]);

    vi.spyOn(scanCache, "resolveOffline").mockRejectedValueOnce(new Error("IndexedDB unavailable"));
    expect(await run(vi.fn(async () => { throw new TypeError("Failed to fetch"); }))).toEqual({ kind: "offline" });
    expect(scanCache.readPendingScans().map((r) => r.gtin14)).toEqual([GTIN]);
  });
});

describe("offline, a shorter form of a saved code", () => {
  const offline = vi.fn(async () => { throw new TypeError("offline"); });
  const scan = (typed: string) => resolveScan(bindAccount(A), typed, undefined, undefined, { fetchImpl: offline as never });

  it.each([["13-digit", GTIN.slice(1), GTIN], ["12-digit", "036000291452", "00036000291452"]])(
    "answers the %s form from the saved scan", async (_n, typed, saved) => {
      await run(vi.fn(async () => Response.json({ ...RESOLVED, gtin14: saved })));
      expect(await scan(typed)).toMatchObject({ kind: "resolved", response: { gtin14: saved, cached: true, match: { revisionId: 70 } } });
      expect(scanCache.readPendingScans()).toEqual([]);
    });

  it("waits for a code nobody scanned under its 14 digits, once", async () => {
    for (const typed of ["036000291452", "0036000291452", "00036000291452"]) expect(await scan(typed)).toEqual({ kind: "offline" });
    expect(scanCache.readPendingScans().map((r) => r.gtin14)).toEqual(["00036000291452"]);
  });
});
