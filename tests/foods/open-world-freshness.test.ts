/** Phase 18 W8 (phone): open snapshot freshness (A6, A10, A12; Sol r2; W137; JC-009; JA-014/015). */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount } from "@/lib/device/account";
import { baseFoodName } from "@/lib/foods/base-name";
import { loadEligibleLocalFoodIds, recheckHeldOpenSet, StampedEligibleSet } from "@/lib/foods/eligible-client";
import { MEAL_SNAPSHOT_KEY, readMealSnapshot, saveMealSnapshot, snapshotEpoch } from "@/lib/foods/meal-snapshot-store";
import { currentEligibleView, openWorldOf } from "@/lib/foods/rule-marks";
import { noteRulesToken, recipeVerdictEpoch, resetFoodRulesMemoryForTests } from "@/lib/foods/rules-epoch";
import { ownPlateEvidence } from "@/lib/foods/world/plate-evidence";
import { planDay, type DaySlot } from "@/lib/meals/day";
import { livePool } from "@/lib/meals/open-world";
import { SUGGESTIONS_NEED_CONNECTION } from "@/lib/meals/snapshot";
import type { MealSnapshotV3 } from "@/lib/meals/snapshot-v3";
import { loadAcceptedRecipeSelections } from "@/lib/recipes/accepted-client";
import { withAcceptedRecipeSelections } from "@/lib/recipes/accepted-overlay";
import { resolveDay } from "@/lib/resolve";
import type { EligibleFoods } from "@/lib/server/eligible-foods";
import { defaultSettings } from "@/lib/store";
import { deleteMeta, putMeta, putRow } from "@/lib/sync/idb";
import type { Store } from "@/lib/types";
import { openSnapshot } from "@/tests/helpers/open-snapshot";
import {
  closedEligibleBody, FULL, interceptFetch, resetRulesIdb, stubRulesServer, tok, VER, withoutFlags, type RulesServer,
} from "./_world_helpers";

const A = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"; const B = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const DAY = 86_400_000; const CHICKEN = "universe:chicken-breast-roasted";
const ERR = "Couldn’t check your food rules";
const UNKNOWN = { verdict: "unknown", reason: "Checking against your updated food rules." };
const SLOTS: DaySlot[] = ["08:00", "12:30", "19:00"].map((clock, i) =>
  ({ id: `meal-${i + 1}` as DaySlot["id"], clock, target: { kcal: 600, protein: 40, carbs: 60, fat: 20 } }));
let server: RulesServer; const acct = () => bindAccount(A);
const body = (rv: number, ev = 3, opts: Parameters<typeof openSnapshot>[0] = {}) =>
  openSnapshot({ accountId: A, rulesVersion: rv, evidenceVersion: ev, ...opts });
const pool = async () => {
  const set = await loadEligibleLocalFoodIds(acct(), {}); const open = openWorldOf(set);
  return { set, open, ids: open ? Object.keys(livePool(open, {})) : [] };
};
const fresh = async () => { server.asked = []; return pool(); };
const seeds = (s: StampedEligibleSet) => openWorldOf(s) !== undefined || currentEligibleView({}, {}, s) !== undefined;
const setTime = (iso: string) => vi.setSystemTime(new Date(iso));
const reset = async (b: string | null = null) => {
  await resetRulesIdb(A); server = { token: tok(7), body: body(7), asked: [], boundary: b }; stubRulesServer(server, "open");
};
beforeEach(() => reset());
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("acceptance 10, 12, Sol r2 BLOCK, and W137", () => {
  it("refetches on Avoid/vegetarian/cleared/evidence change and never generates excluded food", async () => {
    expect((await pool()).ids).toContain(CHICKEN);
    expect((await readMealSnapshot(acct()))?.snapshot.schemaVersion).toBe(3);
    server.token = tok(8); server.body = body(8, 3, { avoidNames: ["Chicken breast"] });
    const next = await fresh();
    expect(server.asked).toEqual([VER, FULL, VER]); expect(next.ids).not.toContain(CHICKEN);
    for (let d = 0; d < 30; d += 1) {
      const date = new Date(Date.parse("2026-10-06") + d * DAY).toISOString().slice(0, 10);
      const plan = planDay(date, SLOTS, livePool(next.open!, {}), undefined, next.open!.evidence, next.open!.taste, next.open!.ranking);
      for (const { plate } of plan.plates) expect(plate.rows.some((r) => baseFoodName(r.food.name) === "chicken breast")).toBe(false);
    }
    server.token = tok(9);
    const stale = await pool();
    expect(stale.open).toBeUndefined(); expect(stale.set.size).toBe(0); expect(stale.set.has(CHICKEN)).toBe(false);
    server.body = body(9, 3, { flags: ["vegetarian"] });
    const veg = await pool(); expect(veg.ids.length).toBeGreaterThan(20);
    for (const id of veg.ids) { const n = veg.open!.foods[id].name; expect([n, ownPlateEvidence(n).meat]).not.toEqual([n, "present"]); }
    server.token = tok(10); server.body = body(10, 3, { avoidNames: ["Chicken breast"] });
    const held = await pool(); expect(held.ids).not.toContain(CHICKEN); expect(held.set.has(CHICKEN)).toBe(false);
    server.token = tok(11); server.body = body(11); expect((await pool()).ids).toContain(CHICKEN);
    server.token = tok(11, 4); server.body = body(11, 4, { withhold: ["chicken-breast-roasted"] });
    for (let i = 0; i < 3; i += 1) {
      const r = await pool(); expect(r.ids).not.toContain(CHICKEN); expect(r.set.has(CHICKEN)).toBe(false);
    }
  });

  it("refetches when removed from release/held or when server omits world field", async () => {
    for (const _why of ["removed from OPEN_WORLD_USER_IDS", "put on hold"]) {
      void _why; await reset(); expect((await pool()).ids).toContain(CHICKEN);
      expect((await readMealSnapshot(acct()))?.snapshot.schemaVersion).toBe(3);
      server.world = "closed"; server.body = { ...body(7).eligible };
      const next = await fresh(); expect(server.asked[0]).toBe(VER); expect(server.asked).toContain(FULL);
      expect(next.open).toBeUndefined(); expect(next.set.has(CHICKEN)).toBe(false);
    }
    server.world = "open"; server.body = body(7); await pool(); server.asked = [];
    interceptFetch(async (url) => { server.asked.push(url); return Response.json(url === VER ? server.token : server.body); });
    await pool(); expect(server.asked).toContain(FULL);
  });

  it("W137 holds/withdraws/restores across date change, races, unreachable server, and closed sets", async () => {
    const hold = async () => {
      const s = (await pool()).set as StampedEligibleSet;
      expect(s).toBeInstanceOf(StampedEligibleSet); expect(seeds(s)).toBe(true); server.asked = []; return s;
    };
    const s1 = await hold(); server.world = "closed";
    const c1 = recheckHeldOpenSet(acct(), s1);
    expect(seeds(s1)).toBe(false); expect(await c1).toBe("withdrawn");
    expect(server.asked).toEqual([VER]); expect(seeds(s1)).toBe(false); expect(s1.has(CHICKEN)).toBe(false);
    server.world = "open"; s1.markProvisional();
    expect(await recheckHeldOpenSet(acct(), s1)).toBe("withdrawn"); expect(seeds(s1)).toBe(false);
    await reset(); const s2 = await hold(); server.token = tok(8);
    const c2 = recheckHeldOpenSet(acct(), s2);
    expect(seeds(s2)).toBe(false); expect(await c2).toBe("withdrawn"); expect(seeds(s2)).toBe(false); expect(s2.has(CHICKEN)).toBe(false);
    await reset(); const s3 = await hold(); s3.markProvisional();
    expect(seeds(s3)).toBe(false); expect(await recheckHeldOpenSet(acct(), s3)).toBe("fresh");
    expect(seeds(s3)).toBe(true); expect(s3.has(CHICKEN)).toBe(true);
    server.token = null; expect(await recheckHeldOpenSet(acct(), s3)).toBe("provisional"); expect(seeds(s3)).toBe(false);
    await reset(); const s4 = await hold();
    let release = () => {}; const gate = new Promise<void>((r) => { release = r; });
    interceptFetch(async (url, base) => { await gate; return base(url); });
    const first = recheckHeldOpenSet(acct(), s4); s4.markProvisional(); release();
    expect(await first).toBe("provisional"); expect(seeds(s4)).toBe(false);
    server.asked = [];
    const closed = new StampedEligibleSet(["food-1"], new Map(), "k", 0, undefined, Date.now(), A);
    closed.markProvisional(); expect(closed.isProvisional).toBe(false);
    expect(await recheckHeldOpenSet(acct(), closed)).toBe("closed"); expect(server.asked).toEqual([]);
  });
});

describe("acceptance 6 and JC-009 rule boundaries", () => {
  it("reuses fresh held snapshot; rejects offline, >7d, foreign, bad v3, uncached v2, bad version, and unflagged", async () => {
    await pool(); expect((await fresh()).ids).toContain(CHICKEN); expect(server.asked).toEqual([VER]);
    server.token = null; server.body = null; await expect(pool()).rejects.toThrow(SUGGESTIONS_NEED_CONNECTION);
    const old = body(7, 3, { computedAt: new Date(Date.now() - 7 * DAY - 60_000).toISOString() });
    await saveMealSnapshot(acct(), old, old.eligible as EligibleFoods, await snapshotEpoch(acct()));
    expect(await readMealSnapshot(acct())).toBeNull(); await expect(pool()).rejects.toThrow(SUGGESTIONS_NEED_CONNECTION);
    server.token = tok(7); server.body = old; await expect(pool()).rejects.toThrow(ERR);
    const foreign = body(7, 3, { accountId: B });
    await putMeta(acct(), MEAL_SNAPSHOT_KEY, { snapshot: foreign, eligible: foreign.eligible, epoch: 0 });
    expect(await readMealSnapshot(acct())).toBeNull(); server.body = foreign; await expect(pool()).rejects.toThrow(ERR);
    const broken = JSON.parse(JSON.stringify(body(7))); broken.admittedUniverseIds = [];
    server.body = broken; await expect(pool()).rejects.toThrow(ERR);
    server.world = "closed"; server.boundary = undefined; server.body = closedEligibleBody(A, [], 2, "o2.1"); server.asked = [];
    expect(openWorldOf(await loadEligibleLocalFoodIds(acct(), {}))).toBeUndefined(); expect(server.asked).toEqual([VER, FULL]);
    server.asked = []; await loadEligibleLocalFoodIds(acct(), {}); expect(server.asked).toEqual([VER, FULL]);
    server.world = "open"; server.boundary = null; noteRulesToken(tok(7), A); const before = recipeVerdictEpoch();
    server.body = { ...body(8), rankingVersion: "another-build" };
    await expect(pool()).rejects.toThrow(/check your food rules/); expect(recipeVerdictEpoch()).toBe(before + 1);
    const unflagged = withoutFlags(body(7)) as MealSnapshotV3;
    expect(await saveMealSnapshot(acct(), unflagged, unflagged.eligible as EligibleFoods, await snapshotEpoch(acct()))).toBe("stored");
    server.token = tok(7); server.body = body(7); server.asked = []; const { set } = await pool();
    expect(server.asked).toContain(FULL); expect(currentEligibleView({}, defaultSettings(), set)).toBeDefined();
  });

  it("enforces JC-009 boundaries: normal, moved, omitted, half-named, crossed, on-screen, late, ahead, and JA-015", async () => {
    const NOW = "2026-10-17T03:00:00.000Z"; const DAWN = "2026-10-17T03:05:00.000Z"; const LATER = "2026-10-17T09:00:00.000Z";
    vi.useFakeTimers({ toFake: ["Date"] }); setTime(NOW); server.boundary = DAWN; server.body = body(7);
    await pool(); expect((await fresh()).ids).toContain(CHICKEN); expect(server.asked).toEqual([VER]);
    setTime(DAWN); server.boundary = LATER; server.body = body(7, 3, { withhold: ["chicken-breast-roasted"] });
    expect((await fresh()).ids).not.toContain(CHICKEN); expect(server.asked).toContain(FULL);
    await fresh(); expect(server.asked).toEqual([VER]);
    for (const moved of [LATER, null] as const) {
      setTime(NOW); await reset(DAWN); await pool(); server.boundary = moved; await fresh(); expect(server.asked).toContain(FULL);
    }
    server.boundary = undefined; server.body = body(7);
    expect((await pool()).ids).toContain(CHICKEN); expect((await fresh()).ids).toContain(CHICKEN); expect(server.asked).toContain(FULL);
    for (const then of [FULL, VER] as const) {
      setTime(NOW); await reset(then === FULL ? DAWN : undefined);
      interceptFetch(async (url, b) => {
        const res = await b(url); if (url === FULL) server.boundary = then === FULL ? undefined : DAWN; return res;
      });
      const r = await pool(); expect(r.ids).toContain(CHICKEN); setTime(DAWN); expect(openWorldOf(r.set)).toBeUndefined();
      await fresh(); expect(server.asked).toContain(FULL);
    }
    setTime(NOW); await reset(DAWN);
    interceptFetch(async (url, b) => { const r = await b(url); server.boundary = url === FULL ? LATER : DAWN; return r; });
    const crossed = await pool(); expect(crossed.open).toBeUndefined(); expect(crossed.set.size).toBe(0);
    setTime(NOW); await reset(DAWN); const onScreen = (await pool()).set as StampedEligibleSet;
    expect(openWorldOf(onScreen)).toBeDefined();
    setTime(DAWN); expect(openWorldOf(onScreen)).toBeUndefined(); expect(onScreen.has(CHICKEN)).toBe(false);
    expect(await recheckHeldOpenSet(acct(), onScreen)).toBe("withdrawn");
    setTime(NOW); const moved = (await pool()).set as StampedEligibleSet;
    server.boundary = LATER; expect(await recheckHeldOpenSet(acct(), moved)).toBe("withdrawn");
    setTime(NOW); await reset(DAWN);
    interceptFetch(async (url, b) => {
      const r = await b(url); if (server.asked.filter((u) => u.endsWith("rules-version")).length > 1) setTime(DAWN); return r;
    });
    const late = (await pool()).set as StampedEligibleSet;
    expect(Date.now()).toBe(new Date(DAWN).getTime()); expect(openWorldOf(late)).toBeUndefined();
    expect(late.has(CHICKEN)).toBe(false); expect(late.ended).toBe(true);
    setTime(LATER); await reset(DAWN);
    expect(openWorldOf((await pool()).set)).toBeUndefined();
    expect(openWorldOf((await fresh()).set)).toBeUndefined(); expect(server.asked).toContain(FULL);
    server.boundary = new Date(Date.now() + 60_000).toISOString(); expect((await fresh()).ids).toContain(CHICKEN);
    for (const [checked, clock] of [[DAWN, DAWN], [LATER, DAWN], [LATER, NOW]] as const) {
      setTime(NOW); await reset(DAWN); let full = 0;
      interceptFetch(async (url, b) => {
        const res = await b(url); if (url !== FULL) return res;
        await putRow(acct(), "log_entries", `entry-${full += 1}`, { id: `entry-${full}` });
        if (full === 2) { setTime(clock); server.boundary = checked; } return res;
      });
      const set = (await pool()).set as StampedEligibleSet;
      expect({ ended: set.ended, usable: !set.revoked }).toEqual({ ended: true, usable: false });
      expect(set.has(CHICKEN)).toBe(false); expect(full).toBe(2);
    }
  });
});

describe("a planned recipe while another device changes the rules (JA-014)", () => {
  const DATE = "2026-10-06";
  const k = (value: number) => ({ value, status: "known" as const, sourceRevisionId: 1 });
  const planned = {
    id: "selection", localDate: DATE, slotId: "meal-2", recipeId: "bowl", recipeRevisionId: "bowl-v1", recipeName: "Chicken bowl",
    servingFraction: 1, ingredientSnapshot: [{ seq: 1, name: "Rice", foodRefId: null, foodDbId: null, foodRevisionId: null,
      quantity: 1, unit: "cup", grams: 150, purchaseGrams: 150, state: "raw" }],
    nutritionSnapshot: { kcal: k(500), protein: k(40), carbs: k(45), fat: k(15) },
    exactFitAvailable: true, approximateFitAvailable: true, evidenceIssues: [], planRevision: 1, ruleMark: null,
  };
  let flags: string[];
  const recipes = () => loadAcceptedRecipeSelections(DATE, DATE);
  const eligible = () => loadEligibleLocalFoodIds(acct(), {});
  const mark = (rows: Awaited<ReturnType<typeof recipes>>, set: StampedEligibleSet) => {
    const store: Store = { version: 1, firstOpenedAt: "2026-08-01T12:00:00.000Z", settings: defaultSettings(), days: {}, foods: {} };
    return resolveDay(withAcceptedRecipeSelections(store, rows), DATE, 0, set).slots.find((e) => e.slot === "meal-2")?.ruleMark;
  };
  beforeEach(() => {
    resetFoodRulesMemoryForTests(); flags = [];
    interceptFetch(async (url, b) =>
      url.startsWith("/api/recipes/plan") ? Response.json({ selections: [planned], ruleFlags: flags }) : b(url));
  });
  it.each(["closed", "open"] as const)("%s account handles token move, cost, unflagged, and flag mismatch", async (world) => {
    const judged = (rv: number) => (world === "open" ? body(rv) : closedEligibleBody(A));
    server.world = world; server.body = judged(7); const [set, rows] = [await eligible(), await recipes()];
    expect(set.revoked).toBe(false); expect(server.asked.filter((u) => u.startsWith("/api/foods/eligible"))).toHaveLength(1);
    const good = await readMealSnapshot(acct()); expect(good).not.toBeNull(); expect(mark(rows, set)).toBeNull();
    server.token = tok(8); server.body = withoutFlags(judged(8));
    const during = await eligible().catch(() => undefined);
    expect(currentEligibleView({}, defaultSettings(), during)).toBeUndefined();
    expect(openWorldOf(during)).toBeUndefined(); expect(await readMealSnapshot(acct())).toEqual(good);
    server.body = judged(8); const next = await eligible();
    expect(currentEligibleView({}, defaultSettings(), next)).toBeDefined();
    expect(mark(rows, next)).toEqual(UNKNOWN); expect(mark(await recipes(), next)).toBeNull();
    flags = ["vegan"]; expect(mark(await recipes(), await eligible())?.verdict).toBe("unknown");
  });
  it("stops reading as fitting when open answer has newer token and post-check fails", async () => {
    server.world = "open"; server.body = body(7);
    const [set, rows] = [await eligible(), await recipes()]; expect(mark(rows, set)).toBeNull();
    await deleteMeta(acct(), MEAL_SNAPSHOT_KEY); server.body = body(8); let reads = 0;
    interceptFetch(async (url, b) => { if (url === VER && (reads += 1) > 1) throw new TypeError("Failed to fetch"); return b(url); });
    await expect(eligible()).rejects.toThrow(SUGGESTIONS_NEED_CONNECTION); expect(mark(rows, set)).toEqual(UNKNOWN);
  });
});
