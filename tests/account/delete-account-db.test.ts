// Self-serve account deletion against a real database (skipped without SUPABASE_TEST_URL + SUPABASE_TEST_DB_URL).
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminClient, ensureUser, HAS_BRANCH, HAS_DB, runSql } from "../helpers/supabase";
import { accountSnapshot, seed } from "../tenancy/seed";
import manifest from "../tenancy/table-ops.json";

const { deleteAccount } = await import("@/lib/server/account-delete");
const run = HAS_BRANCH && HAS_DB ? describe : describe.skip;
const seeds = Object.values(manifest as Record<string, { seed: string }>).map((v) => v.seed);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
const userIdTables = () => runSql(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
  join pg_attribute a on a.attrelid = c.oid and a.attname = 'user_id' and not a.attisdropped where c.relkind = 'r' order by 1`)
  .split("\n").filter(Boolean);
const rowsOf = (id: string) => Object.fromEntries(userIdTables()
  .map((t) => [t, Number(runSql(`select count(*) from public.${t} where user_id = '${id}'`))] as const).filter(([, n]) => n > 0));
const tablesMatching = (id: string, nonEmpty: boolean) => Object.entries(accountSnapshot(id) as Record<string, unknown[]>)
  .filter(([, rows]) => (nonEmpty ? rows.length > 0 : rows.length === 0)).map(([t]) => t);

run("delete_account on the real schema", () => {
  let admin: SupabaseClient;
  let [doomed, bystander] = ["", ""];
  let bystanderBefore: Record<string, unknown> = {};
  const job = `account-delete-test-${randomUUID()}`;
  beforeAll(async () => {
    admin = adminClient();
    const { data, error } = await admin.auth.admin.createUser({
      email: `delete-${randomUUID()}@meal-companion.test`, password: randomUUID(), email_confirm: true });
    if (error || !data.user) throw error ?? new Error("no user");
    [doomed, bystander] = [data.user.id, (await ensureUser("b")).id];
    for (const id of seeds) await seed(id, doomed);
    runSql(`insert into public.food_facets (food_key, input_hash, facet, rubric_version, p, model, user_id)
      values ('delete-test-${randomUUID()}', '\\x00', 'breakfast', 2, 0.5, 'test', '${doomed}');
      insert into public.food_allergen_evidence (food_key, allergen, level, source, user_id)
      values ('user_food:${randomUUID()}:1', 'dairy', 'listed', 'jev', '${doomed}');
      insert into public.job_cursors (job, period, retry_keys) values ('${job}', '2040-01-01', array['${doomed}', '${bystander}']);
      insert into public.rate_limits (key, window_start, count, expires_at)
      values ('account-delete:${doomed}', now(), 1, now() + interval '1 hour')`);
    for (const name of [`${randomUUID()}.jpg`, `${randomUUID()}.jpg`]) {
      const up = await admin.storage.from("media").upload(`${doomed}/${name}`, new Blob([JPEG], { type: "image/jpeg" }),
        { contentType: "image/jpeg" });
      if (up.error) throw new Error(`upload: ${up.error.message}`);
    }
    bystanderBefore = accountSnapshot(bystander);
  }, 120_000);
  afterAll(() => { if (HAS_DB) runSql(`delete from public.job_cursors where job = '${job}'`); });
  it("seeds every table, removes every row/object/pending key without touching bystander, and repeats as already_gone", async () => {
    expect(tablesMatching(doomed, false)).toEqual([]);
    expect(rowsOf(doomed).food_facets).toBeGreaterThan(0);
    await expect(deleteAccount(admin, doomed)).resolves.toEqual({ status: "deleted" });
    expect([rowsOf(doomed), tablesMatching(doomed, true)]).toEqual([{}, []]);
    const listed = await admin.storage.from("media").list(doomed);
    expect([listed.error, listed.data ?? [],
      runSql(`select array_to_string(retry_keys, ',') from public.job_cursors where job = '${job}'`),
      runSql(`select count(*) from public.rate_limits where key = 'account-delete:${doomed}'`),
      runSql(`select count(*) from auth.users where id = '${doomed}'`), accountSnapshot(bystander)])
      .toEqual([null, [], bystander, "0", "0", bystanderBefore]);
    await expect(deleteAccount(admin, doomed)).resolves.toEqual({ status: "already_gone" });
  }, 60_000);
});
