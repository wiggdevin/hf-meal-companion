"use client";
import { accountHandle, assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import type { CoachAction } from "@/lib/coach/actions";
import { syncProfileSettings, targetBasis, targetChoices, targetPredecessorFor } from "@/lib/coach/apply-profile";
import { dateInZone, type ApplyContext, type ApplyResult, type UndoToken } from "@/lib/coach/apply-shared";
import { replayId } from "@/lib/coach/replay";
import { leadOn, readServerDays, targetsBefore, targetsOfWeight, weighInsOf, weightInstead, type WeighIn } from "@/lib/coach/undone-weights";
import { BODY_CHANGED_EVENT } from "@/lib/health/body-changed";
import { drainWeighIns, dropWeighIn, onlyOver, readPendingWeighIns, saveWeighIn, seenWeights, WEIGHT_CHANGED, type SeenWeights } from "@/lib/health/weigh-in-client";
import { LB_PER_KG, lbToKg } from "@/lib/health/units";
import { isOwnTarget, TARGET_FORMULA_NAME } from "@/lib/profile/derive";
import { isProfileComplete } from "@/lib/profile/energy";
import { targetDayFor } from "@/lib/targets/revision";
import { getDay, loadStore, saveStore, updateDay } from "@/lib/store";
import { deleteMorningWeight, saveMorningWeight } from "@/lib/today/water-and-weight";
import { cancelPendingTargetRevision, fetchTargetState, replacedBy, restoreTargetRevisionOnline, settingsWithTargetRevision } from "@/lib/targets/client";
import { undoRestore } from "@/lib/targets/refusal";
import { wholeCups } from "@/lib/water";
import { addCupsWithRev, undoAddedCups } from "@/lib/water-client";

type WaterAction = Extract<CoachAction, { kind: "log_water" }>;
type WeightAction = Extract<CoachAction, { kind: "log_weight" }>;
type WaterToken = Extract<UndoToken, { kind: "log_water" }>;
export type WeightToken = Extract<UndoToken, { kind: "log_weight" }> & { fetchImpl?: typeof fetch; previousTargetRevisionId?: string | null; targetRequestId?: string; kept?: true; waited?: true; sent?: true; card?: string };
type PartialTargetApplyResult = { status: "applied"; ok: true; partial: "targets"; message: string; token: WeightToken };
const WEIGHT_UNDO_FAILED = "Weight kept — log the right weight to replace it";
const TARGETS_CHANGED = "Your targets have changed since, so Undo left this weight alone. Log the right weight to replace it.";
const TARGETS_KEPT = "Your weight was taken back. Your targets were left as they are now.";
const withoutWeight = (basis: string) => JSON.stringify((JSON.parse(basis) as unknown[]).slice(0, -1));
const choicesNow = () => targetChoices() + withoutWeight(targetBasis());
/** The active targets were made from this weight. */
const madeFrom = (lb: number): boolean => {
  const active = loadStore().settings.activeTargetProfile;
  return active?.source !== "proposal" && active?.inputs?.weightSource === "weigh-in" && Math.abs(active.inputs.weightKg - lbToKg(lb)) < 0.001;
};
/**
 * JG-024: Undo puts the targets from before the card back, so a later change by the person must not be lost. The targets now
 * must be the ones this weight made, at once or when its request had waited, or the ones from before the card.
 */
const laterTargets = (token: WeightToken): boolean => {
  const { lb, choices, targets } = token;
  if (!token.previousTargetRevisionId || lb === undefined || targets === undefined || !loadStore().settings.activeTargetProfile) return false;
  return choices !== targetChoices() || (!madeFrom(lb) && targets !== targetBasis());
};
const weighIns = (elsewhere: readonly WeighIn[] = []): WeighIn[] => [...Object.values(loadStore().days), ...elsewhere];
/** The targets come from another weigh-in: one of a later day, or one that this phone never had. */
const followOtherWeighIn = ({ date, lb, targets }: WeightToken, today: string, elsewhere?: readonly WeighIn[]): boolean => {
  const basis = targetBasis();
  if (lb === undefined || targets === undefined) return false;
  return weighIns(elsewhere).some((d) => d.date > date && d.date <= today && typeof d.weightLb === "number" && madeFrom(d.weightLb))
    || (!madeFrom(lb) && targets !== basis && withoutWeight(targets) === withoutWeight(basis));
};
/** The newest weigh-in has this weight. */
const isNewestWeight = (lb: number, today: string, elsewhere?: readonly WeighIn[]): boolean => {
  const newest = weighIns(elsewhere).filter((d) => typeof d.weightLb === "number" && d.date <= today).sort((a, b) => b.date.localeCompare(a.date))[0];
  return newest?.weightLb !== undefined && lbToKg(newest.weightLb) === lbToKg(lb);
};
/** The targets now and `id` differ by the weight alone: both from the formula, with the same pins and choices. */
const onlyWeightApart = (id: string): boolean => {
  const { activeTargetProfile: now, targetHistory } = loadStore().settings, then = targetHistory?.find((r) => r.id === id);
  if (!then || !now || !("pins" in now)) return false;
  const rest = (r: typeof then) => r.source === "proposal" || r.inputs.formulaName !== TARGET_FORMULA_NAME ? null
    : JSON.stringify([r.pins, r.inputs.activity, r.inputs.goal, r.inputs.goalRateBpWeek, r.inputs.trainingWeekdays]);
  const was = rest(then);
  return was !== null && rest(now as typeof then) === was;
};
/**
 * What this card replaced, or null when it wrote nothing. A weigh-in that waited learns that only when it is sent. Without
 * that record (`unknown`) it may still wait, or it was refused or dropped for a later one.
 */
async function cardWrite(h: AccountHandle, { previousTargetRevisionId = null, targetRequestId: id }: WeightToken) {
  if (!id) return { before: previousTargetRevisionId, unknown: false };
  const sent = await replacedBy(h, id);
  return { before: sent === undefined ? previousTargetRevisionId : sent, unknown: sent === undefined };
}
/** Without a record of the card's write, the server may hold a target from elsewhere that this phone never had. */
async function fromElsewhere(h: AccountHandle, { lb, fetchImpl }: WeightToken, id: string): Promise<boolean> {
  const server = await fetchTargetState(fetchImpl, h).catch((e) => { rethrowAccountChanged(e); return null; });
  if (!server) return true; // Not read, so it may hold one.
  const held = server.status === "ready" ? server.target.revision : undefined;
  if (server.status === "ready" && !held) return server.target.id !== id; // It holds one that this app cannot read.
  if (!held || held.id === id || lb === undefined || loadStore().settings.targetHistory?.some((r) => r.id === held.id)) return false;
  return !(Math.abs((held.inputs?.weightKg ?? 0) - lbToKg(lb)) < 0.001);
}
/** Another phone set an own target since, and this one did not read it yet. */
async function ownTargetSince(h: AccountHandle, fetchImpl?: typeof fetch): Promise<boolean> {
  const server = await fetchTargetState(fetchImpl, h).catch((e) => { rethrowAccountChanged(e); return null; });
  const held = server?.status === "ready" ? server.target.revision : undefined, active = loadStore().settings.activeTargetProfile;
  return !!held && isOwnTarget(held) && held.id !== active?.id && (held.revision ?? 0) > ((active && "revision" in active ? active.revision : 0) ?? 0);
}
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
  if (token.targetRequestId) await cancelPendingTargetRevision(token.targetRequestId, h).catch(() => {});
  throw new Error(WEIGHT_CHANGED);
}
const actionDate = (date: string | undefined, ctx?: Pick<ApplyContext, "tz" | "now">) =>
  date || dateInZone(ctx?.now ?? new Date(), ctx?.tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
const allSent = (h: AccountHandle, token: WeightToken) =>
  drainWeighIns(h, { tz: token.tz, fetchImpl: token.fetchImpl }).then((r) => (r.changed?.includes(token.date) ? leaveNewer(h, token) : r.pending === 0), () => false);
/** The card's weight. An old card did not keep it, so there it is the one that this phone has for the day. */
const ownLb = ({ lb, date }: WeightToken): number | undefined => lb ?? getDay(date)?.weightLb;
/** What the server can hold when nobody changed this weight elsewhere: the card's weight, or the one from before when an Undo came through already. */
const seenBy = (token: WeightToken): SeenWeights | undefined => { const lb = ownLb(token); return lb === undefined ? undefined : [lb, token.previousLb]; };
/** Another phone logged a newer weight, and this one only holds the old one. Without it, the phone shows the newer one. Targets that wait for the old one are not sent any more. */
async function leaveNewer(h: AccountHandle, token: WeightToken): Promise<never> {
  const { date, targetRequestId } = token;
  if (getDay(date)?.weightLb === ownLb(token)) updateDay(date, { weightLb: undefined });
  if (targetRequestId) await cancelPendingTargetRevision(targetRequestId, h).catch(() => {});
  if (typeof window !== "undefined") window.dispatchEvent(new Event(BODY_CHANGED_EVENT));
  throw new Error(WEIGHT_CHANGED);
}
const isOffline = () => typeof navigator !== "undefined" && navigator.onLine === false;
/** The server may have done the Undo without saying so, and the phone keeps its weight, so the server must end on that weight too. */
async function keepPhoneWeight(h: AccountHandle, token: WeightToken): Promise<never> {
  assertCurrent(h);
  const lb = getDay(token.date)?.weightLb;
  const kept = lb === undefined ? null : await saveWeighIn(token.date, lb, { tz: token.tz, fetchImpl: token.fetchImpl, account: h, over: lb === ownLb(token) ? seenBy(token) : undefined, card: token.card }).catch(() => null);
  if (kept === WEIGHT_CHANGED) await leaveNewer(h, token);
  throw new Error(WEIGHT_UNDO_FAILED);
}
/** The sign-in and the rate limit are checked before a write: when every request got such a refusal, the server still has its weight.
 *  `refusals` counts them, and is 0 when one request got something else. */
function watchRefusals(token: WeightToken) {
  let sent = 0, refused = 0;
  const fetchImpl = (async (...args) => {
    sent += 1;
    const res = await (token.fetchImpl ?? fetch)(...args);
    if (res.status >= 400 && res.status < 500) refused += 1;
    return res;
  }) as typeof fetch;
  return { fetchImpl, refusals: () => (refused === sent ? refused : 0) };
}
async function writePreviousWeight(h: AccountHandle, token: WeightToken, previousLb: number): Promise<void> {
  const { fetchImpl, refusals } = watchRefusals(token);
  const failed = await saveWeighIn(token.date, previousLb, { tz: token.tz, fetchImpl, account: h, over: seenBy(token) }).catch(() => WEIGHT_UNDO_FAILED);
  if (failed === WEIGHT_CHANGED) await leaveNewer(h, token);
  if (!failed) {
    if (await allSent(h, { ...token, fetchImpl })) return;
    // With one refusal only, a sync that was already running sent the queue, and its answer can be lost.
    if (refusals() < 2) await keepPhoneWeight(h, token);
  }
  // The refused weight leaves the queue, unless they logged that very weight themselves meanwhile.
  if (refusals() > 0 && getDay(token.date)?.weightLb !== previousLb) await dropWeighIn(h, token.date, previousLb).catch(() => {});
  throw new Error(WEIGHT_UNDO_FAILED);
}
async function deletePhoneWeight(h: AccountHandle, token: WeightToken): Promise<void> {
  const { fetchImpl, refusals } = watchRefusals(token);
  const gone = await deleteMorningWeight(token.date, { fetchImpl, account: h, lb: ownLb(token) });
  if (gone.ok) return;
  if (gone.reason === WEIGHT_CHANGED) await leaveNewer(h, token);
  if (refusals() > 0) throw new Error(WEIGHT_UNDO_FAILED);
  await keepPhoneWeight(h, token);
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
export async function applyLogWeight(action: WeightAction, ctx: Pick<ApplyContext, "tz" | "now" | "fetchImpl" | "again">): Promise<ApplyResult | PartialTargetApplyResult> {
  const date = actionDate(action.date, ctx);
  if (!date) return { status: "failed", reason: "Could not read that weight date." };
  const targetDate = targetDayFor(ctx.now ?? new Date()), lb = action.kg * LB_PER_KG, store = loadStore(), targets = targetBasis();
  const here = getDay(date)?.weightLb ?? null, same = (a: number | null, b: number) => a !== null && lbToKg(a) === lbToKg(b);
  // The page closed before this card kept its Undo. The phone shows the card's own weight, so it does not know the one from before.
  const unknown = !!ctx.again && same(here, lb);
  let previousLb = unknown ? null : here;
  const predecessor = isProfileComplete(store.settings) ? targetPredecessorFor(store.settings, ctx, targetDate) : undefined;
  const queued = (await readPendingWeighIns(accountHandle())).filter((e) => e.request.localDate === date), waited = queued.length > 0;
  // Not an Undo that waits, which goes only over what it has seen, and not this card's own first try.
  const newer = queued.some((e) => !e.request.over && !(unknown && same(e.request.lb, lb)));
  const heard = seenWeights(accountHandle())[date];
  const saved = await saveMorningWeight(date, lb, () => {}, { tz: ctx.tz, fetchImpl: ctx.fetchImpl, targetDate, detailed: true, predecessor,
    // Another phone can have logged a weight for that day, which this one does not have. A weight of this phone that still waited is newer than what the server had.
    // One that the server had, and has no more, was taken back on another phone.
    onReplaced: (was) => { if (was === null) { if (!newer && previousLb !== null && heard === lbToKg(previousLb)) previousLb = null; } else if (!newer && !same(previousLb, was) && !(unknown && same(was, lb))) previousLb = was; } });
  if (!saved.ok) return { status: "failed", reason: saved.reason };
  // Only then another phone can take it back: it finds the weight on the server.
  const sent = !(await readPendingWeighIns(accountHandle())).some((e) => e.request.localDate === date);
  const token: WeightToken = {
    kind: "log_weight", date, previousLb, lb, choices: targetChoices(), targets, made: "partial" in saved ? undefined : loadStore().settings.activeTargetProfile?.id, tz: ctx.tz, fetchImpl: ctx.fetchImpl,
    previousTargetRevisionId: saved.previousTargetRevisionId, ...(waited ? { waited: true as const } : {}), ...(sent ? { sent: true as const } : {}),
    ...("partial" in saved && saved.targetRequestId ? { targetRequestId: saved.targetRequestId } : {}),
    ...("partial" in saved && saved.kept ? { kept: true as const } : {}),
  };
  return "partial" in saved ? { status: "applied", ok: true, partial: "targets", message: saved.message, token, notices: [saved.message] } : { status: "applied", token };
}
/** The targets with this `id` get the weight that is left when they rest on one that is gone. False when they are fine. */
export async function followWeightsLeft(h: AccountHandle, id: string, left: readonly WeighIn[], today: string, { back, seen, fetchImpl }: { back?: boolean; seen?: string; fetchImpl?: typeof fetch } = {}): Promise<boolean> {
  const kg = await weightInstead(h, id, left, today, back);
  if (kg === undefined) return false;
  if (seen !== undefined && choicesNow() !== seen) throw new Error(TARGETS_KEPT);
  const remade = await targetsOfWeight(h, kg, today, fetchImpl).catch((e) => { rethrowAccountChanged(e); throw new Error(TARGETS_KEPT); });
  assertCurrent(h);
  const store = loadStore();
  saveStore({ ...store, settings: settingsWithTargetRevision(store.settings, remade) });
  return true;
}
/** `elsewhere`: what the server has when the card's weight is gone. Its own phone reads that at the end. `card`: the id of the card. */
export async function undoLogWeight(made: WeightToken, { now, elsewhere, card }: { now?: Date; elsewhere?: readonly WeighIn[]; card?: string } = {}): Promise<void> {
  const token: WeightToken = card ? { ...made, card } : made, { activeTargetProfile, targetHistory } = loadStore().settings;
  // The phone that logged it can be a day ahead of this one. Its targets are from its own day, and there they must be replaced.
  const h = accountHandle(), here = targetDayFor(now ?? new Date()), its = targetHistory?.find((r) => r.id === token.made)?.effectiveFrom, today = its && its > here ? its : here, active = activeTargetProfile?.id;
  const readLeft = async () => elsewhere ?? await readServerDays(h, today, token.fetchImpl).then((days) => days && weighInsOf(days));
  // The targets follow the newest weight. When another weigh-in made them, Undo takes back only this card's weight.
  const weightOnly = followOtherWeighIn(token, today, elsewhere), { before, unknown } = await cardWrite(h, token);
  if (laterWeight(token) === null && !weightOnly && laterTargets({ ...token, previousTargetRevisionId: before })) {
    // The weight went back on the first try, so only the targets are left, and those are newer than this card.
    if ((getDay(token.date)?.weightLb ?? null) === token.previousLb) {
      const read = active && await readLeft();
      if (read) await followWeightsLeft(h, active, weighIns(read), today, { fetchImpl: token.fetchImpl });
      return;
    }
    throw new Error(TARGETS_CHANGED);
  }
  if (laterWeight(token) !== null) throw new Error(WEIGHT_CHANGED);
  // A day that no longer has a weight does not get the earlier one back.
  if (token.lb !== undefined && token.previousLb !== null && getDay(token.date)?.weightLb === undefined) throw new Error(WEIGHT_CHANGED);
  const { lb } = token, seen = choicesNow();
  // A card that changed no target can still be the last one with the weight that the targets come from.
  const own = lb !== undefined && madeFrom(lb) && token.choices === targetChoices() && withoutWeight(token.targets ?? "[]") === withoutWeight(targetBasis()) ? active : undefined;
  // Without a connection the Undo stops here. It has sent nothing, so it queues nothing: a queued weight could replace one from another phone.
  if (isOffline()) throw new Error(WEIGHT_UNDO_FAILED);
  // `waited`: the weight before it never went out, so this phone does not know what the server has.
  if (lb !== undefined && !token.waited) await onlyOver(h, token.date, lb, [lb, token.previousLb, null]);
  if (!await allSent(h, token)) throw new Error(WEIGHT_UNDO_FAILED);
  assertCurrent(h);
  if (token.previousLb !== null) await writePreviousWeight(h, token, token.previousLb);
  else await deletePhoneWeight(h, token);
  assertCurrent(h); await keepLaterWeight(h, token);
  updateDay(token.date, { weightLb: token.previousLb ?? undefined });
  // Not before the server has the Undo: a failed Undo would lose the targets that wait for this weight.
  if (token.targetRequestId) await cancelPendingTargetRevision(token.targetRequestId, h);
  // Sent while this Undo ran: the targets may now rest on the weight that is gone.
  const sentSince = unknown && token.targetRequestId ? await replacedBy(h, token.targetRequestId) : undefined;
  if (sentSince !== undefined && !(token.kept && sentSince === null)) throw new Error(TARGETS_KEPT);
  // The card wrote no target, so no link from an earlier Undo may lead away from the person's own.
  const inForce = loadStore().settings.activeTargetProfile;
  if (!before && (token.kept || (inForce && isOwnTarget(inForce)))) return;
  if (before) await leadOn(h, token.made && token.made !== before ? { [token.made]: { before, lb } } : {}, own, { before, lb });
  const lead = (id: string) => targetsBefore(h, id, (kept) => isNewestWeight(kept, today, elsewhere));
  /** Where the list leads from targets that this card did not replace; nothing when they may stay. */
  const moved = async (id?: string) => { const to = id && await lead(id); return to === id ? undefined : to; };
  // The other weigh-in can be gone too, when its own Undo could not put the targets back.
  // With no record, and the phone still on the targets from before the card, it has nothing of this card to take back:
  // a restore could only replace a target that this phone has not seen.
  const revId = unknown && active === token.previousTargetRevisionId ? undefined : weightOnly ? await moved(active) : before ? await lead(before) : own && (await moved(own) ?? await moved(token.made));
  // On another phone the days were read before the Undo. Here it is the only question, and without an answer the links decide alone.
  const to = revId ?? inForce?.id, read = unknown || !to ? null : await readLeft();
  const follow = async (id: string) => !!read && followWeightsLeft(h, id, weighIns(read), today, { back: !!revId, seen, fetchImpl: token.fetchImpl });
  if (to && await follow(to)) return;
  if (revId && !(unknown && await fromElsewhere(h, token, revId))) {
    // The weight is back by now. A target the person set meanwhile, or after a card that kept no record of its own, stays.
    const old = token.targets === undefined || token.choices === undefined;
    if (choicesNow() !== seen || (old && !onlyWeightApart(revId)) || (!elsewhere && await ownTargetSince(h, token.fetchImpl))) throw new Error(TARGETS_KEPT);
    const restored = await undoRestore(() => restoreTargetRevisionOnline(revId, today, token.fetchImpl, h));
    assertCurrent(h);
    if (restored.id) await leadOn(h, { [restored.id]: { before: revId } });
    await syncProfileSettings(settingsWithTargetRevision(loadStore().settings, restored), h, ["trainingKcal", "restKcal", "proteinG"]);
    assertCurrent(h);
    // Meals, logs and settings can change during that write, so the revision joins the store as it is now.
    const store = loadStore();
    saveStore({ ...store, settings: settingsWithTargetRevision(store.settings, restored) });
    // Only now this phone knows the weight of targets that it had not pulled yet.
    if (restored.id) await follow(restored.id);
  }
}
