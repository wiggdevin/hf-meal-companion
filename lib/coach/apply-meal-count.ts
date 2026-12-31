"use client";
/** How many meals every day has, as Settings keeps it. Days that the person already changed keep their own meals (`resolveDay`). */
import type { CoachAction } from "@/lib/coach/actions";
import { outOfOrder, remindersFollow } from "@/lib/coach/apply-meal-times";
import { syncProfileSettings } from "@/lib/coach/apply-profile";
import { dateInZone, type AlreadyDone, type ApplyContext, type ApplyResult, type UndoToken } from "@/lib/coach/apply-shared";
import { assertCurrent, type AccountHandle } from "@/lib/device/account";
import { SYNCED_EVENT } from "@/lib/foods/rules-epoch";
import { mealCountFor, resolveSlotTimes } from "@/lib/plan";
import { todayIso } from "@/lib/settings/date";
import { describeMealCountChange, type RemovedSlotImpact } from "@/lib/settings/meal-count-change";
import { loadStore, saveStoreFor } from "@/lib/store";
import type { Settings } from "@/lib/types";

type Action = Extract<CoachAction, { kind: "set_meal_count" }>;
type Token = Extract<UndoToken, { kind: "set_meal_count" }>;
const NAMED = 3;
const saved = (): number | null => loadStore().settings.mealsPerDay ?? null;
const list = (parts: readonly string[]) => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`);

async function write(account: AccountHandle, mealsPerDay: number | null): Promise<Settings> {
  assertCurrent(account);
  await syncProfileSettings({ ...loadStore().settings, mealsPerDay }, account, ["mealsPerDay"]);
  const store = loadStore(), settings = { ...store.settings, mealsPerDay };
  saveStoreFor(account, { ...store, settings });
  // A page that is open behind the chat shows the new plan at once.
  globalThis.dispatchEvent?.(new Event(SYNCED_EVENT));
  return settings;
}
function keptLines(items: readonly RemovedSlotImpact[]): string[] {
  const kept = items.filter((i) => i.staysVisible && (i.kind === "placed" || i.kind === "edited")), more = kept.length - NAMED;
  return [
    ...kept.slice(0, NAMED).map((i) => `${i.dayLabel} keeps ${i.slotLabel}${i.dish ? ` (${i.dish})` : ""}, because you changed that day.`),
    ...(more > 0 ? [`${more} more ${more === 1 ? "meal that you changed stays on its day" : "meals that you changed stay on their days"}.`] : []),
  ];
}

export async function applyMealCount({ count }: Action, account: AccountHandle, ctx: Pick<ApplyContext, "now" | "tz">): Promise<ApplyResult | AlreadyDone> {
  assertCurrent(account);
  const store = loadStore(), previous = saved(), today = dateInZone(ctx.now ?? new Date(), ctx.tz) ?? todayIso();
  if (previous === count) return { status: "applied", notices: ["It was set that way already."] };
  const same = mealCountFor(store.settings, today) === count, change = describeMealCountChange(store, count, today);
  const meals = resolveSlotTimes("rest", await write(account, count), today);
  return {
    status: "applied", token: { kind: "set_meal_count", previous, written: count },
    notices: same ? [`You had ${count} meals a day already. Now it stays that way when your calorie target changes.`] : [
      `Your meals are at ${list(meals.map((m) => m.time))} now.`, ...outOfOrder(meals, () => true), ...keptLines(change.affectedItems),
      ...(change.hasHiddenOnlyItems ? ["A time or a note of a meal that is gone now is not lost: it is back when you add that meal again."] : []),
      ...remindersFollow(),
    ],
  };
}

export async function undoMealCount({ previous, written }: Token, account: AccountHandle): Promise<void> {
  assertCurrent(account);
  const now = saved();
  if (now === previous) return;
  if (now !== written) throw new Error("The number of meals changed since, so Undo left it alone.");
  await write(account, previous);
}
