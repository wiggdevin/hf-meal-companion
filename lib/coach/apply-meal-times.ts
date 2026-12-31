"use client";
/** The usual times of the meals, as Settings keeps them. A date with a time of its own keeps that one (`resolveDay`). */
import type { CoachAction } from "@/lib/coach/actions";
import type { MealTimeChange } from "@/lib/coach/actions/set-meal-times";
import { dateInZone, mealName, type AlreadyDone, type ApplyContext, type ApplyResult, type UndoOutcome, type UndoToken } from "@/lib/coach/apply-shared";
import { assertCurrent, type AccountHandle } from "@/lib/device/account";
import { SYNCED_EVENT } from "@/lib/foods/rules-epoch";
import { resolveSlotTimes, shiftTime, type ResolvedSlotTime } from "@/lib/plan";
import { loadStore, saveStoreFor } from "@/lib/store";
import type { Settings } from "@/lib/types";

type Action = Extract<CoachAction, { kind: "set_meal_times" }>;
type Token = Extract<UndoToken, { kind: "set_meal_times" }>;
const own = (settings: Settings, slot: MealTimeChange["slot"]) => settings.slotTimes[slot] ?? null;

function write(account: AccountHandle, changes: { slot: MealTimeChange["slot"]; time: string | null }[]): Settings {
  const store = loadStore(), slotTimes = { ...store.settings.slotTimes };
  for (const { slot, time } of changes) { if (time === null) delete slotTimes[slot]; else slotTimes[slot] = time; }
  const settings = { ...store.settings, slotTimes };
  saveStoreFor(account, { ...store, settings });
  // A page that is open behind the chat shows the new times at once.
  globalThis.dispatchEvent?.(new Event(SYNCED_EVENT));
  return settings;
}

/** Two meals that are out of order now, when this change touched one of them. */
export function outOfOrder(meals: readonly ResolvedSlotTime[], touched: (slot: ResolvedSlotTime["slot"]) => boolean): string[] {
  const late = meals.findIndex((m, i) => i > 0 && m.time <= meals[i - 1].time && [m, meals[i - 1]].some(({ slot }) => touched(slot)));
  return late > 0 ? [`${mealName(meals[late].slot)} is at ${meals[late].time}, and ${mealName(meals[late - 1].slot)} at ${meals[late - 1].time}. Tell me if one of them should move.`] : [];
}
export const remindersFollow = (): string[] => typeof window.jadasNative?.setMealReminders === "function"
  ? ["If you use meal reminders on this iPhone, they take the new times when you open Settings."] : [];

export async function applyMealTimes({ times }: Action, account: AccountHandle, ctx: Pick<ApplyContext, "now" | "tz">): Promise<ApplyResult | AlreadyDone> {
  assertCurrent(account);
  const { settings, days } = loadStore(), before = resolveSlotTimes("rest", settings), shift = settings.shiftMinutes;
  const gone = times.find((t) => !before.some((b) => b.slot === t.slot));
  if (gone) return { status: "failed", reason: `You have ${before.length} meals a day, so there is no ${mealName(gone.slot)}. Nothing changed.` };
  // Settings adds the whole-day shift to these times, and the person said when they eat.
  const next = times.map(({ slot, time }) => ({ slot, time: time && shiftTime(time, -shift) }));
  const out = times.find(({ time }, i) => time !== null && shiftTime(next[i].time!, shift) !== time);
  if (out) {
    return { status: "failed", reason: `Settings moves your whole day by ${Math.abs(shift)} minutes, so ${mealName(out.slot)} cannot be at ${out.time}. Reset that shift in Settings first. Nothing changed.` };
  }
  const slots = next.map(({ slot, time }): MealTimeChange => ({ slot, previous: own(settings, slot), written: time }));
  if (slots.every((s) => s.previous === s.written)) return { status: "applied", notices: ["It was set that way already."] };
  const after = resolveSlotTimes("rest", write(account, next));
  const today = days[dateInZone(ctx.now ?? new Date(), ctx.tz) ?? ""]?.itemOverrides ?? {};
  const notices = [
    ...times.flatMap(({ slot }) => { const time = today[slot]?.time; return time && time !== after.find((m) => m.slot === slot)?.time ? [`Today ${mealName(slot)} stays at ${time}, the time that it got for this day.`] : []; }),
    ...outOfOrder(after, (slot) => times.some((t) => t.slot === slot)), ...remindersFollow(),
  ];
  return { status: "applied", token: { kind: "set_meal_times", slots }, ...(notices.length ? { notices } : {}) };
}

export async function undoMealTimes({ slots }: Token, account: AccountHandle): Promise<UndoOutcome> {
  assertCurrent(account);
  const { settings } = loadStore(), moved = slots.filter((s) => own(settings, s.slot) !== s.previous);
  if (!moved.length) return { already: true };
  const left = moved.filter((s) => own(settings, s.slot) !== s.written), back = moved.filter((s) => !left.includes(s));
  if (back.length) write(account, back.map((s) => ({ slot: s.slot, time: s.previous })));
  if (left.length) throw new Error(`${left.map((s) => mealName(s.slot)).join(", ")} got another time since, so Undo left that alone.`);
}
