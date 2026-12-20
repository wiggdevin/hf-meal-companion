/** Normalized food-family base name (first comma segment, folded accents/case). */
export const SAME_NAME_CAP = 25;

export const baseFoodName = (name: string): string =>
  (name ?? "").split(",")[0].normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

export function sameBaseName(a: string, b: string): boolean {
  const base = baseFoodName(a);
  return base.length > 0 && base === baseFoodName(b);
}
