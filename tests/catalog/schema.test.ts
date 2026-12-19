import { describe, expect, it } from "vitest";
import { hasBranch, psql, psqlExpectError, resetCatalogFixtures } from "./helpers";

describe.skipIf(!hasBranch)("catalog schema", () => {
  it("provides immutable accent-folding search_doc, checks prep_state, and keeps required indexes", () => {
    expect(psql(`select provolatile from pg_proc where proname = 'catalog_search_doc' and pronamespace = 'public'::regnamespace;`))
      .toBe("i");
    resetCatalogFixtures("test-schema", "test-schema");
    psql(`insert into catalog_versions (source, version_label) values ('off', 'test-schema');
      insert into catalog_foods (source, source_id) values ('off', 'test-schema-1'), ('off', 'test-schema-2');
      insert into catalog_food_revisions (description, brand, category, catalog_food_id, catalog_version_id, quality_class, content_hash)
      select 'Chicken thigh, roasted', 'Bell and Evans', 'Poultry Products', f.id, v.id, 'analytical', 'h1'
        from catalog_foods f, catalog_versions v where f.source_id = 'test-schema-1' and v.version_label = 'test-schema';
      update catalog_food_revisions set search_doc = catalog_search_doc(description, brand, category) where content_hash = 'h1';`);
    const doc = psql(`select search_doc::text from catalog_food_revisions where content_hash = 'h1';`);
    const folded = psql(`select catalog_search_doc('Crème fraîche', null, null)::text;`);
    for (const term of ["chicken", "evan", "poultri"]) expect(doc).toContain(term);
    for (const term of ["creme", "fraich"]) expect(folded).toContain(term);
    const revSql = (h: string, st: string) =>
      `insert into catalog_food_revisions (description, catalog_food_id, catalog_version_id, quality_class, content_hash, prep_state)
       select 'Salmon', f.id, v.id, 'analytical', '${h}', '${st}' from catalog_foods f, catalog_versions v
        where f.source_id = 'test-schema-2' and v.version_label = 'test-schema';`;
    psqlExpectError(revSql("h2", "canned"));
    psql(revSql("h3", "baked"));
    resetCatalogFixtures("test-schema", "test-schema");
    const names = psql(`select indexname from pg_indexes where schemaname = 'public' and tablename like 'catalog\\_%' order by 1;`);
    for (const idx of [
      "catalog_food_revisions_fts", "catalog_food_revisions_one_active", "catalog_food_revisions_trgm",
      "catalog_food_revisions_trgm_brand", "catalog_versions_one_active_per_source",
    ]) expect(names).toContain(idx);
    expect(psql(`select count(*) from pg_namespace where nspname = 'catalog_staging';`)).toBe("1");
  });
});
