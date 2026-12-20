import type { SupabaseClient } from "@supabase/supabase-js";
import type { ToolContext } from "@/lib/mcp/expenditure-tools";
const SHARED_READ_ONLY_TABLES = new Set([
  "catalog_versions", "catalog_foods", "catalog_food_revisions", "catalog_ingredients",
  "catalog_portions", "catalog_food_nutrients", "evidence_clock",
  "recipe_catalog", "recipe_catalog_items", "recipe_catalog_revisions", "recipe_catalog_steps",
]);
export function tokenCoachReads(ctx: ToolContext): SupabaseClient {
  return {
    from(table: string) {
      return {
        select(columns: string, options?: { head?: boolean; count?: "exact" }) {
          let query = ctx.admin.from(table).select(columns, options);
          if (table === "food_refs") {
            for (const relation of ["user_foods", "user_food_prefs"]) {
              if (columns.includes(relation)) query = query.eq(`${relation}.user_id`, ctx.userId);
            }
            return query;
          }
          if (table === "food_allergen_evidence") {
            return query.or(`user_id.is.null,user_id.eq.${ctx.userId}`);
          }
          if (SHARED_READ_ONLY_TABLES.has(table)) return query;
          return query.eq("user_id", ctx.userId);
        },
      };
    },
    rpc(name: string, args: Record<string, unknown>) {
      if (name === "catalog_search") return Promise.resolve({ data: [], error: null });
      if (name === "food_name_norm") return ctx.admin.rpc(name, args);
      throw new Error("Unsupported coach read");
    },
  } as unknown as SupabaseClient;
}
