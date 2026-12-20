/** W004 shared energy-rule fixture (JSON-representable for Postgres jsonb twin tests). */
export type EnergyRuleCase = { name: string; snapshot: Record<string, { amount: number | string | null }>; kcal: number | null };
const r = (name: string, snapshot: EnergyRuleCase["snapshot"], kcal: number | null): EnergyRuleCase => ({ name, snapshot, kcal });
const e = (amount: number | string | null) => ({ amount });
export const ENERGY_RULE_CASES: readonly EnergyRuleCase[] = [
  r("reported wins over calculated", { energy_kcal: e(100), energy_kcal_calc: e(95) }, 100),
  r("reported null falls back to calculated", { energy_kcal: e(null), energy_kcal_calc: e(80) }, 80),
  r("calculated only (a Foundation food with no 1008 row)", { energy_kcal_calc: e(80) }, 80),
  r("a reported 0 is a measured zero", { energy_kcal: e(0), energy_kcal_calc: e(12) }, 0),
  r("a negative reported amount falls back", { energy_kcal: e(-1), energy_kcal_calc: e(80) }, 80),
  r("a string reported amount falls back", { energy_kcal: e("100"), energy_kcal_calc: e(80) }, 80),
  r("no energy field at all is unknown", {}, null),
  r("both fields null is unknown", { energy_kcal: e(null), energy_kcal_calc: e(null) }, null),
];
export const MEASURED_MACROS = { protein: 1, carbohydrate: 1, fat_total: 1, fiber_total: 1 } as const;
