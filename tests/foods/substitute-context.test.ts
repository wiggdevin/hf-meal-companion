import { describe, expect, it } from "vitest";
import { buildContext, MIN_DISHES } from "@/scripts/priors/context";
import type { Expansion } from "@/scripts/priors/crosswalk";

const dish = (s: Record<string, number>): Expansion => ({ shares: new Map(Object.entries(s)), unmapped: 0, drink: 0 });
const DISHES: Record<string, Expansion> = {
  "1": dish({ beef: 0.4, tortilla: 0.4, onion: 0.2 }), "2": dish({ pork: 0.4, tortilla: 0.4, onion: 0.2 }),
  "3": dish({ beef: 0.5, tortilla: 0.3, tomato: 0.2 }), "4": dish({ pork: 0.5, tortilla: 0.3, tomato: 0.2 }),
  "5": dish({ beef: 0.6, onion: 0.4 }), "6": dish({ pork: 0.6, onion: 0.4 }),
  "7": dish({ apple: 0.6, oat: 0.399, sugar: 0.001 }), "8": dish({ apple: 0.5, oat: 0.5 }),
  "9": dish({ apple: 0.5, cinnamon: 0.5 }), "10": dish({ banana: 1 }), "11": dish({ rice: 0.5, beans: 0.5 }),
};
const codes = Object.keys(DISHES), expand = (c: string) => DISHES[c];
describe("the ctx term", () => {
  it("counts multi-ingredient dishes, scores shared co-ingredients, ignores trace/self, and is order-independent", () => {
    const c = buildContext(codes, expand), rev = buildContext([...codes].reverse(), expand);
    expect([c.dishes, MIN_DISHES, c.ctx("rice", "beans")]).toEqual([10, 3, 0]);
    expect(c.ctx("beef", "pork")).toBeGreaterThan(0.9);
    expect([c.ctx("beef", "pork"), c.ctx("beef", "beef"), c.ctx("beef", "apple"), c.ctx("sugar", "apple")])
      .toEqual([c.ctx("pork", "beef"), 0, 0, 0]);
    expect([rev.ctx("beef", "pork"), rev.dishes]).toEqual([c.ctx("beef", "pork"), c.dishes]);
  });
});
