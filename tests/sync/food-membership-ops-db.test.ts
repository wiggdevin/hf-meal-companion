// tests/sync/food-membership-ops-db.test.ts — /api/sync/ops against real set_food_membership (20261205090000, W029).
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as postOps } from "../../app/api/sync/ops/route";
import { createTestUsers, HAS_BRANCH } from "../helpers/supabase";
import { cookieHeaderFor, enableTestSupabaseEnv, opsRequest } from "./_db";
import type { OwnedOp } from "./_fixtures";

const run = HAS_BRANCH ? describe : describe.skip;

run("food_membership ops against the real set_food_membership", () => {
  let [cookie, userId] = ["", ""]; let admin: SupabaseClient; const names: string[] = [];
  const freshName = () => { const n = `membership result ${crypto.randomUUID()}`; names.push(n); return n; };
  const op = (name: string, status: "eats" | "avoid" | null, rev: number): OwnedOp => {
    const id = crypto.randomUUID();
    return { user_id: userId, op_id: crypto.randomUUID(), entity: "food_membership", entity_id: id,
      kind: "update", base_rev: null, payload: { id, name_norm: name, status, note: null, rev }, client_ts: new Date().toISOString() };
  };
  const send = async (o: OwnedOp) => {
    const res = await postOps(opsRequest([o], cookie)); expect(res.status).toBe(200);
    return ((await res.json()) as { results: Record<string, unknown>[] }).results[0];
  };
  const stored = async (name: string) => {
    const { data, error } = await admin.from("food_membership_revisions").select("status, rev")
      .eq("user_id", userId).eq("name_norm", name).single();
    expect(error).toBeNull(); return { status: data!.status as string | null, rev: Number(data!.rev) };
  };

  beforeAll(async () => {
    enableTestSupabaseEnv(); const u = await createTestUsers();
    admin = u.admin; userId = u.a.userId; cookie = await cookieHeaderFor(u.a.client);
  });
  afterAll(async () => {
    if (admin && names.length) await admin.from("food_membership_revisions").delete().eq("user_id", userId).in("name_norm", names);
  });

  it.each<[string, "eats" | null]>([["first mark", "eats"], ["first clear", null]])(
    "applies %s on an unmarked name", async (_l, status) => {
      const name = freshName(); const first = op(name, status, 1_000);
      expect(await send(first)).toEqual({ op_id: first.op_id, status: "applied", rev: 1_000, seq: 0 });
      expect(await stored(name)).toEqual({ status, rev: 1_000 });
    });
  it("advances rev on newer marks or lower hints (W029), and replays a retried op_id from ledger", async () => {
    const n1 = freshName(); await send(op(n1, "eats", 1_000));
    const moved = op(n1, "avoid", 2_000);
    expect(await send(moved)).toEqual({ op_id: moved.op_id, status: "applied", rev: 2_000, seq: 0 });
    expect(await stored(n1)).toEqual({ status: "avoid", rev: 2_000 });
    const later = op(n1, "eats", 1_500);
    expect(await send(later)).toEqual({ op_id: later.op_id, status: "applied", rev: 2_001, seq: 0 });
    expect(await stored(n1)).toEqual({ status: "eats", rev: 2_001 });
    const n2 = freshName(); const first = op(n2, "eats", 1_000);
    await send(first); await send(op(n2, "avoid", 2_000));
    expect(await send(first)).toEqual({ op_id: first.op_id, status: "applied", rev: 1_000, seq: 0 });
    expect(await stored(n2)).toEqual({ status: "avoid", rev: 2_000 });
  });
});
