/** W029 (A140, A039): normalized food membership, server-assigned revisions, and phone cache convergence. */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountHandle } from "@/lib/device/account";
import { eatsByRole, rotationPool, type Food } from "@/lib/foods";
import {
  __resetFoodMembershipState, adoptServerMemberships, foodMembershipWriteMark, readFoodMembership,
  raiseFoodMembershipIntent, readServerMembershipRev, repairFoodMembershipCache, reserveFoodMembershipIntent,
  setFoodMembership,
} from "@/lib/foods/prefs-client";
import { getFoods, loadStore, saveStore, setFoodStatus, upsertFood } from "@/lib/store";
import { allOps, deleteOp } from "@/lib/sync/idb";
import { applyResult } from "@/lib/sync/outbox";
import type { OpResult } from "@/lib/sync/types";
import { fakeAuthClient, postSyncOps, resetMembershipIdb, resetSyncRouteMocks } from "./_world_helpers";

let h: AccountHandle;
const USER_ID = "11111111-1111-4111-8111-111111111111";
const route = vi.hoisted(() => ({ rpc: vi.fn(), requireUser: vi.fn(), enforceRateLimit: vi.fn() }));
vi.mock("@/lib/server/auth", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth")),
  requireUser: (req: Request) => route.requireUser(req),
}));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: (...args: unknown[]) => route.enforceRateLimit(...args) }));
const { POST } = await import("@/app/api/sync/ops/route");

function fakeServer() {
  const marks = new Map<string, { status: string | null; rev: number }>();
  const seen = new Map<string, Record<string, unknown>>();
  route.rpc.mockImplementation(async (_name: string, args: Record<string, unknown>) => {
    const prior = seen.get(String(args.p_op_id));
    if (prior) return { data: { ...prior, duplicate: true }, error: null };
    const name = String(args.p_name_norm);
    const rev = Math.max(Number(args.p_rev), (marks.get(name)?.rev ?? -1) + 1);
    marks.set(name, { status: args.p_status as string | null, rev });
    const res = { rev, status: args.p_status, updated: 1, truncated: false };
    seen.set(String(args.p_op_id), res); return { data: { ...res, duplicate: false }, error: null };
  });
  return marks;
}
async function push(): Promise<OpResult[]> {
  const ops = await allOps(h);
  const res = await postSyncOps(POST, ops.map(({ op_id, entity, entity_id, kind, base_rev, payload, client_ts }) =>
    ({ user_id: USER_ID, op_id, entity, entity_id, kind, base_rev, payload, client_ts })));
  const { results } = await res.json() as { results: OpResult[] };
  for (const [i, r] of results.entries()) await applyResult(h, r, ops[i], () => 5_000);
  return results;
}

beforeEach(async () => { h = await resetMembershipIdb(); resetSyncRouteMocks(route, USER_ID); });

describe("normalized membership, server-assigned revisions, and cache convergence", () => {
  it("normalizes names, dedupes neutral, advances rev, supersedes same-tick, routes statuses, and excludes neutral", async () => {
    const supabase = fakeAuthClient(USER_ID);
    await setFoodMembership("  Watermélon, raw  ", "avoid", { supabase, note: "hurt on 9/12", now: () => 1_800_000_000_000 });
    expect((await allOps(h))[0]).toMatchObject({ entity: "food_membership", kind: "update", base_rev: null,
      payload: { name_norm: "watermelon", status: "avoid", note: "hurt on 9/12", rev: 1 } });
    expect(readFoodMembership(USER_ID, "watermelon")).toMatchObject({ status: "avoid", note: "hurt on 9/12", rev: 1 });
    await setFoodMembership("Rice", null, { supabase, note: "keep this note", now: () => 100 });
    await setFoodMembership("rice, cooked", null, { supabase, note: "keep this note", now: () => 200 });
    expect(await allOps(h)).toHaveLength(2);
    expect(readFoodMembership(USER_ID, "RICE")).toEqual({ status: null, note: "keep this note", rev: 1 });
    h = await resetMembershipIdb();
    await setFoodMembership("Rice", "eats", { supabase, now: () => 100 });
    await setFoodMembership("Rice", "avoid", { supabase, now: () => 100 });
    expect((await allOps(h)).map((o) => o.payload.rev)).toEqual([1, 2]);
    expect(readFoodMembership(USER_ID, "Rice")?.status).toBe("avoid");
    h = await resetMembershipIdb();
    await Promise.all([setFoodMembership("Rice", "eats", { supabase, now: () => 100 }),
      setFoodMembership("Rice", "avoid", { supabase, now: () => 100 })]);
    expect((await allOps(h)).map((o) => ({ status: o.payload.status, rev: o.payload.rev })))
      .toEqual([{ status: "avoid", rev: 2 }]);
    expect(readFoodMembership(USER_ID, "Rice")?.status).toBe("avoid");
    for (const [status, rev] of [["eats", 101], ["avoid", 102], [null, 103]] as const) {
      const op = { user_id: USER_ID, op_id: crypto.randomUUID(), entity: "food_membership", entity_id: crypto.randomUUID(),
        kind: "update", base_rev: null, payload: { id: crypto.randomUUID(), name_norm: "watermelon", status, note: "keep", rev },
        client_ts: "2026-09-19T12:00:00.000Z" };
      route.rpc.mockResolvedValue({ data: { rev, status, updated: 2, truncated: false }, error: null });
      expect((await postSyncOps(POST, [op])).status).toBe(200);
      expect(route.rpc).toHaveBeenCalledWith("set_food_membership",
        { p_user: USER_ID, p_name_norm: "watermelon", p_status: status, p_note: "keep", p_rev: rev, p_op_id: op.op_id });
    }
    h = await resetMembershipIdb(); saveStore(loadStore(), { silent: true });
    upsertFood({ id: "watermelon", name: "watermelon", role: "carb", unit: "cup",
      perUnit: { protein: 0.9, carbs: 11.5, fat: 0.2 }, status: "avoid", updatedAt: "2026-09-19T00:00:00.000Z" });
    await setFoodMembership("Watermelon, raw", "avoid", { supabase, now: () => 100 });
    const [q] = await allOps(h);
    await applyResult(h, { op_id: q.op_id, status: "rejected", user_id: USER_ID, name_norm: "watermelon",
      current_status: "eats", current_rev: 200 }, q, () => 300);
    expect(readFoodMembership(USER_ID, "watermelon")).toMatchObject({ status: "eats", rev: 200 });
    expect(getFoods().watermelon.status).toBe("eats"); expect(await allOps(h)).toEqual([]);
    upsertFood({ id: "white-rice", name: "white rice", role: "carb", unit: "g",
      perUnit: { protein: 0.027, carbs: 0.28, fat: 0.003 }, status: "eats", updatedAt: "2026-09-19T00:00:00.000Z" });
    setFoodStatus("white-rice", "neutral"); const foods = getFoods();
    expect(eatsByRole(foods).carb.some((f) => f.id === "white-rice")).toBe(false);
    const pool = rotationPool("rest", "meal-1", { kcal: 500, protein: 30, carbs: 50, fat: 20 }, foods);
    expect(pool.flatMap((m) => m.components).some((c) => c.name === "white rice")).toBe(false);
    expect((foods["white-rice"] as Food).status).toBe("neutral");
  });

  it("uses server rev (never clock), preserves Undo alias, settles racing tabs, and follows server marks", async () => {
    const supabase = fakeAuthClient(USER_ID);
    await setFoodMembership("Kiwi", "eats", { supabase, now: () => 1_800_003_600_000 });
    await setFoodMembership("Kiwi", "avoid", { supabase, now: () => 1_800_003_600_000 });
    expect((await allOps(h)).map((op) => op.payload.rev)).toEqual([1, 2]);
    expect(readFoodMembership(USER_ID, "kiwi")).toMatchObject({ status: "avoid", rev: 2 });
    for (const op of await allOps(h)) await deleteOp(h, op.op_id);
    const marks = fakeServer(); marks.set("peanut butter", { status: "eats", rev: 1_800_003_600_000 });
    await setFoodMembership("Peanut butter", "avoid", { supabase });
    const [op] = await allOps(h);
    expect(await push()).toEqual([{ op_id: op.op_id, status: "applied", rev: 1_800_003_600_001, seq: 0 }]);
    expect(route.rpc).toHaveBeenCalledWith("set_food_membership",
      expect.objectContaining({ p_op_id: op.op_id, p_rev: 1, p_status: "avoid" }));
    expect(readFoodMembership(USER_ID, "peanut butter")).toEqual({ status: "avoid", note: null,
      rev: 1_800_003_600_001, sentRev: 1 });
    await setFoodMembership("Peanut butter", "eats", { supabase });
    expect((await allOps(h))[0].payload.rev).toBe(1_800_003_600_002);
    await deleteOp(h, (await allOps(h))[0].op_id);
    marks.set("oats", { status: null, rev: 50 }); await setFoodMembership("Oats", "eats", { supabase }); await push();
    expect(readFoodMembership(USER_ID, "oats")).toMatchObject({ status: "eats", rev: 51, sentRev: 1 });
    expect(repairFoodMembershipCache(h, "Oats", { status: "eats", rev: 1 })).toBe(true);
    adoptServerMemberships(h, [{ name_norm: "oats", status: "eats", note: "crunchy", rev: 51 }], new Set(),
      foodMembershipWriteMark());
    expect(readFoodMembership(USER_ID, "oats")).toEqual({ status: "eats", note: "crunchy", rev: 51, sentRev: 1 });
    expect(repairFoodMembershipCache(h, "Oats", { status: "eats", rev: 1 })).toBe(true);
    const first = reserveFoodMembershipIntent("Rice", h, 100); __resetFoodMembershipState();
    const second = reserveFoodMembershipIntent("Rice", h, 100); expect(second.rev).toBe(first.rev);
    await setFoodMembership("Rice", "eats", { supabase, intent: first });
    await setFoodMembership("Rice", "avoid", { supabase, intent: second });
    expect((await push()).map((r) => r.status)).toEqual(["applied", "applied"]);
    expect(marks.get("rice")).toEqual({ status: "avoid", rev: first.rev + 1 });
    expect(readFoodMembership(USER_ID, "rice")).toMatchObject({ status: "avoid", rev: first.rev + 1 });
    h = await resetMembershipIdb();
    const readClient = { from: () => ({ select: () => ({ eq: () => ({ eq: () => ({
      maybeSingle: async () => ({ data: { rev: 50 }, error: null }) }) }) }) }) } as never;
    expect(await readServerMembershipRev(h, "Oats", readClient)).toBe(50);
    const intent = raiseFoodMembershipIntent(reserveFoodMembershipIntent("Oats", h), 50);
    expect(intent.rev).toBe(51); await setFoodMembership("Oats", "avoid", { supabase, intent });
    expect((await allOps(h)).map((o) => o.payload.rev)).toEqual([51]);
    expect(reserveFoodMembershipIntent("Oats", h).rev).toBe(52);
    const unread = reserveFoodMembershipIntent("Beans", h);
    expect(raiseFoodMembershipIntent(unread, null)).toBe(unread);
    expect(raiseFoodMembershipIntent(unread, unread.rev - 1)).toBe(unread);
    await deleteOp(h, (await allOps(h))[0].op_id);
    await setFoodMembership("Kiwi", null, { supabase }); await deleteOp(h, (await allOps(h))[0].op_id);
    expect(adoptServerMemberships(h, [{ name_norm: "kiwi", status: "eats", note: null, rev: 7 }], new Set(),
      foodMembershipWriteMark())).toBe(1);
    expect(readFoodMembership(USER_ID, "kiwi")).toEqual({ status: "eats", note: null, rev: 7 });
    await setFoodMembership("Kiwi", null, { supabase });
    expect((await allOps(h)).map((o) => [o.payload.status, o.payload.rev])).toEqual([[null, 8]]);
    await setFoodMembership("Rice", "avoid", { supabase });
    const mark = foodMembershipWriteMark(); await setFoodMembership("Tofu", "eats", { supabase });
    const rows = [{ name_norm: "rice", status: "eats" as const, note: null, rev: 40 },
      { name_norm: "tofu", status: null, note: null, rev: 41 }];
    expect(adoptServerMemberships(h, rows, new Set(["rice"]), mark)).toBe(0);
    expect(readFoodMembership(USER_ID, "rice")?.status).toBe("avoid");
    expect(readFoodMembership(USER_ID, "tofu")?.status).toBe("eats");
    expect(adoptServerMemberships(h, rows, new Set(), foodMembershipWriteMark())).toBe(2);
    expect(readFoodMembership(USER_ID, "rice")).toMatchObject({ status: "eats", rev: 40 });
  });
});
