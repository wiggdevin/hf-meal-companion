// tests/sync/ops-route.test.ts — POST /api/sync/ops (account check, target recompute, log marks/labels, RPC handling)
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LABEL_FOOD_PLACEHOLDER_REF } from "@/lib/capture/label-food";
import type { SyncOp } from "@/lib/sync/types";
import { USER_A, USER_B, appliedOp, ownedWaterOp, postJson, type OwnedOp } from "./_fixtures";
import { withMuted } from "./_harness";

const m = vi.hoisted(() => ({
  rpc: vi.fn(), requireUser: vi.fn(), enforceRateLimit: vi.fn(), recomputeDerivedTarget: vi.fn(),
  applyLogEntry: vi.fn(), storedEntryFlags: vi.fn(), stamp: vi.fn(async () => undefined),
}));
vi.mock("@/lib/server/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth");
  return { ...actual, requireUser: (req: Request) => m.requireUser(req) };
});
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: (...args: unknown[]) => m.enforceRateLimit(...args) }));
vi.mock("@/lib/server/target-recompute", () => ({ recomputeDerivedTarget: (...args: unknown[]) => m.recomputeDerivedTarget(...args) }));
vi.mock("@/lib/server/log-occasion", () => ({ stampLogOccasionsSafely: (...args: unknown[]) => m.stamp(...(args as [])) }));
vi.mock("@/lib/server/log", () => ({
  applyLogEntry: (...args: unknown[]) => m.applyLogEntry(...args),
  storedEntryFlags: (...args: unknown[]) => m.storedEntryFlags(...args),
}));

const { POST } = await import("@/app/api/sync/ops/route");
const { HttpError } = await import("@/lib/server/auth");

const [USER, ID] = ["99999999-9999-4999-8999-999999999999", "6f2d1a3c-0b1e-4d2a-9a3b-1c2d3e4f5a6b"];
const [ENTRY, FLAG] = ["20000000-0000-4000-8000-000000000001", { path: "items.0", message: "blocked:allergen:gluten" }];
const withoutOwner = ({ user_id: _owner, ...rest }: OwnedOp): SyncOp => { void _owner; return rest; };
const op = (over: Partial<OwnedOp> = {}) => ownedWaterOp(USER, "2026-09-11", 4, over);
const settingsOp = () => op({ entity: "user_settings", entity_id: USER, payload: { activity_level: "light" } });
const logOp = (over: Partial<SyncOp> = {}) => op({
  entity: "log_entries", entity_id: ENTRY, kind: "create", base_rev: null,
  payload: { id: ENTRY, entry_id: ENTRY, local_date: "2026-09-11",
    items: [{ id: "i1", seq: 1, food_ref_id: "30000000-0000-4000-8000-000000000001" }] }, ...over,
});
const membershipOp = (status: "eats" | "avoid" | null, rev = 1_800_000_000_000) => op({
  entity: "food_membership", entity_id: ID, base_rev: null,
  payload: { id: ID, name_norm: "watermelon", status, note: "try again later", rev },
});
const post = (body: unknown) => POST(postJson("https://x.test/api/sync/ops", body));
const send = async (ops: unknown[], extra: Record<string, unknown> = {}) => (await post({ ops, ...extra })).json();
const mockApplied = (rev = 2, seq = 1) => m.rpc.mockImplementation(async (_n: string, args: { p_op: SyncOp }) =>
  ({ data: appliedOp(args.p_op.op_id, rev, seq), error: null }));

beforeEach(() => {
  m.rpc.mockReset(); m.enforceRateLimit.mockReset().mockResolvedValue(undefined);
  m.requireUser.mockReset().mockResolvedValue({ userId: USER, client: { rpc: m.rpc } });
  m.recomputeDerivedTarget.mockReset().mockResolvedValue({ status: "unchanged" });
  m.applyLogEntry.mockReset(); m.stamp.mockClear(); m.storedEntryFlags.mockReset().mockResolvedValue([FLAG]);
});

describe("POST /api/sync/ops account check (Phase 9 §0.5) & target recompute (#330)", () => {
  it.each<[string, string | undefined, string]>([
    ["another account", USER_A, "account_mismatch"], ["no user_id", undefined, "account_unbound"],
  ])("refuses an op stamped for %s with %s", async (_l, owner, message) => {
    m.requireUser.mockResolvedValue({ userId: USER_B, client: { rpc: m.rpc } });
    expect((await send([ownedWaterOp(owner, "2026-09-22", 3)])).results[0]).toMatchObject({ status: "error", message });
    expect(m.rpc).not.toHaveBeenCalled();
  });
  it("applies owned ops without user_id in p_op and isolates a stale sibling", async () => {
    m.requireUser.mockResolvedValue({ userId: USER_B, client: { rpc: m.rpc } });
    m.rpc.mockResolvedValue({ data: appliedOp("x"), error: null });
    const body = await send([ownedWaterOp(USER_A, "2026-09-22", 3), ownedWaterOp(USER_B, "2026-09-22", 3)]);
    expect(body.results.map((r: { status: string }) => r.status)).toEqual(["error", "applied"]);
    expect(m.rpc).toHaveBeenCalledTimes(1); expect(m.rpc.mock.calls[0][1].p_op).not.toHaveProperty("user_id");
  });
  it.each<[string, OwnedOp[], Record<string, unknown>, Record<string, unknown>]>([
    ["once per batch", [settingsOp(), settingsOp(), op()], {}, { clientDay: null, requestZone: null }],
    ["dated by batch day/zone (t24b)", [settingsOp()], { local_date: "2026-10-05", time_zone: "America/Denver" },
      { clientDay: "2026-10-05", requestZone: "America/Denver" }],
    ["drops malformed day", [settingsOp()], { local_date: "tomorrow", time_zone: 7 }, { clientDay: null, requestZone: null }],
  ])("recomputes target %s", async (_l, ops, extra, expected) => {
    mockApplied(); expect((await post({ ops, ...extra })).status).toBe(200);
    expect(m.recomputeDerivedTarget).toHaveBeenCalledTimes(1);
    expect(m.recomputeDerivedTarget).toHaveBeenCalledWith({ rpc: m.rpc }, USER, expected);
  });
  it("recomputes on conflict/rpc error, never on owner refusal/non-settings, and handles unsettled/throw", async () => {
    m.rpc.mockImplementationOnce(async (_n: string, args: { p_op: SyncOp }) =>
      ({ data: { op_id: args.p_op.op_id, status: "conflict", entity: "user_settings", current_rev: 3, current: {} }, error: null }));
    await post({ ops: [settingsOp()] }); expect(m.recomputeDerivedTarget).toHaveBeenCalledTimes(1);
    await withMuted("error", async () => {
      m.rpc.mockResolvedValueOnce({ data: null, error: { message: "boom" } });
      await post({ ops: [settingsOp()] }); expect(m.recomputeDerivedTarget).toHaveBeenCalledTimes(2);
      m.recomputeDerivedTarget.mockClear(); m.rpc.mockClear();
      await post({ ops: [{ ...settingsOp(), user_id: "11111111-1111-4111-8111-111111111111" }] });
      expect([m.recomputeDerivedTarget.mock.calls.length, m.rpc.mock.calls.length]).toEqual([0, 0]);
    });
    mockApplied(); await post({ ops: [op()] }); expect(m.recomputeDerivedTarget).not.toHaveBeenCalled();
    m.recomputeDerivedTarget.mockResolvedValueOnce({ status: "unsettled", rounds: 4, active: null });
    await withMuted("warn", async (w) => {
      expect((await post({ ops: [settingsOp()] })).status).toBe(200);
      expect(w).toHaveBeenCalledWith(expect.stringContaining("unsettled"));
    });
    m.recomputeDerivedTarget.mockRejectedValueOnce(new Error("write_target_revision failed"));
    await withMuted("error", async (e) => {
      const res = await post({ ops: [settingsOp()] }); expect(res.status).toBe(200);
      await expect(res.json()).resolves.toMatchObject({ results: [{ status: "applied" }] });
      expect(e).toHaveBeenCalledWith(expect.stringMatching(/target recompute for .+ failed/));
    });
  });
});

describe("POST /api/sync/ops log writes, labels (W017), core, membership & errors", () => {
  const labelOp = () => logOp({ payload: { id: ENTRY, entry_id: ENTRY, method: "label", save_label_as_food: true,
    label_food: { name: "Crackers", per100g: {}, allergenTags: [] },
    items: [{ id: "i1", seq: 1, food_ref_id: LABEL_FOOD_PLACEHOLDER_REF }] } });
  it("marks applied/duplicate log creates, routes label commits, parks refused labels", async () => {
    mockApplied(1, 4);
    expect((await send([logOp()])).results[0]).toMatchObject({ status: "applied", rev: 1, flagged: [FLAG] });
    expect(m.stamp).toHaveBeenCalledTimes(1); expect(m.storedEntryFlags).toHaveBeenCalledWith({ rpc: m.rpc }, USER, ENTRY);
    m.storedEntryFlags.mockClear(); m.stamp.mockClear();
    m.rpc.mockImplementationOnce(async (_n: string, args: { p_op: SyncOp }) =>
      ({ data: { op_id: args.p_op.op_id, status: "duplicate" }, error: null }));
    const results = (await send([logOp(), logOp({ kind: "delete", payload: {} }), op()])).results;
    expect(results[0]).toMatchObject({ status: "duplicate", flagged: [FLAG] });
    expect(results[1]).not.toHaveProperty("flagged"); expect(results[2]).not.toHaveProperty("flagged");
    expect(m.storedEntryFlags).toHaveBeenCalledTimes(1);
    m.storedEntryFlags.mockRejectedValueOnce(new Error("policy read failed"));
    const [ok] = (await send([logOp()])).results;
    expect(ok).toMatchObject({ status: "applied", rev: 1 }); expect(ok).not.toHaveProperty("flagged");
    m.rpc.mockClear(); m.stamp.mockClear();
    m.applyLogEntry.mockResolvedValueOnce({ status: "ok", entry_id: ENTRY, rev: 1, items: [], totals: {}, flagged: [FLAG] });
    const l = labelOp();
    expect((await send([l])).results).toEqual([{ op_id: l.op_id, status: "applied", rev: 1, seq: 0, flagged: [FLAG] }]);
    expect(m.applyLogEntry).toHaveBeenCalledWith({ rpc: m.rpc }, USER, l.payload, { labelFood: l.payload.label_food });
    expect([m.stamp.mock.calls.length, m.rpc.mock.calls.length]).toEqual([0, 0]);
    m.applyLogEntry.mockResolvedValueOnce({ status: "stale_revision", food_ref_id: "x", revision_id: 2 });
    expect((await send([labelOp()])).results[0]).toMatchObject({ status: "error", message: "stale_revision" });
  });
  it("401s without session, rate-limits 60/min/user, rejects bad op shape and >200 ops", async () => {
    m.requireUser.mockRejectedValueOnce(new HttpError(401, "unauthorized"));
    const unauth = await post({ ops: [op()] });
    expect(unauth.status).toBe(401); await expect(unauth.json()).resolves.toMatchObject({ error: "unauthorized" });
    m.rpc.mockResolvedValueOnce({ data: { op_id: "x", status: "gone" }, error: null });
    await post({ ops: [op()] }); expect(m.enforceRateLimit).toHaveBeenCalledWith(`sync:ops:${USER}`, 60, 60);
    const bad = await post({ ops: [{ ...op(), kind: "obliterate" }] });
    expect(bad.status).toBe(400); const body = await bad.json();
    expect(body).toMatchObject({ error: "bad_request" }); expect(JSON.stringify(body)).not.toContain("obliterate");
    expect((await post({ ops: Array.from({ length: 201 }, () => op()) })).status).toBe(400);
  });
  it("calls apply_sync_op in order and returns results + server_time + server_build", async () => {
    const [a, b] = [op(), op({ entity: "gut_log", entity_id: ID, payload: { id: ID, state: "good" } })];
    const before = process.env.VERCEL_GIT_COMMIT_SHA; process.env.VERCEL_GIT_COMMIT_SHA = "abc123";
    try {
      m.rpc.mockResolvedValueOnce({ data: appliedOp(a.op_id, 2, 8), error: null })
        .mockResolvedValueOnce({ data: { op_id: b.op_id, status: "duplicate" }, error: null });
      const body = await send([a, b]);
      expect(m.rpc.mock.calls[0]).toEqual(["apply_sync_op", { p_user_id: USER, p_op: withoutOwner(a) }]);
      expect(m.rpc.mock.calls.map((c) => c[1].p_op.op_id)).toEqual([a.op_id, b.op_id]);
      expect([body.results.map((r: { status: string }) => r.status), typeof body.server_time, body.server_build])
        .toEqual([["applied", "duplicate"], "string", "abc123"]);
    } finally {
      if (before === undefined) delete process.env.VERCEL_GIT_COMMIT_SHA; else process.env.VERCEL_GIT_COMMIT_SHA = before;
    }
  });
  it("dispatches membership ops, rejects stale revisions, and applies name-wide clears", async () => {
    const clear = membershipOp(null);
    m.rpc.mockResolvedValueOnce({ data: { rev: 1_800_000_000_000, status: null }, error: null });
    expect((await send([clear])).results).toMatchObject([{ op_id: clear.op_id, status: "applied", rev: 1_800_000_000_000, seq: 0 }]);
    expect(m.rpc).toHaveBeenCalledWith("set_food_membership", {
      p_user: USER, p_name_norm: "watermelon", p_status: null, p_note: "try again later",
      p_rev: 1_800_000_000_000, p_op_id: clear.op_id,
    });
    const stale = membershipOp("avoid", 100);
    m.rpc.mockResolvedValueOnce({ data: { rev: 200, status: "eats" }, error: null });
    expect(await send([stale])).toMatchObject({ results: [{
      op_id: stale.op_id, status: "rejected", user_id: USER, name_norm: "watermelon", current_status: "eats", current_rev: 200,
    }] });
    const prefs = new Map<string, { name: string; status: "eats" | "avoid" }>([
      ["ref-user", { name: "watermelon", status: "eats" }], ["ref-c1", { name: "watermelon", status: "eats" }],
      ["ref-c2", { name: "watermelon", status: "eats" }], ["ref-juice", { name: "watermelon juice", status: "eats" }],
    ]);
    m.rpc.mockImplementation(async (_n: string, args: Record<string, unknown>) => {
      for (const [ref, row] of [...prefs]) if (row.name === args.p_name_norm) {
        if (args.p_status === null) prefs.delete(ref); else prefs.set(ref, { ...row, status: args.p_status as "eats" | "avoid" });
      }
      return { data: { rev: args.p_rev, status: args.p_status }, error: null };
    });
    await post({ ops: [membershipOp("avoid", 100)] });
    const wm = [...prefs.values()].filter((r) => r.name === "watermelon");
    expect([wm.length, wm.every((r) => r.status === "avoid"), prefs.get("ref-juice")?.status]).toEqual([3, true, "eats"]);
    await post({ ops: [membershipOp(null, 101)] });
    expect([[...prefs.values()].filter((r) => r.name === "watermelon"), prefs.get("ref-juice")?.status]).toEqual([[], "eats"]);
  });
  it("isolates RPC errors, throws, malformed results, and logs op id + entity", async () => {
    await withMuted("error", async (err) => {
      const [a, b, c] = [op(), op({ entity: "gut_log", entity_id: ID }), op()];
      m.rpc.mockResolvedValueOnce({ data: null, error: { message: "deadlock on log_entries", code: "40P01" } });
      expect((await send([a])).results).toEqual([{ op_id: a.op_id, status: "error", message: "deadlock on log_entries", retryable: true }]);
      expect(err.mock.calls.flat().join(" ")).toContain(a.op_id);
      expect(err.mock.calls.flat().join(" ")).toContain("water_log");
      m.rpc.mockResolvedValueOnce({ data: appliedOp(a.op_id, 2, 8), error: null })
        .mockResolvedValueOnce({ data: null, error: { message: "check failed on gut_log", code: "23514" } });
      expect((await send([a, b])).results)
        .toEqual([appliedOp(a.op_id, 2, 8), { op_id: b.op_id, status: "error", message: "check failed on gut_log" }]);
      m.rpc.mockImplementationOnce(async () => { throw new Error("connection reset"); });
      expect((await send([c])).results).toEqual([{ op_id: c.op_id, status: "error", message: "connection reset" }]);
      for (const data of [null, { rev: 2 }]) {
        m.rpc.mockResolvedValueOnce({ data, error: null });
        expect((await send([c])).results).toEqual([{ op_id: c.op_id, status: "error", message: "malformed rpc result" }]);
      }
    });
  });
  it.each([
    ["57014", true], ["08006", true], ["40001", true], ["53300", true], ["55P03", true],
    ["PGRST003", true], ["", true], ["23505", false], ["22023", false], ["PGRST202", false],
  ])("marks RPC error code %j retryable: %s (W026, A137)", async (code, retryable) => {
    m.rpc.mockResolvedValue({ data: null, error: { message: "failed", code } });
    expect((await send([op()])).results[0].retryable === true).toBe(retryable);
  });
  it("function config (scale S1): runs on node in sfo1 without maxDuration", async () => {
    const mod: Record<string, unknown> = await import("@/app/api/sync/ops/route");
    expect([mod.runtime, mod.preferredRegion, mod.maxDuration]).toEqual(["nodejs", ["sfo1"], undefined]);
  });
});
