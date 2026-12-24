import { describe, expect, it } from "vitest";
import { AISLES, type Aisle } from "@/lib/foods/aisle";
import type { PriceBookQuote } from "@/lib/shopping/pricing";
import { extractGtins, indexRecall, matchRecalls, type RecallRecord } from "@/lib/shopping/recall-match";
import { evidenceKey, shoppingRuleMark, UNAVAILABLE_CONTEXT, withShoppingRuleMarks } from "@/lib/shopping/rule-marks";
import { compactRange, cycleOrder, listName, newListDates, newListProblem, progressLine, stepList } from "@/lib/shopping/saved-lists";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import { positiveNumber, priceDraft, quoteIsStale, shopWindow, unitFor } from "@/lib/shopping/shop-mode";
import type { IngredientIdentity, ShoppingLine, ShoppingPurchaseWindow } from "@/lib/shopping/types";
import { fullOrder, moveSection, noteSection, orderToSuggest, suggestionToOffer, SUGGEST_MIN_SECTIONS } from "@/lib/shopping/walk-order";
import sample from "../fixtures/recalls/synthetic-sample.json";
import { PB_REF, refId, RICE_REF, ruleCtx, ruleFacts, uuid } from "./_s3_routes";

const [pb, rc, B, U] = [refId(PB_REF), refId(RICE_REF), { verdict: "blocked" }, { verdict: "unknown" }];
const fdb = (foodDbId: string): IngredientIdentity => ({
  foodRefId: null, foodDbId, catalogFoodRevisionId: null, purchaseState: "as_purchased", variantKey: "default",
});
const rcOk = ruleFacts({ foodName: "Rice, white", allergenEvidence: { peanut: { level: "not_listed", labelComplete: true } } });
const pa = ruleCtx({ avoid_allergens: ["peanut"] }, {
  byIdentity: { [`ref:${PB_REF}`]: ruleFacts({ allergenTags: ["peanut"], foodName: "Peanut butter, smooth" }), [`ref:${RICE_REF}`]: rcOk },
});
const noEvPa = ruleCtx({ avoid_allergens: ["peanut"] }, { evidenceStatus: "unavailable" });
const noEv = ruleCtx({}, { evidenceStatus: "unavailable" });
const beans = ruleCtx({ banned_categories: ["beans"] });
const gAv = ruleCtx({}, { avoidNames: ["granola"] });
const rcR = ruleCtx({ avoid_allergens: ["peanut"] }, { byIdentity: { [`ref:${RICE_REF}`]: ruleFacts({ foodName: "Rice" }) } });
const pbAv = (foodName: string) =>
  ruleCtx({}, { avoidNames: ["peanut butter"], byIdentity: { [`ref:${PB_REF}`]: ruleFacts({ foodName }) } });
const refAv = ruleCtx({}, { avoidRefIds: [RICE_REF], byIdentity: { [`ref:${RICE_REF}`]: ruleFacts({ foodName: "Rice" }) } });
const pR = ruleCtx({ avoid_allergens: ["peanut"] });
const cil = ruleCtx({ custom_rules: [{ id: uuid("e1"), kind: "ingredient", text: "cilantro" }] });

describe("shopping rule marks (calc audit F4)", () => {
  it.each([
    ["Peanut butter", pb, pa, { verdict: "blocked", reason: "Peanut butter has peanut, which your rules exclude." }],
    ["Rice", rc, pa, null],
    ["Granola bar", refId(uuid("a3")), pa, { verdict: "unknown", reason: "We couldn't check Granola bar against your food rules." }],
    ["peanut butter", null, pa, B], ["paper towels", null, pa, null], ["granola", null, pa, null],
    ["Granola", null, gAv, { verdict: "blocked", reason: "Granola is on your Avoid list." }], ["paper towels", null, gAv, null],
    ["Peanut butter", pb, pbAv("Peanut butter, smooth"), { verdict: "blocked", reason: "Peanut butter is on your Avoid list." }],
    ["Sandwich spread", pb, pbAv("Peanut butter, chunky"), { verdict: "blocked", reason: "Sandwich spread is on your Avoid list." }],
    ["Rice", rc, refAv, { verdict: "blocked", reason: "Rice is on your Avoid list." }],
    ["Peanut butter", pb, ruleCtx({}), null], ["peanut butter", null, ruleCtx({}), null],
    ["Rice", rc, UNAVAILABLE_CONTEXT, U], ["peanut butter", null, UNAVAILABLE_CONTEXT, U], ["paper towels", null, UNAVAILABLE_CONTEXT, U],
    ["Food aa-01499", null, { ...pR, avoid: null }, U], ["Granola", null, { ...pR, profile: null }, U], ["Granola", null, pR, null],
    ["Rice", rc, noEvPa, U], ["peanut butter", null, noEvPa, B], ["paper towels", null, noEvPa, null],
    ["Rice", rc, noEv, U], ["paper towels", null, noEv, null],
    ["black beans", null, beans, { verdict: "blocked", reason: "black beans is in a category your rules exclude (beans)." }],
    ["paper towels", null, beans, null], ["fresh cilantro", null, cil, B], ["paper towels", null, cil, null],
    ["Black beans", fdb("black-beans-cooked"), beans, B],
    ["Store peanuts", fdb("peanuts"), ruleCtx({}, { avoidFoodDbIds: ["peanuts"] }),
      { verdict: "blocked", reason: "Store peanuts is on your Avoid list." }],
    ["Rice", rc, { ...rcR, avoid: null }, U], ["Rice", rc, { ...rcR, profile: null }, U],
    ["peanut butter", null, { ...rcR, avoid: null }, B], ["Granola", null, { ...gAv, profile: null }, B],
    ["Rice", rc, beans, { verdict: "unknown", reason: "We couldn't check Rice against your food rules." }],
    ["black beans", pb, beans, B],
  ])("marks %s", (name, identity, ctx, exp) => {
    const act = shoppingRuleMark({ name, identity }, ctx);
    if (exp === null) expect(act).toBeNull();
    else if ("reason" in exp) expect(act).toEqual(exp);
    else expect(act).toMatchObject(exp);
  });
  it("splits pinned revisions, keeps batch order, and fails throwing rows closed", () => {
    const both = { ...pa, evidence: { status: "ready" as const, preferenceFlags: [], facts: new Map([
      [evidenceKey(PB_REF, 1), ruleFacts({ foodName: "Spread", allergenTags: ["peanut"] })],
      [evidenceKey(PB_REF, 2), ruleFacts({ foodName: "Spread", allergenEvidence: rcOk.allergenEvidence })],
    ]) } };
    expect([shoppingRuleMark({ name: "Spread", identity: refId(PB_REF, 1) }, both)?.verdict,
      shoppingRuleMark({ name: "Spread", identity: refId(PB_REF, 2) }, both)]).toEqual(["blocked", null]);
    const m1 = withShoppingRuleMarks([{ name: undefined as unknown as string, identity: pb }, { name: "Rice", identity: rc }], pa);
    expect([m1[0].ruleMark, m1[1].ruleMark])
      .toEqual([{ verdict: "blocked", reason: "This item has peanut, which your rules exclude." }, null]);
    const m2 = withShoppingRuleMarks([{ id: "a", name: "Peanut butter", identity: pb }, { id: "b", name: "Rice", identity: rc }], pa);
    expect(m2.map((i) => [i.id, i.ruleMark?.verdict ?? null])).toEqual([["a", "blocked"], ["b", null]]);
    const boom = { name: "Peanut butter", identity: { ...pb, get foodDbId(): string { throw new Error("bad row"); } } };
    expect(withShoppingRuleMarks([boom, { name: "Rice", identity: rc }, null as never], pa)
      .map((i) => i.ruleMark?.verdict ?? null)).toEqual(["unknown", null, null]);
    const odd = { name: "Peanut butter", identity: pb, get note(): string { throw new Error("bad field"); } };
    const bt = { name: "peanut butter", identity: { foodRefId: null, catalogFoodRevisionId: null,
      purchaseState: "as_purchased" as const, variantKey: "default", get foodDbId(): string { throw new Error("bad row"); } } };
    expect([withShoppingRuleMarks([odd], pa)[0].ruleMark?.verdict,
      withShoppingRuleMarks([bt], pa)[0].ruleMark?.verdict]).toEqual(["blocked", "blocked"]);
  });
});

describe("extractGtins & matchRecalls", () => {
  const recalls = (sample.results as RecallRecord[]).map(indexRecall);
  it("extracts only exact labelled GTINs and matches exact GTINs (brand+name stays notes)", () => {
    const cases: [string | null, string[]][] = [
      ["jar, UPC 0 12345 67890 5", ["00012345678905"]], ["UPC 036000291452; lots 1103", ["00036000291452"]],
      ["UPC 036000291452. Lot 1103", ["00036000291452"]], ["UPC 036000291452 1103", []],
      ["UPC 036000291452 2701", []], ["UPC 036000291452-2701", []], ["UPC 03600029145", []],
      ["UPC 036000291452A", []], ["UPC 036000291452A lot 5", []], ["UPC 036000291452 2701A", []],
      ["UPC 036000291452.5", []], ["UPC 036000291452, lot 5", ["00036000291452"]],
      ["UPC 036000291452)", ["00036000291452"]], ["UPC 0 123455 8", []], ["UPC 01234558", []],
      ["GTIN 96385074", []], ["UPC 6 94161-25911 9.", ["00694161259119"]], ["UPC 6 94161-25911 8.", []],
      ["GTIN 00036000291452", ["00036000291452"]], ["EAN 0036000291452", ["00036000291452"]],
      ["UPC 12345678", []], ["UPC: 799475717185 (8.5 fl oz), 799475717178", ["00799475717185"]],
      ["Lot 036000291452 exp 06/2027", []], ["UPC see lot 12345678", []],
      ["Lot 20261101 exp 20270301 id 123456789013", []], [null, []],
    ];
    for (const [text, exp] of cases) expect(extractGtins(text), String(text)).toEqual(exp);
    expect(matchRecalls([{ id: "a", gtin14: "012345678905" }, { id: "b", gtin14: "0036000291452" }], recalls).alerts)
      .toEqual([{ itemId: "a", recallNumber: "F-0001-2026", gtin14: "00012345678905" },
        { itemId: "b", recallNumber: "F-0002-2026", gtin14: "00036000291452" }]);
    expect(matchRecalls([{ id: "c", gtin14: "00012345678912", brand: "Acme Foods", name: "Crunchy Peanut Butter" }], recalls).alerts)
      .toEqual([]);
    expect(matchRecalls([{ id: "d", brand: "Acme Foods", name: "Crunchy Peanut Butter" }], recalls))
      .toEqual({ alerts: [], notes: [{ itemId: "d", recallNumber: "F-0001-2026", reason: "brand_and_name" }] });
    const near = matchRecalls([{ id: "e", brand: "Kind", name: "Whole Milk Yogurt" },
      { id: "f", brand: "Acme", name: "Crunchy Peanut Butter" }, { id: "g", brand: "Harbour Seafood", name: "Smoked Salmon" }], recalls);
    expect([near.alerts, near.notes.map((n) => n.itemId)]).toEqual([[], ["f"]]);
    expect(matchRecalls([{ id: "h", gtin14: "12345" }, { id: "i" }], recalls)).toEqual({ alerts: [], notes: [] });
  });
});

describe("shop-mode, saved-lists, and walk-order rules", () => {
  const line = (over: Partial<ShoppingLine> = {}): ShoppingLine => ({
    id: "l1", periodId: "p", origin: "plan", name: "Oats", identity: null, category: "core", needGrams: null,
    confirmedStockGrams: null, buyGrams: null, packageGrams: null, purchaseConversionStatus: "unknown",
    sources: [], pinned: false, checked: false, note: null, revision: 0, ...over,
  });
  const win = (id: string, s: string, e: string): ShoppingPurchaseWindow => ({
    id, periodId: "p", lineId: "l1", windowStartDate: s, windowEndDate: e, needGrams: 100,
    confirmedStockGrams: 0, buyGrams: null, checked: false, note: null, revision: 0,
  });
  const qt = (over: Partial<PriceBookQuote> = {}): PriceBookQuote => ({
    id: "q", key: "name:oats", storeId: null, storeName: null, basis: "package", amount: 4.5, quantity: 1000,
    unit: "g", gramsPerUnit: 1000, currency: "USD", source: "manual",
    observedAt: "2026-12-01T10:00:00Z", createdAt: "2026-12-01T10:00:00Z", ...over,
  });
  const weeks = [win("w1", "2026-12-01", "2026-12-07"), win("w2", "2026-12-08", "2026-12-14"), win("w3", "2026-12-15", "2026-12-21")];
  const tick = (id: string) => weeks.map((r) => r.id === id ? { ...r, checked: true } : r);
  it("covers shopWindow, priceDraft, unitFor, positiveNumber, quoteIsStale, saved-lists, and walk-order", () => {
    expect([shopWindow("l1", weeks, "2026-12-10")?.id, shopWindow("l1", tick("w2"), "2026-12-10")?.id,
      shopWindow("l1", tick("w1"), "2026-11-20")?.id, shopWindow("l1", weeks.map((r) => ({ ...r, checked: true })), "2026-12-30")?.id,
      shopWindow("other", weeks, "2026-12-10")]).toEqual(["w2", "w2", "w2", "w3", null]);
    expect(priceDraft(line(), "name:oats", [qt({ id: "old", amount: 3 }), qt({ id: "new", amount: 5, observedAt: "2026-12-09T10:00:00Z" }),
      qt({ id: "store", amount: 9, storeId: "s1", observedAt: "2026-12-10T10:00:00Z" }),
      qt({ id: "key", key: "name:rice", amount: 7, observedAt: "2026-12-11T10:00:00Z" }),
      qt({ id: "cad", amount: 12, currency: "CAD", observedAt: "2026-12-11T11:00:00Z" })], null, "USD"))
      .toEqual({ amount: "5", quantity: "1000", unit: "g", basis: "package" });
    expect([priceDraft(line({ origin: "manual" }), "name:oats", [qt({ amount: 12, currency: "CAD" })], null, "USD"),
      priceDraft(line({ buyGrams: 452.6 }), "name:oats", [], null, "USD"),
      priceDraft(line({ origin: "manual" }), "name:oats", [], null, "USD"),
      priceDraft(line({ needGrams: 800, confirmedStockGrams: 300, buyGrams: null }), "name:oats", [], null, "USD")])
      .toEqual([{ amount: "", quantity: "1", unit: "each", basis: "each" },
        { amount: "", quantity: "453", unit: "g", basis: "package" }, { amount: "", quantity: "1", unit: "each", basis: "each" },
        { amount: "", quantity: "500", unit: "g", basis: "package" }]);
    expect([unitFor("per_weight", "lb"), unitFor("per_weight", "ml"), unitFor("each", "g"),
      positiveNumber("3,49"), positiveNumber(" 2 ")]).toEqual(["lb", "g", "each", 3.49, 2]);
    for (const bad of ["", "0", "-1", "abc", "100001"]) expect(positiveNumber(bad)).toBeNull();
    expect([quoteIsStale({ observedAt: "2026-11-10T23:00:00Z" } as PriceBookQuote, "2026-12-10"),
      quoteIsStale({ observedAt: "2026-11-09T01:00:00Z" } as PriceBookQuote, "2026-12-10")]).toEqual([false, true]);
    const lr = (id: string, startDate: string) => ({ id, startDate, endDate: startDate, updatedAt: "2026-10-01T00:00:00Z", title: null });
    const lists = [lr("old", "2026-09-01"), lr("new", "2026-10-20"), lr("mid", "2026-10-01")];
    expect([listName({ title: " Weekly shop ", startDate: "2026-10-20", endDate: "2026-10-26" }),
      listName({ title: null, startDate: "2026-10-20", endDate: "2026-10-26" }), compactRange("2026-10-28", "2026-11-03"),
      newListDates("this_week", "2026-10-19"), newListDates("next_week", "2026-10-19"),
      newListDates("custom", "2026-10-19", { startDate: "2026-11-01", endDate: "2026-11-02" }),
      progressLine(0, 0), progressLine(12, 3), cycleOrder(lists).map((i) => i.id),
      stepList(lists, "new", 1)?.id, stepList(lists, "mid", -1)?.id, stepList(lists, null, 1)?.id,
      stepList(lists, "new", -1), stepList(lists, "old", 1), stepList([], null, 1)])
      .toEqual(["Weekly shop", "List for 20–26 Oct", "28 Oct – 3 Nov",
        { startDate: "2026-10-19", endDate: "2026-10-25" }, { startDate: "2026-10-26", endDate: "2026-11-01" },
        { startDate: "2026-11-01", endDate: "2026-11-02" }, "No items yet", "12 items · 3 in cart",
        ["new", "mid", "old"], "mid", "new", "new", null, null, null]);
    expect([newListProblem({ startDate: "2026-10-20", endDate: "2027-10-21" }),
      newListProblem({ startDate: "2026-10-20", endDate: "2027-10-22" }),
      newListProblem({ startDate: "2026-10-20", endDate: "2026-10-19" }),
      newListProblem({ startDate: "", endDate: "2026-10-19" })])
      .toEqual([null, "A list can cover a year at most.", "Through must be on or after From.", "Pick both dates."]);
    const st = (over: Partial<SavedStore>): SavedStore =>
      ({ placeId: "a", name: "A", lat: null, lon: null, aisleOrder: null, suggestedOrder: null, suggestedAt: null, rev: 1, ...over });
    expect((["frozen", "produce", "frozen", "dairy_eggs", "produce"] as Aisle[])
      .reduce<readonly Aisle[]>((so, a) => noteSection(so, a), [])).toEqual(["frozen", "produce", "dairy_eggs"]);
    const off = st({ suggestedOrder: ["frozen", "produce"], suggestedAt: "2026-12-09T10:00:00.000Z" });
    expect([SUGGEST_MIN_SECTIONS, orderToSuggest(["frozen", "produce"]), orderToSuggest(["frozen", "produce", "drinks"]),
      suggestionToOffer(off, null), suggestionToOffer(off, fullOrder(["frozen", "produce"])),
      suggestionToOffer(st({}), null), suggestionToOffer(null, null),
      suggestionToOffer(st({ suggestedOrder: ["produce"], suggestedAt: "2026-12-09T10:00:00.000Z" }), null)])
      .toEqual([3, null, ["frozen", "produce", "drinks"],
        { order: ["frozen", "produce"], suggestedAt: "2026-12-09T10:00:00.000Z" }, null, null, null, null]);
    const ord = fullOrder(null);
    expect([ord, fullOrder(["drinks"])[0], fullOrder(["drinks"]).length,
      moveSection(ord, 1, -1).slice(0, 2), moveSection(ord, 0, -1), moveSection(ord, ord.length - 1, 1), moveSection(ord, 99, 1)])
      .toEqual([AISLES.map((r) => r.id), "drinks", AISLES.length, [ord[1], ord[0]], ord, ord, ord]);
  });
});
