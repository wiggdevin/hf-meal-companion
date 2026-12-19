// Phase 18 W5: diet_prefs_taste_valid storage contract vs phone parser, and _sync_upsert partial-patch guard.
import { describe, expect, it } from "vitest";
import { SENSORY_TAGS } from "@/lib/foods/universe/vocabulary";
import { parseTaste } from "@/lib/profile/taste";
import { settingsProfileFromRow, settingsProfileToRow, type ProfileDietPrefs } from "@/lib/sync/user-settings";
import { HAS_DB, runSql } from "../helpers/supabase";
import { migPair, readDown, readMig, rxLines, seq, sqlJson, tx } from "./_mig-b-helpers";

const COLUMNS = readMig("20261217090000_profile_cuisines_country.sql");
const [SYNC_UP, SYNC_DOWN] = migPair("20261217090200_profile_sync_cuisines_country.sql");
const MASCOT_DOWN = ["20270107090100_user_settings_companions_hidden_validate", "20270107090000_user_settings_companions_hidden",
  "20261225090010_user_settings_mascot_validate", "20261225090000_user_settings_mascot"]
  .map((n) => readDown(`${n}.down.sql`)).join("\n");
describe("the taste vocabulary (static)", () => {
  it("the SQL tag list equals SENSORY_TAGS", () => {
    const fn = COLUMNS.slice(COLUMNS.indexOf("create function public.diet_prefs_taste_valid"));
    const list = /in \(([^)]*'t:[^)]*)\)/.exec(fn)?.[1] ?? "";
    expect([...list.matchAll(/'t:([a-z_]+)'/g)].map((m) => m[1])).toEqual([...SENSORY_TAGS]);
  });
});
describe.skipIf(!HAS_DB)("the database's storage contract and the phone's taste rules", () => {
  const [fam, one] = [(n: number) => `f:${"a".repeat(n)}`, (k: string) => ({ dislikes: [k] })];
  const CORPUS: unknown[] = [{}, { dislikes: [] }, { dislikes: ["f:okra", "t:slimy"] },
    { dislikes: seq(50, (i) => `f:food ${i}`) }, { dislikes: seq(51, (i) => `f:food ${i}`) },
    { dislikes: ["f:okra", "f:okra"] }, { dislikes: ["t:slimy", "t:slimy"] }, one("t:nope"), one("t:"), one("T:slimy"),
    one(fam(0)), one(fam(1)), one(fam(80)), one(fam(81)), one("f:okra, raw"), one("f:Okra"), one("f:ÉCLAIR"),
    one("f:green  beans"), one("f:green\tbeans"), one("f: okra"), one("f:okra "), one("f:a\u0085b"), one("f:\ufeffokra"),
    one("f:okra\ufeff"), one("f:a\u00a0b"), one("f:👨‍👩‍👧 dinner"), one("f:a\u2028b"), one("f:a\u2029b"), one("f:éclair"),
    one("f:e\u0301clair"), one("f:eclair"), one("f:İstanbul simit"), one("f:i̇"), one("f:豆腐"), one("f:🍣 roll"),
    one(`f:${"🍣".repeat(80)}`), one(`f:${"🍣".repeat(81)}`), one("f:mac & cheese"), one("f:o'brien"), one("okra"),
    one(7 as unknown as string), { dislikes: [null] }, { dislikes: "f:okra" }, { dislikes: [], likes: [] },
    { likes: ["f:kale"] }, null, [], "taste"];
  const dbAccepts = (vals: unknown[]) => runSql(vals.map((t, i) => `select '${i}:' || public.diet_prefs_taste_valid(` +
    `jsonb_build_object('flags', '[]'::jsonb, 'taste', ${sqlJson(t)}));`).join("\n")).split("\n").map((l) => l.endsWith(":true"));
  it("(a) every taste the phone's write parser accepts, the database accepts", () => {
    const db = dbAccepts(CORPUS); expect(CORPUS.some((t) => parseTaste(t) !== null)).toBe(true);
    expect(CORPUS.filter((t, i) => parseTaste(t) !== null && !db[i])).toEqual([]);
  });
  it("(b) every taste the database accepts survives pull then push unchanged", () => {
    const accepted = CORPUS.filter((_, i) => dbAccepts(CORPUS)[i]); expect(accepted.length).toBeGreaterThan(20);
    for (const taste of accepted) {
      const pulled = settingsProfileFromRow({ diet_prefs: { flags: [], taste } as unknown as ProfileDietPrefs });
      expect(settingsProfileToRow(pulled).diet_prefs, JSON.stringify(taste)).toEqual({ flags: [], taste });
    }
  });
  it("the database is a storage contract only: non-canonical families pass, the rest of the shape does not", () =>
    expect(dbAccepts([one("f:Okra"), one("f:a\u0085b"), one("f:\ufeffokra"), one(fam(81)), one("t:nope"),
      { dislikes: ["f:okra", "f:okra"] }])).toEqual([true, true, true, false, false, false]));
  it("accepts a diet_prefs with no taste key, and any non-object diet_prefs is left to the object check", () =>
    expect(runSql("select public.diet_prefs_taste_valid('{\"flags\":[]}'::jsonb) " +
      "and public.diet_prefs_taste_valid(null) and public.diet_prefs_taste_valid('[]'::jsonb);")).toBe("t"));
});
describe.skipIf(!HAS_DB)("the _sync_upsert patch refuses a partly patched function", () => {
  const parts = [...SYNC_UP.matchAll(/\$a\$([\s\S]*?)\$a\$/g)].map((m) => m[1]);
  const unpatch = "do $t$ declare d text; begin " +
    "select pg_get_functiondef('public._sync_upsert(uuid,text,text,jsonb,integer)'::regprocedure) into d; " +
    `d := replace(d, $x$${parts[9]}$x$, $x$${parts[4]}$x$); if position('W5: a diet_prefs object' in d) > 0 then ` +
    "raise exception 'fixture did not unpatch'; end if; execute d; end $t$;";
  it("reads the five anchors and five replacements", () =>
    expect([parts.length, parts[9]]).toEqual([10, expect.stringContaining("W5: a diet_prefs object")]));
  it.each([
    ["up raises on four of five parts", SYNC_UP, /4 of 5 parts already patched/],
    ["down raises on four of five parts", SYNC_DOWN, /only 4 of 5 parts patched/],
  ])("%s", (_n, sql, err) => expect(() => tx(MASCOT_DOWN, unpatch, sql)).toThrow(err));
  it("up on the fully patched function is a no-op; down then up restores it byte for byte", () => {
    const def = "select md5(pg_get_functiondef('public._sync_upsert(uuid,text,text,jsonb,integer)'::regprocedure));";
    const out = rxLines(tx(MASCOT_DOWN, def, SYNC_UP, def, SYNC_DOWN, SYNC_DOWN, SYNC_UP, def), /^[0-9a-f]{32}$/);
    expect([out.length, new Set(out).size]).toEqual([3, 1]);
  });
});
