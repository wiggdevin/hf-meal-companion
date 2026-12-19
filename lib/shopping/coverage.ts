// Maps meal coverage words ("breakfast") and slot ids ("meal-1") to each date's scheduled slots.
import { occasionAt, clockMinutes, type Occasion } from "@/lib/meals/occasion";
import { mealCountFor, resolveSlotTimes } from "@/lib/plan";
import type { ActiveTargetProfile, Settings } from "@/lib/types";
import type { MealWord } from "@/lib/recipes/occasion";

const MEAL_IDS = ["meal-1", "meal-2", "meal-3", "meal-4", "meal-5", "meal-6"] as const;
const LEGACY_SLOT: Readonly<Record<MealWord, string>> = { breakfast: "meal-1", lunch: "meal-2", dinner: "meal-3", snack: "meal-4" };
const USUAL_MINUTES: Readonly<Record<MealWord, number>> = { breakfast: 480, lunch: 750, snack: 930, dinner: 1110 };

export type PlanSchedule = { mealCount: number; slotTimes: Settings["slotTimes"]; shiftMinutes: number };
export type CoverageLabel = { kind: "slot"; slotId: string } | { kind: "occasion"; occasion: MealWord };
export type SlotClock = { slotId: string; time: string; occasion: Occasion };
export type CoverageFallback = { localDate: string; occasion: MealWord; slotId: string | null };

export function scheduleMealCount(mealsPerDay: unknown, trainingKcal: number | null | undefined): number {
  const chosen = typeof mealsPerDay === "number" ? mealsPerDay : null;
  const profile = typeof trainingKcal === "number" && Number.isFinite(trainingKcal)
    ? { training: { kcal: trainingKcal } } as ActiveTargetProfile : null;
  return mealCountFor({ mealsPerDay: chosen, activeTargetProfile: profile });
}
export function parseCoverage(label: string): CoverageLabel | null {
  const n = label.trim().toLowerCase();
  if (/^meal-[1-6]$/.test(n)) return { kind: "slot", slotId: n };
  return n in LEGACY_SLOT ? { kind: "occasion", occasion: n as MealWord } : null;
}
export function slotClocksFor(schedule: PlanSchedule, dayOverrides?: Readonly<Record<string, unknown>> | null): SlotClock[] {
  const times = resolveSlotTimes("rest", { slotTimes: schedule.slotTimes, shiftMinutes: schedule.shiftMinutes, mealsPerDay: schedule.mealCount });
  return times.map(({ slot, time }) => {
    const edit = dayOverrides?.[slot];
    const own = edit && typeof edit === "object" ? (edit as { time?: unknown }).time : undefined;
    const clock = typeof own === "string" && clockMinutes(own) !== null ? own : time;
    return { slotId: slot, time: clock, occasion: occasionAt(clock) };
  });
}
export function coverageOccasionForSlot(slot: SlotClock, fallbacks: readonly CoverageFallback[]): MealWord | undefined {
  const fb = fallbacks.find((r) => r.slotId === slot.slotId);
  return fb ? fb.occasion : slot.occasion !== "other" ? slot.occasion : undefined;
}
export function placeCoverage(labels: readonly CoverageLabel[], localDate: string, clocks: readonly SlotClock[]) {
  const chosen = new Map<string, SlotClock>();
  const fallbacks: CoverageFallback[] = [];
  for (const label of labels) {
    if (label.kind !== "slot") continue;
    const slot = clocks.find((r) => r.slotId === label.slotId);
    if (slot) chosen.set(slot.slotId, slot);
  }
  const named = new Set(chosen.keys());
  const unmatched: MealWord[] = [];
  for (const occasion of new Set(labels.flatMap((l) => l.kind === "occasion" ? [l.occasion] : []))) {
    const matching = clocks.filter((r) => r.occasion === occasion);
    if (matching.some((r) => named.has(r.slotId))) continue;
    const usual = USUAL_MINUTES[occasion];
    const match = matching.filter((r) => !chosen.has(r.slotId))
      .sort((a, b) => Math.abs((clockMinutes(a.time) ?? 0) - usual) - Math.abs((clockMinutes(b.time) ?? 0) - usual)
        || a.slotId.localeCompare(b.slotId))[0];
    if (match) chosen.set(match.slotId, match);
    else unmatched.push(occasion);
  }
  for (const occasion of unmatched) {
    const legacy = clocks.find((r) => r.slotId === LEGACY_SLOT[occasion] && !chosen.has(r.slotId)) ?? null;
    if (legacy) chosen.set(legacy.slotId, legacy);
    fallbacks.push({ localDate, occasion, slotId: legacy?.slotId ?? null });
  }
  const order = (id: string) => MEAL_IDS.indexOf(id as (typeof MEAL_IDS)[number]);
  return { slots: [...chosen.values()].sort((a, b) => order(a.slotId) - order(b.slotId)), fallbacks };
}
export const confirmFallbacks = (fallbacks: readonly CoverageFallback[], filled: ReadonlySet<string>) =>
  fallbacks.map((r) => r.slotId && !filled.has(`${r.localDate}:${r.slotId}`) ? { ...r, slotId: null } : r);
export function describeFallbacks(fallbacks: readonly CoverageFallback[]): string[] {
  const groups = new Map<string, { occasion: MealWord; slotId: string | null; dates: string[] }>();
  for (const row of fallbacks) {
    const k = `${row.occasion}:${row.slotId ?? ""}`;
    const g = groups.get(k) ?? { occasion: row.occasion, slotId: row.slotId, dates: [] };
    g.dates.push(row.localDate);
    groups.set(k, g);
  }
  return [...groups.values()].map(({ occasion, slotId, dates }) => slotId
    ? `No meal in your schedule falls at ${occasion} time on ${dates.join(", ")}; ${occasion} is planned in Meal ${slotId.slice(5)} instead.`
    : `${occasion[0].toUpperCase()}${occasion.slice(1)} is not planned on ${dates.join(", ")}: no free meal in your schedule falls at ${occasion} time.`);
}
