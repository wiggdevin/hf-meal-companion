// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STAMP } from "./fixtures/rules-stamp";
import type { CoachAction, GroundedActionItem } from "@/lib/coach/actions";
import type { AccountHandle } from "@/lib/device/account";
import type { LogCommitRequest } from "@/lib/log/contract";

type Row = Record<string, unknown>;
const server = vi.hoisted(() => ({ entries: new Map<string, Row>(), recipes: new Map<string, Row>(),
  unreadable: false, undo: null as Row | null, full: false }));
vi.mock("@/lib/sync/idb", async (orig) => {
  const real = await orig<typeof import("@/lib/sync/idb")>();
  const g = <A extends unknown[], R>(fn: (...a: A) => Promise<R>) => async (...a: A) => {
    if (server.full) throw new Error("QuotaExceededError");
    return fn(...a);
  };
  return { ...real, appendOp: g(real.appendOp), appendOpWithRow: g(real.appendOpWithRow) };
});
vi.mock("@/lib/foods/world/rules-version-client", async () => (await import("./fixtures/rules-stamp")).unmovedRules);
vi.mock("@/lib/supabase/client", () => ({
  browserClient: () => ({
    auth: { getClaims: async () => ({ data: { claims: { sub: "user" } } }), getSession: async () => ({ data: { session: null } }) },
    from: (t: string) => ({ select: () => ({ eq: (_c: string, id: string) => ({
      maybeSingle: async () => server.unreadable ? { data: null, error: { message: "down" } }
        : { data: (t === "recipes" ? server.recipes : server.entries).get(id) ?? null, error: null },
    }) }) }),
  }),
}));
import { writeReceipt } from "@/lib/coach/action-receipt";
import { applyCoachAction, undoCoachAction } from "@/lib/coach/apply-client";
import { undoLog } from "@/lib/coach/apply-log";
import { forgetLoggedEntry } from "@/lib/log-commit-client";
import { saveExtraNote } from "@/lib/log-note-client";
import { resetLiveCommits } from "@/lib/log/live-commits";
import { deleteRecipe, listRecipes, saveRecipe } from "@/lib/recipes-client";
import { toMessageView } from "@/lib/coach/message-view";
import { loadStore, saveStore } from "@/lib/store";
import { allOps, deleteOp, getRow, putRow } from "@/lib/sync/idb";
import { getWater } from "@/lib/water-client";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";

const DATE = "2026-12-12", REF = "aaaaaaaa-0000-4000-8000-000000000001";
const REF_2 = "aaaaaaaa-0000-4000-8000-000000000002", OTHER = "22222222-2222-4222-8222-222222222222";
const DONE = { status: "applied", notices: ["This card was used before, and it was saved then. Nothing was changed now."] };
const amount = (value: number, unit = "g") => ({ amount: value, unit, basis: "per_100g", source: "catalog", source_version: "1", revision_id: 7 });
const SNAPSHOT = { energy_kcal: amount(150, "kcal"), protein: amount(30), carbohydrate: amount(7.5), fat_total: amount(3) };
const item = (name: string, foodRefId: string): GroundedActionItem => ({ name, foodRefId, grams: 150,
  catalogFoodRevisionId: 7, kcalPer100g: 100, proteinPer100g: 20, carbsPer100g: 5, fatPer100g: 2, verdict: "allowed" });
const logAct: CoachAction = { kind: "log_meal", actionId: "card-1", date: DATE, slot: "snack", at: "12:30",
  title: "Chicken and rice", flagged: [], items: [item("Chicken breast", REF), item("White rice", REF_2)] };
const recipeAct: CoachAction = { kind: "save_recipe", actionId: "card-2", name: "Bowl", flagged: [],
  items: [item("Chicken breast", REF)] };
let posts: LogCommitRequest[], online: boolean, h: AccountHandle;
const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (!online) throw new TypeError("Failed to fetch");
  if (server.undo && url.startsWith("/api/coach/undo")) {
    if (url === `/api/coach/undo/${String(server.undo.id)}`) {
      server.undo = { ...server.undo, undoneAt: "2026-12-12T13:00:00.000Z" };
      return Response.json({ undo: server.undo, performed: "server" });
    }
    return Response.json(init?.method === "POST" ? { undo: server.undo } : { next: null, undos: [server.undo] });
  }
  if (!url.includes("/api/log/commit")) return new Response("{}", { status: 404 });
  const req = JSON.parse(String(init?.body)) as LogCommitRequest;
  posts.push(req);
  const held = server.entries.get(req.entry_id);
  if (!held) server.entries.set(req.entry_id, { id: req.entry_id, eaten_at: req.eaten_at, tz: req.tz,
    local_date: req.local_date, slot: req.slot, title: req.title ?? null, method: req.method, note: req.note ?? null,
    rev: 1, deleted_at: null, items: req.items.map((l) => ({ ...l, entry_id: req.entry_id,
      snapshot: SNAPSHOT })) });
  const row = server.entries.get(req.entry_id)!;
  return Response.json({ status: "ok", entry_id: req.entry_id, rev: row.rev, items: row.items,
    totals: { local_date: DATE, nutrients: [], micro_coverage_pct: 0 }, ...(held ? { replayed: true } : {}) });
}) as typeof fetch;

const apply = (a: CoachAction, owner = TEST_USER) => applyCoachAction(a, { owner, rules: STAMP, tz: "UTC", fetchImpl });
const undo = (id: string, held: Awaited<ReturnType<typeof token>>) => undoCoachAction(id, held, { owner: TEST_USER, fetchImpl });
const cards = () => Object.values(loadStore().days).flatMap((d) => d.extras ?? []);
const opsOf = async (entity: string) => (await allOps(h)).filter((o) => o.entity === entity);
const only = (): Row => [...server.entries.values()][0];
const expectFail = async (a: CoachAction, re: RegExp) =>
  expect(await apply(a)).toMatchObject({ status: "failed", reason: expect.stringMatching(re) });
const token = async (a: CoachAction) => {
  const res = await apply(a);
  if (res.status !== "applied" || !res.token) throw new Error("not applied");
  return res.token;
};
const fresh = async (userId = TEST_USER) => {
  h = await resetTestAccount(userId);
  (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  localStorage.clear(); saveStore({ ...loadStore(), days: {} }); resetLiveCommits();
};
const resetAll = async () => {
  server.entries.clear(); server.recipes.clear();
  Object.assign(server, { unreadable: false, undo: null, full: false });
  posts = []; online = true; await fresh();
};
const clearKeys = (keepReceipt = false) => Object.keys(localStorage).forEach((k) => {
  if (k.includes("coach-action") && !(keepReceipt && k.endsWith(":receipt"))) localStorage.removeItem(k);
});
const seedDeletedLog = async () => {
  await resetAll(); await apply(logAct);
  server.entries.set(posts[0].entry_id, { ...only(), rev: 2, deleted_at: "2026-12-12T13:00:00.000Z" });
};
beforeEach(async () => { vi.spyOn(console, "warn").mockImplementation(() => {}); await resetAll(); });

describe("JG-004 replay idempotency & Undo guards", () => {
  it("replays log_meal across devices/accounts and preserves local/remote edits, moves, and offline waits", async () => {
    expect((await apply(logAct)).status).toBe("applied");
    await fresh(); expect((await apply(logAct)).status).toBe("applied");
    expect([posts.length, posts[1].entry_id, server.entries.size]).toEqual([2, posts[0].entry_id, 1]);
    expect(posts[1].items.map((l) => l.id)).toEqual(posts[0].items.map((l) => l.id));
    expect([new Set(posts[0].items.map((l) => l.id)).size, cards().map((c) => c.name)]).toEqual([2, ["Chicken and rice"]]);
    await apply({ ...logAct, actionId: "card-9" });
    await fresh(OTHER); await apply(logAct, OTHER);
    expect(new Set(posts.map((p) => p.entry_id)).size).toBe(3);

    await resetAll(); await apply(logAct); clearKeys();
    expect(await apply(logAct)).toMatchObject({ status: "applied", token: { entryId: posts[0].entry_id, baseRev: 1 } });
    expect([posts.length, cards().length]).toEqual([1, 1]);
    const id = posts[0].entry_id;
    await putRow(h, "log_entries", id, { ...only(), rev: 2, note: "half only" });
    clearKeys(); await apply(logAct);
    expect(await getRow(h, "log_entries", id)).toMatchObject({ rev: 2, note: "half only" });

    const row = only(); const [first] = row.items as Row[];
    server.entries.set(String(row.id), { ...row, rev: 3, note: "half only", title: "Just chicken",
      eaten_at: "2026-12-12T18:00:00.000Z", items: [{ ...first, qty: 75, grams: 75 }] });
    await fresh(); expect(await apply(logAct)).toEqual(DONE);
    expect([cards().length, cards()[0].items?.length]).toEqual([1, 1]);
    expect(cards()[0]).toMatchObject({ name: "Just chicken", note: "half only", grams: 75, at: "2026-12-12T18:00:00.000Z" });
    expect(await getRow(h, "log_entries", String(row.id))).toMatchObject({ rev: 3, note: "half only" });

    server.entries.set(String(row.id), { ...only(), rev: 2, local_date: "2026-12-11" });
    await fresh(); expect(await apply(logAct)).toEqual(DONE);
    expect([loadStore().days[DATE]?.extras ?? [], loadStore().days["2026-12-11"]?.extras?.length]).toEqual([[], 1]);

    await resetAll(); online = false;
    expect(await apply(logAct)).toMatchObject({ status: "applied", token: { baseRev: null } });
    clearKeys(); expect([await apply(logAct), (await opsOf("log_entries")).length, cards().length]).toEqual([DONE, 1, 1]);
  });

  it("keeps removed meals removed (offline Undo, local, other device, unreadable retry)", async () => {
    const t = await token(logAct);
    if (t.kind !== "log_meal") throw new Error("expected log_meal");
    await undoLog(t); clearKeys();
    await expectFail(logAct, /removed this meal/i);
    expect([cards(), posts.length]).toEqual([[], 1]);

    await seedDeletedLog(); await forgetLoggedEntry(DATE, posts[0].entry_id, h); clearKeys();
    await expectFail(logAct, /removed this meal/i);
    expect([cards(), (await allOps(h)).filter((op) => op.kind === "create")]).toEqual([[], []]);

    await seedDeletedLog(); await fresh();
    await expectFail(logAct, /removed this meal/i);
    expect([cards(), await getRow(h, "log_entries", posts[0].entry_id)]).toEqual([[], undefined]);
    await fresh(); server.unreadable = true;
    await expectFail(logAct, /try again/i); expect(cards()).toEqual([]);
    server.unreadable = false;
    await expectFail(logAct, /removed this meal/i); expect(cards()).toEqual([]);
  });

  it("handles save_recipe replay, edits/deletes, unreadable/full retries, ownership, and Undo guards", async () => {
    await apply(recipeAct); const [first] = await opsOf("recipes");
    await fresh(); await apply(recipeAct);
    expect((await opsOf("recipes")).map((o) => [o.entity_id, o.op_id])).toEqual([[first.entity_id, first.op_id]]);
    await fresh(OTHER); await apply(recipeAct, OTHER);
    expect((await opsOf("recipes"))[0].entity_id).not.toBe(first.entity_id);

    await resetAll(); await apply(recipeAct); const [op] = await opsOf("recipes");
    await saveRecipe({ id: op.entity_id, baseRev: 1, name: "My bowl", servings: 2, items: [] }); clearKeys();
    expect([await apply(recipeAct), (await listRecipes()).map((r) => r.name), (await opsOf("recipes")).length])
      .toEqual([DONE, ["My bowl"], 2]);
    await deleteRecipe((await listRecipes())[0]); clearKeys();
    await expectFail(recipeAct, /removed this recipe/i); expect(await listRecipes()).toEqual([]);

    for (const [del, exp] of [["2026-12-12T13:00:00.000Z", { status: "failed",
      reason: expect.stringMatching(/removed this recipe/i) }], [null, DONE]] as const) {
      await resetAll(); await apply(recipeAct); const [rOp] = await opsOf("recipes");
      await deleteOp(h, rOp.op_id); server.recipes.set(rOp.entity_id, { rev: 4, deleted_at: del });
      await fresh(); expect([await apply(recipeAct), await opsOf("recipes"), await listRecipes()]).toEqual([exp, [], []]);
    }
    await resetAll(); server.unreadable = true;
    await expectFail(recipeAct, /could not check.*try again/i);
    expect([await listRecipes(), await opsOf("recipes")]).toEqual([[], []]);
    server.unreadable = false; expect([(await apply(recipeAct)).status, (await listRecipes()).length]).toEqual(["applied", 1]);
    await resetAll(); server.full = true; expect([(await apply(recipeAct)).status, await listRecipes()]).toEqual(["failed", []]);
    server.full = false; expect([(await apply(recipeAct)).status, (await opsOf("recipes")).length]).toEqual(["applied", 1]);
    const tapped = h; const other = await resetTestAccount(OTHER);
    await expect(saveRecipe({ name: "Bowl", servings: 1, items: [] }, { account: tapped })).rejects.toThrow();
    expect((await allOps(other)).filter((o) => o.entity === "recipes")).toEqual([]);

    await resetAll(); const held = await token(logAct); const id = posts[0].entry_id;
    await putRow(h, "log_entries", id, { ...only(), rev: 2, note: "half only" });
    await expect(undo("card-1", held)).rejects.toThrow(/changed this meal since/i);
    expect([await getRow(h, "log_entries", id), cards().length]).toEqual([expect.objectContaining({ rev: 2, deleted_at: null }), 1]);
    const rHeld = await token(recipeAct); const [row] = await listRecipes();
    await saveRecipe({ id: row.id, baseRev: 1, name: "My bowl", servings: 2, items: [] });
    await expect(undo("card-2", rHeld)).rejects.toThrow(/changed since/i);
    await undo("card-3", await token({ ...recipeAct, actionId: "card-3" }));
    expect((await listRecipes()).map((r) => r.name)).toEqual(["My bowl"]);
  });

  describe("offline meal Undo", () => {
    let offline: { mockRestore: () => void };
    beforeEach(() => { online = false; offline = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false); });
    afterEach(() => offline.mockRestore());

    it("keeps meal with queued note edit and deletes untouched meal", async () => {
      const held = await token(logAct); const [{ id }] = cards(); const [create] = await allOps(h);
      await deleteOp(h, create.op_id);
      await putRow(h, "log_entries", id, { ...create.payload, id, rev: 1, deleted_at: null,
        items: [{ id: REF_2, food_ref_id: REF, seq: 1, grams: 150, qty: 150, unit: "g", snapshot: {} }] });
      await saveExtraNote(DATE, id, "ate half");
      await expect(undo("card-1", held)).rejects.toThrow("You changed this meal since, so Undo left it alone.");
      expect([(await allOps(h)).map((o) => o.kind), cards()]).toEqual([["update"], [expect.objectContaining({ id, note: "ate half" })]]);
      await fresh(); await undo("card-1", await token(logAct));
      expect([(await allOps(h)).at(-1), cards()]).toEqual([expect.objectContaining({ kind: "delete", base_rev: 1 }), []]);
    });
  });

  it("enforces one content per card id, enriched retries, server Undo, and water idempotency/pending/retry", async () => {
    for (const other of [{ ...logAct, items: [item("White rice", REF_2)] } as CoachAction,
      { ...recipeAct, actionId: "card-1" } as CoachAction]) {
      await resetAll(); await apply(logAct); await expectFail(other, /card changed/i); clearKeys(true);
      expect([(await apply(other)).status, posts.length, await listRecipes(), cards().map((c) => c.name)])
        .toEqual(["failed", 1, [], ["Chicken and rice"]]);
    }
    await resetAll(); await apply(logAct);
    expect([(await apply({ ...logAct, flagged: ["Chicken breast"] })).status, posts.length]).toEqual(["applied", 1]);
    await resetAll(); writeReceipt(h, logAct, "failed");
    const stored = JSON.parse(JSON.stringify(logAct)) as { items: Row[] };
    stored.items = stored.items.map((l) => ({ ...l, sanity: { status: "ok", warnings: [] },
      typicalServing: { grams: 140, label: "1 piece" }, marks: [] }));
    const fromHist = toMessageView({ id: "m1", role: "assistant", content: "", seq: 2,
      created_at: "2026-12-12T12:00:00.000Z", tool_calls: { actions: [stored] } } as never).actions![0];
    expect(fromHist).toMatchObject({ items: [{ typicalServing: { grams: 140 } }, {}] });
    expect([(await apply(fromHist)).status, cards().length]).toEqual(["applied", 1]);

    await resetAll(); const first = await token(logAct); const id = posts[0].entry_id;
    server.undo = { id: "3f1b1a2c-0000-4000-8000-0000000000d1", actionId: "card-1", kind: "log_meal",
      threadId: null, messageId: null, createdAt: "2026-12-12T12:00:00.000Z",
      expiresAt: "2999-01-01T00:00:00.000Z", undoneAt: null, expired: false, serverUndoable: true,
      target: { date: DATE, entryId: id } };
    await undo("card-1", first);
    expect([cards(), await getRow(h, "log_entries", id)]).toEqual([[], undefined]);
    await expectFail(logAct, /undid this/i); expect([cards(), posts.length]).toEqual([[], 1]);

    const water: CoachAction = { kind: "log_water", actionId: "card-w", date: DATE, ml: 480, flagged: [] };
    const cups = async () => (await getWater(DATE, "rest")).cups;
    await resetAll(); expect([(await apply(water)).status, await cups()]).toEqual(["applied", 2]);
    clearKeys(true); expect([await apply(water), await cups()]).toEqual([DONE, 2]);
    const ids: string[] = [];
    for (let i = 0; i < 2; i += 1) { await fresh(); await apply(water); ids.push(...(await opsOf("water_log")).map((o) => o.op_id)); }
    expect([ids.length, ids[1]]).toEqual([2, ids[0]]);
    await resetAll(); writeReceipt(h, water, "pending");
    await expectFail(water, /may be saved already/i); expect(await cups()).toBe(0);
    await resetAll(); server.full = true; expect((await apply(water)).status).toBe("failed");
    server.full = false; expect([(await apply(water)).status, await cups()]).toEqual(["applied", 2]);
  });
});
