// Pure coach wire types and schemas.
import { z } from "zod";
import type { CoachAction } from "@/lib/coach/actions";
import { coachAttachmentSchema, type CoachAttachment } from "@/lib/coach/attachments";
import type { ComposedMeal } from "@/lib/coach/compose";
import type { Intent } from "@/lib/coach/intent-types";
import { shownDaySchema, type ShownDay } from "@/lib/coach/shown-day";
import { trainingPlanSchema, type TrainingPlan } from "@/lib/coach/training-plan";
import type { CoachMessageView } from "@/lib/coach/message-view";
import { MESSAGE_MAX } from "@/lib/coach/source";
import type { RulesStamp } from "@/lib/foods/world/rules-stamp";
import { planSkippedSchema, planSourceSchema, type PlanSource } from "@/lib/plan/inspire-types";
import type { Provenance } from "@/lib/types";

export const SLOT_IDS = [
  "coffee", "pouches-pre", "post-refuel", "meal-1", "meal-2", "meal-3", "meal-4", "meal-5", "meal-6", "hot-chocolate",
] as const;
export type SlotId = (typeof SLOT_IDS)[number];
export const MEAL_SLOT_IDS = ["meal-1", "meal-2", "meal-3", "meal-4", "meal-5", "meal-6"] as const;
export type MealSlotId = (typeof MEAL_SLOT_IDS)[number];
export const COACH_PAGES = ["today", "body", "foods", "settings"] as const;
export type CoachPage = (typeof COACH_PAGES)[number];
export const COACH_SURFACES = ["plan", "recipes"] as const;
export type CoachSurface = (typeof COACH_SURFACES)[number];

const SCOPE_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const coachScopeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("component"), slotId: z.enum(SLOT_IDS), date: z.string().regex(SCOPE_DATE) }).strict(),
  z.object({ kind: z.literal("page"), page: z.enum(COACH_PAGES), date: z.string().regex(SCOPE_DATE).optional() }).strict(),
  z.object({ kind: z.literal("global") }).strict(),
]);
export type CoachScope = z.infer<typeof coachScopeSchema>;

// Recipe-widget and meal-card turns are stored as private "plan" threads so they stay out of the chat list.
export const threadKindFor = (surface: CoachSurface | undefined, scope?: CoachScope): "plan" | "chat" =>
  surface || scope?.kind === "component" ? "plan" : "chat";

const routineSharing=z.strictObject({training:z.boolean().optional(),medicines:z.boolean().optional(),supplements:z.boolean().optional(),findings:z.boolean().optional()});
export type RoutineSharing=z.infer<typeof routineSharing>;
export type CoachTurnRequest = {
  routineSharing?: RoutineSharing;
  threadId: string | null; messageId: string; text: string;
  now?: string; tz?: string; planningSlot?: MealSlotId; planSlot?: MealSlotId;
  surface?: CoachSurface; scope?: CoachScope; planSource?: PlanSource; planSkipped?: string[];
  historySourceThreadId?: string; attachment?: CoachAttachment;
  recentEntries?: { entryId: string; what: string }[]; shownDay?: ShownDay; trainingPlan?: TrainingPlan;
  /** Set by a chat that shows under a reply what the coach remembered. Without it the coach learns nothing. */
  showsMemory?: boolean;
  /** Set by a chat that shows Confirm on a log that waits (`waiting-log.ts`). A chat without it would save such a log at once. */
  confirmsLogs?: boolean;
};

export type CoachSuggestion = {
  foodRefId: string | null; name: string; grams: number | null; reason: string | null;
  verdict: "allowed" | "blocked" | "unverified";
};

export type CoachDraft = {
  draftId: string; slot: string;
  items: {
    foodRefId: string; name: string; grams: number; catalogFoodRevisionId: number | null;
    verdict?: "allowed" | "blocked" | "unverified";
  }[];
};

export type CoachTurnResponse = {
  /** `null`: a new chat that could not be saved. Only the emergency reply comes back without its chat. */
  threadId: string | null; suggestions: CoachSuggestion[]; actions: CoachAction[];
  messages: (Omit<CoachMessageView, "createdAt"> & { createdAt?: string })[];
  draft: CoachDraft | null; composed?: ComposedMeal[]; fastPath?: true; intent?: Intent;
  deflected: boolean; toolsUsed: string[];
  model: { provider: "gemini" | "openrouter"; modelId: string; fellBackBecause?: "capacity" | "failed" };
  timings?: { intent?: number; model: number; ground: number; attach?: number; "reply-done"?: number };
  scope?: CoachScope; provenance?: Provenance; rules?: RulesStamp | null;
};

export const coachTurnRequestSchema: z.ZodType<CoachTurnRequest> = z.object({
  threadId: z.uuid().nullable(), messageId: z.uuid(), text: z.string().max(MESSAGE_MAX),
  now: z.iso.datetime({ offset: true }).optional(),
  tz: z.string().min(1).max(64).regex(/^[A-Za-z0-9_+\-]+(?:\/[A-Za-z0-9_+\-]+)*$/, "must be an IANA timezone").optional(),
  planningSlot: z.enum(MEAL_SLOT_IDS).optional(), planSlot: z.enum(MEAL_SLOT_IDS).optional(),
  surface: z.enum(COACH_SURFACES).optional(), planSource: planSourceSchema.optional(),
  planSkipped: planSkippedSchema.optional(), historySourceThreadId: z.uuid().optional(),
  recentEntries: z.array(z.object({ entryId: z.uuid(), what: z.string().min(1).max(120) })).max(20).optional(),
  // What only the phone has is an extra: a malformed copy is dropped and never costs the person their question.
  shownDay: shownDaySchema.optional().catch(undefined), trainingPlan: trainingPlanSchema.optional().catch(undefined),
  attachment: coachAttachmentSchema.optional(), scope: coachScopeSchema.optional(), showsMemory: z.boolean().optional(), routineSharing:routineSharing.optional(), confirmsLogs: z.boolean().optional(),
}).superRefine((value, ctx) => {
  const issue = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
  if (value.scope && (value.surface || value.planningSlot || value.planSlot)) {
    issue("scope", "a scope is not available in the Plan sheet or the recipe widget");
  }
  if (value.scope?.kind === "component" && (value.historySourceThreadId || value.attachment)) {
    issue("scope", "history lookup and attachments are not available on a meal card");
  }
  if (value.text.length === 0 && value.attachment === undefined) issue("text", "must not be empty");
  if (value.historySourceThreadId && (value.surface || value.planningSlot || value.attachment)) {
    issue("historySourceThreadId", "history lookup is only available in Coach chat");
  }
  if (value.planSlot && value.surface !== "plan") issue("planSlot", "a plan slot is only available in the Plan sheet");
  if ((value.planSource || value.planSkipped) && !value.surface) {
    issue(value.planSource ? "planSource" : "planSkipped", "a plan source is only available in the Plan sheet or the recipe widget");
  }
  if (value.surface && value.attachment) issue("surface", "attachments are only available in Coach chat");
});

export type ConstraintsPut = {
  baseRev: number; conditions?: string[]; avoidAllergens?: string[]; avoidFoodRefIds?: string[];
  bannedCategories?: string[]; notes?: string | null;
  customRules?: { id: string; kind: "ingredient" | "cuisine" | "guidance"; text: string }[];
};

const ruleName = z.string().min(1).max(40);
export const constraintsPutSchema: z.ZodType<ConstraintsPut> = z.object({
  baseRev: z.number().int().min(0),
  conditions: z.array(z.string().min(1).max(64)).max(20).optional(),
  avoidAllergens: z.array(ruleName).max(40).optional(),
  avoidFoodRefIds: z.array(z.uuid()).max(200).optional(),
  bannedCategories: z.array(ruleName).max(40).optional(),
  notes: z.string().max(4000).nullable().optional(),
  customRules: z.array(z.object({
    id: z.uuid(), kind: z.enum(["ingredient", "cuisine", "guidance"]),
    text: z.string().trim().min(2).max(80).refine(
      (text) => [...text].length >= 2 && !/[\u0000-\u001f\u007f]/u.test(text),
      "Enter a literal name without control characters.",
    ),
  }).strict()).max(30).refine((rules) => new Set(rules.map((r) => r.id)).size === rules.length, "Each rule needs a unique ID.").optional(),
});
