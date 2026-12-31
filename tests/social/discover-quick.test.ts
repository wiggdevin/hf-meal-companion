import { expect, it } from "vitest";
import { matchesPick, textMatcher } from "@/lib/social/discover";
import { makePost } from "./_ui-harness";

const isQuick = (tag: string) => matchesPick(makePost({ caption: "Slow oats", tags: [tag] }), "quick");

it.each(["quick", "Quick-meals", "quickmeals", "super_quick", "superquick", "fast", "fast-lunch", "express", "15min", "15-minute-meals", "20_min", "under20min", "under15minutes", "20 minutes"])(
  "Quick shows a post tagged %s", (tag) => expect(isQuick(tag)).toBe(true),
);
it.each(["breakfast", "intermittent-fasting", "2026", "120g-protein", "120min", "under-15-dollars", "lunch"])(
  "Quick does not show a post only because it is tagged %s", (tag) => expect(isQuick(tag)).toBe(false),
);

const BOWL = makePost({ caption: "Sunday prep for the week", city: "Los Angeles", tags: ["meal-prep"], recipePayload: {
  title: "Crème fraîche salmon bowl", proteinG: 41, ingredients: [{ name: "Atlantic salmon, raw", grams: 150 }, { name: "Oats, rolled", grams: 40 }] } });
it.each(["salmon", "SALM", "creme fraiche", "prep week", "oat", "angeles bowl", "  #meal-prep "])(
  "a search for %s finds the bowl by its caption, title, tags, ingredients or city", (q) => expect(textMatcher(q)(BOWL)).toBe(true));
it.each(["almon", "goat", "salmon rice", "41", "!?", "\u{1F951}"])("a search for %s does not", (q) => expect(textMatcher(q)(BOWL)).toBe(false));
