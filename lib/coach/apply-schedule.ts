"use client";
import type { CoachAction } from "@/lib/coach/actions";
import { mealName, type ApplyContext, type ApplyResult, type UndoOutcome, type UndoToken, type UndoWriteContext } from "@/lib/coach/apply-shared";
import { resolveSlotTimes, shiftTime } from "@/lib/plan";
import { targetDayType } from "@/lib/targets";
import { savePlanDay } from "@/lib/plan-day-client";
import { accountHandle, assertCurrent } from "@/lib/device/account";
import { resolveDay } from "@/lib/resolve";
import { loadStore } from "@/lib/store";
import { serializePlanDay } from "@/lib/sync/plan-day-queue";
import type { SlotId, SlotOverride } from "@/lib/types";

type ShiftAction = Extract<CoachAction, { kind: "shift_schedule" }>;
type ShiftToken = Extract<UndoToken, { kind: "shift_schedule" }>;
const CLOCK_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/** Date-scoped schedule shift; never mutates global `Settings.shiftMinutes`. */
export function applyShiftSchedule(action: ShiftAction, ctx: Pick<ApplyContext, "account"> = {}): Promise<ApplyResult> {
  const account = ctx.account ?? accountHandle();
  return serializePlanDay(action.date, async () => {
    assertCurrent(account);
    const { itemOverrides, slots } = shifted(action);
    if (slots.length === 0) return { status: "failed", reason: "No meal on that day could be moved, so nothing changed." };
    await savePlanDay(action.date, { itemOverrides }, { account, held: true });
    return { status: "applied", token: { kind: "shift_schedule", date: action.date, slots } };
  });
}
function shifted(action: ShiftAction) {
  const store = loadStore(), stored = store.days[action.date];
  const dayType = targetDayType(action.date, stored?.dayTypeOverride, store.settings);
  const slotById = new Map(resolveDay(store, action.date).slots.map((slot) => [slot.slot, slot]));
  const tokenSlots: ShiftToken["slots"] = [], itemOverrides = { ...(stored?.itemOverrides ?? {}) };
  for (const { slot, time: plannedTime } of resolveSlotTimes(dayType, store.settings, action.date)) {
    if (action.scope === "remaining" && stored?.eaten?.[slot]) continue;
    const resolvedSlot = slotById.get(slot), existing = itemOverrides[slot];
    if (!resolvedSlot || existing?.cleared || existing?.removed) continue;
    const previous = existing?.time, currentTime = previous && CLOCK_TIME.test(previous) ? previous : plannedTime;
    const time = shiftTime(currentTime, action.minutes);
    if (time === currentTime) continue;
    const override: SlotOverride = existing ? { ...existing } : { baseMealId: resolvedSlot.meal?.id ?? null, components: resolvedSlot.components, followPlan: true };
    override.time = time; itemOverrides[slot] = override;
    tokenSlots.push({ slot, baseMealId: resolvedSlot.meal?.id ?? null, planned: resolvedSlot.components, previousTime: previous && CLOCK_TIME.test(previous) ? previous : null, time });
  }
  return { itemOverrides, slots: tokenSlots };
}
export async function undoShiftSchedule(token: ShiftToken, ctx: UndoWriteContext = {}): Promise<UndoOutcome> {
  const account = ctx.account ?? accountHandle();
  return serializePlanDay(token.date, async (): Promise<UndoOutcome> => {
    assertCurrent(account);
    const { itemOverrides, left, back } = unshifted(token);
    if (!back && !left.length) return { already: true };
    if (back) await savePlanDay(token.date, { itemOverrides }, { account, held: true });
    if (left.length > 0) throw new Error(`${left.map(mealName).join(", ")} got another time since, so Undo left that alone.`);
  });
}
function unshifted(token: ShiftToken) {
  const itemOverrides = { ...(loadStore().days[token.date]?.itemOverrides ?? {}) }, left: SlotId[] = [];
  let back = 0;
  for (const slot of token.slots) {
    const existing = itemOverrides[slot.slot];
    if ((existing?.time ?? null) === slot.previousTime) continue;
    if (slot.time !== undefined && existing?.time !== slot.time) { left.push(slot.slot); continue; }
    back += 1;
    const override: SlotOverride = existing ? { ...existing } : { baseMealId: slot.baseMealId, components: slot.planned, followPlan: true };
    if (slot.previousTime === null) delete override.time; else override.time = slot.previousTime;
    if (override.followPlan && override.time === undefined && override.title === undefined && override.mutationId === undefined) delete itemOverrides[slot.slot];
    else itemOverrides[slot.slot] = override;
  }
  return { itemOverrides, left, back };
}
