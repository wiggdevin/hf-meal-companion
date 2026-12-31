/** Normalized food-family base name (first comma segment, folded accents/case). */
export const SAME_NAME_CAP = 25;

export const baseFoodName = (name: string): string =>
  (name ?? "").split(",")[0].normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** "Tomatoes" and "Berries" as one: the last word of a name without its plural ending. For comparing, not for showing. */
export const foldPlural = (name: string): string =>
  name.replace(/oes$/, "o").replace(/(\w{2,})ies$/, "$1y").replace(/(\w{2,}[^s])s$/, "$1");

/** A family name for one and for many, "egg" and "eggs", to find a food in a list of families under either. "Peaches" can end in "e" or not, so each reading counts. */
export function familyForms(family: string): string[] {
  const ones = [foldPlural(family), family.replace(/(\w{2,}[^s])s$/, "$1"), family.replace(/(x|z|ch|sh)es$/, "$1")];
  const many = (one: string) => /[^aeiou]y$/.test(one) ? [`${one.slice(0, -1)}ies`] : /(?:x|z|ch|sh)$/.test(one) ? [`${one}es`] : one.endsWith("o") ? [`${one}es`, `${one}s`] : /s$/.test(one) ? [] : [`${one}s`];
  return [...new Set([family, ...ones, ...ones.flatMap(many)])];
}
/** Is this food the one an Avoid mark names? A mark on "Eggs" names "Egg" too. */
export const sameFamily = (marked: string, name: string): boolean => {
  const family = baseFoodName(marked), key = baseFoodName(name);
  return family.length > 0 && key.length > 0 && familyForms(key).includes(family);
};

export function sameBaseName(a: string, b: string): boolean {
  const base = baseFoodName(a);
  return base.length > 0 && base === baseFoodName(b);
}
