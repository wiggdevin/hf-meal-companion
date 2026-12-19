/** Health Overview Orbit nodes: nutrients, water, activity, and sleep/recovery. Pure. */
import type { BodyCapability } from "@/lib/health/capability";
import type { DailyHealthRow } from "@/lib/health/contract";
import { boundLabel, eatenBound, withBound } from "@/lib/nutrition-display";
import type { Macros } from "@/lib/types";
import { formatWater, formatWaterOf, type WaterUnit } from "@/lib/water-units";

export const ORBIT_KEYS = ["calories", "carbs", "protein", "fat", "water", "activity", "recovery"] as const;
export type OrbitKey = (typeof ORBIT_KEYS)[number];
type NutrientKey = "calories" | "carbs" | "protein" | "fat";
export type OrbitBody = { capability: BodyCapability; loading: boolean; row: DailyHealthRow | null; offline: boolean; fetchedAt: string | null };
export type OrbitWater = { cups: number; goal: number; unit?: WaterUnit };
export type OrbitState = "ready" | "loading" | "off" | "empty";
export type OrbitNode = { key: OrbitKey; name: string; label: string; amount: string; spoken: string; state: OrbitState; progress: number | null; over: boolean; bound?: boolean };

export const NUTRIENTS: Record<NutrientKey, { macro: keyof Macros; name: string; label: string; unit: string }> = {
  calories: { macro: "kcal", name: "Calories eaten", label: "Eaten", unit: "kcal" },
  carbs: { macro: "carbs", name: "Carbohydrates", label: "Carbs", unit: "g" },
  protein: { macro: "protein", name: "Protein", label: "Protein", unit: "g" },
  fat: { macro: "fat", name: "Fat", label: "Fat", unit: "g" },
};
export const fmt = (n: number) => Math.round(n).toLocaleString("en-US");
export const nutrientBalance = (consumed: number, target: number) => {
  const diff = Math.round(target - consumed);
  return diff >= 0 ? { remaining: diff, over: 0 } : { remaining: 0, over: -diff };
};
export const sleepAmount = (minutes: number) => {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  return h === 0 ? `${total % 60}m` : `${h}h ${String(total % 60).padStart(2, "0")}m`;
};

function nutrientNode(key: NutrientKey, targets: Macros, consumed: Macros, partial = false): OrbitNode {
  const spec = NUTRIENTS[key];
  const value = consumed[spec.macro];
  const target = targets[spec.macro];
  const { over } = nutrientBalance(value, target);
  const amount = `${fmt(value)} ${spec.unit}`;
  const bound = eatenBound(partial);
  const passed = target > 0 && over > 0;
  const spoken = target > 0
    ? `${spec.name}: ${withBound(fmt(value), bound)} of ${fmt(target)} ${spec.unit}${over > 0 ? `, ${withBound(fmt(over), bound)} ${spec.unit} over` : ""}`
    : `${spec.name}: ${withBound(amount, bound)}`;
  const label = partial ? `${boundLabel(bound)}${passed ? ", over" : ""}` : passed ? `${spec.label} over` : spec.label;
  return { key, name: spec.name, label, amount, spoken, state: "ready", ...(partial ? { bound: true } : {}), progress: target > 0 ? Math.min(1, value / target) : null, over: passed };
}

function waterNode(water: OrbitWater | undefined): OrbitNode {
  const base = { key: "water" as const, name: "Water", label: "Water", over: false };
  if (!water) return { ...base, amount: "…", spoken: "Water: loading", state: "loading", progress: null };
  const unit = water.unit ?? "cups";
  return { ...base, amount: formatWater(water.cups, unit), spoken: water.goal > 0 ? `Water: ${formatWaterOf(water.cups, water.goal, unit)}` : `Water: ${formatWater(water.cups, unit)}`, state: "ready", progress: water.goal > 0 ? Math.min(1, water.cups / water.goal) : null };
}

export const bodyState = (body: OrbitBody | undefined): Exclude<OrbitState, "ready" | "empty"> | "read" =>
  !body || body.capability === "unknown" ? "loading" : body.capability === "disabled" ? "off" : body.loading ? "loading" : "read";

function bodyNode(key: "activity" | "recovery", name: string, fallbackLabel: string, body: OrbitBody | undefined, pick: (row: DailyHealthRow) => { label: string; amount: string } | null): OrbitNode {
  const base = { key, name, progress: null, over: false };
  const state = bodyState(body);
  if (state === "loading") return { ...base, label: fallbackLabel, amount: "…", spoken: `${name}: loading`, state };
  if (state === "off") return { ...base, label: fallbackLabel, amount: "Off", spoken: `${name}: body data off`, state };
  const value = body?.row ? pick(body.row) : null;
  return value ? { ...base, ...value, spoken: `${name}: ${value.amount}`, state: "ready" } : { ...base, label: fallbackLabel, amount: "—", spoken: `${name}: nothing recorded`, state: "empty" };
}

export const orbitNodes = ({ targets, consumed, water, body, partial = false }: { targets: Macros; consumed: Macros; water: OrbitWater | undefined; body: OrbitBody | undefined; partial?: boolean }): OrbitNode[] => [
  ...(["calories", "carbs", "protein", "fat"] as const).map((k) => nutrientNode(k, targets, consumed, partial)),
  waterNode(water),
  bodyNode("activity", "Active burn", "Active", body, (r) => r.active_kcal != null ? { label: "Active", amount: `${fmt(r.active_kcal)} kcal` } : r.steps != null ? { label: "Steps", amount: fmt(r.steps) } : null),
  bodyNode("recovery", "Sleep and recovery", "Recovery", body, (r) => r.sleep_minutes != null ? { label: "Sleep", amount: sleepAmount(r.sleep_minutes) } : r.readiness_score != null ? { label: "Readiness", amount: fmt(r.readiness_score) } : null),
];
