// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ShoppingLineCard from "@/components/ShoppingLineCard";
import ShoppingPreview from "@/components/ShoppingPreview";
import ShoppingRow, { rowMeta } from "@/components/ShoppingRow";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { pilotRecipes } from "@/lib/recipe-catalog/pilot";
import { aggregateShopping } from "@/lib/shopping/aggregate";
import { buildCandidates } from "@/lib/shopping/build-candidates";
import { ingredientIdentity } from "@/lib/shopping/ingredient-identity";
import { pickSources } from "@/lib/shopping/pick-sources";
import { purchaseLineName } from "@/lib/shopping/purchase-form";
import { listAsText, parseListText } from "@/lib/shopping/quick-add";
import { evidenceKey, shoppingRuleMark, withShoppingRuleMarks } from "@/lib/shopping/rule-marks";
import {
  avoidRuleCtx, cand, dinnerUse, idOf, ing, planSynthetic, sLine as line, sManual as manual,
  sPeriod as period, sRecipe as recipe,
} from "./_s1_fixtures";

afterEach(cleanup);
const agg = (
  uses: Parameters<typeof aggregateShopping>[1],
  existingLines?: Parameters<typeof aggregateShopping>[2]["existingLines"],
) => aggregateShopping(period(), uses, {
  identityFor: ingredientIdentity, ...(existingLines ? { existingLines } : {}),
});
const pilot = (id: string) => pilotRecipes().find((r) => r.recipeId === id)!;

describe("JD-012: plain tap water never becomes a purchase line", () => {
  it("omits tap water variants, keeps bought waters, passes locked planning, and filters pick/build decks", () => {
    const tap = [
      "water", "Water", "  tap water ", "cold water", "warm water", "hot water", "boiling water",
      "filtered water", "ice water", "room-temperature water", "water, tap", "water, municipal",
      "water, plain", "water (warm)",
    ];
    const bought = [
      "bottled water", "Sparkling water", "mineral water", "spring water", "coconut water",
      "seltzer water", "tonic water", "distilled water", "rose water", "watermelon", "watercress",
      "water chestnuts", "drained canned light tuna", "tuna, canned in water",
    ];
    const r = recipe({
      ingredients: [...tap, ...bought].map((name, i) =>
        ing({ seq: i + 1, name, foodRefId: `ref-item-${i + 1}`, state: "as_purchased", purchaseGrams: 200 })),
    });
    const res = agg([dinnerUse("2026-12-14", "b1", r)], [manual({ id: "m-bottled", name: "Bottled water" })]);
    const names = res.lines.map((l) => l.name);
    for (const t of tap) expect(names, `tap "${t}" must be omitted`).not.toContain(t.trim());
    for (const b of bought) expect(names, `item "${b}" must be kept`).toContain(b);
    expect(res.lines.find((l) => l.id === "m-bottled")).toMatchObject({ origin: "manual", name: "Bottled water" });

    const stew = cand({ ingredients: [
      ing({ seq: 1, name: "Carrots", foodRefId: "ref-carrots", purchaseGrams: 200 }),
      ing({ seq: 2, name: "water", foodRefId: "ref-water", foodDbId: "water", state: "as_purchased", purchaseGrams: 250 }),
    ] });
    const plan = planSynthetic({
      period: period({ lockMode: "ingredients" }), candidates: [stew],
      basket: [idOf("ref-carrots")], aggregate: { identityFor: ingredientIdentity },
    });
    expect([plan.unfilledSlots, plan.choices.length, plan.shopping.lines.map((l) => l.name)])
      .toEqual([[], 1, ["Carrots"]]);

    const picked = pickSources({
      foods: {}, starred: () => false, starredRows: [{ name: "Water" }, { name: "Sparkling water" }],
      taste: [{ key: "water", name: "Water", days180: 20 }, { key: "bottled", name: "Bottled water", days180: 5 }],
      view: undefined, lines: [],
    });
    expect([picked.favorites.map((i) => i.name), picked.often.map((i) => i.name)])
      .toEqual([["Sparkling water"], ["Bottled water"]]);
    expect(buildCandidates({
      sources: [{ name: "Water", source: "eaten" }, { name: "Tap water", source: "recipe" },
        { name: "Sparkling water", source: "favored" }],
      avoid: [], pantry: [], listed: [],
    }).candidates.map((c) => c.name)).toEqual(["Sparkling water"]);
  });
});

describe("JD-012: cooked conversion & honest labels", () => {
  it("converts known-raw cooked items, keeps unknown-raw null, and labels UI/Avoid/export", () => {
    const ck = (seq: number, name: string, foodRefId: string, grams: number, purchaseGrams: number) =>
      ing({ seq, name, foodRefId, state: "cooked", grams, purchaseGrams, purchaseConversionStatus: "known" });
    const [riceIn, chkIn, stkIn] = [
      ck(1, "Rice, cooked", "ref-rice", 450, 180),
      ck(2, "roasted chicken breast", "ref-chicken", 300, 400),
      ck(3, "Sirloin steak, broiled", "ref-steak", 393, 532),
    ];
    expect([ingredientIdentity(riceIn)?.purchaseState, ingredientIdentity(chkIn)?.purchaseState]).toEqual(["raw", "raw"]);
    const conv = agg([dinnerUse("2026-12-14", "b1", recipe({ servings: 2, ingredients: [riceIn, chkIn, stkIn] }), "meal-3", 4)]);
    for (const [name, needGrams] of [["Rice", 360], ["chicken breast", 800], ["Sirloin steak", 1064]] as const) {
      expect(conv.lines.find((row) => row.name === name)).toMatchObject({
        needGrams, purchaseConversionStatus: "known", identity: expect.objectContaining({ purchaseState: "raw" }),
      });
    }

    const stewRes = agg([dinnerUse("2026-12-14", "b1", pilot("beef-tomato-vegetable-stew"), "meal-3", 4)]);
    expect(stewRes.lines.some((l) => l.name.toLowerCase() === "water")).toBe(false);
    expect(stewRes.lines.find((l) => l.identity?.foodDbId === "ground-beef-90-10-cooked")).toMatchObject({
      name: "lean ground beef", needGrams: null, buyGrams: null, confirmedStockGrams: null,
      purchaseConversionStatus: "unknown", identity: expect.objectContaining({ purchaseState: "cooked" }),
    });
    const rte = recipe({ ingredients: [ing({
      seq: 1, name: "ready-to-eat cooked rice", foodRefId: "ref-rte-rice",
      state: "cooked", purchaseGrams: null, purchaseConversionStatus: "unknown",
    })] });
    expect(agg([dinnerUse("2026-12-14", "b1", rte)]).lines[0]).toMatchObject({
      name: "ready-to-eat cooked rice", needGrams: null, identity: expect.objectContaining({ purchaseState: "cooked" }),
    });

    const cookedRice = line({
      id: "l-rice", name: "Rice", identity: idOf("ref-rice", { purchaseState: "cooked", variantKey: "cooked" }),
      needGrams: null, confirmedStockGrams: null, buyGrams: null, purchaseConversionStatus: "unknown",
      sources: [{ localDate: "2026-12-14", slotId: "meal-3", recipeId: "r1",
        recipeRevisionId: "r1-v1", ingredientSeq: 1, batchId: "b1", requiredGrams: null }],
    });
    expect(rowMeta(cookedRice)).toContain("Raw weight unknown");
    const r1 = render(<ul><ShoppingRow line={cookedRice} checked={false} onToggle={vi.fn()} /></ul>);
    expect([screen.getByText("Rice"), screen.getByText(/Raw weight unknown/)]).toBeTruthy();
    r1.unmount();
    const r2 = render(<ShoppingLineCard line={cookedRice} />);
    expect(screen.getByText(/Listed from a cooked recipe amount; raw purchase weight is not converted/)).toBeTruthy();
    r2.unmount();
    render(<ShoppingPreview current={[]} onAccepted={vi.fn()} onCancel={vi.fn()}
      preview={{ period: period(), lines: [cookedRice], issues: [], unmetPins: [], accept: vi.fn(async () => {}) }} />);
    expect(screen.getByText(/raw weight unknown \(cooked in recipe\)/)).toBeTruthy();

    const name = purchaseLineName({ name: "cooked broccoli", state: "cooked" });
    expect([name, shoppingRuleMark({ name, identity: idOf("ref-broccoli") }, avoidRuleCtx(["broccoli"]))?.verdict])
      .toEqual(["broccoli", "blocked"]);
    const text = listAsText("Shopping list", [line({
      id: "l-broccoli", name, needGrams: null, buyGrams: null, purchaseConversionStatus: "unknown",
      identity: idOf("ref-broccoli", { purchaseState: "cooked", variantKey: "cooked" }),
    })]);
    expect(text).toContain("☐ broccoli — raw weight unknown");
    expect(parseListText(text).items).toEqual([expect.objectContaining({ name: "broccoli", grams: null })]);
  });
});

describe("C1/C2 (JD-012 food safety): source ingredient rule matching & deterministic names", () => {
  it("blocks avoided pilot items and grouped sources across preview/saved/offline/custom rules, with stable names", () => {
    const preview = agg([
      dinnerUse("2026-12-14", "b-egg", pilot("easy-egg-spinach-breakfast-plates"), "meal-1", 2),
      dinnerUse("2026-12-14", "b-beef", pilot("beef-tomato-vegetable-stew"), "meal-3", 4),
    ]);
    const eggLine = preview.lines.find((l) => l.identity?.foodDbId === "egg-hard-boiled")!;
    const beefLine = preview.lines.find((l) => l.identity?.foodDbId === "ground-beef-90-10-cooked")!;
    expect([eggLine.name, eggLine.sources[0]?.ingredientName, beefLine.name, beefLine.sources[0]?.ingredientName])
      .toEqual(["eggs", "hard-boiled eggs", "lean ground beef", "cooked lean ground beef"]);
    const eggBlk = { verdict: "blocked", reason: "eggs is on your Avoid list." };
    const beefBlk = { verdict: "blocked", reason: "lean ground beef is on your Avoid list." };
    const unavail = { status: "unavailable" as const };
    const custom = (id: string, text: string) => ({
      ...EMPTY_PROFILE, custom_rules: [{ id, kind: "ingredient" as const, text }],
    });
    expect(withShoppingRuleMarks([eggLine], avoidRuleCtx(["hard-boiled eggs"]))[0].ruleMark).toEqual(eggBlk);
    expect(withShoppingRuleMarks([beefLine], avoidRuleCtx(["cooked lean ground beef"]))[0].ruleMark).toEqual(beefBlk);
    expect(shoppingRuleMark(eggLine, avoidRuleCtx(["hard-boiled eggs"], { evidence: unavail }))).toMatchObject(eggBlk);
    expect(shoppingRuleMark(beefLine, avoidRuleCtx(["cooked lean ground beef"], { profile: null, evidence: unavail })))
      .toMatchObject(beefBlk);
    expect(shoppingRuleMark(eggLine, avoidRuleCtx([], { profile: custom("00000000-0000-4000-8000-0000000000c1", "hard-boiled") })))
      .toMatchObject({ verdict: "blocked" });

    const RICE_REF = "00000000-0000-4000-8000-0000000000r1";
    const dish = (id: string, name: string, state: "raw" | "cooked", grams: number, purchaseGrams: number) =>
      recipe({
        recipeId: id, revisionId: `${id}-v1`,
        ingredients: [ing({ seq: 1, name, foodRefId: RICE_REF, state, grams, purchaseGrams, purchaseConversionStatus: "known" })],
      });
    const grouped = agg([
      dinnerUse("2026-12-14", "b-raw", dish("r-raw", "rice", "raw", 100, 100), "meal-1", 2),
      dinnerUse("2026-12-14", "b-cooked", dish("r-cooked", "cooked rice", "cooked", 300, 120), "meal-3", 2),
    ]);
    expect(grouped.lines).toHaveLength(1);
    const riceLine = grouped.lines[0];
    expect([riceLine.name, riceLine.sources.map((s) => s.ingredientName)]).toEqual(["rice", [undefined, "cooked rice"]]);

    const ready = {
      status: "ready" as const, preferenceFlags: [],
      facts: new Map([[evidenceKey(RICE_REF, 1), {
        allergenTags: [], allergenEvidence: {}, checkedAllergens: [], ingredientsText: null,
        foodName: "Rice, white, long-grain, raw", foodBrand: null, packaged: false,
        policyCategories: [], facets: {}, noCook: null, onEatsList: false, onAvoidList: false, role: null,
      }]]),
    };
    const riceBlk = { verdict: "blocked", reason: "rice is on your Avoid list." };
    expect(shoppingRuleMark(riceLine, avoidRuleCtx(["cooked rice"], { evidence: ready }))).toEqual(riceBlk);
    expect(shoppingRuleMark(riceLine, avoidRuleCtx([], {
      profile: custom("00000000-0000-4000-8000-0000000000c2", "cooked rice"), evidence: ready,
    }))).toMatchObject({ verdict: "blocked" });
    expect(shoppingRuleMark(riceLine, avoidRuleCtx(["cooked rice"], { evidence: unavail }))).toEqual(riceBlk);
    const older = { ...riceLine, sources: riceLine.sources.map(({ ingredientName: _x, ...rest }) => rest) };
    expect(shoppingRuleMark(older, avoidRuleCtx(["rice"], { evidence: ready }))).toEqual(riceBlk);
    expect(shoppingRuleMark(older, avoidRuleCtx([], { evidence: unavail }))).toMatchObject({ verdict: "unknown" });

    const riceDish = (id: string, name: string) => recipe({
      recipeId: id, revisionId: `${id}-v1`,
      ingredients: [ing({
        seq: 1, name, foodRefId: null, foodDbId: "white-rice-cooked",
        state: "cooked", purchaseGrams: null, purchaseConversionStatus: "unknown",
      })],
    });
    const [cr, rr] = [riceDish("r-cooked", "cooked rice"), riceDish("r-rte", "ready-to-eat cooked rice")];
    for (const [a, b] of [[cr, rr], [rr, cr]]) {
      const res = agg([dinnerUse("2026-12-14", "b1", a, "meal-1", 2), dinnerUse("2026-12-14", "b2", b, "meal-2", 2)]);
      expect([res.lines.length, res.lines[0].name]).toEqual([1, "ready-to-eat cooked rice"]);
      expect(res.lines[0].sources.map((s) => s.ingredientName)).toContain("cooked rice");
    }
    expect(purchaseLineName({ name: "Rice,\tcooked", state: "cooked" })).toBe("Rice");
  });
});
