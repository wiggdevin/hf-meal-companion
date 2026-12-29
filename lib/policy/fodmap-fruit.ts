/**
 * The fruits that low FODMAP leaves out, read from a food's name and ingredient list. The list is Monash University's,
 * "High and low FODMAP foods", read on 2026-12-28: https://www.monashfodmap.com/about-fodmap-and-ibs/high-and-low-fodmap-foods/
 * Table: apples, apple juice, cherries, dried fruit, mango, nectarines, peaches, pears, plums, watermelon.
 * Text, excess fructose and sorbitol: also figs and nashi pears. Do not add a fruit that the page does not name.
 */
const HIGH = /\b(?:apples?|applesauce|applejuice|crab\s?apples?|cherry|cherries|mango(?:e?s)?|nectarines?|peach(?:es)?|pears?|nashis?|plums?|water[\s-]?melons?|figs?|prunes?|raisins?|sultanas?|craisins?|medjool)\b/;
/** Dates, but not the date on a pack. */
const DATE = /\bdates?\b/;
const DATE_ON_PACK = /\b(?:best (?:before|by)|use[\s-]by|sell[\s-]by|expiry|expiration|packed|packing|production|up[\s-]to)[\s-]+dates?\b|\bdates?(?=\s*(?::|of\b|on\b|printed|stamped))/g;
/** Any of these fruits is high once dried, also the ones that are low when fresh. */
const FRUIT = "(?:fruits?|apples?|apricots?|bananas?|blackberries|blackberry|blueberries|blueberry|cantaloupes?|cherries|cherry|cranberries|cranberry|currants?|dates?|figs?|goji(?: berries| berry)?|grapes?|guavas?|kiwi(?:fruit)?s?|lychees?|mandarins?|mango(?:e?s)?|melons?|mulberries|mulberry|nectarines?|oranges?|papayas?|peach(?:es)?|pears?|persimmons?|pineapples?|plums?|raspberries|raspberry|strawberries|strawberry|watermelons?|berries|berry)";
const KIND = "(?:(?:mixed|tart|sweet|sweetened|unsweetened|sour|montmorency|wild|whole|sliced|diced|chopped|organic|pitted|golden|green|red|black|white)\\s+){0,3}";
const DRIED = "(?:dried|dehydrated|sun[\\s-]?dried)";
const DRIED_FRUIT = new RegExp(`\\b${DRIED}\\s+${KIND}${FRUIT}\\b(?![\\s-]+(?:peels?|zest|leaf|leaves|peppers?|squash))`
  // "Apricots, dried, sulfured"; not "strawberries, dried milk".
  + `|\\b${FRUIT},\\s*(?:(?:un)?sweetened\\s+)?${DRIED}\\b(?=\\s*(?:$|[,;.()]|and\\b|(?:un)?sweetened\\b|sulfured\\b|uncooked\\b))`);
/** Words that only sound like one of the fruits: a tomato, another plant, a vinegar, a colour or a shape. */
const NOT_THE_FRUIT = [
  /\b(?:cherry|plum|pear|grape)(?:[\s-]+(?:and|&|or)[\s-]+(?:cherry|plum|pear|grape))?(?:[\s-]+(?:vine|ripened|ripe|roma|red|yellow))*[\s-]+(?:tomato(?:es)?|peppers?)\b/g,
  /\bcustard[\s-]+apples?(?=\s*(?:$|[,;.()]|raw\b|pulp\b|puree\b))/g,
  /\b(?:prickly|alligator|avocado)[\s-]+pears?\b|\bpine[\s-]+apples?\b|\bbalsam[\s-]+(?:pear|apple)s?\b|\bwatermelon[\s-]+radish(?:es)?\b/g,
  /\bapple(?:[\s-]+cider)?[\s-]+vinegar\b/g,
  /\b(?:apple|cherry|peach|pear|plum)[\s-]+(?:colou?r(?:ed)?|shaped?)\b/g,
];
/** "Tomatoes, cherry" is one food as a name, and two in a list. */
const NOT_THE_FRUIT_IN_A_NAME = [/\btomato(?:es)?,\s*(?:cherry|plum|pear|grape)\b/g, /\bvinegar,\s*apple\s+cider\b/g];
const named = (text: string, others: readonly RegExp[] = []): boolean => {
  const read = [...NOT_THE_FRUIT, ...others].reduce((left, words) => left.replace(words, " "), text.toLowerCase().replace(/\s+/g, " "));
  return HIGH.test(read) || DRIED_FRUIT.test(read) || DATE.test(read.replace(DATE_ON_PACK, " "));
};
export const namesHighFodmapFruit = (e: { foodName?: string | null; ingredientsText?: string | null }): boolean =>
  named(e.foodName ?? "", NOT_THE_FRUIT_IN_A_NAME) || named(e.ingredientsText ?? "");
