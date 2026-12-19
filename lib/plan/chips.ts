/** Typed Plan-sheet chip requests (deterministic code path, no coach LLM call). Pure. */
import { z } from "zod";
import type { ComposedMeal } from "@/lib/coach/compose";
import type { SuggestInput } from "@/lib/coach/executors";
import { MEAL_SLOT_IDS, type MealSlotId } from "@/lib/coach/types";
import type { RulesStamp } from "@/lib/foods/world/rules-stamp";
import { QUICK_MINUTES } from "@/lib/plan/prep-minutes";
import type { QuickPick } from "@/lib/plan/quick-picks";
import type { Provenance } from "@/lib/types";

export const PLAN_CHIPS = ["choose", "protein", "quick15", "light", "on_hand", "surprise"] as const;
export type PlanChip = (typeof PLAN_CHIPS)[number];
export const CHIP_OF: Readonly<Record<QuickPick, PlanChip>> = {
  "Choose for me": "choose", "High protein": "protein", "Ready in 15 min": "quick15",
  "Something light": "light", "Use what I have": "on_hand", "Surprise me": "surprise",
};
export const LIGHT_SCALE = 0.75;
export { QUICK_MINUTES };
export const MAX_EXCLUDE_IDS = 40;
export const MAX_STATED_FOODS = 15;

export function capExcludeIds(ids: readonly string[]): string[] {
  const kept: string[] = [];
  let bytes = 0;
  for (const id of [...ids].reverse()) {
    bytes += new TextEncoder().encode(id).length + 3;
    if (kept.length === MAX_EXCLUDE_IDS || bytes > 600) break;
    kept.unshift(id);
  }
  return kept;
}

export const planIdeasRequestSchema = z.object({
  chip: z.enum(PLAN_CHIPS), slot: z.enum(MEAL_SLOT_IDS), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  zone: z.string().min(1).max(64),
  excludeIds: z.array(z.string().min(1).max(400)).max(MAX_EXCLUDE_IDS).optional(),
  stated: z.array(z.string().trim().min(1).max(80)).max(MAX_STATED_FOODS).optional(),
}).strict();
export type PlanIdeasRequest = z.infer<typeof planIdeasRequestSchema>;

export const ON_HAND_SOURCES = ["stated", "pantry_photo", "pantry", "list", "favored"] as const;
export type OnHandSource = (typeof ON_HAND_SOURCES)[number];
export const ON_HAND_COPY: Readonly<Record<OnHandSource, string>> = {
  stated: "From what you told me", pantry_photo: "From your pantry photo", pantry: "From your pantry",
  list: "On your shopping list", favored: "From your Favorites",
};
export const ON_HAND_EMPTY_MESSAGE = "I don’t know what you have yet. Type what’s in your kitchen in the box, or add items to your pantry.";
export const ON_HAND_NO_FIT_MESSAGE = "Nothing you have on hand makes a meal that fits this slot. Here are ideas from your Favorites.";
export const NO_QUICK_MESSAGE = "None of the meals I can build for this slot is ready in 15 minutes.";
export type PlanIdeasResponse = {
  cards: ComposedMeal[]; message?: string; offer?: "add_items"; provenance: Provenance;
  chip: PlanChip; serverMs: number; minutesSource?: "engine"; rules?: RulesStamp | null;
};

const CHIP_MODS: Partial<Record<PlanChip, Partial<Omit<SuggestInput, "slot">>>> = {
  protein: { proteinFirst: true }, quick15: { maxMinutes: QUICK_MINUTES },
  light: { sizeScale: LIGHT_SCALE }, on_hand: { onHandOnly: true }, surprise: { novelty: true },
};
export const chipInput = (req: Pick<PlanIdeasRequest, "chip" | "slot" | "date" | "excludeIds">): SuggestInput & { slot: MealSlotId } => ({
  kind: "meal", count: 3, fitRemaining: true, slot: req.slot, date: req.date, plateTitles: true,
  ...(req.excludeIds?.length ? { excludeIds: req.excludeIds } : {}), ...CHIP_MODS[req.chip],
});
