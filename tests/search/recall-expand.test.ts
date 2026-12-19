import { describe, expect, it } from "vitest";
import { calibrate, type LabelledQuery } from "@/lib/search/eval";
import { expandQuery } from "@/lib/search/query";
import type { FoodSearchHit } from "@/lib/server/catalog";
import { renderThresholds } from "@/scripts/search-eval";
import { MISS_QUERIES, readSynonymsCsv, synonymMap } from "./recall-shared";

const SYNONYMS = new Map([["albacore", "tuna white"], ["canned albacore", "tuna white canned"], ["egg", "egg whole"],
  ["egg whites", "egg white raw"], ["chkn", "chicken"], ["brst", "breast"]]);
const SOURCES = ["miss", "typo", "unresolved", "guard", "kitchen"];
const label: LabelledQuery = { q: "rice", source: "off", sourceId: "1" };
const hit = (id: number, score: number): FoodSearchHit => ({
  catalogFoodId: id, revisionId: id, description: "synthetic food", brand: null, source: "off", qualityClass: "label",
  qualityFlags: [], prepState: null, score, prefStatus: null, policyCategories: [], policy: { verdict: "allowed" },
  kcalPer100g: null, per100g: null, portions: [], defaultPortion: null,
});

describe("expandQuery, synonyms.csv, and threshold provenance", () => {
  it.each([
    ["returns normalised unmatched query", "grilled halibut", SYNONYMS, "grilled halibut"],
    ["lowercases and expands", "  ALBACORE  ", SYNONYMS, "tuna white"],
    ["strips accents with no match", "Crème", SYNONYMS, "creme"],
    ["replaces each matching token", "chkn brst", SYNONYMS, "chicken breast"],
    ["prefers two-word term", "egg whites", SYNONYMS, "egg white raw"],
    ["expands single-word fallback", "egg", SYNONYMS, "egg whole"],
    ["consumes both pair tokens", "canned albacore chkn", SYNONYMS, "tuna white canned chicken"],
    ["does not double-expand", "albacore", new Map([["albacore", "egg"], ["egg", "egg whole"]]), "egg"],
    ["collapses whitespace", "chkn\t\n brst", SYNONYMS, "chicken breast"],
    ["returns empty for blank input", "   ", SYNONYMS, ""],
  ])("expandQuery: %s", (_label, input, map, expected) => { expect(expandQuery(input, map)).toBe(expected); });

  it("keeps >= 40 valid unique synonyms changing miss/unresolved queries (except exempt/mct oil)", () => {
    const rows = readSynonymsCsv();
    expect(rows.length).toBeGreaterThanOrEqual(40);
    expect(new Set(rows.map((r) => r.term)).size).toBe(rows.length);
    for (const r of rows) {
      expect(r.term).toBe(r.term.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""));
      expect([r.term.trim(), r.expansion.trim()]).toEqual([r.term, r.expansion]);
      expect(r.term.split(" ").length).toBeLessThanOrEqual(2);
      expect(Math.min(r.term.length, r.expansion.length)).toBeGreaterThan(0);
      expect(r.expansion).not.toBe(r.term);
      expect(SOURCES).toContain(r.source);
    }
    const map = synonymMap();
    const qs = [...MISS_QUERIES.filter((x) => x !== "chicken thigh roasted"),
      "jasmine rice", "avocado mayo", "fruit pouch", "duck fat"];
    for (const q of qs) expect(expandQuery(q, map), `"${q}" is unchanged`).not.toBe(expandQuery(q, new Map()));
    expect(expandQuery("mct oil", map)).toBe("mct oil");
  });

  it("distinguishes unmeasured FALLBACK classes from calibrated thresholds (including fallback-equal pairs)", () => {
    const empty = renderThresholds([], []);
    expect([empty.includes("branded: FALLBACK: no grid point met MIN_PRECISION"),
      empty.includes("generic: FALLBACK: no grid point met MIN_PRECISION"),
      empty.includes("the smallest threshold pair that keeps")]).toEqual([true, true, false]);
    const gen = renderThresholds([label], [[hit(1, 0.9), hit(2, 0.1)]]);
    expect([gen.includes("generic: CALIBRATED"), gen.includes("branded: FALLBACK"), gen.includes("1/1 correct")])
      .toEqual([true, true, true]);
    const runs = [[hit(1, 0.95), hit(2, 0.64)], [hit(2, 0.94), hit(1, 0.01)], [hit(2, 0.99), hit(1, 0.70)]];
    expect(calibrate([label, label, label], runs).generic).toEqual({ minScore: 0.95, minMargin: 0.3 });
    const eq = renderThresholds([label, label, label], runs);
    expect([eq.includes("generic: CALIBRATED"), eq.includes("generic: FALLBACK"),
      eq.includes("generic: { minScore: 0.95, minMargin: 0.3 }")]).toEqual([true, false, true]);
  });
});
