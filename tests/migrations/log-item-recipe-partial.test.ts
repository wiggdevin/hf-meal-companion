// #21 fix (20261210090400): log_items record nutrition_partial/recipe_rev at write time.
import "../tenancy/local-only";
import { describe, expect, it } from "vitest";
import { HAS_BRANCH, HAS_DB, ensureUser } from "../helpers/supabase";
import { ins, migPair, sqlCode, tx } from "./_mig-b-helpers";

const NAME = "20261210090400_log_item_recipe_partial";
const [UP, DOWN] = migPair(`${NAME}.sql`);
describe(`${NAME}.sql`, () => {
  it("carries a stashed flag only for the same food and the same snapshot", () => {
    expect(UP).toContain("(v_carry::jsonb->>'f') = new.food_ref_id::text");
    expect(UP).toContain("(v_carry::jsonb->>'s') = md5(coalesce(new.snapshot, '{}'::jsonb)::text)");
  });
  it("adds two nullable columns and never touches _sync_upsert", () => {
    expect(UP).toContain("add column if not exists nutrition_partial boolean");
    expect(UP).toContain("add column if not exists recipe_rev integer");
    expect(sqlCode(UP)).not.toMatch(/function\s+(public\.)?_sync_upsert/);
  });
  it("revokes every helper from client roles", () => {
    for (const fn of ["_log_item_recipe_partial(uuid, uuid)", "_log_item_carry_key(uuid)",
      "_log_item_stash_partial()", "_log_item_judge_partial()"]) {
      expect(UP).toContain(`revoke all on function public.${fn} from public, anon, authenticated;`);
    }
  });
  it("down drops what up adds and grants nothing", () => {
    for (const p of ["log_items_judge_partial", "log_items_stash_partial", "nutrition_partial", "recipe_rev"]) expect(DOWN).toContain(p);
    expect(sqlCode(DOWN)).not.toMatch(/grant/i);
  });
});
const [UF, REF, ENTRY, ITEM, ITEM2, UF_PLAIN, REF_PLAIN, UF_EMPTY, REF_EMPTY, ENTRY2, ITEM3] =
  ["1", "2", "3", "4", "5", "6", "7", "8", "9", "a", "b"].map((h) => `7a5e0000-0000-4000-8000-00000000000${h}`);
const op = (o: string, entry: string, kind: "create" | "update", rev: number | null, note: string,
  items: { id: string; seq: number; food_ref_id?: string }[], day = "01") => {
  const ts = `2041-01-${day}T12:00:00Z`;
  const body = { op_id: crypto.randomUUID(), entity: "log_entries", entity_id: entry, kind, base_rev: rev, client_ts: ts,
    payload: { note, media_ref: null, eaten_at: ts, tz: "UTC", local_date: `2041-01-${day}`, slot: "snack", method: "search",
      items: items.map((i) => ({ ...i, food_ref_id: i.food_ref_id ?? REF, qty: 1, unit: "g", grams: 100,
        snapshot: null, food_revision_id: null, portion_id: null, was_edited: false, confidence: null })) } };
  return `select 'op:' || (apply_sync_op('${o}', '${JSON.stringify(body)}'::jsonb)->>'status');`;
};
const flag = (l: string, id: string, snap = false) => `select '${l}:' || coalesce(nutrition_partial::text, 'null') || ':' || ` +
  `coalesce(recipe_rev::text, 'null')${snap ? " || ':' || coalesce(snapshot::text, 'null')" : ""} from public.log_items ` +
  `where id = '${id}';`;
const seedR = (uf: string, ref: string, o: string, name: string, p100: string, nut: string) => [
  ins("public.user_foods", "id, user_id, name, kind, per_100g", `'${uf}', '${o}', '${name}', 'recipe', '${p100}'`),
  ins("public.food_refs", "id, kind, user_food_id", `'${ref}', 'user', '${uf}'`),
  ins("public.recipes", "id, user_id, name, servings, rev", `'${uf}', '${o}', '${name}', 1, 1`),
  ins("public.recipe_revisions", "recipe_id, rev, nutrients_per_serving", `'${uf}', 1, '${nut}'`)];
const bumpR = (uf: string, p100: string, nut: string) => [`update public.recipes set rev = 2 where id = '${uf}';`,
  ins("public.recipe_revisions", "recipe_id, rev, nutrients_per_serving", `'${uf}', 2, '${nut}'`),
  `update public.user_foods set per_100g = '${p100}' where id = '${uf}';`];
describe.skipIf(!(HAS_DB && HAS_BRANCH))("the recorded partial flag on the local stack", () => {
  it("records partial at write, keeps it when the recipe is later completed, and ignores a client flip", async () => {
    const o = (await ensureUser("a")).id;
    const lines = tx(UP, ...seedR(UF, REF, o, "Half stew", '{"energy_kcal": 50}', '{"energy_kcal": 50, "coverage": 0.5}'),
      op(o, ENTRY, "create", null, "first", [{ id: ITEM, seq: 0 }]), flag("created", ITEM),
      ...bumpR(UF, '{"energy_kcal": 100}', '{"energy_kcal": 100, "coverage": 1}'),
      op(o, ENTRY, "update", 1, "second", [{ id: ITEM, seq: 0 }, { id: ITEM2, seq: 1 }]), flag("kept", ITEM), flag("new", ITEM2),
      `update public.log_items set nutrition_partial = false, recipe_rev = 9 where id = '${ITEM}';`, flag("flipped", ITEM),
      `update public.log_items set snapshot = public.compute_item_snapshot(food_ref_id, grams) where id = '${ITEM}';`,
      flag("recomputed", ITEM), ins("public.user_foods", "id, user_id, name, kind, per_100g",
        `'${UF_PLAIN}', '${o}', 'Plain rice', 'custom', '{"energy_kcal": 130}'`),
      ins("public.food_refs", "id, kind, user_food_id", `'${REF_PLAIN}', 'user', '${UF_PLAIN}'`),
      `do $$ declare v_snap jsonb; begin select snapshot into v_snap from public.log_items where id = '${ITEM}'; ` +
        `delete from public.log_items where id = '${ITEM}'; insert into public.log_items ` +
        `(id, entry_id, seq, qty, unit, food_ref_id, grams, snapshot) values ('${ITEM}', '${ENTRY}', 0, 1, 'g', ` +
        `'${REF_PLAIN}', 100, v_snap); end $$;`, flag("swapped", ITEM),
      ...seedR(UF_EMPTY, REF_EMPTY, o, "Unmeasured stew", "{}", '{"coverage": 0}'),
      op(o, ENTRY2, "create", null, "plain", [{ id: ITEM3, seq: 0, food_ref_id: REF_EMPTY }], "02"), flag("empty_logged", ITEM3, true),
      ...bumpR(UF_EMPTY, '{"energy_kcal": 300}', '{"energy_kcal": 300, "coverage": 1}'),
      op(o, ENTRY2, "update", 1, "note only", [{ id: ITEM3, seq: 0, food_ref_id: REF_EMPTY }], "02"),
      flag("empty_after_note", ITEM3, true), `select 'client_exec:' || bool_or(has_function_privilege('authenticated', ` +
        `p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute')) from pg_proc p join pg_namespace n on ` +
        `n.oid = p.pronamespace where n.nspname = 'public' and p.proname like '\\_log\\_item\\_%';`).split("\n");
    expect(lines.filter((l) => l.startsWith("op:"))).toEqual(["op:applied", "op:applied", "op:applied", "op:applied"]);
    for (const r of ["created:true:1", "kept:true:1", "new:false:2", "flipped:true:1", "recomputed:false:2",
      "swapped:null:null", "empty_logged:true:1:{}", "empty_after_note:true:1:{}", "client_exec:false"]) expect(lines).toContain(r);
  });
});
