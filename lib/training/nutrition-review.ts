import { z } from "zod";

const [count, kcal] = [z.int().min(0).max(28), z.number().positive()];
const estimate = z.strictObject({
  status: z.enum(["burn_in", "held", "estimating", "blocked"]), kcal: kcal.nullable(),
  low: z.number().finite().nullable(), high: z.number().finite().nullable(),
  qualifiedDays: count, weighInCount: count, missingIntake: count,
  reason: z.string().nullable(), dataWeight: z.number().min(0).max(1),
});
const pending = z.object({
  id: z.uuid(), weekStart: z.iso.date(), createdAt: z.string(), status: z.literal("pending"), basedOnEstimateId: z.uuid().nullable(),
  proposed: z.object({
    kcalTrain: kcal, kcalRest: kcal, proteinG: z.number().nonnegative(), fatG: z.number().nonnegative(),
    carbG: z.number().nonnegative(), deltaKcalTrain: z.number(), deltaKcalRest: z.number(), raisedToFloor: z.boolean(),
  }),
});
export const nutritionReviewSchema = z.strictObject({
  date: z.iso.date(), target: z.strictObject({ rev: z.int().positive(), training: kcal, rest: kcal }).nullable(),
  current: estimate.nullable(), partial: estimate.nullable(), stale: estimate.nullable(), proposal: pending.nullable(),
});
export type NutritionReviewData = z.infer<typeof nutritionReviewSchema>;
export type Estimate = z.infer<typeof estimate>;
