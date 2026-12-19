/** Phase 18 W2b: admission-input version clocks on the migrated schema (local-only). */
import "../tenancy/local-only";
import { afterAll, describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";
import { account, asUser, background, catalogRevision, dropAccounts, evidence, moves, rules, step, userFood }
  from "../helpers/world-db";

const P = "public.";
const Q = runSql;
const crud = (t: string, cols: string, vals: string, set: string, w: string): [string, ...string[]] => [
  t, `insert into ${P}${t} (${cols}) values (${vals})`, `update ${P}${t} set ${set} where ${w}`, `delete from ${P}${t} where ${w}`];

describe.skipIf(!HAS_DB)("admission-input versions on the migrated schema (W2b acceptance 9)", () => {
  afterAll(dropAccounts);
  it("each rule input moves rulesVersion by exactly 1", () => {
    const a = account();
    const ops: [boolean, string][] = [
      [true, `update ${P}constraint_profiles set avoid_allergens='{peanut}',rev=rev+1 where user_id='${a}'`],
      [true, `select ${P}set_food_membership('${a}','chicken','avoid',null,1)`],
      [true, `select ${P}set_food_membership('${a}','chicken',null,null,2)`],
      [false, `update ${P}user_settings set diet_prefs=jsonb_set(diet_prefs,'{flags}','["vegetarian"]') where user_id='${a}'`],
      [true, `insert into ${P}user_dietary_profiles (user_id,profile_id,source,confirmed_at) ` +
        `values ('${a}','vegetarian','user_stated',now())`],
      [false, `insert into ${P}food_world_condition_confirmations (user_id,condition_key,choice) values ('${a}','celiac','no_limit')`],
      [false, `update ${P}user_settings set food_world='open' where user_id='${a}'`],
      [false, `update ${P}user_settings set food_world='closed' where user_id='${a}'`]];
    for (const [asA, sql] of ops) expect(moves(a, () => (asA ? asUser(a, sql) : Q(sql)))).toBe(1);
  });
  it("an Avoid mark's food_ref_id swap and a family mark's name_norm change each move it by 1 (Sol r2)", () => {
    const a = account();
    const [rice, chicken] = [userFood(a, "Rice, brown"), userFood(a, "Chicken breast")];
    Q(`insert into ${P}user_food_prefs (user_id,food_ref_id,status) values ('${a}','${rice.refId}','avoid'); ` +
      `insert into ${P}food_membership_revisions (user_id,name_norm,status,rev) values ('${a}','rice','avoid',1)`);
    expect(moves(a, () => Q(`update ${P}user_food_prefs set food_ref_id='${chicken.refId}' ` +
      `where user_id='${a}' and food_ref_id='${rice.refId}'`))).toBe(1);
    expect(moves(a, () => Q(`update ${P}food_membership_revisions set name_norm='chicken' ` +
      `where user_id='${a}' and name_norm='rice'`))).toBe(1);
  });
  it("every account inventory table moves it on insert, update and delete", () => {
    const [a, rev] = [account(), catalogRevision()];
    const food = userFood(a, "W2b oats");
    const u = `user_id='${a}'`;
    const cases: [string, ...string[]][] = [
      crud("user_foods", "user_id,name,kind", `'${a}','W2b extra','custom'`, "per_100g='{\"protein\":1}'", `${u} and name='W2b extra'`),
      crud("user_food_prefs", "user_id,food_ref_id,status", `'${a}','${food.refId}','eats'`, "note='W2b'", u),
      crud("food_membership_revisions", "user_id,name_norm,status,rev", `'${a}','oats','eats',1`, "note='W2b'", u),
      crud("user_dietary_profiles", "user_id,profile_id,source,confirmed_at", `'${a}','vegan','user_stated',now()`, "notes='W2b'", u),
      crud("food_world_condition_confirmations", "user_id,condition_key,choice", `'${a}','gout','no_limit'`, "choice='pack'", u),
      crud("user_allergen_checks", "user_id,food_key,allergen", `'${a}','catalog_revision:${rev.id}','peanut'`, "checked_at=now()", u),
      ["constraint_profiles", `delete from ${P}constraint_profiles where ${u}`,
        `insert into ${P}constraint_profiles (user_id,avoid_allergens,banned_categories) values ('${a}','{}','{}')`,
        `update ${P}constraint_profiles set notes='W2b' where ${u}`],
      ["user_settings", `update ${P}user_settings set meals_per_day=5 where ${u}`,
        `update ${P}user_settings set diet_prefs=jsonb_set(diet_prefs,'{water}','{"unit":"ml"}') where ${u}`,
        `delete from ${P}user_settings where ${u}`]];
    for (const [t, ...ws] of cases) expect([t, ws.map((s) => moves(a, () => Q(s)))]).toEqual([t, [1, 1, 1]]);
    rev.drop();
  });
  it("an update that moves a row to another account moves both counters", () => {
    const [a, b] = [account(), account()];
    Q(`insert into ${P}food_world_condition_confirmations (user_id,condition_key,choice) values ('${a}','gout','no_limit')`);
    const [bA, bB] = [rules(a), rules(b)];
    Q(`update ${P}food_world_condition_confirmations set user_id='${b}' where user_id='${a}'`);
    expect([rules(a) - bA, rules(b) - bB]).toEqual([1, 1]);
  });
  it("one transaction writing several inventory tables moves each counter once", () => {
    const [a, rev] = [account(), catalogRevision()];
    const u = `user_id='${a}'`;
    const before = [rules(a), evidence()];
    Q(`begin; update ${P}user_settings set meals_per_day=4 where ${u}; update ${P}constraint_profiles set notes='one' where ${u}; ` +
      `insert into ${P}food_membership_revisions (user_id,name_norm,status,rev) values ('${a}','kale','avoid',1); ` +
      `update ${P}catalog_food_revisions set description='W2b one' where id=${rev.id}; ` +
      `insert into ${P}catalog_ingredients (food_revision_id,seq,name) values (${rev.id},1,'kale'); commit;`);
    expect([rules(a) - before[0], evidence() - before[1]]).toEqual([1, 1]);
    const mid = evidence();
    Q(`begin; update ${P}catalog_food_revisions set description='W2b two' where id=${rev.id}; ` +
      `update ${P}catalog_ingredients set name='kale, raw' where food_revision_id=${rev.id}; insert into ${P}food_allergen_evidence ` +
      `(food_key,allergen,level,source) values ('catalog_revision:${rev.id}','sesame','no_evidence','legacy'); commit;`);
    expect(evidence() - mid).toBe(1);
    Q(`delete from ${P}food_allergen_evidence where food_key='catalog_revision:${rev.id}'`); rev.drop();
  });
  it("two concurrent Avoid writes on different families, from two connections, move it by 2", async () => {
    const a = account();
    const r0 = rules(a);
    const w = (n: string) => background(`begin; set local role authenticated; set local request.jwt.claim.sub='${a}'; ` +
      `set local request.jwt.claims='{"sub":"${a}","role":"authenticated"}'; ` +
      `select ${P}set_food_membership('${a}','${n}','avoid',null,1); select pg_sleep(0.5); commit;`);
    expect((await Promise.all([w("shrimp"), w("walnut")])).map((r) => [r.code, r.err])).toEqual([[0, ""], [0, ""]]);
    expect(rules(a) - r0).toBe(2);
  });
});

describe.skipIf(!HAS_DB)("the shared admission-input version (evidenceVersion)", () => {
  it("a revision description change and a nutrient amount change each move it by 1 (Sol r2)", () => {
    const rev = catalogRevision();
    expect(step(`insert into ${P}catalog_food_nutrients (food_revision_id,nutrient_code,amount_per_100g) ` +
      `values (${rev.id},'protein',12)`)).toBe(1);
    expect(step(`update ${P}catalog_food_revisions set description='W2b bread, white' where id=${rev.id}`)).toBe(1);
    expect(step(`update ${P}catalog_food_nutrients set amount_per_100g=null ` +
      `where food_revision_id=${rev.id} and nutrient_code='protein'`)).toBe(1);
    rev.drop();
  });
  it("every shared inventory table moves it on insert, update and delete, once per statement", () => {
    const [rev, owner, tag] = [catalogRevision(), account(), crypto.randomUUID()];
    const [key, rw] = [`catalog_revision:${rev.id}`, `food_revision_id=${rev.id}`];
    const foodId = Q(`select catalog_food_id from ${P}catalog_food_revisions where id=${rev.id}`);
    const cases: [string, ...string[]][] = [
      ["food_allergen_evidence", `insert into ${P}food_allergen_evidence (food_key,allergen,level,source) values ` +
        `('${key}','peanut','no_evidence','legacy'),('${key}','sesame','no_evidence','legacy')`,
      `update ${P}food_allergen_evidence set updated_at=now() where food_key='${key}'`,
      `delete from ${P}food_allergen_evidence where food_key='${key}'`],
      crud("catalog_ingredients", "food_revision_id,seq,name", `${rev.id},1,'flour'`, "allergen_tags='{wheat}'", rw),
      crud("catalog_food_nutrients", "food_revision_id,nutrient_code,amount_per_100g", `${rev.id},'protein',3`, "amount_per_100g=4", rw),
      crud("catalog_portions", "food_revision_id,description,gram_weight,seq", `${rev.id},'slice',30,1`, "gram_weight=32", rw),
      crud("food_refs", "kind,catalog_food_id", `'catalog',${foodId}`, "catalog_food_id=catalog_food_id", `catalog_food_id=${foodId}`),
      crud("food_facets", "food_key,input_hash,facet,rubric_version,p,model,user_id",
        `'w2b-${tag}','\\x00','human_food',1,0.5,'test','${owner}'`, "p=0.6", `food_key='w2b-${tag}'`),
      ["catalog_foods", `insert into ${P}catalog_foods (source,source_id) values ('fdc_sr_legacy','w2b-extra-${tag}')`,
        `update ${P}catalog_foods set source_id='w2b-extra2-${tag}' where source_id='w2b-extra-${tag}'`,
        `delete from ${P}catalog_foods where source_id='w2b-extra2-${tag}'`]];
    for (const [t, ...ws] of cases) expect([t, ws.map(step)]).toEqual([t, [1, 1, 1]]);
    expect(step(`update ${P}catalog_food_revisions set policy_categories='{}' where id=${rev.id}`)).toBe(1);
    expect(step(`delete from ${P}catalog_food_revisions where id=-1`)).toBe(0);
    const b0 = evidence(); rev.drop(); expect(evidence() - b0).toBe(1);
    const b1 = evidence(); catalogRevision().drop(); expect(evidence() - b1).toBe(2);
  });
});
