import { afterAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient, anonClient, HAS_BRANCH, HAS_DB, runSql } from "@/tests/helpers/supabase";
import { getFoodDetail, searchFoods } from "@/lib/server/catalog";

const STAMP = Date.now().toString(36);
const users: string[] = [];
const seeded: number[] = [];
const newUser = async (tag: string): Promise<{ id: string; client: SupabaseClient }> => {
  const [email, password] = [`avoid-family-${tag}-${STAMP}@meal-companion.test`, `avoid-family-${STAMP}-pw`];
  const { data, error } = await adminClient().auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw error ?? new Error("createUser");
  users.push(data.user.id);
  const client = anonClient();
  const signed = await client.auth.signInWithPassword({ email, password });
  if (signed.error) throw signed.error;
  return { id: data.user.id, client };
};
const seedFamily = (family: string, tag: string): [number, number] => {
  const l = `test-avoid-family-${STAMP}-${tag}`;
  const out = runSql(`with v as (insert into catalog_versions (source, version_label, is_active)
      values ('off', '${l}', false) returning id),
    f as (insert into catalog_foods (source, source_id) values ('off', '${l}-1'), ('off', '${l}-2') returning id, source_id),
    r as (insert into catalog_food_revisions (description, catalog_food_id, catalog_version_id, quality_class, content_hash,
      is_active, policy_categories) select case when f.source_id='${l}-1' then '${family}, raw' else '${family}, dried' end,
      f.id, v.id, 'label', '${l}-' || f.source_id, true, '{}' from f, v returning catalog_food_id, description)
    select (select catalog_food_id from r where description='${family}, raw') || ',' ||
      (select catalog_food_id from r where description='${family}, dried');`);
  const ids = out.split(",").map(Number) as [number, number];
  seeded.push(...ids);
  return ids;
};
type Account = { client: SupabaseClient; id: string };
const verdicts = async (a: Account, q: string) =>
  Object.fromEntries((await searchFoods(a.client, { q, limit: 10 }, a.id)).hits
    .map((h) => [h.description, `${h.policy?.verdict}:${h.policy?.reason ?? ""}:${h.prefStatus}`]));
const avoidThenForeignMint = async (family: string, tag: string, onboardA = false) => {
  const [raw, dried] = seedFamily(family, tag);
  const [a, b] = await Promise.all([newUser(`${tag}a`), newUser(`${tag}b`)]);
  if (onboardA) runSql(`insert into constraint_profiles (user_id) values ('${a.id}') on conflict do nothing;`);
  const ref = (c: SupabaseClient, u: string, id: number) =>
    c.rpc("get_or_create_food_ref", { p_user_id: u, p_kind: "catalog", p_catalog_food_id: id, p_user_food_id: null });
  expect((await ref(a.client, a.id, raw)).error).toBeNull();
  expect((await a.client.rpc("set_food_membership",
    { p_user: a.id, p_name_norm: family, p_status: "avoid", p_note: null, p_rev: 1 })).error).toBeNull();
  expect((await ref(b.client, b.id, dried)).error).toBeNull();
  return { a, b, raw, dried };
};
const expectBlocked = async (a: Account, family: string, id: number) => {
  expect((await verdicts(a, family))[`${family}, dried`]).toBe("blocked:avoid_list:avoid");
  const d = await getFoodDetail(a.client, id, a.id);
  expect([d.prefStatus, d.policy?.verdict, d.policy?.reason]).toEqual(["avoid", "blocked", "avoid_list"]);
};

// Audit 2026-12-08 L2-1: Avoid family marks reach catalog foods whose shared food_refs row another account mints later.
describe.skipIf(!HAS_BRANCH || !HAS_DB)("Avoid family mark reaches a same-family ref another account mints later", () => {
  afterAll(async () => {
    if (seeded.length) runSql(`
      delete from user_food_prefs where food_ref_id in (select id from food_refs where catalog_food_id in (${seeded.join(",")}));
      delete from food_refs where catalog_food_id in (${seeded.join(",")});
      delete from catalog_food_revisions where catalog_food_id in (${seeded.join(",")});
      delete from catalog_foods where id in (${seeded.join(",")});
      delete from catalog_versions where version_label like 'test-avoid-family-${STAMP}%';`);
    for (const id of users) await adminClient().auth.admin.deleteUser(id).catch(() => undefined);
  });

  it.each([["zorkfruit", "x", false], ["quuxberry", "y", true]] as const)(
    "blocks foreign-minted %s for A (onboarded=%s) while B stays unaffected", async (base, tag, onboard) => {
      const family = `${base}${STAMP}`;
      const { a, b, dried } = await avoidThenForeignMint(family, tag, onboard);
      if (!onboard) expect((await verdicts(a, family))[`${family}, raw`]).toBe("blocked:avoid_list:avoid");
      await expectBlocked(a, family, dried);
      const forB = (await verdicts(b, family))[`${family}, dried`];
      expect([forB !== undefined, forB?.includes("avoid")]).toEqual([true, false]);
      if (!onboard) expect((await getFoodDetail(b.client, dried, b.id)).prefStatus).toBeNull();
    });
  it("ignores Favor `eats`, inherits plain Eats, keys unaccented families, and overrides stale ref Eats", async () => {
    const fz = `plinkmelon${STAMP}`;
    const [, dz] = seedFamily(fz, "z");
    const za = await newUser("za");
    runSql(`insert into food_membership_revisions (user_id, name_norm, status, rev, favor_rev)
      values ('${za.id}', '${fz}', 'eats', 3, 3);`);
    expect([(await verdicts(za, fz))[`${fz}, dried`], (await getFoodDetail(za.client, dz, za.id)).prefStatus])
      .toEqual([expect.stringMatching(/:null$/), null]);
    runSql(`update food_membership_revisions set rev = 4 where user_id = '${za.id}' and name_norm = '${fz}';`);
    expect([(await verdicts(za, fz))[`${fz}, dried`], (await getFoodDetail(za.client, dz, za.id)).prefStatus])
      .toEqual([expect.stringMatching(/:eats$/), "eats"]);
    for (const [base, tag] of [["æbleskiver", "ae"], ["straße", "ss"], ["smørbrød", "oe"]] as const) {
      const { a, dried } = await avoidThenForeignMint(`${base}${STAMP}`, tag);
      await expectBlocked(a, `${base}${STAMP}`, dried);
    }
    const fw = `blorpnut${STAMP}`;
    const { a, dried } = await avoidThenForeignMint(fw, "w");
    runSql(`insert into user_food_prefs (user_id, food_ref_id, status)
      select '${a.id}', fr.id, 'eats' from food_refs fr where fr.catalog_food_id = ${dried}
      on conflict (user_id, food_ref_id) do update set status = 'eats';`);
    await expectBlocked(a, fw, dried);
  });
});
