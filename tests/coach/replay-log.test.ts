// @vitest-environment jsdom
/**
 * JG-004: one action card, one entry. The log entry, its items and a saved recipe take their ids
 * from the account and the card's actionId, so a replay (the applied ring was evicted, this phone's
 * cache was cleared, or a second device) is the same write. And a replay never brings back, or
 * writes over, what the person did since.
 *
 * Real commit path, real IndexedDB (fake), and a small server that answers as `applyLogEntry` does:
 * a create it has seen is `ok` + `replayed` and writes nothing, also when the row was edited or
 * deleted since.
 */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STAMP } from "./fixtures/rules-stamp";
import type { CoachAction, GroundedActionItem } from "@/lib/coach/actions";
import type { AccountHandle } from "@/lib/device/account";
import type { LogCommitRequest } from "@/lib/log/contract";

type Row = Record<string, unknown>;
const server = vi.hoisted(() => ({
  entries: new Map<string, Record<string, unknown>>(),
  recipes: new Map<string, Record<string, unknown>>(),
  unreadable: false,
  /** The server's Undo record of one card, when it holds one. */
  undo: null as Record<string, unknown> | null,
  /** This phone's storage refuses every queued write (it is full). */
  full: false,
}));

vi.mock("@/lib/sync/idb", async (original) => {
  const real = await original<typeof import("@/lib/sync/idb")>();
  const unlessFull = <A extends unknown[], R>(write: (...args: A) => Promise<R>) => async (...args: A) => {
    if (server.full) throw new Error("QuotaExceededError");
    return write(...args);
  };
  return { ...real, appendOp: unlessFull(real.appendOp), appendOpWithRow: unlessFull(real.appendOpWithRow) };
});

vi.mock("@/lib/foods/world/rules-version-client", async () => (await import("./fixtures/rules-stamp")).unmovedRules);
vi.mock("@/lib/supabase/client", () => ({
  browserClient: () => ({
    auth: { getClaims: async () => ({ data: { claims: { sub: "user" } } }),
      getSession: async () => ({ data: { session: null } }) },
    from: (table: string) => ({ select: () => ({ eq: (_column: string, id: string) => ({
      maybeSingle: async () => (server.unreadable
        ? { data: null, error: { message: "down" } }
        : { data: (table === "recipes" ? server.recipes : server.entries).get(id) ?? null, error: null }),
    }) }) }),
  }),
}));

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

const DATE = "2026-12-12";
const REF = "aaaaaaaa-0000-4000-8000-000000000001";
const REF_2 = "aaaaaaaa-0000-4000-8000-000000000002";
const OTHER_USER = "22222222-2222-4222-8222-222222222222";

const item = (name: string, foodRefId: string): GroundedActionItem => ({
  name, foodRefId, grams: 150, catalogFoodRevisionId: 7, kcalPer100g: 100, proteinPer100g: 20,
  carbsPer100g: 5, fatPer100g: 2, verdict: "allowed",
});
const logAction: CoachAction = { kind: "log_meal", actionId: "card-1", date: DATE, slot: "snack",
  at: "12:30", title: "Chicken and rice", flagged: [],
  items: [item("Chicken breast", REF), item("White rice", REF_2)] };
const recipeAction: CoachAction = { kind: "save_recipe", actionId: "card-2", name: "Bowl", flagged: [],
  items: [item("Chicken breast", REF)] };

let posts: LogCommitRequest[];
let online: boolean;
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
  if (!held) {
    server.entries.set(req.entry_id, { id: req.entry_id, eaten_at: req.eaten_at, tz: req.tz,
      local_date: req.local_date, slot: req.slot, title: req.title ?? null, method: req.method,
      note: req.note ?? null, rev: 1, deleted_at: null,
      items: req.items.map((line) => ({ ...line, entry_id: req.entry_id,
        snapshot: { energy_kcal: 150, protein: 30, carbohydrate: 7.5, fat_total: 3 } })) });
  }
  const row = server.entries.get(req.entry_id)!;
  return Response.json({ status: "ok", entry_id: req.entry_id, rev: row.rev, items: row.items,
    totals: { local_date: DATE, nutrients: [], micro_coverage_pct: 0 },
    ...(held ? { replayed: true } : {}) });
}) as typeof fetch;

let h: AccountHandle;
const apply = (action: CoachAction, owner = TEST_USER) =>
  applyCoachAction(action, { owner, rules: STAMP, tz: "UTC", fetchImpl });
const cards = () => Object.values(loadStore().days).flatMap((day) => day.extras ?? []);
/** Another device, or this phone after its cache was cleared: no ring, no mirror, no Today. */
async function freshPhone(userId = TEST_USER): Promise<void> {
  h = await resetTestAccount(userId);
  (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  localStorage.clear();
  saveStore({ ...loadStore(), days: {} });
  resetLiveCommits();
}
/** This phone forgot the card (storage cleared), but still holds its rows. */
function evictRing(): void {
  for (const key of Object.keys(localStorage)) if (key.includes("coach-action")) localStorage.removeItem(key);
}
/** 50 newer cards pushed this one out of the ring: its Undo token is gone, its receipt is not. */
function evictToken(): void {
  for (const key of Object.keys(localStorage)) {
    if (key.includes("coach-action") && !key.endsWith(":receipt")) localStorage.removeItem(key);
  }
}
/** Already done, with no Undo: what is stored is not what this card wrote (JG-004). */
const DONE = { status: "applied", notices: ["This card was used before, and it was saved then. Nothing was changed now."] };
const only = (): Row => [...server.entries.values()][0];

beforeEach(async () => {
  server.entries.clear();
  server.recipes.clear();
  server.unreadable = false;
  server.undo = null;
  server.full = false;
  posts = [];
  online = true;
  vi.spyOn(console, "warn").mockImplementation(() => {});
  await freshPhone();
});

describe("log_meal replayed (JG-004)", () => {
  it("commits the same entry and item ids from a second device, and shows one card", async () => {
    expect((await apply(logAction)).status).toBe("applied");
    await freshPhone();
    expect((await apply(logAction)).status).toBe("applied");
    expect(posts).toHaveLength(2);
    expect(posts[1].entry_id).toBe(posts[0].entry_id);
    expect(posts[1].items.map((line) => line.id)).toEqual(posts[0].items.map((line) => line.id));
    expect(new Set(posts[0].items.map((line) => line.id)).size).toBe(2);
    expect(server.entries.size).toBe(1);
    expect(cards().map((card) => card.name)).toEqual(["Chicken and rice"]);
  });

  it("gives another account, and another card, its own entry", async () => {
    await apply(logAction);
    await apply({ ...logAction, actionId: "card-9" });
    await freshPhone(OTHER_USER);
    await apply(logAction, OTHER_USER);
    expect(new Set(posts.map((post) => post.entry_id)).size).toBe(3);
  });

  it("sends nothing and adds no second card when this phone already holds the entry", async () => {
    await apply(logAction);
    evictRing();
    const again = await apply(logAction);
    expect(again).toMatchObject({ status: "applied", token: { entryId: posts[0].entry_id, baseRev: 1 } });
    expect(posts).toHaveLength(1);
    expect(cards()).toHaveLength(1);
  });

  it("sends nothing new while the first write still waits offline", async () => {
    online = false;
    expect(await apply(logAction)).toMatchObject({ status: "applied", token: { baseRev: null } });
    evictRing();
    expect(await apply(logAction)).toEqual(DONE);
    expect((await allOps(h)).filter((op) => op.entity === "log_entries")).toHaveLength(1);
    expect(cards()).toHaveLength(1);
  });

  it("keeps an edit made on this phone: the replay does not write the first version over it", async () => {
    await apply(logAction);
    const id = posts[0].entry_id;
    await putRow(h, "log_entries", id, { ...only(), rev: 2, note: "half only" });
    evictRing();
    await apply(logAction);
    expect(await getRow(h, "log_entries", id)).toMatchObject({ rev: 2, note: "half only" });
  });

  it("shows the entry as it was edited elsewhere, not as the card proposed it", async () => {
    await apply(logAction);
    const row = only();
    const [first] = row.items as Row[];
    server.entries.set(String(row.id), { ...row, rev: 3, note: "half only", title: "Just chicken",
      eaten_at: "2026-12-12T18:00:00.000Z", items: [{ ...first, qty: 75, grams: 75 }] });
    await freshPhone();
    expect(await apply(logAction)).toEqual(DONE);
    expect(cards()).toHaveLength(1);
    expect(cards()[0]).toMatchObject({ name: "Just chicken", note: "half only", grams: 75,
      at: "2026-12-12T18:00:00.000Z" });
    expect(cards()[0].items).toHaveLength(1);
    expect(await getRow(h, "log_entries", String(row.id))).toMatchObject({ rev: 3, note: "half only" });
  });

  it("puts the entry on the day it was moved to", async () => {
    await apply(logAction);
    const row = only();
    server.entries.set(String(row.id), { ...row, rev: 2, local_date: "2026-12-11" });
    await freshPhone();
    expect(await apply(logAction)).toEqual(DONE);
    expect(loadStore().days[DATE]?.extras ?? []).toEqual([]);
    expect(loadStore().days["2026-12-11"]?.extras).toHaveLength(1);
  });
});

describe("log_meal replayed after the person removed the meal (JG-004)", () => {
  const REMOVED = { status: "failed", reason: expect.stringMatching(/removed this meal/i) };

  it("stays removed on this phone", async () => {
    await apply(logAction);
    const id = posts[0].entry_id;
    server.entries.set(id, { ...only(), rev: 2, deleted_at: "2026-12-12T13:00:00.000Z" });
    await forgetLoggedEntry(DATE, id, h);
    evictRing();
    expect(await apply(logAction)).toMatchObject(REMOVED);
    expect(cards()).toEqual([]);
    expect((await allOps(h)).filter((op) => op.kind === "create")).toEqual([]);
  });

  it("stays removed while an Undo made offline still waits to be sent", async () => {
    const first = await apply(logAction);
    if (first.status !== "applied" || first.token?.kind !== "log_meal") throw new Error("not applied");
    await undoLog(first.token);
    evictRing();
    expect(await apply(logAction)).toMatchObject(REMOVED);
    expect(cards()).toEqual([]);
    expect(posts).toHaveLength(1);
  });

  it("stays removed on a second device", async () => {
    await apply(logAction);
    server.entries.set(posts[0].entry_id, { ...only(), rev: 2, deleted_at: "2026-12-12T13:00:00.000Z" });
    await freshPhone();
    expect(await apply(logAction)).toMatchObject(REMOVED);
    expect(cards()).toEqual([]);
    expect(await getRow(h, "log_entries", posts[0].entry_id)).toBeUndefined();
  });

  it("claims nothing when the stored entry cannot be read, and a Retry then finds it removed", async () => {
    await apply(logAction);
    server.entries.set(posts[0].entry_id, { ...only(), rev: 2, deleted_at: "2026-12-12T13:00:00.000Z" });
    await freshPhone();
    server.unreadable = true;
    expect(await apply(logAction)).toMatchObject({ status: "failed", reason: expect.stringMatching(/try again/i) });
    expect(cards()).toEqual([]);
    server.unreadable = false;
    expect(await apply(logAction)).toMatchObject(REMOVED);
    expect(cards()).toEqual([]);
  });
});

describe("save_recipe replayed (JG-004)", () => {
  const recipeOps = async () => (await allOps(h)).filter((op) => op.entity === "recipes");

  it("queues the same recipe under the same op from a second device", async () => {
    await apply(recipeAction);
    const [first] = await recipeOps();
    await freshPhone();
    await apply(recipeAction);
    const [second] = await recipeOps();
    expect(second.entity_id).toBe(first.entity_id);
    expect(second.op_id).toBe(first.op_id);
    await freshPhone(OTHER_USER);
    await apply(recipeAction, OTHER_USER);
    expect((await recipeOps())[0].entity_id).not.toBe(first.entity_id);
  });

  it("keeps the edited recipe on this phone and writes nothing", async () => {
    await apply(recipeAction);
    const [op] = await recipeOps();
    await saveRecipe({ id: op.entity_id, baseRev: 1, name: "My bowl", servings: 2, items: [] });
    evictRing();
    expect(await apply(recipeAction)).toEqual(DONE);
    expect((await listRecipes()).map((row) => row.name)).toEqual(["My bowl"]);
    expect(await recipeOps()).toHaveLength(2);
  });

  it("does not bring back a recipe the person removed on this phone", async () => {
    await apply(recipeAction);
    await deleteRecipe((await listRecipes())[0]);
    evictRing();
    expect(await apply(recipeAction)).toMatchObject({ status: "failed",
      reason: expect.stringMatching(/removed this recipe/i) });
    expect(await listRecipes()).toEqual([]);
  });

  it.each([
    ["removed", "2026-12-12T13:00:00.000Z", { status: "failed", reason: expect.stringMatching(/removed this recipe/i) }],
    ["edited", null, DONE],
  ])("writes nothing over a recipe %s on another device", async (_name, deletedAt, expected) => {
    await apply(recipeAction);
    const [op] = await recipeOps();
    await deleteOp(h, op.op_id);
    server.recipes.set(op.entity_id, { rev: 4, deleted_at: deletedAt });
    await freshPhone();
    expect(await apply(recipeAction)).toEqual(expected);
    expect(await recipeOps()).toEqual([]);
    expect(await listRecipes()).toEqual([]);
  });

  it("saves nothing while the server cannot say if the recipe is there or was removed, then saves it once", async () => {
    server.unreadable = true;
    expect(await apply(recipeAction)).toMatchObject({ status: "failed",
      reason: expect.stringMatching(/could not check.*try again/i) });
    expect(await listRecipes()).toEqual([]);
    expect(await recipeOps()).toEqual([]);
    server.unreadable = false;
    expect((await apply(recipeAction)).status).toBe("applied");
    expect(await listRecipes()).toHaveLength(1);
  });

  it("leaves no recipe behind when its write fails, so a Retry saves it instead of calling it saved (review 9)", async () => {
    server.full = true;
    expect((await apply(recipeAction)).status).toBe("failed");
    expect(await listRecipes()).toEqual([]);
    server.full = false;
    expect((await apply(recipeAction)).status).toBe("applied");
    expect(await recipeOps()).toHaveLength(1);
  });

  it("keeps the recipe for the account that tapped, not the one that took over (review 6)", async () => {
    const tapped = h;
    const other = await resetTestAccount(OTHER_USER);
    await expect(saveRecipe({ name: "Bowl", servings: 1, items: [] }, { account: tapped })).rejects.toThrow();
    expect((await allOps(other)).filter((op) => op.entity === "recipes")).toEqual([]);
  });
});

describe("an Undo never takes back what the person did since (JG-004, review 10)", () => {
  const token = async (action: CoachAction) => {
    const result = await apply(action);
    if (result.status !== "applied" || !result.token) throw new Error("not applied");
    return result.token;
  };
  const undo = (id: string, held: Awaited<ReturnType<typeof token>>) =>
    undoCoachAction(id, held, { owner: TEST_USER, fetchImpl });

  it("leaves a logged meal that was edited", async () => {
    const held = await token(logAction);
    const id = posts[0].entry_id;
    await putRow(h, "log_entries", id, { ...only(), rev: 2, note: "half only" });
    await expect(undo("card-1", held)).rejects.toThrow(/changed this meal since/i);
    expect(await getRow(h, "log_entries", id)).toMatchObject({ rev: 2, deleted_at: null });
    expect(cards()).toHaveLength(1);
  });

  describe("a meal logged offline", () => {
    let offline: { mockRestore: () => void };
    beforeEach(() => { online = false; offline = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false); });
    afterEach(() => { offline.mockRestore(); });

    it("stays when its note was written since, also while that note waits to be sent", async () => {
      const held = await token(logAction);
      const [{ id }] = cards();
      // The queue sent the meal later; the phone then holds the server's first version of it.
      const [create] = await allOps(h);
      await deleteOp(h, create.op_id);
      await putRow(h, "log_entries", id, { ...create.payload, id, rev: 1, deleted_at: null,
        items: [{ id: REF_2, food_ref_id: REF, seq: 1, grams: 150, qty: 150, unit: "g", snapshot: {} }] });
      await saveExtraNote(DATE, id, "ate half");
      await expect(undo("card-1", held)).rejects.toThrow("You changed this meal since, so Undo left it alone.");
      expect((await allOps(h)).map((op) => op.kind)).toEqual(["update"]);
      expect(cards()).toMatchObject([{ id, note: "ate half" }]);
    });

    it("is taken back when nobody changed it", async () => {
      const held = await token(logAction);
      await undo("card-1", held);
      expect((await allOps(h)).at(-1)).toMatchObject({ kind: "delete", base_rev: 1 });
      expect(cards()).toEqual([]);
    });
  });

  it("leaves a recipe that was edited, and takes back one that was not", async () => {
    const held = await token(recipeAction);
    const [row] = await listRecipes();
    await saveRecipe({ id: row.id, baseRev: 1, name: "My bowl", servings: 2, items: [] });
    await expect(undo("card-2", held)).rejects.toThrow(/changed since/i);
    expect((await listRecipes()).map((recipe) => recipe.name)).toEqual(["My bowl"]);
    const second = await token({ ...recipeAction, actionId: "card-3" });
    await undo("card-3", second);
    expect((await listRecipes()).map((recipe) => recipe.name)).toEqual(["My bowl"]);
  });
});

describe("one card id is one content and one write (JG-004)", () => {
  const water: CoachAction = { kind: "log_water", actionId: "card-w", date: DATE, ml: 480, flagged: [] };
  const cups = async () => (await getWater(DATE, "rest")).cups;

  it.each([
    ["other foods", { ...logAction, items: [item("White rice", REF_2)] } as CoachAction],
    ["another kind", { ...recipeAction, actionId: "card-1" } as CoachAction],
  ])("refuses the same id with %s, before any write (review 13)", async (_name, other) => {
    await apply(logAction);
    expect(await apply(other)).toMatchObject({ status: "failed", reason: expect.stringMatching(/card changed/i) });
    evictToken();
    expect((await apply(other)).status).toBe("failed");
    expect(posts).toHaveLength(1);
    expect(await listRecipes()).toEqual([]);
    expect(cards().map((card) => card.name)).toEqual(["Chicken and rice"]);
  });

  it("takes the same content again when only the checks' verdicts differ", async () => {
    await apply(logAction);
    expect((await apply({ ...logAction, flagged: ["Chicken breast"] })).status).toBe("applied");
    expect(posts).toHaveLength(1);
  });

  it("takes a failed card again as history gives it back, with the checks the server added since", async () => {
    const { writeReceipt } = await import("@/lib/coach/action-receipt");
    writeReceipt(h, logAction, "failed");
    // lib/server/coach-sanity.ts writes these on the stored card after the answer was sent.
    const stored = JSON.parse(JSON.stringify(logAction)) as { items: Row[] };
    stored.items = stored.items.map((line) => ({ ...line, sanity: { status: "ok", warnings: [] },
      typicalServing: { grams: 140, label: "1 piece" }, marks: [] }));
    const fromHistory = toMessageView({ id: "m1", role: "assistant", content: "", seq: 2,
      created_at: "2026-12-12T12:00:00.000Z", tool_calls: { actions: [stored] } } as never).actions![0];
    expect(fromHistory).toMatchObject({ items: [{ typicalServing: { grams: 140 } }, {}] });

    expect(await apply(fromHistory)).toMatchObject({ status: "applied" });
    expect(cards()).toHaveLength(1);
  });

  it("a meal undone on the server stays undone here, whatever this phone's copy said (review 11)", async () => {
    const first = await apply(logAction);
    if (first.status !== "applied" || !first.token) throw new Error("not applied");
    const id = posts[0].entry_id;
    server.undo = { id: "3f1b1a2c-0000-4000-8000-0000000000d1", actionId: "card-1", kind: "log_meal",
      threadId: null, messageId: null, createdAt: "2026-12-12T12:00:00.000Z",
      expiresAt: "2999-01-01T00:00:00.000Z", undoneAt: null, expired: false, serverUndoable: true,
      target: { date: DATE, entryId: id } };
    await undoCoachAction("card-1", first.token, { owner: TEST_USER, fetchImpl });
    expect(cards()).toEqual([]);
    expect(await getRow(h, "log_entries", id)).toBeUndefined();
    expect(await apply(logAction)).toMatchObject({ status: "failed", reason: expect.stringMatching(/undid this/i) });
    expect(cards()).toEqual([]);
    expect(posts).toHaveLength(1);
  });

  it("adds the cups once, also after 50 newer cards (review 14)", async () => {
    expect((await apply(water)).status).toBe("applied");
    const after = await cups();
    expect(after).toBe(2);
    evictToken();
    expect(await apply(water)).toEqual(DONE);
    expect(await cups()).toBe(after);
  });

  it("sends the cups under one op id from a second device, so the server takes them once (review 14)", async () => {
    const ids: string[] = [];
    for (let phone = 0; phone < 2; phone += 1) {
      await freshPhone();
      await apply(water);
      ids.push(...(await allOps(h)).filter((op) => op.entity === "water_log").map((op) => op.op_id));
    }
    expect(ids).toHaveLength(2);
    expect(ids[1]).toBe(ids[0]);
  });

  it("does not add the cups again when the first run's end was never noted (the app closed)", async () => {
    const { writeReceipt } = await import("@/lib/coach/action-receipt");
    writeReceipt(h, water, "pending");
    expect(await apply(water)).toMatchObject({ status: "failed", reason: expect.stringMatching(/may be saved already/i) });
    expect(await cups()).toBe(0);
  });

  it("runs a failed card again", async () => {
    server.full = true;
    expect((await apply(water)).status).toBe("failed");
    server.full = false;
    expect((await apply(water)).status).toBe("applied");
    expect(await cups()).toBe(2);
  });
});
