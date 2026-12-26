/** Dishes, breads, cheeses, sauces and brands that a shop names without saying what is in them, and the foods that the rules judge. Data only: a word that is missing here is added here. "Bread" and "cheese" are there for those who have them on Avoid. */
import { only } from "@/lib/shopping/known-words";

/** Milk stands first in `foods`: the rules read "almond milk" and "soy milk" as drinks of plants. */
type Words = readonly (readonly [foods: string, words: string])[];
/** A flavour with one of these names can have the real thing in it. */
const BRANDED: Words = [
  ["milk wheat soy", "oreos?"], ["wheat soy", "biscoff|speculoos"], ["milk wheat", "kit\\s?kats?|twix"], ["milk almond", "nutella|ferrero(?:\\srocher)?|toblerone"], ["milk almond wheat", "kinder(?!\\s(?:garden|to|than|on|for|world|way))"],
  ["milk peanut", "reese['’]?s|snickers|butterfingers?|m&m['’]?s"], ["peanut wheat", "nutter\\sbutters?"], ["milk", "rolos?|velveeta|boursin|(?<!\\b(?:in|from|of|near|to)\\s)philadelphia"], ["wheat", "guinness"],
];
const DISHES: Words = [
  ["milk wheat egg bread", "brioche"], ["milk wheat egg almond", "bakewell(?:\\starts?)?"], ["milk wheat egg", "french\\stoast|profiteroles?|eclairs?|tiramisu|yorkshire\\spuddings?|ladyfingers|angel\\sfood\\scake"],
  ["milk wheat bread", "naans?|garlic\\sbread"], ["milk cheese wheat bread", "grilled\\scheese(?:\\ssandwich(?:es)?)?|cheesesteaks?"], ["milk cheese wheat", "mac(?:aroni)?\\s(?:and|&|n)\\scheese|(?:tuna|patty)\\smelts?"], ["milk wheat", "shortbreads?|shortcrust(?:\\spastry)?|croissants?|croissandwich|puff\\spastry|pain\\sau\\schocolat|danish\\spastr(?:y|ies)|b[eé]chamel|mornay|white\\ssauce|lasagn[ae]|moussaka"],
  ["wheat soy sesame", "hoisin"], ["wheat soy", "teriyaki|ponzu|gochujang|tonkatsu|char\\ssiu|bulgogi|general\\stso['’]?s?|kung\\spao"], ["wheat egg bread", "challah"], ["wheat egg", "tempura|egg\\snoodles|matz[oa]h?\\sballs?|schnitzels?"], ["wheat sesame bread", "everything\\sbagels?"], ["wheat fish", "worcestershire(?:\\ssauce)?"], ["wheat fish shrimp egg", "kani|crab\\ssticks?|imitation\\scrab|surimi"],
  ["wheat bread", "sour\\s?dough(?!\\s?\\((?:brown\\s)?(?:rice|corn|maize|buckwheat|sorghum|millet|quinoa|teff)\\b)|focaccia|ciabatta|baguettes?|croutons?|pumpernickel|chapatt?i?s?|rotis?|parathas?|flat\\s?breads?|english\\smuffins?|crumpets?|crostini|bruschetta|paninis?|hoagies?"],
  ["wheat", "corn\\s?bread|stuffing|garlic\\sknots?|scones?|(?:nilla|vanilla|sugar)\\swafers?|pastry\\stoppings?|graham\\s(?:crackers?|flour|crusts?)|matz(?:o|a|ah|oh)|orzo|ramen|roux|ph?yllo|filo|gyozas?|wontons?|dumplings?|potstickers?|freekeh|gnocchi|pie\\scrusts?|(?:waffle|sugar)\\s(?:cones?|bowls?)|beer\\sbatter(?:ed)?|(?<!root\\s|ginger\\s)(?:beers?|ale)|grav(?:y|ies)|arancini|empanadas?|samosas?|pierog(?:i|ies)|(?:spring|egg)\\srolls?|(?:lo|chow)\\smein|(?:all[\\s-]purpose|plain|self[\\s-]rais?ing|self[\\s-]rising|bread|pastry|cake|strong(?:\\swhite)?|white|whole\\s?meal|whole\\s?grain)\\sflour"],
  ["wheat beer", "stout|lager"], ["milk egg", "cheesecakes?|ranch(?:\\sdressing)?|quiches?|cr[eè]me\\s(?:br[uû]l[eé]e|anglaise)|zabaglione|b[eé]arnaise|carbonara|lemon\\scurd|green\\sgoddess"], ["milk fish egg", "caesar(?:\\s(?:dressing|salad))?"],
  ["milk cheese", "pecorino|camembert|gruy[eè]re|provolone|manchego|asiago|cotija|queso(?:\\s(?:fresco|blanco))?|\\w*formaggi|gorgonzola|roquefort|stilton|havarti|emment(?:h?al)(?:er)?|monterey\\sjack|pepper\\sjack|colby(?:\\sjack)?|taleggio|fontina|paneer|mascarpone|burrata|limburger|edam|jarlsberg|comt[eé]|mue?nster|parmigiano(?:\\sreggiano)?|grana\\spadano|bocconcini|stracciatella|scamorza|cheese\\s?burgers?|swiss(?=\\s*(?:[,.;]|and\\b|on\\b|with\\b|&|slices?|$))|margherita|caprese"],
  ["milk", "cr[eè]me\\sfra[iî]che|dulce\\sde\\sleche|half\\s(?:and|&)\\shalf|alfredo(?:\\ssauce)?|tres\\sleches|tzatziki|white\\schocolate|gelatos?|raita|lassi|(?:au\\s)?gratin|clotted\\scream|(?:mexican|lime|chipotle)\\screma|(?<=\\bwith\\s)crema|vodka\\ssauce|(?<!water\\s|coconut\\s)kefir|panna\\scotta|chowders?|korma|tikka\\smasala|risotto|stroganoff|butterfat|(?<!bean\\s|lemon\\s)curds?"],
  ["egg", "ajitama|tamago(?:yaki)?|omelett?es?|frittatas?|pavlovas?|meringues?|shakshuka|yolks?|remoulade|tartare?\\ssauce|huevos\\srancheros|thousand\\sisland|coleslaw|potato\\ssalad|kewpie|royal\\sicing"], ["egg almond", "maca(?:rons?|roons?)|marzipan|nougat|turr[oó]n"],
  ["fish tuna", "ahi|toro"], ["fish", "dashi|mahi(?:[\\s-]mahi)?|unagi|hamachi|hiramasa|roe|tobiko|masago|ikura|nam\\spla|nuoc\\s(?:cham|mam)|lox|gravlax|sashimi|nigiri|ceviche|katsuobushi|taramasalata|puttanesca|yellowtail|eel|kimchi|tonnato|basa|barramundi|escolar|arctic\\schar|perch|whitefish"],
  ["shrimp", "xo\\ssauce|belacan|terasi|krill|gumbo|jambalaya|etouff[eé]e|laksa|ebi|crawdads?|conch|gambas|frutti\\sdi\\smare|cioppino"],
  ["almond", "gianduja|frangipane|pesto|amaretti|amaretto|baklava|romesco|dukkah|pralines?"], ["peanut", "kung\\spao"],
  ["sesame", "za['’]?atar|hummus|gomasio|furikake|dukkah|baba\\sganoush"], ["soy", "tvp|bean\\scurd|okara|yuba|doenjang|tamari|liquid\\saminos"],
  ...BRANDED,
];
const wordsOf = (list: Words) => list.map(([, words]) => words).join("|");
export const DISH = wordsOf(DISHES), BRANDS = wordsOf(BRANDED);
const READ = DISHES.map(([foods, words]) => ({ foods, pattern: only(words.replace(/\\s(?!-)/g, "[\\s-]")) }));
/** "Sourdough" becomes "sourdough wheat bread": the word itself stays, for those who have just that on Avoid. */
export const withTheirFoods = (words: string): string => READ.reduce((left, { foods, pattern }) => left.replace(pattern, `$& ${foods}`), words);
export const foodsIn = (words: string): string[] => READ.flatMap(({ foods, pattern }) => words.match(pattern) ? foods.split(" ") : []);
/** Every word here that has this food in it. */
export const dishesWith = (food: string): string => wordsOf(DISHES.filter(([foods]) => foods.split(" ").includes(food)));

/** Food of wheat that is mostly named beside a product: "great with crackers", "for cookies and cakes". */
export const BAKED = "breads?|toast(?!\\s(?:it|them|lightly|until|well|from|straight|before)\\b)|bagels?|(?:(?:(?:ham)?burger|hot\\sdog|slider|sandwich|dinner)\\s)?buns?|pasta|spaghetti|macaroni|crackers?|cookies?|pancakes?|waffles?|noodles?|ravioli|tortellini|linguine|fettuccine|penne|rigatoni|fusilli|cakes?|tortillas?|pizzas?|muffins?|biscuits?|dinner\\srolls?";
/** Sweets with milk in them, but not always. */
export const MILKY = "caramel\\ssauce|toffees?|fudge|ganache|swiss|mashed\\spotato(?:es)?";
