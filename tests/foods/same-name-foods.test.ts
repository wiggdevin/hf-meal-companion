// @vitest-environment jsdom
/** Two saved foods of one name stay two foods on the phone: a label check of one never counts for the other. */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { accountHandle, type AccountHandle } from "@/lib/device/account";
import { eligibleLocalFoodIds } from "@/lib/foods/eligible-client";
import { markFoodLabelChecked } from "@/lib/foods/label-check-client";
import { FOOD_PREF_REFS_KEY, foodRefsFor, readFoodMembership, readPrefRefCache, resetPrefsState, setFoodMembership } from "@/lib/foods/prefs-client";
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
      upsert: (row: Row) => { net.written.push(row); rows = [row]; return q; },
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
