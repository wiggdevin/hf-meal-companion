/** Safe, idempotent training-week installation for onboarding completion.
 * Never overwrites an existing local/server program, schedule, or customized routine. */
import { accountFetch, accountJson, currentAccountOrNull, isAccountClosing, isCurrent, type AccountHandle } from "@/lib/device/account";
import { readAccountItem } from "@/lib/device/account-storage";
import { PROGRAM_DOC_KEY, readActiveProgram, routineNameForDay } from "@/lib/training/active-program";
import type { ProgramDoc } from "@/lib/training/program-builder";
import { commitProgram } from "@/lib/training/program-client";
import { syncTrainingPlan } from "@/lib/training/plan-sync";
import { readRoutines, type Routine } from "@/lib/training/routines-client";
import { SCHEDULE_KEY } from "@/lib/training/schedule";
import { readProgram } from "@/lib/training/strength-program";

export type OnboardingTrainingInstallResult =
  | { state: "installed"; doc: ProgramDoc }
  | { state: "skipped" }
  | { state: "partial"; message: string; doc: ProgramDoc };

export type InstallTrainingDeps = {
  readRoutinesImpl?: typeof readRoutines;
  commitProgramImpl?: typeof commitProgram;
  syncTrainingPlanImpl?: typeof syncTrainingPlan;
  newId?: () => string;
};

const sameAccount = (h: AccountHandle | null): h is AccountHandle => {
  if (!h) return false;
  const now = currentAccountOrNull();
  if (!now || now.userId !== h.userId || now.epoch !== h.epoch) return false;
  try { return isCurrent(h) && !isAccountClosing(); } catch { return true; }
};

/** True when this device already stores any active program, schedule, or legacy strength plan for this account. */
export function hasExistingLocalTrainingPlan(h: AccountHandle | null): boolean {
  if (!h) return false;
  try {
    if (readActiveProgram(h) !== null) return true;
    if (readProgram(h) !== null) return true;
    if (readAccountItem(h, SCHEDULE_KEY)) return true;
    if (readAccountItem(h, PROGRAM_DOC_KEY)) return true;
  } catch {
    return false;
  }
  return false;
}

const sameExercises = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x, i) => x.trim() === b[i].trim());

/** Gives any colliding lift day a fresh routine ID so customized routines are never overwritten. */
export function avoidCollidingRoutineIds(
  doc: ProgramDoc,
  existing: readonly Routine[],
  newId: () => string = () => crypto.randomUUID(),
): ProgramDoc {
  if (existing.length === 0) return doc;
  const byId = new Map(existing.map((r) => [r.id, r]));
  let changed = false;
  const days = doc.days.map((day) => {
    if (day.kind !== "lift" || !day.routineId) return day;
    const held = byId.get(day.routineId);
    if (!held) return day;
    const expectedName = routineNameForDay(doc.name, day.name);
    if (held.name.trim() === expectedName.trim() && sameExercises(held.exercises, day.exercises)) return day;
    changed = true;
    return { ...day, routineId: newId() };
  });
  return changed ? { ...doc, days } : doc;
}

type ServerPlanPayload = { plan?: { program?: unknown; week?: unknown; unreadable?: unknown } | null };

/** Checks local and server plans, preserves existing customized routines, and commits safely. */
export async function installOnboardingTraining(
  h: AccountHandle,
  doc: ProgramDoc,
  deps: InstallTrainingDeps = {},
): Promise<OnboardingTrainingInstallResult> {
  if (!sameAccount(h)) return { state: "skipped" };
  if (hasExistingLocalTrainingPlan(h)) return { state: "skipped" };

  const readRoutinesFn = deps.readRoutinesImpl ?? readRoutines;
  const commitFn = deps.commitProgramImpl ?? commitProgram;
  const syncFn = deps.syncTrainingPlanImpl ?? syncTrainingPlan;

  try {
    const res = await accountFetch(h, "/api/training/plan", { cache: "no-store" });
    if (!sameAccount(h) || !res.ok) return { state: "skipped" };
    const body = await accountJson<ServerPlanPayload>(h, res);
    if (!sameAccount(h)) return { state: "skipped" };
    const plan = body?.plan;
    if (plan && (plan.program || plan.week || plan.unreadable)) return { state: "skipped" };
  } catch {
    return { state: "skipped" };
  }

  let safeDoc = doc;
  try {
    const routines = await readRoutinesFn(h);
    if (!sameAccount(h)) return { state: "skipped" };
    if (routines.state !== "read") return { state: "skipped" };
    safeDoc = avoidCollidingRoutineIds(doc, routines.routines, deps.newId);
  } catch {
    return { state: "skipped" };
  }

  if (!sameAccount(h)) return { state: "skipped" };
  const committed = await commitFn(h, safeDoc);
  if (!sameAccount(h)) return { state: "skipped" };
  if (committed.state === "committed") {
    void syncFn(h).catch(() => undefined);
    return { state: "installed", doc: safeDoc };
  }
  if (committed.savedCount > 0) {
    return {
      state: "partial",
      doc: safeDoc,
      message: `Your nutrition plan is saved, but only ${committed.savedCount} of ${committed.totalRoutines} training days saved. Tap Try again to finish, or uncheck training to open Today.`,
    };
  }
  return { state: "skipped" };
}
