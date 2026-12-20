/** W059: 20261231190200 `catalog_search` finds scanned barcode versions (local-only). */
import "../tenancy/local-only";
import { randomInt } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";
import { account, asUser, dropAccounts } from "../helpers/world-db";
import { migPair } from "./_sql-read";
import { hasAll, sqlNum } from "./_mig-a-helpers";

const [UP, DOWN] = migPair("20261231190200_catalog_search_barcode_versions.sql");
const [P, Q, N] = ["public.", runSql, sqlNum];
const SCORE = "round(0.35 * f_lexical + 0.20 * f_trigram + 0.15 * f_brand + 0.10 * f_prep " +
  "+ 0.10 * f_prior + 0.05 * f_quality + 0.05 * f_eats, 6) as score";
const flat = (s: string) => s.replace(/\s+/g, " ");
const word = () => Array.from({ length: 10 }, () => String.fromCharCode(97 + randomInt(26))).join("");
const gtin = () => `98${String(randomInt(1e6)).padStart(6, "0")}${String(randomInt(1e6)).padStart(6, "0")}`;
const [foods, versions]: [string[], string[]] = [[], []];
const scan = (u: string, src: "off" | "fdc_branded", code: string, name: string) => {
  const d = JSON.stringify({ description: name, brand: "Wfiftynine Foods", per100g: { energy_kcal: 120 }, policyCategories: [] });
  const id = String((JSON.parse(Q(`select ${P}catalog_write_provider_revision('${u}','${src}','${code}','${d}'::jsonb)`)) as
    { catalog_food_id: number }).catalog_food_id); foods.push(id); return id;
};
const hits = (u: string, q: string) => (asUser(u, `select coalesce(string_agg(catalog_food_id || ':' || revision_id || ':' || ` +
  `source,',' order by score desc,revision_id),'') from ${P}catalog_search('${q}',null,null,25)`)
  .split("\n").filter((l) => /^\d|^$/.test(l)).at(-1) ?? "").split(",");
const addVer = (src: string) => { const id = Q(`insert into ${P}catalog_versions (source,version_label,is_active) ` +
  `values ('${src}','test-w059-${word()}',false) returning id`).split("\n")[0]; versions.push(id); return id; };

describe("20261231190200 catalog_search barcode versions (static)", () => {
  it("widens only the version join and down restores active-only, keeping score", () => {
    hasAll(flat(UP), [`join ${P}catalog_versions v on v.id = r.catalog_version_id ` +
      "and (v.is_active or v.source in ('off', 'fdc_branded'))", SCORE, "where r.is_active", "set local lock_timeout = '3s'"]);
    hasAll(flat(DOWN), [`join ${P}catalog_versions v on v.id = r.catalog_version_id and v.is_active`, SCORE]);
    expect(flat(DOWN)).not.toContain("v.source in");
  });
});
describe.skipIf(!HAS_DB)("catalog_search finds scanned foods (W059)", () => {
  afterAll(() => {
    if (foods.length) {
      const [ids, rv] = [[...new Set(foods)].join(","), (c: string) => `delete from ${P}${c} where`];
      const sub = `(select id from ${P}catalog_food_revisions where catalog_food_id in (${ids}))`;
      Q([`${rv("food_refs")} catalog_food_id in (${ids})`, `${rv("catalog_barcodes")} catalog_food_id in (${ids})`,
        ...["catalog_ingredients", "catalog_portions", "catalog_food_nutrients"].map((t) => `${rv(t)} food_revision_id in ${sub}`),
        `${rv("catalog_food_revisions")} catalog_food_id in (${ids})`, `${rv("catalog_foods")} id in (${ids})`].join(";"));
    }
    if (versions.length) Q(`delete from ${P}catalog_versions where id in (${versions.join(",")})`);
    dropAccounts();
  });
  it("finds off/fdc_branded scans, handles same/later-day rescans, and hides inactive non-barcode versions", () => {
    for (const [src, pfx] of [["off", "Quill"], ["fdc_branded", "Branded"]] as const) {
      const [a, nm] = [account(), `${pfx} ${word()}`]; const [id, got] = [scan(a, src, gtin(), nm), hits(a, nm)];
      expect(got[0]).toMatch(new RegExp(`^${id}:\\d+:${src}$`)); expect(got.filter((h) => h.startsWith(`${id}:`))).toHaveLength(1);
    }
    const [a, nm, code] = [account(), `Rescan ${word()}`, gtin()]; const id = scan(a, "off", code, nm);
    expect([scan(a, "off", code, nm), N(`select count(*) from ${P}catalog_foods where source='off' and source_id='${code}'`),
      N(`select count(*) from ${P}catalog_food_revisions where catalog_food_id=${id} and is_active`),
      hits(a, nm).filter((h) => h.startsWith(`${id}:`)).length]).toEqual([id, 1, 1, 1]);
    const [b, nm2, code2] = [account(), `Later ${word()}`, gtin()]; const id2 = scan(b, "off", code2, nm2);
    Q(`update ${P}catalog_food_revisions set catalog_version_id=${addVer("off")} where catalog_food_id=${id2}`);
    scan(b, "off", code2, `${nm2} new`);
    const act = Q(`select id from ${P}catalog_food_revisions where catalog_food_id=${id2} and is_active`);
    expect([act.split("\n").length, N(`select count(*) from ${P}catalog_food_revisions where catalog_food_id=${id2}`)]).toEqual([1, 2]);
    expect(hits(b, nm2).filter((h) => h.startsWith(`${id2}:`))).toEqual([`${id2}:${act}:off`]);
    const [c, nm3, ver] = [account(), `Staged ${word()}`, addVer("fdc_sr_legacy")];
    const food = Q(`insert into ${P}catalog_foods (source,source_id) ` +
      `values ('fdc_sr_legacy','test-w059-${word()}') returning id`).split("\n")[0]; foods.push(food);
    Q(`insert into ${P}catalog_food_revisions (catalog_food_id,catalog_version_id,description,quality_class,quality_flags,` +
      `search_doc,content_hash,is_active) values (${food},${ver},'${nm3}','analytical','{}',` +
      `${P}catalog_search_doc('${nm3}',null,null),'w059',true)`);
    expect(hits(c, nm3).filter((h) => h.startsWith(`${food}:`))).toHaveLength(0);
  });
});
