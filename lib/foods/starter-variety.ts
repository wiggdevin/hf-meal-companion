/** Reorders starter foods so each prefix covers distinct plate parts and families. */
import { starterFood, type Starter, type StarterMark } from "@/lib/foods/starter";
import { mealFamily, partsOf, type Part } from "@/lib/meals/parts";

const PART_PATTERN: readonly Part[] = ["anchor", "starch", "veg", "fat", "starch", "fruit", "veg", "protein"];
const ROLE_PART = { protein: "anchor", carb: "starch", fat: "fat" } as const;
const FAMILY_GROUP: Readonly<Record<string, string>> = {
  salmon: "fish", tuna: "fish", "white fish": "fish", "smoked salmon": "fish",
  tempeh: "tofu", rice: "grain", quinoa: "grain",
};

function asFood(item: Starter) {
  try { return starterFood(item.id, "eats"); } catch { return null; }
}

export function starterPart(item: Starter): Part {
  const food = asFood(item);
  return (food ? partsOf(food)[0] : undefined) ?? ROLE_PART[item.role];
}

function familyOf(item: Starter): string {
  const name = asFood(item)?.name;
  if (!name) return item.id;
  const family = mealFamily(name)?.key;
  if (family) return FAMILY_GROUP[family] ?? family;
  const words = name.split(",")[0].trim().toLowerCase().split(/\s+/);
  const head = words[words.length - 1] ?? item.id;
  return FAMILY_GROUP[head] ?? head;
}

function roundRobin<T>(items: readonly T[], bucketOf: (item: T) => string): T[] {
  const buckets = new Map<string, T[]>();
  for (const item of items) {
    const key = bucketOf(item);
    const list = buckets.get(key);
    if (list) list.push(item); else buckets.set(key, [item]);
  }
  const lists = [...buckets.values()];
  const out: T[] = [];
  for (let i = 0; out.length < items.length; i += 1) {
    for (const list of lists) if (i < list.length) out.push(list[i]);
  }
  return out;
}

export function starterVarietyOrder(items: readonly Starter[]): Starter[] {
  const byPart = new Map<Part, Starter[]>();
  for (const item of items) {
    const part = starterPart(item);
    byPart.set(part, [...(byPart.get(part) ?? []), item]);
  }
  const queues = new Map([...byPart].map(([part, list]) => [part, roundRobin(list, familyOf)]));
  const out: Starter[] = [];
  while (out.length < items.length) {
    for (const part of PART_PATTERN) {
      const next = queues.get(part)?.shift();
      if (next) out.push(next);
    }
  }
  return out;
}

export function starterFillOrder(
  open: readonly Starter[], choices: readonly Starter[], marks: Readonly<Record<string, StarterMark>>,
): Starter[] {
  const covered = new Set(choices.filter((item) => marks[item.id] === "eats").map(starterPart));
  const ordered = starterVarietyOrder(open);
  return [...ordered.filter((i) => !covered.has(starterPart(i))), ...ordered.filter((i) => covered.has(starterPart(i)))];
}
