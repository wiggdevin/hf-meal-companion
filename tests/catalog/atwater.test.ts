import { beforeAll, describe, expect, it } from "vitest";
import { hasBranch, psql, resetCatalogFixtures } from "./helpers";

function seed(sid: string, nutrients: Record<string, number | null>): string {
  psql(`
    insert into catalog_versions (source, version_label) values ('off', 'test-atwater') on conflict (source, version_label) do nothing;
    insert into catalog_foods (source, source_id) values ('off', '${sid}');
    insert into catalog_nutrients (code, name, unit, derivation) values
      ('protein','Protein','g','measured'), ('carbohydrate','Carbohydrate','g','measured'),
      ('fat_total','Total lipid (fat)','g','measured'), ('fiber_total','Fiber','g','measured'),
      ('energy_kcal','Energy','kcal','measured') on conflict (code) do nothing;
    insert into catalog_food_revisions (description, catalog_food_id, catalog_version_id, quality_class, content_hash)
    select '${sid}', f.id, v.id, 'analytical', 'h-${sid}' from catalog_foods f, catalog_versions v
     where f.source_id = '${sid}' and v.version_label = 'test-atwater';`);
  const id = psql(`select r.id from catalog_food_revisions r join catalog_foods f on f.id = r.catalog_food_id
                    where f.source_id = '${sid}';`);
  const vals = Object.entries(nutrients).map(([c, a]) => `(${id}, '${c}', ${a ?? "null"})`).join(",");
  psql(`insert into catalog_food_nutrients (food_revision_id, nutrient_code, amount_per_100g) values ${vals};`);
  return id;
}

describe.skipIf(!hasBranch)("catalog_atwater_kcal", () => {
  beforeAll(() => resetCatalogFixtures("test-atw-", "test-atwater"));

  it("computes Atwater kcal, handles missing fiber/macros, checks 10% mismatch, and revokes anon", () => {
    const full = seed("test-atw-complete", { protein: 20, carbohydrate: 10, fiber_total: 2, fat_total: 5 });
    const noFiber = seed("test-atw-nofiber", { protein: 20, carbohydrate: 10, fat_total: 5 });
    const incomplete = seed("test-atw-incomplete", { protein: 20, carbohydrate: 10, fat_total: null });
    expect([
      psql(`select kcal, complete from catalog_atwater_kcal(${full});`),
      psql(`select kcal from catalog_atwater_kcal(${noFiber});`),
      psql(`select complete from catalog_atwater_kcal(${incomplete});`),
    ]).toEqual(["157.0|t", "165.0", "f"]);
    const id = seed("test-atw-mismatch", { protein: 20, carbohydrate: 10, fiber_total: 2, fat_total: 5, energy_kcal: 300 });
    expect(psql(`select abs(n.amount_per_100g - a.kcal) / n.amount_per_100g > 0.10
                   from catalog_food_nutrients n, catalog_atwater_kcal(${id}) a
                  where n.food_revision_id = ${id} and n.nutrient_code = 'energy_kcal';`)).toBe("t");
    resetCatalogFixtures("test-atw-", "test-atwater");
    expect(psql(`select has_function_privilege('anon', 'catalog_atwater_kcal(bigint)', 'execute');`)).toBe("f");
  });
});
