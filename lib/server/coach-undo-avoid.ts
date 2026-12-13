/**
 * JG-002: a server Undo does not bring back food whose name is on Avoid, or that a hard rule or an
 * allergy refuses, now. The phone asks about its own Avoid marks before it calls (lib/coach/plan-write.ts);
 * this covers the rules, and the phone that has no token or has not seen the mark yet. Only a meal's
 * previous lines can come back this way: a skip, a restore, or a whole-meal swap. A plan-following
 * meal is the plan's own and is drawn from admitted foods.
 *
 * A stored line carries no food id, so each is judged by its name: every own food and every active
 * catalog food of exactly that name, else the food search's first answer (JG-019). All of them must pass, on their
 * evidence and on the line's own words; a food nobody can clear stays away. A recipe is judged by its
 * ingredients, and stays away from an account with an Avoid list when nothing says what is in it. An
 * account with no hard rule needs the Avoid list only, but a lookup that failed refuses there too.
 *
 * Read just before `perform_coach_undo`, not inside it: a rule saved between the two is not seen.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { newLines } from "@/lib/coach/line-diff";
import { avoidFamilies, inAvoidFamily } from "@/lib/foods/world/admission";
import { HttpError } from "@/lib/server/auth";
import { readAvoidNames } from "@/lib/server/avoid-list";
import { fetchAllChunked, fetchAllRows } from "@/lib/server/paged-read";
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

/** The refs of the foods a line's name can stand for: every page of each read (JG-019), and any failed
 *  page throws, so it never reads as "no such food". The caller's own client.
 *  A catalog food that was on a meal has a ref, so one without a ref is not the food this line was. */
async function refsNamed(client: SupabaseClient, userId: string, name: string): Promise<string[]> {
  const exact = name.trim().replace(/[\\%_]/g, "\\$&");
  const [own, named] = await Promise.all([
    fetchAllRows<{ id: string }>((from, to) => client.from("user_foods").select("id")
      .eq("user_id", userId).is("deleted_at", null).ilike("name", exact).order("id").range(from, to)),
    // Served by catalog_food_revisions_trgm on `description`.
    fetchAllRows<{ catalog_food_id: number }>((from, to) => client.from("catalog_food_revisions")
      .select("id,catalog_food_id").eq("is_active", true).ilike("description", exact).order("id").range(from, to)),
  ]);
  let catalog = named.map((row) => row.catalog_food_id);
  if (catalog.length === 0 && own.length === 0) {
    const { hits } = await (await import("@/lib/server/catalog")).searchFoods(client, { q: name, limit: 25 });
    catalog = hits.slice(0, 1).map((hit) => hit.catalogFoodId);
  }
  const refs = (kind: "user" | "catalog", column: string, ids: (string | number)[]) =>
    fetchAllChunked<string | number, { id: string }>(ids, (batch, from, to) => client.from("food_refs").select("id")
      .eq("kind", kind).in(column, batch).order("id").range(from, to));
  return (await Promise.all([refs("user", "user_food_id", own.map((row) => row.id)),
    refs("catalog", "catalog_food_id", [...new Set(catalog)])])).flat().map((row) => row.id);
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
  const failed = found.find((line) => line.status === "rejected");
  if (failed) throw unread(failed.reason);
  if (!hasActiveRules(context.profile, NO_AVOID, context.evidence.preferenceFlags)) return null;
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
  const previous = asRecord(back.previous);
  const recipe = String(previous?.baseMealId ?? "").startsWith("recipe:");
  if (recipe && families.size > 0) {
    const inside = Array.isArray(previous?.ruleIngredients)
      ? previous.ruleIngredients.filter((name): name is string => typeof name === "string") : [];
    const avoided = inside.find((name) => inAvoidFamily([name], families));
    if (avoided) throw new HttpError(409, "undo_avoid", `${avoided} is on your Avoid list now, ${left}`);
    if (inside.length === 0) {
      throw new HttpError(409, "undo_rules", `I can’t check ${returning[0]} against your food rules, ${left}`);
    }
  }
  const refusal = await ruleRefusal(client, userId, returning, recipe);
  if (refusal) throw new HttpError(409, "undo_rules", refusal);
}
