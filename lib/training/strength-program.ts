// Pure strength program generator, deterministic movement swapper, and account-scoped storage.
import { isAccountClosing, isCurrent, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { exerciseKey } from "@/lib/training/shared";

export type Equipment = "dumbbells" | "bodyweight";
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
};
const MOBILITY_POOL = ["World's greatest stretch", "Cat-cow flow", "90/90 hip switch", "Thoracic open book", "Deep squat hold", "Downward dog pedal"] as const;
const EXTRA_MOVEMENT_POOLS: Record<"core" | "mobility", Record<Equipment, readonly string[]>> = {
  core: {
    dumbbells: ["Dumbbell suitcase carry", "Dumbbell Russian twist", "Weighted dead bug", "Dumbbell side bend"],
    bodyweight: ["Forearm plank", "Dead bug", "Hollow body hold", "Mountain climber"],
  },
  mobility: { dumbbells: MOBILITY_POOL, bodyweight: MOBILITY_POOL },
};

type CatalogEntry = { canonical: string; category: Category; index: number };
const buildLookup = (eq: Equipment): ReadonlyMap<string, CatalogEntry> =>
  new Map(CATEGORIES.flatMap((category) => CATALOG[eq][category].map((canonical, index) => [exerciseKey(canonical), { canonical, category, index }] as const)));
const LOOKUP: Record<Equipment, ReadonlyMap<string, CatalogEntry>> = { dumbbells: buildLookup("dumbbells"), bodyweight: buildLookup("bodyweight") };

const EXTENDED_LOOKUP = (() => {
  const map = new Map<string, { canonical: string; category: MovementCategory; equipment: Equipment }>();
  for (const equipment of ["dumbbells", "bodyweight"] as const) {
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
  ({ ...CATALOG[equipment], core: EXTRA_MOVEMENT_POOLS.core[equipment], mobility: MOBILITY_POOL });
export const allCatalogMovements = (): readonly string[] => [...EXTENDED_LOOKUP.values()].map((e) => e.canonical);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is StrengthProgram["count"] => typeof v === "number" && (VALID_COUNTS as readonly number[]).includes(v);
const isEquipment = (v: unknown): v is Equipment => v === "dumbbells" || v === "bodyweight";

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
  const pool = CATALOG[equipment];
  return { count, equipment, days: Array.from({ length: count }, (_, i) => ({ name: DAY_NAMES[i], exercises: CATEGORIES.map((c) => pool[c][i]) })) };
}

export function swapExercise(plan: StrengthProgram, dayIndex: number, exerciseIndex: number): StrengthProgram {
  const next: StrengthProgram = { count: plan.count, equipment: plan.equipment, days: plan.days.map((d) => ({ name: d.name, exercises: [...d.exercises] })) };
  if (!isEquipment(next.equipment) || !Number.isInteger(dayIndex) || dayIndex < 0 || dayIndex >= next.days.length) return next;
  const day = next.days[dayIndex];
  if (!Number.isInteger(exerciseIndex) || exerciseIndex < 0 || exerciseIndex >= day.exercises.length) return next;
  const entry = LOOKUP[next.equipment].get(exerciseKey(day.exercises[exerciseIndex]));
  if (!entry) return next;
  const pool = CATALOG[next.equipment][entry.category];
  const used = new Set(day.exercises.filter((_, i) => i !== exerciseIndex).map(exerciseKey));
  for (let step = 1; step < pool.length; step += 1) {
    const candidate = pool[(entry.index + step) % pool.length];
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
