/** What is at home now: what they said, what they ticked since, less what they ate since. */
import { describe, expect, it } from "vitest";
import { atHome, type Bought, type Eaten, type Gone } from "@/lib/shopping/at-home";
import { listedIdentity, nameIdentity } from "@/lib/shopping/ingredient-identity";
import type { PantryItem } from "@/lib/shopping/types";
import { homeStock } from "@/lib/shopping/week/home-stock";
import { pantryNeedsReconfirm } from "@/lib/shopping/value";

const TODAY = "2026-12-10", at = (day: number, hour = 12) => `2026-12-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:00:00Z`;
const row = (name: string, grams: number | null, day = 5, over: Partial<PantryItem> = {}): PantryItem =>
  ({ id: `row ${name}`, userId: "u", name, identity: nameIdentity(name), confirmedGrams: grams, confirmedAt: at(day), revision: 3, source: "manual", ...over });
const tick = (name: string, grams: number | null, day = 6, over: Partial<Bought> = {}): Bought =>
  ({ id: `line ${name} ${day}`, revision: 2, name, identity: listedIdentity(name), grams, at: at(day, 10), until: "2026-12-12", ...over });
const ate = (name: string, grams: number | null, day = 7, over: Partial<Eaten> = {}): Eaten => ({ name, grams, at: at(day, 18), cooked: false, share: 1, ...over });
const now = (rows: PantryItem[], bought: Bought[], eaten: Eaten[] = [], gone: Gone[] = [], today = TODAY, since?: string) => atHome({ rows, bought, eaten, gone, today, zone: "UTC", since });
const said = (items: PantryItem[]) => items.map((i) => [i.name, i.confirmedGrams, ...(i.unsure ? ["unsure"] : [])]);

describe("a food that is ticked on a list", () => {
  it("is at home, with the line's id until somebody writes on it", () => {
    const [eggs] = now([], [tick("Eggs", 600)]);
    expect(eggs).toMatchObject({ id: "line Eggs 6", revision: 2, name: "Eggs", confirmedGrams: 600, confirmedAt: at(6, 10), bought: true });
    expect(said(now([], [tick("Salt", null)]))).toEqual([["Salt", null]]);
  });
  it("adds to the row of the same food, which counts as seen on that day", () => {
    const [rice, ...more] = now([row("Rice", 500)], [tick("rice", 1000)]);
    expect([rice.id, rice.revision, rice.confirmedGrams, rice.confirmedAt, rice.bought, more]).toEqual(["row Rice", 3, 1500, at(6, 10), undefined, []]);
    expect(said(now([row("Rice", 500)], [tick("Rice", null)]))).toEqual([["Rice", null]]);
    expect(said(now([], [tick("Milk", 900, 6), tick("Milk", 900, 8)]))).toEqual([["Milk", 1800]]);
  });
  it("keeps kinds of a food apart, and cooked from raw", () => {
    expect(said(now([row("Milk, oat", 500), row("Cooked rice", 300)], [tick("Milk, whole", 900), tick("Rice", 1000)])))
      .toEqual([["Cooked rice", 300], ["Milk, oat", 500], ["Milk, whole", 900], ["Rice", 1000]]);
  });
  it("counts for nothing once the person said something about the food later", () => {
    expect(said(now([row("Rice", 200, 7)], [tick("Rice", 1000)]))).toEqual([["Rice", 200]]);
    expect(now([], [tick("Rice", 1000)], [], [{ name: "rice", at: at(7) }])).toEqual([]);
    // Taken out before the shop: what is bought now is there.
    expect(said(now([], [tick("Rice", 1000)], [], [{ name: "Rice", at: at(5) }]))).toEqual([["Rice", 1000]]);
  });
  it("is only a reason to look when its week is over, or after two weeks", () => {
    const [chicken] = now([], [tick("Chicken", 900, 1, { until: "2026-12-07" })]);
    expect([chicken.confirmedGrams, chicken.unsure, chicken.bought]).toEqual([null, true, true]);
    expect(said(now([], [tick("Rice", 900, 1, { until: "2027-01-10" })], [], [], "2026-12-15"))).toEqual([["Rice", 900]]);
    expect(said(now([], [tick("Rice", 900, 1, { until: "2027-01-10" })], [], [], "2026-12-16"))).toEqual([["Rice", null, "unsure"]]);
    // It never hides, or doubles, what is surely there.
    expect(said(now([row("Chicken", 400)], [tick("Chicken", 900, 6, { until: "2026-12-07" })]))).toEqual([["Chicken", 400]]);
    expect(said(now([], [tick("Rice", 1, 1, { until: "2026-12-02" }), tick("Rice", 2, 2, { until: "2026-12-03" })]))).toHaveLength(1);
    expect([homeStock([chicken], TODAY), pantryNeedsReconfirm(chicken, TODAY)]).toEqual([[{ name: "Chicken", grams: null, fresh: false, cooked: false }], false]);
  });
});

describe("a food that is eaten", () => {
  it("leaves the kitchen, from the moment that it was there", () => {
    expect(said(now([row("Rice", 500)], [], [ate("rice", 200)]))).toEqual([["Rice", 300]]);
    expect(said(now([row("Rice", 500)], [], [ate("rice", 200, 4)]))).toEqual([["Rice", 500]]);
    expect(said(now([], [tick("Rice", 500, 8)], [ate("rice", 200, 7), ate("rice", 100, 9)]))).toEqual([["Rice", 400]]);
  });
  it("is weighed as the shop sells it when it was cooked", () => {
    expect(said(now([row("Rice", 500)], [], [ate("Rice", 300, 7, { cooked: true, share: 1 / 3 })]))).toEqual([["Rice", 400]]);
    // Cooked leftovers go first. A raw food is never taken from them.
    expect(said(now([row("Rice", 500), row("Cooked rice", 120)], [], [ate("Rice", 300, 7, { cooked: true, share: 1 / 3 })]))).toEqual([["Cooked rice", 0, "unsure"], ["Rice", 440]]);
    expect(said(now([row("Cooked rice", 120)], [], [ate("Rice", 50)]))).toEqual([["Cooked rice", 120]]);
  });
  it("is probably used up when only crumbs are left, and is never less than nothing", () => {
    expect(said(now([row("Chicken", 450)], [], [ate("Chicken", 440)]))).toEqual([["Chicken", 0, "unsure"]]);
    const [gone] = now([row("Chicken", 450)], [], [ate("Chicken", 900)]);
    expect([gone.confirmedGrams, gone.unsure, pantryNeedsReconfirm(gone, TODAY)]).toEqual([0, true, true]);
    expect(homeStock([gone], TODAY)).toEqual([{ name: "Chicken", grams: 0, fresh: false, cooked: false }]);
    expect(said(now([row("Chicken", 450)], [tick("Chicken", 900, 9)], [ate("Chicken", 900)]))).toEqual([["Chicken", 900]]);
  });
  it("leaves an amount open when nobody knows how much of it was eaten, or was there", () => {
    expect(said(now([row("Rice", 500)], [], [ate("Rice", null)]))).toEqual([["Rice", null]]);
    expect(said(now([row("Rice", null)], [], [ate("Rice", 100)]))).toEqual([["Rice", null]]);
  });
  it("comes from the very same food first, and then from its family", () => {
    expect(said(now([row("Milk", 500), row("Milk, oat", 500)], [], [ate("Milk, oat", 600)]))).toEqual([["Milk", 400], ["Milk, oat", 0, "unsure"]]);
    expect(said(now([row("Milk, whole", 500)], [], [ate("Milk, oat", 200)]))).toEqual([["Milk, whole", 500]]);
  });
  it("makes the amount open when an older shop of it was in the kitchen too", () => {
    const old = tick("Chicken", 1000, 6, { until: "2026-12-07" });
    // It was 1.2 kg on the last day of the list. A day later nobody knows, and 200 g would be a guess.
    expect(said(now([row("Chicken", 500)], [old], [ate("Chicken", 300)]))).toEqual([["Chicken", null, "unsure"]]);
    expect(said(now([row("Chicken", 500)], [old], [ate("Chicken", 300, 5)]))).toEqual([["Chicken", 200]]);
    expect(said(now([row("Chicken", 500)], [old, tick("Chicken", 900, 9)], [ate("Chicken", 300)]))).toEqual([["Chicken", null]]);
    // With a new shop on top some of it is surely there, only not how much.
    expect(said(now([row("Chicken", 500)], [old, tick("Chicken", 900, 9)], [ate("Chicken", 100, 9)]))).toEqual([["Chicken", null]]);
    expect(said(now([], [old, tick("Chicken", 500, 8)], [ate("Chicken", 500, 9)]))).toEqual([["Chicken", null]]);
    expect(said(now([], [old, tick("Chicken", 500, 8)]))).toEqual([["Chicken", 500]]);
  });
  it("is not known from before the meals that were read, so an old amount never comes back", () => {
    const from = at(5, 0);
    expect(said(now([row("Apple", 1000, 4), row("Rice", 1000, 6), row("Salt", 0, 4)], [], [], [], TODAY, from))).toEqual([["Apple", null], ["Rice", 1000], ["Salt", 0]]);
    expect(said(now([row("Apple", 1000, 4)], [tick("Apple", 300)], [ate("Apple", 100)], [], TODAY, from))).toEqual([["Apple", null]]);
  });
  it("keeps a row that the person said is used up as it is", () => {
    const [none] = now([row("Rice", 0)], [], [ate("Rice", 100)]);
    expect([none.confirmedGrams, none.unsure]).toEqual([0, undefined]);
  });
});
