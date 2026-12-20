import { describe, expect, it } from "vitest";
import {
  catalogNutritionGaps as gaps, completeComponentFromCatalog as ccf, componentFromCatalog as cf,
} from "@/lib/plan/catalog-component";

const milk = { protein: 3.28, carbohydrate: 4.67, fat_total: 3.2, energy_kcal: 61 };
const sparse = { protein: null, carbohydrate: 12, fat_total: null };
const m = { protein: 10, carbohydrate: 20, fat_total: 5 };
const ZERO = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
const RE = /import\s+(?:type\s+)?\{[^}]*\bcomponentFromCatalog\b[^}]*\}/;

describe("catalog-component", () => {
  it.each<[string, () => void]>([
    ["scales per-100 g row to grams eaten", () => {
      const c = cf("Milk, whole", milk, 244);
      expect([c.name, c.qty, c.unit, c.macros]).toEqual(["Milk, whole", 244, "g", { kcal: 149, protein: 8, carbs: 11.4, fat: 7.8 }]);
    }],
    ["zeroes for no grams", () => expect(cf("Milk, whole", milk, 0).macros).toEqual(ZERO)],
    ["zeroes for negative grams", () => expect(cf("Milk, whole", milk, -100).macros).toEqual(ZERO)],
    ["uses calculated energy", () => expect(cf("X", { ...m, energy_kcal_calc: 165 }, 100).macros.kcal).toBe(165)],
    ["uses macros when no energy", () => expect(cf("X", m, 100).macros.kcal).toBe(165)],
    ["treats missing/null nutrient as zero", () => {
      const c = cf("Sparse", { protein: null, carbohydrate: 12 }, 100);
      expect([c.macros.protein, c.macros.fat, c.macros.carbs, Number.isFinite(c.macros.kcal)]).toEqual([0, 0, 12, true]);
    }],
    ["carries role 'free'", () => expect(cf("Milk, whole", milk, 244).role).toBe("free")],
    ["names unknowns of sparse row", () => expect([gaps(sparse), gaps(milk)]).toEqual([["kcal", "protein", "fat"], []])],
    ["refuses sparse row", () => expect(ccf("Sparse", sparse, 100)).toBeNull()],
    ["refuses measured energy with unknown macro", () => expect(ccf("Sparse", { ...sparse, energy_kcal: 120 }, 100)).toBeNull()],
    ["treats negative nutrient as unknown", () => {
      const row = { ...milk, fat_total: -3 };
      expect([gaps(row), ccf("B", row, 100), cf("B", row, 100).macros.fat]).toEqual([["fat"], null, 0]);
    }],
    ["keeps measured zero fat", () =>
      expect(ccf("Skim", { protein: 3.4, carbohydrate: 5, fat_total: 0 }, 100)?.macros)
        .toEqual({ kcal: 34, protein: 3.4, carbs: 5, fat: 0 })],
    ["matches lenient form for complete row", () => expect(ccf("Milk, whole", milk, 244)).toEqual(cf("Milk, whole", milk, 244))],
    ["preserves measured 0 kcal under trace macros", () => {
      const n = { protein: 0.2, carbohydrate: 3, fat_total: 0, energy_kcal: 0 };
      expect([ccf("S", n, 100)?.macros.kcal, cf("S", n, 100).macros.kcal]).toEqual([0, 0]);
    }],
    ["does not discard 0 kcal when macro unknown", () =>
      expect(gaps({ protein: null, carbohydrate: 12, fat_total: 1, energy_kcal: 0 })).toEqual(["protein"])],
    ["stays real zero for water", () =>
      expect(ccf("W", { protein: 0, carbohydrate: 0, fat_total: 0, energy_kcal: 0 }, 250)?.macros).toEqual(ZERO)],
    ["treats negative/NaN energy as missing for that field only", () => {
      const rows: [string, Record<string, number | null>, number][] = [
        ["M", { ...m, energy_kcal: 165, energy_kcal_calc: -1 }, 165], ["C", { ...m, energy_kcal: -40, energy_kcal_calc: 160 }, 160],
        ["A", { ...m, energy_kcal: -40 }, 165], ["N", { ...m, energy_kcal: NaN }, 165],
      ];
      for (const [name, row, kcal] of rows) expect(ccf(name, row, 100)?.macros.kcal).toBe(kcal);
      expect(gaps({ protein: 10, carbohydrate: 20, fat_total: null, energy_kcal: -40 })).toEqual(["kcal", "fat"]);
    }],
    ["falls to calc then Atwater when measured absent", () =>
      expect([cf("C", { ...m, energy_kcal_calc: 160 }, 100).macros.kcal, cf("A", { ...m, energy_kcal: null }, 100).macros.kcal])
        .toEqual([160, 165])],
    ["fence regex catches multi-line import", () =>
      expect([RE.test('import {\n  completeComponentFromCatalog,\n  componentFromCatalog,\n} from "x";'),
        RE.test('import { completeComponentFromCatalog } from "x";')]).toEqual([true, false])],
  ])("%s", (_, check) => check());
  it("restricts lenient import to preview/edit UI files", async () => {
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const { join, relative } = await import("node:path");
    const root = join(__dirname, "..", "..");
    const walk = (d: string): string[] => readdirSync(d).flatMap((n) => {
      const p = join(d, n);
      return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
    });
    expect(["app", "components", "lib"].flatMap((d) => walk(join(root, d)))
      .filter((p) => RE.test(readFileSync(p, "utf8"))).map((p) => relative(root, p)).sort())
      .toEqual(["components/CoachActionCard.tsx", "components/SlotCardDetail.tsx"]);
  });
});
