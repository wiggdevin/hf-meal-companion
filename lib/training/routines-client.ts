// Online-only client for saved lift routines (GET/POST/DELETE /api/training/routines); idempotent via id + baseRev.
import { accountFetch, accountJson, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { MAX_EXERCISE_NAME, MAX_EXERCISES, MAX_ROUTINE_NAME } from "@/lib/training/limits";
import { exerciseKey } from "@/lib/training/shared";

const ENDPOINT = "/api/training/routines";
export { MAX_EXERCISE_NAME, MAX_EXERCISES, MAX_ROUTINE_NAME };
export type Routine = { id: string; rev: number; name: string; exercises: string[] };
export type RoutineSave = { id: string; baseRev: number; name: string; exercises: string[] };
type RoutineProblem = { at: "name" | number; message: string };
export type RoutinesRead = { state: "read"; routines: Routine[] } | { state: "offline" | "failed" };
export type RoutineDeleted = { state: "deleted" | "offline" | "conflict" | "failed" };
export type RoutineSaved = { state: "saved"; routine: Routine } | { state: "offline" | "conflict" | "failed" };

export function routineProblem({ name, exercises }: Pick<Routine, "name" | "exercises">): RoutineProblem | null {
  const title = name.trim();
  if (!title) return { at: "name", message: "Enter a name." };
  if (title.length > MAX_ROUTINE_NAME) return { at: "name", message: `Use ${MAX_ROUTINE_NAME} characters or fewer.` };
  if (exercises.length === 0) return { at: 0, message: "Add an exercise." };
  if (exercises.length > MAX_EXERCISES) return { at: MAX_EXERCISES, message: `A routine holds ${MAX_EXERCISES} exercises at most.` };
  const seen = new Set<string>();
  for (const [at, exercise] of exercises.entries()) {
    const key = exerciseKey(exercise);
    if (!key) return { at, message: "Enter the exercise, or remove it." };
    if (exercise.trim().length > MAX_EXERCISE_NAME) return { at, message: `Use ${MAX_EXERCISE_NAME} characters or fewer.` };
    if (seen.has(key)) return { at, message: "This exercise is in the routine already." };
    seen.add(key);
  }
  return null;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
function parseRoutine(v: unknown): Routine | null {
  if (!isObj(v) || typeof v.id !== "string" || !v.id || typeof v.name !== "string" || !Array.isArray(v.exercises)
    || !Number.isInteger(v.rev) || (v.rev as number) < 1 || !v.exercises.every((e) => typeof e === "string")) return null;
  const routine = { id: v.id, rev: v.rev as number, name: v.name, exercises: [...v.exercises] as string[] };
  return routineProblem(routine) === null ? routine : null;
}

export async function readRoutines(h: AccountHandle): Promise<RoutinesRead> {
  if (navigator.onLine === false) return { state: "offline" };
  try {
    const res = await accountFetch(h, ENDPOINT, { cache: "no-store" }, { budget: "commit" });
    if (!res.ok) return { state: "failed" };
    const body = await accountJson<unknown>(h, res);
    const routines = isObj(body) && Array.isArray(body.routines) ? body.routines.map(parseRoutine) : [null];
    return routines.every((r) => r !== null) ? { state: "read", routines } : { state: "failed" };
  } catch (e) { rethrowAccountChanged(e); return { state: "failed" }; }
}

export async function saveRoutine(h: AccountHandle, { id, baseRev, name, exercises }: RoutineSave): Promise<RoutineSaved> {
  if (navigator.onLine === false) return { state: "offline" };
  try {
    const sent = { id, baseRev, name: name.trim(), exercises: exercises.map((e) => e.trim()) };
    const res = await accountFetch(h, ENDPOINT, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sent) }, { budget: "commit" });
    if (res.status === 409) return { state: "conflict" };
    if (!res.ok) return { state: "failed" };
    const body = await accountJson<unknown>(h, res);
    const routine = isObj(body) ? parseRoutine(body.routine) : null;
    const matches = routine && routine.id === id && routine.rev === baseRev + 1 && routine.name === sent.name
      && routine.exercises.length === sent.exercises.length && routine.exercises.every((e, i) => e === sent.exercises[i]);
    return matches ? { state: "saved", routine } : { state: "failed" };
  } catch (e) { rethrowAccountChanged(e); return { state: "failed" }; }
}

/** Only the revision that the person saw. One that is gone already counts as deleted, so a lost answer can be asked for again. */
export async function deleteRoutine(h: AccountHandle, { id, rev }: Pick<Routine, "id" | "rev">): Promise<RoutineDeleted> {
  if (navigator.onLine === false) return { state: "offline" };
  try {
    const res = await accountFetch(h, `${ENDPOINT}?id=${encodeURIComponent(id)}&rev=${rev}`, { method: "DELETE" }, { budget: "commit" });
    return { state: res.ok ? "deleted" : res.status === 409 ? "conflict" : "failed" };
  } catch (e) { rethrowAccountChanged(e); return { state: "failed" }; }
}
