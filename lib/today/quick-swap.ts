"use client";

import { undoSlot, writeMeals } from "@/lib/coach/apply-slot";
import type { SlotUndoState } from "@/lib/coach/apply-shared";
import { nameOnAvoid } from "@/lib/coach/avoid-now";
import { evidenceFor, stillAhead } from "@/lib/coach/plan-write";
import { assertCurrent, type AccountHandle } from "@/lib/device/account";
import { readPrefRefCache } from "@/lib/foods/prefs-client";
import { componentRuleMark, currentEligibleView, openWorldOf } from "@/lib/foods/rule-marks";
import { foodRulesEpoch, recipeVerdictEpoch } from "@/lib/foods/rules-epoch";
import { livePool } from "@/lib/meals/open-world";
import { plateMinutes } from "@/lib/plan/prep-minutes";
import { slotState } from "@/lib/plan/override-state";
import { recipeAccessForCurrentAccount } from "@/lib/recipe-access-client";
import { listRecipes } from "@/lib/recipes-client";
import { withAcceptedRecipeSelections } from "@/lib/recipes/accepted-overlay";
import { loadAcceptedRecipeSelections } from "@/lib/recipes/accepted-client";
import { resolveDay, scaledSlotTarget } from "@/lib/resolve";
import { phoneStamp } from "@/lib/shopping/week/memory";
import { loadStore } from "@/lib/store";
import { targetRevisionOn } from "@/lib/targets/revision";
import { todayResolveInputs } from "@/lib/today/resolve-inputs";
import { swapAlternatives, type SwapAlternative } from "@/lib/today/swap-alternatives";
import { withoutSlotOverride } from "@/lib/today/swap-base";
import type { SlotId, Store } from "@/lib/types";

export type QuickChoice = SwapAlternative & { minutes: number };
export type SwapSlot = { slot: SlotId; name: string; label: string; choices: QuickChoice[] };
const CHANGED = "That meal or its food rules changed. Refresh the options and choose again.";
const UNREAD = "Couldn’t verify your current food rules. Reconnect and try again.";
const keyOf = (row: SwapAlternative) => JSON.stringify([row.id, row.name, row.components]);
const signature = (store: Store, date: string) =>
  JSON.stringify([phoneStamp(store, date), store.days[date]?.eaten]);

/** Rotate similar choices over the week, keeping fast options and saved recipes easy to reach. */
export function rotateChoices(rows: QuickChoice[], date: string, onMenu: ReadonlySet<string>) {
  const shift = Math.trunc(Date.parse(date + "T12:00Z") / 86_400_000) % Math.max(rows.length, 1);
  const priority = (o: QuickChoice) => (o.minutes > 20 ? 4 : 0) + (onMenu.has(o.name) ? 2 : 0) + Number(o.source !== "Your recipe");
  return [...rows.slice(shift), ...rows.slice(0, shift)].sort((a, b) => priority(a) - priority(b));
}

/** Preview is read-only. The same account, food rules, recipe overlay, date and plan are
 * checked again on Save. No catalog recipe is flattened to bypass its own approval path. */
export async function readSwaps(h: AccountHandle, date: string) {
  assertCurrent(h);
  const store = loadStore(), { foods, settings } = store, stamp = signature(store, date);
  if (!settings.ruleReviewReady || !targetRevisionOn(settings, date))
    throw new Error("Review your targets and food rules before swapping meals.");
  const access = await recipeAccessForCurrentAccount(h, true);
  assertCurrent(h);
  const [proof, accepted, recipes] = await Promise.all([
    evidenceFor(h, null)(), access ? loadAcceptedRecipeSelections(date, date) : [],
    listRecipes().catch(() => []),
  ]);
  assertCurrent(h);
  if (!proof) throw new Error(UNREAD);
  const { set, state, epoch, seen } = proof;
  const view = currentEligibleView(foods, settings, set), open = openWorldOf(set);
  if (!view || view.blocksOnly) throw new Error(UNREAD);
  const pool = open ? livePool(open, foods) : {};
  const byId = Object.fromEntries(Object.entries(foods).filter(([id, f]) => view.ids.has(id) || f.status === "avoid"));
  const admitted = Object.values(pool), refs = readPrefRefCache(h.userId);
  const valid = () => {
    assertCurrent(h);
    if (foodRulesEpoch() !== epoch || recipeVerdictEpoch() !== seen || ("revoked" in set && set.revoked) ||
        Date.now() >= (state.ruleBoundaryAt ?? Infinity) || signature(loadStore(), date) !== stamp) throw new Error(CHANGED);
  };
  valid();
  const day = resolveDay(...todayResolveInputs(store, date, { eligibleFoodIds: set, accepted: { date, rows: accepted },
    recipeAccessEnabled: access, ruleReviewReady: true }).args);
  const onMenu = new Set(day.slots.map(s => s.meal?.name ?? ""));
  const slots: SwapSlot[] = [];
  for (const s of day.slots) {
    const slot = s.slot;
    if (!/^meal-[1-6]$/.test(slot) || !s.meal || s.eaten || s.meal.id.startsWith("recipe:") ||
        !stillAhead(date, slot, {})) continue;
    const target = scaledSlotTarget(withoutSlotOverride(store, date, slot), date, day.dayType, slot);
    if (!target) continue;
    const all = swapAlternatives({ slot, target, date, eligible: set, foods: byId, clock: s.time, currentMealId: s.meal.id,
      currentComponents: s.components, refs, recipes, quickFirst: true });
    const options = all.flatMap(row => {
      if (!row.components.length || row.components.some(c => !Number.isFinite(c.qty) || c.qty <= 0 ||
          nameOnAvoid(h, c.name) || componentRuleMark(c, foods, view, admitted))) return [];
      const source = row.foodIds.map(id => byId[id] ?? pool[id]);
      if (!source.length || source.some(f => !f || f.status === "avoid")) return [];
      return [{ ...row, minutes: plateMinutes(source) }];
    });
    if (options.length) slots.push({ slot, label: s.label, name: s.meal.name, choices: rotateChoices(options, date, onMenu) });
  }
  return { slots, stamp, valid };
}

export async function changeMeal(h: AccountHandle, date: string, before: string, slot: SlotId, choice: QuickChoice) {
  const latest = await readSwaps(h, date);
  const fresh = latest.slots.find(s => s.slot === slot)?.choices.find(o => keyOf(o) === keyOf(choice));
  if (before !== latest.stamp || !fresh) throw new Error(CHANGED);
  const [token] = await writeMeals([{ date, slot, title: fresh.name, components: fresh.components }], { account: h }, () => {
    latest.valid();
    if (!stillAhead(date, slot, {})) throw new Error(CHANGED);
  });
  return token;
}

export async function revertMeal(h: AccountHandle, token: SlotUndoState) {
  assertCurrent(h);
  const { date, slot } = token;
  const current = () => loadStore().days[date]?.itemOverrides?.[slot];
  const before = slotState(current());
  if (!token.mutationId || current()?.mutationId !== token.mutationId || !stillAhead(date, slot, {})) throw new Error(CHANGED);
  const access = await recipeAccessForCurrentAccount(h, true);
  assertCurrent(h);
  if (access) {
    const accepted = await loadAcceptedRecipeSelections(date, date);
    assertCurrent(h);
    const store = loadStore();
    const shown = withAcceptedRecipeSelections(store, accepted).days[date]?.itemOverrides?.[slot];
    if (shown !== store.days[date]?.itemOverrides?.[slot]) throw new Error(CHANGED);
  }
  assertCurrent(h);
  if (slotState(current()) !== before || !stillAhead(date, slot, {})) throw new Error(CHANGED);
  await undoSlot({ kind: "set_slot_meal", ...token }, { account: h });
}
