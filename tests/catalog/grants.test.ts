import { describe, expect, it } from "vitest";
import { hasBranch, psql, psqlExpectError, resetCatalogFixtures } from "./helpers";

const TABLES = [
  "catalog_versions", "catalog_foods", "catalog_food_revisions", "catalog_nutrients",
  "catalog_food_nutrients", "catalog_barcodes", "catalog_portions", "catalog_ingredients",
  "catalog_dri", "catalog_synonyms", "catalog_barcode_lookups", "catalog_food_inputs",
];
describe.skipIf(!hasBranch)("catalog grants", () => {
  it("enforces RLS select-only policies and revokes writes and anon access", () => {
    const list = TABLES.map((t) => `'${t}'`).join(",");
    expect([
      psql(`select coalesce(string_agg(relname, ','), '') from pg_class where relname = any (array[${list}]) and not relrowsecurity;`),
      psql(`select count(*) from pg_policies where schemaname = 'public' and tablename like 'catalog\\_%' and cmd = 'SELECT';`),
      psql(`select count(*) from pg_policies where schemaname = 'public' and tablename like 'catalog\\_%' and cmd <> 'SELECT';`),
    ]).toEqual(["", String(TABLES.length), "0"]);
    resetCatalogFixtures("test-grants", "test-grants");
    psql(`insert into catalog_versions (source, version_label) values ('off', 'test-grants');`);
    expect(psql(`set local role authenticated; select count(*) from catalog_versions where version_label = 'test-grants';`))
      .toBe("SET\n1");
    for (const [role, sql, tbl] of [
      ["authenticated", "insert into catalog_foods (source, source_id) values ('off', 'test-grants-write');", "catalog_foods"],
      ["authenticated", "update catalog_versions set is_active = true where version_label = 'test-grants';", "catalog_versions"],
      ["authenticated", "delete from catalog_versions where version_label = 'test-grants';", "catalog_versions"],
      ["anon", "select count(*) from catalog_foods;", "catalog_foods"],
    ]) expect(psqlExpectError(`set local role ${role}; ${sql}`)).toContain(`permission denied for table ${tbl}`);
    resetCatalogFixtures("test-grants", "test-grants");
  });
});
