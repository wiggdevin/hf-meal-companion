// TDEE E6: plan_days.day_complete_at omit/keep, null/clear rule and immutable day_marks_started_on (R3, P20). [needs branch]
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient, HAS_BRANCH, userClient, type TestUser } from "../helpers/supabase";
import { rpcOp, syncChanges } from "./_db";

const run = HAS_BRANCH ? describe : describe.skip;

run("plan_days.day_complete_at on a real database", () => {
  let user: TestUser; let other: TestUser;
  let client: SupabaseClient; let otherClient: SupabaseClient; let admin: SupabaseClient;
  const revs = new Map<string, number>();
  const tempUser = async (): Promise<TestUser> => {
    const [email, password] = [`day-mark-${crypto.randomUUID()}@meal-companion.test`, `Local-${crypto.randomUUID()}-1`];
    const r = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (r.error || !r.data.user) throw r.error ?? new Error("Test user failed");
    return { id: r.data.user.id, email, password };
  };
  const write = async (date: string, payload: Record<string, unknown>) => {
    const base = revs.get(date) ?? null;
    const data = await rpcOp(client, user.id, "plan_days", date,
      base === null ? "create" : "update", base, { local_date: date, ...payload });
    expect(data.status).toBe("applied"); revs.set(date, Number(data.rev));
  };
  const day = async (date: string) =>
    (await client.from("plan_days").select("day_complete_at, floor_day").eq("local_date", date).single()).data;
  const startedOn = async () =>
    (await admin.from("user_settings").select("day_marks_started_on").eq("user_id", user.id).single()).data?.day_marks_started_on;

  beforeAll(async () => {
    admin = adminClient(); [user, other] = await Promise.all([tempUser(), tempUser()]);
    [client, otherClient] = await Promise.all([userClient(user), userClient(other)]);
    expect((await admin.from("user_settings").upsert({ user_id: user.id, first_opened_at: "2026-09-01T00:00:00Z" })).error).toBeNull();
  });
  afterAll(async () => { for (const u of [user, other]) if (u?.id) await admin.auth.admin.deleteUser(u.id); });

  it("stores/keeps/clears the mark, freezes day_marks_started_on, syncs it, and hides it from other accounts", async () => {
    expect(await startedOn()).toBeNull();
    await write("2099-10-10", { floor_day: false, day_complete_at: "2099-10-10T21:30:00Z" });
    expect(new Date((await day("2099-10-10"))?.day_complete_at).toISOString()).toBe("2099-10-10T21:30:00.000Z");
    await write("2099-10-10", { floor_day: true }); expect((await day("2099-10-10"))?.day_complete_at).not.toBeNull();
    await write("2099-10-10", { day_complete_at: null }); expect((await day("2099-10-10"))?.day_complete_at).toBeNull();

    const started = await startedOn();
    expect([new Date().toISOString().slice(0, 10), new Date(Date.now() - 60_000).toISOString().slice(0, 10)]).toContain(started);
    for (const p of [{ day_complete_at: "2099-10-20T21:00:00Z" }, { day_complete_at: "2099-10-05T21:00:00Z" }]) {
      await write(p.day_complete_at.slice(0, 10), p); expect(await startedOn()).toBe(started);
    }
    await write("2099-10-05", { day_complete_at: null }); expect(await startedOn()).toBe(started);

    const rows = (await syncChanges(client, user.id, 0)).filter((r) => r.entity_key === "2099-10-20");
    expect((rows.at(-1)?.current as { day_complete_at?: string } | null)?.day_complete_at).toBeTruthy();
    expect([(await otherClient.from("plan_days").select("day_complete_at").eq("user_id", user.id)).data ?? [],
      (await otherClient.from("user_settings").select("day_marks_started_on").eq("user_id", user.id)).data ?? []]).toEqual([[], []]);
  });
});
