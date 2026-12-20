import { starterRoleRequirement, type Starter, type StarterMark } from "./starter";
import type { FoodRole } from "@/lib/foods";

const ROLES = ["protein", "carb", "fat"] as const satisfies readonly FoodRole[];
export type StarterRoleReadiness = { role: FoodRole; need: number; have: number; available: number; left: number };
export type StarterReadiness = {
  ready: boolean; starterFree: boolean; rows: StarterRoleReadiness[];
  proteins: { selected: number; eligible: number; required: number; ready: boolean };
};

export function starterProteinAvailability(
  marks: Readonly<Record<string, StarterMark>>, choices: readonly Starter[], required: number,
) {
  const proteins = choices.filter((item) => item.role === "protein");
  const selected = proteins.filter((item) => marks[item.id] === "eats").length;
  const capped = Math.min(Math.max(0, required), proteins.length);
  return { selected, eligible: proteins.length, required: capped, ready: selected >= capped };
}

export function starterReadiness(
  marks: Readonly<Record<string, StarterMark>>, choices: readonly Starter[], plannedMeals = 0,
): StarterReadiness {
  const proteins = starterProteinAvailability(marks, choices, plannedMeals);
  const rows = ROLES.map((role) => {
    const need = Math.max(starterRoleRequirement(role, choices), role === "protein" ? proteins.required : 0);
    const available = choices.filter((item) => item.role === role).length;
    const have = choices.filter((item) => item.role === role && marks[item.id] === "eats").length;
    return { role, need, have, available, left: Math.max(0, need - have) };
  });
  return { ready: rows.every((row) => row.left === 0), starterFree: choices.length === 0, rows, proteins };
}
