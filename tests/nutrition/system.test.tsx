// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ShoppingPreview from "@/components/ShoppingPreview";
import FoodSearchBlock from "@/components/coach/blocks/food_search";
import LogDraftBlock from "@/components/coach/blocks/log_draft";
import DietBadge from "@/components/nutrition/DietBadge";
import { MacroFigure, MacroLine } from "@/components/nutrition/MacroText";
import RecipeFacets from "@/components/nutrition/RecipeFacets";
import { MacroDonut, MacroGauge, TargetMeter } from "@/components/nutrition/charts";
import { MACRO_SPEC, energySplit, spokenMacro } from "@/components/nutrition/spec";
import type { LogDraftBlockV1 } from "@/lib/coach/ui-blocks";
import { commitLogEntry } from "@/lib/log-commit-client";
import type { RecipeRow } from "@/lib/recipes-client";
import { recipeDietFacts } from "@/lib/recipes-hub/diet";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import type { ShoppingPeriod } from "@/lib/shopping/types";
import { blockContext } from "@/tests/coach/blocks-client/fixtures";
import { barcodeResponse } from "@/tests/coach/editors/fixtures";
import { resetTestAccount } from "@/tests/helpers/account";
import { known } from "./_harness";

const recipes = vi.hoisted(() => ({ rows: [] as RecipeRow[] }));
vi.mock("@/lib/recipes-client", async (o) => ({ ...(await o<typeof import("@/lib/recipes-client")>()),
  listRecipes: vi.fn(async () => recipes.rows) }));
vi.mock("@/lib/favorites-client", async (o) => ({ ...(await o<typeof import("@/lib/favorites-client")>()),
  listFavorites: vi.fn(async () => []) }));
vi.mock("@/lib/log-commit-client", async (o) => ({ ...(await o<typeof import("@/lib/log-commit-client")>()),
  commitLogEntry: vi.fn() }));

afterEach(() => { cleanup(); vi.clearAllMocks(); });
type DietInput = Parameters<typeof recipeDietFacts>[0];
type Ing = DietInput["ingredients"][number];
const serving = { kcal: 508, protein: 51, carbs: 44, fat: 13 };
const recipe = (over: Partial<DietInput> = {}) => ({ dishTags: [], ingredients: [],
  nutritionPerServing: { kcal: known(500), protein: known(40), carbs: known(50), fat: known(15) }, ...over }) as DietInput;
const n = (name: string, allergenEvidence: Record<string, "present" | "absent" | "unknown"> = {}, foodDbId: string | null = null) =>
  ({ name, foodDbId, allergenEvidence }) as Ing;
const pin = (catalogFoodName?: string, allergenEvidence: Record<string, "present" | "absent" | "unknown"> = { gluten: "absent" }) =>
  ({ name: "Lentils, cooked", foodDbId: null, foodRefId: null, catalogFoodRevisionId: 42,
    ...(catalogFoodName ? { catalogFoodName } : {}), allergenEvidence }) as unknown as Ing;
const ev = (allergenEvidence: Record<string, "present" | "absent" | "unknown">) => ({ allergenEvidence }) as Ing;
const plants = [n("Lentils, cooked"), n("Olive oil"), n("Broccoli, cooked")];
const noAnimal = { meat: "absent", fish_seafood: "absent", shellfish: "absent", animal_product: "absent" } as const;
const allAbsent = { ...noAnimal, gluten: "absent", dairy: "absent" } as const;
const D = { v: "vegan", vg: "vegetarian", gf: "gluten-free", df: "dairy-free", cd: "contains-dairy" } as const;
const UNCHECKED = "Saved. Nutrition not fully checked.";
const ok = (extra: Record<string, unknown> = {}) =>
  ({ status: "ok" as const, entry_id: "e", rev: 1, items: [], totals: {}, ...extra }) as never;

describe("macro table, text, facets and graphs", () => {
  it("defines inks, abbreviations, splits, spoken labels, MacroFigure, MacroLine, badges, facets and graphs", () => {
    expect([MACRO_SPEC.kcal.ink, MACRO_SPEC.protein.ink, MACRO_SPEC.carbs.ink, MACRO_SPEC.fat.ink,
      MACRO_SPEC.protein.abbr, MACRO_SPEC.carbs.abbr, MACRO_SPEC.fat.abbr])
      .toEqual(["kcal", "macro-ink-protein", "macro-ink-carbs", "macro-ink-fat", "PRO", "CAR", "FAT"]);
    const split = energySplit(serving)!;
    expect(split.protein + split.carbs + split.fat).toBeCloseTo(1);
    expect([Math.round(split.protein * 100), energySplit({ ...serving, fat: null })]).toEqual([41, null]);
    expect([spokenMacro("protein", 51), spokenMacro("kcal", 1891), spokenMacro("fat", null)])
      .toEqual(["51 grams protein", "1,891 calories", "Fat unknown"]);
    const fig = render(<MacroFigure macro="protein" value={51} />).container;
    expect([fig.querySelector(".macro-ink-protein")?.textContent, fig.querySelector(".sr-only")?.textContent])
      .toEqual(["51g", "51 grams protein"]);
    expect(fig.textContent).toContain("PRO"); cleanup();
    const line = render(<MacroLine values={serving} />).container;
    expect(Array.from(line.querySelectorAll(".sr-only"), (p) => p.textContent))
      .toEqual(["508 calories", "51 grams protein", "44 grams carbs", "13 grams fat"]);
    expect(line.querySelector(".kcal")?.textContent).toBe("508"); cleanup();
    render(<DietBadge fact="gluten-free" />); expect(screen.getByText("Gluten-free")).toBeTruthy(); cleanup();
    render(<DietBadge fact="vegan" variant="icon" />); expect(screen.getByRole("img", { name: "Vegan" })).toBeTruthy(); cleanup();
    render(<RecipeFacets cuisine="American" minutes={488} servings={2} variant="line" />);
    const items = within(screen.getByRole("list", { name: "At a glance" })).getAllByRole("listitem");
    expect(items.map((i) => i.getAttribute("data-facet"))).toEqual(["cuisine", "time", "servings"]);
    expect(items.map((i) => i.querySelector(".sr-only")?.textContent))
      .toEqual(["American cuisine", "Ready in 8 hr 8 min", "Serves 2"]);
    expect(items.every((i) => i.querySelector(".facet-glyph"))).toBe(true); cleanup();
    const donut = render(<MacroDonut values={serving} />).container;
    expect(Array.from(donut.querySelectorAll("circle.stroke-current[class*='macro-']"), (a) => a.getAttribute("class")))
      .toEqual(expect.arrayContaining(["macro-protein", "macro-carbs", "macro-fat"].map((c) => expect.stringContaining(c))));
    expect(donut.querySelector(".kcal")?.textContent).toBe("508"); cleanup();
    expect(render(<MacroGauge macro="protein" value={99} target={195} />).container.querySelector(".sr-only")?.textContent)
      .toBe("99 grams protein of 195"); cleanup();
    expect(render(<TargetMeter macro="fat" base={20} add={20} target={30} />).container.firstElementChild?.getAttribute("aria-hidden"))
      .toBe("true");
  });
});

describe("diet facts", () => {
  it("gates high-protein at 30% of calories", () => {
    expect(recipeDietFacts(recipe())).toContain("high-protein");
    expect(recipeDietFacts(recipe({ nutritionPerServing: { kcal: known(445), protein: known(23), carbs: known(70), fat: known(8) } })))
      .not.toContain("high-protein");
  });
  it.each([
    ["veg tag + plants", { dishTags: ["pasta", "vegetarian"], ingredients: plants }, [D.vg], []],
    ["vegan drops veg", { dishTags: [D.v, D.vg], ingredients: plants }, [D.v], [D.vg]],
    ["vegan + beef", { dishTags: [D.v], ingredients: [...plants, n("Beef, ground, cooked")] }, [], [D.v, D.vg]],
    ["veg + fish", { dishTags: [D.vg], ingredients: [...plants, n("Salmon, baked")] }, [], [D.vg]],
    ["vegan + egg", { dishTags: [D.v], ingredients: [...plants, n("Egg, hard-boiled")] }, [D.vg], [D.v]],
    ["tag alone", { dishTags: [D.v] }, [], [D.v]],
    ["unknown ing", { dishTags: [D.vg], ingredients: [...plants, n("House sauce")] }, [], [D.vg]],
    ["bundled beef", { dishTags: [D.v], ingredients: [...plants, n("Lentils, cooked", {}, "ground-beef-90-10-cooked")] }, [], [D.v, D.vg]],
    ["bad bundled id", { dishTags: [D.v], ingredients: [...plants, n("Lentils, cooked", {}, "no-such-food")] }, [], [D.v]],
    ["bundled plant", { dishTags: [D.v], ingredients: [...plants, n("Lentils, cooked", {}, "lentils-cooked")] }, [D.v], []],
    ["unclass bundled", { dishTags: [D.v], ingredients: [...plants, n("Lentils, cooked", {}, "lentil-soup")] }, [], [D.v]],
    ["blank name", { dishTags: [D.v], ingredients: [...plants, n(" ")] }, [], [D.v]],
    ["beef stock", { dishTags: [D.v], ingredients: [n("Beef stock", noAnimal)] }, [], [D.v, D.vg]],
    ["beef vs absent", { dishTags: [D.v], ingredients: [...plants, n("Beef, ground, cooked", noAnimal)] }, [], [D.v]],
    ["milk vs absent", { ingredients: [n("Milk", { dairy: "absent" })] }, [], [D.df]],
    ["wheat vs absent", { ingredients: [n("Wheat flour", { gluten: "absent" })] }, [], [D.gf]],
    ["almond milk", { ingredients: [n("Almond milk", { dairy: "absent" })] }, [D.df], []],
    ["sauce absent+p", { dishTags: [D.v], ingredients: [...plants, n("House sauce", noAnimal)] }, [D.v], []],
    ["sauce absent", { dishTags: [D.v], ingredients: [n("House sauce", noAnimal)] }, [D.v], []],
    ["meat present", { dishTags: [D.vg], ingredients: [n("Lentils, cooked", { meat: "present" })] }, [], [D.vg]],
    ["pin wheat", { dishTags: [D.v], ingredients: [pin("Wheat flour, white, all-purpose")] }, [], [D.v, D.gf]],
    ["pin no name", { dishTags: [D.v], ingredients: [pin()] }, [], [D.v]],
    ["pin overrides", { dishTags: [D.v], ingredients: [...plants, pin(undefined, allAbsent)] }, [], [D.v, D.vg, D.gf, D.df]],
    ["pin plant", { dishTags: [D.v], ingredients: [pin("Lentils, cooked")] }, [D.v], []],
    ["gluten all absent", { ingredients: [ev({ gluten: "absent" }), ev({ gluten: "absent" })] }, [D.gf], []],
    ["gluten missing", { ingredients: [ev({ gluten: "absent" }), ev({})] }, [], [D.gf]],
    ["dairy present", { ingredients: [ev({ dairy: "present" }), ev({ dairy: "absent" })] }, [D.cd], []],
    ["empty no df", { ingredients: [] }, [], [D.df]],
  ])("%s", (_label, over, has, lacks) => {
    const facts = recipeDietFacts(recipe(over));
    for (const f of has) expect(facts).toContain(f);
    for (const f of lacks) expect(facts).not.toContain(f);
  });
});

describe("honest saves off Today", () => {
  beforeEach(async () => { await resetTestAccount(); });
  it("renders recipe cards with lower bounds for partial/legacy and no number for unknown", async () => {
    const row = (name: string, nps: Record<string, number | null>): RecipeRow =>
      ({ id: name, name, servings: 2, yield_grams: null, rev: 1, items: [], nutrients_per_serving: nps });
    recipes.rows = [row("Whole stew", { energy_kcal: 420, coverage: 1 }), row("Partial stew", { energy_kcal: 310, coverage: 0.5 }),
      row("Unknown stew", { energy_kcal: null, coverage: 0 }), row("Legacy stew", { energy_kcal: 250 })];
    const { default: RecipesSection } = await import("@/components/RecipesSection");
    render(<RecipesSection />); await act(async () => {});
    const card = (name: string) => screen.getByText(name).parentElement!.textContent ?? "";
    expect(card("Whole stew")).toContain("420 calories"); expect(card("Whole stew")).not.toContain("at least");
    expect(card("Partial stew")).toContain("at least310 calories");
    expect(card("Unknown stew")).not.toMatch(/kcal|calories|—/);
    expect(card("Legacy stew")).toContain("at least250 calories");
  });

  it("shows protein shortfall only below zero and unchecked copy on food-search row once", async () => {
    const period = { id: "p1", userId: "u1", startDate: "2026-10-05", endDate: "2026-10-11",
      timezone: "America/Denver", planRevision: 1, revision: 1, lockMode: "none" } as unknown as ShoppingPeriod;
    const ch = (proteinGapGrams: number | null | undefined, recipeName: string) =>
      ({ localDate: "2026-10-06", slotId: "meal-2", recipeName, servingFraction: 1, proteinGapGrams }) as
        unknown as AcceptedRecipeSelection;
    render(<ShoppingPreview current={[]} preview={{ period, lines: [], issues: [], unmetPins: [], accept: vi.fn(),
      choices: [ch(-12.4, "Short"), ch(0, "Even"), ch(6, "Over"), ch(null, "Kept"), ch(undefined, "Old")],
    }} onAccepted={vi.fn()} onCancel={vi.fn()} />);
    const item = (name: string) => screen.getByText(new RegExp(`: ${name} ·`)).textContent ?? "";
    expect(item("Short")).toContain("· 12g short of protein");
    for (const name of ["Even", "Over", "Kept", "Old"]) expect(item(name)).not.toContain("short of protein");
    cleanup();
    const search = { kind: "food_search" as const, v: 1 as const, id: "s", query: "stew", intent: "log" as const, truncated: false,
      results: [{ foodRefId: "11111111-1111-4111-8111-111111111111", revisionId: "71", name: "Stew",
        kcalPer100g: 130, status: "neutral" as const, blocked: false }] };
    const logFood = vi.fn().mockResolvedValueOnce(UNCHECKED).mockResolvedValueOnce(undefined);
    render(<FoodSearchBlock block={search} ctx={blockContext({ logFood })} />);
    fireEvent.click(screen.getByRole("button", { name: "Log" }));
    expect(await screen.findByText(UNCHECKED)).toBeTruthy();
    expect(screen.getAllByText(UNCHECKED)).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Log" }));
    await waitFor(() => expect(logFood).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText(UNCHECKED)).toBeNull());
  });

  const draft: LogDraftBlockV1 = { kind: "log_draft", v: 1, id: "barcode-block", source: "barcode",
    localDate: "2026-09-19", slot: "meal-2", draft: barcodeResponse, policy: { blocked: false }, status: "pending" };
  it.each([
    ["unchecked", ok({ nutrition_unchecked: true }), UNCHECKED, "Logged", UNCHECKED],
    ["normal", ok(), "Logged", UNCHECKED, undefined],
  ])("log draft and scan sheet handle %s saves", async (_label, answer, shown, hidden, expected) => {
    vi.mocked(commitLogEntry).mockResolvedValue(answer);
    render(<LogDraftBlock block={draft} ctx={blockContext()} />);
    fireEvent.click(screen.getByRole("button", { name: "Log it" }));
    expect(await screen.findByText(shown)).toBeTruthy(); expect(screen.queryByText(hidden)).toBeNull(); cleanup();
    const { default: ScanConfirmSheet } = await import("@/components/ScanConfirmSheet");
    const onLogged = vi.fn();
    render(<ScanConfirmSheet response={barcodeResponse} slot="meal-2" onLogged={onLogged} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Log it" }));
    await waitFor(() => expect(onLogged).toHaveBeenCalledOnce());
    expect(onLogged.mock.calls[0][1]).toBe(expected);
  });
});
