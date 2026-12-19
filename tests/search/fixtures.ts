import { execFileSync } from "node:child_process";

const DB_URL = process.env.SUPABASE_TEST_DB_URL ?? "";
export const HAS_DB = DB_URL.length > 0;
export const sql = (statement: string): string =>
  execFileSync("psql", [DB_URL, "-v", "ON_ERROR_STOP=1", "-At", "-c", statement], { encoding: "utf8" }).trim();
export const exec = (statements: string): void => {
  execFileSync("psql", [DB_URL, "-v", "ON_ERROR_STOP=1", "-q", "-c", statements], { encoding: "utf8" });
};
export const fixtureVersion = (tag: string): string => `test-catalog-${tag}`;
export const fixtureToken = (tag: string): string => `zq${tag}`;
export const fixtureRevisionIds = (tag: string): Set<number> => new Set(
  sql(`select r.id from catalog_food_revisions r join catalog_versions v on v.id = r.catalog_version_id
    where v.version_label = '${fixtureVersion(tag)}'`).split("\n").filter(Boolean).map(Number));

// Source "off" avoids colliding with active fdc_* catalog_versions rows on loaded branches.
export function seedCatalogFixture(tag: string): void {
  const [v, t] = [fixtureVersion(tag), fixtureToken(tag)];
  exec(`insert into catalog_versions (source, version_label, row_counts, is_active)
      values ('off', '${v}', '{"revisions":10}'::jsonb, true) on conflict (source, version_label) do update set is_active = true;
    insert into catalog_foods (source, source_id) select 'off', 'test-${tag}-' || g from generate_series(1, 10) g
      on conflict (source, source_id) do nothing;
    insert into catalog_food_revisions (catalog_food_id, catalog_version_id, description, brand, category,
      prep_state, quality_class, quality_flags, search_doc, content_hash, is_active)
    select cf.id, (select id from catalog_versions where version_label = '${v}'), d.description, d.brand, 'Test Foods ${t}',
      d.prep_state, d.quality_class, d.flags, catalog_search_doc(d.description, d.brand, 'Test Foods ${t}'),
      'hash-${tag}-' || d.n, true
    from (values (1,'Chicken, breast, meat only, roasted',null,'roasted','analytical','{}'::text[]),
      (2,'Chicken, thigh, meat only, roasted',null,'roasted','analytical','{}'::text[]),
      (3,'Chicken, breast, meat and skin, fried',null,'fried','survey','{}'::text[]),
      (4,'Rice, white, long-grain, cooked',null,'cooked','analytical','{}'::text[]),
      (5,'Rice, white, long-grain, raw',null,'raw','survey','{}'::text[]),
      (6,'Sweet potato, cooked, baked in skin',null,'baked','analytical','{}'::text[]),
      (7,'Olive oil, extra virgin','Kirkland',null,'label','{}'::text[]),
      (8,'Olive oil, salad or cooking',null,null,'analytical','{}'::text[]),
      (9,'Avocado, raw, California',null,'raw','analytical','{energy_mismatch}'::text[]),
      (10,'Avocado spread, homemade',null,null,'crowd','{energy_mismatch}'::text[])
    ) as d(n, description, brand, prep_state, quality_class, flags)
    join catalog_foods cf on cf.source = 'off' and cf.source_id = 'test-${tag}-' || d.n
    on conflict (catalog_food_id, catalog_version_id) do nothing;`);
}
export const dropCatalogFixture = (tag: string): void => {
  const v = fixtureVersion(tag);
  exec(`delete from catalog_food_revisions r using catalog_versions v where v.id = r.catalog_version_id and v.version_label = '${v}';
    delete from catalog_foods where source = 'off' and source_id like 'test-${tag}-%';
    delete from catalog_versions where version_label = '${v}';`);
};
