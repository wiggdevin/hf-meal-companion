/** The stores of The Kroger Co. One sign-in works at all of them, and each has its own site with the same cart. */
export type Banner = { name: string; site: string };
const ROWS: readonly (readonly [RegExp, string, string])[] = [
  [/^kroger\b/i, "Kroger", "kroger.com"], [/^ralphs\b/i, "Ralphs", "ralphs.com"], [/^fred meyer\b/i, "Fred Meyer", "fredmeyer.com"],
  [/^king soopers\b/i, "King Soopers", "kingsoopers.com"], [/^city market\b/i, "City Market", "citymarket.com"],
  [/^fry['’]?s\b/i, "Fry's", "frysfood.com"], [/^smith['’]?s\b/i, "Smith's", "smithsfoodanddrug.com"],
  [/^(?:qfc|quality food centers?)\b/i, "QFC", "qfc.com"], [/^harris teeter\b/i, "Harris Teeter", "harristeeter.com"],
  [/^mariano['’]?s\b/i, "Mariano's", "marianos.com"], [/^pick ['’]?n['’]? save\b/i, "Pick 'n Save", "picknsave.com"],
  [/^metro market\b/i, "Metro Market", "metromarket.net"], [/^dillons\b/i, "Dillons", "dillons.com"],
  [/^baker['’]?s\b/i, "Baker's", "bakersplus.com"], [/^gerbes\b/i, "Gerbes", "gerbes.com"], [/^jay ?c\b/i, "JayC", "jaycfoods.com"],
  [/^pay[- ]less\b/i, "Pay Less", "pay-less.com"], [/^food ?4 ?less\b/i, "Food 4 Less", "food4less.com"], [/^foods ?co\b/i, "Foods Co", "foodsco.net"],
];
/** The Kroger store behind a name from the map, or null. The server still checks that Kroger has a store at that spot. */
export function krogerBanner(storeName: string | null | undefined): Banner | null {
  const row = ROWS.find(([name]) => name.test((storeName ?? "").trim()));
  return row ? { name: row[1], site: row[2] } : null;
}
export const cartUrl = (banner: Banner | null) => `https://www.${banner?.site ?? "kroger.com"}/cart`;
