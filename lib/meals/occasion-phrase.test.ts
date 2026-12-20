import { describe, expect, it } from "vitest";
import { parseOccasionPhrase as parse } from "@/lib/meals/occasion-phrase";

const CASES: [string, [string | null, string | null, string][]][] = [
  ["removes whole phrase, modifiers and determiner", [
    ["salmon at lunch", "lunch", "salmon"], ["salmon for a late dinner", "dinner", "salmon"],
    ["chicken for an early lunch", "lunch", "chicken"], ["eggs as a snack", "snack", "eggs"],
    ["yogurt as a quick snack", "snack", "yogurt"], ["rice for my post-workout snack", "snack", "rice"],
    ["something warm for a quick and easy dinner", "dinner", "something warm"],
    ["salmon for lunch today", "lunch", "salmon"], ["salmon for tonight", "dinner", "salmon"],
  ]],
  ["takes surrounding time words (round 1 BLOCK 2)", [
    ["chicken for dinner tomorrow night", "dinner", "chicken"], ["tomorrow night for dinner, chicken", "dinner", "chicken"],
    ["salmon at lunch on friday", "lunch", "salmon"], ["eggs for breakfast this morning", "breakfast", "eggs"],
    ["soup for dinner later tonight", "dinner", "soup"], ["for dinner tonight salmon", "dinner", "salmon"],
  ]],
  ["maps brunch/supper", [
    ["for brunch", "breakfast", ""], ["pancakes for brunch", "breakfast", "pancakes"], ["soup for supper", "dinner", "soup"],
  ]],
  ["takes first meal of list", [["salmon for lunch or dinner", "lunch", "salmon"]]],
  ["keeps surrounding text", [["Salmon, for dinner, under 30 minutes", "dinner", "Salmon, under 30 minutes"]]],
  ["keeps meal word in dish name; explicit phrase wins", [
    ["breakfast burrito for dinner", "dinner", "breakfast burrito"], ["breakfast burrito", "breakfast", "breakfast burrito"],
    ["snack bar", "snack", "snack bar"], ["ideas for breakfast sandwiches", "breakfast", "ideas for breakfast sandwiches"],
  ]],
  ["keeps bare different-meal word", [["breakfast for dinner", "dinner", "breakfast"], ["dinner ideas for tonight", "dinner", "ideas"]]],
  ["names bare meal word leaving quality words", [
    ["easy breakfast", "breakfast", "easy"], ["salmon tonight", "dinner", "salmon"], ["brunch ideas", "breakfast", "ideas"],
    ["Find me an easy chicken dinner recipe", "dinner", "Find me an easy chicken recipe"],
  ]],
  ["removes time-of-day word with meal", [
    ["late night snack", "snack", ""], ["chicken dinner tomorrow night", "dinner", "chicken"],
    ["dinnertime stew", "dinner", "dinnertime stew"], ["an early lunch with tofu", "lunch", "with tofu"],
  ]],
  ["names nothing without meal word", [["chicken stew", null, "chicken stew"], ["", null, ""], [null, null, ""]]],
];

describe("parseOccasionPhrase", () => {
  it.each(CASES)("%s", (name, rows) => {
    for (const [input, occasion, rest] of rows) expect(parse(input), String(input)).toEqual({ occasion, rest });
    if (name.startsWith("names nothing")) expect(parse("pre-dinner snack").occasion).toBe("snack");
  });
});
