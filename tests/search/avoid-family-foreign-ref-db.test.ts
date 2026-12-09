/**
 * Audit 2026-12-08 L2-1: an Avoid family mark must cover every catalog food of that family,
 * including one whose shared `food_refs` row another account mints after the mark. Catalog refs
 * are shared and created lazily, and `get_or_create_food_ref` copies the family mark onto a new
 * ref only for the account that opens it. So search (`catalog_search`, migration 20270110110000)
 * and the detail read (`getFoodDetail`) fall back to the caller's family mark by normalized name
 * when the food has no mark of its own. A Favor mark (favor_rev = rev) is not inherited, the same
 * rule the backfill applies. The other account's view is unchanged.
 */
import { afterAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient, anonClient, HAS_BRANCH, HAS_DB, runSql } from "@/tests/helpers/supabase";
import { getFoodDetail, searchFoods } from "@/lib/server/catalog";

const STAMP = Date.now().toString(36);
const users: string[] = [];
const seeded: number[] = [];

async function newUser(tag: string): Promise<{ id: string; client: SupabaseClient }> {
  const email = `avoid-family-${tag}-${STAMP}@meal-companion.test`;
  const password = `avoid-family-${STAMP}-pw`;
  const { data, error } = await adminClient().auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw error ?? new Error("createUser");
  users.push(data.user.id);
  const client = anonClient();
  const signed = await client.auth.signInWithPassword({ email, password });
  if (signed.error) throw signed.error;
  return { id: data.user.id, client };
}

/** Two active catalog foods of one family ("<family>, raw" and "<family>, dried"), no refs yet. */
function seedFamily(family: string, tag: string): [number, number] {
  const label = `test-avoid-family-${STAMP}-${tag}`;
  const out = runSql(`
      with v as (insert into catalog_versions (source, version_label, is_active)
                 values ('off', '${label}', false) returning id),
      f1 as (insert into catalog_foods (source, source_id) values ('off', '${label}-1') returning id),
      f2 as (insert into catalog_foods (source, source_id) values ('off', '${label}-2') returning id),
      r1 as (insert into catalog_food_revisions (description, catalog_food_id, catalog_version_id, quality_class,
               content_hash, is_active, policy_categories)
             select '${family}, raw', f1.id, v.id, 'label', '${label}-h1', true, '{}' from f1, v returning catalog_food_id),
      r2 as (insert into catalog_food_revisions (description, catalog_food_id, catalog_version_id, quality_class,
               content_hash, is_active, policy_categories)
             select '${family}, dried', f2.id, v.id, 'label', '${label}-h2', true, '{}' from f2, v returning catalog_food_id)
      select (select catalog_food_id from r1) || ',' || (select catalog_food_id from r2);`);
  const ids = out.split(",").map(Number) as [number, number];
  seeded.push(...ids);
  return ids;
}

async function verdicts(client: SupabaseClient, q: string): Promise<Record<string, string>> {
  const found = await searchFoods(client, { q, limit: 10 });
  return Object.fromEntries(found.hits.map((hit) => [hit.description,
    `${hit.policy?.verdict}:${hit.policy?.reason ?? ""}:${String(hit.prefStatus)}`]));
}

/** A marks the family Avoid after opening the raw food; then B is the first to open the dried one. */
async function avoidThenForeignMint(family: string, tag: string) {
  const [raw, dried] = seedFamily(family, tag);
  const a = await newUser(`${tag}a`);
  const b = await newUser(`${tag}b`);
  const refA = await a.client.rpc("get_or_create_food_ref",
    { p_user_id: a.id, p_kind: "catalog", p_catalog_food_id: raw, p_user_food_id: null });
  expect(refA.error).toBeNull();
  const mark = await a.client.rpc("set_food_membership",
    { p_user: a.id, p_name_norm: family, p_status: "avoid", p_note: null, p_rev: 1 });
  expect(mark.error).toBeNull();
  const refB = await b.client.rpc("get_or_create_food_ref",
    { p_user_id: b.id, p_kind: "catalog", p_catalog_food_id: dried, p_user_food_id: null });
  expect(refB.error).toBeNull();
  return { a, b, raw, dried };
}

describe.skipIf(!HAS_BRANCH || !HAS_DB)("Avoid family mark reaches a same-family ref another account mints later", () => {
  afterAll(async () => {
    const ids = seeded.join(",");
    if (ids) runSql(`
      delete from user_food_prefs where food_ref_id in (select id from food_refs where catalog_food_id in (${ids}));
      delete from food_refs where catalog_food_id in (${ids});
      delete from catalog_food_revisions where catalog_food_id in (${ids});
      delete from catalog_foods where id in (${ids});
      delete from catalog_versions where version_label like 'test-avoid-family-${STAMP}%';`);
    for (const id of users) await adminClient().auth.admin.deleteUser(id).catch(() => undefined);
  });

  it("blocks the foreign-minted food for A (no constraint row) in search and detail; B is unaffected", async () => {
    const family = `zorkfruit${STAMP}`;
    const { a, b, dried } = await avoidThenForeignMint(family, "x");

    const forA = await verdicts(a.client, family);
    expect(forA[`${family}, raw`]).toBe("blocked:avoid_list:avoid");
    expect(forA[`${family}, dried`]).toBe("blocked:avoid_list:avoid");

    const detail = await getFoodDetail(a.client, dried);
    expect(detail.prefStatus).toBe("avoid");
    expect(detail.policy?.verdict).toBe("blocked");
    expect(detail.policy?.reason).toBe("avoid_list");

    const forB = await verdicts(b.client, family);
    expect(forB[`${family}, dried`]).toBeDefined();
    expect(forB[`${family}, dried`]).not.toContain("avoid");
    expect((await getFoodDetail(b.client, dried)).prefStatus).toBeNull();
  });

  it("blocks it for an onboarded A (empty constraint row), where it used to come back allowed", async () => {
    const family = `quuxberry${STAMP}`;
    const [raw, dried] = seedFamily(family, "y");
    const a = await newUser("ya");
    const b = await newUser("yb");
    runSql(`insert into constraint_profiles (user_id) values ('${a.id}') on conflict do nothing;`);
    expect((await a.client.rpc("get_or_create_food_ref",
      { p_user_id: a.id, p_kind: "catalog", p_catalog_food_id: raw, p_user_food_id: null })).error).toBeNull();
    expect((await a.client.rpc("set_food_membership",
      { p_user: a.id, p_name_norm: family, p_status: "avoid", p_note: null, p_rev: 1 })).error).toBeNull();
    expect((await b.client.rpc("get_or_create_food_ref",
      { p_user_id: b.id, p_kind: "catalog", p_catalog_food_id: dried, p_user_food_id: null })).error).toBeNull();

    const forA = await verdicts(a.client, family);
    expect(forA[`${family}, dried`]).toBe("blocked:avoid_list:avoid");
    expect((await getFoodDetail(a.client, dried)).policy?.verdict).toBe("blocked");
    expect((await verdicts(b.client, family))[`${family}, dried`]).not.toContain("avoid");
  });

  it("does not inherit a Favor `eats` mark, but does inherit a plain Eats mark", async () => {
    const family = `plinkmelon${STAMP}`;
    const [, dried] = seedFamily(family, "z");
    const a = await newUser("za");
    // Favor write shape: status eats with favor_rev = rev. No ref exists for either food.
    runSql(`insert into food_membership_revisions (user_id, name_norm, status, rev, favor_rev)
            values ('${a.id}', '${family}', 'eats', 3, 3);`);
    expect((await verdicts(a.client, family))[`${family}, dried`]).toMatch(/:null$/);
    expect((await getFoodDetail(a.client, dried)).prefStatus).toBeNull();

    runSql(`update food_membership_revisions set rev = 4 where user_id = '${a.id}' and name_norm = '${family}';`);
    expect((await verdicts(a.client, family))[`${family}, dried`]).toMatch(/:eats$/);
    expect((await getFoodDetail(a.client, dried)).prefStatus).toBe("eats");
  });

  // Review of #293 (BLOCK 1): the detail read must key the family the way the database does
  // (food_name_norm, unaccent), not with a JS fold that keeps æ, ß and ø.
  it.each([["æbleskiver", "ae"], ["straße", "ss"], ["smørbrød", "oe"]])(
    "blocks a %s family in search and detail alike", async (base, tag) => {
      const family = `${base}${STAMP}`;
      const { a, dried } = await avoidThenForeignMint(family, tag);
      expect((await verdicts(a.client, family))[`${family}, dried`]).toBe("blocked:avoid_list:avoid");
      const detail = await getFoodDetail(a.client, dried);
      expect(detail.prefStatus).toBe("avoid");
      expect(detail.policy?.verdict).toBe("blocked");
    });

  // Review of #293 (BLOCK 2): a family Avoid excludes every food of the family
  // (docs/specs/phase-18-open-world-foods.md, "Avoid list"), so a stale Eats mark left on one
  // ref (a food renamed into the family, or a ref past the 50-ref write cap) never overrides it.
  it("lets a family Avoid win over an Eats mark on the food's own ref", async () => {
    const family = `blorpnut${STAMP}`;
    const { a, dried } = await avoidThenForeignMint(family, "w");
    runSql(`insert into user_food_prefs (user_id, food_ref_id, status)
            select '${a.id}', fr.id, 'eats' from food_refs fr where fr.catalog_food_id = ${dried}
            on conflict (user_id, food_ref_id) do update set status = 'eats';`);
    expect((await verdicts(a.client, family))[`${family}, dried`]).toBe("blocked:avoid_list:avoid");
    const detail = await getFoodDetail(a.client, dried);
    expect(detail.prefStatus).toBe("avoid");
    expect(detail.policy?.verdict).toBe("blocked");
  });
});
