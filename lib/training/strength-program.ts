/**
 * Strength program generator, deterministic movement swaps, and per-account device persistence
 * (docs/plans/2026-12-13-craft-spine.md). Pure logic plus account-scoped localStorage only:
 * no training prescriptions, and no writes to nutrition targets, calendar, session store or history.
 */
import { isAccountClosing, isCurrent, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { exerciseKey } from "@/lib/training/shared";

export type Equipment = "dumbbells" | "bodyweight";
export type StrengthProgram = {
  count: 2 | 3 | 4;
  equipment: Equipment;
  days: { name: string; exercises: string[] }[];
};

const PROGRAM_KEY = "strength-program";
const VALID_COUNTS = [2, 3, 4] as const;
const MOVEMENTS_PER_DAY = 4;
const MAX_DAY_NAME = 60;
const DAY_NAMES = ["Full Body A", "Full Body B", "Full Body C", "Full Body D"] as const;

type Category = "squat" | "push" | "hinge" | "pull";
export type MovementCategory = Category | "core" | "mobility";
const CATEGORIES: readonly Category[] = ["squat", "push", "hinge", "pull"];

/**
 * Full-body movement pools requiring ONLY the selected equipment and floor space
 * (no bench, rack, pull-up bar, cables, bands, or extra gear).
 */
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

/** Additional pools for curated mobility, core, and express circuit programs. */
export const EXTRA_MOVEMENT_POOLS: Record<"core" | "mobility", Record<Equipment, readonly string[]>> = {
  core: {
    dumbbells: ["Dumbbell suitcase carry", "Dumbbell Russian twist", "Weighted dead bug", "Dumbbell side bend"],
    bodyweight: ["Forearm plank", "Dead bug", "Hollow body hold", "Mountain climber"],
  },
  mobility: {
    dumbbells: ["World's greatest stretch", "Cat-cow flow", "90/90 hip switch", "Thoracic open book", "Deep squat hold", "Downward dog pedal"],
    bodyweight: ["World's greatest stretch", "Cat-cow flow", "90/90 hip switch", "Thoracic open book", "Deep squat hold", "Downward dog pedal"],
  },
};

type CatalogEntry = { canonical: string; category: Category; index: number };

function buildLookup(equipment: Equipment): ReadonlyMap<string, CatalogEntry> {
  const map = new Map<string, CatalogEntry>();
  for (const category of CATEGORIES) {
    for (const [index, canonical] of CATALOG[equipment][category].entries()) {
      map.set(exerciseKey(canonical), { canonical, category, index });
    }
  }
  return map;
}

const LOOKUP: Record<Equipment, ReadonlyMap<string, CatalogEntry>> = {
  dumbbells: buildLookup("dumbbells"),
  bodyweight: buildLookup("bodyweight"),
};

type ExtendedEntry = { canonical: string; category: MovementCategory; equipment: Equipment };

function buildExtendedLookup(): ReadonlyMap<string, ExtendedEntry> {
  const map = new Map<string, ExtendedEntry>();
  for (const equipment of ["dumbbells", "bodyweight"] as const) {
    for (const category of CATEGORIES) {
      for (const canonical of CATALOG[equipment][category]) {
        map.set(exerciseKey(canonical), { canonical, category, equipment });
      }
    }
    for (const category of ["core", "mobility"] as const) {
      for (const canonical of EXTRA_MOVEMENT_POOLS[category][equipment]) {
        const key = exerciseKey(canonical);
        if (!map.has(key)) map.set(key, { canonical, category, equipment: category === "mobility" ? "bodyweight" : equipment });
      }
    }
  }
  return map;
}

const EXTENDED_LOOKUP = buildExtendedLookup();

export function programMovement(name: string): string | undefined {
  return EXTENDED_LOOKUP.get(exerciseKey(name))?.canonical;
}

export function movementCategory(name: string): MovementCategory | undefined {
  return EXTENDED_LOOKUP.get(exerciseKey(name))?.category;
}

export function allCatalogMovements(): readonly string[] {
  return [...EXTENDED_LOOKUP.values()].map((e) => e.canonical);
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is StrengthProgram["count"] =>
  typeof v === "number" && (VALID_COUNTS as readonly number[]).includes(v);
const isEquipment = (v: unknown): v is Equipment => v === "dumbbells" || v === "bodyweight";

function cloneProgram(plan: StrengthProgram): StrengthProgram {
  return {
    count: plan.count,
    equipment: plan.equipment,
    days: plan.days.map((day) => ({ name: day.name, exercises: [...day.exercises] })),
  };
}

function parseProgram(value: unknown): StrengthProgram | null {
  if (!isObject(value) || !isCount(value.count) || !isEquipment(value.equipment)) return null;
  if (!Array.isArray(value.days) || value.days.length !== value.count) return null;

  const allowed = LOOKUP[value.equipment];
  const seenDays = new Set<string>();
  const days: { name: string; exercises: string[] }[] = [];

  for (const rawDay of value.days) {
    if (!isObject(rawDay) || typeof rawDay.name !== "string") return null;
    const name = rawDay.name.trim();
    if (name === "" || name.length > MAX_DAY_NAME) return null;
    const dayKey = exerciseKey(name);
    if (seenDays.has(dayKey)) return null;
    seenDays.add(dayKey);

    if (!Array.isArray(rawDay.exercises) || rawDay.exercises.length !== MOVEMENTS_PER_DAY) return null;
    const seenExercises = new Set<string>();
    const exercises: string[] = [];
    for (const rawExercise of rawDay.exercises) {
      if (typeof rawExercise !== "string") return null;
      const entry = allowed.get(exerciseKey(rawExercise));
      if (!entry) return null;
      const exKey = exerciseKey(entry.canonical);
      if (seenExercises.has(exKey)) return null;
      seenExercises.add(exKey);
      exercises.push(entry.canonical);
    }
    days.push({ name, exercises });
  }

  return { count: value.count, equipment: value.equipment, days };
}

/** Generate a deterministic full-body program for `count` days using only `equipment`. Pure; writes nothing. */
export function generateProgram(count: 2 | 3 | 4, equipment: Equipment): StrengthProgram {
  if (!isCount(count)) throw new RangeError(`Unsupported day count: ${String(count)}`);
  if (!isEquipment(equipment)) throw new RangeError(`Unsupported equipment: ${String(equipment)}`);
  const pool = CATALOG[equipment];
  return {
    count,
    equipment,
    days: Array.from({ length: count }, (_, dayIndex) => ({
      name: DAY_NAMES[dayIndex],
      exercises: CATEGORIES.map((category) => pool[category][dayIndex]),
    })),
  };
}

/**
 * Immutably cycle the exercise at `(dayIndex, exerciseIndex)` to the next deterministic
 * same-equipment, same-category movement that is not already in that day.
 */
export function swapExercise(
  plan: StrengthProgram,
  dayIndex: number,
  exerciseIndex: number,
): StrengthProgram {
  const next = cloneProgram(plan);
  if (!isEquipment(next.equipment)) return next;
  if (!Number.isInteger(dayIndex) || dayIndex < 0 || dayIndex >= next.days.length) return next;
  const day = next.days[dayIndex];
  if (!Number.isInteger(exerciseIndex) || exerciseIndex < 0 || exerciseIndex >= day.exercises.length) return next;

  const entry = LOOKUP[next.equipment].get(exerciseKey(day.exercises[exerciseIndex]));
  if (!entry) return next;

  const pool = CATALOG[next.equipment][entry.category];
  const used = new Set(
    day.exercises.filter((_, i) => i !== exerciseIndex).map(exerciseKey),
  );
  for (let step = 1; step < pool.length; step += 1) {
    const candidate = pool[(entry.index + step) % pool.length];
    if (!used.has(exerciseKey(candidate))) {
      day.exercises[exerciseIndex] = candidate;
      return next;
    }
  }
  return next;
}

/** Read and validate the account's saved strength program, or null if absent, invalid, or stale. */
export function readProgram(h: AccountHandle): StrengthProgram | null {
  if (!isCurrent(h) || isAccountClosing()) return null;
  const raw = readAccountItem(h, PROGRAM_KEY);
  if (!raw) return null;
  try {
    return parseProgram(JSON.parse(raw));
  } catch {
    return null;
  }
}

/**
 * Validate and persist `plan` for account `h`. Returns false without writing when `h` is stale
 * or closing, `plan` is invalid (including unsupported equipment), or storage is blocked/full.
 */
export function saveProgram(h: AccountHandle, plan: StrengthProgram): boolean {
  if (!isCurrent(h) || isAccountClosing()) return false;
  const clean = parseProgram(plan);
  if (!clean) return false;
  return writeAccountItem(h, PROGRAM_KEY, JSON.stringify(clean));
}
