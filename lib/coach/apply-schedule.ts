"use client";

/** Date-scoped schedule shifts. The global Settings.shiftMinutes is never changed here. */

import type { CoachAction } from "@/lib/coach/actions";
import { mealName, type ApplyContext, type ApplyResult, type UndoToken, type UndoWriteContext }
  from "@/lib/coach/apply-shared";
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

/** Worked out in the date's own turn, so an edit that was still being written is kept. No food changes. */
export function applyShiftSchedule(action: ShiftAction, ctx: Pick<ApplyContext, "account"> = {}): Promise<ApplyResult> {
  const account = ctx.account ?? accountHandle();
  return serializePlanDay(action.date, async () => {
    assertCurrent(account);
    const { itemOverrides, slots } = shifted(action);
    if (slots.length === 0) {
      return { status: "failed", reason: "No meal on that day could be moved, so nothing changed." };
    }
    await savePlanDay(action.date, { itemOverrides }, { account, held: true });
    return { status: "applied", token: { kind: "shift_schedule", date: action.date, slots } };
  });
}

function shifted(action: ShiftAction) {
  const store = loadStore();
  const stored = store.days[action.date];
  const dayType = targetDayType(action.date, stored?.dayTypeOverride, store.settings);
  const resolved = resolveDay(store, action.date);
  const slotById = new Map(resolved.slots.map((slot) => [slot.slot, slot]));
  const baseTimes = resolveSlotTimes(dayType, store.settings, action.date);
  const tokenSlots: ShiftToken["slots"] = [];
  const itemOverrides = { ...(stored?.itemOverrides ?? {}) };

  for (const { slot, time: plannedTime } of baseTimes) {
    if (action.scope === "remaining" && stored?.eaten?.[slot]) continue;
    const resolvedSlot = slotById.get(slot);
    const existing = itemOverrides[slot];
    // A generated meal is not resolved here (its foods are the server's answer), but its time is the
    // slot's own: a plan-following override with a time moves it and keeps its foods.
    if (!resolvedSlot || existing?.cleared || existing?.removed) continue;
    const { meal } = resolvedSlot;
    const previous = existing?.time;
    const currentTime = previous && CLOCK_TIME.test(previous) ? previous : plannedTime;
    const time = shiftTime(currentTime, action.minutes);
    if (time === currentTime) continue; // already at the end of the day
    const override: SlotOverride = existing
      ? { ...existing }
      : { baseMealId: meal?.id ?? null, components: resolvedSlot.components, followPlan: true };
    override.time = time;
    itemOverrides[slot] = override;
    tokenSlots.push({
      slot,
      baseMealId: meal?.id ?? null,
      planned: resolvedSlot.components,
      previousTime: previous && CLOCK_TIME.test(previous) ? previous : null,
      time,
    });
  }

  return { itemOverrides, slots: tokenSlots };
}

export async function undoShiftSchedule(token: ShiftToken, ctx: UndoWriteContext = {}): Promise<void> {
  const account = ctx.account ?? accountHandle();
  await serializePlanDay(token.date, async () => {
    assertCurrent(account);
    const { itemOverrides, left } = unshifted(token);
    if (left.length < token.slots.length) await savePlanDay(token.date, { itemOverrides }, { account, held: true });
    if (left.length > 0) {
      throw new Error(`${left.map(mealName).join(", ")} got another time since, so Undo left that alone.`);
    }
  });
}

/** JG-024: only a time this action wrote goes back; `left` are the slots with a later time. */
function unshifted(token: ShiftToken) {
  const stored = loadStore().days[token.date];
  const itemOverrides = { ...(stored?.itemOverrides ?? {}) };
  const left: SlotId[] = [];
  for (const slot of token.slots) {
    const existing = itemOverrides[slot.slot];
    if ((existing?.time ?? null) === slot.previousTime) continue; // already back
    if (slot.time !== undefined && existing?.time !== slot.time) { left.push(slot.slot); continue; }
    const override: SlotOverride = existing
      ? { ...existing }
      : { baseMealId: slot.baseMealId, components: slot.planned, followPlan: true };
    if (slot.previousTime === null) delete override.time;
    else override.time = slot.previousTime;
    if (override.followPlan && override.time === undefined && override.title === undefined
      && override.mutationId === undefined) delete itemOverrides[slot.slot];
    else itemOverrides[slot.slot] = override;
  }
  return { itemOverrides, left };
}
