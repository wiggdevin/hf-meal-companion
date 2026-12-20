// Single energy rule matching SQL daily_energy: reported energy_kcal >= 0, else calculated energy_kcal_calc, else null.
import { round4 } from "./snapshot";

type EnergySource = "reported" | "calculated";
type EnergySnapshot = Readonly<Record<string, { readonly amount?: unknown } | null | undefined>> | null | undefined;
export type EnergySourceMix = EnergySource | "mixed" | null;

const usable = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null);

export function itemEnergy(snapshot: EnergySnapshot): { kcal: number; source: EnergySource } | null {
  const reported = usable(snapshot?.energy_kcal?.amount);
  if (reported !== null) return { kcal: reported, source: "reported" };
  const calculated = usable(snapshot?.energy_kcal_calc?.amount);
  return calculated !== null ? { kcal: calculated, source: "calculated" } : null;
}

export const itemKcal = (snapshot: EnergySnapshot): number | null => itemEnergy(snapshot)?.kcal ?? null;

export function energyTotal(snapshots: readonly EnergySnapshot[]) {
  let kcal: number | null = null;
  let [reportedItems, calculatedItems] = [0, 0];
  for (const snapshot of snapshots) {
    const energy = itemEnergy(snapshot);
    if (!energy) continue;
    kcal = round4((kcal ?? 0) + energy.kcal);
    if (energy.source === "reported") reportedItems += 1;
    else calculatedItems += 1;
  }
  const [itemsTotal, itemsWithValue] = [snapshots.length, reportedItems + calculatedItems];
  return { kcal, itemsWithValue, itemsTotal, reportedItems, calculatedItems, coverage: itemsTotal === 0 ? 0 : round4(itemsWithValue / itemsTotal) };
}

export const sourceMix = (reportedItems: number, calculatedItems: number): EnergySourceMix =>
  reportedItems > 0 && calculatedItems > 0 ? "mixed" : reportedItems > 0 ? "reported" : calculatedItems > 0 ? "calculated" : null;
