/** Consolidated static SQL checks for individual migrations (and drift helpers). */
import { describe, expect, it } from "vitest";
import { diffMigrations, versionFromFilename } from "@/lib/migrations/drift";
import { migPair, readDown, readMig, sqlCode } from "./_sql-read";

type Spec = { has?: string[]; not?: string[]; match?: RegExp[]; noMatch?: RegExp[]; order?: string[];
  counts?: [string | RegExp, number][] };
const countOf = (s: string, p: string) => s.split(p).length - 1;
const check = (s: string, spec: Spec, label?: string) => {
  for (const p of spec.has ?? []) expect(s, label).toContain(p);
  for (const p of spec.not ?? []) expect(s, label).not.toContain(p);
  for (const r of spec.match ?? []) expect(s, label).toMatch(r);
  for (const r of spec.noMatch ?? []) expect(s, label).not.toMatch(r);
  if (spec.order) {
    const idx = spec.order.map((p) => s.indexOf(p));
    expect(idx.every((i) => i >= 0), label).toBe(true);
    expect(idx, label).toEqual([...idx].sort((a, b) => a - b));
  }
  for (const [p, n] of spec.counts ?? []) {
    expect(typeof p === "string" ? countOf(s, p) : (s.match(p)?.length ?? 0), label).toBe(n);
  }
};
const lits = (sql: string, name: string) => {
  const start = sql.indexOf(`${name} text[] := array[`);
  return [...sql.slice(start, sql.indexOf("];", start)).matchAll(/'((?:[^']|'')*)'/g)]
    .map((m) => m[1].replaceAll("''", "'"));
};
const replay = (body: string, sql: string) => {
  const [anchors, reps] = [lits(sql, "anchors"), lits(sql, "replacements")];
  anchors.forEach((a, i) => { expect(countOf(body, a)).toBe(1); body = body.replace(a, reps[i]); });
  return body;
};
const roundTripDown = (after: string, up: string, down: string, marker: string) => {
  const [a, r] = [lits(up, "anchors"), lits(up, "replacements")];
  expect([lits(down, "anchors"), lits(down, "replacements")]).toEqual([a, r]);
  let reverted = after;
  r.forEach((rep, i) => { expect(countOf(reverted, rep)).toBe(1); reverted = reverted.replace(rep, a[i]); });
  expect(down).toContain(`if position('${marker}' in definition) = 0 then return; end if;`);
  return reverted;
};
const recipeBody = () => {
  const orig = readMig("20261128090000_recipe_plan_accept.sql");
  const open = orig.indexOf("$$", orig.indexOf("create function public.recipe_accept_preview(")) + 2;
  return orig.slice(open, orig.indexOf("$$;", open));
};
const REV_GUARD = "where duplicate_groups.rev < excluded.rev";
const FP_CONFLICT = "on conflict (user_id, fingerprint) do update set";
const TARGET_GRANTS = ["write_target_revision(uuid, jsonb)", "approve_target_proposal(uuid, uuid)"]
  .map((f) => `grant execute on function ${f} to authenticated, service_role`);
const SEARCH_FNS = ["_sync_assert_key(text, text)", "catalog_search_doc(text, text, text)",
  "compute_item_snapshot(uuid, numeric)"];
const PAIR_SPECS: [string, boolean, Spec, Spec][] = [
  ["20261206090000_ai_calls_read_only.sql", true, {
    has: ["drop policy if exists ai_calls_rw on ai_calls", "using (user_id = (select auth.uid()))",
      "revoke insert, update, delete on table ai_calls from anon, authenticated"],
    match: [/create policy ai_calls_read on ai_calls for select to authenticated/],
    noMatch: [/for (all|insert|update|delete)|\bgrant\b/],
  }, { has: ["drop policy if exists ai_calls_read on ai_calls",
    "create policy ai_calls_rw on ai_calls for all to authenticated",
    "grant insert, update, delete on table ai_calls to authenticated"] }],
  ["20261015000000_lock_api_tokens_writes.sql", false, {
    has: ["drop policy api_tokens_rw on api_tokens", "using (user_id = (select auth.uid()))",
      "create policy api_tokens_ro on api_tokens for select to authenticated"],
    match: [/revoke insert, update, delete on table api_tokens from authenticated/],
    noMatch: [/revoke all on table api_tokens|revoke select[^;]*api_tokens/],
  }, { has: ["drop policy if exists api_tokens_ro on api_tokens",
    "create policy api_tokens_rw on api_tokens for all to authenticated",
    "grant insert, update, delete on table api_tokens to authenticated"] }],
  ["20261028090000_body_fat_provenance.sql", false, {
    has: ["add column body_fat_source text constraint user_settings_body_fat_source_check", "check (body_fat_source in",
      "add column body_fat_measured_on date", "if new.body_fat_pct is null then", "elsif tg_op = 'UPDATE' then",
      ...["dexa", "inbody", "clinical_bia", "consumer_scale", "visual_estimate", "typed_unknown"].map((s) => `'${s}'`),
      "new.body_fat_pct is distinct from old.body_fat_pct", "new.body_fat_source is not distinct from old.body_fat_source",
      "new.body_fat_measured_on is not distinct from old.body_fat_measured_on", "does not occur exactly once",
      "before insert or update of body_fat_pct, body_fat_source, body_fat_measured_on",
      "if position(replacements[1] in definition) > 0 then", "case when p_payload ? ''body_fat_source''",
      "else user_settings.body_fat_source end", "case when p_payload ? ''body_fat_measured_on''",
      "else user_settings.body_fat_measured_on end",
      "revoke execute on function public._sync_upsert(uuid, text, text, jsonb, integer) from public, anon, authenticated;"],
    not: ["position('body_fat_source' in definition)"], noMatch: [/not null|set default|update user_settings/i],
  }, { has: ["revoke execute on function _sync_upsert", "does not occur exactly once"],
    order: ["execute definition", "drop trigger if exists user_settings_body_fat_provenance",
      "drop function if exists user_settings_body_fat_provenance()",
      "drop column body_fat_measured_on, drop column body_fat_source"] }],
  ["20261210090300_coach_action_undos.sql", true, {
    has: ["create table coach_action_undos", "user_id uuid not null references auth.users(id) on delete cascade",
      "thread_id uuid references coach_threads(id)", "message_id uuid references coach_messages(id)", "action_id text not null",
      "kind text not null", "inverse jsonb not null", "expected_rev bigint", "created_at timestamptz not null default now()",
      "undone_at timestamptz", "unique (user_id, action_id)", "where m.user_id = v_user", "v_inv := v_row.inverse",
      "expires_at timestamptz not null default (now() + interval '7 days')",
      "alter table coach_action_undos enable row level security", "grant select on table coach_action_undos to authenticated",
      "revoke all on table coach_action_undos from public, anon, authenticated",
      "create or replace function record_coach_undo(p_action_id text", "where id = p_undo_id and user_id = v_user for update",
      "if v_now_rev > v_row.expected_rev or v_now_status is distinct from v_set then",
      "create or replace function perform_coach_undo(p_undo_id uuid, p_local boolean default false)",
      "grant execute on function perform_coach_undo(uuid, boolean) to authenticated"],
    match: [/for select to authenticated\s+using \(user_id = \(select auth\.uid\(\)\)\)/],
    noMatch: [/for (all|insert|update|delete) to|grant [^;]*(insert|update|delete)[^;]*to authenticated|p_op/],
  }, { has: ["drop function if exists _coach_undo_slot_state(jsonb)"],
    order: ["drop function if exists perform_coach_undo(uuid, boolean)", "drop table if exists coach_action_undos"] }],
  ["20261211090100_coach_action_undos_same_owner.sql", true, {
    has: ["create or replace function public._same_owner_coach_action_undos()",
      "language plpgsql security definer set search_path = ''",
      "lock table public.coach_action_undos in share row exclusive mode",
      "perform public._refuse_cross_account('coach_action_undos.thread_id')",
      "perform public._refuse_cross_account('coach_action_undos.message_id')",
      "revoke all on function public._same_owner_coach_action_undos() from public, anon, authenticated"],
    match: [new RegExp("create trigger coach_action_undos_same_owner before insert or update of " +
      "user_id, thread_id, message_id\\s+on public\\.coach_action_undos")],
  }, { has: ["drop trigger if exists coach_action_undos_same_owner on public.coach_action_undos",
    "drop function if exists public._same_owner_coach_action_undos()"] }],
  ["20270105130000_function_search_path.sql", false, {
    has: SEARCH_FNS.map((f) => `alter function public.${f} set search_path = public, pg_temp;`),
  }, { has: SEARCH_FNS.map((f) => `alter function public.${f} reset search_path;`) }],
  ["20270114090000_jadas_social_private.sql", false, {
    has: ["set local lock_timeout = '3s';", "set local statement_timeout = '30s';",
      "create unique index if not exists health_workouts_request", "create table if not exists public.social_accounts",
      "adult_birth_date <= (current_date - interval '18 years')::date",
      "create table if not exists public.social_metric_consents",
      "grant select, insert, update on table public.social_accounts to authenticated;",
      "grant select, insert, update on table public.social_metric_consents to authenticated;"],
  }, { has: ["drop table if exists public.social_metric_consents;", "drop table if exists public.social_accounts;",
    "drop index if exists public.health_workouts_request;", "drop column if exists request_id;"] }],
  ["20270114090100_jadas_social_schema.sql", false, {
    has: ["revoke all on schema social from public, anon, authenticated;", "grant usage on schema social to service_role;",
      "grant select, insert, update, delete on all tables in schema social to service_role;",
      ...["sugar", "salt", "la-lunches", "under-8-meals", "fitness-routines", "high-protein-recipes"].map((s) => `'${s}'`),
      ...["profiles", "circles", "circle_members", "profile_badges", "posts", "follows", "post_reactions", "comments",
        "blocks", "conversations", "conversation_members", "messages", "feed_events", "moderation_audit"]
        .map((t) => `create table if not exists social.${t}`)],
    noMatch: [/grant [^;]* on all tables in schema social to (?:anon|authenticated)/i],
  }, { has: ["drop schema if exists social cascade;"] }],
  ["20270114090200_jadas_social_storage.sql", false, { has: ["'social-media'", "52428800", "false"],
    not: ["create policy"] }, { noMatch: [/delete from storage\./i] }],
  ["20261211090000_log_items_unknown_mass.sql", false, {
    has: ["create or replace function public.compute_unit_snapshot(p_per_unit jsonb, p_qty numeric)",
      "alter table public.log_items alter column grams drop not null;", "r.id = new.food_ref_id and r.kind = 'user'",
      "check (grams is not null or (food_revision_id is null and portion_id is null))", "'basis', 'per_unit'",
      "for each row when (new.grams is null)", "where id = p_food_ref_id and p_grams is not null",
      "'per_unit', (kv.value)::numeric,", "confidence numeric, per_unit jsonb);", "from public, anon, authenticated;",
      "round((kv.value->>'per_unit')::numeric * p_qty, 4)",
      "then recompute_unit_snapshot(v_prior->(i.id::text)->''snapshot'', i.qty)",
      "when jsonb_typeof(kv.value) = 'number' then (kv.value)::numeric >= 0 else false end",
      "if position('compute_unit_snapshot' in definition) > 0 then return; end if;"],
    not: ["scale_unit_snapshot"], noMatch: [/update public\.log_items/i], counts: [[/does not occur exactly once/g, 1]],
  }, { has: ["drop trigger if exists log_items_unknown_mass_own_food on public.log_items;",
    "drop function if exists public.recompute_unit_snapshot(jsonb, numeric);", "log_items holds items with an unknown mass"],
  order: ["drop function if exists public.compute_unit_snapshot",
    "drop constraint if exists log_items_unknown_mass_is_unit", "alter column grams set not null"] }],
  ["20261209090100_plan_days_day_complete.sql", false, {
    has: ["alter table public.plan_days add column day_complete_at timestamptz;", "case when p_payload ? ''day_complete_at''",
      "alter table public.user_settings add column day_marks_started_on date;", "else plan_days.day_complete_at end,",
      "from public, anon, authenticated;", "day_marks_started_on is null or day_marks_started_on > new.local_date",
      "if new.day_complete_at is not null then", "revoke all on function public.plan_days_record_first_mark()"],
    noMatch: [/update public\.plan_days/i], counts: [[/does not occur exactly once/g, 1]],
  }, { has: ["app.allow_down_data_loss"], order: ["drop trigger if exists plan_days_record_first_mark",
    "drop column day_marks_started_on", "drop column day_complete_at"] }],
  ["20261017090000_plan_days_item_overrides.sql", true, {
    has: ["alter table plan_days", "item_overrides", "coalesce(p_payload->'item_overrides', '{}'::jsonb)", REV_GUARD,
      "item_overrides = excluded.item_overrides", "where water_log.rev < excluded.rev",
      ...["day_type_override", "floor_day", "swaps", "slot_notes"].map((c) => `${c} = excluded.${c}`)],
    match: [/default '\{\}'::jsonb/],
  }, { has: ["drop column", "item_overrides"] }],
  ["20261023090200_profile_checks.sql", true, {
    has: ["constraint user_settings_training_weekdays_valid_check", "cardinality(training_weekdays)",
      "training_weekdays <@ array[0,1,2,3,4,5,6]::smallint[]", "constraint user_settings_diet_prefs_object_check",
      ...[0, 1, 2, 3, 4, 5, 6].map((d) => `case when ${d} = any(training_weekdays) then 1 else 0 end`),
      "diet_prefs is null or jsonb_typeof(diet_prefs) = 'object'", "validate constraint user_settings_diet_prefs_object_check",
      "validate constraint user_settings_training_weekdays_valid_check"],
    counts: [[/not valid;/g, 2]],
  }, { has: ["drop constraint if exists user_settings_training_weekdays_valid_check",
    "drop constraint if exists user_settings_diet_prefs_object_check"], noMatch: [/drop\s+(column|table)/i] }],
  ["20261029090000_rate_goals.sql", false, {
    has: ["add column goal_rate_bp_week integer constraint user_settings_goal_rate_bp_week_check", "never a medical limit",
      "check (goal_rate_bp_week in (-75, -50, -25, 0, 10, 20, 25))", "case when p_payload ? ''goal_rate_bp_week''",
      "add column kcal_min_source text not null default 'legacy_default'", "else user_settings.goal_rate_bp_week end",
      "check (kcal_min_source in ('macro_minimum', 'account_minimum', 'legacy_default'))",
      "(p_payload->>''goal_rate_bp_week'')::integer, p_rev)", "input_activity_level, input_goal, formula_name, kcal_min_source)",
      "revoke execute on function public._sync_upsert(uuid, text, text, jsonb, integer) from public, anon, authenticated;",
      "coalesce(p_row->>''kcal_min_source'', ''legacy_default''))",
      "revoke execute on function write_target_revision(uuid, jsonb)",
      "then null else ''trend'' end,", "''kcal_min_source'', coalesce(v_active.kcal_min_source, ''legacy_default''),",
      "revoke execute on function approve_target_proposal(uuid, uuid)", ...TARGET_GRANTS],
    noMatch: [/update (user_settings|target_profiles)/i],
    counts: [[/does not occur exactly once/g, 3], [/if position\(replacements\[1\] in definition\) > 0 then/g, 3]],
  }, { has: [...["_sync_upsert", "write_target_revision", "approve_target_proposal"]
    .map((f) => `revoke execute on function ${f}`), ...TARGET_GRANTS],
  order: ["execute definition", "drop column kcal_min_source", "drop column goal_rate_bp_week"],
  counts: [[/does not occur exactly once/g, 3]] }],
  ["20261209090000_target_seed_freeze.sql", false, {
    has: ["check (bmr_method in ('mifflin', 'katch'))", ...TARGET_GRANTS,
      ...["initial_tdee_kcal", "bmr_kcal", "bmr_method", "activity_model_version", "derivation_version"]
        .map((c) => `''${c}'', v_active.${c}`),
      "    initial_tdee_kcal, bmr_kcal, bmr_method, activity_model_version, derivation_version,\n" +
        "    input_activity_level, input_goal, formula_name, kcal_min_source)"],
    match: ["initial_tdee_kcal", "bmr_kcal", "bmr_method", "activity_model_version", "derivation_version"]
      .map((c) => new RegExp(`add column ${c} (integer|text)`)),
    noMatch: [/not null|update (public\.)?target_profiles/i], counts: [[/does not occur exactly once/g, 2]],
  }, { has: ["app.allow_down_data_loss", ...TARGET_GRANTS],
    order: ["execute definition", "execute replace(definition, added, '')", "drop column derivation_version"] }],
  ["20261120090000_user_dietary_profiles.sql", false, {
    has: ["alter table user_dietary_profiles enable row level security", "primary key (user_id, profile_id)",
      "alter table user_dietary_profiles force row level security", "grant all on table user_dietary_profiles to service_role",
      "using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))", "check (jsonb_typeof(rules) = 'array')",
      "check (jsonb_typeof(options) = 'object')",
      "check (source in ('user_stated', 'clinician_directed_per_user', 'coach_suggested_confirmed'))"],
    match: [/create policy user_dietary_profiles_service_role[\s\S]*?to service_role/, /confirmed_at timestamptz not null,/],
    order: ["revoke all on table user_dietary_profiles from public, anon, authenticated",
      "grant select, insert, update, delete on table user_dietary_profiles to authenticated"],
  }, { has: ["drop table if exists user_dietary_profiles"] }],
];

describe("static migration SQL specs", () => {
  it.each(PAIR_SPECS)("%s", (file, strip, upSpec, downSpec) => {
    const [up, down] = strip ? migPair(file).map(sqlCode) : migPair(file);
    check(up, upSpec, `${file} up`);
    check(down, downSpec, `${file} down`);
  });
  it("extra invariants: allergen_evidence_review, rev guards, occasion, sex split, down comments", () => {
    const [revUp, revDown] = migPair("20261212090000_allergen_evidence_review.sql").map(sqlCode);
    const rvRe = (t: string) => new RegExp(`raise exception '20261212090000_allergen_evidence_review: ${t}'`);
    check(revUp, { has: ["add column reviewed_at timestamptz null", "add column reviewed_by text null",
      "check ((reviewed_at is null) = (reviewed_by is null))"],
    match: [/old\.level = 'listed' and old\.source = 'jev'/, /new\.source in \('label', 'ingredients', 'legacy'\)/,
      rvRe("already applied"), rvRe("food_allergen_evidence is missing"), /new\.level in \('listed', 'not_listed'\)/,
      /new\.reviewed_at is distinct from old\.reviewed_at/, /before delete on public\.food_allergen_evidence/,
      /if old\.level = 'listed' and old\.source = 'jev' then/, /before truncate on public\.food_allergen_evidence/,
      /not exists \(select 1 from auth\.users u where u\.id = old\.user_id\)/],
    noMatch: [/\b(delete from|update (public\.)?food_allergen_evidence|insert into)\b/i] });
    const body = revUp.slice(revUp.indexOf("create or replace function public._p13_monotonic_allergen_evidence()"));
    const held = body.slice(body.indexOf("if v_held then"), body.indexOf("end if;", body.indexOf("if v_held then")));
    check(body, { match: [/v_held := old\.level = 'listed' and old\.source = 'jev';/, /v_review := v_held/,
      /new\.reviewed_by is not null/], order: ["if v_review then", "if v_held then",
      "_p13_allergen_evidence_rank(new.level)"] });
    check(held, { has: ["return new;", ...["level", "label_complete", "source", "reviewed_at", "reviewed_by"]
      .map((c) => `new.${c} := old.${c};`)] });
    check(revUp.slice(revUp.indexOf("if public._p13_allergen_evidence_rank(new.level)")),
      { match: [/new\.level := old\.level;/, /new\.source := old\.source;/] });
    check(revDown, { has: ["create or replace function public._p13_monotonic_allergen_evidence()",
      "drop column if exists reviewed_by", "drop column if exists reviewed_at",
      "drop trigger if exists food_allergen_evidence_hold_delete",
      "drop trigger if exists food_allergen_evidence_no_truncate"], not: ["new.source := old.source"] });
    const [dupUp, dupDown] = migPair("20261016090000_duplicate_groups_no_rev_regression.sql");
    check(sqlCode(dupUp), { has: [REV_GUARD, FP_CONFLICT, "p_entity = 'gut_log'", "p_entity = 'recipes'"] });
    check(sqlCode(readMig("20261014090001_fix_duplicate_groups_fingerprint_conflict.sql")),
      { has: [FP_CONFLICT], not: [REV_GUARD] });
    check(sqlCode(dupDown), { has: [FP_CONFLICT], not: [REV_GUARD] });
    expect(dupDown).toMatch(/regression|revert|backwards/i);
    expect(readDown("20261017090000_plan_days_item_overrides.sql")).toMatch(/edit|override/i);
    const [wUp, wDown] = migPair("20261016090100_water_log_allow_correction.sql");
    check(sqlCode(wUp), { not: ["greatest(water_log.cups"],
      has: ["set cups = excluded.cups, rev = excluded.rev", "where water_log.rev < excluded.rev", REV_GUARD] });
    check(sqlCode(wDown), { has: ["greatest(water_log.cups"] }); expect(wDown).toMatch(/correct/i);
    const [oUp, oDown] = migPair("20261210090200_log_entries_occasion.sql");
    check(oUp, { has: ["add column if not exists occasion text", "check ((occasion is null) = (occasion_source is null))",
      "check (occasion in ('breakfast', 'lunch', 'dinner', 'snack', 'other'))",
      "add column if not exists occasion_source text", "check (occasion_source in ('slot_clock', 'override', 'user'))",
      "before update of slot, local_date, eaten_at, tz on log_entries", "new.occasion := null;",
      "new.occasion_source := null;",
      "new.slot is distinct from old.slot or new.local_date is distinct from old.local_date",
      "or new.eaten_at is distinct from old.eaten_at or new.tz is distinct from old.tz",
      "and not (new.occasion_source = 'user' and new.occasion is not null",
      "revoke all on function public.log_entries_occasion_on_move() from public, anon, authenticated;"] });
    check(sqlCode(oUp), { noMatch: [/occasion(_source)? text[^,;]*not null|update\s+log_entries|security definer/i] });
    check(sqlCode(oDown), { noMatch: [/grant[^;]*(authenticated|anon|public)/i] });
    check(oDown, { has: ["drop index if exists log_entries_occasion_window;",
      "drop trigger if exists log_entries_occasion_on_move on log_entries;",
      "drop function if exists public.log_entries_occasion_on_move();",
      "drop column if exists occasion_source, drop column if exists occasion;"] });
    const [sUp, sDown] = migPair("20261224090000_user_settings_sex_unspecified.sql");
    const [vUp, vDown] = migPair("20261224090100_user_settings_sex_unspecified_validate.sql");
    check(sUp, { has: ["drop constraint if exists user_settings_sex_check"],
      match: [/add constraint user_settings_sex_check\s*\n\s*check \(sex in \('female', 'male', 'unspecified'\)\) not valid/] });
    expect(vUp).toContain("validate constraint user_settings_sex_check");
    check(vDown, { has: ["sex = 'unspecified'", "raise exception"],
      match: [/check \(sex in \('female', 'male'\)\) not valid/], noMatch: [/\bvalidate constraint\b/] });
    check(sDown, { has: ["validate constraint user_settings_sex_check"], noMatch: [/(drop|add) constraint/] });
  });
  it("20261209090300 & 20261231100000 recipe_accept patches round-trip byte for byte", () => {
    const [kUp, kDown] = migPair("20261209090300_recipe_accept_keeps_selection.sql");
    const orig = recipeBody();
    expect([lits(kUp, "anchors").length, lits(kUp, "replacements").length]).toEqual([2, 2]);
    expect(orig).not.toContain("kept selection changed");
    check(kUp, { has: ["if position('kept selection changed' in definition) > 0 then", "to authenticated;"],
      counts: [[/does not occur exactly once/g, 1]] });
    const afterK = replay(orig, kUp);
    const [kept, base] = [afterK.indexOf("if v_choice ? 'keptSelectionId' then"),
      afterK.indexOf("v_baseline := v_choice->'slotBaseline';")];
    check(afterK, { has: ["(v_preview.kind = 'shopping' or (v_choice ? 'expectedSelectionId'"] });
    expect(kept > 0 && kept < base).toBe(true);
    check(afterK.slice(kept, base), { has: ["continue;", "v_selection.superseded_at is not null"] });
    const guard = afterK.indexOf("raise exception 'accepted selection changed'");
    expect(guard > 0 && guard < afterK.indexOf("insert into public.recipe_plan_selections")).toBe(true);
    expect(roundTripDown(afterK, kUp, kDown, "kept selection changed")).toBe(orig);
    const [uUp, uDown] = migPair("20261231100000_recipe_accept_unknown_need_stock.sql");
    expect([lits(uUp, "anchors").length, lits(uUp, "replacements").length]).toEqual([3, 3]);
    expect(afterK).not.toContain("W024 (audit A049)");
    check(uUp, { has: ["if position('W024 (audit A049)' in definition) > 0 then",
      "set local lock_timeout = '3s';", "to authenticated;"] });
    const afterU = replay(afterK, uUp);
    check(afterU, { has: ["checked=case when need_grams is null or v_expected_line->>'needGrams' is null",
      "else least(v_window_need,v_stock_remaining) end;"], not: ["confirmed_stock_grams=least("],
    noMatch: [/^\s+least\(\(v_expected_line->>'needGrams'\)::numeric,v_stock\),$/m],
    counts: [["case when v_expected_line->>'needGrams' is null then null", 2]] });
    expect(roundTripDown(afterU, uUp, uDown, "W024 (audit A049)")).toBe(afterK);
  });
  it("W070 telemetry lockdown migrations & drift helpers", () => {
    const names = ["20270105140000_telemetry_service_writers", "20270105140100_client_timings_checks_not_valid",
      "20270105140200_client_timings_checks_validate", "20270105140300_telemetry_insert_lockdown"];
    const [wRaw, nv, val, lockRaw] = names.map((n) => readMig(`${n}.sql`));
    const downs = names.map((n) => readDown(`${n}.sql`));
    for (const s of [wRaw, nv, val, lockRaw, ...downs]) expect(s).toContain("set local lock_timeout = '3s';");
    const w = sqlCode(wRaw);
    for (const fn of ["record_food_signals_for", "record_onboarding_events_for"]) {
      const def = `function public\\.${fn}\\(p_user_id uuid, p_events jsonb\\)` +
        `[\\s\\S]*?security definer set search_path = ''`;
      check(w, { has: [`revoke all on function public.${fn}(uuid, jsonb) from public, anon, authenticated;`,
        `grant execute on function public.${fn}(uuid, jsonb) to service_role;`], match: [new RegExp(def)] });
    }
    expect(w).not.toMatch(/auth\.uid\(\)/);
    const [, nvDown, vDown] = downs.map(sqlCode);
    for (const c of ["client_timings_path_check", "client_timings_step_check"]) {
      const nvRe = `drop constraint if exists ${c},\\s*add constraint ${c}\\s*check \\([^;]*?\\) not valid`;
      expect(sqlCode(nv)).toMatch(new RegExp(nvRe));
      expect(sqlCode(val)).toContain(`alter table public.client_timings validate constraint ${c};`);
      expect(vDown).toMatch(new RegExp(`add constraint ${c}\\s*check \\([^;]*?\\) not valid`));
      expect(nvDown).toContain(`alter table public.client_timings validate constraint ${c};`);
    }
    expect(nvDown).not.toMatch(/add constraint|drop constraint/);
    check(sqlCode(lockRaw), { has: ["has_any_column_privilege('authenticated'",
      ...["client_timings", "food_signal_events", "onboarding_events"].flatMap((t) => [
        `revoke insert on table public.${t} from authenticated;`, `drop policy if exists ${t}_insert on public.${t};`]),
      ...["record_food_signals", "record_onboarding_events"]
        .map((fn) => `revoke execute on function public.${fn}(jsonb) from public, anon, authenticated;`)],
    noMatch: [/grant [^;]* to authenticated/] });
    expect(wRaw).toContain("apply to production BEFORE the W070 code");
    expect(lockRaw).toContain("apply to production AFTER the W070 code deploys, never before");
    expect(versionFromFilename("20261014090001_fix_duplicate_groups.sql")).toBe("20261014090001");
    for (const f of ["README.md", "down", "no_leading_timestamp.sql"]) expect(versionFromFilename(f)).toBeNull();
    const d1 = "20260101000000", d2 = "20260102000000", d3 = "20269999000000";
    const drift = ["20261013090200", "20261014090000", "20261014090001", "20261015000000"];
    const cases: [string[], string[], object][] = [
      [[d1, d2], [d1, d2], { missing: [], unknown: [], clean: true }],
      [["20261013090000", ...drift], ["20261013090000"], { missing: drift, unknown: [], clean: false }],
      [[d1], [d1, d3], { missing: [], unknown: [d3], clean: false }],
      [[d2, d1], [d1, d2], { missing: [], unknown: [], clean: true }],
      [[d1], [], { missing: [d1], unknown: [], clean: false }]];
    for (const [repo, applied, expected] of cases) expect(diffMigrations(repo, applied)).toEqual(expected);
  });
});
