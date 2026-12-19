import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { POST as syncOps } from "@/app/api/sync/ops/route";
import { requireUser } from "@/lib/server/auth";
import { stampLogOccasions } from "@/lib/server/log-occasion";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { fakeDb, type Row } from "@/tests/helpers/occasion-fake-db";
import { expectJson, jsonReq, repeatUuid } from "./_helpers";
vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
const [A, B] = [repeatUuid("a"), repeatUuid("b")];
const entry = (id: string, slot: string, extra: Row = {}, user_id = A): Row => ({ id, user_id, slot,
  local_date: "2026-10-04", eaten_at: "2026-10-04T12:15:00Z", tz: "UTC", occasion: null,
  occasion_source: null, deleted_at: null, ...extra });
const db = (log_entries: Row[], plan_days: Row[] = [], extra: Partial<Record<string, Row[]>> = {}) => fakeDb({
  log_entries, plan_days, target_profiles: [],
  user_settings: [{ user_id: A, slot_times: {}, shift_minutes: 0, meals_per_day: 4 },
    { user_id: B, slot_times: { "meal-1": "19:00" }, shift_minutes: 0, meals_per_day: 4 }], ...extra,
});
const stamp = (fake: ReturnType<typeof db>, ids: string[]) => stampLogOccasions(fake.client, A, { ids });
const occs = (fake: ReturnType<typeof db>) => fake.tables.log_entries.map((r) => r.occasion);
const updFilters = (f: ReturnType<typeof db>) => f.queries.find((q) => q.op === "update")?.filters;
const race = (f: ReturnType<typeof db>, mutate: (r: Row) => void) => {
  const [from, next] = [f.client.from.bind(f.client), { reads: 0 }];
  (f.client as unknown as { from: unknown }).from = (t: string) => {
    if (t === "log_entries" && (next.reads += 1) === 2) mutate(f.tables.log_entries[0]);
    return from(t);
  };
  return from;
};
describe("log occasion stamp (D1)", () => {
  it("stamps from slot clock with guards, day time edit, moved restamp, and id scoping", async () => {
    const fake = db([entry("e1", "meal-1"), entry("e2", "meal-4")]);
    expect(await stamp(fake, ["e1", "e2"])).toBe(2);
    expect(fake.tables.log_entries.map((r) => [r.occasion, r.occasion_source]))
      .toEqual([["breakfast", "slot_clock"], ["dinner", "slot_clock"]]);
    for (const q of fake.queries.filter((q) => q.table === "log_entries")) expect(q.filters).toContain("eq:user_id");
    expect(updFilters(fake)).toEqual(expect.arrayContaining(["eq:slot", "eq:local_date", "is:deleted_at"]));
    const edited = db([entry("e1", "meal-1")],
      [{ user_id: A, local_date: "2026-10-04", item_overrides: { "meal-1": { time: "13:00" } } }]);
    await stamp(edited, ["e1"]);
    expect(occs(edited)).toEqual(["lunch"]);
    const moved = db([entry("e1", "meal-4"), entry("e2", "meal-1", { occasion: "breakfast", occasion_source: "slot_clock" })]);
    moved.tables.user_settings[0].slot_times = { "meal-1": "19:00" };
    const scoped = db([entry("old", "meal-1"), entry("new", "meal-1")]);
    await stamp(scoped, ["new"]);
    expect([await stamp(moved, ["e1", "e2"]), occs(moved), scoped.tables.log_entries.map((r) => [r.id, r.occasion])])
      .toEqual([1, ["dinner", "breakfast"], [["old", null], ["new", "breakfast"]]]);
  });
  it("ignores other account, deleted, and user-chosen rows; guards concurrent choice/time edits (BLOCK 1 / r3 BLOCK 2)", async () => {
    const fake = db([entry("b1", "meal-1", {}, B), entry("e1", "meal-1", { deleted_at: "2026-10-04T13:00:00Z" }),
      entry("e2", "meal-1", { occasion: "dinner", occasion_source: "user" })]);
    expect([await stamp(fake, ["b1", "e1", "e2"]), occs(fake)]).toEqual([0, [null, null, "dinner"]]);
    const [choice, time] = [db([entry("e1", "meal-1")]), db([entry("s1", "snack", { eaten_at: "2026-10-04T08:00:00Z" })])];
    race(choice, (r) => Object.assign(r, { occasion: "dinner", occasion_source: "user" }));
    const orig = race(time, (r) => { r.eaten_at = "2026-10-04T20:00:00Z"; });
    expect([await stamp(choice, ["e1"]), choice.tables.log_entries[0], updFilters(choice)])
      .toEqual([0, expect.objectContaining({ occasion: "dinner", occasion_source: "user" }),
        expect.arrayContaining(["is:occasion_source", "is:occasion"])]);
    expect([await stamp(time, ["s1"]), occs(time)]).toEqual([0, [null]]);
    (time.client as unknown as { from: unknown }).from = orig;
    await stamp(time, ["s1"]);
    expect([occs(time), updFilters(time)]).toEqual([["dinner"], expect.arrayContaining(["eq:eaten_at", "eq:tz"])]);
  });
  it.each([
    ["past date uses target in force then (Sol r4 BLOCK 1)", "sept", "2026-09-20", "dinner", [
      { user_id: A, effective_from: "2026-09-01", rev: 1, training_macros: { kcal: 1700 } },
      { user_id: A, effective_from: "2026-10-01", rev: 2, training_macros: { kcal: 3000 } }]],
    ["active target supplies meal count when account chose none", "e1", "2026-10-04", "lunch",
      [{ user_id: A, effective_from: "2026-09-01", rev: 1, training_macros: { kcal: 3000 } }]],
  ])("%s", async (_n, id, local_date, expected, target_profiles) => {
    const fake = db([entry(id, "meal-3", { local_date })], [], {
      user_settings: [{ user_id: A, slot_times: {}, shift_minutes: 0, meals_per_day: null }], target_profiles });
    await stamp(fake, [id]);
    expect(occs(fake)).toEqual([expected]);
  });
});
describe("every log path stamps after the write, with no client change", () => {
  it("recipe route skips stamping; /api/sync/ops stamps applied ops and skips conflict/duplicate/throw (Sol r5 BLOCK 1)", async () => {
    expect(readFileSync(path.join(process.cwd(), "app/api/recipes/consumed/route.ts"), "utf8")).not.toMatch(/stampLogOccasions/);
    const sendOp = (client: unknown, entity_id: string, op_id: string, kind: string, slot: string, base_rev: number | null) => {
      resetRateLimits();
      vi.mocked(requireUser).mockResolvedValue({ userId: A, client } as Awaited<ReturnType<typeof requireUser>>);
      const payload = { slot, local_date: "2026-10-04", eaten_at: "2026-10-04T12:15:00Z", tz: "UTC", method: "search", items: [] };
      return syncOps(jsonReq("http://x/api/sync/ops", { ops: [
        { op_id, entity: "log_entries", entity_id, kind, base_rev, client_ts: "2026-10-04T12:15:00Z", user_id: A, payload }] }));
    };
    const [id, fake] = [repeatUuid("e"), db([])];
    const applied = fakeDb(fake.tables, (_n, args) => {
      const op = args.p_op as { op_id: string; entity_id: string; payload: Row };
      fake.tables.log_entries.push(entry(op.entity_id, op.payload.slot as string));
      return { op_id: op.op_id, status: "applied", rev: 1, seq: 1 };
    });
    const res = await expectJson<{ results: { status: string }[] }>(
      await sendOp(applied.client, id, repeatUuid("f"), "create", "meal-2", null), 200);
    expect([res.results[0].status, fake.tables.log_entries[0]])
      .toEqual(["applied", expect.objectContaining({ id, occasion: "lunch", occasion_source: "slot_clock" })]);
    const [eid, oid] = [`${repeatUuid("e").slice(0, -1)}1`, `${repeatUuid("f").slice(0, -1)}1`];
    for (const outcome of ["conflict", "duplicate", "throw"] as const) {
      const f2 = db([entry(eid, "meal-4")]);
      const rpcDb = fakeDb(f2.tables, (_n, args) => {
        if (outcome === "throw") throw new Error("connection reset");
        return { op_id: (args.p_op as { op_id: string }).op_id, status: outcome, entity: "log_entries", current_rev: 3, current: {} };
      });
      await sendOp(rpcDb.client, eid, oid, "update", "meal-4", 1);
      expect(occs(f2), outcome).toEqual([null]);
    }
  });
});
