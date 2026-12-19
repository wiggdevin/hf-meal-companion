/** Phase 18 W2b DB-test helpers for the migrated local stack (`SUPABASE_TEST_DB_URL`). */
import { spawn } from "node:child_process";
import { pgEnvFromUrl, runSql } from "./supabase";
const users: string[] = [];
export const dropAccounts = (): void => {
  if (users.length) runSql(`delete from auth.users where id in (${users.map((u) => `'${u}'`).join(",")})`); users.length = 0;
};
export function account(): string {
  const id = crypto.randomUUID(); users.push(id);
  runSql(`insert into auth.users (id, email) values ('${id}', 'w2b-${id}@example.test');
    insert into public.user_settings (user_id, first_opened_at, diet_prefs)
      values ('${id}', now(), '{"flags": [], "water": {"unit": "oz"}}'::jsonb);
    insert into public.constraint_profiles (user_id, avoid_allergens, banned_categories) values ('${id}', '{}', '{}');`);
  return id;
}
const asAuth = (u: string, sql: string) => `set local role authenticated; set local request.jwt.claim.sub = '${u}';
  set local request.jwt.claims = '{"sub": "${u}", "role": "authenticated"}'; ${sql};`;
export const asUser = (user: string, sql: string): string => runSql(`begin; ${asAuth(user, sql)} commit;`);
/** Restores owner UPDATE on user_settings inside a rolled-back tx to reach column guards (W018). */
export const asUserWithSettingsGrant = (user: string, sql: string): string => runSql(
  `begin; grant update on public.user_settings to authenticated;
  create policy user_settings_test_update on public.user_settings for update to authenticated
    using (user_id = (select auth.uid())) with check (user_id = (select auth.uid())); ${asAuth(user, sql)} rollback;`);
export const rules = (u: string) =>
  Number(runSql(`select coalesce((select rules_rev from public.account_rules_clock where user_id = '${u}'), 0)`));
export const evidence = () => Number(runSql("select evidence_rev from public.evidence_clock where id = 1"));
export const world = (u: string) => runSql(`select food_world from public.user_settings where user_id = '${u}'`);
export const marker = (u: string) => runSql(`select condition_review_required from public.constraint_profiles where user_id = '${u}'`);
export const moves = (user: string, write: () => unknown): number => { const b = rules(user); write(); return rules(user) - b; };
export const step = (sql: string): number => { const b = evidence(); runSql(sql); return evidence() - b; };
export function catalogRevision(): { id: string; drop: () => void } {
  const tag = crypto.randomUUID();
  const id = runSql(`with v as (insert into public.catalog_versions (source, version_label)
      values ('fdc_sr_legacy', 'w2b-${tag}') returning id),
    f as (insert into public.catalog_foods (source, source_id) values ('fdc_sr_legacy', 'w2b-${tag}') returning id)
    insert into public.catalog_food_revisions (description, catalog_food_id, catalog_version_id, quality_class, content_hash)
      select 'W2b bread', f.id, v.id, 'survey', 'w2b-${tag}' from f, v returning id`).split("\n")[0];
  return { id, drop: () => runSql(`delete from public.catalog_food_revisions where id = ${id};
    delete from public.catalog_foods where source_id = 'w2b-${tag}';
    delete from public.catalog_versions where version_label = 'w2b-${tag}';`) };
}
export const background = (sql: string): Promise<{ code: number | null; err: string }> => new Promise((resolve) => {
  const child = spawn("psql", ["-v", "ON_ERROR_STOP=1", "-At", "-c", sql],
    { env: { ...process.env, ...pgEnvFromUrl(process.env.SUPABASE_TEST_DB_URL ?? "") } });
  let err = ""; child.stderr.on("data", (chunk) => { err += String(chunk); });
  child.on("close", (code) => resolve({ code, err }));
});
export function userFood(owner: string, name: string): { foodId: string; refId: string } {
  const [foodId, refId] = [crypto.randomUUID(), crypto.randomUUID()];
  runSql(`insert into public.user_foods (id, user_id, name, kind, per_100g)
      values ('${foodId}', '${owner}', '${name}', 'custom', '{"protein": 10, "carbohydrate": 10, "fat_total": 1}');
    insert into public.food_refs (id, kind, user_food_id) values ('${refId}', 'user', '${foodId}');`);
  return { foodId, refId };
}
