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

function unmeasuredMacros(per100g: Partial<Record<string, number>>): Pick<Food, "unmeasured"> {
  const unmeasured = (Object.keys(MACRO_NUTRIENT_CODES) as MacroKey[])
    .filter((k) => per100g[MACRO_NUTRIENT_CODES[k]] === undefined);
  return unmeasured.length ? { unmeasured } : {};
}

export async function addCatalogFood(
  catalogFoodId: number, revisionId: number, targetStatus: "eats" | "avoid" = "eats",
): Promise<Food> {
  const h = accountHandle(), userId = h.userId;
  const detail = await getFoodDetail(catalogFoodId, { revisionId });
  assertCurrent(h);
  if (detail.kind !== "ok") throw new Error("Food details are unavailable.");
  const client = browserClient();
  const id = await uuidV5(CATALOG_NAMESPACE, `catalog-food:${userId}:${catalogFoodId}`);
  const per100g = accountFoodPer100g(detail.detail.per100g);
  const protein = per100g.protein ?? 0, carbs = per100g.carbohydrate ?? 0, fat = per100g.fat_total ?? 0;
  const kcalPer100g = accountFoodKcalPer100g(per100g), now = new Date().toISOString();
  const row = { id, user_id: userId, kind: "custom", name: detail.detail.description,
    catalog_food_id: catalogFoodId, per_100g: per100g, allergen_tags: [], deleted_at: null };
  const written = await withAccount(h, () => client.from("user_foods").upsert(row, { onConflict: "id" }).select("rev").single());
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
  const refs = await foodRefsFor(food, h, client);
  if (!refs) throw new Error("Could not finish adding that food.");
  await saveFoodRole(h, client, food.name, refs.userRefId, role);
  await putRow(h, "user_foods", id, { ...row, food_ref_id: refs.userRefId, rev: written.data.rev, updated_at: now });
  return food;
}
