/** T1 §3–§4: static checks on the policy-categories migrations and search RPC. */
import { describe, expect, it } from "vitest";
import { TEST_PROFILE as DEFAULT_PROFILE } from "@/tests/helpers/constraint-profile";
import { migPair, sqlCode } from "./_sql-read";

const [CAT, CAT_DOWN] = migPair("20261018090000_policy_categories.sql").map(sqlCode);
const [PROF, PROF_DOWN] = migPair("20261018090100_constraint_profile_all_categories.sql").map(sqlCode);
const [SEARCH, SEARCH_DOWN] = migPair("20261018090200_catalog_search_policy_categories.sql").map(sqlCode);
const FIVE = "{raw_cruciferous,raw_leafy_greens,onion_garlic,beans,simple_sugars}";
const hasAll = (s: string, parts: string[]) => { for (const p of parts) expect(s).toContain(p); };

describe("policy categories migrations", () => {
  it("20261018090000 adds nullable policy_categories and keeps RPC security/fields", () => {
    hasAll(CAT, ["alter table catalog_food_revisions", "security definer", "set search_path = public",
      "jsonb_array_elements_text(p_draft->'policyCategories')", "policy_categories = excluded.policy_categories",
      "category = excluded.category", "catalog_search_doc(v_desc, v_brand, v_category)",
      "perform get_or_create_food_ref(p_user_id, 'catalog', v_food_id, null)"]);
    for (const re of [/add column if not exists policy_categories text\[\];/,
      /jsonb_typeof\(p_draft->'policyCategories'\)\s*=\s*'array'/, /else\s+null\s+end/]) expect(CAT).toMatch(re);
    expect(CAT).not.toMatch(/policy_categories text\[\][^;]*(not null|default)|grant\s+execute[\s\S]*to\s+(public|anon)\b/);
    hasAll(CAT_DOWN, ["drop column if exists policy_categories",
      "create or replace function catalog_write_provider_revision"]);
    expect(CAT_DOWN).not.toContain("policyCategories");
  });
  it("20261018090100 & 20261018090200 set five-key default and recreate catalog_search", () => {
    hasAll(PROF, [`set default '${FIVE}'`, "update constraint_profiles", "unnest(banned_categories",
      "array_agg(distinct key order by key)"]);
    expect(PROF).toMatch(/rev\s*=\s*rev\s*\+\s*1/);
    expect([...DEFAULT_PROFILE.banned_categories].sort().join(","))
      .toBe(FIVE.slice(1, -1).split(",").sort().join(","));
    expect(PROF_DOWN).toContain("set default '{simple_sugars}'");
    expect(PROF_DOWN).not.toContain("update constraint_profiles");
    const grant = "grant  execute on function public.catalog_search(text, text, text, integer)" +
      " to authenticated, service_role";
    hasAll(SEARCH, ["drop function if exists public.catalog_search(text, text, text, integer)",
      "create function public.catalog_search(", "policy_categories text[],", "category text,",
      "r.policy_categories", "r.category", "catalog_expand_query(p_q)", "security invoker",
      "round(0.35 * f_lexical + 0.20 * f_trigram + 0.15 * f_brand + 0.10 * f_prep",
      "+ 0.10 * f_prior  + 0.05 * f_quality + 0.05 * f_eats, 6) as score",
      "set pg_trgm.similarity_threshold = 0.25", "set pg_trgm.word_similarity_threshold = 0.45",
      "set search_path = public, extensions, pg_temp",
      "revoke execute on function public.catalog_search(text, text, text, integer) from public, anon", grant]);
    expect(SEARCH).not.toContain("create or replace function public.catalog_search(");
    expect(SEARCH).not.toContain("security definer");
    expect(SEARCH).toMatch(/pref_status, category, policy_categories,/);
    hasAll(SEARCH_DOWN, ["drop function if exists public.catalog_search", grant]);
    expect(SEARCH_DOWN).not.toContain("policy_categories");
  });
});
