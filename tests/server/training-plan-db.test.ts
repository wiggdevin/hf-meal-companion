import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { readTrainingPlan, saveTrainingPlan } from "@/lib/server/training-plan";
import { buildProgramFromTemplate } from "@/lib/training/program-builder";
import { anonClient, createTestUsers, HAS_BRANCH, HAS_DB, runSql } from "../helpers/supabase";
import { migPair, sqlCode } from "../migrations/_sql-read";
import { expectHttpError } from "./_helpers";

const [UP, DOWN] = migPair("20270130090000_training_plans.sql");
type Doc = Record<string, unknown>;
const program = JSON.parse(JSON.stringify(buildProgramFromTemplate("strength-foundation", { today: "2027-03-10", days: 3 }))) as Doc;
const week = { start: "2027-03-10", count: 3, name: "Strength 💪" };

describe("training_plans migration text", () => {
  it("adds one table that only its owner reaches, touches nothing else, and can be undone", () => {
    const up = sqlCode(UP);
    for (const sql of ["set local lock_timeout = '3s';", "user_id uuid primary key references auth.users(id) on delete cascade",
      "alter table public.training_plans enable row level security", "revoke all on table public.training_plans from public, anon, authenticated",
      "grant select, insert, update on table public.training_plans to authenticated"]) expect(up).toContain(sql);
    expect(up.match(/user_id = \(select auth\.uid\(\)\)/g)).toHaveLength(4);
    expect(up.match(/public\.(?!training_plans\b)\w+/g)).toBeNull();
    expect(DOWN).toContain("drop table if exists public.training_plans;");
  });
});

it.skipIf(!HAS_BRANCH)("keeps one plan an account by revision, and lets no account near another's", async () => {
  const { a, b, admin } = await createTestUsers();
  const clear = async () => {
    const { error } = await admin.from("training_plans").delete().in("user_id", [a.userId, b.userId]);
    if (error) throw error;
  };
  const save = (w: { client: SupabaseClient; userId: string }, baseRev: number, content: { program: Doc | null; week: typeof week | null } = { program, week }) =>
    saveTrainingPlan(w.client, w.userId, { baseRev, ...content });
  await clear(); try {
    expect(await readTrainingPlan(a.client, a.userId)).toBeNull();
    expect(await save(a, 0)).toEqual({ rev: 1, program, week });
    expect([await save(a, 0), await readTrainingPlan(a.client, a.userId)]).toEqual([{ rev: 1, program, week }, { rev: 1, program, week }]);
    expect(await save(a, 1, { program: null, week })).toEqual({ rev: 2, program: null, week });
    await expectHttpError(save(a, 1), 409, "stale");
    await expectHttpError(save(a, 0), 409, "stale");
    expect(await readTrainingPlan(b.client, b.userId)).toBeNull();
    const seen = await b.client.from("training_plans").select("user_id").eq("user_id", a.userId);
    const wrote = await b.client.from("training_plans").update({ week: null, rev: 9 }).eq("user_id", a.userId).select("user_id");
    expect([seen.error, seen.data, wrote.error, wrote.data]).toEqual([null, [], null, []]);
    expect((await b.client.from("training_plans").insert({ user_id: a.userId, week })).error).not.toBeNull();
    expect((await a.client.from("training_plans").delete().eq("user_id", a.userId)).error).not.toBeNull();
    expect((await anonClient().from("training_plans").select("user_id")).error).not.toBeNull();
    expect(await save(b, 0, { program: null, week: null })).toEqual({ rev: 1, program: null, week: null });
    expect(await readTrainingPlan(a.client, a.userId)).toEqual({ rev: 2, program: null, week });
    for (const bad of [{ program: [] }, { program: { x: "y".repeat(66_000) } }, { week: { x: "y".repeat(1_100) } }, { rev: 0 }]) {
      expect((await admin.from("training_plans").update(bad).eq("user_id", a.userId)).error, Object.keys(bad)[0]).not.toBeNull();
    }
  } finally { await clear(); }
});

it.skipIf(!HAS_DB)("runs twice, goes away, and comes again (rolled back)", () => {
  const there = (label: string) => `select '${label}:' || (to_regclass('public.training_plans') is not null);`;
  const out = runSql(["begin;", UP, there("twice"), DOWN, there("down"), UP, there("again"), "rollback;"].join("\n"));
  expect(out.split("\n").filter((l) => /^\w+:(true|false)$/.test(l))).toEqual(["twice:true", "down:false", "again:true"]);
});
