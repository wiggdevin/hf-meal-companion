/** Maps catalog revision descriptions/categories onto the five `banned_categories` keys (precision >= 0.95). */
export const POLICY_CATEGORY_KEYS = [
  "raw_cruciferous", "raw_leafy_greens", "onion_garlic", "beans", "simple_sugars",
] as const;
export type PolicyCategoryKey = (typeof POLICY_CATEGORY_KEYS)[number];
export type CategorizableRevision = { category: string | null; description: string };

type Rule = { key: PolicyCategoryKey; reword?: (text: string) => string; description: RegExp; descriptionNot?: RegExp; unprepared?: boolean; categoryNot?: RegExp; headOnly?: boolean };

const CONTAINER_HEAD = /^(syrups?|sugars?|sweeteners?|jams?|jell(y|ies)|preserves?|marmalades?)$/;
const COMPOSED_PICKLE = /\bpickles\b|\bchowchow\b|\brelish\b/;
const PREPARED = /\b(cooked|boiled|steamed|roasted|baked|braised|saut[eé]ed|fried|grilled|blanched|pickled?|fermented|salted|brine[ds]?|cured|canned|frozen|dried|dehydrated|creamed|unprepared|prepared|souffl[eé]|quiche|casserole|lasagna|soup|stew|dip|pizza|omelet(te)?|chips?|crisps?|snacks?|juice|powder|sauce)\b/;
const DISH = /\b(beef|chicken|pork|turkey|lamb|shrimp|steak|bacon|sausage|ham|noodles?|pasta|spaghetti|macaroni|ravioli|dumplings?|couscous|rice|stir[\s-]?fry|gratin|curry|risotto|burrito|taco|quesadilla|wrap|sandwich|bowl|subs?|burgers?|breads?|kimchi|sauerkraut|dressings?|seaweed|kelp|nori|wakame|laver)\b|\bwith\s+lettuce\b/;
const FLAVOUR = /flavou?r/;
/** Dried peas are a pulse, named first or last: "Peas, green, split", "Dried green peas". Fresh peas are a vegetable,
 * and freeze-dried and dry-roasted ones keep the answer they had. */
const PEA_KIND = "green|yellow|white|blue|red|black|brown|whole|marrowfat|english|sweet|small|large|organic";
const PEAS_THEN_DRY = new RegExp(`(?:\\bgreen\\s+)?(?<!\\b(?:butterfly|sugar|sugarsnap|mange\\s?tout)\\s+)\\bpeas?[\\s,(–-]+`
  + `(?:(?:${PEA_KIND}|mature(?:\\s+seeds?)?|cooked|from|dr(?:ied|y))[\\s,(–-]+)*`
  + "(?:split\\b(?=\\s*(?:[^\\s\\p{L}]|$|(?:peas?|mature|raw|cooked|boiled|dried|dry|whole)\\b))"
  + "|dr(?:ied|y)\\b(?!\\p{Pd}\\p{L}|[\\s,(\\p{Pd}]*(?:roasted|freeze))(?=\\s*(?:[^\\s\\p{L}]|$|whole\\b|(?:yellow|green|and\\s+cooked)\\s*$)))", "gu");
const DRY_THEN_PEAS = new RegExp(`\\b(?:split[\\s\\p{Pd}]+|(?<!freeze[\\s\\p{Pd}]*)dr(?:ied|y)\\s+)(?:(?:${PEA_KIND})\\s+)*(peas?)\\b(?![\\s\\p{Pd}]+(?:shoot|sprout|tendril|flower|pod)s?\\b|\\s*\\p{Pd}\\s*protein\\b)(?:\\s*[,(]\\s*(?:green|yellow)\\b)?`, "gu");
const dryPeas = (text: string) => text.replace(PEAS_THEN_DRY, "peas, split").replace(DRY_THEN_PEAS, "split $1");

function headOf(text: string): string {
  const parts = text.split(",").map((part) => part.trim());
  const head = parts[0] ?? "";
  return CONTAINER_HEAD.test(head) && parts.length > 1 ? `${head}, ${parts[1]}` : head;
}

const RULES: readonly Rule[] = [
  {
    key: "raw_cruciferous", unprepared: true,
    description: /\b(broccolis?|broccolini|cauliflowers?|cabbages?|kale|brussels?|bok\s+choy|pak\s+choi|arugulas?|rocket|radish(es)?|daikon|collards?|kohlrabi|turnip\s+greens?|watercress|cress|mustard\s+greens?|rutabagas?)\b/,
  },
  {
    key: "raw_leafy_greens", unprepared: true,
    description: /\b(lettuces?|spinach|chard|endives?|escaroles?|mesclun|salad\s+greens?|mixed\s+greens?|romaine|iceberg|radicchio|fris[eé]e|arugulas?|rocket|watercress|cress|beet\s+greens?|dandelion\s+greens?|spring\s+mix)\b/,
  },
  {
    key: "onion_garlic",
    description: /\b(onions?|garlics?|shallots?|leeks?|scallions?|chives?|ramps?)\b/,
    descriptionNot: /flavou?r|\b(powder|powdered|granulated|granules)\b|\b(onion|garlic|shallot|leek|scallion|chive)s?\s*[,-]?\s*salt\b/,
  },
  {
    key: "beans", reword: dryPeas,
    description: /\b(beans?|lentils?|chickpeas?|garbanzos?|pulses?|edamame|soybeans?|cowpeas?|favas?|limas?|split\s+peas?|peas?,\s*split|black[\s-]?eyed\s+peas?|pigeon\s+peas?|field\s+peas?|crowder\s+peas?|dried\s+peas?)\b/,
    descriptionNot: /\b(tofu|tempeh|hummus|houmous|refried|bean\s+sprouts?|sprouted|vanilla|coffee|cocoa|cacao|jelly|jellybeans?|pea\s+protein|immature|edible-podded|snap|snow\s+peas?|green\s+beans?|beans?,\s*green|string\s+beans?|wax\s+beans?|haricots?\s+verts?|green\s+peas?|peas?,\s*green)\b|\b(soy)?beans?\s+(oil|lecithin)\b/,
  },
  {
    key: "simple_sugars", headOnly: true,
    description: /\b(honey|syrups?|sugars?|sweeteners?|jams?|jell(y|ies)|marmalades?|preserves?|molasses|treacle)\b|\bagave\s+(syrups?|nectars?|liquid|sweeteners?)\b/,
    descriptionNot: /\bsugar[\s-]*free\b|\bno\s+sugar\b|\bunsweetened\b|\bsugar[\s-]*substitute|\bsugar[\s-]?apples?\b|\bsweetsop\b|\bsyrup\s+pack\b|\bin\s+syrup\b|\b(heavy|light|extra\s+heavy)\s+syrup\b|\broasted\b|\bglazed?\b|\bcoated\b|\bcandied\b|\bcand(?:y|ies)\b|\bjell(?:y|ies)?\s*beans?\b|\bjellybeans?\b|\bchews?\b|\bnougat\b|\bgumdrops?\b|\bcookies?\b|\bbiscuits?\b|\bcrackers?\b|\bcakes?\b|\bpies?\b|\bpastr(y|ies)\b|\bmuffins?\b|\bbrownies?\b|\bbuns?\b|\bdough?nuts?\b|\brolls?\b|\bbreads?\b|\bcereals?\b|\bgranolas?\b|\bbars?\b|\bsandwich(es)?\b|\bice\s+cream\b|\byogh?urts?\b|\bmilks?\b|\bmustards?\b|\bdressings?\b|\bmarinades?\b|\bpeanut\s+butter\b|\bpeanuts?\b|\bbeverages?\b|\bdrinks?\b|\bsodas?\b|\bcolas?\b|\blemonades?\b|\bpunch\b|\bteas?\b|\bcoffees?\b|\bsmoothies?\b|\bshakes?\b|\bsnaps?\b|\bpeas?\b/,
    categoryNot: /beverage|baked\s+product|snack/,
  },
];

function matches(rule: Rule, text: string, category: string): boolean {
  if (!rule.description.test(rule.headOnly ? headOf(text) : text) || COMPOSED_PICKLE.test(text)) return false;
  if (rule.unprepared) {
    const plain = text.replace(/\bno\s+\w+/g, " ");
    if (PREPARED.test(plain) || DISH.test(plain) || FLAVOUR.test(plain)) return false;
  }
  return !rule.descriptionNot?.test(text) && !(category !== "" && rule.categoryNot?.test(category));
}

export const isPackagedCatalogSource = (source: string | null | undefined): boolean =>
  source === "off" || source === "fdc_branded";

/** `reworded = false` leaves the pea wording out: what the map knew of a row before it. */
export function policyCategoriesFor(revision: CategorizableRevision, reworded = true): PolicyCategoryKey[] {
  const text = revision.description.toLowerCase();
  const category = (revision.category ?? "").trim().toLowerCase();
  // As written or reworded: the pea wording only adds, it never takes a match away.
  return RULES.filter((rule) => matches(rule, text, category)
    || (reworded && rule.reword !== undefined && matches(rule, rule.reword(text), category))).map((rule) => rule.key);
}
