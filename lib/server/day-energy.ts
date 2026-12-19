import type { SupabaseClient } from "@supabase/supabase-js";
import { NUTRIENT_UNITS } from "@/lib/nutrients/codes";
import { sourceMix, type EnergySourceMix } from "@/lib/nutrients/energy";
import type { NutrientTotal } from "@/lib/nutrients/totals";
import { readByDateChunks } from "@/lib/server/date-chunks";
import { numOrZero } from "@/lib/server/query-helpers";

export const DAILY_ENERGY_VIEW = "daily_energy";
export type DayEnergy = {
  localDate: string; kcal: number | null; itemsWithValue: number;
  itemsTotal: number; coverage: number; source: EnergySourceMix;
};
type Row = Record<string, unknown>;
const COLUMNS = "local_date, amount, items_with_value, items_total, coverage, reported_items, calculated_items";

export function dayEnergyFromRow(row: Row, localDate?: string): DayEnergy {
  const amount = row.amount == null ? null : Number(row.amount);
  return {
    localDate: localDate ?? String(row.local_date).slice(0, 10),
    kcal: amount !== null && Number.isFinite(amount) ? amount : null,
    itemsWithValue: numOrZero(row.items_with_value), itemsTotal: numOrZero(row.items_total),
    coverage: numOrZero(row.coverage), source: sourceMix(numOrZero(row.reported_items), numOrZero(row.calculated_items)),
  };
}
export async function readDailyEnergy(client: SupabaseClient, userId: string, from: string, to: string): Promise<Map<string, DayEnergy>> {
  const rows = await readByDateChunks(from, to, async (start, end) => {
    const { data, error } = await client.from(DAILY_ENERGY_VIEW).select(COLUMNS)
      .eq("user_id", userId).gte("local_date", start).lte("local_date", end).order("local_date", { ascending: true });
    if (error) throw error;
    return (data ?? []) as Row[];
  });
  return new Map(rows.map((row) => { const day = dayEnergyFromRow(row); return [day.localDate, day]; }));
}
export async function dayEnergy(client: SupabaseClient, userId: string, localDate: string): Promise<DayEnergy | null> {
  const { data, error } = await client.from(DAILY_ENERGY_VIEW).select(COLUMNS)
    .eq("user_id", userId).eq("local_date", localDate).maybeSingle();
  if (error) throw error;
  return data ? dayEnergyFromRow(data as Row, localDate) : null;
}
export async function dayEnergyPrivileged(admin: SupabaseClient, userId: string, localDate: string): Promise<DayEnergy | null> {
  const { data, error } = await admin.rpc("get_daily_energy", { p_user_id: userId, p_local_date: localDate });
  if (error) throw error;
  const row = (data as Row[] | null)?.[0];
  return row ? dayEnergyFromRow(row, localDate) : null;
}

export const energyNutrientTotal = (day: DayEnergy | null): NutrientTotal | null =>
  !day || day.kcal === null ? null : {
    code: "energy_kcal", amount: day.kcal, unit: NUTRIENT_UNITS.energy_kcal,
    itemsWithValue: day.itemsWithValue, itemsTotal: day.itemsTotal, coverage: day.coverage,
  };
