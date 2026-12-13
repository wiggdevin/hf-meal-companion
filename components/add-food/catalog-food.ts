"use client";

import { getFoodDetail } from "@/lib/catalog-client";
import { accountFoodKcalPer100g, accountFoodPer100g } from "@/lib/catalog/account-food-nutrients";
import { MACRO_NUTRIENT_CODES, type Food, type MacroKey } from "@/lib/foods";
import { inferFoodRole } from "@/lib/foods/role";
import { foodRefsFor, saveFoodRole, setFoodMembership } from "@/lib/foods/prefs-client";
import { uuidV5 } from "@/lib/foods/uuid5";
import { accountHandle, assertCurrent } from "@/lib/device/account";
import { withAccount } from "@/lib/device/account-supabase";
import { browserClient } from "@/lib/supabase/client";
import { putRow } from "@/lib/sync/idb";
import { enqueue } from "@/lib/sync/outbox";

const CATALOG_NAMESPACE = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";

/** The macros the revision did not measure: the food reads them as 0 but never writes that 0. */
function unmeasuredMacros(per100g: Partial<Record<string, number>>): Pick<Food, "unmeasured"> {
  const unmeasured = (Object.keys(MACRO_NUTRIENT_CODES) as MacroKey[])
    .filter((key) => per100g[MACRO_NUTRIENT_CODES[key]] === undefined);
  return unmeasured.length ? { unmeasured } : {};
}

export async function addCatalogFood(
  catalogFoodId: number,
  revisionId: number,
  targetStatus: "eats" | "avoid" = "eats",
): Promise<Food> {
  // Phase 9 §0.1: the account that tapped Add; every write below carries it as the owner, and
  // every answer is checked against it (audit plan r3 finding 3).
  const h = accountHandle();
  const userId = h.userId;
  const detail = await getFoodDetail(catalogFoodId, { revisionId });
  assertCurrent(h);
  if (detail.kind !== "ok") throw new Error("Food details are unavailable.");
  const client = browserClient();
  const id = await uuidV5(CATALOG_NAMESPACE, `catalog-food:${userId}:${catalogFoodId}`);
  // Only what the revision measured (W004, audit A154): an unmeasured nutrient stays absent, never
  // a stored 0, and calculated-only energy keeps its own `energy_kcal_calc` code.
  const per100g = accountFoodPer100g(detail.detail.per100g);
  const protein = per100g.protein ?? 0;
  const carbs = per100g.carbohydrate ?? 0;
  const fat = per100g.fat_total ?? 0;
  const kcalPer100g = accountFoodKcalPer100g(per100g);
  const now = new Date().toISOString();
  const row = { id, user_id: userId, kind: "custom", name: detail.detail.description,
    catalog_food_id: catalogFoodId, per_100g: per100g, allergen_tags: [], deleted_at: null };
  const written = await withAccount(h, () => client.from("user_foods")
    .upsert(row, { onConflict: "id" }).select("rev").single());
  if (written.error || typeof written.data?.rev !== "number") throw new Error("Could not add that food.");
  await putRow(h, "user_foods", id, { ...row, rev: written.data.rev, updated_at: now });
  await enqueue(h, { op_id: crypto.randomUUID(), entity: "user_foods", entity_id: id,
    kind: "update", base_rev: written.data.rev, payload: row, client_ts: now });
  const role = inferFoodRole(row.name, { protein, carbs, fat });
  const food: Food = { id, name: row.name, role, unit: "g",
    perUnit: { protein: protein / 100, carbs: carbs / 100, fat: fat / 100 },
    ...(kcalPer100g === null ? {} : { kcalPerUnit: kcalPer100g / 100 }),
    ...(Object.keys(per100g).length === 0 ? { nutritionUnknown: true } : unmeasuredMacros(per100g)),
    status: targetStatus, updatedAt: now, catalogFoodId };
  await setFoodMembership(food.name, targetStatus, { food, userFoodId: id, acknowledge: true, account: h });
  // The mark resolved the food's refs and cached them, so this asks the network for nothing new. The
  // mark may only be queued yet (offline, or behind an older one): the role then waits for it.
  const refs = await foodRefsFor(food, h, client);
  if (!refs) throw new Error("Could not finish adding that food.");
  await saveFoodRole(h, client, food.name, refs.userRefId, role);
  await putRow(h, "user_foods", id, { ...row, food_ref_id: refs.userRefId, rev: written.data.rev,
    updated_at: now });
  return food;
}
