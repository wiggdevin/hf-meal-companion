export function catalogFoodNames(name: string): string[] {
  const [head, ...qualifiers] = name.split(",").map((part) => part.trim()).filter(Boolean);
  if (!head) return [];
  const protectedQualifier = /(?:-free\b|\b(?:without|imitation|plant-based|substitute|non-dairy|vegan)\b)/i.test(qualifiers.join(" "));
  const taxonomy = /^(?:nuts|seeds|snacks|beverages|fish|crustaceans|mollusks|fast foods|restaurant|candies|cereals(?: ready-to-eat)?|soups|sauce|salad dressing|alcoholic beverage)$/i;
  const names = [name];
  if (!protectedQualifier && !(qualifiers.length && taxonomy.test(head))) names.push(head);
  if (qualifiers.length) {
    names.push(`${[...qualifiers].reverse().join(" ")} ${head}`);
    if (!protectedQualifier) names.push(`${qualifiers[0]} ${head}`);
  }
  if (!protectedQualifier && /^chicken (?:breast|thigh|drumstick|wing)(?: meat)?$/i.test(head)) {
    names.push("chicken", ...(qualifiers.length ? [`${qualifiers.join(" ")} chicken`] : []));
  }
  return [...new Set(names)];
}

export const foodNameKey = (name: string) => name.normalize("NFKD").replace(/[̀-ͯ]/g, "")
  .toLowerCase().replace(/[^\p{L}\p{N}%' -]/gu, " ").replace(/\s+/g, " ").trim();

const spellings = (name: string) => [
  name, `${name}s`, `${name}es`,
  ...(name.endsWith("ies") ? [`${name.slice(0, -3)}y`] : []),
  ...(name.endsWith("es") ? [name.slice(0, -2)] : []),
  ...(name.endsWith("s") ? [name.slice(0, -1)] : []),
  ...(name.endsWith("y") ? [`${name.slice(0, -1)}ies`] : []),
];

export function catalogNameMatches(catalogName: string, phrase: string): boolean {
  const forms = new Set(spellings(foodNameKey(phrase)));
  return catalogFoodNames(catalogName).some((alias) => forms.has(foodNameKey(alias)));
}
