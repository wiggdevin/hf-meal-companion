import { describe, expect, it } from "vitest";
import { issuesFrom, localDateFor, logCommitRequestSchema, opIdFor } from "./contract";
import { gramsForPortion, gramsFromUnit, isLogUnit, LOG_UNITS, parseGramsText, roundGrams } from "./grams";
import { logAgainRequest } from "./log-again";
import { projectPulledEntry } from "./pulled-entry";
import { entryMacros } from "@/lib/resolve";
import type { LoggedFood, StoredDay } from "@/lib/types";

const ENTRY_ID = "11111111-2222-4333-8444-555555555555";
const ITEM = { id: "3f1c5a2e-9b7d-4a61-8c2f-0d5e6a7b8c90", seq: 1,
  food_ref_id: "7a2b3c4d-5e6f-4708-9a1b-2c3d4e5f6071", qty: 1, unit: "g", grams: 140 };
const body = (over: Record<string, unknown> = {}) => ({
  entry_id: ENTRY_ID, eaten_at: "2026-09-18T02:30:00.000Z", tz: "America/Los_Angeles",
  local_date: "2026-09-17", slot: "meal-3", method: "search", items: [ITEM], ...over,
});
const ok = (over: Record<string, unknown> = {}) => logCommitRequestSchema.safeParse(body(over)).success;
const [D, AT] = ["2026-10-10", "2026-10-10T12:00:00.000Z"];
const SNAP = { energy_kcal: { amount: 200, unit: "kcal" }, protein: { amount: 20, unit: "g" },
  carbohydrate: { amount: 10, unit: "g" }, fat_total: { amount: 5, unit: "g" } };
const P_ITEM = { id: "i1", seq: 1, food_ref_id: "ref-1", grams: 150, qty: 150, unit: "g", snapshot: SNAP };
const row = (over: Record<string, unknown> = {}) => ({ id: "e1", local_date: D, eaten_at: AT, slot: "meal-2",
  title: "Tuna bowl", note: "from the tablet", rev: 2, deleted_at: null, items: [P_ITEM], ...over });
const card = (over: Partial<LoggedFood> = {}): LoggedFood => ({
  id: "e1", foodId: "meal", name: "My bowl", slot: "meal-2", portionLabel: "1 item", qty: 1, grams: 150,
  macros: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, rev: 1, at: AT,
  items: [{ id: "i1", seq: 1, food_ref_id: "ref-1", grams: 150, qty: 150, unit: "g", snapshot: {},
    foodId: "catalog:1", name: "Tuna", portionLabel: "150 g", macros: { kcal: 0, protein: 0, carbs: 0, fat: 0 } }], ...over,
});
const day = (date: string, extras: LoggedFood[]): StoredDay => ({ date, extras } as StoredDay);
const first = (days: Record<string, StoredDay>, over: Record<string, unknown> = {}) =>
  projectPulledEntry(days, "e1", row(over))[D]?.extras?.[0];
describe("log contract, grams, and pulled entries", () => {
  it.each([
    ["negative grams", { items: [{ ...ITEM, grams: -1 }] }, "items.0.grams", expect.stringContaining("greater than")],
    ["zero grams", { items: [{ ...ITEM, qty: 0, grams: 0 }] }, "items.0.grams", expect.stringContaining("greater than")],
    ["duplicate seq", { items: [ITEM, { ...ITEM, id: "9f1c5a2e-9b7d-4a61-8c2f-0d5e6a7b8c91" }] },
      "items", "seq must be unique within an entry"],
    ["mismatched local_date", { local_date: "2026-09-18" }, "local_date", "local_date does not match eaten_at in tz"],
    ["save_label_as_food with search", { method: "search", save_label_as_food: true },
      "save_label_as_food", "save_label_as_food needs method 'label'"],
  ])("rejects %s", (_n, over, path, message) => {
    const parsed = logCommitRequestSchema.safeParse(body(over));
    expect(parsed.success).toBe(false);
    expect(issuesFrom(parsed.error!)).toContainEqual({ path, message });
  });
  it.each([
    ["accepts well-formed create", () => expect(ok()).toBe(true)],
    ["requires draft_id for capture, not search", () => expect([ok({ method: "voice" }),
      ok({ method: "voice", draft_id: "22222222-3333-4444-8555-666666666666" }), ok({ method: "search" })]).toEqual([false, true, true])],
    ["rejects empty or >30 items", () => {
      const many = Array.from({ length: 31 }, (_, i) => ({
        ...ITEM, seq: i + 1, id: `1111111${i % 10}-2222-4333-8444-55555555555${i % 10}`,
      }));
      expect([ok({ items: [] }), ok({ items: many })]).toEqual([false, false]);
    }],
    ["rejects unknown slot", () => expect(ok({ slot: "brunch" })).toBe(false)],
    ["confidence optional in 0..1", () => {
      expect([ok({ items: [{ ...ITEM, confidence: 0.5 }] }), ok()]).toEqual([true, true]);
      const bad = logCommitRequestSchema.safeParse(body({ items: [{ ...ITEM, confidence: 1.5 }] }));
      expect(bad.success).toBe(false);
      expect(issuesFrom(bad.error!)).toContainEqual(expect.objectContaining({ path: "items.0.confidence" }));
    }],
    ["opIdFor stable v5 uuid", () => {
      const a = opIdFor(ENTRY_ID, undefined);
      expect(a).toBe(opIdFor(ENTRY_ID, undefined));
      expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }],
    ["opIdFor differs per base_rev", () => expect([opIdFor(ENTRY_ID, 1) !== opIdFor(ENTRY_ID, 2),
      opIdFor(ENTRY_ID, 1) === opIdFor(ENTRY_ID, 1)]).toEqual([true, true])],
    ["gramsForPortion scales to tenth", () => expect([[85, 2], [158, 0.5], [28.35, 1.5]]
      .map(([w, q]) => gramsForPortion({ gramWeight: w }, q))).toEqual([170, 79, 42.5])],
    ["gramsForPortion zero/negative qty", () => {
      expect(gramsForPortion({ gramWeight: 85 }, 0)).toBe(0);
      expect(() => gramsForPortion({ gramWeight: 85 }, -1)).toThrow(/qty/);
    }],
    ["gramsForPortion bad gramWeight", () => expect(() => gramsForPortion({ gramWeight: 0 }, 1)).toThrow(/gramWeight/)],
    ["gramsFromUnit g", () => expect(gramsFromUnit(140, "g")).toBe(140)],
    ["gramsFromUnit oz", () => expect([gramsFromUnit(1, "oz"), gramsFromUnit(6, "oz")]).toEqual([28.3, 170.1])],
    ["gramsFromUnit portion/each null", () => expect([gramsFromUnit(1, "portion"), gramsFromUnit(2, "each")]).toEqual([null, null])],
    ["gramsFromUnit negative throws", () => expect(() => gramsFromUnit(-1, "g")).toThrow(/qty/)],
    ["LOG_UNITS list", () => expect([LOG_UNITS, isLogUnit("cup"), isLogUnit("oz")])
      .toEqual([["g", "oz", "portion", "each"], false, true])],
    ["roundGrams never zeroes positive", () => expect([roundGrams(42.46), roundGrams(0.04), roundGrams(0),
      gramsForPortion({ gramWeight: 0.3 }, 0.1), gramsFromUnit(0.01, "g")]).toEqual([42.5, 0.1, 0, 0.1, 0.1])],
    ["pulled: delayed gram edit", () => {
      const orig = { [D]: day(D, [card()]) };
      const amt = { grams: 100, qty: 100, portionLabel: "100 g", macros: { kcal: 200 } };
      expect(first(orig, { items: [{ ...P_ITEM, grams: 100, qty: 100, was_edited: true }] }))
        .toMatchObject({ ...amt, items: [amt], note: "from the tablet" });
      expect(first(orig, { items: [{ ...P_ITEM, grams: 100, qty: 100, was_edited: false }] }), "an Undo on the other phone").toMatchObject(amt);
      expect(first(orig, { items: [{ ...P_ITEM, was_edited: false }] })?.portionLabel).toBe("1 item");
    }],
    ["pulled: new entry from snapshot", () => {
      const shown = first({});
      expect(shown).toMatchObject({ name: "Tuna bowl", note: "from the tablet", rev: 2 });
      expect(entryMacros(shown!)).toMatchObject({ kcal: 200, protein: 20, carbs: 10, fat: 5 });
    }],
    ["pulled: a new entry shows the row's weight, and no placeholder as its name", () => {
      const other = { ...P_ITEM, id: "i2", seq: 2, food_ref_id: "ref-2", grams: 50, qty: 50 };
      expect([first({}), first({}, { title: null, items: [P_ITEM, other] })].map((e) => [e?.name, e?.grams, e?.massUnknown]))
        .toEqual([["Tuna bowl", 150, undefined], ["Logged meal", 200, undefined]]);
      expect(first({ [D]: day(D, [card()]) }, { title: null, items: [P_ITEM, other] })).toMatchObject({ name: "Tuna", grams: 200 });
      expect(first({}, { items: [P_ITEM, { ...other, grams: null, qty: 1, unit: "each" }] })).toMatchObject({ grams: 150, massUnknown: true });
    }],
    ["pulled: Log again never sends a placeholder as the title", () => {
      const pulled = first({}, { title: null, items: [{ ...P_ITEM, food_ref_id: ITEM.food_ref_id }] })!, again = (name: string) => logAgainRequest({ ...pulled, name }, new Date(AT), "UTC");
      expect([again(pulled.name)?.req.title, again("Added on another device")?.req.title, again("Tuna bowl")?.req.title, again("Tuna bowl")?.card.grams])
        .toEqual([undefined, undefined, "Tuna bowl", 150]);
    }],
    ["pulled: a placeholder title an earlier version stored is replaced, and never sent", () => {
      const [known, unnamed] = [{ ...card().items![0], food_ref_id: ITEM.food_ref_id }, { ...card().items![0], food_ref_id: ITEM.food_ref_id, id: "i2", seq: 2, name: "Added on another device" }];
      const both = card({ name: "Added on another device & Added on anoth", items: [unnamed, { ...unnamed, id: "i1", seq: 1 }] });
      const cut = card({ name: "Grilled chicken breast & Added on anothe", items: [{ ...known, name: "Grilled chicken breast" }, unnamed] });
      const sent = [both, cut].map((e) => logAgainRequest(e, new Date(AT), "UTC")!.req);
      expect(sent.map((r) => [r.title, r.items.length])).toEqual([[undefined, 2], [undefined, 2]]);
      const line = { ...P_ITEM, food_ref_id: ITEM.food_ref_id }, rows = { title: null, items: [line, { ...line, id: "i2", seq: 2 }] };
      expect([both, cut].map((e) => first({ [D]: day(D, [e]) }, rows)?.name)).toEqual(["Logged meal", "Grilled chicken breast"]);
    }],
    ["pulled: skips thin rows", () => expect([projectPulledEntry({}, "e1", row({ items: [] })),
      projectPulledEntry({}, "e1", row({ items: [{ id: "i1" }] }))]).toEqual([{}, {}])],
    ["pulled: keeps partial-nutrition", () =>
      expect(first({}, { items: [{ ...P_ITEM, nutrition_partial: true }] })?.nutritionPartial).toBe(true)],
    ["pulled: updates card, keeps names", () => {
      const shown = first({ [D]: day(D, [card()]) });
      expect([shown?.rev, shown?.note, shown?.items?.[0]?.name]).toEqual([2, "from the tablet", "Tuna"]);
    }],
    ["pulled: moves entry across dates", () => {
      const days = projectPulledEntry({ "2026-10-09": day("2026-10-09", [card()]) }, "e1", row({ local_date: D }));
      expect([days["2026-10-09"]?.extras, days[D]?.extras?.map((e) => e.id)]).toEqual([[], ["e1"]]);
    }],
  ])("%s", (_n, fn) => fn());
  it.each([
    ["23:30 Los Angeles", "2026-09-18T06:30:00.000Z", "America/Los_Angeles", "2026-09-17"],
    ["DST change day", "2026-11-01T08:30:00.000Z", "America/Los_Angeles", "2026-11-01"],
    ["unknown zone", "2026-09-18T06:30:00.000Z", "Mars/Olympus", null],
  ])("localDateFor: %s", (_n, iso, tz, want) => expect(localDateFor(iso, tz)).toBe(want));
  it.each([["150", 150], ["150,5", 150.5], ["150.5", 150.5], ["150.", 150], [".5", 0.5], [" 80 ", 80], ["0", 0]])(
    "reads %s as %s", (text, g) => expect(parseGramsText(text)).toBe(g));
  it.each([[""], ["-"], ["."], [","], ["-5"], ["12a"], ["1,2,3"], ["1.2.3"], ["1e3"]])(
    "reads %s as null", (text) => expect(parseGramsText(text)).toBeNull());
  it.each([
    ["unversioned card vs mirror rev", { rev: undefined, note: "newer" }, { rev: 3 }, 5],
    ["never moves card backwards", { rev: 5, note: "newer here" }, { rev: 3 }, undefined],
    ["ignores deleted or dateless rows", {}, { deleted_at: `${D}T13:00:00Z` }, undefined],
  ])("pulled: %s", (_n, cardOver, rowOver, mirrorRev) => {
    const days = { [D]: day(D, [card(cardOver)]) };
    expect(projectPulledEntry(days, "e1", row(rowOver), mirrorRev)).toBe(days);
    if (_n === "ignores deleted or dateless rows") expect(projectPulledEntry(days, "e1", row({ local_date: null }))).toBe(days);
  });
});
