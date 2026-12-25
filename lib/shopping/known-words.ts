/** Closed lists of words. A text passes one only when nothing is left of it, so a word that nobody thought of never passes. */
export const only = (words: string) => new RegExp(`(?<![\\p{L}\\d])(?:${words})(?![\\p{L}\\d'’])`, "giu");
export const has = (words: string) => new RegExp(`(?<![\\p{L}\\d])(?:${words})(?![\\p{L}\\d'’])`, "iu");
export const allKnown = (words: string, ...known: RegExp[]): boolean => !/[\p{L}\d]/u.test(known.reduce((left, one) => left.replace(one, " "), words));

/** How many there are of it. "Air Fryer Pack" is a pack of meat, so a pack needs its number. It stands after MASS and VOLUME, which take the unit with the number. */
export const COUNT = "\\d+\\s?(?:ct|count|pcs?|pieces?|pk|packs?|x)|(?:packs?|cases?|sets?|box(?:es)?|bags?)\\sof\\s\\d+|x\\s?\\d+|\\d+";
export const MASS = "\\d+(?:[.,]\\d+)?\\s?(?:g|gr|grams?|kg|kilos?|oz|ounces?|lbs?|pounds?)";
export const VOLUME = "\\d+(?:[.,]\\d+)?\\s?(?:ml|cl|dl|l|lit(?:er|re)s?|fl\\.?\\s?oz|oz|qt|quarts?|gallons?|gal)";
