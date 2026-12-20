"use client";
import type { CoachAction } from "@/lib/coach/actions";
import type { SkipUndoToken } from "@/lib/coach/actions/skip-slot";
import type { ApplyContext, ApplyResult, UndoWriteContext } from "@/lib/coach/apply-shared";
import { evidenceFor, orRefused, Refused, writeSlot } from "@/lib/coach/plan-write";
import { accountHandle } from "@/lib/device/account";
import { SLOT_LABELS } from "@/lib/meals";
import { slotState } from "@/lib/plan/override-state";
import { clearMeal, isSkipped, restoreMealMarked } from "@/lib/plan/skip-override";
import { previewSkip } from "@/lib/plan/skip-preview";
import { saveItemOverride } from "@/lib/plan-day-client";
import { loadStore } from "@/lib/store";
import type { SlotId, SlotOverride } from "@/lib/types";

export { slotState };
type SkipAction = Extract<CoachAction, { kind: "skip_slot" }>;
type RestoreAction = Extract<CoachAction, { kind: "restore_slot" }>;
type Ctx = Pick<ApplyContext, "account">;
const copy = (o: SlotOverride | undefined | null): SlotOverride | null => (o ? structuredClone(o) : null);
const heldNow = (date: string, slot: SlotId) => copy(loadStore().days[date]?.itemOverrides?.[slot]);
const runSlotToggle = (
  action: SkipAction | RestoreAction, ctx: Ctx,
  build: (now: { baseMealId: string | null }, previous: SlotOverride | null) => ReturnType<Parameters<typeof writeSlot>[0]["edit"]>,
): Promise<ApplyResult> => orRefused((async () => {
  const account = ctx.account ?? accountHandle(), { date, slot } = action;
  let previous: SlotOverride | null = null;
  const saved = await writeSlot({ account, date, slot, mode: "save", evidence: evidenceFor(account, null), hidden: true,
    edit: (now) => { previous = heldNow(date, slot); return build(now, previous); } });
  return { status: "applied", token: { kind: action.kind, date, slot, previous, applied: copy(saved.itemOverrides?.[slot]) } };
})());
export const applySkipSlot = (action: SkipAction, ctx: Ctx = {}) => runSlotToggle(action, ctx, (now, previous) => {
  const check = previewSkip(loadStore(), action.date, action.slot);
  if (!check.ok) throw new Refused(check.reason);
  return { shows: "same", write: (opts) => saveItemOverride(action.date, action.slot, clearMeal(copy(previous) ?? undefined, now.baseMealId), opts) };
});
export const applyRestoreSlot = (action: RestoreAction, ctx: Ctx = {}) => runSlotToggle(action, ctx, (_now, previous) => {
  if (!isSkipped(previous ?? undefined)) throw new Refused(`${SLOT_LABELS[action.slot]} is not skipped on that date.`);
  const restored = restoreMealMarked(copy(previous) ?? undefined);
  return { shows: restored.followPlan ? "plan" : restored.components, recipe: restored, write: (opts) => saveItemOverride(action.date, action.slot, restored, opts) };
});
export async function undoSkipSlot(token: SkipUndoToken<"skip_slot" | "restore_slot">, ctx: UndoWriteContext = {}): Promise<void> {
  const account = ctx.account ?? accountHandle(), { date, slot, previous } = token;
  await writeSlot({
    account, date, slot, mode: "undo", evidence: evidenceFor(account, ctx.rules ?? (token.kind === "skip_slot" ? "unstamped" : null)), hidden: true,
    edit: () => {
      if (slotState(heldNow(date, slot)) !== slotState(token.applied)) throw new Refused(`${SLOT_LABELS[slot]} has changed since, so Undo left it alone.`);
      return { shows: isSkipped(previous ?? undefined) ? [] : !previous || previous.followPlan ? "plan" : previous.components, recipe: previous, write: (opts) => saveItemOverride(date, slot, previous, opts) };
    },
  });
}
