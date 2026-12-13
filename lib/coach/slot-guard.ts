"use client";

/**
 * JG-002: no coach write, and no coach Undo, puts a line on a meal whose food is on Avoid now. It
 * looks at the lines the slot will really show against the ones it shows at that moment, so a
 * resized line, a skip brought back and an Undo count like a new food, while taking a food away, or
 * a change beside a line that was already there, always passes.
 *
 * `saveMealEdit` and `saveItemOverride` call it at the write itself (lib/plan-day-client.ts
 * `PlanWriteOpts`). This phone's marks only; the rest of the rules are lib/coach/plan-food-recheck.ts.
 */
import { mealName, sameComponent, slotContext, type UndoToken } from "@/lib/coach/apply-shared";
import { nameOnAvoid } from "@/lib/coach/avoid-now";
import type { AccountHandle } from "@/lib/device/account";
import { componentsForSlot } from "@/lib/plan/slot-override";
import { isSkipped } from "@/lib/plan/skip-override";
import type { PlanWriteOpts } from "@/lib/plan-day-client";
import { loadStore } from "@/lib/store";
import type { FoodComponent, SlotId, SlotOverride } from "@/lib/types";

type Held = SlotOverride | null | undefined;

const linesOf = (override: Held, planned: FoodComponent[]) =>
  isSkipped(override ?? undefined) ? [] : componentsForSlot(planned, override ?? undefined);

/** The first food `after` shows that `before` does not and that is on Avoid now, or null. */
function heldFood(h: AccountHandle, date: string, slot: SlotId, before: Held, after: Held): string | null {
  const planned = slotContext(date, slot)?.planned ?? [];
  const there = [...linesOf(before, planned)];
  for (const line of linesOf(after, planned)) {
    const at = there.findIndex((kept) => sameComponent(kept, line));
    if (at >= 0) there.splice(at, 1);
    else if (nameOnAvoid(h, line.name)) return line.name;
  }
  return null;
}

/** The write options of one slot write for `h`; `say` words the refusal. */
export function slotWrite(
  h: AccountHandle, date: string, slot: SlotId, say: (food: string) => string, ready?: () => Promise<void>,
): PlanWriteOpts {
  return { account: h, ready, guard: (day, patch) => {
    const food = heldFood(h, date, slot, day?.itemOverrides?.[slot], patch.itemOverrides?.[slot]);
    if (food) throw new Error(say(food));
  } };
}

export const undoHeld = (slot: SlotId) => (food: string) =>
  `${food} is on your Avoid list now, so Undo left ${mealName(slot)} alone.`;

/** Asked before the server performs an Undo: why the meals it brings back may not come back, or null. */
export function undoRefusal(h: AccountHandle, token: UndoToken): string | null {
  const back = token.kind === "skip_slot" || token.kind === "restore_slot" ? [token]
    : token.kind !== "set_slot_meal" ? [] : "dates" in token ? token.dates : [token];
  for (const { date, slot, previous } of back) {
    const food = heldFood(h, date, slot, loadStore().days[date]?.itemOverrides?.[slot], previous);
    if (food) return undoHeld(slot)(food);
  }
  return null;
}
