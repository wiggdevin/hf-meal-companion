import { z } from "zod";
import { creditLink, MAX_LINK_CHARS, MAX_SERVINGS, MAX_STEP_CHARS, MAX_STEPS } from "@/lib/social/recipe";

const recipePayloadSchema = z.object({
  title: z.string().trim().min(1).max(120),
  kcal: z.number().min(0).max(10000).nullable().optional(), proteinG: z.number().min(0).max(1000).nullable().optional(),
  carbsG: z.number().min(0).max(1000).nullable().optional(), fatG: z.number().min(0).max(1000).nullable().optional(),
  ingredients: z.array(z.object({
    name: z.string().trim().min(1).max(120), grams: z.number().positive().max(10000).nullable().optional(),
  })).max(30).optional(),
  servings: z.number().int().min(1).max(MAX_SERVINGS).nullable().optional(),
  steps: z.array(z.string().trim().min(1).max(MAX_STEP_CHARS)).max(MAX_STEPS).optional(),
  credit: z.object({
    name: z.string().trim().min(1).max(80),
    url: z.string().max(MAX_LINK_CHARS).refine((url) => creditLink(url) !== null, "The link of the recipe has to be an https page.")
      .transform((url) => creditLink(url)!.href).nullable().optional(),
  }).nullable().optional(),
});
/** What the author of a post types, and can change later. */
export const postTextFields = {
  caption: z.string().trim().min(1).max(800), tribe: z.enum(["sweet", "salty"]), city: z.string().trim().max(60).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(32)).max(12).optional(),
  recipePayload: recipePayloadSchema.nullable().optional(), mealCostCents: z.number().int().min(0).max(50000).nullable().optional(),
};
