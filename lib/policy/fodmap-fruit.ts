/**
 * The fruits that low FODMAP leaves out, read from a food's name and ingredient list. The list is Monash University's,
 * "High and low FODMAP foods", read on 2026-12-28: https://www.monashfodmap.com/about-fodmap-and-ibs/high-and-low-fodmap-foods/
 * Table: apples, apple juice, cherries, dried fruit, mango, nectarines, peaches, pears, plums, watermelon.
 * Text, excess fructose and sorbitol: also figs and nashi pears. Do not add a fruit that the page does not name.
 */
const HIGH = /\b(?:apples?|applesauce|applejuice|crab\s?apples?|cherry|cherries|mango(?:e?s)?|nectarines?|peach(?:es)?|pears?|nashis?|plums?|water[\s-]?melons?|figs?|prunes?|raisins?|sultanas?|craisins?|medjool|zante\s+currants?|currants?,\s*zante|fruit[\s-]+leathers?|dry\s+fruits?)\b/;
/** Dates, but not the date on a pack. */
const DATE = /\bdates?\b/;
const DATE_ON_PACK = /\b(?:best (?:before|by)|use[\s-]by|sell[\s-]by|expiry|expiration|packed|packing|production|up[\s-]to)[\s-]+date\b|\bdate(?=\s*(?::(?!\s*\d+(?:\.\d+)?\s*%)|of\b|on\b|printed|stamped))/g;
/** Any of these fruits is high once dried, also the ones that are low when fresh. */
const FRUIT = "(?:[a-z]*fruits?|[a-z]*berr(?:y|ies)|[a-z]*currants?|apples?|apricots?|bananas?|cantaloupes?|cherries|cherry|clementines?|dates?|figs?|goji|grapes?|guavas?|honeydews?|jujubes?|kiwi(?:fruit)?s?|kumquats?|litchis?|longans?|lychees?|mandarins?|mango(?:e?s)?|melons?|nectarines?|oranges?|papayas?|pawpaws?|peach(?:es)?|pears?|persimmons?|pineapples?|plantains?|plums?|pomegranates?|rockmelons?|tamarinds?|tangerines?|watermelons?)";
/** Up to three words between "dried" and the fruit: "dried and sweetened cranberries". Not "dried tomatoes with orange". */
const KIND = "(?:(?!(?:with|in|from|or|plus|milk|whey|eggs?|cream|buttermilk|yogh?urt)\\s)[^\\s,;:.()\\[\\]]+\\s+){0,3}";
const DRIED = "(?:desiccated|dehydrated|(?:(?:sun|freeze|air|oven|semi|soft)[\\s-]?)?dried)";
/** The words that a food list puts between the fruit and "dried": "Currants, zante, dried". */
const QUALIFIER = "(?:zante|japanese|chinese|turkish|mixed|tropical|organic|sliced|slices|diced|chopped|whole|pitted|halved|halves|pieces|segments|rings|(?:un)?sul(?:f|ph)ured|(?:un)?sweetened)";
const DRIED_FRUIT = new RegExp(`\\b${DRIED}[\\s-]+${KIND}${FRUIT}\\b(?![\\s-]+(?:(?:peels?|zest|leaf|leaves|squash)\\b|peppers?\\b))`
  // "Apricots, dried, sulfured", "Apricots (dried)"; not "strawberries, dried milk".
  + `|\\b${FRUIT}(?:[\\s,]+${QUALIFIER}){0,2}\\s*[,(\\[]?\\s*(?:${QUALIFIER}\\s+)?${DRIED}\\b`
  + `(?=\\s*(?:$|[,;:.()\\[\\]]|\\d+(?:\\.\\d+)?\\s*%|(?:and|uncooked|slices|pieces|halves|rings|segments|pitted|(?:un)?sweetened|(?:un)?sul(?:f|ph)ured)\\b|(?:whole|sliced|diced|chopped|halved)\\s*(?:$|[,;.()\\[\\]])))`);
/** Another fruit with one of the names in its own: not high when fresh, and a dried fruit once dried. */
const OTHER_FRUIT = [
  /\bcustard[\s-]+apples?(?=\s*(?:$|[,;.()]|raw\b|pulp\b|puree\b))/g,
  /\b(?:prickly|alligator|avocado)[\s-]+pears?\b|\bpine[\s-]+apples?\b/g,
];
/** Words that only sound like one of the fruits: a tomato, another plant, a vinegar, a colour or a shape. */
const NOT_THE_FRUIT = [
  /\b(?:cherry|plum|pear|grape)(?:[\s-]+(?:and|&|or)[\s-]+(?:cherry|plum|pear|grape))?(?:[\s-]+(?:vine|ripened|ripe|roma|red|yellow))*[\s-]+tomato(?:es)?\b/g,
  /\bcherry[\s-]+peppers?\b/g,
  /\bbalsam[\s-]+(?:pear|apple)s?\b|\bwatermelon[\s-]+radish(?:es)?\b/g,
  /\bapple(?:[\s-]+cider)?[\s-]+vinegar\b/g,
  /\b(?:apple|cherry|peach|pear|plum)[\s-]+(?:colou?r(?:ed)?|shaped?)\b/g,
];
/** "Tomatoes, cherry" is one food as a name, and two in a list. A shop's list can arrive as a name, so more words count. */
const NOT_THE_FRUIT_IN_A_NAME = [/\btomato(?:es)?,\s*(?:cherry|plum|pear|grape)(?=\s*$|,\s*raw\b)/g, /\bvinegar,\s*apple\s+cider\b/g];
const named = (text: string, others: readonly RegExp[] = []): boolean => {
  const plain = text.toLowerCase().replace(/[\u2010-\u2015]/g, "-").replace(/&/g, " and ").replace(/\s+/g, " ");
  const real = [...NOT_THE_FRUIT, ...others].reduce((left, words) => left.replace(words, " "), plain);
  const read = OTHER_FRUIT.reduce((left, words) => left.replace(words, " fruit "), real).replace(/\s+/g, " ");
  return HIGH.test(read) || DRIED_FRUIT.test(read) || DATE.test(read.replace(DATE_ON_PACK, " "));
};
export const namesHighFodmapFruit = (e: { foodName?: string | null; ingredientsText?: string | null }): boolean =>
  named(e.foodName ?? "", NOT_THE_FRUIT_IN_A_NAME) || named(e.ingredientsText ?? "");
