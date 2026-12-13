/**
 * One date's plates as the server knows them, for a connected agent (JA-002 step a).
 *
 * The phone fills a slot that holds nothing saved from its own verified food set, and that plate is
 * stored only once the person edits or ticks it. This calls the same `resolveDay` with no food set,
 * so it generates nothing: a slot with nothing saved is reported as the phone's to fill.
 * Design: docs/audit/jados-actions/mcp-meal-tools.md.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { RECIPE_UNCHECKED } from "@/lib/foods/rule-marks";
import { withAcceptedRecipeSelections } from "@/lib/recipes/accepted-overlay";
import { resolveDay } from "@/lib/resolve";
import { acceptedSelectionFromRow } from "@/lib/server/accepted-selections";
import { HttpError } from "@/lib/server/auth";
import { loggedEntries, readServerDay } from "@/lib/server/day-context";
import { eatenPlannedMeals } from "@/lib/server/eaten-meals";
import { recipeAccessEnabled } from "@/lib/server/recipe-access";
import { acceptedSelectionRuleMarks } from "@/lib/server/recipe-candidates";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import type { ResolvedSlot, RuleMark, SlotOverride, Store } from "@/lib/types";

const NO_PLATE = { name: null, items: [], kcal: null, protein: null, carbs: null, fat: null };
const PHONE_NOTE = "Slots marked chosen_on_phone hold nothing saved. The person's Today may show a generated meal there that the server does not know.";

/** The date's accepted recipes, each with its verdict under the account's current rules. */
async function acceptedSelections(client: SupabaseClient, userId: string, date: string,
  eaten: (slot: string) => boolean): Promise<AcceptedRecipeSelection[]> {
  if (!recipeAccessEnabled(userId)) return [];
  const { data, error } = await client.from("recipe_plan_selections").select("*")
    .eq("user_id", userId).eq("local_date", date).is("superseded_at", null).order("slot_id");
  if (error) throw error;
  const open = (data ?? []).map(acceptedSelectionFromRow).filter((row) => !eaten(row.slotId));
  if (open.length === 0) return [];
  const marks = await acceptedSelectionRuleMarks(client, userId, open);
  return open.map((row) => ({ ...row, ruleMark: marks.has(row.id) ? marks.get(row.id) ?? null
    : { verdict: "unknown" as const, reason: RECIPE_UNCHECKED } }));
}

/**
 * Blocked by a live Avoid mark first; then the verdict the server just computed, but only for a plate
 * the accepted recipe really replaced. The recipe's id alone is no proof: an edited plate keeps it.
 */
function slotRuleMark(slot: ResolvedSlot, saved: SlotOverride | undefined, shown: SlotOverride | undefined): RuleMark | null {
  const replaced = shown !== saved && shown?.ruleMark !== undefined;
  if (!replaced || slot.ruleMark?.verdict === "blocked") return slot.ruleMark ?? null;
  return shown.ruleMark ?? null;
}

export async function previewDay(client: SupabaseClient, userId: string, date: string) {
  const [read, logged] = await Promise.all([
    readServerDay(client, userId, date), loggedEntries(client, userId, date)]);
  if (read.error) throw read.error;
  if (read.planUnreadable) {
    throw new HttpError(409, "plan_unreadable", "This day's saved plan could not be read. Open it in the app.");
  }
  const stored = { ...(read.store.days[date] ?? { date }), extras: logged.map(({ entry }) => entry) };
  const selections = await acceptedSelections(client, userId, date, (slot) => !!stored.eaten?.[slot as keyof typeof stored.eaten]);
  const store: Store = withAcceptedRecipeSelections(
    { ...read.store, days: { ...read.store.days, [date]: stored } }, selections);
  const day = resolveDay(store, date);
  const eaten = new Map(eatenPlannedMeals(stored).map((meal) => [meal.slot, meal]));

  const slots = day.slots.map((slot) => {
    const base = { slot: slot.slot, label: slot.label, time: slot.time, ...(slot.note ? { note: slot.note } : {}) };
    if (slot.eaten) {
      const meal = eaten.get(slot.slot);
      // No planned row: a log under this slot is the record of the meal (get_today lists it).
      if (!meal) return { ...base, state: "eaten" as const, ...NO_PLATE, counted_in_log: true };
      const { source: _source, slot: _slot, ...plate } = meal;
      void _source; void _slot;
      return { ...base, state: "eaten" as const, ...plate };
    }
    const override = store.days[date]?.itemOverrides?.[slot.slot];
    if (!slot.meal) {
      return { ...base, state: override?.cleared ? "cleared" as const : "chosen_on_phone" as const, ...NO_PLATE };
    }
    const { kcal, protein, carbs, fat } = slot.components.length > 0 ? slot.macros : NO_PLATE;
    return { ...base, state: "planned" as const, name: slot.meal.name,
      items: slot.components.map((line) => ({ name: line.name, qty: line.qty, unit: line.unit, kcal: line.macros.kcal })),
      kcal, protein, carbs, fat, ruleMark: slotRuleMark(slot, stored.itemOverrides?.[slot.slot], override) };
  });
  const complete = slots.every((slot) => slot.state !== "chosen_on_phone");
  return { date, status: day.targets ? "ready" : "needs_profile", dayType: day.dayType, targets: day.targets,
    slots, complete, ...(complete ? {} : { note: PHONE_NOTE }),
    computedFrom: { planRev: read.planRev, settingsRev: read.settingsRev, targetRev: read.targetRev } };
}
