import { isFoodKey } from "@/lib/meals/food-key";
import { shownReasonChips } from "@/lib/meals/reason-chips";
import { z } from "zod";
import { calendarEventsBlockV1Schema } from "@/lib/coach/blocks/calendar-events";
import { gutCheckinBlockV1Schema } from "@/lib/coach/blocks/gut-checkin";
import { photosBlockV1Schema } from "@/lib/coach/blocks/photos";
import { postDraftBlockV1Schema } from "@/lib/coach/blocks/post-draft";
import { productsBlockV1Schema } from "@/lib/coach/blocks/products";
import type { SanityAnnotation, SanityWarning, TypicalServing } from "@/lib/log/sanity-types";
import { HARD_BASES, RULE_STRENGTHS } from "@/lib/policy/profiles/types";
import { provenanceSchema } from "@/lib/provenance";
import { DAILY_MOVEMENTS } from "@/lib/profile/activity-infer";
import { validateRate } from "@/lib/profile/rate-goal";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";

export type { SanityAnnotation, TypicalServing } from "@/lib/log/sanity-types";

const idStr = z.string().min(1), str = (max: number) => z.string().min(1).max(max), optStr = (max: number) => z.string().max(max).optional();
const nonNeg = (max: number) => z.number().finite().nonnegative().max(max), pos = (max: number) => z.number().positive().max(max);
const finNonNeg = z.number().finite().nonnegative(), finPos = z.number().finite().positive(), numNull = z.number().nullable();
const unitScore = z.number().min(0).max(1), g5k = nonNeg(5000), num0 = (max: number) => z.number().min(0).max(max);
const posInt = z.number().int().positive(), nonNegInt = z.number().int().nonnegative();
const macrosObj = z.object({ kcal: z.number(), protein: z.number(), carbs: z.number(), fat: z.number() });
const per100gRec = z.record(z.string(), numNull), blockHead = <K extends string>(kind: K) => ({ kind: z.literal(kind), v: z.literal(1), id: idStr });

export const sanityWarningSchema: z.ZodType<SanityWarning> = z.object({
  itemId: str(160), kind: z.enum(["not_food", "portion"]), message: str(240), suggestedGrams: pos(5000).optional(),
  level: z.enum(["tiny", "implausible", "not_food", "far_too_small", "small", "typical", "large", "far_too_large"]),
});
export const sanityAnnotationSchema: z.ZodType<SanityAnnotation> = z.object({
  status: z.enum(["pending", "ok", "warn", "unknown"]), warnings: z.array(sanityWarningSchema).max(4),
});
export const typicalServingSchema: z.ZodType<TypicalServing> = z.object({ grams: pos(5000), label: str(160) });
const sanityFields = { sanity: sanityAnnotationSchema.optional(), typicalServing: typicalServingSchema.optional() };

export const policyMarkSchema = z.object({
  facet: str(160), p: unitScore.optional(),
  source: z.enum(["floor", "profile", "avoid", "ingredient", "category", "jev"]),
  outcome: z.enum(["present", "absent", "unknown"]),
});
export type PolicyMark = z.infer<typeof policyMarkSchema>;

const allergenFindingSchema = z.object({ allergen: str(80), outcome: z.enum(["present", "absent", "unknown"]), text: str(240) });
const policyVerdictSchema = z.object({
  verdict: z.enum(["allowed", "blocked", "unverified"]), reason: optStr(200),
  marks: z.array(policyMarkSchema).max(40).optional(),
  allergens: z.array(allergenFindingSchema.extend({ checkable: z.boolean() })).max(64).optional(),
});
const portionSchema = z.object({ id: z.number().int(), description: str(160), gramWeight: z.number().positive(), isDefault: z.boolean() });
const barcodeMatchSchema = z.object({
  foodRefId: idStr, catalogFoodId: posInt, revisionId: posInt, description: str(240), brand: z.string().max(160).nullable(),
  source: z.enum(["fdc_foundation", "fdc_sr_legacy", "fdc_fndds", "fdc_branded", "off"]),
  qualityClass: z.enum(["analytical", "survey", "label", "crowd"]), qualityFlags: z.array(z.string().max(80)),
  per100g: per100gRec, portions: z.array(portionSchema), ingredientsText: z.string().max(10_000).nullable(),
  allergenTags: z.array(z.string().max(80)), attribution: z.string().max(240).nullable(), policy: policyVerdictSchema, ...sanityFields,
});
export const barcodeDraftSchema = z.object({
  status: z.literal("resolved"), gtin14: z.string().regex(/^\d{14}$/), cached: z.boolean(),
  match: barcodeMatchSchema, provenance: provenanceSchema.optional(),
});
export type ResolvedBarcodeDraft = z.infer<typeof barcodeDraftSchema>;

export const roleAdviceSchema = z.object({
  foodRefId: z.uuid(),
  suggestedRole: z.enum(["protein_anchor", "carb_source", "fat_source", "produce_or_free", "mixed_dish"]),
  // Optional display fields keep older saved coach actions replayable.
  proposedRole: z.enum(["protein", "carb", "fat"]).nullable().optional(),
  currentRole: z.enum(["protein", "carb", "fat"]).nullable().optional(),
  reason: str(240).optional(), confidence: unitScore, requiresConfirmation: z.boolean(),
}).optional();

const draftItemSchema = z.object({
  seq: nonNegInt, label: str(160), foodRefId: idStr.nullable(), catalogFoodRevisionId: posInt.nullable(),
  grams: num0(5000), qty: num0(5000), unit: str(32), portionId: z.number().int().nullable(), confidence: unitScore,
  policy: policyVerdictSchema, autoResolved: z.boolean(), roleAdvice: roleAdviceSchema, ...sanityFields,
  alternatives: z.array(z.object({
    foodRefId: idStr, catalogFoodRevisionId: posInt.optional(), label: str(160), score: z.number(),
    grams: num0(5000).optional(), policy: policyVerdictSchema.optional().catch(undefined),
  })).max(3),
});
export const proposeDraftSchema = z.object({
  draftId: idStr, method: z.enum(["text", "voice", "label", "photo"]), items: z.array(draftItemSchema).max(20),
  labelFood: z.object({
    name: str(160), brand: optStr(120), per100g: per100gRec, ingredientsText: optStr(4000),
    allergenTags: z.array(z.string().max(80)), allergenWarnings: z.array(allergenFindingSchema).max(64).optional(),
  }).optional(),
  notes: z.array(z.string().max(200)).max(10), spend: z.object({ usedToday: nonNegInt, softCap: nonNegInt }),
  timings: z.object({ model: z.number().min(0), ground: z.number().min(0) }).optional(), provenance: provenanceSchema.optional(),
});
export const captureDraftSchema = z.union([barcodeDraftSchema, proposeDraftSchema]);
export type CaptureDraft = z.infer<typeof captureDraftSchema>;

export const logDraftBlockV1Schema = z.object({
  ...blockHead("log_draft"), source: z.enum(["barcode", "capture"]), method: z.enum(["photo", "label"]).optional(),
  localDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), capturedAt: z.iso.datetime({ offset: true }).optional(),
  capturedTz: str(64).optional(), slot: str(64).optional(), draft: captureDraftSchema,
  policy: z.object({ blocked: z.boolean(), reason: optStr(160), blockedItemIds: z.array(idStr).optional() }),
  status: z.enum(["pending", "committed", "dismissed"]), entryIds: z.array(idStr).optional(), provenance: provenanceSchema.optional(),
});

const isoDate = z.iso.date();
const BODY_TRENDS = ["sleep_trend", "steps_trend", "water_trend", "training_trend"] as const;
const CHARTS = ["weight_trend", "macros_today", "kcal_week", "macros_trend", ...BODY_TRENDS] as const;
const TIME_CHARTS = new Set<string>(["weight_trend", "kcal_week", "macros_trend", ...BODY_TRENDS]);
/** Their points can be unknown (null) or a day that is still going (partial). */
const OPEN_TRENDS = new Set<string>(["kcal_week", "macros_trend", ...BODY_TRENDS]);
const MAX_RANGE_DAYS = 90;

export const chartBlockV1Schema = z.object({
  ...blockHead("chart"), chart: z.enum(CHARTS),
  days: z.number().int().min(1).max(90).optional(), start: isoDate.optional(), end: isoDate.optional(),
  focus: z.enum(["protein", "carbs", "fat"]).optional(),
  series: z.array(z.object({
    label: str(80), points: z.array(z.object({ x: z.string().max(80), y: z.number().nullable(), partial: z.literal(true).optional() })).max(120),
  })).max(8),
  unit: z.string().max(32), caption: z.string().max(240), partial: z.boolean().optional(),
}).superRefine((b, ctx) => {
  const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
  if (b.chart === "macros_trend" && b.days !== undefined && b.days < 7) issue(["days"], "macros_trend days must be 7..90");
  if ((b.start === undefined) !== (b.end === undefined)) issue(["start"], "start and end come together");
  if (b.start && b.end) {
    if (b.start > b.end) issue(["start"], "start must not be after end");
    if (Date.parse(`${b.end}T00:00:00Z`) - Date.parse(`${b.start}T00:00:00Z`) > (MAX_RANGE_DAYS - 1) * 86_400_000) issue(["end"], `the range spans at most ${MAX_RANGE_DAYS} days`);
  }
  b.series.forEach((series, s) => series.points.forEach((pt, p) => {
    if (TIME_CHARTS.has(b.chart) && !isoDate.safeParse(pt.x).success) issue(["series", s, "points", p, "x"], "x must be an ISO date");
    if (b.start && b.end && (pt.x < b.start || pt.x > b.end)) issue(["series", s, "points", p, "x"], "x must lie inside start..end");
    if (!OPEN_TRENDS.has(b.chart) && (pt.y === null || pt.partial)) issue(["series", s, "points", p], "this chart holds no null or partial points");
  }));
});

export const quickRepliesBlockV1Schema = z.object({
  ...blockHead("quick_replies"), options: z.array(z.string().trim().min(1).max(40)).min(2).max(4), provenance: provenanceSchema.optional(),
});
export const foodSearchBlockV1Schema = z.object({
  ...blockHead("food_search"), query: str(160), intent: z.enum(["log", "eats", "avoid"]), truncated: z.boolean(),
  results: z.array(z.object({
    foodRefId: idStr, revisionId: idStr, name: str(160), kcalPer100g: z.number().optional(),
    status: z.enum(["eats", "avoid", "neutral"]), blocked: z.boolean().optional(), unverified: z.boolean().optional(),
    favor: z.enum(["allowed", "avoid", "unverified", "refused"]).optional(),
  })),
});

export const composedMealSchema = z.object({
  wish: z.string(), slot: z.string().nullable(),
  items: z.array(z.object({
    name: z.string(), foodRefId: z.string(), catalogFoodRevisionId: z.number().int().nullable(),
    grams: z.number(), kcalPer100g: numNull, proteinPer100g: numNull, carbsPer100g: numNull, fatPer100g: numNull, macros: macrosObj,
    verdict: z.enum(["allowed", "blocked", "unverified"]), insteadOf: z.string().optional(),
    addedFor: z.enum(["fat", "carbs"]).optional(), foodKey: z.string().refine(isFoodKey).optional().catch(undefined),
  })),
  totals: macrosObj, target: macrosObj, flagged: z.array(z.string()), fitsTarget: z.boolean(),
  fitNote: z.string().nullable().optional(), incomplete: z.object({ reason: z.string() }).optional(),
  reasons: z.array(z.string()).transform((chips) => shownReasonChips(chips)).optional().catch(undefined),
  leftOut: z.array(z.object({ term: z.string(), why: z.enum(["over_limit", "not_found"]) })).optional().catch(undefined),
  rankNote: z.string().nullable().optional(), shortfallNote: z.string().nullable().optional(),
  prepMinutes: z.number().nonnegative().finite().optional(), refusals: z.array(z.string()).optional(),
  anchorProtein: z.string().optional(), allItemsOnEats: z.boolean().optional(),
  pendingSlots: z.array(z.object({ slot: z.string(), label: z.string() })).optional(), provenance: provenanceSchema.optional(),
});
export const foodIdeasBlockV1Schema = z.object({ ...blockHead("food_ideas"), ideas: z.array(composedMealSchema) });

const recipeNutrientSchema = z.object({
  value: finNonNeg.nullable(), status: z.enum(["known", "estimated", "unknown"]),
  sourceRevisionId: posInt.nullable(), sourceKey: z.string().nullable().optional(),
}).refine((v) => (v.status === "unknown" ? v.value === null : v.value !== null));
const recipeNutritionSchema = z.record(z.string(), recipeNutrientSchema)
  .refine((v) => ["kcal", "protein", "carbs", "fat"].every((k) => v[k] !== undefined));
const recipeCandidateSchema: z.ZodType<RecipeCandidate> = z.object({
  sourceKind: z.literal("shared"), recipeId: idStr, revisionId: idStr,
  publicationState: z.enum(["draft", "published", "withdrawn", "superseded"]),
  withdrawalReason: z.string().nullable(), name: idStr, cuisine: z.string().nullable(), dishTags: z.array(z.string()),
  activeMinutes: finNonNeg.nullable(), totalMinutes: finNonNeg.nullable(),
  effort: z.enum(["none", "minimal", "standard"]), servings: finPos,
  yieldGrams: finPos.nullable(), yieldStatus: z.enum(["known", "estimated", "unknown"]),
  minServingFraction: finPos, maxServingFraction: finPos,
  ingredients: z.array(z.object({
    seq: nonNegInt, name: idStr, foodRefId: z.string().nullable(), catalogFoodRevisionId: posInt.nullable(),
    foodDbId: z.string().nullable().optional(), quantity: finPos, unit: idStr,
    grams: finNonNeg.nullable(), state: z.enum(["raw", "cooked", "as_purchased"]),
    required: z.boolean(), purchaseGrams: finNonNeg.nullable(),
    purchaseConversionStatus: z.enum(["known", "estimated", "unknown"]), nutrition: recipeNutritionSchema,
    allergenEvidence: z.record(z.string(), z.enum(["present", "absent", "unknown"])),
  })).max(100),
  steps: z.array(z.object({ seq: nonNegInt, text: idStr })).max(100), nutritionPerServing: recipeNutritionSchema,
  source: z.object({
    author: idStr, sourceUrl: z.string().nullable(), rightsKind: z.enum(["original", "licensed", "link_only"]),
    rightsRecord: idStr, sourceRevision: idStr, kitchenTested: z.boolean(),
  }),
  eligibility: z.object({
    status: z.enum(["eligible", "blocked", "unknown"]),
    reasons: z.array(z.object({ code: z.string(), message: z.string(), ingredientSeq: z.number().int().optional() })),
  }),
}).refine((r) => r.minServingFraction <= r.maxServingFraction);

export const recipeResultsBlockV1Schema = z.object({
  ...blockHead("recipe_results"),
  recipes: z.array(z.unknown()).max(3).transform((rows) => rows.flatMap((r) => { const p = recipeCandidateSchema.safeParse(r); return p.success ? [p.data] : []; })).catch([]),
  limitations: z.array(z.string().max(240)).max(5).catch(["Some saved recipe details could not be restored."]),
  exactMatch: z.boolean().optional().catch(undefined),
});

// Strict generative UI tree (no style/class/HTML), max card nesting depth 3.
export const UI_NUTRIENTS = ["kcal", "protein", "carbs", "fat"] as const;
const uiText = z.object({ type: z.literal("text"), variant: z.enum(["body", "caption", "eyebrow"]).default("body"), text: str(400) }).strict();
const uiMetricRow = z.object({ type: z.literal("metric_row"), items: z.array(z.object({ label: str(40), value: str(40), delta: optStr(16) }).strict()).min(1).max(4) }).strict();
const uiFoodItem = z.object({ type: z.literal("food_item"), name: str(160), detail: optStr(240), grams: pos(5000).optional() }).strict();
const uiList = z.object({ type: z.literal("list"), rows: z.array(z.object({ title: str(160), meta: optStr(160), trailing: optStr(40) }).strict()).min(1).max(12) }).strict();
const uiButtonGroup = z.object({ type: z.literal("button_group"), actions: z.array(z.object({ id: str(40), label: str(40), variant: z.enum(["primary", "outline", "quiet"]).default("outline") }).strict()).min(1).max(3) }).strict();
const uiMeal = z.object({
  type: z.literal("meal"), view: z.enum(["plate", "prep"]).optional(), partialItems: z.literal(true).optional(),
  eyebrow: optStr(40), name: str(160), kcal: nonNeg(10000), protein: g5k, carbs: g5k, fat: g5k, items: z.array(str(120)).max(8).optional(),
}).strict();
const uiProgress = z.object({ type: z.literal("progress"), items: z.array(z.object({ nutrient: z.enum(UI_NUTRIENTS), value: nonNeg(20000), target: pos(20000) }).strict()).min(1).max(4) }).strict();
const uiNote = z.object({ type: z.literal("note"), eyebrow: optStr(40), text: str(280) }).strict();
/** The pages a card can open, by name only: a card never holds an address (lib/genui/pages.ts). */
export const UI_PAGES = ["today", "week", "shop", "train", "foods", "avoids", "settings"] as const;
const uiQuestion = z.object({ type: z.literal("question"), ask: str(160), pick: z.enum(["one", "many"]), options: z.array(str(40)).min(2).max(8) }).strict();
const uiLink = z.object({ type: z.literal("link"), page: z.enum(UI_PAGES) }).strict();
/** One schema per part, for the catalog of generated UI (lib/genui/catalog.ts). */
export const UI_PARTS = { text: uiText, metrics: uiMetricRow, list: uiList, buttons: uiButtonGroup, meal: uiMeal, progress: uiProgress, note: uiNote, question: uiQuestion, link: uiLink };
const uiLeaf = z.discriminatedUnion("type", [uiText, uiMetricRow, uiFoodItem, uiList, uiButtonGroup, uiMeal, uiProgress, uiNote, uiQuestion, uiLink]);
export type UiMealNode = z.infer<typeof uiMeal>;
export type UiProgressNode = z.infer<typeof uiProgress>;
export type UiNoteNode = z.infer<typeof uiNote>;
export type UiPage = (typeof UI_PAGES)[number];
const uiCard = (children: z.ZodTypeAny) => z.object({ type: z.literal("card"), title: optStr(80), children: z.array(children).max(12) }).strict();
export const uiNodeSchema = z.union([uiLeaf, uiCard(z.union([uiLeaf, uiCard(z.union([uiLeaf, uiCard(uiLeaf)]))]))]);
export type UiNode = z.infer<typeof uiNodeSchema>;

export const uiBlockV1Schema = z.object({ ...blockHead("ui"), root: uiNodeSchema }).strict();
export const dietaryProfileProposalBlockV1Schema = z.object({
  ...blockHead("dietary_profile_proposal"), profileId: str(160), label: str(160),
  do: z.array(z.string().max(240)).max(6), dont: z.array(z.string().max(240)).max(6), requiresUserConfirmation: z.boolean(),
  items: z.array(z.object({ facet: str(160), strength: z.enum(RULE_STRENGTHS), hardBasis: z.enum(HARD_BASES).nullable() })).min(1).max(20),
}).strict();
export const nextActionChipBlockV1Schema = z.object({
  ...blockHead("next_action_chip"), action: z.enum(["log_meal", "confirm_rule", "check_label", "pick_suggestion"]),
  label: str(60), provenance: provenanceSchema.optional(),
}).strict();

/** Opens the app's own food search with the words the person typed. It holds no food and no verdict. */
export const logSearchBlockV1Schema = z.object({ ...blockHead("log_search"), query: str(60) }).strict();

export const uiBlockSchema = z.discriminatedUnion("kind", [
  uiBlockV1Schema, logDraftBlockV1Schema, chartBlockV1Schema, quickRepliesBlockV1Schema,
  foodSearchBlockV1Schema, foodIdeasBlockV1Schema, recipeResultsBlockV1Schema,
  dietaryProfileProposalBlockV1Schema, nextActionChipBlockV1Schema, gutCheckinBlockV1Schema, photosBlockV1Schema, postDraftBlockV1Schema, productsBlockV1Schema, calendarEventsBlockV1Schema,
  logSearchBlockV1Schema,
]);
export type LogDraftBlockV1 = z.infer<typeof logDraftBlockV1Schema>; export type ChartBlockV1 = z.infer<typeof chartBlockV1Schema>;
export type QuickRepliesBlockV1 = z.infer<typeof quickRepliesBlockV1Schema>; export type FoodSearchBlockV1 = z.infer<typeof foodSearchBlockV1Schema>;
export type FoodIdeasBlockV1 = z.infer<typeof foodIdeasBlockV1Schema>;
export type UiBlockV1 = z.infer<typeof uiBlockV1Schema>; export type DietaryProfileProposalBlockV1 = z.infer<typeof dietaryProfileProposalBlockV1Schema>;
export type LogSearchBlockV1 = z.infer<typeof logSearchBlockV1Schema>;
export type NextActionChipBlockV1 = z.infer<typeof nextActionChipBlockV1Schema>; export type UiBlock = z.infer<typeof uiBlockSchema>;

// Onboarding v2 facts (not a UiBlock): allergy/condition/medical text is excluded by design.
export const ONBOARDING_FACT_KEYS = ["goal", "sex", "birthYear", "heightCm", "weightKg", "activity", "dietFlags", "cookingEffort"] as const;
export type OnboardingFactKey = (typeof ONBOARDING_FACT_KEYS)[number];
export const ONBOARDING_PLAN_FACT_KEYS = ["goalRateBpWeek", "requestedPaceLbPerWeek", "targetWeightKg", "trainingWeekdays", "dailyMovement", "mealsPerDay", "firstMealTime"] as const;
export const ONBOARDING_ANSWER_KEYS = [...ONBOARDING_FACT_KEYS, ...ONBOARDING_PLAN_FACT_KEYS] as const;
export type OnboardingAnswerKey = (typeof ONBOARDING_ANSWER_KEYS)[number];
const RATE_PRESETS = [-75, -50, -25, 10, 20, 25] as const;
export const ONBOARDING_GOALS = ["lose_fat", "recomp", "maintain", "gain_muscle"] as const;
export const ONBOARDING_ACTIVITIES = ["sedentary", "light", "moderate", "active", "very_active"] as const;
export const ONBOARDING_COOKING_EFFORTS = ["none", "minimal", "full"] as const;
// Demographic fields (sex, birthYear, heightCm, weightKg) never enter the model schema.
export const ONBOARDING_MODEL_FACT_KEYS = ["goal", "activity", "cookingEffort", "dietFlags"] as const;
export type OnboardingModelFactKey = (typeof ONBOARDING_MODEL_FACT_KEYS)[number];

const onboardingSharedFields = {
  goal: z.enum(ONBOARDING_GOALS).optional(), activity: z.enum(ONBOARDING_ACTIVITIES).optional(),
  cookingEffort: z.enum(ONBOARDING_COOKING_EFFORTS).optional(), dietFlags: z.array(str(40)).max(12).optional(),
};
const checkConfidence = (keys: readonly string[], value: Record<string, unknown>, ctx: z.RefinementCtx) => {
  const confidence = value.confidence as Record<string, number | undefined>;
  for (const key of keys) if (value[key] !== undefined && confidence[key] === undefined)
    ctx.addIssue({ code: "custom", path: ["confidence", key], message: `'${key}' is set but has no matching confidence entry` });
};

export const onboardingFactsSchema = z.object({
  ...onboardingSharedFields, sex: z.enum(["male", "female", "unspecified"]).optional(),
  birthYear: z.number().int().min(1900).max(new Date().getUTCFullYear()).optional(),
  heightCm: pos(260).optional(), weightKg: pos(400).optional(),
  goalRateBpWeek: z.number().int().refine((bp) => (RATE_PRESETS as readonly number[]).includes(bp), "goalRateBpWeek must be one of the engine's presets").optional(),
  requestedPaceLbPerWeek: pos(5).optional(), targetWeightKg: z.number().min(20).max(400).optional(),
  trainingWeekdays: z.array(z.number().int().min(0).max(6)).max(7).refine((days) => new Set(days).size === days.length, "weekdays must not repeat").optional(),
  dailyMovement: z.enum(DAILY_MOVEMENTS).optional(), mealsPerDay: z.number().int().min(2).max(6).optional(),
  firstMealTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),
  confidence: z.partialRecord(z.enum(ONBOARDING_ANSWER_KEYS), unitScore),
}).strict().superRefine((v, ctx) => {
  if (v.goal !== undefined && v.goalRateBpWeek !== undefined && !validateRate(v.goal, v.goalRateBpWeek)) {
    ctx.addIssue({ code: "custom", path: ["goalRateBpWeek"], message: "goalRateBpWeek is not a preset for the goal" });
  }
  checkConfidence(ONBOARDING_ANSWER_KEYS, v, ctx);
});
export type OnboardingFacts = z.infer<typeof onboardingFactsSchema>;
export type OnboardingConfidenceBand = "high" | "ghost" | "dropped" | "none";
export const onboardingConfidenceBand = (score: number | undefined): OnboardingConfidenceBand =>
  score === undefined || !Number.isFinite(score) ? "none" : score >= 0.85 ? "high" : score <= 0.5 ? "dropped" : "ghost";

const onboardingModelFactsShape = z.object({ ...onboardingSharedFields, confidence: z.partialRecord(z.enum(ONBOARDING_MODEL_FACT_KEYS), unitScore) }).strict();
export const onboardingModelFactsSchema = onboardingModelFactsShape.superRefine((v, ctx) => checkConfidence(ONBOARDING_MODEL_FACT_KEYS, v, ctx));
// Explicit optional keys because Gemini's structured output rejects partialRecord additionalProperties.
export const onboardingModelFactsProviderSchema = onboardingModelFactsShape.extend({
  confidence: z.object(Object.fromEntries(ONBOARDING_MODEL_FACT_KEYS.map((k) => [k, unitScore.optional()])) as Record<OnboardingModelFactKey, z.ZodOptional<z.ZodNumber>>).strict(),
}).strict();
