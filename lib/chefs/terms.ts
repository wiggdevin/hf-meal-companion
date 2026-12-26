/** What a chef promises when the application is sent. The version is stored with the date, so a changed line needs a new version
 *  (`tests/chefs/words.test.ts` holds both together). The lines follow the strictest state rules that were read, not legal advice. */
import type { ChefService } from "./types";

export const CHEF_TERMS = "2026-12-26";
const WHERE: Record<ChefService, string[]> = {
  home: ["The customer buys the groceries and pays me only for cooking.",
    "I cook everything in the customer's own home and leave it there. I cook and store nothing anywhere else.",
    "I use the customer's pots and tools, and bring my own only where the county allows it.",
    "I come alone, because only I was checked.",
    "I cook only in the counties you told me are open."],
  delivery: ["I cook only in the licensed kitchen on my permit, never in a home kitchen. The permit names me or my business.",
    "I keep cold food at 41°F or colder and hot food at 135°F or hotter, and deliver only in the state of my permit.",
    "Every container says what the food is, what is in it, its allergens, how much is in it, who made it and where, and the day to use it by.",
    "I sell no food in airless bags (vacuum, sous vide, cook-chill), unless the state approved it in writing."],
};
export const termsFor = (service: ChefService): string[] => [
  "I am 18 or older, and my papers are real, mine and up to date.",
  "I have the business license, tax permit and county papers that my work needs, in every place I cook.",
  ...WHERE[service],
  "Before I cook, I ask about allergies and give the ingredients in writing. I never promise that food is free from an allergen.",
  "I choose my customers, hours and prices, and take payment myself.",
  "The price I show has every fee in it that I always charge. I say first if sales tax comes on top.",
  "I tell you the same day if somebody gets sick.",
  "You can check my papers and pause my listing at any time. If you decline me, you write me why.",
];
