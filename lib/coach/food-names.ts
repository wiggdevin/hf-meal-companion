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

/** A name in the singular and in the plural. */
export const spellings = (name: string) => [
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

/** "Nuts, almonds": the catalogue puts the kind first, and the food after it. */
const KIND_FIRST = /^(?:nuts|seeds|fish|crustaceans|mollusks|cheese|cereals|snacks|beverages)$/i;
export const wordsOf = (name: string) => foodNameKey(name).split(/[ -]+/).map((word) => word.replace(/(?<=\w{2})s$/, ""));
/** The foods that they can mean. "Oats" is "Rolled oats", and "rice" is not "Rice vinegar". */
export function foodsNamed<F extends { name: string }>(foods: readonly F[], said: string, meal?: string): F[] {
  const words = wordsOf(said);
  const ways: ((food: F) => boolean)[] = [
    (food) => foodNameKey(food.name) === foodNameKey(said), (food) => catalogNameMatches(food.name, said),
    (food) => food.name.split(",", KIND_FIRST.test(food.name.split(",")[0]) ? 2 : 1).map(wordsOf).some((own) => words.includes(own.at(-1)!) && words.every((word) => own.includes(word))),
    () => meal !== undefined && foodNameKey(meal) === foodNameKey(said),
  ];
  return ways.map((way) => foods.filter(way)).find((some) => some.length > 0) ?? [];
}
/** The one food of a meal that they mean. Null when it could be two, or none. */
export function foodNamed<F extends { name: string }>(foods: readonly F[], said: string, meal: string): F | null {
  const found = foodsNamed(foods, said, meal);
  return found.length === 1 ? found[0] : null;
}
