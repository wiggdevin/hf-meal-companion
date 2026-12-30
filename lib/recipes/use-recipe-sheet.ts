"use client";
import { useEffect, useMemo, useState } from "react";
import { currentAccountOrNull } from "@/lib/device/account";
import { catalogSearchEnabled, type CatalogRow } from "@/lib/catalog-client";
import { getRevision } from "@/lib/db/catalog-cache";
import { dbFood } from "@/lib/food-db";
import { adoptedSnapshot, adoptBundledFood, type AdoptedSnapshot } from "@/lib/foods/adopt-client";
import { resolveFoodRef } from "@/lib/log-client";
import { isNutritionComplete, recipeInputGrams } from "@/lib/recipes/nutrients";
import { browserClient } from "@/lib/supabase/client";
import { withAccount } from "@/lib/device/account-supabase";
import { addIngredientInto, canSave, pickFromCatalogRow, recipeSaveInput, type IngredientPick, type PickDeps, type RecipeDraft, type SheetState } from "@/lib/recipes/recipe-sheet-state";
import { provisionalNutrients, saveRecipe, type RecipeInput, type RecipeRow } from "@/lib/recipes-client";

export const PICK_DEPS: PickDeps = { adopt: adoptBundledFood, resolveRef: resolveFoodRef, food: dbFood };
export const STRIP_FAILED_COPY = "Could not total this recipe. Try again.";
export const SAVE_FAILED_COPY = "Could not save this recipe. Try again.";
const PLACEHOLDER_NAME = "Saved food";

export type ReadAdopted = (foodRefId: string) => Promise<AdoptedSnapshot | undefined>;
export type RecipeStrip = { kcal: number | null; coverage: number; nutritionComplete: boolean };
export type RecipeSheetModel = {
  name: string; setName: (n: string) => void; servings: number; setServings: (s: number) => void;
  yieldGrams: number | null; setYieldGrams: (g: number | null) => void; items: RecipeDraft[];
  totalGrams: number; notice: string | null; strip: RecipeStrip | null; stripError: string | null;
  saving: boolean; canSave: boolean; query: string; setQuery: (q: string) => void; useCatalog: boolean;
  pickBundled: (id: string) => void; pickCatalog: (row: CatalogRow) => void;
  setGrams: (i: number, g: number) => void; remove: (i: number) => void; save: () => Promise<void>;
};
type NutrientResolver = (items: RecipeDraft[], servings: number, yieldGrams: number | null) => Promise<{ perServing: Record<string, number | null>; coverage: number }>;

export const draftFromWire = (item: Record<string, unknown>): RecipeDraft => ({
  seq: Number(item.seq), foodRefId: String(item.food_ref_id), qty: Number(item.qty), unit: String(item.unit),
  grams: Number(item.grams), state: item.state as "raw" | "cooked",
  foodRevisionId: item.food_revision_id == null ? null : Number(item.food_revision_id), name: PLACEHOLDER_NAME, per100g: null,
});

export async function readAdoptedBundledFood(foodRefId: string): Promise<AdoptedSnapshot | undefined> {
  const h = currentAccountOrNull();
  if (h === null) return undefined;
  try {
    const supabase = browserClient();
    const ref = await withAccount(h, () => supabase.from("food_refs").select("user_food_id").eq("id", foodRefId).single());
    const userFoodId = (ref.data as { user_food_id?: unknown } | null)?.user_food_id;
    if (ref.error || typeof userFoodId !== "string") return undefined;
    const food = await withAccount(h, () => supabase.from("user_foods").select("name, per_100g").eq("id", userFoodId).single());
    const row = food.data as { name?: unknown; per_100g?: unknown } | null;
    return !food.error && row && typeof row.name === "string" ? { name: row.name, per100g: (row.per_100g ?? {}) as AdoptedSnapshot["per100g"] } : undefined;
  } catch { return undefined; }
}

/** The very revision a line saved, for a phone that never cached it. */
export async function readCatalogRevision(revisionId: number): Promise<AdoptedSnapshot | undefined> {
  const h = currentAccountOrNull();
  if (h === null) return undefined;
  try {
    const read = await withAccount(h, () => browserClient().from("catalog_food_revisions")
      .select("description, catalog_food_nutrients(nutrient_code, amount_per_100g)").eq("id", revisionId).single());
    const row = read.data as { description?: unknown; catalog_food_nutrients?: { nutrient_code: string; amount_per_100g: number | string | null }[] } | null;
    if (read.error || typeof row?.description !== "string") return undefined;
    return { name: row.description, per100g: Object.fromEntries((row.catalog_food_nutrients ?? [])
      .map((n) => [n.nutrient_code, n.amount_per_100g == null ? null : Number(n.amount_per_100g)])) as AdoptedSnapshot["per100g"] };
  } catch { return undefined; }
}

export async function seededDraft(draft: RecipeDraft, readAdopted: ReadAdopted = readAdoptedBundledFood): Promise<RecipeDraft> {
  if (draft.foodRevisionId != null) {
    const cached = await getRevision(draft.foodRevisionId);
    if (cached) return { ...draft, name: cached.description };
    const read = await readCatalogRevision(draft.foodRevisionId);
    return read ? { ...draft, name: read.name, per100g: read.per100g } : draft;
  }
  const found = (await adoptedSnapshot(draft.foodRefId)) ?? (await readAdopted(draft.foodRefId));
  return found ? { ...draft, name: found.name, per100g: found.per100g } : draft;
}

export async function runSave(args: {
  input: RecipeInput; save: (i: RecipeInput) => Promise<{ recipeId: string; rev: number }>;
  setSaving: (s: boolean) => void; setNotice: (n: string | null) => void; onSaved: (r: { recipeId: string; rev: number }) => void;
}) {
  args.setSaving(true);
  try { args.onSaved(await args.save(args.input)); }
  catch { args.setNotice(SAVE_FAILED_COPY); }
  finally { args.setSaving(false); }
}

export async function runLiveStrip(args: {
  items: RecipeDraft[]; servings: number; yieldGrams: number | null; resolve: NutrientResolver;
  setStrip: (s: RecipeStrip | null) => void; setError: (m: string | null) => void; isLive?: () => boolean;
}) {
  if (!args.items.length) { args.setStrip(null); args.setError(null); return; }
  const live = args.isLive ?? (() => true);
  args.setError(null);
  try {
    const { perServing, coverage } = await args.resolve(args.items, args.servings, args.yieldGrams);
    if (live()) args.setStrip({ kcal: perServing.energy_kcal == null ? null : Math.round(perServing.energy_kcal), coverage, nutritionComplete: isNutritionComplete(coverage) });
  } catch { if (live()) { args.setStrip(null); args.setError(STRIP_FAILED_COPY); } }
}

export function useRecipeSheet({ recipe, onSaved }: { recipe?: RecipeRow; onSaved: (r: { recipeId: string; rev: number }) => void }): RecipeSheetModel {
  const [name, setName] = useState(recipe?.name ?? ""); const [servings, setServings] = useState(recipe?.servings ?? 4);
  const [yieldGrams, setYieldGrams] = useState<number | null>(recipe?.yield_grams ?? null);
  const [sheet, setSheet] = useState<SheetState>(() => ({ items: (recipe?.items ?? []).map(draftFromWire), notice: null }));
  const [strip, setStrip] = useState<RecipeStrip | null>(null); const [stripError, setStripError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false); const [query, setQuery] = useState("");

  useEffect(() => {
    const seed = (recipe?.items ?? []).map(draftFromWire);
    if (!seed.length) return;
    let live = true;
    // Each line is filled as its own food is read, and only from the revision that line saved.
    for (const d of seed) void seededDraft(d).then((s) => {
      if (!live) return;
      setSheet((prev) => ({ ...prev, items: prev.items.map((item) =>
        item.name !== PLACEHOLDER_NAME || item.foodRefId !== s.foodRefId || item.foodRevisionId !== s.foodRevisionId
          ? item : { ...item, name: s.name, per100g: s.per100g ?? item.per100g }) }));
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    let live = true;
    void runLiveStrip({ items: sheet.items, servings, yieldGrams, resolve: provisionalNutrients, setStrip, setError: setStripError, isLive: () => live });
    return () => { live = false; };
  }, [sheet.items, servings, yieldGrams]);

  const totalGrams = useMemo(() => recipeInputGrams(sheet.items), [sheet.items]);
  const pick = async (choice: IngredientPick) => { setSheet((p) => ({ ...p, notice: null })); await addIngredientInto(setSheet, choice, PICK_DEPS); };
  const save = async () => {
    if (!canSave(sheet.items, saving, name)) return;
    await runSave({ input: recipeSaveInput({ items: sheet.items, name, servings, yieldGrams, id: recipe?.id, baseRev: recipe?.rev }),
      save: saveRecipe, setSaving, onSaved, setNotice: (notice) => setSheet((p) => ({ ...p, notice })) });
  };
  return {
    name, setName, servings, setServings, yieldGrams, setYieldGrams, items: sheet.items, totalGrams, notice: sheet.notice,
    strip, stripError, saving, canSave: canSave(sheet.items, saving, name), query, setQuery, useCatalog: catalogSearchEnabled(), save,
    setGrams: (idx, grams) => setSheet((p) => ({ ...p, items: p.items.map((it, i) => (i === idx ? { ...it, grams } : it)) })),
    remove: (idx) => setSheet((p) => ({ ...p, items: p.items.filter((_, i) => i !== idx).map((it, i) => ({ ...it, seq: i + 1 })) })),
    pickBundled: (bundledId) => void pick({ source: "bundled", bundledId }), pickCatalog: (row) => void pick(pickFromCatalogRow(row)),
  };
}
