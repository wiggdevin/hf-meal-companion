/** UI makeover W3: `user_settings.companions_hidden` (writes rolled back). */
import { describe, expect, it } from "vitest";
import { settingsProfileFromRow, settingsProfileToRow } from "@/lib/sync/user-settings";
import { HAS_DB, runSql } from "../helpers/supabase";
import { migPair, sqlCode } from "./_sql-read";
import { hasAll } from "./_mig-a-helpers";

const [UP0, DOWN0] = migPair("20270107090000_user_settings_companions_hidden.sql");
const [UP1, DOWN1] = migPair("20270107090100_user_settings_companions_hidden_validate.sql");
const DEF = "pg_get_functiondef('public._sync_upsert(uuid,text,text,jsonb,integer)'::regprocedure)";

describe("companions_hidden migrations (static) and phone side", () => {
  it("are live-safe, service_role only on _sync_upsert, with guarded downs and safe client mapping", () => {
    for (const u of [UP0, UP1]) expect(u).toContain("set local lock_timeout = '3s';");
    const c0 = sqlCode(UP0);
    hasAll(c0, ["add column companions_hidden text[] not null default '{}';",
      "revoke execute on function public._sync_upsert(uuid, text, text, jsonb, integer)\n  from public, anon, authenticated;"]);
    expect(c0).toMatch(/check \(public\.companions_hidden_valid\(companions_hidden\)\) not valid;/);
    expect(c0).not.toMatch(/\bvalidate constraint\b|\bupdate public\.user_settings\b/);
    expect(c0).not.toMatch(/grant execute[^;]*_sync_upsert[^;]*(authenticated|anon)/);
    expect(sqlCode(UP1)).toContain("validate constraint user_settings_companions_hidden_check;");
    for (const d of [DOWN0, DOWN1]) expect(d.length).toBeGreaterThan(0);
    expect(DOWN0).toContain("app.allow_down_data_loss");
    expect(settingsProfileFromRow({ companions_hidden: ["blueberry", "dragon", "blueberry", "sprout"] }).companionsHidden)
      .toEqual(["blueberry", "dragon", "sprout"]);
    expect(settingsProfileFromRow({}).companionsHidden).toBeUndefined();
    for (const r of [{}, { companionsHidden: [] }, { companionsHidden: ["peapod"] }]) {
      expect(settingsProfileToRow(r as never)).not.toHaveProperty("companions_hidden");
    }
    const [wide, long] = ["🌱".repeat(21), "🌱".repeat(41)];
    expect(settingsProfileFromRow({ companions_hidden: [wide, long] }).companionsHidden).toEqual([wide]);
  });
});
describe.skipIf(!HAS_DB)("companions_hidden on the database (rolled back)", () => {
  const owner = "00000000-0000-4000-8000-0000000c0a01";
  const seed = ["begin;", `insert into auth.users (id,email) values ('${owner}','w3-companions@meal-companion.test');`];
  const sync = (p: unknown, rev: number, kw = "select") =>
    `${kw} _sync_upsert('${owner}','user_settings','settings','${JSON.stringify(p)}'::jsonb,${rev});`;
  const st = (l: string) => `select '${l}:' || array_to_string(companions_hidden,',') ` +
    `from public.user_settings where user_id='${owner}';`;
  const ref = (l: string, p: unknown) => `do $t$ begin ${sync(p, 4, "perform")} raise notice 'unexpected'; exception ` +
    `when others then perform set_config('test.${l}',sqlerrm,true); end $t$; select '${l}:' || current_setting('test.${l}',true);`;
  it("syncs with cuisines rule, blocks down with data, and round-trips idempotently", () => {
    const out = runSql([...seed, sync({ meals_per_day: 3 }, 1), st("insert_default"),
      sync({ companions_hidden: ["sprout", "blueberry"] }, 2), st("set"), sync({ meals_per_day: 4 }, 3), st("omitted_keeps"),
      ref("null", { companions_hidden: null }), ref("ninth", { companions_hidden: Array.from({ length: 9 }, (_, i) => `k${i}`) }),
      ref("long", { companions_hidden: ["x".repeat(41)] }), ref("empty", { companions_hidden: [""] }),
      st("after_refusals"), sync({ companions_hidden: [] }, 4), st("cleared"), "rollback;"].join("\n")).split("\n");
    hasAll(out.join("\n"), ["insert_default:", "set:sprout,blueberry", "omitted_keeps:sprout,blueberry",
      "after_refusals:sprout,blueberry", "cleared:"]);
    expect(out.find((l) => l.startsWith("null:"))).toMatch(/companions_hidden_null/);
    for (const l of ["ninth", "long", "empty"]) {
      expect(out.find((x) => x.startsWith(`${l}:`))).toMatch(/user_settings_companions_hidden_check/);
    }
    expect(() => runSql([...seed, `insert into public.user_settings (user_id,first_opened_at,companions_hidden) ` +
      `values ('${owner}',now(),'{sprout}');`, DOWN1, DOWN0, "rollback;"].join("\n"))).toThrow(/accounts have hidden a companion/);
    const rt = runSql([...seed, "set local app.allow_down_data_loss='on';", `select set_config('test.pre_def',${DEF}::text,true);`,
      DOWN1, DOWN0, "select 'dropped:' || not exists (select 1 from information_schema.columns where table_name='user_settings' " +
        "and column_name='companions_hidden');", `select 'sync_clean:' || (position('companions_hidden' in ${DEF})=0);`,
      `select 'mascot_kept:' || (position('mascot = coalesce' in ${DEF})>0);`, UP0, UP1,
      `select 'roundtrip:' || (${DEF}::text=current_setting('test.pre_def'));`, UP0.slice(UP0.indexOf("do $migration$")),
      `select 'idempotent:' || (${DEF}::text=current_setting('test.pre_def'));`, "rollback;"].join("\n")).split("\n");
    expect(rt.filter((l) => /^[a-z_]+:(true|false)$/.test(l)))
      .toEqual(["dropped:true", "sync_clean:true", "mascot_kept:true", "roundtrip:true", "idempotent:true"]);
  });
});
