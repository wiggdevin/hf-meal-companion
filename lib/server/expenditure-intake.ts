import type { SupabaseClient } from "@supabase/supabase-js";
import { readByIdBatches } from "@/lib/server/date-chunks";
import { readDailyEnergy } from "@/lib/server/day-energy";
import { readPlanDaysRange } from "@/lib/server/query-helpers";
import type { IntakeDay } from "@/lib/expenditure";

type Row = Record<string, unknown>;
export type PlanDayState = { marked: Set<string>; eatenSlots: Map<string, Set<string>> };
export function eatenSlotIds(value: unknown): string[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  return Object.entries(value as Row).flatMap(([id, mark]) => {
    const eatenAt = mark && typeof mark === "object" ? (mark as Row).eaten_at : null;
    return typeof eatenAt === "string" && eatenAt.length > 0 ? [id] : [];
  });
}
export async function planDayState(admin: SupabaseClient, userId: string, from: string, to: string): Promise<PlanDayState> {
  const rows = await readPlanDaysRange(admin, userId, from, to, "local_date, day_complete_at, eaten_slots");
  const marked = new Set<string>(); const eatenSlots = new Map<string, Set<string>>();
  for (const row of rows) {
    const date = String(row.local_date).slice(0, 10);
    if (row.day_complete_at != null) marked.add(date);
    const ids = eatenSlotIds(row.eaten_slots);
    if (ids.length) eatenSlots.set(date, new Set(ids));
  }
  return { marked, eatenSlots };
}
export async function loggedSlots(admin: SupabaseClient, userId: string, dates: string[]): Promise<Map<string, Set<string>>> {
  const rows = await readByIdBatches(dates, async (batch) => {
    const { data, error } = await admin.from("log_entries").select("local_date, slot")
      .eq("user_id", userId).in("local_date", batch).is("deleted_at", null);
    if (error) throw error;
    return (data ?? []) as Row[];
  });
  const out = new Map<string, Set<string>>();
  for (const row of rows) {
    const date = String(row.local_date).slice(0, 10);
    (out.get(date) ?? out.set(date, new Set()).get(date)!).add(String(row.slot));
  }
  return out;
}
export async function unloggedEatenDates(admin: SupabaseClient, userId: string, eatenSlots: Map<string, Set<string>>): Promise<Set<string>> {
  const dates = [...eatenSlots.keys()].sort();
  if (!dates.length) return new Set();
  const logged = await loggedSlots(admin, userId, dates);
  return new Set(dates.filter((date) => [...eatenSlots.get(date)!].some((slot) => !logged.get(date)?.has(slot))));
}

/** Excludes days with no usable energy or an eaten planned slot lacking a same-slot log. */
export async function intakeDays(admin: SupabaseClient, userId: string, from: string, to: string): Promise<IntakeDay[]> {
  const [days, plan] = await Promise.all([readDailyEnergy(admin, userId, from, to), planDayState(admin, userId, from, to)]);
  const unknown = await unloggedEatenDates(admin, userId, plan.eatenSlots);
  return [...days.values()].flatMap((day) => day.kcal === null || unknown.has(day.localDate) ? [] : [{
    date: day.localDate, kcal: day.kcal, energyCoverage: day.coverage, userMarkedComplete: plan.marked.has(day.localDate),
  }]);
}
