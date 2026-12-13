/**
 * JADOS 05a explicit watch-workout import links (migration 20270118090000_jados_training_import_links.sql).
 *
 * The first block checks the SQL migration text and always runs. The database blocks run against a
 * real local Postgres / PostgREST (following tests/health/training-store-db.test.ts) and skip when
 * no test database is configured.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { summarizeWorkouts } from "@/lib/health/workouts";
import {
  getSessionImportLink, linkSessionImport, unlinkSessionImport,
} from "@/lib/server/training-import-links";
import { createSession } from "@/lib/server/training-sessions";
import { listWorkouts } from "@/lib/server/workouts";
import { trainingOpSchema, type TrainingOp, type TrainingStart } from "@/lib/training/schema";
import { adminClient, createTestUsers, HAS_BRANCH, HAS_DB, resetUser, runSql } from "../helpers/supabase";

const UP = readFileSync("supabase/migrations/20270118090000_jados_training_import_links.sql", "utf8");
const DOWN = readFileSync("supabase/migrations/down/20270118090000_jados_training_import_links.down.sql", "utf8");
const code = UP.replace(/--.*$/gm, "");

const BASE = Date.parse("2027-03-10T18:00:00.000Z");
const at = (minutes: number) => new Date(BASE + minutes * 60_000).toISOString();
const NOW = new Date(BASE + 24 * 3_600_000);
const op = (type: string, minutes: number, rest: Record<string, unknown> = {}): TrainingOp =>
  trainingOpSchema.parse({ opId: randomUUID(), type, at: at(minutes), ...rest });
const start = (minutes = 0): TrainingStart =>
  ({ id: randomUUID(), kind: "lift", origin: "web", tz: "America/New_York", startedAt: at(minutes) });

describe("training_import_links migration text", () => {
  it("adds two tables and one security-invoker function, touching no existing table", () => {
    expect([...code.matchAll(/create table if not exists public\.(\w+)/g)].map((m) => m[1]))
      .toEqual(["training_import_links", "training_import_link_requests"]);
    expect([...code.matchAll(/create or replace function public\.(\w+)/g)].map((m) => m[1]))
      .toEqual(["set_training_import_link"]);
    expect(code).not.toMatch(/create (or replace )?trigger|security definer/i);
    expect([...code.matchAll(/alter table public\.(\w+)/g)].map((m) => m[1]))
      .toEqual(["training_import_links", "training_import_link_requests"]);
  });

  it("sets fixed search_path, owner RLS, partial unique indexes, FK index and authenticated-only execute", () => {
    expect(code).toMatch(/returns text language plpgsql security invoker set search_path = ''/);
    expect(code).toMatch(/create index if not exists training_import_links_workout_idx\s+on public\.training_import_links \(workout_id\)/);
    expect(code).toMatch(/create unique index if not exists training_import_links_one_workout\s+on public\.training_import_links \(user_id, workout_id\)\s+where status = 'linked'/);
    expect(code).toMatch(/create unique index if not exists training_import_links_one_session\s+on public\.training_import_links \(user_id, session_id\)\s+where status = 'linked'/);
    expect(code).toMatch(/revoke all on function public\.set_training_import_link\(uuid, uuid, text, text\) from public, anon, authenticated;/);
    expect(code).toMatch(/grant execute on function public\.set_training_import_link\(uuid, uuid, text, text\) to authenticated;/);
    expect(DOWN).toContain("drop function if exists public.set_training_import_link(uuid, uuid, text, text);");
    expect(DOWN).toContain("drop table if exists public.training_import_link_requests;");
    expect(DOWN).toContain("drop table if exists public.training_import_links;");
  });
});

describe.skipIf(!HAS_DB)("training_import_links migration (rolled back)", () => {
  it("applies cleanly over itself and rolls back cleanly with its down file", () => {
    const out = runSql([
      "begin;",
      UP,
      UP,
      "select 'up:' || (to_regclass('public.training_import_links') is not null)::text"
        + " || (to_regclass('public.training_import_link_requests') is not null)::text"
        + " || (to_regprocedure('public.set_training_import_link(uuid,uuid,text,text)') is not null)::text;",
      DOWN,
      "select 'down:' || (to_regclass('public.training_import_links') is null)::text"
        + " || (to_regclass('public.training_import_link_requests') is null)::text"
        + " || (to_regprocedure('public.set_training_import_link(uuid,uuid,text,text)') is null)::text"
        + " || (to_regclass('public.training_sessions') is not null)::text"
        + " || (to_regclass('public.health_workouts') is not null)::text;",
      "rollback;",
    ].join("\n"));
    const lines = out.split("\n").filter((l) => l.startsWith("up:") || l.startsWith("down:"));
    expect(lines).toEqual(["up:truetruetrue", "down:truetruetruetruetrue"]);
  });
});

describe.skipIf(!HAS_BRANCH)("training import links on a real database", () => {
  let a: { client: SupabaseClient; userId: string };
  let b: { client: SupabaseClient; userId: string };

  beforeAll(async () => { ({ a, b } = await createTestUsers()); });
  beforeEach(async () => { await Promise.all([resetUser(a.userId), resetUser(b.userId)]); });

  async function seedImport(owner: string, opts: { modality?: string; fromMin?: number; toMin?: number; kcal?: number } = {}) {
    const admin = adminClient();
    const sourceId = randomUUID();
    const s = await admin.from("health_sources").insert({ id: sourceId, user_id: owner, kind: "apple_healthkit", device_label: "Watch" });
    if (s.error) throw s.error;
    const workoutId = randomUUID();
    const w = await admin.from("health_workouts").insert({
      id: workoutId, user_id: owner, source_id: sourceId, vendor_workout_id: `db-wk-${workoutId}`,
      modality: opts.modality ?? "hiit", start_time: at(opts.fromMin ?? 0), end_time: at(opts.toMin ?? 60),
      tz: "America/New_York", active_kcal: opts.kcal ?? 320,
    });
    if (w.error) throw w.error;
    return workoutId;
  }

  it("links and unlinks idempotently, counts once while linked, and enforces one-to-one uniqueness", async () => {
    const s1 = start();
    const s2 = start(120);
    await createSession(a.client, a.userId, s1, [op("finish", 60)], NOW);
    await createSession(a.client, a.userId, s2, [op("finish", 180)], NOW);
    const w1 = await seedImport(a.userId, { modality: "hiit", fromMin: 0, toMin: 60 });
    const w2 = await seedImport(a.userId, { modality: "hiit", fromMin: 120, toMin: 180 });

    const reqId = randomUUID();
    expect(await linkSessionImport(a.client, a.userId, s1.id, w1, reqId))
      .toMatchObject({ status: "applied", linked: { id: w1 } });
    expect(await linkSessionImport(a.client, a.userId, s1.id, w1, reqId))
      .toMatchObject({ status: "replayed", linked: { id: w1 } });
    await expect(linkSessionImport(a.client, a.userId, s2.id, w1, randomUUID()))
      .rejects.toMatchObject({ status: 409, code: "import_already_linked" });
    await expect(linkSessionImport(a.client, a.userId, s1.id, w2, randomUUID()))
      .rejects.toMatchObject({ status: 409, code: "session_already_linked" });

    // s1 + w1 count once; s2 + w2 stay separate (unlinked).
    expect(summarizeWorkouts(await listWorkouts(a.client, a.userId, "2027-03-10", "2027-03-10")).sessions).toBe(3);

    await unlinkSessionImport(a.client, a.userId, s1.id, w1, randomUUID());
    expect(await getSessionImportLink(a.client, a.userId, s1.id)).toMatchObject({ linked: null });
    expect(summarizeWorkouts(await listWorkouts(a.client, a.userId, "2027-03-10", "2027-03-10")).sessions).toBe(4);
  });

  it("a linked import that was deleted no longer holds the session", async () => {
    const s1 = start();
    await createSession(a.client, a.userId, s1, [op("finish", 60)], NOW);
    const gone = await seedImport(a.userId);
    const next = await seedImport(a.userId, { fromMin: 5, toMin: 55 });
    await linkSessionImport(a.client, a.userId, s1.id, gone, randomUUID());
    const del = await adminClient().from("health_workouts").update({ deleted_at: at(90) }).eq("id", gone);
    if (del.error) throw del.error;
    expect(await getSessionImportLink(a.client, a.userId, s1.id)).toMatchObject({ linked: null, candidates: [{ id: next }] });
    expect(await linkSessionImport(a.client, a.userId, s1.id, next, randomUUID()))
      .toMatchObject({ status: "applied", linked: { id: next } });
  });

  it("another account cannot link or unlink a session or import through the function", async () => {
    const sA = start();
    const sB = start();
    await createSession(a.client, a.userId, sA, [op("finish", 60)], NOW);
    await createSession(b.client, b.userId, sB, [op("finish", 60)], NOW);
    const wA = await seedImport(a.userId);
    const wB = await seedImport(b.userId);

    const call = (who: SupabaseClient, sessionId: string, workoutId: string, action: "link" | "unlink") =>
      who.rpc("set_training_import_link", {
        p_session_id: sessionId, p_workout_id: workoutId, p_action: action, p_request_id: randomUUID(),
      });

    // B cannot link A's session with A's import, A's session with B's import, or B's session with A's import.
    expect((await call(b.client, sA.id, wA, "link")).error?.message).toBe("session_not_found");
    expect((await call(b.client, sA.id, wB, "link")).error?.message).toBe("session_not_found");
    expect((await call(b.client, sB.id, wA, "link")).error?.message).toBe("workout_not_found");

    // A links her own pair; B cannot unlink it.
    expect((await call(a.client, sA.id, wA, "link")).data).toBe("applied");
    expect((await call(b.client, sA.id, wA, "unlink")).error?.message).toBe("session_not_found");
    expect(await getSessionImportLink(a.client, a.userId, sA.id)).toMatchObject({ linked: { id: wA } });
  });
});
