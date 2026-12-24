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
/** The text without its bracketed parts, or null when a bracket has no partner of its own kind. */
function outsideBrackets(text: string): string | null {
  const open: string[] = [];
  let outside = "";
  for (const ch of text) {
    if (ch === "(" || ch === "[") open.push(ch);
    else if (ch === ")" || ch === "]") {
      if (open.pop() !== (ch === ")" ? "(" : "[")) return null;
    } else if (open.length === 0) outside += ch;
  }
  return open.length === 0 ? outside : null;
}

/** The text stops on a word or a mark that needs more after it: "soy and", "brazil", "milk &", "milk/.", "sugar...". */
const stopsMidway = (text: string): boolean => CONNECTING_WORDS.has(wordsOf(text).at(-1) ?? "")
  || /(?:\b(?:brazil|pine)|(?<!\bvitamin\s+)\ba|[;:,/&+\u2010-\u2015-][\s.)\]]*)$/i.test(text) || /\.\s*\.|…/.test(text);
/** The marks and spaces after the last letter of a part, so also the star or bracket that opens the next clause. */
const endMarks = (part: string): string => part.match(/(?<!\P{L})\P{L}+$/u)?.[0] ?? "";
/** A part that breaks off right before the next clause: "Contains: milk/" or "Contains: milk and", then "(May contain: soy)". */
function stopsBeforeNext(part: string): boolean {
  const marks = endMarks(part), stop = marks.search(/[.;!\n\r\u2028\u2029]/);
  return /[/&+]/.test(marks) || (/[([]/.test(marks) && CONNECTING_WORDS.has(wordsOf(part).at(-1) ?? ""))
    || (stop >= 0 && stopsMidway(part.slice(0, part.length - marks.length + stop).trimEnd()));
}
/** What a clause says after its own sentence or line: "Rice flour, soy" in "Contains: milk. Rice flour, soy". */
const afterClause = (clause: string): string => clause.replace(/^\s*:?\s*/, "").split(/[.\n\r\u2028\u2029]/).slice(1).join(" ").trim();

/** An ingredient list that ends with a period, or with a Contains/May-contain clause that follows it. Every such clause
 * must name an item, or the text was cut off. A clause in brackets belongs to one ingredient and does not end the list. */
function hasTerminator(trimmed: string): boolean {
  const outside = outsideBrackets(trimmed), [start, ...clauses] = trimmed.split(CLAUSE);
  if (outside === null || !namesAnItem(start) || !clauses.every(namesAnItem) || stopsMidway(trimmed)
    || [start, ...clauses].slice(0, -1).some(stopsBeforeNext)) return false;
  if (/\.$/.test(trimmed)) return true;
  // Without a final period the clauses must be the end: more text after one may be a list that was cut off.
  // One clause must start after a mark, on a new line or with a colon. In the middle of an item it ends nothing
  // ("natural flavor contains milk").
  const parts = outside.split(CLAUSE), [list, ...following] = parts;
  return /\p{L}/u.test(list) && namesAnItem(following.at(-1) ?? "")
    && following.some((clause, i) => /[.;,\n\r\u2028\u2029]/.test(endMarks(parts[i])) || /^\s*:/.test(clause))
    && [...following, clauses.at(-1) ?? ""].every((clause) => afterClause(clause) === "");
}

export function isCompleteLabelStatement(source: LabelStatementSource): boolean {
  if (!source.verbatim || source.lossy || !source.text) return false;
  const trimmed = source.text.trim();
  if (trimmed.length < 3) return false;
  const items = trimmed.split(",").map((p) => p.trim());
  return items.length >= 3 && items.every(itemIsResolved) && hasTerminator(trimmed);
}
