// @vitest-environment jsdom
/** T1: bundled/offline recipe ingredients adopt before save, refuse off-plan/avoided picks, and recover drafts. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import type React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanup, render, screen } from "@testing-library/react";
import RecipeFoodSearch from "@/components/RecipeFoodSearch";
import RecipeSheet from "@/components/RecipeSheet";
import type { CatalogRow } from "@/lib/catalog-client";
import { dbFood, searchFoods } from "@/lib/food-db";
import { adoptedSnapshot, bundledFoodUserId, per100gFromBundled, rememberAdopted } from "@/lib/foods/adopt-client";
import { ADD_FAILED_COPY, addIngredient, addIngredientInto, canSave, offPlanCopy, pickFromCatalogRow,
  recipeSaveInput, type PickDeps, type SheetState } from "@/lib/recipes/recipe-sheet-state";
import { draftFromWire, runLiveStrip, runSave, SAVE_FAILED_COPY, seededDraft, STRIP_FAILED_COPY }
  from "@/lib/recipes/use-recipe-sheet";
import { provisionalNutrients, saveRecipe } from "@/lib/recipes-client";
import { allOps, getRow } from "@/lib/sync/idb";
import { resetTestAccount } from "@/tests/helpers/account";
import type { AccountHandle } from "@/lib/device/account";
import { fTxt, tap, txt } from "./_dom";

vi.mock("@/components/Sheet", () => ({ default: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock("@/components/CatalogSearch", () => ({ default: () => <div data-testid="catalog-search" /> }));
const mocks = vi.hoisted(() => ({ saveRecipe: vi.fn<(input: Record<string, unknown>) =>
  Promise<{ recipeId: string; rev: number }>>(async () => ({ recipeId: "r-new", rev: 1 })) }));
vi.mock("@/lib/recipes-client", async (orig) => {
  const actual = await orig<typeof import("@/lib/recipes-client")>();
  return { ...actual, saveRecipe: mocks.saveRecipe, realSaveRecipe: actual.saveRecipe };
});

let h: AccountHandle;
const [CHICKEN, THIGH] = ["chicken-breast-roasted", "chicken-thigh-roasted"];
const EMPTY: SheetState = { items: [], notice: null };
const deps = (over: Partial<PickDeps> = {}): PickDeps => ({
  adopt: async (id) => ({ foodRefId: `ref-${id}`, per100g: per100gFromBundled(dbFood(id)!) }),
  resolveRef: async (id) => `ref-catalog-${id}`, food: dbFood, ...over });
const offRow: CatalogRow = { key: `offline:db:${CHICKEN}`, catalogFoodId: null, revisionId: null,
  description: "Chicken breast, roasted", brand: null, sourceTile: "USDA", qualityFlags: [], prefStatus: null,
  score: 12, offline: true, offPlan: [], offlineFoodId: CHICKEN, offlineSource: "db" };
const addChx = () => addIngredient(EMPTY, { source: "bundled", bundledId: CHICKEN }, deps());
const mkInput = (items: SheetState["items"], name = "Chicken tray", servings = 1, yieldGrams: number | null = null) =>
  recipeSaveInput({ items, name, servings, yieldGrams });
const wire = (food_ref_id: string) => draftFromWire({ seq: 1, food_ref_id, qty: 1, unit: "g",
  grams: 100, state: "cooked", food_revision_id: null });
beforeEach(async () => { h = await resetTestAccount(); globalThis.indexedDB = new IDBFactory();
  delete process.env.NEXT_PUBLIC_CATALOG_SEARCH; mocks.saveRecipe.mockClear(); });
afterEach(async () => { cleanup(); h = await resetTestAccount(); delete process.env.NEXT_PUBLIC_CATALOG_SEARCH; });

it("adopts bundled/offline picks, rejects off-plan/Avoid, handles concurrency, drafts, strip, and save", async () => {
  expect(per100gFromBundled(dbFood(CHICKEN)!)).toEqual({
    energy_kcal: 165, protein: 31, carbohydrate: 0, fat_total: 3.6, fiber_total: 0 });
  const id = await bundledFoodUserId(CHICKEN);
  expect([id, await bundledFoodUserId(CHICKEN), id[14], "89ab".includes(id[19]), await bundledFoodUserId(THIGH) !== id])
    .toEqual(["82edd001-2a46-52cc-8559-9372c6f2afb1", id, "5", true, true]);
  const state = await addChx(); const input = mkInput(state.items); await saveRecipe(input);
  expect([state.notice, state.items, canSave(state.items, false, "Chicken tray"), canSave(state.items, false, ""),
    canSave(state.items, false, "   "), mkInput(state.items, "  Chicken tray  ").name, mocks.saveRecipe.mock.calls.length,
    mocks.saveRecipe.mock.calls[0][0], input.items[0]]).toEqual([null, [{ seq: 1, foodRefId: `ref-${CHICKEN}`,
    name: "Chicken breast, roasted", qty: 1, unit: "g", grams: 100, state: "cooked", foodRevisionId: null,
    per100g: { energy_kcal: 165, protein: 31, carbohydrate: 0, fat_total: 3.6, fiber_total: 0 } }],
    true, false, false, "Chicken tray", 1, input, expect.objectContaining({ seq: 1, foodRefId: `ref-${CHICKEN}` })]);
  const off = await addIngredient(EMPTY, pickFromCatalogRow(offRow), deps());
  await saveRecipe(mkInput(off.items, "Tray", 2, 400));
  expect([pickFromCatalogRow(offRow), off.items[0], canSave(off.items, false, "Chicken tray"),
    (mocks.saveRecipe.mock.calls[1][0] as { items: unknown[] }).items.length]).toEqual([
    expect.objectContaining({ source: "offline", bundledId: CHICKEN, offPlan: [] }),
    expect.objectContaining({ seq: 1, foodRefId: `ref-${CHICKEN}`, per100g: expect.objectContaining({
      energy_kcal: 165, protein: 31 }) }), true, 1]);

  mocks.saveRecipe.mockClear();
  const refused = await addIngredient(EMPTY, { source: "bundled", bundledId: CHICKEN }, deps({ adopt: async () => null }));
  expect([refused, ADD_FAILED_COPY, canSave(refused.items, false, "Chicken tray"),
    await addIngredient(EMPTY, { source: "offline", bundledId: null }, deps()), offPlanCopy(["gluten"]),
    offPlanCopy(["gluten", "dairy"]), offPlanCopy(["apple", "gluten", "dairy"])]).toEqual([
    { items: [], notice: ADD_FAILED_COPY }, "Can't add this one right now", false, { items: [], notice: ADD_FAILED_COPY },
    "Not on their plan (gluten)", "Not on their plan (gluten and dairy)", "Not on their plan (apple, gluten and dairy)"]);
  for (const [flag, bundledId] of [["gluten", "fish-sticks"], ["dairy", "whole-milk"], ["apple", "apple-with-skin"]] as const) {
    let n = 0; const b = await addIngredient(EMPTY, { source: "bundled", bundledId }, deps({
      adopt: async (x) => { n += 1; return { foodRefId: `ref-${x}`, per100g: per100gFromBundled(dbFood(x)!) }; } }));
    const cat = await addIngredient(EMPTY, pickFromCatalogRow({ ...offRow, key: `offline:db:${bundledId}`,
      description: dbFood(bundledId)!.name, offlineFoodId: bundledId, offPlan: [flag] }), deps());
    expect([Object.hasOwn(dbFood(bundledId)!, "flags"), n, b.items.length, b.notice, cat,
      canSave(cat.items, false, "Chicken tray")]).toEqual([false, 1, 1, null,
      { items: [], notice: `Not on their plan (${flag})` }, false]);
  }
  const liveDairy = { ...offRow, key: "catalog:1", catalogFoodId: 1, revisionId: 9, description: "Cheddar cheese",
    offline: false, offlineFoodId: undefined, offPlan: ["dairy"] };
  const av = await addIngredient(EMPTY, pickFromCatalogRow({ ...offRow, key: "catalog:2", catalogFoodId: 2, revisionId: 10,
    description: "Some food they reacted to", offline: false, offlineFoodId: undefined, prefStatus: "avoid", offPlan: [] }), deps());
  expect([await addIngredient(EMPTY, pickFromCatalogRow(liveDairy), deps()), av.items.length, av.notice !== null,
    mocks.saveRecipe.mock.calls.length]).toEqual([{ items: [], notice: "Not on their plan (dairy)" }, 0, true, 0]);

  let sheet = EMPTY; const upd = (fn: (prev: SheetState) => SheetState) => { sheet = fn(sheet); };
  const slow = deps({ adopt: async (x) => { await new Promise((r) => setTimeout(r, 20));
    return { foodRefId: `ref-${x}`, per100g: per100gFromBundled(dbFood(x)!) }; } });
  await Promise.all([addIngredientInto(upd, { source: "bundled", bundledId: THIGH }, slow),
    addIngredientInto(upd, { source: "bundled", bundledId: CHICKEN }, deps())]);
  expect([sheet.items.map((i) => i.foodRefId), sheet.items.map((i) => i.seq), canSave(sheet.items, false, "Chicken tray")])
    .toEqual([[`ref-${CHICKEN}`, `ref-${THIGH}`], [1, 2], true]);
  const p = await provisionalNutrients(state.items, 1);
  await rememberAdopted(h, `ref-${CHICKEN}`, { name: "Chicken breast, roasted", per100g: per100gFromBundled(dbFood(CHICKEN)!) });
  const w = wire(`ref-${CHICKEN}`); const seeded = await seededDraft(w);
  expect([p.perServing.energy_kcal, p.perServing.protein, p.coverage, (await adoptedSnapshot(`ref-${CHICKEN}`))?.name,
    w.name, seeded.name, (await provisionalNutrients([seeded], 1)).perServing.energy_kcal])
    .toEqual([165, 31, 1, "Chicken breast, roasted", "Saved food", "Chicken breast, roasted", 165]);

  const offHtml = renderToStaticMarkup(<RecipeSheet onClose={() => {}} onSaved={() => {}} />);
  process.env.NEXT_PUBLIC_CATALOG_SEARCH = "1";
  const onHtml = renderToStaticMarkup(<RecipeSheet onClose={() => {}} onSaved={() => {}} />);
  delete process.env.NEXT_PUBLIC_CATALOG_SEARCH;
  const hits = searchFoods("chicken", {});
  const sHtml = renderToStaticMarkup(<RecipeFoodSearch query="chicken" mine={{}} onQuery={() => {}} onPick={() => {}} />);
  expect([offHtml.includes("e.g. chicken, banana, chkn brst"), offHtml.includes('data-testid="catalog-search"'),
    offHtml.includes("Add what goes in it"), offHtml.includes("kcal a serving"), offHtml.includes("0 items"),
    onHtml.includes('data-testid="catalog-search"'), onHtml.includes("e.g. chicken, banana, chkn brst"), hits.length,
    sHtml.includes(`>${hits[0].name}<`), sHtml.includes("Chicken nuggets"), sHtml.includes("off-plan"),
    (sHtml.match(/<button/g) ?? []).length, sHtml.includes('aria-label="Clear search foods"')])
    .toEqual([true, false, true, false, false, true, false, 12, true, true, false, hits.length + 1, true]);
  render(<RecipeSheet onClose={() => {}} onSaved={() => {}} recipe={{ id: "r-offline", name: "Chicken tray",
    servings: 1, yield_grams: null, rev: 1, nutrients_per_serving: {},
    items: [{ seq: 1, food_ref_id: `ref-${CHICKEN}`, qty: 1, unit: "g", grams: 100, state: "cooked", food_revision_id: null }] }} />);
  expect([Boolean(await fTxt("Chicken breast, roasted")),
    screen.queryByPlaceholderText("e.g. chicken, banana, chkn brst")]).toEqual([true, null]);
  tap("Add ingredient");
  expect([Boolean(screen.getByPlaceholderText("e.g. chicken, banana, chkn brst")), Boolean(txt(/^1 items · 100 g/))])
    .toEqual([true, true]);

  const realSave = (await import("@/lib/recipes-client") as unknown as { realSaveRecipe: typeof saveRecipe }).realSaveRecipe;
  const r1 = await realSave(input);
  const n = (await getRow(h, "recipes", (await realSave(mkInput(state.items, "Chicken tray", 2))).recipeId))
    ?.nutrients_per_serving as Record<string, number>;
  expect([state.items[0].per100g !== undefined, ((await getRow(h, "recipes", r1.recipeId))?.items as unknown[])[0],
    JSON.stringify(await allOps(h)).includes("per100g"), n.energy_kcal, n.coverage]).toEqual([true,
    { seq: 1, food_ref_id: `ref-${CHICKEN}`, qty: 1, unit: "g", grams: 100, state: "cooked", food_revision_id: null },
    false, 82.5, 1]);
  const [setStrip, setError, resolve] = [vi.fn(), vi.fn(), vi.fn()];
  await runLiveStrip({ items: state.items, servings: 1, yieldGrams: null,
    resolve: async () => { throw new Error("no cached revision"); }, setStrip, setError });
  expect([setStrip.mock.calls.at(-1), setError.mock.calls.at(-1), STRIP_FAILED_COPY])
    .toEqual([[null], [STRIP_FAILED_COPY], "Could not total this recipe. Try again."]);
  setStrip.mockClear(); await runLiveStrip({ items: [], servings: 4, yieldGrams: null, resolve, setStrip, setError });
  expect([resolve.mock.calls.length, setStrip.mock.calls.at(-1)]).toEqual([0, [null]]);
  await runLiveStrip({ items: state.items, servings: 1, yieldGrams: null,
    resolve: async () => ({ perServing: { energy_kcal: null, protein: 31 }, coverage: 0.5 }), setStrip, setError });
  expect(setStrip).toHaveBeenLastCalledWith({ kcal: null, coverage: 0.5, nutritionComplete: false });
  const [ri, setSaving, setNotice, onSaved] = [mkInput([], "Rice tray"), vi.fn(), vi.fn(), vi.fn()];
  await runSave({ input: ri, save: async () => { throw new Error("QuotaExceededError"); }, setSaving, setNotice, onSaved });
  expect([setSaving.mock.calls.at(-1), setNotice.mock.calls[0], onSaved.mock.calls.length])
    .toEqual([[false], [SAVE_FAILED_COPY], 0]);
  setSaving.mockClear(); setNotice.mockClear();
  await runSave({ input: ri, save: async () => ({ recipeId: "r1", rev: 1 }), setSaving, setNotice, onSaved });
  expect([setSaving.mock.calls, onSaved.mock.calls[0], setNotice.mock.calls.length])
    .toEqual([[[true], [false]], [{ recipeId: "r1", rev: 1 }], 0]);
});
