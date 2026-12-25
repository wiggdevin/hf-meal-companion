/** Dishes, breads, cheeses, sauces and brands that a shop names without saying what is in them, and the foods that the rules judge. Data only: a word that is missing here is added here. */
import { only } from "@/lib/shopping/known-words";

const DISHES: readonly (readonly [foods: string, words: string])[] = [
  ["wheat milk egg", "brioche|french\\stoast|profiteroles?|eclairs?|tiramisu|yorkshire\\spuddings?"],
  ["wheat milk", "shortbreads?|croissants?|croissandwich|naans?|puff\\spastry|pain\\sau\\schocolat|danish\\spastr(?:y|ies)|b[eé]chamel|white\\ssauce|lasagn[ae]|garlic\\sbread|moussaka|kit\\s?kats?|twix"],
  ["wheat soy milk", "oreos?"], ["wheat soy", "biscoff|speculoos|ponzu|gochujang|tonkatsu|char\\ssiu|bulgogi|general\\stso['’]?s?|kung\\spao"], ["wheat egg", "tempura|egg\\snoodles|challah|matz[oa]h?\\sballs?"], ["wheat sesame", "everything\\sbagels?"],
  ["wheat", "sour\\s?dough(?!\\s?\\((?:brown\\s)?(?:rice|corn|maize|buckwheat|sorghum|millet|quinoa|teff)\\b)|focaccia|ciabatta|baguettes?|croutons?|graham\\s(?:crackers?|flour|crusts?)|matz(?:o|a|ah|oh)|orzo|ramen|roux|ph?yllo|filo|gyozas?|wontons?|dumplings?|potstickers?|freekeh|gnocchi|pie\\scrusts?|waffle\\s(?:cones?|bowls?)|beer\\sbatter(?:ed)?|(?<!root\\s|ginger\\s)beers?|guinness|pumpernickel|chapatt?i?s?|rotis?|parathas?|flat\\s?breads?|english\\smuffins?|crumpets?|crostini|bruschetta|arancini|empanadas?|samosas?|pierog(?:i|ies)|(?:spring|egg)\\srolls?|(?:lo|chow)\\smein|worcestershire(?:\\ssauce)?|(?:all[\\s-]purpose|plain|self[\\s-]rais?ing|self[\\s-]rising|bread|pastry|cake|strong(?:\\swhite)?|white|whole\\s?meal|whole\\s?grain)\\sflour"],
  ["milk egg", "cheesecakes?|ranch\\sdressing|quiches?|tartare?\\ssauce|cr[eè]me\\s(?:br[uû]l[eé]e|anglaise)|zabaglione|b[eé]arnaise|carbonara"], ["fish egg milk", "caesar(?:\\s(?:dressing|salad))?"],
  ["milk", "pecorino|camembert|gruy[eè]re|provolone|cr[eè]me\\sfra[iî]che|dulce\\sde\\sleche|half\\s(?:and|&)\\shalf|manchego|asiago|cotija|queso(?:\\s(?:fresco|blanco))?|alfredo(?:\\ssauce)?|tres\\sleches|tzatziki|white\\schocolate|cheese\\s?burgers?|\\w*formaggi|gorgonzola|roquefort|stilton|gelatos?|havarti|emment(?:h?al)(?:er)?|monterey\\sjack|pepper\\sjack|colby(?:\\sjack)?|raita|lassi|(?:au\\s)?gratin|margherita|caprese|taleggio|fontina|paneer|mascarpone|burrata|boursin|limburger|edam|jarlsberg|comt[eé]|mue?nster|velveeta|clotted\\scream|(?<!water\\s|coconut\\s)kefir|panna\\scotta|chowders?|korma|tikka\\smasala|risotto|stroganoff|butterfat|(?<!bean\\s)curds?"],
  ["egg", "ajitama|tamago(?:yaki)?|omelett?es?|frittatas?|pavlovas?|meringues?|shakshuka|yolks?|remoulade|huevos\\srancheros"], ["egg almond", "maca(?:rons?|roons?)|marzipan"],
  ["fish", "dashi|ahi|mahi(?:[\\s-]mahi)?|unagi|hamachi|roe|tobiko|masago|ikura|nam\\spla|lox|gravlax|sashimi|nigiri|ceviche|katsuobushi|taramasalata|puttanesca|worcestershire(?:\\ssauce)?|yellowtail|eel"],
  ["shrimp", "xo\\ssauce|belacan|terasi|krill|gumbo|jambalaya|etouff[eé]e|laksa"],
  ["almond", "gianduja|frangipane|pesto|amaretti|amaretto|baklava|romesco|dukkah|pralines?"], ["almond milk", "nutella|ferrero(?:\\srocher)?"],
  ["peanut milk", "reese['’]?s|snickers|butterfingers?"], ["peanut", "kung\\spao"],
  ["sesame", "za['’]?atar|hummus|gomasio|furikake|dukkah|baba\\sganoush"], ["soy", "tvp|bean\\scurd|okara|yuba|doenjang|tamari|liquid\\saminos"],
];
export const DISH = DISHES.map(([, words]) => words).join("|");
const READ = DISHES.map(([foods, words]) => ({ foods, pattern: only(words) }));
/** "Sourdough" becomes "sourdough wheat": the word itself stays, for those who have just that on Avoid. */
export const withTheirFoods = (words: string): string => READ.reduce((left, { foods, pattern }) => left.replace(pattern, `$& ${foods}`), words);
/** Every word here that has this food in it. */
export const dishesWith = (food: string): string => DISHES.filter(([foods]) => foods.split(" ").includes(food)).map(([, words]) => words).join("|");

/** Food of wheat that is mostly named beside a product: "great with crackers", "for cookies and cakes". So it counts only when it comes with it. */
export const BAKED = "breads?|toast|bagels?|(?:\\w+\\s)?buns?|pasta|spaghetti|macaroni|crackers|cookies?|pancakes?|waffles?|noodles?|ravioli|tortellini|linguine|fettuccine|penne|rigatoni|fusilli|cakes?|tortillas?|pizza|muffins?|biscuits?|dinner\\srolls?";
/** Sweets with milk in them, but not always: here too they count only when they come with it. */
const SWEETS = "caramel\\ssauce|toffees?|fudge|ganache|swiss|mashed\\spotato(?:es)?";
/** "Served with a bagel", "on a toasted bun". Not "with gluten free toast". "Comes with free crackers" costs nothing, and is still of wheat. */
const comesWith = (words: string, but: string) => new RegExp(`\\b(?:(?:comes?|served|topped|finished|garnished|stuffed|filled|layered|sandwiched|wrapped|packed|loaded|includes?|including|rolled|dipped|crusted|coated|paired|accompanied|tucked|nestled|stacked|piled|plated)\\s(?:(?!${but}\\b)[\\p{L}\\d'’-]+,?\\s){0,6}?|(?:on|between)\\s(?:(?:a|an|our|two|toasted|fresh(?:ly)?|baked|soft|warm|crusty|thick|white|brown|rye|slices?|of|whole)\\s){1,5}|(?:in|inside)\\s(?:a|an|our|two)\\s(?:[\\p{L}-]+\\s){0,2}?(?=(?:buns?|bagels?|tortillas?)(?![\\p{L}\\d])))(?:${words})(?![\\p{L}\\d])`, "giu");
const WITH_BREAD = comesWith(BAKED, "(?:(?:gluten|wheat)[\\s-]free|gf)"), WITH_SWEETS = comesWith(SWEETS, "(?:(?:dairy|milk)[\\s-]free|vegan)"), WITH_POKE = comesWith("poke", "vegan");
export const cameWith = (text: string): string => text.replace(WITH_BREAD, "$& wheat").replace(WITH_SWEETS, "$& milk").replace(WITH_POKE, "$& fish");
