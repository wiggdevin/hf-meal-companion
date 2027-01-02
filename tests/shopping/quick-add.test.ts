import { baseFoodName } from "@/lib/foods/base-name";
// Quick-add, list text round-trip, preservation, current period, focus rules, and preview contracts.
import { describe, expect, it } from "vitest";
import { rowMeta } from "@/components/ShoppingRow";
import { realCalendarDate } from "@/lib/shopping/contracts";
import { compareLists, currentShoppingPeriod } from "@/lib/shopping/current";
import { coverageOf, defaultFocusEnd, endOfLocalDay, FOCUS_DEFAULT_DAYS, FOCUS_MAX_DAYS, focusKeysFrom,
  focusRankingOn, isUsedLine, lineActiveOn, lineBoxEnd, maxFocusEnd, pantryActiveOn, pantryAmountCounts,
  shoppingFocusActive } from "@/lib/shopping/focus";
import { preserveEditedLines } from "@/lib/shopping/preserve";
import { recipePreviewBody, shoppingPreviewBody } from "@/lib/shopping/preview-contract";
import { boughtName, listAsText, parseListText, parseQuickAdd, planQuickAdd, quickAddParts, withoutAmount } from "@/lib/shopping/quick-add";
import { shopLine } from "./_s2_plan";

const list = (id: string, startDate: string, endDate: string, updatedAt?: string) => ({ id, startDate, endDate, updatedAt });
const core = (name: string, over = {}) => shopLine({ name, origin: "plan", category: "core", ...over });
const draft = { startDate: "2026-10-01", endDate: "2026-10-07", timezone: "America/Denver",
  people: 1, mealCoverage: ["dinner"], mode: "balanced", effort: "standard",
  maxActiveMinutes: null, variety: "balanced", budgetAmount: null, currency: null, locale: null, lockMode: "none" };

describe("quick-add, list text, preservation, current period, contracts, and focus rules", () => {
  it("parses quick-add, boughtName, and flat/store-grouped list text round-trip (JD-011)", () => {
    const rows = ["☐ broccoli — raw weight unknown", "☐ Rice, white, cooked — 360 g (2 × 180 g pack)",
      "☑ Tofu (Off your rules: Tofu has soy, which your rules exclude.)"];
    const names = ["broccoli", "Rice, white, cooked", "Tofu"];
    const { items, rest } = planQuickAdd(Array.from({ length: 22 }, (_, i) => `☐ Rice, kind ${i}`).join("\n"));
    expect([parseQuickAdd("2 avocados, eggs; oat milk\nmac and cheese"), parseQuickAdd(" eggs ,, Eggs , ,bread "),
      parseQuickAdd("eggs, milk", [shopLine({ name: "Eggs" })]),
      parseQuickAdd(Array.from({ length: 30 }, (_, i) => `item ${i}`).join(",")).length,
      parseQuickAdd("x".repeat(200))[0].length, ...["\n", " ", ""].map((s) => parseQuickAdd(rows.join(s))),
      parseQuickAdd("broccoli — raw weight unknown, eggs"), parseQuickAdd(rows.join("\n"), [shopLine({ name: "Broccoli" })]),
      items.length, quickAddParts(rest).map((p) => p.name),
      ["Sirloin steak, cooked", "Canned salmon, drained", "Banana, medium", "Fat, beef tallow",
        "Avocado, Hass, peeled, raw", "Sweet potato, peeled & cooked"].map(boughtName)])
      .toEqual([["2 avocados", "eggs", "oat milk", "mac and cheese"], ["eggs", "bread"], ["milk"], 20, 160,
        names, names, names, ["broccoli", "eggs"], names.slice(1), 20, ["Rice, kind 20", "Rice, kind 21"],
        ["Sirloin steak", "Canned salmon", "Banana", "Fat, beef tallow", "Avocado, Hass", "Sweet potato"]]);
    expect(listAsText("Shopping 2 Oct – 8 Oct", [core("Rice", { buyGrams: 400 }),
      shopLine({ name: "Eggs", checked: true }), shopLine({ name: "Oat milk" })]))
      .toBe("Shopping 2 Oct – 8 Oct\n\n☐ Rice — 400 g\n☐ Oat milk\n\nIn cart\n☑ Eggs");
    const text = listAsText("Week 1", [core("Chickpeas", { buyGrams: 1000, packageGrams: 500, storePlaceId: "s-harbor" }),
      core("Olive oil", { buyGrams: 500, checked: true, storePlaceId: "s-harbor" }),
      core("Carrots", { buyGrams: 250, storePlaceId: "s-cedar" }), shopLine({ name: "Dish soap" })],
    { stores: [{ placeId: "s-harbor", name: "Harbor Market" }, { placeId: "s-cedar", name: "Cedar Grocer" }] });
    expect(text).toBe(["Week 1", "", "Cedar Grocer", "☐ Carrots — 250 g", "", "Harbor Market",
      "☐ Chickpeas — 1000 g (2 × 500 g packs)", "☑ Olive oil — 500 g", "", "No store", "☐ Dish soap"].join("\n"));
    expect(parseListText(text)).toEqual({ title: "Week 1", items: [
      { name: "Carrots", checked: false, grams: 250, unit: "g", packs: null, packageGrams: null, store: "Cedar Grocer" },
      { name: "Chickpeas", checked: false, grams: 1000, unit: "g", packs: 2, packageGrams: 500, store: "Harbor Market" },
      { name: "Olive oil", checked: true, grams: 500, unit: "g", packs: null, packageGrams: null, store: "Harbor Market" },
      { name: "Dish soap", checked: false, grams: null, unit: null, packs: null, packageGrams: null, store: null }] });
    const rawLines = [shopLine({ name: "Chickpeas", buyGrams: 500, storePlaceId: "ChIJ-raw-place-id" }), shopLine({ name: "Dish soap" })];
    const grouped = listAsText("Week 1", rawLines, { stores: [{ placeId: "s-other", name: "Other" }] });
    expect([listAsText("Week 1", rawLines), listAsText("Week 1", rawLines, { stores: [] }), grouped.includes("ChIJ"), grouped])
      .toEqual(["Week 1\n\n☐ Chickpeas — 500 g\n☐ Dish soap", "Week 1\n\n☐ Chickpeas — 500 g\n☐ Dish soap",
        false, "Week 1\n\nNo store\n☐ Chickpeas — 500 g\n☐ Dish soap"]);
  });

  it("the row and the shared text show what is left to buy when the pantry covers a part", () => {
    const rice = shopLine({ name: "Rice", origin: "plan", needGrams: 800, confirmedStockGrams: 300, purchaseConversionStatus: "known" });
    const said = (line: typeof rice) => [rowMeta(line), rowMeta(line, false), listAsText("Week", [line]).split("\n").at(-1)];
    expect(said(rice)).toEqual(["500 g", "1.2 lb", "☐ Rice — 500 g"]);
    expect(said({ ...rice, buyGrams: 1000 })).toEqual(["1 kg", "2.3 lb", "☐ Rice — 1000 g"]);
    expect(said({ ...rice, confirmedStockGrams: null })).toEqual(["800 g", "1.8 lb", "☐ Rice — 800 g"]);
    expect(said({ ...rice, needGrams: null })).toEqual([null, null, "☐ Rice"]);
  });
  it("preserves edits, picks current period, and validates preview contracts and dates", () => {
    const old = [core("bought", { checked: true }), core("pinned", { pinned: true }),
      core("noted", { note: "Look for large tins" }), core("plain")];
    const removed = preserveEditedLines(old, []);
    const [same, manual] = [core("same", { checked: true, note: "Keep" }), shopLine({ name: "soap" })];
    expect([removed.retained.map((r) => r.id), removed.lines.every((r) => r.retained), "retained" in old[0],
      preserveEditedLines([same], [same, manual])])
      .toEqual([["bought", "pinned", "noted"], true, false, { retained: [], lines: [same, manual] }]);
    const lists = [list("wide", "2026-10-01", "2026-10-31", "2026-10-02T00:00:00Z"),
      list("week-old", "2026-10-15", "2026-10-21", "2026-10-15T00:00:00Z"),
      list("week-new", "2026-10-15", "2026-10-21", "2026-10-16T00:00:00Z"),
      list("future", "2026-10-25", "2026-10-31", "2026-10-20T00:00:00Z")];
    expect([currentShoppingPeriod(lists, "2026-10-19")?.id,
      currentShoppingPeriod([list("past", "2026-09-01", "2026-09-07")], "2026-10-19"),
      currentShoppingPeriod([], "2026-10-19"),
      // Somebody who shops from another list does not land on an own one by themselves.
      currentShoppingPeriod([{ ...lists[2], shared: "aside" as const }], "2026-10-19"),
      compareLists(list("a", "2026-10-15", "2026-10-21"), list("b", "2026-10-15", "2026-10-21", "2026-10-16T00:00:00Z"))])
      .toEqual(["week-new", null, null, null, 1]);
    const periodId = "550e8400-e29b-41d4-a716-446655440000";
    expect([{ date: "2026-02-30", slotId: "meal-1" }, { date: "2026-10-01", slotId: "pouches-pre" },
      { date: "2026-10-01", slotId: "meal-1", servingFraction: 2.1 }].map((b) => recipePreviewBody.safeParse(b).success))
      .toEqual([false, false, false]);
    expect([{ draft, basket: [] }, { periodId, expectedRevision: 2, draft, basket: [] },
      { draft: { ...draft, endDate: "2026-11-07" }, basket: [] }, { draft: { ...draft, timezone: "not/a-zone" }, basket: [] },
      { periodId, draft, basket: [] },
      { draft, basket: Array(101).fill({ foodRefId: periodId, catalogFoodRevisionId: null, purchaseState: "raw", variantKey: "raw" }) },
      { draft, basket: [{ foodRefId: null, foodDbId: null, catalogFoodRevisionId: null, purchaseState: "raw", variantKey: "raw" }] }]
      .map((b) => shoppingPreviewBody.safeParse(b).success)).toEqual([true, true, false, false, false, false, false]);
    expect([realCalendarDate("2026-02-30"), realCalendarDate("2026-09-27")]).toEqual([false, true]);
  });

  it("enforces shopping focus time boxes, pantry/window rules, coverage, zones, and ranking (W11)", () => {
    const p = { startDate: "2026-10-01", endDate: "2026-10-05" };
    const [checked, uncheckedPlan, uncheckedManual] = [{ checked: true, origin: "manual" as const },
      { checked: false, origin: "plan" as const }, { checked: false, origin: "manual" as const }];
    const [now, start, at] = [new Date("2026-10-05T12:00:00.000Z"), new Date("2026-10-05T00:00:00.000Z"), "2026-10-02T15:00:00.000Z"];
    expect([isUsedLine({ checked: true, origin: "plan" }), isUsedLine(uncheckedManual), isUsedLine(uncheckedPlan),
      lineBoxEnd(p), lineBoxEnd({ startDate: "2026-10-01", endDate: "2026-10-25" }),
      ...["2026-09-30", "2026-10-01", "2026-10-08", "2026-10-09"].map((d) => lineActiveOn(checked, p, d)),
      ...["2026-10-01", "2026-10-09"].map((d) => lineActiveOn(uncheckedManual, p, d)),
      ...["2026-09-30", "2026-10-01", "2026-10-05", "2026-10-08", "2026-10-09"].map((d) => lineActiveOn(uncheckedPlan, p, d)),
      ...["2026-09-30", "2026-10-01", "2026-10-15", "2026-10-16"]
        .map((d) => pantryActiveOn({ confirmedAt: "2026-10-01T09:00:00.000Z" }, d)),
      ...[null, undefined, "not a date", "2026-10-05T11:59:59.999Z", "2026-10-05T12:00:00.001Z",
        "2026-12-01T00:00:00.000Z"].map((u) => shoppingFocusActive(u, now)),
      defaultFocusEnd(start, "2026-10-12"), defaultFocusEnd(start, null), maxFocusEnd(start),
      isUsedLine(uncheckedPlan, true), lineActiveOn(uncheckedPlan, p, "2026-10-03", true),
      lineActiveOn(uncheckedPlan, p, "2026-10-09", true), ...[0, "0", "0.0000", null, undefined, 0.5].map(pantryAmountCounts)])
      .toEqual([true, true, false, "2026-10-08", "2026-10-22", false, true, true, false, true, false,
        false, false, false, false, false, false, true, true, false, false, false, false, false, true, true,
        "2026-10-12T23:59:59.999Z", new Date(start.getTime() + FOCUS_DEFAULT_DAYS * 86_400_000).toISOString(),
        new Date(start.getTime() + FOCUS_MAX_DAYS * 86_400_000).toISOString(),
        true, true, false, false, false, false, true, true, true]);
    const used = new Set(["chicken breast", "rice"]);
    expect([coverageOf([{ key: "chicken breast", kcal: 300 }, { key: "broccoli", kcal: 100 }], used),
      coverageOf([{ key: "chicken breast", kcal: 250 }, { key: "rice", kcal: 250 }], used),
      coverageOf([{ key: "broccoli", kcal: 100 }], used), coverageOf([], used),
      coverageOf([{ key: "chicken breast", kcal: 0 }], used),
      focusKeysFrom({ periods: [], lines: [], checkedWindowLineIds: new Set(), zone: "UTC",
        pantry: [{ name: "Rice", confirmedAt: at, confirmedGrams: 0 },
          { name: "Oats", confirmedAt: at, confirmedGrams: null }, { name: "Beans", confirmedAt: at }] }),
      focusKeysFrom({ periods: [{ id: "p1", ...p }],
        lines: [{ id: "l1", periodId: "p1", name: "Chicken  Breast", checked: false, origin: "plan" },
          { id: "l2", periodId: "p1", name: "Rice", checked: false, origin: "plan" },
          { id: "l3", periodId: "gone", name: "Tofu", checked: true, origin: "manual" }],
        checkedWindowLineIds: new Set(["l1"]), pantry: [{ name: "Oats", confirmedAt: at }], zone: "UTC" })])
      .toEqual([0.75, 1, 0, 0, 0,
        [{ key: "beans", from: "2026-10-02", to: "2026-10-16" }, { key: "oats", from: "2026-10-02", to: "2026-10-16" }],
        [{ key: "chicken breast", from: "2026-10-01", to: "2026-10-08" }, { key: "oats", from: "2026-10-02", to: "2026-10-16" }]]);
    const [la, state, items] = [{ confirmedAt: "2026-10-02T03:00:00.000Z" },
      { until: "2026-10-10T23:59:59.999Z", keys: [{ key: "rice", from: "2026-10-01", to: "2026-10-08" }] },
      [{ key: "rice", kcal: 100 }]];
    expect([pantryActiveOn(la, "2026-10-01", "America/Los_Angeles"), pantryActiveOn(la, "2026-10-01", "UTC"),
      endOfLocalDay("2026-10-12", "America/Los_Angeles"), endOfLocalDay("2026-10-12", "Asia/Tokyo"),
      defaultFocusEnd(start, "2026-10-12", "America/Los_Angeles"), focusRankingOn(null, "2026-10-05", now, "UTC"),
      focusRankingOn({ until: null, keys: state.keys }, "2026-10-05", now, "UTC"),
      focusRankingOn({ ...state, until: "2026-10-05T11:00:00.000Z" }, "2026-10-05", now, "UTC"),
      focusRankingOn(state, "2026-10-11", now, "UTC"), focusRankingOn(state, "2026-10-08", now, "UTC")?.coverageOf(items),
      focusRankingOn(state, "2026-10-09", now, "UTC")?.coverageOf(items)])
      .toEqual([true, false, "2026-10-13T06:59:59.999Z", "2026-10-12T14:59:59.999Z", "2026-10-13T06:59:59.999Z",
        undefined, undefined, undefined, undefined, 1, 0]);
    expect(focusRankingOn(state, "2026-10-08", now, "UTC")?.id).not.toBe(focusRankingOn(state, "2026-10-09", now, "UTC")?.id);
  });
});

// Two items must never be read as one: an avoided food would then go unmarked. "8,100 g tofu" can be two items.
describe("a comma between digits", () => {
  it("always splits", () => {
    expect([parseQuickAdd("8,100 g tofu"), parseQuickAdd("eggs,100 g ham; milk")])
      .toEqual([["8", "100 g tofu"], ["eggs", "100 g ham", "milk"]]);
  });
});

describe("a focus started after the open list's last day", () => {
  it("lasts until the end of today where the person is, not until a time already gone", () => {
    const now = new Date("2026-12-28T02:00:00.000Z"); // The 28th, 11:00 in Tokyo.
    expect(defaultFocusEnd(now, "2026-12-27", "Asia/Tokyo")).toBe("2026-12-28T14:59:59.999Z");
    expect(defaultFocusEnd(now, "2026-12-27", "America/Los_Angeles")).toBe("2026-12-28T07:59:59.999Z");
  });
});

describe("an amount behind its food", () => {
  it("stays with the food, also when two foods have the same one", () => {
    expect(planQuickAdd("oats, 0.5 kg, rice, 0.5 kg; eggs, 12, bread, a loaf").items).toEqual(["oats 0.5 kg", "rice 0.5 kg", "eggs 12", "bread a loaf"]);
  });
  it("is taken off to compare two names", () => {
    expect(["2 lb chicken", "a dozen eggs", "eggs 12", "a bag of rice", "half an onion", "oats 1.5 kg", "2% milk", "Milk, whole", "7up"].map(withoutAmount))
      .toEqual(["chicken", "eggs", "eggs", "rice", "onion", "oats", "2% milk", "Milk, whole", "7up"]);
  });
  it("never takes a thing for an amount", () => {
    expect(quickAddParts("plates, cups, bags, 2% milk, 7 up, 1 onion").map((p) => p.name)).toEqual(["plates", "cups", "bags", "2% milk", "7 up", "1 onion"]);
    expect(quickAddParts("1 kg, rice").map((p) => p.name)).toEqual(["1 kg", "rice"]);
  });
});
describe("a number with a thousands comma", () => {
  it("stays in one item when the part after it could not be an item", () => {
    expect(quickAddParts("1,000 g rice, 12,050 ml water; 2 avocados,oat milk").map((p) => p.name))
      .toEqual(["1000 g rice", "12050 ml water", "2 avocados", "oat milk"]);
    expect(quickAddParts("eggs,000, vitamin D3,000 tablets").map((p) => p.name))
      .toEqual(["eggs", "000", "vitamin D3", "000 tablets"]);
    expect(quickAddParts("1,5 kg rice,0,5 l milk\n2 avocados,5 kg flour").map((p) => p.name)).toEqual(["1.5 kg rice", "0.5 l milk", "2 avocados", "5 kg flour"]);
    // Readers further down cut a name at its first comma, which would leave a food called "1".
    expect(["1,000 g rice", "1,000 g tofu"].map((t) => baseFoodName(quickAddParts(t)[0].name))).toEqual(["1000 g rice", "1000 g tofu"]);
    expect(boughtName("1,000 islands dressing, raw")).toBe("1,000 islands dressing");
  });
});
