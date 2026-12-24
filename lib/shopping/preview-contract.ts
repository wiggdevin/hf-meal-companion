import { z } from "zod";
import type { RecipeCandidate, RecipeNutrient } from "@/lib/recipe-catalog/types";
import type { AdaptedLine, AdaptationIssue } from "@/lib/recipes/adapt";
import type { Macros, RuleMark } from "@/lib/types";
import { MAX_DINERS, MEAL_PEOPLE_KEYS } from "./diners";
import type { PlanPreview } from "./planner";
import type { PriceSummary } from "./pricing";
import { DAY_MS } from "./shared";
import { PRICE_MODES, type ShoppingLine, type ShoppingPeriod, type ShoppingPurchaseWindow } from "./types";

const date = z.iso.date();
const id = z.uuid();
const timezone = z.string().min(1).max(80).refine((v) => { try { new Intl.DateTimeFormat("en", { timeZone: v }); return true; } catch { return false; } });
const identity = z.object({
  foodRefId: id.nullable(), foodDbId: z.string().max(120).nullable().optional(),
  catalogFoodRevisionId: z.number().int().positive().nullable(),
  purchaseState: z.enum(["raw", "cooked", "ready_to_eat", "as_purchased"]),
  variantKey: z.string().min(1).max(120),
}).refine((v) => Boolean(v.foodRefId || v.foodDbId));
const mealPeople = z.partialRecord(z.enum(MEAL_PEOPLE_KEYS), z.number().int().positive().max(MAX_DINERS)).nullable();
const periodDraft = z.object({
  startDate: date, endDate: date, timezone, people: z.number().int().positive().max(MAX_DINERS),
  mealPeople: mealPeople.optional(), mealCoverage: z.array(z.string().min(1).max(80)).min(1).max(6),
  mode: z.enum(["simple", "balanced"]), priceMode: z.enum(PRICE_MODES).optional(),
  effort: z.enum(["none", "minimal", "standard"]), maxActiveMinutes: z.number().int().nonnegative().max(1440).nullable(),
  variety: z.enum(["repeat_friendly", "balanced", "high"]), budgetAmount: z.number().nonnegative().max(1_000_000).nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/).nullable(), locale: z.string().max(80).nullable(),
  lockMode: z.enum(["none", "ingredients", "available_quantities"]),
}).strict().refine((r) => r.startDate <= r.endDate && (Date.parse(r.endDate) - Date.parse(r.startDate)) / DAY_MS <= 30);

export const mealSlot = z.enum(["meal-1", "meal-2", "meal-3", "meal-4", "meal-5", "meal-6"]);
export const recipePreviewBody = z.object({ date, slotId: mealSlot, servingFraction: z.number().finite().positive().max(2).optional() }).strict();
export const recipePlanBody = z.object({ previewId: id, requestId: id, acceptApproximate: z.boolean() }).strict();
export const shoppingPreviewBody = z.object({
  periodId: id.optional(), expectedRevision: z.number().int().positive().optional(),
  draft: periodDraft, basket: z.array(identity).max(100), excludeRecipeIds: z.array(id).max(50).optional(), today: date.optional(),
}).strict().refine((v) => Boolean(v.periodId) === (v.expectedRevision !== undefined));
export const shoppingAcceptBody = z.object({ previewId: id, requestId: id }).strict();

export type RecipeAuthority = { targetRevisionId: string; targetRevision: number; rulesFingerprint: string; planRevision: number; stateRevision: number };
export type RecipePreviewResult = {
  previewId: string; recipe: RecipeCandidate; servingFraction: number;
  ingredientSnapshot: AdaptedLine[]; nutritionSnapshot: Record<string, RecipeNutrient>;
  gap: Record<keyof Macros, number | null>; mealTarget: Macros | null;
  exactFitAvailable: boolean; approximateFitAvailable: boolean; evidenceIssues: AdaptationIssue[];
  authority: RecipeAuthority; ruleMark?: RuleMark | null; ruleFlags?: string[];
};
export type AcceptedRecipeSelection = {
  id: string; localDate: string; slotId: string; recipeId: string; recipeRevisionId: string;
  recipeName: string; servingFraction: number; ingredientSnapshot: AdaptedLine[];
  nutritionSnapshot: Record<string, RecipeNutrient>; exactFitAvailable: boolean; approximateFitAvailable: boolean;
  evidenceIssues: AdaptationIssue[]; planRevision: number; baselineSwap?: unknown; baselineOverride?: unknown;
  acceptedAt?: string; batchId?: string | null; servingsConsumed?: number; preparedOn?: string;
  reuseLimitDays?: 3; storageGuidance?: string; ruleMark?: RuleMark | null;
  ruleMarkEpoch?: number; ruleMarkVerdictEpoch?: number; ruleMarkRulesKey?: string;
  steps?: { seq: number; text: string }[]; keptSelectionId?: string; proteinGapGrams?: number | null;
};
export type ShoppingAuthority = Omit<RecipeAuthority, "planRevision"> & {
  periodRevision: number | null; pantryFingerprint: string; listFingerprint: string;
};
export type ShoppingPreviewResult = Pick<PlanPreview, "windows" | "replenishment" | "unmetPins" | "unfilledSlots" | "proposedAdditions" | "compromise"> & {
  previewId: string; period: ShoppingPeriod; choices: AcceptedRecipeSelection[]; lines: ShoppingLine[];
  informationalIssues: string[]; blockingIssues: string[]; authority: ShoppingAuthority;
  price: PlanPreview["shopping"]["price"]; priceSummary?: PriceSummary;
};
export type ShoppingAcceptResult = {
  period: ShoppingPeriod | null; lines: ShoppingLine[]; purchaseWindows: ShoppingPurchaseWindow[];
  selections: AcceptedRecipeSelection[]; priceSummary?: PriceSummary;
};
