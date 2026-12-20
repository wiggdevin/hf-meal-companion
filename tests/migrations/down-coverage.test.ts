// Audit #93 + follow-ups: static coverage for up/down migration pairs.
import { describe, expect, it } from "vitest";
import { readDown, readMig } from "./_sql-read";

type Spec = { has?: string[]; not?: string[]; match?: RegExp[]; noMatch?: RegExp[]; order?: string[] };
const check = (s: string, spec: Spec, label: string) => {
  for (const p of spec.has ?? []) expect(s, label).toContain(p);
  for (const p of spec.not ?? []) expect(s, label).not.toContain(p);
  for (const r of spec.match ?? []) expect(s, label).toMatch(r);
  for (const r of spec.noMatch ?? []) expect(s, label).not.toMatch(r);
  if (spec.order) {
    const idx = spec.order.map((p) => s.indexOf(p));
    expect(idx.every((i) => i >= 0), label).toBe(true);
    expect(idx, label).toEqual([...idx].sort((a, b) => a - b));
  }
};
const LEGACY = ["foods", "days", "settings"];
const SPECS: [string, Spec | null, Spec][] = [
  ["20260912090200_catalog_grants.sql", {
    has: ["catalog_versions", "catalog_foods", "catalog_food_revisions", "catalog_nutrients", "catalog_dri",
      "catalog_food_nutrients", "catalog_barcodes", "catalog_portions", "catalog_ingredients",
      "alter table %I enable row level security", "alter table %I force row level security",
      "for select to authenticated using (true)", "grant all on table %I to service_role"],
  }, { has: ["alter table %I no force row level security", "revoke all on table %I from service_role",
    "revoke all on sequence %I from service_role"],
  not: ["disable row level security", "drop policy", "grant all on sequence"] }],
  ["20260919090000_phase3_recipes_favorites.sql", null, {
    has: ["alter table recipes drop column updated_at",
      "alter table favorites_meals drop column deleted_at, drop column updated_at, drop column created_at",
      "alter table favorites_recipes drop column deleted_at, drop column updated_at, drop column created_at, " +
        "drop column rev",
      "alter table favorites_foods drop column deleted_at, drop column updated_at, drop column created_at, drop column rev"],
    noMatch: [/favorites_meals[^;]*drop column rev/, /drop table/i],
  }],
  ["20260919090100_phase3_barcode_cache.sql", {
    has: ["create table if not exists catalog_barcode_lookups", "create index if not exists catalog_barcode_lookups_stale",
      "create or replace function catalog_write_provider_revision"],
  }, { has: ["drop function if exists catalog_write_provider_revision(uuid, text, text, jsonb)",
    "drop index if exists catalog_barcode_lookups_stale", "drop table if exists catalog_barcode_lookups"],
  not: ["catalog_foods", "catalog_versions"] }],
  ["20260920090000_phase4_ai_calls_capture.sql", {
    has: ["check (status in ('ok','schema_invalid','provider_error','timeout','blocked','error'))",
      "create index if not exists ai_calls_idem", "create or replace function ai_calls_today"],
  }, { has: ["drop function if exists ai_calls_today(uuid, text)", "drop index if exists ai_calls_idem",
    "update ai_calls set status = 'error'\n  where status in ('schema_invalid','provider_error','timeout','blocked')",
    "check (status in ('ok','error'))"],
  order: ["update ai_calls set status = 'error'", "add constraint ai_calls_status_check"] }],
  ["20260920090100_phase4_media_bucket.sql", {
    has: ["insert into storage.buckets", "create policy media_own_folder on storage.objects",
      "create table if not exists media_objects", "alter table media_objects enable row level security"],
  }, { has: ["drop table if exists media_objects", "drop policy if exists media_own_folder on storage.objects"],
    not: ["storage.buckets", "storage.objects\ndrop"], noMatch: [/delete from storage\./] }],
  ["20261008090000_catalog_rls_lint.sql", {
    has: ["catalog_synonyms", "catalog_barcode_lookups", "alter table %I enable row level security",
      "alter table %I force row level security"],
  }, { has: ["drop policy if exists", "alter table %I no force row level security",
    "alter table %I disable row level security"] }],
  ["20261026090200_retire_legacy_store.sql", {
    has: LEGACY.map((t) => `drop table if exists public.${t};`), noMatch: [/plan_days|user_settings|user_foods/],
  }, { has: LEGACY.flatMap((t) => [`create table if not exists public.${t} (`, `constraint ${t}_pkey primary key`,
    `alter table public.${t} enable row level security;`,
    `grant all on table public.${t} to anon, authenticated, service_role;`]),
  not: ["create policy"], noMatch: [/insert into|copy public\./i],
  match: [/no (row-level )?polic/i, /trigger/i, /function/i,
    /create table if not exists public\.days \(\n\s*date text not null,/,
    /create table if not exists public\.foods \(\n\s*id text not null,/,
    /create table if not exists public\.settings \(\n\s*id text not null,/] }],
  ["20261202090000_scope_recipe_food_ref_clock.sql", {
    has: ["for each row execute function public.recipe_plan_bump_food_ref_state()",
      "where f.id = v_ref.user_food_id", "where user_id is not null"],
  }, { has: ["drop function if exists public.recipe_plan_bump_food_ref_state()",
    "for each statement execute function public.recipe_plan_bump_global_state()"], not: ["drop table"] }],
  ["20261220090300_ai_calls_permission_denied.sql", {
    has: ["check (status in\n    ('ok', 'schema_invalid', 'provider_error', 'timeout', 'blocked', 'error', " +
      "'permission_denied'))"],
  }, { has: ["update ai_calls set status = 'error' where status = 'permission_denied'",
    "check (status in ('ok', 'schema_invalid', 'provider_error', 'timeout', 'blocked', 'error'))"],
  order: ["update ai_calls set status = 'error'", "add constraint ai_calls_status_check"] }],
];

describe("down migration coverage", () => {
  it.each(SPECS)("%s", (file, upSpec, downSpec) => {
    if (upSpec) check(readMig(file), upSpec, `${file} up`);
    check(readDown(file), downSpec, `${file} down`);
  });
});
