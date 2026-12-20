"use client";
import type { AccountHandle } from "@/lib/device/account";
import type { TasteDislike } from "@/lib/profile/taste";
import type { TasteDislikeRemoveResult, TasteDislikeRemoveUndoResult } from "@/lib/profile/taste-dislike-remove";
import { postTasteWrite } from "@/lib/profile/taste-confirm-client";

export type TasteDislikeWriteOutcome<T> =
  | { ok: true; result: T }
  | { ok: false; reason: "offline"; actionId: string }
  | { ok: false; reason: "retry"; actionId: string; message: string }
  | { ok: false; reason: "refused"; actionId: string; status: number; code: string; message: string };
type Options = { account?: AccountHandle; fetchImpl?: typeof fetch; online?: () => boolean };

export function newTasteDislikeActionId(): string {
  return crypto.randomUUID();
}

async function post<T extends { settings: Record<string, unknown> | null }>(
  path: string, body: unknown, actionId: string, opts: Options,
): Promise<TasteDislikeWriteOutcome<T>> {
  const outcome = await postTasteWrite<T>(path, body, opts);
  return outcome.ok ? outcome : { ...outcome, actionId };
}

export function removeTasteDislike(
  key: TasteDislike, opts: Options & { actionId?: string } = {},
): Promise<TasteDislikeWriteOutcome<TasteDislikeRemoveResult>> {
  const actionId = opts.actionId ?? newTasteDislikeActionId();
  return post<TasteDislikeRemoveResult>("/api/profile/taste/dislikes/remove", { actionId, key }, actionId, opts);
}

export function undoRemoveTasteDislike(
  actionId: string, opts: Options = {},
): Promise<TasteDislikeWriteOutcome<TasteDislikeRemoveUndoResult>> {
  return post<TasteDislikeRemoveUndoResult>("/api/profile/taste/dislikes/remove/undo", { actionId }, actionId, opts);
}
