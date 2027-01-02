import { readFileSync } from "node:fs";
import path from "node:path";
import "fake-indexeddb/auto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { unbindAccount, type AccountHandle } from "@/lib/device/account";
import type { Food } from "@/lib/foods";
import {
  FOOD_MEMBERSHIP_TRUNCATED_MESSAGE, FOOD_PREF_REFS_KEY, FoodMembershipSaveError, FoodPartialSaveError,
  __backfillFailures, __resetBackfillState, __resetEatsFacetWarmTimers, __resetFoodMembershipState,
  __setEatsFacetWarmDebounceMsForTests, backfillFoodPrefs, readFoodMembership, readPrefRefCache,
  reserveFoodMembershipIntent, saveFoodEdits, saveFoodNoteForRef, setFoodMembership, syncFoodPref,
  verifyFoodNutrientsEditable,
} from "@/lib/foods/prefs-client";
import { allOps, getRow } from "@/lib/sync/idb";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";
import { deferred, installMemoryStorage, makeFood, manyFoods, OTHER_USER, tick, USER_ID, within } from "./_client_helpers";

let h: AccountHandle;
const RICE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const REF_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const RICE = "White rice, cooked";
const RICE_100G = { protein: 2.7, carbohydrate: 28.2, fat_total: 0.3 };
type URow = { id: string; name: string; catalog_food_id: number | null; created_at?: string; rev?: number;
  note?: string; per_100g?: Record<string, number> };
type RpcCall = { kind: string; catalogFoodId: number | null; userFoodId: string | null };
type Opts = {
  rows?: URow[]; userId?: string | null; failCatalogRefs?: number; failNames?: string[];
  beforeFirstRead?: () => Promise<void> | void;
  membershipResult?: { rev: number; status: "eats" | "avoid" | null; updated: number; truncated: boolean };
  editMode?: boolean; rejectNutrition?: boolean; rejectRole?: boolean; offlineMembership?: boolean; offlineNote?: boolean;
};

function fakeSupa(opts: Opts = {}) {
  const rows: URow[] = (opts.rows ?? []).map((r) => ({ per_100g: RICE_100G, ...r })); const refused = new Set(opts.failNames ?? []);
  const pref = { food_ref_id: REF_ID, user_id: TEST_USER, status: "avoid", role: "carb", no_cook: false, note: "Old", rev: 3 };
  const sub = opts.userId === null ? null : (opts.userId ?? USER_ID); const refs = new Map<string, string>();
  const out = { client: null as unknown, rpcCalls: [] as RpcCall[], reads: 0,
    inserted: [] as Record<string, unknown>[], updates: [] as Record<string, unknown>[],
    changes: [] as { entity: string; payload: Record<string, unknown> }[],
    membershipCalls: [] as { status: string | null; note: string | null }[],
    food: rows[0], pref, rawRpc: null as unknown as (n: string, a: Record<string, unknown>) => Promise<unknown> };
  let reads = 0; let seq = 0; let catFails = opts.failCatalogRefs ?? 0; let authNote: string | null | undefined;
  const from = (table: string) => {
    if (table !== "user_foods" && table !== "user_food_prefs") throw new Error(`unexpected table ${table}`);
    const f: Record<string, unknown> = {};
    const orders: { column: string; ascending: boolean; nullsFirst: boolean }[] = [];
    let staged: URow | null = null; let bad = false; let patch: Record<string, unknown> | null = null;
    const pick = () => table === "user_food_prefs" ? (f.food_ref_id === pref.food_ref_id ? { ...pref } : null) : pickAll()[0] ?? null;
    const pickAll = () => rows.filter((r) => (f.name !== undefined ? r.name === f.name : r.id === f.id)).sort((a, b) => {
        for (const o of orders) {
          const av = (a as Record<string, unknown>)[o.column] ?? null;
          const bv = (b as Record<string, unknown>)[o.column] ?? null;
          if (av === bv) continue;
          if (av === null) return o.nullsFirst ? -1 : 1;
          if (bv === null) return o.nullsFirst ? 1 : -1;
          return (String(av) < String(bv) ? -1 : 1) * (o.ascending ? 1 : -1);
        }
        return 0;
      });
    const c = {
      select: () => c, in: () => c, is: () => c, limit: () => c,
      eq: (k: string, v: unknown) => { f[k] = v; return c; },
      order: (column: string, o: { ascending?: boolean; nullsFirst?: boolean } = {}) => {
        orders.push({ column, ascending: o.ascending !== false, nullsFirst: o.nullsFirst === true }); return c;
      },
      update: (v: Record<string, unknown>) => { patch = v; return c; },
      upsert: (row: Record<string, unknown>) => {
        out.inserted.push(row);
        if (refused.has(String(row.name))) { bad = true; return c; }
        staged = { id: String(row.id), name: String(row.name), catalog_food_id: null }; rows.push(staged); return c;
      },
      single: async () => ({ data: pick(), error: null }),
      maybeSingle: async () => {
        if (patch) {
          out.updates.push({ table, patch, filters: { ...f } });
          if (table === "user_food_prefs") return { data: { food_ref_id: f.food_ref_id }, error: null };
          const hit = rows.find((r) => r.id === f.id && r.rev === f.rev);
          if (!hit) return { data: null, error: null };
          Object.assign(hit, patch); return { data: { id: hit.id }, error: null };
        }
        if (bad) return { data: null, error: { message: "refused" } };
        if (staged) return { data: staged, error: null };
        if (++reads === 1) await opts.beforeFirstRead?.();
        out.reads += 1; return { data: pick(), error: null };
      },
      then: (ok: (v: unknown) => unknown, no: (e: unknown) => unknown) => (async () => {
        if (++reads === 1) await opts.beforeFirstRead?.();
        out.reads += 1; return { data: pickAll(), error: null };
      })().then(ok, no),
    };
    return c;
  };
  const rpc = async (name: string, args: Record<string, unknown>) => {
    if (name === "get_or_create_food_ref") {
      if (opts.editMode) return { data: REF_ID, error: null };
      out.rpcCalls.push({ kind: String(args.p_kind), catalogFoodId: (args.p_catalog_food_id as number | null) ?? null,
        userFoodId: (args.p_user_food_id as string | null) ?? null });
      if (args.p_kind === "catalog" && catFails-- > 0) return { data: null, error: { message: "refused" } };
      const k = args.p_kind === "user" ? `user:${args.p_user_food_id}` : `catalog:${args.p_catalog_food_id}`;
      const id = refs.get(k) ?? `22222222-2222-4222-8222-${String(++seq).padStart(12, "0")}`;
      refs.set(k, id); return { data: id, error: null };
    }
    if (name === "set_food_membership") {
      if (opts.membershipResult) return { data: opts.membershipResult, error: null };
      if (!opts.editMode) return { data: null, error: { message: "no" } };
      const status = args.p_status as string | null; const note = args.p_note as string | null;
      out.membershipCalls.push({ status, note });
      if (opts.offlineMembership) throw new Error("network unavailable");
      pref.status = status ?? "avoid"; pref.note = authNote === undefined ? note ?? pref.note : authNote ?? ""; pref.rev += 1;
      return { data: { rev: args.p_rev, status, updated: 1, truncated: false }, error: null };
    }
    if (name === "save_food_note" && opts.editMode) {
      if (opts.offlineNote) throw new Error("network unavailable");
      const food = rows[0]; const note = args.p_note as string | null;
      const byPref = args.p_food_id === null && args.p_food_ref_id === REF_ID;
      const cur = byPref ? pref : food;
      if ((!byPref && !(args.p_food_id === food.id && args.p_food_ref_id === null))
        || ((args.p_base_rev !== cur.rev || args.p_expected_note !== cur.note) && cur.note !== (note ?? ""))) {
        return { data: null, error: { code: "40001", message: "note_conflict" } };
      }
      authNote = note; food.note = pref.note = note ?? ""; food.rev = (food.rev ?? 1) + 1; pref.rev += 1;
      out.changes.push({ entity: "user_foods", payload: { ...food } }, { entity: "user_food_prefs", payload: { ...pref } });
      return { data: { food_rows: 1, pref_rows: 1 }, error: null };
    }
    if (name === "apply_sync_op" && opts.editMode) {
      const op = args.p_op as { entity: string; base_rev: number; payload: Record<string, unknown> };
      const row = op.entity === "user_foods" ? rows[0] : pref;
      if ((op.entity === "user_foods" && opts.rejectNutrition) || (op.entity === "user_food_prefs" && opts.rejectRole)
        || op.base_rev !== row.rev) return { data: { status: "conflict", current_rev: row.rev }, error: null };
      Object.assign(row, op.payload); row.rev = (row.rev ?? 1) + 1; out.changes.push({ entity: op.entity, payload: op.payload });
      return { data: { status: "applied", rev: row.rev, seq: out.changes.length }, error: null };
    }
    return { data: null, error: { message: "no" } };
  };
  out.rawRpc = rpc;
  out.client = { auth: { getClaims: async () => ({ data: sub === null ? null : { claims: { sub } } }) }, from, rpc };
  return out;
}
const supa = (f: { client: unknown }) => ({ supabase: f.client as never });
const rice = (cat: number | null = null, extra: Omit<Opts, "rows"> = {}) =>
  fakeSupa({ rows: [{ id: RICE_ID, name: RICE, catalog_food_id: cat, rev: 1 }], ...extra });
const editFake = (extra: Omit<Opts, "rows" | "editMode"> = {}) => fakeSupa({
  editMode: true, rows: [{ id: RICE_ID, name: "My rice", catalog_food_id: null, rev: 1, note: "Old",
    per_100g: { protein: 100, carbohydrate: 200, fat_total: 300 } }], ...extra,
});
const localFood = (over: Partial<Food> = {}) => makeFood({ id: "my-rice", name: "My rice", unit: "g",
  perUnit: { protein: 1, carbs: 2, fat: 3 }, note: "Old", updatedAt: "2026-09-27T00:00:00.000Z", ...over });
const save = (note: string, role: Food["role"], nut: Food["perUnit"] | undefined, f: { client: unknown }, extra = {}) =>
  saveFoodEdits(localFood(), note, role, nut, { ...supa(f), ...extra });
const bf = (foods: Record<string, Food>, f = fakeSupa({ rows: [] }), acct = h) => backfillFoodPrefs(acct, foods, supa(f));
async function fresh(userId?: string) {
  h = await resetTestAccount(userId); globalThis.indexedDB = new IDBFactory(); installMemoryStorage();
  __resetBackfillState(); __resetFoodMembershipState(); __resetEatsFacetWarmTimers(); return h;
}
beforeEach(async () => { await fresh(); });
afterEach(() => { __resetEatsFacetWarmTimers(); vi.unstubAllGlobals(); });

describe("syncFoodPref", () => {
  it("protects mapped foods and queues one op minting both refs (a mapped row only for its catalog food)", async () => {
    const mapped = makeFood({ catalogFoodId: 42 }); const f = rice(42);
    await expect(saveFoodEdits(mapped, "", mapped.role, { ...mapped.perUnit, protein: 5.3 }, supa(f)))
      .rejects.toThrow(/nutrition values/);
    expect([f.updates, await verifyFoodNutrientsEditable(makeFood({ id: RICE_ID, catalogFoodId: undefined, unit: "g" }),
      f.client as never)]).toEqual([[], false]);
    await syncFoodPref(makeFood({ status: "avoid", note: "hurt on 9/12" }), supa(rice()));
    const ops = await allOps(h);
    expect([ops.length, ops.some((op) => op.entity === "user_food_prefs")]).toEqual([1, false]);
    expect(ops[0]).toMatchObject({ entity: "food_membership", kind: "update", base_rev: null,
      payload: { name_norm: "white rice", status: "avoid", note: "hurt on 9/12" } });

    await fresh();
    const dup = fakeSupa({ rows: [
      { id: RICE_ID, name: RICE, catalog_food_id: null, created_at: "2026-09-01" },
      { id: REF_ID, name: RICE, catalog_food_id: 4242, created_at: "2026-09-02" },
    ] });
    await syncFoodPref(makeFood({ id: "typed-rice", status: "avoid" }), supa(dup));
    expect(dup.rpcCalls.splice(0)).toEqual([{ kind: "user", catalogFoodId: null, userFoodId: RICE_ID }]);
    await syncFoodPref(makeFood({ status: "avoid", catalogFoodId: 4242 }), supa(dup));
    expect([dup.rpcCalls, Boolean(readPrefRefCache(USER_ID)["white-rice"].catalogRefId), (await allOps(h)).length]).toEqual([
      [{ kind: "user", catalogFoodId: null, userFoodId: REF_ID }, { kind: "catalog", catalogFoodId: 4242, userFoodId: null }],
      true, 1,
    ]);
  });

  it("retries half-resolved refs, writes deterministic ids, and skips unchanged marks", async () => {
    const half = rice(4242, { failCatalogRefs: 1 });
    await expect(setFoodMembership(RICE, "avoid", { ...supa(half), food: makeFood({ status: "avoid", catalogFoodId: 4242 }) }))
      .rejects.toBeInstanceOf(FoodMembershipSaveError);
    expect([await allOps(h), readPrefRefCache(USER_ID)]).toEqual([[], {}]);
    await syncFoodPref(makeFood({ status: "avoid", catalogFoodId: 4242 }), supa(half));
    expect([half.rpcCalls.filter((c) => c.kind === "catalog").length,
      Boolean(readPrefRefCache(USER_ID)["white-rice"].catalogRefId)]).toEqual([2, true]);

    await fresh(); const f = fakeSupa({ rows: [] }); await syncFoodPref(makeFood(), supa(f));
    expect(f.inserted[0]).toMatchObject({ user_id: USER_ID, name: RICE, kind: "custom", allergen_tags: [],
      per_100g: { energy_kcal: 126, protein: 2.7, carbohydrate: 28.2, fat_total: 0.3 } });
    const again = fakeSupa({ rows: [] }); installMemoryStorage(); await syncFoodPref(makeFood(), supa(again));
    expect(again.inserted[0].id).toBe(f.inserted[0].id);
    const noPortion = fakeSupa({ rows: [] });
    await syncFoodPref(makeFood({ id: "onion", name: "Onion", unit: "cup" }), supa(noPortion));
    expect([noPortion.inserted[0].per_100g, (await allOps(h)).length]).toEqual([{}, 3]);

    await fresh(); const cached = rice(4242);
    await syncFoodPref(makeFood({ status: "avoid", note: "hurt on 9/12", catalogFoodId: 4242 }), supa(cached));
    const snap = [cached.rpcCalls.length, cached.reads, (await allOps(h)).length];
    await syncFoodPref(makeFood({ status: "avoid", note: "hurt on 9/12", catalogFoodId: 4242 }), supa(cached));
    expect([cached.rpcCalls.length, cached.reads, (await allOps(h)).length]).toEqual(snap);
    await syncFoodPref(makeFood({ status: "eats", note: "hurt on 9/12" }), supa(cached));
    const ops = await allOps(h);
    expect([ops.length, cached.rpcCalls.length]).toEqual([2, 2]);
    expect(Number(ops[1].payload.rev)).toBeGreaterThan(Number(ops[0].payload.rev));
    expect(ops[1].payload).toMatchObject({ status: "eats", note: "hurt on 9/12" });
  });

  it("orders concurrent marks, handles signed-out/truncated/multi-account isolation", async () => {
    const entered = deferred(); const held = deferred();
    const f = rice(null, { beforeFirstRead: async () => { entered.release(); await held.promise; } });
    const noteSave = setFoodMembership(RICE, "eats", { ...supa(f), food: makeFood(), note: "first note" });
    await entered.promise;
    await setFoodMembership(RICE, "avoid", { ...supa(f), food: makeFood({ status: "avoid" }), note: "hurt on 9/12" });
    held.release(); await noteSave;
    expect((await allOps(h)).map((op) => op.payload)).toMatchObject([{ status: "avoid", note: "hurt on 9/12" }]);
    expect(readFoodMembership(USER_ID, RICE)).toMatchObject({ status: "avoid", note: "hurt on 9/12" });

    await fresh(); const earlier = reserveFoodMembershipIntent(RICE, h); const later = reserveFoodMembershipIntent(RICE, h);
    await setFoodMembership(RICE, "avoid", { ...supa(fakeSupa()), intent: later });
    await setFoodMembership(RICE, "eats", { ...supa(fakeSupa()), intent: earlier });
    expect([(await allOps(h)).map((op) => op.payload.status), readFoodMembership(USER_ID, RICE)?.status])
      .toEqual([["avoid"], "avoid"]);

    const out = fakeSupa({ userId: null }); unbindAccount(); await syncFoodPref(makeFood(), supa(out));
    await expect(setFoodMembership(RICE, "avoid", supa(out))).rejects.toMatchObject({
      name: "AccountNotBound", message: "No account is bound on this device.",
    });
    await fresh(); expect([await allOps(h), readPrefRefCache(USER_ID)]).toEqual([[], {}]);
    const trunc = fakeSupa({ membershipResult: { rev: 1_900_000_000_000, status: "avoid", updated: 50, truncated: true } });
    expect(await setFoodMembership(RICE, "avoid", { ...supa(trunc), now: () => 1_900_000_000_000, acknowledge: true }))
      .toEqual({ updated: 50, truncated: true });
    expect(FOOD_MEMBERSHIP_TRUNCATED_MESSAGE).toBe("Marked; some duplicate catalog rows were skipped");

    await syncFoodPref(makeFood(), supa(rice()));
    expect([FOOD_PREF_REFS_KEY, readPrefRefCache(OTHER_USER)]).toEqual(["meal-companion:food-pref-refs", {}]);
    expect(JSON.parse(localStorage.getItem(FOOD_PREF_REFS_KEY) ?? "{}")[USER_ID]).toHaveProperty("white-rice");
    const theirs = fakeSupa({ rows: [{ id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", name: RICE, catalog_food_id: null }] });
    await resetTestAccount(OTHER_USER); await syncFoodPref(makeFood(), supa(theirs));
    expect([theirs.rpcCalls, Object.keys(readPrefRefCache(USER_ID)), Object.keys(readPrefRefCache(OTHER_USER))]).toEqual([
      [{ kind: "user", catalogFoodId: null, userFoodId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" }], ["white-rice"], ["white-rice"],
    ]);
  });
});

describe("backfillFoodPrefs and SyncBootstrap trigger", () => {
  it("caps at 20, skips cached stores, serializes callers, and isolates account switches", async () => {
    const foods = manyFoods(53); const f = fakeSupa({ rows: [] });
    expect([await bf(foods, f), await bf(foods, f), await bf(foods, f)])
      .toEqual([{ synced: 20, skipped: 33 }, { synced: 20, skipped: 13 }, { synced: 13, skipped: 0 }]);
    const ops = await allOps(h); const rpcs = f.rpcCalls.length;
    expect([Object.keys(readPrefRefCache(USER_ID)).length, ops.length, ops.every((o) => o.entity === "food_membership")])
      .toEqual([53, 53, true]);
    expect([await bf(foods, f), f.rpcCalls.length, f.reads]).toEqual([{ synced: 0, skipped: 0 }, rpcs, 53]);

    await fresh(); const conc = fakeSupa({ rows: [] });
    expect((await Promise.all([1, 2, 3].map(() => bf(foods, conc)))).map((r) => r.synced).sort((a, b) => b - a))
      .toEqual([20, 20, 13]);
    expect([new Set((await allOps(h)).map((o) => o.entity_id)).size, conc.rpcCalls.length]).toEqual([53, 53]);

    await fresh(); await Promise.all([1, 2].map(() => bf(foods)));
    expect(Object.keys(readPrefRefCache(USER_ID))).toHaveLength(40);
    await fresh();
    expect([await Promise.all([1, 2].map((i) => bf(manyFoods(i + 2)))), Boolean(readPrefRefCache(USER_ID)["food-03"])])
      .toEqual([[{ synced: 3, skipped: 0 }, { synced: 1, skipped: 0 }], true]);

    await fresh(); const h1 = deferred(); const hers = fakeSupa({ rows: [], beforeFirstRead: () => h1.promise });
    const run1 = bf(manyFoods(3), hers); await tick(); const other = await resetTestAccount(OTHER_USER);
    await within(bf(manyFoods(2), fakeSupa({ rows: [], userId: OTHER_USER }), other), 2000, "other waited on stale run");
    expect(Object.keys(readPrefRefCache(OTHER_USER))).toHaveLength(2);
    h1.release(); await run1;
    expect([Object.keys(readPrefRefCache(USER_ID)).length, hers.rpcCalls.length]).toEqual([0, 0]);

    await fresh(); const three = manyFoods(3); const h2 = deferred();
    const first = bf(three, fakeSupa({ rows: [], beforeFirstRead: () => h2.promise })); await tick();
    await bf({}, fakeSupa({ userId: OTHER_USER }), await resetTestAccount(OTHER_USER));
    const back = await resetTestAccount(USER_ID); const second = bf(three, fakeSupa({ rows: [] }), back);
    h2.release(); await Promise.all([first, second]);
    expect(new Set((await allOps(back)).map((o) => o.entity_id)).size).toBe(3);

    await fresh(); const h3 = deferred(); const sw = fakeSupa({ rows: [] });
    const run3 = bf(three, fakeSupa({ rows: [], beforeFirstRead: () => h3.promise }));
    await tick(); const wait3 = bf(three, sw); await tick();
    await resetTestAccount(OTHER_USER); h3.release();
    expect([(await Promise.all([run3, wait3]))[1], sw.reads, readPrefRefCache(OTHER_USER)])
      .toEqual([{ synced: 0, skipped: 3 }, 0, {}]);
  });

  it("tracks/evicts failures, prevents starvation, retries offline marks, and wires SyncBootstrap", async () => {
    const twenty = manyFoods(20); const failAll = fakeSupa({ rows: [], failNames: Object.values(twenty).map((f) => f.name) });
    expect([await Promise.all([1, 2, 3].map(() => bf(twenty, failAll))), failAll.reads])
      .toEqual([Array(3).fill({ synced: 0, skipped: 20 }), 20]);
    __resetBackfillState(); const three = manyFoods(3);
    await bf(three, fakeSupa({ rows: [], failNames: Object.values(three).map((f) => f.name) }));
    expect(__backfillFailures()).toEqual(["food-00", "food-01", "food-02"].map((id) => `${USER_ID}:${id}`));
    const kept = { "food-02": three["food-02"] };
    await bf(kept, fakeSupa({ rows: [], failNames: ["Food 2"] }));
    expect(__backfillFailures()).toEqual([`${USER_ID}:food-02`]);
    await bf(kept, fakeSupa({ rows: [], userId: OTHER_USER }));
    expect(__backfillFailures()).toEqual([]);

    await fresh(); const tf = manyFoods(25);
    const starve = fakeSupa({ rows: [], failNames: Object.values(tf).slice(0, 20).map((f) => f.name) });
    expect([await bf(tf, starve), await bf(tf, starve)]).toEqual([{ synced: 0, skipped: 25 }, { synced: 5, skipped: 20 }]);
    expect(Object.keys(readPrefRefCache(USER_ID)).every((id) => Number(id.slice(5)) >= 20)).toBe(true);

    await fresh(); const all53 = manyFoods(53); const ok = fakeSupa({ rows: [] });
    for (let i = 0; i < 3; i += 1) await bf(all53, ok);
    const late: Food = makeFood({ id: "food-99", name: "Food 99", catalogFoodId: 7 });
    await syncFoodPref(late, supa(fakeSupa({ rows: [], failNames: ["Food 99"] })));
    expect(readPrefRefCache(USER_ID)["food-99"]).toBeUndefined();
    const opsBefore = (await allOps(h)).length;
    const online = fakeSupa({ rows: [{ id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", name: "Food 99", catalog_food_id: 7 }] });
    expect([await bf({ ...all53, "food-99": late }, online), (await allOps(h)).length,
      Boolean(readPrefRefCache(USER_ID)["food-99"].catalogRefId)]).toEqual([{ synced: 1, skipped: 0 }, opsBefore + 1, true]);
    unbindAccount(); expect(await bf(manyFoods(2), fakeSupa())).toEqual({ synced: 0, skipped: 2 });

    const [boot, sync, post] = ["components/SyncBootstrap.tsx", "lib/sync/account-sync.ts", "lib/sync/post-sync.ts"]
      .map((rel) => readFileSync(path.join(process.cwd(), rel), "utf8"));
    expect(boot).toContain('import { mountAccountSync } from "@/lib/sync/account-sync"');
    expect(sync).toContain('import { syncThenCatchUp } from "./post-sync"');
    expect(sync).toMatch(/syncThenCatchUp\(h, \(\) => loadStore\(\)\.foods\)/);
    expect(post).toContain('import { backfillFoodPrefs } from "@/lib/foods/prefs-client"');
    expect(post).toMatch(/backfillFoodPrefs\(h, foods/);
    expect(boot + sync + post).not.toMatch(/backfilled|caughtUp|makeSyncBackfill/);
  });
});

describe("saveFoodEdits and Eats facet warm ping", () => {
  it("syncs role/nutrition/notes without replaying stale Eats and survives conflicts/offline", async () => {
    const s = editFake();
    expect((await save("Old", "protein", { protein: 2, carbs: 4, fat: 6 }, s)).syncing).toBe(false);
    expect([s.membershipCalls, s.changes.map((c) => c.entity), s.changes[0].payload])
      .toEqual([[], ["user_food_prefs", "user_foods"], { role: "protein" }]);
    expect([s.pref, s.food]).toMatchObject([
      { status: "avoid", role: "protein", rev: 4 }, { rev: 2, per_100g: { protein: 200, carbohydrate: 400, fat_total: 600 } },
    ]);
    expect([await getRow(h, "user_food_prefs", REF_ID), await getRow(h, "user_foods", RICE_ID), await allOps(h)])
      .toEqual([expect.objectContaining({ status: "avoid", role: "protein", rev: 4 }), expect.objectContaining({ rev: 2 }), []]);

    await fresh(); const n = editFake();
    expect(await save("Still hurts", "carb", undefined, n)).toMatchObject({ saved: { note: true }, syncing: false });
    expect([n.membershipCalls, n.changes.map((c) => c.entity), n.pref.status, n.pref.note, n.food.note])
      .toEqual([[], ["user_foods", "user_food_prefs"], "avoid", "Still hurts", "Still hurts"]);

    await fresh(); const c = editFake(); await save("", "carb", undefined, c);
    await c.rawRpc("set_food_membership", { p_user: TEST_USER, p_name_norm: "my rice", p_status: "eats", p_note: "Old", p_rev: 10 });
    expect([c.pref.status, c.pref.note, c.food.note]).toEqual(["eats", "", ""]);
    await saveFoodNoteForRef(REF_ID, "New from coach", h, c.client as never, "");
    await c.rawRpc("set_food_membership", { p_user: TEST_USER, p_name_norm: "my rice", p_status: "avoid", p_note: "Old", p_rev: 11 });
    expect(c.pref.note).toBe("New from coach");

    const stale = editFake(); stale.food.note = "Newer note"; stale.food.rev = 2;
    await expect(save("Stale", "carb", undefined, stale)).rejects.toThrow("This note changed on another device");
    expect([stale.food.note, stale.membershipCalls]).toEqual(["Newer note", []]);
    await expect(save("Still hurts", "carb", undefined, editFake({ offlineNote: true }))).rejects.toThrow("network unavailable");

    const nut = editFake({ rejectNutrition: true });
    await expect(save("Old", "protein", { protein: 2, carbs: 4, fat: 6 }, nut))
      .rejects.toMatchObject({ name: FoodPartialSaveError.name, saved: { role: true, nutrition: false, note: false } });
    expect([nut.pref.role, nut.changes.map((x) => x.entity), nut.food.per_100g])
      .toEqual(["protein", ["user_food_prefs"], expect.objectContaining({ protein: 100 })]);
    const role = editFake({ rejectRole: true });
    await expect(save("Fresh note", "protein", undefined, role))
      .rejects.toMatchObject({ name: FoodPartialSaveError.name, saved: { note: true, role: false, nutrition: false } });
    expect(role.pref).toMatchObject({ status: "avoid", note: "Fresh note", role: "carb" });

    await fresh(); const off = editFake({ offlineMembership: true });
    expect((await save("Old", "carb", undefined, off, { ensureMembership: true })).syncing).toBe(true);
    expect([off.membershipCalls, (await allOps(h)).map((op) => op.entity)])
      .toEqual([[{ status: "eats", note: null }], ["food_membership", "user_food_prefs"]]);
  });

  it("debounces Eats warm pings, ignores Avoid, and swallows rejections", async () => {
    const noop = {} as SupabaseClient; __setEatsFacetWarmDebounceMsForTests(400);
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status: 202 })); vi.stubGlobal("fetch", fetchMock);
    for (const name of ["Rice pouch", "Pear pouch", "Granola bar"]) {
      await setFoodMembership(name, "eats", { account: h, supabase: noop });
      if (name === "Rice pouch") expect(fetchMock).not.toHaveBeenCalled();
      await tick(20);
    }
    await tick(1200); expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect([url, init.method, new Headers(init.headers).get("x-smc-account")])
      .toEqual(["/api/foods/facets/warm", "POST", h.userId]);
    fetchMock.mockClear(); await setFoodMembership("Broccoli", "avoid", { account: h, supabase: noop });
    await tick(1200); expect(fetchMock).not.toHaveBeenCalled();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    await expect(setFoodMembership("Rice pouch", "eats", { account: h, supabase: noop })).resolves.toBeNull();
    await tick(1200);
  }, 15_000);
});
