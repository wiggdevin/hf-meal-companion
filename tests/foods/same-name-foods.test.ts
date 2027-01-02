// @vitest-environment jsdom
/** Two saved foods of one name stay two foods on the phone: a label check of one never counts for the other. */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accountHandle, type AccountHandle } from "@/lib/device/account";
import { eligibleLocalFoodIds } from "@/lib/foods/eligible-client";
import { markFoodLabelChecked } from "@/lib/foods/label-check-client";
import type { Food } from "@/lib/foods";
import { FOOD_PREF_REFS_KEY, foodRefsFor, legacyFoodRowId, readFoodMembership, readPrefRefCache, resetPrefsState, saveFoodEdits, setFoodMembership,
  syncFoodPref } from "@/lib/foods/prefs-client";
import { starterFood } from "@/lib/foods/starter";
import { allOps } from "@/lib/sync/idb";
import { defaultStore, loadStore, saveStore } from "@/lib/store";
import { pullChanges } from "@/lib/sync/client";
import { catchUpAfterSync } from "@/lib/sync/post-sync";
import { freshSync } from "@/tests/sync/_harness";
import { jsonRes } from "@/tests/sync/_fixtures";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";

type Row = Record<string, unknown>;
const net = vi.hoisted(() => ({ online: true, foods: [] as Record<string, unknown>[], written: [] as unknown[], checked: [] as string[] }));
const refOf = (foodId: string) => foodId.replace(/.{12}$/, "0000beef0000");
/** `user_foods` and `food_refs` of every account, read with the filters the app sends. */
vi.mock("@/lib/supabase/client", () => {
  const table = (name: string) => {
    let rows: Row[] = name === "user_foods" ? net.foods
      : name === "food_refs" ? net.foods.map((f) => ({ id: refOf(String(f.id)), user_food_id: f.id, "user_foods.user_id": f.user_id, user_foods: { user_id: f.user_id }, kind: "user" })) : [];
    const answer = () => (net.online ? { data: rows, error: null } : { data: null, error: { message: "offline" } });
    const q: Record<string, unknown> = {
      select: () => q, order: () => q, limit: (n: number) => { rows = rows.slice(0, n); return q; },
      eq: (c: string, v: unknown) => { rows = rows.filter((r) => r[c] === v); return q; },
      is: (c: string, v: unknown) => { rows = rows.filter((r) => (r[c] ?? null) === v); return q; },
      gt: (c: string, v: string) => { rows = rows.filter((r) => String(r[c]) > v); return q; },
      in: (c: string, v: unknown[]) => { rows = rows.filter((r) => v.includes(r[c])); return q; },
      upsert: (row: Row, opts?: { ignoreDuplicates?: boolean }) => {
        const held = net.foods.find((f) => f.id === row.id);
        if (held && opts?.ignoreDuplicates) { rows = []; return q; }
        net.written.push(row); rows = [row];
        if (held) Object.assign(held, row);
        else net.foods.push({ deleted_at: null, catalog_food_id: null, rev: 1, created_at: "2026-12-09", ...row });
        return q;
      },
      maybeSingle: async () => ({ ...answer(), data: net.online ? rows[0] ?? null : null }),
      then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(answer()).then(ok, bad),
    };
    return q;
  };
  return { browserClient: () => ({ from: table, rpc: async (fn: string, a: Row) => fn === "get_or_create_food_ref" && net.online
    ? { data: refOf(String(a.p_user_food_id)), error: null } : { data: null, error: { message: "n/a" } } }) };
});

const OTHER = "22222222-2222-4222-8222-222222222222";
const id = (n: number) => `${n}aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa`;
const [FIRST, SECOND, THEIRS, THEIRS_2] = [id(1), id(2), id(3), id(4)];
const row = (foodId: string, user_id: string) => ({ id: foodId, user_id, name: "Protein bar", kind: "label_scan", brand: null,
  ingredients_text: null, allergen_tags: [], rev: 1, per_100g: { protein: 20 }, catalog_food_id: null, deleted_at: null, note: null, created_at: `2026-12-0${foodId[0]}` });
const sync = async (h: AccountHandle) => {
  await pullChanges(h, undefined, { fetchFn: (async () => jsonRes({ changes: [], next_cursor: 0, has_more: false })) as unknown as typeof fetch }).catch(() => undefined);
  await catchUpAfterSync(h, loadStore().foods);
};
const refs = () => Object.fromEntries(Object.entries(readPrefRefCache(accountHandle().userId)).map(([k, v]) => [k, v.userRefId]));
const check = (foodId: string) => markFoodLabelChecked(foodId, true, { allergenKeys: ["peanut"], expectedRevisions: {} });
/** What an earlier version stored: a later food holds the ref of the first food of its name. */
const storeOldRefs = (byUser: Record<string, Record<string, string>>) => localStorage.setItem(FOOD_PREF_REFS_KEY, JSON.stringify(
  Object.fromEntries(Object.entries(byUser).map(([user, held]) => [user, Object.fromEntries(Object.entries(held).map(([k, food]) =>
    [k, { userRefId: refOf(food), syncedAt: "2026-12-01", status: "eats", note: null, nameNorm: "protein bar" }]))]))));

let h: AccountHandle;
beforeEach(async () => {
  resetPrefsState();
  h = await freshSync({ store: true, clearStorage: true });
  Object.assign(net, { online: true, written: [], checked: [], foods: [row(FIRST, TEST_USER), row(SECOND, TEST_USER), row(THEIRS, OTHER), row(THEIRS_2, OTHER)] });
  vi.stubGlobal("fetch", vi.fn(async (url: unknown, init?: RequestInit) => {
    if (!net.online) throw new TypeError("Failed to fetch");
    if (!String(url).includes("allergen-check")) return jsonRes({}, 404);
    const body = JSON.parse(String(init?.body)) as { foodRefIds: string[]; allergenKeys: string[] };
    net.checked.push(...body.foodRefIds);
    return jsonRes({ foodKeys: body.foodRefIds, allergens: body.allergenKeys });
  }));
});
afterEach(() => vi.unstubAllGlobals());

it("keeps the check, the ref and the rules of two foods of one name apart", async () => {
  await sync(h);
  expect(refs()).toEqual({ [FIRST]: refOf(FIRST), [SECOND]: refOf(SECOND) });
  expect(await check(SECOND)).toEqual(["peanut"]);
  expect(net.checked).toEqual([refOf(SECOND)]);
  const foods = Object.fromEntries(Object.entries(loadStore().foods).map(([k, f]) => [k, { ...f, status: "eats" as const }]));
  const onlyFirst = { eligibleRefIds: [refOf(FIRST)], eligibleFoodIds: [FIRST] };
  expect([...eligibleLocalFoodIds(foods, readPrefRefCache(TEST_USER), onlyFirst as never)]).toEqual([FIRST]);
});

it("does not trust refs an earlier version mixed up, offline, after a sync, and after an account switch", async () => {
  await sync(h);
  const eats = Object.fromEntries(Object.entries(loadStore().foods).map(([k, f]) => [k, { ...f, status: "eats" as const }]));
  storeOldRefs({ [TEST_USER]: { [FIRST]: FIRST, [SECOND]: FIRST }, [OTHER]: { [THEIRS_2]: THEIRS } });
  net.online = false;
  await sync(h);
  expect([refs(), await check(SECOND), net.checked]).toEqual([{}, null, []]);
  const onlyFirst = { eligibleRefIds: [refOf(FIRST)], eligibleFoodIds: [FIRST] };
  expect([...eligibleLocalFoodIds(eats, readPrefRefCache(TEST_USER), onlyFirst as never)]).toEqual([FIRST]);

  h = await resetTestAccount(OTHER);
  saveStore(defaultStore(), { silent: true });
  net.online = true;
  await sync(h); // Only the second food held a ref here, so the account's own list shows that it is wrong.
  expect(refs()).toEqual({ [THEIRS]: refOf(THEIRS), [THEIRS_2]: refOf(THEIRS_2) });
  await check(THEIRS_2);

  h = await resetTestAccount(TEST_USER);
  await sync(h);
  expect(refs()).toEqual({ [FIRST]: refOf(FIRST), [SECOND]: refOf(SECOND) });
  await check(SECOND);
  expect([net.checked, net.written]).toEqual([[refOf(THEIRS_2), refOf(SECOND)], []]);
});

it("never clears an Avoid mark while it looks up the refs, and still takes one offline", async () => {
  const marks = async () => (await allOps(h)).filter((op) => op.entity === "food_membership").map((op) => op.payload.status);
  await sync(h);
  const foods = loadStore().foods;
  expect(await marks()).toEqual([]);
  net.online = false;
  localStorage.removeItem(FOOD_PREF_REFS_KEY);
  await setFoodMembership("Protein bar", "avoid", { food: { ...foods[FIRST], status: "avoid" }, account: h });
  expect([await marks(), readFoodMembership(TEST_USER, "Protein bar")?.status, refs()]).toEqual([["avoid"], "avoid", {}]);
  // The second food has no mark of its own on this phone.
  expect(foods[SECOND].status).toBe("neutral");
  net.online = true;
  await catchUpAfterSync(h, foods);
  expect([await marks(), refs()]).toEqual([["avoid"], { [FIRST]: refOf(FIRST), [SECOND]: refOf(SECOND) }]);
  expect(readPrefRefCache(TEST_USER)[SECOND].status).toBe("avoid");
});

it.each([[FIRST, SECOND, 0], [SECOND, FIRST, 0], [SECOND, FIRST, 25], [SECOND, "starter-bar", 25]])(
  "keeps an Avoid when another food of the name is Favored: Avoid %s, Favored %s, %i more foods", async (avoided, favored, more) => {
    const marks = async () => (await allOps(h)).filter((op) => op.payload.name_norm === "protein bar").map((op) => op.payload.status);
    await sync(h);
    const base = loadStore().foods[FIRST], ids = Array.from({ length: more }, (_, i) => `food-${10 + i}`);
    const foods = Object.fromEntries([...ids.map((k) => ({ ...base, id: k, name: `Other ${k}` })), { ...base, id: favored }, { ...base, id: avoided }]
      .map((f) => [f.id, { ...f, status: f.id === avoided ? "avoid" as const : "eats" as const }]));
    localStorage.removeItem(FOOD_PREF_REFS_KEY);
    net.online = false; // The first run cannot look anything up.
    await catchUpAfterSync(h, foods);
    expect((await marks()).filter((status) => status !== "avoid")).toEqual([]);
    net.online = true;
    for (let i = 0; i < 3; i += 1) await catchUpAfterSync(h, foods);
    expect([await marks(), readFoodMembership(TEST_USER, "Protein bar")?.status]).toEqual([["avoid"], "avoid"]);
  });

it("never takes another food of the name for one that is gone from the account", async () => {
  await sync(h);
  const gone = loadStore().foods[SECOND];
  localStorage.removeItem(FOOD_PREF_REFS_KEY);
  net.foods = net.foods.map((f) => (f.id === SECOND ? { ...f, deleted_at: "2026-12-05" } : f));
  expect([await foodRefsFor(gone, h), net.written]).toEqual([null, []]);
});

describe("a food typed on this phone, where another product already has its name", () => {
  const typed = (over: Partial<Food> = {}): Food => ({ id: "protein-bar-whole-21-22-7", name: "Protein bar", role: "protein", unit: "whole",
    perUnit: { protein: 21, carbs: 22, fat: 7 }, status: "eats", updatedAt: "2026-12-10", ...over });
  const NUMBERS = { energy_kcal: 235, protein: 21, carbohydrate: 22, fat_total: 7 };
  const mine = (over: Row = {}): Row => ({ ...row(FIRST, TEST_USER), kind: "custom", per_100g: {}, unit: "whole", per_unit: NUMBERS, ...over });
  const refFor = async (food: Food) => { await syncFoodPref(food, { account: h }); return readPrefRefCache(TEST_USER)[food.id]?.userRefId; };

  it.each([
    ["a scanned label", { kind: "label_scan", unit: null, per_unit: null, per_100g: { protein: 35, carbohydrate: 40, fat_total: 12 } }],
    ["a scanned label with the same numbers", { kind: "label_scan" }], ["a food from the catalog", { catalog_food_id: 42 }],
    ["a food with a brand", { brand: "Acme" }], ["a food with ingredients", { ingredients_text: "Oats, whey." }],
    ["a food with allergens", { allergen_tags: ["dairy"] }], ["a typed food with other numbers", { per_unit: { ...NUMBERS, protein: 20 } }],
    ["a typed food per gram", { unit: null, per_unit: null, per_100g: { protein: 21, carbohydrate: 22, fat_total: 7 } }],
    ["a typed food without numbers", { unit: null, per_unit: null }],
  ])("does not take the check of %s", async (_name, over) => {
    net.foods = [mine(over)];
    const ref = await refFor(typed());
    expect([typeof ref, ref === refOf(FIRST), net.foods.length]).toEqual(["string", false, 2]);
    await check(typed().id);
    expect(net.checked).toEqual([ref]);
  });

  it("is the same food when a person typed it before, also with a retry and on a second phone", async () => {
    net.foods = [mine({ kind: "label_scan" }), mine({ id: SECOND })];
    expect([await refFor(typed()), net.written]).toEqual([refOf(SECOND), []]);
    localStorage.removeItem(FOOD_PREF_REFS_KEY);
    net.foods = [];
    const first = await refFor(typed());
    for (const again of [typed(), typed({ name: "protein bar" })]) {
      localStorage.removeItem(FOOD_PREF_REFS_KEY); // Another phone, or a retry after the answer was lost.
      expect([await refFor(again), net.foods.length]).toEqual([first, 1]);
    }
  });

  it("makes one food of a starter's name in a unit that the starter has no weight for", async () => {
    net.foods = [];
    const pouch = typed({ id: "almonds-pouch-6-6-14", name: "Almonds", role: "fat", unit: "pouch", perUnit: { protein: 6, carbs: 6, fat: 14 } });
    await saveFoodEdits(pouch, "", pouch.role, pouch.perUnit, { ensureMembership: true });
    expect(net.foods.map((f) => [f.name, f.unit])).toEqual([["Almonds", "pouch"]]);
    localStorage.removeItem(FOOD_PREF_REFS_KEY);
    expect([await refFor(pouch), net.foods.length]).toEqual([refOf(String(net.foods[0].id)), 1]);
  });

  it("compares the numbers for the same weight", async () => {
    net.foods = [mine({ unit: null, per_unit: null, name: "Trail mix", per_100g: { protein: 14.1, carbohydrate: 45.9, fat_total: 28.2 } })];
    const perOz = { protein: 4, carbs: 13, fat: 8 };
    expect(await refFor(typed({ name: "Trail mix", unit: "oz", perUnit: perOz }))).toBe(refOf(FIRST));
    expect(await refFor(typed({ id: "more-fat", name: "Trail mix", unit: "oz", perUnit: { ...perOz, fat: 9 } }))).not.toBe(refOf(FIRST));
  });

  it.each([["changed", { per_unit: { ...NUMBERS, protein: 30 } }], ["removed", { deleted_at: "2026-12-05" }]])(
    "never writes over a food that has its id and was %s since", async (_what, over) => {
      const own = await legacyFoodRowId(TEST_USER, typed().id), held = mine({ id: own, ...over });
      net.foods = [{ ...held }];
      const ref = await refFor(typed());
      expect([net.foods[0], net.foods.length, typeof ref, ref === refOf(own)]).toEqual([held, 2, "string", false]);
      localStorage.removeItem(FOOD_PREF_REFS_KEY);
      expect([await refFor(typed()), net.foods.length]).toEqual([ref, 2]);
    });

  it("keeps a starter on its own row, and off a label of the same name", async () => {
    const oil = starterFood("olive-oil", "eats"), own = await legacyFoodRowId(TEST_USER, oil.id);
    net.foods = [mine({ kind: "label_scan", name: oil.name }), mine({ id: own, name: oil.name, catalog_food_id: 42, per_100g: { fat_total: 90 } })];
    await foodRefsFor(oil, h);
    expect([(await foodRefsFor(oil, h))?.userRefId, net.written]).toEqual([refOf(own), []]);
  });
});
