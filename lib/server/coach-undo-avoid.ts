/**
 * JG-002: a server Undo does not bring back food whose name is on Avoid, or that a hard rule or an
 * allergy refuses, now. The phone asks about its own Avoid marks before it calls (lib/coach/plan-write.ts);
 * this covers the rules, and the phone that has no token or has not seen the mark yet. Only a meal's
 * previous lines can come back this way: a skip, a restore, or a whole-meal swap. A plan-following
 * meal is the plan's own and is drawn from admitted foods.
 *
 * A stored line carries no food id, so each is judged by its name, as Dash grounds one: the account's
 * own foods of that name, else the catalog's first answer. It must pass on their evidence and on its
 * own words; a food nobody can clear stays away. An account with no hard rule needs the Avoid list only.
 *
 * Read just before `perform_coach_undo`, not inside it: a rule saved between the two is not seen. A
 * name can stand for another food than the one that was on the meal, and for an account that has only
 * an Avoid list a recipe is judged by its title (register: JG-002, open).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { newLines } from "@/lib/coach/line-diff";
import { avoidFamilies, inAvoidFamily } from "@/lib/foods/world/admission";
import { HttpError } from "@/lib/server/auth";
import { readAvoidNames } from "@/lib/server/avoid-list";
import { loadShoppingRuleContext } from "@/lib/server/shopping-rule-marks";
import { hasActiveRules, shoppingRuleMark, type MarkableItem } from "@/lib/shopping/rule-marks";
import type { FoodComponent } from "@/lib/types";

const NO_AVOID = { refIds: new Set<string>(), names: new Set<string>(), foodDbIds: new Set<string>() };

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" ? value as Record<string, unknown> : null;

/** The lines a stored slot override shows; none when it is hidden or follows the plan. */
function shownLines(value: unknown): FoodComponent[] {
  const override = asRecord(value);
  if (!override || override.cleared === true || override.removed === true || override.followPlan === true
    || !Array.isArray(override.components)) return [];
  return override.components.flatMap((line) => {
    const row = asRecord(line);
    return typeof row?.name === "string"
      ? [{ ...row, macros: asRecord(row.macros) ?? {} } as unknown as FoodComponent] : [];
  });
}

const left = "so Undo left that meal alone.";
const unread = (cause: unknown) => new HttpError(500, "undo_store_failed",
  "Could not check your food rules. Try again.", { cause });

/** The refs of the foods a line's name stands for. Any failed read throws. The caller's own client. */
async function refsNamed(client: SupabaseClient, userId: string, name: string): Promise<string[]> {
  const exact = name.trim().replace(/[\\%_]/g, "\\$&");
  const own = await client.from("user_foods").select("id")
    .eq("user_id", userId).is("deleted_at", null).ilike("name", exact);
  if (own.error) throw own.error;
  const ids = (own.data as { id: string }[]).map((row) => row.id);
  const hit = ids.length > 0 ? null : (await (await import("@/lib/server/catalog"))
    .searchFoods(client, { q: name, limit: 1 })).hits[0];
  if (ids.length === 0 && !hit) return [];
  const refs = client.from("food_refs").select("id");
  const found = await (hit ? refs.eq("kind", "catalog").eq("catalog_food_id", hit.catalogFoodId)
    : refs.eq("kind", "user").in("user_food_id", ids));
  if (found.error) throw found.error;
  return (found.data as { id: string }[]).map((row) => row.id);
}

/** Why the hard rules and allergies of now keep one of these foods away, or null. */
async function ruleRefusal(client: SupabaseClient, userId: string, names: readonly string[],
  recipe: boolean): Promise<string | null> {
  const found = await Promise.allSettled(names.map(async (name) => ({ name,
    items: (await refsNamed(client, userId, name)).map((foodRefId): MarkableItem => ({ name, identity: {
      foodRefId, catalogFoodRevisionId: null, purchaseState: "as_purchased", variantKey: "default" } })) })));
  const lines = found.flatMap((line) => line.status === "fulfilled" ? [line.value] : []);
  const context = await loadShoppingRuleContext(client, userId, lines.flatMap((line) => line.items));
  if (!context.profile || !context.avoid || context.evidence.status !== "ready") throw unread("rules");
  if (!hasActiveRules(context.profile, NO_AVOID, context.evidence.preferenceFlags)) return null;
  const failed = found.find((line) => line.status === "rejected");
  if (failed) throw unread(failed.reason);
  for (const { name, items } of lines) {
    const marks = [{ name, identity: null }, ...items].map((item) => shoppingRuleMark(item, context));
    if (marks.some((mark) => mark?.verdict === "blocked")) {
      return `${name} goes against your food rules now, ${left}`;
    }
    // A recipe is its ingredients, which its one line on the meal does not name.
    if (recipe || items.length === 0 || marks.some((mark) => mark !== null)) {
      return `I can’t check ${name} against your food rules, ${left}`;
    }
  }
  return null;
}

/**
 * Refuses (409 `undo_avoid`, `undo_rules`) when the override this Undo puts back shows more of a
 * food that may not be on the meal now: a line that is not there, a second copy, a larger amount.
 */
export async function assertNoAvoidedReturn(
  client: SupabaseClient, userId: string, back: { previous: unknown; applied: unknown },
): Promise<void> {
  const returning = [...new Set(newLines(shownLines(back.applied), shownLines(back.previous))
    .flatMap(({ line, more }) => more ? [line.name] : []))];
  if (returning.length === 0) return;
  let families: Set<string>;
  try { families = avoidFamilies(await readAvoidNames(client, userId)); }
  catch (error) {
    throw new HttpError(500, "undo_store_failed", "Could not check your Avoid list. Try again.", { cause: error });
  }
  const held = returning.find((name) => inAvoidFamily([name], families));
  if (held) throw new HttpError(409, "undo_avoid", `${held} is on your Avoid list now, ${left}`);
  const recipe = String(asRecord(back.previous)?.baseMealId ?? "").startsWith("recipe:");
  const refusal = await ruleRefusal(client, userId, returning, recipe);
  if (refusal) throw new HttpError(409, "undo_rules", refusal);
}
