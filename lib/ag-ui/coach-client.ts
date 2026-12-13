import type { SupabaseClient } from "@supabase/supabase-js";
import type { ToolContext } from "@/lib/mcp/expenditure-tools";

const SHARED_READ_ONLY_TABLES = new Set([
  "catalog_versions", "catalog_foods", "catalog_food_revisions", "catalog_ingredients",
  "catalog_portions", "catalog_food_nutrients", "evidence_clock",
  "recipe_catalog", "recipe_catalog_items", "recipe_catalog_revisions", "recipe_catalog_steps",
]);

/**
 * A PAT has no session. In particular, coach history and sequence reads normally rely on RLS.
 * Give the session slot only SELECTs with a mandatory owner predicate. A new ownerless relation
 * fails closed until reviewed. The normal privileged slot still owns the governed coach save.
 */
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
            // Catalog allergen evidence rows have user_id IS NULL; keep both catalog and owner rows.
            return query.or(`user_id.is.null,user_id.eq.${ctx.userId}`);
          }
          if (SHARED_READ_ONLY_TABLES.has(table)) return query;
          return query.eq("user_id", ctx.userId);
        },
      };
    },
    rpc(name: string, args: Record<string, unknown>) {
      // catalog_search derives family marks from auth.uid(). Never offer its unmarked results
      // without a JWT. The coach can still find the account's own foods.
      if (name === "catalog_search") return Promise.resolve({ data: [], error: null });
      if (name === "food_name_norm") return ctx.admin.rpc(name, args);
      throw new Error("Unsupported coach read");
    },
  } as unknown as SupabaseClient;
}
