// Refuses any non-local database before anything else runs (PR #247 review r9).
import "./local-only";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HAS_BRANCH, HAS_DB, ensureUser, resetUser, runSql, type TestUser } from "../helpers/supabase";
import { readUp } from "./_grant-helpers";

const sql = readUp("20261103090100_same_owner_references");
const LOCKED = ["log_items", "favorites_meal_items", "recipe_items", "user_food_prefs",
  "favorites_foods", "favorites_recipes", "duplicate_group_members", "duplicate_groups",
  "media_objects", "coach_messages", "ingest_events", "health_samples", "target_proposals",
  "food_refs", "user_foods", "log_entries", "recipes", "recipe_revisions", "favorites_meals",
  "coach_threads", "ai_calls", "health_sources", "expenditure_estimates"];

describe("the migration locks before it scans", () => {
  it("locks every affected table, scans, and installs the triggers in one DO block", () => {
    const lock = sql.search(/lock table[^;]*in share row exclusive mode'?;/i);
    expect(lock).toBeGreaterThan(-1);
    const stmt = sql.slice(lock, sql.indexOf(";", lock));
    for (const t of LOCKED) expect([t, stmt.includes(`public.${t}`)]).toEqual([t, true]);
    const [block, scan, last] = [sql.lastIndexOf("do $$", lock), sql.indexOf("select string_agg", lock), sql.lastIndexOf("create trigger")];
    expect(block > -1 && lock < scan && scan < last).toBe(true);
    expect(sql.slice(block, last)).not.toContain("end $$");
  });
});
describe.skipIf(!HAS_DB || !HAS_BRANCH)("the migration on a live database", () => {
  let [a, b] = [{} as TestUser, {} as TestUser];
  beforeAll(async () => { [a, b] = await Promise.all([ensureUser("a"), ensureUser("b")]); });
  afterAll(async () => { await Promise.all([resetUser(a.id), resetUser(b.id)]); });
  it("holds locks until commit and refuses existing cross-account rows", () => {
    const held = runSql(`begin; ${sql} select 'held:' || count(*) from pg_locks l join pg_class c on c.oid = l.relation where
      l.pid = pg_backend_pid() and l.mode = 'ShareRowExclusiveLock' and c.relnamespace = 'public'::regnamespace and
      c.relname in (${LOCKED.map((t) => `'${t}'`).join(",")}); rollback;`);
    expect(Number((held.split("\n").find((l) => l.startsWith("held:")) ?? "").slice(5))).toBe(LOCKED.length);
    const thread = crypto.randomUUID();
    expect(() => runSql(`begin; alter table public.coach_messages disable trigger same_owner; insert into public.coach_threads
      (id, user_id) values ('${thread}', '${a.id}'); insert into public.coach_messages (thread_id, user_id, role, seq) values
      ('${thread}', '${b.id}', 'user', 1); alter table public.coach_messages enable trigger same_owner; ${sql} rollback;`))
      .toThrow(/same_owner_references: .*coach_messages\.user_id=1/);
    expect(runSql(`select count(*) from public.coach_threads where id = '${thread}'`)).toBe("0");
  });
});
