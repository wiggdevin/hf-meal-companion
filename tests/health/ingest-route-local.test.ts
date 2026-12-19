/** [needs local Docker] — real HTTP route, token lookup, RPCs, correction, and source-zone update. */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/health/ingest/route";
import { applyIngest } from "@/lib/server/health-ingest";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { adminClient, createTestUsers, HAS_BRANCH, resetUser } from "../helpers/supabase";
import { seedHealthSource } from "./_migrations_harness";

describe.skipIf(!HAS_BRANCH)("local POST /api/health/ingest", () => {
  const admin = HAS_BRANCH ? adminClient() : null;
  let userId = "", sourceId = "", token = "", haeSourceId = "";
  const req = (value: number, vendor_updated_at: string) => new Request("http://localhost/api/health/ingest", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "x-real-ip": "127.0.0.1" },
    body: JSON.stringify({
      source_kind: "apple_health_shortcut", sent_at: new Date().toISOString(), tz: "America/Denver",
      samples: [{ type: "step_count", value, unit: "count", start_time: "2026-09-19T00:00:00-06:00",
        end_time: "2026-09-20T00:00:00-06:00", vendor_sample_id: "shortcut:step_count:2026-09-19",
        vendor_updated_at, device_label: "Apple Watch" }],
    }),
  });
  beforeAll(async () => {
    userId = (await createTestUsers()).a.userId;
    await resetUser(userId);
    ({ id: sourceId, token } = await seedHealthSource(admin!, userId, "apple_health_shortcut", "Shortcut",
      { time_zone: "America/Chicago" }));
    ({ id: haeSourceId } = await seedHealthSource(admin!, userId, "health_auto_export", "Health Auto Export", { time_zone: "UTC" }));
  });
  beforeEach(() => { resetRateLimits(); vi.stubEnv("HEALTH_INGEST_ENABLED", "1"); });

  it("applies Shortcut shape and lets the newer daily correction win", async () => {
    const [first, next] = [await POST(req(6241, "2026-09-20T08:15:00-06:00")), await POST(req(6300, "2026-09-20T08:16:00-06:00"))];
    expect([first.status, await first.json()]).toEqual([200, expect.objectContaining({ status: "applied", accepted: 1 })]);
    expect([next.status, await next.json()]).toEqual([200, expect.objectContaining({ status: "applied", updated: 1 })]);
    const s = await admin!.from("health_samples").select("value, tz")
      .eq("source_id", sourceId).eq("vendor_sample_id", "shortcut:step_count:2026-09-19").single();
    const tz = (await admin!.from("health_sources").select("time_zone").eq("id", sourceId).single()).data?.time_zone;
    expect([s.error, Number(s.data!.value), s.data!.tz, tz]).toEqual([null, 6300, "America/Denver", "America/Denver"]);
  });

  it("keeps one HAE row per source/type/local-day and lets the newer receipt win", async () => {
    const now = new Date();
    const day = new Date(now.getTime() - 7 * 86_400_000).toISOString().slice(0, 10);
    const body = (qty: number) => ({ data: { metrics: [{ name: "step_count", units: "count",
      data: [{ date: `${day} 00:00:00 +0000`, qty, source: "Apple Watch" }] }] } });
    const src = { id: haeSourceId, userId, kind: "health_auto_export" };
    await expect(applyIngest(admin!, src, body(6100), now)).resolves.toMatchObject({ accepted: 1, updated: 0 });
    await expect(applyIngest(admin!, src, body(6300), new Date(now.getTime() + 1_000))).resolves.toMatchObject({ accepted: 0, updated: 1 });
    const rows = await admin!.from("health_samples").select("value, vendor_sample_id")
      .eq("source_id", haeSourceId).eq("vendor_sample_id", `hae:step_count:${day}`);
    expect([rows.error, rows.data?.length, Number(rows.data![0].value)]).toEqual([null, 1, 6300]);
  });
});
