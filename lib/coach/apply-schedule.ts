"use client";

/** Date-scoped schedule shifts. The global Settings.shiftMinutes is never changed here. */

import type { CoachAction } from "@/lib/coach/actions";
import type { ApplyContext, ApplyResult, UndoToken, UndoWriteContext } from "@/lib/coach/apply-shared";
import { resolveSlotTimes, shiftTime } from "@/lib/plan";
import { targetDayType } from "@/lib/targets";
import { savePlanDay } from "@/lib/plan-day-client";
import { accountHandle, assertCurrent } from "@/lib/device/account";
import { resolveDay } from "@/lib/resolve";
import { loadStore } from "@/lib/store";
import { serializePlanDay } from "@/lib/sync/plan-day-queue";
import type { SlotOverride } from "@/lib/types";

type ShiftAction = Extract<CoachAction, { kind: "shift_schedule" }>;
type ShiftToken = Extract<UndoToken, { kind: "shift_schedule" }>;

const CLOCK_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/** Worked out in the date's own turn, so an edit that was still being written is kept. No food changes. */
export function applyShiftSchedule(action: ShiftAction, ctx: Pick<ApplyContext, "account"> = {}): Promise<ApplyResult> {
  const account = ctx.account ?? accountHandle();
  return serializePlanDay(action.date, async () => {
    assertCurrent(account);
    const { itemOverrides, slots } = shifted(action);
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
    if (!resolvedSlot?.meal) continue;
    const existing = itemOverrides[slot];
    const previous = existing?.time;
    const currentTime = previous && CLOCK_TIME.test(previous) ? previous : plannedTime;
    const override: SlotOverride = existing
      ? { ...existing, baseMealId: resolvedSlot.meal.id }
      : { baseMealId: resolvedSlot.meal.id, components: resolvedSlot.components, followPlan: true };
    override.time = shiftTime(currentTime, action.minutes);
    itemOverrides[slot] = override;
    tokenSlots.push({
      slot,
      baseMealId: resolvedSlot.meal.id,
      planned: resolvedSlot.components,
      previousTime: previous && CLOCK_TIME.test(previous) ? previous : null,
    });
  }

  return { itemOverrides, slots: tokenSlots };
}

export async function undoShiftSchedule(token: ShiftToken, ctx: UndoWriteContext = {}): Promise<void> {
  const account = ctx.account ?? accountHandle();
  await serializePlanDay(token.date, async () => {
    assertCurrent(account);
    await savePlanDay(token.date, { itemOverrides: unshifted(token) }, { account, held: true });
  });
}

function unshifted(token: ShiftToken) {
  const stored = loadStore().days[token.date];
  const itemOverrides = { ...(stored?.itemOverrides ?? {}) };
  for (const slot of token.slots) {
    const existing = itemOverrides[slot.slot];
    if (!existing && slot.previousTime === null) continue;
    const override: SlotOverride = existing
      ? { ...existing }
      : { baseMealId: slot.baseMealId, components: slot.planned, followPlan: true };
    if (slot.previousTime === null) delete override.time;
    else override.time = slot.previousTime;
    if (override.followPlan && override.time === undefined) delete itemOverrides[slot.slot];
    else itemOverrides[slot.slot] = override;
  }
  return itemOverrides;
}
