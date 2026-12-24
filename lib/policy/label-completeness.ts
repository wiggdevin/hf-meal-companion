/** Fail-closed completeness predicate shared by every allergen-evidence path (no majority vote). */
export type LabelStatementSource = { text: string | null | undefined; verbatim: boolean; lossy?: boolean };
const LEXICON = new Set([
  "water", "salt", "sugar", "milk", "wheat", "rice", "corn", "vinegar",
  "egg", "eggs", "soy", "acid", "syrup", "cocoa", "butter", "cream", "yeast", "spice", "spices",
  "pepper", "garlic", "onion", "tomato", "chicken", "beef", "pork", "fish", "sodium", "vitamin",
  "citric", "oat", "oats", "honey", "juice", "gum", "seed", "seeds", "nut", "nuts", "sunflower",
  "canola", "palm", "olive", "coconut", "vegetable", "soybean", "whey", "modified", "enriched",
  "bleached", "unbleached", "dried", "ground", "whole", "skim", "cane", "brown", "dextrose",
  "fructose", "glucose", "maltodextrin", "caramel", "carrageenan", "pectin", "gelatin", "gelatine",
  "inulin", "xanthan", "guar", "stevia", "aspartame", "sucralose", "saccharin", "malt", "barley",
  "rye", "potato", "tapioca", "pea", "rapeseed", "avocado",
  "natural", "artificial", "flavor", "flavour", "flavors", "flavours", "flavoring", "flavorings",
  "flavouring", "flavourings", "extract", "extracts", "powder", "powdered", "concentrate",
  "concentrated", "isolate", "isolates", "solids", "color", "colour", "colors", "colours",
  "preservative", "preservatives", "stabilizer", "stabilizers", "stabiliser", "stabilisers",
  "emulsifier", "emulsifiers", "thickener", "thickeners", "sulfite", "sulfites", "sulphite",
  "sulphites", "dioxide", "monosodium", "glutamate", "regulator", "regulators", "agent", "agents", "less", "than",
  "of", "and", "or", "in", "with", "no", "not", "a", "an", "the", "for", "per", "contains", "contain", "may", "from",
  // Mirrors allergen keywords without importing allergens.ts (avoids cycle).
  "dairy", "milks", "cheese", "cheeses", "buttermilk", "casein", "caseinate", "caseinates",
  "butterfat", "yogurt", "yoghurt", "lactose", "ghee", "kefir", "curd", "curds", "lactalbumin",
  "lactoglobulin", "paneer", "ricotta", "mozzarella", "parmesan", "cheddar", "cacao", "shea",
  "peanut", "almond", "cashew", "apple", "thistle", "butternut", "albumen", "albumin", "ovalbumin",
  "lysozyme", "meringue", "yolk", "yolks", "soya", "soybeans", "tofu", "edamame", "peanuts",
  "groundnut", "groundnuts", "arachis", "cacahuate", "cacahuates", "cacahuete", "cacahuetes",
  "almonds", "cashews", "walnut", "walnuts", "pecan", "pecans", "pistachio", "pistachios",
  "hazelnut", "hazelnuts", "macadamia", "macadamias", "brazil", "pine", "filbert", "filberts",
  "nutmeg", "tiger", "anchovy", "anchovies", "salmon", "tuna", "cod", "haddock", "pollock",
  "tilapia", "sardine", "sardines", "mackerel", "trout", "halibut", "bass", "herring", "catfish",
  "swordfish", "snapper", "flounder", "sole", "sesame", "tahini", "tahina", "benne", "gingelly",
  "spelt", "semolina", "durum", "farina", "farro", "couscous", "seitan", "bulgur", "kamut",
  "einkorn", "emmer", "triticale", "gluten", "shellfish", "shrimp", "shrimps", "prawn", "prawns",
  "crab", "crabs", "lobster", "lobsters", "crayfish", "crawfish", "langoustine", "mussel", "mussels",
  "clam", "clams", "oyster", "oysters", "scallop", "scallops", "squid", "calamari", "octopus", "krill", "nut-free",
]);
const SOURCED_WORDS: Readonly<Record<string, ReadonlySet<string>>> = {
  flour: new Set(["rice", "corn", "oat", "coconut", "almond", "peanut", "soy", "soya", "soybean", "wheat", "barley", "rye", "spelt", "durum", "semolina"]),
  oil: new Set(["sunflower", "canola", "palm", "olive", "coconut", "soybean", "soy", "corn", "rapeseed", "avocado", "peanut", "sesame"]),
  starch: new Set(["corn", "potato", "tapioca", "rice", "wheat", "pea"]),
  lecithin: new Set(["soy", "soya", "soybean", "sunflower", "egg", "canola", "rapeseed"]),
};

function itemIsResolved(item: string): boolean {
  const tokens = item.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return false;
  const words = tokens.map((t) => t.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, ""));
  return words.every((stripped, i) => {
    if (!stripped || !/^\p{L}+$/u.test(stripped)) return false;
    const word = stripped.toLowerCase();
    const sources = SOURCED_WORDS[word];
    return sources ? i > 0 && sources.has(words[i - 1].toLowerCase()) : LEXICON.has(word);
  });
}

const CLAUSE = /\b(?:may\s+contain|contains?)\b/i;
const CONNECTING_WORDS = new Set(["less", "than", "of", "and", "or", "in", "with", "no", "not", "an", "the", "for", "per", "may", "from"]);
const wordsOf = (text: string): string[] => text.toLowerCase().match(/\p{L}+/gu) ?? [];
const namesAnItem = (clause: string): boolean => wordsOf(clause).some((word) => !CONNECTING_WORDS.has(word));
/** The text without its bracketed parts, or null when a bracket has no partner. */
function outsideBrackets(text: string): string | null {
  let depth = 0, outside = "";
  for (const ch of text) {
    if (ch === "(" || ch === "[") depth += 1;
    else if (ch === ")" || ch === "]") depth -= 1;
    else if (depth === 0) outside += ch;
    if (depth < 0) return null;
  }
  return depth === 0 ? outside : null;
}

/** The list ends with a period, or with a Contains/May-contain clause that follows it. Every such clause must name an
 * item, or the text was cut off. A clause in brackets belongs to one ingredient and does not end the list. */
function hasTerminator(trimmed: string): boolean {
  const outside = outsideBrackets(trimmed), clauses = trimmed.split(CLAUSE).slice(1);
  if (outside === null || !clauses.every(namesAnItem)) return false;
  if (/(?:\.\s*\.|…)$/.test(trimmed) || CONNECTING_WORDS.has(wordsOf(trimmed).at(-1) ?? "")) return false;
  if (/\.$/.test(trimmed)) return true;
  const [list, ...following] = outside.split(CLAUSE);
  // Without a period, a clause that runs over a line break may be a wrapped list and not the end.
  const lastLine = !/[\n\r\u2028\u2029]/.test((clauses.at(-1) ?? "").replace(/^\s*:?\s*/, ""));
  return /\p{L}/u.test(list) && namesAnItem(following.at(-1) ?? "") && lastLine;
}

export function isCompleteLabelStatement(source: LabelStatementSource): boolean {
  if (!source.verbatim || source.lossy || !source.text) return false;
  const trimmed = source.text.trim();
  if (trimmed.length < 3) return false;
  const items = trimmed.split(",").map((p) => p.trim());
  return items.length >= 3 && items.every(itemIsResolved) && hasTerminator(trimmed);
}
