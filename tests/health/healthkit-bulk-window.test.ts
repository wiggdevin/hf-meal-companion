import { describe, expect, it, vi } from "vitest";
import { applyIngest, HEALTHKIT_BULK_WINDOW_DAYS } from "@/lib/server/health-ingest";
import { MAX_DAILY_WINDOW_DAYS } from "@/lib/health/contract";

const NOW = new Date("2026-12-22T12:00:00Z");
const at = (daysAgo: number, plusMin = 0) => new Date(NOW.getTime() - daysAgo * 86_400_000 + plusMin * 60_000).toISOString();
const sample = (type: string, unit: string, daysAgo: number, id: string) =>
  ({ type, value: 60, unit, start_time: at(daysAgo), end_time: at(daysAgo, 5), vendor_sample_id: id });

async function ingest(kind: string, samples: unknown[]) {
  const rpc = vi.fn(async (name: string, args: { p_samples?: unknown[] }) => name === "set_health_source_time_zone"
    ? { data: null, error: null }
    : { data: [{ event_id: "ev", is_new: true, accepted: args.p_samples!.length, updated: 0, skipped: 0 }], error: null });
  const res = await applyIngest({ rpc } as never, { id: "s", userId: "u", kind },
    { source_kind: kind, sent_at: NOW.toISOString(), tz: "UTC", samples }, NOW);
  const stored = rpc.mock.calls.find(([n]) => n.startsWith("health_ingest_record"))![1].p_samples as { vendor_sample_id: string }[];
  return { res, stored: stored.map((s) => s.vendor_sample_id) };
}

describe("HealthKit bulk window", () => {
  it("covers every day the daily read can ask for", () => {
    expect(HEALTHKIT_BULK_WINDOW_DAYS).toBeGreaterThan(MAX_DAILY_WINDOW_DAYS);
  });
  it("skips, and never rejects, old raw steps and energy so the phone's anchor advances", async () => {
    const { res, stored } = await ingest("apple_healthkit", [
      sample("step_count", "count", 3000, "old-steps"), sample("active_energy", "kcal", 400, "old-active"),
      sample("basal_energy", "kcal", 121, "old-basal"), sample("step_count", "count", 1, "new-steps"),
      sample("body_mass", "kg", 3000, "old-weight"), sample("sleep_asleep", "min", 3000, "old-sleep"),
    ]);
    expect(stored).toEqual(["new-steps", "old-weight", "old-sleep"]);
    expect(res).toMatchObject({ status: "applied", accepted: 3, skipped: 3, rejected: [] });
  });
  it("leaves other sources alone", async () => {
    expect((await ingest("apple_health_shortcut", [sample("step_count", "count", 400, "s")])).stored).toEqual(["s"]);
  });
});
