import { z } from "zod";
import { storedTasteKey, type TasteDislike } from "@/lib/profile/taste";

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
// Accept any key valid under DB storage contract so legacy non-canonical keys remain removable.
const dislikeKey = z.string().max(90).refine((v) => storedTasteKey(v) !== null, "not a taste dislike");
export const tasteDislikeRemoveRequestSchema = z.object({ actionId: uuid, key: dislikeKey }).strict();
export type TasteDislikeRemoveRequest = { actionId: string; key: TasteDislike };
export const tasteDislikeRemoveUndoRequestSchema = z.object({ actionId: uuid }).strict();
export type TasteDislikeRemoveResult = {
  status: "removed" | "already_gone" | "existing"; actionId: string; key: TasteDislike;
  settings: Record<string, unknown>;
};
export type TasteDislikeRemoveUndoResult = {
  status: "undone" | "already_undone"; actionId: string; key: TasteDislike;
  restored: boolean; capped: boolean; settings: Record<string, unknown>;
};
export const TASTE_DISLIKE_REMOVE_ERRORS = {
  badRequest: "bad_request",
  unknownAction: "unknown_action",
  actionConflict: "action_conflict",
  settingsNotSynced: "settings_not_synced",
  settingsUnreadable: "settings_unreadable",
  failed: "taste_dislike_remove_failed",
} as const;
