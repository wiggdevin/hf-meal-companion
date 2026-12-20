/** Meal-role field delta (`{ role }` only, never carrying stale status/note/no_cook). */
import type { SyncOp } from "./types";

const ROLES: ReadonlySet<unknown> = new Set(["protein", "carb", "fat"]);

export function isRoleDelta(op: Pick<SyncOp, "entity" | "kind" | "payload">): boolean {
  if (op.entity !== "user_food_prefs" || op.kind !== "update") return false;
  const keys = Object.keys(op.payload ?? {});
  return keys.length === 1 && keys[0] === "role" && ROLES.has(op.payload.role);
}

export const hasStoredRole = (row: Record<string, unknown>): boolean => ROLES.has(row.role);
