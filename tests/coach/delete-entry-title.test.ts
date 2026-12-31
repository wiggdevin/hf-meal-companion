import { beforeEach, describe, expect, it, vi } from "vitest";
import { groundActions } from "@/lib/coach/ground";
import type { LogCommitRequest } from "@/lib/log/contract";
import { expectAppliedToken } from "@/tests/coach/_w4c1_helpers";
import { resetTestAccount } from "@/tests/helpers/account";
import { TEST_PROFILE as DEFAULT_PROFILE } from "@/tests/helpers/constraint-profile";

const ENTRY = "3f1b1a2c-0000-4000-8000-0000000000e1";
const ITEM = `${ENTRY}:1`;
const REF = "3f1b1a2c-0000-4000-8000-00000000003c";
const DATE = "2026-09-18";
const store: { days: Record<string, { date: string; extras: Record<string, unknown>[] }> } = { days: {} };
const commits: LogCommitRequest[] = [];
const idb = vi.hoisted(() => ({ rows: {} as Record<string, Record<string, unknown> | undefined>, ops: [] as unknown[] }));

vi.mock("@/lib/sync/idb", () => ({
  getRow: async (_h: unknown, entity: string, id: string) => idb.rows[`${entity}:${id}`],
  putRow: async () => undefined, deleteRow: async () => undefined,
  allOps: async () => idb.ops, closeAllAccountDbs: async () => undefined,
}));
vi.mock("@/lib/sync/outbox", () => ({ enqueue: async () => undefined, enqueueWithRow: async () => undefined }));
vi.mock("@/lib/store", () => ({ loadStore: () => store, getDay: (d: string) => store.days[d],
  addExtra: () => undefined, removeExtra: () => undefined, updateExtra: () => undefined }));
vi.mock("@/lib/log/delete-entry", () => ({ forgetLoggedEntry: async () => { store.days = {}; } }));
vi.mock("@/lib/log-commit-client", () => ({
  commitLogEntry: async (req: LogCommitRequest) => { commits.push(req); return { status: "queued" }; },
}));

const { applyDeleteEntry, undoDeleteEntry } = await import("@/lib/coach/apply-entries");
const nv = (amount: number, per_unit: number, unit = "g") => ({
  amount, per_unit, unit, basis: "per_unit", source: "user", source_version: "per_unit", revision_id: null,
});
const del = (what = "Eggs", tz = "UTC") =>
  applyDeleteEntry({ kind: "delete_entry", actionId: "a1", flagged: [], entryId: ENTRY, what }, { tz });
const seed = (over: Record<string, unknown> = {}, itemOver: Record<string, unknown> = {}) => {
  store.days = { [DATE]: { date: DATE, extras: [{ id: ENTRY, foodId: "eggs", name: "Post-gym lunch", qty: 1,
    grams: 100, portionLabel: "2 large", macros: { kcal: 143, protein: 12.6, carbs: 0.7, fat: 9.5 },
    at: `${DATE}T15:00:00.000Z`, ...over, items: [{ id: ITEM, seq: 1, food_ref_id: REF, grams: 100, qty: 2,
      unit: "large", food_revision_id: 9, snapshot: {}, foodId: "eggs", name: "Eggs", portionLabel: "2 large",
      macros: { kcal: 143, protein: 12.6, carbs: 0.7, fat: 9.5 }, ...itemOver }] }] } };
};
beforeEach(async () => { commits.length = 0; idb.ops = []; idb.rows = {}; seed(); await resetTestAccount(); });

describe("coach delete_entry Undo keeps title, amounts, slot, refs, and unknown-mass values", () => {
  it.each([
    ["mirror title & portion", { id: ENTRY, slot: "meal-2", title: "Post-gym lunch",
      items: [{ id: ITEM, portion_id: 41, was_edited: true }] }, [], "Post-gym lunch", "meal-2",
    { food_ref_id: REF, grams: 100, qty: 2, unit: "large", portion_id: 41, was_edited: true, food_revision_id: 9 }],
    ["queued create wins", { id: ENTRY, slot: "meal-2", title: "Post-gym lunch" },
      [{ entity: "log_entries", entity_id: ENTRY, kind: "create", seq: 3,
        payload: { slot: "meal-3", title: "Late lunch", items: [] } }], "Late lunch", "meal-3", {}],
    ["untitled stays null", { id: ENTRY, slot: "meal-2", title: null }, [], null, "meal-2", {}],
    ["missing row keeps card name", undefined, [], "Post-gym lunch", "snack", {}],
  ])("%s", async (_l, row, ops, title, slot, itemMatch) => {
    idb.rows[`log_entries:${ENTRY}`] = row; idb.ops = ops;
    await undoDeleteEntry(expectAppliedToken(await del("Post-gym lunch"), "delete_entry"));
    expect(commits[0]).toMatchObject({ title, slot });
    expect(commits[0].items[0]).toMatchObject(itemMatch);
  });

  it("puts one entry back when two phones undo it, and none while the first one is still there", async () => {
    const token = expectAppliedToken(await del(), "delete_entry"); await undoDeleteEntry(token); await undoDeleteEntry(JSON.parse(JSON.stringify(token)));
    const [first, second] = commits; expect([second.entry_id, second.items[0].id]).toEqual([first.entry_id, first.items[0].id]); expect(new Set([ENTRY, ITEM, undefined, first.entry_id, first.items[0].id]).size).toBe(5);
    seed(); expect(await undoDeleteEntry(token), "its deletion is not here yet").toEqual({ already: true });
    seed({ id: first.entry_id }); expect(await undoDeleteEntry(token), "it is back").toEqual({ already: true }); expect(commits).toHaveLength(2);
  });

  it("keeps unknown-mass per-unit numbers, reads wire slots/refs, and grounds knownEntries", async () => {
    idb.rows[`log_entries:${ENTRY}`] = { slot: "meal-2" };
    seed({ foodId: "pouch", name: "Pouch", qty: 2, grams: 0, massUnknown: true, portionLabel: "2 pouch" },
      { grams: null, qty: 0.25, unit: "pouch", food_revision_id: undefined, foodId: "pouch", name: "Pouch",
        snapshot: { protein: nv(0.25, 1.0001), energy_kcal: nv(18.25, 73, "kcal") } });
    const tok = expectAppliedToken(await del("Pouch"), "delete_entry");
    expect(tok.items).toEqual([{ foodRefId: REF, grams: null, name: "Pouch", revisionId: null,
      qty: 0.25, unit: "pouch", perUnit: { protein: 1.0001, energy_kcal: 73 } }]);
    await undoDeleteEntry(tok);
    expect(commits[0].items[0]).toMatchObject({ food_ref_id: REF, grams: null, qty: 0.25, unit: "pouch",
      food_revision_id: null, per_unit: { protein: 1.0001, energy_kcal: 73 } });

    for (const [row, ops, slot, tz] of [
      [{ id: ENTRY, slot: "meal-1", rev: 3 }, [], "meal-1", "America/Denver"],
      [undefined, [{ seq: 4, entity: "log_entries", entity_id: ENTRY, kind: "create", payload: { slot: "meal-3" },
        base_rev: null }], "meal-3", "UTC"],
      [undefined, [], "snack", "UTC"],
    ] as const) {
      seed({ slot: "meal-2" }, { grams: 150, qty: 150, unit: "g", food_revision_id: 77 }); idb.rows[`log_entries:${ENTRY}`] = row; idb.ops = [...ops];
      const t = expectAppliedToken(await del("Eggs at 09:00", tz), "delete_entry");
      expect(t).toMatchObject({ kind: "delete_entry", slot, eatenAt: `${DATE}T15:00:00.000Z`,
        items: [{ foodRefId: REF, grams: 150, revisionId: 77, name: "Eggs", qty: 150, unit: "g" }] });
    }
    const basePorts = { searchFoods: async () => [], newActionId: () => "a1" };
    expect((await groundActions("u1", [{ kind: "delete_entry", entryId: ENTRY }], DEFAULT_PROFILE,
      { ...basePorts, knownEntries: async () => new Map([[ENTRY, "Eggs at 09:00"]]) })).actions[0])
      .toMatchObject({ kind: "delete_entry", what: "Eggs at 09:00" });
    expect((await groundActions("u1", [{ kind: "delete_entry", entryId: ENTRY }], DEFAULT_PROFILE, basePorts))
      .clarifications[0]).toContain("could not check");
  });
});
