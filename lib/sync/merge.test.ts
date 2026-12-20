import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { carriedPlanDayStamps, joinNotes, MergeRefusedError, mergeEntity, mergeNoteFromBase,
  mergePlanDayFields, NEVER_MERGED, planDayStamps, rebaseOp } from "./merge";
import type { Entity, SyncOp } from "./types";
import { WATER_OP } from "@/tests/helpers/coloc-sync-harness";

const [OLD, MID, NEW] = ["10:00", "10:30", "11:00"].map((hm) => `2026-09-10T${hm}:00.000Z`);
type Rec = Record<string, unknown>;
const me = (e: Entity, l: Rec, s: Rec, lt = NEW, st = OLD) => mergeEntity(e, l, s, lt, st);
describe("mergeEntity — newer client_ts per field and deletes", () => {
  it.each<[string, Entity, Rec, Rec, string, string, Rec]>([
    ["takes newer value where both define a field", "plan_days", { local_date: "d", floor_day: true, rev: 3 },
      { local_date: "d", floor_day: false, rev: 4 }, NEW, OLD, { floor_day: true }],
    ["keeps a field the newer side never had", "plan_days", { local_date: "d", day_type_override: "rest" },
      { local_date: "d", floor_day: true }, OLD, NEW, { day_type_override: "rest", floor_day: true }],
    ["settles on the server's rev", "user_settings", { rev: 2 }, { rev: 7 }, NEW, OLD, { rev: 7 }],
    ["takes newer state for duplicate_groups", "duplicate_groups", { id: "a", state: "open" },
      { id: "a", state: "dismissed" }, OLD, NEW, { state: "dismissed" }],
    ["merges gut_log per field", "gut_log", { id: "a", state: "flare", note: "bad night" },
      { id: "a", state: "iffy" }, NEW, OLD, { state: "flare", note: "bad night" }],
    ["joins both gut_log notes, older first", "gut_log", { id: "a", state: "flare", note: "hurt on 9/12" },
      { id: "a", state: "iffy", note: "fine on 9/04" }, NEW, OLD, { state: "flare", note: "fine on 9/04\nhurt on 9/12" }],
    ["keeps a server tombstone", "user_foods", { id: "a", name: "oat milk", deleted_at: null },
      { id: "a", name: "oat milk", deleted_at: "2026-09-10T09:00:00.000Z" }, NEW, OLD,
      { deleted_at: "2026-09-10T09:00:00.000Z" }],
    ["keeps a local tombstone against a newer server edit", "user_foods", { id: "a", deleted_at: "2026-09-10T09:30:00.000Z" },
      { id: "a", name: "oats", deleted_at: null }, OLD, NEW, { deleted_at: "2026-09-10T09:30:00.000Z" }],
  ])("%s", (_n, e, l, s, lt, st, exp) => expect(me(e, l, s, lt, st)).toMatchObject(exp));
  it("merges plan eaten ticks per slot and lets server win ties", () => {
    const m = me("plan_days", { eaten_slots: { coffee: { eaten_at: "2026-09-10T09:00:00.000Z", changed_at: NEW },
      "meal-1": { eaten_at: "2026-09-10T12:00:00.000Z", changed_at: OLD } } },
    { eaten_slots: { coffee: { eaten_at: null, changed_at: NEW },
      "meal-2": { eaten_at: "2026-09-10T18:00:00.000Z", changed_at: OLD } } });
    expect(m.eaten_slots).toEqual({ coffee: { eaten_at: null, changed_at: NEW },
      "meal-1": { eaten_at: "2026-09-10T12:00:00.000Z", changed_at: OLD },
      "meal-2": { eaten_at: "2026-09-10T18:00:00.000Z", changed_at: OLD } });
  });
  it("keeps server recipe history across stale timestamps and releases its epoch", () => {
    const oldC = { eaten_at: NEW, changed_at: NEW, consumed: { title: "old" } };
    const active = { eaten_at: OLD, changed_at: OLD, consumed: { title: "current" },
      history_epoch: "11111111-1111-4111-8111-111111111111" };
    const undone = { eaten_at: null, changed_at: OLD, history_epoch: "22222222-2222-4222-8222-222222222222" };
    const ord = { eaten_at: NEW, changed_at: NEW, history_epoch: undone.history_epoch };
    const slot = (l: unknown, s: unknown) =>
      (me("plan_days", { eaten_slots: { "meal-3": l } }, { eaten_slots: { "meal-3": s } }).eaten_slots as Rec)["meal-3"];
    expect([slot(oldC, active), slot(oldC, undone), slot(ord, undone), slot(oldC, ord)]).toEqual([active, undone, ord, ord]);
  });
});
describe("joinNotes and mergeNoteFromBase", () => {
  it.each<[string, string | undefined, string | undefined, string, string, string | undefined]>([
    ["joins two different notes, older first", "late", "at the desk", NEW, OLD, "at the desk\nlate"],
    ["keeps one copy when both match", "ok", "ok", NEW, OLD, "ok"],
    ["returns the only side with a note", "bad night", undefined, NEW, OLD, "bad night"],
    ["returns undefined when neither has a note", undefined, undefined, OLD, NEW, undefined],
    ["appends only newer side's missing lines", "fine 9/04\nbloated", "fine 9/04\nslept badly", NEW, OLD,
      "fine 9/04\nslept badly\nbloated"],
  ])("%s", (_n, a, b, ta, tb, exp) => {
    expect(joinNotes(a, b, ta, tb)).toBe(exp);
    if (a !== b && !a?.includes("\n")) expect(joinNotes(b, a, tb, ta)).toBe(exp);
  });
  it("keeps a rebased note that already carries the server's text", () => {
    const f = joinNotes("hurt on 9/12", "fine 9/04", NEW, OLD);
    expect([f, joinNotes(f, "fine 9/04", NEW, OLD), joinNotes("fine 9/04", f, OLD, NEW)]).toEqual(["fine 9/04\nhurt on 9/12", f, f]);
  });
  it("is stable however many times the same pair conflicts", () => {
    let n = joinNotes("felt fine", "a bit heavy", NEW, OLD); for (let i = 0; i < 5; i += 1) n = joinNotes(n, "a bit heavy", NEW, OLD);
    expect(n).toBe("a bit heavy\nfelt fine");
  });
  it("stays idempotent on a replayed user_food_prefs conflict", () => {
    const once = me("user_food_prefs", { food_ref_id: "f1", note: "hurt on 9/12" }, { food_ref_id: "f1", note: "fine 9/04", rev: 5 });
    expect(me("user_food_prefs", { food_ref_id: "f1", note: once.note },
      { food_ref_id: "f1", note: "fine 9/04", rev: 6 }).note).toBe("fine 9/04\nhurt on 9/12");
  });
  it.each<[string, string | null, string | null, string | null, string | undefined]>([
    ["takes rewrite when remote left note alone", "felt fine", "felt fine, then good", "felt fine", "felt fine, then good"],
    ["takes clear when remote left note alone", "felt fine", null, "felt fine", undefined],
    ["takes remote note when local left it alone", "felt fine", "felt fine", "felt worse", "felt worse"],
    ["joins both when both changed it, older first", null, "felt fine", "a bit heavy", "a bit heavy\nfelt fine"],
    ["treats surrounding whitespace as no change", "ok", "ok now", " ok ", "ok now"],
  ])("%s", (_n, b, l, r, exp) => {
    expect(mergeNoteFromBase(b, l, r, NEW, OLD)).toBe(exp);
    if (b === "felt fine" && l === "felt fine") expect(mergeNoteFromBase(null, null, "after the gym", NEW, OLD)).toBe("after the gym");
  });
});
describe("mergePlanDayFields", () => {
  it.each([
    ["keeps remote value for field local left unchanged",
      { floor_day: false }, { floor_day: false }, { floor_day: true }, NEW, OLD, { floor_day: true }],
    ["keeps local value for field remote left unchanged",
      { floor_day: true }, { floor_day: false }, { floor_day: false }, OLD, NEW, { floor_day: true }],
    ["merges swaps and item overrides per slot",
      { swaps: { "meal-1": "oats" }, item_overrides: { "meal-1": { title: "Oats" } } }, { swaps: {}, item_overrides: {} },
      { swaps: { "meal-2": "eggs" }, item_overrides: { "meal-3": { title: "Pad thai" } } }, OLD, NEW,
      { swaps: { "meal-1": "oats", "meal-2": "eggs" },
        item_overrides: { "meal-1": { title: "Oats" }, "meal-3": { title: "Pad thai" } } }],
    ["keeps a removed slot unless remote changed it too", { swaps: {} }, { swaps: { "meal-1": "oats" } },
      { swaps: { "meal-1": "oats", "meal-2": "eggs" } }, OLD, NEW, { swaps: { "meal-2": "eggs" } }],
    ["gives a conflicting slot to the newer side and keeps both notes",
      { swaps: { "meal-1": "oats" }, slot_notes: { "meal-1": "ate half" } }, { swaps: {}, slot_notes: {} },
      { swaps: { "meal-1": "eggs" }, slot_notes: { "meal-1": "no rice" } }, NEW, OLD,
      { swaps: { "meal-1": "oats" }, slot_notes: { "meal-1": "no rice\nate half" } }],
    ["reads an override the server re-ordered as unchanged",
      { item_overrides: { "meal-1": { baseMealId: null, title: "Chili", components: [] } } },
      { item_overrides: { "meal-1": { title: "Chili", components: [], baseMealId: null } } },
      { item_overrides: {} }, NEW, OLD, { item_overrides: {} }],
  ])("%s", (_n, l, b, r, lt, st, exp) => {
    expect(mergePlanDayFields(l, b, r, lt, st)).toEqual(exp);
    const ls = (l as { swaps?: Record<string, string> }).swaps;
    const rs = (r as { swaps?: Record<string, string> }).swaps;
    if (ls && Object.keys(ls).length === 0 && "meal-2" in (rs ?? {})) {
      expect(mergePlanDayFields({ swaps: {} }, { swaps: { "meal-1": "oats" } }, { swaps: { "meal-1": "toast" } }, OLD, NEW))
        .toEqual({ swaps: { "meal-1": "toast" } });
    }
  });
  it("gives each field and slot its own stamp from the ops that changed it", () => {
    const stamps = planDayStamps([{ payload: { swaps: { "meal-1": "oats" } }, base_fields: { swaps: {} }, client_ts: OLD },
      { payload: { floor_day: true }, base_fields: { floor_day: false }, client_ts: NEW }]);
    expect([stamps("swaps", "meal-1"), stamps("floor_day")]).toEqual([OLD, NEW]);
    expect(mergePlanDayFields({ swaps: { "meal-1": "oats" }, floor_day: true },
      { swaps: {}, floor_day: false }, { swaps: { "meal-1": "eggs" }, floor_day: false }, stamps, MID))
      .toEqual({ swaps: { "meal-1": "eggs" }, floor_day: true });
  });
  it("keeps an edit's own stamp through a rebase", () => {
    const first = { swaps: {}, floor_day: true };
    const stamps = planDayStamps([{ payload: { swaps: { "meal-1": "oats" } }, base_fields: { swaps: {} }, client_ts: OLD }]);
    const merged = mergePlanDayFields({ swaps: { "meal-1": "oats" } }, { swaps: {} }, first, stamps, OLD);
    const rebased = { payload: merged, base_fields: { swaps: {} }, client_ts: "2026-09-10T12:00:00.000Z",
      field_stamps: carriedPlanDayStamps(merged, first, stamps) };
    expect(mergePlanDayFields(rebased.payload, rebased.base_fields,
      { swaps: { "meal-1": "eggs" }, floor_day: true }, planDayStamps([rebased]), MID)).toEqual({ swaps: { "meal-1": "eggs" } });
  });
});
describe("mergeEntity — never merged, log_entries, prefs, water, phase 3, rebaseOp", () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date("2026-09-10T12:00:00.000Z") }));
  afterEach(() => vi.useRealTimers());
  const localR = { id: "r1", name: "Rice tray v2", servings: 4, items: [{ seq: 1, food_ref_id: "f1", grams: 400 }] };
  const serverR = { id: "r1", name: "Rice tray", servings: 3, rev: 7, items: [{ seq: 1, food_ref_id: "f1", grams: 300 }] };
  const [R10, R11, R12] = ["10:00", "11:00", "12:00"].map((hm) => `2026-09-19T${hm}:00.000Z`);
  it("lists target_profiles and refuses to merge it", () => {
    expect(NEVER_MERGED.has("target_profiles")).toBe(true);
    expect(() => me("target_profiles" as never, {}, {}, OLD, NEW)).toThrow(MergeRefusedError);
  });
  it.each<[string, Entity, Rec, Rec, string, string, Rec]>([
    ["keeps both log_entries notes and takes newer slot", "log_entries", { id: "e1", slot: "meal-2", note: "late", items: [] },
      { id: "e1", slot: "meal-1", note: "at the desk", items: [] }, NEW, OLD, { note: "at the desk\nlate", slot: "meal-2" }],
    ["keeps one copy when log_entries notes match", "log_entries", { id: "e1", note: "ok", items: [] },
      { id: "e1", note: "ok", items: [] }, NEW, OLD, { note: "ok" }],
    ["merges log_entries items by id", "log_entries",
      { id: "e1", items: [{ id: "i1", seq: 1, grams: 120 }, { id: "i2", seq: 2, grams: 30 }] },
      { id: "e1", items: [{ id: "i1", seq: 1, grams: 100 }, { id: "i3", seq: 3, grams: 10 }] }, NEW, OLD,
      { items: [{ id: "i1", seq: 1, grams: 120 }, { id: "i2", seq: 2, grams: 30 }, { id: "i3", seq: 3, grams: 10 }] }],
    ["takes newer client_ts per field for log_items", "log_items", { id: "i1", grams: 120 },
      { id: "i1", grams: 100 }, OLD, NEW, { grams: 100 }],
    ["takes newer status/role for prefs and keeps both notes", "user_food_prefs",
      { food_ref_id: "f1", status: "avoid", role: "carb", note: "hurt on 9/12" },
      { food_ref_id: "f1", status: "eats", role: "protein", note: "fine on 9/04" }, NEW, OLD,
      { status: "avoid", role: "carb", note: "fine on 9/04\nhurt on 9/12" }],
    ["never field-merges a recipe: local wins on server rev", "recipes", localR, serverR, R10, R11,
      { name: "Rice tray v2", servings: 4, items: localR.items, rev: 7 }],
    ["keeps a recipe tombstone from either side", "recipes", localR,
      { ...serverR, deleted_at: "2026-09-19T09:00:00.000Z" }, R10, R11, { deleted_at: "2026-09-19T09:00:00.000Z" }],
  ])("%s", (_n, e, l, s, lt, st, exp) => expect(me(e, l, s, lt, st)).toMatchObject(exp));
  it("takes larger cups whichever side is newer", () => {
    expect([me("water_log", { local_date: "d", cups: 5 }, { local_date: "d", cups: 7 }).cups,
      me("water_log", { local_date: "d", cups: 8 }, { local_date: "d", cups: 2 }, OLD, NEW).cups]).toEqual([7, 8]);
  });
  it("settles a favorite's sort on the newer client_ts", () => {
    const [mine, theirs] = [{ food_ref_id: "f1", sort: 9 }, { food_ref_id: "f1", sort: 2, rev: 3 }];
    expect([me("favorites_foods", mine, theirs, R12, R11), me("favorites_foods", mine, theirs, R10, R11).sort])
      .toEqual([expect.objectContaining({ sort: 9, rev: 3 }), 2]);
  });
  const op: SyncOp = { ...WATER_OP, base_rev: 3, payload: { cups: 5 }, client_ts: OLD };
  it("rebases onto current rev with fresh id and stamp", () => {
    const next = rebaseOp(op, { local_date: "2026-09-11", cups: 7, rev: 9 }, 9);
    expect(next).toMatchObject({ base_rev: 9, payload: { local_date: "2026-09-11", cups: 7, rev: 9 },
      client_ts: "2026-09-10T12:00:00.000Z", entity_id: "2026-09-11" });
    expect([next.op_id !== op.op_id, /^[0-9a-f-]{36}$/.test(next.op_id)]).toEqual([true, true]);
  });
  it("turns a rejected create into an update", () =>
    expect(rebaseOp({ ...op, kind: "create", base_rev: null }, { cups: 7 }, 1).kind).toBe("update"));
  it("refuses a merged payload that is not an object", () => { expect(() => rebaseOp(op, null, 9)).toThrow(/payload/); });
});
