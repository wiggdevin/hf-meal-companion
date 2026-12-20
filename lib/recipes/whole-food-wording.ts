// Fail-closed plain-food wording check: clears only when wording and catalog row name the same whole food.
import { classifyWholeFood, namesPreparedOrCompound } from "@/lib/policy/whole-foods";

type PlainFood = { wording: RegExp; catalog: RegExp };
const PLAIN_FOODS: Readonly<Record<string, PlainFood>> = {
  chicken: { wording: /^chicken(?: breasts?| thighs?)?$/, catalog: /^chicken, (?:broilers or fryers, )?(?:breast|thigh)/ },
  salmon: { wording: /^salmon$/, catalog: /^fish, salmon, / },
  egg: { wording: /^eggs?$/, catalog: /^egg, whole, / },
  quinoa: { wording: /^quinoa$/, catalog: /^quinoa, cooked$/ },
  broccoli: { wording: /^broccoli$/, catalog: /^broccoli, / },
  spinach: { wording: /^spinach$/, catalog: /^spinach, / },
  carrot: { wording: /^carrots?$/, catalog: /^carrots, raw$/ },
  tomato: { wording: /^tomato(?:es)?$/, catalog: /^tomatoes, red, ripe, raw, / },
  lemon: { wording: /^lemons?$/, catalog: /^lemons, raw, without peel$/ },
  "olive oil": { wording: /^olive oil$/, catalog: /^oil, olive, salad or cooking$/ },
  water: { wording: /^water$/, catalog: /^water, bottled, generic$/ },
  sirloin: { wording: /^sirloin steak$/, catalog: /^beef, top sirloin, steak, separable lean only, / },
};
const ALLOWED = "cooked|roasted|baked|broiled|grilled|steamed|boiled|hard-boiled|raw|fresh|diced|sliced|chopped|cubed|peeled";
const LEADING = new RegExp(`^(?:(?:${ALLOWED})\\s+)*`);
const TRAILING = new RegExp(`(?:,\\s*(?:${ALLOWED}))*$`);
const PROCESSED = /\b(?:bread(?:ed|ing)?|batter(?:ed)?|marinat(?:ed|e)|season(?:ed|ing)?|glaze[ds]?|smoked|cured|candied|sweetened|flavou?red|infused|ready[\s-]to[\s-](?:eat|serve|heat|cook)|store[\s-]bought|deli|pre-?cooked|pre-?made|instant|rotisserie|packaged|jarred|sandwich(?:es)?|toast|pies?)\b/i;

export function plainFoodOf(wording: string): string | null {
  const lower = wording.toLowerCase().replace(/\s+/g, " ").trim();
  if (PROCESSED.test(lower) || namesPreparedOrCompound(lower)) return null;
  const head = lower.replace(LEADING, "").replace(TRAILING, "").trim();
  return Object.keys(PLAIN_FOODS).find((food) => PLAIN_FOODS[food].wording.test(head)) ?? null;
}

export function wholeFoodNameForWording(wording: string, description: string | null | undefined): string | null {
  if (!description) return null;
  const food = plainFoodOf(wording);
  if (!food || !PLAIN_FOODS[food].catalog.test(description.toLowerCase().trim())) return null;
  const row = classifyWholeFood({ foodName: description });
  const own = classifyWholeFood({ foodName: wording.toLowerCase().replace(LEADING, "").replace(TRAILING, "").trim() });
  return row && own && own.intrinsic.every((key) => row.intrinsic.includes(key)) ? description : null;
}
