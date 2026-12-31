"use client";
/** How many meals every day has, as Settings keeps it. Days that the person already changed keep their own meals (`resolveDay`). */
import type { CoachAction } from "@/lib/coach/actions";
import { outOfOrder, remindersFollow } from "@/lib/coach/apply-meal-times";
import { syncProfileSettings } from "@/lib/coach/apply-profile";
import { dateInZone, mealName, type AlreadyDone, type ApplyContext, type ApplyResult, type UndoOutcome, type UndoToken } from "@/lib/coach/apply-shared";
import { dayLabel } from "@/lib/coach/actions/copy";
import { AccountChanged, assertCurrent, type AccountHandle } from "@/lib/device/account";
import { withinBudget } from "@/lib/fetch-with-deadline";
import { SYNCED_EVENT } from "@/lib/foods/rules-epoch";
import { mealCountFor, resolveSlotTimes, type ResolvedSlotTime } from "@/lib/plan";
import { loadAcceptedRecipeSelections } from "@/lib/recipes/accepted-client";
import { withAcceptedRecipeSelections } from "@/lib/recipes/accepted-overlay";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { resolveDay } from "@/lib/resolve";
import { todayIso } from "@/lib/settings/date";
import { describeMealCountChange, PREVIEW_WINDOW_DAYS, type RemovedSlotImpact } from "@/lib/settings/meal-count-change";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import { loadStore, saveStoreFor } from "@/lib/store";
import type { Settings, Store } from "@/lib/types";

type Action = Extract<CoachAction, { kind: "set_meal_count" }>;
type Token = Extract<UndoToken, { kind: "set_meal_count" }>;
/** The server reads a month of planned recipes at once, and a plan holds no more days. */
const NAMED = 3, RECIPE_DAYS = 31, DAY_MS = 86_400_000;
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
/** The recipes that they planned lie over the days, and the server has them. `null` when they cannot be read. */
async function plannedRecipes(account: AccountHandle, today: string): Promise<AcceptedRecipeSelection[] | null> {
  const rows = await withinBudget(loadAcceptedRecipeSelections(today, addDays(today, RECIPE_DAYS - 1)).catch((e: unknown) => {
    if (e instanceof AccountChanged) throw e;
    return e instanceof Error && e.cause === 404 ? [] : null; // 404 means recipes are off for this account
  }), "prefs", null);
  assertCurrent(account);
  return rows;
}
const WHY = { eaten: "because you ate it", placed: "because you planned that dish", edited: "because you changed that day" } as const;
type Kept = RemovedSlotImpact & { kind: keyof typeof WHY };
/** The meals over the new number that stay on their day. The app can give one that is not eaten another time. */
function keptLines(before: Store, after: Store, items: readonly RemovedSlotImpact[], today: string): string[] {
  const kept = items.filter((i): i is Kept => i.staysVisible && i.kind in WHY), more = kept.length - NAMED;
  const line = (i: Kept) => {
    const day = i.date < addDays(today, PREVIEW_WINDOW_DAYS) ? i.dayLabel : dayLabel(i.date), [was, time] = [before, after].map((store) => (i.kind === "eaten" ? undefined : resolveDay(store, i.date).slots.find((s) => s.slot === i.slot)?.time));
    return `${day} keeps ${i.slotLabel}${i.dish && i.dish !== i.slotLabel ? ` (${i.dish})` : ""}${time && time === was ? ` at ${time}` : ""}, ${WHY[i.kind]}.${time && time !== was ? ` It is at ${time} now.` : ""}`;
  };
  return [...kept.slice(0, NAMED).map(line), ...(more > 0 ? [`${more} more ${more === 1 ? "meal stays on its day" : "meals stay on their days"} like that.`] : [])];
}
/** A meal of today with a time of its own does not move with the usual ones. */
function ownTimes(after: Store, usual: readonly ResolvedSlotTime[], today: string): string[] {
  const own = resolveDay(after, today).slots.filter(({ slot, time }) => usual.some((m) => m.slot === slot && m.time !== time)).map(({ slot, time }) => ({ meal: mealName(slot), time }));
  if (own.length < 2) return own.map(({ meal, time }) => `Today ${meal} stays at ${time}, the time that it has for this day.`);
  return [`Today keeps the times that it has for this day: ${list(own.map(({ meal, time }) => `${meal} at ${time}`))}.`];
}

export async function applyMealCount({ count }: Action, account: AccountHandle, ctx: Pick<ApplyContext, "now" | "tz">): Promise<ApplyResult | AlreadyDone> {
  assertCurrent(account);
  const today = dateInZone(ctx.now ?? new Date(), ctx.tz) ?? todayIso();
  if (saved() === count) return { status: "applied", notices: ["It was set that way already."] };
  const recipes = count < mealCountFor(loadStore().settings, today) ? await plannedRecipes(account, today) : [];
  const store = loadStore(), previous = saved(), now = mealCountFor(store.settings, today);
  const last = [...Object.keys(store.days), ...(recipes ?? []).map((r) => r.localDate)].reduce((a, b) => (a > b ? a : b), today);
  const change = describeMealCountChange(store, count, today, recipes ?? [], Math.round((Date.parse(last) - Date.parse(today)) / DAY_MS) + 1);
  const usual = resolveSlotTimes("rest", await write(account, count), today), after = withAcceptedRecipeSelections(loadStore(), recipes ?? []);
  return {
    status: "applied", token: { kind: "set_meal_count", previous, written: count },
    notices: now === count ? [`You had ${count} meals a day already. Now it stays that way when your calorie target changes.`] : [
      `Your usual meal times are ${list(usual.map((m) => m.time))} now.`, ...ownTimes(after, usual, today), ...outOfOrder(usual, () => true),
      ...keptLines(withAcceptedRecipeSelections(store, recipes ?? []), after, change.affectedItems, today),
      ...(recipes === null ? ["I could not read the recipes that you planned. A day keeps a meal that has one."] : []),
      ...(change.hasHiddenOnlyItems ? ["A time or a note of a meal that is gone now is not lost: it is back when you add that meal again."] : []),
      ...remindersFollow(),
    ],
  };
}

export async function undoMealCount({ previous, written }: Token, account: AccountHandle): Promise<UndoOutcome> {
  assertCurrent(account);
  const now = saved();
  if (now === previous) return { already: true };
  if (now !== written) throw new Error("The number of meals changed since, so Undo left it alone.");
  await write(account, previous);
}
