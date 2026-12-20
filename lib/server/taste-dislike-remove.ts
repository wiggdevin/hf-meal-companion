import "server-only";
// Privacy invariant: never interpolate the dislike `key` into thrown error messages or redacted causes.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { TasteDislike } from "@/lib/profile/taste";
import { TASTE_DISLIKE_REMOVE_ERRORS as E, type TasteDislikeRemoveResult, type TasteDislikeRemoveUndoResult } from "@/lib/profile/taste-dislike-remove";
import { callTasteRpc, isSettingsRow, settingsRefusals, type TasteRpcConfig } from "@/lib/server/taste-shared";

type RpcAnswer = { status?: string; action_id?: string; key?: string; settings?: unknown; restored?: boolean; capped?: boolean };
const BASE_CFG: Omit<TasteRpcConfig, "failedMsg"> = {
  badRequest: E.badRequest, badRequestMsg: "That dislike cannot be removed.",
  failed: E.failed, rpcFailedMsg: "That did not save. Try again with the same action.", redactCause: true,
  refusals: {
    ...settingsRefusals(E),
    action_conflict: [409, E.actionConflict, "That action was already used for a different dislike."],
    not_found: [404, E.unknownAction, "No such action."],
  },
};

export const removeTasteDislike = (client: SupabaseClient, userId: string, actionId: string, key: TasteDislike): Promise<TasteDislikeRemoveResult> =>
  callTasteRpc<RpcAnswer, TasteDislikeRemoveResult>(
    client, "taste_dislike_remove", { p_user_id: userId, p_action_id: actionId, p_key: key },
    { ...BASE_CFG, failedMsg: "That did not save. Try again with the same action." },
    (a) => (a.status === "removed" || a.status === "already_gone" || a.status === "existing") && typeof a.key === "string" && isSettingsRow(a.settings)
      ? { status: a.status, actionId: String(a.action_id ?? actionId), key: a.key as TasteDislike, settings: a.settings } : null,
  );
export const undoRemoveTasteDislike = (client: SupabaseClient, userId: string, actionId: string): Promise<TasteDislikeRemoveUndoResult> =>
  callTasteRpc<RpcAnswer, TasteDislikeRemoveUndoResult>(
    client, "taste_dislike_remove_undo", { p_user_id: userId, p_action_id: actionId },
    { ...BASE_CFG, failedMsg: "Undo did not save. Try again with the same action." },
    (a) => (a.status === "undone" || a.status === "already_undone") && typeof a.key === "string"
      && typeof a.restored === "boolean" && typeof a.capped === "boolean" && isSettingsRow(a.settings)
      ? { status: a.status, actionId: String(a.action_id ?? actionId), key: a.key as TasteDislike, restored: a.restored, capped: a.capped, settings: a.settings } : null,
  );
