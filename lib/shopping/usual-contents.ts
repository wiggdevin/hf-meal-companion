/** What is usually in a dish that does not say so in its name: "Croissants" have wheat and milk. A shop sends no label, so for these the food counts as in it, unless the shop says that it is not. */
const WHEAT_DISH = ["(?:flat|short|corn|ginger)?breads?", "bread(?:ed|sticks?)", "toast(?:ies)?", "crostini", "croutons?", "naan", "crumpets?", "croissants?", "sourdough", "bagels?", "buns?", "baguettes?", "ciabatta", "focaccia", "brioche", "panini", "pizzas?", "calzones?",
  "pasta", "spaghetti", "penne", "macaroni", "mac (?:and|&|n) cheese", "linguine", "fettuccine", "tagliatelle", "fusilli", "rigatoni", "lasagn[ae]s?", "ravioli", "tortellini", "gnocchi", "orzo", "couscous", "tabbouleh", "ramen", "noodles?", "dumplings?", "gyozas?", "spring rolls?", "tempura", "schnitzel", "nuggets",
  "cookies?", "biscuits?", "digestives", "rusks?", "wafers?", "(?:cup|cheese|pan|hot)?cakes?", "muffins?", "brownies?", "crackers?", "crispbreads?", "matzo[hs]?", "waffles?", "crepes?", "tortillas?", "burritos?", "quesadillas?", "do(?:ugh)?nuts?", "scones?", "pies?", "tarts?", "quiches?", "pastry", "pastries", "strudel", "churros", "eclairs?", "cannoli", "baklava", "tiramisu", "granolas?", "muesli", "freekeh", "flour",
  "(?<!\\b(?:wrist|knee|hand|ankle|thumb|body|gift|bubble|cling|plastic|shrink|lettuce|ice)\\s)wraps?"];
/** "Rice noodles", "corn tortillas" and "almond flour crackers" are not made of wheat. */
const NO_WHEAT = "(?<!\\b(?:rice|corn|maize|polenta|chickpea|lentil|(?:black\\s|mung\\s)?beans?|pea|edamame|quinoa|buckwheat|cauliflower|broccoli|konjac|shirataki|kelp|glass|cassava|tapioca|(?:sweet\\s)?potato|plantain|teff|sorghum|millet|nut|seed|flax|(?:almond|coconut|oat|tigernut|hazelnut|banana|lupin)(?:\\s(?=flour))?|\\w+\\sflour)\\s)";
const MILK_DISH = ["quark", "labneh", "lassi", "cr[eè]me fra[iî]che", "cr[eè]me br[uû]l[eé]e", "custard", "milkshakes?", "gelato", "dulce de leche", "hot (?:chocolate|cocoa)", "cappuccinos?", "mochas?", "flat whites?", "fromage frais", "tiramisu", "alfredo", "b[eé]chamel", "carbonara", "queso", "ranch", "tzatziki", "raita", "panna cotta", "pizzas?", "calzones?", "lasagn[ae]s?", "ravioli", "tortellini", "quesadillas?", "nachos",
  "croissants?", "brioche", "(?:cup|cheese|pan)?cakes?(?<!\\brice cakes?)", "muffins?", "brownies?", "cookies?", "shortbread", "waffles?", "crepes?", "scones?", "quiches?", "fudge", "caramels?", "toffees?", "nougat"];
const EGG_DISH = ["omelett?es?", "mayo", "quiches?", "frittatas?", "custard", "pavlova", "tarta(?:re|r) sauce", "carbonara", "caesar", "ranch", "tempura", "brioche", "french toast", "(?:cup|cheese|pan)?cakes?(?<!\\brice cakes?)", "muffins?", "brownies?", "cookies?", "waffles?", "crepes?", "do(?:ugh)?nuts?", "eclairs?", "tiramisu", "nougat"];
/** A thing to make or keep the dish with is not the dish. */
const A_TOOL = "(?!\\s(?:\\w+\\s)?(?:cutters?|kni(?:fe|ves)|jars?|makers?|machines?|stones?|steels?|pans?|tins?|trays?|racks?|stands?|box(?:es)?|bags?|baskets?|bins?|m(?:ou|o)lds?|rollers?|peels?|ovens?|irons?|slicers?|toppers?|scoops?|spoons?|bowls?|plates?|mats?|books?)\\b)";
const dish = (names: readonly string[], before = "") => new RegExp(`${before}\\b(?:${names.join("|")})\\b${A_TOOL}`, "iu");
const VEGAN = "|(?<!\\b(?:not|non|isn['’]t)[\\s-])\\bvegan\\b";
const USUAL: readonly (readonly [food: string, dish: RegExp, isNotInIt: RegExp])[] = [
  ["wheat", dish(WHEAT_DISH, NO_WHEAT), /gluten|wheat|\bGF\b|\b(?:grain|flour)[\s-]?(?:free|less)\b/i],
  ["milk", dish(MILK_DISH), new RegExp(`dairy|milk${VEGAN}`, "i")],
  ["egg", dish(EGG_DISH), new RegExp(`egg${VEGAN}`, "i")],
  ["fish", dish(["kippers?", "pilchards?", "gravlax", "lox", "sushi", "caesar", "taramasalata"]), new RegExp(`fish${VEGAN}`, "i")],
  ["shrimp", dish(["seafood", "langoustines?", "abalone", "scampi", "paella", "cockles", "whelks"]), new RegExp(`shellfish${VEGAN}`, "i")],
  ["almond", dish(["nougat", "trail mix", "pesto", "frangipane", "baklava", "gianduja", "dukkah"]), /nut/i],
  ["peanut", dish(["mixed nuts", "nut mix", "trail mix", "pad thai", "kung pao"]), /nut/i],
  ["soy", dish(["natto", "teriyaki", "hoisin", "ponzu", "textured vegetable protein", "tvp"]), /soy/i],
  ["sesame", dish(["h(?:u|ou)mm?o?us", "gomasio", "everything bagels?", "baba gh?an(?:o?u|oo)sh", "dukkah", "za['’]?atar", "falafels?"]), /sesame/i],
];
/** The foods that are usually in what this name says. `promised` is what the shop says that is not in it: "gluten free, vegan". */
export const usuallyIn = (name: string, promised: string): string[] => USUAL.flatMap(([food, made, not]) => made.test(name) && !not.test(promised) ? [food] : []);
