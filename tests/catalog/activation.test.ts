import { beforeEach, describe, expect, it } from "vitest";
import { hasBranch, psql, psqlExpectError, resetCatalogFixtures } from "./helpers";

const rev = (sid: string, ver: string, desc: string, hash: string) =>
  psql(`insert into catalog_food_revisions (description, catalog_food_id, catalog_version_id, quality_class, content_hash, is_active)
        select '${desc}', f.id, v.id, 'analytical', '${hash}', false from catalog_foods f, catalog_versions v
         where f.source_id = '${sid}' and v.version_label = '${ver}';`);
const activate = (...labels: string[]) => labels.forEach((l) => psql(`select catalog_activate_version('${l}');`));
const activeRev = (sid: string, expr: string) =>
  psql(`select ${expr} from catalog_food_revisions r join catalog_foods f on f.id = r.catalog_food_id
         where f.source_id = '${sid}' and r.is_active;`);
const activeVer = () => psql(`select version_label from catalog_versions where source = 'off' and is_active;`);

describe.skipIf(!hasBranch)("catalog_activate_version", () => {
  beforeEach(() => {
    resetCatalogFixtures("test-act-", "test-v");
    psql(`insert into catalog_versions (source, version_label) values ('off', 'test-v1'), ('off', 'test-v2');
          insert into catalog_foods (source, source_id) values ('off', 'test-act-1');`);
    rev("test-act-1", "test-v1", "Sirloin steak, broiled (v1)", "h-v1");
    rev("test-act-1", "test-v2", "Sirloin steak, broiled (v2)", "h-v2");
  });

  it("activates one revision, preserves food_refs, stamps valid_to, and supports rollback", () => {
    activate("test-v1");
    const foodId = psql(`select id from catalog_foods where source_id = 'test-act-1';`);
    psql(`insert into food_refs (kind, catalog_food_id) values ('catalog', ${foodId});`);
    activate("test-v2");
    expect([
      activeRev("test-act-1", "count(*)"), activeRev("test-act-1", "r.description"), activeVer(),
      psql(`select id from catalog_foods where source_id = 'test-act-1';`),
      psql(`select count(*) from food_refs where catalog_food_id = ${foodId};`),
      psql(`select count(*) from catalog_food_revisions r join catalog_foods f on f.id = r.catalog_food_id
             where f.source_id = 'test-act-1' and not r.is_active and r.valid_to is not null;`),
    ]).toEqual(["1", "Sirloin steak, broiled (v2)", "test-v2", foodId, "1", "1"]);
    activate("test-v1");
    expect([
      activeRev("test-act-1", "r.description"), activeRev("test-act-1", "r.valid_to is null"), activeVer(),
      psql(`select r.valid_to is not null from catalog_food_revisions r join catalog_foods f on f.id = r.catalog_food_id
             where f.source_id = 'test-act-1' and r.description = 'Sirloin steak, broiled (v2)';`),
    ]).toEqual(["Sirloin steak, broiled (v1)", "t", "test-v1", "t"]);
  });

  it("rejects missing/empty labels, retains omitted foods, and revokes authenticated execute", () => {
    psql(`insert into catalog_versions (source, version_label) values ('off', 'test-v3');
          insert into catalog_foods (source, source_id) values ('off', 'test-act-2');`);
    rev("test-act-2", "test-v1", "Oat bran, raw (v1 only)", "h-b-v1");
    activate("test-v1");
    expect(psqlExpectError(`select catalog_activate_version('test-missing');`)).toContain("no catalog_versions row for label");
    expect(psqlExpectError(`select catalog_activate_version('test-v3');`)).toContain("no catalog_food_revisions for label");
    expect([activeVer(), activeRev("test-act-1", "count(*)")]).toEqual(["test-v1", "1"]);
    activate("test-v2");
    expect([
      activeRev("test-act-2", "count(*)"), activeRev("test-act-2", "r.description"),
      activeRev("test-act-2", "r.valid_to is null"), activeRev("test-act-1", "r.description"),
    ]).toEqual(["1", "Oat bran, raw (v1 only)", "t", "Sirloin steak, broiled (v2)"]);
    expect(psqlExpectError(`set local role authenticated; select catalog_activate_version('test-v1');`))
      .toContain("permission denied for function catalog_activate_version");
  });
});
