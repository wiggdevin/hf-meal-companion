/** What a chef promises when the application is sent. The version is stored with the date, so a changed line needs a new version
 *  (`tests/chefs/words.test.ts` holds both together). The lines follow the strictest state rules that were read, not legal advice. */
import type { ChefService } from "./types";

export const CHEF_TERMS = "2026-12";
const WHERE: Record<ChefService, string[]> = {
  home: ["The customer buys the groceries and pays me only for cooking.",
    "I cook everything in the customer's kitchen and leave it there. I cook and store nothing anywhere else."],
  delivery: ["I cook only in the licensed kitchen on my permit, never in a home kitchen.",
    "I keep cold food at 41°F or colder and deliver only in the state of my permit.",
    "Every container says what is in it, its allergens, the day it was made and the day to use it by."],
};
export const termsFor = (service: ChefService): string[] => [
  "I am 18 or older, and my papers are real, mine and up to date.",
  ...WHERE[service],
  "Before I cook, I ask about allergies and give the ingredients in writing. I never promise that food is free from an allergen.",
  "I agree on the price and take payment myself. I tell you the same day if somebody gets sick.",
  "You can check my papers, pause my listing or take it down.",
];
