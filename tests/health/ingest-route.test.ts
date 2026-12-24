import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyIngest } from "@/lib/server/health-ingest";
import { resolveSourceByToken } from "@/lib/server/health-tokens";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { fakeClient } from "@/tests/fixtures/jados-health";
import { dbOk, postReq } from "./_oura_harness";

vi.mock("@/lib/server/health-tokens", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/health-tokens")>()), resolveSourceByToken: vi.fn(),
}));
vi.mock("@/lib/server/health-ingest", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/health-ingest")>()), applyIngest: vi.fn(),
}));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({}) }));
const { POST } = await import("@/app/api/health/ingest/route");
const [resolve, apply] = [vi.mocked(resolveSourceByToken), vi.mocked(applyIngest)];
const SRC = { id: "src-1", userId: "user-1", kind: "apple_health_shortcut" };
const BODY = { source_kind: "apple_health_shortcut", sent_at: new Date().toISOString(), tz: "America/New_York", samples: [] };
const post = (body: unknown, token = "smh_live") => postReq("/api/health/ingest", body, { authorization: `Bearer ${token}` });

describe("POST /api/health/ingest", () => {
  beforeEach(() => {
    resetRateLimits(); vi.stubEnv("HEALTH_INGEST_ENABLED", "1"); resolve.mockReset().mockResolvedValue(SRC);
    apply.mockReset().mockResolvedValue({ event_id: "ev-1", status: "applied", accepted: 1, updated: 0, skipped: 0, rejected: [] });
  });
  it.each(["", "0", "false"])("503s when flag is %j before token lookup", async (flag) => {
    vi.stubEnv("HEALTH_INGEST_ENABLED", flag);
    expect([(await POST(post(BODY))).status, resolve.mock.calls.length]).toEqual([503, 0]);
  });
  it("401s bad tokens, 413s >2 MB bodies, and passes valid requests to applyIngest", async () => {
    resolve.mockResolvedValueOnce(null); expect((await POST(post(BODY))).status).toBe(401);
    const big = { ...BODY, samples: [{ type: "step_count", value: 1, unit: "count",
      start_time: BODY.sent_at, end_time: BODY.sent_at, device_label: "x".repeat(3_000_000) }] };
    expect([(await POST(post(big))).status, apply.mock.calls.length]).toEqual([413, 0]);
    const res = await POST(post(BODY));
    expect([res.status, await res.json(), apply.mock.calls[0][1]])
      .toEqual([200, expect.objectContaining({ event_id: "ev-1", status: "applied" }), SRC]);
  });
  it("lets one phone sync 240 times an hour, then 429s", async () => {
    for (let i = 0; i < 240; i += 1) expect((await POST(post(BODY))).status).toBe(200);
    expect((await POST(post(BODY))).status).toBe(429);
  });
  it("401s wrong tokens without spending the real phone's budget", async () => {
    resolve.mockResolvedValue(null);
    for (let i = 0; i < 300; i += 1) expect((await POST(post(BODY, `fake-token-${i}`))).status).toBe(401);
    resolve.mockResolvedValue(SRC);
    expect((await POST(post(BODY))).status).toBe(200);
  });
  it("429s the 601st request/hour from one address before any token lookup", async () => {
    for (let i = 0; i < 600; i += 1) await POST(post(BODY, `token-${i}`));
    resolve.mockClear();
    expect([(await POST(post(BODY, "token-600"))).status, resolve.mock.calls.length]).toEqual([429, 0]);
  });
});

describe("applyIngest and timezone boundaries", async () => {
  const { applyIngest: real } = await vi.importActual<typeof import("@/lib/server/health-ingest")>("@/lib/server/health-ingest");
  const [now, tzNow] = [new Date("2026-09-15T14:00:00Z"), new Date("2026-09-20T14:00:00Z")];
  const step = (over: Record<string, unknown> = {}) => ({ type: "step_count", value: 812, unit: "count",
    start_time: "2026-09-15T12:00:00Z", end_time: "2026-09-15T13:00:00Z", ...over });
  const sc = (over: Record<string, unknown> = {}) => ({
    source_kind: "apple_health_shortcut", sent_at: "2026-09-15T14:00:30Z", tz: "America/New_York", samples: [step()], ...over,
  });
  const row = (date: string, qty: number, source = "Apple Watch") => ({ date, qty, source });
  const haeSrc = { id: "src-1", userId: "user-1", kind: "health_auto_export" };
  const tzOf = (rpc: ReturnType<typeof vi.fn>) =>
    (rpc.mock.calls.find(([n]) => n === "health_ingest_record")![1].p_samples as { tz: string }[])[0].tz;
  function mockDb(opts: { ctx?: { source_time_zone: string | null; user_time_zone: string | null };
    tzError?: unknown; failures?: number; status?: string; eventId?: string } = {}) {
    const committed = new Map<string, string>(); let left = opts.failures ?? 0;
    const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
      if (name === "health_ingest_time_zone_context") return dbOk([opts.ctx ?? { source_time_zone: "UTC", user_time_zone: null }]);
      if (name === "set_health_source_time_zone") return { data: null, error: opts.tzError ?? null };
      if (name !== "health_ingest_record") throw new Error(`unexpected rpc ${name}`);
      const hash = String(args.p_payload_hash);
      if (opts.status === "duplicate" || committed.has(hash)) {
        return dbOk([{ event_id: committed.get(hash) ?? opts.eventId ?? "ev-1", is_new: false, accepted: 0, updated: 0, skipped: 0 }]);
      }
      if (left-- > 0) return { data: null, error: { code: "57014", message: "statement timeout" } };
      const event_id = opts.eventId ?? `ev-${committed.size + 1}`; committed.set(hash, event_id);
      return dbOk([{ event_id, is_new: true, accepted: (args.p_samples as unknown[]).length, updated: 0, skipped: 0 }]);
    });
    return { value: { rpc } as never, rpc };
  }

  it.each([
    [sc({ sent_at: "2026-09-15T13:30:00Z" }), { status: 409, code: "replayed" }],
    [sc({ source_kind: "health_auto_export" }), { status: 403, code: "wrong_source_kind" }],
    [{ hello: "world" }, { status: 422, code: "unprocessable" }],
  ])("rejects invalid payload with %o", async (payload, err) => {
    await expect(real(mockDb().value, SRC, payload, now)).rejects.toMatchObject(err);
  });

  it("handles duplicates, single RPC (A009/A081), retry-after-failure, and rejected samples", async () => {
    const dup = mockDb({ status: "duplicate" });
    expect(await real(dup.value, SRC, sc(), now))
      .toEqual({ event_id: "ev-1", status: "duplicate", accepted: 0, updated: 0, skipped: 0, rejected: [] });
    expect(dup.rpc.mock.calls.map(([n]) => n)).not.toContain("health_ingest_apply");
    const one = mockDb(); await real(one.value, SRC, sc(), now);
    expect(one.rpc.mock.calls.filter(([n]) => n !== "set_health_source_time_zone")).toHaveLength(1);
    expect(one.rpc).toHaveBeenCalledWith("health_ingest_record", expect.objectContaining({
      p_user_id: "user-1", p_source_id: "src-1", p_samples: [expect.objectContaining({ type: "step_count", value: 812 })] }));
    for (const old of ["health_ingest_event", "health_ingest_apply"]) expect(one.rpc).not.toHaveBeenCalledWith(old, expect.anything());
    const tx = mockDb({ failures: 1 }), log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try { await expect(real(tx.value, SRC, sc(), now)).rejects.toMatchObject({ status: 500, code: "internal" }); }
    finally { log.mockRestore(); }
    expect([await real(tx.value, SRC, sc(), now), await real(tx.value, SRC, sc(), now)]).toMatchObject([
      { event_id: "ev-1", status: "applied", accepted: 1 }, { event_id: "ev-1", status: "duplicate", accepted: 0 }]);
    const out = await real(mockDb({ eventId: "ev-2" }).value, SRC, sc({ samples: [step(), step({ value: 1, unit: "furlong" })] }), now);
    expect([out.accepted, out.rejected]).toEqual([1, [{ index: 1, reason: "schema: unit" }]]);
  });

  it("leaves out a workout the account removed, whichever source sends it again", async () => {
    const wk = (id: string) => ({ vendor_workout_id: id, modality: "strength", start_time: "2026-09-14T12:00:00Z", end_time: "2026-09-14T13:00:00Z" });
    const row = (user_id: string, id: string, deleted_at: string | null) => ({ user_id, vendor_workout_id: id, deleted_at });
    const stored = [row("user-1", "REMOVED", "2026-09-14T15:00:00Z"), row("user-1", "LIVE", null), row("user-2", "NEW", "2026-09-14T15:00:00Z")];
    const send = async (userId: string, ids: string[], error: unknown = null) => {
      const { client, calls } = fakeClient((table, asked) => {
        if (table === "rpc:health_ingest_record_v2") {
          const sent = (asked[0].args[0] as { p_workouts: unknown[] }).p_workouts.length;
          return { data: [{ event_id: "ev-1", is_new: true, accepted: 0, updated: 0, skipped: 0, workouts_written: sent, workouts_skipped: 0, deleted: 0 }], error: null };
        }
        const by = (op: string, col: string) => asked.find((c) => c.op === op && c.args[0] === col)?.args;
        return { data: table !== "health_workouts" ? null : stored.filter((r) => (!by("eq", "user_id") || r.user_id === by("eq", "user_id")![1])
          && (by("in", "vendor_workout_id")![1] as string[]).includes(r.vendor_workout_id) && (!by("not", "deleted_at") || r.deleted_at !== null)), error: table === "health_workouts" ? error : null };
      });
      const out = await real(client, { id: "reconnected", userId, kind: "apple_healthkit" }, { version: 2, source_kind: "apple_healthkit",
        sent_at: "2026-09-15T14:00:00Z", tz: "America/New_York", samples: [], workouts: ids.map(wk) }, now).catch((e: unknown) => e);
      const recorded = calls.find((c) => c.table === "rpc:health_ingest_record_v2")?.args[0] as { p_workouts: { vendor_workout_id: string }[] } | undefined;
      return [out, recorded?.p_workouts.map((w) => w.vendor_workout_id)] as const;
    };
    expect(await send("user-1", ["REMOVED", "LIVE", "NEW"])).toMatchObject([{ status: "applied", workouts: { written: 2, skipped: 1 } }, ["LIVE", "NEW"]]);
    expect((await send("user-2", ["REMOVED", "LIVE", "NEW"]))[1]).toEqual(["REMOVED", "LIVE"]); // Each account's own removals only.
    const history = Array.from({ length: 499 }, (_, i) => `W${i}`);
    expect((await send("user-1", [...history, "REMOVED"]))[1]).toEqual(history);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined); // Not known: nothing is stored, and the phone sends it again.
    try { expect(await send("user-1", ["LIVE"], { code: "57014" })).toMatchObject([{ status: 500, code: "internal" }, undefined]); }
    finally { log.mockRestore(); }
  });

  it("enforces Shortcut/HAE timezones, 8-day freshness, and stale folded row indices (A012)", async () => {
    const failure = { code: "XX000", message: "database unavailable" }, failDb = mockDb({ tzError: failure });
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const denver = sc({ sent_at: "2026-09-20T08:00:00-06:00", tz: "America/Denver", samples: [
      step({ value: 1000, start_time: "2026-09-19T00:00:00-06:00", end_time: "2026-09-20T00:00:00-06:00" }),
    ] });
    try {
      expect([await real(failDb.value, SRC, denver, tzNow), tzOf(failDb.rpc)])
        .toEqual([expect.objectContaining({ status: "applied", accepted: 1 }), "America/Denver"]);
      expect(log).toHaveBeenCalledWith("health source time zone update failed", { sourceId: "src-1", error: failure });
    } finally { log.mockRestore(); }
    const bad = mockDb();
    await expect(real(bad.value, SRC, sc({ sent_at: "2026-09-20T08:00:00-06:00", tz: "Mars/Olympus_Mons", samples: [] }), tzNow))
      .rejects.toMatchObject({ status: 422, code: "invalid_time_zone" });
    expect(bad.rpc).not.toHaveBeenCalled();
    const auth = mockDb({ ctx: { source_time_zone: "America/New_York", user_time_zone: "America/Chicago" } });
    await real(auth.value, SRC, denver, tzNow);
    expect(auth.rpc).toHaveBeenCalledWith("set_health_source_time_zone",
      { p_user_id: "user-1", p_source_id: "src-1", p_time_zone: "America/Denver" });
    expect(tzOf(auth.rpc)).toBe("America/Denver");
    const zDb = mockDb({ ctx: { source_time_zone: null, user_time_zone: "America/Denver" } });
    await real(zDb.value, haeSrc, { data: { metrics: [{ name: "step_count", units: "count",
      data: [row("2026-09-19 00:00:00 -0600", 6200)] }] } }, tzNow);
    expect(zDb.rpc).toHaveBeenCalledWith("health_ingest_time_zone_context", { p_user_id: "user-1", p_source_id: "src-1" });
    expect(tzOf(zDb.rpc)).toBe("America/Denver");
    const stale = (index: number) => ({ index, reason: "sample outside the 8-day freshness window" });
    const fresh = await real(mockDb().value, haeSrc, { data: { metrics: [{ name: "step_count", units: "count",
      data: [row("2026-09-13 14:00:00 +0000", 6200), row("2026-09-11 13:59:59 +0000", 6100)] }] } }, tzNow);
    const folded = await real(mockDb().value, haeSrc, { data: { metrics: [
      { name: "weight_&_body_mass", units: "kg", data: [row("2026-09-19 07:00:00 +0000", 80.1, "Withings")] },
      { name: "step_count", units: "count", data: [row("2026-09-19 09:00:00 +0000", 800), row("2026-09-01 09:00:00 +0000", 300),
        row("2026-09-19 10:00:00 +0000", 900), row("2026-09-01 10:00:00 +0000", 400)] },
    ] } }, tzNow);
    expect([[fresh.accepted, fresh.rejected], [folded.accepted, folded.rejected]]).toEqual([[1, [stale(1)]], [2, [stale(2), stale(4)]]]);
  });
});
