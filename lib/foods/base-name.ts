/** Normalized food-family base name (first comma segment, folded accents/case). */
export const SAME_NAME_CAP = 25;

export const baseFoodName = (name: string): string =>
  (name ?? "").split(",")[0].normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** "Tomatoes" and "Berries" as one: the last word of a name without its plural ending. For comparing, not for showing. */
export const foldPlural = (name: string): string =>
  name.replace(/oes$/, "o").replace(/(\w{2,})ies$/, "$1y").replace(/(\w{2,}[^s])s$/, "$1");

export function sameBaseName(a: string, b: string): boolean {
  const base = baseFoodName(a);
  return base.length > 0 && base === baseFoodName(b);
}
