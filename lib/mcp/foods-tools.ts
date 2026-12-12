import { eligibleFoods } from "@/lib/server/eligible-foods";
import { fetchAllRows } from "@/lib/server/paged-read";
import type { McpServer, ToolContext } from "./expenditure-tools";
import { tool } from "./tool";

export const FOODS_TOOL_SCOPES = { list_foods: "read" } as const;

type Preference = {
  food_ref_id: string; status: "eats" | "avoid"; role: string | null;
  food_refs: {
    user_foods: { name: string; unit: string | null; per_unit: unknown; per_100g: unknown } | null;
    catalog_foods: { catalog_food_revisions: {
      description: string; catalog_food_nutrients: { nutrient_code: string; amount_per_100g: number | null }[];
    }[] } | null;
  };
};

export function registerFoodsTools(server: McpServer, ctx: ToolContext) {
  tool(server, "list_foods", "Account foods, Favored (eats) or Avoid, nutrition and current rule eligibility.",
    {}, async () => {
      const [prefs, allowed] = await Promise.all([
        fetchAllRows<Preference>((from, to) => ctx.admin.from("user_food_prefs")
          .select<string, Preference>(`food_ref_id,status,role,food_refs(
            user_foods(name,unit,per_unit,per_100g),
            catalog_foods(catalog_food_revisions(description,catalog_food_nutrients(nutrient_code,amount_per_100g))))`)
          .eq("user_id", ctx.userId).eq("food_refs.user_foods.user_id", ctx.userId)
          .is("food_refs.user_foods.deleted_at", null)
          .eq("food_refs.catalog_foods.catalog_food_revisions.is_active", true)
          .order("food_ref_id").range(from, to)),
        eligibleFoods(ctx.admin, ctx.userId),
      ]);
      const eligible = new Set(allowed.eligibleRefIds);
      const marks = new Map(allowed.excluded.map(e => [e.refId, e.mark]));
      return { rulesRevision: allowed.rulesRevision, foods: prefs.flatMap(pref => {
        const own = pref.food_refs?.user_foods;
        const catalog = pref.food_refs?.catalog_foods?.catalog_food_revisions[0];
        if (!own && !catalog) return [];
        const id = pref.food_ref_id;
        return [{ id, name: own?.name ?? catalog?.description, status: pref.status, role: pref.role,
          eligible: pref.status === "eats" && eligible.has(id), ruleMark: marks.get(id) ?? null,
          unit: own?.unit ?? null, perUnit: own?.per_unit ?? null,
          per100g: catalog ? Object.fromEntries(catalog.catalog_food_nutrients.map(n =>
            [n.nutrient_code, n.amount_per_100g])) : own?.per_100g }];
      }) };
    });
}
