import type { CoachAction } from "@/lib/coach/actions";
import { favorRefusedLine } from "@/lib/coach/actions/confirm";
import type { FoodSearchBlockV1 } from "@/lib/coach/ui-blocks";

type Row = FoodSearchBlockV1["results"][number];

/** What a Favor tap says instead of marking; `action` is the proposal it queues, if any (JG-001). */
export type FavorHold = { action?: CoachAction; tone: "error" | "neutral"; title: string };

/** The same food as an `add_to_eats` action the gate holds for a Confirm (lib/coach/actions/confirm.ts). */
export function askToFavor(row: Row, verdict: "blocked" | "unverified"): FavorHold {
  return { tone: "neutral", title: `${row.name} needs your OK. Use Confirm below.`,
    action: { kind: "add_to_eats", actionId: crypto.randomUUID(), name: row.name, foodRefId: row.foodRefId,
      catalogFoodRevisionId: Number(row.revisionId) || null, kcalPer100g: row.kcalPer100g ?? null,
      proteinPer100g: null, carbsPer100g: null, fatPer100g: null, verdict, flagged: [] } };
}

/** Null only for a food the server cleared; every other Favor tap marks nothing. */
export function favorHold(row: Row): FavorHold | null {
  if (row.favor === "refused") return { tone: "error", title: favorRefusedLine(row.name) };
  // No clearance: a card from before this check, or rules that could not be read. The search never
  // judged the food, so a Confirm could override a food rule. Nor may one lift a block the card
  // itself shows, unless that block is only the person's own Avoid mark.
  if (!row.favor || (row.blocked && row.favor !== "avoid")) return { tone: "error",
    title: `Search for ${row.name} again to check it against your food rules.` };
  if (row.favor === "allowed") return null;
  return askToFavor(row, row.favor === "avoid" ? "blocked" : "unverified");
}
