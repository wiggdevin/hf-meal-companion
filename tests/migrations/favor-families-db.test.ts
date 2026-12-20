/** Phase 18 D6 Favor on the migrated schema (20261215090000, W029 20261231110100; local-only). */
import "../tenancy/local-only";
import { afterAll, describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";
import { account, asUser, background, dropAccounts, evidence, rules, userFood } from "../helpers/world-db";
import { privSql } from "./_mig-a-helpers";

type Out = { status: string; favored?: string[]; written?: string[]; family?: string; rules_rev?: number };
const [P, Q] = ["public.", runSql];
const arr = (xs: string[], t: string) => `array[${xs.map((x) => `'${x}'`).join(",")}]::${t}[]`;
const sets = (u: string, fs: string[]) =>
  JSON.parse(Q(`select ${P}favor_family_sets('${u}',${arr(fs, "text")})`)) as { name: string; name_norm: string; ref_ids: string[] }[];
const favor = (u: string, key: string, fs: { name_norm: string; ref_ids: string[] }[], all: string[], r: number, e: number) =>
  JSON.parse(Q(`select ${P}favor_food_families('${u}','${key}','${JSON.stringify(fs)}'::jsonb,${arr(all, "uuid")},${r},${e})`)) as Out;
const fk = (u: string, refIds: string[], o: { key?: string; all?: string[]; r?: number; e?: number } = {}) =>
  favor(u, o.key ?? "kiwi", [{ name_norm: "kiwi", ref_ids: refIds }], o.all ?? refIds, o.r ?? rules(u), o.e ?? evidence());
const state = (u: string) => Q(`select coalesce(json_agg(row_to_json(m) order by m.name_norm),'[]') from ` +
  `(select name_norm,status,rev,favor_rev from ${P}food_membership_revisions where user_id='${u}') m`) +
  Q(`select coalesce(json_agg(row_to_json(p) order by p.food_ref_id),'[]') from ` +
    `(select food_ref_id,status,rev from ${P}user_food_prefs where user_id='${u}') p`);
const kiwi = (u: string) => { const [g1, g2] = [userFood(u, "Kiwi, gold"), userFood(u, "Kiwi, green")];
  return { set: sets(u, ["kiwi"])[0], ids: [g1.refId, g2.refId].sort() }; };

describe.skipIf(!HAS_DB)("favor_food_families on the migrated schema (Phase 18 D6)", () => {
  afterAll(dropAccounts);
  it("reads family sets, writes favor_rev once, rejects races/invalid sets, skips post-Favor backfill, service_role only", async () => {
    const [a, b] = [account(), account()];
    const { set, ids } = kiwi(a); userFood(b, "Kiwi, B canary");
    expect([set, sets(a, ["Kiwi, anything"])[0].ref_ids]).toEqual([{ name: "kiwi", name_norm: "kiwi", ref_ids: ids }, ids]);
    const r0 = rules(a);
    expect(fk(a, ids, { r: r0 })).toEqual({ status: "ok", favored: ["kiwi"], written: ["kiwi"] });
    expect(JSON.parse(Q(`select row_to_json(m) from (select status,rev,favor_rev from ${P}food_membership_revisions ` +
      `where user_id='${a}' and name_norm='kiwi') m`))).toEqual({ status: "eats", rev: 1, favor_rev: 1 });
    expect(Q(`select string_agg(status,',' order by food_ref_id) from ${P}user_food_prefs where user_id='${a}'`)).toBe("eats,eats");
    expect(r0 + 1).toBe(rules(a));
    const after = state(a); expect([fk(a, ids), state(a)]).toEqual([{ status: "ok", favored: ["kiwi"], written: [] }, after]);
    const mint = (name: string) => {
      const f = Q(`insert into ${P}user_foods (user_id,name,kind) values ('${a}','${name}','custom') returning id`).split("\n")[0];
      const ref = /[0-9a-f-]{36}/.exec(asUser(a, `select ${P}get_or_create_food_ref('${a}','user',null,'${f}')`))![0];
      return Q(`select coalesce((select status from ${P}user_food_prefs where user_id='${a}' and food_ref_id='${ref}'),'none')`);
    };
    expect([mint("Kiwi, baby"), favor(a, "kiwi", sets(a, ["kiwi"]), sets(a, ["kiwi"])[0].ref_ids, rules(a), evidence())])
      .toEqual(["none", { status: "ok", favored: ["kiwi"], written: ["kiwi"] }]);
    expect(Q(`select count(*) from ${P}user_food_prefs where user_id='${a}' and status='eats'`)).toBe("3");
    Q(`select ${P}set_food_membership('${a}','kiwi','eats',null,5)`); expect(mint("Kiwi, hardy")).toBe("eats");
    expect(() => asUser(a, `select ${P}favor_family_sets('${a}', array['kiwi']::text[])`)).toThrow();
    expect(() => asUser(a, `select ${P}favor_food_families('${a}','kiwi','[]'::jsonb,'{}'::uuid[],0,0)`)).toThrow();
    expect(Q(`select ${privSql("authenticated", "favor_food_families(uuid,text,jsonb,uuid[],bigint,bigint)", "execute")}`))
      .toBe("f");
    const c = account();
    const [{ ids: cIds }, cap, ev] = [kiwi(c), rules(c), evidence()];
    const rule = background(`begin; update ${P}constraint_profiles set avoid_allergens='{milk}',rev=rev+1 where user_id='${c}'; ` +
      "select pg_sleep(1); commit;");
    await new Promise((r) => setTimeout(r, 300));
    const c0 = state(c); const out = fk(c, cIds, { r: cap, e: ev });
    expect([(await rule).code, out, state(c)]).toEqual([0, { status: "rules_changed", rules_rev: cap + 1, evidence_rev: ev }, c0]);
    Q(`update ${P}constraint_profiles set notes='moved',rev=rev+1 where user_id='${c}'`);
    expect([fk(c, cIds, { r: cap + 1, e: ev }).status, state(c)]).toEqual(["rules_changed", c0]);
    const cRed = userFood(c, "Kiwi, red"); const all = [...cIds, cRed.refId].sort();
    expect([fk(c, cIds), fk(c, all, { all: cIds })])
      .toEqual([{ status: "set_changed", family: "kiwi" }, { status: "not_allowed", family: "kiwi" }]);
    Q(`insert into ${P}food_membership_revisions (user_id,name_norm,status,rev) values ('${c}','kiwis','avoid',1)`);
    expect(fk(c, all, { key: "kiwis" })).toEqual({ status: "avoid", family: "kiwis" });
    Q(`insert into ${P}user_food_prefs (user_id,food_ref_id,status) values ('${c}','${cRed.refId}','avoid')`);
    const av = state(c); expect([fk(c, all), state(c), c0 !== av]).toEqual([{ status: "avoid", family: "kiwi" }, av, true]);
    const d = account(); const [{ ids: dIds }, dFig] = [kiwi(d), userFood(d, "Fig, dried")]; const d0 = state(d);
    const plan = (kIds: string[]) => favor(d, "kiwi", [{ name_norm: "fig", ref_ids: [dFig.refId] }, { name_norm: "kiwi", ref_ids: kIds }],
      [dFig.refId, ...dIds], rules(d), evidence());
    expect([plan([dIds[0]]), state(d)]).toEqual([{ status: "set_changed", family: "kiwi" }, d0]);
    expect(plan(dIds)).toMatchObject({ status: "ok", favored: ["fig", "kiwi"] });
  });
});
