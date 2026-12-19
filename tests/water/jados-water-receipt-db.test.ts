import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createTestUsers, HAS_BRANCH, resetUser } from "../helpers/supabase";

vi.mock("server-only", () => ({}));
const DATE = "2027-03-08";

describe.skipIf(!HAS_BRANCH)("water request ids on a real database", () => {
  let a: { client: SupabaseClient; userId: string };
  let admin: SupabaseClient;
  beforeAll(async () => { ({ a, admin } = await createTestUsers()); });
  beforeEach(async () => { await resetUser(a.userId); });

  it.each(["today-water", "mcp-water"] as const)("%s: retry is duplicate, reused id conflicts", async (namespace) => {
    const { writeWaterCups } = await import("@/lib/server/water");
    const client = namespace === "today-water" ? a.client : admin;
    const write = (cups: number, requestId: string, date = DATE) =>
      writeWaterCups(client, a.userId, { date, cups, requestId, namespace });
    const [first, second] = [randomUUID(), randomUUID()];
    expect(await write(3, first)).toMatchObject({ status: "applied", cups: 3 });
    expect(await write(3, first)).toMatchObject({ status: "duplicate", cups: 3 });
    expect(await write(5, second)).toMatchObject({ status: "applied", cups: 5 });
    expect(await write(5, second)).toMatchObject({ status: "duplicate" });
    expect(await write(3, first)).toMatchObject({ status: "duplicate" });
    await expect(write(4, first)).rejects.toMatchObject({ status: 409, code: "idempotency_conflict" });
    await expect(write(3, first, "2027-03-09")).rejects.toMatchObject({ status: 409, code: "idempotency_conflict" });
    expect((await admin.from("water_log").select("local_date, cups").eq("user_id", a.userId)).data)
      .toEqual([{ local_date: DATE, cups: 5 }]);
  });
});
