/**
 * Online-only client for saved lift routines (GET and POST /api/prototype/routines, the local prototype).
 * Plan: docs/plans/2026-12-13-craft-spine.md. Nothing is cached or queued here: a routine is a list of
 * names, and the lift started from one is an ordinary session (components/training/store.ts).
 *
 * `id` is made once, when a new routine is opened, and `baseRev` is the revision the person saw (0 for a
 * new one). Sending the same save again is therefore safe after an answer that never came.
 */
import { accountFetch, accountJson, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { exerciseKey } from "@/lib/training/shared";

const ENDPOINT = "/api/prototype/routines";
export const MAX_ROUTINE_NAME = 60;
export const MAX_EXERCISES = 12;
export const MAX_EXERCISE_NAME = 120;

export type Routine = { id: string; rev: number; name: string; exercises: string[] };
export type RoutineSave = { id: string; baseRev: number; name: string; exercises: string[] };
/** `at`: the name, or the place of the exercise in the list. */
export type RoutineProblem = { at: "name" | number; message: string };

/** The first thing that keeps a routine from being saved, or null. Two spellings of one name are one exercise, as in a lift. */
export function routineProblem({ name, exercises }: Pick<Routine, "name" | "exercises">): RoutineProblem | null {
  const title = name.trim();
  if (title === "") return { at: "name", message: "Enter a name." };
  if (title.length > MAX_ROUTINE_NAME) return { at: "name", message: `Use ${MAX_ROUTINE_NAME} characters or fewer.` };
  if (exercises.length === 0) return { at: 0, message: "Add an exercise." };
  if (exercises.length > MAX_EXERCISES) return { at: MAX_EXERCISES, message: `A routine holds ${MAX_EXERCISES} exercises at most.` };
  const seen = new Set<string>();
  for (const [at, exercise] of exercises.entries()) {
    const key = exerciseKey(exercise);
    if (key === "") return { at, message: "Enter the exercise, or remove it." };
    if (exercise.trim().length > MAX_EXERCISE_NAME) return { at, message: `Use ${MAX_EXERCISE_NAME} characters or fewer.` };
    if (seen.has(key)) return { at, message: "This exercise is in the routine already." };
    seen.add(key);
  }
  return null;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function parseRoutine(v: unknown): Routine | null {
  if (!isObject(v) || typeof v.id !== "string" || v.id === "" || typeof v.name !== "string" || !Array.isArray(v.exercises)
    || !Number.isInteger(v.rev) || (v.rev as number) < 1 || !v.exercises.every((e) => typeof e === "string")) return null;
  const routine = { id: v.id, rev: v.rev as number, name: v.name, exercises: [...v.exercises] as string[] };
  return routineProblem(routine) === null ? routine : null;
}

const offline = () => navigator.onLine === false;

export type RoutinesRead = { state: "read"; routines: Routine[] } | { state: "offline" | "failed" };

/** The account's routines as they are now. One that can't be read fails the whole answer: it is never left out in silence. */
export async function readRoutines(h: AccountHandle): Promise<RoutinesRead> {
  if (offline()) return { state: "offline" };
  try {
    const res = await accountFetch(h, ENDPOINT, { cache: "no-store" }, { budget: "commit" });
    if (!res.ok) return { state: "failed" };
    const body = await accountJson<unknown>(h, res);
    const routines = isObject(body) && Array.isArray(body.routines) ? body.routines.map(parseRoutine) : [null];
    return routines.every((r) => r !== null) ? { state: "read", routines } : { state: "failed" };
  } catch (e) {
    rethrowAccountChanged(e);
    return { state: "failed" };
  }
}

/** `conflict`: the account holds another revision. `failed`: no answer that can be read, so it may have been saved or not. */
export type RoutineSaved = { state: "saved"; routine: Routine } | { state: "offline" | "conflict" | "failed" };

export async function saveRoutine(h: AccountHandle, { id, baseRev, name, exercises }: RoutineSave): Promise<RoutineSaved> {
  if (offline()) return { state: "offline" };
  try {
    const sent = { id, baseRev, name: name.trim(), exercises: exercises.map((e) => e.trim()) };
    const res = await accountFetch(h, ENDPOINT, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(sent) }, { budget: "commit" });
    if (res.status === 409) return { state: "conflict" };
    if (!res.ok) return { state: "failed" };
    const body = await accountJson<unknown>(h, res);
    const routine = isObject(body) ? parseRoutine(body.routine) : null;
    if (!routine || routine.id !== id || routine.rev !== baseRev + 1 || routine.name !== sent.name
      || routine.exercises.length !== sent.exercises.length
      || routine.exercises.some((exercise, i) => exercise !== sent.exercises[i])) return { state: "failed" };
    return { state: "saved", routine };
  } catch (e) {
    rethrowAccountChanged(e);
    return { state: "failed" };
  }
}
