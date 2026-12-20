import "server-only";
// Transactional taste-chip RPCs on the caller's session client (dark behind TASTE_CHIPS_ENABLED).
import type { SupabaseClient } from "@supabase/supabase-js";
import { TASTE_CONFIRM_ERRORS as E, type TasteConfirmRequest, type TasteConfirmResult, type TasteKeys, type TasteUndoResult } from "@/lib/profile/taste-confirm";
import { callTasteRpc, isSettingsRow, settingsRefusals, type TasteRpcConfig } from "@/lib/server/taste-shared";

type Keys = { dislikes?: unknown; cuisines?: unknown } | null | undefined;
type RpcAnswer = {
  status?: string; action_id?: string; added?: Keys; present?: Keys; capped?: Keys; removed?: Keys;
  gone?: Keys; undone_at?: string | null; settings?: unknown;
};

const strings = (v: unknown): string[] => Array.isArray(v) ? v.filter((i): i is string => typeof i === "string") : [];
const keysOf = (v: Keys): TasteKeys => ({ dislikes: strings(v?.dislikes), cuisines: strings(v?.cuisines) });
const BASE_CFG: Omit<TasteRpcConfig, "failedMsg"> = {
  badRequest: E.badRequest, badRequestMsg: "Those chips cannot be saved.", failed: E.failed,
  refusals: {
    ...settingsRefusals(E),
    action_conflict: [409, E.actionConflict, "That confirmation was already used for other chips."],
    unknown_proposal: [404, E.unknownProposal, "That suggestion is no longer available."],
    chip_not_proposed: [422, E.chipNotProposed, "That chip was not one the coach suggested."],
    not_found: [404, E.unknownAction, "No such confirmation."],
  },
};

export const confirmTasteChips = (client: SupabaseClient, userId: string, body: TasteConfirmRequest): Promise<TasteConfirmResult> =>
  callTasteRpc<RpcAnswer, TasteConfirmResult>(
    client, "taste_chips_confirm",
    { p_user_id: userId, p_action_id: body.actionId, p_source: body.source, p_dislikes: body.dislikes, p_cuisines: body.cuisines, p_coach: body.coach ?? null },
    { ...BASE_CFG, failedMsg: "Those chips did not save. Try again." },
    (a) => (a.status === "applied" || a.status === "existing") && isSettingsRow(a.settings) ? {
      status: a.status, actionId: String(a.action_id ?? body.actionId), added: keysOf(a.added),
      present: keysOf(a.present), capped: keysOf(a.capped), undoneAt: typeof a.undone_at === "string" ? a.undone_at : null, settings: a.settings,
    } : null,
  );
export const undoTasteChips = (client: SupabaseClient, userId: string, actionId: string): Promise<TasteUndoResult> =>
  callTasteRpc<RpcAnswer, TasteUndoResult>(
    client, "taste_chips_undo", { p_user_id: userId, p_action_id: actionId },
    { ...BASE_CFG, failedMsg: "Undo did not save. Try again." },
    (a) => (a.status === "undone" || a.status === "already_undone") && typeof a.undone_at === "string"
      && (a.settings === null || isSettingsRow(a.settings)) ? {
      status: a.status, actionId: String(a.action_id ?? actionId), removed: keysOf(a.removed),
      gone: keysOf(a.gone), undoneAt: a.undone_at, settings: a.settings === null ? null : a.settings as Record<string, unknown>,
    } : null,
  );
