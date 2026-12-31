// Pure strength program generator, deterministic movement swapper, and account-scoped storage.
import { isAccountClosing, isCurrent, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import type { WeightUnit } from "@/lib/health/units";
import { LOAD_STEP } from "@/lib/training/progression";
import { exerciseKey } from "@/lib/training/shared";

/** `gym` is bars, machines and cables, with the dumbbells that a gym has too. */
export type Equipment = "dumbbells" | "bodyweight" | "gym";
export const EQUIPMENT_LABEL: Record<Equipment, string> = { gym: "Gym", dumbbells: "Dumbbells", bodyweight: "Bodyweight" };
export type StrengthProgram = { count: 2 | 3 | 4; equipment: Equipment; days: { name: string; exercises: string[] }[] };
type Category = "squat" | "push" | "hinge" | "pull";
export type MovementCategory = Category | "core" | "mobility";

const PROGRAM_KEY = "strength-program";
const VALID_COUNTS = [2, 3, 4] as const;
const [MOVEMENTS_PER_DAY, MAX_DAY_NAME] = [4, 60];
const DAY_NAMES = ["Full Body A", "Full Body B", "Full Body C", "Full Body D"] as const;
const CATEGORIES: readonly Category[] = ["squat", "push", "hinge", "pull"];

const CATALOG: Record<Equipment, Record<Category, readonly string[]>> = {
  dumbbells: {
    squat: ["Goblet squat", "Dumbbell split squat", "Dumbbell reverse lunge", "Dumbbell front squat"],
    push: ["Dumbbell floor press", "Dumbbell overhead press", "Dumbbell Arnold press", "Dumbbell floor fly"],
    hinge: ["Dumbbell Romanian deadlift", "Dumbbell glute bridge", "Dumbbell sumo deadlift", "Dumbbell single-leg deadlift"],
    pull: ["Dumbbell bent-over row", "Dumbbell gorilla row", "Dumbbell renegade row", "Dumbbell reverse fly"],
  },
  bodyweight: {
    squat: ["Bodyweight squat", "Reverse lunge", "Split squat", "Sumo squat"],
    push: ["Push-up", "Pike push-up", "Wide push-up", "Diamond push-up"],
    hinge: ["Glute bridge", "Single-leg glute bridge", "Bodyweight good morning", "Single-leg hip hinge"],
    pull: ["Superman pull", "Reverse snow angel", "Prone W raise", "Prone T raise"],
  },
  gym: {
    squat: ["Back squat", "Leg press", "Barbell front squat", "Hack squat", "Leg extension"],
    push: ["Bench press", "Barbell overhead press", "Incline bench press", "Machine chest press", "Cable triceps pushdown"],
    hinge: ["Barbell Romanian deadlift", "Conventional deadlift", "Barbell hip thrust", "Seated leg curl"],
    pull: ["Lat pulldown", "Seated cable row", "Barbell row", "Cable face pull", "Cable biceps curl"],
  },
};
const MOBILITY_POOL = ["World's greatest stretch", "Cat-cow flow", "90/90 hip switch", "Thoracic open book", "Deep squat hold", "Downward dog pedal"] as const;
const EXTRA_MOVEMENT_POOLS: Record<"core" | "mobility", Record<Equipment, readonly string[]>> = {
  core: {
    dumbbells: ["Dumbbell suitcase carry", "Dumbbell Russian twist", "Weighted dead bug", "Dumbbell side bend"],
    bodyweight: ["Forearm plank", "Dead bug", "Hollow body hold", "Mountain climber"],
    gym: ["Cable crunch", "Cable Pallof press", "Cable woodchop", "Machine crunch"],
  },
  mobility: { dumbbells: MOBILITY_POOL, bodyweight: MOBILITY_POOL, gym: MOBILITY_POOL },
};
/** What can be done with it, its own movements first. */
const withIts = (eq: Equipment, of: (eq: Equipment) => readonly string[]): readonly string[] => (eq === "gym" ? [...of("gym"), ...of("dumbbells")] : of(eq));
const poolOf = (eq: Equipment, category: Category) => withIts(eq, (e) => CATALOG[e][category]);

type CatalogEntry = { canonical: string; category: Category };
const buildLookup = (eq: Equipment): ReadonlyMap<string, CatalogEntry> =>
  new Map(CATEGORIES.flatMap((category) => poolOf(eq, category).map((canonical) => [exerciseKey(canonical), { canonical, category }] as const)));
const LOOKUP: Record<Equipment, ReadonlyMap<string, CatalogEntry>> = { dumbbells: buildLookup("dumbbells"), bodyweight: buildLookup("bodyweight"), gym: buildLookup("gym") };

const EXTENDED_LOOKUP = (() => {
  const map = new Map<string, { canonical: string; category: MovementCategory; equipment: Equipment }>();
  for (const equipment of ["dumbbells", "bodyweight", "gym"] as const) {
    for (const category of CATEGORIES) for (const canonical of CATALOG[equipment][category]) map.set(exerciseKey(canonical), { canonical, category, equipment });
    for (const category of ["core", "mobility"] as const) {
      for (const canonical of EXTRA_MOVEMENT_POOLS[category][equipment]) {
        const key = exerciseKey(canonical);
        if (!map.has(key)) map.set(key, { canonical, category, equipment: category === "mobility" ? "bodyweight" : equipment });
      }
    }
  }
  return map;
})();

export const movementCategory = (name: string): MovementCategory | undefined => EXTENDED_LOOKUP.get(exerciseKey(name))?.category;
/** The movements that the app has a picture and a guide for, by what they train. */
export const movementsFor = (equipment: Equipment): Record<MovementCategory, readonly string[]> =>
  ({ squat: poolOf(equipment, "squat"), push: poolOf(equipment, "push"), hinge: poolOf(equipment, "hinge"), pull: poolOf(equipment, "pull"),
    core: withIts(equipment, (e) => EXTRA_MOVEMENT_POOLS.core[e]), mobility: MOBILITY_POOL });
/** Every movement of the library, those for the equipment of `first` before the others. */
export const allCatalogMovements = (first?: Equipment): readonly string[] =>
  [...new Set([...(isEquipment(first) ? Object.values(movementsFor(first)).flat() : []), ...[...EXTENDED_LOOKUP.values()].map((e) => e.canonical)])];

const STACK_STEP: Record<WeightUnit, number> = { lb: 10, kg: 5 }, LIGHT_BARS: readonly string[] = ["Bench press", "Barbell overhead press", "Incline bench press", "Barbell row"];
/** One step up in weight. A machine, a cable and a bar for the legs or hips go up by more than dumbbells and the lighter bars.
 *  Here, and not in progression.ts: every page loads that file, and it must not bring this list with it. */
export const loadStep = (exercise: string): Record<WeightUnit, number> => {
  const held = EXTENDED_LOOKUP.get(exerciseKey(exercise)); return held?.equipment === "gym" && !LIGHT_BARS.includes(held.canonical) ? STACK_STEP : LOAD_STEP;
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is StrengthProgram["count"] => typeof v === "number" && (VALID_COUNTS as readonly number[]).includes(v);
const isEquipment = (v: unknown): v is Equipment => typeof v === "string" && Object.hasOwn(EQUIPMENT_LABEL, v);

function parseProgram(value: unknown): StrengthProgram | null {
  if (!isObj(value) || !isCount(value.count) || !isEquipment(value.equipment) || !Array.isArray(value.days) || value.days.length !== value.count) return null;
  const allowed = LOOKUP[value.equipment];
  const seenDays = new Set<string>();
  const days: { name: string; exercises: string[] }[] = [];
  for (const rawDay of value.days) {
    if (!isObj(rawDay) || typeof rawDay.name !== "string") return null;
    const name = rawDay.name.trim();
    const dayKey = exerciseKey(name);
    if (!name || name.length > MAX_DAY_NAME || seenDays.has(dayKey) || !Array.isArray(rawDay.exercises) || rawDay.exercises.length !== MOVEMENTS_PER_DAY) return null;
    seenDays.add(dayKey);
    const seenEx = new Set<string>();
    const exercises: string[] = [];
    for (const rawEx of rawDay.exercises) {
      const entry = typeof rawEx === "string" ? allowed.get(exerciseKey(rawEx)) : undefined;
      if (!entry || seenEx.has(exerciseKey(entry.canonical))) return null;
      seenEx.add(exerciseKey(entry.canonical));
      exercises.push(entry.canonical);
    }
    days.push({ name, exercises });
  }
  return { count: value.count, equipment: value.equipment, days };
}

export function generateProgram(count: 2 | 3 | 4, equipment: Equipment): StrengthProgram {
  if (!isCount(count)) throw new RangeError(`Unsupported day count: ${String(count)}`);
  if (!isEquipment(equipment)) throw new RangeError(`Unsupported equipment: ${String(equipment)}`);
  return { count, equipment, days: Array.from({ length: count }, (_, i) => ({ name: DAY_NAMES[i], exercises: CATEGORIES.map((c) => poolOf(equipment, c)[i]) })) };
}

export function swapExercise(plan: StrengthProgram, dayIndex: number, exerciseIndex: number): StrengthProgram {
  const next: StrengthProgram = { count: plan.count, equipment: plan.equipment, days: plan.days.map((d) => ({ name: d.name, exercises: [...d.exercises] })) };
  if (!isEquipment(next.equipment) || !Number.isInteger(dayIndex) || dayIndex < 0 || dayIndex >= next.days.length) return next;
  const day = next.days[dayIndex];
  if (!Number.isInteger(exerciseIndex) || exerciseIndex < 0 || exerciseIndex >= day.exercises.length) return next;
  const entry = LOOKUP[next.equipment].get(exerciseKey(day.exercises[exerciseIndex]));
  if (!entry) return next;
  // Around from the movement that the day began with, so that a gym runs out of its own before the dumbbells come.
  const own = CATALOG[next.equipment][entry.category], pool = [...own.slice(dayIndex), ...own.slice(0, dayIndex), ...poolOf(next.equipment, entry.category).slice(own.length)];
  const used = new Set(day.exercises.filter((_, i) => i !== exerciseIndex).map(exerciseKey));
  for (let step = 1; step < pool.length; step += 1) {
    const candidate = pool[(pool.indexOf(entry.canonical) + step) % pool.length];
    if (!used.has(exerciseKey(candidate))) { day.exercises[exerciseIndex] = candidate; break; }
  }
  return next;
}

export function readProgram(h: AccountHandle): StrengthProgram | null {
  if (!isCurrent(h) || isAccountClosing()) return null;
  const raw = readAccountItem(h, PROGRAM_KEY);
  try { return raw ? parseProgram(JSON.parse(raw)) : null; } catch { return null; }
}

export function saveProgram(h: AccountHandle, plan: StrengthProgram): boolean {
  if (!isCurrent(h) || isAccountClosing()) return false;
  const clean = parseProgram(plan);
  return clean ? writeAccountItem(h, PROGRAM_KEY, JSON.stringify(clean)) : false;
}
