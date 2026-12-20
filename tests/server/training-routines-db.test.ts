import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { listTrainingRoutines, saveTrainingRoutine } from "@/lib/server/training-routines";
import { anonClient, createTestUsers, HAS_BRANCH } from "../helpers/supabase";
import { expectHttpError } from "./_helpers";

const UP = readFileSync(path.join(process.cwd(), "supabase/migrations/20270120090000_jados_training_routines.sql"), "utf8");
const DOWN = readFileSync(
  path.join(process.cwd(), "supabase/migrations/down/20270120090000_jados_training_routines.down.sql"), "utf8");
describe("training_routines migration text", () => {
  it("defines public.training_routines with owner-only RLS, grants and down script", () => {
    for (const sql of [
      "create table if not exists public.training_routines", "create index if not exists training_routines_user_created",
      "alter table public.training_routines enable row level security",
      "create policy training_routines_owner_read on public.training_routines",
      "create policy training_routines_owner_insert on public.training_routines",
      "create policy training_routines_owner_update on public.training_routines",
      "revoke all on table public.training_routines from public, anon, authenticated",
      "grant select, insert, update on table public.training_routines to authenticated",
      "grant all privileges on table public.training_routines to service_role",
    ]) expect(UP).toContain(sql);
    expect(UP).not.toMatch(/prototype_routines|Local prototype only/i);
    expect(DOWN).toContain("drop table if exists public.training_routines;");
  });
});

it.skipIf(!HAS_BRANCH)("persists routines per account with CAS revisions, idempotent retries, and RLS isolation", async () => {
  const { a, b, admin } = await createTestUsers();
  const clear = async () => {
    const { error } = await admin.from("training_routines").delete().in("user_id", [a.userId, b.userId]);
    if (error) throw error;
  };
  const save = (w: { client: SupabaseClient; userId: string }, id: string, baseRev: number, name: string, exercises: string[]) =>
    saveTrainingRoutine(w.client, w.userId, { id, baseRev, name, exercises });
  await clear(); try {
    expect([await listTrainingRoutines(a.client, a.userId), await listTrainingRoutines(b.client, b.userId)]).toEqual([[], []]);
    const id = randomUUID(); const created = await save(a, id.toUpperCase(), 0, "  Upper A  ", ["  Bench Press ", "Barbell Row  "]);
    expect(created).toEqual({ id, rev: 1, name: "Upper A", exercises: ["Bench Press", "Barbell Row"] });
    expect([await listTrainingRoutines(a.client, a.userId), await save(a, id, 0, "Upper A", ["Bench Press", "Barbell Row"])])
      .toEqual([[created], created]);
    await expectHttpError(save(a, id, 0, "Upper B", ["Bench Press", "Barbell Row"]), 409, "stale");
    const edited = await save(a, id, 1, "Upper Heavy", ["Bench Press", "Barbell Row", "Overhead Press"]);
    expect(edited).toEqual({ id, rev: 2, name: "Upper Heavy", exercises: ["Bench Press", "Barbell Row", "Overhead Press"] });
    expect([await listTrainingRoutines(a.client, a.userId),
      await save(a, id, 1, "Upper Heavy", ["Bench Press", "Barbell Row", "Overhead Press"])]).toEqual([[edited], edited]);
    await expectHttpError(save(a, id, 1, "Stale Name", ["Bench Press"]), 409, "stale");
    await expectHttpError(save(a, id, 0, "Upper Heavy", ["Bench Press", "Barbell Row", "Overhead Press"]), 409, "stale");
    expect([await listTrainingRoutines(a.client, a.userId), await listTrainingRoutines(b.client, b.userId)]).toEqual([[edited], []]);
    const bRead = await b.client.from("training_routines").select("id").eq("id", id);
    const bUpd = await b.client.from("training_routines").update({ name: "Hijacked" }).eq("id", id).select("id");
    expect([bRead.error, bRead.data, bUpd.error, bUpd.data]).toEqual([null, [], null, []]);
    expect((await b.client.from("training_routines")
      .insert({ user_id: a.userId, id: randomUUID(), name: "Spoof", exercises: ["Squat"], rev: 1 })).error).not.toBeNull();
    await expectHttpError(save(b, id, 2, "Hijacked", ["Squat"]), 409, "stale");
    const bCreated = await save(b, id, 0, "Lower A", ["Squat", "Romanian Deadlift"]);
    expect(bCreated).toEqual({ id, rev: 1, name: "Lower A", exercises: ["Squat", "Romanian Deadlift"] });
    expect([await listTrainingRoutines(a.client, a.userId), await listTrainingRoutines(b.client, b.userId)])
      .toEqual([[edited], [bCreated]]);
    expect((await a.client.from("training_routines").delete().eq("id", id)).error).not.toBeNull();
    expect((await anonClient().from("training_routines").select("id")).error).not.toBeNull();
  } finally { await clear(); }
});
