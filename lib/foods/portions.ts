/** Canonical portion-list builder (ordered real portions + synthetic 100 g tail). */
export type Portion = { id: string | null; label: string; grams: number; kcal: number | null };
export type RealPortionInput = { id: string | null; label: string; grams: number; isDefault: boolean };

export const kcalForPortion = (grams: number, kcalPer100g: number | null): number | null =>
  kcalPer100g === null ? null : Math.round((grams * kcalPer100g) / 100);

export function buildPortions(
  real: RealPortionInput[], kcalPer100g: number | null,
): { portions: Portion[]; defaultPortion: Portion | null } {
  const toPortion = (p: RealPortionInput): Portion =>
    ({ id: p.id, label: p.label, grams: p.grams, kcal: kcalForPortion(p.grams, kcalPer100g) });
  const tail: Portion = { id: null, label: "100 g", grams: 100, kcal: kcalForPortion(100, kcalPer100g) };
  const defaultReal = real.find((p) => p.isDefault) ?? real[0] ?? null;
  return { portions: [...real.map(toPortion), tail], defaultPortion: defaultReal ? toPortion(defaultReal) : null };
}
