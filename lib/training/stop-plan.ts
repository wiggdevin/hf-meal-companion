// Stops a plan of any kind: its days go from Train, from Today and from what the coach reads. What was done is kept apart from the plan, so it stays.
import { isAccountClosing, isCurrent, type AccountHandle } from "@/lib/device/account";
import { isWeekOf, parseProgramDoc } from "@/lib/training/active-program";
import { dropEndurancePlan, readEndurancePlan, saveEndurancePlan, type Sport } from "@/lib/training/endurance-plan";
import { planHere, putPlan } from "@/lib/training/other-plan";
import { parseSchedule } from "@/lib/training/schedule";

export type PlanKind = "program" | Sport;
/** False: another plan has come since, or this phone is full. */
export type StopUndo = () => boolean;

/** Null: nothing was stopped. Without a program the account holds an empty plan (plan-sync), so no phone brings the old one back. */
export function stopPlan(h: AccountHandle, kind: PlanKind): StopUndo | null {
  if (!isCurrent(h) || isAccountClosing()) return null;
  if (kind !== "program") {
    const plan = readEndurancePlan(h, kind);
    return plan && dropEndurancePlan(h, kind) ? () => readEndurancePlan(h, kind) === null && saveEndurancePlan(h, plan) : null;
  }
  const before = planHere(h), program = parseProgramDoc(before.program);
  const after = { program: null, week: program && isWeekOf(program, parseSchedule(before.week)) ? null : before.week };
  if (!program || !putPlan(h, after)) return null;
  return () => {
    const now = isCurrent(h) && !isAccountClosing() ? planHere(h) : null;
    return now !== null && now.program === null && now.week === after.week && putPlan(h, before);
  };
}
