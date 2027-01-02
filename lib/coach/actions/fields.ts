// Shared strict zod field pieces and grounded food shapes for coach actions.
import { z } from "zod";
import { SAME_NAME_CAP } from "@/lib/foods/base-name";
import { SLOT_IDS } from "@/lib/coach/types";
import { policyMarkSchema, sanityAnnotationSchema, typicalServingSchema, type PolicyMark } from "@/lib/coach/ui-blocks";
import type { SanityAnnotation, TypicalServing } from "@/lib/log/sanity-types";
import { deriveMealTitle, sanitizeMealTitle } from "@/lib/coach/meal-title";

export { roleAdviceSchema } from "@/lib/coach/ui-blocks";
export const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const CLOCK_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
export const MAX_ITEM_GRAMS = 2000;
export const foodName = z.string().min(1).max(120);
export const grams = z.number().positive().max(MAX_ITEM_GRAMS);
export const actionItem = z.object({ name: foodName, grams });
export const localDate = () => z.string().regex(LOCAL_DATE, "must be YYYY-MM-DD");
export const clockTime = () => z.string().regex(CLOCK_TIME, "must be HH:MM");
/** The date that the model wrote, "Tue 2027-03-09" too. One that was filled in for it is not the model's. */
export const writtenDate = (value: unknown): string | undefined => (typeof value === "string" ? /\d{4}-\d\d-\d\d/.exec(value)?.[0] ?? value : undefined);
export const LOG_SLOT_IDS = [...SLOT_IDS, "snack"] as const;
export type LogSlot = (typeof LOG_SLOT_IDS)[number];
export type PlanSlot = (typeof SLOT_IDS)[number];

export const mealTitle = z.preprocess((v) => typeof v === "string" ? sanitizeMealTitle(v) : v, z.string().min(1).max(40));

export function withDerivedTitle(action: Record<string, unknown>): Record<string, unknown> {
  const items = Array.isArray(action.items)
    ? action.items.filter((i): i is { name: string } => typeof i === "object" && i !== null && typeof (i as { name?: unknown }).name === "string")
    : [];
  return { ...action, title: action.title === undefined ? deriveMealTitle(items) : action.title };
}

export const describedEnum = (values: readonly string[]): z.ZodString =>
  z.string().describe(`Allowed values: ${values.map((v) => `"${v}"`).join(", ")}; "" means absent.`);

export type GroundedActionItem = {
  name: string; grams: number; foodRefId: string; catalogFoodRevisionId: number | null;
  kcalPer100g: number | null; proteinPer100g: number | null; carbsPer100g: number | null; fatPer100g: number | null;
  verdict: "allowed" | "blocked" | "unverified"; marks?: PolicyMark[];
  sanity?: SanityAnnotation; typicalServing?: TypicalServing;
};
export type GroundedNamedFood = Omit<GroundedActionItem, "grams" | "sanity" | "typicalServing">;
export type GroundedRoleAdvice = {
  foodRefId: string; suggestedRole: "protein_anchor" | "carb_source" | "fat_source" | "produce_or_free" | "mixed_dish";
  proposedRole?: "protein" | "carb" | "fat" | null; currentRole?: "protein" | "carb" | "fat" | null;
  reason?: string; confidence: number; requiresConfirmation: boolean;
};
export type GroundedBase = { actionId: string; flagged: string[]; reviewWithRoutine?: true };

export const groundedNamedFoodSchema = z.object({
  name: foodName, foodRefId: z.uuid(), catalogFoodRevisionId: z.number().int().nullable(),
  kcalPer100g: z.number().nullable(), proteinPer100g: z.number().nullable(),
  carbsPer100g: z.number().nullable(), fatPer100g: z.number().nullable(),
  verdict: z.enum(["allowed", "blocked", "unverified"]),
  marks: z.array(policyMarkSchema).max(40).optional(),
});
export const groundedActionItemSchema = groundedNamedFoodSchema.extend({
  grams, sanity: sanityAnnotationSchema.optional(), typicalServing: typicalServingSchema.optional(),
});
export const sameNameRefs = z.array(z.uuid()).max(SAME_NAME_CAP).optional();
export const groundedBaseSchema = { reviewWithRoutine: z.literal(true).optional(), actionId: z.string().min(1).max(64), flagged: z.array(foodName).max(8) };
