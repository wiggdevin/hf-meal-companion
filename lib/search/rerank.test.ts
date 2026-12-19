import { describe, expect, it, vi } from "vitest";
import {
  DISH_MARKER_PENALTY, foldTypos, isUnaskedDish, penalizeDishes as pd, rerankedSearch as rs,
  searchRerankEnabled as en, trigramSimilarity as tri,
} from "./rerank";

const row = (description: string, score: number) => ({ description, score });

describe("search rerank", () => {
  it.each<[string, string, string[], string | null]>([
    ["folds >= 0.6", "brocoli", ["Broccoli, raw", "Broccoli, cooked, boiled"], "broccoli"],
    ["leaves known words", "sweet potato", ["Sweet potato, raw", "Pie, sweet potato"], null],
    ["ignores < 0.6/short/number/stem", "chkn", ["Chicken, breast, raw"], null],
    ["keeps rest of query", "2% chese", ["Cheese, cheddar"], "2% cheese"],
    ["never folds plural", "cookies", ["Cookie, chocolate chip"], null],
    ["folds only unknown word", "frozen brocoli", ["Broccoli, frozen, chopped"], "frozen broccoli"],
  ])("foldTypos: %s", (name, q, cands, exp) => {
    expect(foldTypos(q, cands)).toBe(exp);
    if (name === "folds >= 0.6") expect(foldTypos("bananna", ["Bananas, raw", "Banana bread"])).toBe("banana");
    if (name === "keeps rest of query") expect(foldTypos("Jalapeño brocoli", ["Broccoli, raw"])).toBe("Jalapeño broccoli");
    if (name.startsWith("ignores")) {
      for (const [rq, rc] of [["salmom", ["Fish, salmon, Atlantic, raw"]], ["egg", ["Eggplant, raw"]],
        ["2 eggs", ["Egg, whole, raw"]], ["tomatoes", ["Tomato, red, raw"]]] as [string, string[]][]) {
        expect(foldTypos(rq, rc)).toBeNull();
      }
    }
  });
  it.each<[string, [string, string][], boolean]>([
    ["marks unasked dish", [["sweet potato", "Pie, sweet potato"], ["carrot", "Muffin, carrot"],
      ["salmon", "Salmon salad"], ["potato", "French fries, frozen"],
      ["oatmeal", "Cookies, oatmeal, commercially prepared, regular"],
      ["chocolate", "Brownies, commercially prepared"], ["spinach", "Quiches, spinach"]], true],
    ["keeps named dish", [["carrot cake", "Cake, carrot"], ["muffins", "Muffin, blueberry"], ["salmon salad", "Salmon salad"]], false],
    ["ignores form words", [["ground beef", "Beef, ground, 80% lean, patty, cooked, broiled"],
      ["pepper", "Peppers, hot chili, red, raw"], ["carrot", "Carrots, baby, raw"]], false],
    ["reads head only", [["olive oil", "Oil, olive, salad or cooking"], ["corn tortilla", "Tortillas, ready-to-bake or -fry, corn"],
      ["beef chuck", "Beef, chuck for stew, separable lean and fat, raw"], ["flour", "Wheat flour, white, bread, enriched"]], false],
  ])("isUnaskedDish: %s", (_, pairs, exp) => { for (const [q, d] of pairs) expect(isUnaskedDish(q, d)).toBe(exp); });
  it.each<[string, () => void | Promise<void>]>([
    ["trigramSimilarity matches pg_trgm", () => {
      expect(tri("potato", "potato")).toBe(1);
      expect(tri("potatoe", "potato")).toBeCloseTo(6 / 9, 6);
      expect(tri("eggs", "egg")).toBeCloseTo(0.5, 6);
    }],
    ["plain ingredient beats dish keeping SQL score", () => {
      const r = pd("sweet potato", [row("Pie, sweet potato", 0.42), row("Sweet potato, raw, unprepared", 0.38),
        row("Sweet potato, cooked, baked in skin", 0.36)]);
      expect([r.map((x) => x.description), r[2].score, DISH_MARKER_PENALTY])
        .toEqual([["Sweet potato, raw, unprepared", "Sweet potato, cooked, baked in skin", "Pie, sweet potato"], 0.42, 0.1]);
    }],
    ["keeps explicit dish name first", () => {
      const r = pd("carrot cake", [row("Cake, carrot, with cream cheese icing", 0.45), row("Carrots, raw", 0.3)]);
      expect([r[0].description, r[0].score]).toEqual(["Cake, carrot, with cream cheese icing", 0.45]);
    }],
    ["keeps exact match first", () => expect(pd("salmon salad",
      [row("Salmon salad", 0.5), row("Fish, salmon, Atlantic, raw", 0.31)])[0].description).toBe("Salmon salad")],
    ["leaves 3+ word queries untouched", () => {
      const rows = [row("Pie, sweet potato", 0.42), row("Sweet potato, raw, unprepared", 0.4)];
      expect(pd("sweet potato baked", rows)).toEqual(rows);
    }],
    ["is stable on ties", () => expect(pd("rice", [row("Rice, white, long-grain, raw", 0.3), row("Rice, brown, long-grain, raw", 0.3),
      row("Pudding, rice", 0.05)]).map((r) => r.description))
      .toEqual(["Rice, white, long-grain, raw", "Rice, brown, long-grain, raw", "Pudding, rice"])],
    ["rerankedSearch off: one call untouched", async () => {
      const rows = [row("Pie, sweet potato", 0.42), row("Sweet potato, raw", 0.38)];
      const run = vi.fn(async () => rows);
      expect([await rs("sweet potatoe", run, false), run.mock.calls.length]).toEqual([{ rows, query: "sweet potatoe" }, 1]);
    }],
    ["rerankedSearch on: re-runs folded query", async () => {
      const run = vi.fn(async (q: string) => q === "sweet potato"
        ? [row("Pie, sweet potato", 0.45), row("Sweet potato, raw, unprepared", 0.4)]
        : [row("Pie, sweet potato", 0.3), row("Sweet potato, raw, unprepared", 0.25)]);
      const out = await rs("sweet potatoe", run, true);
      expect([run.mock.calls.map((c) => c[0]), out.query, out.rows[0].description])
        .toEqual([["sweet potatoe", "sweet potato"], "sweet potato", "Sweet potato, raw, unprepared"]);
    }],
    ["rerankedSearch on: keeps first when fold empty", async () => {
      const run = vi.fn(async (q: string) => (q === "brocoli" ? [row("Broccoli, raw", 0.2)] : []));
      expect([await rs("brocoli", run, true), run.mock.calls.length])
        .toEqual([{ rows: [row("Broccoli, raw", 0.2)], query: "brocoli" }, 2]);
    }],
    ["rerankedSearch on: skips second when no fold", async () => {
      const run = vi.fn(async () => [row("Eggs, whole, raw", 0.4)]);
      await rs("eggs", run, true);
      expect(run).toHaveBeenCalledTimes(1);
    }],
    ["searchRerankEnabled only for =1", () =>
      expect([en({}), en({ CATALOG_SEARCH_RERANK: "true" }), en({ CATALOG_SEARCH_RERANK: "1" })]).toEqual([false, false, true])],
  ])("%s", (_, check) => check());
});
