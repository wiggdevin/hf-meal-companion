/** Ordered photo rules for illustrativeMealImage; protein photos require that sole named protein. */
export type Protein = "chicken" | "beef" | "pork" | "turkey" | "salmon" | "tuna" | "white fish"
  | "shellfish" | "egg" | "tofu" | "game" | "lamb" | "duck";
export type MealArtRule = { match: (words: string) => boolean; image: string; shows?: Protein };

const word = (...terms: string[]) => new RegExp(`\\b(${terms.join("|")})\\b`);
export const BALANCED_PLATE_IMAGE = "/meal-art/balanced-plate.webp";

const PROTEIN_WORDS: Record<Protein, RegExp> = {
  chicken: word("chicken"),
  beef: /ground beef|\b(beef|steak|sirloin|ribeye|brisket|burgers?|meatballs?|bolognese|veal)\b/,
  pork: word("pork", "bacon", "ham", "sausages?", "prosciutto", "chorizo", "pepperoni", "salami"),
  turkey: word("turkey"),
  salmon: word("salmon"),
  tuna: word("tuna", "ahi", "albacore", "skipjack", "yellowfin"),
  "white fish": word("cod", "halibut", "tilapia", "snapper", "mahi", "sea bass", "trout", "white fish", "fish", "haddock", "pollock", "sardines?", "mackerel", "anchov(y|ies)"),
  shellfish: word("shrimp", "prawns?", "scallops?", "crab", "lobster", "mussels?", "clams?", "oysters?"),
  egg: word("eggs?", "omelet", "omelette", "frittata", "scrambled"),
  tofu: word("tofu", "tempeh", "edamame", "seitan"),
  game: word("deer", "venison", "elk", "bison", "buffalo", "game meat", "game", "boar", "rabbit", "moose"),
  lamb: word("lamb", "mutton", "goat"),
  duck: word("duck", "goose"),
};

export const proteinsNamed = (words: string): Set<Protein> =>
  new Set((Object.keys(PROTEIN_WORDS) as Protein[]).filter((k) => PROTEIN_WORDS[k].test(words)));

export function photoFits(rule: MealArtRule, words: string): boolean {
  if (!rule.match(words)) return false;
  if (!rule.shows) return true;
  const named = proteinsNamed(words);
  return named.has(rule.shows) && named.size === 1;
}

const r = (re: RegExp, image: string, shows?: Protein): MealArtRule => ({ match: (w) => re.test(w), image, ...(shows ? { shows } : {}) });

// Original 5 rules stay first; dish shapes precede raw proteins; protein-showing fallbacks require shows.
export const MEAL_ART_RULES: MealArtRule[] = [
  r(/\bscallops?\b/, "/meal-art/scallops.webp"),
  { match: (w) => /\beggs?\b/.test(w) && /\brice\b/.test(w), image: "/meal-art/eggs-rice.webp" },
  r(/\bchicken\b/, "/meal-art/chicken.webp"),
  r(/\b(whey|shake|smoothie)\b|protein powder/, "/meal-art/shake.webp"),
  { match: (w) => /\b(yogurt|yoghurt|cottage cheese)\b/.test(w) && /\b(berry|berries|strawberry|strawberries)\b/.test(w), image: "/meal-art/yogurt.webp" },
  r(word("sushi", "poke", "sashimi", "nigiri"), "/meal-art/sushi-poke.webp"),
  r(word("taco", "tacos", "burrito", "burritos", "quesadilla"), "/meal-art/tacos-burrito.webp"),
  r(word("sandwich", "wrap", "sub", "panini", "blt"), "/meal-art/sandwich-wrap.webp"),
  r(/\bpizza\b/, "/meal-art/pizza.webp"),
  r(word("pasta", "spaghetti", "penne", "noodles?", "lasagna", "macaroni", "linguine", "fettuccine"), "/meal-art/pasta.webp"),
  r(word("curry", "tikka masala", "korma", "vindaloo"), "/meal-art/curry.webp"),
  r(/stir[\s-]?fry|\bwok\b/, "/meal-art/stir-fry.webp"),
  r(word("soup", "stew", "chili", "chowder", "bisque"), "/meal-art/soup-stew.webp"),
  r(/\bsalad\b/, "/meal-art/salad.webp"),
  r(word("oatmeal", "porridge", "overnight oats", "rolled oats"), "/meal-art/oats-porridge.webp"),
  r(word("pancakes?", "waffles?", "french toast"), "/meal-art/pancakes.webp"),
  { match: (w) => /\bavocado\b/.test(w) && /\btoast\b/.test(w), image: "/meal-art/toast-avocado.webp" },
  r(PROTEIN_WORDS.salmon, "/meal-art/salmon.webp"),
  r(PROTEIN_WORDS.tuna, "/meal-art/tuna.webp"),
  r(word("shrimp", "prawns?"), "/meal-art/shrimp.webp"),
  r(PROTEIN_WORDS["white fish"], "/meal-art/white-fish.webp"),
  r(PROTEIN_WORDS.turkey, "/meal-art/turkey.webp"),
  r(PROTEIN_WORDS.pork, "/meal-art/pork.webp"),
  r(word("steak", "sirloin", "ribeye", "filet mignon", "strip steak", "flank steak", "skirt steak", "chuck roast", "brisket"), "/meal-art/beef-steak.webp"),
  r(/ground beef|\b(burger|meatballs?|bolognese)\b/, "/meal-art/ground-beef.webp"),
  r(word("tofu", "tempeh", "edamame"), "/meal-art/tofu.webp"),
  r(PROTEIN_WORDS.egg, "/meal-art/eggs.webp"),
  r(word("yogurt", "yoghurt", "frozen yogurt"), "/meal-art/yogurt-fruit.webp"),
  r(word("protein bar", "energy bar", "energy bites?", "granola bar", "protein balls?"), "/meal-art/protein-bar-snack.webp"),
  r(word("nuts", "almonds?", "walnuts?", "cashews?", "peanuts?", "trail mix", "dried fruit", "pistachios?"), "/meal-art/nuts-fruit-snack.webp"),
  r(/cottage cheese/, "/meal-art/cottage-cheese.webp"),
  r(/\brice\b/, "/meal-art/rice-bowl.webp", "chicken"),
  r(word("potato", "potatoes", "sweet potato", "sweet potatoes"), "/meal-art/potatoes-sweet-potato.webp"),
  { match: () => true, image: BALANCED_PLATE_IMAGE, shows: "chicken" },
];
