/** Phase 13 §9 R2 (slice 2): static checks on 20261118090000_allergen_evidence. */
import { describe, expect, it } from "vitest";
import { EVIDENCE_KEYS } from "@/lib/policy/allergens";
import { migPair, sqlCode } from "./_sql-read";

const [UP, DOWN] = migPair("20261118090000_allergen_evidence.sql").map(sqlCode);
const hasAll = (s: string, parts: string[]) => { for (const p of parts) expect(s).toContain(p); };
const matches = (s: string, res: RegExp[]) => { for (const r of res) expect(s).toMatch(r); };

describe("20261118090000_allergen_evidence", () => {
  it("guards rerun/missing cols, defines PK/level/completeness and owner/catalog RLS", () => {
    matches(UP, [/to_regclass\('public\.food_allergen_evidence'\) is not null/,
      /raise exception '20261118090000_allergen_evidence: already applied'/,
      /raise exception '20261118090000_allergen_evidence: allergen_tags columns are missing'/,
      /level in \('listed', 'not_listed', 'no_evidence'\)/,
      new RegExp("food_allergen_evidence_read on food_allergen_evidence for select to authenticated" +
        "\\s+using \\(user_id is null or user_id = \\(select auth\\.uid\\(\\)\\)\\)"),
      new RegExp("user_allergen_checks_rw on user_allergen_checks for all to authenticated" +
        "\\s+using \\(user_id = \\(select auth\\.uid\\(\\)\\)\\)" +
        " with check \\(user_id = \\(select auth\\.uid\\(\\)\\)\\)")]);
    expect(UP).not.toMatch(/grant (insert|update|delete)[^;]*food_allergen_evidence to authenticated/);
    hasAll(UP, ["primary key (food_key, allergen)", "label_complete boolean not null default false",
      "check (level <> 'not_listed' or label_complete)",
      "grant select on table food_allergen_evidence to authenticated;",
      "grant select, insert, delete on table user_allergen_checks to authenticated;",
      ...["food_allergen_evidence", "user_allergen_checks"].flatMap((t) =>
        [`alter table ${t} force row level security;`, `revoke all on table ${t} from public, anon, authenticated;`])]);
  });

  it("backfills legacy tags conservatively, maps species/aliases, enforces monotonic & real-key triggers", () => {
    matches(UP, [/then 'listed' else 'no_evidence' end/, /security definer set search_path = ''/,
      /from user_foods uf cross join _p13_allergen_key k\s+where uf\.deleted_at is null/,
      /where exists \(select 1 from catalog_ingredients ci where ci\.food_revision_id = r\.id\)/,
      /select case v_level when 'listed' then 2 when 'not_listed' then 1 else 0 end/,
      /if public\._p13_allergen_evidence_rank\(new\.level\) < public\._p13_allergen_evidence_rank\(old\.level\) then/,
      /select 1 from public\.catalog_food_revisions where id = v_catalog_id/,
      /select 1 from public\.user_foods\s+where id = v_user_food_id and rev = v_rev and user_id = new\.user_id/]);
    expect(UP).not.toMatch(/'not_listed',\s*(true|false),\s*'legacy'/);
    expect(UP).not.toContain("k.allergen = 'gluten' and lower(btrim(t)) = 'wheat'");
    expect(UP).not.toMatch(/create trigger \w+\s+before (insert|update) on user_allergen_checks[\s\S]*monotonic/);
    for (const c of ["k.allergen = 'wheat' and lower(btrim(t)) = 'gluten'",
      "k.allergen = 'crustacean' and lower(btrim(t)) in", "k.allergen = 'gluten' and lower(btrim(t)) in"]) {
      expect(UP.split(c).length - 1).toBe(2);
    }
    for (const w of ["clam", "mussel", "oyster", "scallop", "squid", "octopus"]) expect(UP).not.toContain(`'${w}'`);
    hasAll(UP, ["new.level := old.level;", "new.label_complete := old.label_complete;",
      "create trigger food_allergen_evidence_monotonic\n  before update on food_allergen_evidence",
      "create trigger user_allergen_checks_validate_food_key\n  before insert or update on user_allergen_checks",
      ...[["barley", "gluten"], ["rye", "gluten"], ["tree nut", "tree-nut"], ["tree_nut", "tree-nut"],
        ["crustacean shellfish", "crustacean"]].map(([k, v]) => `('${k}', '${v}')`),
      ...["almond", "almonds", "cashew", "cashews", "walnut", "walnuts", "pecan", "pecans", "pistachio", "pistachios",
        "hazelnut", "hazelnuts", "filbert", "filberts", "macadamia", "macadamias", "macadamia-nuts", "brazil-nut",
        "brazil-nuts", "pine-nut", "pine-nuts"].map((s) => `('${s}', 'tree-nut')`)]);
    for (const s of ["spelt", "kamut", "triticale", "einkorn", "farro"]) {
      expect(UP).toContain(`('${s}', 'wheat')`);
      expect(UP.match(new RegExp(`'${s}'`, "g"))?.length).toBe(3);
    }
    expect([...UP.matchAll(/\('([a-z-]+)'\)[,;]/g)].map((m) => m[1]).sort()).toEqual([...EVIDENCE_KEYS].sort());
    hasAll(DOWN, ["drop function if exists public._p13_monotonic_allergen_evidence();",
      "drop function if exists public._p13_allergen_evidence_rank(text);",
      "drop function if exists public._validate_allergen_check_food_key();",
      ...["user_allergen_checks", "food_allergen_evidence", "_p13_allergen_alias", "_p13_allergen_key"]
        .map((t) => `drop table if exists ${t};`)]);
  });
});
