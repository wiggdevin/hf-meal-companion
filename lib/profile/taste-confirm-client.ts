"use client";
import {
  accountFetch, accountHandle, accountJson, rethrowAccountChanged, type AccountHandle,
} from "@/lib/device/account";
import { DEADLINES } from "@/lib/fetch-with-deadline";
import { SYNCED_EVENT } from "@/lib/foods/rules-epoch";
import { applyServerUserSettings, flushOutboxNow } from "@/lib/sync/client";
import type {
  TasteConfirmRequest, TasteConfirmResult, TasteUndoResult,
} from "@/lib/profile/taste-confirm";

export type TasteWriteOutcome<T> =
  | { ok: true; result: T }
  | { ok: false; reason: "offline" }
  | { ok: false; reason: "retry"; message: string }
  | { ok: false; reason: "refused"; status: number; code: string; message: string };
export type TasteWriteOptions = {
  account?: AccountHandle; fetchImpl?: typeof fetch; online?: () => boolean;
  flushSettings?: (h: AccountHandle) => Promise<boolean>;
};

export function newTasteActionId(): string {
  return crypto.randomUUID();
}
const defaultOnline = () => typeof navigator === "undefined" || navigator.onLine !== false;
export async function postTasteWrite<T extends { settings: Record<string, unknown> | null }>(
  path: string, body: unknown, opts: Pick<TasteWriteOptions, "account" | "fetchImpl" | "online">,
): Promise<TasteWriteOutcome<T>> {
  if (!(opts.online ?? defaultOnline)()) return { ok: false, reason: "offline" };
  const h = opts.account ?? accountHandle();
  let res: Response;
  try {
    res = await accountFetch(h, path, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    }, { budget: "prefs", fetchImpl: opts.fetchImpl });
  } catch (error) {
    rethrowAccountChanged(error);
    return { ok: false, reason: "retry", message: "No connection. Try again." };
  }
  if (!res.ok) {
    const failure = await accountJson<{ error?: unknown; message?: unknown } | null>(h, res)
      .catch((error: unknown) => { rethrowAccountChanged(error); return null; });
    const message = typeof failure?.message === "string" ? failure.message : "That did not save. Try again.";
    if (res.status >= 500 || res.status === 429) return { ok: false, reason: "retry", message };
    return { ok: false, reason: "refused", status: res.status,
      code: typeof failure?.error === "string" ? failure.error : "error", message };
  }
  let result: T;
  try { result = await accountJson<T>(h, res); } catch (error) {
    rethrowAccountChanged(error);
    return { ok: false, reason: "retry", message: "No connection. Try again." };
  }
  if (result.settings) {
    await applyServerUserSettings(h, result.settings);
    globalThis.dispatchEvent?.(new Event(SYNCED_EVENT));
  }
  return { ok: true, result };
}

export async function confirmTasteChips(
  request: TasteConfirmRequest, opts: TasteWriteOptions = {},
): Promise<TasteWriteOutcome<TasteConfirmResult>> {
  if (!(opts.online ?? defaultOnline)()) return { ok: false, reason: "offline" };
  const h = opts.account ?? accountHandle();
  // Best-effort bounded flush so a new account's settings row arrives before confirm.
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    (opts.flushSettings ?? flushOutboxNow)(h).catch(() => false),
    new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), DEADLINES.prefs); }),
  ]);
  clearTimeout(timer);
  return postTasteWrite<TasteConfirmResult>("/api/profile/taste/confirm", request, { ...opts, account: h });
}

export function undoTasteChips(
  actionId: string, opts: TasteWriteOptions = {},
): Promise<TasteWriteOutcome<TasteUndoResult>> {
  return postTasteWrite<TasteUndoResult>("/api/profile/taste/undo", { actionId }, opts);
}
