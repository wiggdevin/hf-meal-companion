/** A ban on beans or on onion and garlic reads "refried beans", "chick peas" and "garlic dill pickles" in a list. */
import { expect, it } from "vitest";
import { listedInCategory } from "@/lib/policy/category-marks";

it.each([
  ["beans", "Water, refried beans, salt."], ["beans", "Refried pinto beans"], ["beans", "Chick peas, water."],
  ["beans", "Water, chick-pea flour."], ["onion_garlic", "Garlic dill pickles, salt."], ["onion_garlic", "Onion relish, sugar."],
  ["beans", "Black bean relish."],
] as const)("%s is in %j", (key, text) => expect(listedInCategory(key, text)).toBe(true));

it.each([
  ["beans", "Green beans, salt."], ["beans", "Chicken, peas, rice."], ["beans", "Cocoa butter, coffee beans."],
  ["onion_garlic", "Dill pickles (cucumbers, vinegar)."],
] as const)("%s is not in %j", (key, text) => expect(listedInCategory(key, text)).toBe(false));
