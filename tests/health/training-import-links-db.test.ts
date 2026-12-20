/** JADOS 05a watch-workout import links (migration 20270118090000_jados_training_import_links.sql). */
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { summarizeWorkouts } from "@/lib/health/workouts";
import { getSessionImportLink, linkSessionImport, unlinkSessionImport } from "@/lib/server/training-import-links";
import { createSession } from "@/lib/server/training-sessions";
import { listWorkouts } from "@/lib/server/workouts";
import { adminClient, createTestUsers, HAS_BRANCH, HAS_DB, resetUser } from "../helpers/supabase";
import { readMigration, runRolledBack, trainingClock } from "./_migrations_harness";

const { up: UP, down: DOWN } = readMigration("20270118090000_jados_training_import_links");
const code = UP.replace(/--.*$/gm, "");
const { NOW, at, op, start } = trainingClock("2027-03-10T18:00:00.000Z");

describe("training_import_links migration text", () => {
  it("defines two tables, one security-invoker function, owner RLS, indexes, and grants", () => {
    const names = (re: RegExp) => [...code.matchAll(re)].map((m) => m[1]);
    const tables = ["training_import_links", "training_import_link_requests"];
    expect(names(/create table if not exists public\.(\w+)/g)).toEqual(tables);
    expect(names(/create or replace function public\.(\w+)/g)).toEqual(["set_training_import_link"]);
    expect(names(/alter table public\.(\w+)/g)).toEqual(tables);
    expect(code).not.toMatch(/create (or replace )?trigger|security definer/i);
    for (const pattern of [
      /returns text language plpgsql security invoker set search_path = ''/,
      /create index if not exists training_import_links_workout_idx\s+on public\.training_import_links \(workout_id\)/,
      /training_import_links_one_workout\s+on public\.training_import_links \(user_id, workout_id\)\s+where status = 'linked'/,
      /training_import_links_one_session\s+on public\.training_import_links \(user_id, session_id\)\s+where status = 'linked'/,
      /revoke all on function public\.set_training_import_link\(uuid, uuid, text, text\) from public, anon, authenticated;/,
      /grant execute on function public\.set_training_import_link\(uuid, uuid, text, text\) to authenticated;/,
    ]) expect(code).toMatch(pattern);
    for (const name of ["function if exists public.set_training_import_link(uuid, uuid, text, text)",
      "table if exists public.training_import_link_requests", "table if exists public.training_import_links"]) {
      expect(DOWN).toContain(`drop ${name};`);
    }
  });
});

describe.skipIf(!HAS_DB)("training_import_links migration (rolled back)", () => {
  it("applies cleanly over itself and rolls back cleanly with its down file", () => {
    const reg = (cls: boolean, name: string, isNull: boolean) =>
      `(${cls ? "to_regclass" : "to_regprocedure"}('${name}') is ${isNull ? "" : "not "}null)::text`;
    const out = runRolledBack([
      UP, UP, `select 'up:' || ${[reg(true, "public.training_import_links", false),
        reg(true, "public.training_import_link_requests", false),
        reg(false, "public.set_training_import_link(uuid,uuid,text,text)", false)].join(" || ")};`,
      DOWN, `select 'down:' || ${[reg(true, "public.training_import_links", true),
        reg(true, "public.training_import_link_requests", true),
        reg(false, "public.set_training_import_link(uuid,uuid,text,text)", true),
        reg(true, "public.training_sessions", false), reg(true, "public.health_workouts", false)].join(" || ")};`,
    ]);
    expect(out.split("\n").filter((l) => /^(up|down):/.test(l))).toEqual(["up:truetruetrue", "down:truetruetruetruetrue"]);
  });
});

describe.skipIf(!HAS_BRANCH)("training import links on a real database", () => {
  let a: { client: SupabaseClient; userId: string }, b: { client: SupabaseClient; userId: string };
  beforeAll(async () => { ({ a, b } = await createTestUsers()); });
  beforeEach(async () => { await Promise.all([resetUser(a.userId), resetUser(b.userId)]); });
  const link = (sid: string, wid: string, rid = randomUUID()) => linkSessionImport(a.client, a.userId, sid, wid, rid);
  const count = async () => summarizeWorkouts(await listWorkouts(a.client, a.userId, "2027-03-10", "2027-03-10")).sessions;
  async function seed(owner: string, fromMin = 0, toMin = 60) {
    const [admin, sourceId, workoutId] = [adminClient(), randomUUID(), randomUUID()];
    const s = await admin.from("health_sources").insert({ id: sourceId, user_id: owner, kind: "apple_healthkit", device_label: "Watch" });
    if (s.error) throw s.error;
    const w = await admin.from("health_workouts").insert({ id: workoutId, user_id: owner, source_id: sourceId,
      vendor_workout_id: `db-wk-${workoutId}`, modality: "hiit", start_time: at(fromMin), end_time: at(toMin),
      tz: "America/New_York", active_kcal: 320 });
    if (w.error) throw w.error;
    return workoutId;
  }

  it("links/unlinks idempotently, enforces 1:1 uniqueness, and ignores deleted imports", async () => {
    const [s1, s2] = [start(), start(120)];
    await createSession(a.client, a.userId, s1, [op("finish", 60)], NOW);
    await createSession(a.client, a.userId, s2, [op("finish", 180)], NOW);
    const [w1, w2, rid] = [await seed(a.userId), await seed(a.userId, 120, 180), randomUUID()];
    expect(await link(s1.id, w1, rid)).toMatchObject({ status: "applied", linked: { id: w1 } });
    expect(await link(s1.id, w1, rid)).toMatchObject({ status: "replayed", linked: { id: w1 } });
    await expect(link(s2.id, w1)).rejects.toMatchObject({ status: 409, code: "import_already_linked" });
    await expect(link(s1.id, w2)).rejects.toMatchObject({ status: 409, code: "session_already_linked" });
    expect(await count()).toBe(3);
    await unlinkSessionImport(a.client, a.userId, s1.id, w1, randomUUID());
    expect([await getSessionImportLink(a.client, a.userId, s1.id), await count()]).toEqual([expect.objectContaining({ linked: null }), 4]);

    await resetUser(a.userId);
    const sGone = start();
    await createSession(a.client, a.userId, sGone, [op("finish", 60)], NOW);
    const gone = await seed(a.userId);
    const next = await seed(a.userId, 5, 55);
    await link(sGone.id, gone);
    const del = await adminClient().from("health_workouts").update({ deleted_at: at(90) }).eq("id", gone);
    if (del.error) throw del.error;
    expect(await getSessionImportLink(a.client, a.userId, sGone.id)).toMatchObject({ linked: null, candidates: [{ id: next }] });
    expect(await link(sGone.id, next)).toMatchObject({ status: "applied", linked: { id: next } });
  });

  it("another account cannot link or unlink a session or import through the function", async () => {
    const [sA, sB] = [start(), start()];
    await createSession(a.client, a.userId, sA, [op("finish", 60)], NOW);
    await createSession(b.client, b.userId, sB, [op("finish", 60)], NOW);
    const [wA, wB] = [await seed(a.userId), await seed(b.userId)];
    const call = (who: SupabaseClient, p_session_id: string, p_workout_id: string, p_action: "link" | "unlink") =>
      who.rpc("set_training_import_link", { p_session_id, p_workout_id, p_action, p_request_id: randomUUID() });
    expect([(await call(b.client, sA.id, wA, "link")).error?.message, (await call(b.client, sA.id, wB, "link")).error?.message,
      (await call(b.client, sB.id, wA, "link")).error?.message]).toEqual(["session_not_found", "session_not_found", "workout_not_found"]);
    expect([await call(a.client, sA.id, wA, "link"), await call(b.client, sA.id, wA, "unlink")])
      .toMatchObject([{ data: "applied" }, { error: { message: "session_not_found" } }]);
    expect(await getSessionImportLink(a.client, a.userId, sA.id)).toMatchObject({ linked: { id: wA } });
  });
});
