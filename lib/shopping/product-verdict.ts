/** Whether the food rules of a person let them see a product of a shop. Shops send no label, so there are three answers: its name clears it, it is left out, or it is shown as "Not verified" with the foods to look for on the label.
 *  Not verified are products whose shop says nothing, or says "gluten free" only on the page. One is never shown when its name, its list of ingredients or a warning names the food. */
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { LEFT_OPEN, type OpenFood } from "@/lib/shopping/known-words";
import type { OnPage } from "@/lib/shopping/page-label";
import { avoidedIn, inIt, named } from "@/lib/shopping/product-words";
import { withShoppingRuleMarks, type ShoppingRuleContext } from "@/lib/shopping/rule-marks";

/** What the words of a shop say of one product. `said`: its name and its kind. `open`: what can be in it without a word of the shop. `warned`: whom the shop warns. `page`: what its page says itself, read only when the name leaves a question. */
export type Said = { said: readonly string[]; kinds: readonly string[]; contents: readonly string[]; open: readonly OpenFood[]; warned: readonly OpenFood[]; page: () => OnPage };
/** `check`: the foods to look for on the label, or null when its name clears it. `promised`: the shop says somewhere that none of them is in it. */
export type Verdict = { check: string[] | null; promised: boolean };
type Open = (typeof LEFT_OPEN)[number];

const NOBODY: ShoppingRuleContext = { profile: EMPTY_PROFILE, avoid: { refIds: new Set(), names: new Set(), foodDbIds: new Set() }, evidence: { status: "ready", preferenceFlags: [], facts: new Map() } };
const allergicTo = (...avoid_allergens: string[]): ShoppingRuleContext => ({ ...NOBODY, profile: { ...EMPTY_PROFILE, avoid_allergens } });
const ONLY = Object.fromEntries((Object.entries({ wheat: "gluten", milk: "dairy", egg: "egg", fish: "fish", shrimp: "shellfish", almond: "tree-nut", peanut: "peanut", soy: "soy", sesame: "sesame" }) as [OpenFood, string][]).map(([food, key]) => [food, allergicTo(key)])) as Record<OpenFood, ShoppingRuleContext>;

/** Why the food rules leave these words out, or null. Only words can be judged: a shop sends no label. */
export function against(said: readonly string[], contents: readonly string[], rules: ShoppingRuleContext, judged = said): string | null {
  // Vegan cheese is no milk for the rules, and still a cheese for somebody who has cheese on Avoid.
  const kinds = judged.map(inIt).filter(Boolean), avoided = avoidedIn([...said.map(named), ...kinds, ...contents], rules.avoid?.names ?? []);
  const [item] = withShoppingRuleMarks([{ name: kinds[0] ?? "", identity: null, sources: [...kinds, ...contents, ...avoided].map((ingredientName) => ({ ingredientName })) }], rules);
  return item.ruleMark?.reason ?? null;
}

/** Mostly set with gelatin, and few shops say so. */
const JELLIED = /\b(?:marsh)?mallows?\b|\bgumm(?:y|ies|i)\b|\bjell-?o\b|\bkrisp(?:y|ie|ies)\streats?\b|(?<!\b(?:dried|dry|crispy|crunchy)\s)\bfruit\ssnacks\b/i;
/** The rules of a person in three parts: the foods that a shop often does not name, how they eat, and all the rest. */
export type AskedRules = { all: ShoppingRuleContext; foods: readonly Open[]; diet: ShoppingRuleContext | null; rest: ShoppingRuleContext };
const flagsOf = ({ evidence }: ShoppingRuleContext) => evidence.status === "ready" ? evidence.preferenceFlags : [];
const withFlags = (rules: ShoppingRuleContext, preferenceFlags: readonly PolicyPreferenceFlag[]): ShoppingRuleContext => ({ ...rules, evidence: { status: "ready", preferenceFlags, facts: new Map() } });
const DIETS = ["vegan", "vegetarian"] as readonly PolicyPreferenceFlag[], MEATLESS = withFlags(NOBODY, ["vegetarian"] as readonly PolicyPreferenceFlag[]);
const FOOD_OF: Partial<Record<PolicyPreferenceFlag, OpenFood>> = { no_eggs: "egg", no_soy: "soy", no_peanuts: "peanut", no_shellfish: "shrimp" };
export function askedOf(rules: ShoppingRuleContext): AskedRules {
  // Not for a food that they only put on Avoid. Of how a person eats, fish is not asked: nobody hides it in pasta, so there only an allergy asks.
  const eats: ShoppingRuleContext = { ...rules, avoid: NOBODY.avoid }, allergy = withFlags(eats, []), flags = flagsOf(rules), diets = flags.filter((one) => DIETS.includes(one));
  const foods = LEFT_OPEN.filter(({ food }) => against([food], [], food === "fish" || food === "shrimp" ? allergy : eats) !== null);
  const left = (rules.profile?.avoid_allergens ?? []).filter((one) => !foods.some(({ food }) => against([food], [], allergicTo(one)) !== null));
  return { all: rules, foods, diet: diets.length ? withFlags(NOBODY, diets) : null,
    rest: withFlags({ ...rules, profile: rules.profile && { ...rules.profile, avoid_allergens: left } }, flags.filter((one) => !DIETS.includes(one) && !foods.some(({ food }) => food === FOOD_OF[one]))) };
}

/** null: left out. */
export function verdictOn(product: Said, { all, foods, diet, rest }: AskedRules): Verdict | null {
  const { said, kinds, contents, open, warned } = product, hits = (rules: ShoppingRuleContext) => against(said, contents, rules, kinds) !== null, jellied = !!diet && JELLIED.test(said.join(" "));
  if (!jellied && !hits(all) && !foods.some(({ food }) => open.includes(food) || warned.includes(food))) return { check: null, promised: true };
  if (hits(rest)) return null;
  const page = product.page(), check: string[] = jellied && !page.plants && !page.jelly ? ["gelatin"] : []; let promised = !check.length;
  // "Beef Jerky" stays out for a vegan, whatever its page says. "Cheddar Style Block" with "vegan" on its page does not.
  if (diet && hits(diet) && !(page.plants && against([], [page.name, ...page.listed], diet) === null)) return null;
  if (diet && hits(MEATLESS)) { if (against([], page.told, MEATLESS) !== null) return null; check.push("meat", "fish"); }
  for (const { food, called } of foods) {
    const names = hits(ONLY[food]), free = page.free.includes(food);
    if (!names && !open.includes(food) && !warned.includes(food)) continue;
    // "Protein: Ahi" on a vegan bowl is fish, whatever its name and its page say.
    if (against([], [], ONLY[food], kinds.slice(1)) !== null) return null;
    if (page.holds.includes(food) || page.warned.includes(food) || (!free && (names || page.usual.includes(food))) || (!page.surely.includes(food) && against(said, [], ONLY[food], kinds) !== null)) return null;
    check.push(called); promised &&= free;
  }
  if (diet && hits(diet) && !check.length) check.push("animal products");
  return check.length || !jellied ? { check, promised } : { check: null, promised: true };
}
