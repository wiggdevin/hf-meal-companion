import { z } from "zod";
import { CUISINES, CUISINES_MAX, type CuisineKey } from "@/lib/profile/cuisines";
import { TASTE_DISLIKES_MAX, tasteDislike, type TasteDislike } from "@/lib/profile/taste";

export const TASTE_CONFIRM_SOURCES = ["settings", "onboarding", "coach"] as const;
export type TasteConfirmSource = (typeof TASTE_CONFIRM_SOURCES)[number];
const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const dislikeKey = z.string().max(90).refine((v) => tasteDislike(v) === v, "not a taste dislike");
const unique = (values: readonly string[]) => new Set(values).size === values.length;
export const tasteCoachSourceSchema = z.object({ messageId: uuid, proposalId: z.string().min(1).max(64) }).strict();
export type TasteCoachSource = z.infer<typeof tasteCoachSourceSchema>;
export const tasteConfirmRequestSchema = z.object({
  actionId: uuid,
  source: z.enum(TASTE_CONFIRM_SOURCES),
  dislikes: z.array(dislikeKey).max(TASTE_DISLIKES_MAX).refine(unique, "repeated dislike"),
  cuisines: z.array(z.enum(CUISINES)).max(CUISINES_MAX).refine(unique, "repeated cuisine"),
  coach: tasteCoachSourceSchema.optional(),
}).strict()
  .refine((b) => b.dislikes.length + b.cuisines.length > 0, "no chip")
  .refine((b) => (b.source === "coach") === (b.coach !== undefined), "coach source");
export type TasteConfirmRequest = {
  actionId: string; source: TasteConfirmSource; dislikes: TasteDislike[]; cuisines: CuisineKey[]; coach?: TasteCoachSource;
};
export const tasteUndoRequestSchema = z.object({ actionId: uuid }).strict();
export type TasteKeys = { dislikes: string[]; cuisines: string[] };
export type TasteConfirmResult = {
  status: "applied" | "existing"; actionId: string; added: TasteKeys; present: TasteKeys;
  capped: TasteKeys; undoneAt: string | null; settings: Record<string, unknown>;
};
export type TasteUndoResult = {
  status: "undone" | "already_undone"; actionId: string; removed: TasteKeys; gone: TasteKeys;
  undoneAt: string; settings: Record<string, unknown> | null;
};
export const TASTE_CONFIRM_ERRORS = {
  badRequest: "bad_request",
  notEnabled: "not_enabled",
  unknownProposal: "unknown_proposal",
  unknownAction: "unknown_action",
  actionConflict: "action_conflict",
  settingsNotSynced: "settings_not_synced",
  settingsUnreadable: "settings_unreadable",
  chipNotProposed: "chip_not_proposed",
  failed: "taste_confirm_failed",
} as const;
