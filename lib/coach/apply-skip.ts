"use client";

/**
 * Skip a meal for one date, or bring it back, through the exact write Today's Clear uses:
 * `saveItemOverride` with `clearMeal` (app/page.tsx changeMeal), one plan_days sync op. Undo puts
 * the previous override back only while the slot still holds what this action wrote.
 */

import type { CoachAction } from "@/lib/coach/actions";
import type { SkipUndoToken } from "@/lib/coach/actions/skip-slot";
import type { ApplyContext, ApplyResult, UndoWriteContext } from "@/lib/coach/apply-shared";
import { evidenceOnce, orRefused, Refused, writeSlot } from "@/lib/coach/plan-write";
import { accountHandle } from "@/lib/device/account";
import { SLOT_LABELS } from "@/lib/meals";
import { slotState } from "@/lib/plan/override-state";
import { clearMeal, isSkipped, restoreMealMarked } from "@/lib/plan/skip-override";
import { previewSkip } from "@/lib/plan/skip-preview";
import { saveItemOverride } from "@/lib/plan-day-client";
import { loadStore } from "@/lib/store";
import type { SlotId, SlotOverride } from "@/lib/types";

type SkipAction = Extract<CoachAction, { kind: "skip_slot" }>;
type RestoreAction = Extract<CoachAction, { kind: "restore_slot" }>;
type Ctx = Pick<ApplyContext, "account">;

const copy = (override: SlotOverride | undefined | null): SlotOverride | null =>
  override ? structuredClone(override) : null;

/** What the slot holds, for Undo's "has it changed since?" — shared with the server's coach Undo. */
export { slotState };

/** The slot's override as stored now; read in the write's own turn (lib/coach/plan-write.ts). */
const heldNow = (date: string, slot: SlotId) => copy(loadStore().days[date]?.itemOverrides?.[slot]);

export function applySkipSlot(action: SkipAction, ctx: Ctx = {}): Promise<ApplyResult> {
  return orRefused((async () => {
    const account = ctx.account ?? accountHandle();
    const { date, slot } = action;
    let previous: SlotOverride | null = null;
    // `hidden`: a meal the person added has no plan of its own behind it; `previewSkip` decides.
    const saved = await writeSlot({ account, date, slot, mode: "save", evidence: evidenceOnce(account, null),
      hidden: true, edit: (now) => {
        const check = previewSkip(loadStore(), date, slot);
        if (!check.ok) throw new Refused(check.reason);
        previous = heldNow(date, slot);
        return { shows: "same", write: (opts) => saveItemOverride(date, slot,
          clearMeal(copy(previous) ?? undefined, now.baseMealId), opts) };
      } });
    return { status: "applied", token: { kind: "skip_slot", date, slot,
      previous, applied: copy(saved.itemOverrides?.[slot]) } };
  })());
}

export function applyRestoreSlot(action: RestoreAction, ctx: Ctx = {}): Promise<ApplyResult> {
  return orRefused((async () => {
    const account = ctx.account ?? accountHandle();
    const { date, slot } = action;
    let previous: SlotOverride | null = null;
    const saved = await writeSlot({ account, date, slot, mode: "save", evidence: evidenceOnce(account, null),
      hidden: true, edit: () => {
        previous = heldNow(date, slot);
        if (!isSkipped(previous ?? undefined)) {
          throw new Refused(`${SLOT_LABELS[slot]} is not skipped on that date.`);
        }
        const restored = restoreMealMarked(copy(previous) ?? undefined);
        return { shows: restored.followPlan ? "plan" : restored.components, recipe: restored,
          write: (opts) => saveItemOverride(date, slot, restored, opts) };
      } });
    return { status: "applied", token: { kind: "restore_slot", date, slot,
      previous, applied: copy(saved.itemOverrides?.[slot]) } };
  })());
}

export async function undoSkipSlot(
  token: SkipUndoToken<"skip_slot" | "restore_slot">, ctx: UndoWriteContext = {},
): Promise<void> {
  const account = ctx.account ?? accountHandle();
  const { date, slot, previous } = token;
  const appliedUnder = ctx.rules ?? (token.kind === "skip_slot" ? "unstamped" : null);
  await writeSlot({ account, date, slot, mode: "undo", evidence: evidenceOnce(account, appliedUnder),
    hidden: true, edit: () => {
      if (slotState(heldNow(date, slot)) !== slotState(token.applied)) {
        throw new Refused(`${SLOT_LABELS[slot]} has changed since, so Undo left it alone.`);
      }
      return { shows: isSkipped(previous ?? undefined) ? [] : !previous || previous.followPlan ? "plan" : previous.components,
        recipe: previous, write: (opts) => saveItemOverride(date, slot, previous, opts) };
    } });
}
