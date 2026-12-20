/** Phase 18 W2b A4 & W047 (d): freshness tokens, `freshAdmission`, closed-world cache, and JA-015. */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount } from "@/lib/device/account";
import { CLOSED_CACHE_MAX_MS, loadEligibleLocalFoodIds, resetEligibleCache } from "@/lib/foods/eligible-client";
import { noteFoodRulesChanged } from "@/lib/foods/rules-epoch";
import { freshness, parseRulesToken, sameRulesToken } from "@/lib/foods/world/freshness";
import { freshAdmission } from "@/lib/foods/world/rules-version-client";
import { putRow } from "@/lib/sync/idb";
import { eats, F } from "@/tests/helpers/meal-foods";
import {
  closedEligibleBody, FULL, interceptFetch, resetRulesIdb, stubRulesServer, tok, VER, withoutFlags, type RulesServer,
} from "./_world_helpers";

describe("the freshness token and freshAdmission", () => {
  it("parses tokens, checks freshness, and guards freshAdmission against stale/moving/offline refetches", async () => {
    expect(parseRulesToken({ rulesVersion: 3, evidenceVersion: 0 })).toEqual(tok(3, 0));
    for (const bad of [null, {}, { rulesVersion: "3", evidenceVersion: 1 }, { rulesVersion: -1, evidenceVersion: 1 },
      { rulesVersion: 1.5, evidenceVersion: 1 }, { rulesVersion: 1 }]) expect(parseRulesToken(bad)).toBeNull();
    expect(freshness(tok(4, 1), tok(4, 1))).toEqual({ fresh: true });
    expect(freshness(tok(4, 1), tok(5, 1))).toEqual({ fresh: false, reason: "stale" });
    expect(freshness(tok(4, 1), tok(4, 2))).toEqual({ fresh: false, reason: "stale" });
    expect(freshness(tok(4, 1), null)).toEqual({ fresh: false, reason: "offline" });
    expect(freshness(null, tok(4, 1))).toEqual({ fresh: false, reason: "unstamped" });
    expect(sameRulesToken(null, null)).toBe(false);
    const held = { token: tok(4, 1), ids: ["bread"] }; const next = { token: tok(5, 1), ids: [] };
    const refetch = vi.fn();
    expect(await freshAdmission(held, { readToken: async () => tok(4, 1), refetch })).toBe(held);
    expect(refetch).not.toHaveBeenCalled();
    const fetchNext = vi.fn(async () => next);
    expect(await freshAdmission(held, { readToken: async () => tok(5, 1), refetch: fetchNext })).toBe(next);
    expect(fetchNext).toHaveBeenCalledTimes(1);
    const stale = async () => ({ token: tok(4, 1), ids: ["bread"] });
    expect(await freshAdmission(held, { readToken: async () => tok(5, 1), refetch: stale })).toBeNull();
    const newer = { token: tok(6, 1), ids: [] }; const ok = [tok(5, 1), tok(6, 1)]; const moving = [tok(5, 1), tok(7, 1)];
    expect(await freshAdmission(held, { readToken: async () => ok.shift() ?? tok(6, 1), refetch: async () => newer })).toBe(newer);
    expect(await freshAdmission(held, { readToken: async () => moving.shift() ?? tok(7, 1), refetch: async () => newer })).toBeNull();
    expect(await freshAdmission(held, { readToken: async () => null, refetch: async () => held })).toBeNull();
    expect(await freshAdmission(held, { readToken: async () => tok(5, 1),
      refetch: async () => { throw new Error("409 rules_changed"); } })).toBeNull();
    expect(await freshAdmission(null, { readToken: async () => null, refetch: async () => held })).toBeNull();
  });
});

describe("the closed-world eligible cache (W047 d)", () => {
  const A = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const FOODS = eats(F.eggs, F.toast, F.tuna); const IDS = Object.keys(FOODS);
  const T0 = "2026-10-17T03:00:00Z"; const T5 = "2026-10-17T03:05:00Z";
  let server: RulesServer; let eligibleIds: string[];
  const read = async () => {
    server.asked = []; return { set: await loadEligibleLocalFoodIds(bindAccount(A), FOODS), asked: server.asked };
  };
  const warm = async () => { await read(); await read(); };
  const setTime = (iso: string) => vi.setSystemTime(new Date(iso));
  const reset = async () => {
    await resetRulesIdb(A); eligibleIds = [...IDS];
    server = { token: tok(7), world: "closed", boundary: null, asked: [], get body() { return closedEligibleBody(A, eligibleIds); } };
    stubRulesServer(server, "closed");
  };
  beforeEach(reset);
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("handles W4 unflagged, cache hits, server/local invalidations, max age, date roll, and mid-read moves", async () => {
    const base = withoutFlags(closedEligibleBody(A, IDS)); const orig = globalThis.fetch;
    interceptFetch(async (url) => url === VER
      ? Response.json({ ...tok(7), world: "closed", ruleBoundaryAt: null }) : Response.json(base));
    const bad = await loadEligibleLocalFoodIds(bindAccount(A), FOODS);
    expect(bad.size).toBe(0); for (const id of IDS) expect(bad.has(id)).toBe(false);
    vi.stubGlobal("fetch", orig); await warm();
    const first = await read(); const again = await read();
    expect(first.asked).toEqual([VER]); expect(again.asked).toEqual([VER]); expect(again.set).toBe(first.set);
    await reset(); eligibleIds = IDS.slice(1); await warm(); expect((await read()).set.has(IDS[0])).toBe(false);
    eligibleIds = IDS.slice(1, 2); server.token = tok(8); expect([...(await read()).set]).toEqual(IDS.slice(1, 2));
    for (const change of [
      () => { server.token = tok(9); }, () => { server.token = tok(9, 4); }, () => { server.world = "open"; },
      () => { server.boundary = undefined; }, () => { server.token = null; },
    ]) {
      await reset(); await warm(); const held = (await read()).set;
      change(); eligibleIds = [IDS[0]]; const next = await read();
      expect(next.asked).toContain(FULL); expect(next.set).not.toBe(held);
    }
    await reset(); await warm(); await read(); noteFoodRulesChanged();
    await new Promise((r) => setTimeout(r, 0)); expect((await read()).asked).toContain(FULL);
    await putRow(bindAccount(A), "log_entries", "log-1",
      { id: "log-1", user_id: A, slot: "meal-1", local_date: "2026-10-17", rev: 1, items: [] });
    await new Promise((r) => setTimeout(r, 0)); expect((await read()).asked).toContain(FULL);
    server.asked = [];
    await loadEligibleLocalFoodIds(bindAccount(A), { ...FOODS, [IDS[0]]: { ...FOODS[IDS[0]], status: "avoid" } });
    expect(server.asked).toContain(FULL);
    resetEligibleCache(); server.token = null; await read(); server.token = tok(7); expect((await read()).asked).toContain(FULL);
    vi.useFakeTimers({ toFake: ["Date"] }); setTime("2026-10-17T12:00:00"); await warm();
    vi.setSystemTime(new Date(Date.now() + CLOSED_CACHE_MAX_MS + 1)); expect((await read()).asked).toContain(FULL);
    await read(); setTime("2026-10-18T00:00:01"); expect((await read()).asked).toContain(FULL);
    vi.useRealTimers(); await warm(); resetEligibleCache(); const r2 = globalThis.fetch;
    interceptFetch(async (url, b) => { const r = await b(url); if (url === VER) server.token = tok(8); return r; });
    await read(); vi.stubGlobal("fetch", r2); expect((await read()).asked).toContain(FULL);
  });

  it("refetches on boundary passing or moving while behind, and ends JA-015 boundary crossings", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    for (const [now, next] of [[T5, T5], [T0, "2026-10-17T09:00:00Z"], [T0, null]] as const) {
      setTime(T0); server.boundary = T5; await warm(); expect((await read()).asked).toEqual([VER]);
      setTime(now); if (next !== T5) server.boundary = next; expect((await read()).asked).toContain(FULL);
    }
    const OVER = { ended: true, usable: false, clears: false };
    const snap = (s: Awaited<ReturnType<typeof read>>["set"]) => ({ ended: s.ended, usable: !s.revoked, clears: s.has(IDS[0]) });
    const orig = globalThis.fetch;
    setTime("2026-10-17T03:04:59Z"); server.boundary = T5;
    interceptFetch(async (url, b) => { if (url === FULL) setTime(T5); return b(url); });
    expect(snap((await read()).set)).toEqual(OVER);
    setTime("2026-10-17T03:04:59Z"); let full = 0; vi.stubGlobal("fetch", orig);
    interceptFetch(async (url, b) => {
      if (url === FULL) await putRow(bindAccount(A), "log_entries", `entry-${full += 1}`, { id: `entry-${full}` });
      return b(url);
    });
    const held = (await read()).set;
    expect(full).toBe(2); expect(snap(held)).toEqual({ ended: false, usable: true, clears: true });
    setTime(T5); expect(snap(held)).toEqual(OVER);
    setTime("2026-10-17T03:04:59Z"); vi.stubGlobal("fetch", orig); await read(); resetEligibleCache();
    interceptFetch(async () => { throw new TypeError("Failed to fetch"); });
    const off = (await read()).set;
    expect(off.offlineCopy).toBe(true); expect(snap(off)).toEqual({ ended: false, usable: true, clears: true });
    setTime(T5); expect(snap(off)).toEqual(OVER);
  });
});
