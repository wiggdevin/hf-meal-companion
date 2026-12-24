"use client";
import { accountHandle, assertCurrent, type AccountHandle } from "@/lib/device/account";
import type { CoachAction } from "@/lib/coach/actions";
import { syncProfileSettings, targetPredecessorFor } from "@/lib/coach/apply-profile";
import { dateInZone, type ApplyContext, type ApplyResult, type UndoToken } from "@/lib/coach/apply-shared";
import { replayId } from "@/lib/coach/replay";
import { drainWeighIns, saveWeighIn } from "@/lib/health/weigh-in-client";
import { LB_PER_KG } from "@/lib/health/units";
import { isProfileComplete } from "@/lib/profile/energy";
import { targetDayFor } from "@/lib/targets/revision";
import { getDay, loadStore, saveStore, updateDay } from "@/lib/store";
import { deleteMorningWeight, saveMorningWeight } from "@/lib/today/water-and-weight";
import { cancelPendingTargetRevision, restoreTargetRevisionOnline, settingsWithTargetRevision } from "@/lib/targets/client";
import { undoRestore } from "@/lib/targets/refusal";
import { wholeCups } from "@/lib/water";
import { addCupsWithRev, undoAddedCups } from "@/lib/water-client";

type WaterAction = Extract<CoachAction, { kind: "log_water" }>;
type WeightAction = Extract<CoachAction, { kind: "log_weight" }>;
type WaterToken = Extract<UndoToken, { kind: "log_water" }>;
type WeightToken = Extract<UndoToken, { kind: "log_weight" }> & { fetchImpl?: typeof fetch; previousTargetRevisionId?: string | null; targetRequestId?: string };
type PartialTargetApplyResult = { status: "applied"; ok: true; partial: "targets"; message: string; token: WeightToken };
const WEIGHT_UNDO_FAILED = "Weight kept — edit it in Settings";
const WEIGHT_CHANGED = "Your weight has changed since, so Undo left it alone.";
/** JG-024: the weight logged after this card, if any. A day already back on `previousLb` is a second try at the same Undo. */
const laterWeight = ({ date, lb, previousLb }: WeightToken): number | null => {
  const now = getDay(date)?.weightLb;
  return lb === undefined || now === undefined || now === previousLb || Math.abs(now - lb) <= 0.01 ? null : now;
};
/** A weight logged while this Undo was talking to the server: the server may have lost it, so send it again. */
async function keepLaterWeight(h: AccountHandle, token: WeightToken): Promise<void> {
  const later = laterWeight(token);
  if (later === null) return;
  await saveWeighIn(token.date, later, { tz: token.tz, fetchImpl: token.fetchImpl, account: h });
  throw new Error(WEIGHT_CHANGED);
}
const actionDate = (date: string | undefined, ctx?: Pick<ApplyContext, "tz" | "now">) =>
  date || dateInZone(ctx?.now ?? new Date(), ctx?.tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
async function drainOrFail(h: AccountHandle, token: WeightToken, writePrevious = false): Promise<void> {
  try {
    if (writePrevious && await saveWeighIn(token.date, token.previousLb!, { tz: token.tz, fetchImpl: token.fetchImpl, account: h })) throw new Error(WEIGHT_UNDO_FAILED);
    if ((await drainWeighIns(h, { tz: token.tz, fetchImpl: token.fetchImpl })).pending > 0) throw new Error(WEIGHT_UNDO_FAILED);
  } catch { throw new Error(WEIGHT_UNDO_FAILED); }
}

export async function applyLogWater(action: WaterAction, ctx?: Pick<ApplyContext, "tz" | "now" | "account">): Promise<ApplyResult> {
  const h = ctx?.account ?? accountHandle(), date = actionDate(action.date, ctx);
  if (!date) return { status: "failed", reason: "Could not read that water date." };
  const cups = wholeCups(action.ml);
  if (cups === 0) return { status: "failed", reason: "That is under half a cup, so nothing was logged." };
  const { cups: after, rev } = await addCupsWithRev(date, cups, h, await replayId(h, action, "op"));
  return { status: "applied", token: { kind: "log_water", date, cups, ...(Number.isSafeInteger(after) ? { after } : {}), ...(typeof rev === "number" && Number.isSafeInteger(rev) ? { afterRev: rev } : {}) } };
}
export async function undoLogWater(token: WaterToken): Promise<void> {
  if (typeof token.after !== "number") throw new Error("This water entry can no longer be undone here. Edit the count on Today.");
  if (!await undoAddedCups(token.date, token.cups, token.after, token.afterRev)) throw new Error("Water has changed since, so Undo left it alone.");
}
export async function applyLogWeight(action: WeightAction, ctx: Pick<ApplyContext, "tz" | "now" | "fetchImpl">): Promise<ApplyResult | PartialTargetApplyResult> {
  const date = actionDate(action.date, ctx);
  if (!date) return { status: "failed", reason: "Could not read that weight date." };
  const targetDate = targetDayFor(ctx.now ?? new Date()), previousLb = getDay(date)?.weightLb ?? null, lb = action.kg * LB_PER_KG, store = loadStore();
  const predecessor = isProfileComplete(store.settings) ? targetPredecessorFor(store.settings, ctx, targetDate) : undefined;
  const saved = await saveMorningWeight(date, lb, () => {}, { tz: ctx.tz, fetchImpl: ctx.fetchImpl, targetDate, detailed: true, predecessor });
  if (!saved.ok) return { status: "failed", reason: saved.reason };
  const token: WeightToken = {
    kind: "log_weight", date, previousLb, lb, tz: ctx.tz, fetchImpl: ctx.fetchImpl, previousTargetRevisionId: saved.previousTargetRevisionId,
    ...("partial" in saved && saved.targetRequestId ? { targetRequestId: saved.targetRequestId } : {}),
  };
  return "partial" in saved ? { status: "applied", ok: true, partial: "targets", message: saved.message, token, notices: [saved.message] } : { status: "applied", token };
}
export async function undoLogWeight(token: WeightToken, ctx: { now?: Date } = {}): Promise<void> {
  const h = accountHandle();
  if (laterWeight(token) !== null) throw new Error(WEIGHT_CHANGED);
  if (token.targetRequestId) await cancelPendingTargetRevision(token.targetRequestId, h);
  if (token.previousLb !== null) {
    await drainOrFail(h, token, true); assertCurrent(h); await keepLaterWeight(h, token);
    updateDay(token.date, { weightLb: token.previousLb });
  } else {
    // Drain IDB upsert before deleting so the delete is the final server write.
    await drainOrFail(h, token); assertCurrent(h);
    const deleted = await deleteMorningWeight(token.date, { fetchImpl: token.fetchImpl, account: h });
    if (!deleted.ok) throw new Error(deleted.reason);
    assertCurrent(h); await keepLaterWeight(h, token);
    updateDay(token.date, { weightLb: undefined });
  }
  if (token.previousTargetRevisionId) {
    const revId = token.previousTargetRevisionId;
    const restored = await undoRestore(() => restoreTargetRevisionOnline(revId, targetDayFor(ctx.now ?? new Date()), token.fetchImpl, h));
    assertCurrent(h);
    await syncProfileSettings(settingsWithTargetRevision(loadStore().settings, restored), h, ["trainingKcal", "restKcal", "proteinG"]);
    assertCurrent(h);
    // Meals, logs and settings can change during that write, so the revision joins the store as it is now.
    const store = loadStore();
    saveStore({ ...store, settings: settingsWithTargetRevision(store.settings, restored) });
  }
}
