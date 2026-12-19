import type { SupabaseClient } from "@supabase/supabase-js";
import type { DayTotals } from "@/lib/log/contract";
import { isNutrientCode, NUTRIENT_UNITS, type NutrientCode } from "@/lib/nutrients/codes";
import { microCoverage, type NutrientTotal } from "@/lib/nutrients/totals";
import { dayEnergy, dayEnergyPrivileged, energyNutrientTotal, type DayEnergy } from "@/lib/server/day-energy";

type DailyTotalRow = {
  nutrient_code: string; amount: number | null;
  items_with_value: number; items_total: number; coverage: number | null;
};

function totalsFromRows(rows: DailyTotalRow[], localDate: string, energy: DayEnergy | null): DayTotals {
  const totals = new Map<NutrientCode, NutrientTotal>();
  const selected = energyNutrientTotal(energy);
  for (const row of rows) {
    const code = row.nutrient_code;
    if (!isNutrientCode(code)) continue;
    if (code === "energy_kcal" && selected) { totals.set(code, selected); continue; }
    totals.set(code, { code, amount: Number(row.amount ?? 0), unit: NUTRIENT_UNITS[code],
      itemsWithValue: Number(row.items_with_value ?? 0), itemsTotal: Number(row.items_total ?? 0), coverage: Number(row.coverage ?? 0) });
  }
  if (selected && !totals.has("energy_kcal")) totals.set("energy_kcal", selected);
  return { local_date: localDate, nutrients: [...totals.values()], micro_coverage_pct: microCoverage(totals).pct };
}
export async function dayTotals(client: SupabaseClient, userId: string, localDate: string): Promise<DayTotals> {
  const [{ data, error }, energy] = await Promise.all([
    client.from("daily_totals").select("nutrient_code, amount, items_with_value, items_total, coverage")
      .eq("user_id", userId).eq("local_date", localDate),
    dayEnergy(client, userId, localDate),
  ]);
  if (error) throw error;
  return totalsFromRows((data ?? []) as DailyTotalRow[], localDate, energy);
}
export async function dayTotalsPrivileged(admin: SupabaseClient, userId: string, localDate: string): Promise<DayTotals> {
  const [{ data, error }, energy] = await Promise.all([
    admin.rpc("get_daily_totals", { p_user_id: userId, p_local_date: localDate }),
    dayEnergyPrivileged(admin, userId, localDate),
  ]);
  if (error) throw error;
  return totalsFromRows((data ?? []) as DailyTotalRow[], localDate, energy);
}
async function totalsWithCaveats(
  readDay: (date: string) => Promise<DayTotals>, client: SupabaseClient, userId: string, dates: readonly string[],
): Promise<(DayTotals & Record<string, unknown>)[]> {
  const { dayTotalsCaveats, entryDaysInWindow } = await import("@/lib/server/log-recipe-coverage");
  const [totals, check] = await Promise.all([Promise.all(dates.map(readDay)), entryDaysInWindow(client, userId, dates[0], dates.at(-1)!, "mark")]);
  return totals.map((day, i) => ({ ...day, ...dayTotalsCaveats(check.days.get(dates[i])) }));
}

export const dayTotalsWithCaveats = (admin: SupabaseClient, userId: string, dates: readonly string[]) =>
  totalsWithCaveats((date) => dayTotalsPrivileged(admin, userId, date), admin, userId, dates);
export const dayTotalsWithCaveatsForClient = (client: SupabaseClient, userId: string, dates: readonly string[]) =>
  totalsWithCaveats((date) => dayTotals(client, userId, date), client, userId, dates);
