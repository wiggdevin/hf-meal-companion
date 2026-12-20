import { describe, expect, it } from "vitest";
import { hasBranch, psql, psqlExpectError } from "@/tests/catalog/helpers";
import { GTIN } from "./_helpers";

const DRAFT = JSON.stringify({
  description: "Apple & blueberry pouch", brand: "Ella''s Kitchen", qualityClass: "crowd",
  per100g: { energy_kcal: 60, protein: 0.4, carbohydrate: 13.5, fat_total: 0.2, iron: null },
  portions: [{ description: "1 pouch (90 g)", gramWeight: 90 }],
  ingredients: [{ seq: 1, name: "Apple juice concentrate", allergenTags: ["apple"] }],
  ingredientsText: "Apple juice concentrate, blueberry puree", qualityFlags: ["energy_mismatch"],
  sourceId: GTIN, publishedAt: "2026-09-19T12:00:00Z",
});
const writeSql = (uid: string, source = "off", gtin = GTIN, draft = DRAFT) =>
  `select catalog_write_provider_revision('${uid}'::uuid, '${source}', '${gtin}', '${draft}'::jsonb);`;
const clean = () => psql(`
  create temporary table fixture_barcode_versions as select distinct catalog_version_id as id from catalog_food_revisions
    where catalog_food_id in (select id from catalog_foods where source = 'off' and source_id = '${GTIN}');
  delete from catalog_barcode_lookups where gtin14 = '${GTIN}';
  delete from food_refs where catalog_food_id in (select id from catalog_foods where source_id = '${GTIN}');
  delete from catalog_barcodes where gtin14 = '${GTIN}';
  delete from catalog_food_revisions where catalog_food_id in (select id from catalog_foods where source_id = '${GTIN}');
  delete from catalog_foods where source_id = '${GTIN}';
  delete from catalog_versions where id in (select id from fixture_barcode_versions)
    and not exists (select 1 from catalog_food_revisions r where r.catalog_version_id = catalog_versions.id);`);

describe.skipIf(!hasBranch)("phase 3 barcode cache", () => {
  it("enforces schema constraints, RLS, and read-only authenticated access", () => {
    expect([
      psql(`select count(*) from information_schema.columns where table_name = 'catalog_barcode_lookups';`),
      psql(`select relrowsecurity from pg_class where relname = 'catalog_barcode_lookups';`),
      psql(`select indexname from pg_indexes where tablename = 'catalog_barcode_lookups' and indexname like '%stale';`),
    ]).toEqual(["7", "t", "catalog_barcode_lookups_stale"]);
    expect(psqlExpectError(`insert into catalog_barcode_lookups (gtin14, status) values ('0400638133393x', 'miss');`))
      .toContain("violates check constraint");
    expect(psql(`set local role authenticated; select count(*) from catalog_barcode_lookups;`)).toContain("SET");
    for (const [sql, tbl] of [
      [`insert into catalog_barcode_lookups (gtin14, status) values ('${GTIN}', 'miss');`, "catalog_barcode_lookups"],
      [`insert into catalog_barcodes (gtin14, catalog_food_id, source) values ('${GTIN}', 1, 'off');`, "catalog_barcodes"],
    ]) expect(psqlExpectError(`set local role authenticated; ${sql}`)).toContain(`permission denied for table ${tbl}`);
  });

  it("writes atomically, rolls back bad children, and refuses bad args or authenticated calls", () => {
    clean();
    const uid = psql(`select id from auth.users order by created_at limit 1;`);
    expect(psql(writeSql(uid))).toContain('"version_label"');
    expect([
      `select count(*) from catalog_foods where source = 'off' and source_id = '${GTIN}';`,
      `select count(*) from catalog_food_revisions r join catalog_foods f on f.id = r.catalog_food_id
         where f.source_id = '${GTIN}' and r.is_active;`,
      `select count(*) from catalog_barcodes where gtin14 = '${GTIN}';`,
      `select count(*) from catalog_portions p join catalog_food_revisions r on r.id = p.food_revision_id
         join catalog_foods f on f.id = r.catalog_food_id where f.source_id = '${GTIN}' and p.is_default;`,
      `select count(*) from food_refs fr join catalog_foods f on f.id = fr.catalog_food_id where f.source_id = '${GTIN}';`,
      `select count(*) from catalog_versions where is_active and source = 'off';`,
    ].map(psql)).toEqual(["1", "1", "1", "1", "1", "0"]);
    clean();
    psqlExpectError(writeSql(uid, "off", GTIN, DRAFT.replace('"gramWeight":90', '"gramWeight":"not-a-number"')));
    expect(psql(`select count(*) from catalog_foods where source_id = '${GTIN}';`)).toBe("0");
    expect(psqlExpectError(writeSql(uid, "off", "abc"))).toContain("bad_gtin");
    expect(psqlExpectError(writeSql(uid, "oops"))).toContain("bad_source");
    expect(psqlExpectError(`set local role authenticated; ${writeSql(uid)}`))
      .toContain("permission denied for function catalog_write_provider_revision");
    clean();
  });
});
