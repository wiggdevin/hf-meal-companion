/** Picked-food commits (calc #15), deferred recovery (t17), preview/localOnly (UI c/d), drain flags (A033). */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sheetCard } from "@/components/LogFoodSheet.picks";
import type { AccountHandle } from "@/lib/device/account";
import type { CachedRevision } from "@/lib/db/catalog-cache";
import { dbFood, mineAsDb } from "@/lib/food-db";
import type { Food } from "@/lib/foods";
import { bundledFoodUserId, numbersKey, per100gFromBundled, type AdoptableFood } from "@/lib/foods/adopt-client";
import { starterFood } from "@/lib/foods/starter";
import { accountUnitGrams } from "@/lib/foods/unit-grams";
import { uuidV5 as v5 } from "@/lib/foods/uuid5";
import { opIdFor, type LogCommitRequest } from "@/lib/log/contract";
import { catalogCard } from "@/lib/log/catalog-card";
import { deferredKey } from "@/lib/log/deferred-store";
import { markDrainedFlags } from "@/lib/log/drain-flags";
import { accountPer100g, commitPickedFoods, localOnlyCard, preparePickedCommit, sheetPreview,
  type LogPick } from "@/lib/log/picked-commit";
import { commitOrDeferPickedFoods, deferPickedCommit, drainDeferredPicks, readAllDeferred, readDeferred,
  refusedDeferred, retryDeferred } from "@/lib/log/picked-deferred";
import { forgetLoggedEntry, pendingEntryIds } from "@/lib/log-commit-client";
import { cachedFoodRef, resetFoodRefCache } from "@/lib/log-client";
import { readPending } from "@/lib/log/pending";
import { commitNutritionUnchecked } from "@/lib/nutrition-display";
import { addExtra, getDay, loadStore, saveStore, upsertExtra } from "@/lib/store";
import { allOps, putMeta, type OutboxOp } from "@/lib/sync/idb";
import { handleLogEntryResult } from "@/lib/sync/log-entry-ops";
import type { LoggedFood } from "@/lib/types";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";

const srv = vi.hoisted(() => ({ mode: "adopt" as "adopt" | "offline" | "throw", upserts: [] as Record<string, unknown>[],
  ref: "ffffffff-0000-4000-8000-000000000001" }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => {
  if (srv.mode === "throw") throw new Error("the server must not be asked about a local card");
  return {
    auth: { getClaims: async () => ({ data: { claims: { sub: "user-a" } } }) },
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
      upsert: (r: Record<string, unknown>) =>
        (srv.upserts.push(r), { select: () => ({ single: async () => ({ data: { rev: 1 }, error: null }) }) }),
    }),
    rpc: async () => srv.mode === "offline" ? { data: null, error: { message: "offline" } } : { data: srv.ref, error: null },
  };
} }));
let h: AccountHandle;
const AT = new Date("2026-11-02T17:00:00.000Z"), ISO = AT.toISOString(), TZ = "UTC", DATE = "2026-11-02";
const OTHER = "22222222-2222-4222-8222-222222222222", CHICKEN = "chicken-breast-roasted";
const BUNDLED_NS = "6ba7b810-9dad-11d1-80b4-00c04fd430c8", PICKED_NS = "a3c1e0f2-5b7d-4c9e-8f10-2d3e4f5a6b7c";
const CAT_REF = "cccccccc-3333-4333-8333-333333333333", CAT_ITEM = "bbbbbbbb-2222-4222-8222-222222222222";
const CAT_EXTRA = "eeeeeeee-9999-4999-8999-999999999999", REF_1 = "dddddddd-0000-4000-8000-000000000001";
const MEAL = { name: "Lunch bowl", note: "" }, ZERO = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
const mkFood = (id: string, name: string, unit: Food["unit"], p: number, c: number, f: number): Food =>
  ({ id, name, role: "carb", unit, perUnit: { protein: p, carbs: c, fat: f }, status: "eats", updatedAt: ISO });
const OATS = mkFood("oats-cooked", "Oatmeal, cooked", "oz", 0.7, 3.4, 0.4);
const POUCH = mkFood("mystery-pouch", "Grandma's veggie pouch", "pouch", 2, 14, 1);
const MILK = mkFood("milk", "Milk, whole", "ml", 0.033, 0.048, 0.033);
const REV = { revision_id: 910, catalog_food_id: 7, description: "Bread", brand: null, source: "fdc_branded",
  version_label: "v1", per_100g: { energy_kcal: 265, protein: 9, carbohydrate: 49, fat_total: 3.2 },
  portions: [], cached_at: ISO } as unknown as CachedRevision,
  CUR_REV = { ...REV, revision_id: 911,
    per_100g: { energy_kcal: 270, protein: 9, carbohydrate: 50, fat_total: 3.3 } } as CachedRevision;
const must = <T extends { status: string }, S extends T["status"]>(r: T, s: S): Extract<T, { status: S }> =>
  r.status === s ? r as Extract<T, { status: S }> : (() => { throw new Error(r.status); })();
const minter = (startsUp = true) => {
  let up = startsUp;
  const adopted: AdoptableFood[] = [], refs = new Map<string, string>();
  const mint = vi.fn(async (f: AdoptableFood) => {
    if (!up) return null;
    adopted.push(f);
    if (!refs.has(f.id)) refs.set(f.id, `dddddddd-0000-4000-8000-${String(refs.size + 1).padStart(12, "0")}`);
    return refs.get(f.id)!;
  });
  return { mint, adopted, online: () => { up = true; } };
};
const jres = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const okFetch = (bodies: LogCommitRequest[], extra: Record<string, unknown> = {}) =>
  vi.fn(async (_u: string | URL | Request, init?: RequestInit) => {
    const req = JSON.parse(String(init?.body)) as LogCommitRequest;
    bodies.push(req);
    return jres({ status: "ok", entry_id: req.entry_id, rev: 1, ...extra,
      items: req.items.map((i) => ({ ...i, entry_id: req.entry_id, portion_id: null,
        food_revision_id: i.food_revision_id ?? null, was_edited: false, confidence: null, snapshot: {} })),
      totals: { local_date: req.local_date, nutrients: [], micro_coverage_pct: 0 } });
  });
const down = () => vi.fn(async (): Promise<Response> => { throw new TypeError("Failed to fetch"); });
const staleFetch = () => vi.fn(async () => jres({ status: "stale_revision", food_ref_id: CAT_REF, revision_id: 910 }, 422));
const noFetch = () => vi.fn<typeof fetch>();
const has = (o: Record<string, unknown>) => expect.objectContaining(o);
const bPick = (id = "mfz1-ab12-f"): LogPick => ({ source: "bundled", card: { id, foodId: CHICKEN,
  name: "Chicken breast, roasted", portionLabel: "1 cup, chopped or diced", qty: 1, grams: 140,
  macros: { kcal: 231, protein: 43.4, carbs: 0, fat: 5 }, at: ISO } });
const aPick = (food: Food, qty: number, id: string, grams?: number): LogPick => {
  const unit = accountUnitGrams(food);
  return { source: "account", food, card: { id, foodId: food.id, name: food.name, portionLabel: `1 ${food.unit}`,
    qty, grams: grams ?? (unit === null ? 100 * qty : unit * qty), macros: ZERO, at: ISO } };
};
const cPick = (foodRefId: string | null = CAT_REF): LogPick => ({ source: "catalog", itemId: CAT_ITEM, foodRefId,
  revision: REV, grams: 50, qty: 50, unit: "g", portionId: null,
  card: catalogCard({ revision: REV, entryId: CAT_EXTRA, itemId: CAT_ITEM,
    foodRefId: foodRefId ?? "local", grams: 50, qty: 50, portion: null, at: AT }) });
const prep = (picks: LogPick[], o: Partial<Parameters<typeof preparePickedCommit>[0]> = {}) =>
  preparePickedCommit({ picks, slot: "meal-2", at: AT, tz: TZ, ...o });
const send = (picks: LogPick[], o: Partial<Parameters<typeof commitPickedFoods>[0]> = {}) =>
  commitPickedFoods({ picks, slot: "meal-2", at: AT, tz: TZ, ...o });
const defer = (picks: LogPick[], o: Partial<Parameters<typeof commitOrDeferPickedFoods>[0]> = {}) =>
  commitOrDeferPickedFoods({ picks, slot: "meal-3", meal: MEAL, at: AT, tz: TZ, ...o });
const drain = (o: Parameters<typeof drainDeferredPicks>[1] = {}) => drainDeferredPicks(h, o);
const extras = () => getDay(DATE)?.extras ?? [];
const logOps = async () => (await allOps(h)).filter((o) => o.entity === "log_entries");
const resetLocal = async (userId?: string) => {
  srv.upserts.length = 0; h = await resetTestAccount(userId);
  (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  resetFoodRefCache(); saveStore({ ...loadStore(), days: {} });
};
beforeEach(async () => { srv.mode = "adopt"; await resetLocal(); });

describe("bundled food-db & mixed-meal commits", () => {
  it("adopts, matches server maths, keys by account+numbers, retries, isolates accounts, uses default client", async () => {
    const m = minter(), b: LogCommitRequest[] = [];
    const sent = must(await send([bPick()], { mint: m.mint, fetchImpl: okFetch(b) }), "sent");
    const per100 = per100gFromBundled(dbFood(CHICKEN)!);
    expect([b.length, b[0].items[0], sent.entry.items?.[0].snapshot.fat_total?.amount, sent.entry.macros, extras().map((e) => e.id)])
      .toEqual([1, has({ food_ref_id: REF_1, grams: 140, qty: 1, unit: "portion", food_revision_id: null }),
        5.04, { kcal: 231, protein: 43.4, carbs: 0, fat: 5 }, [b[0].entry_id]]);
    expect([m.adopted[0], m.adopted[0].id, m.adopted[0].id]).toEqual([
      has({ name: "Chicken breast, roasted", per100g: has({ energy_kcal: 165, protein: 31, carbohydrate: 0, fat_total: 3.6 }) }),
      await v5(BUNDLED_NS, `bundled:${TEST_USER}:${CHICKEN}:${numbersKey(per100)}`), await bundledFoodUserId(CHICKEN, TEST_USER)]);
    expect(numbersKey({ ...per100, fat_total: 3.7 })).not.toBe(numbersKey(per100));
    const r1 = must(await prep([bPick()], { mint: m.mint }), "ready"), r2 = must(await prep([bPick()], { mint: m.mint }), "ready");
    expect([r2.req, opIdFor(r2.req.entry_id, undefined), m.mint.mock.calls.length])
      .toEqual([r1.req, opIdFor(r1.req.entry_id, undefined), 1]);
    await resetLocal(OTHER);
    const other = must(await prep([bPick()], { mint: m.mint }), "ready");
    expect([m.mint.mock.calls.length, m.adopted[1].id !== m.adopted[0].id, other.account.userId,
      other.req.items[0].food_ref_id !== r1.req.items[0].food_ref_id, other.req.entry_id !== r1.req.entry_id])
      .toEqual([2, true, OTHER, true, true]);
    await resetLocal();
    const b2: LogCommitRequest[] = [], tz = must(await prep([bPick()], { at: new Date("2026-11-02T23:30:00.000Z"),
      tz: "Pacific/Kiritimati", mint: minter().mint }), "ready");
    await resetLocal();
    must(await send([bPick()], { fetchImpl: okFetch(b2) }), "sent");
    expect([srv.upserts, b2[0].items[0].food_ref_id, tz.req.local_date, tz.date]).toEqual([[has({
      id: await bundledFoodUserId(CHICKEN, TEST_USER), user_id: TEST_USER, kind: "custom",
      per_100g: has({ energy_kcal: 165 }) })], srv.ref, "2026-11-03", "2026-11-03"]);
  });
  it("commits mixed meal in order, queues known-ref offline, skips unsent/signed-out, threads nutrition_unchecked", async () => {
    const m = minter(), b: LogCommitRequest[] = [];
    const sent = must(await send([cPick(), bPick(), aPick(OATS, 1, "acct-5")],
      { slot: "meal-3", mint: m.mint, meal: { name: "Lunch bowl", note: "after the walk" }, fetchImpl: okFetch(b) }), "sent");
    const basis = accountPer100g(OATS)!, ids = [...new Set(m.adopted.map((f) => f.id))];
    const refFor = (id: string) => `dddddddd-0000-4000-8000-${String(ids.indexOf(id) + 1).padStart(12, "0")}`;
    const acctId = await v5(PICKED_NS, `log-food:${TEST_USER}:${OATS.id}:oz:${basis.unitGrams}:${numbersKey(basis.per100g)}`);
    expect([b[0].items.map((i) => i.food_ref_id), b[0].items[0], b[0].items.map((i) => i.seq), b[0].title, b[0].note, extras().length])
      .toEqual([[CAT_REF, refFor(await bundledFoodUserId(CHICKEN, TEST_USER)), refFor(acctId)],
        expect.objectContaining({ id: CAT_ITEM, food_revision_id: 910, grams: 50 }), [1, 2, 3], "Lunch bowl", "after the walk", 1]);
    expect([sent.entry.items?.map((i) => i.id), sent.entry.items?.some((i) => i.food_ref_id.startsWith("local:"))])
      .toEqual([b[0].items.map((i) => i.id), false]);
    await resetLocal();
    const f1 = noFetch(), s1 = await send([cPick(), bPick()],
      { slot: "meal-3", mint: vi.fn(async () => null), meal: { name: "", note: "" }, fetchImpl: f1 });
    expect([s1, f1.mock.calls.length, extras().length]).toEqual([has({ status: "no_ref", reason: "unresolved" }), 0, 0]);
    if (s1.status === "no_ref") expect(s1.picks.map((p) => p.source)).toEqual(["bundled"]);
    const f2 = noFetch(), m2 = minter();
    expect([(await send([bPick()], { account: null, mint: m2.mint, fetchImpl: f2 })).status,
      m2.mint.mock.calls.length, f2.mock.calls.length]).toEqual(["no_ref", 0, 0]);
    await prep([bPick()], { mint: minter().mint });
    const q = must(await send([bPick("second-tap")], { mint: vi.fn(async () => null), fetchImpl: down() }), "sent"), ops = await logOps();
    expect([q.result, extras().length, [...await pendingEntryIds()], ops.length, ops[0].entity_id,
      (ops[0].payload as { items: unknown[] }).items]).toEqual([
      { status: "queued" }, 1, expect.arrayContaining([q.entry.id]), 1, q.entry.id, [has({ food_ref_id: REF_1, grams: 140 })]]);
    const unch = await send([cPick()], { account: h, fetchImpl: okFetch([], { nutrition_unchecked: true }) });
    expect(unch.status === "sent" && commitNutritionUnchecked(unch.result)).toBe(true);
  });
});

describe("account foods", () => {
  it("commits known unit weight, starter weights, 100 g portion, milk snap, edit re-mint, invalid qty", async () => {
    const m = minter(), b: LogCommitRequest[] = [];
    const s = must(await send([aPick(OATS, 2, "acct-1")], { slot: "meal-1", mint: m.mint, fetchImpl: okFetch(b) }), "sent");
    const key = `log-food:${TEST_USER}:${OATS.id}:oz:28.3495:${numbersKey(m.adopted[0].per100g)}`;
    expect([b[0].items[0].unit, s.entry.macros, m.adopted[0].id]).toEqual([
      "oz", { kcal: 40, protein: 1.4, carbs: 6.8, fat: 0.8 }, await v5(PICKED_NS, key)]);
    expect([b[0].items[0].grams, s.entry.grams, m.adopted[0].per100g.protein])
      .toEqual([expect.closeTo(56.699, 3), expect.closeTo(56.699, 3), expect.closeTo(2.4692, 4)]);
    for (const [id, unit, grams] of [["banana", "whole", 118], ["potato-baked-with-skin", "whole", 173],
      ["sweet-potato-baked", "whole", 114], ["corn-tortilla", "whole", 26]] as const) {
      const f = mkFood(`acct-${grams}`, dbFood(id)?.name ?? id, unit, 1.3, 27, 0.4), mb = minter(), bs: LogCommitRequest[] = [];
      expect([accountUnitGrams(f), accountPer100g(f)?.unitGrams]).toEqual([grams, grams]);
      must(await send([aPick(f, 1, `acct-${grams}`)], { slot: "meal-1", mint: mb.mint, fetchImpl: okFetch(bs) }), "sent");
      expect([bs[0].items[0].grams, mb.adopted[0].per100g.carbohydrate])
        .toEqual([expect.closeTo(grams, 3), expect.closeTo((27 * 100) / grams, 3)]);
    }
    const banana = starterFood("banana", "eats"), m3 = minter();
    const itemOf = async (p: LogPick) => must(await prep([p], { slot: "meal-1", mint: m3.mint }), "ready").req.items[0];
    const [b1, p100, milk] = await Promise.all([
      itemOf(aPick(banana, 1, "b1")), itemOf(aPick(banana, 1, "b100", 100)), itemOf(aPick(MILK, 1, "m1", 1.0))]);
    expect([b1.grams, p100.unit, p100.grams, milk.unit, milk.grams])
      .toEqual([expect.closeTo(118, 3), "portion", expect.closeTo(100, 3), "ml", expect.closeTo(1.03, 4)]);
    await resetLocal();
    const m4 = minter();
    await prep([aPick(OATS, 1, "a")], { slot: "meal-1", mint: m4.mint });
    await prep([aPick({ ...OATS, perUnit: { ...OATS.perUnit, protein: 0.9 } }, 1, "b")], { slot: "meal-1", mint: m4.mint });
    const f0 = noFetch();
    expect([m4.mint.mock.calls.length, m4.adopted[1].id !== m4.adopted[0].id,
      await send([aPick(OATS, 0, "a4")], { slot: "meal-1", mint: minter().mint, fetchImpl: f0 }), f0.mock.calls.length])
      .toEqual([2, true, expect.objectContaining({ status: "invalid_qty" }), 0]);
  });
  it("handles unknown unit weight (qty 1 & 2) and unknown nutrition", async () => {
    expect(accountPer100g(POUCH)).toBeNull();
    for (const qty of [1, 2]) {
      await resetLocal();
      const m = minter(), b: LogCommitRequest[] = [];
      const s = must(await send([aPick(POUCH, qty, `p-${qty}`)], { slot: "meal-1", mint: m.mint, fetchImpl: okFetch(b) }), "sent");
      expect(b[0].items[0]).toMatchObject({ grams: null, qty, unit: "pouch", food_revision_id: null,
        per_unit: { energy_kcal: 73, protein: 2, carbohydrate: 14, fat_total: 1 } });
      expect([m.adopted[0].per100g, s.entry.items?.[0].grams, s.entry.massUnknown, s.entry.items?.[0].snapshot.energy_kcal,
        s.entry.macros]).toEqual([{}, null, true, expect.objectContaining({ amount: 73 * qty, basis: "per_unit" }),
        { kcal: 73 * qty, protein: 2 * qty, carbs: 14 * qty, fat: 1 * qty }]);
    }
    await resetLocal();
    const m = minter(), b1: LogCommitRequest[] = [], b2: LogCommitRequest[] = [];
    const s1 = must(await send([aPick({ ...POUCH, nutritionUnknown: true }, 1, "a2b")],
      { slot: "meal-1", mint: m.mint, fetchImpl: okFetch(b1) }), "sent");
    const s2 = must(await send([aPick({ ...OATS, nutritionUnknown: true }, 1, "a3")],
      { slot: "meal-1", mint: m.mint, fetchImpl: okFetch(b2) }), "sent");
    expect([b1[0].items[0].grams, "per_unit" in b1[0].items[0], s1.entry.items?.[0].snapshot,
      m.adopted[1].per100g, s2.entry.items?.[0].snapshot]).toEqual([null, false, {}, {}, {}]);
  });
});

describe("deferred picks & stale-revision recovery (t17)", () => {
  beforeEach(() => { srv.mode = "offline"; });
  const deferMeal = async (picks = [cPick(), bPick()]) => {
    const m = minter(false);
    return { ...m, entry: must(await defer(picks, { mint: m.mint, fetchImpl: noFetch() }), "deferred").entry };
  };
  it("defers mixed meals whole, resolves catalog refs, respects deletion, and drains atomically", async () => {
    const f0 = noFetch(), m = minter(false), out = must(await defer([cPick(), bPick()], { mint: m.mint, fetchImpl: f0 }), "deferred");
    expect([f0.mock.calls.length, extras()[0].items?.map((i) => i.food_ref_id), extras()[0].localOnly, extras()[0].items?.[1].macros,
      [...await pendingEntryIds(h)], (await readAllDeferred(h)).length]).toEqual([
      0, [CAT_REF, `local:${CHICKEN}`], undefined, { kcal: 231, protein: 43.4, carbs: 0, fat: 5 },
      expect.arrayContaining([out.entry.id]), 1]);
    m.online();
    const b: LogCommitRequest[] = [], rep = await drain({ mint: m.mint, fetchImpl: okFetch(b) });
    expect([rep.committed.map((c) => c.entryId), b[0].items.map((i) => i.food_ref_id), b[0], b[0].items.map((i) => i.id),
      extras().length, extras()[0].items?.some((i) => i.food_ref_id.startsWith("local:")), await readAllDeferred(h),
      [...await pendingEntryIds(h)]]).toEqual([[out.entry.id], [CAT_REF, REF_1],
      expect.objectContaining({ entry_id: out.entry.id, local_date: DATE, title: "Lunch bowl" }),
      out.entry.items?.map((i) => i.id), 1, false, [], expect.not.arrayContaining([out.entry.id])]);
    await resetLocal();
    const upRef = vi.fn(async () => CAT_REF), b2: LogCommitRequest[] = [];
    expect([(await defer([cPick(null), bPick()], { mint: minter(true).mint, catalogRef: upRef, fetchImpl: okFetch(b2) })).status,
      upRef.mock.calls[0], b2[0].items[0]]).toEqual(["sent", [7, h],
      expect.objectContaining({ id: CAT_ITEM, food_ref_id: CAT_REF, food_revision_id: 910 })]);
    await resetLocal();
    let up = false;
    const flaky = vi.fn(async () => (up ? CAT_REF : null)), b3: LogCommitRequest[] = [];
    expect([(await defer([cPick(null)], { slot: "meal-1", catalogRef: flaky, fetchImpl: noFetch() })).status,
      extras()[0].items?.[0].food_ref_id]).toEqual(["deferred", "local:catalog:7"]);
    up = true; await drain({ catalogRef: flaky, fetchImpl: okFetch(b3) });
    expect(b3[0].items[0].food_ref_id).toBe(CAT_REF);
    await resetLocal();
    const d = await deferMeal(), noop = okFetch([]);
    await forgetLoggedEntry(DATE, d.entry.id, h); d.online();
    expect([(await drain({ mint: d.mint, fetchImpl: noop })).committed, noop.mock.calls.length, extras().length,
      await readAllDeferred(h)]).toEqual([[], 0, 0, []]);
  });
  it("handles stale_revision refusal, gone/offline/same-rev retry, repin, and delete", async () => {
    const d = await deferMeal(), noop = okFetch([]);
    d.online();
    const rep = await drain({ mint: d.mint, fetchImpl: staleFetch() });
    expect([rep.committed, rep.refused.map((r) => r.entryId), extras()[0],
      extras()[0].items?.every((i) => i.food_ref_id.startsWith("local:")), await refusedDeferred(h), [...await pendingEntryIds(h)]])
      .toEqual([
      [], [d.entry.id], has({ id: d.entry.id, localOnly: true, notSaved: expect.stringContaining("changed in the catalog") }), true,
      [has({ entryId: d.entry.id, localDate: DATE, status: "stale_revision" })], expect.not.arrayContaining([d.entry.id])]);
    await drain({ mint: d.mint, fetchImpl: noop });
    const g1 = await retryDeferred(h, d.entry.id, { currentRevision: async () => "gone" }), g1Card = extras()[0];
    const o1 = await retryDeferred(h, d.entry.id, { currentRevision: async () => "offline" }), r1 = (await refusedDeferred(h))[0].reason;
    await drain({ mint: d.mint, fetchImpl: noop });
    const w1 = await retryDeferred(h, d.entry.id, { currentRevision: async () => REV });
    const b1: LogCommitRequest[] = [], dr1 = await drain({ mint: d.mint, fetchImpl: okFetch(b1) });
    expect([g1, g1Card, o1, r1, noop.mock.calls.length, w1, dr1.committed.map((c) => c.entryId), b1[0].items.length,
      extras()[0].notSaved, extras()[0].localOnly, await readAllDeferred(h)]).toEqual([
      has({ status: "gone", reason: expect.stringContaining("no longer in the catalog") }),
      has({ localOnly: true, notSaved: expect.stringContaining("Bread is no longer in the catalog") }),
      has({ status: "offline" }), expect.stringContaining("cannot be reached"), 0,
      { status: "waiting", repinned: false }, [d.entry.id], 2, undefined, undefined, []]);
    await resetLocal();
    const d2 = await deferMeal(), cur = vi.fn(async () => CUR_REV), b2: LogCommitRequest[] = [];
    d2.online(); await drain({ mint: d2.mint, fetchImpl: staleFetch() });
    expect([await retryDeferred(h, d2.entry.id, { currentRevision: cur }), cur.mock.calls[0],
      extras()[0].items?.[0].snapshot.energy_kcal?.amount]).toEqual([{ status: "waiting", repinned: true }, [7, h], 135]);
    await drain({ mint: d2.mint, fetchImpl: okFetch(b2) });
    expect([b2[0].items[0], b2[0].items[1].food_revision_id])
      .toEqual([has({ food_ref_id: CAT_REF, food_revision_id: 911, grams: 50 }), null]);
    await resetLocal();
    const d3 = await deferMeal();
    d3.online(); await drain({ mint: d3.mint, fetchImpl: staleFetch() });
    await forgetLoggedEntry(DATE, d3.entry.id, h);
    expect([await readAllDeferred(h), [...await pendingEntryIds(h)]]).toEqual([[], expect.not.arrayContaining([d3.entry.id])]);
  });
  it("upgrades offline first use once, tolerates duplicate drain, backs off, handles signed-out/sheet/no-weight", async () => {
    const d = await deferMeal([bPick()]);
    expect([d.entry.items?.[0].food_ref_id, (await drain({ mint: d.mint })).waiting]).toEqual([`local:${CHICKEN}`, [d.entry.id]]);
    const rec = await readDeferred(h, d.entry.id);
    d.online();
    expect([rec?.attempts, (await drain({ mint: d.mint, fetchImpl: down() })).committed[0].result]).toEqual([1, { status: "queued" }]);
    const mints = d.mint.mock.calls.length, queued = await logOps(), b: LogCommitRequest[] = [];
    await putMeta(h, deferredKey(d.entry.id), rec);
    await drain({ mint: d.mint, fetchImpl: okFetch(b) });
    expect([queued.map((o) => o.op_id), d.mint.mock.calls.length, b[0].items, await readAllDeferred(h),
      cachedFoodRef(`user-food:${(d.mint.mock.calls.at(-1)?.[0] as AdoptableFood).id}`, h),
      (await logOps()).every((o) => o.op_id === opIdFor(d.entry.id, undefined))]).toEqual([
      [opIdFor(d.entry.id, undefined)], mints, (queued[0].payload as unknown as LogCommitRequest).items, [], REF_1, true]);
    await resetLocal();
    const d2 = await deferMeal([bPick()]);
    for (let i = 0; i < 6; i += 1) await drain({ mint: d2.mint, now: 1_000 });
    const r2 = await readDeferred(h, d2.entry.id), calls = d2.mint.mock.calls.length;
    await drain({ mint: d2.mint, now: 1_000 });
    expect([r2?.attempts, (r2?.nextAttemptAt ?? 0) > 1_000, d2.mint.mock.calls.length,
      await defer([bPick()], { slot: "meal-2", account: null })]).toEqual([5, true, calls,
      has({ status: "no_ref", reason: "signed_out" })]);
    const p0 = await prep([bPick()], { mint: d2.mint });
    expect(p0).toMatchObject({ status: "no_ref", reason: "unresolved" });
    if (p0.status === "ready") throw new Error("ready");
    expect((await deferPickedCommit({ picks: [bPick()], slot: "meal-2", at: AT, tz: TZ, mint: d2.mint }, p0)).status).toBe("deferred");
    await resetLocal();
    const p2 = minter(false), b2: LogCommitRequest[] = [];
    const card: LoggedFood = { id: "acct-1", foodId: POUCH.id, name: POUCH.name, portionLabel: "1 pouch",
      qty: 2, grams: 200, macros: ZERO, at: ISO };
    const po = must(await defer([{ source: "account", food: POUCH, card }],
      { slot: "meal-1", mint: p2.mint, fetchImpl: noFetch() }), "deferred");
    p2.online(); await drain({ mint: p2.mint, fetchImpl: okFetch(b2) });
    expect([po.entry.items?.[0].grams, po.entry.massUnknown, b2[0].items[0]]).toEqual([null, true,
      has({ grams: null, qty: 2, unit: "pouch", per_unit: has({ protein: 2, carbohydrate: 14, fat_total: 1 }) })]);
  });
});

describe("sheetPreview, localOnlyCard & drain flags", () => {
  beforeEach(() => { srv.mode = "throw"; });
  const banana = starterFood("banana", "eats"), butter = starterFood("butter", "eats"), mintOne = vi.fn(async () => REF_1);
  const del = async (card: LoggedFood) => {
    addExtra(DATE, card); await forgetLoggedEntry(DATE, card.id, h).catch(() => undefined);
    return { onDay: extras(), owed: (await readPending(h)).filter((r) => r.entryId === card.id) };
  };
  it("matches preparePickedCommit, whole-unit snap, sheetCard, and unknown-mass pouch", async () => {
    for (const pick of [bPick(), cPick(), aPick(OATS, 1, "o1"), aPick(OATS, 2.5, "o2"), aPick(banana, 1, "b1"),
      aPick(banana, 3, "b3"), aPick(banana, 1, "b100", 100), aPick(butter, 1, "bu1"), aPick(butter, 1, "bu100", 100),
      aPick(MILK, 1, "m1", 1.0), aPick(MILK, 250, "m250")]) {
      const r = must(await prep([pick], { slot: "meal-1", account: h, mint: mintOne }), "ready"), p = sheetPreview(pick);
      expect([p.grams, p.unit, p.macros]).toEqual([r.req.items[0].grams, r.req.items[0].unit, r.entry.macros]);
    }
    const extra = { id: "x", at: ISO }, chicken = dbFood(CHICKEN)!, shown = sheetCard(chicken, chicken.portions[0], 2, extra, {});
    expect([sheetPreview(aPick(MILK, 1, "m", 1.0)), sheetPreview(aPick(MILK, 1, "m", 1.2)),
      sheetPreview({ source: "bundled", card: shown }), sheetPreview(aPick(POUCH, 2, "p2"))]).toEqual([
      expect.objectContaining({ grams: 1.03, unit: "ml" }), expect.objectContaining({ grams: 1.2, unit: "portion" }),
      expect.objectContaining({ grams: shown.grams, macros: shown.macros }),
      { grams: 0, massUnknown: true, unit: "pouch", macros: { kcal: 146, protein: 4, carbs: 28, fat: 2 } }]);
    for (const food of [OATS, banana, butter, MILK]) {
      const db = mineAsDb(food);
      for (const portion of db.portions) {
        const card = sheetCard(db, portion, 2, extra, { [food.id]: food });
        expect(sheetPreview({ source: "account", food, card }), `${food.id} ${portion.label}`)
          .toMatchObject({ grams: card.grams, macros: card.macros });
      }
    }
  });
  it("marks local-only cards cleanly and applies drained policy flags", async () => {
    const pick = cPick(), f0 = noFetch(), kept = localOnlyCard(pick.card), stripped = localOnlyCard({ ...bPick().card, rev: 3 });
    expect([(await send([pick], { slot: "meal-1", account: null, mint: mintOne, fetchImpl: f0 })).status, f0.mock.calls.length,
      kept.localOnly, kept.foodId.startsWith("catalog:"), kept.items?.every((i) => i.food_ref_id.startsWith("local:")),
      await del(kept), (await del(cPick().card)).owed.map((r) => r.state),
      "rev" in stripped, "items" in stripped, localOnlyCard(stripped),
      (await del({ ...kept, rev: 1 })).owed.map((r) => r.state)]).toEqual([
      "no_ref", 0, true, true, true, { onDay: [], owed: [] }, ["deleted"], false, false, stripped, ["deleted"]]);
    srv.mode = "offline";
    const flag = { path: "items.0", message: "blocked:allergen:gluten" };
    const card: LoggedFood = { ...bPick(CAT_EXTRA).card, id: CAT_EXTRA }, flagsOn = () => extras().find((e) => e.id === CAT_EXTRA)?.flags;
    upsertExtra(DATE, { ...card, flags: ["avoid_list"] });
    markDrainedFlags(h, CAT_EXTRA, DATE, [flag, flag]);
    const f1 = flagsOn();
    await resetLocal(); upsertExtra(DATE, card); markDrainedFlags(h, CAT_EXTRA, undefined, []);
    const f2 = flagsOn(); markDrainedFlags(h, CAT_EXTRA, undefined, [flag]);
    const f3 = flagsOn();
    await resetLocal(); upsertExtra(DATE, card);
    const op = { op_id: "op-1", entity: "log_entries", entity_id: CAT_EXTRA, kind: "create", base_rev: null,
      payload: { local_date: DATE }, client_ts: ISO, user_id: h.userId } as unknown as OutboxOp;
    const handled = await handleLogEntryResult(h, { op_id: "op-1", status: "applied", rev: 1, seq: 3, flagged: [flag] }, op);
    expect([f1, f2, f3, handled, flagsOn()]).toEqual([["avoid_list", "gluten"], undefined, ["gluten"], true, ["gluten"]]);
  });
});
