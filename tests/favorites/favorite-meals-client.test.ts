import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, type AccountHandle } from "@/lib/device/account";
import {
  favoriteMealFor, removeFavoriteMeal, resumeFavoriteMealMarks, saveFavoriteMeal,
  undoSaveFavoriteMeal, type FavoriteMealRefs, type FavoriteMealSource, type FavorVerdict,
} from "@/lib/favorite-meals-client";
import { mergeFavorites, nextSort, pinnedAndRest, type FavoriteRow } from "@/lib/favorites";
import { listFavorites, setFavorite, toggleFavorite } from "@/lib/favorites-client";
import type { Food } from "@/lib/foods";
import { StampedEligibleSet } from "@/lib/foods/eligible-client";
import {
  FOOD_PREF_REFS_KEY, __resetEatsFacetWarmTimers, __resetFoodMembershipState,
  readFoodMembership, setFoodMembership,
} from "@/lib/foods/prefs-client";
import { foodRulesKey } from "@/lib/foods/rule-marks";
import { foodRulesEpoch, noteFoodRulesChanged } from "@/lib/foods/rules-epoch";
import { uuidV5 } from "@/lib/foods/uuid5";
import { __resetStoreCache, getFoods, loadStore, upsertFood } from "@/lib/store";
import { allOps, allRows, deleteRow, getMeta, getRow, outboxRow, putMeta, putRow } from "@/lib/sync/idb";
import type { FoodComponent } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";

vi.mock("@/lib/sync/idb", async (orig) => {
  const actual = await orig<typeof import("@/lib/sync/idb")>();
  return { ...actual, outboxRow: vi.fn(actual.outboxRow) };
});

type MarkRec = { pending: { nameNorm: string; rev?: number }[]; done: { nameNorm: string; rev: number }[] };
const u = (c: string, n: number | string) =>
  `${c.repeat(8)}-${c.repeat(4)}-4${c.repeat(3)}-8${c.repeat(3)}-${`${n}`.padStart(12, c)}`;
const [RICE_REF, EGG_REF, CAT_REF, UNI_REF] = [1, 2, 3, 4].map((n) => u("a", n));
const [RICE_ID, EGG_ID, TOFU_ID, PEANUT_ID, SHRIMP_ID] = [1, 2, 3, 4, 5].map((n) => u("b", n));
const mkFood = (id: string, name: string, role: Food["role"], status: Food["status"] = "eats"): Food =>
  ({ id, name, role, unit: "g", perUnit: { protein: 0.1, carbs: 0.2, fat: 0.01 }, status, updatedAt: "2026-10-01T00:00:00.000Z" });
const FOODS: Record<string, Food> = {
  [RICE_ID]: mkFood(RICE_ID, "Rice", "carb"),
  [EGG_ID]: mkFood(EGG_ID, "Egg", "protein"),
  "universe:banana-raw": mkFood("universe:banana-raw", "Banana", "carb"),
};
const POOL: Record<string, Food> = { ...FOODS, "universe:apple-raw": mkFood("universe:apple-raw", "Apple", "carb") };
const comp = (name: string, qty: number, foodKey?: string): FoodComponent =>
  ({ name, qty, unit: "g", role: "carb", macros: { protein: 1, carbs: 2, fat: 0, kcal: 12 }, ...(foodKey ? { foodKey } : {}) });
const PLATE = [comp("Rice", 150, `food:${RICE_ID}`), comp("Egg", 100, `food:${EGG_ID}`)];
const [BANANA, APPLE] = [comp("Banana", 118, "food:banana-raw"), comp("Apple", 150, "food:apple-raw")];
const SRC: FavoriteMealSource = { date: "2026-10-08", slotId: "meal-1", mealId: "plate:abc" };
const src = (mealId: string): FavoriteMealSource => ({ ...SRC, mealId });
const allow = (): FavorVerdict => "allowed";
const unv = (): FavorVerdict => "unverified";
const byFood: Record<string, string> = { [RICE_ID]: RICE_REF, [EGG_ID]: EGG_REF };
const refs = (over: Partial<FavoriteMealRefs> = {}): FavoriteMealRefs => ({
  account: vi.fn(async (f: Food) => byFood[f.id] ?? u("a", f.id.slice(-12))),
  catalog: vi.fn(async () => CAT_REF), bundled: vi.fn(async () => UNI_REF), ...over,
});
const save = (over: Partial<Parameters<typeof saveFavoriteMeal>[1]> = {}, comps = PLATE, source = SRC, name = "Rice and egg") =>
  saveFavoriteMeal({ name, components: comps, source }, { foods: FOODS, online: true, refs: refs(), ...over });
const mustSave = async (...a: Parameters<typeof save>) => {
  const out = await save(...a);
  if (!out.ok) throw new Error("setup");
  return out;
};
const marksOf = (id: string) => getMeta<MarkRec>(h, `favorite_meal_marks:${id}`);
const pendNames = async (id: string) => (await marksOf(id))?.pending.map((p) => p.nameNorm);
const doneNames = async (id: string) => (await marksOf(id))?.done.map((d) => d.nameNorm);
const memOps = async () => (await allOps(h)).filter((o) => o.entity === "food_membership");
const memStat = (name: string) => readFoodMembership(h.userId, name)?.status;
const undo = (id: string, names: string[]) => undoSaveFavoriteMeal(id, names, { account: h });
const openSet = (pool: Record<string, Food>) => new StampedEligibleSet(
  Object.keys(pool), new Map(), foodRulesKey(loadStore().settings), foodRulesEpoch(), undefined, Date.now(), h.userId, new Map(),
  { accountId: h.userId, computedAt: new Date().toISOString(), foods: pool } as never,
);
const failOutboxOnce = (msg: string) => vi.mocked(outboxRow).mockImplementationOnce(() => { throw new Error(msg); });
function memStorage(): Storage {
  const d = new Map<string, string>();
  return { get length() { return d.size; }, clear: () => d.clear(), getItem: (k) => d.get(k) ?? null,
    key: (i) => [...d.keys()][i] ?? null, removeItem: (k) => { d.delete(k); }, setItem: (k, v) => { d.set(k, v); } };
}
function seedStore(rows: Food[]) {
  for (const r of rows) upsertFood(r);
  localStorage.setItem(FOOD_PREF_REFS_KEY, JSON.stringify({ [h.userId]: Object.fromEntries(rows.map((r, i) => [r.id, {
    userRefId: u("c", `${i}`.padStart(2, "0")), syncedAt: "2026-10-01T00:00:00.000Z",
    status: r.status === "neutral" ? null : r.status, note: null,
  }])) }));
}
function loseCachedMark(nameNorm: string) {
  const s = JSON.parse(localStorage.getItem(FOOD_PREF_REFS_KEY) ?? "{}") as Record<string, Record<string, unknown>>;
  delete s[h.userId]?.[`membership:${nameNorm}`];
  localStorage.setItem(FOOD_PREF_REFS_KEY, JSON.stringify(s));
  __resetFoodMembershipState();
}

let h: AccountHandle;
let synced = 0;
async function resetEnv() {
  h = await resetTestAccount();
  globalThis.indexedDB = new IDBFactory();
  vi.stubGlobal("localStorage", memStorage());
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:9");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "test-key");
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
  synced = 0;
  vi.stubGlobal("dispatchEvent", vi.fn((ev: Event) => { if (ev.type === "meal-companion:synced") synced += 1; return true; }));
  __resetStoreCache(); __resetFoodMembershipState(); seedStore([FOODS[RICE_ID], FOODS[EGG_ID]]);
}
beforeEach(resetEnv);
afterEach(() => { __resetEatsFacetWarmTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("favorites pure helpers & client", () => {
  it("computes nextSort, merges offline devices by client_ts, pins twelve, and manages star ops", async () => {
    const ts = (key: string, sort: number, clientTs: string) => ({ key, sort, clientTs });
    expect([nextSort([{ sort: 1 }, { sort: 7 }]), nextSort([])]).toEqual([8, 1]);
    const merged = mergeFavorites(
      [ts("food:a", 1, "2026-09-19T12:00:00.000Z"), ts("food:b", 2, "2026-09-19T09:00:00.000Z")],
      [ts("food:c", 1, "2026-09-19T10:00:00.000Z"), ts("food:b", 5, "2026-09-19T11:00:00.000Z")],
    );
    expect([merged.map((f) => f.key), merged.find((f) => f.key === "food:b")?.sort]).toEqual([["food:a", "food:c", "food:b"], 5]);
    const list14: FavoriteRow[] = Array.from({ length: 14 }, (_, i) => ({ kind: "food", id: `f${i}`, name: `Food ${i}`, sort: i }));
    const { pinned, rest } = pinnedAndRest(list14);
    expect([pinned.length, rest.length, rest[0].id]).toEqual([12, 2, "f12"]);

    const ref = u("b", "b");
    expect(await toggleFavorite("food", ref, undefined, { name: "Rice" })).toBe(true);
    expect((await allOps(h))[0]).toMatchObject({ entity: "favorites_foods", entity_id: ref, kind: "create",
      payload: { food_ref_id: ref, sort: 1 } });
    await putRow(h, "favorites_foods", ref, { food_ref_id: ref, sort: 1, rev: 1 });
    expect(await toggleFavorite("food", ref)).toBe(false);
    expect((await allOps(h)).at(-1)).toMatchObject({ kind: "delete", base_rev: 1 });

    await resetEnv();
    await toggleFavorite("food", ref, 2, { name: "Rice" });
    await putRow(h, "recipes", "r1", { id: "r1", name: "Rice tray", rev: 1 });
    await putRow(h, "favorites_recipes", "r1", { recipe_id: "r1", sort: 1, rev: 1 });
    expect((await listFavorites()).map((r) => [r.kind, r.name])).toEqual([["recipe", "Rice tray"], ["food", "Rice"]]);
    await putRow(h, "recipes", "r1", { id: "r1", name: "Deleted tray", rev: 2, deleted_at: "2026-09-27T00:00:00.000Z" });
    await putRow(h, "favorites_recipes", "missing", { recipe_id: "missing", sort: 2, rev: 1 });
    expect((await listFavorites()).map((r) => r.kind)).toEqual(["food"]);

    await resetEnv();
    expect([await setFavorite("food", ref, true, { name: "Rice" }), await setFavorite("food", ref, true, { name: "Rice" })])
      .toEqual([true, true]);
    expect((await allOps(h)).map((o) => o.kind)).toEqual(["create"]);
    expect([await setFavorite("food", ref, false), await setFavorite("food", ref, false)]).toEqual([false, false]);
    expect([(await allOps(h)).map((o) => o.kind), await listFavorites()]).toEqual([["create", "delete"], []]);
    const before = h;
    bindAccount("22222222-2222-4222-8222-222222222222");
    await expect(setFavorite("food", ref, true, undefined, before)).rejects.toThrow(/account changed/i);
  });
});

describe("saveFavoriteMeal, remove & favoriteMealFor", () => {
  it("writes row+items+op idempotently, assigns next sort, handles offline/retry, and resolves ref kinds", async () => {
    const out = await mustSave();
    expect(out).toMatchObject({ ok: true, newlyFavored: [], skipped: [] });
    const items = [{ seq: 1, food_ref_id: RICE_REF, grams: 150 }, { seq: 2, food_ref_id: EGG_REF, grams: 100 }];
    expect(await allRows(h, "favorites_meals")).toEqual([expect.objectContaining({
      id: out.id, name: "Rice and egg", sort: 1, deleted_at: null, items: items.map((it) => ({ meal_id: out.id, ...it })),
    })]);
    const [op] = await allOps(h);
    expect([op.entity, op.kind, op.entity_id, op.base_rev, op.user_id, op.op_id, op.payload]).toEqual([
      "favorites_meals", "create", out.id, null, h.userId,
      await uuidV5("5d7c2f1e-8a4b-4c3d-9e6f-1b2a3c4d5e6f", `favorite-meal:create:${h.userId}:${out.id}`),
      { id: out.id, name: "Rice and egg", sort: 1, items },
    ]);
    expect([synced, await favoriteMealFor(SRC, h)]).toEqual([1, out.id]);
    const [a, b] = await Promise.all([save(), save()]);
    expect([a, b, (await allOps(h)).length, (await allRows(h, "favorites_meals")).length]).toEqual([out, out, 1, 1]);
    const other = await save({}, PLATE, src("plate:def"));
    expect(other.ok && other.id !== out.id).toBe(true);
    expect((await allRows(h, "favorites_meals")).map((r) => r.sort).sort()).toEqual([1, 2]);

    await resetEnv();
    expect(await save({ online: false, refs: refs({ account: vi.fn(async () => null) }) })).toMatchObject({ ok: false, reason: "offline" });
    expect([await allOps(h), await allRows(h, "favorites_meals"), await favoriteMealFor(SRC, h), synced]).toEqual([[], [], null, 0]);
    const r = refs();
    expect((await save({ online: false, refs: r })).ok).toBe(true);
    expect(r.account).toHaveBeenCalledWith(expect.objectContaining({ id: RICE_ID }), h, false);
    const rSrc = src("plate:retry");
    expect(await save({ refs: refs({ account: vi.fn(async () => { throw new Error("rpc"); }) }) }, PLATE, rSrc))
      .toMatchObject({ ok: false, reason: "retry" });
    expect([(await save({}, PLATE, rSrc)).ok, (await allOps(h)).length]).toEqual([true, 2]);

    const r2 = refs();
    expect((await save({ refs: r2 }, [comp("Oats", 40, "catalog:777"), BANANA], src("plate:cat"))).ok).toBe(true);
    expect(r2.catalog).toHaveBeenCalledWith(777, h, true);
    expect(r2.bundled).toHaveBeenCalledWith("banana-raw", h, true);
    expect((await allOps(h))[2].payload.items).toEqual([
      { seq: 1, food_ref_id: CAT_REF, grams: 40 }, { seq: 2, food_ref_id: UNI_REF, grams: 118 },
    ]);
    expect((await save({}, [comp("rice", 90)], src("plate:keyless"))).ok).toBe(true);
    expect((await allOps(h))[3].payload.items).toEqual([{ seq: 1, food_ref_id: RICE_REF, grams: 90 }]);
  });

  it.each([
    ["unknown name", [comp("Mystery stew", 100)], "Rice and egg"],
    ["non-gram unit", [{ ...comp("Rice", 1, `food:${RICE_ID}`), unit: "cup" as const }], "Rice and egg"],
    ["zero grams", [comp("Rice", 0, `food:${RICE_ID}`)], "Rice and egg"],
    ["blank meal name", PLATE, "  "],
  ])("refuses %s without writing", async (_l, comps, name) => {
    expect(await save({}, comps, SRC, name)).toMatchObject({ ok: false, reason: "refused" });
    expect(await allOps(h)).toEqual([]);
  });

  it("refuses signed out, rejects changed account, tombstones idempotently, and checks favoriteMealFor", async () => {
    expect(await save({ account: null })).toMatchObject({ ok: false, reason: "refused" });
    const before = h;
    bindAccount("22222222-2222-4222-8222-222222222222");
    await expect(save({ account: before })).rejects.toThrow(/account changed/i);

    await resetEnv();
    expect([await favoriteMealFor(SRC, h), await favoriteMealFor(SRC, null)]).toEqual([null, null]);
    const [a, b] = [await mustSave(), await mustSave({}, PLATE, src("plate:def"))];
    synced = 0;
    expect(await removeFavoriteMeal(a.id, { account: h })).toEqual({ ok: true, id: a.id });
    expect((await allOps(h)).at(-1)).toMatchObject({ entity: "favorites_meals", entity_id: a.id, kind: "delete", base_rev: 1 });
    const deleted = async (id: string) => (await getRow(h, "favorites_meals", id))?.deleted_at;
    expect([Boolean(await deleted(a.id)), await deleted(b.id)]).toEqual([true, null]);
    expect([await favoriteMealFor(SRC, h), await favoriteMealFor(src("plate:def"), h), synced]).toEqual([null, b.id, 1]);
    const nOps = (await allOps(h)).length;
    expect([await removeFavoriteMeal(a.id, { account: h }), await removeFavoriteMeal(u("c", "c"), { account: h })])
      .toMatchObject([{ ok: true, id: a.id }, { ok: true }]);
    expect(await allOps(h)).toHaveLength(nOps);
    expect((await mustSave()).id).not.toBe(a.id);

    const row = await getRow(h, "favorites_meals", b.id);
    await putRow(h, "favorites_meals", b.id, { ...row, rev: 2, deleted_at: "2026-10-08T10:00:00.000Z" });
    expect(await favoriteMealFor(src("plate:def"), h)).toBeNull();
    await deleteRow(h, "favorites_meals", b.id);
    expect(await favoriteMealFor(src("plate:def"), h)).toBeNull();

    const id = u("d", "d");
    const savedSrc = src(`saved:${id}`);
    expect(await favoriteMealFor(savedSrc, h)).toBeNull();
    await putRow(h, "favorites_meals", id, { id, name: "Kept", sort: 1, rev: 1, deleted_at: null });
    expect([await favoriteMealFor(savedSrc, h), await save({}, PLATE, savedSrc)])
      .toEqual([id, { ok: true, id, newlyFavored: [], skipped: [] }]);
    await putRow(h, "favorites_meals", id, { id, name: "Kept", sort: 1, rev: 2, deleted_at: "2026-10-08T10:00:00.000Z" });
    expect(await favoriteMealFor(savedSrc, h)).toBeNull();
  });
});

describe("heart ON marks Favored, undo & Sol rounds 1-5", () => {
  it("marks allowed foods once, skips Avoid/blocked, leaves marks on remove, and undoes cleanly", async () => {
    const before = getFoods();
    expect([await save(), await memOps()]).toEqual([expect.objectContaining({ newlyFavored: [], skipped: [] }), []]);
    for (const [id, f] of Object.entries(before)) if (f.status === "eats") expect(getFoods()[id].status).toBe("eats");
    const out = await mustSave({ judge: allow }, [...PLATE, BANANA, { ...BANANA, qty: 50 }], src("plate:b"));
    expect(out).toMatchObject({ ok: true, newlyFavored: ["banana"], skipped: [] });
    expect((await memOps()).map((o) => o.payload)).toMatchObject([{ name_norm: "banana", status: "eats" }]);
    expect([(await allOps(h)).some((o) => o.entity === "favorites_foods"), memStat("banana")]).toEqual([false, "eats"]);
    const memLen = (await memOps()).length;
    expect(await removeFavoriteMeal(out.id, { account: h })).toMatchObject({ ok: true });
    expect([await memOps(), memStat("banana")]).toEqual([expect.objectContaining({ length: memLen }), "eats"]);

    await resetEnv();
    const tofu = mkFood(TOFU_ID, "Tofu", "protein", "neutral");
    const peanuts = mkFood(PEANUT_ID, "Peanuts", "fat", "avoid");
    const shrimp = mkFood(SHRIMP_ID, "Shrimp", "protein", "neutral");
    seedStore([FOODS[RICE_ID], FOODS[EGG_ID], tofu, peanuts, shrimp]);
    const tOut = await mustSave({ judge: allow, foods: { ...FOODS, [tofu.id]: tofu } }, [comp("Tofu", 120, `food:${tofu.id}`)]);
    expect([tOut.newlyFavored, getFoods()[tofu.id].status]).toEqual([["tofu"], "eats"]);
    await undo(tOut.id, tOut.newlyFavored);
    expect(getFoods()[tofu.id].status).toBe("neutral");

    expect(await save({ foods: { ...FOODS, [peanuts.id]: peanuts, [shrimp.id]: shrimp }, eligible: new Set([RICE_ID, EGG_ID]) },
      [...PLATE, comp("Peanuts", 20, `food:${peanuts.id}`), comp("Shrimp", 90, `food:${shrimp.id}`)], src("plate:skip")))
      .toMatchObject({ ok: true, newlyFavored: [], skipped: ["peanuts", "shrimp"] });
    expect([getFoods()[peanuts.id].status, getFoods()[shrimp.id].status]).toEqual(["avoid", "neutral"]);
    expect(await save({ judge: (_c, name) => name === "banana" ? "blocked" : "avoid" },
      [BANANA, comp("Oats", 40, "catalog:777")], src("plate:j"))).toMatchObject({ newlyFavored: [], skipped: ["banana", "oats"] });

    await resetEnv();
    const uOut = await mustSave({ judge: allow }, [...PLATE, BANANA]);
    const first = await undo(uOut.id, [...uOut.newlyFavored, "rice"]);
    expect(first).toEqual({ ok: true, id: uOut.id, cleared: ["banana"], kept: ["rice"] });
    expect([memStat("banana"), getFoods()[RICE_ID].status, !!(await getRow(h, "favorites_meals", uOut.id))?.deleted_at])
      .toEqual([null, "eats", true]);
    expect((await memOps()).at(-1)?.payload).toMatchObject({ name_norm: "banana", status: null });
    const nOps = (await allOps(h)).length;
    expect([await undo(uOut.id, [...uOut.newlyFavored, "rice"]), (await allOps(h)).length]).toEqual([first, nOps]);

    const u2 = await mustSave({ judge: allow }, [...PLATE, BANANA], src("plate:later"));
    await setFoodMembership("Banana", "avoid", { account: h, note: null });
    await setFoodMembership("Banana", "eats", { account: h, note: null });
    const m2 = (await memOps()).length;
    expect(await undo(u2.id, u2.newlyFavored)).toMatchObject({ ok: true, cleared: [], kept: ["banana"] });
    expect([(await memOps()).length, memStat("banana")]).toEqual([m2, "eats"]);
  });

  it("handles atomic tombstones, resumable marks, races, mid-run rule changes, and timeouts", async () => {
    const ref = u("b", "b");
    await toggleFavorite("food", ref, undefined, { name: "Rice" });
    failOutboxOnce("disk full");
    await expect(toggleFavorite("food", ref)).rejects.toThrow("disk full");
    expect([(await getRow(h, "favorites_foods", ref))?.deleted_at, (await allOps(h)).map((o) => o.kind)]).toEqual([null, ["create"]]);
    const a = await mustSave();
    failOutboxOnce("disk full");
    expect(await removeFavoriteMeal(a.id, { account: h })).toMatchObject({ ok: false, reason: "retry" });
    expect([(await getRow(h, "favorites_meals", a.id))?.deleted_at, await favoriteMealFor(SRC, h)]).toEqual([null, a.id]);

    await resetEnv();
    const p1 = await mustSave({ judge: unv }, [...PLATE, BANANA]);
    expect([p1.newlyFavored, p1.skipped, await pendNames(p1.id)]).toEqual([[], ["banana"], ["banana"]]);
    await resumeFavoriteMealMarks(h, getFoods(), async () => { throw new Error("offline"); });
    expect([await pendNames(p1.id), await memOps()]).toEqual([["banana"], []]);
    const loader = vi.fn(async () => openSet(FOODS));
    await resumeFavoriteMealMarks(h, getFoods(), loader);
    expect([loader.mock.calls.length, memStat("banana"), await doneNames(p1.id)]).toEqual([1, "eats", ["banana"]]);
    loader.mockClear();
    await resumeFavoriteMealMarks(h, getFoods(), loader);
    expect(loader).not.toHaveBeenCalled();

    await resetEnv();
    const p2 = await mustSave({ judge: unv }, [...PLATE, BANANA]);
    expect(await save({ judge: allow }, [...PLATE, BANANA])).toEqual({ ok: true, id: p2.id, newlyFavored: ["banana"], skipped: [] });
    expect(await pendNames(p2.id)).toEqual([]);

    await resetEnv();
    expect(await save({ eligible: openSet(FOODS) }, [...PLATE, BANANA])).toMatchObject({ newlyFavored: ["banana"], skipped: [] });

    await resetEnv();
    const [m1, m2] = await Promise.all([
      mustSave({ judge: allow, foods: POOL }, [BANANA]), mustSave({ judge: allow, foods: POOL }, [APPLE], src("plate:other")),
    ]);
    expect([await doneNames(m1.id), await doneNames(m2.id)]).toEqual([["banana"], ["apple"]]);
    const other = u("e", "e");
    const racing = refs({ account: vi.fn(async (f: Food) => {
      if (!(await getRow(h, "favorites_meals", other))) {
        await putRow(h, "favorites_meals", other, { id: other, name: "Rice and egg", sort: 1, rev: 1, deleted_at: null, items: [] });
        await putMeta(h, "favorite_meal_sources", {
          "2026-10-08|meal-1|plate:race": { savedMealId: other, savedAt: new Date().toISOString() },
        });
      }
      return f.id === RICE_ID ? RICE_REF : EGG_REF;
    }) });
    const nOps = (await allOps(h)).length;
    expect([await save({ refs: racing }, PLATE, src("plate:race")), (await allOps(h)).length])
      .toEqual([expect.objectContaining({ ok: true, id: other }), nOps]);

    await resetEnv();
    let calls = 0;
    const bumpFirst = () => { calls += 1; if (calls === 1) noteFoodRulesChanged(); return "allowed" as const; };
    const mid = await mustSave({ judge: bumpFirst, foods: POOL }, [BANANA, APPLE]);
    expect([mid.newlyFavored, mid.skipped, await pendNames(mid.id)]).toEqual([["apple"], ["banana"], ["banana"]]);
    expect(await save({ judge: allow, foods: POOL }, [BANANA, APPLE])).toMatchObject({ newlyFavored: ["apple", "banana"], skipped: [] });

    await resetEnv();
    const drop = await mustSave({ judge: unv }, [...PLATE, BANANA]);
    await removeFavoriteMeal(drop.id, { account: h });
    const dropLoader = vi.fn(async () => openSet(FOODS));
    await resumeFavoriteMealMarks(h, getFoods(), dropLoader);
    expect([dropLoader.mock.calls.length, memStat("banana")]).toEqual([0, undefined]);

    await resetEnv();
    const fly = await mustSave({ judge: unv }, [...PLATE, BANANA]);
    let rem: Promise<unknown> | undefined;
    const removeDuring = () => { rem ??= removeFavoriteMeal(fly.id, { account: h }); return "allowed" as const; };
    const flyOut = await save({ judge: removeDuring }, [...PLATE, BANANA]);
    await rem;
    expect([flyOut.ok, await memOps(), await marksOf(fly.id)]).toEqual([true, [], expect.objectContaining({ pending: [], done: [] })]);
    const bumpMicro = () => { queueMicrotask(() => noteFoodRulesChanged()); return "allowed" as const; };
    const micro = await mustSave({ judge: bumpMicro, foods: POOL }, [BANANA], src("plate:micro"));
    expect([micro.newlyFavored, micro.skipped, await pendNames(micro.id)]).toEqual([[], ["banana"], ["banana"]]);
    expect(await save({ eligible: openSet(FOODS), refs: refs({ bundled: vi.fn(async () => { noteFoodRulesChanged(); return UNI_REF; }) }) },
      [...PLATE, BANANA], src("plate:bump"))).toMatchObject({ newlyFavored: [], skipped: ["banana"] });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      let called!: () => void;
      const asked = new Promise<void>((r) => { called = r; });
      const run = resumeFavoriteMealMarks(h, getFoods(), () => { called(); return new Promise<ReadonlySet<string>>(() => {}); });
      await asked; await vi.advanceTimersByTimeAsync(6_000); await run;
    } finally { vi.useRealTimers(); }
    expect(await pendNames(micro.id)).toEqual(["banana"]);
  });

  it("guards writes atomically, repairs cache loss, and lets Avoid supersede an Undo await", async () => {
    let tap: Promise<unknown> | undefined;
    const avoidDuring = () => { tap ??= setFoodMembership("Banana", "avoid", { account: h, note: null }); return "allowed" as const; };
    const r1 = await mustSave({ judge: avoidDuring, foods: POOL }, [BANANA]);
    await tap;
    expect([r1.newlyFavored, (await memOps()).map((o) => o.payload.status)]).toEqual([[], ["avoid"]]);
    expect([await save({ judge: allow, foods: POOL }, [BANANA]), await pendNames(r1.id)])
      .toEqual([expect.objectContaining({ newlyFavored: [], skipped: ["banana"] }), []]);

    const r2 = await mustSave({ judge: unv, foods: POOL }, [APPLE], src("plate:crash"));
    failOutboxOnce("tab closed");
    expect(await save({ judge: allow, foods: POOL }, [APPLE], src("plate:crash"))).toMatchObject({ newlyFavored: [], skipped: ["apple"] });
    expect([await pendNames(r2.id), memStat("apple")]).toEqual([["apple"], undefined]);
    expect(await save({ judge: allow, foods: POOL }, [APPLE], src("plate:crash"))).toMatchObject({ newlyFavored: ["apple"] });
    const [aOp] = (await memOps()).filter((o) => o.payload.name_norm === "apple");
    expect([(await marksOf(r2.id))?.done, readFoodMembership(h.userId, "apple")?.rev])
      .toEqual([[{ nameNorm: "apple", rev: aOp.payload.rev }], aOp.payload.rev]);
    expect(await undo(r2.id, ["apple"])).toMatchObject({ cleared: ["apple"], kept: [] });
    expect(Number((await memOps()).at(-1)?.payload.rev)).toBeGreaterThan(Number(aOp.payload.rev));

    await resetEnv();
    const first = await mustSave({ judge: allow, foods: POOL }, [BANANA]);
    const [op] = await memOps();
    loseCachedMark("banana");
    const loader = vi.fn(async () => openSet(POOL));
    await resumeFavoriteMealMarks(h, getFoods(), loader);
    expect([readFoodMembership(h.userId, "banana"), loader.mock.calls.length])
      .toEqual([expect.objectContaining({ status: "eats", rev: op.payload.rev }), 0]);
    loseCachedMark("banana");
    expect(await undo(first.id, first.newlyFavored)).toMatchObject({ cleared: ["banana"], kept: [] });
    expect(Number((await memOps()).at(-1)?.payload.rev)).toBeGreaterThan(Number(op.payload.rev));

    const kept = await mustSave({ judge: allow, foods: POOL }, [BANANA], src("plate:keep"));
    await setFoodMembership("Banana", "avoid", { account: h, note: null });
    const avoidRev = readFoodMembership(h.userId, "banana")?.rev;
    await resumeFavoriteMealMarks(h, getFoods(), async () => openSet(POOL));
    expect(readFoodMembership(h.userId, "banana")).toMatchObject({ status: "avoid", rev: avoidRev });
    expect(await undo(kept.id, kept.newlyFavored)).toMatchObject({ cleared: [], kept: ["banana"] });

    const tofu = mkFood(TOFU_ID, "Tofu", "protein", "neutral");
    seedStore([FOODS[RICE_ID], FOODS[EGG_ID], tofu]);
    const tofuSave = [comp("Tofu", 120, `food:${tofu.id}`)], tofuFoods = { ...FOODS, [tofu.id]: tofu };
    const tSave = await mustSave({ judge: allow, foods: tofuFoods }, tofuSave, src("plate:tofu"));
    let uTap: Promise<unknown> | undefined; let tapped = false;
    const real = globalThis.crypto;
    vi.stubGlobal("crypto", {
      randomUUID: () => real.randomUUID(),
      getRandomValues: <T extends ArrayBufferView>(a: T) => real.getRandomValues(a as never) as T,
      subtle: { digest: (alg: AlgorithmIdentifier, data: BufferSource) => {
        if (!tapped) { tapped = true; uTap = setFoodMembership("Tofu", "avoid", { account: h, note: null }); }
        return real.subtle.digest(alg, data);
      } },
    });
    const undone = await undo(tSave.id, tSave.newlyFavored);
    await uTap; vi.stubGlobal("crypto", real);
    expect([!!uTap, undone, memStat("tofu")]).toEqual([true, expect.objectContaining({ ok: true, cleared: [], kept: ["tofu"] }), "avoid"]);
    expect((await memOps()).filter((o) => o.payload.name_norm === "tofu").map((o) => o.payload.status)).toEqual(["eats", "avoid"]);
    expect(getFoods()[tofu.id].status).not.toBe("neutral");
    expect((await marksOf(tSave.id))?.done).toEqual([expect.not.objectContaining({ undone: true })]);
    expect(await undo(tSave.id, tSave.newlyFavored)).toMatchObject({ cleared: [], kept: ["tofu"] });
  });
});
